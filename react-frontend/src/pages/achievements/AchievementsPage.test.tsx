// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Tests for AchievementsPage
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, userEvent } from '@/test/test-utils';

vi.mock('@/lib/api', () => ({
  api: {
    get: vi.fn().mockResolvedValue({
      success: true,
      data: [],
      meta: { available_types: [] },
    }),
    post: vi.fn().mockResolvedValue({ success: true }),
    put: vi.fn().mockResolvedValue({ success: true }),
  },
  tokenManager: { getTenantId: vi.fn() },
}));

vi.mock('@/contexts', () => ({
  useAuth: vi.fn(() => ({
    user: { id: 1, first_name: 'Test' },
    isAuthenticated: true,
  })),
  useTenant: vi.fn(() => ({
    tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
    tenantPath: (p: string) => `/test${p}`,
    hasFeature: vi.fn(() => true),
    hasModule: vi.fn(() => true),
  })),
  useToast: vi.fn(() => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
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
}));

// AchievementsPage imports useToast from '@/contexts/ToastContext' directly at five call sites,
// so the override in the '@/contexts' barrel above is dead — vitest resolves mocks per specifier.
// It has been passing only because test-utils wraps a real ToastProvider, which means toasts were
// being swallowed by the real provider rather than observed here.
vi.mock('@/contexts/ToastContext', () => ({
  useToast: vi.fn(() => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  })),
  ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/hooks', () => ({
  usePageTitle: vi.fn(),
}));

vi.mock('@/lib/logger', () => ({
  logError: vi.fn(),
}));

vi.mock('@/components/ui', async () => (await import('@/test/uiMock')).uiMock);

vi.mock('@/components/feedback', () => ({
  EmptyState: ({ title, description }: { title: string; description?: string }) => (
    <div data-testid="empty-state">
      <div>{title}</div>
      {description && <div>{description}</div>}
    </div>
  ),
}));

vi.mock('@/lib/motion', () => {  const motionProps = new Set(['variants', 'initial', 'animate', 'layout', 'transition', 'exit', 'whileHover', 'whileTap', 'whileInView', 'viewport']);  const filterMotion = (props: Record<string, unknown>) => {    const filtered: Record<string, unknown> = {};    for (const [k, v] of Object.entries(props)) {      if (!motionProps.has(k)) filtered[k] = v;    }    return filtered;  };  return {    motion: {      div: ({ children, ...props }: Record<string, unknown>) => <div {...filterMotion(props)}>{children}</div>,    },    AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,  };});

import { AchievementsPage } from './AchievementsPage';
import { api } from '@/lib/api';
import { useTenant } from '@/contexts';

describe('AchievementsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The open tab is kept in the address, which tests share.
    window.history.replaceState(null, '', '/');
    // Default mocks for profile and badges
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url.includes('/v2/gamification/profile')) {
        return Promise.resolve({
          success: true,
          data: {
            user: { id: 1, name: 'Test User', avatar_url: null },
            xp: 1200,
            level: 5,
            level_progress: {
              current_xp: 200,
              xp_for_current_level: 1000,
              xp_for_next_level: 1500,
              progress_percentage: 40,
            },
            badges_count: 3,
            showcased_badges: [],
            is_own_profile: true,
          },
        });
      }
      if (url.includes('/v2/gamification/badges')) {
        return Promise.resolve({
          success: true,
          data: [
            {
              badge_key: 'first_post',
              name: 'First Post',
              description: 'Made your first post',
              icon: '',
              type: 'social',
              created_at: '2026-01-01',
              is_showcased: false,
              earned: true,
              earned_at: '2026-01-01',
            },
            {
              badge_key: 'helper',
              name: 'Helper',
              description: 'Helped 5 people',
              icon: '',
              type: 'community',
              created_at: '2026-01-05',
              is_showcased: true,
              earned: true,
              earned_at: '2026-01-05',
            },
            {
              badge_key: 'locked_badge',
              name: 'Locked Badge',
              description: 'This is locked',
              icon: '',
              type: 'special',
              created_at: '2026-01-10',
              is_showcased: false,
              earned: false,
              earned_at: null,
            },
          ],
          meta: { total: 3, available_types: ['social', 'community', 'special'] },
        });
      }
      if (url.includes('/v2/gamification/daily-reward')) {
        return Promise.resolve({
          success: true,
          data: {
            claimed_today: false,
            current_streak: 3,
            reward_xp: 25,
            next_reward_xp: 30,
            next_claim_at: null,
          },
        });
      }
      if (url.includes('/v2/gamification/challenges')) {
        return Promise.resolve({ success: true, data: [] });
      }
      if (url.includes('/v2/gamification/collections')) {
        return Promise.resolve({ success: true, data: [] });
      }
      if (url.includes('/v2/gamification/shop')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: [], meta: {} });
    });
  });

  it('renders the page heading and description', async () => {
    render(<AchievementsPage />);
    expect(screen.getByText('Achievements')).toBeInTheDocument();
    expect(screen.getByText('Track your badges, XP, and progress')).toBeInTheDocument();
  });

  it('displays badges after loading', async () => {
    render(<AchievementsPage />);
    // "First Post" can surface in more than one section (e.g. grid + recent),
    // so assert at least one instance is displayed.
    await waitFor(() => {
      expect(screen.getAllByText('First Post').length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText('Helper').length).toBeGreaterThan(0);
    // What you have comes first; the rest is one press away.
    expect(screen.queryByText('Locked Badge')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: /^Still to earn/ }));
    expect(screen.getByText('Locked Badge')).toBeInTheDocument();
    expect(screen.queryByText('First Post')).toBeNull();
  });

  // Warmth plan Phase 4 A4: a once-only celebration for badges earned since the
  // last visit. The first visit only records; old badges never celebrate.
  it('celebrates only badges earned since the last visit, and not on the first visit', async () => {
    localStorage.removeItem('nexus_badges_seen_v2_2_1');
    const first = render(<AchievementsPage />);
    await waitFor(() => expect(screen.getAllByText('First Post').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('badge-unlocked')).toBeNull();
    expect(JSON.parse(localStorage.getItem('nexus_badges_seen_v2_2_1') ?? '[]')).toEqual(['first_post', 'helper']);
    first.unmount();

    localStorage.setItem('nexus_badges_seen_v2_2_1', JSON.stringify(['first_post']));
    render(<AchievementsPage />);
    const banner = await screen.findByTestId('badge-unlocked');
    expect(banner).toHaveTextContent('Helper');
    expect(banner).not.toHaveTextContent('First Post');
    // Real words, not the name of a wording key: the banner once asked for
    // `badge_unlocked` at the top of the feed wording, where no such key is.
    expect(banner).toHaveTextContent('Badge unlocked: Helper');
    expect(banner).not.toHaveTextContent('badge_unlocked');
    localStorage.removeItem('nexus_badges_seen_v2_2_1');
  });

  it('shows XP profile card with level and XP info', async () => {
    render(<AchievementsPage />);
    await waitFor(() => {
      expect(screen.getByText('Level 5')).toBeInTheDocument();
    });
    expect(screen.getByText('1,200 XP total')).toBeInTheDocument();
  });

  it('does not crash the page when the profile is missing xp / level_progress (degraded backend)', async () => {
    // Regression: the XP profile card did `profile.xp.toLocaleString()` and
    // `profile.level_progress.progress_percentage` directly. The profile is set from a
    // blind cast (`as unknown as GamificationProfile`), so a degraded response
    // (success:true but missing xp / level_progress — e.g. a backend catch-fallback)
    // threw during render and blanked the WHOLE Achievements page via the error
    // boundary. The card must now coerce those to 0 and render.
    vi.mocked(api.get).mockImplementation((url: string) => {
      if (url.includes('/v2/gamification/profile')) {
        return Promise.resolve({
          success: true,
          data: {
            user: { id: 1, name: 'Test User', avatar_url: null },
            level: 5,
            badges_count: 3,
            showcased_badges: [],
            is_own_profile: true,
            // xp and level_progress deliberately omitted
          },
        });
      }
      return Promise.resolve({ success: true, data: [], meta: { available_types: [] } });
    });
    render(<AchievementsPage />);
    await waitFor(() => {
      expect(screen.getByText('Level 5')).toBeInTheDocument();
    });
    // Renders the card with a coerced 0 instead of crashing to the error boundary.
    expect(screen.getByText('0 XP total')).toBeInTheDocument();
    expect(screen.getByText('Achievements')).toBeInTheDocument();
  });

  it('shows badge type filter when types are available', async () => {
    render(<AchievementsPage />);
    await waitFor(() => {
      expect(screen.getByLabelText('Filter badges by type')).toBeInTheDocument();
    });
  });

  it('shows Manage Showcase button', async () => {
    render(<AchievementsPage />);
    await waitFor(() => {
      expect(screen.getByText('Manage Showcase')).toBeInTheDocument();
    });
  });

  it('shows tab navigation with Badges, Challenges, Journeys, Engagement, XP Shop', async () => {
    render(<AchievementsPage />);
    await waitFor(() => {
      // "Badges" appears in profile card ("3 Badges") and tab, use getAllByText
      expect(screen.getAllByText('Badges').length).toBeGreaterThanOrEqual(1);
    });
    expect(screen.getByText('Challenges')).toBeInTheDocument();
    expect(screen.getByText('Journeys')).toBeInTheDocument();
    expect(screen.getByText('Engagement')).toBeInTheDocument();
    expect(screen.getByText('XP Shop')).toBeInTheDocument();
  });

  // E-005 (2026-09-12). The purchase endpoint refuses a request without an
  // 8–191 character operation key (422), and this page sent only item_id, so
  // no web purchase could succeed. The key lets a retried request replay the
  // original purchase instead of spending XP twice.
  it('sends an operation key with every XP shop purchase, which the API requires', async () => {
    const mockedGet = vi.mocked(api.get);
    const previous = mockedGet.getMockImplementation();
    // api.get is generic, so a concrete shop payload is not assignable to its
    // return type without a cast; cast the whole implementation once.
    mockedGet.mockImplementation(((url: string) => {
      if (url.includes('/v2/gamification/shop')) {
        return Promise.resolve({
          success: true,
          data: [
            {
              id: 7,
              name: 'Golden frame',
              description: 'A gold accent for your profile',
              cost_xp: 10,
              xp_cost: 10,
              item_type: 'perk',
              icon: null,
              can_purchase: true,
              user_purchases: 0,
              stock_limit: null,
              is_active: true,
            },
          ],
          meta: { user_xp: 500 },
        });
      }
      return previous ? previous(url) : Promise.resolve({ success: true, data: [], meta: {} });
    }) as unknown as typeof api.get);
    vi.mocked(api.post).mockResolvedValue({ success: true, data: { success: true } });

    render(<AchievementsPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByText('XP Shop'));
    await user.click(await screen.findByRole('button', { name: 'Purchase' }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith(
        '/v2/gamification/shop/purchase',
        expect.objectContaining({ item_id: 7 }),
      );
    });
    const calls = vi.mocked(api.post).mock.calls;
    const body = calls[calls.length - 1]?.[1] as { idempotency_key?: unknown };
    expect(typeof body.idempotency_key).toBe('string');
    expect((body.idempotency_key as string).length).toBeGreaterThanOrEqual(8);
    expect((body.idempotency_key as string).length).toBeLessThanOrEqual(191);
  });

  it('shows error state when API fails', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('Network error'));
    render(<AchievementsPage />);
    await waitFor(() => {
      expect(screen.getByText("We couldn't load your achievements")).toBeInTheDocument();
    });
    expect(screen.getByText('Try again')).toBeInTheDocument();
  });

  it('shows showcased chip on showcased badges', async () => {
    render(<AchievementsPage />);
    await waitFor(() => {
      expect(screen.getByText('Showcased')).toBeInTheDocument();
    });
  });

  /** Answers one address differently and leaves the rest as they are. */
  function answer(path: string, response: unknown) {
    const previous = vi.mocked(api.get).getMockImplementation();
    vi.mocked(api.get).mockImplementation(((url: string) => (
      url.includes(path) ? Promise.resolve(response) : previous?.(url)
    )) as unknown as typeof api.get);
  }

  const lockedBadge = (key: string, name: string, type: string, progress: number, threshold: number) => ({
    badge_key: key, name, description: name, icon: '', type, earned: false, earned_at: null, is_showcased: false, progress, threshold,
  });

  it('asks for locked badges and puts the closest ones first, with how far along they are', async () => {
    answer('/v2/gamification/badges', {
      success: true,
      data: [
        lockedBadge('post_25', 'Content Creator', 'post', 5, 25),
        lockedBadge('offer_5', 'Generous Soul', 'offer', 4, 5),
        lockedBadge('earn_50', 'Credit Builder', 'earn', 0, 50),
        lockedBadge('event_host_5', 'Event Organizer', 'event_host', 5, 5),
      ],
    });
    render(<AchievementsPage />);

    const section = await screen.findByRole('region', { name: 'Nearly there' });
    expect(api.get).toHaveBeenCalledWith('/v2/gamification/badges?include_locked=1');
    expect(section).toHaveTextContent(/Generous Soul.*4 of 5.*Content Creator.*5 of 25/);
    expect(section).not.toHaveTextContent('Credit Builder');
    expect(section).not.toHaveTextContent('Event Organizer');
  });

  it('does not offer a badge for a part of the site that is switched off', async () => {
    vi.mocked(useTenant).mockReturnValue({
      tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
      hasFeature: (feature: string) => feature !== 'events',
      hasModule: () => true,
    } as unknown as ReturnType<typeof useTenant>);
    answer('/v2/gamification/badges', {
      success: true,
      data: [lockedBadge('event_attend_10', 'Event Regular', 'event_attend', 3, 10), lockedBadge('offer_5', 'Generous Soul', 'offer', 4, 5)],
    });
    render(<AchievementsPage />);

    expect((await screen.findAllByText('Generous Soul')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Event Regular')).toBeNull();
  });

  it('says it could not load, not "no badges yet", when the server refuses', async () => {
    answer('/v2/gamification/badges', { success: false, error: 'nope' });
    render(<AchievementsPage />);
    expect(await screen.findByText("We couldn't load your achievements")).toBeInTheDocument();
    expect(screen.queryByText('No badges yet')).toBeNull();
  });

  it('marks a finished journey complete, names its badges and shows its XP', async () => {
    answer('/v2/gamification/collections', {
      success: true,
      data: [{
        id: 1, name: 'Joining in', description: null, icon: null, bonus_xp: 100, is_completed: true, earned_count: 1, total_count: 1,
        badges: [{ key: 'offer_1', name: 'First Offer', icon: '', type: 'offer', earned: true }],
      }],
    });
    render(<AchievementsPage />);
    await userEvent.setup().click(await screen.findByText('Journeys'));

    expect(await screen.findByText('Complete')).toBeInTheDocument();
    expect(screen.getByText('First Offer')).toBeInTheDocument();
    expect(screen.getByText('100 XP')).toBeInTheDocument();
  });

  it('shows what is left in the shop and how much XP is missing', async () => {
    const item = { description: '', item_type: 'perk', icon: null, user_purchases: 0, per_user_limit: 1, is_active: true };
    answer('/v2/gamification/shop', {
      success: true,
      data: [
        { ...item, id: 1, name: 'Bag', cost_xp: 700, stock_limit: 10, stock_remaining: 3 },
        { ...item, id: 2, name: 'Mug', cost_xp: 10, stock_limit: 5, stock_remaining: 0 },
        { ...item, id: 3, name: 'Pen', cost_xp: 10, user_purchases: 1, per_user_limit: 3, stock_remaining: null },
      ],
      meta: { user_xp: 500 },
    });
    render(<AchievementsPage />);
    await userEvent.setup().click(await screen.findByText('XP Shop'));

    expect(await screen.findByText('3 left in stock')).toBeInTheDocument();
    expect(screen.getByText('You need 200 more XP to purchase this item.')).toBeInTheDocument();
    expect(screen.getByText('Sold out')).toBeInTheDocument();
    // Bought once, may be bought three times: still on sale, not "Owned".
    expect(screen.getByRole('button', { name: 'Purchase' })).toBeInTheDocument();
    expect(screen.queryByText('Owned')).toBeNull();
  });

  it('reads the XP again when badges were handed over as the page opened', async () => {
    answer('/v2/gamification/badges', { success: true, data: [], meta: { newly_awarded: 1 } });
    render(<AchievementsPage />);
    await waitFor(() => {
      expect(vi.mocked(api.get).mock.calls.filter(([url]) => url === '/v2/gamification/profile')).toHaveLength(2);
    });
  });

  it('brings the level up to date after the daily reward is claimed', async () => {
    render(<AchievementsPage />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Claim Reward' }));
    await waitFor(() => {
      const profileCalls = vi.mocked(api.get).mock.calls.filter(([url]) => url === '/v2/gamification/profile');
      expect(profileCalls).toHaveLength(2);
    });
  });
});
