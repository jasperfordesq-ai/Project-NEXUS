// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const express = require('express');
const { setupRequiredTwoFactor, login, register, getRegistrationInfo, getTenantBootstrap, logout, forgotPassword, resetPassword, checkResetLink, resendVerification, verify2fa, invalidateUserCache, ApiError, ApiOfflineError } = require('../lib/api');
const { setAuthCookies, clearAuthCookies } = require('../middleware/auth');
const { asyncRoute } = require('../lib/routeHelpers');
const { safeLoginReturnPath } = require('../lib/login-return');
const { homeCommunityAfterSignIn } = require('../lib/sign-in-community');
const { createTranslator } = require('../lib/localization');
const { isValidEmail } = require('../lib/inputValidator');
const { rememberTrustedDevice, trustedDeviceCookiesFrom } = require('../lib/trusted-device-cookies');
const {
  ACCOUNT_UNDER_MINIMUM_AGE_LOGIN_PATH,
  ACCOUNT_UNDER_MINIMUM_AGE_STATUS,
  isAccountUnderMinimumAgeError
} = require('../lib/account-age-refusal');

const router = express.Router();
const fallbackTranslator = createTranslator('en');

const LOGIN_SUCCESS_STATUS_KEYS = Object.freeze({
  'verification-resent': 'auth.verification_resent',
  'password-reset': 'auth.password_reset',
  'password-set': 'auth.password_set',
  'register-created': 'auth.register_created',
  'signed-out': 'auth.signed_out',
  'password-changed': 'profile_settings.password_changed',
  '2fa-disabled': 'security_2fa.disabled_success',
  'account-deletion-requested': 'delete_account.success',
  'passkey-removed': 'profile_settings.passkeys.removed'
});

const LOGIN_ERROR_STATUS_KEYS = Object.freeze({
  'auth-required': 'states.auth_required',
  'login-failed': 'auth.login_failed',
  'two-factor-required': 'auth.two_factor_required',
  'two-factor-expired': 'auth.two_factor_expired',
  'rate-limited': 'auth.rate_limited',
  // F-110: reuses the existing, already-translated generic "Too many attempts"
  // copy rather than adding an untranslated key.
  'verification-rate-limited': 'auth.reset_rate_limited',
  'email-not-verified': 'auth.email_not_verified',
  'pending-verification': 'auth.pending_verification',
  'account-suspended': 'auth.account_suspended',
  // Project NEXUS is for adults aged 18 and over. Used both for a refused
  // sign-in and for an existing session that Laravel now refuses.
  [ACCOUNT_UNDER_MINIMUM_AGE_STATUS]: 'auth.account_under_minimum_age'
});

const TWO_FACTOR_ERROR_STATUS_KEYS = Object.freeze({
  'two-factor-code-required': 'auth.two_factor_code_required',
  'two-factor-invalid': 'auth.two_factor_invalid',
  'two-factor-failed': 'auth.two_factor_failed'
});

const TWO_FACTOR_EXPIRED_CODES = new Set([
  'AUTH_2FA_EXPIRED',
  'AUTH_2FA_MAX_ATTEMPTS',
  'AUTH_2FA_TOKEN_EXPIRED'
]);

const REGISTER_ERROR_STATUS_KEYS = Object.freeze({
  'register-failed': 'auth.register_failed',
  'register-duplicate': 'auth.register_duplicate',
  'register-password-pwned': 'auth.register_password_pwned',
  'register-password-mismatch': 'auth.register_password_mismatch',
  'register-terms-required': 'auth.register_terms_required',
  'register-invite-required': 'auth.register_invite_required',
  'register-invite-invalid': 'auth.register_invite_invalid',
  'register-location-unverified': 'auth.register_location_unverified',
  'register-email-disposable': 'auth.register_email_disposable',
  'register-email-domain-invalid': 'auth.register_email_domain_invalid',
  'register-daily-limit': 'auth.register_daily_limit',
  'register-tenant-paused': 'auth.register_tenant_paused',
  'register-closed': 'auth.register_closed',
  'register-not-taking-members': 'auth.register_not_taking_members',
  'register-validation': 'auth.register_validation'
});

const REGISTRATION_ERROR_STATUS_BY_CODE = Object.freeze({
  VALIDATION_DUPLICATE: 'register-duplicate',
  PASSWORD_PWNED: 'register-password-pwned',
  PASSWORD_MISMATCH: 'register-password-mismatch',
  TERMS_REQUIRED: 'register-terms-required',
  INVITE_REQUIRED: 'register-invite-required',
  INVITE_INVALID: 'register-invite-invalid',
  LOCATION_NOT_VERIFIED: 'register-location-unverified',
  EMAIL_DISPOSABLE: 'register-email-disposable',
  EMAIL_DOMAIN_INVALID: 'register-email-domain-invalid',
  REGISTRATION_DAILY_LIMIT: 'register-daily-limit',
  REGISTRATION_TENANT_PAUSED: 'register-tenant-paused',
  REGISTRATION_CLOSED: 'register-closed',
  // The community is at its plan's member number: joining is closed for now.
  // Its own page: no form to resubmit, and not the general closed banner,
  // whose invitation hint is wrong here (invited people are refused too).
  COMMUNITY_NOT_TAKING_MEMBERS: 'register-not-taking-members',
  VALIDATION_ERROR: 'register-validation'
});

const REGISTRATION_ERROR_FIELD_BY_STATUS = Object.freeze({
  'register-duplicate': 'email',
  'register-email-disposable': 'email',
  'register-email-domain-invalid': 'email',
  'register-password-pwned': 'password',
  'register-password-mismatch': 'password',
  'register-terms-required': 'terms_accepted',
  'register-invite-required': 'invite_code',
  'register-invite-invalid': 'invite_code',
  'register-location-unverified': 'location',
  'register-closed': 'main-content',
  'register-not-taking-members': 'main-content'
});

const REGISTRATION_INPUT_FIELDS = new Set([
  'first_name',
  'last_name',
  'email',
  'phone',
  'location',
  'profile_type',
  'organization_name',
  'invite_code',
  'password',
  'password_confirmation',
  'terms_accepted',
  'tenant_slug'
]);

const RESET_ERROR_STATUS_KEYS = Object.freeze({
  'reset-token-missing': 'auth.reset_link_invalid_title',
  'reset-token-invalid': 'auth.reset_link_invalid_title',
  'reset-weak': 'auth.reset_weak',
  'reset-pwned': 'auth.reset_pwned',
  'reset-reused': 'auth.reset_reused',
  'reset-mismatch': 'auth.reset_mismatch',
  'reset-failed': 'auth.reset_failed',
  'reset-rate-limited': 'auth.reset_rate_limited'
});

function translate(req, key, replacements = {}) {
  const requestTranslator = typeof req.t === 'function' ? req.t : fallbackTranslator;
  return requestTranslator(key, replacements);
}

function statusMessage(req, status, statusKeys) {
  const key = statusKeys[String(status || '')];
  return key ? translate(req, key) : '';
}

function firstFlashValue(req, name) {
  if (typeof req.flash !== 'function') return '';
  const values = req.flash(name);
  return Array.isArray(values) ? values[0] || '' : '';
}

function setAuthStatus(req, status) {
  if (typeof req.flash === 'function') {
    req.flash('authStatus', status);
  }
}

function errorCode(error) {
  const data = error?.data;
  const firstError = Array.isArray(data?.errors) ? data.errors[0] : null;
  return String(firstError?.code || data?.code || '').trim().toUpperCase();
}

function isRateLimitError(error) {
  return error instanceof ApiError
    && (error.status === 429 || ['RATE_LIMIT_EXCEEDED', 'RATE_LIMITED'].includes(errorCode(error)));
}

function registrationErrorKey(error) {
  return REGISTER_ERROR_STATUS_KEYS[registrationErrorStatus(error)] || 'auth.register_failed';
}

function registrationErrorStatus(error) {
  const code = errorCode(error);
  if (REGISTRATION_ERROR_STATUS_BY_CODE[code]) {
    return REGISTRATION_ERROR_STATUS_BY_CODE[code];
  }
  if (error?.status === 409) return 'register-duplicate';
  return 'register-failed';
}

function registrationErrorField(error, status) {
  const firstError = Array.isArray(error?.data?.errors) ? error.data.errors[0] : null;
  const apiField = String(firstError?.field || '').trim();
  if (REGISTRATION_INPUT_FIELDS.has(apiField)) return apiField;
  return REGISTRATION_ERROR_FIELD_BY_STATUS[status];
}

function resetErrorKey(error) {
  const code = errorCode(error);
  if (code.includes('PWNED')) return 'auth.reset_pwned';
  if (code.includes('REUSED')) return 'auth.reset_reused';
  if (code.includes('WEAK')) return 'auth.reset_weak';
  if (code.includes('TOKEN') || error?.status === 400 || error?.status === 404) {
    return 'auth.reset_link_invalid_title';
  }
  if (error?.status === 429) return 'auth.reset_rate_limited';
  return 'auth.reset_failed';
}

function redirectTo(res, pathname) {
  const urlFor = typeof res.locals.urlFor === 'function' ? res.locals.urlFor : (value) => value;
  return res.redirect(urlFor(pathname));
}

function tenantSlugForRequest(req) {
  const routedTenantSlug = String(req.accessibleRouting?.tenantSlug || '').trim();
  if (routedTenantSlug) {
    return routedTenantSlug;
  }

  return String(req.body?.tenant_slug || '').trim();
}

/**
 * Store a newly issued session and send the member on. A member of a
 * sub-community who signed in at its parent is taken to their own community,
 * the only one the session can be refreshed in (lib/sign-in-community.js).
 */
async function completeSignIn(res, session, tenantSlug, pathname) {
  const homeSlug = await homeCommunityAfterSignIn(session.accessToken, tenantSlug);
  setAuthCookies(res, session.accessToken, session.refreshToken, {
    expiresIn: session.expiresIn,
    refreshExpiresIn: session.refreshExpiresIn,
    tenantSlug: homeSlug || tenantSlug
  });

  if (homeSlug) {
    // Not res.redirect: tenant routing makes that prefix the CURRENT mount.
    // `/{slug}/accessible` is served on every host, so the host-only sign-in
    // cookies still apply (see redirectForeignTenantMount in middleware/auth).
    return res.status(302).location(`/${homeSlug}/accessible${pathname}`).end();
  }
  return redirectTo(res, pathname);
}

function clearPendingTwoFactor(req) {
  if (!req.session) return;
  delete req.session.pending2faToken;
  delete req.session.pending2faSetup;
  delete req.session.pending2faCompletion;
  delete req.session.pending2faSetupSeed;
  delete req.session.pending2faTenantSlug;
  delete req.session.pending2faAllowTrustedDevice;
  delete req.session.pending2faTrustedDeviceDays;
  delete req.session.pending2faReturnTo;
}

function rotatingSessionFrom(result) {
  const accessToken = String(result?.access_token || '').trim();
  const refreshToken = String(result?.refresh_token || '').trim();
  const expiresIn = Number(result?.expires_in);
  const refreshExpiresIn = Number(result?.refresh_expires_in);
  if (!accessToken || !refreshToken || !Number.isFinite(expiresIn) || expiresIn <= 0
      || !Number.isFinite(refreshExpiresIn) || refreshExpiresIn <= 0) {
    throw new ApiError('Laravel did not return the complete rotating-session envelope', 502, {
      errors: [{ code: 'AUTH_SESSION_RESPONSE_INVALID' }]
    });
  }
  return { accessToken, refreshToken, expiresIn, refreshExpiresIn };
}

/** The API's otpauth:// link (what the QR code encodes), or '' for anything else. */
function otpauthUriFrom(value) {
  const uri = typeof value === 'string' ? value : '';
  return uri.startsWith('otpauth://totp/') ? uri : '';
}

function pendingTwoFactorSetupSeed(req) {
  const seed = req.session?.pending2faSetupSeed;
  if (!seed || typeof seed !== 'object') return null;
  const secret = String(seed.secret || '');
  const qrCodeUrl = String(seed.qr_code_url || '');
  return secret || qrCodeUrl
    ? { secret, qr_code_url: qrCodeUrl, otpauth_uri: otpauthUriFrom(seed.otpauth_uri) }
    : null;
}

function pendingTwoFactorTenantSlug(req) {
  return String(req.session?.pending2faTenantSlug || tenantSlugForRequest(req)).trim();
}

router.get('/login', (req, res) => {
  const flashedStatus = firstFlashValue(req, 'authStatus');
  const legacySuccessMessage = firstFlashValue(req, 'success');
  const status = String(req.query.status || flashedStatus || '');
  res.render('login', {
    title: translate(req, 'auth.login_title'),
    loginStatus: status,
    // A signed-out visitor opening a group invitation comes back to it after
    // signing in (allowlisted shapes only; see lib/login-return.js).
    returnTo: safeLoginReturnPath(req.query.return_to),
    csrfToken: req.csrfToken ? req.csrfToken() : '',
    successMessage: statusMessage(req, status, LOGIN_SUCCESS_STATUS_KEYS)
      || legacySuccessMessage
      || null,
    error: statusMessage(req, status, LOGIN_ERROR_STATUS_KEYS) || null,
    registrationNext: status === 'register-created' && ['approval', 'waitlist'].includes(String(req.query.next || ''))
      ? String(req.query.next)
      : '',
    waitlistPosition: /^[1-9]\d{0,6}$/.test(String(req.query.position || '')) ? String(req.query.position) : ''
  });
});

router.post('/login', asyncRoute(async (req, res) => {
  const { email, password } = req.body;
  const tenantSlug = tenantSlugForRequest(req);
  const returnTo = safeLoginReturnPath(req.body.return_to);

  if (!email || !password || !tenantSlug) {
    return res.render('login', {
      title: translate(req, 'auth.login_title'),
      error: translate(req, 'auth.login_missing'),
      values: { email, tenant_slug: tenantSlug },
      returnTo,
      csrfToken: req.csrfToken ? req.csrfToken() : ''
    });
  }

  // Turnstile gate intentionally removed from login (2026-05-15). It was
  // blocking legitimate members on browsers that couldn't reach
  // challenges.cloudflare.com. Express-rate-limit (10/15min on auth routes)
  // is the active defence here.
  //
  // 🔴 Corrected 2026-08-11 — the previous wording ("Registration + contact keep
  // Turnstile") was wrong on both counts. Registration's gate was removed
  // server-side on 2026-05-16 (RegistrationService.php:117-120 explains the
  // replacement: honeypot + minimum-form-time + per-IP throttle + admin
  // approval), and contact never had a widget in this frontend at all even
  // though Laravel enforces one. Contact is now the ONLY form here with
  // Turnstile, and the site key is passed to that view alone.

  clearPendingTwoFactor(req);

  try {
    const trustedCookies = trustedDeviceCookiesFrom(req);
    const result = trustedCookies.length
      ? await login(email.toLowerCase(), password, tenantSlug, trustedCookies)
      : await login(email.toLowerCase(), password, tenantSlug);

    // Password acceptance changes the session's authority, even before MFA.
    // Destroy the anonymous session before storing any challenge or setup seed.
    if (req.session) {
      await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
    }

    if (result.requires_2fa_setup && result.two_factor_token && req.session) {
      req.session.pending2faToken = result.two_factor_token;
      req.session.pending2faTenantSlug = tenantSlug;
      req.session.pending2faSetup = true;
      if (returnTo) req.session.pending2faReturnTo = returnTo;
      return redirectTo(res, '/login/two-factor/setup');
    }

    // Handle 2FA requirement — store pending token in session for verification
    if (result.requires_2fa) {
      const pendingToken = result.two_factor_token;
      if (!pendingToken || !req.session) {
        return redirectTo(res, '/login?status=two-factor-required');
      }

      req.session.pending2faToken = pendingToken;
      req.session.pending2faTenantSlug = tenantSlug;
      req.session.pending2faAllowTrustedDevice = result.allow_trusted_device !== false;
      const trustedDeviceDays = Number(result.trusted_device_days);
      req.session.pending2faTrustedDeviceDays = Number.isInteger(trustedDeviceDays) && trustedDeviceDays > 0
        ? trustedDeviceDays
        : 30;
      if (returnTo) req.session.pending2faReturnTo = returnTo;
      return redirectTo(res, '/login/two-factor');
    }

    const session = rotatingSessionFrom(result);
    return await completeSignIn(res, session, tenantSlug, returnTo || '/dashboard');
  } catch (error) {
    // Handle ApiOfflineError specially for 503
    if (error instanceof ApiOfflineError) {
      return res.status(503).render('errors/503', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.503_title') : 'Service unavailable') });
    }

    let loginStatus = 'login-failed';
    let errorMessage = translate(req, 'auth.login_failed');

    if (error instanceof ApiError) {
      const code = errorCode(error);
      if (error.status === 429 || ['RATE_LIMIT_EXCEEDED', 'RATE_LIMITED'].includes(code)) {
        loginStatus = 'rate-limited';
        errorMessage = translate(req, 'auth.rate_limited');
      } else if (code === 'AUTH_EMAIL_NOT_VERIFIED') {
        loginStatus = 'email-not-verified';
        errorMessage = translate(req, 'auth.email_not_verified');
      } else if (code === 'AUTH_ACCOUNT_PENDING_APPROVAL') {
        // Waiting for a coordinator is not a failed sign-in (React LoginPage
        // isPendingApproval). Approval-required is the default for a new
        // community, so "check your details" sent members round in circles.
        loginStatus = 'pending-approval';
        errorMessage = null;
      } else if (code === 'AUTH_PENDING_VERIFICATION') {
        loginStatus = 'pending-verification';
        errorMessage = translate(req, 'auth.pending_verification');
      } else if (code === 'AUTH_ACCOUNT_SUSPENDED') {
        loginStatus = 'account-suspended';
        errorMessage = translate(req, 'auth.account_suspended');
      } else if (isAccountUnderMinimumAgeError(error)) {
        loginStatus = ACCOUNT_UNDER_MINIMUM_AGE_STATUS;
        errorMessage = translate(req, 'auth.account_under_minimum_age');
      }
    }

    res.render('login', {
      title: translate(req, 'auth.login_title'),
      loginStatus,
      error: errorMessage,
      values: { email, tenant_slug: tenantSlug },
      returnTo,
      csrfToken: req.csrfToken ? req.csrfToken() : ''
    });
  }
}));

// 2FA verification
async function handleTwoFactorPost(req, res) {
  const { code } = req.body;
  const pendingToken = req.session?.pending2faToken;
  const pendingTenantSlug = pendingTwoFactorTenantSlug(req);
  const allowTrustedDevice = req.session?.pending2faAllowTrustedDevice !== false;
  const trustedDeviceDays = Number(req.session?.pending2faTrustedDeviceDays) || 30;

  if (!pendingToken) {
    clearPendingTwoFactor(req);
    return redirectTo(res, '/login?status=two-factor-expired');
  }

  if (!code || !code.trim()) {
    return res.render('login', {
      title: translate(req, 'auth.two_factor_title'),
      show2fa: true,
      error: translate(req, 'auth.two_factor_code_required'),
      allowTrustedDevice,
      trustedDeviceDays,
      csrfToken: req.csrfToken ? req.csrfToken() : ''
    });
  }

  try {
    const result = await verify2fa(pendingToken, code.trim(), pendingTenantSlug, {
      useBackupCode: checkboxValue(req.body.use_backup_code),
      trustDevice: allowTrustedDevice && checkboxValue(req.body.trust_device)
    });

    if (result?.success !== true) {
      throw new ApiError('Laravel did not return the two-factor login token envelope', 502, {
        errors: [{ code: 'AUTH_2FA_RESPONSE_INVALID' }]
      });
    }

    const session = rotatingSessionFrom(result);
    const returnTo = safeLoginReturnPath(req.session?.pending2faReturnTo);
    clearPendingTwoFactor(req);
    if (allowTrustedDevice && checkboxValue(req.body.trust_device) && result.trusted_device_cookie) {
      rememberTrustedDevice(res, result.trusted_device_cookie, trustedDeviceDays);
    }
    // A backup code was used and few remain (TotpController returns
    // codes_remaining): take the member to make new ones before they run out.
    const codesRemaining = Number(result.codes_remaining);
    if (!returnTo && checkboxValue(req.body.use_backup_code) && Number.isFinite(codesRemaining) && codesRemaining <= 3) {
      return await completeSignIn(res, session, pendingTenantSlug, '/profile/two-factor?status=backup-codes-low');
    }
    return await completeSignIn(res, session, pendingTenantSlug, returnTo || '/dashboard');
  } catch (error) {
    if (error instanceof ApiOfflineError) {
      return res.status(503).render('errors/503', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.503_title') : 'Service unavailable') });
    }

    const codeValue = errorCode(error);
    if (isAccountUnderMinimumAgeError(error)) {
      clearPendingTwoFactor(req);
      return redirectTo(res, ACCOUNT_UNDER_MINIMUM_AGE_LOGIN_PATH);
    }
    if (TWO_FACTOR_EXPIRED_CODES.has(codeValue)) {
      clearPendingTwoFactor(req);
      return redirectTo(res, '/login?status=two-factor-expired');
    }

    const errorKey = codeValue === 'AUTH_2FA_RESPONSE_INVALID'
      ? 'auth.two_factor_failed'
      : 'auth.two_factor_invalid';

    res.render('login', {
      title: translate(req, 'auth.two_factor_title'),
      show2fa: true,
      error: translate(req, errorKey),
      allowTrustedDevice,
      trustedDeviceDays,
      csrfToken: req.csrfToken ? req.csrfToken() : ''
    });
  }
}

router.get('/login/two-factor/setup', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!req.session?.pending2faSetup || !req.session.pending2faToken) {
    return redirectTo(res, '/login?status=two-factor-expired');
  }
  const completion = req.session.pending2faCompletion;
  if (completion && completion.expiresAt <= Date.now()) {
    clearPendingTwoFactor(req);
    return redirectTo(res, '/login?status=two-factor-expired');
  }
  // F-307 (F-115 residual): a GET only READS. Starting enrolment makes Laravel
  // mint a new authenticator secret, so it happens only from the POST form below;
  // the secret it returns is kept in the server-side session so every later GET
  // (a reload, or the redirect after a mistyped code) shows the SAME one.
  const setup = completion ? null : pendingTwoFactorSetupSeed(req);
  return res.render('auth/two-factor-setup', {
    title: translate(req, 'mandatory_2fa.title'), setup,
    canStartSetup: !completion && !setup,
    backupCodes: completion?.backupCodes,
    error: req.query.status === 'invalid' ? translate(req, 'auth.two_factor_invalid') : null,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.post('/login/two-factor/setup/start', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!req.session?.pending2faSetup || !req.session.pending2faToken) {
    return redirectTo(res, '/login?status=two-factor-expired');
  }
  // A double-submitted form must not replace the secret the member may already
  // have scanned.
  if (req.session.pending2faCompletion || pendingTwoFactorSetupSeed(req)) {
    return redirectTo(res, '/login/two-factor/setup');
  }
  const result = await setupRequiredTwoFactor(req.session.pending2faToken, pendingTwoFactorTenantSlug(req));
  const secret = String(result?.data?.secret || '');
  const qrCodeUrl = String(result?.data?.qr_code_url || '');
  if (secret || qrCodeUrl) {
    // otpauth_uri: a phone cannot scan its own screen, so the page offers to add the
    // key to an authenticator app on the same device (7 November 2026).
    req.session.pending2faSetupSeed = {
      secret,
      qr_code_url: qrCodeUrl,
      otpauth_uri: otpauthUriFrom(result?.data?.provisioning_uri)
    };
  }
  return redirectTo(res, '/login/two-factor/setup');
}));

router.post('/login/two-factor/setup', asyncRoute(async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (!req.session?.pending2faSetup || !req.session.pending2faToken) {
    return redirectTo(res, '/login?status=two-factor-expired');
  }
  if (req.session.pending2faCompletion) return redirectTo(res, '/login/two-factor/setup');
  const code = String(req.body.code || '').trim();
  if (!/^[0-9]{6}$/.test(code)) return redirectTo(res, '/login/two-factor/setup?status=invalid');
  try {
    const result = await setupRequiredTwoFactor(req.session.pending2faToken, pendingTwoFactorTenantSlug(req), code);
    if (!result.data?.login_complete) throw new ApiError('Invalid enrollment response', 502);
    const session = rotatingSessionFrom(result.data);
    req.session.pending2faCompletion = { session, backupCodes: result.data.backup_codes, expiresAt: Date.now() + 300000 };
    delete req.session.pending2faSetupSeed;
    return redirectTo(res, '/login/two-factor/setup');
  } catch (error) {
    if (error instanceof ApiError && error.status === 400) return redirectTo(res, '/login/two-factor/setup?status=invalid');
    throw error;
  }
}));

router.post('/login/two-factor/setup/complete', asyncRoute(async (req, res) => {
  const completion = req.session?.pending2faCompletion;
  if (!completion || completion.expiresAt <= Date.now()) {
    clearPendingTwoFactor(req);
    return redirectTo(res, '/login?status=two-factor-expired');
  }
  const tenantSlug = pendingTwoFactorTenantSlug(req);
  const session = completion.session;
  const returnTo = safeLoginReturnPath(req.session?.pending2faReturnTo);
  clearPendingTwoFactor(req);
  return completeSignIn(res, session, tenantSlug, returnTo || '/dashboard');
}));

router.get('/login/two-factor', (req, res) => {
  if (!req.session?.pending2faToken) {
    clearPendingTwoFactor(req);
    return redirectTo(res, '/login?status=two-factor-expired');
  }

  res.render('login', {
    title: translate(req, 'auth.two_factor_title'),
    show2fa: true,
    error: statusMessage(req, req.query.status, TWO_FACTOR_ERROR_STATUS_KEYS),
    allowTrustedDevice: req.session.pending2faAllowTrustedDevice !== false,
    trustedDeviceDays: Number(req.session.pending2faTrustedDeviceDays) || 30,
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
});

router.post('/login/two-factor', asyncRoute(handleTwoFactorPost));

router.post('/login/resend-verification', asyncRoute(async (req, res) => {
  try {
    await resendVerification(
      (req.body.email || '').trim().toLowerCase(),
      tenantSlugForRequest(req)
    );
  } catch (error) {
    if (error instanceof ApiOfflineError) {
      return res.status(503).render('errors/503', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.503_title') : 'Service unavailable') });
    }
    // F-110: a refused (429) resend sends no email, so do not say it was sent.
    // Laravel's resend limiter is per client address, not per account, so this
    // reveals nothing about whether the address is registered.
    if (isRateLimitError(error)) {
      return redirectTo(res, '/login?status=verification-rate-limited');
    }
  }

  return redirectTo(res, '/login?status=verification-resent');
}));

function dataFrom(result) {
  return result?.data || result || {};
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function checkboxValue(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'on' || value === 'yes';
}

function safeRegistrationValues(body = {}, tenantSlug = '') {
  return {
    first_name: String(body.first_name || '').trim(),
    last_name: String(body.last_name || '').trim(),
    email: String(body.email || '').trim(),
    phone: String(body.phone || '').trim(),
    location: String(body.location || '').trim(),
    latitude: String(body.latitude || '').trim(),
    longitude: String(body.longitude || '').trim(),
    profile_type: String(body.profile_type || 'individual').trim(),
    organization_name: String(body.organization_name || '').trim(),
    invite_code: String(body.invite_code || '').trim().toUpperCase(),
    terms_accepted: checkboxValue(body.terms_accepted),
    newsletter_opt_in: checkboxValue(body.newsletter_opt_in),
    tenant_slug: String(tenantSlug || body.tenant_slug || '').trim(),
    // Where the person was going before they were asked to sign up. Allow-listed
    // like the sign-in return path (29 Oct 2026, React parity).
    return_to: safeLoginReturnPath(body.return_to)
  };
}

function rememberRegistrationAttempt(req, values, fieldErrors = {}) {
  if (typeof req.flash !== 'function') return;
  req.flash('registrationValues', values);
  if (Object.keys(fieldErrors).length > 0) {
    req.flash('registrationFieldErrors', fieldErrors);
  }
}

function registrationPolicy(result) {
  const policy = asObject(dataFrom(result));
  if (!policy.registration_mode) {
    throw new Error('Registration policy response was invalid');
  }
  return policy;
}

function isRegistrationClosed(policy) {
  return policy.is_closed === true
    || policy.registration_mode === 'closed'
    || policy.can_register === false;
}

/**
 * No room left for new members, though the setting itself is not "closed".
 * `can_register` stays true then, for older phone apps; only `joining` says it.
 */
function hasNoRoom(policy) {
  return policy.joining === 'closed' && !isRegistrationClosed(policy);
}

async function policyForTenant(tenantSlug) {
  return registrationPolicy(await getRegistrationInfo(tenantSlug));
}

async function validateFlatRegistrationTenant(tenantSlug) {
  const tenant = asObject(dataFrom(await getTenantBootstrap({ slug: tenantSlug })));
  if (String(tenant.slug || '').trim().toLowerCase() !== String(tenantSlug).trim().toLowerCase()) {
    throw new ApiError('Community not found', 404, {
      errors: [{ code: 'TENANT_NOT_FOUND', message: 'Community not found' }]
    });
  }
  return tenant;
}

function renderRegistrationUnavailable(res) {
  return res.status(503).render('errors/503', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.503_title') : 'Service unavailable') });
}

function registrationErrorViewState(req, status, rememberedFieldErrors) {
  const fieldErrors = asObject(rememberedFieldErrors);
  const rememberedErrors = Object.entries(fieldErrors).map(([field, text]) => ({
    text,
    href: `#${field}`
  }));
  if (rememberedErrors.length > 0) {
    return { errors: rememberedErrors, fieldErrors };
  }

  const message = statusMessage(req, status, REGISTER_ERROR_STATUS_KEYS);
  if (!message) return { errors: [], fieldErrors: {} };

  const field = REGISTRATION_ERROR_FIELD_BY_STATUS[status];
  return {
    errors: [{ text: message, href: field ? `#${field}` : '#first_name' }],
    fieldErrors: field && field !== 'main-content' ? { [field]: message } : {}
  };
}

function validateRegistrationInput(req, tenantSlug, requiresInviteCode) {
  const body = req.body || {};
  const fieldErrors = {};
  const generic = translate(req, 'auth.register_validation');
  const add = (field, message = generic) => {
    if (!fieldErrors[field]) fieldErrors[field] = message;
  };
  const firstName = String(body.first_name || '').trim();
  const lastName = String(body.last_name || '').trim();
  const email = String(body.email || '').trim();
  const phone = String(body.phone || '').trim();
  const location = String(body.location || '').trim();
  const password = String(body.password || '');
  const passwordConfirmation = String(body.password_confirmation ?? body.confirm_password ?? '');
  const profileType = String(body.profile_type || 'individual').trim();
  const organizationName = String(body.organization_name || '').trim();
  const inviteCode = String(body.invite_code || '').trim();

  // The first thing the form asks for, so the first thing listed when missing.
  if (requiresInviteCode && !inviteCode) {
    add('invite_code', translate(req, 'auth.register_invite_required'));
  }
  if (!tenantSlug) add('tenant_slug');
  if (!firstName || firstName.length > 100) add('first_name');
  if (!lastName || lastName.length > 100) add('last_name');
  if (!email || email.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    add('email', translate(req, 'auth.forgot_invalid'));
  }
  if (!phone || phone.length > 30 || !/^\+?\d{7,15}$/.test(phone.replace(/[\s\-().]/g, ''))) {
    add('phone');
  }
  if (!location || location.length > 255) add('location');
  if (!password || password.length < 12) add('password');
  if (password !== passwordConfirmation) {
    add('password_confirmation', translate(req, 'auth.register_password_mismatch'));
  }
  if (!['individual', 'organisation'].includes(profileType)) add('profile_type');
  if (profileType === 'organisation' && (!organizationName || organizationName.length > 255)) {
    add('organization_name');
  }
  if (!checkboxValue(body.terms_accepted)) {
    add('terms_accepted', translate(req, 'auth.register_terms_required'));
  }

  const rawLatitude = String(body.latitude ?? '').trim();
  const rawLongitude = String(body.longitude ?? '').trim();
  const latitude = rawLatitude === '' ? undefined : Number(rawLatitude);
  const longitude = rawLongitude === '' ? undefined : Number(rawLongitude);
  const invalidLatitude = latitude !== undefined && (!Number.isFinite(latitude) || latitude < -90 || latitude > 90);
  const invalidLongitude = longitude !== undefined && (!Number.isFinite(longitude) || longitude < -180 || longitude > 180);
  const nullIsland = latitude === 0 && longitude === 0;
  if (invalidLatitude || invalidLongitude || nullIsland) {
    add('location', translate(req, 'auth.register_location_unverified'));
  }

  let status = 'register-validation';
  if (fieldErrors.terms_accepted) {
    status = 'register-terms-required';
  } else if (fieldErrors.location === translate(req, 'auth.register_location_unverified')) {
    status = 'register-location-unverified';
  } else if (Object.keys(fieldErrors).length === 1 && fieldErrors.invite_code) {
    status = 'register-invite-required';
  } else if (Object.keys(fieldErrors).length === 1 && fieldErrors.password_confirmation) {
    status = 'register-password-mismatch';
  }

  return { fieldErrors, status, latitude, longitude, passwordConfirmation };
}

// Registration
router.get('/register', asyncRoute(async (req, res) => {
  const rememberedValues = asObject(firstFlashValue(req, 'registrationValues'));
  const rememberedFieldErrors = asObject(firstFlashValue(req, 'registrationFieldErrors'));
  const tenantSlug = String(req.accessibleRouting?.tenantSlug || rememberedValues.tenant_slug || '').trim();
  const status = String(req.query.status || '');
  let policy = {};

  if (tenantSlug) {
    try {
      policy = await policyForTenant(tenantSlug);
    } catch {
      return renderRegistrationUnavailable(res);
    }
  }

  // At its plan's member number the community takes nobody new, invited or not.
  const notTakingMembers = status === 'register-not-taking-members'
    || (status !== 'register-closed' && hasNoRoom(policy));
  const registrationClosed = !notTakingMembers && (status === 'register-closed' || isRegistrationClosed(policy));
  const requiresInviteCode = policy.requires_invite_code === true
    || policy.registration_mode === 'invite_only'
    || ['register-invite-required', 'register-invite-invalid'].includes(status);
  const errorState = registrationErrorViewState(req, status, rememberedFieldErrors);

  return res.render('register', {
    title: translate(req, registrationClosed || notTakingMembers ? 'auth.registration_closed_title' : 'auth.register_title'),
    ...errorState,
    values: {
      ...rememberedValues,
      tenant_slug: tenantSlug,
      return_to: safeLoginReturnPath(req.query.return_to) || safeLoginReturnPath(rememberedValues.return_to)
    },
    tenantSlug,
    registrationClosed,
    notTakingMembers,
    requiresInviteCode,
    formStartedAt: Date.now(),
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  });
}));

router.post('/register', asyncRoute(async (req, res) => {
  const tenantSlug = tenantSlugForRequest(req);
  const values = safeRegistrationValues(req.body, tenantSlug);

  if (!tenantSlug) {
    const fieldErrors = { tenant_slug: translate(req, 'auth.register_validation') };
    rememberRegistrationAttempt(req, values, fieldErrors);
    return redirectTo(res, '/register?status=register-validation');
  }

  if (!req.accessibleRouting?.tenantSlug) {
    try {
      await validateFlatRegistrationTenant(tenantSlug);
    } catch (error) {
      if (error instanceof ApiOfflineError) {
        rememberRegistrationAttempt(req, values);
        return renderRegistrationUnavailable(res);
      }
      const fieldErrors = { tenant_slug: translate(req, 'auth.register_validation') };
      rememberRegistrationAttempt(req, values, fieldErrors);
      return redirectTo(res, '/register?status=register-validation');
    }
  }

  let policy;
  try {
    policy = await policyForTenant(tenantSlug);
  } catch {
    rememberRegistrationAttempt(req, values);
    return renderRegistrationUnavailable(res);
  }

  if (isRegistrationClosed(policy)) {
    rememberRegistrationAttempt(req, values);
    return redirectTo(res, '/register?status=register-closed');
  }
  if (hasNoRoom(policy)) {
    rememberRegistrationAttempt(req, values);
    return redirectTo(res, '/register?status=register-not-taking-members');
  }

  // Bot honeypot — `website` is a hidden field in register.njk that real
  // users never see or fill. Match Laravel's silent-success honeypot and five-second form-time gates.
  // Registration policy is checked first, exactly like RegistrationService.
  const honeypotValue = String(req.body?.website || req.body?.honeypot || '').trim();
  const formStartedAt = Number(req.body?.form_started_at);
  const submittedTooQuickly = Number.isFinite(formStartedAt)
    && formStartedAt > 0
    && Date.now() - formStartedAt < 5000;
  if (honeypotValue || submittedTooQuickly) {
    console.info('[security] registration.bot_gate_triggered', {
      ip: req.ip,
      ua: String(req.headers['user-agent'] || '').slice(0, 200),
      gate: honeypotValue ? 'honeypot' : 'minimum_time'
    });
    return redirectTo(res, '/login?status=register-created');
  }

  const requiresInviteCode = policy.requires_invite_code === true || policy.registration_mode === 'invite_only';
  const validation = validateRegistrationInput(req, tenantSlug, requiresInviteCode);
  if (Object.keys(validation.fieldErrors).length > 0) {
    rememberRegistrationAttempt(req, values, validation.fieldErrors);
    return redirectTo(res, `/register?status=${validation.status}`);
  }

  const body = req.body || {};
  const profileType = String(body.profile_type || 'individual').trim();

  const payload = {
    first_name: values.first_name,
    last_name: values.last_name,
    email: values.email.toLowerCase(),
    phone: values.phone,
    location: values.location,
    password: String(body.password || ''),
    password_confirmation: validation.passwordConfirmation,
    profile_type: profileType,
    terms_accepted: true,
    newsletter_opt_in: checkboxValue(body.newsletter_opt_in),
    form_started_at: Number.isFinite(formStartedAt) && formStartedAt > 0 ? formStartedAt : undefined,
    tenant_slug: tenantSlug,
    website: ''
  };
  // Laravel carries it into the verification email link, as React's sign-up does.
  if (values.return_to) payload.return_to = values.return_to;
  if (profileType === 'organisation') payload.organization_name = values.organization_name;
  if (requiresInviteCode) payload.invite_code = values.invite_code;
  if (validation.latitude !== undefined) payload.latitude = validation.latitude;
  if (validation.longitude !== undefined) payload.longitude = validation.longitude;

  try {
    const result = await register(payload, tenantSlug);
    // Laravel says what happens next (RegistrationService::register):
    // a waitlist place or an administrator's approval. React shows both.
    const outcome = (result && (result.data || result)) || {};
    const next = new URLSearchParams({ status: 'register-created' });
    if (outcome.requires_waitlist) {
      next.set('next', 'waitlist');
      const position = Number(outcome.waitlist_position);
      if (Number.isInteger(position) && position > 0) next.set('position', String(position));
    } else if (outcome.requires_approval) {
      next.set('next', 'approval');
    }
    if (values.return_to) next.set('return_to', values.return_to);
    return redirectTo(res, `/login?${next.toString()}`);
  } catch (error) {
    if (error instanceof ApiOfflineError) {
      return renderRegistrationUnavailable(res);
    }

    if (error instanceof ApiError && errorCode(error) === 'RATE_LIMIT_EXCEEDED') {
      return res.status(429).render('errors/429', {
        title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.429_title') : 'Too many requests'),
        retryAfter: 5
      });
    }

    const status = error instanceof ApiError ? registrationErrorStatus(error) : 'register-failed';
    const message = translate(req, registrationErrorKey(error));
    const field = registrationErrorField(error, status);
    const fieldErrors = field && field !== 'main-content' ? { [field]: message } : {};
    // Laravel returns every failed field at once (RegistrationController);
    // show each against its own field, not only the first. Its messages are
    // already in the member's language.
    const apiErrors = error instanceof ApiError && Array.isArray(error.data?.errors) ? error.data.errors : [];
    apiErrors.slice(1).forEach((item) => {
      const otherField = String(item?.field || '').trim();
      const otherMessage = String(item?.message || '').trim().slice(0, 300);
      if (REGISTRATION_INPUT_FIELDS.has(otherField) && otherMessage && !fieldErrors[otherField]) {
        fieldErrors[otherField] = otherMessage;
      }
    });
    rememberRegistrationAttempt(req, values, fieldErrors);
    return redirectTo(res, `/register?status=${status}`);
  }
}));

router.post('/logout', asyncRoute(async (req, res) => {
  const token = req.signedCookies.token;
  const refreshToken = req.signedCookies.refresh_token;

  // Revoke the tracked refresh family even when the short access token has
  // already expired, matching Laravel's current accessible logout contract.
  if (token || refreshToken) {
    try {
      await logout(token, refreshToken);
    } catch (error) {
      // Ignore errors - we still want to clear local cookies
      console.error('Logout API error:', error.message);
    }

    // Clear cached data for this user
    if (token) invalidateUserCache(token);
  }

  // Destroy session to prevent session fixation
  if (req.session) {
    req.session.destroy((err) => { if (err) console.error('Session destroy error:', err); });
  }

  clearAuthCookies(res);

  // 🔴 A timed-out member was told "You have signed out." — which reads as though they
  // chose to, and gives no hint that their session simply ran out. The timeout modal
  // has always posted `timeout=true` (layouts/base.njk) and this handler ignored it.
  //
  // Reuses the existing, already-translated `states.auth_required` ("Sign in to use
  // this page.") rather than adding a new status key: new keys cannot currently be
  // translated into Irish, and an English-only string would breach the untranslated
  // ceiling gate. It is accurate and neutral for an expired session.
  const signedOutByTimeout = String(req.body && req.body.timeout) === 'true';
  return redirectTo(res, signedOutByTimeout ? '/login?status=auth-required' : '/login?status=signed-out');
}));

// Forgot password, and with `?first=1` a first password: an administrator added
// this person, and their invitation ran out or got lost. The request to Laravel
// is the same one, and Laravel decides which email to send
// (App\Services\Auth\AccountSetupLinkMailer), so this site never learns, and
// never says, whether an address has an account.
function forgotPasswordPath(firstPassword, status = '') {
  const query = new URLSearchParams();
  if (status) query.set('status', status);
  if (firstPassword) query.set('first', '1');
  const search = query.toString();
  return `/login/forgot-password${search ? `?${search}` : ''}`;
}

function renderForgotPassword(req, res) {
  const status = req.query.status || '';
  const firstPassword = req.query.first === '1';
  const invalidEmail = status === 'forgot-invalid';
  const errorKey = status === 'forgot-rate-limited'
    ? 'auth.forgot_rate_limited'
    : (invalidEmail ? 'auth.forgot_invalid' : '');
  res.render('forgot-password', {
    title: translate(req, firstPassword ? 'auth.first_title' : 'auth.forgot_title'),
    csrfToken: req.csrfToken ? req.csrfToken() : '',
    firstPassword,
    forgotSent: status === 'forgot-sent',
    errors: errorKey ? [{ text: translate(req, errorKey), href: '#email' }] : [],
    fieldErrors: invalidEmail ? { email: translate(req, errorKey) } : {},
    formAction: '/login/forgot-password'
  });
}

router.get('/login/forgot-password', renderForgotPassword);

async function handleForgotPasswordPost(req, res) {
  const { email } = req.body;
  const firstPassword = req.body.first === '1';
  const tenantSlug = tenantSlugForRequest(req);
  const formAction = '/login/forgot-password';

  // Turnstile gate intentionally removed from forgot-password (2026-05-15).
  // It was silently rejecting legitimate reset requests, so users saw the
  // success page but never received an email. Always-200 + rate-limit
  // (10/15min on auth routes) remain as defences against enumeration.

  const errors = [];
  const fieldErrors = {};

  const normalizedEmail = String(email || '').trim();
  if (!isValidEmail(normalizedEmail)) {
    const message = translate(req, 'auth.forgot_invalid');
    errors.push({ text: message, href: '#email' });
    fieldErrors.email = message;
  }

  if (!tenantSlug) {
    const message = translate(req, 'auth.forgot_code_required');
    errors.push({ text: message, href: '#tenant_slug' });
    fieldErrors.tenant_slug = message;
  }

  if (errors.length > 0) {
    return res.render('forgot-password', {
      title: translate(req, firstPassword ? 'auth.first_title' : 'auth.forgot_title'),
      firstPassword,
      errors,
      fieldErrors,
      values: { email, tenant_slug: tenantSlug },
      formAction,
      csrfToken: req.csrfToken ? req.csrfToken() : ''
    });
  }

  try {
    await forgotPassword(normalizedEmail, tenantSlug);
  } catch (error) {
    // Handle ApiOfflineError specially for 503
    if (error instanceof ApiOfflineError) {
      return res.status(503).render('errors/503', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.503_title') : 'Service unavailable') });
    }
    // F-110: a refused (429) request sends no email, so do not say it was sent.
    // Laravel rate-limits this per client address and per submitted email
    // regardless of whether an account exists, so this is enumeration-safe.
    if (isRateLimitError(error)) {
      return redirectTo(res, forgotPasswordPath(firstPassword, 'forgot-rate-limited'));
    }
    // For other errors, fall through to show success message (security: don't reveal if email exists)
  }

  // Always show success message (security: don't reveal if email exists)
  return redirectTo(res, forgotPasswordPath(firstPassword, 'forgot-sent'));
}

router.post('/login/forgot-password', asyncRoute(handleForgotPasswordPost));

// Reset password (with token from email).
//
// The same page serves a forgot-password link and an account invitation (the
// set-password link an administrator's new member is emailed). It asks Laravel
// first whether the link still works — read-only, the link is not used up — so
// a dead link is said plainly, with a way to get a new one, before anyone types
// a password, and an invitation reads as "Set up your account". AWID focus
// group, Oct 2026: "the link on the invite didn't work". If the check cannot be
// made, the form shows as before and the reset itself answers for the link.
function resetFormLocals(req, { token, isInvitation, errors = [], fieldErrors = {} }) {
  return {
    title: translate(req, isInvitation ? 'auth.invitation_title' : 'auth.reset_title'),
    isInvitation: Boolean(isInvitation),
    resetToken: token,
    errors,
    fieldErrors,
    formAction: '/password/reset',
    csrfToken: req.csrfToken ? req.csrfToken() : ''
  };
}

function renderDeadResetLink(req, res) {
  return res.render('reset-link-dead', {
    title: translate(req, 'auth.reset_link_dead_title')
  });
}

async function renderResetPassword(req, res) {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!token) {
    return renderDeadResetLink(req, res);
  }

  let isInvitation = false;
  try {
    const result = await checkResetLink(token);
    const data = result && typeof result === 'object' ? result.data : null;
    if (data && data.valid === false) {
      return renderDeadResetLink(req, res);
    }
    isInvitation = Boolean(data && data.kind === 'invitation');
  } catch (error) {
    // The check is a courtesy. Never log the token; the path alone is enough.
    console.warn('Reset link check unavailable:', error && error.message ? error.message : 'unknown error');
  }

  const statusError = statusMessage(req, req.query.status, RESET_ERROR_STATUS_KEYS);
  return res.render('reset-password', resetFormLocals(req, {
    token,
    isInvitation,
    errors: statusError ? [{ text: statusError }] : []
  }));
}

router.get('/password/reset', asyncRoute(renderResetPassword));

async function handleResetPasswordPost(req, res) {
  const token = req.body.token;
  const password = req.body.password;
  const confirmPassword = req.body.password_confirmation || req.body.confirm_password;
  // Only changes the wording ("Set up your account"); Laravel decides the link.
  const isInvitation = req.body.kind === 'invitation';

  const errors = [];
  const fieldErrors = {};

  if (!token) {
    // Not a field the member can correct, so no link (GOV.UK: link only to answers).
    errors.push({ text: translate(req, 'auth.reset_link_invalid_title') });
  }

  if (!password) {
    const message = translate(req, 'auth.reset_password_required');
    errors.push({ text: message, href: '#password' });
    fieldErrors.password = message;
  } else if (password.length < 12) {
    // Laravel's minimum (PasswordResetController::MIN_PASSWORD_LENGTH). An 8-11
    // character password used to pass here and come back as "link invalid".
    const message = translate(req, 'auth.reset_weak');
    errors.push({ text: message, href: '#password' });
    fieldErrors.password = message;
  }

  if (password !== confirmPassword) {
    const message = translate(req, 'auth.reset_mismatch');
    errors.push({ text: message, href: '#password_confirmation' });
    fieldErrors.password_confirmation = message;
  }

  if (errors.length > 0) {
    return res.render('reset-password', resetFormLocals(req, { token, isInvitation, errors, fieldErrors }));
  }

  try {
    await resetPassword(token, password, confirmPassword);

    setAuthStatus(req, isInvitation ? 'password-set' : 'password-reset');
    return redirectTo(res, '/login');
  } catch (error) {
    // Handle ApiOfflineError specially for 503
    if (error instanceof ApiOfflineError) {
      return res.status(503).render('errors/503', { title: (res.locals.t ? res.locals.t('govuk_alpha.error_pages.503_title') : 'Service unavailable') });
    }

    // A refusal about the password itself (too short, breached, recently used)
    // arrives as a 400/422 tagged `field: password` with Laravel's translated
    // reason. Show that against the field: it is not a broken link.
    const firstError = Array.isArray(error?.data?.errors) ? error.data.errors[0] : null;
    if (firstError && firstError.field === 'password' && error.status !== 429) {
      const message = String(firstError.message || '').trim() || translate(req, 'auth.reset_failed');
      return res.render('reset-password', resetFormLocals(req, {
        token,
        isInvitation,
        errors: [{ text: message, href: '#password' }],
        fieldErrors: { password: message }
      }));
    }

    const errorMessage = translate(req, resetErrorKey(error));

    res.render('reset-password', resetFormLocals(req, {
      token,
      isInvitation,
      errors: [{ text: errorMessage }]
    }));
  }
}

router.post('/password/reset', asyncRoute(handleResetPasswordPost));

module.exports = router;
