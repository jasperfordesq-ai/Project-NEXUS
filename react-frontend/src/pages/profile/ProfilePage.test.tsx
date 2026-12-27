// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for ProfilePage
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, userEvent } from '@/test/test-utils';

const { mockApiGet, mockUseFeature, mockHasModule, routeState, AUTH_STATE } = vi.hoisted(() => ({
  mockApiGet: vi.fn(),
  mockHasModule: vi.fn((_module: string) => true),
  mockUseFeature: vi.fn((_feature: string) => true),
  // Mutable route id so a test can simulate navigating from one profile to another
  // (the stale-data regression needs the :id param to change mid-component-life).
  routeState: { id: '42' },
  // 🔴 Stable object identities, created ONCE — the real AuthProvider memoises its
  // context value (AuthContext.tsx:835), so `useAuth().user` keeps the same identity
  // across renders. A factory returning a fresh literal per call is unfaithful and
  // breaks any consumer that compares `currentUser` by reference: rendering the
  // profile mounts <VereinCrossInvitationButton>, which adjusts state during render
  // when `prevEligibilityKey.currentUser !== currentUser`
  // (VereinCrossInvitationButton.tsx:57-67) — with a new object every render that
  // condition never settles and React aborts with "Too many re-renders".
  AUTH_STATE: {
    user: { id: 1, first_name: 'Test' },
    isAuthenticated: true,
  },
}));

function installDefaultApiMocks() {
  mockApiGet.mockImplementation((url: string) => {
    if (url.includes('/verification-badges')) {
      return Promise.resolve({ success: true, data: [] });
    }

    if (url.includes('/v2/gamification/profile')) {
      return Promise.resolve({
        success: true,
        data: {
          xp: 120,
          level: 2,
          badges_count: 1,
        },
      });
    }

    if (url.includes('/v2/gamification/badges')) {
      return Promise.resolve({
        success: true,
        data: [
          {
            badge_key: 'first_exchange',
            name: 'First Exchange',
            description: 'Completed first exchange',
            icon: 'trophy',
            earned_at: '2026-01-01T00:00:00Z',
          },
        ],
      });
    }

    if (url.includes('/v2/users/')) {
      return Promise.resolve({
        success: true,
        data: {
          id: 42,
          first_name: 'John',
          last_name: 'Doe',
          name: 'John Doe',
          bio: 'Test bio',
          location: 'Dublin',
          avatar_url: null,
          joined_at: '2025-01-01',
          hours_given: 10,
          hours_received: 5,
          listings_count: 3,
        },
      });
    }

    return Promise.resolve({ success: true, data: [] });
  });
}

vi.mock('@/lib/api', () => ({
  api: {
    get: mockApiGet,
    post: vi.fn().mockResolvedValue({ success: true }),
    delete: vi.fn().mockResolvedValue({ success: true }),
  },
  tokenManager: { getTenantId: vi.fn() },
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: vi.fn(() => ({ id: routeState.id })),
  };
});

vi.mock('@/contexts', () => ({
  // TranslateButton asks whether a member is signed in (9 Nov 2026); language checks are off in tests.
  useAuthOptional: () => null,
  useAuth: vi.fn(() => AUTH_STATE),
  useTenant: vi.fn(() => ({
    tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: vi.fn(() => true),
    hasModule: mockHasModule,
  })),
  useFeature: mockUseFeature,
  useToast: vi.fn(() => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  })),
  useTheme: () => ({ resolvedTheme: 'light', toggleTheme: vi.fn(), theme: 'system', setTheme: vi.fn() }),
  useNotifications: () => ({ unreadCount: 0, counts: {}, notifications: [], markAsRead: vi.fn(), markAllAsRead: vi.fn(), hasMore: false, loadMore: vi.fn(), isLoading: false, refresh: vi.fn() }),
  usePusher: () => ({ channel: null, isConnected: false }),
  usePusherOptional: () => null,
  useCookieConsent: () => ({ consent: null, showBanner: false, openPreferences: vi.fn(), resetConsent: vi.fn(), saveConsent: vi.fn(), hasConsent: vi.fn(() => true), updateConsent: vi.fn() }),
  readStoredConsent: () => null,
  useMenuContext: () => ({ headerMenus: [], mobileMenus: [], hasCustomMenus: false }),
  useModule: vi.fn(() => true),
}));

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock(import('@/lib/helpers'), async (importOriginal) => ({
  ...(await importOriginal()),
  cn: (...classes: unknown[]) => classes.filter(Boolean).join(' '),
  resolveAvatarUrl: vi.fn((url) => url || '/default-avatar.png'),
  resolveAssetUrl: vi.fn((url) => url || ''),
  formatRelativeTime: vi.fn(() => '2 hours ago'),
}));
// No '@/components/ui' barrel mock: ProfilePage imports every primitive it renders
// by direct path (Avatar, Button, Chip, Dropdown, GlassCard, Modal, Skeleton, Tabs,
// Tooltip, SafeHtml — ProfilePage.tsx:6-14), and Vitest keys mocks per specifier, so
// the barrel override never reached the page. The real components render here.
// (The dead barrel stub was also the source of a "Too many re-renders" loop: its
// generic proxy stub stood in for `useConfirm`, and calling a component stub as a
// hook set state on every render.)

// <StoryHighlights> — rendered inside the profile view — pulls `useConfirm` through
// the '@/components/ui' barrel, which re-exports it from './ConfirmDialog'
// (index.ts:228). The real hook needs a <ConfirmDialogProvider> plus a portal
// round-trip, neither of which test-utils provides, so it threw "useConfirm must be
// used within <ConfirmDialogProvider>" and killed the whole profile render. Stub just
// the hook on its own module and leave every other export of that module real.
const mockConfirm = vi.fn().mockResolvedValue(true);
vi.mock('@/components/ui/ConfirmDialog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/ConfirmDialog')>();
  return { ...actual, useConfirm: () => mockConfirm };
});

vi.mock('@/components/feedback', () => ({
  LoadingScreen: () => <div data-testid="loading-screen">Loading...</div>,
  EmptyState: ({ title, action }: { title: string; action?: unknown }) => (
    <div data-testid="empty-state">
      <div>{title}</div>
      {action}
    </div>
  ),
}));
// DIRECT path: ProfilePage.tsx:46 imports LocationMapCard from
// '@/components/location/LocationMapCard', so a '@/components/location' barrel
// override was dead. Stubbed rather than rendered for real because the map card
// pulls Google Maps / tenant map config this test has no business owning.
vi.mock('@/components/location/LocationMapCard', () => ({
  LocationMapCard: () => <div data-testid="location-map">Map</div>,
}));
vi.mock('@/components/seo', () => ({ PageMeta: () => null }));
vi.mock('dompurify', () => ({
  default: { addHook: vi.fn(), sanitize: (html: string) => html },
}));
vi.mock('@/lib/motion', () => {
  const motionProps = new Set(['variants', 'initial', 'animate', 'layout', 'transition', 'exit', 'whileHover', 'whileTap', 'whileInView', 'viewport']);
  const filterMotion = (props: Record<string, unknown>) => {
    const filtered: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
      if (!motionProps.has(key)) filtered[key] = value;
    }
    return filtered;
  };

  return {
    motion: {
      div: ({ children, ...props }: Record<string, unknown>) => <div {...filterMotion(props)}>{children}</div>,
    },
    AnimatePresence: ({ children }: { children: unknown }) => <>{children}</>,
  };
});

import { ProfilePage } from './ProfilePage';
import { api } from '@/lib/api';
import { colourForSeed, paletteFor } from '@/lib/categoryColours';

describe('ProfilePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    routeState.id = '42';
    mockUseFeature.mockReturnValue(true);
    mockHasModule.mockReturnValue(true);
    installDefaultApiMocks();
  });

  it('suppresses disabled profile requests, tabs, and message actions', async () => {
    mockHasModule.mockImplementation((module: string) => !['listings', 'feed', 'messages'].includes(module));
    mockUseFeature.mockImplementation((feature: string) => feature !== 'connections');
    render(<ProfilePage />);
    await screen.findByText('Test bio');
    expect(mockApiGet).not.toHaveBeenCalledWith(expect.stringContaining('/listings'));
    expect(mockApiGet).not.toHaveBeenCalledWith(expect.stringContaining('/connections/status'));
    expect(screen.queryByRole('tab', { name: /offers and requests/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /activity/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /send message/i })).not.toBeInTheDocument();
    expect(mockApiGet).toHaveBeenCalledWith('/v2/users/42/block-status');
  });

  // AWID audit A5 (30 Oct 2026): the member's interface language was passed as
  // the BIO's language, so an English interface hid Translate on a Spanish bio.
  it('offers Translate on a bio even when the member reads the site in the reader\'s language', async () => {
    const base = mockApiGet.getMockImplementation()!;
    mockApiGet.mockImplementation((url: string) => (url.includes('/v2/users/') && !url.includes('block-status')
      ? base(url).then((res: { data: Record<string, unknown> }) => ({ ...res, data: { ...res.data, bio: 'Me encanta la jardinería', preferred_language: 'en' } }))
      : base(url)));
    render(<ProfilePage />);
    await screen.findByText('Me encanta la jardinería');
    expect(screen.getByRole('button', { name: /^translate/i })).toBeInTheDocument();
  });

  // The server sends a list, one row per skill. It was read as if the keys were the skills'
  // names, so everybody had 0 endorsements and a second press was refused.
  it('shows how often a skill is endorsed, and whether the reader did', async () => {
    const base = mockApiGet.getMockImplementation()!;
    mockApiGet.mockImplementation((url: string) => {
      if (url.includes('/v2/members/42/endorsements')) {
        return Promise.resolve({ success: true, data: { endorsements: [
          { skill_name: 'cooking', count: 3, endorsed_by_ids: '7,1,9' },
          { skill_name: 'Driving', count: 2, endorsed_by_ids: '11,12' },
        ] } });
      }
      return url.includes('/v2/users/') && !url.includes('block-status')
        ? base(url).then((res: { data: Record<string, unknown> }) => ({ ...res, data: { ...res.data, skills: ['Cooking', 'Driving'] } }))
        : base(url);
    });
    render(<ProfilePage />);
    expect(await screen.findByRole('button', { name: /remove.*Cooking/i })).toHaveTextContent('3');
    expect(screen.getByRole('button', { name: /endorse.*Driving/i })).toHaveTextContent('2');
  });

  it('hides direct message creation when direct messaging is disabled', async () => {
    mockUseFeature.mockImplementation((feature: string) => feature !== 'direct_messaging');
    render(<ProfilePage />);
    await screen.findByText('Test bio');
    expect(screen.queryByRole('link', { name: /send message/i })).not.toBeInTheDocument();
  });

  // "Say hello" (warmth phase 6, D2): someone who joined in the last 30 days.
  it('invites a hello on the profile of a member who joined recently, with the same message link', async () => {
    const base = mockApiGet.getMockImplementation()!;
    const joined = new Date(Date.now() - 3 * 86_400_000).toISOString();
    mockApiGet.mockImplementation((url: string) => (url.includes('/v2/users/') && !url.includes('block-status')
      ? base(url).then((res: { data: Record<string, unknown> }) => ({ ...res, data: { ...res.data, created_at: joined } }))
      : base(url)));
    render(<ProfilePage />);
    await screen.findByText('Test bio');

    const hello = screen.getByRole('link', { name: /say hello/i });
    expect(hello.getAttribute('href')).toMatch(/\/messages\/new\/42$/);
    expect(screen.queryByRole('link', { name: /send message/i })).toBeNull();
  });

  it('keeps "Send message" for a member who is not new, and for one with no join date', async () => {
    const base = mockApiGet.getMockImplementation()!;
    mockApiGet.mockImplementation((url: string) => (url.includes('/v2/users/') && !url.includes('block-status')
      ? base(url).then((res: { data: Record<string, unknown> }) => ({ ...res, data: { ...res.data, created_at: '2024-02-01T10:00:00Z' } }))
      : base(url)));
    const { unmount } = render(<ProfilePage />);
    await screen.findByText('Test bio');
    expect(screen.getByRole('link', { name: /send message/i })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /say hello/i })).toBeNull();
    unmount();

    mockApiGet.mockImplementation(base);
    render(<ProfilePage />);
    await screen.findByText('Test bio');
    expect(screen.getByRole('link', { name: /send message/i })).toBeInTheDocument();
  });

  it('offers no hello when direct messaging is off, however new the member is', async () => {
    mockUseFeature.mockImplementation((feature: string) => feature !== 'direct_messaging');
    const base = mockApiGet.getMockImplementation()!;
    const joined = new Date(Date.now() - 86_400_000).toISOString();
    mockApiGet.mockImplementation((url: string) => (url.includes('/v2/users/') && !url.includes('block-status')
      ? base(url).then((res: { data: Record<string, unknown> }) => ({ ...res, data: { ...res.data, created_at: joined } }))
      : base(url)));
    render(<ProfilePage />);
    await screen.findByText('Test bio');
    expect(screen.queryByRole('link', { name: /say hello/i })).toBeNull();
  });

  // Thank-you notes (warmth phase 5): a button on someone else's profile, a
  // link to your own notes on yours, and neither when the community has
  // switched thank-you notes off.
  it("offers Say thanks on someone else's profile", async () => {
    render(<ProfilePage />);
    await screen.findByText('Test bio');
    expect(screen.getByTestId('profile-say-thanks')).toBeInTheDocument();
    expect(screen.queryByTestId('profile-my-thanks')).toBeNull();
  });

  it('links to my own thank-you notes on my own profile', async () => {
    routeState.id = '1';
    render(<ProfilePage />);
    const link = await screen.findByTestId('profile-my-thanks');
    expect(link.getAttribute('href')).toMatch(/^\/test\/users\/\d+\/appreciations$/);
    expect(screen.queryByTestId('profile-say-thanks')).toBeNull();
  });

  it('offers nothing about thank-you notes when they are switched off', async () => {
    mockUseFeature.mockImplementation((feature: string) => feature !== 'appreciations');
    render(<ProfilePage />);
    await screen.findByText('Test bio');
    expect(screen.queryByTestId('profile-say-thanks')).toBeNull();
    expect(screen.queryByTestId('profile-my-thanks')).toBeNull();
  });

  it("links the stat cards to the member's own wallet, listings, groups and events", async () => {
    routeState.id = '1';
    const { container } = render(<ProfilePage />);

    await waitFor(() => {
      expect(container.querySelectorAll('dl a[href="/test/wallet"]')).toHaveLength(2);
    });
    expect(container.querySelector('dl a[href="/test/listings/mine"]')).not.toBeNull();
    expect(container.querySelector('dl a[href="/test/groups?scope=joined"]')).not.toBeNull();
    expect(container.querySelector('dl a[href="/test/events?scope=mine"]')).not.toBeNull();
  });

  it("does not link the stat cards on someone else's profile", async () => {
    const { container } = render(<ProfilePage />);

    await waitFor(() => {
      expect(container.querySelectorAll('dl dt').length).toBeGreaterThan(0);
    });
    expect(container.querySelectorAll('dl a')).toHaveLength(0);
  });

  it('renders without crashing', () => {
    render(<ProfilePage />);
    // Was `expect(document.body).toBeTruthy()`, which could not fail. isLoading
    // starts true, so the (stubbed) LoadingScreen is what the first paint must show.
    expect(screen.getByTestId('loading-screen')).toBeInTheDocument();
  });

  it("opens with a cover in the member's own colour — the same as their initials", async () => {
    render(<ProfilePage />);
    const cover = await screen.findByTestId('profile-cover');
    expect(cover).toHaveAttribute('aria-hidden', 'true');
    expect(cover).toHaveAttribute('data-colour', colourForSeed('john doe', paletteFor(null)));
  });

  it('shows each number with its icon in a coloured circle, not a stretched colour bar', async () => {
    render(<ProfilePage />);
    await waitFor(() => expect(screen.getAllByText('John Doe').length).toBeGreaterThan(0));
    const icons = screen.getAllByTestId('profile-stat-icon');
    expect(icons.length).toBeGreaterThan(0);
    for (const icon of icons) {
      expect(icon.className).toContain('rounded-full');
      expect(icon.className).toContain('mx-auto');
    }
  });

  it('colours each figure by its kind, as the feed and search do (warmth B7)', async () => {
    render(<ProfilePage />);
    await waitFor(() => expect(screen.getAllByTestId('profile-stat-icon').length).toBeGreaterThan(0));
    const classes = screen.getAllByTestId('profile-stat-icon').map((icon) => icon.className).join(' ');
    // Groups are orange and events emerald everywhere on the site.
    expect(classes).toContain('bg-orange-100');
    expect(classes).toContain('bg-emerald-100');
    expect(classes).not.toContain('bg-gradient-to-br');
  });

  it('shows hours given and received together in one ring card once there are hours', async () => {
    const original = mockApiGet.getMockImplementation()!;
    mockApiGet.mockImplementation((url: string) =>
      url.includes('/v2/users/')
        ? original(url).then((res: { data: Record<string, unknown> }) => ({
            ...res,
            data: { ...res.data, total_hours_given: 6, total_hours_received: 2 },
          }))
        : original(url),
    );
    render(<ProfilePage />);
    const card = await screen.findByTestId('profile-time-shared');
    expect(card).toHaveTextContent('6');
    expect(screen.getByTestId('profile-time-shared-total')).toHaveTextContent('8');
  });

  it('keeps the two plain hour cards for a member with no hours yet', async () => {
    render(<ProfilePage />);
    await waitFor(() => expect(screen.getAllByText('John Doe').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('profile-time-shared')).toBeNull();
  });

  it('loads profile data from API', async () => {
    const { api } = await import('@/lib/api');
    render(<ProfilePage />);

    await waitFor(() => {
      expect(api.get).toHaveBeenCalledWith(expect.stringContaining('/v2/users/42'));
    });
  });

  it('shows profile name after loading', async () => {
    render(<ProfilePage />);

    // The name appears in more than one place (heading + avatar/meta), so
    // assert at least one rendering of the loaded profile name.
    await waitFor(() => {
      expect(screen.getAllByText('John Doe').length).toBeGreaterThan(0);
    });
  });

  it('uses Explore as the fallback destination when connections are disabled', async () => {
    mockUseFeature.mockImplementation((feature: string) => feature !== 'connections');
    mockApiGet.mockImplementation((url: string) => {
      if (url.includes('/v2/users/')) {
        return Promise.resolve({ success: false, code: 'NOT_FOUND' });
      }

      return Promise.resolve({ success: true, data: [] });
    });

    render(<ProfilePage />);

    await waitFor(() => {
      expect(screen.getByText("Back to explore")).toBeInTheDocument();
    });

    // The real `Button as={Link}` renders a router <a>, so the fallback CTA is
    // role="link" (only the dead uiMock stub produced a <button> with an href).
    expect(screen.getByRole('link', { name: /Back to Explore/i })).toHaveAttribute('href', '/test/explore');
    // …and the members fallback is NOT offered, since `connections` is disabled.
    expect(screen.queryByText("Browse members")).not.toBeInTheDocument();
  });

  it('clears the previously-loaded profile when a reload (id change) fails — no stale data', async () => {
    // Regression: loadProfile set `error`/`errorCode` on a failed (re)load but never
    // cleared the already-loaded `profile`, so the `error && !profile` render guard
    // stayed false and the PRIOR profile rendered under the new URL. Live-verified on
    // the running app (sibling of the same fix in EventDetailPage): navigating from a
    // loaded profile to a 404ing id now shows the error screen, not the stale profile.
    const { rerender } = render(<ProfilePage />);
    await waitFor(() => {
      expect(screen.getAllByText('John Doe').length).toBeGreaterThanOrEqual(1);
    });

    // Navigate to a different profile whose fetch fails.
    routeState.id = '99';
    mockApiGet.mockImplementation((url: string) => {
      if (url.includes('/v2/users/')) {
        return Promise.resolve({ success: false, code: 'NOT_FOUND' });
      }
      return Promise.resolve({ success: true, data: [] });
    });
    rerender(<ProfilePage />);

    await waitFor(() => {
      expect(screen.getByText("We couldn't load this profile")).toBeInTheDocument();
    });
    // The stale profile-1 name must be gone (pre-fix it remained on screen).
    expect(screen.queryByText('John Doe')).not.toBeInTheDocument();
  });
  it("offers to report the member from the profile's More options menu", async () => {
    const user = userEvent.setup();
    render(<ProfilePage />);
    await screen.findByText('Test bio');

    await user.click(screen.getByRole('button', { name: 'More options' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Report$/ }));

    expect(await screen.findByText('Report John Doe')).toBeInTheDocument();
    expect(
      screen.getByText("Your community's coordinators will see this. The person you report is not told who reported them."),
    ).toBeInTheDocument();
  });

  it('shows the connection the other person accepted when it is too late to cancel the request', async () => {
    const usual = mockApiGet.getMockImplementation();
    let status = 'pending_sent';
    mockApiGet.mockImplementation((url: string) => (url.includes('/connections/status/')
      ? Promise.resolve({ success: true, data: { status, connection_id: 7 } })
      : usual!(url)));
    vi.mocked(api.delete).mockImplementationOnce(async () => {
      status = 'connected';
      return { success: false, code: 'CONNECTION_STATE_CHANGED', error: 'It changed.' };
    });
    render(<ProfilePage />);
    await userEvent.click(await screen.findByRole('button', { name: /cancel request/i }));

    expect(api.delete).toHaveBeenCalledWith('/v2/connections/7?expected_status=pending');
    await waitFor(() => expect(screen.queryByRole('button', { name: /cancel request/i })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /^connect$/i })).not.toBeInTheDocument();
  });

  it('does not offer to report yourself', async () => {
    routeState.id = '1';
    render(<ProfilePage />);
    await waitFor(() => {
      expect(screen.queryByTestId('loading-screen')).not.toBeInTheDocument();
    });
    expect(screen.queryByRole('button', { name: 'More options' })).not.toBeInTheDocument();
    expect(screen.queryByText(/^Report /)).not.toBeInTheDocument();
  });
});
