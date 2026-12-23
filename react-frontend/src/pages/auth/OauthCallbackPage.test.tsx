// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for OauthCallbackPage (SOC13)
 *
 * The page reads ?code= or ?error= from the URL, exchanges the code via a raw
 * fetch() POST to /api/v2/auth/oauth/exchange, then either sets tokens and
 * redirects to /dashboard or shows an error card.
 *
 * Mocking strategy:
 *  - react-router-dom: preserve everything, override useSearchParams via vi.hoisted().
 *  - context modules: inline stubs for every hook the component tree pulls in.
 *  - @/lib/api: tokenManager stubs via vi.hoisted().
 *  - @/hooks: stub usePageTitle (side-effect only).
 *  - @/components/seo: null stub for PageMeta.
 *  - global fetch: vi.stubGlobal() per test.
 *  - window.location.href: captured via Object.defineProperty.
 *  - react-i18next: identity translator so assertions match on key strings.
 */

import { StrictMode } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@/test/test-utils';

// ─── vi.hoisted() — must come before vi.mock() calls ─────────────────────────
// Vitest hoists vi.mock() to the top of the file; any variable referenced
// inside the factory must itself be hoisted via vi.hoisted().

const {
  mockBeginChallenge,
  mockNavigate,
  mockSearchParams,
  mockSetAccessToken,
  mockSetRefreshToken,
  mockSetTenantId,
  mockAdoptSession,
  mockGetSessionGeneration,
  mockGetOAuthBrowserVerifier,
  mockClearOAuthBrowserVerifier,
} = vi.hoisted(() => ({
  mockBeginChallenge: vi.fn(),
  mockNavigate: vi.fn(),
  mockSearchParams: vi.fn(),
  mockSetAccessToken: vi.fn(),
  mockSetRefreshToken: vi.fn(),
  mockSetTenantId: vi.fn(),
  mockAdoptSession: vi.fn(),
  mockGetSessionGeneration: vi.fn(() => 'test-session'),
  mockGetOAuthBrowserVerifier: vi.fn(() => 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'),
  mockClearOAuthBrowserVerifier: vi.fn(),
}));

// ─── react-router-dom ────────────────────────────────────────────────────────
vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useSearchParams: mockSearchParams,
    useNavigate: () => mockNavigate,
  };
});

// ─── @/contexts ───────────────────────────────────────────────────────────────
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ beginTwoFactorChallenge: mockBeginChallenge }) }));
vi.mock('@/contexts', () => ({
  useTenant: vi.fn(() => ({
    tenant: { id: 2, name: 'Test', slug: 'test' },
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: vi.fn(() => true),
    hasModule: vi.fn(() => true),
  })),
  useAuth: vi.fn(() => ({
    user: null,
    isAuthenticated: false,
    login: vi.fn(),
    logout: vi.fn(),
    register: vi.fn(),
    updateUser: vi.fn(),
    refreshUser: vi.fn(),
    status: 'idle',
    error: null,
  })),
  useToast: vi.fn(() => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  })),
  useTheme: vi.fn(() => ({
    resolvedTheme: 'light',
    theme: 'system',
    toggleTheme: vi.fn(),
    setTheme: vi.fn(),
  })),
  useNotifications: vi.fn(() => ({
    unreadCount: 0,
    counts: {},
    notifications: [],
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    hasMore: false,
    loadMore: vi.fn(),
    isLoading: false,
    refresh: vi.fn(),
  })),
  usePusher: vi.fn(() => ({ channel: null, isConnected: false })),
  usePusherOptional: vi.fn(() => null),
  useCookieConsent: vi.fn(() => ({
    consent: null,
    showBanner: false,
    openPreferences: vi.fn(),
    resetConsent: vi.fn(),
    saveConsent: vi.fn(),
    hasConsent: vi.fn(() => true),
    updateConsent: vi.fn(),
  })),
  readStoredConsent: vi.fn(() => null),
  useMenuContext: vi.fn(() => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false })),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  usePresence: vi.fn(() => ({
    status: 'offline',
    setStatus: vi.fn(),
    getPresence: vi.fn(),
    isOnline: vi.fn(() => false),
  })),
  usePresenceOptional: vi.fn(() => null),
}));

// Who can join changes per test.
const tenantNow = vi.hoisted(() => ({ id: 2, name: 'Test', slug: 'test', joining: undefined as string | undefined }));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: vi.fn(() => ({
    tenant: tenantNow,
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: vi.fn(() => true),
    hasModule: vi.fn(() => true),
  })),
}));

// ─── @/lib/api — tokenManager ─────────────────────────────────────────────────
vi.mock('@/lib/api', () => ({
  API_BASE: '/api',
  tokenManager: {
    adoptSession: mockAdoptSession,
    adoptSessionIfCurrent: mockAdoptSession,
    getSessionGeneration: mockGetSessionGeneration,
    getAccessToken: vi.fn(() => null),
    setAccessToken: mockSetAccessToken,
    getRefreshToken: vi.fn(() => null),
    setRefreshToken: mockSetRefreshToken,
    getTenantId: vi.fn(() => null),
    setTenantId: mockSetTenantId,
    clearTokens: vi.fn(),
  },
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('@/lib/oauth-browser-binding', () => ({
  getOAuthBrowserVerifier: mockGetOAuthBrowserVerifier,
  clearOAuthBrowserVerifier: mockClearOAuthBrowserVerifier,
}));

// ─── @/hooks ──────────────────────────────────────────────────────────────────
vi.mock('@/hooks', () => ({
  usePageTitle: vi.fn(),
}));

// ─── @/components/seo ────────────────────────────────────────────────────────
vi.mock('@/components/seo', () => ({
  PageMeta: () => null,
}));

// ─── react-i18next — identity translator ─────────────────────────────────────
// The prefix stands in for a language that finishes loading after the page
// first renders (E-121). It is empty in every test that does not set it.
const translationState = vi.hoisted(() => ({ prefix: '' }));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => `${translationState.prefix}${key}`,
    i18n: { language: 'en', changeLanguage: vi.fn() },
  }),
  Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  initReactI18next: { type: '3rdParty', init: vi.fn() },
}));

// ─── @/lib/motion ────────────────────────────────────────────────────────────
vi.mock('@/lib/motion', () => ({
  motion: {
    div: ({ children, ...rest }: React.HTMLAttributes<HTMLDivElement> & { children?: React.ReactNode }) => (
      <div {...rest}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

// ─── Component import (after mocks) ──────────────────────────────────────────
import { OauthCallbackPage, resetOAuthCallbackMemoryForTests } from './OauthCallbackPage';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function makeParams(query: string) {
  return [new URLSearchParams(query), vi.fn()] as [URLSearchParams, ReturnType<typeof vi.fn>];
}

const BROWSER_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

function makeBoundCodeParams(code: string) {
  return makeParams(`code=${encodeURIComponent(code)}&flow=${BROWSER_CHALLENGE}`);
}

function makeResponse(body: object, ok = true): Response {
  return {
    ok,
    status: ok ? 200 : 400,
    json: () => Promise.resolve(body),
    headers: new Headers(),
  } as unknown as Response;
}

// ─────────────────────────────────────────────────────────────────────────────
// window.location.href capture
// ─────────────────────────────────────────────────────────────────────────────

let capturedHref = '';

beforeEach(() => {
  capturedHref = '';
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: {
      ...window.location,
      set href(val: string) {
        capturedHref = val;
      },
      get href() {
        return capturedHref || 'http://localhost/';
      },
    },
  });

  // Default: empty params — individual tests override as needed.
  mockSearchParams.mockReturnValue(makeParams(''));
  translationState.prefix = '';
  // The page remembers codes it has dealt with for the life of the tab (E-121);
  // tests reuse codes, so each starts with a clean memory.
  resetOAuthCallbackMemoryForTests();
  vi.clearAllMocks();
  mockAdoptSession.mockReturnValue('test-session');
  mockGetSessionGeneration.mockReturnValue('test-session');
  // Re-apply defaults that clearAllMocks wipes.
  mockSearchParams.mockReturnValue(makeParams(''));
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

describe('OauthCallbackPage', () => {
  it.each([false, true])('continues local MFA without installing credentials (setup=%s)', async (setup) => {
    mockSearchParams.mockReturnValue([new URLSearchParams('code=mfa-code&flow=test-flow'), vi.fn()]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      success: true, requires_2fa: !setup, requires_2fa_setup: setup,
      two_factor_token: 'restricted-challenge', methods: setup ? ['totp_setup'] : ['totp'], allow_trusted_device: false,
    }) }));
    render(<OauthCallbackPage />);
    await waitFor(() => expect(mockBeginChallenge).toHaveBeenCalledWith(
      'restricted-challenge',
      setup,
      setup ? ['totp_setup'] : ['totp'],
      false,
      'test-session',
      undefined, // no "trust this device" length in this answer
    ));
    expect(mockSetAccessToken).not.toHaveBeenCalled();
    expect(mockSetRefreshToken).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith(expect.stringContaining(setup ? '/auth/two-factor/setup' : '/login'), { replace: true });
  });

  // E-121: "Trust this device for N days" showed 30 after a Google sign-in
  // whatever the community had set; the exchange's own number was dropped.
  it("passes on the community's number of days for trusting a device", async () => {
    mockSearchParams.mockReturnValue([new URLSearchParams('code=mfa-code&flow=test-flow'), vi.fn()]);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({
      success: true, requires_2fa: true, requires_2fa_setup: false,
      two_factor_token: 'restricted-challenge', methods: ['totp'], allow_trusted_device: true, trusted_device_days: 14,
    }) }));
    render(<OauthCallbackPage />);
    await waitFor(() => expect(mockBeginChallenge).toHaveBeenCalledWith(
      'restricted-challenge', false, ['totp'], true, 'test-session', 14,
    ));
  });
  // ── Loading state ──────────────────────────────────────────────────────────

  it('renders the signing-in text while the exchange is in flight', async () => {
    // Stall fetch indefinitely so the component stays in the loading state.
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    mockSearchParams.mockReturnValue(makeBoundCodeParams('abc123'));

    render(<OauthCallbackPage />);

    expect(screen.getByText('oauth.callback_signing_in')).toBeInTheDocument();
  });

  // ── Success path ───────────────────────────────────────────────────────────

  it('exchanges the code and stores the access token on success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        makeResponse({ success: true, token: 'jwt-abc', tenant_id: 99, session_binding: 'binding' }),
      ),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('valid-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(mockAdoptSession).toHaveBeenCalledWith('test-session', 'jwt-abc', null, '99', 'binding');
    });
    expect(mockGetOAuthBrowserVerifier).toHaveBeenCalledWith(BROWSER_CHALLENGE);
    expect(mockClearOAuthBrowserVerifier).toHaveBeenCalledWith(BROWSER_CHALLENGE);
  });

  it('adopts the non-secret session binding returned by the exchange', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        makeResponse({
          success: true,
          access_token: 'jwt-abc',
          token: 'jwt-abc',
          session_binding: 'binding',
          tenant_id: 99,
        }),
      ),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('valid-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(mockAdoptSession).toHaveBeenCalledWith('test-session', 'jwt-abc', null, '99', 'binding');
    });
  });

  it('exchanges once and completes when StrictMode restarts the effect', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      makeResponse({
        success: true,
        access_token: 'strict-access',
        token: 'strict-access',
        session_binding: 'binding',
        tenant_id: 99,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    mockSearchParams.mockReturnValue(makeBoundCodeParams('strict-mode-code'));

    render(
      <StrictMode>
        <OauthCallbackPage />
      </StrictMode>,
    );

    await waitFor(() => {
      expect(capturedHref).toBe('/test/dashboard');
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(mockAdoptSession).toHaveBeenCalledWith('test-session', 'strict-access', null, '99', 'binding');
    expect(mockClearOAuthBrowserVerifier).toHaveBeenCalledTimes(1);
    expect(mockClearOAuthBrowserVerifier).toHaveBeenCalledWith(BROWSER_CHALLENGE);
  });

  it('stores the tenant_id when the exchange response includes one', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        makeResponse({ success: true, token: 'tok', tenant_id: 99, session_binding: 'binding' }),
      ),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('valid-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(mockAdoptSession).toHaveBeenCalledWith('test-session', 'tok', null, '99', 'binding');
    });
  });

  it('navigates to tenantPath /dashboard on success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        makeResponse({ success: true, token: 'tok', tenant_id: 2 }),
      ),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('valid-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(capturedHref).toBe('/test/dashboard');
    });
  });

  // The login page stores the emailed destination before leaving for Google or
  // single sign-on; the callback finishes there instead of the dashboard.
  it('returns to the page the member set out for before the provider round trip', async () => {
    sessionStorage.setItem('nexus_auth_return', JSON.stringify({ path: '/test/exchanges/42', at: Date.now() }));
    try {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(makeResponse({ success: true, token: 'tok' })));
      mockSearchParams.mockReturnValue(makeBoundCodeParams('valid-code'));

      render(<OauthCallbackPage />);

      await waitFor(() => {
        expect(capturedHref).toBe('/test/exchanges/42');
      });
      expect(sessionStorage.getItem('nexus_auth_return')).toBeNull();
    } finally {
      sessionStorage.clear();
    }
  });

  it('POSTs to the correct exchange endpoint with the code in the body', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      makeResponse({ success: true, token: 'tok', tenant_id: 2 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    mockSearchParams.mockReturnValue(makeBoundCodeParams('my-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/v2/auth/oauth/exchange',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            code: 'my-code',
            browser_verifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
          }),
          credentials: 'include',
        }),
      );
    });
  });

  it('does not call setTenantId when the exchange response has no tenant_id', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        makeResponse({ success: true, token: 'tok', session_binding: 'binding' }),
      ),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('no-tenant-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(mockAdoptSession).toHaveBeenCalledWith('test-session', 'tok', null, undefined, 'binding');
    });
    expect(mockSetTenantId).not.toHaveBeenCalled();
  });

  // ── Error: backend redirects with ?error= param ────────────────────────────

  it('shows the error card when the backend redirects with ?error=', () => {
    vi.stubGlobal('fetch', vi.fn());
    mockSearchParams.mockReturnValue(
      makeParams('error=access_denied&message=User+denied+access'),
    );

    render(<OauthCallbackPage />);

    expect(
      screen.getByRole('heading', { name: 'oauth.callback_failed' }),
    ).toBeInTheDocument();
  });

  it('never renders the ?message= text from the link (F-196)', () => {
    vi.stubGlobal('fetch', vi.fn());
    mockSearchParams.mockReturnValue(
      makeParams('error=oauth_failed&message=Your+account+is+suspended.+Call+0800+123+456'),
    );

    render(<OauthCallbackPage />);

    expect(screen.queryByText(/suspended/)).not.toBeInTheDocument();
    expect(screen.queryByText(/0800/)).not.toBeInTheDocument();
    // Our own translated wording is shown instead.
    expect(screen.getAllByText('oauth.callback_failed').length).toBeGreaterThanOrEqual(2);
  });

  it('falls back to the translation key when ?error= has no ?message=', () => {
    vi.stubGlobal('fetch', vi.fn());
    mockSearchParams.mockReturnValue(makeParams('error=server_error'));

    render(<OauthCallbackPage />);

    // When no ?message= is provided the paragraph also shows the translation
    // key. Both heading and paragraph match — use getAllByText.
    const matches = screen.getAllByText('oauth.callback_failed');
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });

  // Adults-only decision 2026-09-25: social sign-in for an account under 18 is
  // refused. The member is told why, in our words when the refusal arrives on
  // the link (F-196: link text is never rendered) and in the server's own
  // translated words when it arrives from the exchange.
  it('explains an adults-only refusal redirected with ?error=ACCOUNT_UNDER_MINIMUM_AGE', () => {
    vi.stubGlobal('fetch', vi.fn());
    mockSearchParams.mockReturnValue(
      makeParams('error=ACCOUNT_UNDER_MINIMUM_AGE&message=Call+0800+123+456'),
    );

    render(<OauthCallbackPage />);

    expect(screen.getByText('login.under_minimum_age')).toBeInTheDocument();
    expect(screen.queryByText(/0800/)).not.toBeInTheDocument();
  });

  it('shows the server explanation when the exchange refuses an account under the minimum age', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: false,
        status: 403,
        headers: new Headers(),
        json: () => Promise.resolve({
          success: false,
          errors: [{ code: 'ACCOUNT_UNDER_MINIMUM_AGE', message: 'Server: adults only.' }],
          account_under_minimum_age: true,
        }),
      } as unknown as Response),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('minor-code'));

    render(<OauthCallbackPage />);

    expect(await screen.findByText('Server: adults only.')).toBeInTheDocument();
    expect(mockAdoptSession).not.toHaveBeenCalled();
    expect(capturedHref).toBe('');
  });

  it('does not call fetch when ?error= is present', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    mockSearchParams.mockReturnValue(makeParams('error=access_denied'));

    render(<OauthCallbackPage />);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('renders a back-to-login link in the error card pointing to tenantPath /login', () => {
    vi.stubGlobal('fetch', vi.fn());
    mockSearchParams.mockReturnValue(makeParams('error=access_denied'));

    render(<OauthCallbackPage />);

    const link = screen.getByRole('link', { name: /back_to_login/i });
    expect(link).toBeInTheDocument();
    expect(link).toHaveAttribute('href', '/test/login');
  });

  // ── Error: no code in URL ──────────────────────────────────────────────────

  it('shows error card when no ?code= is present (empty query string)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    // Default mockSearchParams already returns makeParams('') from beforeEach.

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'oauth.callback_failed' }),
      ).toBeInTheDocument();
    });

    // No fetch call because there is no code to exchange.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // ── Error: API exchange fails ──────────────────────────────────────────────

  it('shows error card when the exchange API returns a non-ok HTTP status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(
        makeResponse({ success: false, message: 'Token expired' }, false),
      ),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('expired-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'oauth.callback_failed' }),
      ).toBeInTheDocument();
    });

    expect(mockSetAccessToken).not.toHaveBeenCalled();
    expect(mockClearOAuthBrowserVerifier).not.toHaveBeenCalled();
    expect(capturedHref).toBe('');
  });

  it('shows error card when the exchange API returns success:false', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(makeResponse({ success: false })),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('bad-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'oauth.callback_failed' }),
      ).toBeInTheDocument();
    });
  });

  it('shows error card when the exchange API omits the token field', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(makeResponse({ success: true })),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('no-token-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'oauth.callback_failed' }),
      ).toBeInTheDocument();
    });
  });

  it('shows error card when fetch throws a network error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValueOnce(new TypeError('Failed to fetch')),
    );
    mockSearchParams.mockReturnValue(makeBoundCodeParams('some-code'));

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(
        screen.getByRole('heading', { name: 'oauth.callback_failed' }),
      ).toBeInTheDocument();
    });
  });

  // ── Community SSO link flow (F-244 follow-up) ─────────────────────────────

  it('tells an existing member to sign in and link from settings (sso_link_required)', async () => {
    mockSearchParams.mockReturnValue(makeParams('error=sso_link_required&message=spoofed'));

    render(<OauthCallbackPage />);

    expect(await screen.findByText('oauth.sso_link_required')).toBeInTheDocument();
    expect(screen.queryByText('spoofed')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back_to_login/ })).toHaveAttribute('href', '/test/login');
  });

  it('returns a completed link to the connected-accounts settings tab', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce(makeResponse({ success: true, token: 'tok', tenant_id: 2 })),
    );
    mockSearchParams.mockReturnValue(
      makeParams(`code=link-code&flow=${BROWSER_CHALLENGE}&provider=sso:entra&intent=link`),
    );

    render(<OauthCallbackPage />);

    await waitFor(() => {
      expect(capturedHref).toBe('/test/settings?tab=connected-accounts&linked=1');
    });
  });

  it.each([
    ['sso_identity_in_use', 'oauth.link_identity_in_use'],
    ['sso_link_failed', 'oauth.link_failed'],
  ])('shows a link failure (%s) with a way back to settings', async (code, message) => {
    mockSearchParams.mockReturnValue(makeParams(`error=${code}&intent=link`));

    render(<OauthCallbackPage />);

    expect(await screen.findByRole('heading', { name: 'oauth.link_failed_title' })).toBeInTheDocument();
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /oauth\.back_to_settings/ }))
      .toHaveAttribute('href', '/test/settings?tab=connected-accounts');
  });
});

// E-121: why a Google sign-in did not complete, in our own words. The server
// hands a fixed reason over through the exchange step (which only the browser
// that started the sign-in can complete); a member who has just signed up in a
// community that approves new members used to be told "Sign-in failed".
describe('OauthCallbackPage — refusal reasons (E-121)', () => {
  function refused(reason: string, isNew = false, extra: object = {}): Response {
    return {
      ok: false,
      status: 403,
      json: () => Promise.resolve({ success: false, error: 'sign_in_refused', reason, is_new: isNew, ...extra }),
      headers: new Headers(),
    } as unknown as Response;
  }

  // Each test uses its own code, as real codes are never reused: a refusal is
  // kept for its code for the life of the tab (see the rebuild test below).
  let codeNumber = 0;
  function startWith(response: Response) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
    codeNumber += 1;
    mockSearchParams.mockReturnValue(makeBoundCodeParams(`refusal-code-${codeNumber}`));
    render(<OauthCallbackPage />);
  }

  it('tells a new member who is waiting for approval exactly that, not "Sign-in failed"', async () => {
    startWith(refused('pending_approval', true));

    expect(await screen.findByText('login.pending_approval_title')).toBeInTheDocument();
    expect(screen.getByText('login.pending_approval')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText('oauth.callback_failed')).not.toBeInTheDocument();
    expect(mockAdoptSession).not.toHaveBeenCalled();
    expect(capturedHref).toBe('');
  });

  it.each([
    ['no_account', 'oauth.refused_no_account'],
    ['registration_closed', 'oauth.refused_registration_closed'],
    ['suspended', 'oauth.refused_suspended'],
    ['email_unverified', 'oauth.refused_email_unverified'],
    ['identity_check_pending', 'login.pending_verification'],
    ['identity_check_failed', 'login.verification_failed'],
    ['under_18', 'login.under_minimum_age'],
  ])('explains "%s" in our own words', async (reason, key) => {
    startWith(refused(reason));

    expect(await screen.findByText(key)).toBeInTheDocument();
    expect(screen.queryByText('oauth.callback_failed')).not.toBeInTheDocument();
    expect(mockAdoptSession).not.toHaveBeenCalled();
  });

  it('offers the sign-up page when there is no account yet', async () => {
    startWith(refused('no_account'));

    expect(await screen.findByRole('link', { name: /oauth\.sign_up_instead/ })).toHaveAttribute('href', '/test/register');
  });

  // Google and single sign-on cannot carry an invite code, so "use the same
  // button on the sign-up page" is a dead end in an invite only community.
  describe('where people cannot sign up by themselves', () => {
    afterEach(() => { tenantNow.joining = undefined; });

    it('invite only: says a code is needed', async () => {
      tenantNow.joining = 'invite_only';
      startWith(refused('no_account'));

      expect(await screen.findByText('oauth.refused_no_account_invite_only')).toBeInTheDocument();
      expect(screen.queryByText('oauth.refused_no_account')).not.toBeInTheDocument();
      expect(screen.getByRole('link', { name: /oauth\.sign_up_instead/ })).toHaveAttribute('href', '/test/register');
    });

    it('closed: does not send anyone to a sign-up page that is closed', async () => {
      tenantNow.joining = 'closed';
      startWith(refused('no_account'));

      expect(await screen.findByText('oauth.refused_no_account_closed')).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /oauth\.sign_up_instead/ })).not.toBeInTheDocument();
    });
  });

  it('never shows text from the server, and treats an unknown reason as a plain failure', async () => {
    startWith(refused('something_new', false, { message: 'Words from somewhere else' }));

    expect(await screen.findByText('oauth.callback_failed', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByText('Words from somewhere else')).not.toBeInTheDocument();
  });
});

// E-121, found in the browser walk-through: the page can be built a second time
// after the refusal has arrived (the app taking the page away and bringing it
// back). The code is used up by then, so exchanging again gets "invalid code" and
// the member saw "Sign-in failed" after all. A refusal is the server's final answer: it is
// kept for that code, so a rebuilt page shows it again without a second exchange.
describe('OauthCallbackPage — a refusal survives the page being rebuilt (E-121)', () => {
  it('shows the same reason again without exchanging the used code a second time', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: () => Promise.resolve({ success: false, error: 'sign_in_refused', reason: 'pending_approval', is_new: true }),
        headers: new Headers(),
      })
      .mockResolvedValue({
        ok: false,
        status: 400,
        json: () => Promise.resolve({ success: false, error: 'invalid_oauth_code' }),
        headers: new Headers(),
      });
    vi.stubGlobal('fetch', fetchSpy);
    mockSearchParams.mockReturnValue(makeBoundCodeParams('rebuilt-refusal-code'));

    const first = render(<OauthCallbackPage />);
    expect(await screen.findByText('login.pending_approval_title')).toBeInTheDocument();
    first.unmount();

    render(<OauthCallbackPage />);
    expect(await screen.findByText('login.pending_approval_title')).toBeInTheDocument();
    expect(screen.queryByText('oauth.callback_failed')).not.toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

// E-121, found in the browser walk-through: the exchange ran again whenever the
// page re-rendered with a new translator or navigation function (translations
// finishing loading). When that happened after a successful exchange, the used
// code was exchanged again, the server refused it, and the member saw
// "Sign-in failed" — on a sign-in that had worked. One exchange per code.
describe('OauthCallbackPage — one exchange per sign-in code (E-121)', () => {
  it('does not exchange the code again when the page re-renders after a successful sign-in', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(makeResponse({ success: true, token: 'tok-once', refresh_token: 'ref-once', tenant_id: 2 }))
      .mockResolvedValue(makeResponse({ success: false, error: 'invalid_oauth_code' }, false));
    vi.stubGlobal('fetch', fetchSpy);
    mockSearchParams.mockReturnValue(makeBoundCodeParams('rerender-success-code'));

    const view = render(<OauthCallbackPage />);
    await waitFor(() => expect(capturedHref).toContain('/test/dashboard'));

    // The translations finishing loading re-render the page with new functions.
    view.rerender(<OauthCallbackPage />);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('oauth.callback_failed')).not.toBeInTheDocument();
  });

  // The app can swap what it shows while it settles, taking this page away and
  // bringing it back. If the answer arrived while the page was away, the page
  // that comes back must finish the sign-in with it, not exchange again.
  it('finishes the sign-in when the page is built again while the code was being exchanged', async () => {
    let answer: (response: Response) => void = () => {};
    const fetchSpy = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>((resolve) => { answer = resolve; }))
      .mockResolvedValue(makeResponse({ success: false, error: 'invalid_oauth_code' }, false));
    vi.stubGlobal('fetch', fetchSpy);
    mockSearchParams.mockReturnValue(makeBoundCodeParams('rebuilt-mid-exchange-code'));

    const first = render(<OauthCallbackPage />);
    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    first.unmount();
    answer(makeResponse({ success: true, token: 'tok-late', tenant_id: 2, session_binding: 'binding' }));
    await new Promise((resolve) => setTimeout(resolve, 20));

    render(<OauthCallbackPage />);
    await waitFor(() => expect(capturedHref).toBe('/test/dashboard'));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(mockAdoptSession).toHaveBeenCalledTimes(1);
    expect(mockAdoptSession).toHaveBeenCalledWith('test-session', 'tok-late', null, '2', 'binding');
  });

  // Once one page has signed the member in and sent them on, a page built again
  // for the same code must not sign in a second time or send them elsewhere
  // (the place they set out for is read once).
  it('does not exchange or sign in again when the page is built again after a successful sign-in', async () => {
    const fetchSpy = vi.fn()
      .mockResolvedValueOnce(makeResponse({ success: true, token: 'tok-once', tenant_id: 2, session_binding: 'binding' }))
      .mockResolvedValue(makeResponse({ success: false, error: 'invalid_oauth_code' }, false));
    vi.stubGlobal('fetch', fetchSpy);
    mockSearchParams.mockReturnValue(makeBoundCodeParams('rebuilt-after-success-code'));

    const first = render(<OauthCallbackPage />);
    await waitFor(() => expect(capturedHref).toBe('/test/dashboard'));
    first.unmount();
    capturedHref = '';

    render(<OauthCallbackPage />);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(mockAdoptSession).toHaveBeenCalledTimes(1);
    expect(capturedHref).toBe('');
    expect(screen.queryByText('oauth.callback_failed')).not.toBeInTheDocument();
    expect(screen.getByText('oauth.callback_signing_in')).toBeInTheDocument();
  });
});

// The page no longer re-runs its work when the translator changes (that re-run
// exchanged the code twice), so its words are translated as it draws instead.
describe("OauthCallbackPage — the page's words follow the language once it loads (E-121)", () => {
  it('shows a failure in the language that finishes loading after it', async () => {
    vi.stubGlobal('fetch', vi.fn());
    mockSearchParams.mockReturnValue(makeParams('error=server_error'));

    const view = render(<OauthCallbackPage />);
    expect(screen.getAllByText('oauth.callback_failed').length).toBeGreaterThanOrEqual(2);

    translationState.prefix = 'ga:';
    view.rerender(<OauthCallbackPage />);

    expect(screen.getAllByText('ga:oauth.callback_failed').length).toBeGreaterThanOrEqual(2);
  });

  it('shows a refusal in the language that finishes loading after it', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      json: () => Promise.resolve({ success: false, error: 'sign_in_refused', reason: 'suspended' }),
      headers: new Headers(),
    }));
    mockSearchParams.mockReturnValue(makeBoundCodeParams('late-language-refusal-code'));

    const view = render(<OauthCallbackPage />);
    expect(await screen.findByText('oauth.refused_suspended')).toBeInTheDocument();

    translationState.prefix = 'ga:';
    view.rerender(<OauthCallbackPage />);

    expect(await screen.findByText('ga:oauth.refused_suspended')).toBeInTheDocument();
  });
});
