// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const TENANT_ID = process.env.TENANT_ID || '';
const ACCESSIBLE_TENANT_SLUG = process.env.ACCESSIBLE_TENANT_SLUG || '';
const { cache, userCacheId } = require('./cache');
const { getApiBaseUrl } = require('./backend-contract');
const { getRequestLocale } = require('./request-locale-context');
const { getRequestClientIp } = require('./request-client-context');
const { getRequestTenantSlug, normalizeTenantSlug } = require('./request-tenant-context');
const { captureTrustedDeviceCookie, trustedDeviceCookieHeader } = require('./trusted-device-cookies');
const { notePausedRefusal } = require('./community-paused');

const API_BASE_URL = getApiBaseUrl();
const DEFAULT_API_REQUEST_TIMEOUT_MS = 15000;
const MIN_API_REQUEST_TIMEOUT_MS = 1000;
const MAX_API_REQUEST_TIMEOUT_MS = 120000;

// Cache TTL for different types of data (in milliseconds)
const CACHE_TTL = {
  COUNTS: 15000,    // 15 seconds for notification/message counts
  BOOTSTRAP: 30000  // 30 seconds for per-tenant, per-locale bootstrap data
};

// Helper to create a cache key from token
function cacheKey(token, suffix) {
  // 🔴 Must be unique per user. token.substring(0,40) is IDENTICAL for every
  // HS256-JWT user (shared header + "eyJ" payload prefix), which leaked one
  // member's cached counts to the next. userCacheId hashes the whole token.
  return `${userCacheId(token)}:${suffix}`;
}

class ApiError extends Error {
  constructor(message, status, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

class ApiOfflineError extends Error {
  constructor(message = 'Unable to connect to the service') {
    super(message);
    this.name = 'ApiOfflineError';
    this.status = 503;
  }
}

function apiRequestTimeoutMs() {
  const configured = Number.parseInt(process.env.API_REQUEST_TIMEOUT_MS || '', 10);
  if (!Number.isFinite(configured)) return DEFAULT_API_REQUEST_TIMEOUT_MS;
  return Math.min(MAX_API_REQUEST_TIMEOUT_MS, Math.max(MIN_API_REQUEST_TIMEOUT_MS, configured));
}

function withRequestTimeout(options, headers) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  let timedOut = false;

  const abortFromCaller = () => controller.abort(externalSignal.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      abortFromCaller();
    } else {
      externalSignal.addEventListener('abort', abortFromCaller, { once: true });
    }
  }

  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, apiRequestTimeoutMs());
  if (typeof timeout.unref === 'function') timeout.unref();

  return {
    config: {
      ...options,
      headers,
      signal: controller.signal
    },
    didTimeOut: () => timedOut,
    cleanup: () => {
      clearTimeout(timeout);
      if (externalSignal) externalSignal.removeEventListener('abort', abortFromCaller);
    }
  };
}

function connectionError(error, timedOut) {
  if (timedOut || (error && error.name === 'AbortError')) {
    return new ApiOfflineError('The service took too long to respond');
  }

  const message = error && typeof error.message === 'string' ? error.message : '';
  if (error && (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND')) {
    return new ApiOfflineError();
  }
  return message.includes('fetch failed') ? new ApiOfflineError() : null;
}

function hasHeader(headers, expectedName) {
  const normalizedExpected = expectedName.toLowerCase();
  return Object.keys(headers).some((name) => name.toLowerCase() === normalizedExpected);
}

function headerValue(headers, expectedName) {
  const normalizedExpected = expectedName.toLowerCase();
  const key = Object.keys(headers).find((name) => name.toLowerCase() === normalizedExpected);
  return key ? String(headers[key] || '').trim() : '';
}

function hasHostTenantContext(headers) {
  return Boolean(headerValue(headers, 'Host') || headerValue(headers, 'Origin'));
}

function hasExplicitTenantContext(headers) {
  return Boolean(headerValue(headers, 'X-Tenant-Slug') || headerValue(headers, 'X-Tenant-ID'));
}

function hasBearerAuth(headers) {
  return /^Bearer\s+\S+/i.test(headerValue(headers, 'Authorization'));
}

function addRequestTenantHeader(headers) {
  if (hasBearerAuth(headers) || hasExplicitTenantContext(headers) || hasHostTenantContext(headers)) {
    return headers;
  }

  const tenantSlug = getRequestTenantSlug() || normalizeTenantSlug(ACCESSIBLE_TENANT_SLUG);
  if (tenantSlug) {
    headers['X-Tenant-Slug'] = tenantSlug;
  } else if (TENANT_ID) {
    headers['X-Tenant-ID'] = TENANT_ID;
  }
  return headers;
}

function addRequestLocaleHeader(headers) {
  const locale = getRequestLocale();
  if (locale && !hasHeader(headers, 'Accept-Language')) {
    headers['Accept-Language'] = locale;
  }
  return headers;
}

// F-110: tell Laravel which visitor this call is for. Every web-uk call reaches
// the API from one container address, so without this every visitor shared one
// per-address login/reset/registration limit (one visitor could lock everyone
// out). The production API image's mod_remoteip (Dockerfile.bluegreen:
// RemoteIPHeader X-Forwarded-For, Docker networks trusted) turns this into
// REMOTE_ADDR, so ClientIp::get() and $request->ip() both see the visitor.
// The value always comes from the request context (req.ip under web-uk's own
// trust-proxy setting), never from a caller-supplied header, which is removed.
const CLIENT_IP_HEADER = 'X-Forwarded-For';

function addRequestClientIpHeader(headers) {
  for (const name of Object.keys(headers)) {
    if (name.toLowerCase() === CLIENT_IP_HEADER.toLowerCase()) delete headers[name];
  }
  const clientIp = getRequestClientIp();
  if (clientIp) headers[CLIENT_IP_HEADER] = clientIp;
  return headers;
}

// ---------------------------------------------------------------------------
// Load protection (6 Nov 2026). Crawlers hit this site in bursts: 454 pages in
// one minute on 5 Nov and 638 in two minutes on 6 Nov, each page making several
// API calls. The API container serves the main website and the phone app too,
// and every web-uk call occupies one of its Apache workers, so a burst here used
// them all up: pages everywhere stalled and web-uk reported "The service took too
// long to respond" (Sentry NEXUS-WEBUK-5..8). Two limits, both in this process:
//
// 1. At most API_MAX_CONCURRENT_REQUESTS calls are in flight at once; the rest
//    wait their turn. Waiting counts against the normal request timeout, so a
//    page that cannot get a slot still fails in the usual way, but the main
//    site and the phone app keep the rest of the API's capacity.
// 2. Identical signed-out GETs that are already in flight are shared, not
//    repeated: during a burst, dozens of visitors ask for the same community
//    bootstrap, statistics or legal text at the same moment. Each caller gets
//    its own copy, because callers decorate the result. Nothing is cached
//    beyond the life of the one request, so nobody sees older data than before.
// ---------------------------------------------------------------------------
const DEFAULT_API_MAX_CONCURRENT_REQUESTS = 40;

function apiMaxConcurrentRequests() {
  const configured = Number.parseInt(process.env.API_MAX_CONCURRENT_REQUESTS || '', 10);
  if (!Number.isFinite(configured) || configured < 1) return DEFAULT_API_MAX_CONCURRENT_REQUESTS;
  return configured;
}

let apiRequestsInFlight = 0;
const apiRequestQueue = [];

function releaseApiSlot() {
  while (apiRequestQueue.length > 0) {
    const next = apiRequestQueue.shift();
    if (next.settled) continue;
    next.settled = true;
    next.resolve();
    return;
  }
  apiRequestsInFlight = Math.max(0, apiRequestsInFlight - 1);
}

/**
 * Wait for a free API slot. Resolves to a release function; rejects with the
 * signal's abort (the request timeout, or the caller giving up) while queued.
 */
function acquireApiSlot(signal) {
  if (apiRequestsInFlight < apiMaxConcurrentRequests()) {
    apiRequestsInFlight += 1;
    return Promise.resolve(onceRelease());
  }

  return new Promise((resolve, reject) => {
    const entry = { settled: false, resolve: () => resolve(onceRelease()) };
    const onAbort = () => {
      if (entry.settled) return;
      entry.settled = true;
      const error = new Error('Aborted while waiting for an API slot');
      error.name = 'AbortError';
      reject(error);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      const originalResolve = entry.resolve;
      entry.resolve = () => {
        signal.removeEventListener('abort', onAbort);
        originalResolve();
      };
    }
    apiRequestQueue.push(entry);
  });
}

function onceRelease() {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    releaseApiSlot();
  };
}

function apiLoadState() {
  return {
    inFlight: apiRequestsInFlight,
    queued: apiRequestQueue.filter((entry) => !entry.settled).length,
    shared: sharedAnonymousGets.size
  };
}

const sharedAnonymousGets = new Map();

function cloneResponseData(value) {
  return value === null || typeof value !== 'object' ? value : JSON.parse(JSON.stringify(value));
}

/**
 * Key under which a call may share an identical in-flight call, or '' when it
 * must run on its own: only signed-out JSON GETs with no caller-supplied abort
 * signal. The visitor's address header is left out of the key on purpose — it
 * only feeds Laravel's per-address rate limits, which public reads do not
 * depend on — and everything else that can change the answer (path and query,
 * community, language) is in it.
 */
function sharedGetKey(url, options, headers, captureTrustedDevice) {
  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET' || options.body !== undefined || options.signal || captureTrustedDevice) return '';
  if (hasBearerAuth(headers) || hasHeader(headers, 'Cookie')) return '';
  const keyHeaders = {};
  for (const name of Object.keys(headers).sort()) {
    if (name.toLowerCase() === CLIENT_IP_HEADER.toLowerCase()) continue;
    keyHeaders[name.toLowerCase()] = headers[name];
  }
  return `${url}|${JSON.stringify(keyHeaders)}`;
}

async function request(endpoint, options = {}, captureTrustedDevice = false) {
  try {
    return await requestOnce(endpoint, options, captureTrustedDevice);
  } catch (error) {
    // Noted here, in the caller's own request context, and not in
    // performRequest: a shared anonymous GET runs there under whichever
    // request asked first.
    notePausedRefusal(error);
    throw error;
  }
}

async function requestOnce(endpoint, options = {}, captureTrustedDevice = false) {
  const url = `${API_BASE_URL}${endpoint}`;
  const isFormData = typeof globalThis.FormData !== 'undefined' && options.body instanceof globalThis.FormData;

  const headers = addRequestClientIpHeader(addRequestTenantHeader(addRequestLocaleHeader({
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...options.headers
  })));

  const shareKey = sharedGetKey(url, options, headers, captureTrustedDevice);
  if (shareKey) {
    let pending = sharedAnonymousGets.get(shareKey);
    if (!pending) {
      pending = performRequest(url, options, headers, false);
      sharedAnonymousGets.set(shareKey, pending);
      const forget = () => {
        if (sharedAnonymousGets.get(shareKey) === pending) sharedAnonymousGets.delete(shareKey);
      };
      pending.then(forget, forget);
    }
    return cloneResponseData(await pending);
  }

  return performRequest(url, options, headers, captureTrustedDevice);
}

async function performRequest(url, options, headers, captureTrustedDevice) {
  const timedRequest = withRequestTimeout(options, headers);
  let release = null;

  try {
    release = await acquireApiSlot(timedRequest.config.signal);
    const response = await fetch(url, timedRequest.config);
    let data;
    const contentType = response.headers.get('content-type');
    if (contentType && contentType.includes('application/json')) {
      data = await response.json();
    } else {
      data = await response.text();
    }

    if (!response.ok) {
      const errorMessage = Array.isArray(data.errors)
        ? data.errors.map(error => error && error.message).filter(Boolean).join('; ')
        : '';
      throw new ApiError(
        errorMessage || data.error || data.message || data.title || 'API request failed',
        response.status,
        data
      );
    }

    // The BFF has its own cookie jar. Preserve only Laravel's opaque trusted
    // device cookie, and only for successful two-factor completion. Keep it
    // non-enumerable so a JSON response cannot accidentally expose it.
    if (captureTrustedDevice && data?.success === true) {
      const captured = captureTrustedDeviceCookie(response.headers);
      if (captured) Object.defineProperty(data, 'trusted_device_cookie', { value: captured });
    }
    return data;
  } catch (error) {
    const mappedError = connectionError(error, timedRequest.didTimeOut());
    if (mappedError) throw mappedError;
    throw error;
  } finally {
    if (release) release();
    timedRequest.cleanup();
  }
}

async function downloadRequest(endpoint, options = {}) {
  const url = `${API_BASE_URL}${endpoint}`;

  const headers = addRequestClientIpHeader(addRequestTenantHeader(addRequestLocaleHeader({
    ...options.headers
  })));

  const timedRequest = withRequestTimeout(options, headers);
  let release = null;

  try {
    release = await acquireApiSlot(timedRequest.config.signal);
    const response = await fetch(url, timedRequest.config);
    const contentType = response.headers.get('content-type') || '';

    if (!response.ok) {
      let data;
      if (contentType.includes('application/json')) {
        data = await response.json();
      } else {
        data = await response.text();
      }

      const refusal = new ApiError(
        data.error || data.message || data.title || 'API request failed',
        response.status,
        data
      );
      notePausedRefusal(refusal);
      throw refusal;
    }

    return {
      status: response.status,
      body: Buffer.from(await response.arrayBuffer()),
      headers: {
        'content-type': contentType,
        'content-disposition': response.headers.get('content-disposition') || '',
        'content-length': response.headers.get('content-length') || '',
        'cache-control': response.headers.get('cache-control') || '',
        pragma: response.headers.get('pragma') || '',
        expires: response.headers.get('expires') || '',
        etag: response.headers.get('etag') || '',
        'last-modified': response.headers.get('last-modified') || ''
      }
    };
  } catch (error) {
    const mappedError = connectionError(error, timedRequest.didTimeOut());
    if (mappedError) throw mappedError;
    throw error;
  } finally {
    if (release) release();
    timedRequest.cleanup();
  }
}

// Restricted enrolment: the member holds only a two-factor challenge token, so no
// bearer is sent. Two literal paths (not one interpolated path) so the API
// consumer ledger can resolve each contract against the Laravel route table.
async function setupRequiredTwoFactor(twoFactorToken, tenantSlug, code) {
  const headers = tenantSlugHeaders(tenantSlug);
  if (code === undefined) {
    return request('/api/v2/auth/2fa/setup', {
      method: 'POST', headers, body: JSON.stringify({ two_factor_token: twoFactorToken })
    });
  }
  return request('/api/v2/auth/2fa/verify', {
    method: 'POST', headers, body: JSON.stringify({ two_factor_token: twoFactorToken, code })
  });
}

// Auth
// trustedDeviceCookies: [{ name, value }] under Laravel's cookie names, from
// trustedDeviceCookiesFrom(req). Laravel uses the one for this account.
async function login(email, password, tenantSlug, trustedDeviceCookies) {
  const headers = tenantSlugHeaders(tenantSlug);
  const cookieHeader = trustedDeviceCookieHeader(trustedDeviceCookies);
  if (cookieHeader) headers.Cookie = cookieHeader;
  return request('/api/auth/login', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      email,
      password,
      tenant_slug: tenantSlug
    })
  });
}

async function validateToken(token) {
  return request('/api/auth/validate-token', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

function tenantSlugHeaders(tenantSlug) {
  const slug = String(tenantSlug || '').trim();
  return slug ? { 'X-Tenant-Slug': slug } : {};
}

async function register(data, tenantSlug) {
  return request('/api/v2/auth/register', {
    method: 'POST',
    headers: tenantSlugHeaders(tenantSlug),
    body: JSON.stringify(data)
  });
}

async function getRegistrationInfo(tenantSlug) {
  return request('/api/v2/auth/registration-info', {
    headers: tenantSlugHeaders(tenantSlug)
  });
}

async function validateRegistrationInvite(tenantSlug, code) {
  return request('/api/v2/auth/validate-invite', {
    method: 'POST',
    headers: tenantSlugHeaders(tenantSlug),
    body: JSON.stringify({ code })
  });
}

async function refreshToken(refreshToken, tenantSlug = '') {
  return request('/api/auth/refresh-token', {
    method: 'POST',
    headers: tenantSlugHeaders(tenantSlug),
    body: JSON.stringify({ refresh_token: refreshToken })
  });
}

async function logout(token, refreshTokenValue = '') {
  return request('/api/auth/logout', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify(refreshTokenValue ? { refresh_token: refreshTokenValue } : {})
  });
}

async function submitContact(data) {
  return request('/api/v2/contact', {
    method: 'POST',
    body: JSON.stringify(data)
  });
}

// Public certificate check (gap C1). No bearer token, even for a signed-in
// visitor: the API answers only whether the code and printed name match, and the
// name goes in the body so it never reaches a URL or an access log.
async function checkVolunteerCertificate(code, name) {
  return request('/api/v2/volunteering/certificates/check', {
    method: 'POST',
    body: JSON.stringify({ code, name })
  });
}

async function getTenants(options = {}) {
  const query = new URLSearchParams();
  if (options.includeMaster) {
    query.set('include_master', '1');
  }

  const queryString = query.toString();
  return request(`/api/v2/tenants${queryString ? `?${queryString}` : ''}`);
}

function normalizeTenantHost(host) {
  const raw = String(host || '').trim().toLowerCase();
  if (!raw) {
    return '';
  }

  const withoutProtocol = raw.replace(/^https?:\/\//, '');
  const withoutPath = withoutProtocol.split('/')[0];
  const withoutPort = withoutPath.includes(':') ? withoutPath.split(':')[0] : withoutPath;
  return withoutPort.replace(/^www\./, '');
}

function tenantHostHeaders(host) {
  const normalizedHost = normalizeTenantHost(host);
  return normalizedHost ? {
    Host: normalizedHost,
    Origin: `https://${normalizedHost}`
  } : {};
}

/**
 * Cache key for a bootstrap lookup, or '' when the result must not be cached.
 *
 * 🔴 The key must capture EVERYTHING that varies the response, or one community
 * is served another's configuration:
 * - `headers` is the only tenant authority this endpoint receives (either
 *   `X-Tenant-Slug` or `Host`+`Origin`), so it identifies the community exactly.
 * - the locale matters too: `request()` forwards it as `Accept-Language`, so the
 *   same community answers with different names/labels per language.
 * When neither a slug nor a host is supplied the community is resolved later,
 * per-request, from `getRequestTenantSlug()`/env fallbacks inside
 * `addRequestTenantHeader()` — the arguments alone do NOT identify the tenant,
 * so that case is deliberately never cached rather than cached under a key that
 * cannot distinguish one community from another.
 */
function cloneBootstrap(value) {
  return value === null || typeof value !== 'object' ? value : JSON.parse(JSON.stringify(value));
}

function tenantBootstrapCacheKey(endpoint, headers) {
  if (Object.keys(headers).length === 0) {
    return '';
  }

  return `bootstrap:${endpoint}|${JSON.stringify(headers)}|${getRequestLocale() || ''}`;
}

async function getTenantBootstrap(options = {}) {
  const query = new URLSearchParams();
  if (options.slug) {
    query.set('slug', String(options.slug));
  }

  const queryString = query.toString();
  const endpoint = `/api/v2/tenant/bootstrap${queryString ? `?${queryString}` : ''}`;
  const headers = options.slug ? tenantSlugHeaders(options.slug) : tenantHostHeaders(options.host);

  const key = tenantBootstrapCacheKey(endpoint, headers);
  if (key) {
    const cached = cache.get(key);
    if (cached !== undefined) {
      // Cloned on the way out as well as in: callers decorate the bootstrap
      // object, and a shared reference would let one request's additions show up
      // in another community's response. A JSON round trip is a complete clone
      // here because the value is always a parsed JSON response body.
      return cloneBootstrap(cached);
    }
  }

  const result = await request(endpoint, { headers });

  // Only a resolved success reaches here — `request()` throws on non-2xx, so a
  // 404 for an unknown community is never cached.
  if (key) {
    cache.set(key, cloneBootstrap(result), CACHE_TTL.BOOTSTRAP);
  }

  return result;
}

/**
 * A community's own published CMS page.
 *
 * Public by design (`withoutMiddleware('auth:sanctum')` on the Laravel route), so
 * no bearer token is sent and the tenant is carried by the request-scoped
 * `X-Tenant-Slug` header that `addRequestTenantHeader()` adds. Laravel returns 404
 * both for an unknown/unpublished slug AND, deliberately, for a page whose content
 * references member-account data — a fail-closed guard so a CMS page cannot become
 * an anonymous member directory. Either way the caller shows "page not found".
 */
async function getCustomPage(slug) {
  return request(`/api/v2/pages/${encodeURIComponent(String(slug))}`);
}

async function getPlatformStats(options = {}) {
  const slug = options.slug ? String(options.slug).trim() : '';
  const headers = {};

  if (slug) {
    headers['X-Tenant-Slug'] = slug;
  } else {
    Object.assign(headers, tenantHostHeaders(options.host));
  }

  return request('/api/v2/platform/stats', { headers });
}

async function verify2fa(twoFactorToken, code, tenantSlug, options = {}) {
  return request('/api/totp/verify', {
    method: 'POST',
    headers: tenantSlugHeaders(tenantSlug),
    body: JSON.stringify({
      two_factor_token: twoFactorToken,
      code,
      use_backup_code: options.useBackupCode === true,
      trust_device: options.trustDevice === true
    })
  }, options.trustDevice === true);
}

async function forgotPassword(email, tenantSlug) {
  return request('/api/auth/forgot-password', {
    method: 'POST',
    headers: tenantSlugHeaders(tenantSlug),
    body: JSON.stringify({ email, experience: 'accessible' })
  });
}

async function resetPassword(token, password, passwordConfirmation = password) {
  return request('/api/auth/reset-password', {
    method: 'POST',
    body: JSON.stringify({
      token,
      password,
      password_confirmation: passwordConfirmation
    })
  });
}

/**
 * Read-only: is this emailed set-password link still usable, and is it an
 * account invitation or a forgot-password link? Never consumes the link.
 * Answers `{ data: { valid: boolean, kind: 'invitation' | 'reset' | null } }`.
 */
async function checkResetLink(token) {
  return request('/api/auth/reset-password/check', {
    method: 'POST',
    body: JSON.stringify({ token })
  });
}

async function resendVerification(email, tenantSlug) {
  return request('/api/auth/resend-verification-by-email', {
    method: 'POST',
    headers: tenantSlugHeaders(tenantSlug),
    body: JSON.stringify({ email })
  });
}

async function verifyEmail(token, tenantSlug) {
  return request('/api/auth/verify-email', {
    method: 'POST',
    headers: tenantSlugHeaders(tenantSlug),
    body: JSON.stringify({ token })
  });
}

async function changePassword(token, currentPassword, newPassword) {
  return request('/api/v2/users/me/password', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      current_password: currentPassword,
      new_password: newPassword
    })
  });
}

// Users / Profile
async function getProfile(token) {
  return request('/api/v2/users/me', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function updateProfile(token, data) {
  return request('/api/v2/users/me', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function uploadProfileAvatar(token, data) {
  const form = new globalThis.FormData();
  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('avatar', blob, data.file.filename || 'avatar');
  }

  return request('/api/v2/users/me/avatar', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function getOnboardingStatus(token) {
  return request('/api/v2/onboarding/status', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getOnboardingConfig(token) {
  return request('/api/v2/onboarding/config', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getOnboardingCategories(token) {
  return request('/api/v2/onboarding/categories', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getOnboardingSafeguardingOptions(token) {
  return request('/api/v2/onboarding/safeguarding-options', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function saveOnboardingSafeguarding(token, preferences) {
  return request('/api/v2/onboarding/safeguarding', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ preferences })
  });
}

// Whether the member already uses an authenticator app, and whether they may
// set one up. The onboarding "Protect your account" step reads it to skip
// itself for members who have it on or are not allowed to enrol.
async function getTwoFactorStatus(token) {
  return request('/api/v2/auth/2fa/status', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function completeOnboarding(token, data) {
  return request('/api/v2/onboarding/complete', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

// Which ranking each area uses (React's useAlgorithmInfo). The members directory offers
// a "Community rank" sort, and defaults to it, only when `members.key` is `communityrank`.
async function getAlgorithmInfo(token) {
  return request('/api/v2/config/algorithms', {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function getUsers(token, params = {}) {
  const query = new URLSearchParams();
  if (params.q || params.search) query.set('q', params.q || params.search);
  if (params.sort) query.set('sort', params.sort);
  if (params.order) query.set('order', params.order);
  if (params.limit) query.set('limit', params.limit);
  if (params.offset !== undefined && params.offset !== null) query.set('offset', params.offset);

  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request(`/api/v2/users${suffix}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function searchUsers(token, query, params = {}) {
  const search = new URLSearchParams();
  search.set('q', query || '');
  if (params.limit) search.set('limit', params.limit);

  return request(`/api/v2/users/search?${search.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUser(token, id) {
  return request(`/api/v2/users/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUserV2(token, id) {
  return getUser(token, id);
}

async function getMemberVerificationBadges(token, id) {
  return request(`/api/v2/users/${encodeURIComponent(id)}/verification-badges`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUserListings(token, id, params = {}) {
  const query = new URLSearchParams();
  if (params.limit) query.set('limit', params.limit);
  if (params.type) query.set('type', params.type);
  if (params.cursor) query.set('cursor', params.cursor);
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request(`/api/v2/users/${encodeURIComponent(id)}/listings${suffix}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUserSkills(token, id) {
  return request(`/api/v2/users/${encodeURIComponent(id)}/skills`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUserAvailability(token, id) {
  return request(`/api/v2/users/${encodeURIComponent(id)}/availability`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUserActivityDashboard(token, id) {
  return request(`/api/v2/users/${encodeURIComponent(id)}/activity/dashboard`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUserBlockStatus(token, id) {
  return request(`/api/v2/users/${encodeURIComponent(id)}/block-status`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Listings
async function getListings(token, params = {}) {
  const query = new URLSearchParams();
  if (params.type) query.set('type', params.type);
  if (params.user_id) query.set('user_id', params.user_id);
  if (params.search || params.q) query.set('q', params.q || params.search);
  if (params.category_id) query.set('category_id', params.category_id);
  if (params.skills) query.set('skills', params.skills);
  if (params.featured_first) query.set('featured_first', 'true');
  // Ordering (React ListingsPage): without these Laravel applies the member's
  // personalised ranking, so "Newest" was not newest for signed-in members.
  if (params.sort) query.set('sort', params.sort);
  if (params.personalised !== undefined) query.set('personalised', params.personalised ? 'true' : 'false');
  if (params.min_hours) query.set('min_hours', params.min_hours);
  if (params.max_hours) query.set('max_hours', params.max_hours);
  if (params.service_type) query.set('service_type', params.service_type);
  if (params.posted_within) query.set('posted_within', params.posted_within);
  if (params.near_lat) query.set('near_lat', params.near_lat);
  if (params.near_lng) query.set('near_lng', params.near_lng);
  if (params.radius_km) query.set('radius_km', params.radius_km);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.limit || params.per_page) query.set('per_page', params.per_page || params.limit);

  const queryString = query.toString();
  const endpoint = `/api/v2/listings${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

// The signed-in member's OWN listings, one owner group at a time
// (GET /v2/listings/mine). Unlike GET /v2/listings?user_id=… it also returns
// listings that have expired, are waiting for review or were not approved,
// and reports a count for every group in `meta.counts`. Backs /listings/mine.
async function getMyListings(token, params = {}) {
  const query = new URLSearchParams();
  if (params.status) query.set('status', params.status);
  if (params.type) query.set('type', params.type);
  if (params.limit) query.set('limit', params.limit);
  if (params.cursor) query.set('cursor', params.cursor);

  const queryString = query.toString();
  return request(`/api/v2/listings/mine${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getListing(token, id) {
  return request(`/api/v2/listings/${encodeURIComponent(id)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function getPublicListing(id, tenantSlug) {
  const headers = tenantSlug ? { 'X-Tenant-Slug': tenantSlug } : {};
  return request(`/api/v2/listings/${encodeURIComponent(id)}`, { headers });
}

async function createListing(token, data) {
  return request('/api/v2/listings', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function updateListing(token, id, data) {
  return request(`/api/v2/listings/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function deleteListing(token, id) {
  return request(`/api/v2/listings/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getListingCategories(token) {
  return request('/api/v2/categories?type=listing', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getPopularListingTags(token, limit = 10) {
  const params = new URLSearchParams({ limit: String(limit) });
  return request(`/api/v2/listings/tags/popular?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function setListingSkillTags(token, id, tags) {
  return request(`/api/v2/listings/${encodeURIComponent(id)}/tags`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ tags })
  });
}

// Remove a listing's photo without replacing it (React ListingForm "remove image").
async function deleteListingImage(token, id) {
  return request(`/api/v2/listings/${encodeURIComponent(id)}/image`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function uploadListingImage(token, id, data) {
  const form = new globalThis.FormData();
  const file = data && (data.file || data.image);
  if (file && file.buffer) {
    const blob = new globalThis.Blob([file.buffer], {
      type: file.contentType || 'application/octet-stream'
    });
    form.append('image', blob, file.filename || 'listing-image');
  }

  return request(`/api/v2/listings/${encodeURIComponent(id)}/image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function callListingApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/listings${normalizedPath}`, options);
}

// Laravel volunteering API
// 🔴 `token` is REQUIRED in practice, despite being optional in the signature.
// /api/v2/volunteering/organisations returns 401 to an anonymous caller, so
// omitting it made "Browse organisations" render its "We could not load the
// organisations" error for every signed-in member on every request — the page
// could never show a directory at all. Blade shows the list because it calls the
// service in-process as the authenticated user. Found 2026-08-13 by sweeping both
// frontends. The parameter stays optional to match the sibling directory helpers
// (see getListings), but callers must pass the session token.
async function getVolunteerOrganisations(params = {}, token = '') {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.per_page) query.set('per_page', params.per_page);
  if (params.cursor) query.set('cursor', params.cursor);

  const queryString = query.toString();
  const endpoint = `/api/v2/volunteering/organisations${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function getClubs(params = {}) {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.page) query.set('page', params.page);
  if (params.per_page) query.set('per_page', params.per_page);

  const queryString = query.toString();
  const endpoint = `/api/v2/clubs${queryString ? `?${queryString}` : ''}`;

  return request(endpoint);
}

async function getVolunteeringOpportunities(params = {}, token = '') {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.category_id) query.set('category_id', params.category_id);
  if (params.is_remote) query.set('is_remote', params.is_remote);
  if (params.near_lat !== undefined && params.near_lng !== undefined) {
    query.set('near_lat', String(params.near_lat));
    query.set('near_lng', String(params.near_lng));
    if (params.radius_km) query.set('radius_km', String(params.radius_km));
  }
  if (params.per_page) query.set('per_page', params.per_page);
  if (params.cursor) query.set('cursor', params.cursor);

  const queryString = query.toString();
  const endpoint = `/api/v2/volunteering/opportunities${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, token ? {
    headers: { Authorization: `Bearer ${token}` }
  } : {});
}

async function getVolunteerOrganisation(id, token = '') {
  return request(`/api/v2/volunteering/organisations/${encodeURIComponent(id)}?include=public_contract`, token ? {
    headers: { Authorization: `Bearer ${token}` }
  } : {});
}

async function getVolunteerOpportunity(id, token = '') {
  const options = token
    ? { headers: { Authorization: `Bearer ${token}` } }
    : {};

  return request(`/api/v2/volunteering/opportunities/${encodeURIComponent(id)}`, options);
}

// Both reads sit inside Laravel's auth:sanctum group, so without the member's
// token they always answered 401 and the organisation page showed no
// opportunities, no reviews and no review form.
async function getOrganisationOpportunities(organisationId, params = {}, token = '') {
  const query = new URLSearchParams();
  query.set('organization_id', organisationId);
  if (params.per_page) query.set('per_page', params.per_page);
  if (params.cursor) query.set('cursor', params.cursor);

  return request(`/api/v2/volunteering/opportunities?${query.toString()}`, token
    ? { headers: { Authorization: `Bearer ${token}` } }
    : {});
}

async function getOrganisationReviews(organisationId, token = '') {
  return request(`/api/v2/volunteering/reviews/organization/${encodeURIComponent(organisationId)}`, token
    ? { headers: { Authorization: `Bearer ${token}` } }
    : {});
}

async function getKnowledgeBaseArticles(token = '', params = {}) {
  const query = new URLSearchParams();
  const options = token
    ? { headers: { Authorization: `Bearer ${token}` } }
    : {};

  if (params.q) {
    query.set('q', params.q);
    if (params.per_page) query.set('per_page', params.per_page);
    else if (params.limit) query.set('limit', params.limit);
    if (params.cursor) query.set('cursor', params.cursor);
    return request(`/api/v2/kb/search?${query.toString()}`, options);
  }

  if (params.per_page) query.set('per_page', params.per_page);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.category_id) query.set('category_id', params.category_id);

  const queryString = query.toString();
  return request(`/api/v2/kb${queryString ? `?${queryString}` : ''}`, options);
}

async function getKnowledgeBaseArticle(token = '', id) {
  const options = token
    ? { headers: { Authorization: `Bearer ${token}` } }
    : {};
  return request(`/api/v2/kb/${encodeURIComponent(id)}`, options);
}

// "Was this helpful?" on a knowledge base article (React KBArticlePage). The API
// keeps one answer per member and recounts helpful_yes / helpful_no.
async function submitKnowledgeBaseFeedback(token, id, isHelpful) {
  return request(`/api/v2/kb/${encodeURIComponent(id)}/feedback`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ is_helpful: !!isHelpful })
  });
}

// A knowledge base article's attachment, streamed through web-uk so the member's
// bearer token never has to reach the browser.
async function downloadKnowledgeBaseAttachment(token, id, attachmentId) {
  return downloadRequest(
    `/api/v2/kb/${encodeURIComponent(id)}/attachments/${encodeURIComponent(attachmentId)}/download`,
    { method: 'GET', headers: { Authorization: `Bearer ${token}` } }
  );
}

async function getHelpFaqs(params = {}) {
  const query = new URLSearchParams();
  if (params.q) query.set('q', params.q);
  if (params.category_id) query.set('category_id', params.category_id);

  const queryString = query.toString();
  return request(`/api/v2/help/faqs${queryString ? `?${queryString}` : ''}`);
}

// Legal documents and their published version history.
//
// All four are deliberately UNAUTHENTICATED. `routes/api.php` places them
// outside the `auth:sanctum` group on purpose: a member must be able to read the
// terms before they have an account, and — once an acceptance gate exists — while
// they are blocked from everything else. Sending a bearer token here would work,
// but it would make the pages behave differently for signed-in visitors for no
// reason, so none is sent.
//
// The API returns only PUBLISHED versions and refuses drafts and other tenants'
// versions with 404, so there is no filtering to repeat on this side.
async function getLegalDocument(type) {
  return request(`/api/v2/legal/${encodeURIComponent(type)}`);
}

async function getLegalVersions(type) {
  return request(`/api/v2/legal/${encodeURIComponent(type)}/versions`);
}

/**
 * What this member still owes.
 *
 * 🔴 Authenticated, unlike the document reads above — the answer is about one
 * person. Both of these are on the gate's own exemption list
 * (`EnsureLegalAcceptance::EXEMPT_PREFIXES`), because a member who is blocked must
 * always be able to find out why and do something about it.
 */
/**
 * Record a cookie-consent decision as a GDPR audit row.
 *
 * 🔴 Unauthenticated on purpose, and that is the whole point of this helper.
 * Blade persists a `cookie_consents` row for every choice (via
 * `CookieConsentService::storeConsent`, which accepts a null user and keys on
 * tenant + IP). web-uk only ever set a browser cookie, so a signed-out visitor's
 * decision was recorded NOWHERE — the two accessible frontends disagreed about
 * whether a consent decision is auditable at all.
 *
 * `POST /api/v2/cookie-consent` is the public door added for this; the older
 * `POST /api/cookie-consent` stays inside the auth group untouched.
 *
 * A bearer token is passed when there is one, so a signed-in member's row carries
 * their id rather than only an IP.
 */
async function recordCookieConsent({ analytics, marketing = false, functional = true }, token = '') {
  return request('/api/v2/cookie-consent', {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: JSON.stringify({
      analytics: Boolean(analytics),
      marketing: Boolean(marketing),
      functional: Boolean(functional)
    })
  });
}

async function getLegalAcceptanceStatus(token) {
  return request('/api/v2/legal/acceptance/status', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * Accept everything outstanding, in one action.
 *
 * The API records each document against its exact current version inside a
 * transaction with the rows locked, so an admin publishing a new version
 * mid-accept cannot cause a version to be recorded that was never shown. Nothing
 * to repeat on this side.
 */
async function acceptAllLegalDocuments(token) {
  return request('/api/v2/legal/acceptance/accept-all', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getLegalVersion(versionId) {
  return request(`/api/v2/legal/version/${encodeURIComponent(versionId)}`);
}

/**
 * Compare two published versions of the SAME document. The API rejects a
 * cross-document pair with 400 and rate-limits to 30 comparisons per 10 minutes,
 * so callers must handle both rather than assuming success.
 */
async function compareLegalVersions(fromVersionId, toVersionId) {
  const query = new URLSearchParams();
  query.set('v1', String(fromVersionId));
  query.set('v2', String(toVersionId));

  return request(`/api/v2/legal/versions/compare?${query.toString()}`);
}

async function callNewsletterApi(method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') || path.startsWith('?') ? path : `/${path}`) : '';
  const options = { method };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/newsletter/unsubscribe${normalizedPath}`, options);
}

async function getMyVolunteerOrganisations(token, params = {}) {
  const query = new URLSearchParams();
  if (params.per_page) query.set('per_page', params.per_page);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.status) query.set('status', params.status);

  const queryString = query.toString();
  const endpoint = `/api/v2/volunteering/my-organisations${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function createVolunteerOrganisation(token, data) {
  return request('/api/v2/volunteering/organisations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function callVolunteeringApi(token, method, path, data = undefined) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/volunteering${normalizedPath}`, options);
}

// The receipt for one of the member's donations (React `donations/:id/receipt`).
// The API answers 404 for a donation that is not the caller's.
async function getDonationReceipt(token, id) {
  return request(`/api/v2/donations/${encodeURIComponent(id)}/receipt`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Card payments on Stripe's hosted payment page (26 Oct 2026). The server creates
// the page and returns `checkout_url`; the status calls ask Stripe, so the
// address Stripe sends the member back to is never treated as proof of payment.
async function createDonationCheckout(token, data) {
  return request('/api/v2/donations/checkout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function getDonationCheckoutStatus(token, id) {
  return request(`/api/v2/donations/${encodeURIComponent(id)}/checkout-status`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Optional identity verification (React /verify-identity-optional).
async function getIdentityVerificationStatus(token) {
  return request('/api/v2/identity/status', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function saveIdentityDateOfBirth(token, dateOfBirth) {
  return request('/api/v2/identity/save-dob', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ date_of_birth: dateOfBirth })
  });
}

async function createIdentityFeeCheckout(token, returnUrl) {
  return request('/api/v2/identity/checkout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ return_url: returnUrl })
  });
}

async function startIdentityVerification(token, returnUrl) {
  return request('/api/v2/identity/start', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ return_url: returnUrl })
  });
}

// A volunteer's expense claim WITH a receipt (gap B13, 7 Oct 2026). The website sends
// the claim and the file together as multipart to the same endpoint; a claim without
// a receipt still goes as JSON through callVolunteeringApi.
async function submitVolunteerExpenseWithReceipt(token, data) {
  const form = new globalThis.FormData();
  for (const [key, value] of Object.entries(data.fields || {})) {
    if (value !== undefined && value !== null) form.append(key, String(value));
  }
  if (data.receipt && data.receipt.buffer) {
    const blob = new globalThis.Blob([data.receipt.buffer], {
      type: data.receipt.contentType || 'application/octet-stream'
    });
    form.append('receipt', blob, data.receipt.filename || 'receipt');
  }

  return request('/api/v2/volunteering/expenses', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function callMarketplaceApi(token, method, path, data = undefined) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/marketplace${normalizedPath}`, options);
}

async function callMerchantOnboardingApi(token, method, path = '', data = undefined) {
  const normalizedPath = path === '' ? '' : (path.startsWith('/') ? path : `/${path}`);
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/merchant-onboarding${normalizedPath}`, options);
}

async function callCouponApi(token, method, path = '', data = undefined) {
  const normalizedPath = path === '' ? '' : (path.startsWith('/') ? path : `/${path}`);
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/coupons${normalizedPath}`, options);
}

async function uploadMarketplaceListingImages(token, listingId, data) {
  const form = new globalThis.FormData();
  const files = Array.isArray(data.files) ? data.files : [data.file || data.image].filter(Boolean);
  // A description per photo for screen-reader users: alt_texts[i] belongs to the
  // i-th file sent (MarketplaceListingController::uploadImages). Blank = none.
  const altTexts = Array.isArray(data.altTexts) ? data.altTexts : [];
  let sent = 0;
  // `images[]`, not `image`: Laravel keeps only the LAST of several same-named
  // `image` parts, so a seller choosing three photos used to get one.
  files.forEach((file, index) => {
    if (!file || !file.buffer) return;
    const blob = new globalThis.Blob([file.buffer], {
      type: file.contentType || 'application/octet-stream'
    });
    form.append('images[]', blob, file.filename || 'marketplace-image');
    if (altTexts.length > 0) {
      const value = typeof altTexts[index] === 'string' ? altTexts[index].trim().slice(0, 255) : '';
      form.append(`alt_texts[${sent}]`, value);
    }
    sent += 1;
  });
  if (typeof data.idempotencyKey === 'string' && data.idempotencyKey !== '') {
    form.append('idempotency_key', data.idempotencyKey.slice(0, 128));
  }

  return request(`/api/v2/marketplace/listings/${encodeURIComponent(listingId)}/images`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

// Listing video (React CreateMarketplaceListingPage). Laravel takes ONE file under
// `video` — MP4, WebM or MOV, 50MB or less (MarketplaceListingController::uploadVideo) —
// and answers 201 with { video_url }.
async function uploadMarketplaceListingVideo(token, listingId, file) {
  const form = new globalThis.FormData();
  if (file && file.buffer) {
    const blob = new globalThis.Blob([file.buffer], { type: file.contentType || 'application/octet-stream' });
    form.append('video', blob, file.filename || 'listing-video');
  }
  return request(`/api/v2/marketplace/listings/${encodeURIComponent(listingId)}/video`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

// Seller onboarding photo (React MerchantOnboardingPage). Laravel takes ONE
// file under `avatar` or `cover_image` (MerchantOnboardingController::uploadImage)
// and answers with the stored image's { url }, which step 3 then saves.
async function uploadMerchantOnboardingImage(token, field, file) {
  const form = new globalThis.FormData();
  const name = field === 'cover_image' ? 'cover_image' : 'avatar';
  if (file && file.buffer) {
    const blob = new globalThis.Blob([file.buffer], { type: file.contentType || 'application/octet-stream' });
    form.append(name, blob, file.filename || 'seller-photo');
  }
  return request('/api/v2/merchant-onboarding/image', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function uploadEventImage(token, eventId, data) {
  const form = new globalThis.FormData();
  const file = data.file || data.image;
  if (file && file.buffer) {
    const blob = new globalThis.Blob([file.buffer], {
      type: file.contentType || 'application/octet-stream'
    });
    form.append('image', blob, file.filename || 'event-image');
  }
  // The photo's description for screen readers (AWID report, Oct 2026).
  if (typeof data.image_alt === 'string' && data.image_alt.trim()) {
    form.append('image_alt', data.image_alt.trim());
  }

  return request(`/api/v2/events/${encodeURIComponent(eventId)}/image`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

/** Describe an event's cover photo for screen readers; empty clears it. */
async function setEventImageDescription(token, eventId, imageAlt) {
  return request(`/api/v2/events/${encodeURIComponent(eventId)}/image-description`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ image_alt: String(imageAlt || '') })
  });
}

/** Describe a group's picture (`avatar`) or cover (`cover`); empty clears it. */
async function setGroupImageDescription(token, groupId, type, imageAlt) {
  return request(`/api/v2/groups/${encodeURIComponent(groupId)}/image-description`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ type, image_alt: String(imageAlt || '') })
  });
}

async function callIdeationApi(token, method, path, data = undefined) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2${normalizedPath}`, options);
}

async function callGroupExchangeApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/group-exchanges${normalizedPath}`, options);
}

/**
 * What every person in a group exchange would earn or pay, and what goes to the
 * community time fund. Laravel works it out and writes nothing, so web-uk never carries
 * its own copy of the five sharing rules. A split that cannot go ahead is a 200 with
 * `data.problem` set, not an error.
 */
async function previewGroupExchange(token, data) {
  return callGroupExchangeApi(token, 'POST', '/preview', data);
}

async function callEventApi(token, method, path = '', data = undefined, requestOptions = {}) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(requestOptions.headers || {}) }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/events${normalizedPath}`, options);
}

async function callEventBroadcastApi(token, method, path = '', data = undefined, requestOptions = {}) {
  const normalizedPath = path ? (path.startsWith('/') || path.startsWith('?') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(requestOptions.headers || {}) }
  };
  if (data !== undefined) options.body = JSON.stringify(data);
  return request(`/api/v2/event-broadcasts${normalizedPath}`, options);
}

async function callAdminEventApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') || path.startsWith('?') ? path : `/${path}`) : '';
  const options = { method, headers: { Authorization: `Bearer ${token}` } };
  if (data !== undefined) options.body = JSON.stringify(data);
  return request(`/api/v2/admin/events${normalizedPath}`, options);
}

async function callEventTemplateApi(token, method, path = '', data = undefined, requestOptions = {}) {
  const normalizedPath = path ? (path.startsWith('/') || path.startsWith('?') ? path : `/${path}`) : '';
  const options = { method, headers: { Authorization: `Bearer ${token}`, ...(requestOptions.headers || {}) } };
  if (data !== undefined) options.body = JSON.stringify(data);
  return request(`/api/v2/event-templates${normalizedPath}`, options);
}

async function getEventCategories(token) {
  return request('/api/v2/categories?type=event', {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function downloadEventApi(token, path = '', requestOptions = {}) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = { method: requestOptions.method || 'GET', headers: { Authorization: `Bearer ${token}`, ...(requestOptions.headers || {}) } };
  if (requestOptions.body !== undefined) options.body = JSON.stringify(requestOptions.body);
  return downloadRequest(`/api/v2/events${normalizedPath}`, {
    ...options
  });
}

async function downloadEventRegistrationSubmissions(token, eventId, data) {
  return downloadRequest(`/api/v2/events/${encodeURIComponent(eventId)}/registration-product/submissions/export`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

// An expense receipt, for the organisation reviewing the claim (gap B7). The API checks
// the caller administers that organisation and that the claim was made to it.
async function downloadOrgExpenseReceipt(token, orgId, expenseId) {
  return downloadRequest(`/api/v2/volunteering/organisations/${encodeURIComponent(orgId)}/expenses/${encodeURIComponent(expenseId)}/receipt`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getVolunteeringCategories(token = '') {
  const options = token ? { headers: { Authorization: `Bearer ${token}` } } : {};
  const results = await Promise.all([
    request('/api/v2/categories?type=volunteering', options),
    request('/api/v2/categories?type=volunteer', options)
  ]);
  const categories = [];
  const seen = new Set();

  const rowsFrom = (result) => {
    const data = result && typeof result === 'object' && result.data !== undefined ? result.data : result;
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.data)) return data.data;
    return [];
  };

  for (const result of results) {
    for (const category of rowsFrom(result)) {
      const id = Number(category?.id);
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      categories.push(category);
    }
  }

  return { data: categories };
}

async function getGoals(token, params = {}) {
  const query = new URLSearchParams();
  if (params.user_id) query.set('user_id', params.user_id);
  if (params.status) query.set('status', params.status);
  if (params.visibility) query.set('visibility', params.visibility);
  if (params.per_page || params.limit) query.set('per_page', params.per_page || params.limit);
  if (params.cursor) query.set('cursor', params.cursor);

  const queryString = query.toString();
  const endpoint = `/api/v2/goals${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getGoal(token, id) {
  return request(`/api/v2/goals/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function callGoalApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/goals${normalizedPath}`, options);
}

async function callCourseApi(token, method, path = '', data = undefined) {
  const normalizedPath = path
    ? (path.startsWith('/') || path.startsWith('?') ? path : `/${path}`)
    : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/courses${normalizedPath}`, options);
}

async function getMyCourses(token) {
  return request('/api/v2/me/courses', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function callGroupApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/groups${normalizedPath}`, options);
}

async function uploadGroupImage(token, groupId, data) {
  const type = data.type === 'cover' ? 'cover' : 'avatar';
  const form = new globalThis.FormData();
  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('image', blob, data.file.filename || 'group-image');
  }
  // The image's description for screen readers (AWID report, Oct 2026).
  if (typeof data.image_alt === 'string' && data.image_alt.trim()) {
    form.append('image_alt', data.image_alt.trim());
  }

  return request(`/api/v2/groups/${encodeURIComponent(groupId)}/image?type=${encodeURIComponent(type)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function uploadGroupFile(token, groupId, data) {
  const form = new globalThis.FormData();
  form.append('folder', data.folder || '');
  form.append('description', data.description || '');

  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('file', blob, data.file.filename || 'group-file');
  }

  return request(`/api/v2/groups/${encodeURIComponent(groupId)}/files`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function downloadGroupFile(token, path = '') {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  return downloadRequest(`/api/v2/groups${normalizedPath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * Upload one photo or video to a group's gallery (POST /api/v2/groups/{id}/media,
 * GroupMediaController::upload): multipart `file` plus an optional `caption`.
 */
async function uploadGroupMedia(token, groupId, data) {
  const form = new globalThis.FormData();
  const caption = String(data.caption || '').trim();
  if (caption) form.append('caption', caption);

  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('file', blob, data.file.filename || 'group-media');
  }

  return request(`/api/v2/groups/${encodeURIComponent(groupId)}/media`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

/**
 * Group chat channels addressed by channel id: /api/v2/group-chatrooms{path}
 * (messages list/post, channel delete — IdeationChallengesController).
 */
async function callGroupChatroomApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/group-chatrooms${normalizedPath}`, options);
}

/** One group chat message: /api/v2/group-chatroom-messages{path} (delete). */
async function callGroupChatroomMessageApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/group-chatroom-messages${normalizedPath}`, options);
}

async function callJobApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/jobs${normalizedPath}`, options);
}

async function uploadJobApplication(token, jobId, data) {
  const form = new globalThis.FormData();
  form.append('message', data.message || '');

  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('cv', blob, data.file.filename || 'cv');
  }

  return request(`/api/v2/jobs/${encodeURIComponent(jobId)}/apply`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function callAdminJobApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/admin/jobs${normalizedPath}`, options);
}

async function callJobDownload(token, path = '') {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';

  return downloadRequest(`/api/v2/jobs${normalizedPath}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function callUgcTranslateApi(token, data) {
  return request('/api/v2/ugc-translate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

// Which language each piece of member content is written in, so "Translate"
// shows only when it differs from the reader's (React detectLanguage.ts).
// POST /api/v2/ugc-language { texts } (at most 50) → { detections: [...] }.
// Never called with private messages: lib/text-language/server-check.js.
async function detectContentLanguages(token, texts, options = {}) {
  return request('/api/v2/ugc-language', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ texts }),
    ...(options.signal ? { signal: options.signal } : {})
  });
}

async function callUserSettingsApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/users/me${normalizedPath}`, options);
}

// E-119 F-608: "the member is still here", so the main server's inactivity
// timeout sees a member who is reading or typing. 204 on success.
async function recordSessionActivity(token) {
  return request('/api/v2/auth/activity', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({})
  });
}

async function requestAccountDeletion(token, data) {
  return request('/api/gdpr/delete-account', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function callProfileApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2${normalizedPath}`, options);
}

async function callWebAuthnApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/webauthn${normalizedPath}`, options);
}

async function getOrganisationJobs(organisationId, token, params = {}) {
  const query = new URLSearchParams();
  query.set('organization_id', organisationId);
  query.set('status', params.status || 'open');
  // Laravel's job list reads per_page, not limit (JobVacanciesController::index).
  const perPage = params.per_page || params.limit;
  if (perPage) query.set('per_page', perPage);
  if (params.cursor) query.set('cursor', params.cursor);

  const endpoint = `/api/v2/jobs?${query.toString()}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getJobs(token, params = {}) {
  const query = new URLSearchParams();
  if (params.limit) query.set('limit', params.limit);
  if (params.offset !== undefined && params.offset !== null) query.set('offset', params.offset);
  if (params.status) query.set('status', params.status);
  if (params.sort) query.set('sort', params.sort);
  if (params.search) query.set('search', params.search);
  if (params.type) query.set('type', params.type);
  if (params.commitment) query.set('commitment', params.commitment);
  if (params.is_remote) query.set('is_remote', params.is_remote);
  if (params.organization_id) query.set('organization_id', params.organization_id);
  if (params.cursor) query.set('cursor', params.cursor);

  const endpoint = `/api/v2/jobs${query.toString() ? `?${query.toString()}` : ''}`;

  return request(endpoint, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function getJob(token, id) {
  return request(`/api/v2/jobs/${encodeURIComponent(id)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

// Wallet
async function getBalance(token) {
  return request('/api/v2/wallet/balance', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getTransactions(token, params = {}) {
  const query = new URLSearchParams();
  if (params.type) query.set('type', params.type);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.per_page || params.limit) query.set('per_page', params.per_page || params.limit);

  const queryString = query.toString();
  const endpoint = `/api/v2/wallet/transactions${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getTransaction(token, id) {
  return request(`/api/v2/wallet/transactions/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function transferWalletCredits(token, data) {
  return request('/api/v2/wallet/transfer', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function donateCredits(token, data) {
  return request('/api/v2/wallet/donate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function callWalletApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/wallet${normalizedPath}`, options);
}

async function callWalletDownload(token, path = '') {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  return downloadRequest(`/api/v2/wallet${normalizedPath}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getBookmarks(token, params = {}) {
  const query = new URLSearchParams();
  if (params.type) query.set('type', params.type);
  if (params.collection_id) query.set('collection_id', params.collection_id);
  if (params.page) query.set('page', params.page);
  if (params.per_page) query.set('per_page', params.per_page);
  const queryString = query.toString();

  return request(`/api/v2/bookmarks${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function unsaveSavedItem(token, itemType, itemId) {
  const query = new URLSearchParams();
  query.set('item_type', itemType);
  query.set('item_id', itemId);

  return request(`/api/v2/me/saved-items?${query.toString()}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function saveSavedItem(token, data) {
  return request('/api/v2/me/saved-items', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function checkSavedItem(token, itemType, itemId) {
  const query = new URLSearchParams();
  query.set('item_type', itemType);
  query.set('item_id', itemId);

  return request(`/api/v2/me/saved-items/check?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getSavedCollections(token) {
  return request('/api/v2/me/collections', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getSavedCollectionItems(token, id, params = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set('page', params.page);
  if (params.per_page) query.set('per_page', params.per_page);
  const queryString = query.toString();

  return request(`/api/v2/me/collections/${encodeURIComponent(id)}/items${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUserPublicCollections(token, userId) {
  return request(`/api/v2/users/${encodeURIComponent(userId)}/public-collections`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getUserAppreciations(token, userId, params = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set('page', params.page);
  if (params.per_page) query.set('per_page', params.per_page);
  const queryString = query.toString();

  return request(`/api/v2/users/${encodeURIComponent(userId)}/appreciations${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// The signed-in member's own thank-you notes, INCLUDING the ones only they can
// see, with the Received / Sent split. (GET /users/{id}/appreciations is the
// profile list: shown notes for everyone else; since 13 Nov 2026 it also gives
// the receiver their own private ones, for the phone app, but has no Sent tab.)
async function getMyAppreciations(token, params = {}) {
  const query = new URLSearchParams();
  query.set('tab', params.tab === 'sent' ? 'sent' : 'received');
  if (params.page) query.set('page', params.page);
  if (params.per_page) query.set('per_page', params.per_page);

  return request(`/api/v2/me/appreciations?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function sendAppreciation(token, data) {
  return request('/api/v2/appreciations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

// Receiver only: show a note on their profile, or hide it again. Anyone else
// gets a 404 from Laravel.
async function setAppreciationVisibility(token, id, isPublic) {
  return request(`/api/v2/appreciations/${encodeURIComponent(id)}/visibility`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ is_public: isPublic === true })
  });
}

// Receiver or sender. Laravel answers 204 with no body.
async function deleteAppreciation(token, id) {
  return request(`/api/v2/appreciations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function reactToAppreciation(token, id, reactionType) {
  return request(`/api/v2/appreciations/${encodeURIComponent(id)}/react`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reaction_type: reactionType })
  });
}

async function getResources(token, params = {}) {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.category_id) query.set('category_id', params.category_id);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.per_page) query.set('per_page', params.per_page);
  if (params.resource_id) query.set('resource_id', params.resource_id);

  const queryString = query.toString();
  const endpoint = `/api/v2/resources${queryString ? `?${queryString}` : ''}`;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};

  return request(endpoint, { headers });
}

async function getResourceCategories(token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request('/api/v2/resources/categories', { headers });
}

async function getResourceCategoryTree(token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request('/api/v2/resources/categories/tree', { headers });
}

async function getSkillCategories(token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request('/api/v2/skills/categories', { headers });
}

async function getSkillCategory(token, id) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request(`/api/v2/skills/categories/${encodeURIComponent(id)}`, { headers });
}

async function getSkillMembers(token, skill, params = {}) {
  const query = new URLSearchParams();
  query.set('skill', skill);
  if (params.limit) query.set('limit', params.limit);

  return request(`/api/v2/skills/members?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function downloadResource(token, id) {
  return downloadRequest(`/api/v2/resources/${encodeURIComponent(id)}/download`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function uploadResource(token, data) {
  const form = new globalThis.FormData();
  form.append('title', data.title || '');
  form.append('description', data.description || '');
  if (data.category_id) {
    form.append('category_id', data.category_id);
  }

  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('file', blob, data.file.filename || 'resource');
  }

  return request('/api/v2/resources', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function deleteResource(token, id) {
  return request(`/api/v2/resources/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function reorderResources(token, data) {
  return request('/api/v2/resources/reorder', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function createSavedCollection(token, data) {
  return request('/api/v2/me/collections', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function updateSavedCollection(token, id, data) {
  return request(`/api/v2/me/collections/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function deleteSavedCollection(token, id) {
  return request(`/api/v2/me/collections/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function deleteSavedItem(token, id) {
  return request(`/api/v2/me/saved-items/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getBlogPosts(token = '', params = {}) {
  const query = new URLSearchParams();
  if (params.search || params.q) query.set('search', params.search || params.q);
  if (params.category_id || params.category) query.set('category_id', params.category_id || params.category);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.per_page || params.limit) query.set('per_page', params.per_page || params.limit);

  const queryString = query.toString();
  const endpoint = `/api/v2/blog${queryString ? `?${queryString}` : ''}`;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};

  return request(endpoint, { headers });
}

async function getBlogPost(token = '', slug) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request(`/api/v2/blog/${encodeURIComponent(slug)}`, { headers });
}

async function getComments(token = '', params = {}) {
  const query = new URLSearchParams();
  if (params.target_type) query.set('target_type', params.target_type);
  if (params.target_id) query.set('target_id', params.target_id);

  const queryString = query.toString();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request(`/api/v2/comments${queryString ? `?${queryString}` : ''}`, { headers });
}

async function getReactionSummary(token = '', type, id) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request(`/api/v2/reactions/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, { headers });
}

async function getReactors(token = '', type, id, reactionType, params = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set('page', params.page);
  if (params.per_page) query.set('per_page', params.per_page);

  const queryString = query.toString();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request(`/api/v2/reactions/${encodeURIComponent(type)}/${encodeURIComponent(id)}/users/${encodeURIComponent(reactionType)}${queryString ? `?${queryString}` : ''}`, { headers });
}

async function getPolls(token, params = {}) {
  const query = new URLSearchParams();
  if (params.status) query.set('status', params.status);
  if (params.per_page || params.limit) query.set('per_page', params.per_page || params.limit);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.user_id) query.set('user_id', params.user_id);
  if (params.mine) query.set('mine', '1');
  if (params.category) query.set('category', params.category);
  if (params.event_id) query.set('event_id', params.event_id);

  const queryString = query.toString();
  return request(`/api/v2/polls${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getPoll(token, id) {
  return request(`/api/v2/polls/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getPollCategories(token) {
  return request('/api/v2/polls/categories', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getPollRankedResults(token, id) {
  return request(`/api/v2/polls/${encodeURIComponent(id)}/ranked-results`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getPollExport(token, id) {
  return downloadRequest(`/api/v2/polls/${encodeURIComponent(id)}/export`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function createPoll(token, data) {
  return request('/api/v2/polls', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function updatePoll(token, id, data) {
  return request(`/api/v2/polls/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function closePoll(token, id) {
  return request(`/api/v2/polls/${encodeURIComponent(id)}/close`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function deletePoll(token, id) {
  return request(`/api/v2/polls/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function votePoll(token, id, data) {
  return request(`/api/v2/polls/${encodeURIComponent(id)}/vote`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function rankPoll(token, id, data) {
  return request(`/api/v2/polls/${encodeURIComponent(id)}/rank`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function callMatchesApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/matches${normalizedPath}`, options);
}

async function dismissMatch(token, id, reason) {
  return request(`/api/v2/matches/${encodeURIComponent(id)}/dismiss`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason })
  });
}

async function performExchangeAction(token, id, action, data = {}) {
  switch (action) {
    case 'accept': return acceptExchange(token, id);
    case 'decline': return declineExchange(token, id, data);
    case 'start': return startExchange(token, id);
    case 'complete': return completeExchange(token, id);
    case 'confirm': return confirmExchange(token, id, data);
    case 'cancel': return cancelExchange(token, id, data);
    default: throw new TypeError('Unsupported exchange action');
  }
}

async function getExchangeConfig(token) {
  return request('/api/v2/exchanges/config', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getExchangeAttentionCount(token) {
  return request('/api/v2/exchanges/needs-attention-count', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function toggleBookmark(token, type, id, collectionId = null) {
  const body = { type, id };
  if (collectionId !== null && collectionId !== undefined) {
    body.collection_id = collectionId;
  }

  return request('/api/v2/bookmarks', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  });
}

async function checkExchangeForListing(token, listingId) {
  return request(`/api/v2/exchanges/check?listing_id=${encodeURIComponent(listingId)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getExchanges(token, params = {}) {
  const query = new URLSearchParams();
  if (params.per_page) query.set('per_page', params.per_page);
  if (params.status) query.set('status', params.status);
  if (params.cursor) query.set('cursor', params.cursor);

  const queryString = query.toString();
  return request(`/api/v2/exchanges${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getExchange(token, id) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getExchangeRatings(token, id) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}/ratings`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function createExchangeRequest(token, listingIdOrData, maybeData) {
  const data = maybeData === undefined
    ? listingIdOrData
    : { listing_id: listingIdOrData, ...maybeData };

  return request('/api/v2/exchanges', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function acceptExchange(token, id) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({})
  });
}

async function declineExchange(token, id, data = {}) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}/decline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function startExchange(token, id) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}/start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({})
  });
}

async function completeExchange(token, id) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}/complete`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({})
  });
}

async function confirmExchange(token, id, data = {}) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}/confirm`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function cancelExchange(token, id, data = {}) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function rateExchange(token, id, data) {
  return request(`/api/v2/exchanges/${encodeURIComponent(id)}/rate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function sendAiChat(token, data) {
  return request('/api/ai/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function getAiChatStarters(token) {
  return request('/api/ai/chat/starters', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function sendAiChatMessage(token, data = {}) {
  return sendAiChat(token, data);
}

async function sendAiChatFeedback(token, data = {}) {
  return request('/api/ai/chat/feedback', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function getAiConversations(token, params = {}) {
  const query = new URLSearchParams();
  if (params.limit) query.set('limit', params.limit);
  if (params.offset) query.set('offset', params.offset);
  const queryString = query.toString();

  return request(`/api/ai/conversations${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getAiConversation(token, id) {
  return request(`/api/ai/conversations/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function createAiConversation(token, data = {}) {
  return request('/api/ai/conversations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function deleteAiConversation(token, id) {
  return request(`/api/ai/conversations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getAiProviders(token) {
  return request('/api/ai/providers', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getAiLimits(token) {
  return request('/api/ai/limits', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getExplore(token) {
  return request('/api/v2/explore', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// React ExplorePage "For you" tab: GET /v2/explore/for-you?page=N&per_page=15.
async function getExploreForYou(token, params = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set('page', String(params.page));
  if (params.per_page) query.set('per_page', String(params.per_page));
  const suffix = query.toString() ? `?${query.toString()}` : '';
  return request(`/api/v2/explore/for-you${suffix}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// React ExplorePage "Not interested": POST /v2/explore/dismiss { item_type, item_id, reason }.
async function dismissExploreItem(token, data) {
  return request('/api/v2/explore/dismiss', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function getMemberPremiumTiers(token) {
  return request('/api/v2/member-premium/tiers', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getMemberPremiumMe(token) {
  return request('/api/v2/member-premium/me', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function createMemberPremiumCheckout(token, data) {
  return request('/api/v2/member-premium/checkout', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function createMemberPremiumPortal(token, data) {
  return request('/api/v2/member-premium/billing-portal', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function cancelMemberPremium(token) {
  return request('/api/v2/member-premium/cancel', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Messages
async function callMessageApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/messages${normalizedPath}`, options);
}

async function uploadVoiceMessage(token, data) {
  const form = new globalThis.FormData();
  form.append('recipient_id', String(data.recipient_id || data.recipientId || ''));

  const duration = Number(data.duration);
  if (Number.isFinite(duration) && duration > 0) {
    form.append('duration', String(Math.round(duration)));
  }

  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('voice_message', blob, data.file.filename || 'voice-message');
  }

  return request('/api/v2/messages/voice', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function uploadMessageAttachments(token, data) {
  const form = new globalThis.FormData();
  form.append('recipient_id', String(data.recipient_id || data.recipientId || ''));

  if (data.body !== undefined && data.body !== null) {
    form.append('body', String(data.body));
  }

  if (data.context_type) {
    form.append('context_type', String(data.context_type));
  }

  if (data.idempotency_key) {
    form.append('idempotency_key', String(data.idempotency_key));
  }
  if (data.context_id !== undefined && data.context_id !== null && data.context_id !== '') {
    form.append('context_id', String(data.context_id));
  }

  const files = Array.isArray(data.files) ? data.files : [data.file].filter(Boolean);
  files.forEach((file) => {
    if (!file || !file.buffer) return;
    const blob = new globalThis.Blob([file.buffer], {
      type: file.contentType || 'application/octet-stream'
    });
    form.append('attachments[]', blob, file.filename || 'attachment');
    // attachment_alts[i] describes attachments[i] (AWID report, point 6); blank when none.
    form.append('attachment_alts[]', typeof file.alt === 'string' ? file.alt : '');
  });

  return request('/api/v2/messages', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function callConversationApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/conversations${normalizedPath}`, options);
}

async function callPodcastApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/podcasts${normalizedPath}`, options);
}

async function uploadPodcastArtwork(token, showId, file) {
  const form = new globalThis.FormData();
  const blob = new globalThis.Blob([file.buffer], {
    type: file.contentType || 'application/octet-stream'
  });
  form.append('image', blob, file.filename || 'podcast-artwork');

  return request(`/api/v2/podcasts/${encodeURIComponent(showId)}/artwork`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

function appendPodcastEpisodeFields(form, data) {
  const fields = [
    'title', 'slug', 'summary', 'description', 'audio_url', 'audio_mime',
    'audio_bytes', 'duration_seconds', 'episode_number', 'season_number',
    'episode_type', 'visibility', 'transcript', 'transcript_language',
    'scheduled_for'
  ];
  fields.forEach((field) => {
    if (data[field] === undefined) return;
    // null means "clear it" (an edit that blanked the box). It used to be dropped, so
    // replacing the audio file could never clear a schedule or an episode number. An
    // empty multipart field reaches the API as null (ConvertEmptyStringsToNull).
    form.append(field, data[field] === null ? '' : String(data[field]));
  });
  form.append('explicit', data.explicit ? '1' : '0');
  if (data.chapters !== undefined) {
    form.append('chapters', JSON.stringify(data.chapters));
  }
}

async function uploadPodcastEpisode(token, showId, data) {
  const form = new globalThis.FormData();
  appendPodcastEpisodeFields(form, data);

  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('audio', blob, data.file.filename || 'podcast-audio');
  }

  return request(`/api/v2/podcasts/${encodeURIComponent(showId)}/episodes`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function callFederationApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/federation${normalizedPath}`, options);
}

async function getConversations(token, params = {}) {
  const query = new URLSearchParams();
  if (params.per_page) query.set('per_page', params.per_page);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.archived !== undefined) query.set('archived', params.archived ? 'true' : 'false');
  if (params.q) query.set('q', params.q);
  const suffix = query.size ? `?${query.toString()}` : '';
  return request(`/api/v2/messages${suffix}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getConversation(token, id, params = {}) {
  const query = new URLSearchParams();
  if (params.cursor) {
    query.set('per_page', String(params.per_page || 50));
    query.set('direction', String(params.direction || 'older'));
    query.set('cursor', String(params.cursor));
  }
  const suffix = query.size ? `?${query.toString()}` : '';
  const result = await request(`/api/v2/messages/${encodeURIComponent(id)}${suffix}`, {
    headers: { Authorization: `Bearer ${token}` }
  });

  // Reading a conversation marks it read server-side, so our cached count is
  // stale the moment this returns. See invalidateMessageUnreadCount() — the
  // direct-conversation page reaches the same endpoint through callMessageApi()
  // rather than this helper, so it invalidates there too.
  invalidateMessageUnreadCount(token);

  return result;
}

/**
 * Drop this member's cached message unread count.
 *
 * 🔴 Call this after anything that reads a conversation. GET
 * /api/v2/messages/{id} MARKS THE CONVERSATION READ — verified against the API:
 * unread-count goes 1 -> 0 across that single GET with nothing else in between.
 * The count is cached for CACHE_TTL.COUNTS (15s), so without this the inbox
 * summary keeps announcing "1 unread message" for up to fifteen seconds after
 * the member has read it. The per-conversation row badge does not have the
 * problem — it comes from the uncached conversation list — which is why the two
 * tags on the same page disagreed, both rendering the identical words.
 */
function invalidateMessageUnreadCount(token) {
  cache.delete(cacheKey(token, 'msg-unread'));
}

/**
 * The member's unread message count, cached for 15s.
 *
 * `options.fresh` skips the cached value and re-reads. The inbox passes it,
 * because there the count is the page's own subject matter and sits next to a
 * LIVE per-conversation list: with the cache, a message that arrived seconds ago
 * showed as "1 unread message" on its row while the page summary said nothing at
 * all. A page must not contradict itself about the thing it is for. The result
 * is still written to the cache, so the header badge on the next page benefits.
 */
async function getUnreadCount(token, options = {}) {
  const key = cacheKey(token, 'msg-unread');
  if (!options.fresh) {
    const cached = cache.get(key);
    if (cached !== undefined) {
      return cached;
    }
  }

  const result = await request('/api/v2/messages/unread-count', {
    headers: { Authorization: `Bearer ${token}` }
  });

  cache.set(key, result, CACHE_TTL.COUNTS);
  return result;
}

async function sendMessage(token, recipientId, content) {
  return request('/api/v2/messages', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ recipient_id: recipientId, body: content })
  });
}

async function updatePodcastEpisode(token, showId, episodeId, data) {
  const form = new globalThis.FormData();
  form.append('_method', 'PUT');
  appendPodcastEpisodeFields(form, data);

  if (data.file && data.file.buffer) {
    const blob = new globalThis.Blob([data.file.buffer], {
      type: data.file.contentType || 'application/octet-stream'
    });
    form.append('audio', blob, data.file.filename || 'podcast-audio');
  }

  return request(`/api/v2/podcasts/${encodeURIComponent(showId)}/episodes/${encodeURIComponent(episodeId)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function uploadPodcastEpisodeCover(token, showId, episodeId, file) {
  const form = new globalThis.FormData();
  const blob = new globalThis.Blob([file.buffer], {
    type: file.contentType || 'application/octet-stream'
  });
  form.append('image', blob, file.filename || 'podcast-episode-cover');

  return request(`/api/v2/podcasts/${encodeURIComponent(showId)}/episodes/${encodeURIComponent(episodeId)}/cover`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function replyToConversation(token, conversationId, content) {
  return request('/api/v2/messages', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ recipient_id: conversationId, body: content })
  });
}

// Alias for sendMessage — kept for backward compatibility with callers
const startConversation = sendMessage;

// Explicit read marking. Nothing calls this today and that is not an oversight:
// GET /api/v2/messages/{id} already marks the conversation read, so the read
// happens as a side effect of viewing rather than as an action. Kept because an
// explicit "mark as read" control would need exactly this.
async function markConversationRead(token, conversationId) {
  const result = await request(`/api/v2/messages/${encodeURIComponent(conversationId)}/read`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` }
  });

  // Invalidate message unread count cache
  cache.delete(cacheKey(token, 'msg-unread'));

  return result;
}

// Connections
async function getConnections(token, params = {}) {
  const filters = typeof params === 'string' ? { status: params } : (params || {});
  const query = new URLSearchParams();
  if (filters.status) query.set('status', filters.status);
  if (filters.per_page || filters.limit) query.set('per_page', filters.per_page || filters.limit);
  if (filters.search) query.set('search', filters.search);
  if (filters.cursor) query.set('cursor', filters.cursor);
  const suffix = query.toString() ? `?${query.toString()}` : '';

  return request(`/api/v2/connections${suffix}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getPendingConnections(token) {
  return request('/api/v2/connections/pending', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getConnectionsV2(token, params = {}) {
  return getConnections(token, params);
}

async function getConnectionPendingCountsV2(token) {
  return request('/api/v2/connections/pending', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function sendConnectionRequest(token, userId) {
  return request('/api/v2/connections/request', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ user_id: parseInt(userId, 10) })
  });
}

async function getConnectionStatus(token, userId) {
  return getMemberConnectionStatus(token, userId);
}

async function getMemberConnectionStatus(token, userId) {
  return request(`/api/v2/connections/status/${encodeURIComponent(userId)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function sendMemberConnectionRequest(token, userId) {
  return request('/api/v2/connections/request', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ user_id: parseInt(userId, 10) })
  });
}

async function acceptMemberConnection(token, connectionId) {
  return request(`/api/v2/connections/${encodeURIComponent(connectionId)}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function declineMemberConnection(token, connectionId) {
  return request(`/api/v2/connections/${encodeURIComponent(connectionId)}/decline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// `expectedStatus` ('pending' or 'accepted') is what the member was looking at. Laravel
// refuses if it has changed, so cancelling a request cannot end a connection that the
// other person accepted a moment ago.
async function removeMemberConnection(token, connectionId, expectedStatus) {
  const suffix = expectedStatus ? `?expected_status=${encodeURIComponent(expectedStatus)}` : '';
  return request(`/api/v2/connections/${encodeURIComponent(connectionId)}${suffix}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function blockMember(token, userId, reason = '') {
  return request(`/api/v2/users/${encodeURIComponent(userId)}/block`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason })
  });
}

async function unblockMember(token, userId) {
  return request(`/api/v2/users/${encodeURIComponent(userId)}/block`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * Report a member to the community's coordinators (POST /api/v2/users/{id}/report).
 * `data` is { category, details? }; see src/lib/member-concern-report.js.
 */
async function reportMember(token, userId, data) {
  return request(`/api/v2/users/${encodeURIComponent(userId)}/report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function endorseMemberSkill(token, userId, data) {
  return request(`/api/v2/members/${encodeURIComponent(userId)}/endorse`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function removeMemberEndorsement(token, userId, skillName) {
  return request(`/api/v2/members/${encodeURIComponent(userId)}/endorse`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ skill_name: skillName })
  });
}

async function getMemberEndorsements(token, userId) {
  return request(`/api/v2/members/${encodeURIComponent(userId)}/endorsements`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// React FeedSidebar.tsx: one read for the feed side panel (community stats,
// suggested listings, top categories, upcoming events, popular groups).
async function getFeedSidebar(token) {
  return request('/api/v2/feed/sidebar', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// React CommunityMonthHighlight.tsx: what the community has shared so far this month.
async function getCommunityThisMonth(token) {
  return request('/api/v2/community/this-month', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// React TopEndorsedWidget.tsx: GET /v2/members/top-endorsed?limit=5.
async function getTopEndorsedMembers(token, limit = 5) {
  const size = Math.max(1, Math.min(50, parseInt(limit, 10) || 5));
  return request(`/api/v2/members/top-endorsed?limit=${size}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// React ConnectionSuggestionsWidget.tsx: GET /v2/connections/suggestions?limit=8.
async function getConnectionSuggestions(token, limit = 8) {
  const size = Math.max(1, Math.min(20, parseInt(limit, 10) || 8));
  return request(`/api/v2/connections/suggestions?limit=${size}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function acceptConnection(token, connectionId) {
  return request(`/api/v2/connections/${encodeURIComponent(connectionId)}/accept`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function declineConnection(token, connectionId) {
  return request(`/api/v2/connections/${encodeURIComponent(connectionId)}/decline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function removeConnection(token, connectionId) {
  return request(`/api/v2/connections/${encodeURIComponent(connectionId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Notifications
async function getNotifications(token, params = {}) {
  const query = new URLSearchParams();
  if (params.per_page || params.limit) query.set('per_page', params.per_page || params.limit);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.type) query.set('type', params.type);
  if (params.unread_only) query.set('unread_only', 'true');

  const queryString = query.toString();
  const endpoint = `/api/v2/notifications${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getGroupedNotifications(token, params = {}) {
  const query = new URLSearchParams();
  if (params.per_page || params.limit) query.set('per_page', params.per_page || params.limit);
  if (params.cursor) query.set('cursor', params.cursor);

  const queryString = query.toString();
  const endpoint = `/api/v2/notifications/grouped${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getNotification(token, id) {
  return request(`/api/v2/notifications/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getNotificationUnreadCount(token) {
  // Check cache first
  const key = cacheKey(token, 'notif-unread');
  const cached = cache.get(key);
  if (cached !== undefined) {
    return cached;
  }

  const result = await request('/api/v2/notifications/counts', {
    headers: { Authorization: `Bearer ${token}` }
  });

  cache.set(key, result, CACHE_TTL.COUNTS);
  return result;
}

async function markNotificationRead(token, id) {
  const result = await request(`/api/v2/notifications/${encodeURIComponent(id)}/read`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });

  // Invalidate notification unread count cache
  cache.delete(cacheKey(token, 'notif-unread'));

  return result;
}

async function markAllNotificationsRead(token) {
  const result = await request('/api/v2/notifications/read-all', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });

  // Invalidate notification unread count cache
  cache.delete(cacheKey(token, 'notif-unread'));

  return result;
}

async function markNotificationGroupRead(token, groupKey) {
  const result = await request('/api/v2/notifications/group/read', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ group_key: groupKey })
  });

  cache.delete(cacheKey(token, 'notif-unread'));
  return result;
}

async function deleteAllNotifications(token) {
  const result = await request('/api/v2/notifications', {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });

  cache.delete(cacheKey(token, 'notif-unread'));
  return result;
}

async function deleteNotification(token, id) {
  const result = await request(`/api/v2/notifications/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });

  // Invalidate notification unread count cache (deleting unread notification changes count)
  cache.delete(cacheKey(token, 'notif-unread'));

  return result;
}

// Groups
async function getGroups(token, params = {}) {
  const query = new URLSearchParams();
  const perPage = params.per_page || params.limit;
  const search = params.q || params.search;
  if (params.member) query.set('member', params.member);
  if (perPage) query.set('per_page', perPage);
  if (params.cursor) query.set('cursor', params.cursor);
  if (search) query.set('q', search);
  if (params.type) query.set('type', params.type);
  if (params.type_id) query.set('type_id', params.type_id);
  if (params.visibility) query.set('visibility', params.visibility);
  if (params.user_id) query.set('user_id', params.user_id);

  const queryString = query.toString();
  const endpoint = `/api/v2/groups${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getMyGroups(token, params = {}) {
  return getGroups(token, {
    ...params,
    member: 'me',
    per_page: params.per_page || params.limit || 100
  });
}

async function getGroup(token, id) {
  return request(`/api/v2/groups/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function createGroup(token, data) {
  return request('/api/v2/groups', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function updateGroup(token, id, data) {
  return request(`/api/v2/groups/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function deleteGroup(token, id) {
  return request(`/api/v2/groups/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getGroupMembers(token, groupId, params = {}) {
  const query = new URLSearchParams();
  const perPage = params.per_page || params.limit;
  if (perPage) query.set('per_page', perPage);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.role) query.set('role', params.role);
  if (params.q) query.set('q', params.q);

  const queryString = query.toString();
  const endpoint = `/api/v2/groups/${encodeURIComponent(groupId)}/members${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function joinGroup(token, groupId) {
  return request(`/api/v2/groups/${encodeURIComponent(groupId)}/join`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function leaveGroup(token, groupId) {
  return request(`/api/v2/groups/${encodeURIComponent(groupId)}/membership`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function removeGroupMember(token, groupId, memberId) {
  return request(`/api/v2/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function updateGroupMemberRole(token, groupId, memberId, role) {
  return request(`/api/v2/groups/${encodeURIComponent(groupId)}/members/${encodeURIComponent(memberId)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ role })
  });
}

// Events
async function getEvents(token, params = {}) {
  const query = new URLSearchParams();
  const perPage = params.per_page || params.limit;
  if (perPage) query.set('per_page', perPage);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.group_id) query.set('group_id', params.group_id);
  if (params.user_id) query.set('user_id', params.user_id);
  if (params.category_id) query.set('category_id', params.category_id);
  if (params.category) query.set('category', params.category);
  if (params.near_lat !== undefined && params.near_lat !== null) query.set('near_lat', params.near_lat);
  if (params.near_lng !== undefined && params.near_lng !== null) query.set('near_lng', params.near_lng);
  if (params.radius_km) query.set('radius_km', params.radius_km);
  if (params.step_free && params.step_free !== 'any') query.set('step_free', params.step_free);
  // scope=mine: only events the signed-in member organises or has RSVP'd
  // "going" to. Any other value is never sent.
  if (params.scope === 'mine') query.set('scope', 'mine');
  if (params.when) {
    query.set('when', params.when);
  } else if (params.upcoming_only === false) {
    query.set('when', 'all');
  } else if (params.upcoming_only === true) {
    query.set('when', 'upcoming');
  }
  const search = params.q || params.search;
  if (search) query.set('q', search);

  const queryString = query.toString();
  const endpoint = `/api/v2/events${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function getMyEvents(token) {
  return getEvents(token, { when: 'upcoming', per_page: 3 });
}

async function getEvent(token, id) {
  return request(`/api/v2/events/${encodeURIComponent(id)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

// The organiser's permission set for one event, read from the CANONICAL events
// contract (v2). It is deliberately a separate call rather than a header on
// getEvent(), because v2 is not a superset of v1 for this page: measured on the
// same event, opting the detail read into v2 loses 43 keys, 21 of which this app
// reads — including all ten venue accessibility fields (step-free access,
// hearing loop, quiet space, accessible toilet, parking, seating, transit,
// assistance contact, notes) — and changes `location` from a string to an object.
// Losing accessibility information on the accessible frontend to gain a publish
// button is not a trade worth making, so we take the one extra read until this
// app is migrated to v2 properly.
async function getEventPermissions(token, id) {
  if (!token) return {};
  const result = await request(`/api/v2/events/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Events-Contract': '2' }
  });
  const data = result?.data ?? result;
  const permissions = data?.permissions;
  return permissions && typeof permissions === 'object' && !Array.isArray(permissions)
    ? { permissions, canEdit: data.can_edit === true }
    : {};
}

// What's On — the LOGGED-OUT event advertising pages. Deliberately
// unauthenticated: /v2/public/events serves the PublicEventProjection
// allowlist, which is a narrower field set than /v2/events. Never send a
// bearer token here, or the page silently starts reading the member contract
// and can show a field the public projection withholds.
async function getPublicEvents(params = {}) {
  const query = new URLSearchParams();
  query.set('per_page', String(params.per_page || 20));
  if (params.when) query.set('when', params.when);
  const search = params.q || params.search;
  if (search) query.set('q', search);
  if (params.cursor) query.set('cursor', params.cursor);

  return request(`/api/v2/public/events?${query.toString()}`);
}

async function getPublicEvent(id) {
  return request(`/api/v2/public/events/${encodeURIComponent(id)}`);
}

// Co-decide support actions. A supporter PREPARES something; nothing happens
// until the supported member answers here, from the emailed single-use link, or
// in the React app. Declining never requires a reason.
async function getSupportActions(token, role = 'supported') {
  return request(`/api/v2/users/me/support-actions?role=${encodeURIComponent(role)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function confirmSupportAction(token, id) {
  return request(`/api/v2/users/me/support-actions/${encodeURIComponent(id)}/confirm`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function declineSupportAction(token, id, reason) {
  const body = {};
  if (typeof reason === 'string' && reason.trim() !== '') body.reason = reason.trim();

  return request(`/api/v2/users/me/support-actions/${encodeURIComponent(id)}/decline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  });
}

/** The SUPPORTER withdraws their own unanswered preparation. */
async function cancelSupportAction(token, id) {
  return request(`/api/v2/users/me/support-actions/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Linked accounts — the read-only activity summary, and the two ends of the
// message-access consent loop.
async function getChildAccounts(token) {
  return request('/api/v2/users/me/sub-accounts', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getChildActivity(token, childUserId) {
  return request(`/api/v2/users/me/sub-accounts/${encodeURIComponent(childUserId)}/activity`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * The supporter ASKS to view a supported member's messages.
 *
 * 🔴 This grants NOTHING. The backend intercepts the messages tier into a
 * pending consent action, and only the supported member's own yes activates it.
 * Never describe this as enabling access, and never route it through the dead
 * `can_view_messages` boolean — the tier is the only path.
 */
async function requestMessageAccess(token, relationshipId) {
  return request(`/api/v2/users/me/sub-accounts/${encodeURIComponent(relationshipId)}/permissions`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ tiers: { messages: 'assist' } })
  });
}

/**
 * The supported MEMBER withdraws a supporter's message access — one press,
 * effective immediately, no reason asked. Re-enabling always needs fresh
 * consent, which is why there is no undo.
 */
async function withdrawMessageAccess(token, relationshipId) {
  return request(`/api/v2/users/me/parent-accounts/${encodeURIComponent(relationshipId)}/message-access/withdraw`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Supporter "prepare an action" (React SupportPrepareModal). The tier the
// supporter holds decides the endpoint: co_decide PREPARES (nothing happens
// until the supported member approves), represent acts through the proxy
// endpoints straight away. Laravel re-checks the tier on every call.

/** The SUPPORTED member's balance — never the supporter's own. */
async function getSupportedMemberWallet(token, childUserId) {
  return request(`/api/v2/users/me/sub-accounts/${encodeURIComponent(childUserId)}/wallet`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/** co_decide: store the action for the supported member to approve. */
async function prepareSupportAction(token, supportedUserId, actionType, payload) {
  return request('/api/v2/users/me/support-actions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      supported_user_id: supportedUserId,
      action_type: actionType,
      payload
    })
  });
}

/** represent: move the supported member's credits now (carries idempotency_key). */
async function transferForSupportedMember(token, childUserId, body) {
  return request(`/api/v2/users/me/sub-accounts/${encodeURIComponent(childUserId)}/transfer`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  });
}

/** represent: post a listing that belongs to the supported member. */
async function createListingForSupportedMember(token, childUserId, body) {
  return request(`/api/v2/users/me/sub-accounts/${encodeURIComponent(childUserId)}/listings`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(body)
  });
}

/** represent: the photo for a listing just posted on the member's behalf. */
async function uploadSupportedMemberListingImage(token, childUserId, listingId, file) {
  const form = new globalThis.FormData();
  if (file && file.buffer) {
    const blob = new globalThis.Blob([file.buffer], { type: file.contentType || 'application/octet-stream' });
    form.append('image', blob, file.filename || 'listing-image');
  }
  // The photo's description for screen-reader users (listings.image_alt). Sent only
  // when the form offered the box; blank clears it, absent leaves it alone.
  if (file && typeof file.altText === 'string') {
    form.append('image_alt', file.altText.trim().slice(0, 255));
  }
  return request(
    `/api/v2/users/me/sub-accounts/${encodeURIComponent(childUserId)}/listings/${encodeURIComponent(listingId)}/image`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form
    }
  );
}

// Instant personal-data download (React DataExportPage). POST, bearer in a
// header, the archive bytes returned to web-uk so the token never reaches a URL.
async function downloadMemberDataExport(token, format, idempotencyKey) {
  return downloadRequest('/api/v2/me/data-export', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, application/zip, application/octet-stream',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
    },
    body: JSON.stringify({ format })
  });
}

async function getMemberDataExportHistory(token) {
  return request('/api/v2/me/data-export/history', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * A supporter's read-only view of a supported member's conversations.
 *
 * 🔴 The stated purpose travels in the `X-Message-View-Purpose` HEADER, never in
 * the query string. It is free text that can quote a safeguarding concern about
 * a named person, and a URL is written to access logs, browser history and
 * shared screenshots. The Blade frontend refuses to put it in a URL for exactly
 * this reason; the API gained the header so an HTTP client could do the same.
 *
 * The service writes an immutable audit row containing the purpose BEFORE any
 * data is returned, so an absent or blank purpose yields no data at all.
 */
/**
 * RFC 8187-encode a header value that may contain non-ASCII text.
 *
 * 🔴 HTTP header values are BYTES. `fetch()` throws "Cannot convert argument to
 * a ByteString" for any code point above 255, and the message-view purpose is
 * translated copy - English alone has a curly apostrophe in "Checking they're
 * okay", and the reason is joined to the supporter's detail with an em dash. The
 * request therefore never left this process; the route's catch turned that into
 * a generic refusal, and the member was told their permission "may have been
 * withdrawn" while the viewer was simply unable to run.
 *
 * Laravel accepts both forms (SubAccountController::decodeHeaderValue), so this
 * is safe to send unconditionally rather than only when non-ASCII is present -
 * conditional encoding would mean the ASCII path was the only one ever
 * exercised, which is how this survived in the first place.
 */
function encodeHeaderValue(value) {
  return `UTF-8''${encodeURIComponent(String(value ?? ''))}`;
}

async function getSupportedConversations(token, childUserId, purpose, params = {}) {
  const query = new URLSearchParams();
  if (params.cursor) query.set('cursor', params.cursor);
  query.set('limit', String(params.limit || 20));

  return request(`/api/v2/users/me/sub-accounts/${encodeURIComponent(childUserId)}/messages?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}`, 'X-Message-View-Purpose': encodeHeaderValue(purpose) }
  });
}

async function getSupportedThread(token, childUserId, partnerUserId, purpose, params = {}) {
  const query = new URLSearchParams();
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.direction) query.set('direction', params.direction);

  const suffix = query.toString() === '' ? '' : `?${query.toString()}`;
  return request(
    `/api/v2/users/me/sub-accounts/${encodeURIComponent(childUserId)}/messages/${encodeURIComponent(partnerUserId)}${suffix}`,
    { headers: { Authorization: `Bearer ${token}`, 'X-Message-View-Purpose': encodeHeaderValue(purpose) } }
  );
}

// Guardian arrangements, member side.
//
// 🔴 An arrangement is a RECORD, not a capability. Listing one grants nothing —
// what a guardian may actually do is a separate, consent-gated tier set by the
// supported member alone. Never present these two as one thing.
//
// Blade drives all three ward answers through one service entry point; the HTTP
// contract splits them into three endpoints, so the caller maps the single form
// action onto the right one. The form stays a single no-JavaScript POST.
// ---------------------------------------------------------------------------
// Caring Community — caregiver links
// ---------------------------------------------------------------------------
//
// 🔴 A caregiver link is CONSENT-GATED AUTHORITY, not a directory entry, and
// this frontend must never invent any part of that workflow. Every function
// below is a thin call onto the Laravel endpoints the React frontend already
// uses, so both frontends read and write the SAME records and one lifecycle.
//
// The lifecycle has three gates and all three live in Laravel:
//   1. creation is always `pending` — nothing here may ask for `active`;
//   2. the CARE RECIPIENT must confirm before staff may approve;
//   3. staff approval additionally needs recorded consent evidence and an
//      explicit attestation.
// Only an `active` link unlocks schedules, cover care and on-behalf requests.

async function getMyCaregiverLinks(token) {
  return request('/api/v2/caring-community/caregiver/links', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/** Requests where the SIGNED-IN member is the person being cared for. */
async function getIncomingCaregiverLinks(token) {
  return request('/api/v2/caring-community/caregiver/incoming-links', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * Propose a caregiver relationship. The response is 202 and the record is
 * `pending`; there is deliberately no way to ask for anything else.
 */
async function createCaregiverLink(token, payload) {
  return request('/api/v2/caring-community/caregiver/links', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      cared_for_id: payload.caredForId,
      relationship_type: payload.relationshipType,
      start_date: payload.startDate,
      notes: payload.notes || undefined
    })
  });
}

/** The care recipient's own decision. Confirming does NOT grant authority. */
async function confirmIncomingCaregiverLink(token, linkId) {
  return request(`/api/v2/caring-community/caregiver/incoming-links/${encodeURIComponent(linkId)}/confirm`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({})
  });
}

async function rejectIncomingCaregiverLink(token, linkId, reason) {
  return request(`/api/v2/caring-community/caregiver/incoming-links/${encodeURIComponent(linkId)}/reject`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason: reason || '' })
  });
}

/** Staff review queue, tenant-scoped by Laravel. */
async function getCaregiverLinksForReview(token, status = 'pending') {
  return request(`/api/v2/admin/caring-community/caregiver-links?status=${encodeURIComponent(status)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * 🔴 `consent_verified` is sent as the staff member's explicit attestation and
 * is never defaulted to true here. Laravel refuses the approval without it, and
 * refuses again if the care recipient has not confirmed — this frontend relies
 * on those refusals rather than reimplementing them.
 */
async function approveCaregiverLink(token, linkId, evidence) {
  return request(`/api/v2/admin/caring-community/caregiver-links/${encodeURIComponent(linkId)}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ consent_verified: true, consent_evidence: evidence })
  });
}

async function rejectCaregiverLink(token, linkId, reason) {
  return request(`/api/v2/admin/caring-community/caregiver-links/${encodeURIComponent(linkId)}/reject`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason })
  });
}

/** Only an ACTIVE link may raise one of these; Laravel enforces that. */
async function createCaregiverRequestOnBehalf(token, payload) {
  return request('/api/v2/caring-community/caregiver/request-on-behalf', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      cared_for_id: payload.caredForId,
      title: payload.title,
      description: payload.description || undefined,
      when_needed: payload.whenNeeded || undefined,
      contact_preference: payload.contactPreference || undefined
    })
  });
}

/**
 * One-step move from "vetted members only" to "coordinator introductions".
 * No body: the API decides from what the member already holds, and answers 409
 * (NOT_HELD / UNAVAILABLE) when the switch does not apply.
 */
async function switchToCoordinatorIntroductions(token) {
  return request('/api/v2/safeguarding/switch-to-coordinator-introductions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getMyGuardians(token) {
  return request('/api/v2/safeguarding/my-guardians', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getMyWards(token) {
  return request('/api/v2/safeguarding/my-wards', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * The ward's own answer. `reason` is accepted and never required — compelling
 * somebody to justify refusing a safeguarding arrangement is pressure to consent.
 *
 * 🔴 Each endpoint gets its own helper with a LITERAL path. An earlier version
 * looked the path up in an object keyed by the action, which reads fine but is
 * invisible to `scripts/generate-api-consumer-ledger.js`: it resolves the first
 * `request()` argument statically, so all three collapsed into one contract row
 * with the path `/{param}` and no matching Laravel route. Three literals mean
 * three honest rows in the ledger.
 */
function guardianResponseBody(assignmentId, reason) {
  const body = { assignment_id: assignmentId };
  if (typeof reason === 'string' && reason.trim() !== '') {
    body.reason = reason.trim();
  }
  return body;
}

async function consentToGuardian(token, assignmentId, reason) {
  return request('/api/v2/safeguarding/consent-to-guardian', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(guardianResponseBody(assignmentId, reason))
  });
}

async function declineGuardian(token, assignmentId, reason) {
  return request('/api/v2/safeguarding/decline-guardian', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(guardianResponseBody(assignmentId, reason))
  });
}

async function withdrawGuardianConsent(token, assignmentId, reason) {
  return request('/api/v2/safeguarding/withdraw-guardian-consent', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(guardianResponseBody(assignmentId, reason))
  });
}

/**
 * Blade drives all three answers through one service entry point, and the page
 * is a single no-JavaScript POST, so the dispatcher stays. It maps the form's
 * action onto the right endpoint helper.
 */
async function respondToGuardian(token, action, assignmentId, reason) {
  const handler = {
    consented: consentToGuardian,
    declined: declineGuardian,
    withdrawn: withdrawGuardianConsent
  }[action];

  if (!handler) {
    throw new Error(`Unsupported guardian action: ${action}`);
  }

  return handler(token, assignmentId, reason);
}

/** One capability per call, matching the page's one-select-one-button form. */
async function updateGuardianPermissions(token, assignmentId, capability, tier) {
  return request('/api/v2/safeguarding/guardian-permissions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ assignment_id: assignmentId, tiers: { [capability]: tier } })
  });
}

// Partner venues. The Blade pages call PartnerVenueService /
// PartnerVenueVisitService directly; these are the same operations over their
// HTTP contract, so no engagement, money or authorization logic is reimplemented
// here — the API owns all of it.
async function getPartnerVenues(token) {
  return request('/api/v2/partner-venues', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getVenuePass(token) {
  return request('/api/v2/partner-venues/pass', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function rotateVenuePass(token) {
  return request('/api/v2/partner-venues/pass/rotate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getMyVenueVisits(token) {
  return request('/api/v2/partner-venues/my-visits', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * Record a visit from a scanned member pass. POST-only by design: member
 * details are revealed only after an authorised staff account confirms the
 * scan, so there is deliberately no GET preview to prefetch.
 */
async function recordVenueVisit(token, passToken, venueId) {
  return request(`/api/v2/partner-venues/visits/verify/${encodeURIComponent(passToken)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(venueId === null || venueId === undefined ? {} : { venue_id: venueId })
  });
}

async function createEvent(token, data) {
  return request('/api/v2/events', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function updateEvent(token, id, data) {
  return request(`/api/v2/events/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function cancelEvent(token, id, data = {}) {
  const idempotencyKey = data.idempotency_key || data.idempotencyKey;
  return request(`/api/v2/events/${encodeURIComponent(id)}/cancel`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
    },
    body: JSON.stringify(data)
  });
}

async function deleteEvent(token, id, data = {}) {
  const idempotencyKey = data.idempotency_key || data.idempotencyKey;
  return request(`/api/v2/events/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
    },
    body: JSON.stringify({
      reason: data.reason,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {})
    })
  });
}

async function getEventRsvps(token, eventId, options = 'all') {
  const parameters = options && typeof options === 'object'
    ? options
    : { status: options };
  const query = new URLSearchParams();
  if (parameters.status) query.set('status', parameters.status);
  query.set('per_page', parameters.perPage || parameters.per_page || 20);
  if (parameters.cursor) query.set('cursor', parameters.cursor);
  return request(`/api/v2/events/${encodeURIComponent(eventId)}/attendees?${query.toString()}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {}
  });
}

async function rsvpToEvent(token, eventId, status) {
  return request(`/api/v2/events/${encodeURIComponent(eventId)}/rsvp`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ status })
  });
}

async function removeEventRsvp(token, eventId) {
  return request(`/api/v2/events/${encodeURIComponent(eventId)}/rsvp`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Feed
async function getFeedPosts(token, params = {}) {
  const query = new URLSearchParams();
  if (params.per_page) query.set('per_page', params.per_page);
  if (params.type) query.set('type', params.type);
  if (params.mode) query.set('mode', params.mode);
  if (params.subtype) query.set('subtype', params.subtype);
  if (params.cursor) query.set('cursor', params.cursor);
  if (params.group_id) query.set('group_id', params.group_id);
  if (params.user_id) query.set('user_id', params.user_id);
  if (params.personalised !== undefined) query.set('personalised', params.personalised ? 'true' : 'false');
  if (params.tz) query.set('tz', params.tz);

  const queryString = query.toString();
  const endpoint = `/api/v2/feed${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getFeedPostV2(token = '', id) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request(`/api/v2/feed/posts/${encodeURIComponent(id)}`, { headers });
}

// Statistics for a post's author (GET /api/v2/feed/posts/{id}/analytics; the API
// answers 403 to anyone else). React PostAnalyticsModal reads the same endpoint.
async function getFeedPostAnalytics(token, id) {
  return request(`/api/v2/feed/posts/${encodeURIComponent(id)}/analytics`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getFeedItemV2(token = '', type, id) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request(`/api/v2/feed/items/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, { headers });
}

async function getFeedHashtags(token = '', params = {}) {
  const query = new URLSearchParams();
  const searchQuery = params.q !== undefined && params.q !== null ? String(params.q).trim() : '';

  if (searchQuery) query.set('q', searchQuery);
  if (params.limit) query.set('limit', params.limit);
  if (!searchQuery && params.days) query.set('days', params.days);

  const queryString = query.toString();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};

  if (searchQuery) {
    return request(`/api/v2/feed/hashtags/search${queryString ? `?${queryString}` : ''}`, { headers });
  }
  return request(`/api/v2/feed/hashtags/trending${queryString ? `?${queryString}` : ''}`, { headers });
}

async function getFeedHashtagPosts(token = '', tag, params = {}) {
  const query = new URLSearchParams();
  if (params.limit) query.set('limit', params.limit);
  if (params.cursor) query.set('cursor', params.cursor);

  const queryString = query.toString();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};

  return request(`/api/v2/feed/hashtags/${encodeURIComponent(tag)}${queryString ? `?${queryString}` : ''}`, { headers });
}

async function createFeedPostV2(token, data) {
  const file = data.file || data.image;
  if (file && file.buffer) {
    const form = new globalThis.FormData();
    for (const [key, value] of Object.entries(data)) {
      if (['file', 'image', 'image_alt'].includes(key) || value === undefined || value === null) continue;
      form.append(key, String(value));
    }
    const blob = new globalThis.Blob([file.buffer], {
      type: file.contentType || 'application/octet-stream'
    });
    form.append('media[]', blob, file.filename || 'feed-image');
    form.append('alt_texts[]', String(data.image_alt || ''));

    return request('/api/v2/feed/posts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form
    });
  }

  return request('/api/v2/feed/posts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

/**
 * A feed post with several images, each with its own alt text (React PostTab:
 * `media[]` + `alt_texts[]`, up to 10 — PostMediaService::MAX_MEDIA_PER_POST).
 * `data.files` is a list of { buffer, filename, contentType, altText }; every other
 * scalar key (content, visibility, group_id, publish_status, scheduled_at) is sent
 * as a form field.
 */
async function createFeedPostWithMedia(token, data) {
  const form = new globalThis.FormData();
  for (const [key, value] of Object.entries(data || {})) {
    if (key === 'files' || value === undefined || value === null) continue;
    form.append(key, String(value));
  }
  for (const file of Array.isArray(data?.files) ? data.files : []) {
    if (!file || !file.buffer) continue;
    const blob = new globalThis.Blob([file.buffer], {
      type: file.contentType || 'application/octet-stream'
    });
    form.append('media[]', blob, file.filename || 'feed-image');
    form.append('alt_texts[]', String(file.altText || ''));
  }

  return request('/api/v2/feed/posts', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

/**
 * Members to @mention, by name or username (GET /api/v2/mentions/search — React
 * MentionInput). The API returns each match's username, which is what the server
 * reads back out of "@username" in a post or comment.
 */
async function searchMentionUsers(token, query, limit = 20) {
  const params = new URLSearchParams({ q: String(query || ''), limit: String(limit) });
  return request(`/api/v2/mentions/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

/**
 * A feed poll, optionally inside a group (POST /api/v2/feed/polls — React PollTab).
 * Unlike POST /api/v2/polls this keeps `group_id`, so a group poll lands in the
 * group feed (F-069).
 */
async function createFeedPoll(token, data) {
  return request('/api/v2/feed/polls', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function updateFeedPostV2(token, id, data) {
  return request(`/api/v2/feed/posts/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function deleteFeedPostV2(token, id) {
  return request(`/api/v2/feed/posts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function toggleFeedLike(token, data) {
  return request('/api/v2/feed/like', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function markFeedItemNotInterested(token, id, data = {}) {
  return request(`/api/v2/feed/posts/${encodeURIComponent(id)}/not-interested`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function hideFeedItem(token, id, data = {}) {
  return request(`/api/v2/feed/posts/${encodeURIComponent(id)}/hide`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function reportFeedItem(token, type, id, data = {}) {
  return request(`/api/v2/feed/items/${encodeURIComponent(type)}/${encodeURIComponent(id)}/report`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function muteFeedUser(token, id) {
  return request(`/api/v2/feed/users/${encodeURIComponent(id)}/mute`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function shareFeedItem(token, data) {
  return request('/api/v2/shares', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function voteFeedPoll(token, id, data) {
  return request(`/api/v2/feed/polls/${encodeURIComponent(id)}/vote`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

// Reports
async function submitReport(token, data) {
  return request('/api/reports', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

// Without screenshots this stays the plain JSON request it has always been.
// With them it becomes multipart: every text field as a string (objects such as
// `diagnostics` JSON-encoded, as Laravel expects in multipart) and each image as
// `screenshots[0..2]`. `request()` leaves the Content-Type unset for FormData so
// fetch supplies the multipart boundary.
async function submitSupportReport(token, data, screenshots = []) {
  const files = Array.isArray(screenshots)
    ? screenshots.filter(file => file && file.buffer)
    : [];

  if (files.length === 0) {
    return request('/api/v2/support/reports', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(data)
    });
  }

  const form = new globalThis.FormData();
  for (const [key, value] of Object.entries(data || {})) {
    if (value === undefined || value === null) continue;
    form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
  }
  files.forEach((file, index) => {
    const blob = new globalThis.Blob([file.buffer], {
      type: file.contentType || 'application/octet-stream'
    });
    form.append(`screenshots[${index}]`, blob, file.filename || `screenshot-${index + 1}`);
  });

  return request('/api/v2/support/reports', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form
  });
}

async function getMyReports(token, params = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set('page', params.page);
  if (params.limit) query.set('limit', params.limit);
  if (params.status) query.set('status', params.status);

  const queryString = query.toString();
  const endpoint = `/api/reports/my${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Gamification
async function getGamificationProfile(token, userId = null) {
  const query = userId !== null && userId !== undefined
    ? `?user_id=${encodeURIComponent(userId)}`
    : '';
  return request(`/api/v2/gamification/profile${query}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getSocialLikers(token, data) {
  return request('/api/social/likers', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function getGamificationProfileByUserId(token, userId) {
  return getGamificationProfile(token, userId);
}

async function getAllBadges(token, params = {}) {
  const query = new URLSearchParams();
  if (params.user_id !== undefined && params.user_id !== null) query.set('user_id', params.user_id);
  if (params.type) query.set('type', params.type);
  if (params.showcased !== undefined) query.set('showcased', params.showcased ? 'true' : 'false');
  const suffix = query.toString() ? `?${query.toString()}` : '';

  return request(`/api/v2/gamification/badges${suffix}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getMyBadges(token) {
  return getAllBadges(token);
}

async function getLeaderboard(token, params = {}) {
  const query = new URLSearchParams();
  if (params.period) query.set('period', params.period);
  if (params.page) query.set('page', params.page);
  if (params.limit) query.set('limit', params.limit);

  const queryString = query.toString();
  const endpoint = `/api/gamification/leaderboard${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getXpHistory(token, params = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set('page', params.page);
  if (params.limit) query.set('limit', params.limit);

  const queryString = query.toString();
  const endpoint = `/api/gamification/xp-history${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

function gamificationEndpoint(pathValue) {
  const path = String(pathValue || '').trim();
  if (path.startsWith('/achievements/')) {
    return `/api${path}`;
  }
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `/api/v2/gamification${normalized}`;
}

async function callGamificationApi(token, method = 'GET', pathValue = '', body = null) {
  return request(gamificationEndpoint(pathValue), {
    method,
    headers: { Authorization: `Bearer ${token}` },
    ...(body === null ? {} : { body: JSON.stringify(body) })
  });
}

async function claimDailyReward(token) {
  return request('/api/v2/gamification/daily-reward', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function claimGamificationChallenge(token, id) {
  return request(`/api/v2/gamification/challenges/${encodeURIComponent(id)}/claim`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// The purchase endpoint requires an 8–191 character operation key (422 without
// one) so a retried request replays the original purchase instead of spending
// XP twice. Sent as both header and field, like the other keyed writes above.
async function purchaseGamificationShopItem(token, itemId, idempotencyKey) {
  return request('/api/v2/gamification/shop/purchase', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {})
    },
    body: JSON.stringify({
      item_id: itemId,
      ...(idempotencyKey ? { idempotency_key: idempotencyKey } : {})
    })
  });
}

async function updateGamificationShowcase(token, badgeKeys) {
  return request('/api/v2/gamification/showcase', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ badge_keys: badgeKeys })
  });
}

// Search
async function searchSuggestions(token, query, limit = 5) {
  const params = new URLSearchParams();
  params.set('q', query);
  if (limit) params.set('limit', limit);

  return request(`/api/v2/search/suggestions?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function searchV2(token, params = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value));
    }
  }

  return request(`/api/v2/search?${query.toString()}`, {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getSavedSearches(token) {
  return request('/api/v2/search/saved', {
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function saveSavedSearch(token, data) {
  return request('/api/v2/search/saved', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function deleteSavedSearch(token, id) {
  return request(`/api/v2/search/saved/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function runSavedSearch(token, id, data = {}) {
  return request(`/api/v2/search/saved/${encodeURIComponent(id)}/run`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function getMembers(token, query = '', page = 1, limit = 20) {
  if (query && typeof query === 'object') {
    return getMembersV2(token, query);
  }

  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (page) params.set('page', page);
  if (limit) params.set('limit', limit);

  const queryString = params.toString();
  return request(`/api/v2/users${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getMembersV2(token, params = {}) {
  const query = new URLSearchParams();
  if (params.q) query.set('q', params.q);
  if (params.sort) query.set('sort', params.sort);
  if (params.order) query.set('order', params.order);
  if (params.limit) query.set('limit', params.limit);
  if (params.offset !== undefined && params.offset !== null) query.set('offset', params.offset);

  const queryString = query.toString();
  return request(`/api/v2/users${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function getMembersNearby(token, params = {}) {
  const query = new URLSearchParams();
  if (params.lat !== undefined && params.lat !== null) query.set('lat', params.lat);
  if (params.lon !== undefined && params.lon !== null) query.set('lon', params.lon);
  if (params.radius_km) query.set('radius_km', params.radius_km);
  if (params.q) query.set('q', params.q);
  if (params.limit) query.set('limit', params.limit);
  if (params.offset !== undefined && params.offset !== null) query.set('offset', params.offset);

  const queryString = query.toString();
  return request(`/api/v2/members/nearby${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Reviews
async function getUserReviews(token, userId, _page = 1, limit = 20) {
  const params = new URLSearchParams();
  if (limit) params.set('per_page', limit);

  const queryString = params.toString();
  return request(`/api/v2/reviews/user/${encodeURIComponent(userId)}${queryString ? `?${queryString}` : ''}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function createUserReview(token, userId, data) {
  return request('/api/v2/reviews', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ receiver_id: userId, ...data })
  });
}

async function getReview(token, reviewId) {
  return request(`/api/v2/reviews/${encodeURIComponent(reviewId)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function deleteReview(token, reviewId) {
  return request(`/api/v2/reviews/${encodeURIComponent(reviewId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function callReviewApi(token, method, path = '', data = undefined) {
  const normalizedPath = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}` }
  };

  if (data !== undefined) {
    options.body = JSON.stringify(data);
  }

  return request(`/api/v2/reviews${normalizedPath}`, options);
}

async function createReview(token, data) {
  return request('/api/v2/reviews', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function createComment(token, data) {
  return request('/api/v2/comments', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function updateComment(token, id, data) {
  return request(`/api/v2/comments/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function deleteComment(token, id) {
  return request(`/api/v2/comments/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function toggleReaction(token, data) {
  return request('/api/v2/reactions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

// Helper to invalidate all cached data for a user (e.g., on logout)
function invalidateUserCache(token) {
  if (!token) return;
  const prefix = userCacheId(token);
  for (const key of cache.cache.keys()) {
    if (key.startsWith(prefix)) {
      cache.delete(key);
    }
  }
}

// ============================================================================
// Admin API - Requires admin role
// ============================================================================

async function adminGetDashboard(token) {
  return request('/api/admin/dashboard', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminGetUsers(token, params = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set('page', params.page);
  if (params.limit) query.set('limit', params.limit);
  if (params.role) query.set('role', params.role);
  if (params.status) query.set('status', params.status);
  if (params.search) query.set('search', params.search);

  const queryString = query.toString();
  const endpoint = `/api/admin/users${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminGetUser(token, id) {
  return request(`/api/admin/users/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminUpdateUser(token, id, data) {
  return request(`/api/admin/users/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function adminSuspendUser(token, id, reason = null) {
  return request(`/api/admin/users/${encodeURIComponent(id)}/suspend`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason })
  });
}

async function adminActivateUser(token, id) {
  return request(`/api/admin/users/${encodeURIComponent(id)}/activate`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminGetPendingListings(token, params = {}) {
  const query = new URLSearchParams();
  if (params.page) query.set('page', params.page);
  if (params.limit) query.set('limit', params.limit);

  const queryString = query.toString();
  const endpoint = `/api/admin/listings/pending${queryString ? `?${queryString}` : ''}`;

  return request(endpoint, {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminApproveListing(token, id) {
  return request(`/api/admin/listings/${encodeURIComponent(id)}/approve`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminRejectListing(token, id, reason) {
  return request(`/api/admin/listings/${encodeURIComponent(id)}/reject`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ reason })
  });
}

async function adminGetCategories(token) {
  return request('/api/admin/categories', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminCreateCategory(token, data) {
  return request('/api/admin/categories', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function adminUpdateCategory(token, id, data) {
  return request(`/api/admin/categories/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function adminDeleteCategory(token, id) {
  return request(`/api/admin/categories/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminGetConfig(token) {
  return request('/api/admin/config', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminUpdateConfig(token, config) {
  return request('/api/admin/config', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(config)
  });
}

async function adminGetRoles(token) {
  return request('/api/admin/roles', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function adminCreateRole(token, data) {
  return request('/api/admin/roles', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function adminUpdateRole(token, id, data) {
  return request(`/api/admin/roles/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function adminDeleteRole(token, id) {
  return request(`/api/admin/roles/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` }
  });
}

// Preferences
async function getPreferences(token) {
  return request('/api/preferences', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function updatePreferences(token, data) {
  return request('/api/preferences', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

async function getNotificationPreferences(token) {
  return request('/api/preferences/notifications', {
    headers: { Authorization: `Bearer ${token}` }
  });
}

async function updateNotificationPreference(token, data) {
  return request('/api/preferences/notifications', {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify(data)
  });
}

// ---------------------------------------------------------------------------
// React-parity pages added 26 Oct 2026. Each mirrors the endpoint the matching
// React page calls; Laravel stays the authority on every rule and refusal.
// ---------------------------------------------------------------------------

function bearer(token) {
  return { Authorization: `Bearer ${token}` };
}

// Supported decisions: the emailed single-use link. Both calls are public; the
// token in the path is the only authority, exactly as on React.
async function getSupportActionByEmailToken(emailToken) {
  return request(`/api/v2/support-actions/confirm/${encodeURIComponent(emailToken)}`);
}

async function confirmSupportActionByEmailToken(emailToken) {
  return request(`/api/v2/support-actions/confirm/${encodeURIComponent(emailToken)}`, { method: 'POST' });
}

// Regional points — the third currency (feature `caring_community`).
async function getRegionalPointsSummary(token) {
  return request('/api/v2/caring-community/regional-points/summary', { headers: bearer(token) });
}

async function getRegionalPointsHistory(token, limit = 50) {
  return request(`/api/v2/caring-community/regional-points/history?limit=${encodeURIComponent(limit)}`, { headers: bearer(token) });
}

async function transferRegionalPoints(token, data) {
  return request('/api/v2/caring-community/regional-points/transfer', {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify(data)
  });
}

// Municipality events calendar — public, feature `caring_community`.
async function getMunicipalityCalendar(code, from, to) {
  const query = new URLSearchParams({ from, to }).toString();
  return request(`/api/v2/municipality/${encodeURIComponent(code)}/events-calendar?${query}`);
}

// Self-serve ad campaigns (feature `local_advertising`).
async function getMyAdCampaigns(token) {
  return request('/api/v2/me/ad-campaigns', { headers: bearer(token) });
}

async function createMyAdCampaign(token, data) {
  return request('/api/v2/me/ad-campaigns', {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify(data)
  });
}

// Clubs (Verein) — invitations, dues and member import (feature `caring_community`).
async function getMyVereinInvitations(token) {
  return request('/api/v2/me/verein-invitations', { headers: bearer(token) });
}

async function respondToVereinInvitation(token, id, action) {
  return request(`/api/v2/me/verein-invitations/${encodeURIComponent(id)}/respond`, {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify({ action })
  });
}

async function getMyVereinDues(token) {
  return request('/api/v2/me/verein-dues', { headers: bearer(token) });
}

async function createVereinDuesCheckout(token, duesId, returnUrl) {
  return request(`/api/v2/me/verein-dues/${encodeURIComponent(duesId)}/checkout`, {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify({ return_url: returnUrl })
  });
}

async function getVereinDuesCheckoutStatus(token, duesId) {
  return request(`/api/v2/me/verein-dues/${encodeURIComponent(duesId)}/checkout-status`, { headers: bearer(token) });
}

async function getVereinDuesFeeConfig(token, organizationId) {
  return request(`/api/v2/vereine/${encodeURIComponent(organizationId)}/dues/fee-config`, { headers: bearer(token) });
}

async function setVereinDuesFeeConfig(token, organizationId, data) {
  return request(`/api/v2/vereine/${encodeURIComponent(organizationId)}/dues/fee-config`, {
    method: 'PUT',
    headers: bearer(token),
    body: JSON.stringify(data)
  });
}

async function listVereinDues(token, organizationId, params = {}) {
  const query = new URLSearchParams(params).toString();
  return request(`/api/v2/vereine/${encodeURIComponent(organizationId)}/dues${query ? `?${query}` : ''}`, { headers: bearer(token) });
}

async function listVereinOverdueDues(token, organizationId) {
  return request(`/api/v2/vereine/${encodeURIComponent(organizationId)}/dues/overdue`, { headers: bearer(token) });
}

async function generateVereinDues(token, organizationId, year) {
  return request(`/api/v2/vereine/${encodeURIComponent(organizationId)}/dues/generate`, {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify({ year })
  });
}

async function remindVereinDues(token, organizationId, duesId) {
  return request(`/api/v2/vereine/${encodeURIComponent(organizationId)}/dues/${encodeURIComponent(duesId)}/remind`, {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify({})
  });
}

async function waiveVereinDues(token, organizationId, duesId, reason) {
  return request(`/api/v2/vereine/${encodeURIComponent(organizationId)}/dues/${encodeURIComponent(duesId)}/waive`, {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify({ reason })
  });
}

async function previewVereinMemberImport(token, organizationId, csv) {
  return request(`/api/v2/caring-community/vereine/${encodeURIComponent(organizationId)}/members/import/preview`, {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify({ csv })
  });
}

async function importVereinMembers(token, organizationId, csv) {
  return request(`/api/v2/caring-community/vereine/${encodeURIComponent(organizationId)}/members/import`, {
    method: 'POST',
    headers: bearer(token),
    body: JSON.stringify({ csv })
  });
}

module.exports = {
  apiLoadState,
  getAlgorithmInfo,
  deleteListingImage,
  setupRequiredTwoFactor,
  ApiError,
  ApiOfflineError,
  // Exported for its own test: a header value that cannot be encoded
  // cannot be sent, and a mocked transport will never show that.
  encodeHeaderValue,
  // Cache
  invalidateUserCache,
  // Auth
  login,
  register,
  getRegistrationInfo,
  validateRegistrationInvite,
  refreshToken,
  logout,
  submitContact,
  checkVolunteerCertificate,
  getTenants,
  getTenantBootstrap,
  getCustomPage,
  getPlatformStats,
  forgotPassword,
  resetPassword,
  checkResetLink,
  resendVerification,
  verifyEmail,
  changePassword,
  validateToken,
  verify2fa,
  // Users
  getProfile,
  updateProfile,
  uploadProfileAvatar,
  getOnboardingStatus,
  getOnboardingConfig,
  getOnboardingCategories,
  getOnboardingSafeguardingOptions,
  saveOnboardingSafeguarding,
  completeOnboarding,
  getTwoFactorStatus,
  getUsers,
  searchUsers,
  getUser,
  getUserV2,
  getMemberVerificationBadges,
  getUserListings,
  getUserSkills,
  getUserAvailability,
  getUserActivityDashboard,
  getUserBlockStatus,
  // Listings
  getListings,
  getMyListings,
  getListing,
  getPublicListing,
  createListing,
  updateListing,
  deleteListing,
  getListingCategories,
  getPopularListingTags,
  setListingSkillTags,
  uploadListingImage,
  callListingApi,
  // Laravel volunteering
  getVolunteerOrganisations,
  getClubs,
  getVolunteeringOpportunities,
  getVolunteerOrganisation,
  getVolunteerOpportunity,
  getOrganisationOpportunities,
  getOrganisationReviews,
  getKnowledgeBaseArticles,
  getKnowledgeBaseArticle,
  submitKnowledgeBaseFeedback,
  downloadKnowledgeBaseAttachment,
  getHelpFaqs,
  getLegalDocument,
  getLegalVersions,
  getLegalVersion,
  compareLegalVersions,
  recordCookieConsent,
  recordSessionActivity,
  getLegalAcceptanceStatus,
  acceptAllLegalDocuments,
  callNewsletterApi,
  getMyVolunteerOrganisations,
  createVolunteerOrganisation,
  callVolunteeringApi,
  getDonationReceipt,
  createDonationCheckout,
  getDonationCheckoutStatus,
  getIdentityVerificationStatus,
  saveIdentityDateOfBirth,
  createIdentityFeeCheckout,
  startIdentityVerification,
  submitVolunteerExpenseWithReceipt,
  downloadOrgExpenseReceipt,
  callMarketplaceApi,
  callMerchantOnboardingApi,
  callCouponApi,
  uploadMarketplaceListingImages,
  uploadMarketplaceListingVideo,
  callCourseApi,
  getMyCourses,
  callGroupApi,
  uploadGroupImage,
  uploadGroupFile,
  downloadGroupFile,
  uploadGroupMedia,
  callGroupChatroomApi,
  callGroupChatroomMessageApi,
  callIdeationApi,
  callGroupExchangeApi,
  previewGroupExchange,
  callEventApi,
  callEventBroadcastApi,
  callAdminEventApi,
  callEventTemplateApi,
  downloadEventApi,
  downloadEventRegistrationSubmissions,
  getEventCategories,
  getVolunteeringCategories,
  uploadEventImage,
  setEventImageDescription,
  setGroupImageDescription,
  getGoals,
  getGoal,
  callGoalApi,
  callUgcTranslateApi,
  detectContentLanguages,
  callUserSettingsApi,
  requestAccountDeletion,
  callProfileApi,
  callWebAuthnApi,
  getOrganisationJobs,
  getJobs,
  getJob,
  callJobApi,
  uploadJobApplication,
  callAdminJobApi,
  callJobDownload,
  // Wallet
  getBalance,
  getTransactions,
  getTransaction,
  transferWalletCredits,
  donateCredits,
  callWalletApi,
  callWalletDownload,
  getBookmarks,
  saveSavedItem,
  toggleBookmark,
  checkSavedItem,
  unsaveSavedItem,
  getSavedCollections,
  getSavedCollectionItems,
  getUserPublicCollections,
  getUserAppreciations,
  getMyAppreciations,
  sendAppreciation,
  setAppreciationVisibility,
  deleteAppreciation,
  reactToAppreciation,
  getResources,
  getResourceCategories,
  getResourceCategoryTree,
  getSkillCategories,
  getSkillCategory,
  getSkillMembers,
  uploadResource,
  downloadResource,
  deleteResource,
  reorderResources,
  createSavedCollection,
  updateSavedCollection,
  deleteSavedCollection,
  deleteSavedItem,
  getBlogPosts,
  getBlogCategories,
  getBlogPost,
  getComments,
  getReactionSummary,
  getReactors,
  getPolls,
  getPoll,
  getPollCategories,
  getPollRankedResults,
  getPollExport,
  createPoll,
  updatePoll,
  closePoll,
  deletePoll,
  votePoll,
  rankPoll,
  callMatchesApi,
  dismissMatch,
  getExchangeConfig,
  getExchangeAttentionCount,
  checkExchangeForListing,
  getExchanges,
  getExchange,
  getExchangeRatings,
  performExchangeAction,
  createExchangeRequest,
  acceptExchange,
  declineExchange,
  startExchange,
  completeExchange,
  confirmExchange,
  cancelExchange,
  rateExchange,
  sendAiChat,
  getAiChatStarters,
  sendAiChatMessage,
  sendAiChatFeedback,
  getAiConversations,
  getAiConversation,
  createAiConversation,
  deleteAiConversation,
  getAiProviders,
  getAiLimits,
  getExplore,
  getExploreForYou,
  dismissExploreItem,
  getMemberPremiumTiers,
  getMemberPremiumMe,
  createMemberPremiumCheckout,
  createMemberPremiumPortal,
  cancelMemberPremium,
  // Messages
  callMessageApi,
  uploadVoiceMessage,
  uploadMessageAttachments,
  callConversationApi,
  callPodcastApi,
  uploadPodcastArtwork,
  uploadPodcastEpisode,
  updatePodcastEpisode,
  uploadPodcastEpisodeCover,
  callFederationApi,
  getConversations,
  getConversation,
  invalidateMessageUnreadCount,
  getUnreadCount,
  sendMessage,
  replyToConversation,
  startConversation,
  markConversationRead,
  // Connections
  getConnections,
  getPendingConnections,
  getConnectionsV2,
  getConnectionPendingCountsV2,
  getConnectionStatus,
  sendConnectionRequest,
  getMemberConnectionStatus,
  sendMemberConnectionRequest,
  acceptMemberConnection,
  declineMemberConnection,
  removeMemberConnection,
  blockMember,
  unblockMember,
  reportMember,
  endorseMemberSkill,
  removeMemberEndorsement,
  getMemberEndorsements,
  getFeedSidebar,
  getCommunityThisMonth,
  getTopEndorsedMembers,
  getConnectionSuggestions,
  acceptConnection,
  declineConnection,
  removeConnection,
  // Notifications
  getNotifications,
  getGroupedNotifications,
  getNotification,
  getNotificationUnreadCount,
  markNotificationRead,
  markAllNotificationsRead,
  markNotificationGroupRead,
  deleteAllNotifications,
  deleteNotification,
  // Groups
  getGroups,
  getMyGroups,
  getGroup,
  createGroup,
  updateGroup,
  deleteGroup,
  getGroupMembers,
  joinGroup,
  leaveGroup,
  removeGroupMember,
  updateGroupMemberRole,
  // Events
  getEvents,
  getMyEvents,
  getEvent,
  getEventPermissions,
  getPublicEvents,
  getPublicEvent,
  // Co-decide support actions
  getSupportActions,
  confirmSupportAction,
  declineSupportAction,
  cancelSupportAction,
  // Linked accounts — activity summary and message-access consent loop
  getChildAccounts,
  getChildActivity,
  requestMessageAccess,
  withdrawMessageAccess,
  // Supporter prepare-an-action and the instant data download
  getSupportedMemberWallet,
  prepareSupportAction,
  transferForSupportedMember,
  createListingForSupportedMember,
  uploadSupportedMemberListingImage,
  downloadMemberDataExport,
  getMemberDataExportHistory,
  getSupportedConversations,
  getSupportedThread,
  // Guardian arrangements
  // Caring Community — caregiver links
  getMyCaregiverLinks,
  getIncomingCaregiverLinks,
  createCaregiverLink,
  confirmIncomingCaregiverLink,
  rejectIncomingCaregiverLink,
  getCaregiverLinksForReview,
  approveCaregiverLink,
  rejectCaregiverLink,
  createCaregiverRequestOnBehalf,
  switchToCoordinatorIntroductions,
  getMyGuardians,
  getMyWards,
  respondToGuardian,
  consentToGuardian,
  declineGuardian,
  withdrawGuardianConsent,
  updateGuardianPermissions,
  // Partner venues
  getPartnerVenues,
  getVenuePass,
  rotateVenuePass,
  getMyVenueVisits,
  recordVenueVisit,
  createEvent,
  updateEvent,
  cancelEvent,
  deleteEvent,
  getEventRsvps,
  rsvpToEvent,
  removeEventRsvp,
  // Feed
  getFeedPosts,
  getFeedPostV2,
  getFeedPostAnalytics,
  getFeedItemV2,
  getFeedHashtags,
  getFeedHashtagPosts,
  createFeedPostV2,
  createFeedPostWithMedia,
  searchMentionUsers,
  createFeedPoll,
  updateFeedPostV2,
  deleteFeedPostV2,
  toggleFeedLike,
  getSocialLikers,
  markFeedItemNotInterested,
  hideFeedItem,
  reportFeedItem,
  muteFeedUser,
  shareFeedItem,
  voteFeedPoll,
  // Reports
  submitReport,
  submitSupportReport,
  getMyReports,
  // Gamification
  getGamificationProfile,
  getGamificationProfileByUserId,
  getAllBadges,
  getMyBadges,
  getLeaderboard,
  getXpHistory,
  callGamificationApi,
  claimDailyReward,
  claimGamificationChallenge,
  purchaseGamificationShopItem,
  updateGamificationShowcase,
  // Search
  searchSuggestions,
  searchV2,
  getSavedSearches,
  saveSavedSearch,
  deleteSavedSearch,
  runSavedSearch,
  getMembers,
  getMembersV2,
  getMembersNearby,
  // Reviews
  getUserReviews,
  createUserReview,
  getReview,
  deleteReview,
  callReviewApi,
  createReview,
  createComment,
  updateComment,
  deleteComment,
  toggleReaction,
  // Admin
  adminGetDashboard,
  adminGetUsers,
  adminGetUser,
  adminUpdateUser,
  adminSuspendUser,
  adminActivateUser,
  adminGetPendingListings,
  adminApproveListing,
  adminRejectListing,
  adminGetCategories,
  adminCreateCategory,
  adminUpdateCategory,
  adminDeleteCategory,
  adminGetConfig,
  adminUpdateConfig,
  adminGetRoles,
  adminCreateRole,
  adminUpdateRole,
  adminDeleteRole,
  // Preferences
  getPreferences,
  updatePreferences,
  getNotificationPreferences,
  updateNotificationPreference,
  // React-parity pages (26 Oct 2026)
  getSupportActionByEmailToken,
  confirmSupportActionByEmailToken,
  getRegionalPointsSummary,
  getRegionalPointsHistory,
  transferRegionalPoints,
  getMunicipalityCalendar,
  getMyAdCampaigns,
  createMyAdCampaign,
  getMyVereinInvitations,
  respondToVereinInvitation,
  getMyVereinDues,
  createVereinDuesCheckout,
  getVereinDuesCheckoutStatus,
  getVereinDuesFeeConfig,
  setVereinDuesFeeConfig,
  listVereinDues,
  listVereinOverdueDues,
  generateVereinDues,
  remindVereinDues,
  waiveVereinDues,
  previewVereinMemberImport,
  importVereinMembers,
  uploadMerchantOnboardingImage
};

// Blog categories for the list filter (GET /api/v2/blog/categories — a plain
// list in `data`, as React BlogPage reads it). Added after the export block so
// concurrent additions above do not collide.
async function getBlogCategories(token = '') {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  return request('/api/v2/blog/categories', { headers });
}

