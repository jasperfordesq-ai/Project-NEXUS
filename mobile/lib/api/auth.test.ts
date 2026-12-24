// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// Mock transitive deps so auth.ts module can load
jest.mock('@/lib/api/client', () => ({
  api: { get: jest.fn(), post: jest.fn() },
  ApiResponseError: class ApiResponseError extends Error {
    status!: number;
    constructor(status: number, message: string) { super(message); this.status = status; this.name = 'ApiResponseError'; }
  },
  registerUnauthorizedCallback: jest.fn(),
}));
jest.mock('@/lib/constants', () => ({
  API_V2: '/api/v2',
  API_BASE_URL: 'https://test.api',
  STORAGE_KEYS: {
    AUTH_TOKEN: 'auth_token',
    REFRESH_TOKEN: 'refresh_token',
    TENANT_SLUG: 'tenant_slug',
    USER_DATA: 'user_data',
  },
  // API_REGISTER must be present here: registration passes it explicitly, and a mock
  // that omitted it would let `timeout: undefined` through unnoticed.
  TIMEOUTS: { API_REQUEST: 15_000, API_REGISTER: 45_000 },
  DEFAULT_TENANT: 'test-tenant',
}));

jest.mock('@/lib/storage', () => ({
  storage: { get: jest.fn(), set: jest.fn(), remove: jest.fn() },
}));

import { api } from '@/lib/api/client';
import { storage } from '@/lib/storage';
import {
  buildDisplayName,
  logout,
  extractToken,
  getRegistrationResult,
  register,
  resetPassword,
  validateInviteCode,
  verifyEmail,
  beginMfaSetup,
  verifyMfa,
  login,
} from './auth';
import type { AuthResponse, LoginUser, RegisterPayload, RegisterResponse } from './auth';

const baseResponse: AuthResponse = {
  success: true,
  access_token: '',
  refresh_token: 'ref_token',
  token_type: 'Bearer',
  expires_in: 3600,
  user: {
    id: 1,
    first_name: 'Jane',
    last_name: 'Smith',
    email: 'jane@example.com',
    avatar_url: null,
    tenant_id: 1,
    role: 'member',
    is_admin: false,
    onboarding_completed: true,
  },
};

beforeEach(() => {
  jest.clearAllMocks();
});

it('uses anonymous challenge-bound setup and preserves its issued session payload', async () => {
  jest.mocked(api.post).mockResolvedValueOnce({ data: { secret: 'SECRET' } });
  await beginMfaSetup('challenge');
  expect(api.post).toHaveBeenLastCalledWith('/api/v2/auth/2fa/setup', { two_factor_token: 'challenge' }, { anonymous: true });
  const session = { access_token: 'issued', refresh_token: 'refresh', backup_codes: ['CODE'] };
  jest.mocked(api.post).mockResolvedValueOnce({ data: session });
  await expect(verifyMfa({ success: false, requires_2fa_setup: true, two_factor_token: 'challenge' }, '123456', false)).resolves.toEqual(session);
  expect(api.post).toHaveBeenLastCalledWith('/api/v2/auth/2fa/verify', { two_factor_token: 'challenge', code: '123456' }, { anonymous: true });
});

it('verifies recovery codes through the existing TOTP login endpoint', async () => {
  await verifyMfa({ success: false, requires_2fa: true, two_factor_token: 'challenge' }, 'BACKUP', true);
  expect(api.post).toHaveBeenLastCalledWith('/api/totp/verify', { two_factor_token: 'challenge', code: 'BACKUP', use_backup_code: true, trust_device: false }, { anonymous: true });
});

describe('Trust this device', () => {
  const TOKEN = 'f'.repeat(64);
  const KEY = 'test-tenant|jane@example.com';

  it('stores the issued token for this account and keeps it out of the session', async () => {
    jest.mocked(api.post).mockResolvedValueOnce({ access_token: 'issued', refresh_token: 'r', trusted_device_token: TOKEN });
    const challenge = { success: false as const, requires_2fa: true, two_factor_token: 'c', allow_trusted_device: true, account_key: KEY };
    const session = await verifyMfa(challenge, '123456', false, true);
    expect(api.post).toHaveBeenLastCalledWith('/api/totp/verify', expect.objectContaining({ trust_device: true }), { anonymous: true });
    expect(session).not.toHaveProperty('trusted_device_token');
    expect(storage.set).toHaveBeenCalledWith('nexus_trusted_devices', expect.stringContaining(TOKEN));
    expect(JSON.parse(jest.mocked(storage.set).mock.calls.at(-1)![1])[KEY].token).toBe(TOKEN);
  });

  it('never asks the server to trust a device the account may not remember', async () => {
    jest.mocked(api.post).mockResolvedValueOnce({ access_token: 'issued' });
    await verifyMfa({ success: false, requires_2fa: true, two_factor_token: 'c', allow_trusted_device: false, account_key: KEY }, '123456', false, true);
    expect(api.post).toHaveBeenLastCalledWith('/api/totp/verify', expect.objectContaining({ trust_device: false }), { anonymous: true });
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('sends this account’s remembered token at sign-in and tags the challenge with the account', async () => {
    jest.mocked(storage.get).mockImplementation(async (key: string) => (key === 'tenant_slug'
      ? null
      : key === 'nexus_trusted_devices' ? JSON.stringify({ [KEY]: { token: TOKEN, savedAt: 1 } }) : null));
    jest.mocked(api.post).mockResolvedValueOnce({ success: false, requires_2fa: true, two_factor_token: 'c' });
    const result = await login({ email: 'Jane@Example.com', password: 'pw' });
    expect(api.post).toHaveBeenLastCalledWith('/api/auth/login', expect.objectContaining({ email: 'Jane@Example.com' }), { headers: { 'X-Trusted-Device': TOKEN } });
    expect(result).toMatchObject({ two_factor_token: 'c', account_key: KEY });
  });

  it('sends no trusted-device header for an account this phone never trusted', async () => {
    jest.mocked(storage.get).mockResolvedValue(null);
    jest.mocked(api.post).mockResolvedValueOnce(baseResponse);
    await expect(login({ email: 'new@example.com', password: 'pw' })).resolves.toEqual(baseResponse);
    expect(api.post).toHaveBeenLastCalledWith('/api/auth/login', expect.anything(), undefined);
  });
});

describe('extractToken', () => {
  it('returns access_token when present', () => {
    const response: AuthResponse = { ...baseResponse, access_token: 'tok_primary' };
    expect(extractToken(response)).toBe('tok_primary');
  });

  it('falls back to legacy token field when access_token is absent', () => {
    // The server may omit access_token; ?? only falls back on null/undefined
    const response = { ...baseResponse, access_token: undefined as unknown as string, token: 'tok_legacy' };
    expect(extractToken(response)).toBe('tok_legacy');
  });

  it('throws when neither token field is set', () => {
    const response = { ...baseResponse, access_token: undefined as unknown as string, token: undefined };
    expect(() => extractToken(response)).toThrow('Unable to sign in. Please try again.');
  });

  it('returns empty-string access_token when that is the actual value', () => {
    // Empty string is falsy but still a string — extractToken should throw since '' is falsy
    const response: AuthResponse = { ...baseResponse, access_token: '' };
    expect(() => extractToken(response)).toThrow('Unable to sign in. Please try again.');
  });
});

describe('buildDisplayName', () => {
  const base: LoginUser = {
    id: 1,
    first_name: null,
    last_name: null,
    email: 'jane@example.com',
    avatar_url: null,
    tenant_id: 1,
    role: 'member',
    is_admin: false,
    onboarding_completed: true,
  };

  it('returns full name when both parts are set', () => {
    expect(buildDisplayName({ ...base, first_name: 'Jane', last_name: 'Smith' })).toBe('Jane Smith');
  });

  it('returns first name only when last name is null', () => {
    expect(buildDisplayName({ ...base, first_name: 'Jane', last_name: null })).toBe('Jane');
  });

  it('returns last name only when first name is null', () => {
    expect(buildDisplayName({ ...base, first_name: null, last_name: 'Smith' })).toBe('Smith');
  });

  it('returns "Member" when both names are null', () => {
    expect(buildDisplayName({ ...base, first_name: null, last_name: null })).toBe('Member');
  });
});

describe('register', () => {
  it('posts all backend-required registration fields to the V2 endpoint', async () => {
    const payload: RegisterPayload = {
      first_name: 'Mobile',
      last_name: 'Member',
      email: 'mobile.member@example.test',
      password: 'TestPassword123!',
      password_confirmation: 'TestPassword123!',
      location: 'City, country',
      phone: '+1 555 123 4567',
      terms_accepted: true,
      form_started_at: 1_780_665_000_000,
    };
    const response: RegisterResponse = {
      data: {
        user: { id: 2, first_name: 'Mobile', last_name: 'Member', email: 'mobile.member@example.test' },
        requires_verification: true,
        message: 'Check your email before signing in.',
      },
    };
    (api.post as jest.Mock).mockResolvedValue(response);

    await expect(register(payload)).resolves.toBe(response);

    // 🔴 The explicit timeout is part of the contract, not incidental. Registration does an
    // MX lookup and a breach-database check before answering; on 2026-08-22 the ordinary
    // 15s mutation timeout fired on a request the server completed, and the member was told
    // their account had not been created when it had.
    expect(api.post).toHaveBeenCalledWith('/api/v2/auth/register', payload, { timeout: 45_000 });
  });
});

describe('validateInviteCode', () => {
  it('asks the community on this phone about the code, without signing in', async () => {
    const answer = { data: { valid: true, reason: null } };
    jest.mocked(api.post).mockResolvedValue(answer);

    await expect(validateInviteCode('GOODCODE')).resolves.toBe(answer);

    expect(api.post).toHaveBeenCalledWith('/api/v2/auth/validate-invite', { code: 'GOODCODE' }, { anonymous: true });
  });
});

describe('getRegistrationResult', () => {
  it('unwraps Laravel V2 response envelopes', () => {
    const result = {
      user: { id: 2, first_name: 'Mobile', last_name: 'Member', email: 'mobile.member@example.test' },
      requires_verification: true,
      message: 'Check your email before signing in.',
    };

    expect(getRegistrationResult({ data: result })).toBe(result);
  });

  it('returns legacy flat registration responses unchanged', () => {
    expect(getRegistrationResult(baseResponse)).toBe(baseResponse);
  });
});

describe('resetPassword', () => {
  it('posts the reset token and password confirmation to the auth endpoint', async () => {
    (api.post as jest.Mock).mockResolvedValue({ success: true });

    await resetPassword({
      token: 'reset-token',
      password: 'NewPassw0rd!',
      password_confirmation: 'NewPassw0rd!',
    });

    expect(api.post).toHaveBeenCalledWith('/api/auth/reset-password', {
      token: 'reset-token',
      password: 'NewPassw0rd!',
      password_confirmation: 'NewPassw0rd!',
    });
  });

  it('asks the community named in the link, for this request only', async () => {
    (api.post as jest.Mock).mockResolvedValue({ success: true });
    const payload = { token: 'reset-token', password: 'NewPassw0rd!', password_confirmation: 'NewPassw0rd!' };

    await resetPassword(payload, 'stratford');

    expect(api.post).toHaveBeenLastCalledWith('/api/auth/reset-password', payload, {
      anonymous: true,
      tenantSlug: 'stratford',
    });
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('ignores a community name that could not be one', async () => {
    (api.post as jest.Mock).mockResolvedValue({ success: true });
    const payload = { token: 'reset-token', password: 'NewPassw0rd!', password_confirmation: 'NewPassw0rd!' };

    await resetPassword(payload, 'not a slug\r\nX-Evil: 1');

    expect(api.post).toHaveBeenLastCalledWith('/api/auth/reset-password', payload);
  });
});

describe('verifyEmail', () => {
  it('asks the community named in the link, for this request only', async () => {
    (api.post as jest.Mock).mockResolvedValue({ success: true, data: { verified: true } });

    await verifyEmail('verify-token-elsewhere', 'stratford');

    expect(api.post).toHaveBeenLastCalledWith('/api/auth/verify-email', { token: 'verify-token-elsewhere' }, {
      anonymous: true,
      tenantSlug: 'stratford',
    });
    expect(storage.set).not.toHaveBeenCalled();
  });

  it('posts the email verification token to the auth endpoint', async () => {
    (api.post as jest.Mock).mockResolvedValue({ success: true, data: { verified: true } });

    await verifyEmail('verify-token');

    expect(api.post).toHaveBeenCalledWith('/api/auth/verify-email', { token: 'verify-token' });
  });

  /*
    The code in a verification link works once: the server deletes it the moment it
    verifies the address. Opening the link from the email puts the verify screen up
    twice — Expo Router opens it, then the root navigator replays the same link and
    REPLACES that screen with a fresh copy — and each copy used to send the code. The
    second request was refused as an invalid link, and that refusal is what the member
    was left looking at, although their address had just been verified.
  */
  describe('when the same link is opened more than once', () => {
    function deferred<T>() {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((r) => { resolve = r; });
      return { promise, resolve };
    }

    it('asks the server once while the first request is still on its way', async () => {
      const answer = deferred<{ success: true; data: { verified: true } }>();
      (api.post as jest.Mock).mockReset().mockReturnValueOnce(answer.promise);

      const first = verifyEmail('token-in-flight');
      const second = verifyEmail('token-in-flight');
      answer.resolve({ success: true, data: { verified: true } });

      await expect(first).resolves.toEqual({ success: true, data: { verified: true } });
      await expect(second).resolves.toEqual({ success: true, data: { verified: true } });
      expect(api.post).toHaveBeenCalledTimes(1);
    });

    it('does not send a code the server has already accepted', async () => {
      (api.post as jest.Mock).mockReset()
        .mockResolvedValueOnce({ success: true, data: { verified: true } })
        .mockRejectedValueOnce(new Error('Invalid or expired verification token'));

      await verifyEmail('token-already-used');
      await expect(verifyEmail('token-already-used')).resolves.toEqual({ success: true, data: { verified: true } });
      expect(api.post).toHaveBeenCalledTimes(1);
    });

    it('asks again after a lost connection, so the member can retry', async () => {
      (api.post as jest.Mock).mockReset()
        .mockRejectedValueOnce(new Error('Network request failed'))
        .mockResolvedValueOnce({ success: true, data: { verified: true } });

      await expect(verifyEmail('token-retry-network')).rejects.toThrow('Network request failed');
      await expect(verifyEmail('token-retry-network')).resolves.toEqual({ success: true, data: { verified: true } });
      expect(api.post).toHaveBeenCalledTimes(2);
    });

    it('asks again after a refusal rather than remembering it', async () => {
      (api.post as jest.Mock).mockReset()
        .mockResolvedValueOnce({ success: false, error: 'Temporarily unavailable' })
        .mockResolvedValueOnce({ success: true, data: { verified: true } });

      await expect(verifyEmail('token-retry-refusal')).resolves.toEqual({ success: false, error: 'Temporarily unavailable' });
      await expect(verifyEmail('token-retry-refusal')).resolves.toEqual({ success: true, data: { verified: true } });
      expect(api.post).toHaveBeenCalledTimes(2);
    });
  });
});

describe('logout (F-116)', () => {
  it('sends the stored refresh token so the server revokes its family', async () => {
    jest.mocked(storage.get).mockResolvedValueOnce('stored-refresh-token');
    jest.mocked(api.post).mockResolvedValueOnce(undefined);

    await logout();

    expect(storage.get).toHaveBeenCalledWith('refresh_token');
    expect(api.post).toHaveBeenCalledWith(
      '/api/auth/logout',
      { refresh_token: 'stored-refresh-token' },
      { skipAuthRefresh: true },
    );
  });

  it('still calls the server when no refresh token is stored', async () => {
    jest.mocked(storage.get).mockResolvedValueOnce(null);
    jest.mocked(api.post).mockResolvedValueOnce(undefined);

    await logout();

    expect(api.post).toHaveBeenCalledWith('/api/auth/logout', undefined, { skipAuthRefresh: true });
  });

  it('stays best-effort when reading the refresh token fails', async () => {
    jest.mocked(storage.get).mockRejectedValueOnce(new Error('keychain unavailable'));
    jest.mocked(api.post).mockResolvedValueOnce(undefined);

    await expect(logout()).resolves.toBeUndefined();
    expect(api.post).toHaveBeenCalledWith('/api/auth/logout', undefined, { skipAuthRefresh: true });
  });
});
