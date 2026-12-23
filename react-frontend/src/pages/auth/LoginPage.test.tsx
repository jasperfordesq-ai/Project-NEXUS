// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for LoginPage — Passkey/WebAuthn functionality
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ReactNode } from 'react';

// ── Mock webauthn module ────────────────────────────────────────────────────
const mockIsBiometricAvailable = vi.fn();
const mockIsConditionalMediationAvailable = vi.fn();
const mockStartConditionalAuthentication = vi.fn();

// One branding object for both tenant mocks, so a test can give the community a photo.
const loginBranding = vi.hoisted(() => ({
  name: 'Test Community',
  logo_url: null as string | null,
  communityPhoto: null as string | null,
}));

vi.mock('@/lib/webauthn', () => ({
  isBiometricAvailable: (...args: unknown[]) => mockIsBiometricAvailable(...args),
  isConditionalMediationAvailable: (...args: unknown[]) => mockIsConditionalMediationAvailable(...args),
  startConditionalAuthentication: (...args: unknown[]) => mockStartConditionalAuthentication(...args),
}));

// ── Mock auth context ───────────────────────────────────────────────────────
const mockLogin = vi.fn();
const mockLoginWithBiometric = vi.fn();
const mockVerify2FA = vi.fn();
const mockClearError = vi.fn();
const mockCancel2FA = vi.fn();
const mockTenantPath = vi.fn((p: string) => `/test${p}`);
const mockToast = { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() };

const authDefaults = {
  status: 'idle' as string,
  error: null as string | null,
  isAuthenticated: false,
  login: mockLogin,
  loginWithBiometric: mockLoginWithBiometric,
  verify2FA: mockVerify2FA,
  clearError: mockClearError,
  cancel2FA: mockCancel2FA,
  twoFactorMethods: [] as string[],
  twoFactorTrustDeviceAllowed: true,
  twoFactorTrustedDeviceDays: 30,
  user: null,
  logout: vi.fn(),
  register: vi.fn(),
  updateUser: vi.fn(),
  refreshUser: vi.fn(),
};

let authOverrides: Partial<typeof authDefaults> = {};
let conditionalAutofillEnabled = true;
let passkeyAuthenticationEnabled = true;
let tenantContextTenant: { id: number; name: string; slug: string; tagline: null; joining?: string } | null = { id: 2, name: 'Test Tenant', slug: 'test', tagline: null };
let tenantContextSlug: string | null = 'test';
// Which pages the community has switched off. Anything not listed is on.
let modulesOff: string[] = [];

vi.mock('@/contexts', () => ({
  useAuth: () => ({ ...authDefaults, ...authOverrides }),
  useTenant: () => ({
    tenant: tenantContextTenant,
    branding: loginBranding,
    tenantSlug: tenantContextSlug,
    tenantPath: mockTenantPath,
    authenticationConfig: { 'passkeys.conditional_autofill': conditionalAutofillEnabled },
    isLoading: false,
    hasFeature: vi.fn((feature: string) => feature !== 'biometric_login' || passkeyAuthenticationEnabled),
    hasModule: vi.fn((module: string) => !modulesOff.includes(module)),
  }),
  useToast: () => mockToast,

  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ ...authDefaults, ...authOverrides }),
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    tenant: tenantContextTenant,
    branding: loginBranding,
    tenantSlug: tenantContextSlug,
    tenantPath: mockTenantPath,
    authenticationConfig: { 'passkeys.conditional_autofill': conditionalAutofillEnabled },
    isLoading: false,
    hasFeature: vi.fn((feature: string) => feature !== 'biometric_login' || passkeyAuthenticationEnabled),
    hasModule: vi.fn((module: string) => !modulesOff.includes(module)),
  }),
}));

vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => mockToast,
}));

// ── Mock react-router-dom ───────────────────────────────────────────────────
const mockNavigate = vi.fn();
// Mutable so a test can arrive with ?next= or router state.
const mockLocation: { state: unknown; pathname: string; search: string } = { state: null, pathname: '/login', search: '' };
vi.mock('react-router-dom', async () => {
  const React = await import('react');
  return {
    useNavigate: () => mockNavigate,
    useLocation: () => mockLocation,
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
    Link: ({ children, to, ...props }: { children: ReactNode; to: string; [k: string]: unknown }) =>
      React.createElement('a', { href: to, ...props }, children),
    BrowserRouter: ({ children }: { children: ReactNode }) =>
      React.createElement(React.Fragment, null, children),
  };
});

// ── Mock api + tokenManager ─────────────────────────────────────────────────
// TOTAL factory (no importOriginal): the real module builds an ApiClient and
// registers listeners at module scope. It must therefore enumerate every export
// the render graph touches — `API_BASE` is read by SsoButtons and OAuthButtons,
// which LoginPage renders once a tenant is selected.
vi.mock('@/lib/api', () => ({
  API_BASE: '/api',
  api: {
    get: vi.fn().mockResolvedValue({ success: true, data: [] }),
    post: vi.fn().mockResolvedValue({ success: true }),
  },
  tokenManager: {
    adoptSession: vi.fn(() => 'test-session'),
    adoptSessionIfCurrent: vi.fn(() => Promise.resolve('test-session')),
    runIfSessionCurrent: vi.fn(async (_expected: string | null, commit: () => unknown) => commit()),
    getSessionGeneration: vi.fn(() => 'test-session'),
    setTenantId: vi.fn(),
    clearTokens: vi.fn(),
    setAccessToken: vi.fn(),
    setRefreshToken: vi.fn(),
    getTenantId: vi.fn(),
  },
}));

// ── Mock UI dependencies ────────────────────────────────────────────────────
// NOTE: LoginPage imports every UI primitive, icon, PageMeta and usePageTitle by
// its DIRECT path ('@/components/ui/Button', 'lucide-react/icons/mail',
// '@/components/seo/PageMeta', '@/hooks/usePageTitle'). These four barrel mocks
// are therefore INERT for this suite — the real modules load, which is why the
// autocomplete-contract test below can assert real rendered input attributes.
// Do not "fix" a selector by adding keys here; it will have no effect.
vi.mock('@/components/ui', async () => (await import('@/test/uiMock')).uiMock);

vi.mock('@/components/seo', () => ({ PageMeta: () => null }));
vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));

// ── Mock framer-motion ──────────────────────────────────────────────────────
vi.mock('@/lib/motion', async () => {
  const React = await import('react');
  const handler: ProxyHandler<Record<string, never>> = {
    get: (_target, prop) => {
      return ({ children, _initial, _animate, _exit, _transition, _whileHover, _whileTap, _variants, _layout, ...rest }: Record<string, unknown>) =>
        React.createElement(prop as string, rest, children);
    },
  };
  return {
    motion: new Proxy({} as Record<string, never>, handler),
    AnimatePresence: ({ children }: { children: ReactNode }) => children,
  };
});

// ── Mock lucide-react icons ─────────────────────────────────────────────────
vi.mock('lucide-react', async () => {
  const React = await import('react');
  const Icon = () => React.createElement('span');
  return {
    Mail: Icon, Lock: Icon, Eye: Icon, EyeOff: Icon,
    Shield: Icon, ArrowLeft: Icon, Loader2: Icon,
    Building2: Icon, Fingerprint: Icon, ShieldAlert: Icon, ShieldX: Icon,
  };
});

// ── Import component under test ─────────────────────────────────────────────
import { LoginPage } from './LoginPage';
import { api, tokenManager } from '@/lib/api';

// ── Tests ───────────────────────────────────────────────────────────────────
describe('LoginPage — Passkey/WebAuthn functionality', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authOverrides = {};
    conditionalAutofillEnabled = true;
    passkeyAuthenticationEnabled = true;
    tenantContextTenant = { id: 2, name: 'Test Tenant', slug: 'test', tagline: null };
    tenantContextSlug = 'test';
    modulesOff = [];
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('test-session');
    vi.mocked(tokenManager.runIfSessionCurrent).mockImplementation(async (_expected, commit) => commit());
    vi.mocked(api.get).mockResolvedValue({ success: true, data: [] });
    Object.defineProperty(window, 'PublicKeyCredential', {
      value: class MockPublicKeyCredential {},
      configurable: true,
    });
    // Defaults: biometric available, conditional mediation not supported
    mockIsBiometricAvailable.mockResolvedValue(true);
    mockIsConditionalMediationAvailable.mockResolvedValue(false);
    mockStartConditionalAuthentication.mockResolvedValue(null);
    mockLoginWithBiometric.mockResolvedValue({ success: false, errorCode: 'cancelled' });
  });

  it('does not clear session B when it replaces A before the login mount cleanup runs', async () => {
    let releaseCleanup!: () => void;
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('account-a');
    vi.mocked(tokenManager.runIfSessionCurrent).mockImplementationOnce(async (expected, commit) => {
      await new Promise<void>((resolve) => { releaseCleanup = resolve; });
      return tokenManager.getSessionGeneration() === expected ? commit() : null;
    });

    render(<LoginPage />);
    await waitFor(() => expect(releaseCleanup).toBeDefined());
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('account-b');
    releaseCleanup();
    await waitFor(() => expect(tokenManager.runIfSessionCurrent).toHaveBeenCalled());

    expect(tokenManager.clearTokens).not.toHaveBeenCalled();
  });

  it('ignores a delayed tenant list after session B replaces A', async () => {
    tenantContextTenant = null;
    tenantContextSlug = null;
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('account-a');
    let resolveTenants!: (value: { success: true; data: Array<{ id: number; name: string; slug: string }> }) => void;
    vi.mocked(api.get).mockReturnValueOnce(new Promise((resolve) => { resolveTenants = resolve; }));

    render(<LoginPage />);
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(
      '/v2/tenants?include_master=1',
      { skipAuth: true, skipTenant: true },
    ));
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('account-b');
    resolveTenants({
      success: true,
      data: [{ id: 9, name: 'Stale Tenant', slug: 'stale' }],
    });
    await Promise.resolve();

    expect(tokenManager.setTenantId).not.toHaveBeenCalledWith(9);
  });

  afterEach(() => {
    cleanup();
    Reflect.deleteProperty(window, 'PublicKeyCredential');
  });

  it("opens with the community's welcome: its colour, logo and tagline", async () => {
    render(<LoginPage />);
    expect(await screen.findByTestId('community-welcome')).toBeInTheDocument();
  });

  // Owner, 13 Nov 2026: "Remove from the login form." The sign-in card opens
  // with the community's colour and logo; its photo belongs to the pages.
  it("does not show the community's photo, even when it has one", async () => {
    loginBranding.communityPhoto = '/uploads/tenants/test/community-photos/us.webp';
    try {
      render(<LoginPage />);
      expect(await screen.findByTestId('community-welcome')).toBeInTheDocument();
      expect(screen.queryByTestId('community-welcome-photo')).not.toBeInTheDocument();
      expect(screen.getByTestId('community-welcome-cover')).toBeInTheDocument();
      expect(screen.getByTestId('community-welcome-logo')).toBeInTheDocument();
    } finally {
      loginBranding.communityPhoto = null;
    }
  });

  // ─── 1. Passkey button renders when biometric available + tenant selected ──
  it('renders passkey button when biometric is available and tenant is selected', async () => {
    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByText('Sign in with a passkey')).toBeDefined();
    });
  });

  // ─── 2. Passkey button NOT rendered when biometric unavailable ─────────────
  it('does NOT render passkey button when biometric is unavailable', async () => {
    Reflect.deleteProperty(window, 'PublicKeyCredential');

    render(<LoginPage />);

    expect(screen.queryByText('Sign in with a passkey')).toBeNull();
  });

  it('does not report support when PublicKeyCredential exists but is not callable', () => {
    Object.defineProperty(window, 'PublicKeyCredential', {
      value: undefined,
      configurable: true,
    });

    render(<LoginPage />);

    expect(screen.queryByText('Sign in with a passkey')).toBeNull();
  });

  it('hides explicit and conditional passkey authentication when the tenant master switch is off', async () => {
    passkeyAuthenticationEnabled = false;
    mockIsConditionalMediationAvailable.mockResolvedValue(true);

    render(<LoginPage />);
    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    fireEvent.focus(emailInput);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.queryByText('Sign in with a passkey')).toBeNull();
    expect(mockIsConditionalMediationAvailable).not.toHaveBeenCalled();
    expect(mockStartConditionalAuthentication).not.toHaveBeenCalled();
  });

  it('uses the required username WebAuthn autocomplete contract and stable field names', () => {
    render(<LoginPage />);

    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    const passwordInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    expect(emailInput.id).toBe('login-email');
    expect(emailInput.name).toBe('username');
    expect(emailInput.autocomplete).toBe('username webauthn');
    expect(passwordInput.id).toBe('login-password');
    expect(passwordInput.name).toBe('password');
  });

  // ─── 3. handleBiometricLogin calls loginWithBiometric (no email) ───────────
  it('calls loginWithBiometric with undefined when no email entered', async () => {
    mockLoginWithBiometric.mockResolvedValue({ success: false, errorCode: 'cancelled' });
    const user = userEvent.setup();

    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByText('Sign in with a passkey')).toBeDefined();
    });

    await user.click(screen.getByText('Sign in with a passkey'));

    expect(mockLoginWithBiometric).toHaveBeenCalledWith(undefined, expect.any(AbortSignal));
  });

  // ─── 4. handleBiometricLogin passes email when filled ──────────────────────
  it('keeps the passkey ceremony account-agnostic when email is filled', async () => {
    mockLoginWithBiometric.mockResolvedValue({ success: false, errorCode: 'cancelled' });
    const user = userEvent.setup();

    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByText('Sign in with a passkey')).toBeDefined();
    });

    // Set email value via fireEvent.change to avoid per-keystroke re-render issues.
    // Located by type rather than by label: the real HeroUI Input renders the
    // label in a sibling <label> element, and `input[type="email"]` is unique here.
    const emailInput = document.querySelector('input[type="email"]') as HTMLInputElement;
    expect(emailInput).not.toBeNull();
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.change(emailInput, { target: { value: 'alice@example.com' } });

    await user.click(screen.getByText('Sign in with a passkey'));

    expect(mockLoginWithBiometric).toHaveBeenCalledWith(undefined, expect.any(AbortSignal));
  });

  // ─── 5. Conditional mediation starts when tenant selected ──────────────────
  it('starts conditional mediation when tenant is selected and mediation is available', async () => {
    mockIsConditionalMediationAvailable.mockResolvedValue(true);
    mockStartConditionalAuthentication.mockResolvedValue(null);

    render(<LoginPage />);
    fireEvent.focus(document.querySelector('input[type="email"]') as HTMLInputElement);

    await waitFor(() => {
      expect(mockIsConditionalMediationAvailable).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(mockStartConditionalAuthentication).toHaveBeenCalledWith(
        expect.any(AbortSignal),
      );
    });
  });

  it('disables conditional autofill without disabling explicit passkey login', async () => {
    conditionalAutofillEnabled = false;
    mockIsConditionalMediationAvailable.mockResolvedValue(true);
    const user = userEvent.setup();

    render(<LoginPage />);
    fireEvent.focus(document.querySelector('input[type="email"]') as HTMLInputElement);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mockIsConditionalMediationAvailable).not.toHaveBeenCalled();
    expect(mockStartConditionalAuthentication).not.toHaveBeenCalled();

    await user.click(screen.getByText('Sign in with a passkey'));
    expect(mockLoginWithBiometric).toHaveBeenCalledWith(undefined, expect.any(AbortSignal));
  });

  // ─── 6. Conditional mediation aborted on unmount ───────────────────────────
  it('aborts conditional mediation on unmount', async () => {
    mockIsConditionalMediationAvailable.mockResolvedValue(true);
    // Keep the conditional auth pending so the abort ref stays active
    mockStartConditionalAuthentication.mockReturnValue(new Promise(() => {}));

    const abortSpy = vi.spyOn(AbortController.prototype, 'abort');

    const { unmount } = render(<LoginPage />);
    fireEvent.focus(document.querySelector('input[type="email"]') as HTMLInputElement);

    await waitFor(() => {
      expect(mockStartConditionalAuthentication).toHaveBeenCalled();
    });

    unmount();

    expect(abortSpy).toHaveBeenCalled();
    abortSpy.mockRestore();
  });

  it('aborts an explicit passkey attempt when the login page unmounts', async () => {
    let receivedSignal: AbortSignal | undefined;
    mockLoginWithBiometric.mockImplementation((_email, signal: AbortSignal) => {
      receivedSignal = signal;
      return new Promise(() => {});
    });
    const user = userEvent.setup();
    const { unmount } = render(<LoginPage />);

    await user.click(screen.getByText('Sign in with a passkey'));
    await waitFor(() => expect(receivedSignal).toBeDefined());
    unmount();

    expect(receivedSignal?.aborted).toBe(true);
  });

  // ─── 6b. StrictMode double-mount must net out to ONE credential request ────
  // Pre-fix, the mount effect fired the conditional flow twice per page load
  // (two /webauthn/auth-challenge POSTs, two stacked credential requests).
  it('starts conditional mediation exactly once under StrictMode double-mount', async () => {
    const { StrictMode } = await import('react');
    mockIsConditionalMediationAvailable.mockResolvedValue(true);
    mockStartConditionalAuthentication.mockReturnValue(new Promise(() => {}));

    render(
      <StrictMode>
        <LoginPage />
      </StrictMode>,
    );
    fireEvent.focus(document.querySelector('input[type="email"]') as HTMLInputElement);

    await waitFor(() => {
      expect(mockStartConditionalAuthentication).toHaveBeenCalled();
    });
    // Settle any second deferred start before counting
    await new Promise((r) => setTimeout(r, 20));

    expect(mockStartConditionalAuthentication).toHaveBeenCalledTimes(1);
  });

  // ─── 6c. Mount must never start a MODAL credential request ─────────────────
  // Only the conditional (silent, autofill-integrated) flow may run without a
  // user click. A modal request on mount pops a native OS passkey dialog.
  it('never starts a modal credential request on mount', async () => {
    mockIsConditionalMediationAvailable.mockResolvedValue(true);

    render(<LoginPage />);

    expect(mockStartConditionalAuthentication).not.toHaveBeenCalled();
    expect(mockLoginWithBiometric).not.toHaveBeenCalled();
  });

  // ─── 6d. No conditional request when mediation is unavailable ──────────────
  // Without conditional support, ANY mount-time credential request would be
  // modal — there must be none at all.
  it('starts no credential request at all when conditional mediation is unavailable', async () => {
    mockIsConditionalMediationAvailable.mockResolvedValue(false);

    render(<LoginPage />);
    fireEvent.focus(document.querySelector('input[type="email"]') as HTMLInputElement);

    await waitFor(() => {
      expect(mockIsConditionalMediationAvailable).toHaveBeenCalled();
    });
    await new Promise((r) => setTimeout(r, 20));

    expect(mockStartConditionalAuthentication).not.toHaveBeenCalled();
    expect(mockLoginWithBiometric).not.toHaveBeenCalled();
  });

  // ─── 7. Error toast when no passkey found ──────────────────────────────────
  it('maps the stable credential-not-found code without parsing English text', async () => {
    mockLoginWithBiometric.mockResolvedValue({
      success: false,
      error: 'Localized backend text',
      errorCode: 'AUTH_WEBAUTHN_CREDENTIAL_NOT_FOUND',
    });
    const user = userEvent.setup();

    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByText('Sign in with a passkey')).toBeDefined();
    });

    await user.click(screen.getByText('Sign in with a passkey'));

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        "We couldn't find a passkey for this account. Sign in with your password, then add a passkey in Settings.",
      );
    });
  });

  // Adults-only decision 2026-09-25: a passkey sign-in refused because the
  // account is under 18 is explained, not reported as a passkey failure.
  it('explains an adults-only refusal of a passkey sign-in in the server words', async () => {
    mockLoginWithBiometric.mockResolvedValue({
      success: false,
      error: 'Server: adults only.',
      errorCode: 'ACCOUNT_UNDER_MINIMUM_AGE',
    });
    const user = userEvent.setup();

    render(<LoginPage />);
    await waitFor(() => {
      expect(screen.getByText('Sign in with a passkey')).toBeDefined();
    });
    await user.click(screen.getByText('Sign in with a passkey'));

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith('Server: adults only.');
    });
    expect(mockToast.error).not.toHaveBeenCalledWith(expect.stringMatching(/passkey/i));
  });

  // A member whose session was ended for being under 18 is sent here with the
  // explanation already in AuthContext. Arriving must not wipe it: only typing
  // into the form clears a previous error.
  it('keeps the explanation a member arrives with until they change the form', async () => {
    authOverrides = { error: 'Server: adults only.' };

    render(<LoginPage />);

    expect(await screen.findByText('Server: adults only.')).toBeInTheDocument();
    expect(mockClearError).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'someone@example.com' } });
    await waitFor(() => expect(mockClearError).toHaveBeenCalled());
  });

  // ─── 8. Successful passkey login navigates to dashboard ────────────────────
  // Owner, 20 Nov 2026: a member with nowhere else to go lands on the dashboard.
  it('navigates to dashboard on successful passkey login', async () => {
    mockLoginWithBiometric.mockResolvedValue({ success: true });
    const user = userEvent.setup();

    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByText('Sign in with a passkey')).toBeDefined();
    });

    await user.click(screen.getByText('Sign in with a passkey'));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/test/dashboard', { replace: true });
    });
  });

  // The feed was the landing page from 5 Apr 2026 because a community can
  // switch its dashboard off. That community must still land somewhere real.
  it('navigates to the feed when the community has switched its dashboard off', async () => {
    modulesOff = ['dashboard'];
    mockLoginWithBiometric.mockResolvedValue({ success: true });
    const user = userEvent.setup();

    render(<LoginPage />);

    await waitFor(() => {
      expect(screen.getByText('Sign in with a passkey')).toBeDefined();
    });

    await user.click(screen.getByText('Sign in with a passkey'));

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/test/feed', { replace: true });
    });
    expect(mockNavigate).not.toHaveBeenCalledWith('/test/dashboard', expect.anything());
  });

  // ─── Email links survive sign-in (lib/auth-return.ts) ─────────────────────
  describe('returning to the page the member was sent from', () => {
    afterEach(() => {
      mockLocation.state = null;
      mockLocation.search = '';
      sessionStorage.clear();
    });

    async function signInWithPasskey() {
      mockLoginWithBiometric.mockResolvedValue({ success: true });
      const user = userEvent.setup();
      render(<LoginPage />);
      await waitFor(() => expect(screen.getByText('Sign in with a passkey')).toBeDefined());
      await user.click(screen.getByText('Sign in with a passkey'));
    }

    it('follows ?next= from an email link instead of the dashboard', async () => {
      mockLocation.search = '?next=%2Ftest%2Fexchanges%2F42%3Ftab%3Dchat';
      await signInWithPasskey();
      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/test/exchanges/42?tab=chat', { replace: true });
      });
      // Used, then forgotten, so a later ordinary sign-in goes to the dashboard.
      expect(sessionStorage.getItem('nexus_auth_return')).toBeNull();
    });

    it('keeps the destination for a sign-in that leaves the page (Google, SSO, two-step setup)', async () => {
      mockLocation.search = '?next=%2Ftest%2Fevents%2F9';
      render(<LoginPage />);
      await waitFor(() => {
        expect(JSON.parse(sessionStorage.getItem('nexus_auth_return') ?? '{}').path).toBe('/test/events/9');
      });
    });

    it('returns to a destination stored before a Google / SSO round trip', async () => {
      sessionStorage.setItem('nexus_auth_return', JSON.stringify({ path: '/test/messages/3', at: Date.now() }));
      await signInWithPasskey();
      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/test/messages/3', { replace: true });
      });
    });

    it('refuses an off-site ?next= and goes to the dashboard', async () => {
      mockLocation.search = '?next=https%3A%2F%2Fevil.test%2Fphish';
      await signInWithPasskey();
      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/test/dashboard', { replace: true });
      });
      expect(mockNavigate).not.toHaveBeenCalledWith(expect.stringContaining('evil'), expect.anything());
    });
  });

  it('accepts alphanumeric backup codes and normalises them before verification', async () => {
    authOverrides = {
      status: 'requires_2fa',
      twoFactorMethods: ['totp', 'backup_code'],
    };
    mockVerify2FA.mockResolvedValue(true);
    const user = userEvent.setup();
    render(<LoginPage />);

    await user.click(screen.getByLabelText('Use backup code instead'));
    fireEvent.change(screen.getByLabelText('Backup Code'), {
      target: { value: 'AB12-CD34' },
    });
    await user.click(screen.getByText('Verify'));

    await waitFor(() => {
      expect(mockVerify2FA).toHaveBeenCalledWith({
        code: 'AB12CD34',
        use_backup_code: true,
        trust_device: false,
      });
    });
  });

  it('hides trusted-device opt-in when tenant policy disables it', () => {
    authOverrides = {
      status: 'requires_2fa',
      twoFactorMethods: ['totp', 'backup_code'],
      twoFactorTrustDeviceAllowed: false,
    };

    render(<LoginPage />);

    expect(screen.queryByText(/Trust this device/)).toBeNull();
  });

  it('shows the configured trusted-device duration', () => {
    authOverrides = {
      status: 'requires_2fa',
      twoFactorMethods: ['totp'],
      twoFactorTrustDeviceAllowed: true,
      twoFactorTrustedDeviceDays: 14,
    };

    render(<LoginPage />);

    expect(screen.getByText('Trust this device for 14 days')).toBeDefined();
  });
});

// ─── Awaiting-approval sign-in outcome ──────────────────────────────────────
//
// 🔴 Before these tests this file had NO coverage of loginErrorCode at all, so
// nothing noticed that a member waiting for coordinator approval was shown a
// red "Sign-in failed. Please check your details and try again." — telling them
// they had mistyped something they had typed correctly. Approval-required is
// the DEFAULT for a new community, so that was the normal new-member
// experience. Reported from a live community on 2026-08-12.
describe('LoginPage — awaiting-approval sign-in outcome', () => {
  /** The generic copy AuthContext puts in `error` for any failed sign-in. */
  const GENERIC_FAILURE = "We couldn't sign you in. Please check your details and try again.";
  const PENDING_HEADLINE = "You're registered and waiting for approval";

  beforeEach(() => {
    vi.clearAllMocks();
    authOverrides = {};
    conditionalAutofillEnabled = true;
    passkeyAuthenticationEnabled = true;
    mockIsBiometricAvailable.mockResolvedValue(false);
    mockIsConditionalMediationAvailable.mockResolvedValue(false);
    mockStartConditionalAuthentication.mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
  });

  async function submitLogin(errorCode: string) {
    // `error` is what AuthContext exposes; `errorCode` is what login() returns
    // and what LoginPage keys its explanation panels off. Both are needed: the
    // alert box only renders when `error` is set.
    authOverrides = { error: GENERIC_FAILURE };
    mockLogin.mockResolvedValue({ success: false, errorCode });

    const user = userEvent.setup();
    render(<LoginPage />);

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'waiting@example.com' },
    });
    fireEvent.change(screen.getByLabelText('Password'), {
      target: { value: 'the-correct-password' },
    });
    await user.click(screen.getByText('Sign In'));
  }

  // A new member who reaches the login page from an emailed link and asks for a
  // fresh verification email: the new link keeps the page they were going to.
  it('sends the page the member was going to with a verification resend', async () => {
    const { api } = await import('@/lib/api');
    mockLocation.search = '?next=%2Ftest%2Fgroups%2F7';
    try {
      await submitLogin('AUTH_EMAIL_NOT_VERIFIED');
      fireEvent.click(await screen.findByText('Resend verification email'));
      await waitFor(() => {
        expect(api.post).toHaveBeenCalledWith(
          '/auth/resend-verification-by-email',
          { email: 'waiting@example.com', return_to: '/test/groups/7' },
          { skipAuth: true },
        );
      });
    } finally {
      mockLocation.search = '';
      sessionStorage.clear();
    }
  });

  it('leads with the real reason instead of "check your details"', async () => {
    await submitLogin('AUTH_ACCOUNT_PENDING_APPROVAL');

    await waitFor(() => {
      expect(screen.getByText(PENDING_HEADLINE)).toBeInTheDocument();
    });

    // The whole point: do not tell someone their correct details are wrong.
    expect(screen.queryByText(GENERIC_FAILURE)).not.toBeInTheDocument();
  });

  it('announces politely rather than as an error', async () => {
    await submitLogin('AUTH_ACCOUNT_PENDING_APPROVAL');

    await waitFor(() => {
      expect(screen.getByText(PENDING_HEADLINE)).toBeInTheDocument();
    });

    // role="status" not role="alert" — a screen reader should not hear this as
    // a failure either. Guards the calm treatment at the markup level, so a
    // restyle cannot quietly turn it back into an error.
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers a way back into the community instead of a dead end', async () => {
    // 🔴 The coordinator's actual words: a waiting member "would be better ...
    // to be able to see something, even the home page that they first saw".
    // Explaining the wait and then leaving them on a login form they cannot
    // pass is a dead end, and this is the NORMAL experience of joining a
    // community that approves members. The home page is public, so they could
    // always have looked around — nothing told them, or gave them the link.
    await submitLogin('AUTH_ACCOUNT_PENDING_APPROVAL');

    await waitFor(() => {
      expect(screen.getByText(PENDING_HEADLINE)).toBeInTheDocument();
    });

    // Scoped to the panel deliberately. The login page has always carried a
    // generic "Back to home" link at the very bottom, so an unscoped query
    // matches two elements — and that footer link is precisely the problem:
    // it is page chrome, nowhere near the message, and nothing connects it to
    // "you are waiting". What matters is that the way out sits INSIDE the
    // panel that just told them they cannot get in.
    const panel = screen.getByRole('status');
    const home = within(panel).getByText('Back to home');

    // tenantPath('/') — mocked to prefix '/test' in this suite.
    expect(home.closest('a')).toHaveAttribute('href', '/test/');

    // The contact route stays available as the fallback.
    expect(within(panel).getByText('Contact the community')).toBeInTheDocument();
  });

  it('still shows the generic failure for a genuinely bad sign-in', async () => {
    await submitLogin('AUTH_INVALID_CREDENTIALS');

    // Regression guard in the other direction: the calm treatment must apply
    // ONLY to pending approval. A wrong password must still say so, loudly.
    await waitFor(() => {
      expect(screen.getByText(GENERIC_FAILURE)).toBeInTheDocument();
    });

    expect(screen.queryByText(PENDING_HEADLINE)).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toBeInTheDocument();
  });
});

/**
 * The sign-in page is where a member whose invitation ran out ends up. It said
 * nothing to someone who had never chosen a password, and it offered "Create
 * one" to people who could not create anything (joining audit, November 2026).
 */
describe('LoginPage — someone who has just been invited', () => {
  const joiningIs = (joining?: string) => {
    tenantContextTenant = { id: 2, name: 'Test Tenant', slug: 'test', tagline: null, joining };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    authOverrides = {};
    tenantContextSlug = 'test';
    joiningIs();
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('test-session');
    vi.mocked(tokenManager.runIfSessionCurrent).mockImplementation(async (_expected, commit) => commit());
    vi.mocked(api.get).mockResolvedValue({ success: true, data: [] });
    mockIsBiometricAvailable.mockResolvedValue(false);
    mockIsConditionalMediationAvailable.mockResolvedValue(false);
  });
  afterEach(() => { cleanup(); });

  it('offers a way to choose a password beside "Forgot password?"', async () => {
    render(<LoginPage />);

    expect(await screen.findByText('First time signing in?')).toBeInTheDocument();
    const choose = screen.getByRole('link', { name: 'Choose your password' });
    expect(choose).toHaveAttribute('href', '/test/password/forgot?first=1');
    // It sits in a sentence, where colour alone does not show it is a link.
    expect(choose).toHaveClass('underline');
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/test/password/forgot');
  });

  it('open community: still offers everyone an account', async () => {
    render(<LoginPage />);
    expect(await screen.findByRole('link', { name: 'Create one' })).toHaveAttribute('href', '/test/register');
  });

  it('invite only: offers an account to someone with a code, not to everyone', async () => {
    joiningIs('invite_only');
    render(<LoginPage />);

    expect(await screen.findByText('Do you have an invite code?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create your account' })).toHaveAttribute('href', '/test/register');
    expect(screen.queryByText("Don't have an account?")).not.toBeInTheDocument();
  });

  it('closed: says so, and offers no account', async () => {
    joiningIs('closed');
    render(<LoginPage />);

    expect(await screen.findByText("This community isn't taking new members right now")).toBeInTheDocument();
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).not.toContain('/test/register');
  });
});
