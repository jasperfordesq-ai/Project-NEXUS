// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for SettingsPage
 *
 * Note: SettingsPage imports 15+ HeroUI components and 15+ Lucide icons.
 * We mock @/components/ui and lucide-react to keep compilation fast.
 */

import React from 'react';
import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';

// The disable-two-factor dialog uses HeroUI's InputOTP. Behind it, input-otp
// polls document.elementFromPoint on a timer once the field has been focused
// (password-manager badge detection). jsdom has no layout and leaves that
// function undefined, so the timer throws AFTER the test that typed a code has
// finished and Vitest reports an unhandled error that reds the whole shard.
// The stub lives here, not in the shared setup: axe-core also branches on this
// function, and a global stub made the caring-community a11y suite report a
// false aria-hidden-focus violation. Each test file has its own jsdom document.
if (typeof document.elementFromPoint !== 'function') {
  Object.defineProperty(document, 'elementFromPoint', {
    writable: true,
    configurable: true,
    value: () => null,
  });
}

const webPushMocks = vi.hoisted(() => ({
  subscribe: vi.fn().mockResolvedValue(true),
  unsubscribe: vi.fn().mockResolvedValue(true),
  refresh: vi.fn().mockResolvedValue(undefined),
}));

const tenantGateMocks = vi.hoisted(() => ({
  hasFeature: vi.fn(() => true),
  hasModule: vi.fn((_module: string) => true),
}));

vi.mock('@/hooks/useWebPush', () => ({
  useWebPush: () => ({
    isSupported: true,
    permission: 'granted',
    isSubscribed: true,
    isPending: false,
    error: null,
    ...webPushMocks,
  }),
}));

// ── Mock @/components/ui before any imports ────────────────────────────────────
// SettingsPage imports Modal/ModalContent/… from '@/components/ui/Modal', Tabs/Tab from
// '@/components/ui/Tabs' and useDisclosure from '@/components/ui/useDisclosure' — none of them
// through the barrel. Vitest resolves mocks per specifier, so this factory was dead for all three
// and the real HeroUI components plus the real useDisclosure were what rendered. The factory is a
// full replacement (it spreads nothing from the original), so the same one is registered on every
// specifier the page actually imports; the extra exports a direct path does not use are harmless.
// This is declared as a hoisted function so the vi.mock calls below can reference it.
async function settingsUiMock() {
  const R = await import('react');
  const noop = () => R.createElement(R.Fragment, null);
  const useDisclosureMock = () => {
    const [isOpen, setIsOpen] = R.useState(false);
    const onOpen = R.useCallback(() => setIsOpen(true), []);
    const onClose = R.useCallback(() => setIsOpen(false), []);
    const onOpenChange = R.useCallback((open: boolean) => setIsOpen(open), []);
    return { isOpen, onOpen, onClose, onOpenChange };
  };
  return {
    GlassCard: ({ children, className }: { children: ReactNode; className?: string }) =>
      R.createElement('div', { 'data-testid': 'glass-card', className }, children),
    Button: ({ children, onPress, isDisabled, isLoading, type, ...rest }: Record<string, unknown>) =>
      R.createElement('button', {
        onClick: onPress as () => void,
        disabled: Boolean(isDisabled || isLoading),
        type: (type as string) || 'button',
        'aria-label': rest['aria-label'] as string | undefined,
        'data-testid': rest['data-testid'] as string | undefined,
      }, (isLoading ? 'Loading...' : children) as ReactNode),
    ButtonGroup: ({ children }: { children: ReactNode }) => R.createElement('div', null, children),
    Input: ({ label, value, onChange, onValueChange, placeholder, type, name }: Record<string, unknown>) =>
      R.createElement('input', {
        'aria-label': label as string,
        value: value as string ?? '',
        // Forward both handlers: HeroUI Input supports `onValueChange` too, and the
        // shared SecurityConfirmationModal uses it.
        onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
          (onChange as React.ChangeEventHandler<HTMLInputElement> | undefined)?.(e);
          (onValueChange as ((v: string) => void) | undefined)?.(e.target.value);
        },
        placeholder: placeholder as string,
        type: (type as string) || 'text',
        name: name as string,
      }),
    Textarea: ({ label, value, onChange, placeholder }: Record<string, unknown>) =>
      R.createElement('textarea', {
        'aria-label': label as string,
        value: value as string ?? '',
        onChange: onChange as React.ChangeEventHandler<HTMLTextAreaElement>,
        placeholder: placeholder as string,
      }),
    Switch: ({ children, isSelected, onValueChange }: Record<string, unknown>) =>
      R.createElement('label', null,
        R.createElement('input', {
          type: 'checkbox',
          checked: Boolean(isSelected),
          onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
            (onValueChange as ((v: boolean) => void) | undefined)?.(e.target.checked),
        }),
        children as ReactNode,
      ),
    Avatar: noop,
    Tabs: ({ children, selectedKey, onSelectionChange }: Record<string, unknown>) =>
      R.createElement('div', { role: 'tablist' },
        R.Children.map(children as ReactNode, (child) => {
          if (!R.isValidElement(child)) return child;
          return R.cloneElement(child, {
            onSelect: () => (onSelectionChange as ((key: React.Key) => void) | undefined)?.(child.key ?? ''),
            isSelected: child.key === selectedKey,
          } as Record<string, unknown>);
        }),
      ),
    Tab: ({ children, title, onSelect, isSelected }: Record<string, unknown>) =>
      R.createElement('button', { role: 'tab', onClick: onSelect, 'aria-selected': Boolean(isSelected) },
        R.createElement('span', null, title as ReactNode),
        children as ReactNode,
      ),
    Select: ({ children, label }: Record<string, unknown>) =>
      R.createElement('div', { 'aria-label': label as string }, children as ReactNode),
    SelectItem: ({ children }: { children: ReactNode }) => R.createElement('div', null, children),
    Modal: ({ children, isOpen }: Record<string, unknown>) =>
      isOpen ? R.createElement('div', { role: 'dialog' }, children as ReactNode) : null,
    ModalContent: ({ children }: { children: ((onClose: () => void) => ReactNode) | ReactNode }) =>
      R.createElement('div', null, typeof children === 'function' ? (children as (c: () => void) => ReactNode)(vi.fn()) : children as ReactNode),
    ModalHeader: ({ children }: { children: ReactNode }) => R.createElement('div', null, children),
    ModalBody: ({ children }: { children: ReactNode }) => R.createElement('div', null, children),
    ModalFooter: ({ children }: { children: ReactNode }) => R.createElement('div', null, children),
    Chip: ({ children }: { children: ReactNode }) => R.createElement('span', null, children),
    ToggleButtonGroup: ({ children, ...rest }: Record<string, unknown>) =>
      R.createElement('div', { role: 'radiogroup', 'aria-label': rest['aria-label'] as string | undefined }, children as ReactNode),
    ToggleButton: ({ children }: { children: ReactNode }) =>
      R.createElement('button', { type: 'button' }, children),
    Spinner: noop,
    useDisclosure: useDisclosureMock,
  };
}

vi.mock('@/components/ui', settingsUiMock);
vi.mock('@/components/ui/Modal', settingsUiMock);
vi.mock('@/components/ui/Tabs', settingsUiMock);
vi.mock('@/components/ui/useDisclosure', settingsUiMock);
// The tabs import UI components by direct path, so a barrel-only override is
// dead for them. SafeguardingTab and ProfileTab both take Textarea this way.
vi.mock('@/components/ui/Textarea', settingsUiMock);
// Same reason: SafeguardingTab's support-level pickers became HeroUI Selects
// (2026-08-07) imported by direct path, which killed the barrel Select and
// SelectItem overrides here. Mock the direct path rather than switching the
// source to a barrel import — that would fight the file's own convention.
vi.mock('@/components/ui/Select', settingsUiMock);

// ── Mock lucide-react icons ───────────────────────────────────────────────────
vi.mock('lucide-react', () => {
  const Icon = () => null;
  return {
    User: Icon, Bell: Icon, Shield: Icon, Save: Icon, Camera: Icon,
    Mail: Icon, Lock: Icon, Smartphone: Icon, Key: Icon, LogOut: Icon,
    Trash2: Icon, Settings: Icon, AlertTriangle: Icon, Eye: Icon, EyeOff: Icon,
    Phone: Icon, Building2: Icon, Search: Icon, MessageSquare: Icon, Trophy: Icon,
    CreditCard: Icon, Download: Icon, FileText: Icon, RefreshCw: Icon, Monitor: Icon,
    QrCode: Icon, ShieldCheck: Icon, ShieldOff: Icon, Copy: Icon, CheckCircle: Icon,
    Info: Icon, FileCheck: Icon, Upload: Icon, PenLine: Icon, Ban: Icon, Scale: Icon,
    Sparkles: Icon, Calendar: Icon, Users: Icon, Globe: Icon, ChevronRight: Icon,
  };
});

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn().mockResolvedValue({ success: true, data: {} }),
    post: vi.fn().mockResolvedValue({ success: true }),
    put: vi.fn().mockResolvedValue({ success: true }),
    delete: vi.fn().mockResolvedValue({ success: true }),
    upload: vi.fn().mockResolvedValue({ success: true, data: { avatar_url: '/new-avatar.png' } }),
  },
  tokenManager: { getTenantId: vi.fn() },
}));

vi.mock('@/lib/webauthn', () => ({
  confirmWebAuthnSecurity: vi.fn().mockResolvedValue({ success: false }),
  getWebAuthnStatus: vi.fn(),
}));

// Stable references — CRITICAL: useAuth/useTenant/useToast must return the SAME object
// reference on every call to prevent useEffect dependency loops.
// SettingsPage's main useEffect has [user, ...loadFns] deps — if user changes reference
// on each render, the effect fires infinitely.
vi.mock('@/contexts', () => {
  const mockUser = {
    id: 1,
    first_name: 'Test',
    last_name: 'User',
    name: 'Test User',
    phone: '123456789',
    tagline: 'Hello world',
    bio: 'A test bio',
    location: 'Dublin',
    avatar: null,
    profile_type: 'individual',
    organization_name: '',
    has_2fa_enabled: false,
    email: 'test.user@example.test',
  };
  const mockLogout = vi.fn();
  const mockRefreshUser = vi.fn();
  const mockAuthResult = { user: mockUser, isAuthenticated: true, logout: mockLogout, refreshUser: mockRefreshUser };

  const mockTenantResult = {
    tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: tenantGateMocks.hasFeature,
    hasModule: tenantGateMocks.hasModule,
  };

  const mockToastSuccess = vi.fn();
  const mockToastError = vi.fn();
  const mockToastInfo = vi.fn();
  const mockToastWarning = vi.fn();
  const mockToastResult = { success: mockToastSuccess, error: mockToastError, info: mockToastInfo, warning: mockToastWarning };

  return {
    useAuth: vi.fn(() => mockAuthResult),
    useTenant: vi.fn(() => mockTenantResult),
    useToast: vi.fn(() => mockToastResult),
    useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
    useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
    usePusher: () => ({ channel: null, isConnected: false }),
    usePusherOptional: () => null,
    useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
    readStoredConsent: () => null,
    useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
    useFeature: vi.fn(() => true),
    useModule: vi.fn(() => true),
  };
});

vi.mock('@/hooks', () => ({
  usePageTitle: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logError: vi.fn(),
}));

vi.mock('@/lib/helpers', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/helpers')>();
  return {
    ...actual,
    resolveAvatarUrl: vi.fn((url: string) => url || '/default-avatar.png'),
    formatRelativeTime: vi.fn(() => '2 hours ago'),
  };
});

vi.mock('@/components/location', () => ({
  PlaceAutocompleteInput: ({ label, placeholder, value, onChange }: {
    label: string;
    placeholder: string;
    value: string;
    onChange: (val: string) => void;
  }) => (
    <input
      data-testid="place-autocomplete"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

vi.mock('@/components/location/PlaceAutocompleteInput', () => ({
  PlaceAutocompleteInput: ({ label, placeholder, value, onChange }: {
    label: string;
    placeholder: string;
    value: string;
    onChange: (val: string) => void;
  }) => (
    <input
      data-testid="place-autocomplete"
      aria-label={label}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  ),
}));

// Stable t function — defined once in factory scope to prevent identity change on re-render.
// SettingsPage has loadSessions with [t] as useCallback dep → unstable t causes infinite loop.
vi.mock('react-i18next', () => {
  const settingsTranslations: Record<string, string> = {
    'header.title': 'Settings',
    'header.subtitle': 'Manage your account preferences',
    'tabs.profile': 'Profile',
    'tabs.notifications': 'Notifications',
    'tabs.privacy': 'Privacy',
    'tabs.security': 'Security',
    'tabs.skills': 'Skills',
    'tabs.availability': 'Availability',
    'tabs.linked': 'Linked Accounts',
    'tabs.connected_accounts': 'Connected Accounts',
    'tabs.safeguarding': 'Safeguarding',
    'tabs.translation': 'Translation',
    'profile.section_title': 'Profile Information',
    'profile.first_name': 'First Name',
    'profile.last_name': 'Last Name',
    'save_changes': 'Save Changes',
    'unsaved_changes.title': 'Unsaved Changes',
    'unsaved_changes.message': 'Unsaved changes will be lost.',
    'unsaved_changes.leave': 'Leave Anyway',
    'unsaved_changes.stay': 'Stay',
    'privacy_sections.title': 'Privacy Settings',
    'privacy_load_failed': "We couldn't load your privacy settings",
  };
  const stableTFn = (key: string, opts?: Record<string, unknown> | string): string => {
    if (typeof opts === 'object' && opts !== null && 'fallbackValue' in opts) {
      return opts.fallbackValue as string;
    }
    return settingsTranslations[key] ?? key;
  };
  const stableI18n = { language: 'en', changeLanguage: () => Promise.resolve() };
  return {
    initReactI18next: { type: '3rdParty', init: vi.fn() },
    useTranslation: () => ({ t: stableTFn, i18n: stableI18n }),
  };
});

vi.mock('dompurify', () => ({
  default: {
    addHook: vi.fn(),
    sanitize: vi.fn((html: string) => html),
  },
}));

vi.mock('@/components/security/BiometricSettings', () => ({
  BiometricSettings: () => null,
}));

vi.mock('@/components/skills/SkillSelector', () => ({
  SkillSelector: () => null,
}));

vi.mock('@/components/availability/AvailabilityGrid', () => ({
  AvailabilityGrid: () => null,
}));

vi.mock('@/components/subaccounts/SubAccountsManager', () => ({
  SubAccountsManager: () => null,
}));

vi.mock('@/components/LanguageSwitcher', () => ({
  LanguageSwitcher: () => null,
}));

// Mock framer-motion — IMPORTANT: use a stable MotionDiv component, NOT a Proxy that
// creates a new component class on each property access. React tracks component identity;
// a new class per render causes unmount/remount cycles → infinite effect loops.
vi.mock('@/lib/motion', async () => {
  const R = await import('react');
  const MOTION_PROPS = new Set(['variants', 'initial', 'animate', 'exit', 'layout', 'whileHover', 'whileTap', 'transition', 'whileInView', 'viewport', 'layoutId']);
  const MotionDiv = R.forwardRef(({ children, ...props }: Record<string, unknown>, ref: R.Ref<HTMLDivElement>) => {
    const safe: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(props)) {
      if (!MOTION_PROPS.has(k)) safe[k] = v;
    }
    return R.createElement('div', { ...safe, ref }, children as R.ReactNode);
  });
  MotionDiv.displayName = 'MotionDiv';
  return {
    motion: { div: MotionDiv, section: MotionDiv, span: MotionDiv, p: MotionDiv, ul: MotionDiv, li: MotionDiv },
    AnimatePresence: ({ children }: { children: R.ReactNode }) => R.createElement(R.Fragment, null, children),
  };
});

import { SettingsPage } from './SettingsPage';
import { api } from '@/lib/api';
import { confirmWebAuthnSecurity, getWebAuthnStatus } from '@/lib/webauthn';
import { useAuth, useToast } from '@/contexts';

/** What /webauthn/status says about how this member can confirm it is them. */
function confirmationMethods(password: boolean) {
  return {
    registered: false,
    count: 0,
    confirmation_methods: { password, totp: false, passkey: false },
  } as unknown as Awaited<ReturnType<typeof getWebAuthnStatus>>;
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <MemoryRouter>
      {children}
    </MemoryRouter>
  );
}

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getWebAuthnStatus).mockResolvedValue(confirmationMethods(true));
    tenantGateMocks.hasFeature.mockReturnValue(true);
    tenantGateMocks.hasModule.mockReturnValue(true);
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url.includes('/v2/users/me/notifications')) {
        return Promise.resolve({
          success: true,
          data: {
            email_messages: true,
            email_listings: true,
            email_digest: false,
            email_connections: true,
            email_transactions: true,
            email_reviews: true,
            email_gamification: false,
            push_enabled: true,
          },
        });
      }
      if (url.includes('/v2/users/me/preferences')) {
        return Promise.resolve({
          success: true,
          data: {
            privacy: {
              privacy_profile: 'members',
              privacy_search: true,
            },
          },
        });
      }
      if (url.includes('/v2/users/me/match-preferences')) {
        return Promise.resolve({
          success: true,
          data: {
            notification_frequency: 'monthly',
            notify_hot_matches: true,
            notify_mutual_matches: true,
          },
        });
      }
      if (url.includes('/v2/users/me/consent')) {
        return Promise.resolve({ success: true, data: [] });
      }
      if (url.includes('/v2/auth/2fa/status')) {
        return Promise.resolve({
          success: true,
          data: { enabled: false, backup_codes_remaining: 0 },
        });
      }
      if (url.includes('/v2/notifications/settings')) {
        return Promise.resolve({
          success: true,
          data: { global_frequency: 'off', per_group: [], per_thread: [] },
        });
      }
      if (url.includes('/v2/users/me/sessions')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: {} });
    });
  });

  it('renders the page heading and description', () => {
    render(<SettingsPage />, { wrapper: Wrapper });
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByText('Manage your account preferences')).toBeInTheDocument();
  });

  it('shows tab navigation with Profile, Notifications, Privacy, Security', () => {
    render(<SettingsPage />, { wrapper: Wrapper });
    expect(screen.getByRole('tab', { name: 'Profile' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Privacy' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Security' })).toBeInTheDocument();
  });

  it('clears local authentication after disabling two-factor authentication', async () => {
    const originalGet = vi.mocked(api.get).getMockImplementation()!;
    vi.mocked(api.get).mockImplementation((url: string) => url.includes('/v2/auth/2fa/status')
      ? Promise.resolve({ success: true, data: { enabled: true, backup_codes_remaining: 10 } })
      : originalGet(url));
    vi.mocked(api.post).mockResolvedValueOnce({ success: true, data: {} });
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });
    await user.click(screen.getByRole('tab', { name: 'Security' }));
    await user.click(await screen.findByRole('button', { name: 'twofa_disable' }));
    await user.type(screen.getByLabelText('twofa_confirm_password'), 'CurrentPassword!123');
    // Turning the factor off needs the current authenticator code as well as
    // the password; the confirm button stays disabled until both are present.
    expect(screen.getByRole('button', { name: 'twofa_disable_confirm' })).toBeDisabled();
    const codeInput = document.querySelector('input[name="disable-code"]');
    expect(codeInput).not.toBeNull();
    await user.type(codeInput as HTMLInputElement, '123456');
    await user.click(screen.getByRole('button', { name: 'twofa_disable_confirm' }));
    await waitFor(() => expect(useAuth().logout).toHaveBeenCalledOnce());
    expect(api.post).toHaveBeenCalledWith('/v2/auth/2fa/disable', { password: 'CurrentPassword!123', code: '123456' });
  });

  it('asks for a fresh confirmation before enrolling an authenticator and sends its token (E-035 F-170)', async () => {
    vi.mocked(confirmWebAuthnSecurity)
      // No recent passkey sign-in: the silent attempt is refused.
      .mockResolvedValueOnce({ success: false, errorCode: 'SECURITY_CONFIRMATION_REQUIRED' })
      .mockResolvedValueOnce({ success: true, securityConfirmationToken: 'conf-tok', expiresIn: 300 });
    vi.mocked(api.post).mockResolvedValueOnce({
      success: true,
      data: { secret: 'S', qr_code_url: 'otpauth://x', manual_entry_key: 'S' },
    });
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });
    await user.click(screen.getByRole('tab', { name: 'Security' }));
    await user.click(await screen.findByRole('button', { name: 'twofa_enable' }));

    // Setup must NOT be called before the member confirms it is them.
    expect(api.post).not.toHaveBeenCalledWith('/v2/auth/2fa/setup', expect.anything());
    await user.type(await screen.findByLabelText('passkey_security_confirm_password'), 'CurrentPassword!123');
    await user.click(screen.getByRole('button', { name: 'passkey_security_confirm_action' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/v2/auth/2fa/setup',
      { security_confirmation_token: 'conf-tok' },
    ));
    expect(confirmWebAuthnSecurity).toHaveBeenLastCalledWith({ current_password: 'CurrentPassword!123' });
  });

  // F-611 (E-121): a member who joined with Google has no password. Every place
  // that asked for one now explains and offers "Set a password" (the existing
  // reset email) instead of a password box they cannot fill in.
  describe('a member without a password (F-611)', () => {
    beforeEach(() => {
      vi.mocked(getWebAuthnStatus).mockResolvedValue(confirmationMethods(false));
    });

    it('offers "Set a password" instead of a password box when turning on two-factor', async () => {
      vi.mocked(confirmWebAuthnSecurity)
        .mockResolvedValueOnce({ success: false, errorCode: 'SECURITY_CONFIRMATION_REQUIRED' });
      const user = userEvent.setup();
      render(<SettingsPage />, { wrapper: Wrapper });
      await user.click(screen.getByRole('tab', { name: 'Security' }));
      await user.click(await screen.findByRole('button', { name: 'twofa_enable' }));

      expect(await screen.findByText('twofa_needs_password')).toBeInTheDocument();
      expect(screen.queryByLabelText('passkey_security_confirm_password')).not.toBeInTheDocument();
      // Found in the E-121 browser walk-through: the box still said "Confirm
      // Your Password" above this, to a member who has none.
      expect(screen.queryByText('twofa_confirm_password')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'set_password_action' }));
      await waitFor(() => expect(api.post).toHaveBeenCalledWith(
        '/auth/forgot-password',
        { email: 'test.user@example.test' },
      ));
      expect(await screen.findByText('set_password_sent')).toBeInTheDocument();
      expect(api.post).not.toHaveBeenCalledWith('/v2/auth/2fa/setup', expect.anything());
    });

    it('offers "Set a password" in place of "Change password"', async () => {
      const user = userEvent.setup();
      render(<SettingsPage />, { wrapper: Wrapper });
      await user.click(screen.getByRole('tab', { name: 'Security' }));
      expect(await screen.findByText('set_password_title')).toBeInTheDocument();
      expect(screen.queryByText('change_password')).not.toBeInTheDocument();
    });

    it('explains that deleting the account here needs a password first', async () => {
      const user = userEvent.setup();
      render(<SettingsPage />, { wrapper: Wrapper });
      await user.click(screen.getByRole('tab', { name: 'Security' }));
      await screen.findByText('set_password_title');
      await user.click(screen.getByRole('button', { name: 'delete_account' }));

      expect(await screen.findByText('delete_modal.needs_password')).toBeInTheDocument();
      expect(screen.queryByLabelText('password.current')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'set_password_action' })).toBeInTheDocument();
    });
  });

  // E-145 react-01: a refused deletion said only "please try again", so a
  // member who mistyped their password was never told so, and trying again
  // within the minute is also refused by the server's rate limit.
  it('shows the server reason when deleting the account is refused', async () => {
    vi.mocked(api.delete).mockResolvedValueOnce({
      success: false,
      error: 'That password is not correct.',
      code: 'INVALID_PASSWORD',
    });
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });
    await user.click(screen.getByRole('tab', { name: 'Security' }));
    await user.click(await screen.findByRole('button', { name: 'delete_account' }));
    await user.type(await screen.findByPlaceholderText('delete_modal.placeholder'), 'DELETE');
    await user.type(screen.getByLabelText('password.current'), 'WrongPassword!1');
    await user.click(screen.getByRole('button', { name: 'delete_modal.submit' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(
      '/v2/users/me',
      { body: { password: 'WrongPassword!1' } },
    ));
    const { error } = vi.mocked(useToast)();
    await waitFor(() => expect(error).toHaveBeenCalledWith('toasts.delete_failed', 'That password is not correct.'));
  });

  it('shows the server reason when a profile photo is refused', async () => {
    vi.mocked(api.upload).mockResolvedValueOnce({
      success: false,
      error: 'Please choose another file.',
      code: 'UPLOAD_FAILED',
    });
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });
    await user.upload(
      await screen.findByLabelText('profile.upload_photo_aria'),
      new File(['photo'], 'me.png', { type: 'image/png' }),
    );

    const { error } = vi.mocked(useToast)();
    await waitFor(() => expect(error).toHaveBeenCalledWith('toasts.upload_failed', 'Please choose another file.'));
  });

  it('shows the server reason when turning off marketing email is refused', async () => {
    const loadSettings = vi.mocked(api.get).getMockImplementation();
    vi.mocked(api.get).mockImplementation((url: string, options?: Parameters<typeof api.get>[1]) => {
      if (url.includes('/v2/users/me/consent')) {
        return Promise.resolve({ success: true, data: [{ consent_type_slug: 'marketing_email', given: true }] });
      }
      return loadSettings ? loadSettings(url, options) : Promise.resolve({ success: true, data: null });
    });
    vi.mocked(api.put).mockResolvedValueOnce({
      success: false,
      error: 'Too many changes. Wait a minute and try again.',
      code: 'RATE_LIMITED',
    });
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });
    await user.click(screen.getByRole('tab', { name: 'Notifications' }));
    const toggle = await screen.findByRole('switch', { name: 'notification_prefs.marketing_emails' });
    await waitFor(() => expect(toggle).toBeChecked());
    await user.click(toggle);

    await waitFor(() => expect(api.put).toHaveBeenCalledWith(
      '/v2/users/me/consent',
      { slug: 'marketing_email', given: false },
    ));
    const { error } = vi.mocked(useToast)();
    await waitFor(() => expect(error).toHaveBeenCalledWith(
      'toasts.marketing_consent_failed',
      'Too many changes. Wait a minute and try again.',
    ));
  });

  // The enrolment flow moved to the shared TwoFactorEnrolment component
  // (also used by the onboarding "Protect your account" step). Settings must
  // still take a member from confirmation to their backup codes.
  it('finishes enrolment through the shared flow and shows the backup codes once', async () => {
    vi.mocked(confirmWebAuthnSecurity)
      .mockResolvedValueOnce({ success: false, errorCode: 'SECURITY_CONFIRMATION_REQUIRED' })
      .mockResolvedValueOnce({ success: true, securityConfirmationToken: 'conf-tok', expiresIn: 300 });
    vi.mocked(api.post).mockImplementation((url: string) => {
      if (url === '/v2/auth/2fa/setup') {
        return Promise.resolve({ success: true, data: { secret: 'SECRETKEY123', qr_code_url: 'data:image/png;base64,AAAA' } });
      }
      if (url === '/v2/auth/2fa/verify') {
        return Promise.resolve({ success: true, data: { backup_codes: ['AAAA-1111', 'BBBB-2222'] } });
      }
      return Promise.resolve({ success: true });
    });
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });
    await user.click(screen.getByRole('tab', { name: 'Security' }));
    await user.click(await screen.findByRole('button', { name: 'twofa_enable' }));
    await user.type(await screen.findByLabelText('passkey_security_confirm_password'), 'CurrentPassword!123');
    await user.click(screen.getByRole('button', { name: 'passkey_security_confirm_action' }));

    // The key is shown in groups of four, as authenticator apps show it.
    expect(await screen.findByText('SECR ETKE Y123')).toBeInTheDocument();
    const codeInput = document.querySelector('input[name="twofa-enrol-code"]');
    expect(codeInput).not.toBeNull();
    await user.type(codeInput as HTMLInputElement, '654321');
    await user.click(screen.getByRole('button', { name: 'twofa_verify_enable' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith(
      '/v2/auth/2fa/verify',
      { code: '654321', security_confirmation_token: 'conf-tok' },
    ));
    expect(await screen.findByText('AAAA-1111')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'backup_codes_copy' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'backup_codes_saved' }));
    await waitFor(() => expect(screen.queryByText('AAAA-1111')).not.toBeInTheDocument());
  });

  it('hides Profile and Notifications tabs when their modules are disabled', () => {
    tenantGateMocks.hasModule.mockImplementation((module: string) => !['profile', 'notifications'].includes(module));

    render(<SettingsPage />, { wrapper: Wrapper });

    expect(screen.queryByRole('tab', { name: 'Profile' })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Notifications' })).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Privacy' })).toBeInTheDocument();
    expect(screen.queryByText('Profile Information')).not.toBeInTheDocument();
  });

  it('shows Profile Information section by default', () => {
    render(<SettingsPage />, { wrapper: Wrapper });
    expect(screen.getByText('Profile Information')).toBeInTheDocument();
  });

  it('shows profile form fields', () => {
    render(<SettingsPage />, { wrapper: Wrapper });
    expect(screen.getByLabelText('First Name')).toBeInTheDocument();
    expect(screen.getByLabelText('Last Name')).toBeInTheDocument();
  });

  it('shows Save Changes button on profile tab', () => {
    render(<SettingsPage />, { wrapper: Wrapper });
    expect(screen.getByText('Save Changes')).toBeInTheDocument();
  });

  it('populates form with user data', () => {
    render(<SettingsPage />, { wrapper: Wrapper });
    const firstNameInput = screen.getByLabelText('First Name') as HTMLInputElement;
    expect(firstNameInput.value).toBe('Test');
    const lastNameInput = screen.getByLabelText('Last Name') as HTMLInputElement;
    expect(lastNameInput.value).toBe('User');
  });

  it('loads tab-specific APIs only when that tab is opened', async () => {
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });

    expect(vi.mocked(api.get).mock.calls.some(([url]) => String(url).includes('/users/me/notifications'))).toBe(false);
    expect(vi.mocked(api.get).mock.calls.some(([url]) => String(url).includes('/users/me/preferences'))).toBe(false);
    expect(vi.mocked(api.get).mock.calls.some(([url]) => String(url).includes('/users/me/sessions'))).toBe(false);

    await user.click(screen.getByRole('tab', { name: 'Notifications' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/v2/users/me/notifications'));
    expect(vi.mocked(api.get).mock.calls.some(([url]) => String(url).includes('/users/me/preferences'))).toBe(false);
    expect(vi.mocked(api.get).mock.calls.some(([url]) => String(url).includes('/users/me/sessions'))).toBe(false);
  });

  it('restores the server-backed profile snapshot when changes are discarded', async () => {
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });

    const firstName = screen.getByLabelText('First Name') as HTMLInputElement;
    await user.clear(firstName);
    await user.type(firstName, 'Changed');
    expect(firstName.value).toBe('Changed');

    await user.click(screen.getByRole('tab', { name: 'Notifications' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.click(screen.getByText('Leave Anyway'));
    await user.click(screen.getByRole('tab', { name: 'Profile' }));

    expect((screen.getByLabelText('First Name') as HTMLInputElement).value).toBe('Test');
  });

  it('reconciles the browser push subscription when notification changes are discarded', async () => {
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });

    await user.click(screen.getByRole('tab', { name: 'Notifications' }));
    const pushToggle = await screen.findByRole('switch', { name: 'notification_prefs.enable_push' });
    await user.click(pushToggle);
    await waitFor(() => expect(webPushMocks.unsubscribe).toHaveBeenCalled());

    await user.click(screen.getByRole('tab', { name: 'Profile' }));
    await user.click(screen.getByText('Leave Anyway'));

    await waitFor(() => expect(webPushMocks.subscribe).toHaveBeenCalled());
  });

  // Adults-only decision 2026-09-25: the server refuses a date of birth under
  // 18 with 422 DATE_OF_BIRTH_UNDER_MINIMUM_AGE on field date_of_birth. The
  // reason belongs on that field, not only in a toast that disappears.
  it('shows a DATE_OF_BIRTH_UNDER_MINIMUM_AGE refusal against the date-of-birth field', async () => {
    const user = userEvent.setup();
    vi.mocked(api.put).mockResolvedValueOnce({
      success: false,
      code: 'DATE_OF_BIRTH_UNDER_MINIMUM_AGE',
      error: 'Server: must be 18.',
      errors: [{ code: 'DATE_OF_BIRTH_UNDER_MINIMUM_AGE', message: 'Server: must be 18.', field: 'date_of_birth' }],
    });
    render(<SettingsPage />, { wrapper: Wrapper });

    const firstName = screen.getByLabelText('First Name') as HTMLInputElement;
    await user.type(firstName, 'x');
    await user.click(screen.getByText('Save Changes'));

    expect(await screen.findByText('Server: must be 18.')).toBeInTheDocument();
  });

  it('saves all notification groups through the atomic endpoint', async () => {
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper: Wrapper });

    await user.click(screen.getByRole('tab', { name: 'Notifications' }));
    await waitFor(() => expect(screen.getByText('save_preferences')).toBeInTheDocument());
    await user.click(screen.getByText('save_preferences'));

    await waitFor(() => expect(api.put).toHaveBeenCalledWith(
      '/v2/users/me/notification-settings',
      expect.objectContaining({
        notifications: expect.any(Object),
        match_preferences: expect.objectContaining({ notification_frequency: 'monthly' }),
        digest_frequency: 'off',
      }),
    ));
  });

  it('keeps the visible tab synchronized with browser history', async () => {
    const user = userEvent.setup();
    function BackButton() {
      const go = useNavigate();
      return <button onClick={() => go(-1)}>Go back</button>;
    }

    render(
      <MemoryRouter
        initialEntries={['/settings?tab=privacy', '/settings?tab=security']}
        initialIndex={1}
      >
        <BackButton />
        <SettingsPage />
      </MemoryRouter>,
    );

    await user.click(screen.getByText('Go back'));
    await waitFor(() => expect(screen.getByText('Privacy Settings')).toBeInTheDocument());
  });
});
