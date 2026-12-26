// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const express = require('express');
const { randomUUID } = require('crypto');
const { requireAuth } = require('../middleware/auth');
const {
  getBalance,
  getTransactions,
  transferWalletCredits,
  donateCredits,
  callWalletApi,
  callWalletDownload,
  ApiError
} = require('../lib/api');
const { asyncRoute, handleApiError } = require('../lib/routeHelpers');
const { rememberClientRefusal, consumeApiRefusal, firstApiError: apiErrorParts } = require('../lib/api-refusal');
const { audit } = require('../lib/auditLogger');
const { PLATFORM_MAX_TRANSFER, walletMaxTransfer } = require('../lib/wallet-limits');
const { getRequestIntlLocale } = require('../lib/request-intl-locale');
const { readDate } = require('../lib/date-input');

const router = express.Router();

function dataFrom(result) {
  if (result && typeof result === 'object' && Object.prototype.hasOwnProperty.call(result, 'data')) {
    return result.data;
  }
  return result;
}

function itemsFrom(result, key = 'items') {
  const data = dataFrom(result);
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data[key])) return data[key];
  if (data && Array.isArray(data.items)) return data.items;
  if (data && Array.isArray(data.data)) return data.data;
  return [];
}

function numberValue(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : 0;
}

function hoursValue(value) {
  // One decimal by default, two only when the value needs them (quarter-hours):
  // the wallet said "100.00 hours" while the dashboard said "100.0" for the
  // same balance. Both now share this min-1/max-2 shape.
  return new Intl.NumberFormat(getRequestIntlLocale(), {
    minimumFractionDigits: 1,
    maximumFractionDigits: 2
  }).format(numberValue(value));
}

function monthYear(value, style = 'long') {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(getRequestIntlLocale(), { month: style, year: 'numeric' }).format(date);
}

function normalizeWallet(raw) {
  const wallet = dataFrom(raw) || {};
  const pendingIn = numberValue(wallet.pending_in ?? wallet.pending_incoming ?? wallet.pendingIn ?? wallet.pendingIncoming);
  const pendingOut = numberValue(wallet.pending_out ?? wallet.pending_outgoing ?? wallet.pendingOut ?? wallet.pendingOutgoing);
  return {
    balance: numberValue(wallet.balance),
    earned: numberValue(wallet.total_earned ?? wallet.totalEarned),
    spent: numberValue(wallet.total_spent ?? wallet.totalSpent),
    pendingIn,
    pendingOut
  };
}

function normalizeFund(raw) {
  const fund = dataFrom(raw) || {};
  return {
    balance: numberValue(fund.balance),
    donated: numberValue(fund.total_donated ?? fund.totalDonated),
    // Laravel returns { balance: 0, enabled: false } when the tenant's wallet
    // module is off. Dropping the flag rendered a permanent "0.0 hours" fund
    // plus a live donate form — indistinguishable from an empty fund, which is
    // exactly why a months-long fund outage went unnoticed here.
    enabled: fund.enabled !== false
  };
}

function normalizeRecipient(row, t = (key) => key) {
  const recipient = row && typeof row === 'object' ? row : {};
  const id = Number.parseInt(recipient.id, 10);
  if (!Number.isFinite(id) || id <= 0) return null;
  const name = String(recipient.name || [recipient.first_name, recipient.last_name].filter(Boolean).join(' ')).trim()
    || t('members.unknown_member');
  // Surnames are private platform-wide, so the API hands non-admin viewers a
  // first name only. On a members list that is fine; on a transfer form it is
  // not — two members called Mary produce two identical "Send credits to Mary"
  // buttons. The username disambiguates them, in the heading and in the
  // button's accessible name.
  const username = String(recipient.username || '').trim();
  const handle = username ? `@${username}` : '';
  return {
    id,
    name,
    username,
    handle,
    label: handle ? `${name} (${handle})` : name,
    location: String(recipient.location || '').trim(),
    since: String(recipient.since || '').trim() || monthYear(recipient.created_at ?? recipient.createdAt, 'short'),
    memberSince: monthYear(recipient.created_at ?? recipient.createdAt, 'long')
  };
}

function walletManageStatus(status, transferError = '', donateError = '', t = (key) => key, apiRefusal = '') {
  const errors = {
    invalid: t('govuk_alpha_wallet.errors.invalid'),
    insufficient: t('govuk_alpha_wallet.errors.insufficient'),
    'not-found': t('govuk_alpha_wallet.errors.not_found'),
    self: t('govuk_alpha_wallet.errors.self'),
    inactive: t('govuk_alpha_wallet.errors.inactive'),
    'too-large': t('govuk_alpha_wallet.errors.too_large'),
    // Laravel accepts up to two decimal places for both transfers and donations.
    decimals: t('wallet.errors.decimals'),
    failed: t('govuk_alpha_wallet.errors.failed')
  };

  if (status === 'transfer-failed') {
    return { type: 'error', href: '#transfer', message: errors[transferError] || errors.failed };
  }
  if (status === 'donate-failed') {
    return { type: 'error', href: '#donate', message: errors[donateError] || apiRefusal || errors.failed };
  }
  if (status === 'transfer-sent') {
    return { type: 'success', message: t('govuk_alpha_wallet.states.transfer_sent') };
  }
  if (status === 'donate-sent') {
    return { type: 'success', message: t('govuk_alpha_wallet.states.donate_sent') };
  }
  return null;
}

function transactionDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(getRequestIntlLocale(), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  }).format(date);
}

function transferRecipients(recipients) {
  return recipients.map((recipient) => ({
    ...recipient,
    idempotencyKey: randomUUID()
  }));
}

function firstApiError(error) {
  if (!(error instanceof ApiError) || !error.data || typeof error.data !== 'object') {
    return { code: '', message: error instanceof Error ? error.message : '' };
  }

  const errors = Array.isArray(error.data.errors) ? error.data.errors : [];
  const first = errors.find((item) => item && typeof item === 'object') || {};
  return {
    code: String(first.code || error.data.code || error.data.error || '').trim().toUpperCase(),
    message: String(first.message || error.message || '').trim()
  };
}

function transferFailureKey(error) {
  const { code, message } = firstApiError(error);

  if (code === 'INSUFFICIENT_FUNDS' || /insufficient/i.test(message)) return 'insufficient';
  if (code === 'NOT_FOUND' || error?.status === 404) return 'not-found';
  if (code === 'VALIDATION_ERROR' && /yourself/i.test(message)) return 'self';
  if (code === 'RECIPIENT_INACTIVE' || (code === 'TRANSFER_FAILED' && /not active|inactive/i.test(message))) return 'inactive';
  if (code === 'VALIDATION_ERROR') return 'invalid';
  return 'failed';
}

function transferPayload(body = {}, maxTransfer = PLATFORM_MAX_TRANSFER) {
  const recipient = Number(body.recipient_id);
  const amountText = String(body.amount ?? '').trim();
  const amount = Number(amountText);

  // Server-enforce the confirmation box. The template marks it `required`, but
  // that is client-side only — a replayed or hand-crafted POST skips it. The
  // members profile transfer route already guards this; this route claimed to.
  if (!body.confirm) {
    return { error: 'invalid' };
  }

  if (!Number.isInteger(recipient) || recipient <= 0 || !amountText || !Number.isFinite(amount) || amount <= 0) {
    return { error: 'invalid' };
  }
  if (amount > maxTransfer) {
    return { error: 'too-large' };
  }
  if (!/^\d+(?:\.\d{1,2})?$/.test(amountText)) {
    return { error: 'decimals' };
  }

  // 🔴 This is money. The idempotency key is minted per recipient row at render
  // (randomUUID), so a legitimate submit always carries a long one; an EMPTY or
  // stubby key means a hand-crafted or replayed request, and passing it to Laravel
  // as '' risks a double credit transfer if the backend treats blank as "no key".
  // Refuse anything under 8 chars, exactly as events.js:1785 already does for its
  // safety-requirements idempotency key.
  const idempotencyKey = String(body.idempotency_key || '').trim();
  if (idempotencyKey.length < 8) {
    return { error: 'invalid' };
  }

  return {
    payload: {
      recipient,
      amount,
      description: String(body.note || body.description || '').trim().slice(0, 255),
      idempotency_key: idempotencyKey
    }
  };
}

function transferFailurePath(error, recipientQ) {
  const q = String(recipientQ || '').trim();
  // recipient_q is carried so the search re-runs and the chosen recipient's form
  // reappears on the error page; the amount and note are NEVER put in the URL (they are
  // financial input) — they ride the session store below and are echoed back there.
  const qs = q ? `&recipient_q=${encodeURIComponent(q)}` : '';
  return `/wallet?status=transfer-failed&error=${encodeURIComponent(error)}${qs}#transfer`;
}

// Stash the just-submitted transfer so the error re-render can pre-fill it, mirroring the
// events recurring-edit form-preservation pattern. No money is stored — only the echoed
// input. Consumed (and deleted) once by GET /wallet.
function storeTransferForm(req) {
  if (!req.session) return;
  req.session.walletTransferForm = {
    recipientId: String(req.body.recipient_id || '').trim(),
    amount: String(req.body.amount || '').trim(),
    note: String(req.body.note || req.body.description || '').trim().slice(0, 255)
  };
}

// Stash the just-submitted donation so the error re-render can pre-fill it, mirroring
// storeTransferForm above. The amount and message are echoed input, not money held on the
// server side; consumed (and deleted) once by GET /wallet.
// 🔴 The target and recipient are part of what must survive a failure, not just the
// amount. Storing only amount+message sent the member back to the community-fund form
// with their amount already filled in, so pressing Donate again gave the credits to the
// FUND instead of the person they chose — a silent wrong write of real money. The
// recipient id is echoed input like the rest; POST /donate re-validates it.
function storeDonateForm(req) {
  if (!req.session) return;
  req.session.walletDonateForm = {
    amount: String(req.body.amount || '').trim(),
    message: String(req.body.message || '').trim().slice(0, 255),
    target: String(req.body.target || req.body.recipient_type || '') === 'user' ? 'user' : 'community_fund',
    recipientId: String(req.body.recipient_id || '').trim(),
    recipientQuery: String(req.body.recipient_q || '').trim()
  };
}

function walletSearchQuery(query) {
  const params = new URLSearchParams();
  params.set('q', query);
  params.set('limit', '10');
  return params.toString();
}

async function walletRecipientsFor(token, query, t) {
  const trimmed = String(query || '').trim();
  if (trimmed.length < 2) return [];
  return itemsFrom(await callWalletApi(token, 'GET', `/user-search?${walletSearchQuery(trimmed)}`), 'users')
    .map((recipient) => normalizeRecipient(recipient, t))
    .filter(Boolean);
}

function redirectTo(res, pathname) {
  const urlFor = typeof res.locals.urlFor === 'function' ? res.locals.urlFor : (value) => value;
  return res.redirect(urlFor(pathname));
}

// Wallet overview
router.get('/', requireAuth, asyncRoute(async (req, res) => {
  // Consume (once) any transfer the member just submitted that failed, so its amount and
  // note can be echoed back into the matching recipient's form rather than lost.
  const transferForm = req.session && req.session.walletTransferForm ? req.session.walletTransferForm : null;
  if (req.session) delete req.session.walletTransferForm;
  const donateForm = req.session && req.session.walletDonateForm ? req.session.walletDonateForm : null;
  if (req.session) delete req.session.walletDonateForm;
  const txFilter = ['earned', 'spent', 'pending'].includes(String(req.query.filter || ''))
    ? String(req.query.filter)
    : 'all';
  const txType = txFilter === 'earned' ? 'received' : (txFilter === 'spent' ? 'sent' : (txFilter === 'pending' ? 'pending' : undefined));
  const txCursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';
  const recipientQuery = String(req.query.recipient_q || '').trim();
  const [balanceData, transactionsData, fundData, recipients, maxTransfer] = await Promise.all([
    getBalance(req.token),
    getTransactions(req.token, {
      per_page: 20,
      ...(txType ? { type: txType } : {}),
      ...(txCursor ? { cursor: txCursor } : {})
    }),
    callWalletApi(req.token, 'GET', '/community-fund'),
    walletRecipientsFor(req.token, recipientQuery, res.locals.t),
    walletMaxTransfer(req.token)
  ]);

  const wallet = normalizeWallet(balanceData);
  const transactions = itemsFrom(transactionsData).map((transaction) => {
    const otherUser = transaction.other_user || transaction.otherUser || {};
    return {
      ...transaction,
      isCredit: transaction.type === 'credit',
      otherName: String(otherUser.name || [otherUser.first_name, otherUser.last_name].filter(Boolean).join(' ')).trim()
        || res.locals.t('members.unknown_member'),
      dateLabel: transactionDate(transaction.created_at || transaction.createdAt),
      amountLabel: hoursValue(Math.abs(numberValue(transaction.amount))),
      descriptionLabel: String(transaction.description || '').trim()
    };
  });
  const txMeta = transactionsData?.meta || dataFrom(transactionsData)?.meta || {};

  res.render('wallet/index', {
    title: res.locals.t('wallet.title'),
    communityName: res.locals.tenantName || res.locals.serviceName || '',
    wallet,
    fund: normalizeFund(fundData),
    recipients: transferRecipients(recipients),
    recipientQuery,
    transactions,
    txFilter,
    txNextCursor: txMeta.has_more && txMeta.cursor ? String(txMeta.cursor) : '',
    status: typeof req.query.status === 'string' ? req.query.status : '',
    transferError: typeof req.query.error === 'string' ? req.query.error : '',
    apiRefusal: req.query.status === 'transfer-failed'
      ? consumeApiRefusal(req, 'wallet-transfer')
      : (req.query.status === 'donate-failed' ? consumeApiRefusal(req, 'wallet-donate') : ''),
    statement: (() => {
      const range = statementRange(req.query, res.locals.t);
      return {
        start: range.start.parts,
        end: range.end.parts,
        error: req.query.status === 'statement-invalid' ? range.error : null
      };
    })(),
    transferForm,
    donateError: typeof req.query.donate_error === 'string' ? req.query.donate_error : '',
    donateForm,
    donateIdempotencyKey: randomUUID(),
    maxTransfer,
    hoursValue,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

/**
 * Read the optional statement date range (GOV.UK three-field dates, or a single
 * `YYYY-MM-DD` from a bookmarked link). Laravel takes `start_date` / `end_date`
 * (WalletFeaturesController::statement), the same pair React's statement dialog sends.
 */
function statementRange(query, t) {
  const start = readDate(query, 'start_date');
  const end = readDate(query, 'end_date');
  let error = null;
  if (start.error) {
    error = { href: '#start_date-day', text: t(`web_uk.date_input.${start.error}`), field: 'start_date', fields: start.errorFields };
  } else if (end.error) {
    error = { href: '#end_date-day', text: t(`web_uk.date_input.${end.error}`), field: 'end_date', fields: end.errorFields };
  } else if (start.value && end.value && end.value < start.value) {
    // ISO dates compare correctly as strings.
    error = { href: '#end_date-day', text: t('wallet_t1.statement_range_invalid'), field: 'end_date', fields: ['day', 'month', 'year'] };
  }
  return { start, end, error };
}

router.get('/export.csv', requireAuth, asyncRoute(async (req, res) => {
  const range = statementRange(req.query, res.locals.t);
  if (range.error) {
    const back = new URLSearchParams();
    for (const name of ['start_date', 'end_date']) {
      for (const part of ['day', 'month', 'year']) {
        const value = req.query[`${name}-${part}`];
        if (typeof value === 'string' && value !== '') back.set(`${name}-${part}`, value.slice(0, 4));
      }
    }
    back.set('status', 'statement-invalid');
    return redirectTo(res, `/wallet?${back.toString()}#statement`);
  }
  const params = new URLSearchParams();
  if (range.start.value) params.set('start_date', range.start.value);
  if (range.end.value) params.set('end_date', range.end.value);
  const query = params.toString();
  const statementPath = query ? `/statement?${query}` : '/statement';
  const result = await callWalletDownload(req.token, statementPath);
  if ((result.status || 200) >= 400) {
    return redirectTo(res, '/wallet?status=export-failed#statement');
  }
  res.status(result.status || 200);
  const headers = result.headers || {};
  res.set('Content-Type', headers['content-type'] || 'text/csv; charset=utf-8');
  res.set('Content-Disposition', headers['content-disposition'] || 'attachment; filename="wallet_statement.csv"');
  if (headers['cache-control']) res.set('Cache-Control', headers['cache-control']);
  if (headers.pragma) res.set('Pragma', headers.pragma);
  if (headers.expires) res.set('Expires', headers.expires);
  return res.send(result.body);
}));

router.get('/recipients', asyncRoute(async (req, res) => {
  const token = req.signedCookies && req.signedCookies.token ? req.signedCookies.token : '';
  if (!token) {
    return res.status(401).json({ results: [] });
  }

  let recipients;
  try {
    recipients = await walletRecipientsFor(token, req.query.q, res.locals.t);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      return res.status(401).json({ results: [] });
    }
    throw error;
  }
  return res.json({
    results: recipients.map((recipient) => ({
      id: recipient.id,
      name: recipient.name,
      location: recipient.location || null,
      since: recipient.since || null
    }))
  });
}));

router.get('/manage', requireAuth, asyncRoute(async (req, res) => {
  // Consume (once) a donation that just failed so the amount, message and chosen
  // recipient are all echoed back into this form instead of being lost.
  const donateForm = req.session && req.session.walletDonateForm ? req.session.walletDonateForm : null;
  if (req.session) delete req.session.walletDonateForm;
  const recipientQuery = String(req.query.recipient_q || (donateForm && donateForm.recipientQuery) || '').trim();
  const donateTarget = req.query.donate_target === 'user' || (donateForm && donateForm.target === 'user')
    ? 'user'
    : 'community_fund';
  const [walletRaw, fundRaw, recipients, maxTransfer] = await Promise.all([
    callWalletApi(req.token, 'GET', '/balance'),
    callWalletApi(req.token, 'GET', '/community-fund'),
    walletRecipientsFor(req.token, recipientQuery, res.locals.t),
    walletMaxTransfer(req.token)
  ]);

  const donateRecipients = transferRecipients(recipients);
  // Pin the recipient to the one the member actually chose when a retry brings them back
  // here. Falling through to the first search result would silently pay a different
  // person if the result order moved between the two renders.
  const stashedRecipientId = donateForm ? String(donateForm.recipientId || '').trim() : '';
  const donateRecipient = donateRecipients.find(
    (recipient) => stashedRecipientId !== '' && String(recipient.id) === stashedRecipientId
  ) || donateRecipients[0] || null;

  res.render('wallet/manage', {
    title: res.locals.t('govuk_alpha_wallet.manage.title'),
    wallet: normalizeWallet(walletRaw),
    fund: normalizeFund(fundRaw),
    recipients: donateRecipients,
    recipientQuery,
    donateTarget,
    donateForm,
    donateRecipient,
    status: walletManageStatus(req.query.status, req.query.error, req.query.donate_error, res.locals.t,
      req.query.status === 'donate-failed' ? consumeApiRefusal(req, 'wallet-donate') : ''),
    donateIdempotencyKey: randomUUID(),
    maxTransfer,
    hoursValue,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

// Process transfer
router.post('/transfer', requireAuth, audit.walletTransfer(), asyncRoute(async (req, res) => {
  const normalized = transferPayload(req.body, await walletMaxTransfer(req.token));
  if (normalized.error) {
    storeTransferForm(req);
    return redirectTo(res, transferFailurePath(normalized.error, req.body.recipient_q));
  }

  try {
    await transferWalletCredits(req.token, normalized.payload);
    return redirectTo(res, '/wallet?status=transfer-sent#transactions');
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;

    const { code } = firstApiError(error);
    if (error.status === 401) {
      handleApiError(error, req, res, { redirectOn401: '/login?status=auth-required' });
      return undefined;
    }
    if (error.status === 403 && code === 'ONBOARDING_REQUIRED') {
      return redirectTo(res, '/onboarding');
    }
    storeTransferForm(req);
    const failureKey = transferFailureKey(error);
    if (failureKey === 'failed') rememberClientRefusal(req, 'wallet-transfer', error);
    return redirectTo(res, transferFailurePath(failureKey, req.body.recipient_q));
  }
}));

// A member donation is only offered on /wallet/manage — /wallet's form is hardcoded to
// the community fund — so a failed member donation must go back to /manage with the
// member option still selected, never to the fund form.
function walletDonateFailure(error, body = {}) {
  const encoded = encodeURIComponent(error || 'failed');
  const target = String(body.target || body.recipient_type || '') === 'user' ? 'user' : 'community_fund';
  if (target !== 'user') {
    return `/wallet?status=donate-failed&donate_error=${encoded}#donate`;
  }
  const params = new URLSearchParams({ status: 'donate-failed', donate_error: String(error || 'failed'), donate_target: 'user' });
  const recipientQuery = String(body.recipient_q || '').trim();
  if (recipientQuery !== '') params.set('recipient_q', recipientQuery);
  return `/wallet/manage?${params.toString()}#donate`;
}

function walletDonationPayload(body) {
  const target = String(body.target || body.recipient_type || 'community_fund');
  const recipientId = String(body.recipient_id || '').trim();
  const amount = Number(body.amount);
  return {
    amount,
    message: String(body.message || '').trim().slice(0, 255),
    recipient_type: target === 'user' ? 'user' : 'community_fund',
    recipient_id: recipientId,
    // 🔴 This is money, exactly like transferPayload above. The key is minted per
    // render (randomUUID) so a real submit always carries a long one; an empty or
    // stubby key means a replayed / hand-crafted request. Passing it lets Laravel
    // dedupe a double-submit (back button, slow retry) the same way transfer does.
    idempotency_key: String(body.idempotency_key || '').trim()
  };
}

router.post('/donate', requireAuth, asyncRoute(async (req, res) => {
  const payload = walletDonationPayload(req.body);
  // Every failure stashes the entered amount and message so the error re-render can echo
  // them back into the donate form, rather than the member losing what they typed.
  const failDonate = (code) => {
    storeDonateForm(req);
    return redirectTo(res, walletDonateFailure(code, req.body));
  };

  if (!Number.isFinite(payload.amount) || payload.amount <= 0) {
    return failDonate('invalid');
  }
  // Laravel (F-166) and React accept up to two decimal places, e.g. 2.5 hours.
  const cents = payload.amount * 100;
  if (Math.abs(cents - Math.round(cents)) > 1e-6) {
    return failDonate('decimals');
  }
  if (payload.amount > 1000) {
    return failDonate('too-large');
  }
  if (payload.recipient_type === 'user' && (!payload.recipient_id || Number(payload.recipient_id) <= 0)) {
    return failDonate('invalid');
  }
  // Reject a missing/stubby idempotency key exactly as transferPayload does — a
  // real render always supplies a randomUUID, so anything under 8 chars is a
  // replay or hand-crafted request and must not reach the donate endpoint blank.
  if (payload.idempotency_key.length < 8) {
    return failDonate('invalid');
  }

  try {
    await donateCredits(req.token, {
      recipient_type: payload.recipient_type,
      recipient_id: payload.recipient_type === 'user' ? Number(payload.recipient_id) : undefined,
      amount: payload.amount,
      message: payload.message,
      idempotency_key: payload.idempotency_key
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) throw error;
    // Decide by Laravel's error code, never by English words in the message, which
    // only matched when the member's language was English (29 Oct deep audit C4).
    const { code } = apiErrorParts(error);
    if (code === 'INSUFFICIENT_FUNDS' || code === 'INSUFFICIENT_BALANCE') {
      return failDonate('insufficient');
    }
    if (code === 'NOT_FOUND' || code === 'RESOURCE_NOT_FOUND' || (error instanceof ApiError && error.status === 404)) {
      return failDonate('not-found');
    }
    rememberClientRefusal(req, 'wallet-donate', error);
    return failDonate('failed');
  }

  return redirectTo(res, '/wallet?status=donate-sent#transactions');
}));

module.exports = router;
