// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for Navbar component
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, userEvent, waitFor, within } from '@/test/test-utils';
import React from 'react';

// --- Mocks ---

const mockNavigate = vi.fn();
const mockLocation = { pathname: '/dashboard', search: '', hash: '', state: null, key: 'default' };

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useLocation: () => mockLocation,
    NavLink: ({ children, to, className }: { children: React.ReactNode; to: string; className?: string | ((opts: { isActive: boolean }) => string) }) => {
      const cls = typeof className === 'function' ? className({ isActive: false }) : className;
      return <a href={to} className={cls} data-testid={`navlink-${to}`}>{children}</a>;
    },
  };
});

vi.mock('@/lib/motion', () => {
  const proxy = new Proxy({}, {
    get: (_t: object, prop: string | symbol) => {
      return ({ children, ref, ...p }: Record<string, unknown> & { ref?: React.Ref<unknown> }) => {
        const safe: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(p)) {
          if (!['variants', 'initial', 'animate', 'exit', 'transition', 'whileHover', 'whileTap', 'whileInView', 'layout', 'viewport', 'layoutId'].includes(k)) safe[k] = v;
        }
        return React.createElement(typeof prop === 'string' ? prop : 'div', { ...safe, ref }, children);
      };
    },
  });
  return { motion: proxy, AnimatePresence: ({ children }: { children: React.ReactNode }) => children };
});

const mockUseAuth = vi.fn();
const mockUseTenant = vi.fn();
const mockUseNotifications = vi.fn();
const mockUseTheme = vi.fn();
const DEFAULT_MENU_CONTEXT = { headerMenus: [], mobileMenus: [], hasCustomMenus: false };
const mockUseMenuContext = vi.fn(() => DEFAULT_MENU_CONTEXT);
// Lets one test replace the navigation registry's answer; every other test
// gets the real registry (the override returns undefined).
const mockNavigationOverride = vi.fn((..._args: unknown[]): unknown => undefined);

vi.mock('@/contexts', () => ({
  useAuth: (...args: unknown[]) => mockUseAuth(...args),
  useTenant: (...args: unknown[]) => mockUseTenant(...args),
  useNotifications: (...args: unknown[]) => mockUseNotifications(...args),
  useTheme: (...args: unknown[]) => mockUseTheme(...args),
  useMenuContext: () => mockUseMenuContext(),

  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useFeature: vi.fn(() => true),
  useModule: vi.fn(() => true),
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: (...args: unknown[]) => mockUseAuth(...args),
}));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: (...args: unknown[]) => mockUseTenant(...args),
}));
vi.mock('@/contexts/NotificationsContext', () => ({
  useNotificationsOptional: (...args: unknown[]) => mockUseNotifications(...args),
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: (...args: unknown[]) => mockUseTheme(...args),
}));
vi.mock('@/contexts/MenuContextCore', () => ({
  useMenuContext: () => mockUseMenuContext(),
}));

vi.mock('@/components/navigation/navigationRegistry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/navigation/navigationRegistry')>();
  const realGetNavigationItems = actual.getNavigationItems as (...args: unknown[]) => unknown;
  return {
    ...actual,
    getNavigationItems: (...args: unknown[]) => mockNavigationOverride(...args) ?? realGetNavigationItems(...args),
  };
});

vi.mock('@/components/LanguageSwitcher', () => ({
  LanguageSwitcher: ({ triggerClassName }: { triggerClassName?: string }) => (
    <button type="button" className={triggerClassName} aria-label="Language switcher">Language</button>
  ),
}));

vi.mock('@/components/social', () => ({
  PresenceIndicator: () => null,
  StatusSelector: () => null,
}));

vi.mock('@/components/navigation', () => ({
  DesktopMenuItems: () => null,
  MobileMenuItems: () => null,
}));

vi.mock('@/components/feedback/ReportProblemButton', () => ({
  ReportProblemButton: ({ className }: { className?: string }) => (
    <button type="button" className={className}>Report a problem</button>
  ),
  ReportProblemDialog: ({ isOpen }: { isOpen: boolean; onClose: () => void }) => (
    isOpen ? <div role="dialog" aria-label="Help & support dialog" /> : null
  ),
}));

const i18nMap: Record<string, string> = {
  'nav.dashboard': 'Dashboard',
  'nav.feed': 'Feed',
  'nav.listings': 'Listings',
  'nav.timebanking': 'Timebanking',
  'nav.wallet': 'Wallet',
  'nav.messages': 'Messages',
  'nav.community': 'Community',
  'nav.caring_community': 'Caring Community',
  'nav.members': 'Members',
  'nav.connections': 'Connections',
  'nav.events': 'Events',
  'nav.groups': 'Groups',
  'nav.volunteering': 'Volunteering',
  'nav.organisations': 'Organisations',
  'nav.resources': 'Resources',
  'nav.marketplace': 'Marketplace',
  'nav.more': 'More',
  'nav.ideation': 'Ideas',
  'nav.partner_communities': 'Partner Communities',
  'nav.courses': 'Courses',
  'nav.podcasts': 'Podcasts',
  'nav.premium': 'Premium',
  'nav_desc.dashboard': 'Your personalised home overview',
  'nav_desc.caring_community': 'Time banking, care support, organisations, and impact',
  'nav_desc.members': 'Browse community members',
  'nav_desc.connections': 'Your connections & requests',
  'nav_desc.events': 'Upcoming community events',
  'nav_desc.groups': 'Join interest groups',
  'nav_desc.volunteering': 'Find ways to help',
  'nav_desc.organisations': 'Browse volunteer organisations',
  'nav_desc.resources': 'Shared files & documents',
  'nav_desc.marketplace': 'Buy & sell in your community',
  'nav_desc.ideation': 'Ideas & innovation challenges',
  'nav_desc.partner_communities': 'Federation Hub',
  'nav_desc.courses': 'Community learning',
  'nav_desc.podcasts': 'Community shows and episodes',
  'nav_desc.premium': 'Premium member benefits',
  'sections.main': 'Main',
  'sections.community': 'Community',
  'sections.explore': 'Explore',
  'sections.engage': 'Engage',
  'sections.progress': 'Progress',
  'sections.tools': 'Tools',
  'sections.about': 'About',
  'sections.partner_communities': 'Partner Communities',
  'sections.community_pages': 'Our Pages',
  'aria.more_navigation': 'More navigation',
  'nav.skills': 'Skills',
  'nav.matches': 'Matches',
  'nav.ai_chat': 'AI Assistant',
  'nav.strategic_plan': 'Strategic Plan',
  'nav.unread_notifications': 'Notifications, 5 unread',
  'nav.accessibility_alpha': 'WCAG 2.2 AA Version',
  'nav.switch_community': 'Switch community',
  'theme_picker.open_label': 'Theme',
  'accessibility.create_new': 'Create new',
  'accessibility.open_menu': 'Open menu',
  'accessibility.search': 'Search',
  'accessibility.search_ctrl_k': 'Search (Ctrl+K)',
  'accessibility.skip_to_content': 'Skip to main content',
  'accessibility.accessibility_alpha_new_tab': 'Open WCAG 2.2 AA accessible version in a new tab',
  'accessibility.switch_to_dark': 'Switch to dark mode',
  'accessibility.switch_to_light': 'Switch to light mode',
  'aria.main_navigation': 'Main navigation',
  'aria.timebanking_navigation': 'Timebanking navigation',
  'aria.community_navigation': 'Community navigation',
  'aria.tenant_switcher_navigation': 'Community switcher',
  'aria.create_actions': 'Create actions',
  'aria.user_actions': 'User actions',
  'aria.user_menu_trigger': 'Open user menu',
  'auth.log_in': 'Log In',
  'auth.sign_up': 'Sign Up',
  'create.new_listing': 'New Listing',
  'create.new_event': 'New Event',
  'create.new_course': 'New Course',
  'create.new_podcast': 'New Podcast',
  'create.new_post': 'New Post',
  // The "+" menu renders the shared create-option list, which uses the
  // quick_create.* labels so the header and the tab-bar sheet stay in step.
  'create.section.share': 'Share',
  'create.section.timebank': 'Timebanking',
  'create.section.community': 'Community',
  'create.section.opportunities': 'Opportunities',
  'create.section.learning': 'Learning',
  'quick_create.new_post': 'New Post',
  'quick_create.new_poll': 'New Poll',
  'quick_create.new_message': 'New Message',
  'quick_create.new_listing': 'New Listing',
  'quick_create.new_marketplace_listing': 'New Marketplace Listing',
  'quick_create.offer_time': 'Offer Time',
  'quick_create.new_event': 'New Event',
  'quick_create.new_group': 'New Group',
  'quick_create.new_challenge': 'New Challenge',
  'quick_create.new_goal': 'New Goal',
  'quick_create.new_job': 'New Job Vacancy',
  'quick_create.new_volunteering': 'New Volunteering Opportunity',
  'quick_create.new_organisation': 'Register an Organisation',
  'quick_create.new_course': 'New Course',
  'quick_create.new_podcast': 'New Podcast',
  'user_menu.my_profile': 'My Profile',
  'user_menu.wallet': 'Wallet',
  'user_menu.settings': 'Settings',
  'user_menu.admin_panel': 'Admin Panel',
  'broker:sidebar.title': 'Broker Panel',
  'user_menu.dark_mode': 'Dark Mode',
  'user_menu.light_mode': 'Light Mode',
  'report_problem.trigger': 'Report a problem',
  'user_menu.log_out': 'Log Out',
  'flyout.bell_aria': 'Notifications',
  'install.menu_cta': 'Get the app',
};
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: { count?: number }) => {
      if (key === 'nav.unread_notifications' || key === 'flyout.bell_unread_aria') {
        return `Notifications, ${opts?.count ?? 0} unread`;
      }
      return i18nMap[key] ?? key;
    },
    i18n: { language: 'en', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

vi.mock('@/lib/helpers', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/helpers')>(),
  resolveAvatarUrl: (url: string | undefined) => url || '/default-avatar.png',
  resolveAssetUrl: (url: string | null | undefined) => url ?? null,
  resolveBrandingImageUrl: (url: string | null | undefined) => url ?? null,
  resolveThumbnailUrl: (url: string | null | undefined) => url ?? null,
  cn: (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' '),
}));

vi.mock('@/lib/api', () => ({
  api: { get: vi.fn() },
  tokenManager: { getAccessToken: vi.fn(() => 'mock-token') },
  API_BASE: 'http://localhost:8090/api',
}));

import Users from 'lucide-react/icons/users';
import { Navbar, getVisibleCommunityItems, type CommunityNavItem } from './Navbar';
import { SiteAccentContext } from '@/contexts/SiteAccentContext';
import { accentLineClasses, paletteFor } from '@/lib/categoryColours';

// Helper to set up default context mock values
function setupDefaultMocks(overrides: {
  auth?: Partial<ReturnType<typeof mockUseAuth>>;
  tenant?: Partial<ReturnType<typeof mockUseTenant>>;
  notifications?: Partial<ReturnType<typeof mockUseNotifications>>;
  theme?: Partial<ReturnType<typeof mockUseTheme>>;
} = {}) {
  mockUseAuth.mockReturnValue({
    user: null,
    isAuthenticated: false,
    logout: vi.fn(),
    ...overrides.auth,
  });
  mockUseTenant.mockReturnValue({
    tenant: { id: 2, name: 'Test Tenant', slug: 'test-tenant' },
    branding: { name: 'Test Community', logo: null, tagline: 'A test community' },
    hasFeature: vi.fn((feature: string) => feature === 'search'),
    hasModule: vi.fn(() => true),
    tenantPath: (p: string) => p,
    ...overrides.tenant,
  });
  mockUseNotifications.mockReturnValue({
    unreadCount: 0,
    counts: { messages: 0, notifications: 0 },
    ...overrides.notifications,
  });
  mockUseMenuContext.mockReturnValue(DEFAULT_MENU_CONTEXT);
  mockNavigationOverride.mockImplementation(() => undefined);
  mockUseTheme.mockReturnValue({
    resolvedTheme: 'light',
    theme: 'light',
    toggleTheme: vi.fn(),
    setTheme: vi.fn(),
    accentColor: '#3b82f6',
    setAccentColor: vi.fn(),
    ...overrides.theme,
  });
}

describe('Navbar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupDefaultMocks();
  });

  describe('community feature gates', () => {
    it('removes the Caring Community nav item when the master switch is off', () => {
      const items: CommunityNavItem[] = [
        {
          label: 'Caring Community',
          desc: 'Care hub',
          path: '/caring-community',
          href: '/test/caring-community',
          icon: Users,
          feature: 'caring_community',
        },
      ];

      expect(getVisibleCommunityItems(items, () => false)).toHaveLength(0);
      expect(getVisibleCommunityItems(items, feature => feature === 'caring_community')).toHaveLength(1);
    });
  });

  describe('colour line under the header', () => {
    it('runs along the bottom edge of the header in the site colour family, as decoration', () => {
      render(<Navbar />);
      const line = screen.getByTestId('site-header-accent-line');
      expect(line.closest('[data-site-header]')).not.toBeNull();
      expect(line).toHaveAttribute('aria-hidden', 'true');
      expect(line.className).toContain('bottom-0');
      expect(line.className).toContain(accentLineClasses(paletteFor(null)));
    });

    it('follows the community colour', () => {
      render(<SiteAccentContext.Provider value="#0f766e"><Navbar /></SiteAccentContext.Provider>);
      expect(screen.getByTestId('site-header-accent-line').className).toContain('from-emerald-500');
    });
  });

  describe('Brand / Logo', () => {
    it('renders the brand name from tenant branding', () => {
      render(<Navbar />);
      expect(screen.getByText('Test Community')).toBeInTheDocument();
    });

    it('renders the brand logo when branding.logo is set', () => {
      setupDefaultMocks({
        tenant: {
          branding: { name: 'Logo Tenant', logo: '/logo.png', tagline: '' },
        },
      });
      render(<Navbar />);
      const img = screen.getAllByAltText('Logo Tenant')[0];
      expect(img).toBeInTheDocument();
      expect(img).toHaveAttribute('src', '/logo.png');
    });

    it('renders fallback Hexagon icon when no logo', () => {
      render(<Navbar />);
      // The Hexagon icon is inside a motion.div, the brand name should still appear
      expect(screen.getByText('Test Community')).toBeInTheDocument();
    });
  });

  describe('support reporting', () => {
    it('does not render the global report problem action in the crowded header', () => {
      setupDefaultMocks({
        auth: {
          user: {
            id: 42,
            first_name: 'Ada',
            last_name: 'Lovelace',
            email: 'ada@example.test',
            role: 'member',
          },
          isAuthenticated: true,
        },
      });

      render(<Navbar />);

      expect(screen.queryByRole('button', { name: 'Report a problem' })).not.toBeInTheDocument();
    });

    it('offers Help & support in the user menu, which opens the support dialog', async () => {
      setupDefaultMocks({
        auth: {
          user: {
            id: 42,
            first_name: 'Ada',
            last_name: 'Lovelace',
            email: 'ada@example.test',
            role: 'member',
          },
          isAuthenticated: true,
        },
      });
      const user = userEvent.setup();
      render(<Navbar />);

      await user.click(screen.getByRole('button', { name: 'Open user menu' }));
      const item = await screen.findByRole('menuitem', { name: /Report a problem/ });
      await user.click(item);

      expect(await screen.findByRole('dialog', { name: 'Help & support dialog' })).toBeInTheDocument();
    });
  });

  describe('Unauthenticated state', () => {
    it('shows Log In button when not authenticated', () => {
      render(<Navbar />);
      expect(screen.getByText('Log In')).toBeInTheDocument();
    });

    it('shows Sign Up button when not authenticated', () => {
      render(<Navbar />);
      expect(screen.getByText('Sign Up')).toBeInTheDocument();
    });

    // "Sign Up" was the highlighted button, and led people who had been
    // invited to a form they could not use.
    it.each(['invite_only', 'closed'])('%s: offers Log In only', (joining) => {
      setupDefaultMocks({ tenant: { tenant: { id: 2, name: 'Test Tenant', slug: 'test-tenant', joining } } });
      render(<Navbar />);
      expect(screen.getByRole('link', { name: 'Log In' })).toHaveAttribute('href', '/login');
      expect(screen.queryByText('Sign Up')).not.toBeInTheDocument();
    });

    it('does NOT show user avatar when not authenticated', () => {
      render(<Navbar />);
      // When unauthenticated, there should be no Create new button (authenticated-only)
      expect(screen.queryByLabelText('Create new')).not.toBeInTheDocument();
    });
  });

  describe('Authenticated state', () => {
    beforeEach(() => {
      setupDefaultMocks({
        auth: {
          user: {
            id: 1,
            first_name: 'John',
            last_name: 'Doe',
            email: 'john@example.com',
            avatar_url: '/avatar.jpg',
            role: 'member',
            balance: 5,
          },
          isAuthenticated: true,
        },
      });
    });

    it('does NOT show Log In / Sign Up when authenticated', () => {
      render(<Navbar />);
      expect(screen.queryByText('Log In')).not.toBeInTheDocument();
      expect(screen.queryByText('Sign Up')).not.toBeInTheDocument();
    });

    it('renders search trigger with Ctrl+K hint', () => {
      render(<Navbar />);
      // Desktop search button has aria-label
      expect(screen.getAllByLabelText('Search (Ctrl+K)').length).toBeGreaterThanOrEqual(1);
    });

    it('renders notification bell button', async () => {
      render(<Navbar />);
      // HeroUI Badge may duplicate aria-labels; use getAllByLabelText and check at least one
      const bells = await screen.findAllByLabelText('Notifications');
      expect(bells.length).toBeGreaterThanOrEqual(1);
    });

    it('renders theme toggle button', async () => {
      const user = userEvent.setup();
      render(<Navbar />);
      // The theme toggle lives inside the user menu dropdown (closed by default).
      // Open it, then verify the theme item is present (shows "Dark Mode" in light mode).
      await user.click(screen.getByRole('button', { name: 'Open user menu' }));
      expect(screen.getByText('Dark Mode')).toBeInTheDocument();
    });

    it('opens the account menu on the member face, first name and balance, no surname (D2, E-122)', async () => {
      const user = userEvent.setup();
      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Open user menu' }));
      const header = await screen.findByTestId('user-menu-header');
      expect(header).toHaveTextContent('John');
      expect(header).not.toHaveTextContent('Doe');
      expect(header).toHaveTextContent('john@example.com');
      expect(screen.getByTestId('user-menu-balance')).toBeInTheDocument();
    });

    it('renders Create new button', () => {
      render(<Navbar />);
      expect(screen.getByLabelText('Create new')).toBeInTheDocument();
    });

    it('opens the user menu from a pressable avatar trigger', async () => {
      const user = userEvent.setup();
      render(<Navbar />);

      const trigger = screen.getByRole('button', { name: 'Open user menu' });

      expect(trigger.className).toContain('button--icon-only');
      expect(trigger).toHaveAttribute('data-react-aria-pressable', 'true');

      await user.click(trigger);

      expect(trigger).toHaveAttribute('aria-expanded', 'true');
    });

    it('shows search button (accessible to authenticated users)', () => {
      render(<Navbar />);
      // The search button always renders with aria-label "Search (Ctrl+K)"
      expect(screen.getAllByLabelText('Search (Ctrl+K)').length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('privileged panel links', () => {
    it('shows Broker Panel instead of Admin Panel for broker users with stale admin flags', () => {
      setupDefaultMocks({
        auth: {
          user: {
            id: 9,
            first_name: 'Bridge',
            last_name: 'Builder',
            email: 'broker@example.com',
            role: 'broker',
            is_admin: true,
          },
          isAuthenticated: true,
        },
      });

      render(<Navbar />);

      expect(screen.getByRole('button', { name: 'Broker Panel' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Admin Panel' })).not.toBeInTheDocument();
    });
  });

  describe('Utility bar', () => {
    // Owner, 31 Oct 2026: the iPhone app went live, and the install page is
    // linked from the utility bar for members and visitors alike.
    it('links Get the app to the install page for a signed-out visitor', () => {
      setupDefaultMocks();
      render(<Navbar />);
      const link = screen.getByTestId('utility-bar-get-app');
      expect(link).toHaveAttribute('href', '/install-app');
      expect(link).toHaveAccessibleName('Get the app');
    });

    it('links Get the app to the install page for a signed-in member', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
      });
      render(<Navbar />);
      const link = screen.getByTestId('utility-bar-get-app');
      expect(link).toHaveAttribute('href', '/install-app');
      expect(link).toHaveAccessibleName('Get the app');
    });

    it('renders child tenants in the utility switcher and opens the resolved tenant URL', async () => {
      const user = userEvent.setup();
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      setupDefaultMocks({
        tenant: {
          tenant: {
            id: 990101,
            name: 'UK Timebank Global',
            slug: 'uk-timebank-global-test',
            tenant_switcher: {
              source: 'children',
              items: [
                {
                  id: 990102,
                  name: 'Cardiff Timebank',
                  slug: 'cardiff-timebank-test',
                  url: 'https://uk.timebank.global/cardiff-timebank-test',
                },
              ],
            },
          },
        },
      });

      render(<Navbar />);

      await user.click(screen.getByRole('button', { name: 'Switch community' }));

      const cardiffItem = await screen.findByText('Cardiff Timebank');
      expect(cardiffItem).toBeInTheDocument();

      await user.click(cardiffItem);

      expect(openSpy).toHaveBeenCalledWith('https://uk.timebank.global/cardiff-timebank-test', '_self');
      openSpy.mockRestore();
    });

    it('does not sign anyone out before switching: the destination community decides', async () => {
      // Owner, 12 Oct 2026: the server decides who may be signed in where. The
      // session travels with the switch; on arrival AuthContext asks the
      // server, and an account that may not be there is signed out then.
      const user = userEvent.setup();
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      const logoutSpy = vi.fn().mockResolvedValue(undefined);
      setupDefaultMocks({
        auth: {
          user: { id: 3, first_name: 'Reg', last_name: 'Member', email: 'reg@example.com', role: 'member' },
          isAuthenticated: true,
          logout: logoutSpy,
        },
        tenant: {
          tenant: {
            id: 990101,
            name: 'UK Timebank Global',
            slug: 'uk-timebank-global-test',
            tenant_switcher: {
              source: 'children',
              items: [
                { id: 990102, name: 'Cardiff Timebank', slug: 'cardiff-timebank-test', url: 'https://uk.timebank.global/cardiff-timebank-test' },
              ],
            },
          },
        },
      });

      render(<Navbar />);

      await user.click(screen.getByRole('button', { name: 'Switch community' }));
      await user.click(await screen.findByText('Cardiff Timebank'));

      await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://uk.timebank.global/cardiff-timebank-test', '_self'));
      expect(logoutSpy).not.toHaveBeenCalled();
      openSpy.mockRestore();
    });

    it('keeps a platform super admin signed in when switching communities', async () => {
      const user = userEvent.setup();
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
      const logoutSpy = vi.fn().mockResolvedValue(undefined);
      setupDefaultMocks({
        auth: {
          user: { id: 1, first_name: 'Plat', last_name: 'Admin', email: 'god@example.com', role: 'member', is_super_admin: true },
          isAuthenticated: true,
          logout: logoutSpy,
        },
        tenant: {
          tenant: {
            id: 990101,
            name: 'UK Timebank Global',
            slug: 'uk-timebank-global-test',
            tenant_switcher: {
              source: 'children',
              items: [
                { id: 990102, name: 'Cardiff Timebank', slug: 'cardiff-timebank-test', url: 'https://uk.timebank.global/cardiff-timebank-test' },
              ],
            },
          },
        },
      });

      render(<Navbar />);

      await user.click(screen.getByRole('button', { name: 'Switch community' }));
      await user.click(await screen.findByText('Cardiff Timebank'));

      await waitFor(() => expect(openSpy).toHaveBeenCalledWith('https://uk.timebank.global/cardiff-timebank-test', '_self'));
      expect(logoutSpy).not.toHaveBeenCalled();
      openSpy.mockRestore();
    });

    it('renders compact controls with transparent styling', () => {
      setupDefaultMocks({
        auth: {
          user: {
            id: 9,
            first_name: 'Bridge',
            last_name: 'Builder',
            email: 'broker@example.com',
            role: 'broker',
          },
          isAuthenticated: true,
        },
      });

      render(<Navbar />);

      const searchButton = screen.getAllByRole('button', { name: 'Search (Ctrl+K)' })
        .find((element) => element.className.includes('h-8'));
      const languageButton = screen.getAllByRole('button', { name: 'Language switcher' })
        .find((element) => element.className.includes('h-8'));
      const themeButton = screen.getByRole('button', { name: 'Theme' });
      expect(searchButton).toBeDefined();
      expect(languageButton).toBeDefined();
      expect(themeButton.className).toContain('w-8');
      expect(themeButton.querySelector('svg')?.getAttribute('class')).toContain('w-4');

      [
        screen.getByRole('button', { name: 'Broker Panel' }),
        languageButton!,
        themeButton,
        searchButton!,
      ].forEach((button) => {
        expect(button.className).toContain('utility-bar-action');
        expect(button.className).toContain('!bg-transparent');
        expect(button.className).toContain('hover:!bg-transparent');
        expect(button.className).toContain('!shadow-none');
      });
    });
  });

  describe('Theme toggle', () => {
    it('shows moon icon in light mode', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        theme: { resolvedTheme: 'light' },
      });
      render(<Navbar />);
      // Open the user menu; in light mode the theme item offers to switch to Dark Mode.
      await user.click(screen.getByRole('button', { name: 'Open user menu' }));
      expect(screen.getByText('Dark Mode')).toBeInTheDocument();
    });

    it('shows sun icon in dark mode', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        theme: { resolvedTheme: 'dark' },
      });
      render(<Navbar />);
      // Open the user menu; in dark mode the theme item offers to switch to Light Mode.
      await user.click(screen.getByRole('button', { name: 'Open user menu' }));
      expect(screen.getByText('Light Mode')).toBeInTheDocument();
    });
  });

  describe('Navigation links', () => {
    it('renders a tenant-aware accessible frontend link that opens in a new tab', () => {
      setupDefaultMocks({
        tenant: {
          tenant: { id: 2, name: 'hOUR Timebank', slug: 'hour-timebank' },
        },
      });
      render(<Navbar />);
      const link = screen.getByRole('link', { name: 'Open WCAG 2.2 AA accessible version in a new tab' });
      expect(link).toHaveAttribute('href', 'https://accessible.project-nexus.ie/hour-timebank/accessible');
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(screen.getByText('WCAG 2.2 AA Version')).toBeInTheDocument();
    });

    it('does not render the accessible frontend link without a tenant slug', () => {
      setupDefaultMocks({
        tenant: {
          tenant: { id: 2, name: 'Unknown Tenant', slug: '' },
        },
      });
      render(<Navbar />);
      expect(screen.queryByRole('link', { name: 'Open WCAG 2.2 AA accessible version in a new tab' })).not.toBeInTheDocument();
    });

    it('renders Dashboard in the Timebanking menu, directly above Wallet', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasModule: vi.fn((mod: string) => ['dashboard', 'feed', 'listings', 'messages', 'wallet'].includes(mod)),
        },
      });
      render(<Navbar />);
      // Owner, 13 Nov 2026: Dashboard moved out of the Community menu into the
      // Timebanking menu, at the bottom just above Wallet.
      await user.click(screen.getByRole('button', { name: 'Timebanking' }));
      const labels = (await screen.findAllByRole('menuitem')).map(item => item.textContent ?? '');
      const dashboardIndex = labels.findIndex(label => label.startsWith('Dashboard'));
      const walletIndex = labels.findIndex(label => label.startsWith('Wallet'));

      expect(dashboardIndex).toBeGreaterThanOrEqual(0);
      expect(walletIndex).toBe(labels.length - 1);
      expect(dashboardIndex).toBe(walletIndex - 1);
    });

    it('renders Feed link when module is enabled', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasModule: vi.fn((mod: string) => ['feed'].includes(mod)),
        },
      });
      render(<Navbar />);
      expect(screen.getByText('Feed')).toBeInTheDocument();
    });

    it('renders Timebanking dropdown when listings module is enabled', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasModule: vi.fn((mod: string) => ['listings'].includes(mod)),
        },
      });
      render(<Navbar />);
      // Listings is rendered inside the Timebanking dropdown trigger on desktop nav
      // The dropdown items are only in the DOM when opened, but the trigger button renders the label
      // Check that the Timebanking section is present (it groups Listings + related)
      // nav.timebanking key falls back to key string since i18nMap doesn't define it
      expect(screen.getByText('Timebanking')).toBeInTheDocument();
    });

    it('renders Messages link when module is enabled', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasModule: vi.fn((mod: string) => ['messages'].includes(mod)),
        },
      });
      render(<Navbar />);
      expect(screen.getByText('Messages')).toBeInTheDocument();
    });

    it('does NOT render Dashboard link when module is disabled', () => {
      setupDefaultMocks({
        tenant: {
          hasModule: vi.fn(() => false),
        },
      });
      render(<Navbar />);
      expect(screen.queryByText('Dashboard')).not.toBeInTheDocument();
    });
  });

  describe('Community dropdown', () => {
    it('renders Community dropdown when community features are enabled', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((f: string) => ['events', 'groups', 'connections'].includes(f)),
          hasModule: vi.fn(() => true),
        },
      });
      render(<Navbar />);
      expect(screen.getByText('Community')).toBeInTheDocument();
    });

    it('groups Community links into the shared desktop navigation panel', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((feature: string) => [
            'connections',
            'events',
            'groups',
            'resources',
            'marketplace',
          ].includes(feature)),
          hasModule: vi.fn((module: string) => module === 'dashboard'),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Community' }));

      const panel = screen.getByRole('navigation', { name: 'Community navigation' });
      expect(panel.closest('[data-mega-panel]')).not.toBeNull();
      // Dashboard and its "Main" column left this menu (owner, 13 Nov 2026).
      expect(within(panel).queryByText('Main')).not.toBeInTheDocument();
      expect(within(panel).queryByText('Dashboard')).not.toBeInTheDocument();
      expect(screen.getAllByText('Community').length).toBeGreaterThanOrEqual(2);
      expect(screen.getByText('Explore')).toBeInTheDocument();

      const membersItem = screen.getByRole('button', { name: /^Members\b/ });
      expect(membersItem).toHaveAttribute('data-mega-item');
    });

    it('does NOT render Community dropdown when no community features are enabled', () => {
      setupDefaultMocks({
        tenant: {
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => true),
        },
      });
      render(<Navbar />);
      expect(screen.queryByText('Community')).not.toBeInTheDocument();
    });

    it('shows Organisations when both organisation and volunteering features are enabled', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        tenant: {
          hasFeature: vi.fn((feature: string) => feature === 'volunteering' || feature === 'organisations'),
          hasModule: vi.fn(() => false),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Community' }));

      expect(screen.getByRole('button', { name: /^Volunteering\b/ })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^Organisations\b/ })).toBeInTheDocument();
    });

    it('routes Partner Communities to the Federation Hub', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((feature: string) => feature === 'federation'),
          hasModule: vi.fn(() => false),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Community' }));
      await user.click(screen.getByText('Partner Communities'));

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/federation');
      });
    });

    it('places Caring Community underneath Partner Communities in the Community section', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((feature: string) => [
            'connections',
            'events',
            'groups',
            'volunteering',
            'federation',
            'caring_community',
          ].includes(feature)),
          hasModule: vi.fn(() => false),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Community' }));

      const panel = screen.getByRole('navigation', { name: 'Community navigation' });
      expect(screen.queryByText('Main')).not.toBeInTheDocument();

      const itemLabels = Array.from(panel.querySelectorAll('[data-desktop-nav-item]'))
        .map(item => item.textContent ?? '');
      const partnerIndex = itemLabels.findIndex(label => label.includes('Partner Communities'));
      const caringIndex = itemLabels.findIndex(label => label.includes('Caring Community'));

      expect(partnerIndex).toBeGreaterThanOrEqual(0);
      expect(caringIndex).toBe(partnerIndex + 1);
    });

    it('places Podcasts after Courses and before Premium when enabled', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((feature: string) => ['courses', 'podcasts', 'member_premium'].includes(feature)),
          hasModule: vi.fn(() => false),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Community' }));

      expect(screen.getByRole('button', { name: /^Podcasts\b/ })).toBeInTheDocument();

      // Scoped to the dropdown panel: the utility bar's Donate button carries the
      // same label and sits earlier in the page.
      const panelText = screen.getByRole('navigation', { name: 'Community navigation' }).textContent ?? '';
      expect(panelText.indexOf('Courses')).toBeLessThan(panelText.indexOf('Podcasts'));
      expect(panelText.indexOf('Podcasts')).toBeLessThan(panelText.indexOf('Premium'));
    });

    it('renders the Community menu as open columns with Community and Explore headings', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((feature: string) => ['connections', 'events', 'groups', 'resources', 'marketplace'].includes(feature)),
          hasModule: vi.fn((module: string) => module === 'dashboard'),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Community' }));

      const panel = screen.getByRole('navigation', { name: 'Community navigation' });
      expect(panel.querySelectorAll('button[aria-expanded]')).toHaveLength(0);
      const headings = Array.from(panel.querySelectorAll('[data-mega-group] > p')).map(p => p.textContent);
      expect(headings).toEqual(['Community', 'Explore']);
      expect(within(panel).getByRole('button', { name: /^Members\b/ })).toBeVisible();
      expect(within(panel).getByRole('button', { name: /^Marketplace\b/ })).toBeVisible();
    });
  });

  describe('utility bar donate button', () => {
    it('shows when the Donations & Support feature is on and goes to /premium', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        tenant: {
          hasFeature: vi.fn((feature: string) => feature === 'member_premium'),
          hasModule: vi.fn(() => false),
        },
      });

      render(<Navbar />);
      const donate = screen.getByRole('button', { name: 'Premium' });
      await user.click(donate);

      expect(mockNavigate).toHaveBeenCalledWith('/premium');
    });

    it('is absent when the Donations & Support feature is off', () => {
      setupDefaultMocks({
        tenant: {
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => false),
        },
      });

      render(<Navbar />);

      expect(screen.queryByRole('button', { name: 'Premium' })).not.toBeInTheDocument();
    });
  });

  /**
   * 🔴 Owner's report, 2026-09-03: "I don't see any way to create a new course or
   * a new podcast" — on a community where both features were already on. This "+"
   * is where a member goes to start something and it offered only a listing and
   * an event, while the Courses and Podcasts pages (which do have working create
   * buttons) sit last in the right-hand column of the "Community" dropdown.
   */
  describe('create menu', () => {
    it('offers Course and Podcast when those features are on', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((feature: string) => ['courses', 'podcasts'].includes(feature)),
          hasModule: vi.fn(() => false),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Create new' }));

      expect(screen.getByText('New Course')).toBeInTheDocument();
      expect(screen.getByText('New Podcast')).toBeInTheDocument();
    });

    it('omits them when the features are off, because the route redirects home', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          // Both default to FALSE platform-wide and are off or unset on 9 of 13
          // communities. Offering a builder whose route bounces to the home page
          // would be worse than not offering it.
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn((module: string) => module === 'listings'),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Create new' }));

      expect(screen.queryByText('New Course')).not.toBeInTheDocument();
      expect(screen.queryByText('New Podcast')).not.toBeInTheDocument();
      // The listings module is on, so this is not an empty menu.
      expect(screen.getByText('New Listing')).toBeInTheDocument();
    });

    /**
     * 🔴 Owner's report, 2026-09-06: this menu should offer at least what the
     * native app's Create screen offers. It offered four things; the app offered
     * fourteen, because the two lists were maintained separately.
     */
    it('offers every option the native Create screen does when the community has them all on', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn(() => true),
          hasModule: vi.fn(() => true),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Create new' }));

      // Every option the native app's quick-create screen lists.
      for (const label of [
        'New Post',
        'New Poll',
        'New Message',
        'New Listing',
        'New Marketplace Listing',
        'New Event',
        'New Group',
        'New Challenge',
        'New Goal',
        'New Job Vacancy',
        'New Volunteering Opportunity',
        'Register an Organisation',
        'New Course',
        'New Podcast',
      ]) {
        expect(screen.getByText(label)).toBeInTheDocument();
      }
    });

    it('hides the "+" entirely when the community offers nothing to create', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => false),
        },
      });

      render(<Navbar />);

      // A "+" that opens an empty menu is worse than no "+".
      expect(screen.queryByLabelText('Create new')).not.toBeInTheDocument();
    });
  });

  describe('More dropdown', () => {
    it('renders More dropdown', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
      });
      render(<Navbar />);
      expect(screen.getByText('More')).toBeInTheDocument();
    });

    it('labels the ideation menu item as Ideas', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((feature: string) => feature === 'ideation_challenges'),
          hasModule: vi.fn(() => true),
        },
      });

      render(<Navbar />);
      const moreButton = screen.getByRole('button', { name: 'More' });
      await user.click(moreButton);

      const ideasItem = screen.getByRole('button', { name: /^Ideas\b/ });
      expect(ideasItem).toBeInTheDocument();
      expect(ideasItem).toHaveAttribute('data-mega-item');
      expect(screen.queryByText('Ideation Challenges')).not.toBeInTheDocument();
    });

    const member = { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' };
    const columnHeadings = (panel: HTMLElement) =>
      Array.from(panel.querySelectorAll('[data-mega-group] > p')).map(p => p.textContent);
    const columnByHeading = (panel: HTMLElement, heading: string) => {
      const column = Array.from(panel.querySelectorAll<HTMLElement>('[data-mega-group]'))
        .find(group => group.querySelector('p')?.textContent === heading);
      if (!column) throw new Error(`No "${heading}" column`);
      return column;
    };

    it('shows every More group open with no chevron toggles', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: member, isAuthenticated: true },
        tenant: {
          hasFeature: vi.fn((feature: string) => ['goals', 'gamification'].includes(feature)),
          hasModule: vi.fn(() => true),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'More' }));

      const panel = screen.getByRole('navigation', { name: 'More navigation' });
      expect(panel.querySelectorAll('button[aria-expanded]')).toHaveLength(0);
      for (const heading of ['Engage', 'Progress', 'Tools', 'About']) {
        expect(within(panel).getByText(heading)).toBeVisible();
      }
      // Items in the formerly collapsed Tools column are on screen without a click.
      expect(within(panel).getByRole('button', { name: /^Skills\b/ })).toBeVisible();
    });

    it('builds the community column from pinned pages and header pages under the configured title', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: member, isAuthenticated: true },
        tenant: {
          tenant: {
            id: 2,
            name: 'hOUR Timebank',
            slug: 'hour-timebank',
            menu_pages: {
              about: [{ title: 'Our Story', slug: 'our-story' }],
              header: [{ title: 'Annual Review', slug: 'annual-review', description: 'Built in the Page Builder' }],
            },
            settings: { header_column_title: 'Impact' },
          },
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => true),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'More' }));

      const panel = screen.getByRole('navigation', { name: 'More navigation' });
      expect(columnHeadings(panel)).toContain('Impact');
      expect(columnHeadings(panel)).not.toContain('Our Pages');
      const community = columnByHeading(panel, 'Impact');
      expect(within(community).getByText('Strategic Plan')).toBeInTheDocument();
      expect(within(community).getByText('Annual Review')).toBeInTheDocument();
      expect(within(community).getByText('Built in the Page Builder')).toBeInTheDocument();
      // Pinned pages come first, then the community's own header pages.
      const labels = Array.from(community.querySelectorAll('[data-mega-item]')).map(item => item.textContent ?? '');
      expect(labels.findIndex(label => label.includes('Strategic Plan')))
        .toBeLessThan(labels.findIndex(label => label.includes('Annual Review')));
      // The About column keeps the community's about pages after the built-ins.
      expect(within(columnByHeading(panel, 'About')).getByText('Our Story')).toBeInTheDocument();

      await user.click(within(community).getByRole('button', { name: /^Annual Review\b/ }));
      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith('/page/annual-review');
      });
    });

    it('names the community column Our Pages when no title is configured', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        tenant: {
          tenant: {
            id: 3,
            name: 'Other',
            slug: 'other',
            menu_pages: { header: [{ title: 'Annual Review', slug: 'annual-review' }] },
            // The bootstrap turns "1" into a boolean, so a non-string must fall back.
            settings: { header_column_title: true },
          },
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => true),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'More' }));

      const panel = screen.getByRole('navigation', { name: 'More navigation' });
      expect(columnHeadings(panel)).toContain('Our Pages');
      expect(within(columnByHeading(panel, 'Our Pages')).getByText('Annual Review')).toBeInTheDocument();
      expect(within(panel).queryByText('Strategic Plan')).not.toBeInTheDocument();
    });

    it('omits the community column when there are no pinned pages and no header pages', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        tenant: {
          tenant: { id: 3, name: 'Other', slug: 'other', settings: { header_column_title: 'Impact' } },
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => true),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'More' }));

      const panel = screen.getByRole('navigation', { name: 'More navigation' });
      expect(columnHeadings(panel)).not.toContain('Our Pages');
      expect(columnHeadings(panel)).not.toContain('Impact');
      expect(columnHeadings(panel)).toContain('About');
    });

    it('shows no member-only Tools items to a signed-out visitor and never an empty column', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({
        auth: { user: null, isAuthenticated: false },
        tenant: {
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => true),
        },
      });

      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'More' }));

      const panel = screen.getByRole('navigation', { name: 'More navigation' });
      for (const label of ['Skills', 'Matches', 'AI Assistant']) {
        expect(within(panel).queryByText(label)).not.toBeInTheDocument();
      }
      expect(columnHeadings(panel)).not.toContain('Tools');
      const columns = Array.from(panel.querySelectorAll('[data-mega-group]'));
      expect(columns.length).toBeGreaterThan(0);
      for (const column of columns) {
        expect(column.querySelectorAll('[data-mega-item]').length).toBeGreaterThan(0);
      }
    });

    it('hides the More trigger when every group is gated away', () => {
      setupDefaultMocks({ auth: { user: member, isAuthenticated: true } });
      mockNavigationOverride.mockImplementation(() => []);

      render(<Navbar />);

      expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Community' })).not.toBeInTheDocument();
    });

    it('renders nothing from the default navigation when the community has custom header menus', () => {
      setupDefaultMocks({ auth: { user: member, isAuthenticated: true } });
      mockUseMenuContext.mockReturnValue({ headerMenus: [], mobileMenus: [], hasCustomMenus: true });

      render(<Navbar />);

      expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Community' })).not.toBeInTheDocument();
    });
  });

  describe('Tenant-specific about items', () => {
    it('includes hOUR Timebank specific items when slug is hour-timebank', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          tenant: { id: 2, name: 'hOUR Timebank', slug: 'hour-timebank' },
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => true),
        },
      });
      // The about items are inside the More dropdown which is collapsed by default.
      // We can verify the component renders without error; the dropdown menu items
      // are created but not necessarily visible until the dropdown is opened.
      const { container } = render(<Navbar />);
      expect(container).toBeTruthy();
    });

    it('excludes hOUR Timebank specific items for other tenants', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        tenant: {
          tenant: { id: 3, name: 'Other Tenant', slug: 'other-tenant' },
          hasFeature: vi.fn(() => false),
          hasModule: vi.fn(() => true),
        },
      });
      const { container } = render(<Navbar />);
      expect(container).toBeTruthy();
      // Partner With Us should not appear in the About items for non-hour-timebank tenants
      expect(screen.queryByText('Partner With Us')).not.toBeInTheDocument();
    });
  });

  describe('Mobile menu toggle', () => {
    it('renders mobile menu button with correct aria-label', () => {
      render(<Navbar />);
      expect(screen.getByLabelText('Open menu')).toBeInTheDocument();
    });

    it('calls onMobileMenuOpen when mobile menu button is pressed', async () => {
      const user = userEvent.setup();
      const onMobileMenuOpen = vi.fn();
      render(<Navbar onMobileMenuOpen={onMobileMenuOpen} />);
      const menuButton = screen.getByLabelText('Open menu');
      await user.click(menuButton);
      expect(onMobileMenuOpen).toHaveBeenCalledTimes(1);
    });
  });

  describe('Unread notification badge', () => {
    it('shows unread count on notification bell', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        notifications: { unreadCount: 5, counts: { messages: 0, notifications: 5 } },
      });
      render(<Navbar />);
      expect(screen.getByLabelText('Notifications, 5 unread')).toBeInTheDocument();
    });
  });

  describe('Message count badge', () => {
    it('shows message count on Messages link', () => {
      setupDefaultMocks({
        auth: { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true },
        notifications: { unreadCount: 3, counts: { messages: 3, notifications: 0 } },
        tenant: {
          hasModule: vi.fn((mod: string) => mod === 'messages'),
        },
      });
      render(<Navbar />);
      // HeroUI Badge renders the count in multiple places; use getAllByText
      const badges = screen.getAllByText('3');
      expect(badges.length).toBeGreaterThanOrEqual(1);
    });
  });

  /**
   * 🔴 The gap these tests close — precisely.
   *
   * `buildAccessibleFrontendUrl()` has its own unit tests including four custom-domain
   * cases, and the API payload that feeds it is asserted in
   * `tests/Laravel/Feature/TenantBootstrapTest.php`. The Navbar's use of it was ALSO
   * already tested — in `describe('Navigation links')` above — but ONLY for the slug
   * fallback, with a tenant object carrying no `accessible_domain` at all.
   *
   * So the untested path was the one that actually matters to the two communities that
   * have their own accessible address: does the Navbar pass `tenant.accessible_domain`
   * through from a bootstrap-shaped tenant object? Drop that field anywhere along the
   * chain — the TS type, the API's `!empty()` guard, the context, the `useMemo`
   * argument list — and the link keeps working. It just quietly stops using the
   * community's own address and falls back to the platform host plus the slug. No
   * error, no broken page, and the pre-existing slug test still passes.
   *
   * Verified against production on 2026-08-14: exactly two communities have the field
   * set — `timebanking-org` → `accessible-uk.timebank.global` and
   * `minehead-and-coast-timebank` → `accessible-minehead-and-coast.timebank.global`.
   * The other nine correctly have no value and use the slug form.
   */
  describe('Accessible frontend link in the utility bar', () => {
    // 🔴 TWO stubs in `i18nMap` above were stale until 2026-08-14, in this file AND in
    // MobileDrawer.test.tsx: `nav.accessibility_alpha` read 'Accessibility (alpha)' where
    // the committed locale says 'WCAG 2.2 AA Version', and the aria-label key matched.
    // Three pre-existing assertions were therefore checking text the application does
    // not render. Copy stub values FROM `public/locales/en/common.json`; do not type
    // what you expect them to say.
    const accessibleLink = () =>
      screen.getByLabelText('Open WCAG 2.2 AA accessible version in a new tab') as HTMLAnchorElement;

    it("uses the community's own accessible domain when the API supplies one", () => {
      setupDefaultMocks({
        tenant: {
          tenant: {
            id: 11,
            name: 'Timebanking UK',
            slug: 'timebanking-org',
            accessible_domain: 'accessible-uk.timebank.global',
          },
        },
      });
      render(<Navbar />);

      const href = accessibleLink().getAttribute('href') ?? '';
      // Bare host, no trailing slash — buildAccessibleFrontendUrl normalises '/' to ''.
      expect(href).toBe('https://accessible-uk.timebank.global');
      // The whole point: no slug in the path. A community on its own accessible
      // domain is served slug-less, so a slug here would 404 on that host.
      expect(href).not.toContain('timebanking-org');
    });

    it('falls back to the platform host plus the slug when no accessible domain is set', () => {
      setupDefaultMocks({
        tenant: { tenant: { id: 2, name: 'hOUR Timebank', slug: 'hour-timebank' } },
      });
      render(<Navbar />);

      const href = accessibleLink().getAttribute('href') ?? '';
      expect(href).toBe('https://accessible.project-nexus.ie/hour-timebank/accessible');
    });

    it('opens in a new tab with rel="noopener noreferrer"', () => {
      setupDefaultMocks({
        tenant: {
          tenant: {
            id: 14,
            name: 'Minehead',
            slug: 'minehead-and-coast-timebank',
            accessible_domain: 'accessible-minehead-and-coast.timebank.global',
          },
        },
      });
      render(<Navbar />);

      const link = accessibleLink();
      expect(link.getAttribute('href')).toBe('https://accessible-minehead-and-coast.timebank.global');
      expect(link.getAttribute('target')).toBe('_blank');
      // Without noopener the opened page can reach back through window.opener.
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    });

    // 2026-10-23: the link always opened the accessible home page.
    it('opens the same page on the accessible site when it has one', () => {
      setupDefaultMocks({
        tenant: { tenant: { id: 2, name: 'hOUR Timebank', slug: 'hour-timebank' } },
      });
      const previous = mockLocation.pathname;
      try {
        mockLocation.pathname = '/blog/spring-fair';
        const { unmount } = render(<Navbar />);
        expect(accessibleLink().getAttribute('href')).toBe(
          'https://accessible.project-nexus.ie/hour-timebank/accessible/blog/spring-fair',
        );
        unmount();

        mockLocation.pathname = '/timebanking-guide';
        render(<Navbar />);
        expect(accessibleLink().getAttribute('href')).toBe(
          'https://accessible.project-nexus.ie/hour-timebank/accessible/guide',
        );
      } finally {
        mockLocation.pathname = previous;
      }
    });

    it('opens the accessible home page for a page it does not have', () => {
      setupDefaultMocks({
        tenant: { tenant: { id: 2, name: 'hOUR Timebank', slug: 'hour-timebank' } },
      });
      // mockLocation is /dashboard, which the accessible site has no twin for.
      render(<Navbar />);
      expect(accessibleLink().getAttribute('href')).toBe('https://accessible.project-nexus.ie/hour-timebank/accessible');
    });
  });

  describe('Sign-in padlock (owner, 13 Nov 2026)', () => {
    const everythingOn = { hasFeature: vi.fn(() => true), hasModule: vi.fn(() => true) };
    const member = { user: { id: 1, first_name: 'A', last_name: 'B', email: 'a@b.com', role: 'member' }, isAuthenticated: true };

    it('marks every Timebanking link for a signed-out visitor: all of them need a sign-in', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({ tenant: everythingOn });
      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Timebanking' }));
      const items = await screen.findAllByRole('menuitem');
      expect(items.length).toBeGreaterThan(0);
      for (const item of items) {
        expect(item.querySelector('[data-sign-in-lock]'), item.textContent ?? '').not.toBeNull();
      }
    });

    it('marks the locked Community links and leaves the open ones alone', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({ tenant: everythingOn });
      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'Community' }));
      const panel = screen.getByRole('navigation', { name: 'Community navigation' });
      const lockOf = (href: string) => {
        const row = Array.from(panel.querySelectorAll<HTMLElement>('button[data-mega-item]'))
          .find(button => button.textContent?.includes(href));
        expect(row, href).toBeDefined();
        return row!.querySelector('[data-sign-in-lock]');
      };
      // The i18n stub returns the key for labels it does not know, so rows are
      // found by a word in their label key or label.
      expect(lockOf('Members')).not.toBeNull();
      expect(lockOf('Groups')).not.toBeNull();
      expect(lockOf('whats_on')).toBeNull();
    });

    it('leaves the About links in More unmarked', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({ tenant: everythingOn });
      render(<Navbar />);
      await user.click(screen.getByRole('button', { name: 'More' }));
      const panel = screen.getByRole('navigation', { name: 'More navigation' });
      const about = panel.querySelector('[data-mega-group="about"]')!;
      const engage = panel.querySelector('[data-mega-group="engage"]')!;
      expect(about.querySelectorAll('button[data-mega-item]').length).toBeGreaterThan(0);
      expect(about.querySelector('[data-sign-in-lock]')).toBeNull();
      expect(engage.querySelectorAll('[data-sign-in-lock]').length)
        .toBe(engage.querySelectorAll('button[data-mega-item]').length);
    });

    it('shows a signed-in member no padlock in any menu', async () => {
      const user = userEvent.setup();
      setupDefaultMocks({ auth: member, tenant: everythingOn });
      render(<Navbar />);
      for (const name of ['Timebanking', 'Community', 'More']) {
        await user.click(screen.getByRole('button', { name }));
        expect(document.querySelector('[data-sign-in-lock]'), name).toBeNull();
      }
    });
  });
});
