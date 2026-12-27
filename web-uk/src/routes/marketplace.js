// Copyright (c) 2024-2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const express = require('express');
const fs = require('fs/promises');
const { randomUUID } = require('node:crypto');
const { ApiError, callMarketplaceApi, callMerchantOnboardingApi, uploadMarketplaceListingVideo } = require('../lib/api');
const { flagEnabled, resolveBackendMediaUrl } = require('../lib/accessible-shell');
const { createTranslator, formatLocaleNumber } = require('../lib/localization');
const { getRequestProfile } = require('../lib/request-profile');
const { asyncRoute } = require('../lib/routeHelpers');
const { splitDate, splitDateTime } = require('../lib/date-input');
const { getRequestIntlLocale } = require('../lib/request-intl-locale');
const { translateForRequest } = require('../lib/request-translator');
const { htmlToPlainText } = require('../lib/html-sanitizer');
const { humanizeLabel } = require('../lib/humanize-label');
const { formatRequestList } = require('../lib/list-format');

const { registerDetailTranslation, detailTranslationLocals } = require('../lib/ugc-translation');
const router = express.Router();
const detailTranslation = {
  load: async (req, res, token) => await loadListing(token, req.params.id),
  spec: item => ({ type: 'marketplace_listing', id: item.id, fields: { title: item.title || '', body: item.description || '' } }),
  href: item => `/marketplace/${item.id}`,
};
registerDetailTranslation(router, detailTranslation);
// Show Laravel's reason for a refused marketplace action on the page it
// redirected to (lib/api-refusal.js); React shows the same message.
router.use(require('../lib/api-refusal').exposePageRefusal('/marketplace'));
// 🔴 Pinned to English ON PURPOSE, and only for the `translate = fallbackTranslator`
// default parameters below, which callers override with res.locals.t. Anything that
// formats a value for display must use translateForRequest() instead — this translator
// renders English to every member whatever language they chose.
const fallbackTranslator = createTranslator('en');

router.use((req, res, next) => {
  const tenant = req.accessibleRouting?.tenant;
  res.locals.marketplaceCouponsEnabled = tenant && typeof tenant === 'object'
    ? flagEnabled(tenant, 'merchant_coupons', 'features', true)
    : true;
  next();
});

// `lend` (17 Oct 2026): "Borrow & lend" — the item is lent and comes back, never
// sold. No price, no offers, no posting; the call to action is a message to the owner.
const PRICE_TYPES = ['free', 'lend', 'fixed', 'negotiable', 'contact'];
const CONDITIONS = ['new', 'like_new', 'good', 'fair', 'poor'];
// The listing types the browse endpoint filters on (React PRICE_TYPE_OPTIONS).
const PRICE_TYPE_FILTERS = ['fixed', 'negotiable', 'free', 'lend'];
const DELIVERY_METHODS = ['pickup', 'shipping', 'both', 'community_delivery'];
const REPORT_REASONS = ['counterfeit', 'illegal', 'unsafe', 'misleading', 'discrimination', 'ip_violation', 'other'];
const SELLER_TYPES = ['private', 'business'];
const COUPON_DISCOUNT_TYPES = ['percent', 'fixed', 'bogo'];
const COUPON_STATUSES = ['draft', 'active', 'paused', 'expired'];
const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG',
  'RWF', 'VND', 'VUV', 'XAF', 'XOF', 'XPF'
]);

// 🔴 These three held English words that were rendered straight onto listing cards and
// search results — a member browsing in any of the other ten languages read "Like new",
// "Local pickup", "Open to offers". The translated sets already existed for every value:
// the listing form asks the seller these exact questions, so its options are the same
// vocabulary. Only `community_delivery` has no entry in that set, so it takes the reviewed
// value from the advanced-search set instead; the English is unchanged in all cases.
const PRICE_TYPE_KEYS = {
  fixed: 'govuk_alpha_commerce.listing_form.price_type_fixed',
  negotiable: 'govuk_alpha_commerce.listing_form.price_type_negotiable',
  free: 'govuk_alpha_commerce.listing_form.price_type_free',
  contact: 'govuk_alpha_commerce.listing_form.price_type_contact',
  lend: 'govuk_alpha_commerce.listing_form.price_type_lend'
};
const CONDITION_KEYS = {
  new: 'govuk_alpha_commerce.listing_form.condition_new',
  like_new: 'govuk_alpha_commerce.listing_form.condition_like_new',
  good: 'govuk_alpha_commerce.listing_form.condition_good',
  fair: 'govuk_alpha_commerce.listing_form.condition_fair',
  poor: 'govuk_alpha_commerce.listing_form.condition_poor'
};
const DELIVERY_METHOD_KEYS = {
  pickup: 'govuk_alpha_commerce.listing_form.delivery_pickup',
  shipping: 'govuk_alpha_commerce.listing_form.delivery_shipping',
  both: 'govuk_alpha_commerce.listing_form.delivery_both',
  community_delivery: 'govuk_alpha_commerce.marketplace_advanced.delivery_community_delivery'
};
const REPORT_REASON_LABELS = {
  counterfeit: 'Counterfeit or fake goods',
  illegal: 'Illegal item or activity',
  unsafe: 'Unsafe or dangerous',
  misleading: 'Misleading or a scam',
  discrimination: 'Discriminatory content',
  ip_violation: 'Copies someone else without permission',
  other: 'Something else'
};
const MARKETPLACE_SUCCESS_MESSAGES = {
  saved: 'This item has been saved.',
  unsaved: 'Item removed from your saved list.',
  reported: 'Thank you. Your report has been sent to our team.',
  'listing-created': 'Your listing has been published.',
  'listing-created-pending': 'Your listing has been created and sent for review. Only you can see it until a moderator approves it.',
  'listing-saved': 'Your changes were saved.',
  deleted: 'Your listing was deleted.',
  renewed: 'Your listing was renewed.',
  accepted: 'You accepted the offer.',
  declined: 'You declined the offer.',
  withdrawn: 'You withdrew your offer.',
  'offer-sent': 'Your offer was sent to the seller.',
  ordered: 'Your order was placed.',
  'payment-submitted': 'Thank you. Your payment is being confirmed - your order will update to paid shortly.',
  'payment-cancelled': 'Your card payment was cancelled. Your order is still awaiting payment.',
  shipped: 'The order was marked as shipped.',
  confirmed: 'Delivery confirmed. Thank you.',
  cancelled: 'The order was cancelled.',
  rated: 'Thank you for your rating.',
  'problem-reported': 'Your problem has been reported.',
  'onboarding-complete': 'Your seller details were saved. You can now start selling.',
  'slot-created': 'Pickup slot added.',
  'slot-saved': 'Pickup slot updated.',
  'slot-deleted': 'Pickup slot deleted.',
  'pickup-confirmed': 'Collection confirmed. The order is marked as collected.',
  'coupon-created': 'Your coupon was created.',
  'coupon-saved': 'Your changes were saved.',
  'coupon-deleted': 'Your coupon was deleted.',
  countered: 'Counter-offer sent.',
  'added-to-list': 'The item was added to your wish list.'
};
const MARKETPLACE_SUCCESS_MESSAGE_KEYS = {
  unsaved: 'govuk_alpha_commerce.saved.status_unsaved',
  reported: 'govuk_alpha_commerce.report.status_reported',
  'listing-created': 'govuk_alpha_commerce.listing_form.created',
  'listing-created-pending': 'govuk_alpha_commerce.listing_form.created_pending',
  deleted: 'govuk_alpha_commerce.my_listings.status_deleted',
  renewed: 'govuk_alpha_commerce.my_listings.status_renewed',
  accepted: 'govuk_alpha_commerce.offers.status_accepted_done',
  declined: 'govuk_alpha_commerce.offers.status_declined_done',
  withdrawn: 'govuk_alpha_commerce.offers.status_withdrawn_done',
  'offer-sent': 'govuk_alpha_commerce.offers.status_offer_sent',
  ordered: 'govuk_alpha_commerce.orders.status_ordered',
  'payment-submitted': 'govuk_alpha_commerce.orders.status_payment_submitted',
  'payment-cancelled': 'govuk_alpha_commerce.orders.status_payment_cancelled',
  shipped: 'govuk_alpha_commerce.orders.status_shipped_done',
  confirmed: 'govuk_alpha_commerce.orders.status_confirmed',
  cancelled: 'govuk_alpha_commerce.orders.status_cancelled_done',
  rated: 'govuk_alpha_commerce.orders.status_rated',
  'problem-reported': 'govuk_alpha_commerce.orders.status_problem_reported',
  'onboarding-complete': 'govuk_alpha_commerce.onboarding.status_complete',
  'slot-created': 'govuk_alpha_commerce.slots.status_slot_created',
  'slot-saved': 'govuk_alpha_commerce.slots.status_slot_saved',
  'slot-deleted': 'govuk_alpha_commerce.slots.status_slot_deleted',
  'pickup-confirmed': 'govuk_alpha_commerce.slots.status_pickup_confirmed',
  'coupon-created': 'govuk_alpha_commerce.coupons.status_coupon_created',
  'coupon-saved': 'govuk_alpha_commerce.coupons.status_coupon_saved',
  'coupon-deleted': 'govuk_alpha_commerce.coupons.status_coupon_deleted',
  countered: 'govuk_alpha_commerce.offers.status_countered_done',
  'added-to-list': 'govuk_alpha_commerce.wish_lists.status_added'
};
const MARKETPLACE_ERROR_MESSAGES = {
  'listing-validation': 'Check the listing details and try again.',
  'listing-create-failed': 'Sorry, your listing could not be created. Please try again.',
  'listing-save-failed': 'Sorry, your changes could not be saved. Please try again.',
  'save-failed': 'Sorry, this item could not be saved. Please try again.',
  'unsave-failed': 'Sorry, this item could not be removed from your saved list. Please try again.',
  'delete-failed': 'Sorry, the listing could not be deleted.',
  'renew-failed': 'Sorry, the listing could not be renewed.',
  'order-failed': 'Sorry, your order could not be placed. Please try again.',
  'offer-amount-invalid': 'Enter an offer amount greater than zero',
  'offer-failed': 'Sorry, your offer could not be sent. Please try again.',
  'report-failed': 'Sorry, your report could not be sent.',
  'accept-failed': 'Sorry, that action could not be completed.',
  'decline-failed': 'Sorry, that action could not be completed.',
  'withdraw-failed': 'Sorry, that action could not be completed.',
  'pay-not-pending': 'This order is not awaiting payment.',
  'pay-not-required': 'This order does not require a card payment.',
  'pay-unavailable': 'Card payment is not available for this order yet - the seller has not finished setting up payments.',
  'pay-failed': 'Sorry, we could not start your card payment. Please try again.',
  'ship-failed': 'Sorry, the order could not be marked as shipped.',
  'confirm-failed': 'Sorry, delivery could not be confirmed.',
  'cancel-failed': 'Sorry, the order could not be cancelled.',
  'cancel-reason-invalid': 'Enter a reason for cancelling.',
  'rate-failed': 'Sorry, your rating could not be saved.',
  'rate-invalid': 'Choose a rating between 1 and 5 stars.',
  'rate-safeguarding-restricted': 'The recipient’s community safeguarding policy does not allow this direct interaction. Ask a coordinator for help.',
  'rate-safeguarding-unavailable': 'We cannot confirm the community safeguarding policy right now. No message has been sent. Please try again shortly.',
  'business-name-required': 'Enter your business name',
  'display-name-required': 'Enter a display name',
  'onboarding-failed': 'Sorry, your details could not be saved. Please try again.',
  'slot-create-failed': 'The pickup slot could not be added. Please try again.',
  'slot-save-failed': 'The pickup slot could not be updated. Please try again.',
  'slot-delete-failed': 'The pickup slot could not be deleted. Please try again.',
  'pickup-scan-failed': 'That collection code could not be confirmed. Check the code and try again.',
  'coupon-title-required': 'Enter a coupon title',
  'coupon-create-failed': 'Sorry, your coupon could not be created. Please try again.',
  'coupon-save-failed': 'Sorry, your changes could not be saved. Please try again.',
  'coupon-delete-failed': 'Sorry, your coupon could not be deleted. Please try again.',
  'counter-amount-invalid': 'Enter a counter-offer amount greater than zero, with no more than two decimal places',
  'counter-failed': 'Sorry, your counter-offer could not be sent. Please try again.',
  'search-name': 'Enter a name for the search'
};
const MARKETPLACE_ERROR_MESSAGE_KEYS = {
  'search-name': 'govuk_alpha_commerce.saved_searches.error_name_required',
  'listing-create-failed': 'govuk_alpha_commerce.listing_form.error_create',
  'listing-save-failed': 'govuk_alpha_commerce.listing_form.error_update',
  'delete-failed': 'govuk_alpha_commerce.my_listings.status_delete_failed',
  'renew-failed': 'govuk_alpha_commerce.my_listings.status_renew_failed',
  'order-failed': 'govuk_alpha_commerce.buy.error_generic',
  'offer-amount-invalid': 'govuk_alpha_commerce.offer.error_amount',
  'offer-failed': 'govuk_alpha_commerce.offer.error_generic',
  'report-failed': 'govuk_alpha_commerce.report.status_report_failed',
  'accept-failed': 'govuk_alpha_commerce.offers.status_action_failed',
  'decline-failed': 'govuk_alpha_commerce.offers.status_action_failed',
  'withdraw-failed': 'govuk_alpha_commerce.offers.status_action_failed',
  'pay-not-pending': 'govuk_alpha_commerce.orders.status_pay_not_pending',
  'pay-not-required': 'govuk_alpha_commerce.orders.status_pay_not_required',
  'pay-unavailable': 'govuk_alpha_commerce.orders.status_pay_unavailable',
  'pay-failed': 'govuk_alpha_commerce.orders.status_pay_failed',
  'ship-failed': 'govuk_alpha_commerce.orders.status_ship_failed',
  'confirm-failed': 'govuk_alpha_commerce.orders.status_confirm_failed',
  'cancel-failed': 'govuk_alpha_commerce.orders.status_cancel_failed',
  'cancel-reason-invalid': 'govuk_alpha_commerce.orders.status_cancel_reason_invalid',
  'rate-failed': 'govuk_alpha_commerce.orders.status_rate_failed',
  'rate-invalid': 'govuk_alpha_commerce.orders.status_rate_invalid',
  'rate-safeguarding-restricted': 'safeguarding.errors.interaction_not_allowed',
  'rate-safeguarding-unavailable': 'safeguarding.errors.policy_unavailable',
  'business-name-required': 'govuk_alpha_commerce.onboarding.error_business_name',
  'display-name-required': 'govuk_alpha_commerce.onboarding.error_display_name',
  'onboarding-failed': 'govuk_alpha_commerce.onboarding.status_failed',
  'slot-create-failed': 'govuk_alpha_commerce.slots.status_slot_create_failed',
  'slot-save-failed': 'govuk_alpha_commerce.slots.status_slot_save_failed',
  'slot-delete-failed': 'govuk_alpha_commerce.slots.status_slot_delete_failed',
  'pickup-scan-failed': 'govuk_alpha_commerce.slots.status_pickup_scan_failed',
  'coupon-title-required': 'govuk_alpha_commerce.coupons.error_title',
  'coupon-create-failed': 'govuk_alpha_commerce.coupons.error_create',
  'coupon-save-failed': 'govuk_alpha_commerce.coupons.status_coupon_save_failed',
  'coupon-delete-failed': 'govuk_alpha_commerce.coupons.status_coupon_delete_failed',
  'counter-amount-invalid': 'govuk_alpha_commerce.offers.counter_amount_invalid',
  'counter-failed': 'govuk_alpha_commerce.offers.counter_failed'
};
const LISTING_STATUS_TABS = ['active', 'draft', 'sold', 'expired'];
const OFFER_TABS = ['received', 'sent'];
const BUYER_ORDER_TABS = ['all', 'active', 'completed', 'cancelled'];
const SELLER_ORDER_TABS = ['all', 'paid', 'shipped', 'completed'];
const LISTING_STATUS_LABELS = {
  active: 'Active',
  draft: 'Draft',
  sold: 'Sold',
  expired: 'Expired'
};
const OFFER_STATUS_LABELS = {
  pending: 'Pending',
  accepted: 'Accepted',
  declined: 'Declined',
  countered: 'Countered',
  withdrawn: 'Withdrawn',
  expired: 'Expired'
};
const ORDER_STATUS_LABELS = {
  pending_payment: 'Awaiting payment',
  paid: 'Paid',
  shipped: 'Shipped',
  delivered: 'Delivered',
  completed: 'Completed',
  cancelled: 'Cancelled',
  disputed: 'Problem reported',
  refunded: 'Refunded'
};
const PICKUP_STATUS_KEYS = {
  reserved: 'govuk_alpha_commerce.pickups.status_reserved',
  picked_up: 'govuk_alpha_commerce.pickups.status_picked_up',
  cancelled: 'govuk_alpha_commerce.pickups.status_cancelled',
  no_show: 'govuk_alpha_commerce.pickups.status_no_show'
};
const SELLER_TYPE_LABELS = {
  private: 'Individual',
  business: 'Business'
};
const COUPON_DISCOUNT_LABELS = {
  percent: 'Percentage off',
  fixed: 'Fixed amount off',
  bogo: 'Buy one get one'
};
const COUPON_STATUS_LABELS = {
  draft: 'Draft',
  active: 'Active',
  paused: 'Paused',
  expired: 'Expired'
};
const COUPON_STATUS_TAGS = {
  draft: 'govuk-tag--grey',
  active: 'govuk-tag--green',
  paused: 'govuk-tag--yellow',
  expired: 'govuk-tag--red'
};

function tokenFrom(req) {
  return (req.signedCookies && req.signedCookies.token) || req.token || '';
}

function loginRedirect() {
  return '/login?status=auth-required';
}

function redirectTo(res, pathname) {
  const urlFor = typeof res.locals.urlFor === 'function' ? res.locals.urlFor : (value) => value;
  return res.redirect(urlFor(pathname));
}

function requireToken(req, res) {
  const token = tokenFrom(req);
  if (!token) {
    redirectTo(res, loginRedirect());
    return null;
  }
  return token;
}

function trimmed(value, limit = null) {
  const text = String(value || '').trim();
  return limit === null ? text : text.slice(0, limit);
}

function stripHtml(value) {
  return htmlToPlainText(value);
}

function limitText(value, limit = 160) {
  const text = stripHtml(value).trim();
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(0, limit - 3)).trimEnd()}...`;
}

function positiveInteger(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function decimalNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function booleanValue(value) {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function allowed(value, choices, fallback) {
  const text = trimmed(value);
  return choices.includes(text) ? text : fallback;
}

function arrayFrom(value) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === '') return [];
  return [value];
}

function appendText(params, key, value) {
  const text = trimmed(value);
  if (text) params.append(key, text);
}

function appendPositive(params, key, value) {
  const number = positiveInteger(value);
  if (number !== null) params.append(key, String(number));
}

function appendDecimal(params, key, value) {
  const text = trimmed(value);
  if (text === '') return;
  const number = Number(text);
  if (Number.isFinite(number) && number >= 0) params.append(key, String(number));
}

function dataFrom(result) {
  return result && typeof result === 'object' && result.data !== undefined
    ? result.data
    : result;
}

function rowsFrom(result) {
  const data = dataFrom(result);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.items)) return data.items;
  if (result && Array.isArray(result.items)) return result.items;
  return [];
}

function objectFrom(result) {
  const data = dataFrom(result);
  return data && typeof data === 'object' && !Array.isArray(data) ? data : null;
}

function metaFrom(result) {
  return result && typeof result === 'object' && result.meta && typeof result.meta === 'object'
    ? result.meta
    : {};
}

async function callMarketplace(token, method, path) {
  return callMarketplaceApi(token, method, path);
}

// 🔴 Nothing in the marketplace paginated (26 Oct 2026). Every list asked for one capped
// page (30, 50 or 100) and showed only that, so the 51st offer, order or saved item was
// unreachable. Laravel answers every one of these lists with a cursor
// (`meta.cursor` + `meta.has_more`, BaseApiController::respondWithCollection), so each
// page now offers "Next page" carrying that cursor, and "First page" once you have moved
// on. A cursor only goes forward, so there is no "previous" — first page is the way back.
const MAX_CURSOR_LENGTH = 2048;

function cursorFrom(query) {
  return trimmed(query && query.cursor, MAX_CURSOR_LENGTH);
}

function appendCursor(params, query) {
  const cursor = cursorFrom(query);
  if (cursor) params.set('cursor', cursor);
  return params;
}

/** `&cursor=…` for a hand-built API path, or '' on the first page. */
function cursorSuffix(query) {
  const cursor = cursorFrom(query);
  return cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
}

function pageLinks(basePath, query, meta) {
  const params = new URLSearchParams();
  Object.entries(query || {}).forEach(([key, value]) => {
    if (key === 'cursor' || key === 'status') return;
    arrayFrom(value).forEach((item) => {
      const text = trimmed(item, 500);
      if (text) params.append(key, text);
    });
  });
  const base = params.toString() ? `${basePath}?${params.toString()}` : basePath;
  const nextCursor = trimmed(meta && meta.cursor, MAX_CURSOR_LENGTH);
  const hasMore = Boolean(meta && (meta.has_more === true || meta.has_more === 1 || meta.has_more === 'true'));
  return {
    nextHref: hasMore && nextCursor
      ? `${base}${base.includes('?') ? '&' : '?'}cursor=${encodeURIComponent(nextCursor)}`
      : '',
    firstHref: cursorFrom(query) ? base : ''
  };
}

function isAuthError(error) {
  return error instanceof ApiError && error.status === 401;
}

function isForbidden(error) {
  return error instanceof ApiError && error.status === 403;
}

function isNotFound(error) {
  return error instanceof ApiError && error.status === 404;
}

function renderMarketplaceError(error, res, title = 'Marketplace & Freecycle') {
  if (isAuthError(error)) {
    redirectTo(res, loginRedirect());
    return true;
  }
  if (isForbidden(error)) {
    res.status(403).render('errors/403', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.403_title') : 'Access denied') });
    return true;
  }
  if (isNotFound(error)) {
    res.status(404).render('errors/404', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.404_title') : 'Page not found') });
    return true;
  }

  res.status(503).render('static-page', {
    title,
    body: 'Marketplace information could not be loaded. Please try again shortly.'
  });
  return true;
}

// 🔴 Only ever used for image sources. A relative /uploads path is served by the
// API host, NOT by this frontend's host, so passing it through unchanged renders
// a broken image on every accessible domain. Resolve it the same way the header
// logo does.
function safeRelativeOrAbsoluteUrl(value) {
  return resolveBackendMediaUrl(value);
}

// Intl's currency style owns the code placement, digits and separators — the
// old `${code} ${formatted}` put the code before the amount in every language,
// which is wrong for locales that write it after (German '15,50 GBP'). It also
// knows each currency's minor units, so the zero-decimal list is only a
// fallback for a code Intl rejects. NOTE: Intl separates code and amount with a
// non-breaking space (U+00A0).
function formatMoney(amount, currency = '') {
  const number = Number(amount);
  if (!Number.isFinite(number)) return '';
  const code = trimmed(currency, 3).toUpperCase();
  if (code) {
    try {
      return new Intl.NumberFormat(getRequestIntlLocale(), {
        style: 'currency',
        currency: code,
        currencyDisplay: 'code'
      }).format(number);
    } catch {
      // Not a currency code Intl recognises — fall through to the plain shape.
    }
  }
  const precision = ZERO_DECIMAL_CURRENCIES.has(code) ? 0 : 2;
  const formatted = new Intl.NumberFormat(getRequestIntlLocale(), {
    minimumFractionDigits: precision,
    maximumFractionDigits: precision,
    useGrouping: true
  }).format(number);
  return `${code} ${formatted}`.trim();
}

// 🔴 "time credits" used to be concatenated in English here, so every price tag on every
// card and detail page read English in all eleven languages. `common.credits_price` puts
// the number and the unit in one translated string, so a language that orders or inflects
// them differently can say so.
function formatCredits(amount) {
  const number = Number(amount);
  if (!Number.isFinite(number)) return '';
  return translateForRequest('govuk_alpha_commerce.common.credits_price', {
    credits: number.toLocaleString(getRequestIntlLocale(), { maximumFractionDigits: 2 })
  });
}

function formatCompactNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return number.toLocaleString(getRequestIntlLocale(), { maximumFractionDigits: 2 });
}

function dateTimeInput(value) {
  const text = trimmed(value);
  const match = text.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/);
  return match ? match[1] : '';
}

function dateInput(value) {
  const text = trimmed(value);
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

function formatDateTimeLabel(value) {
  const text = trimmed(value);
  if (!text) return 'Not set';
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return 'Not set';
  return new Intl.DateTimeFormat(getRequestIntlLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC'
  }).format(date);
}

function objectValue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

// MarketplaceOrderController validates quantity 1-100.
const MAX_BUY_QUANTITY = 100;

/** A confirmed quantity for the purchase page: a positive whole number, capped. */
function buyQuantity(fromQuery, fromReplay) {
  const candidate = positiveInteger(fromQuery) || positiveInteger(fromReplay) || 1;
  return Math.min(candidate, MAX_BUY_QUANTITY);
}

/**
 * What the member will actually be charged.
 *
 * 🔴 Multiplies by quantity, which the page never did. Shipping is deliberately NOT
 * folded in: the chosen option is a radio inside the form and can change without a
 * reload, so including it would recreate the same class of lie in a new place. The
 * shipping cost stays on its own option label.
 */
function buyTotalLabel(item, quantity) {
  const row = item && typeof item === 'object' ? item : {};
  const credits = decimalNumber(row.timeCreditPrice ?? row.time_credit_price);
  const money = decimalNumber(row.price);
  const currency = row.priceCurrency || row.price_currency;
  const units = Number.isFinite(quantity) && quantity > 0 ? quantity : 1;

  if (credits > 0 && money > 0) {
    return translateForRequest('govuk_alpha_commerce.buy.hybrid_price', {
      money: formatMoney(money * units, currency),
      credits: formatCompactNumber(credits * units)
    });
  }
  if (credits > 0) return formatCredits(credits * units);
  if (money > 0) return formatMoney(money * units, currency);
  return '';
}

/**
 * The price of a listing, in one line.
 *
 * 🔴 A listing may carry BOTH a money price and a time-credit price, and the two are
 * alternatives, not a sum: MarketplaceOrderService charges `price` OR
 * `time_credit_price * quantity` depending on the buyer's chosen `payment_method`, never
 * both. So a hybrid listing must show both options — showing one hides a way to pay,
 * which for a member with no money or no credits is the difference between being able to
 * buy and not.
 */
function priceLabel(row) {
  // A borrow & lend listing has no price at all; without this it would read "Free",
  // which invites someone to keep it.
  if (trimmed(row.price_type) === 'lend') return translateForRequest('govuk_alpha_commerce.common.borrow');
  const credits = decimalNumber(row.time_credit_price);
  const money = decimalNumber(row.price);
  if (credits > 0 && money > 0) {
    return translateForRequest('govuk_alpha_commerce.buy.hybrid_price', {
      money: formatMoney(money, row.price_currency),
      credits: formatCompactNumber(credits)
    });
  }
  if (credits > 0) return formatCredits(credits);
  if (money > 0) return formatMoney(money, row.price_currency);
  return translateForRequest('govuk_alpha_commerce.common.free');
}

function formatMonthYearLabel(value) {
  const text = trimmed(value);
  if (!text) return '';
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(getRequestIntlLocale(), {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC'
  }).format(date);
}

function priceTagClass(row) {
  if (trimmed(row.price_type) === 'lend') return 'govuk-tag--turquoise';
  const credits = decimalNumber(row.time_credit_price);
  const money = decimalNumber(row.price);
  if (credits <= 0 && money <= 0) return 'govuk-tag--green';
  if (credits > 0 && money > 0) return 'govuk-tag--purple';
  if (credits > 0) return 'govuk-tag--blue';
  return 'govuk-tag--grey';
}

// 🔴 There were TWO price labels and two tag-class functions — a detail one that handled
// hybrid cash+credit listings and a card one that did not — so a €25-or-3-credit listing
// read "3 time credits" on every card in every list, hiding the cash option from anyone
// browsing, and then changed price when they clicked through. The card variants are gone;
// `cardPriceLabel` / `cardPriceTagClass` are still exposed to the templates but are now
// assigned from priceLabel / priceTagClass in decorateListing, so the two cannot drift
// apart again. Do not reintroduce a second implementation.

function cardImageUrl(row) {
  const image = row && row.image;
  const value = typeof image === 'string'
    ? image
    : (image && (image.thumbnail_url || image.url));
  return safeRelativeOrAbsoluteUrl(value);
}

function imageUrls(row) {
  return imageEntries(row).map((entry) => entry.url);
}

// Each photo's description, in the same order as imageUrls ('' = none). The seller
// writes it for screen-reader users (AWID accessibility report, Oct 2026, point 6);
// the templates fall back to "Photo N for <title>".
function imageAltTexts(row) {
  return imageEntries(row).map((entry) => entry.alt);
}

function imageEntries(row) {
  const entries = [];
  const images = Array.isArray(row.images) ? row.images : [];
  images.forEach((image) => {
    const value = typeof image === 'string' ? image : (image && (image.url || image.thumbnail_url));
    const url = safeRelativeOrAbsoluteUrl(value);
    const alt = image && typeof image === 'object' && typeof image.alt_text === 'string' ? trimmed(image.alt_text, 255) : '';
    if (url) entries.push({ url, alt });
  });

  const single = row.image && typeof row.image === 'object'
    ? (row.image.url || row.image.thumbnail_url)
    : row.image;
  const singleUrl = safeRelativeOrAbsoluteUrl(single);
  if (singleUrl && !entries.some((entry) => entry.url === singleUrl)) {
    const singleAlt = row.image && typeof row.image === 'object' && typeof row.image.alt_text === 'string'
      ? trimmed(row.image.alt_text, 255)
      : '';
    entries.push({ url: singleUrl, alt: singleAlt });
  }

  return entries;
}

function decorateCategory(category) {
  const row = category && typeof category === 'object' ? category : {};
  const name = trimmed(row.name) || 'Category';
  const slug = trimmed(row.slug);
  return {
    ...row,
    id: positiveInteger(row.id),
    name,
    slug,
    href: slug ? `/marketplace/category/${encodeURIComponent(slug)}` : ''
  };
}

function decorateListing(listing) {
  const row = listing && typeof listing === 'object' ? listing : {};
  const id = positiveInteger(row.id);
  const title = trimmed(row.title) || 'Marketplace & Freecycle';
  const images = imageUrls(row);
  const seller = row.user && typeof row.user === 'object' ? row.user : {};
  const sellerId = positiveInteger(seller.id) || positiveInteger(row.user_id);
  const sellerName = trimmed(seller.name || row.seller_name || row.seller_type);
  const priceType = allowed(row.price_type, PRICE_TYPES, decimalNumber(row.price) > 0 ? 'fixed' : 'free');
  const money = decimalNumber(row.price);
  const credits = decimalNumber(row.time_credit_price);
  const condition = trimmed(row.condition);
  const deliveryMethod = trimmed(row.delivery_method);

  return {
    ...row,
    id,
    title,
    tagline: stripHtml(row.tagline || ''),
    summary: limitText(row.tagline || row.description || ''),
    description: stripHtml(row.description || ''),
    priceType,
    priceTypeLabel: PRICE_TYPE_KEYS[priceType] ? translateForRequest(PRICE_TYPE_KEYS[priceType]) : priceType,
    priceLabel: priceLabel(row),
    // One implementation, two template names — see the note above cardPriceLabel's
    // deletion. A card and its detail page must never quote different prices.
    cardPriceLabel: priceLabel(row),
    moneyLabel: formatMoney(money, row.price_currency),
    askingPriceLabel: money > 0 ? formatMoney(money, row.price_currency) : '',
    priceTagClass: priceTagClass(row),
    cardPriceTagClass: priceTagClass(row),
    price: row.price ?? '',
    priceCurrency: trimmed(row.price_currency || 'EUR', 3).toUpperCase() || 'EUR',
    timeCreditPrice: row.time_credit_price ?? '',
    loanTerms: priceType === 'lend' ? stripHtml(row.loan_terms || '') : '',
    isLend: priceType === 'lend',
    canBuy: trimmed(row.status) === 'active'
      && priceType !== 'lend'
      && ((priceType === 'fixed' && money > 0) || priceType === 'free' || credits > 0),
    // The API refuses offers on a lend or free item (422), so do not show the button.
    canOffer: priceType !== 'lend' && priceType !== 'free',
    // Laravel says whether this member has saved it (MarketplaceListingService),
    // so the page offers Save or Remove from saved, as React does.
    isSaved: row.is_saved === true,
    condition,
    conditionLabel: condition ? (CONDITION_KEYS[condition] ? translateForRequest(CONDITION_KEYS[condition]) : condition) : '',
    deliveryMethod,
    deliveryLabel: deliveryMethod ? (DELIVERY_METHOD_KEYS[deliveryMethod] ? translateForRequest(DELIVERY_METHOD_KEYS[deliveryMethod]) : deliveryMethod) : '',
    categoryId: positiveInteger(row.category_id),
    location: trimmed(row.location),
    quantity: positiveInteger(row.quantity) || 1,
    sellerId,
    sellerName,
    images,
    // imageAlts[i] describes images[i] ('' = none: the template says "Photo N for …").
    imageAlts: imageAltTexts(row),
    primaryImage: images[0] || '',
    cardImage: cardImageUrl(row),
    // Resolved like an image: Laravel stores `/storage/...`, served by the API host.
    videoUrl: safeRelativeOrAbsoluteUrl(row.video_url),
    isOwnItem: Boolean(row.is_own || row.is_owner || row.owned_by_current_user),
    // Laravel only returns a moderation-pending listing to its owner, so this
    // flag never marks someone else's listing.
    isPendingModeration: trimmed(row.moderation_status) === 'pending',
    // Laravel sends the reason to the seller only. An item that is sold or
    // removed cannot be sent for review again, so only a draft says how.
    isRejected: trimmed(row.moderation_status) === 'rejected' && trimmed(row.status) === 'draft',
    rejectionReason: trimmed(row.moderation_reason),
    href: id ? `/marketplace/${id}` : '/marketplace'
  };
}

function decorateSeller(seller, translate = fallbackTranslator) {
  const row = seller && typeof seller === 'object' ? seller : {};
  const user = row.user && typeof row.user === 'object' ? row.user : {};
  const name = trimmed(row.display_name || row.name || user.name || row.seller_name)
    || translate('govuk_alpha_commerce.seller.title');
  const ratings = positiveInteger(row.total_ratings) || positiveInteger(row.rating_count) || 0;
  const averageRating = Number(row.avg_rating ?? row.average_rating ?? 0);
  const totalSales = positiveInteger(row.total_sales) || 0;
  const createdAt = formatMonthYearLabel(row.member_since || row.created_at || user.created_at);
  // MarketplaceSellerService::getMemberProfile sends business_verified and
  // is_community_endorsed; React shows "verified" for either. The old keys
  // (identity_verified / id_verified) are never sent, so the badge never showed.
  const verified = booleanValue(row.business_verified || row.is_community_endorsed || row.identity_verified || row.id_verified);
  const sellerType = trimmed(row.seller_type) === 'business' ? 'business' : (trimmed(row.seller_type) === 'private' ? 'private' : '');
  const averageRatingLabel = Number.isFinite(averageRating)
    ? averageRating.toLocaleString(getRequestIntlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
    : (0).toLocaleString(getRequestIntlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  return {
    ...row,
    id: positiveInteger(row.user_id) || positiveInteger(row.id),
    name,
    avatarUrl: safeRelativeOrAbsoluteUrl(row.avatar_url || user.avatar_url),
    verified,
    bio: stripHtml(row.bio || ''),
    businessName: sellerType === 'business' ? trimmed(row.business_name) : '',
    sellerTypeLabel: sellerType ? translate(`govuk_alpha_commerce.seller.seller_type_${sellerType}`) : '',
    location: trimmed(row.location),
    createdAt,
    averageRating: Number.isFinite(averageRating) ? averageRating : 0,
    averageRatingLabel,
    totalRatings: ratings,
    totalSales,
    ratingText: ratings > 0
      ? translate('govuk_alpha_commerce.seller.rating', { rating: averageRatingLabel, count: ratings })
      : translate('govuk_alpha_commerce.seller.no_ratings'),
    memberSinceText: createdAt
      ? translate('govuk_alpha_commerce.seller.member_since', { date: createdAt })
      : '',
    totalSalesText: translate('govuk_alpha_commerce.seller.total_sales', { count: totalSales })
  };
}

function decorateOffer(offer, tab, translate = fallbackTranslator) {
  const row = offer && typeof offer === 'object' ? offer : {};
  const listing = row.listing && typeof row.listing === 'object' ? row.listing : {};
  const buyer = row.buyer && typeof row.buyer === 'object' ? row.buyer : {};
  const seller = row.seller && typeof row.seller === 'object' ? row.seller : {};
  const status = trimmed(row.status) || 'pending';
  const listingId = positiveInteger(listing.id) || positiveInteger(row.listing_id);
  const counterparty = tab === 'sent'
    ? trimmed(seller.name || row.seller_name)
    : trimmed(buyer.name || row.buyer_name);

  return {
    ...row,
    id: positiveInteger(row.id),
    listingId,
    listingTitle: trimmed(listing.title || row.listing_title) || translate('marketplace.title'),
    href: listingId ? `/marketplace/${listingId}` : '',
    amountLabel: formatMoney(row.amount, row.currency || row.price_currency || 'EUR'),
    status,
    statusLabel: Object.hasOwn(OFFER_STATUS_LABELS, status)
      ? translate(`govuk_alpha_commerce.offers.status_${status}`)
      : status,
    statusTagClass: status === 'accepted' ? 'govuk-tag--green' : (status === 'pending' ? 'govuk-tag--blue' : 'govuk-tag--grey'),
    counterparty,
    counterpartyLabel: translate(`govuk_alpha_commerce.offers.${tab === 'sent' ? 'to_label' : 'from_label'}`),
    message: limitText(row.message || '', 200),
    // 🔴 The seller's counter amount was never shown, so neither party could see the
    // number actually in play on a countered offer.
    counterAmountLabel: (row.counter_amount ?? row.counterAmount) === null
      || (row.counter_amount ?? row.counterAmount) === undefined
      || (row.counter_amount ?? row.counterAmount) === ''
      ? ''
      : formatMoney(row.counter_amount ?? row.counterAmount, row.currency || row.price_currency || 'EUR'),
    // 🔴 Tab-aware, and it must stay that way. This was
    // `status === 'pending' || status === 'countered'` for BOTH tabs, which put an
    // Accept button in front of the SELLER on an offer the seller had themselves
    // countered. `MarketplaceOfferService::accept()` binds the sale at the buyer's
    // ORIGINAL `amount` — only `acceptCounter()` promotes `counter_amount` — so one
    // click discarded the seller's counter and sold at the lower price. A countered
    // offer is now the buyer's move: the seller waits.
    canAct: tab === 'received' ? status === 'pending' : (status === 'pending' || status === 'countered'),
    canAcceptCounter: tab === 'sent' && status === 'countered',
    // React MyOffersPage: the seller may counter a PENDING offer (amount + message).
    canCounter: tab === 'received' && status === 'pending',
    counterMessage: limitText(row.counter_message || row.counterMessage || '', 500),
    // False once it has been ordered, has run out, or the item has gone.
    canPurchase: tab === 'sent' && status === 'accepted' && row.can_pay !== false
  };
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

function shippingOptionsForItem(item, rows) {
  if (!['shipping', 'both'].includes(item.deliveryMethod)) return [];
  const cashCheckout = item.priceType === 'fixed' && decimalNumber(item.price) > 0;
  const requiresFreeShipping = item.priceType === 'free'
    || (decimalNumber(item.timeCreditPrice) > 0 && !cashCheckout);
  return rows
    .filter((row) => !requiresFreeShipping || decimalNumber(row && row.price) <= 0)
    .map((row) => ({
      ...row,
      id: positiveInteger(row && row.id),
      priceLabel: formatMoney(row && row.price, row && row.currency)
    }))
    .filter((row) => row.id);
}

function pickupSlotsForView(rows) {
  return rows.map((row) => ({
    ...row,
    id: positiveInteger(row && row.id),
    startLabel: formatDateTimeLabel(row && row.slot_start),
    endLabel: formatDateTimeLabel(row && row.slot_end),
    remaining: Math.max(0, Number(row && row.remaining) || 0)
  })).filter((row) => row.id);
}

async function directBuyCheckout(token, id) {
  const item = await loadListing(token, id);
  if (item.isOwnItem) throw new ApiError('Cannot buy own listing', 403);
  if (!item.canBuy) throw new ApiError('Listing is not available to buy', 404);
  const [shippingResult, slotsResult] = await Promise.all([
    item.sellerId && ['shipping', 'both'].includes(item.deliveryMethod)
      ? callMarketplace(token, 'GET', `/sellers/${encodeURIComponent(item.sellerId)}/shipping-options`).catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    callMarketplace(token, 'GET', `/listings/${encodeURIComponent(id)}/pickup-slots`).catch(() => ({ data: [] }))
  ]);
  return {
    item,
    shippingOptions: shippingOptionsForItem(item, rowsFrom(shippingResult)),
    pickupSlots: pickupSlotsForView(rowsFrom(slotsResult))
  };
}

/**
 * Walk a cursor-paginated marketplace list until `predicate` matches a row.
 *
 * 🔴 The accepted-offer checkout used to read ONE page of 50 sent offers, so a buyer with
 * more than 50 could never complete a purchase the seller had already accepted — the
 * offer was "not found". There is no single-offer endpoint, so walk the pages (bounded).
 */
// `fetchPage(cursor)` makes the call itself, with a literal method and path, so the
// API consumer ledger can classify it.
async function findAcrossPages(fetchPage, predicate, maxPages = 20) {
  let cursor = '';
  for (let page = 0; page < maxPages; page += 1) {
    // Sequential on purpose: each page's cursor comes from the one before it.
    const result = await fetchPage(cursor);
    const found = rowsFrom(result).find(predicate);
    if (found) return found;
    const meta = metaFrom(result);
    const next = trimmed(meta.cursor, MAX_CURSOR_LENGTH);
    if (!meta.has_more || !next || next === cursor) return null;
    cursor = next;
  }
  return null;
}

function cursorParam(cursor) {
  return cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
}

async function acceptedOfferCheckout(token, id) {
  const [offer, existingOrder] = await Promise.all([
    findAcrossPages(
      (cursor) => callMarketplace(token, 'GET', `/my-offers/sent?per_page=100${cursorParam(cursor)}`),
      (row) => positiveInteger(row && row.id) === id
    ),
    findAcrossPages(
      (cursor) => callMarketplace(token, 'GET', `/orders/purchases?${ordersQuery('all', { cursor }, 100)}`),
      (row) => positiveInteger(row && row.marketplace_offer_id) === id
    ).catch(() => null)
  ]);
  if (!offer || trimmed(offer.status) !== 'accepted') throw new ApiError('Accepted offer not found', 404);
  if (existingOrder) {
    return { existingOrder: true };
  }

  const listingId = positiveInteger(offer.marketplace_listing_id || offer.listing_id || offer.listing?.id);
  if (!listingId) throw new ApiError('Accepted offer listing not found', 404);
  const listingResult = await callMarketplace(token, 'GET', `/listings/${encodeURIComponent(listingId)}?offer_id=${id}`);
  const listingRow = objectFrom(listingResult);
  if (!listingRow) throw new ApiError('Accepted offer listing not found', 404);
  const item = decorateListing({
    ...listingRow,
    price_type: 'fixed',
    price: offer.amount,
    price_currency: offer.currency,
    time_credit_price: 0
  });
  const [shippingResult, slotsResult] = await Promise.all([
    item.sellerId
      ? callMarketplace(token, 'GET', `/sellers/${encodeURIComponent(item.sellerId)}/shipping-options`).catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] }),
    callMarketplace(token, 'GET', `/listings/${encodeURIComponent(listingId)}/pickup-slots?offer_id=${id}`).catch(() => ({ data: [] }))
  ]);
  return {
    offer,
    item,
    shippingOptions: shippingOptionsForItem(item, rowsFrom(shippingResult)),
    pickupSlots: pickupSlotsForView(rowsFrom(slotsResult))
  };
}

function decorateOrder(order, role, translate = fallbackTranslator) {
  const row = order && typeof order === 'object' ? order : {};
  const listing = row.listing && typeof row.listing === 'object' ? row.listing : {};
  const buyer = row.buyer && typeof row.buyer === 'object' ? row.buyer : {};
  const seller = row.seller && typeof row.seller === 'object' ? row.seller : {};
  const status = trimmed(row.status);
  const orderId = positiveInteger(row.id);
  const number = trimmed(row.order_number || row.number || row.id);
  const isSeller = role === 'seller';
  const counterparty = isSeller
    ? trimmed(buyer.name || row.buyer_name)
    : trimmed(seller.name || row.seller_name);
  const ratings = Array.isArray(row.ratings) ? row.ratings : [];
  const alreadyRated = ratings.some((rating) => rating && rating.rater_role === role);

  return {
    ...row,
    id: orderId,
    number,
    orderNumberLabel: translate('govuk_alpha_commerce.orders.order_number', { number }),
    listingTitle: trimmed(listing.title || row.listing_title) || translate('marketplace.title'),
    status,
    statusLabel: Object.hasOwn(ORDER_STATUS_LABELS, status)
      ? translate(`govuk_alpha_commerce.orders.status_${status}`)
      : status,
    statusTagClass: ['completed', 'delivered'].includes(status)
      ? 'govuk-tag--green'
      : (status === 'cancelled' ? 'govuk-tag--red' : 'govuk-tag--blue'),
    // An order is paid EITHER in money OR in time credits (mutually exclusive in
    // MarketplaceOrderService): a credits order has total_price 0, so printing the
    // cash total told the buyer they paid €0.00.
    totalLabel: decimalNumber(row.time_credits_used) > 0
      ? formatCredits(decimalNumber(row.time_credits_used))
      : formatMoney(row.total_price ?? row.total ?? row.amount, row.currency || row.price_currency || 'EUR'),
    counterparty,
    counterpartyLabel: translate(`govuk_alpha_commerce.orders.${isSeller ? 'buyer_label' : 'seller_label'}`),
    trackingNumber: trimmed(row.tracking_number),
    canShip: isSeller && ['paid', 'shipped'].includes(status),
    canConfirm: !isSeller && ['shipped', 'paid', 'delivered'].includes(status),
    canPay: !isSeller && status === 'pending_payment' && decimalNumber(row.total_price ?? row.total) > 0,
    canCancel: status === 'pending_payment',
    // The stages at which the phone app and the main website offer it too.
    // `can_report_problem` is false once a problem has been decided: the API would refuse another.
    canReportProblem: !isSeller && ['paid', 'shipped', 'delivered'].includes(status) && row.can_report_problem !== false,
    canRate: ['completed', 'delivered'].includes(status) && !alreadyRated
  };
}

// 🔴 The `t = null` parameter and its English fallbacks are gone. Every caller happened to
// pass `t`, so nothing was leaking here — but the pattern is one missed argument away from
// showing English, which is exactly how podcasts ended up doing it. It was also actively
// misleading: the fallback map said "Picked up" and "No show" while the catalogue this page
// really renders says "Collected" and "Missed".
function decorateReservation(reservation) {
  const row = reservation && typeof reservation === 'object' ? reservation : {};
  const slot = row.slot && typeof row.slot === 'object' ? row.slot : {};
  const status = trimmed(row.status) || 'reserved';
  return {
    ...row,
    id: positiveInteger(row.id),
    orderId: positiveInteger(row.order_id),
    title: trimmed(row.listing_title || row.listing?.title)
      || translateForRequest('govuk_alpha_commerce.pickups.order_label', { id: positiveInteger(row.order_id) || 0 }),
    status,
    statusLabel: PICKUP_STATUS_KEYS[status] ? translateForRequest(PICKUP_STATUS_KEYS[status]) : status,
    statusTagClass: status === 'picked_up'
      ? 'govuk-tag--green'
      : (status === 'cancelled' ? 'govuk-tag--red' : (status === 'reserved' ? 'govuk-tag--blue' : 'govuk-tag--yellow')),
    qrCode: trimmed(row.qr_code),
    slotStartLabel: formatDateTimeLabel(slot.slot_start || row.slot_start || row.reserved_at)
  };
}

function decoratePickupSlot(slot) {
  const row = slot && typeof slot === 'object' ? slot : {};
  const capacity = positiveInteger(row.capacity) || 0;
  const booked = Number.isFinite(Number(row.booked_count)) ? Math.max(0, Number(row.booked_count)) : 0;
  const remaining = Number.isFinite(Number(row.remaining))
    ? Math.max(0, Number(row.remaining))
    : Math.max(0, capacity - booked);
  const isActive = row.is_active === undefined ? true : booleanValue(row.is_active);

  return {
    ...row,
    id: positiveInteger(row.id),
    slotStart: trimmed(row.slot_start),
    slotEnd: trimmed(row.slot_end),
    slotStartInput: dateTimeInput(row.slot_start),
    slotEndInput: dateTimeInput(row.slot_end),
    slotStartParts: splitDateTime(dateTimeInput(row.slot_start)),
    slotEndParts: splitDateTime(dateTimeInput(row.slot_end)),
    slotStartLabel: formatDateTimeLabel(row.slot_start),
    slotEndLabel: formatDateTimeLabel(row.slot_end),
    capacity,
    booked,
    remaining,
    isRecurring: booleanValue(row.is_recurring),
    isActive
  };
}

function discountLabel(coupon, req) {
  const type = trimmed(coupon.discount_type) || 'percent';
  const value = Number(coupon.discount_value);
  const safeValue = Number.isFinite(value) ? value : 0;
  if (type === 'percent') {
    // Intl's percent style owns the digits AND the sign placement — a literal
    // '%' appended in code is wrong for Arabic and Japanese. Value is 0–100.
    return formatLocaleNumber(safeValue / 100, req?.locale, {
      style: 'percent',
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    });
  }
  if (type === 'bogo') {
    return translateMarketplaceMessage(
      req,
      'govuk_alpha_commerce.coupons.discount_type_bogo',
      COUPON_DISCOUNT_LABELS.bogo
    );
  }
  // 🔴 A `fixed` discount_value is stored in MINOR units — MerchantCouponService
  // compares it against the order total in minor units
  // (`min($orderTotalMinor, (int) $coupon->discount_value)`). This printed the raw
  // stored number with two decimals and no currency, so a 500 (£5.00) coupon read as
  // "500.00" and a 5 (5p) coupon read as "5.00" — the latter being exactly what a
  // seller saw after typing 5 meaning five pounds. Now it renders as real money.
  return formatMoney(safeValue / 100, couponCurrency(coupon, req));
}

/** A coupon carries no currency of its own, so fall back to the community's. */
function couponCurrency(coupon, req) {
  const explicit = trimmed(coupon?.currency || coupon?.price_currency).toUpperCase();
  if (/^[A-Z]{3}$/.test(explicit)) return explicit;
  const configured = trimmed(req?.accessibleRouting?.tenant?.settings?.default_currency).toUpperCase();
  return /^[A-Z]{3}$/.test(configured) ? configured : 'EUR';
}

/**
 * The form value for a fixed discount, in the currency units the field's hint
 * promises ("For a fixed amount, enter the amount"). Stored minor units are divided
 * back so the number a seller sees matches the money the coupon is worth.
 */
function couponDiscountFormValue(row, discountType) {
  const raw = row.discount_value;
  if (raw === null || raw === undefined || raw === '') return '';
  if (discountType !== 'fixed') return raw;
  const numeric = Number(raw);
  if (!Number.isFinite(numeric)) return '';
  return String(Math.round(numeric) / 100);
}

const COUPON_SCOPES = ['all_listings', 'listing_ids', 'category_ids'];

function couponTargetIds(value) {
  let list = value;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map(positiveInteger).filter((id) => id !== null))];
}

/**
 * Checkbox options for a coupon's scope (React SellerCouponEditPage): the seller's own
 * active listings (GET listings?user_id=&status=active&limit=100, as React asks) and the
 * marketplace categories. A target the coupon already has that is no longer in either
 * list (a sold listing, say) is kept as a ticked option, so saving the form does not
 * silently drop it.
 */
async function couponScopeOptions(req, token, coupon) {
  const profile = dataFrom(await Promise.resolve(getRequestProfile(req, token)).catch((error) => {
    if (isAuthError(error)) throw error;
    return null;
  })) || {};
  const userId = positiveInteger(profile.id ?? profile.user_id);
  const [listingResult, categories] = await Promise.all([
    userId === null
      ? Promise.resolve({ data: [] })
      : callMarketplace(token, 'GET', `/listings?user_id=${encodeURIComponent(userId)}&status=active&limit=100`).catch((error) => {
        if (isAuthError(error)) throw error;
        return { data: [] };
      }),
    loadCategories(token).catch((error) => {
      if (isAuthError(error)) throw error;
      return [];
    })
  ]);
  const t = (key, params) => (typeof req.t === 'function' ? req.t : translateForRequest)(key, params);
  const options = (rows, selected, labelOf, fallbackKey) => {
    const list = rows
      .map((row) => ({ id: positiveInteger(row.id), label: labelOf(row) }))
      .filter((row) => row.id !== null && row.label);
    selected.forEach((id) => {
      if (!list.some((row) => row.id === id)) list.push({ id, label: t(fallbackKey, { id }) });
    });
    return list.map((row) => ({ ...row, checked: selected.includes(row.id) }));
  };
  return {
    scopeListings: options(rowsFrom(listingResult), coupon.appliesToListingIds || [],
      (row) => trimmed(row.title, 200), 'govuk_alpha_commerce.coupon_scope.listing_fallback'),
    scopeCategories: options(categories, coupon.appliesToCategoryIds || [],
      (row) => trimmed(row.name, 200), 'govuk_alpha_commerce.coupon_scope.category_fallback')
  };
}

function decorateCoupon(coupon, req) {
  const row = coupon && typeof coupon === 'object' ? coupon : {};
  const status = trimmed(row.status) || 'draft';
  const discountType = allowed(row.discount_type, COUPON_DISCOUNT_TYPES, 'percent');

  return {
    ...row,
    id: positiveInteger(row.id),
    title: trimmed(row.title),
    code: trimmed(row.code),
    description: trimmed(row.description),
    discountType,
    discountTypeLabel: translateMarketplaceMessage(
      req,
      `govuk_alpha_commerce.coupons.discount_type_${discountType}`,
      COUPON_DISCOUNT_LABELS[discountType] || discountType
    ),
    discountValue: couponDiscountFormValue(row, discountType),
    discountLabel: discountLabel({ ...row, discount_type: discountType }, req),
    minOrderCents: row.min_order_cents ?? '',
    maxUses: row.max_uses ?? '',
    usageCount: Number.isFinite(Number(row.usage_count)) ? Number(row.usage_count) : 0,
    validUntil: dateInput(row.valid_until),
    // Three-field GOV.UK date pattern. Without this an existing coupon's expiry
    // silently disappeared from the edit form.
    validUntilParts: splitDate(dateInput(row.valid_until)),
    validFromParts: splitDate(dateInput(row.valid_from)),
    maxUsesPerMember: row.max_uses_per_member ?? '',
    appliesTo: allowed(row.applies_to, COUPON_SCOPES, 'all_listings'),
    appliesToListingIds: row.applies_to === 'listing_ids' ? couponTargetIds(row.applies_to_ids) : [],
    appliesToCategoryIds: row.applies_to === 'category_ids' ? couponTargetIds(row.applies_to_ids) : [],
    status,
    statusLabel: COUPON_STATUS_LABELS[status]
      ? translateMarketplaceMessage(
        req,
        `govuk_alpha_commerce.coupons.status_${status}`,
        COUPON_STATUS_LABELS[status]
      )
      : status,
    statusTagClass: COUPON_STATUS_TAGS[status] || 'govuk-tag--grey'
  };
}

// Seller opening hours for the form. Saved hours come back as JSON (string or
// object), mon..sun -> { open, close } | null. A seller with none starts on
// React's defaults: Monday to Saturday 09:00-18:00, Sunday closed.
const ONBOARDING_DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

function onboardingHours(value) {
  let saved = value;
  if (typeof saved === 'string' && saved.trim() !== '') {
    try {
      saved = JSON.parse(saved);
    } catch {
      saved = null;
    }
  }
  const hasSaved = saved && typeof saved === 'object' && !Array.isArray(saved) && Object.keys(saved).length > 0;
  return ONBOARDING_DAYS.reduce((hours, day) => {
    if (!hasSaved) {
      hours[day] = day === 'sun' ? { closed: true, open: '', close: '' } : { closed: false, open: '09:00', close: '18:00' };
      return hours;
    }
    const entry = saved[day];
    hours[day] = entry && typeof entry === 'object'
      ? { closed: false, open: trimmed(entry.open).slice(0, 5), close: trimmed(entry.close).slice(0, 5) }
      : { closed: true, open: '', close: '' };
    return hours;
  }, {});
}

function onboardingProfile(statusResult) {
  const data = objectFrom(statusResult) || {};
  const profile = objectValue(data.profile);
  let address = objectValue(profile.business_address);
  if (typeof profile.business_address === 'string' && profile.business_address.trim() !== '') {
    try {
      address = objectValue(JSON.parse(profile.business_address));
    } catch {
      address = {};
    }
  }
  return {
    completed: Boolean(data.onboarding_completed),
    hours: onboardingHours(profile.opening_hours),
    profile: {
      business_name: trimmed(profile.business_name),
      display_name: trimmed(profile.display_name),
      bio: trimmed(profile.bio),
      seller_type: allowed(profile.seller_type, SELLER_TYPES, 'business'),
      business_registration: trimmed(profile.business_registration)
    },
    address: {
      street: trimmed(address.street),
      city: trimmed(address.city),
      postal_code: trimmed(address.postal_code),
      country: trimmed(address.country)
    }
  };
}

async function loadPickupSlots(token) {
  const result = await callMarketplace(token, 'GET', '/seller/pickup-slots');
  return rowsFrom(result).map(decoratePickupSlot);
}

async function loadPickupSlot(token, id) {
  const slotId = positiveInteger(id);
  const slots = await loadPickupSlots(token);
  const slot = slots.find((item) => item.id === slotId);
  if (!slot) throw new ApiError('Pickup slot not found.', 404);
  return slot;
}

async function loadSellerCoupons(token, req) {
  const result = await callMarketplace(token, 'GET', '/seller/coupons');
  return rowsFrom(result).map((coupon) => decorateCoupon(coupon, req));
}

async function loadSellerCoupon(token, id, req) {
  const couponId = positiveInteger(id);
  const coupons = await loadSellerCoupons(token, req);
  const coupon = coupons.find((item) => item.id === couponId);
  if (!coupon) throw new ApiError('Coupon not found.', 404);
  return coupon;
}

// In its last week an item can be renewed without waiting for it to come off the lists.
const RENEW_EARLY_MS = 7 * 24 * 60 * 60 * 1000;

function endsSoon(listing) {
  const end = Date.parse(trimmed(listing.expires_at));
  return Number.isFinite(end) && end - Date.now() <= RENEW_EARLY_MS;
}

function listingTabs(req, activeTab) {
  return LISTING_STATUS_TABS.map((value) => ({
    value,
    label: translateMarketplaceMessage(
      req,
      `govuk_alpha_commerce.my_listings.tab_${value}`,
      LISTING_STATUS_LABELS[value]
    ),
    href: `/marketplace/mine?tab=${value}`,
    active: activeTab === value
  }));
}

function indexQuery(query) {
  const params = new URLSearchParams();
  params.set('limit', '30');

  const search = trimmed(query.q);
  if (search) params.set('q', search);

  const categoryId = positiveInteger(query.category_id);
  if (categoryId !== null) params.set('category_id', String(categoryId));

  const priceType = allowed(query.price_type, PRICE_TYPE_FILTERS, '');
  if (priceType) params.set('price_type', priceType);

  const cursor = trimmed(query.cursor);
  if (cursor) params.set('cursor', cursor);

  return params.toString();
}

// 🔴 My listings asked for ONE page of 100 and filtered it here (until 27 Oct 2026), so a
// seller's 101st listing was unreachable and each tab count was a count of that page.
// Laravel filters own listings by `status` and pages them with a cursor, which is what
// React's MyListingsPage asks for; the API returns no per-status totals, so the tabs
// carry no counts (React shows none either).
function myListingsQuery(userId, tab, query = {}) {
  const params = new URLSearchParams();
  params.set('user_id', String(userId));
  params.set('status', tab);
  params.set('limit', '30');
  appendCursor(params, query);
  return params.toString();
}

function categoryListingsQuery(categoryId, query) {
  const params = new URLSearchParams();
  params.set('limit', '30');
  appendText(params, 'q', query.q);
  params.set('category_id', String(categoryId));
  appendCursor(params, query);
  return params.toString();
}

function advancedSearchQuery(query) {
  const params = new URLSearchParams();
  params.set('limit', '30');
  appendText(params, 'q', query.q);
  appendPositive(params, 'category_id', query.category_id);
  appendDecimal(params, 'price_min', query.price_min);
  appendDecimal(params, 'price_max', query.price_max);
  // One comma-separated value, as React sends: PHP keeps only the LAST of
  // repeated `condition=` keys, so ticking two conditions filtered by one.
  const conditions = arrayFrom(query.condition)
    .map((value) => allowed(value, CONDITIONS, ''))
    .filter(Boolean);
  if (conditions.length > 0) params.set('condition', conditions.join(','));
  appendText(params, 'seller_type', allowed(query.seller_type, ['private', 'business'], ''));
  appendText(params, 'delivery_method', allowed(query.delivery_method, DELIVERY_METHODS, ''));
  const postedWithin = allowed(query.posted_within, ['1', '7', '30', '90'], '');
  appendText(params, 'posted_within', postedWithin);
  appendText(params, 'price_type', allowed(query.price_type, PRICE_TYPE_FILTERS, ''));
  const sort = allowed(query.sort, ['newest', 'price_asc', 'price_desc', 'popular'], 'newest');
  if (sort !== 'newest') params.append('sort', sort);
  appendText(params, 'cursor', query.cursor);
  return params.toString();
}

/**
 * 🔴 Tab names are NOT order statuses, and sending them as such broke three tabs.
 *
 * The `marketplace_orders` enum is pending_payment, paid, shipped, delivered,
 * completed, disputed, refunded, cancelled. `ordersQuery` passed the tab name straight
 * through as `status`, and `MarketplaceOrderService` matches exactly — so the buyer's
 * **Active tab was permanently empty** (no status is called "active"), Completed hid
 * every `delivered` order, and Cancelled hid every `refunded` one. A member could not
 * see an order they had actually placed.
 *
 * The API accepts a comma-separated list (`whereIn`), so each tab maps to the statuses
 * it actually means.
 */
const ORDER_TAB_STATUSES = {
  active: 'pending_payment,paid,shipped',
  completed: 'completed,delivered',
  cancelled: 'cancelled,refunded'
};

function ordersQuery(tab, query = {}, limit = 50) {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (tab !== 'all') {
    params.set('status', Object.hasOwn(ORDER_TAB_STATUSES, tab) ? ORDER_TAB_STATUSES[tab] : tab);
  }
  appendCursor(params, query);
  return params.toString();
}

function translateMarketplaceMessage(req, translationKey, fallbackMessage) {
  if (!translationKey) return fallbackMessage;

  const requestTranslator = typeof req?.t === 'function'
    ? req.t
    : fallbackTranslator;
  const translated = requestTranslator(translationKey);
  return typeof translated === 'string' && translated !== '' && translated !== translationKey
    ? translated
    : fallbackMessage;
}

function statusEntry(req, status) {
  const key = trimmed(status);
  if (MARKETPLACE_SUCCESS_MESSAGES[key]) {
    return {
      type: 'success',
      message: translateMarketplaceMessage(
        req,
        MARKETPLACE_SUCCESS_MESSAGE_KEYS[key],
        MARKETPLACE_SUCCESS_MESSAGES[key]
      )
    };
  }
  if (MARKETPLACE_ERROR_MESSAGES[key]) {
    return {
      type: 'error',
      message: translateMarketplaceMessage(
        req,
        MARKETPLACE_ERROR_MESSAGE_KEYS[key],
        MARKETPLACE_ERROR_MESSAGES[key]
      )
    };
  }
  return null;
}

function formOptions() {
  return {
    priceTypes: PRICE_TYPES.map((value) => ({
      value,
      labelKey: `govuk_alpha_commerce.listing_form.price_type_${value}`
    })),
    conditions: CONDITIONS.map((value) => ({
      value,
      labelKey: `govuk_alpha_commerce.listing_form.condition_${value}`
    })),
    deliveryMethods: DELIVERY_METHODS.map((value) => ({
      value,
      labelKey: `govuk_alpha_commerce.listing_form.delivery_${value}`
    }))
  };
}

function reportReasons(req) {
  return REPORT_REASONS.map((value) => ({
    value,
    label: translateMarketplaceMessage(
      req,
      `govuk_alpha_commerce.report.reason_${value}`,
      REPORT_REASON_LABELS[value]
    )
  }));
}

async function loadCategories(token) {
  const result = await callMarketplace(token, 'GET', '/categories');
  return rowsFrom(result).map(decorateCategory);
}

async function loadListing(token, id) {
  const result = await callMarketplace(token, 'GET', `/listings/${encodeURIComponent(id)}`);
  const listing = objectFrom(result);
  if (!listing) {
    throw new ApiError('Listing not found', 404);
  }
  return decorateListing(listing);
}

function listingRowsFrom(result) {
  return {
    rows: rowsFrom(result).map(decorateListing),
    meta: metaFrom(result)
  };
}

function advancedSearchState(query) {
  const selectedConditions = arrayFrom(query.condition)
    .map((value) => allowed(value, CONDITIONS, ''))
    .filter(Boolean);
  return {
    query: trimmed(query.q),
    categoryId: positiveInteger(query.category_id),
    priceMin: trimmed(query.price_min),
    priceMax: trimmed(query.price_max),
    selectedConditions,
    sellerType: allowed(query.seller_type, ['private', 'business'], ''),
    deliveryMethod: allowed(query.delivery_method, DELIVERY_METHODS, ''),
    postedWithin: allowed(query.posted_within, ['1', '7', '30', '90'], ''),
    priceType: allowed(query.price_type, PRICE_TYPE_FILTERS, ''),
    sort: allowed(query.sort, ['newest', 'price_asc', 'price_desc', 'popular'], 'newest')
  };
}

function priceTypeFilterOptions() {
  return PRICE_TYPE_FILTERS.map((value) => ({ value, labelKey: `govuk_alpha_commerce.listing_form.price_type_${value}` }));
}

// The category "details" a listing was created with (React MarketplaceListingPage:
// template_data). A key the category's template still defines is shown under the
// template's own label; any other key is a machine name, shown humanised as React does.
function templateDetails(listing, templateFields = []) {
  const data = listing && listing.template_data && typeof listing.template_data === 'object' && !Array.isArray(listing.template_data)
    ? listing.template_data
    : {};
  const labels = new Map(templateFields.map((field) => [field.key, field.label]));
  return Object.entries(data).map(([key, value]) => {
    let text;
    if (value === true) text = translateForRequest('cookie_settings.yes');
    else if (value === false) text = translateForRequest('cookie_settings.no');
    else if (Array.isArray(value)) text = formatRequestList(value.map((item) => trimmed(item, 200)));
    else if (value !== null && typeof value === 'object') text = '';
    else text = trimmed(value, 500);
    return { label: labels.get(key) || humanizeLabel(key), value: text };
  }).filter((row) => row.label && row.value);
}

// ---------------------------------------------------------------------------
// Category-specific listing fields (React CreateMarketplaceListingPage /
// EditMarketplaceListingPage, 27 Oct 2026).
//
// GET categories/{id}/template returns `fields: [{ key, label, type, options?,
// required? }]` with type text | number | select. React draws one input per field and
// sends the filled ones as `template_data`. Laravel only checks `template_data` is an
// array, so the required / number / option rules React applies in the browser are
// applied here instead, before the round trip.
//
// Each field posts as `template_<key>`; keys are restricted to a safe character set so
// a template can never name a field that collides with the form's own.
// ---------------------------------------------------------------------------

const TEMPLATE_FIELD_TYPES = ['text', 'number', 'select'];
const TEMPLATE_VALUE_LIMIT = 500;

function normalizeTemplateFields(raw) {
  const data = dataFrom(raw);
  const fields = data && Array.isArray(data.fields) ? data.fields : (Array.isArray(data) ? data : []);
  const seen = new Set();
  return fields.map((field) => {
    const row = field && typeof field === 'object' ? field : {};
    const key = trimmed(row.key, 64);
    if (!/^[A-Za-z0-9_-]+$/.test(key) || seen.has(key)) return null;
    seen.add(key);
    const options = Array.isArray(row.options)
      ? row.options.map((option) => trimmed(option, 200)).filter(Boolean)
      : [];
    let type = allowed(row.type, TEMPLATE_FIELD_TYPES, 'text');
    if (type === 'select' && options.length === 0) type = 'text';
    return {
      key,
      label: trimmed(row.label, 200) || humanizeLabel(key),
      type,
      options,
      required: row.required === true || row.required === 1 || row.required === '1',
      inputName: `template_${key}`,
      id: `template-${key}`
    };
  }).filter(Boolean);
}

/** Never throws for a missing or unreadable template: the form simply has no extra fields. */
async function loadCategoryTemplate(token, categoryId) {
  const id = positiveInteger(categoryId);
  if (id === null) return [];
  try {
    return normalizeTemplateFields(await callMarketplace(token, 'GET', `/categories/${encodeURIComponent(id)}/template`));
  } catch (error) {
    if (isAuthError(error)) throw error;
    return [];
  }
}

/** Every `template_<key>` value posted, whatever the category; used to replay a form. */
function postedTemplateValues(body) {
  const values = {};
  Object.entries(body && typeof body === 'object' ? body : {}).forEach(([name, value]) => {
    const match = /^template_([A-Za-z0-9_-]{1,64})$/.exec(name);
    if (match) values[match[1]] = String(Array.isArray(value) ? value[0] : (value ?? '')).slice(0, TEMPLATE_VALUE_LIMIT);
  });
  return values;
}

function listingTemplateValues(listing) {
  const data = listing && listing.template_data && typeof listing.template_data === 'object' && !Array.isArray(listing.template_data)
    ? listing.template_data
    : {};
  const values = {};
  Object.entries(data).forEach(([key, value]) => {
    if (value === null || typeof value === 'object') return;
    values[key] = String(value).slice(0, TEMPLATE_VALUE_LIMIT);
  });
  return values;
}

/** Errors as `{ key, params, field }` — `field` is the element id the summary links to. */
function templateFieldErrors(fields, values) {
  const errors = [];
  fields.forEach((field) => {
    const value = trimmed(values[field.key]);
    const params = { field: field.label };
    if (value === '') {
      if (field.required) errors.push({ key: 'govuk_alpha_commerce.listing_template.error_required', params, field: field.id });
      return;
    }
    if (field.type === 'number' && !Number.isFinite(Number(value))) {
      errors.push({ key: 'govuk_alpha_commerce.listing_template.error_number', params, field: field.id });
    } else if (field.type === 'select' && !field.options.includes(value)) {
      errors.push({ key: 'govuk_alpha_commerce.listing_template.error_option', params, field: field.id });
    }
  });
  return errors;
}

/** The filled fields only, as React sends them (strings). Empty object when none. */
function templatePayload(fields, values) {
  const payload = {};
  fields.forEach((field) => {
    const value = trimmed(values[field.key], TEMPLATE_VALUE_LIMIT);
    if (value !== '') payload[field.key] = value;
  });
  return payload;
}

function templateFieldsForView(fields, values) {
  return fields.map((field) => ({ ...field, value: String(values[field.key] ?? '') }));
}

// ---------------------------------------------------------------------------
// Listing video (React CreateMarketplaceListingPage: POST listings/{id}/video).
// Laravel accepts one file under `video`, detected type video/mp4, video/webm or
// video/quicktime, 50MB or less (MarketplaceListingController::uploadVideo). The same
// check runs here first so a wrong file is named before the round trip.
// ---------------------------------------------------------------------------

const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const VIDEO_EXTENSION_TYPES = { mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

function videoFileFrom(req) {
  const value = req.files && req.files.video;
  const file = Array.isArray(value) ? value[0] : value;
  return file && typeof file === 'object' && typeof file.filepath === 'string' && file.filepath !== '' ? file : null;
}

function allVideoFiles(req) {
  const value = req.files && req.files.video;
  return (Array.isArray(value) ? value : [value]).filter((file) => file && typeof file.filepath === 'string');
}

/** '' when the file is acceptable, otherwise the translation key of the problem. */
function videoProblem(file) {
  if (!file) return 'govuk_alpha_commerce.listing_video.error_none';
  const match = String(file.originalFilename || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  const expected = match ? VIDEO_EXTENSION_TYPES[match[1]] : '';
  if (!expected || String(file.mimetype || '').toLowerCase() !== expected) return 'govuk_alpha_commerce.listing_video.error_type';
  if (Number(file.size) > MAX_VIDEO_BYTES) return 'govuk_alpha_commerce.listing_video.error_size';
  return '';
}

async function removeVideoFiles(files) {
  await Promise.all(files.filter(Boolean).map((file) => fs.unlink(file.filepath).catch(() => {})));
}

/** Send the video to Laravel. Always removes the temp file; throws whatever the API throws. */
async function uploadListingVideo(token, listingId, file) {
  try {
    return await uploadMarketplaceListingVideo(token, listingId, {
      buffer: await fs.readFile(file.filepath),
      filename: String(file.originalFilename || '').trim() || 'listing-video',
      contentType: String(file.mimetype || '').trim() || 'application/octet-stream'
    });
  } finally {
    await removeVideoFiles([file]);
  }
}

// Seller figures for My listings: only what GET seller/dashboard returns (React MyListingsPage).
function sellerStatsFrom(result) {
  const data = objectFrom(result);
  if (!data) return null;
  const revenueRows = Array.isArray(data.revenue_by_currency) && data.revenue_by_currency.length
    ? data.revenue_by_currency
    : (data.total_revenue !== null && data.total_revenue !== undefined && data.revenue_currency
      ? [{ total: data.total_revenue, currency: data.revenue_currency }]
      : []);
  const count = (value) => new Intl.NumberFormat(getRequestIntlLocale()).format(Number(value) || 0);
  return {
    active: count(data.active_listings),
    sold: count(data.sold_listings),
    views: count(data.total_views),
    revenue: revenueRows
      .map((row) => formatMoney(row && row.total, row && row.currency))
      .filter(Boolean)
  };
}

function advancedSearchOptions() {
  return {
    priceTypeOptions: priceTypeFilterOptions(),
    conditionOptions: CONDITIONS.map((value) => ({ value, label: translateForRequest(CONDITION_KEYS[value]) })),
    deliveryOptions: [
      { value: '', label: 'Any' },
      { value: 'pickup', label: 'Collection only' },
      { value: 'shipping', label: 'Postage' },
      { value: 'both', label: 'Collection or postage' },
      { value: 'community_delivery', label: 'Community delivery' }
    ],
    sellerTypeOptions: [
      { value: '', label: 'Any' },
      { value: 'private', label: 'Private seller' },
      { value: 'business', label: 'Business' }
    ],
    postedWithinOptions: [
      { value: '', label: 'Any time' },
      { value: '1', label: 'Last 24 hours' },
      { value: '7', label: 'Last 7 days' },
      { value: '30', label: 'Last 30 days' },
      { value: '90', label: 'Last 90 days' }
    ],
    sortOptions: [
      { value: 'newest', label: 'Newest first' },
      { value: 'price_asc', label: 'Price: low to high' },
      { value: 'price_desc', label: 'Price: high to low' },
      { value: 'popular', label: 'Most popular' }
    ]
  };
}

function tenantCurrency(req) {
  const configuredCurrency = trimmed(req.accessibleRouting?.tenant?.settings?.default_currency).toUpperCase();
  return /^[A-Z]{3}$/.test(configuredCurrency) ? configuredCurrency : 'EUR';
}

function blankListing(defaultCurrency = 'EUR') {
  return decorateListing({
    price_type: 'free',
    price_currency: defaultCurrency,
    delivery_method: 'pickup',
    quantity: 1
  });
}

function consumeListingFormState(req, key) {
  const state = req.session?.marketplaceListingForms?.[key];
  if (state && req.session?.marketplaceListingForms) {
    delete req.session.marketplaceListingForms[key];
  }
  return state && typeof state === 'object' ? state : null;
}

function couponFormSessionKey(req, key) {
  const tenantSlug = trimmed(
    req.accessibleRouting?.tenant?.slug
      || req.accessibleRouting?.tenantSlug
      || 'default'
  );
  return `marketplaceCouponForm:${tenantSlug}:${key}`;
}

function consumeCouponFormState(req, key) {
  const sessionKey = couponFormSessionKey(req, key);
  const state = req.session?.[sessionKey];
  if (state && req.session) delete req.session[sessionKey];
  return state && typeof state === 'object' ? state : null;
}

// Which FIELD each coupon validation error belongs to.
//
// 🔴 Every summary item used to be `href="#coupon_title"`. A member who typed a bad
// discount value or an unreal expiry date was sent to the Title box, and the
// `#discount_value` field — which exists — was never linked at all. The expiry error is
// worse still: the GOV.UK date input has real sub-field targets and none was used. Keys
// come from `couponValidationErrors` in routes/marketplace-actions.js; values are the
// element ids in views/marketplace/coupon-form.njk.
const COUPON_ERROR_FIELDS = {
  'govuk_alpha_commerce.coupons.error_title': 'coupon_title',
  'govuk_alpha_commerce.coupons.error_discount_value': 'discount_value',
  'web_uk.date_input.date_invalid': 'valid_until-day'
};

function couponErrorMessage(req, error) {
  if (error && typeof error === 'object' && error.key) {
    return translateMarketplaceMessage(req, error.key, error.key);
  }
  if (error && typeof error === 'object') return trimmed(error.text, 2000);
  return trimmed(error, 2000);
}

/**
 * Split the stashed coupon errors into per-field errors and one page-level message.
 *
 * An API rejection arrives as `{ text }` with no key, so it has no field — it becomes the
 * page-level sentence rather than a link-less list item. See `listingFormErrors` above for
 * why that distinction matters.
 */
function couponFormErrors(req, state) {
  const errors = Array.isArray(state?.errors) ? state.errors : [];
  const errorList = [];
  const fieldErrors = {};
  let formMessage = '';

  errors.forEach((error) => {
    const message = couponErrorMessage(req, error);
    if (!message) return;
    const field = error && typeof error === 'object' && error.key
      ? (trimmed(error.field, 80) || COUPON_ERROR_FIELDS[error.key])
      : undefined;
    if (!field) {
      if (formMessage === '') formMessage = message;
      return;
    }
    if (fieldErrors[field] === undefined) {
      fieldErrors[field] = message;
      errorList.push({ text: message, href: `#${field}` });
    }
  });

  return { errorList, fieldErrors, formMessage };
}

function couponDiscountTypeOptions(req) {
  return COUPON_DISCOUNT_TYPES.map((value) => ({
    value,
    label: translateMarketplaceMessage(
      req,
      `govuk_alpha_commerce.coupons.discount_type_${value}`,
      COUPON_DISCOUNT_LABELS[value]
    )
  }));
}

function couponStatusOptions(req) {
  return COUPON_STATUSES.map((value) => ({
    value,
    label: translateMarketplaceMessage(
      req,
      `govuk_alpha_commerce.coupons.status_${value}`,
      COUPON_STATUS_LABELS[value]
    )
  }));
}

function onboardingFormSessionKey(req) {
  const tenantSlug = trimmed(
    req.accessibleRouting?.tenant?.slug
      || req.accessibleRouting?.tenantSlug
      || 'default'
  );
  return `marketplaceOnboardingForm:${tenantSlug}`;
}

function consumeOnboardingFormState(req) {
  const sessionKey = onboardingFormSessionKey(req);
  const state = req.session?.[sessionKey];
  if (state && req.session) delete req.session[sessionKey];
  return state && typeof state === 'object' ? state : null;
}

// Which FIELD each seller-onboarding error belongs to.
//
// 🔴 views/marketplace/onboarding.njk linked every message to `#display_name`, so a
// business seller who left the BUSINESS NAME blank was pointed at the display-name box and
// the business-name field was never reachable from the summary at all. With both blank, the
// summary showed two items aiming at the same field.
const ONBOARDING_ERROR_FIELDS = {
  'govuk_alpha_commerce.onboarding.error_display_name': 'display_name',
  'govuk_alpha_commerce.onboarding.error_business_name': 'business_name'
};

// Page order, so the summary lists errors the way the member reads the form.
const ONBOARDING_FIELD_ORDER = [
  'display_name',
  'business_name',
  ...ONBOARDING_DAYS.map((day) => `hours_${day}_open`),
  'avatar',
  'cover_image'
];

function onboardingFormErrors(req, state) {
  const keys = Array.isArray(state?.errorKeys) ? state.errorKeys : [];
  const fieldErrors = {};
  let formMessage = '';

  keys.forEach((key) => {
    const message = translateMarketplaceMessage(req, key, key);
    if (!message) return;
    // The hours and photo errors name their field when they are recorded.
    const errorFieldFor = state?.errorFieldFor && typeof state.errorFieldFor === 'object' ? state.errorFieldFor : {};
    const field = (Object.hasOwn(errorFieldFor, key) && ONBOARDING_FIELD_ORDER.includes(errorFieldFor[key]))
      ? errorFieldFor[key]
      : ONBOARDING_ERROR_FIELDS[key];
    if (!field) {
      if (formMessage === '') formMessage = message;
      return;
    }
    if (fieldErrors[field] === undefined) fieldErrors[field] = message;
  });

  const errorList = ONBOARDING_FIELD_ORDER
    .filter((field) => fieldErrors[field] !== undefined)
    .map((field) => ({ text: fieldErrors[field], href: `#${field}` }));

  return { errorList, fieldErrors, formMessage };
}

function reportFormSessionKey(req, id) {
  const tenantSlug = trimmed(
    req.accessibleRouting?.tenant?.slug
      || req.accessibleRouting?.tenantSlug
      || 'default'
  );
  return `marketplaceReportForm:${tenantSlug}:${id}`;
}

function consumeReportFormState(req, id) {
  const sessionKey = reportFormSessionKey(req, id);
  const state = req.session?.[sessionKey];
  if (state && req.session) delete req.session[sessionKey];
  return state && typeof state === 'object' ? state : null;
}

function reportFormErrors(req, state) {
  if (!Array.isArray(state?.errors)) return [];
  return state.errors.map((error) => ({
    field: error.field === 'reason' ? 'reason' : 'description',
    message: error.text || translateMarketplaceMessage(req, error.key, error.key)
  }));
}

// Which FIELD each listing validation error belongs to.
//
// 🔴 The form used to render one hardcoded `href="#title"` for every message and no
// field-level error at all, so a member who left the price blank was told "Enter a price"
// under a link that jumped to the Title box, with nothing on the page marking Price. GDS
// requires the summary to link to the field at fault and the field itself to be marked.
// The keys come from `listingValidationErrorKeys` in routes/marketplace-actions.js; the
// values are the element ids in views/marketplace/form.njk.
const LISTING_ERROR_FIELDS = {
  'govuk_alpha_commerce.listing_form.error_title': 'title',
  'govuk_alpha_commerce.listing_form.error_description': 'description',
  'govuk_alpha_commerce.listing_form.error_price': 'price',
  // Optional photos on the create form (26 Oct 2026).
  'govuk_alpha_commerce.photos.error_too_many': 'images',
  'govuk_alpha_commerce.photos.error_type': 'images',
  'govuk_alpha_commerce.photos.error_size': 'images',
  // A description given for several photos at once (photo descriptions, Nov 2026).
  'govuk_alpha_commerce.photos.error_alt_several': 'photo_alt',
  // Optional video on the create form (27 Oct 2026).
  'govuk_alpha_commerce.listing_video.error_type': 'video',
  'govuk_alpha_commerce.listing_video.error_size': 'video'
};

/**
 * Split the stashed error keys into per-field errors and one page-level message.
 *
 * `errorList` keeps `errorKeys` order, which is field order down the page — GDS requires
 * the summary to list errors in the order the fields appear.
 *
 * A whole-form failure (the API refused the save, or the session state was lost) is NOT a
 * field error: an error summary list is a list of LINKS to things to fix, so a page-level
 * failure is rendered as a plain sentence in the summary body instead of a link-less item
 * a keyboard user can land on and get nowhere from.
 */
function listingFormErrors(req, state, status) {
  const keys = Array.isArray(state?.errorKeys) ? state.errorKeys : [];
  const errorList = [];
  const fieldErrors = {};
  let formMessage = '';

  keys.forEach((entry) => {
    // A category-specific field error carries its own target and the field's label:
    // `{ key, params: { field }, field: 'template-<key>' }`.
    const isObject = entry && typeof entry === 'object';
    const key = isObject ? entry.key : entry;
    const message = isObject
      ? (typeof req?.t === 'function' ? req.t : translateForRequest)(key, entry.params || {})
      : translateMarketplaceMessage(req, key, key);
    const field = isObject ? trimmed(entry.field, 80) : LISTING_ERROR_FIELDS[key];
    if (!field) {
      if (formMessage === '') formMessage = message;
      return;
    }
    if (fieldErrors[field] === undefined) {
      fieldErrors[field] = message;
      errorList.push({ text: message, href: `#${field}` });
    }
  });

  if (errorList.length === 0 && formMessage === '') {
    const entry = statusEntry(req, status);
    if (entry?.type === 'error') formMessage = entry.message;
  }

  return { errorList, fieldErrors, formMessage };
}

router.get('/', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  const priceType = allowed(req.query.price_type, PRICE_TYPE_FILTERS, '');
  // React shows the featured section only while nothing is searched or filtered.
  const showFeatured = !trimmed(req.query.q) && positiveInteger(req.query.category_id) === null
    && !priceType && !trimmed(req.query.cursor);
  try {
    const [listingResult, categories, featuredResult] = await Promise.all([
      callMarketplace(token, 'GET', `/listings?${indexQuery(req.query)}`),
      loadCategories(token),
      showFeatured
        ? callMarketplace(token, 'GET', '/listings/featured').catch((error) => {
          if (isAuthError(error)) throw error;
          return { data: [] };
        })
        : Promise.resolve({ data: [] })
    ]);
    return res.render('marketplace/index', {
      featured: rowsFrom(featuredResult).map(decorateListing).filter((item) => item.id).slice(0, 4),
      priceType,
      priceTypeOptions: priceTypeFilterOptions(),
      title: 'Marketplace & Freecycle',
      titleKey: 'marketplace.title',
      activeNav: 'explore',
      activeTab: 'browse',
      listings: rowsFrom(listingResult).map(decorateListing),
      categories,
      query: trimmed(req.query.q),
      categoryId: positiveInteger(req.query.category_id),
      status: statusEntry(req, req.query.status),
      pagination: pageLinks('/marketplace', req.query, metaFrom(listingResult))
    });
  } catch (error) {
    return renderMarketplaceError(error, res);
  }
}));

router.get('/create', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const categories = await loadCategories(token);
    const defaultCurrency = tenantCurrency(req);
    const formState = consumeListingFormState(req, 'create');
    const listing = { ...blankListing(defaultCurrency), ...(formState?.values || {}) };
    const templateFields = await loadCategoryTemplate(token, listing.categoryId);
    return res.render('marketplace/form', {
      title: 'Create a listing',
      titleKey: 'govuk_alpha_commerce.listing_form.title_create',
      activeNav: 'explore',
      activeTab: 'mine',
      mode: 'create',
      isEdit: false,
      listing,
      templateFields: templateFieldsForView(templateFields, formState?.values?.templateValues || {}),
      categories,
      action: '/marketplace/create',
      ...listingFormErrors(req, formState, req.query.status),
      ...formOptions()
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Create a listing');
  }
}));

router.get('/mine', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const profile = dataFrom(await getRequestProfile(req, token)) || {};
    const currentUserId = positiveInteger(profile.id ?? profile.user_id);
    if (currentUserId === null) {
      throw new ApiError('Authenticated marketplace profile is missing an id.', 502);
    }
    const tab = allowed(req.query.tab, LISTING_STATUS_TABS, 'active');
    const [listingResult, dashboardResult] = await Promise.all([
      callMarketplace(token, 'GET', `/listings?${myListingsQuery(currentUserId, tab, req.query)}`),
      callMarketplace(token, 'GET', '/seller/dashboard').catch((error) => {
        if (isAuthError(error)) throw error;
        return null;
      })
    ]);
    const { rows: tabListings, meta } = listingRowsFrom(listingResult);
    return res.render('marketplace/manage', {
      title: 'My listings',
      titleKey: 'govuk_alpha_commerce.my_listings.title',
      activeNav: 'explore',
      activeTab: 'mine',
      // Defensive: the API already filtered by status.
      listings: tabListings
        .filter((listing) => trimmed(listing.status) === tab)
        .map((listing) => ({
          ...listing,
          canRenew: tab === 'expired' || (tab === 'active' && endsSoon(listing)),
          showsEndDate: tab === 'active' && listing.moderation_status !== 'pending' && Date.parse(trimmed(listing.expires_at)) > Date.now()
        })),
      tab,
      tabs: listingTabs(req, tab),
      sellerStats: dashboardResult ? sellerStatsFrom(dashboardResult) : null,
      pagination: pageLinks('/marketplace/mine', { tab, cursor: req.query.cursor }, meta),
      status: statusEntry(req, req.query.status)
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'My listings');
  }
}));

router.get('/saved', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const listingResult = await callMarketplace(token, 'GET', `/listings/saved?limit=50${cursorSuffix(req.query)}`);
    const { rows: listings, meta } = listingRowsFrom(listingResult);
    return res.render('marketplace/listing-list', {
      title: 'Saved items',
      titleKey: 'govuk_alpha_commerce.saved.title',
      activeNav: 'explore',
      activeTab: 'saved',
      listings,
      mode: 'saved',
      status: trimmed(req.query.status) === 'unsaved' ? statusEntry(req, 'unsaved') : null,
      pagination: pageLinks('/marketplace/saved', req.query, meta)
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Saved items');
  }
}));

router.get('/free', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const listingResult = await callMarketplace(token, 'GET', `/listings/free?limit=50${cursorSuffix(req.query)}`);
    const { rows: listings, meta } = listingRowsFrom(listingResult);
    return res.render('marketplace/listing-list', {
      title: 'Free items',
      titleKey: 'govuk_alpha_commerce.free_items.title',
      activeNav: 'explore',
      activeTab: 'free',
      listings,
      mode: 'free',
      status: null,
      pagination: pageLinks('/marketplace/free', req.query, meta)
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Free items');
  }
}));

// Borrow & lend (React `marketplace/borrow`, 26 Oct 2026): only the listings members are
// lending. Lend listings could be created and opened here, but nothing listed them on
// their own, so a member looking for something to borrow had to sift the whole market.
router.get('/borrow', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const params = new URLSearchParams({ price_type: 'lend', limit: '30' });
    appendCursor(params, req.query);
    const listingResult = await callMarketplace(token, 'GET', `/listings?${params.toString()}`);
    const { rows: listings, meta } = listingRowsFrom(listingResult);
    return res.render('marketplace/listing-list', {
      title: 'Borrow and lend',
      titleKey: 'govuk_alpha_commerce.borrow.title',
      activeNav: 'explore',
      activeTab: 'borrow',
      listings,
      mode: 'borrow',
      status: null,
      pagination: pageLinks('/marketplace/borrow', req.query, meta)
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Borrow and lend');
  }
}));

// React's "Become a marketplace partner" pages (`marketplace/become-partner` and
// `marketplace/seller/onboarding`) are the same merchant-onboarding wizard this site
// already serves at /marketplace/onboarding. A link in React's shape lands there.
router.get(['/become-partner', '/seller/onboarding'], (req, res) => redirectTo(res, '/marketplace/onboarding'));

router.get('/category/:slug([A-Za-z0-9_-]+)', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  const slug = trimmed(req.params.slug, 120);
  try {
    const categories = await loadCategories(token);
    const category = categories.find((item) => item.slug === slug);
    if (!category) throw new ApiError('Category not found', 404);
    const result = await callMarketplace(
      token,
      'GET',
      `/listings?${categoryListingsQuery(category.id, req.query)}`
    );
    const listingResult = listingRowsFrom(result);
    return res.render('marketplace/listing-list', {
      title: category.name,
      activeNav: 'explore',
      activeTab: 'browse',
      backHref: '/marketplace',
      listings: listingResult.rows,
      mode: 'category',
      query: trimmed(req.query.q),
      category,
      status: null,
      pagination: pageLinks(`/marketplace/category/${encodeURIComponent(category.slug)}`, req.query, listingResult.meta)
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Marketplace category');
  }
}));

router.get('/search', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const [listingResult, categories] = await Promise.all([
      callMarketplace(token, 'GET', `/listings?${advancedSearchQuery(req.query)}`),
      loadCategories(token)
    ]);
    const listings = listingRowsFrom(listingResult);
    return res.render('marketplace/search', {
      title: 'Advanced search',
      titleKey: 'govuk_alpha_commerce.marketplace_advanced.title',
      activeNav: 'explore',
      activeTab: 'browse',
      listings: listings.rows,
      categories,
      state: advancedSearchState(req.query),
      status: statusEntry(req, req.query.status),
      pagination: pageLinks('/marketplace/search', req.query, listings.meta),
      ...advancedSearchOptions()
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Advanced search');
  }
}));

// ---------------------------------------------------------------------------
// "Near me" (React MarketplaceMapSearchPage, 27 Oct 2026) — without the map.
// The same /listings/nearby parameters React sends (latitude, longitude, radius, q,
// category_id, limit=100), centred on the location saved in the member's profile.
// Never the device's location: no JavaScript, no geolocation prompt, nothing guessed.
// A member with no saved location is sent to add one; there is no default place.
// ---------------------------------------------------------------------------
const NEARBY_RADIUS_OPTIONS = [5, 10, 25, 50, 100];
const NEARBY_DEFAULT_RADIUS = 25;

function profileCoordinate(value, min, max) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

router.get('/nearby', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  const t = typeof res.locals.t === 'function' ? res.locals.t : translateForRequest;
  const requestedRadius = Number(req.query.radius);
  const radius = NEARBY_RADIUS_OPTIONS.includes(requestedRadius) ? requestedRadius : NEARBY_DEFAULT_RADIUS;
  const query = trimmed(req.query.q, 255);
  const categoryId = positiveInteger(req.query.category_id);

  try {
    const profile = dataFrom(await getRequestProfile(req, token)) || {};
    const latitude = profileCoordinate(profile.latitude ?? profile.lat, -90, 90);
    const longitude = profileCoordinate(profile.longitude ?? profile.lng ?? profile.lon, -180, 180);
    const hasLocation = latitude !== null && longitude !== null;
    const categories = await loadCategories(token).catch((error) => {
      if (isAuthError(error)) throw error;
      return [];
    });

    let listings = [];
    let loadFailed = false;
    if (hasLocation) {
      const params = new URLSearchParams();
      params.set('latitude', String(latitude));
      params.set('longitude', String(longitude));
      params.set('radius', String(radius));
      if (query) params.set('q', query);
      if (categoryId) params.set('category_id', String(categoryId));
      params.set('limit', '100');
      try {
        const result = await callMarketplaceApi(token, 'GET', `/listings/nearby?${params.toString()}`);
        const formatNumber = typeof res.locals.formatLocaleNumber === 'function'
          ? res.locals.formatLocaleNumber
          : (value) => String(value);
        listings = rowsFrom(result).map((row) => {
          const item = decorateListing(row);
          const distance = Number(row && row.distance_km);
          item.distanceLabel = row && row.distance_km !== null && row.distance_km !== undefined && Number.isFinite(distance)
            ? t('govuk_alpha_commerce.nearby.distance', {
              km: formatNumber(Math.round(distance * 10) / 10, { minimumFractionDigits: 1, maximumFractionDigits: 1 })
            })
            : '';
          return item;
        }).filter((item) => item.id);
      } catch (error) {
        if (isAuthError(error)) throw error;
        loadFailed = true;
      }
    }

    return res.render('marketplace/nearby', {
      title: t('govuk_alpha_commerce.nearby.title'),
      activeNav: 'explore',
      activeTab: 'browse',
      hasLocation,
      listings,
      loadFailed,
      categories,
      radius,
      radiusOptions: NEARBY_RADIUS_OPTIONS,
      query,
      categoryId
    });
  } catch (error) {
    return renderMarketplaceError(error, res);
  }
}));

router.get('/seller/:sellerId(\\d+)', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const [sellerResult, listingResult] = await Promise.all([
      callMarketplace(token, 'GET', `/sellers/${encodeURIComponent(req.params.sellerId)}`),
      callMarketplace(token, 'GET', `/sellers/${encodeURIComponent(req.params.sellerId)}/listings?per_page=50${cursorSuffix(req.query)}`)
    ]);
    const translate = typeof res.locals.t === 'function' ? res.locals.t : fallbackTranslator;
    const seller = decorateSeller(objectFrom(sellerResult), translate);
    return res.render('marketplace/seller', {
      title: seller.name,
      activeNav: 'explore',
      seller,
      listings: listingRowsFrom(listingResult).rows,
      pagination: pageLinks(`/marketplace/seller/${encodeURIComponent(req.params.sellerId)}`, req.query, metaFrom(listingResult))
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Seller profile');
  }
}));

router.get('/offers', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  const tab = allowed(req.query.tab, OFFER_TABS, 'received');
  try {
    const result = tab === 'sent'
      ? await callMarketplace(token, 'GET', `/my-offers/sent?per_page=50${cursorSuffix(req.query)}`)
      : await callMarketplace(token, 'GET', `/my-offers/received?per_page=50${cursorSuffix(req.query)}`);
    return res.render('marketplace/offers', {
      title: 'My offers',
      titleKey: 'govuk_alpha_commerce.offers.title',
      activeNav: 'explore',
      activeTab: 'offers',
      tab,
      offers: rowsFrom(result).map((offer) => decorateOffer(offer, tab, res.locals.t)),
      status: statusEntry(req, req.query.status),
      pagination: pageLinks('/marketplace/offers', { ...req.query, tab }, metaFrom(result))
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'My offers');
  }
}));

router.get('/offers/:id(\\d+)/buy', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;
  const id = Number(req.params.id);
  try {
    const checkout = await acceptedOfferCheckout(token, id);
    if (checkout.existingOrder) return redirectTo(res, '/marketplace/orders?status=ordered');
    let idempotencyKey = trimmed(req.session[acceptedOfferSessionKey(id)], 100);
    if (idempotencyKey.length < 16 || req.session[acceptedOfferCompletedSessionKey(id)]) {
      idempotencyKey = `accessible-marketplace-offer-${randomUUID()}`;
      req.session[acceptedOfferSessionKey(id)] = idempotencyKey;
      req.session[acceptedOfferCompletedSessionKey(id)] = false;
    }
    const buyError = req.session[acceptedOfferErrorSessionKey(id)] || null;
    delete req.session[acceptedOfferErrorSessionKey(id)];
    return res.render('marketplace/buy', {
      title: res.locals.t('govuk_alpha_commerce.buy.accepted_offer_title'),
      activeNav: 'explore',
      item: checkout.item,
      acceptedOfferCheckout: true,
      shippingOptions: checkout.shippingOptions,
      pickupSlots: checkout.pickupSlots,
      idempotencyKey,
      buyError,
      oldInput: buyError?.oldInput || {},
      formAction: `/marketplace/offers/${id}/buy`,
      backUrl: '/marketplace/offers?tab=sent',
      backLabel: res.locals.t('govuk_alpha_commerce.common.back_to_offers'),
      cancelUrl: '/marketplace/offers?tab=sent'
    });
  } catch (error) {
    return renderMarketplaceError(error, res, res.locals.t('govuk_alpha_commerce.buy.accepted_offer_title'));
  }
}));

async function ordersViewModel(req, res, role) {
  const token = requireToken(req, res);
  if (!token) return null;

  const isSeller = role === 'seller';
  const allowedTabs = isSeller ? SELLER_ORDER_TABS : BUYER_ORDER_TABS;
  const tab = allowed(req.query.tab, allowedTabs, 'all');
  const translate = typeof res.locals.t === 'function' ? res.locals.t : fallbackTranslator;
  try {
    const result = isSeller
      ? await callMarketplace(token, 'GET', `/orders/sales?${ordersQuery(tab, req.query)}`)
      : await callMarketplace(token, 'GET', `/orders/purchases?${ordersQuery(tab, req.query)}`);
    return {
      title: isSeller ? 'Sales' : 'My orders',
      titleKey: isSeller
        ? 'govuk_alpha_commerce.orders_seller.title'
        : 'govuk_alpha_commerce.orders_buyer.title',
      activeNav: 'explore',
      activeTab: isSeller ? 'sales' : 'orders',
      role,
      isSeller,
      tab,
      tabs: allowedTabs.map((value) => ({
        value,
        label: translate(`govuk_alpha_commerce.orders.tab_${value}`),
        href: `${isSeller ? '/marketplace/sales' : '/marketplace/orders'}?tab=${value}`,
        active: value === tab
      })),
      orders: rowsFrom(result).map((order) => decorateOrder(order, role, translate)),
      status: statusEntry(req, req.query.status),
      pagination: pageLinks(isSeller ? '/marketplace/sales' : '/marketplace/orders', { ...req.query, tab }, metaFrom(result))
    };
  } catch (error) {
    renderMarketplaceError(error, res, isSeller ? 'Sales' : 'My orders');
    return null;
  }
}

router.get('/orders', asyncRoute(async (req, res) => {
  const viewModel = await ordersViewModel(req, res, 'buyer');
  return viewModel ? res.render('marketplace/orders', viewModel) : undefined;
}));
router.get('/sales', asyncRoute(async (req, res) => {
  const viewModel = await ordersViewModel(req, res, 'seller');
  return viewModel ? res.render('marketplace/orders', viewModel) : undefined;
}));

router.get('/pickups', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const result = await callMarketplace(token, 'GET', '/me/pickups');
    return res.render('marketplace/pickups', {
      title: 'My collections',
      titleKey: 'govuk_alpha_commerce.pickups.title',
      activeNav: 'explore',
      activeTab: 'orders',
      reservations: rowsFrom(result).map((reservation) => decorateReservation(reservation))
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'My collections');
  }
}));

router.get('/onboarding', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const result = await callMerchantOnboardingApi(token, 'GET', '/status').catch((error) => {
      if (isAuthError(error)) {
        throw error;
      }
      return {};
    });
    const onboarding = onboardingProfile(result);
    const formState = consumeOnboardingFormState(req);
    const statusKey = trimmed(req.query.status);
    return res.render('marketplace/onboarding', {
      title: 'Become a seller',
      titleKey: 'govuk_alpha_commerce.onboarding.title',
      activeNav: 'explore',
      activeTab: 'sell',
      sellerTypes: SELLER_TYPES.map((value) => ({
        value,
        label: translateMarketplaceMessage(
          req,
          `govuk_alpha_commerce.onboarding.seller_type_${value}`,
          SELLER_TYPE_LABELS[value]
        )
      })),
      ...onboarding,
      profile: { ...onboarding.profile, ...(formState?.profile || {}) },
      address: { ...onboarding.address, ...(formState?.address || {}) },
      hours: formState?.hours && typeof formState.hours === 'object' ? { ...onboarding.hours, ...formState.hours } : onboarding.hours,
      hoursDays: ONBOARDING_DAYS,
      // File fields need the multipart parser mounted for this path in server.js,
      // which sets this flag beside it; without it a multipart post would fail
      // the CSRF check, so the photo fields are simply not offered.
      photoUploadsAvailable: Boolean(req.app && req.app.locals && req.app.locals.marketplaceOnboardingUploads),
      ...onboardingFormErrors(req, formState),
      status: ['onboarding-complete', 'onboarding-failed'].includes(statusKey)
        ? statusEntry(req, statusKey)
        : null
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Become a seller');
  }
}));

router.get('/slots', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const slots = await loadPickupSlots(token);
    return res.render('marketplace/slots', {
      title: 'Pickup slots',
      titleKey: 'govuk_alpha_commerce.slots.title',
      activeNav: 'explore',
      activeTab: 'slots',
      slots,
      emptySlot: {
        slotStartInput: '',
        slotEndInput: '',
        slotStartParts: splitDateTime(''),
        slotEndParts: splitDateTime(''),
        capacity: 5,
        isRecurring: false,
        isActive: true
      },
      status: statusEntry(req, req.query.status),
      orderReference: positiveInteger(req.query.order_id)
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Pickup slots');
  }
}));

router.get('/slots/:id(\\d+)/edit', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const slot = await loadPickupSlot(token, req.params.id);
    return res.render('marketplace/slot-form', {
      title: 'Edit pickup slot',
      titleKey: 'govuk_alpha_commerce.slots.title_edit',
      activeNav: 'explore',
      activeTab: 'slots',
      slot,
      action: `/marketplace/slots/${slot.id}/update`,
      submitLabel: 'Save changes',
      status: statusEntry(req, req.query.status)
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Edit pickup slot');
  }
}));

router.get('/coupons', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const coupons = await loadSellerCoupons(token, req);
    const statusKey = trimmed(req.query.status);
    return res.render('marketplace/coupons', {
      title: 'My coupons',
      titleKey: 'govuk_alpha_commerce.coupons.title',
      activeNav: 'explore',
      activeTab: 'sell',
      coupons,
      status: ['coupon-created', 'coupon-deleted', 'coupon-delete-failed'].includes(statusKey)
        ? statusEntry(req, statusKey)
        : null
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'My coupons');
  }
}));

router.get('/coupons/new', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  const formState = consumeCouponFormState(req, 'create');
  const coupon = {
    ...decorateCoupon({ discount_type: 'percent', status: 'draft' }, req),
    ...(formState?.values || {})
  };
  try {
    return res.render('marketplace/coupon-form', {
      title: 'Create a coupon',
      titleKey: 'govuk_alpha_commerce.coupons.title_create',
      activeNav: 'explore',
      activeTab: 'sell',
      mode: 'create',
      isEdit: false,
      coupon,
      action: '/marketplace/coupons/new',
      discountTypes: couponDiscountTypeOptions(req),
      statuses: couponStatusOptions(req),
      ...(await couponScopeOptions(req, token, coupon)),
      ...couponFormErrors(req, formState),
      status: null
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Create a coupon');
  }
}));

router.get('/coupons/:id(\\d+)/edit', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const coupon = await loadSellerCoupon(token, req.params.id, req);
    const formState = consumeCouponFormState(req, `edit:${coupon.id}`);
    const statusKey = trimmed(req.query.status);
    const merged = { ...coupon, ...(formState?.values || {}) };
    return res.render('marketplace/coupon-form', {
      title: 'Edit your coupon',
      titleKey: 'govuk_alpha_commerce.coupons.title_edit',
      activeNav: 'explore',
      activeTab: 'sell',
      mode: 'edit',
      isEdit: true,
      coupon: merged,
      action: `/marketplace/coupons/${coupon.id}/update`,
      discountTypes: couponDiscountTypeOptions(req),
      statuses: couponStatusOptions(req),
      ...(await couponScopeOptions(req, token, merged)),
      ...couponFormErrors(req, formState),
      status: ['coupon-saved', 'coupon-save-failed'].includes(statusKey)
        ? statusEntry(req, statusKey)
        : null
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Edit your coupon');
  }
}));

router.get('/:id(\\d+)/edit', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const [listing, categories] = await Promise.all([
      loadListing(token, req.params.id),
      loadCategories(token)
    ]);
    const formState = consumeListingFormState(req, `edit:${listing.id}`);
    const merged = { ...listing, ...(formState?.values || {}) };
    const templateFields = await loadCategoryTemplate(token, merged.categoryId);
    const templateValues = formState?.values?.templateValues || listingTemplateValues(listing);
    return res.render('marketplace/form', {
      title: 'Edit your listing',
      titleKey: 'govuk_alpha_commerce.listing_form.title_edit',
      activeNav: 'explore',
      activeTab: 'mine',
      mode: 'edit',
      isEdit: true,
      listing: merged,
      templateFields: templateFieldsForView(templateFields, templateValues),
      categories,
      action: `/marketplace/${listing.id}/update`,
      ...listingFormErrors(req, formState, req.query.status),
      ...formOptions()
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Edit your listing');
  }
}));

router.get('/:id(\\d+)/buy', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const id = Number(req.params.id);
    const checkout = await directBuyCheckout(token, id);
    let idempotencyKey = trimmed(req.session[directBuySessionKey(id)], 100);
    if (idempotencyKey.length < 16 || req.session[directBuyCompletedSessionKey(id)]) {
      idempotencyKey = `accessible-marketplace-${randomUUID()}`;
      req.session[directBuySessionKey(id)] = idempotencyKey;
      req.session[directBuyCompletedSessionKey(id)] = false;
    }
    const buyError = req.session[directBuyErrorSessionKey(id)] || null;
    delete req.session[directBuyErrorSessionKey(id)];
    // 🔴 The confirmation page showed the PER-UNIT price while the server charges
    // unit x quantity, so buying 3 of a 5-credit item displayed "5 time credits" and
    // debited 15. The quantity now travels in the query string, so the total below is
    // computed from a quantity the member has actually confirmed and is always the
    // figure the Buy button will charge.
    const quantity = buyQuantity(req.query.quantity, buyError?.oldInput?.quantity);
    return res.render('marketplace/buy', {
      title: 'Confirm your purchase',
      titleKey: 'govuk_alpha_commerce.buy.title',
      activeNav: 'explore',
      item: checkout.item,
      quantity,
      totalLabel: buyTotalLabel(checkout.item, quantity),
      shippingOptions: checkout.shippingOptions,
      pickupSlots: checkout.pickupSlots,
      idempotencyKey,
      buyError,
      oldInput: buyError?.oldInput || {},
      status: buyError ? null : statusEntry(req, req.query.status)
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Confirm your purchase');
  }
}));

router.get('/:id(\\d+)/offer', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const listing = await loadListing(token, req.params.id);
    if (listing.isOwnItem) throw new ApiError('Cannot offer on own listing', 403);
    if (!listing.canOffer) return redirectTo(res, `/marketplace/${listing.id}`);
    const replay = req.session?.[offerFormSessionKey(listing.id)] || null;
    if (req.session) delete req.session[offerFormSessionKey(listing.id)];
    const status = statusEntry(req, req.query.status);
    return res.render('marketplace/offer', {
      title: 'Make an offer',
      titleKey: 'govuk_alpha_commerce.offer.title',
      activeNav: 'explore',
      item: listing,
      offerErrors: status?.type === 'error' ? [res.locals.apiRefusal || status.message] : [],
      oldInput: replay || {}
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Make an offer');
  }
}));

router.get('/:id(\\d+)/report', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const listing = await loadListing(token, req.params.id);
    const formState = consumeReportFormState(req, listing.id);
    const errors = reportFormErrors(req, formState);
    return res.render('marketplace/report', {
      title: 'Report a listing',
      titleKey: 'govuk_alpha_commerce.report.title',
      activeNav: 'explore',
      item: listing,
      reasons: reportReasons(req),
      oldInput: formState?.values || {},
      reportErrors: errors,
      reasonError: errors.find((error) => error.field === 'reason') || null,
      descriptionError: errors.find((error) => error.field === 'description') || null
    });
  } catch (error) {
    return renderMarketplaceError(error, res, 'Report a listing');
  }
}));

router.get('/:id(\\d+)', asyncRoute(async (req, res) => {
  const token = requireToken(req, res);
  if (!token) return undefined;

  try {
    const listing = await loadListing(token, req.params.id);
    // React: "More from this seller", four of their listings minus this one.
    let sellerListings = [];
    if (listing.sellerId) {
      try {
        const result = await callMarketplace(token, 'GET', `/sellers/${encodeURIComponent(listing.sellerId)}/listings?per_page=5`);
        sellerListings = rowsFrom(result).map(decorateListing).filter((item) => item.id && item.id !== listing.id).slice(0, 4);
      } catch (error) {
        if (isAuthError(error)) throw error;
        sellerListings = [];
      }
    }
    // Label the item details with the category template's own names where it has one.
    const hasDetails = listing.template_data && typeof listing.template_data === 'object'
      && Object.keys(listing.template_data).length > 0;
    const templateFields = hasDetails ? await loadCategoryTemplate(token, listing.categoryId) : [];
    return res.render('marketplace/detail', {
    ...await detailTranslationLocals(req, res, token, listing, detailTranslation),
      title: listing.title,
      activeNav: 'explore',
      item: listing,
      itemDetails: templateDetails(listing, templateFields),
      sellerListings,
      status: statusEntry(req, req.query.status)
    });
  } catch (error) {
    return renderMarketplaceError(error, res);
  }
}));

module.exports = router;
// Shared with routes/marketplace-member-tools.js (photos, shipping options, reports).
module.exports.helpers = {
  decorateListing,
  decorateOrder,
  formatMoney,
  tenantCurrency,
  // Category-specific fields and the listing video (27 Oct 2026), shared with
  // routes/marketplace-actions.js (create/update) and marketplace-member-tools.js (video page).
  loadCategoryTemplate,
  postedTemplateValues,
  templateFieldErrors,
  templatePayload,
  MAX_VIDEO_BYTES,
  videoFileFrom,
  allVideoFiles,
  videoProblem,
  removeVideoFiles,
  uploadListingVideo
};
