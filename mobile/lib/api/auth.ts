// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api, type RequestOptions } from '@/lib/api/client';
import { isCommunitySlug } from '@/lib/tenancy/communitySlug';
import { API_V2, DEFAULT_TENANT, STORAGE_KEYS, TIMEOUTS } from '@/lib/constants';
import { storage } from '@/lib/storage';
import { rememberTrustedDevice, trustedDeviceAccountKey, trustedDeviceTokenFor } from '@/lib/trustedDevices';
import i18n from 'i18next';

/**
 * User shape as returned by /api/v2/users/me (own profile, private fields included).
 * The login endpoint returns a slimmer subset — see LoginUser below.
 */
export interface User {
  id: number;
  /** Computed full name (first_name + last_name) */
  name: string;
  first_name: string | null;
  last_name: string | null;
  email: string;
  avatar_alt?: string | null;
  avatar_url: string | null;
  bio: string | null;
  /** One line about the member. On the own profile this is the real value, never the bio excerpt others are shown. */
  tagline?: string | null;
  profile_type?: 'individual' | 'organisation' | string;
  organization_name?: string | null;
  location: string | null;
  /**
   * Where the server placed `location` on the map; own profile only. Null for a minute or so
   * after the town changes, and for a town the map service cannot find.
   */
  latitude?: number | null;
  longitude?: number | null;
  phone: string | null;
  /** Time credit balance in hours */
  balance: number;
  role: string;
  /**
   * Whether this member is an admin of the current community.
   *
   * 🔴 Read this, never `role`. `super_admin`, `god`, `tenant_admin` and `coordinator` are
   * NEVER written to `users.role` — they are boolean flags — so a check against the role
   * string under-authorises every real platform admin. `GET /v2/users/me` already computes
   * the right answer (`UserService::formatProfile`, own-profile branch) and the app was
   * throwing it away. Found by the 2026-09-07 audit (F/F-13).
   *
   * A client courtesy only: the API is the real gate. Absent means "assume not".
   */
  is_admin?: boolean;
  /**
   * Platform super admin. `UserService::formatProfile` sends this and `is_god` on the
   * own-profile branch, and this interface did not declare them.
   *
   * 🔴 They matter because the launch repair reads this profile out of the device cache to
   * decide whether the app is in the wrong community — and a platform super admin is exempt
   * from the server's tenant check, so they are precisely the people it must not move. See
   * `classifyCrossCommunityAdmin` in lib/tenancy/signInTenant.ts, which treats an absent
   * flag as "cannot tell" rather than as false.
   */
  is_super_admin?: boolean;
  is_god?: boolean;
  tenant_id: number;
  created_at: string | null;
  onboarding_completed?: boolean;
  /** Settings: show the newest activity first on the home page. Own profile only. */
  prefers_chronological_feed?: boolean;
  /**
   * True when the member has no location. Decided only by the server (`location` empty or
   * blank) and sent only on the own-profile `GET /v2/users/me`.
   *
   * 🔴 Only an explicit `true` means "missing". `LoginUser` — the slim object that arrives
   * with sign-in — does not carry it, so an absent value must never be read as missing, or the
   * home reminder would flash for every member right after login.
   */
  location_missing?: boolean;
  /**
   * Whether this member may create events: a community can keep that to its team. Decided by
   * the server. 🔴 Only an explicit `false` means no; an absent value keeps the button.
   */
  can_create_events?: boolean;
}

/**
 * Slim user object embedded in the login/register response.
 * Does NOT include balance — fetch /users/me for the full profile.
 */
export interface LoginUser {
  id: number;
  first_name: string | null;
  last_name: string | null;
  email: string;
  avatar_url: string | null;
  avatar_alt?: string | null;
  tenant_id: number;
  role: string;
  is_admin: boolean;
  /**
   * Platform super admin, and the two other shapes the same thing arrives in.
   *
   * 🔴 The API has always sent all three — `AuthController::login` puts them in the user
   * block — and they are declared here for one reason: `App\Core\TenantContext` exempts
   * exactly these people from its tenant check, so they are the ones the app must NOT
   * quietly move to another community after sign-in. See `isCrossCommunityAdmin` in
   * lib/tenancy/signInTenant.ts, which mirrors the server predicate field for field.
   *
   * Optional because registration establishes a session through a different response.
   */
  is_super_admin?: boolean;
  is_god?: boolean;
  /** A hub's network admin. Deliberately NOT exempt server-side — see the note above. */
  is_tenant_super_admin?: boolean;
  onboarding_completed: boolean;
}

/** Response from POST /api/auth/login */
export interface AuthResponse {
  success: boolean;
  /** Primary token field (new name) */
  access_token: string;
  /** Legacy alias for access_token — always the same value */
  token?: string;
  refresh_token: string;
  token_type: 'Bearer';
  expires_in: number;
  user: LoginUser;
}

export interface LoginPayload {
  email: string;
  password: string;
}

/** A password challenge is not an authenticated session. Keep it in memory only. */
export interface LoginChallenge {
  success: false;
  two_factor_token: string;
  requires_2fa?: boolean;
  requires_2fa_setup?: boolean;
  methods?: ('totp' | 'backup_code')[];
  /** Whether this account may tick "Trust this device", and for how many days. */
  allow_trusted_device?: boolean;
  trusted_device_days?: number;
  /** Client-side only: which account the challenge belongs to (see lib/trustedDevices). */
  account_key?: string;
}

export type MfaSession = Omit<AuthResponse, 'user'> & {
  user?: LoginUser;
  backup_codes?: string[];
  /** Issued only when "Trust this device" was ticked and the account may use it. */
  trusted_device_token?: string;
};

export function beginMfaSetup(challenge: string): Promise<{ data: { secret: string } }> {
  return api.post(`${API_V2}/auth/2fa/setup`, { two_factor_token: challenge }, { anonymous: true });
}

export async function verifyMfa(
  challenge: LoginChallenge, code: string, backup: boolean, trustDevice = false,
): Promise<MfaSession> {
  if (challenge.requires_2fa_setup) {
    const response = await api.post<{ data: MfaSession }>(`${API_V2}/auth/2fa/verify`, {
      two_factor_token: challenge.two_factor_token, code,
    }, { anonymous: true });
    return response.data;
  }
  const trust = trustDevice && challenge.allow_trusted_device === true;
  const session = await api.post<MfaSession>('/api/totp/verify', {
    two_factor_token: challenge.two_factor_token, code, use_backup_code: backup, trust_device: trust,
  }, { anonymous: true });
  if (trust && challenge.account_key) {
    await rememberTrustedDevice(challenge.account_key, session.trusted_device_token);
  }
  // The token is a credential: it lives in secure storage, never in app state.
  if (session && typeof session === 'object' && 'trusted_device_token' in session) {
    const { trusted_device_token: _stored, ...rest } = session;
    return rest;
  }
  return session;
}

export interface RegisterPayload {
  first_name: string;
  last_name: string;
  email: string;
  password: string;
  password_confirmation: string;
  location: string;
  phone: string;
  terms_accepted: boolean;
  form_started_at: number;
  newsletter_opt_in?: boolean;
  /** Only for an "Invite only" community, which refuses a sign-up without one. */
  invite_code?: string;
}

export interface RegistrationUser {
  id: number;
  first_name: string | null;
  last_name: string | null;
  email: string;
}

export interface RegisterResult {
  success?: boolean;
  access_token?: string;
  token?: string;
  refresh_token?: string;
  token_type?: 'Bearer';
  expires_in?: number;
  user: LoginUser | RegistrationUser | null;
  requires_verification?: boolean;
  requires_approval?: boolean;
  requires_waitlist?: boolean;
  message?: string;
  next_steps?: string[];
}

export type RegisterResponse = RegisterResult | { data: RegisterResult; meta?: Record<string, unknown> };

export interface ForgotPasswordResponse {
  success?: boolean;
  message?: string;
  error?: string;
  code?: string;
}

export interface ResetPasswordPayload {
  token: string;
  password: string;
  password_confirmation: string;
}

export interface ResetPasswordResponse {
  success?: boolean;
  message?: string;
  error?: string;
  code?: string;
  data?: {
    verified?: boolean;
    message?: string;
  };
}

export interface VerifyEmailResponse {
  success?: boolean;
  message?: string;
  error?: string;
  code?: string;
  data?: {
    verified?: boolean;
    message?: string;
  };
}

/** POST /api/auth/login — token-based auth (Bearer, mobile-safe, 1-year token) */
export async function login(payload: LoginPayload): Promise<AuthResponse | LoginChallenge> {
  // A device this account trusted skips the code. The tenant is read the same
  // way the client resolves X-Tenant-Slug for this request.
  const accountKey = trustedDeviceAccountKey(
    (await storage.get(STORAGE_KEYS.TENANT_SLUG)) || DEFAULT_TENANT,
    payload.email,
  );
  const trusted = await trustedDeviceTokenFor(accountKey);
  const response = await api.post<AuthResponse | LoginChallenge>('/api/auth/login', {
    ...payload,
    // Tell the server this is a mobile client so it issues a long-lived token
    platform: 'mobile',
  }, trusted ? { headers: { 'X-Trusted-Device': trusted } } : undefined);
  return response.success === false && 'two_factor_token' in response
    ? { ...response, account_key: accountKey }
    : response;
}

/** POST /api/v2/auth/register — V2 registration (usually returns verification/approval state) */
export function register(payload: RegisterPayload): Promise<RegisterResponse> {
  // See TIMEOUTS.API_REGISTER: this endpoint does an MX lookup and a breach-database check
  // before it can answer, and the ordinary 15s mutation timeout was firing on a request the
  // server went on to complete successfully.
  return api.post<RegisterResponse>(`${API_V2}/auth/register`, payload, {
    timeout: TIMEOUTS.API_REGISTER,
  });
}

export function getRegistrationResult(response: RegisterResponse): RegisterResult {
  return 'data' in response ? response.data : response;
}

/** POST /api/auth/forgot-password â€” request a password reset email. */
export function forgotPassword(email: string): Promise<ForgotPasswordResponse> {
  return api.post<ForgotPasswordResponse>('/api/auth/forgot-password', { email });
}

/**
 * Options that ask the community named in an emailed link, for one request only.
 *
 * A reset or verification code works only in the community that sent it, and the phone may
 * be set to another one. Anonymous, because a session issued by the community on the phone
 * would be refused by the other one. Nothing stored changes.
 */
function askLinkCommunity(community?: string): [] | [RequestOptions] {
  return isCommunitySlug(community) ? [{ anonymous: true, tenantSlug: community }] : [];
}

/** POST /api/auth/reset-password — set a new password from an email reset token. */
export function resetPassword(payload: ResetPasswordPayload, community?: string): Promise<ResetPasswordResponse> {
  return api.post<ResetPasswordResponse>('/api/auth/reset-password', payload, ...askLinkCommunity(community));
}

/**
 * Verification requests already sent in this run of the app, by link code.
 *
 * 🔴 The code in a verification link works ONCE: the server deletes it as it verifies the
 * address, and answers any later request with "invalid or expired". Opening the link from
 * the email puts the verify screen up twice — Expo Router opens it (`+native-intent.ts`),
 * then the root navigator replays the same link (`decideAuthRedirect` → `navigateToLink`),
 * and `router.replace` to the same screen gives it a new key, so React mounts a fresh copy.
 * Each copy sent the code. The first verified the address, the second was refused, and the
 * second copy is the one left on screen — so the member was told "Could not verify email"
 * about an address that had just been verified.
 *
 * So a code is sent once and every caller shares the answer. Only an answer that verified
 * the address is kept: a refusal or a lost connection is forgotten, so opening the link
 * again really does ask the server again.
 */
const verificationRequests = new Map<string, Promise<VerifyEmailResponse>>();

/** POST /api/auth/verify-email — verify an email address from a deep-link token. */
export function verifyEmail(token: string, community?: string): Promise<VerifyEmailResponse> {
  const pending = verificationRequests.get(token);
  if (pending) return pending;

  const request = api.post<VerifyEmailResponse>('/api/auth/verify-email', { token }, ...askLinkCommunity(community));
  verificationRequests.set(token, request);
  request.then(
    (response) => {
      if (response?.success === false) verificationRequests.delete(token);
    },
    () => {
      verificationRequests.delete(token);
    },
  );
  return request;
}

/**
 * POST /api/auth/resend-verification-by-email — send the verification email again.
 *
 * 🔴 The app had no way to do this at all. A member whose verification email went to
 * spam, arrived at a typo'd address, or simply never turned up had no route forward
 * from inside the app: the sign-up screen said "check your email" and offered only
 * "Sign in", which cannot work until the address is verified. The endpoint has been
 * there the whole time.
 *
 * Public and unauthenticated by design, and it answers the SAME message whether or
 * not the address exists — that is deliberate, so nobody can use it to discover who
 * is a member. Do not "improve" the wording into something that distinguishes the
 * two. Rate limited to 3 per 5 minutes per IP by the server.
 */
export function resendVerificationByEmail(
  email: string,
  community?: string,
): Promise<{ data?: { message?: string }; message?: string }> {
  return api.post<{ data?: { message?: string }; message?: string }>(
    '/api/auth/resend-verification-by-email',
    { email },
    ...askLinkCommunity(community),
  );
}

export interface RegistrationInfo {
  registration_mode: string;
  requires_invite_code: boolean;
  requires_verification: boolean;
  is_waitlist: boolean;
  is_closed: boolean;
  /** Stays true when there is no room left: older app versions go by it. Ask `useJoining`. */
  can_register: boolean;
  /** `closed` also means "no room left". Absent from a server that has not been updated. */
  joining?: 'open' | 'invite_only' | 'closed';
  message: string | null;
}

/**
 * GET /api/v2/auth/registration-info — whether this community is taking new members.
 *
 * 🔴 Also never called by the app. A community with registration closed still had
 * "Create account" on its sign-in screen, and the member could fill in the whole
 * form before the server turned them away. Public, rate limited 30/minute per IP.
 */
export function getRegistrationInfo(): Promise<{ data: RegistrationInfo }> {
  return api.get<{ data: RegistrationInfo }>(`${API_V2}/auth/registration-info`, undefined, {
    anonymous: true,
  });
}

/**
 * POST /api/v2/auth/validate-invite — whether a code lets someone join this community.
 *
 * Asking does not use the code up. Public, rate limited 10/minute per IP, so ask about
 * each code once: see `useInviteCodeCheck`.
 */
export function validateInviteCode(code: string): Promise<{ data: { valid: boolean; reason: string | null } }> {
  return api.post<{ data: { valid: boolean; reason: string | null } }>(
    `${API_V2}/auth/validate-invite`,
    { code },
    { anonymous: true },
  );
}

/**
 * POST /api/auth/logout
 *
 * 🔴 Sends the stored refresh token (F-116). The server revokes the refresh-token
 * family only when it is presented, and this used to post no body — so "Sign out"
 * left a refresh token that stayed usable for up to 30 days by anyone holding a
 * copy. React and web-uk already send it.
 *
 * `skipAuthRefresh`: the endpoint needs no valid access token to revoke the family,
 * and a silent refresh here would rotate the very token this body carries.
 * Reading the token is best-effort: a storage failure still signs out.
 */
export async function logout(): Promise<void> {
  let refreshToken: string | null = null;
  try {
    refreshToken = await storage.get(STORAGE_KEYS.REFRESH_TOKEN);
  } catch {
    refreshToken = null;
  }
  return api.post<void>(
    '/api/auth/logout',
    refreshToken ? { refresh_token: refreshToken } : undefined,
    { skipAuthRefresh: true },
  );
}

/** GET /api/v2/users/me — full profile with balance, validates token */
export function getMe(options?: { skipAuthRefresh?: boolean }): Promise<{ data: User }> {
  return api.get<{ data: User }>(`${API_V2}/users/me`, undefined, options);
}

/** POST /api/auth/refresh-token */
export function refreshToken(token: string): Promise<AuthResponse> {
  return api.post<AuthResponse>('/api/auth/refresh-token', { refresh_token: token });
}

/**
 * Extract the bearer token string from an AuthResponse.
 * Throws if no token is present — callers must not proceed with an empty token.
 */
export function extractToken<T extends Pick<AuthResponse, 'access_token' | 'token'>>(response: T): string {
  const token = response.access_token ?? response.token;
  if (!token) {
    throw new Error(i18n.t('auth:errors.unableToSignIn'));
  }
  return token;
}

/** Helper: build a display name from first/last name fields */
export function buildDisplayName(user: LoginUser | User): string {
  const parts = [user.first_name, user.last_name].filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : i18n.t('common:labels.member');
}
