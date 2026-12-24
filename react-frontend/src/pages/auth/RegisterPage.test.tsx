// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for RegisterPage
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import i18n from 'i18next';
import { render, screen, waitFor, userEvent } from '@/test/test-utils';
import { Route, Routes } from 'react-router-dom';

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock('@/lib/api', () => ({
  api: {
    get: apiMocks.get,
    post: apiMocks.post,
  },
  // 🔴 API_BASE is required even though this file never uses it.
  //
  // The sign-up page renders OAuthButtons and SsoButtons, which import API_BASE
  // from '@/lib/api'. Vitest throws when a mocked module omits an export that
  // something in the tree imports, and that throw took down the WHOLE render — the
  // container came back empty, so any assertion needing the full form failed while
  // step-1-only assertions passed. That is why this suite sat in
  // src/test/failing-suites.baseline.json rather than for any product reason.
  API_BASE: '/api',
  tokenManager: {
    getSessionGeneration: vi.fn(() => 'test-session'),
    runIfSessionCurrent: vi.fn(async (_expected: string | null, commit: () => unknown) => commit()),
    getTenantId: vi.fn(),
    clearTokens: vi.fn(),
    setTenantId: vi.fn(),
  },
}));

vi.mock('@/contexts', () => ({
  useAuth: vi.fn(() => ({
    user: null,
    status: 'idle',
    error: null,
    isAuthenticated: false,
    isLoading: false,
    register: vi.fn(),
    clearError: vi.fn(),
  })),
  useTenant: vi.fn(() => ({
    tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
    branding: { name: 'Test Community', logo_url: null },
    tenantSlug: 'test',
    tenantPath: (p: string) => `/test${p}`,
    isLoading: false,
    hasFeature: vi.fn(() => true),
    hasModule: vi.fn(() => true),
  })),

  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: vi.fn(() => ({
    user: null,
    status: 'idle',
    error: null,
    isAuthenticated: false,
    isLoading: false,
    register: vi.fn(),
    clearError: vi.fn(),
  })),
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: vi.fn(() => ({
    tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
    branding: { name: 'Test Community', logo_url: null },
    tenantSlug: 'test',
    tenantPath: (p: string) => `/test${p}`,
    isLoading: false,
    hasFeature: vi.fn(() => true),
    hasModule: vi.fn(() => true),
  })),
}));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/components/seo', () => ({ PageMeta: () => null }));
vi.mock('@/lib/motion', () => {  const motionProps = new Set(['variants', 'initial', 'animate', 'layout', 'transition', 'exit', 'whileHover', 'whileTap', 'whileInView', 'viewport']);  const filterMotion = (props: Record<string, unknown>) => {    const filtered: Record<string, unknown> = {};    for (const [k, v] of Object.entries(props)) {      if (!motionProps.has(k)) filtered[k] = v;    }    return filtered;  };  return {    motion: {      div: ({ children, ...props }: Record<string, unknown>) => <div {...filterMotion(props)}>{children}</div>,      form: ({ children, ...props }: Record<string, unknown>) => <form {...filterMotion(props)}>{children}</form>,    },    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,  };});

import { RegisterPage } from './RegisterPage';
import { tokenManager } from '@/lib/api';

describe('RegisterPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('test-session');
    vi.mocked(tokenManager.runIfSessionCurrent).mockImplementation(async (expected, commit) => (
      tokenManager.getSessionGeneration() === expected ? commit() : null
    ));
    apiMocks.get.mockImplementation((url: string) => {
      if (url === '/v2/auth/registration-info') {
        return Promise.resolve({
          success: true,
          data: {
            registration_mode: 'open',
            requires_invite_code: false,
            is_closed: false,
            can_register: true,
          },
        });
      }

      return Promise.resolve({
        success: true,
        data: [{ id: 2, name: 'Test Tenant', slug: 'test' }],
      });
    });
    apiMocks.post.mockResolvedValue({ success: true });
  });

  it('ignores delayed tenant discovery after session B replaces A', async () => {
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('account-a');
    let resolveTenants!: (value: { success: true; data: Array<{ id: number; name: string; slug: string }> }) => void;
    apiMocks.get.mockImplementation((url: string) => {
      if (url === '/v2/tenants') {
        return new Promise((resolve) => { resolveTenants = resolve; });
      }
      return Promise.resolve({ success: true, data: { registration_mode: 'open' } });
    });

    render(<RegisterPage />);
    await waitFor(() => expect(apiMocks.get).toHaveBeenCalledWith(
      '/v2/tenants',
      { skipAuth: true, skipTenant: true },
    ));
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('account-b');
    resolveTenants({ success: true, data: [{ id: 2, name: 'Stale Tenant', slug: 'stale' }] });
    await Promise.resolve();

    expect(tokenManager.setTenantId).not.toHaveBeenCalled();
  });

  it('renders without crashing', async () => {
    render(<RegisterPage />);
    expect(await screen.findByRole('button', { name: /create account/i })).toBeInTheDocument();
  });

  it("opens with the community's welcome: its colour, logo and tagline", async () => {
    render(<RegisterPage />);
    expect(await screen.findByTestId('community-welcome')).toBeInTheDocument();
  });

  it('shows link to login page', () => {
    render(<RegisterPage />);
    expect(screen.getByText(/already have an account/i)).toBeInTheDocument();
  });

  it('marks phone and location as required without initial phone error styling', async () => {
    render(<RegisterPage />);

    const locationInput = await screen.findByLabelText(/location/i);
    const phoneInput = await screen.findByLabelText(/phone number/i);

    expect(locationInput).toBeRequired();
    expect(phoneInput).toBeRequired();
    expect(phoneInput).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('says so when the email address has no @, instead of staying silent', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);

    const email = await screen.findByLabelText(/^email/i);
    await user.type(email, 'nora-at-example');
    await user.tab();
    expect(await screen.findByText("That email address doesn't look right.")).toBeInTheDocument();
    expect(email).toHaveAttribute('aria-invalid', 'true');

    await user.clear(email);
    await user.type(email, 'nora@example.org');
    await user.tab();
    expect(screen.queryByText("That email address doesn't look right.")).not.toBeInTheDocument();
  });

  it('keeps focus and typed letters in the location box when the place search loads', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);

    await user.click(await screen.findByLabelText(/location/i));
    // Type straight away, before the lazy place search has loaded.
    await user.keyboard('Gal');

    await waitFor(() => {
      const active = document.activeElement as HTMLInputElement | null;
      expect(active?.tagName).toBe('INPUT');
      expect(active?.value).toBe('Gal');
    });
    // Typing carries on in whichever box now has focus.
    await user.keyboard('way');
    expect((document.activeElement as HTMLInputElement).value).toBe('Galway');
  });

  it('shows closed registration instructions and hides the registration submit button', async () => {
    apiMocks.get.mockImplementation((url: string) => {
      if (url === '/v2/auth/registration-info') {
        return Promise.resolve({
          success: true,
          data: {
            registration_mode: 'closed',
            requires_invite_code: false,
            is_closed: true,
            can_register: false,
          },
        });
      }

      return Promise.resolve({
        success: true,
        data: [{ id: 2, name: 'Test Tenant', slug: 'test' }],
      });
    });

    render(<RegisterPage />);

    expect(await screen.findByText(/isn't taking new members right now/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: /isn't taking new members right now/i })).toBeInTheDocument();
    // What to do next, and who to ask: one name for the person who approves (a coordinator).
    expect(screen.getByText(/get in touch with a coordinator for this community/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create account/i })).not.toBeInTheDocument();
  });

  it.each(['open', 'invite_only'])('says so instead of showing the form when a community has no room left (%s)', async (mode) => {
    apiMocks.get.mockImplementation((url: string) => Promise.resolve(
      url === '/v2/auth/registration-info'
        ? {
            success: true,
            data: {
              registration_mode: mode,
              requires_invite_code: mode === 'invite_only',
              is_closed: false,
              // Stays true for older phone apps; only `joining` knows there is no room.
              can_register: true,
              joining: 'closed',
            },
          }
        : { success: true, data: [{ id: 2, name: 'Test Tenant', slug: 'test' }] }
    ));

    render(<RegisterPage />);

    expect(await screen.findByRole('heading', { level: 1, name: /isn't taking new members right now/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create account/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/first name/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/invite code/i)).not.toBeInTheDocument();
  });

  it('withholds the registration form when registration status cannot be checked', async () => {
    apiMocks.get.mockImplementation((url: string) => {
      if (url === '/v2/auth/registration-info') {
        return Promise.reject(new Error('registration policy unavailable'));
      }

      return Promise.resolve({
        success: true,
        data: [{ id: 2, name: 'Test Tenant', slug: 'test' }],
      });
    });

    render(<RegisterPage />);

    expect(await screen.findByText(/couldn't check whether this community is open to new members/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create account/i })).not.toBeInTheDocument();
  });

  it('thanks a new member by first name once they have joined', () => {
    const title = i18n.t('register.success_title', { ns: 'auth', name: 'Nora' });

    expect(title).toBe("Thank you, Nora — you're nearly there");
    // The voice guide: no "Registration Successful!" system voice at the moment someone joins.
    expect(title).not.toMatch(/registration|successful/i);
  });

  it('prominently reminds new registrants to check junk or spam for the verification email', () => {
    const message = i18n.t('register.verify_email_body', {
      ns: 'auth',
      email: 'sam@example.org',
    });

    // The reminder stays in bold, and says where to look in plain words.
    expect(message).toContain("<strong>If you can't see it, have a look in your junk or spam folder.</strong>");
    expect(message).toContain('<strong>sam@example.org</strong>');
  });

  /**
   * 🔴 Regression guard for the two faults a coordinator reported doing a real
   * sign-up (Minehead & Coast, 2026-08-12), fixed in 0e01d325f. Until this suite was
   * un-quarantined on 2026-08-13 the fix had NO coverage at all.
   *
   * 1. The consent tickbox rendered at 12px (`size="sm"` -> `size-3` in our wrapper)
   *    and was reported as "almost invisible" on desktop and iOS. A control carrying
   *    legal weight must not be the smallest thing on the page.
   * 2. Opening Terms or Privacy in the same tab wiped the whole four-step form,
   *    because every answer lives in component state. They must open in a new tab.
   *    Deliberately NOT solved by persisting the form: this step holds the password.
   */
  it('keeps the consent tickbox legible and opens the policy links in a new tab', async () => {
    const { container } = render(<RegisterPage />);

    // Our Checkbox wrapper maps size -> a Tailwind class on the control element:
    // sm => size-3 (12px), lg => size-5 (20px). Assert on the rendered markup,
    // because that is the only thing that proves what a member actually sees.
    await waitFor(() => {
      expect(container.querySelector('input[type="checkbox"]')).not.toBeNull();
    });
    expect(container.innerHTML).toContain('size-5');
    expect(container.innerHTML).not.toContain('size-3');

    // Every policy link on this page opens in a new tab, with the safe rel.
    const policyLinks = Array.from(container.querySelectorAll('a'))
      .filter((a) => /\/(terms|privacy)$/.test(a.getAttribute('href') ?? ''));
    expect(policyLinks.length).toBeGreaterThan(0);
    for (const link of policyLinks) {
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel') ?? '').toContain('noopener');
    }
  });
});

// A member sent to sign up from the login page with somewhere to go (an emailed
// link) keeps that destination through sign-up — see lib/auth-return.ts.
describe('RegisterPage — keeping the page the member was going to', () => {
  afterEach(() => {
    window.history.pushState({}, '', '/');
    sessionStorage.clear();
  });

  it('keeps ?next= on the "Sign in" link and remembers it', async () => {
    window.history.pushState({}, '', '/test/register?next=%2Ftest%2Fgroups%2F7');
    render(<RegisterPage />);
    const link = await screen.findByRole('link', { name: 'Sign in' });
    expect(link.getAttribute('href')).toBe('/test/login?next=%2Ftest%2Fgroups%2F7');
    await waitFor(() => {
      expect(JSON.parse(sessionStorage.getItem('nexus_auth_return') ?? '{}').path).toBe('/test/groups/7');
    });
  });

  it('sends an already signed-in member on to that page', async () => {
    const { useAuth } = await import('@/contexts/AuthContext');
    vi.mocked(useAuth).mockReturnValue({
      user: { id: 1 }, status: 'authenticated', error: null, isAuthenticated: true, isLoading: false,
      register: vi.fn(), clearError: vi.fn(),
    } as unknown as ReturnType<typeof useAuth>);
    window.history.pushState({}, '', '/test/register?next=%2Ftest%2Fgroups%2F7');
    try {
      // Routes, as in the app: leaving the page unmounts it.
      render(
        <Routes>
          <Route path="/test/register" element={<RegisterPage />} />
          <Route path="*" element={<p>Somewhere else</p>} />
        </Routes>,
      );
      await screen.findByText('Somewhere else');
      expect(window.location.pathname + window.location.search).toBe('/test/groups/7');
    } finally {
      vi.mocked(useAuth).mockReset();
      vi.mocked(useAuth).mockReturnValue({
        user: null, status: 'idle', error: null, isAuthenticated: false, isLoading: false,
        register: vi.fn(), clearError: vi.fn(),
      } as unknown as ReturnType<typeof useAuth>);
    }
  });
});

/**
 * Joining audit, November 2026: people who had been invited opened this form,
 * were asked for a code nobody had given them, and saw a grey button that did
 * not say why. They already had an account, because an administrator had added
 * them.
 */
describe('RegisterPage — an invite only community', () => {
  const originalWidth = window.innerWidth;
  const setWidth = (width: number) => {
    Object.defineProperty(window, 'innerWidth', { value: width, configurable: true, writable: true });
  };
  const communityIs = (mode: 'open' | 'invite_only' | 'closed') => {
    apiMocks.get.mockImplementation((url: string) => Promise.resolve(url === '/v2/auth/registration-info'
      ? {
          success: true,
          data: {
            registration_mode: mode,
            requires_invite_code: mode === 'invite_only',
            is_closed: mode === 'closed',
            can_register: mode !== 'closed',
          },
        }
      : { success: true, data: [{ id: 2, name: 'Test Tenant', slug: 'test' }] }));
  };
  const codeCheckAnswers = (answer: () => Promise<unknown>) => {
    apiMocks.post.mockImplementation((url: string) => (
      url === '/v2/auth/validate-invite' ? answer() : Promise.resolve({ success: true })
    ));
  };
  const codeWorks = () => codeCheckAnswers(() => Promise.resolve({ success: true, data: { valid: true, reason: null } }));
  const codeChecks = () => apiMocks.post.mock.calls.filter(([url]) => url === '/v2/auth/validate-invite');

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tokenManager.getSessionGeneration).mockReturnValue('test-session');
    vi.mocked(tokenManager.runIfSessionCurrent).mockImplementation(async (_expected, commit) => commit());
    communityIs('invite_only');
    codeWorks();
  });
  afterEach(() => {
    setWidth(originalWidth);
    vi.unstubAllGlobals();
  });

  it('tells someone who was emailed an invitation that they already have an account', async () => {
    render(<RegisterPage />);

    expect(await screen.findByText('Did you get an invitation email?')).toBeInTheDocument();
    expect(screen.getByText(/you already have an account\. You don't need this form or a code/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose your password' })).toHaveAttribute('href', '/test/password/forgot?first=1');
  });

  it.each(['open', 'closed'] as const)('%s community: says so there too, without talking about codes', async (mode) => {
    communityIs(mode);
    render(<RegisterPage />);

    expect(await screen.findByText('Did you get an invitation email?')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Choose your password' })).toHaveAttribute('href', '/test/password/forgot?first=1');
    expect(screen.queryByText(/a code/)).not.toBeInTheDocument();
  });

  it('says a code is needed, instead of "if you received one"', async () => {
    render(<RegisterPage />);

    expect(await screen.findByText(/This community is invite only, so you need a code to sign up/)).toBeInTheDocument();
    expect(screen.queryByText(/If you received an invite code/)).not.toBeInTheDocument();
  });

  it('says why the button is grey until the code has been accepted', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);

    const why = 'Enter your invite code to carry on.';
    expect(await screen.findByText(why)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^invite code/i), 'GOODCODE');
    await user.tab();
    await waitFor(() => expect(screen.queryByText(why)).not.toBeInTheDocument());
  });

  it('checks the code again when another community is picked, because a code belongs to one', async () => {
    const { useTenant } = await import('@/contexts/TenantContext');
    vi.mocked(useTenant).mockReturnValue({
      tenant: null,
      branding: { name: 'Project NEXUS', logo_url: null },
      tenantSlug: null,
      tenantPath: (p: string) => p,
      isLoading: false,
      hasFeature: () => true,
      hasModule: () => true,
    } as unknown as ReturnType<typeof useTenant>);
    try {
      apiMocks.get.mockImplementation((url: string) => Promise.resolve(url === '/v2/auth/registration-info'
        ? { success: true, data: { registration_mode: 'invite_only', requires_invite_code: true, can_register: true } }
        : { success: true, data: [{ id: 2, name: 'Riverside', slug: 'riverside' }, { id: 3, name: 'Hillside', slug: 'hillside' }] }));
      const user = userEvent.setup();
      const { container } = render(<RegisterPage />);
      const pick = async (id: string) => {
        const picker = await waitFor(() => {
          const select = Array.from(container.querySelectorAll('select')).find((s) => s.textContent?.includes('Hillside'));
          expect(select).toBeDefined();
          return select as HTMLSelectElement;
        });
        await user.selectOptions(picker, id);
      };

      await pick('2');
      await user.type(await screen.findByLabelText(/^invite code/i), 'GOODCODE');
      await user.tab();
      await waitFor(() => expect(codeChecks()).toHaveLength(1));

      await pick('3');
      await user.click(await screen.findByLabelText(/^invite code/i));
      await user.tab();
      await waitFor(() => expect(codeChecks()).toHaveLength(2));
    } finally {
      vi.mocked(useTenant).mockReset();
      vi.mocked(useTenant).mockReturnValue({
        tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
        branding: { name: 'Test Community', logo_url: null },
        tenantSlug: 'test',
        tenantPath: (p: string) => `/test${p}`,
        isLoading: false,
        hasFeature: () => true,
        hasModule: () => true,
      } as unknown as ReturnType<typeof useTenant>);
    }
  });

  it('does not offer Google or single sign-on, which cannot carry a code', async () => {
    const fetchMock = vi.fn((url: string) => Promise.resolve({
      ok: true,
      json: () => Promise.resolve(url.includes('/sso/')
        ? { success: true, providers: [{ key: 'council', display_name: 'the Council', preset: 'entra' }] }
        : { success: true, providers: ['google'] }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = render(<RegisterPage />);
    await screen.findByText('Did you get an invitation email?');
    await waitFor(() => expect(screen.getByLabelText(/^invite code/i)).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /google/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /the Council/ })).not.toBeInTheDocument();
    unmount();

    // The same page where anyone may join still has them.
    communityIs('open');
    render(<RegisterPage />);
    expect(await screen.findByRole('button', { name: /google/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /the Council/ })).toBeInTheDocument();
  });

  describe('on a phone, one step at a time', () => {
    beforeEach(() => { setWidth(375); });

    const continueButton = () => screen.findByRole('button', { name: /^continue$/i });

    it('lets you press Continue as soon as a code is typed, checks it, and moves on', async () => {
      const user = userEvent.setup();
      render(<RegisterPage />);

      expect(await continueButton()).toBeDisabled();
      await user.type(screen.getByLabelText(/^invite code/i), 'goodcode');
      expect(await continueButton()).toBeEnabled();
      await user.click(await continueButton());

      expect(await screen.findByLabelText(/first name/i)).toBeInTheDocument();
      expect(apiMocks.post).toHaveBeenCalledWith('/v2/auth/validate-invite', { code: 'GOODCODE' }, { skipAuth: true });
      // Pressing Continue also leaves the box, which checks the code too. The
      // server allows ten checks a minute, so one press must not use two.
      expect(codeChecks()).toHaveLength(1);
    });

    it('stays put and says so when the code does not work', async () => {
      codeCheckAnswers(() => Promise.resolve({ success: true, data: { valid: false, reason: 'expired' } }));
      const user = userEvent.setup();
      render(<RegisterPage />);

      await user.type(await screen.findByLabelText(/^invite code/i), 'OLDCODE1');
      await user.click(await continueButton());

      expect(await screen.findByText(/That invite code isn't working/)).toBeInTheDocument();
      expect(screen.queryByLabelText(/first name/i)).not.toBeInTheDocument();
    });

    it.each([
      ['the server says "too many checks"', () => Promise.resolve({ success: false, code: 'RATE_LIMIT_EXCEEDED', error: 'x' })],
      ['the connection drops', () => Promise.reject(new Error('offline'))],
    ])('says the code could not be checked when %s', async (_why, answer) => {
      codeCheckAnswers(answer);
      const user = userEvent.setup();
      render(<RegisterPage />);

      await user.type(await screen.findByLabelText(/^invite code/i), 'GOODCODE');
      await user.click(await continueButton());

      expect(await screen.findByText("We couldn't check that code just now. Please wait a minute, then try again.")).toBeInTheDocument();
      // The code itself may be fine: do not call it wrong, and let them try again.
      expect(screen.queryByText(/That invite code isn't working/)).not.toBeInTheDocument();
      expect(codeChecks()).toHaveLength(1);

      codeWorks();
      await user.click(await continueButton());
      expect(await screen.findByLabelText(/first name/i)).toBeInTheDocument();
      expect(codeChecks()).toHaveLength(2);
    });
  });
});
