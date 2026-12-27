// Copyright (c) 2024-2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const { rememberRefusalForPage, refusalMessageOf } = require('../lib/api-refusal');
const express = require('express');
const { confirmFirst } = require('../lib/confirm-action');
const fs = require('fs/promises');
const { timingSafeEqual } = require('node:crypto');
const { ApiError, callMarketplaceApi, callMerchantOnboardingApi, uploadMerchantOnboardingImage } = require('../lib/api');
const { asyncRoute } = require('../lib/routeHelpers');
const { readDate, readDateTime, parseTime } = require('../lib/date-input');
const { filesFrom, photoAltFrom, photoProblem, removeFiles, uploadListingPhotos } = require('../lib/marketplace-photos');
const { helpers: marketplaceHelpers } = require('./marketplace');

const router = express.Router();

const PRICE_TYPES = ['free', 'lend', 'fixed', 'negotiable', 'contact'];
const CONDITIONS = ['new', 'like_new', 'good', 'fair', 'poor'];
const DELIVERY_METHODS = ['pickup', 'shipping', 'both', 'community_delivery'];
const REPORT_REASONS = ['counterfeit', 'illegal', 'unsafe', 'misleading', 'discrimination', 'ip_violation', 'other'];
const SELLER_TYPES = ['private', 'business'];
const COUPON_DISCOUNT_TYPES = ['percent', 'fixed', 'bogo'];
const COUPON_STATUSES = ['draft', 'active', 'paused', 'expired'];

function tokenFrom(req) {
  return req.signedCookies.token || '';
}

function trimmed(value, limit = null) {
  const text = String(value || '').trim();
  return limit === null ? text : text.slice(0, limit);
}

function tenantCurrency(req) {
  const configuredCurrency = trimmed(req.accessibleRouting?.tenant?.settings?.default_currency).toUpperCase();
  return /^[A-Z]{3}$/.test(configuredCurrency) ? configuredCurrency : 'EUR';
}

function listingFormValues(body, defaultCurrency) {
  return {
    title: String(body.title || '').slice(0, 200),
    tagline: String(body.tagline || '').slice(0, 300),
    description: String(body.description || '').slice(0, 10000),
    priceType: allowed(body.price_type, PRICE_TYPES, 'free'),
    price: String(body.price || ''),
    priceCurrency: trimmed(body.price_currency || defaultCurrency, 3).toUpperCase() || defaultCurrency,
    timeCreditPrice: String(body.time_credit_price || ''),
    loanTerms: String(body.loan_terms || '').slice(0, 500),
    condition: allowed(body.condition, CONDITIONS, ''),
    categoryId: positiveInteger(body.category_id),
    deliveryMethod: allowed(body.delivery_method, DELIVERY_METHODS, 'pickup'),
    location: String(body.location || '').slice(0, 255),
    quantity: positiveInteger(body.quantity) || 1,
    // The photo's description (create form only), kept if the form comes back.
    photoAlt: photoAltFrom(body),
    // Category-specific answers, replayed into whichever category's fields are drawn.
    templateValues: marketplaceHelpers.postedTemplateValues(body)
  };
}

// "Show details for this category": without JavaScript the form cannot redraw itself
// when the category changes, so this secondary button posts the form back and it is
// shown again with that category's fields. Nothing is created or saved.
function isCategoryRefresh(body) {
  return trimmed(body && body.form_action) === 'show_category_fields';
}

/**
 * Validate the category-specific answers against the chosen category's template.
 * Returns `{ errors, templateData }`; `templateData` is undefined when the category has
 * no template, so the payload leaves `template_data` alone.
 */
async function categoryTemplateCheck(token, body, { isUpdate = false } = {}) {
  const fields = await marketplaceHelpers.loadCategoryTemplate(token, body.category_id);
  if (fields.length === 0) return { errors: [], templateData: undefined };
  const values = marketplaceHelpers.postedTemplateValues(body);
  const errors = marketplaceHelpers.templateFieldErrors(fields, values);
  const filled = marketplaceHelpers.templatePayload(fields, values);
  // On an edit, emptying every field clears them (null); React could not clear them.
  let templateData = filled;
  if (Object.keys(filled).length === 0) templateData = isUpdate ? null : undefined;
  return { errors, templateData };
}

function listingValidationErrorKeys(payload) {
  const errorKeys = [];
  if (payload.title === '') errorKeys.push('govuk_alpha_commerce.listing_form.error_title');
  if (payload.description === '') errorKeys.push('govuk_alpha_commerce.listing_form.error_description');
  if (payload.price_type === 'fixed' && !(Number(payload.price) > 0) && !(Number(payload.time_credit_price) > 0)) {
    errorKeys.push('govuk_alpha_commerce.listing_form.error_price');
  }
  // The API refuses a lend listing that could be posted; say so before the round trip.
  if (payload.price_type === 'lend' && ['shipping', 'both'].includes(payload.delivery_method)) {
    errorKeys.push('govuk_alpha_commerce.listing_form.error_lend_delivery');
  }
  return errorKeys;
}

function rememberListingForm(req, key, values, errorKeys) {
  if (!req.session) return;
  req.session.marketplaceListingForms ||= {};
  req.session.marketplaceListingForms[key] = { values, errorKeys };
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function decimalNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function checked(value) {
  return value === true || ['1', 'true', 'on', 'yes'].includes(String(value || '').toLowerCase());
}

function allowed(value, choices, fallback) {
  const text = trimmed(value);
  return choices.includes(text) ? text : fallback;
}

function loginRedirect() {
  return '/login?status=auth-required';
}

function localUrl(res, pathname) {
  const urlFor = typeof res.locals.urlFor === 'function'
    ? res.locals.urlFor
    : (value) => value;
  return urlFor(pathname);
}

function redirectTo(res, pathname) {
  return res.redirect(localUrl(res, pathname));
}

function isAuthError(error) {
  return error instanceof ApiError && error.status === 401;
}

function redirectOnAuthError(error, res) {
  if (isAuthError(error)) {
    redirectTo(res, loginRedirect());
    return true;
  }
  return false;
}

function apiErrorCode(error) {
  const firstError = Array.isArray(error?.data?.errors) ? error.data.errors[0] : null;
  return trimmed(firstError?.code ?? error?.data?.code ?? error?.data?.error).toUpperCase();
}

function dataFrom(result) {
  return result && typeof result === 'object' && result.data !== undefined
    ? result.data
    : result;
}

function resultId(result) {
  const data = dataFrom(result);
  return data && typeof data === 'object' ? positiveInteger(data.id) : null;
}

async function callApi(token, method, path, data = undefined) {
  if (data === undefined) {
    return callMarketplaceApi(token, method, path);
  }

  return callMarketplaceApi(token, method, path, data);
}

async function runAction(req, res, method, path, data, successRedirect, failureRedirect) {
  const token = tokenFrom(req);
  if (!token) {
    return redirectTo(res, loginRedirect());
  }

  try {
    const result = await callApi(token, method, path, data);
    const redirect = typeof successRedirect === 'function'
      ? successRedirect(result)
      : successRedirect;
    return redirectTo(res, redirect);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberRefusalForPage(req, failureRedirect, error);
    return redirectTo(res, failureRedirect);
  }
}

function listingRedirect(id, status) {
  return `/marketplace/${id}?status=${encodeURIComponent(status)}`;
}

function mineRedirect(status) {
  return `/marketplace/mine?status=${encodeURIComponent(status)}`;
}

function offersRedirect(tab, status) {
  return `/marketplace/offers?tab=${encodeURIComponent(tab)}&status=${encodeURIComponent(status)}`;
}

function offerFormSessionKey(id) {
  return `marketplaceOfferForm:${id}`;
}

function acceptedOfferSessionKey(id) {
  return `marketplaceAcceptedOffer:${id}`;
}

function acceptedOfferCompletedSessionKey(id) {
  return `marketplaceAcceptedOfferCompleted:${id}`;
}

function acceptedOfferErrorSessionKey(id) {
  return `marketplaceAcceptedOfferError:${id}`;
}

function directBuySessionKey(id) {
  return `marketplaceDirectBuy:${id}`;
}

function directBuyCompletedSessionKey(id) {
  return `marketplaceDirectBuyCompleted:${id}`;
}

function directBuyErrorSessionKey(id) {
  return `marketplaceDirectBuyError:${id}`;
}

function matchingKey(actual, expected) {
  const left = Buffer.from(actual);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

function ordersRedirect(req, status) {
  const target = trimmed(req.body.redirect_to) === 'sales' || trimmed(req.body.role) === 'seller'
    ? '/marketplace/sales'
    : '/marketplace/orders';
  return `${target}?status=${encodeURIComponent(status)}`;
}

function listingPayload(body, defaultCurrency = 'EUR', { includeStatus = true } = {}) {
  const title = trimmed(body.title, 200);
  const description = trimmed(body.description, 10000);
  const priceType = allowed(body.price_type, PRICE_TYPES, 'free');
  const payload = {
    title,
    description,
    price_type: priceType
  };
  if (includeStatus) payload.status = 'active';

  const tagline = trimmed(body.tagline, 300);
  if (tagline !== '') {
    payload.tagline = tagline;
  }

  if (priceType === 'free') {
    payload.price = null;
    payload.time_credit_price = null;
  } else if (priceType === 'lend') {
    // Borrow & lend: never priced. The owner's conditions travel as plain text.
    payload.price = null;
    payload.time_credit_price = null;
    const loanTerms = trimmed(body.loan_terms, 500);
    payload.loan_terms = loanTerms !== '' ? loanTerms : null;
  } else {
    const price = decimalNumber(body.price);
    if (String(body.price || '').trim() !== '' && price >= 0) {
      payload.price = price;
      payload.price_currency = trimmed(body.price_currency || defaultCurrency, 3).toUpperCase() || defaultCurrency;
    }

    const timeCreditPrice = decimalNumber(body.time_credit_price);
    if (String(body.time_credit_price || '').trim() !== '' && timeCreditPrice >= 0) {
      payload.time_credit_price = timeCreditPrice;
    }
  }

  const condition = allowed(body.condition, CONDITIONS, '');
  if (condition !== '') {
    payload.condition = condition;
  }

  payload.delivery_method = allowed(body.delivery_method, DELIVERY_METHODS, 'pickup');

  const categoryId = positiveInteger(body.category_id);
  if (categoryId !== null) {
    payload.category_id = categoryId;
  }

  const location = trimmed(body.location, 255);
  if (location !== '') {
    payload.location = location;
  }

  const quantity = positiveInteger(body.quantity);
  if (quantity !== null) {
    payload.quantity = quantity;
  } else if (trimmed(body.quantity) !== '') {
    // Typed but not a whole number: let the API refuse it (integer, at least 1) rather than
    // dropping it and creating a listing with the default quantity.
    payload.quantity = trimmed(body.quantity, 20);
  }

  return payload;
}

function pickupSlotPayload(body, { defaultActive = true } = {}) {
  const capacity = positiveInteger(body.capacity);
  return {
    // GOV.UK date+time fields (slot_start-day/-month/-year/-time) recombine to the same
    // YYYY-MM-DDTHH:MM the native input posted; readDateTime also accepts an already-
    // composed single value, so an old client or a direct API-shape post still works.
    slot_start: readDateTime(body, 'slot_start').value || '',
    slot_end: readDateTime(body, 'slot_end').value || '',
    // Blank means 1. A typed value that is not a whole number from 1 to 1000 goes to the API
    // as typed so it is refused (integer, 1 to 1000), not turned into 1 or clamped to 1000.
    capacity: trimmed(body.capacity) === '' ? 1 : (capacity !== null && capacity <= 1000 ? capacity : trimmed(body.capacity, 20)),
    is_recurring: checked(body.is_recurring),
    is_active: body.is_active === undefined ? defaultActive : checked(body.is_active)
  };
}

/**
 * A `fixed` discount is stored in MINOR units — MerchantCouponService compares
 * discount_value against the order total in minor units.
 *
 * 🔴 This form's hint says "For a fixed amount, enter the amount", and the value was
 * passed straight through as minor units. So a seller who wanted £5 off typed 5 and
 * created a **5p** coupon, then saw "5.00" echoed back as confirmation. React asks
 * for cents explicitly; this page asks for the amount, so the amount is what it now
 * converts. A percentage is unitless and passes through untouched.
 */
function couponDiscountValue(discountType, raw) {
  if (discountType === 'bogo') return 0;
  const value = Math.max(0, decimalNumber(raw));
  return discountType === 'fixed' ? Math.round(value * 100) : value;
}

/**
 * @param {boolean} isUpdate
 *
 * 🔴 `applies_to` is sent ONLY on create. It used to be hardcoded to `all_listings`
 * in the payload shared by create and update, so a seller who had scoped a coupon to
 * one listing in React — and then opened and saved it here, changing something
 * unrelated — silently had the discount applied to their WHOLE catalogue.
 * `MerchantCouponService::update` resolves it as
 * `$data['applies_to'] ?? $coupon->applies_to`, so omitting it preserves the seller's
 * scope. `applies_to_ids` is likewise preserved because it is never sent.
 *
 * Since 27 Oct 2026 the form offers the scope itself (pre-filled from the stored coupon),
 * so a posted `applies_to` IS sent — see couponScope(). The create-only default above
 * still applies when nothing is posted.
 */
function couponPayload(body, isUpdate = false) {
  const discountType = allowed(body.discount_type, COUPON_DISCOUNT_TYPES, 'percent');
  const payload = {
    title: trimmed(body.title, 200),
    description: trimmed(body.description, 2000),
    discount_type: discountType,
    discount_value: couponDiscountValue(discountType, body.discount_value),
    status: allowed(body.status, COUPON_STATUSES, 'draft')
  };
  if (!isUpdate) {
    payload.applies_to = 'all_listings';
  }

  const code = trimmed(body.code, 64);
  if (code !== '') {
    payload.code = code;
  }

  const minOrderRaw = trimmed(body.min_order_cents);
  if (minOrderRaw !== '' && Number.isFinite(Number(minOrderRaw))) {
    payload.min_order_cents = Math.max(0, Math.trunc(Number(minOrderRaw)));
  }

  const maxUsesRaw = trimmed(body.max_uses);
  const maxUses = Number.isFinite(Number(maxUsesRaw)) ? Math.trunc(Number(maxUsesRaw)) : 0;
  if (maxUsesRaw !== '' && maxUses > 0) {
    payload.max_uses = maxUses;
  }

  const validUntil = readDate(body, 'valid_until').value || '';
  if (validUntil !== '') {
    payload.valid_until = validUntil;
  }

  // React SellerCouponEditPage (27 Oct 2026): start date and per-member limit. Left blank,
  // neither is sent — on create Laravel defaults to no start date and one use per member;
  // on an edit the stored values are kept.
  const validFrom = readDate(body, 'valid_from').value || '';
  if (validFrom !== '') {
    payload.valid_from = validFrom;
  }
  const perMember = couponPerMemberLimit(body.max_uses_per_member);
  if (perMember !== null) {
    payload.max_uses_per_member = perMember;
  }

  // Scope. Sent whenever the form posted a choice; a post with no `applies_to` at all
  // (an older form, a direct post) still leaves the stored scope alone on an edit.
  const scope = couponScope(body);
  if (scope.appliesTo !== null) {
    payload.applies_to = scope.appliesTo;
    if (scope.appliesTo !== 'all_listings') payload.applies_to_ids = scope.ids;
  }

  return payload;
}

const COUPON_SCOPES = ['all_listings', 'listing_ids', 'category_ids'];
// Laravel: applies_to_ids array|max:100, each integer|min:1|distinct.
const COUPON_SCOPE_MAX_IDS = 100;

function couponPerMemberLimit(raw) {
  const text = trimmed(raw);
  if (!/^\d+$/.test(text)) return null;
  const number = Number(text);
  return number >= 1 ? number : null;
}

function idList(value) {
  const list = Array.isArray(value) ? value : (value === undefined || value === null || value === '' ? [] : [value]);
  const ids = [];
  list.forEach((item) => {
    const id = positiveInteger(item);
    if (id !== null && !ids.includes(id)) ids.push(id);
  });
  return ids.slice(0, COUPON_SCOPE_MAX_IDS);
}

/** `{ appliesTo, ids }`; `appliesTo` is null when the form posted no scope at all. */
function couponScope(body) {
  const raw = trimmed(body.applies_to);
  if (raw === '') return { appliesTo: null, ids: [] };
  const appliesTo = allowed(raw, COUPON_SCOPES, 'all_listings');
  if (appliesTo === 'listing_ids') return { appliesTo, ids: idList(body.applies_to_listing_ids) };
  if (appliesTo === 'category_ids') return { appliesTo, ids: idList(body.applies_to_category_ids) };
  return { appliesTo, ids: [] };
}

function couponFormSessionKey(req, key) {
  const tenantSlug = trimmed(
    req.accessibleRouting?.tenant?.slug
      || req.accessibleRouting?.tenantSlug
      || 'default'
  );
  return `marketplaceCouponForm:${tenantSlug}:${key}`;
}

function couponFormValues(body) {
  return {
    title: String(body.title || '').slice(0, 200),
    code: String(body.code || '').slice(0, 64),
    description: String(body.description || '').slice(0, 2000),
    discountType: trimmed(body.discount_type, 20),
    discountValue: String(body.discount_value || '').slice(0, 50),
    minOrderCents: String(body.min_order_cents || '').slice(0, 50),
    maxUses: String(body.max_uses || '').slice(0, 50),
    validUntil: String(body.valid_until || '').slice(0, 20),
    // Three-field GOV.UK date pattern. Re-populates from whichever shape was posted,
    // so a validation re-render does not blank what the member typed.
    validUntilParts: readDate(body, 'valid_until').parts,
    validFromParts: readDate(body, 'valid_from').parts,
    maxUsesPerMember: String(body.max_uses_per_member || '').slice(0, 50),
    appliesTo: allowed(body.applies_to, COUPON_SCOPES, 'all_listings'),
    appliesToListingIds: idList(body.applies_to_listing_ids),
    appliesToCategoryIds: idList(body.applies_to_category_ids),
    status: trimmed(body.status, 20)
  };
}

function couponValidationErrors(body) {
  const errors = [];
  if (trimmed(body.title) === '') {
    errors.push({ key: 'govuk_alpha_commerce.coupons.error_title' });
  }
  const discountType = allowed(body.discount_type, COUPON_DISCOUNT_TYPES, 'percent');
  const rawValue = trimmed(body.discount_value);
  if (discountType !== 'bogo' && (rawValue === '' || !Number.isFinite(Number(rawValue)) || Number(rawValue) <= 0)) {
    errors.push({ key: 'govuk_alpha_commerce.coupons.error_discount_value' });
  }
  // A typed-but-unreal expiry date must fail validation rather than silently
  // become a coupon that never expires.
  if (readDate(body, 'valid_until').error) {
    errors.push({ key: 'web_uk.date_input.date_invalid' });
  }
  if (readDate(body, 'valid_from').error) {
    errors.push({ key: 'web_uk.date_input.date_invalid', field: 'valid_from-day' });
  }
  if (trimmed(body.max_uses_per_member) !== '' && couponPerMemberLimit(body.max_uses_per_member) === null) {
    errors.push({ key: 'govuk_alpha_commerce.coupon_scope.error_max_uses_per_member', field: 'max_uses_per_member' });
  }
  // React refuses a specific scope with nothing chosen (coupon.seller.target_required);
  // Laravel would refuse it too, with a generic "validation failed".
  const scope = couponScope(body);
  if (scope.appliesTo && scope.appliesTo !== 'all_listings' && scope.ids.length === 0) {
    errors.push({
      key: 'govuk_alpha_commerce.coupon_scope.error_target_required',
      field: scope.appliesTo === 'listing_ids' ? 'applies_to-listing_ids' : 'applies_to-category_ids'
    });
  }
  return errors;
}

function rememberCouponForm(req, key, values, errors = []) {
  if (!req.session) return;
  req.session[couponFormSessionKey(req, key)] = { values, errors };
}

function apiCouponError(error, fallbackKey) {
  if (error instanceof ApiError && error.status === 422) {
    const message = trimmed(error.message, 2000);
    if (message && message !== 'API request failed') return { text: message };
  }
  return { key: fallbackKey };
}

function onboardingFormSessionKey(req) {
  const tenantSlug = trimmed(
    req.accessibleRouting?.tenant?.slug
      || req.accessibleRouting?.tenantSlug
      || 'default'
  );
  return `marketplaceOnboardingForm:${tenantSlug}`;
}

// Opening hours, as React's wizard sends them: mon..sun -> { open, close } or
// null for a closed day (MerchantOnboardingService::saveStep2 stores the JSON).
const ONBOARDING_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

// The GOV.UK single free-text time field, read liberally ("9", "9:30am",
// "17.30") and normalised to 24-hour HH:MM — lib/date-input's parseTime.
function onboardingTime(value) {
  return parseTime(value) || '';
}

// A post with no hours fields at all (an older form, a hand-made request)
// leaves the saved hours alone instead of failing validation.
function onboardingHoursPosted(body) {
  return ONBOARDING_DAYS.some((day) => ['open', 'close', 'closed']
    .some((part) => Object.prototype.hasOwnProperty.call(body, `hours_${day}_${part}`)));
}

function onboardingHoursState(body) {
  return ONBOARDING_DAYS.reduce((hours, day) => {
    hours[day] = {
      closed: Boolean(body[`hours_${day}_closed`]),
      open: String(body[`hours_${day}_open`] || '').slice(0, 10),
      close: String(body[`hours_${day}_close`] || '').slice(0, 10)
    };
    return hours;
  }, {});
}

/** { openingHours, invalidDay } — invalidDay is the first open day missing a valid time. */
function onboardingOpeningHours(body) {
  if (!onboardingHoursPosted(body)) return { openingHours: null, invalidDay: null };
  const openingHours = {};
  let invalidDay = null;
  for (const day of ONBOARDING_DAYS) {
    if (body[`hours_${day}_closed`]) {
      openingHours[day] = null;
      continue;
    }
    const open = onboardingTime(body[`hours_${day}_open`]);
    const close = onboardingTime(body[`hours_${day}_close`]);
    if (!open || !close) {
      if (invalidDay === null) invalidDay = day;
      continue;
    }
    openingHours[day] = { open, close };
  }
  return { openingHours, invalidDay };
}

function onboardingFormState(body) {
  return {
    hours: onboardingHoursState(body),
    profile: {
      seller_type: trimmed(body.seller_type, 20),
      display_name: String(body.display_name || '').slice(0, 200),
      business_name: String(body.business_name || '').slice(0, 200),
      bio: String(body.bio || '').slice(0, 2000),
      business_registration: String(body.business_registration || '').slice(0, 120)
    },
    address: {
      street: String(body.address_street || '').slice(0, 200),
      city: String(body.address_city || '').slice(0, 120),
      postal_code: String(body.address_postal_code || '').slice(0, 40),
      country: String(body.address_country || '').slice(0, 120)
    }
  };
}

function onboardingPayloads(body) {
  const sellerType = allowed(body.seller_type, SELLER_TYPES, 'business');
  const identity = {
    business_name: trimmed(body.business_name, 200),
    display_name: trimmed(body.display_name, 200),
    bio: trimmed(body.bio, 2000),
    seller_type: sellerType,
    business_registration: trimmed(body.business_registration, 120)
  };
  for (const [key, value] of Object.entries(identity)) {
    // An emptied registration number is sent, so that Laravel clears it. It keeps what is left out.
    if (value === '' && key !== 'business_registration') delete identity[key];
  }

  const businessAddress = {
    street: trimmed(body.address_street, 200),
    city: trimmed(body.address_city, 120),
    postal_code: trimmed(body.address_postal_code, 40),
    country: trimmed(body.address_country, 120)
  };
  for (const [key, value] of Object.entries(businessAddress)) {
    if (value === '') delete businessAddress[key];
  }

  return { sellerType, identity, businessAddress };
}

function rememberOnboardingForm(req, state, errorKeys = [], errorFieldFor = {}) {
  if (!req.session) return;
  req.session[onboardingFormSessionKey(req)] = { ...state, errorKeys, errorFieldFor };
}

// The optional seller photos. Only one file per field reaches Laravel.
function onboardingPhotoFiles(req) {
  return {
    avatar: filesFrom(req, 'avatar')[0] || null,
    cover: filesFrom(req, 'cover_image')[0] || null
  };
}

async function uploadOnboardingPhoto(token, field, file) {
  const result = await uploadMerchantOnboardingImage(token, field, {
    buffer: await fs.readFile(file.filepath),
    filename: String(file.originalFilename || '').trim() || 'seller-photo',
    contentType: String(file.mimetype || '').trim() || 'application/octet-stream'
  });
  const data = result && typeof result === 'object' && result.data && typeof result.data === 'object' ? result.data : result;
  const url = data && typeof data.url === 'string' ? data.url.trim() : '';
  if (!url) throw new Error('Seller photo upload returned no address');
  return url;
}

function reportFormSessionKey(req, id) {
  const tenantSlug = trimmed(
    req.accessibleRouting?.tenant?.slug
      || req.accessibleRouting?.tenantSlug
      || 'default'
  );
  return `marketplaceReportForm:${tenantSlug}:${id}`;
}

function reportFormValues(body) {
  return {
    reason: allowed(body.reason, REPORT_REASONS, ''),
    description: String(body.description || '').slice(0, 5000)
  };
}

function rememberReportForm(req, id, values, errors) {
  if (!req.session) return;
  req.session[reportFormSessionKey(req, id)] = { values, errors };
}

function apiReportError(error) {
  if (error instanceof ApiError && error.status === 422) {
    const message = trimmed(error.message, 2000);
    if (message && message !== 'API request failed') {
      return { field: 'description', text: message };
    }
  }
  return null;
}

router.post('/create', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const defaultCurrency = tenantCurrency(req);
  const payload = listingPayload(req.body, defaultCurrency);
  const values = listingFormValues(req.body, defaultCurrency);
  const validationErrors = listingValidationErrorKeys(payload);
  // Optional photos chosen on the create form (multipart; see server.js). Checked with
  // the other fields so a wrong file type is reported before the listing exists.
  const photos = filesFrom(req);
  // Optional video (React: one MP4, WebM or MOV up to 50MB), uploaded once the listing exists.
  const videoFiles = marketplaceHelpers.allVideoFiles(req);
  const video = marketplaceHelpers.videoFileFrom(req);
  const discardFiles = () => Promise.all([removeFiles(photos), marketplaceHelpers.removeVideoFiles(videoFiles)]);

  if (isCategoryRefresh(req.body)) {
    await discardFiles();
    rememberListingForm(req, 'create', values, []);
    return redirectTo(res, '/marketplace/create#template-fields');
  }

  // A description of the photo for screen-reader users; it describes one photo only.
  const photoAlt = photoAltFrom(req.body);
  const photoError = photos.length > 0 ? photoProblem(photos, photoAlt) : '';
  if (photoError) validationErrors.push(photoError);
  const videoError = video ? marketplaceHelpers.videoProblem(video) : '';
  if (videoError) validationErrors.push(videoError);

  let template;
  try {
    template = await categoryTemplateCheck(token, req.body);
  } catch (error) {
    await discardFiles();
    if (redirectOnAuthError(error, res)) return undefined;
    throw error;
  }
  validationErrors.push(...template.errors);
  if (template.templateData !== undefined) payload.template_data = template.templateData;

  if (validationErrors.length > 0) {
    await discardFiles();
    rememberListingForm(req, 'create', values, validationErrors);
    return redirectTo(res, '/marketplace/create?status=listing-validation');
  }

  try {
    const result = await callApi(token, 'POST', '/listings', payload);
    const id = resultId(result);
    // Laravel signals a moderated community by returning meta.notice on the 201:
    // the listing exists but only the seller can see it until a moderator
    // approves it. Saying just "created" here told sellers their listing was
    // public when it was not.
    const pendingModeration = Boolean(result && result.meta && result.meta.notice);
    if (id && photos.length > 0) {
      try {
        await uploadListingPhotos(token, id, photos, photoAlt);
      } catch (uploadError) {
        if (redirectOnAuthError(uploadError, res)) return undefined;
        // The listing exists; only the photos failed. Send the seller to the photos
        // page to try again, never back to a create form that would duplicate it.
        await marketplaceHelpers.removeVideoFiles(videoFiles);
        return redirectTo(res, `/marketplace/${id}/photos?status=created-photos-failed`);
      }
    }
    if (id && video) {
      try {
        await marketplaceHelpers.uploadListingVideo(token, id, video);
      } catch (uploadError) {
        if (redirectOnAuthError(uploadError, res)) return undefined;
        // As with photos: the listing exists, so never send the seller back to create it.
        return redirectTo(res, `/marketplace/${id}/video?status=created-video-failed`);
      }
    }
    await marketplaceHelpers.removeVideoFiles(videoFiles);
    return redirectTo(res, listingRedirect(id || 'mine', pendingModeration ? 'listing-created-pending' : 'listing-created'));
  } catch (error) {
    await discardFiles();
    if (redirectOnAuthError(error, res)) return undefined;
    rememberListingForm(req, 'create', values, ['govuk_alpha_commerce.listing_form.error_create']);
    return redirectTo(res, '/marketplace/create?status=listing-create-failed');
  }
}));

router.post('/:id(\\d+)/update', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const defaultCurrency = tenantCurrency(req);
  const payload = listingPayload(req.body, defaultCurrency, { includeStatus: false });
  const values = listingFormValues(req.body, defaultCurrency);
  if (isCategoryRefresh(req.body)) {
    rememberListingForm(req, `edit:${id}`, values, []);
    return redirectTo(res, `/marketplace/${id}/edit#template-fields`);
  }
  const validationErrors = listingValidationErrorKeys(payload);
  const template = await categoryTemplateCheck(token, req.body, { isUpdate: true });
  validationErrors.push(...template.errors);
  if (template.templateData !== undefined) payload.template_data = template.templateData;
  if (validationErrors.length > 0) {
    rememberListingForm(req, `edit:${id}`, values, validationErrors);
    return redirectTo(res, `/marketplace/${id}/edit?status=listing-validation`);
  }

  try {
    await callApi(token, 'PUT', `/listings/${encodeURIComponent(id)}`, payload);
    return redirectTo(res, listingRedirect(id, 'listing-saved'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberListingForm(req, `edit:${id}`, values, ['govuk_alpha_commerce.listing_form.error_update']);
    return redirectTo(res, `/marketplace/${id}/edit?status=listing-save-failed`);
  }
}));

// "Are you sure?" interstitial for the permanent listing delete (GDS pattern);
// the manage page links here rather than POSTing directly, so a stray click no
// longer deletes a listing outright.
router.get('/:id(\\d+)/delete', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const t = res.locals.t;
  return res.render('confirm-delete', {
    title: t('govuk_alpha_commerce.my_listings.delete_confirm_heading'),
    activeNav: 'explore',
    confirmHeading: t('govuk_alpha_commerce.my_listings.delete_confirm_heading'),
    confirmWarning: t('govuk_alpha_commerce.my_listings.delete_warning'),
    confirmButton: t('ux.confirm_delete_button'),
    confirmAction: `/marketplace/${id}/delete`,
    cancelHref: '/marketplace/mine',
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.post('/:id(\\d+)/delete', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'DELETE',
    `/listings/${id}`,
    undefined,
    mineRedirect('deleted'),
    mineRedirect('delete-failed')
  );
}));

router.post('/:id(\\d+)/renew', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const durationDays = positiveInteger(req.body.duration_days);
  const payload = durationDays === null ? undefined : { duration_days: Math.min(durationDays, 90) };
  return runAction(
    req,
    res,
    'POST',
    `/listings/${id}/renew`,
    payload,
    mineRedirect('renewed'),
    mineRedirect('renew-failed')
  );
}));

router.post('/:id(\\d+)/save', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'POST',
    `/listings/${id}/save`,
    undefined,
    listingRedirect(id, 'saved'),
    listingRedirect(id, 'save-failed')
  );
}));

router.post('/:id(\\d+)/unsave', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const success = trimmed(req.body.redirect_to) === 'saved'
    ? '/marketplace/saved?status=unsaved'
    : listingRedirect(id, 'unsaved');
  return runAction(
    req,
    res,
    'DELETE',
    `/listings/${id}/save`,
    undefined,
    success,
    listingRedirect(id, 'unsave-failed')
  );
}));

router.post('/:id(\\d+)/buy', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const fail = (messageKey, target, message = '') => {
    req.session[directBuyErrorSessionKey(id)] = {
      messageKey,
      // Laravel's own reason for a refused order (not enough credits, sold out,
      // safeguarding...), shown instead of the generic line as React does.
      message,
      target,
      oldInput: {
        quantity: trimmed(req.body.quantity, 20),
        delivery_notes: trimmed(req.body.delivery_notes, 500),
        delivery_choice: trimmed(req.body.delivery_choice, 100),
        pickup_slot_id: trimmed(req.body.pickup_slot_id, 20),
        payment_method: trimmed(req.body.payment_method, 30)
      }
    };
    return redirectTo(res, `/marketplace/${id}/buy`);
  };
  const idempotencyKey = trimmed(req.body.idempotency_key, 100);
  const expectedKey = trimmed(req.session && req.session[directBuySessionKey(id)], 100);
  if (idempotencyKey.length < 16 || !expectedKey || !matchingKey(idempotencyKey, expectedKey)) {
    return fail('govuk_alpha_commerce.buy.error_generic', 'quantity');
  }
  // Quantity is a text box, so "abc", 0 or 5000 can arrive. A purchase must never quietly
  // become a purchase of 1: a blank box means 1, anything typed must be a whole number 1-999.
  const typedQuantity = trimmed(req.body.quantity);
  // MarketplaceOrderController accepts 1-100.
  if (typedQuantity !== '' && (positiveInteger(typedQuantity) === null || positiveInteger(typedQuantity) > 100)) {
    return fail('govuk_alpha_commerce.buy.error_generic', 'quantity');
  }

  let listing;
  let shippingOptions = [];
  let pickupSlots = [];
  try {
    const listingResult = await callApi(token, 'GET', `/listings/${encodeURIComponent(id)}`);
    listing = dataFrom(listingResult) || {};
    const listingPriceType = trimmed(listing.price_type);
    const listingMoney = decimalNumber(listing.price);
    const listingCredits = decimalNumber(listing.time_credit_price);
    const purchasable = trimmed(listing.status) === 'active'
      && ((listingPriceType === 'fixed' && listingMoney > 0) || listingPriceType === 'free' || listingCredits > 0);
    if (checked(listing.is_own || listing.is_owner || listing.owned_by_current_user) || !purchasable) {
      return fail('govuk_alpha_commerce.buy.error_generic', 'quantity');
    }
    const sellerId = positiveInteger(listing.user && listing.user.id) || positiveInteger(listing.user_id);
    const deliveryMethod = trimmed(listing.delivery_method) || 'pickup';
    const [shippingResult, slotsResult] = await Promise.all([
      sellerId && ['shipping', 'both'].includes(deliveryMethod)
        ? callApi(token, 'GET', `/sellers/${encodeURIComponent(sellerId)}/shipping-options`).catch(() => ({ data: [] }))
        : Promise.resolve({ data: [] }),
      callApi(token, 'GET', `/listings/${encodeURIComponent(id)}/pickup-slots`).catch(() => ({ data: [] }))
    ]);
    shippingOptions = Array.isArray(dataFrom(shippingResult)) ? dataFrom(shippingResult) : [];
    const hasCashCheckout = listingPriceType === 'fixed' && listingMoney > 0;
    if (listingPriceType === 'free' || (listingCredits > 0 && !hasCashCheckout)) {
      shippingOptions = shippingOptions.filter((row) => decimalNumber(row && row.price) <= 0);
    }
    pickupSlots = Array.isArray(dataFrom(slotsResult)) ? dataFrom(slotsResult) : [];
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return fail('govuk_alpha_commerce.buy.error_generic', 'quantity');
  }

  const quantity = positiveInteger(req.body.quantity) || 1;
  const priceType = trimmed(listing.price_type);
  const money = decimalNumber(listing.price);
  const credits = decimalNumber(listing.time_credit_price);
  const isHybrid = priceType === 'fixed' && money > 0 && credits > 0;
  const paymentMethod = isHybrid
    ? trimmed(req.body.payment_method)
    : (credits > 0 ? 'time_credits' : (priceType === 'free' ? 'free' : 'cash'));
  if (isHybrid && !['cash', 'time_credits'].includes(paymentMethod)) {
    return fail('govuk_alpha_commerce.buy.payment_method_required', 'payment_method');
  }
  const payload = {
    listing_id: id,
    quantity,
    idempotency_key: idempotencyKey,
    payment_method: paymentMethod
  };

  const deliveryNotes = trimmed(req.body.delivery_notes, 500);
  if (deliveryNotes !== '') {
    payload.delivery_notes = deliveryNotes;
  }

  const deliveryMethod = trimmed(listing.delivery_method) || 'pickup';
  const choice = trimmed(req.body.delivery_choice, 100);
  let isPickup = false;
  if (deliveryMethod === 'pickup') {
    payload.shipping_method = 'pickup';
    isPickup = true;
  } else if (deliveryMethod === 'community_delivery') {
    // 🔴 This branch did not exist, so no `shipping_method` was sent at all and the
    // order stored NULL — while reporting success to the buyer. Every method in
    // MarketplaceCommunityDeliveryService requires `shipping_method` to equal
    // 'community_delivery', so the order could never receive a delivery offer: the
    // purchase looked fine and was permanently unfulfillable.
    payload.shipping_method = 'community_delivery';
  } else if (deliveryMethod === 'both' && choice === 'pickup') {
    payload.shipping_method = 'pickup';
    isPickup = true;
  } else if (['shipping', 'both'].includes(deliveryMethod)) {
    const match = choice.match(/^shipping:(\d+)$/);
    const option = match && shippingOptions.find((row) => positiveInteger(row && row.id) === Number(match[1]));
    if (!option) return fail('govuk_alpha_commerce.buy.delivery_option_required', 'delivery_choice');
    if (paymentMethod !== 'cash' && decimalNumber(option.price) > 0) {
      return fail('govuk_alpha_commerce.buy.delivery_option_cash_only', 'delivery_choice');
    }
    payload.shipping_option_id = Number(match[1]);
  }

  const pickupSlotId = positiveInteger(req.body.pickup_slot_id);
  if (isPickup && (pickupSlots.length > 0 || pickupSlotId)) {
    const validSlot = pickupSlots.some((row) => positiveInteger(row && row.id) === pickupSlotId);
    if (!pickupSlotId || !validSlot) {
      return fail('govuk_alpha_commerce.buy.pickup_slot_required', 'pickup_slot_id');
    }
    payload.pickup_slot_id = pickupSlotId;
  }
  try {
    await callApi(token, 'POST', '/orders', payload);
    req.session[directBuyCompletedSessionKey(id)] = true;
    return redirectTo(res, '/marketplace/orders?status=ordered');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const status = Number(error && error.status);
    const reason = status >= 400 && status < 500 ? refusalMessageOf(error) : '';
    return fail('govuk_alpha_commerce.buy.error_generic', 'quantity', reason);
  }
}));

router.post('/offers/:id(\\d+)/buy', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const fail = (messageKey, target = 'delivery_choice') => {
    req.session[acceptedOfferErrorSessionKey(id)] = {
      messageKey,
      target,
      oldInput: {
        delivery_notes: trimmed(req.body.delivery_notes, 500),
        delivery_choice: trimmed(req.body.delivery_choice, 100),
        pickup_slot_id: trimmed(req.body.pickup_slot_id, 20)
      }
    };
    return redirectTo(res, `/marketplace/offers/${id}/buy`);
  };
  const idempotencyKey = trimmed(req.body.idempotency_key, 100);
  const expectedKey = trimmed(req.session && req.session[acceptedOfferSessionKey(id)], 100);
  if (idempotencyKey.length < 16 || !expectedKey || !matchingKey(idempotencyKey, expectedKey)) {
    return fail('govuk_alpha_commerce.buy.error_generic', 'quantity');
  }
  let offer;
  let listing;
  let shippingOptions = [];
  let pickupSlots = [];
  try {
    // 🔴 Walk the pages of sent offers (26 Oct 2026). One page of 50 meant a buyer with
    // more than 50 offers could never pay for one the seller had already accepted.
    let cursor = '';
    for (let page = 0; page < 20 && !offer; page += 1) {
      const offersResult = await callApi(token, 'GET', `/my-offers/sent?per_page=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      const offers = Array.isArray(dataFrom(offersResult)) ? dataFrom(offersResult) : [];
      offer = offers.find((row) => positiveInteger(row && row.id) === id && trimmed(row && row.status) === 'accepted');
      const meta = offersResult && typeof offersResult === 'object' && offersResult.meta ? offersResult.meta : {};
      const next = trimmed(meta.cursor, 2048);
      if (offer || !meta.has_more || !next || next === cursor) break;
      cursor = next;
    }
    if (!offer) return fail('govuk_alpha_commerce.buy.error_generic', 'quantity');
    const authoritativeListingId = positiveInteger(offer.marketplace_listing_id || offer.listing_id || (offer.listing && offer.listing.id));
    if (!authoritativeListingId) return fail('govuk_alpha_commerce.buy.error_generic', 'quantity');
    const listingResult = await callApi(token, 'GET', `/listings/${encodeURIComponent(authoritativeListingId)}?offer_id=${id}`);
    listing = dataFrom(listingResult) || {};
    listing.id = authoritativeListingId;
    const sellerId = positiveInteger(listing.user && listing.user.id) || positiveInteger(listing.user_id);
    const [shippingResult, slotsResult] = await Promise.all([
      sellerId && ['shipping', 'both'].includes(trimmed(listing.delivery_method) || 'pickup')
        ? callApi(token, 'GET', `/sellers/${encodeURIComponent(sellerId)}/shipping-options`).catch(() => ({ data: [] }))
        : Promise.resolve({ data: [] }),
      callApi(token, 'GET', `/listings/${encodeURIComponent(authoritativeListingId)}/pickup-slots?offer_id=${id}`).catch(() => ({ data: [] }))
    ]);
    shippingOptions = Array.isArray(dataFrom(shippingResult)) ? dataFrom(shippingResult) : [];
    pickupSlots = Array.isArray(dataFrom(slotsResult)) ? dataFrom(slotsResult) : [];
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    return fail('govuk_alpha_commerce.buy.error_generic', 'quantity');
  }
  const listingId = listing.id;
  const payload = { listing_id: listingId, offer_id: id, quantity: 1, idempotency_key: idempotencyKey, payment_method: 'cash' };
  const notes = trimmed(req.body.delivery_notes, 500);
  if (notes) payload.delivery_notes = notes;
  const choice = trimmed(req.body.delivery_choice, 100);
  const deliveryMethod = trimmed(listing.delivery_method) || 'pickup';
  let isPickup = false;
  if (deliveryMethod === 'pickup' || (deliveryMethod === 'both' && choice === 'pickup')) {
    payload.shipping_method = 'pickup';
    isPickup = true;
  } else if (['shipping', 'both'].includes(deliveryMethod)) {
    const shippingMatch = choice.match(/^shipping:(\d+)$/);
    const validOption = shippingMatch && shippingOptions.some((row) => positiveInteger(row && row.id) === Number(shippingMatch[1]));
    if (!validOption) return fail('govuk_alpha_commerce.buy.delivery_option_required');
    payload.shipping_option_id = Number(shippingMatch[1]);
  }
  const pickupSlotId = positiveInteger(req.body.pickup_slot_id);
  if (isPickup && (pickupSlots.length > 0 || pickupSlotId)) {
    const validSlot = pickupSlots.some((row) => positiveInteger(row && row.id) === pickupSlotId);
    if (!pickupSlotId || !validSlot) return fail('govuk_alpha_commerce.buy.pickup_slot_required', 'pickup_slot_id');
    payload.pickup_slot_id = pickupSlotId;
  }
  try {
    await callApi(token, 'POST', '/orders', payload);
    req.session[acceptedOfferCompletedSessionKey(id)] = true;
    return redirectTo(res, '/marketplace/orders?status=ordered');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const status = Number(error && error.status);
    const reason = status >= 400 && status < 500 ? refusalMessageOf(error) : '';
    return fail('govuk_alpha_commerce.buy.error_generic', 'quantity', reason);
  }
}));

router.post('/:id(\\d+)/offer', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const oldInput = {
    amount: trimmed(req.body.amount, 50),
    message: trimmed(req.body.message, 500)
  };
  const amount = decimalNumber(req.body.amount);
  if (amount <= 0) {
    req.session[offerFormSessionKey(id)] = oldInput;
    return redirectTo(res, `/marketplace/${id}/offer?status=offer-amount-invalid`);
  }

  const payload = { amount };
  const message = trimmed(req.body.message, 500);
  if (message !== '') {
    payload.message = message;
  }

  try {
    await callApi(token, 'POST', `/listings/${encodeURIComponent(id)}/offers`, payload);
    delete req.session[offerFormSessionKey(id)];
    return redirectTo(res, '/marketplace/offers?status=offer-sent');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    req.session[offerFormSessionKey(id)] = oldInput;
    rememberRefusalForPage(req, `/marketplace/${id}/offer`, error);
    return redirectTo(res, `/marketplace/${id}/offer?status=offer-failed`);
  }
}));

router.post('/:id(\\d+)/report', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const values = reportFormValues(req.body);
  const errors = [];
  if (values.reason === '') {
    errors.push({ field: 'reason', key: 'govuk_alpha_commerce.report.error_reason' });
  }
  if (trimmed(values.description) === '') {
    errors.push({ field: 'description', key: 'govuk_alpha_commerce.report.error_description' });
  }
  if (errors.length > 0) {
    rememberReportForm(req, id, values, errors);
    return redirectTo(res, `/marketplace/${id}/report`);
  }

  try {
    await callMarketplaceApi(token, 'POST', `/listings/${encodeURIComponent(id)}/report`, {
      reason: values.reason,
      description: trimmed(values.description, 5000)
    });
    delete req.session[reportFormSessionKey(req, id)];
    return redirectTo(res, listingRedirect(id, 'reported'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const validationError = apiReportError(error);
    if (validationError) {
      rememberReportForm(req, id, values, [validationError]);
      return redirectTo(res, `/marketplace/${id}/report`);
    }
    return redirectTo(res, listingRedirect(id, 'report-failed'));
  }
}));

router.post('/offers/:id(\\d+)/accept', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'PUT',
    `/offers/${id}/accept`,
    undefined,
    offersRedirect('received', 'accepted'),
    offersRedirect('received', 'accept-failed')
  );
}));

// 🔴 The BUYER accepting the seller's counter. Distinct from /accept, which is the
// SELLER accepting the buyer's original amount: only `acceptCounter()` promotes
// `counter_amount`, so routing a countered offer through /accept sold at the lower
// price. Redirects to the `sent` tab because this is the buyer's own list.
router.post('/offers/:id(\\d+)/accept-counter', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'PUT',
    `/offers/${id}/accept-counter`,
    undefined,
    offersRedirect('sent', 'accepted'),
    offersRedirect('sent', 'accept-failed')
  );
}));

// The SELLER countering a pending offer with an amount and an optional message, as
// React's MyOffersPage does (PUT offers/{id}/counter; the API requires amount >= 0.01
// and a message of at most 500 characters). The buyer then accepts via /accept-counter.
router.post('/offers/:id(\\d+)/counter', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const amountText = trimmed(req.body.counter_amount, 32);
  const amount = Number(amountText);
  if (!/^\d+(?:\.\d{1,2})?$/.test(amountText) || !Number.isFinite(amount) || amount <= 0) {
    return redirectTo(res, offersRedirect('received', 'counter-amount-invalid'));
  }
  const message = trimmed(req.body.counter_message, 500);
  return runAction(
    req,
    res,
    'PUT',
    `/offers/${id}/counter`,
    message ? { amount, message } : { amount },
    offersRedirect('received', 'countered'),
    offersRedirect('received', 'counter-failed')
  );
}));

router.post('/offers/:id(\\d+)/decline', asyncRoute(async (req, res) => {
  if (confirmFirst(req, res, 'decline_offer', { cancelHref: '/marketplace/offers', button: 'govuk_alpha_commerce.offers.decline' })) return undefined;
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'PUT',
    `/offers/${id}/decline`,
    undefined,
    offersRedirect('received', 'declined'),
    offersRedirect('received', 'decline-failed')
  );
}));

router.post('/offers/:id(\\d+)/withdraw', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'DELETE',
    `/offers/${id}`,
    undefined,
    offersRedirect('sent', 'withdrawn'),
    offersRedirect('sent', 'withdraw-failed')
  );
}));

router.post('/orders/:id(\\d+)/ship', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const payload = {};
  const trackingNumber = trimmed(req.body.tracking_number, 255);
  if (trackingNumber !== '') {
    payload.tracking_number = trackingNumber;
  }
  const trackingUrl = trimmed(req.body.tracking_url, 500);
  if (trackingUrl !== '') {
    payload.tracking_url = trackingUrl;
  }
  const shippingMethod = trimmed(req.body.shipping_method, 100);
  if (shippingMethod !== '') {
    payload.shipping_method = shippingMethod;
  }

  return runAction(
    req,
    res,
    'PUT',
    `/orders/${id}/ship`,
    payload,
    '/marketplace/sales?status=shipped',
    '/marketplace/sales?status=ship-failed'
  );
}));

router.post('/orders/:id(\\d+)/confirm', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'PUT',
    `/orders/${id}/confirm-delivery`,
    undefined,
    '/marketplace/orders?status=confirmed',
    '/marketplace/orders?status=confirm-failed'
  );
}));

router.post('/orders/:id(\\d+)/cancel', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  // Laravel requires a reason, and React asks the member for one. Until 29 Oct 2026
  // a blank reason was replaced with an English sentence the member never wrote.
  const reason = trimmed(req.body.reason, 500);
  if (!reason) return redirectTo(res, ordersRedirect(req, 'cancel-reason-invalid'));
  return runAction(
    req,
    res,
    'PUT',
    `/orders/${id}/cancel`,
    { reason },
    ordersRedirect(req, 'cancelled'),
    ordersRedirect(req, 'cancel-failed')
  );
}));

router.post('/orders/:id(\\d+)/pay', (req, res) => {
  if (!tokenFrom(req)) return redirectTo(res, loginRedirect());

  // Laravel's accessible flow creates a hosted Stripe Checkout Session and
  // 303-redirects to it. The current Laravel API only exposes PaymentIntent
  // creation, whose client_secret cannot be used by this no-JS route. Do not
  // create and discard an intent or claim that payment started. Use Laravel's
  // localized generic start failure instead of pay-unavailable, whose source
  // copy would incorrectly blame a seller who may already be fully onboarded.
  return redirectTo(res, '/marketplace/orders?status=pay-failed');
});

router.post('/orders/:id(\\d+)/rate', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const rating = positiveInteger(req.body.rating);
  if (rating === null || rating < 1 || rating > 5) {
    return redirectTo(res, ordersRedirect(req, 'rate-invalid'));
  }

  try {
    await callApi(token, 'POST', `/orders/${encodeURIComponent(id)}/rate`, {
      rating,
      comment: trimmed(req.body.comment, 1000),
      is_anonymous: checked(req.body.is_anonymous)
    });
    return redirectTo(res, ordersRedirect(req, 'rated'));
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    const code = apiErrorCode(error);
    if (code === 'SAFEGUARDING_POLICY_UNAVAILABLE') {
      return redirectTo(res, ordersRedirect(req, 'rate-safeguarding-unavailable'));
    }
    if (['SAFEGUARDING_CONTACT_RESTRICTED', 'SAFEGUARDING_INTERACTION_NOT_ALLOWED'].includes(code)) {
      return redirectTo(res, ordersRedirect(req, 'rate-safeguarding-restricted'));
    }
    return redirectTo(res, ordersRedirect(req, 'rate-failed'));
  }
}));

router.post('/onboarding', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const state = onboardingFormState(req.body);
  const { sellerType, identity, businessAddress } = onboardingPayloads(req.body);
  const { openingHours, invalidDay } = onboardingOpeningHours(req.body);
  const photos = onboardingPhotoFiles(req);
  const chosenPhotos = [photos.avatar, photos.cover].filter(Boolean);
  const errorKeys = [];
  const errorFieldFor = {};
  if (sellerType === 'business' && !identity.business_name) {
    errorKeys.push('govuk_alpha_commerce.onboarding.error_business_name');
  }
  if (!identity.display_name) {
    errorKeys.push('govuk_alpha_commerce.onboarding.error_display_name');
  }
  if (invalidDay) {
    errorKeys.push('govuk_alpha_commerce.onboarding.error_hours');
    errorFieldFor['govuk_alpha_commerce.onboarding.error_hours'] = `hours_${invalidDay}_open`;
  }
  // Step 3 needs a profile photo; a cover on its own would be refused there.
  if (photos.cover && !photos.avatar) {
    errorKeys.push('govuk_alpha_commerce.onboarding.error_cover_needs_photo');
    errorFieldFor['govuk_alpha_commerce.onboarding.error_cover_needs_photo'] = 'avatar';
  }
  for (const [field, file] of [['avatar', photos.avatar], ['cover_image', photos.cover]]) {
    const problem = file ? photoProblem([file]) : '';
    if (problem && !errorKeys.includes(problem)) {
      errorKeys.push(problem);
      errorFieldFor[problem] = field;
    }
  }
  if (errorKeys.length > 0) {
    await removeFiles(chosenPhotos);
    rememberOnboardingForm(req, state, errorKeys, errorFieldFor);
    return redirectTo(res, '/marketplace/onboarding');
  }

  try {
    await callMerchantOnboardingApi(token, 'POST', '/step-1', identity);
    const step2 = {};
    if (Object.keys(businessAddress).length > 0) step2.business_address = businessAddress;
    if (openingHours) step2.opening_hours = openingHours;
    if (Object.keys(step2).length > 0) await callMerchantOnboardingApi(token, 'POST', '/step-2', step2);
    // Photos are optional (React skips step 3 without one, and completing does
    // not need it), so step 3 runs only when a profile photo was chosen.
    if (photos.avatar) {
      const step3 = { avatar_url: await uploadOnboardingPhoto(token, 'avatar', photos.avatar) };
      if (photos.cover) step3.cover_image_url = await uploadOnboardingPhoto(token, 'cover_image', photos.cover);
      await callMerchantOnboardingApi(token, 'POST', '/step-3', step3);
    }
    await callMerchantOnboardingApi(token, 'POST', '/complete');
    delete req.session[onboardingFormSessionKey(req)];
    return redirectTo(res, '/marketplace/onboarding?status=onboarding-complete');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberOnboardingForm(req, state);
    return redirectTo(res, '/marketplace/onboarding?status=onboarding-failed');
  } finally {
    await removeFiles(chosenPhotos);
  }
}));

router.post('/slots', asyncRoute(async (req, res) => runAction(
  req,
  res,
  'POST',
  '/seller/pickup-slots',
  pickupSlotPayload(req.body),
  '/marketplace/slots?status=slot-created',
  '/marketplace/slots?status=slot-create-failed'
)));

router.post('/slots/scan', asyncRoute(async (req, res) => {
  if (!tokenFrom(req)) return redirectTo(res, loginRedirect());
  const qrCode = trimmed(req.body.qr_code, 64);
  if (qrCode === '') {
    return redirectTo(res, '/marketplace/slots?status=pickup-scan-failed');
  }

  return runAction(
    req,
    res,
    'POST',
    '/seller/pickup-scan',
    { qr_code: qrCode },
    '/marketplace/slots?status=pickup-confirmed',
    '/marketplace/slots?status=pickup-scan-failed'
  );
}));

router.post('/slots/:id(\\d+)/update', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'PUT',
    `/seller/pickup-slots/${id}`,
    pickupSlotPayload(req.body, { defaultActive: false }),
    `/marketplace/slots/${id}/edit?status=slot-saved`,
    `/marketplace/slots/${id}/edit?status=slot-save-failed`
  );
}));

router.post('/slots/:id(\\d+)/delete', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'DELETE',
    `/seller/pickup-slots/${id}`,
    undefined,
    '/marketplace/slots?status=slot-deleted',
    '/marketplace/slots?status=slot-delete-failed'
  );
}));

router.post('/coupons/new', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const values = couponFormValues(req.body);
  const errors = couponValidationErrors(req.body);
  const payload = couponPayload(req.body);
  if (errors.length > 0) {
    rememberCouponForm(req, 'create', values, errors);
    return redirectTo(res, '/marketplace/coupons/new');
  }

  try {
    await callApi(token, 'POST', '/seller/coupons', payload);
    delete req.session[couponFormSessionKey(req, 'create')];
    return redirectTo(res, '/marketplace/coupons?status=coupon-created');
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    rememberCouponForm(req, 'create', values, [
      apiCouponError(error, 'govuk_alpha_commerce.coupons.error_create')
    ]);
    return redirectTo(res, '/marketplace/coupons/new');
  }
}));

router.post('/coupons/:id(\\d+)/update', asyncRoute(async (req, res) => {
  const token = tokenFrom(req);
  if (!token) return redirectTo(res, loginRedirect());
  const id = Number(req.params.id);
  const values = couponFormValues(req.body);
  const errors = couponValidationErrors(req.body);
  // Update: `applies_to` is omitted so the seller's own scope survives — see couponPayload.
  const payload = couponPayload(req.body, true);
  if (errors.length > 0) {
    rememberCouponForm(req, `edit:${id}`, values, errors);
    return redirectTo(res, `/marketplace/coupons/${id}/edit`);
  }

  try {
    await callApi(token, 'PUT', `/seller/coupons/${encodeURIComponent(id)}`, payload);
    delete req.session[couponFormSessionKey(req, `edit:${id}`)];
    return redirectTo(res, `/marketplace/coupons/${id}/edit?status=coupon-saved`);
  } catch (error) {
    if (redirectOnAuthError(error, res)) return undefined;
    if (error instanceof ApiError && error.status === 422) {
      rememberCouponForm(req, `edit:${id}`, values, [
        apiCouponError(error, 'govuk_alpha_commerce.coupons.status_coupon_save_failed')
      ]);
      return redirectTo(res, `/marketplace/coupons/${id}/edit`);
    }
    rememberCouponForm(req, `edit:${id}`, values);
    return redirectTo(res, `/marketplace/coupons/${id}/edit?status=coupon-save-failed`);
  }
}));

router.post('/coupons/:id(\\d+)/delete', asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  return runAction(
    req,
    res,
    'DELETE',
    `/seller/coupons/${id}`,
    undefined,
    '/marketplace/coupons?status=coupon-deleted',
    '/marketplace/coupons?status=coupon-delete-failed'
  );
}));

module.exports = router;
// Exposed for unit tests (attached to the router function so `require()` still returns the
// mountable router unchanged).
module.exports.pickupSlotPayload = pickupSlotPayload;
