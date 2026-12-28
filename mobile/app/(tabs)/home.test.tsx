// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';

// --- Mocks ---

jest.mock('@/components/reactions/ReactorsSheet', () => 'View');
const mockRouterPush = jest.fn();
// Answers per module key, and carries a tenant, because the screen distinguishes
// "this community switched the feed off" from "we do not know yet".
const mockHasModule = jest.fn((_module: string) => true);
let mockTenant: { id: number; slug: string } | null = { id: 2, slug: 'hour-timebank' };

const mockUseScrollToTop = jest.fn();
jest.mock('@react-navigation/native', () => ({ useScrollToTop: (ref: unknown) => mockUseScrollToTop(ref) }));

const mockMonthTotals = jest.fn();
jest.mock('@/lib/api/community', () => ({ getCommunityThisMonth: () => mockMonthTotals() }));

let mockNewPosts = { hasNewPosts: false, check: jest.fn() };
const mockUseNewPostsNotice = jest.fn();
jest.mock('@/lib/feed/useNewPostsNotice', () => ({
  useNewPostsNotice: (options: unknown) => { mockUseNewPostsNotice(options); return mockNewPosts; },
}));

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSegments: () => ['(tabs)'],
  router: { push: (...args: unknown[]) => mockRouterPush(...args), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ setOptions: jest.fn() }),
  // The feed re-reads on focus only when a writer marked it stale, so the effect runs
  // its callback once here — the same as arriving on the screen.
  useFocusEffect: (callback: () => void) => callback(),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'feed.greeting': opts ? `Hello, ${String(opts.name ?? '')}` : 'Hello, Friend',
        'feed.emptyTitle': 'No activity yet. Say hello to your community!',
        'notifications.title': 'Notifications',
        'notifications.titleWithCount': `Notifications, ${String(opts?.unread ?? '')} unread`,
        'dashboard.balance': 'Balance',
        'dashboard.hours': `${String(opts?.count ?? 0)} hours`,
        'dashboard.upcomingEvents': 'Upcoming events',
        'dashboard.openRequests': 'Open requests',
        'dashboard.notifications': 'Notifications',
        'dashboard.unavailable': '-',
        'dashboard.openCard': `Open ${String(opts?.label ?? '')}`,
        'newPost.title': 'Create post',
        'newPost.placeholder': "What's on your mind?",
        'common:labels.friend': 'Friend',
        'common:buttons.retry': 'Retry',
        'common:endOfList': 'You have reached the end',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

let mockAuthUser: Record<string, unknown> = { id: 1, email: 'alice@example.com', name: 'Alice Smith' };
const mockGetMe = jest.fn();
jest.mock('@/lib/api/auth', () => ({ ...jest.requireActual('@/lib/api/auth'), getMe: () => mockGetMe() }));
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({
    user: mockAuthUser,
    refreshUser: jest.fn(),
    displayName: 'Alice Smith',
    logout: jest.fn(),
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({
    hasFeature: () => true,
    hasModule: (module: string) => mockHasModule(module),
    tenant: mockTenant,
  }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
    borderSubtle: '#eeeeee',
    error: '#e53e3e',
    errorBg: '#fff5f5',
  }),
}));

const mockUsePaginatedApi = jest.fn();
jest.mock('@/lib/hooks/usePaginatedApi', () => ({
  usePaginatedApi: (...args: unknown[]) => mockUsePaginatedApi(...args),
}));

const mockRealtimeContext = {
  unreadMessages: 0,
  unreadNotifications: 0,
  refreshCounts: jest.fn(),
  subscribeToMessages: jest.fn(() => jest.fn()),
};
jest.mock('@/lib/context/RealtimeContext', () => ({
  useRealtimeContext: () => mockRealtimeContext,
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/lib/api/feed', () => ({
  getFeed: jest.fn(),
  getFeedAuthor: (item: { user_id?: number; author_name?: string | null; author_avatar?: string | null; author?: { id: number; name: string; avatar_url?: string | null }; user?: { id: number; name: string; avatar_url?: string | null; avatar?: string | null } }, fallbackName: string) => ({
    id: item.user_id ?? item.author?.id ?? item.user?.id ?? 0,
    name: item.author_name ?? item.author?.name ?? item.user?.name ?? fallbackName,
    avatar: item.author_avatar ?? item.author?.avatar_url ?? item.user?.avatar_url ?? item.user?.avatar ?? null,
  }),
  // Real behaviour, not a stub: the feed page must actually drop gamification
  // milestones, and a pass-through mock would hide a regression.
  excludeGamificationMilestones: <T extends { type: string }>(items: T[]) =>
    items.filter((item) => item.type !== 'badge_earned' && item.type !== 'level_up'),
}));

jest.mock('@/lib/api/wallet', () => ({
  getWalletBalance: jest.fn(() => Promise.resolve({ data: { balance: 12 } })),
}));

jest.mock('@/lib/api/events', () => ({
  getEvents: jest.fn(() => Promise.resolve({ data: [{ id: 1 }, { id: 2 }], meta: { per_page: 5, has_more: false, cursor: null } })),
}));

jest.mock('@/lib/api/exchanges', () => ({
  getExchanges: jest.fn(() => Promise.resolve({ data: [{ id: 1 }, { id: 2 }, { id: 3 }], meta: { per_page: 5, has_more: false, cursor: null } })),
}));

jest.mock('@/components/FeedItem', () => {
  const MockFeedItem = ({
    item,
    onOpenComments,
  }: {
    item: { id: number; type?: string; content?: string; comments_count?: number };
    onOpenComments?: (target: { targetType: string; targetId: number; initialCount: number }) => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <>
        <Text>{item.content ?? `feed-item-${item.id}`}</Text>
        <Pressable
          accessibilityLabel={`open-comments-${item.id}`}
          onPress={() => onOpenComments?.({
            targetType: item.type ?? 'post',
            targetId: item.id,
            initialCount: item.comments_count ?? 0,
          })}
        >
          <Text>{`comments-button-${item.id}`}</Text>
        </Pressable>
      </>
    );
  };
  MockFeedItem.displayName = 'MockFeedItem';
  return MockFeedItem;
});

jest.mock('@/components/comments/CommentSheet', () => {
  const MockCommentSheet = ({
    visible,
    targetType,
    targetId,
    initialCount,
    onCountChange,
  }: {
    visible: boolean;
    targetType: string;
    targetId: number;
    initialCount?: number;
    onCountChange?: (count: number) => void;
  }) => {
    const { Pressable, Text } = require('react-native');
    if (!visible) return null;
    return (
      <>
        <Text>{`home-comments-${targetType}-${targetId}`}</Text>
        <Text>{`sheet-count-${initialCount}`}</Text>
        <Pressable accessibilityLabel="mock-comment-count-change" onPress={() => onCountChange?.(7)}>
          <Text>count-change</Text>
        </Pressable>
      </>
    );
  };
  MockCommentSheet.displayName = 'MockCommentSheet';
  return MockCommentSheet;
});

jest.mock('@/components/OfflineBanner', () => () => null);
jest.mock('@/components/TenantBanner', () => () => null);
jest.mock('@/components/ui/Skeleton', () => ({
  FeedItemSkeleton: () => null,
  ExchangeCardSkeleton: () => null,
  ProfileSkeleton: () => null,
}));

// --- Tests ---

import HomeScreen from './home';
import { markFeedStale } from '@/lib/feedRefreshSignal';
import { getEvents } from '@/lib/api/events';
import { getExchanges } from '@/lib/api/exchanges';
import { getWalletBalance } from '@/lib/api/wallet';

const defaultPaginatedState = {
  items: [],
  isLoading: false,
  isLoadingMore: false,
  error: null,
  hasMore: false,
  loadMore: jest.fn(),
  refresh: jest.fn(),
  mutateItems: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUsePaginatedApi.mockReturnValue(defaultPaginatedState);
  mockRealtimeContext.unreadNotifications = 0;
  mockRealtimeContext.unreadMessages = 0;
  // 🔴 `clearAllMocks` clears calls, NOT return values, so a `mockReturnValue(false)`
  // in a feed-switched-off case leaked into every test after it. That was invisible
  // while only the composer was gated on the module; now that the header is too, the
  // leak would have failed the hashtag-door case purely on test order.
  mockHasModule.mockReturnValue(true);
  mockTenant = { id: 2, slug: 'hour-timebank' };
  mockAuthUser = { id: 1, email: 'alice@example.com', name: 'Alice Smith', prefers_chronological_feed: false };
  mockNewPosts = { hasNewPosts: false, check: jest.fn() };
  mockMonthTotals.mockResolvedValue({ data: { month: '2026-12', hours_shared: 0, new_members: 0, new_listings: 0 } });
});

const mockFeedItem = {
  id: 1,
  type: 'post' as const,
  content: 'Hello, timebank!',
  created_at: '2026-01-01T10:00:00Z',
  user: { id: 1, name: 'Alice Smith', avatar_url: null },
  likes_count: 0,
  comments_count: 0,
  has_liked: false,
};

describe('HomeScreen', () => {
  describe('location reminder', () => {
    it('shows the reminder when the server says the member has no location', () => {
      mockAuthUser = { ...mockAuthUser, onboarding_completed: true, location_missing: true };
      const { getByTestId } = render(<HomeScreen />);
      expect(getByTestId('location-missing-card')).toBeTruthy();
    });

    it('never offers a way to hide it', () => {
      mockAuthUser = { ...mockAuthUser, onboarding_completed: true, location_missing: true };
      const { queryByTestId } = render(<HomeScreen />);
      expect(queryByTestId('location-missing-dismiss')).toBeNull();
    });

    it.each([
      ['has a location', { onboarding_completed: true, location_missing: false }],
      // Right after sign-in the user object has no such field. Absent is not "missing".
      ['has just signed in (field absent)', { onboarding_completed: true }],
      ['has not finished onboarding', { onboarding_completed: false, location_missing: true }],
    ])('shows no reminder when the member %s', (_label, extra) => {
      mockAuthUser = { ...mockAuthUser, ...extra };
      const { queryByTestId } = render(<HomeScreen />);
      expect(queryByTestId('location-missing-card')).toBeNull();
    });
  });

  it('says at the top that a refresh failed, and keeps the posts it has', () => {
    const refresh = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem], isLoading: true, refresh });
    const screen = render(<HomeScreen />);
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem], error: 'Connection interrupted', refresh });
    screen.rerender(<HomeScreen />);

    expect(screen.getByText('Hello, timebank!')).toBeTruthy();
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
    // Said once, where the member is, not at the end of a long list.
    expect(screen.queryByText('Connection interrupted')).toBeNull();
    fireEvent.press(screen.getByText('Retry'));
    expect(refresh).toHaveBeenCalledTimes(1);

    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem], isLoading: true, refresh });
    screen.rerender(<HomeScreen />);
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();

    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem], refresh });
    screen.rerender(<HomeScreen />);
    expect(screen.queryByTestId('refresh-failed-notice')).toBeNull();
  });

  it('keeps saying the refresh failed while older posts are loaded, and shows no error for them', () => {
    const page = { ...defaultPaginatedState, items: [mockFeedItem], hasMore: true };
    mockUsePaginatedApi.mockReturnValue({ ...page, isLoading: true });
    const screen = render(<HomeScreen />);
    const step = (state: object) => {
      mockUsePaginatedApi.mockReturnValue({ ...page, ...state });
      screen.rerender(<HomeScreen />);
    };
    step({ error: 'Connection interrupted' });
    step({ error: 'Connection interrupted', isLoadingMore: true });
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
    expect(screen.queryByText('Connection interrupted')).toBeNull();

    // The older page arrived. The newest posts are still missing.
    step({});
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();

    step({ isLoading: true });
    step({});
    expect(screen.queryByTestId('refresh-failed-notice')).toBeNull();
  });

  it('tries the next page again, not the whole feed, when loading more failed', () => {
    const refresh = jest.fn();
    const loadMore = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem], hasMore: true, isLoadingMore: true, refresh, loadMore });
    const screen = render(<HomeScreen />);
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem], hasMore: true, error: 'Connection interrupted', refresh, loadMore });
    screen.rerender(<HomeScreen />);

    expect(screen.queryByTestId('refresh-failed-notice')).toBeNull();
    expect(screen.getByText('Connection interrupted')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('leaves the next try to the member after loading more failed, instead of asking for ever', () => {
    const loadMore = jest.fn();
    const page = { ...defaultPaginatedState, items: [mockFeedItem], hasMore: true, loadMore };
    mockUsePaginatedApi.mockReturnValue({ ...page, isLoadingMore: true });
    const screen = render(<HomeScreen />);
    const step = (state: object) => {
      mockUsePaginatedApi.mockReturnValue({ ...page, ...state });
      screen.rerender(<HomeScreen />);
    };
    step({ error: 'Connection interrupted' });
    // The list asks again each time the footer changes height.
    screen.getByTestId('feed-list').props.onEndReached();
    expect(loadMore).not.toHaveBeenCalled();

    fireEvent.press(screen.getByText('Retry'));
    expect(loadMore).toHaveBeenCalledTimes(1);
    // The message stays put while that runs, so the footer keeps its height.
    step({ error: 'Connection interrupted', isLoadingMore: true });
    expect(screen.getByText('Connection interrupted')).toBeTruthy();

    step({});
    expect(screen.queryByText('Connection interrupted')).toBeNull();
    screen.getByTestId('feed-list').props.onEndReached();
    expect(loadMore).toHaveBeenCalledTimes(2);
  });

  it('does not call a first load that failed a failed refresh', () => {
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, isLoading: true });
    const screen = render(<HomeScreen />);
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, error: 'Connection interrupted' });
    screen.rerender(<HomeScreen />);
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem] });
    screen.rerender(<HomeScreen />);
    expect(screen.queryByTestId('refresh-failed-notice')).toBeNull();
  });

  it('ends the pull-to-refresh spinner where the feed is switched off', () => {
    mockHasModule.mockReturnValue(false);
    const screen = render(<HomeScreen />);
    const control = () => screen.getByTestId('feed-list').props.refreshControl.props;
    act(() => control().onRefresh());
    expect(control().refreshing).toBe(false);
  });

  it('renders the greeting with the user first name', () => {
    const { getByText } = render(<HomeScreen />);
    expect(getByText('Hello, Alice', { exact: false })).toBeTruthy();
  });

  it('keeps dashboard summary cards off the feed-first landing page', () => {
    const { queryByText } = render(<HomeScreen />);

    expect(queryByText('Balance')).toBeNull();
    expect(queryByText('Upcoming events')).toBeNull();
    expect(queryByText('Open requests')).toBeNull();
    expect(getWalletBalance).not.toHaveBeenCalled();
    expect(getEvents).not.toHaveBeenCalled();
    expect(getExchanges).not.toHaveBeenCalled();
  });

  it('renders empty state when feed has no items and is not loading', () => {
    const { getByText } = render(<HomeScreen />);
    expect(getByText('No activity yet. Say hello to your community!')).toBeTruthy();
  });

  it('does not show empty text while loading', () => {
    mockUsePaginatedApi.mockReturnValueOnce({
      items: [],
      isLoading: true,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { queryByText } = render(<HomeScreen />);
    expect(queryByText('No activity yet. Say hello to your community!')).toBeNull();
  });

  it('renders feed items when data is loaded', () => {
    mockUsePaginatedApi.mockReturnValueOnce({
      items: [mockFeedItem],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText } = render(<HomeScreen />);
    expect(getByText('Hello, timebank!')).toBeTruthy();
  });

  it('opens feed comments from a screen-level sheet outside clipped list rows', () => {
    mockUsePaginatedApi.mockReturnValueOnce({
      items: [{ ...mockFeedItem, comments_count: 2 }],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByLabelText, getByText } = render(<HomeScreen />);

    fireEvent.press(getByLabelText('open-comments-1'));

    expect(getByText('home-comments-post-1')).toBeTruthy();
  });

  it('hands the open comment sheet its own new count', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [{ ...mockFeedItem, comments_count: 2 }],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByLabelText, getByText } = render(<HomeScreen />);

    fireEvent.press(getByLabelText('open-comments-1'));
    fireEvent.press(getByLabelText('mock-comment-count-change'));

    expect(getByText('home-comments-post-1')).toBeTruthy();
    expect(getByText('sheet-count-7')).toBeTruthy();
  });

  it('shows error message with Retry button when feed fails to load', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [],
      isLoading: false,
      isLoadingMore: false,
      error: 'Network error',
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText } = render(<HomeScreen />);
    expect(getByText('Network error')).toBeTruthy();
    expect(getByText('Retry')).toBeTruthy();
  });

  it('shows unread notification badge when there are unread notifications', () => {
    mockRealtimeContext.unreadNotifications = 3;

    const { getByLabelText } = render(<HomeScreen />);
    /*
      🔴 Asserted on the BELL's accessible name, not on a floating "3".

      The badge is now `pointerEvents="none"` and hidden from the accessibility tree,
      because it sat on top of the bell and swallowed roughly 9% of its taps — measured on
      the emulator on 2026-09-06, and the owner's "sometimes you click them and they do
      nothing". Hiding it from assistive technology means the count has to reach a screen
      reader some other way, so the button now carries it in its own label. That is the
      thing worth asserting: a stray text node proved the number was drawn somewhere; this
      proves it is announced.
    */
    expect(getByLabelText('Notifications, 3 unread')).toBeTruthy();
  });

  it('shows the unread count when notification count is two digits', () => {
    mockRealtimeContext.unreadNotifications = 14;

    const { getByLabelText } = render(<HomeScreen />);
    expect(getByLabelText('Notifications, 14 unread')).toBeTruthy();
  });

  it('caps the unread notification badge at 99+', () => {
    mockRealtimeContext.unreadNotifications = 124;

    const { getByLabelText } = render(<HomeScreen />);
    expect(getByLabelText('Notifications, 99+ unread')).toBeTruthy();
  });

  /*
    🔴 Journey 2.9. This app could read a community's feed and never write to it — there
    was no composer, no client call and no way in. The row below is the way in, so its
    absence is a regression worth a test of its own.
  */
  it('offers a way to write a post, and opens the composer', () => {
    const { getByTestId } = render(<HomeScreen />);

    fireEvent.press(getByTestId('feed-composer-trigger'));

    expect(mockRouterPush).toHaveBeenCalledWith('/(modals)/new-post');
  });

  it('hides the composer when the community has its feed switched off', () => {
    mockHasModule.mockReturnValue(false);

    const { queryByTestId } = render(<HomeScreen />);

    expect(queryByTestId('feed-composer-trigger')).toBeNull();
  });

  /*
    🔴 The feed's furniture must go with the feed.

    Switching the module off blanked only the LIST. The "Community Feed" heading, the
    hashtag door, the For You /
    Recent tabs and the filter chips all stayed, sitting above a padlock that said the
    feature was off — a working-looking feed screen with a hole in the middle, and
    controls that filtered nothing. The hashtag button was worse than cosmetic: its
    destination requires the same module, so it bounced the member straight back.

    Two things deliberately survive, and this case pins them so a later tidy-up cannot
    take them: the greeting, which is true either way and keeps the panel from becoming
    a lone icon, and the notification bell, which is the only door to notifications on
    this screen.
  */
  it('hides the feed heading, hashtag door and filters when the feed is switched off', () => {
    mockHasModule.mockReturnValue(false);

    const { queryByTestId, queryByText, queryByLabelText } = render(<HomeScreen />);

    expect(queryByTestId('feed-unavailable')).toBeTruthy();
    expect(queryByText('feed.title')).toBeNull();
    expect(queryByTestId('home-hashtags')).toBeNull();
    expect(queryByText('mode.forYou')).toBeNull();
    expect(queryByText('mode.recent')).toBeNull();
    expect(queryByText('filter.all')).toBeNull();
    expect(queryByText('filter.listings')).toBeNull();

    expect(queryByText('Hello, Alice', { exact: false })).toBeTruthy();
    expect(queryByLabelText('Notifications')).toBeTruthy();
  });

  /*
    The other half of the same rule: an unknown configuration keeps the feed. `hasModule`
    returns false while the tenant config is still being read (cold start, offline first
    paint), so gating on it alone blinked the whole feed out for every member for as long
    as that lasted.
  */
  it('keeps the feed and its controls while the community configuration is still unknown', () => {
    mockTenant = null;
    mockHasModule.mockReturnValue(false);

    const { queryByTestId, queryByText } = render(<HomeScreen />);

    expect(queryByTestId('feed-unavailable')).toBeNull();
    expect(queryByTestId('feed-composer-trigger')).toBeTruthy();
    expect(queryByTestId('home-hashtags')).toBeTruthy();
  });

  /*
    Journey 2.13 — loading more as you scroll. Walked on the emulator 2026-08-23 against a
    44-item feed: one initial request, then two cursor requests, ending in "You've reached
    the end" with no card repeated. These cases hold the two halves that walk cannot leave
    behind: the list is actually wired to ask for the next page, and the feed's own page
    extractor reads the server's real `meta`.
  */
  it('asks for the next page when the member reaches the end of the list', () => {
    const loadMore = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, hasMore: true, loadMore });

    const { getByTestId } = render(<HomeScreen />);
    const list = getByTestId('feed-list');

    list.props.onEndReached();
    expect(loadMore).toHaveBeenCalledTimes(1);
    // A threshold of 0 only fires at the very bottom, which reads as a dead scroll.
    expect(list.props.onEndReachedThreshold).toBeGreaterThan(0);
  });

  it('reads the cursor and has_more the server really sends, and never lists a card twice', () => {
    render(<HomeScreen />);

    // The extractor is the second argument the screen hands the pagination hook.
    const extractor = mockUsePaginatedApi.mock.calls[0]?.[1] as (r: unknown) => {
      items: unknown[]; cursor: string | null; hasMore: boolean;
    };
    expect(typeof extractor).toBe('function');

    // Real page-1 meta from `GET /v2/feed?per_page=20&mode=ranked`, 2026-08-23.
    const page = extractor({
      data: [
        { type: 'post', id: 208 },
        { type: 'post', id: 209 },
        // 🔴 A ranked feed can serve the same thing twice in one page — two keys the same
        // would be duplicate FlatList keys, so one has to go.
        { type: 'post', id: 208 },
        // Same id, different kind: a genuinely different card, which must be kept.
        { type: 'listing', id: 208 },
      ],
      meta: { per_page: 20, has_more: true, cursor: 'YzNjOTQ1NmYwODhkMWRmNGI2YTI3ZTVj' },
    });

    expect(page.items).toHaveLength(3);
    expect(page.cursor).toBe('YzNjOTQ1NmYwODhkMWRmNGI2YTI3ZTVj');
    expect(page.hasMore).toBe(true);

    // The last page: `has_more` false and no cursor, which is what stops the scrolling.
    const last = extractor({ data: [{ type: 'badge_earned', id: 677 }], meta: { per_page: 20, has_more: false, cursor: null } });
    expect(last.hasMore).toBe(false);
    expect(last.cursor).toBeNull();
    /*
     * …and that page's only row is a gamification badge card, which is no longer
     * feed content (owner instruction, 2026-08-27). It is dropped here rather
     * than left to render as nothing, because a row that renders nothing still
     * leaves a FlatList row and its separator behind. A phone can hold a cached
     * page for days, so a stale payload has to be filtered, not trusted.
     */
    expect(last.items).toHaveLength(0);
  });

  it('drops gamification milestone cards from a feed page and keeps the real content', () => {
    render(<HomeScreen />);

    const extractor = mockUsePaginatedApi.mock.calls[0]?.[1] as (r: unknown) => {
      items: { type: string; id: number }[]; cursor: string | null; hasMore: boolean;
    };

    const page = extractor({
      data: [
        { type: 'post', id: 1 },
        { type: 'badge_earned', id: 2 },
        { type: 'listing', id: 3 },
        { type: 'level_up', id: 4 },
      ],
      meta: { per_page: 20, has_more: false, cursor: null },
    });

    expect(page.items.map((item) => item.type)).toEqual(['post', 'listing']);
  });

  it('says the list has ended, rather than looking like it is still loading', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [mockFeedItem],
      hasMore: false,
    });

    const { getByText } = render(<HomeScreen />);

    expect(getByText('You have reached the end')).toBeTruthy();
  });

  it('re-reads the feed on focus only after something was written', () => {
    // Arriving on the screen must not cost a second request…
    const refresh = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, refresh });

    const view = render(<HomeScreen />);
    expect(refresh).not.toHaveBeenCalled();

    // …but a post written elsewhere must not leave the member looking at a list
    // without their own post in it.
    markFeedStale();
    view.rerender(<HomeScreen />);

    expect(refresh).toHaveBeenCalledTimes(1);
  });

  /*
    🔴 Hashtag discovery had NO door. `feed-hashtags`, and through it the single-tag
    feed, could only be reached by an external deep link — so a tag shown on a post
    led to a screen the member could never navigate to on purpose. The web feed
    carries the same entry point.
  */
  it('offers hashtag discovery from the feed header', () => {
    const { getByTestId } = render(<HomeScreen />);

    fireEvent.press(getByTestId('home-hashtags'));

    expect(mockRouterPush).toHaveBeenCalledWith('/(modals)/feed-hashtags');
  });

  it('goes back to the top when Home is tapped again', () => {
    render(<HomeScreen />);
    expect(mockUseScrollToTop).toHaveBeenCalledWith(expect.objectContaining({ current: expect.anything() }));
  });

  it('keeps the loaded posts in step with what a member does on a card', () => {
    const { announceFeedChange } = require('@/lib/feed/feedListEdits');
    const mutateItems = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem], mutateItems });
    render(<HomeScreen />);

    announceFeedChange({ type: 'post', id: 1 }, { is_liked: true });

    expect(mutateItems.mock.calls[0]![0]([mockFeedItem])[0]).toMatchObject({ id: 1, is_liked: true });
  });

  it('offers new posts, and shows them when asked', () => {
    const refresh = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockFeedItem], refresh });
    const screen = render(<HomeScreen />);
    expect(screen.queryByTestId('feed-new-posts')).toBeNull();

    mockNewPosts = { hasNewPosts: true, check: jest.fn() };
    screen.rerender(<HomeScreen />);
    fireEvent.press(screen.getByTestId('feed-new-posts'));

    // For You is ranked, so the new post could be far down it. Recent always starts with it.
    expect(mockUsePaginatedApi.mock.lastCall![2]).toEqual(['recent', 'all', null]);
    expect(refresh).not.toHaveBeenCalled();

    // Already in Recent: read it again.
    fireEvent.press(screen.getByTestId('feed-new-posts'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  // Settings had saved "Show latest activity first" since it was built, and this page never read it.
  it('opens on Recent for a member who chose the latest activity first, and still lets them switch', () => {
    mockAuthUser = { ...mockAuthUser, prefers_chronological_feed: true };
    const screen = render(<HomeScreen />);
    expect(mockUsePaginatedApi.mock.lastCall![2]).toEqual(['recent', 'all', null]);

    // Turned off again in Settings: the page follows without a restart.
    mockAuthUser = { ...mockAuthUser, prefers_chronological_feed: false };
    screen.rerender(<HomeScreen />);
    expect(mockUsePaginatedApi.mock.lastCall![2]).toEqual(['ranking', 'all', null]);
    expect(mockGetMe).not.toHaveBeenCalled();
  });

  it('asks for the choice right after sign-in, when the profile it has is a short one', async () => {
    mockAuthUser = { id: 1, email: 'alice@example.com', name: 'Alice Smith' };
    mockGetMe.mockResolvedValue({ data: { id: 1, prefers_chronological_feed: true } });
    render(<HomeScreen />);
    await waitFor(() => expect(mockUsePaginatedApi.mock.lastCall![2]).toEqual(['recent', 'all', null]));
  });

  it('checks for new posts in the view on screen, newest first', async () => {
    const { getFeed } = require('@/lib/api/feed');
    getFeed.mockResolvedValue({ data: [mockFeedItem, { ...mockFeedItem, id: 2, type: 'level_up' }], meta: {} });
    render(<HomeScreen />);
    const options = mockUseNewPostsNotice.mock.calls[0]![0] as { fetchLatest: () => Promise<{ id: number }[]> };

    await expect(options.fetchLatest()).resolves.toEqual([mockFeedItem]);
    expect(getFeed).toHaveBeenCalledWith(1, null, { filter: 'all', mode: 'recent', subtype: null, perPage: 5 });
  });

  it('offers the way back when a filter finds nothing', () => {
    const screen = render(<HomeScreen />);
    expect(screen.queryByText('feed.showAll')).toBeNull();

    fireEvent.press(screen.getByLabelText('filter.polls'));
    expect(screen.getByText('feed.emptyFilteredTitle')).toBeTruthy();
    fireEvent.press(screen.getByText('feed.showAll'));

    expect(screen.getByText('No activity yet. Say hello to your community!')).toBeTruthy();
  });

  describe('the month in the community', () => {
    const posts = [1, 2, 3, 4].map((id) => ({ ...mockFeedItem, id, content: `post ${id}` }));
    beforeEach(() => mockMonthTotals.mockResolvedValue({ data: { month: '2026-12', hours_shared: 4, new_members: 2, new_listings: 0 } }));

    it('comes after the first posts instead of pushing them down', async () => {
      mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: posts });
      const screen = render(<HomeScreen />);
      await screen.findByTestId('community-month-highlight');

      const order = screen.root
        .findAll((node) => typeof node.type === 'string'
          && (node.props.testID === 'community-month-highlight' || /^post \d$/.test(String(node.props.children))))
        .map((node) => (node.props.testID ? 'month' : String(node.props.children)));
      expect(order).toEqual(['post 1', 'post 2', 'post 3', 'month', 'post 4']);
      expect(screen.getAllByTestId('community-month-highlight')).toHaveLength(1);
    });

    it('comes after the last post of a short list', async () => {
      mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: posts.slice(0, 1) });
      expect(await render(<HomeScreen />).findByTestId('community-month-highlight')).toBeTruthy();
    });

    it('is still there when the community has no posts, or its feed is switched off', async () => {
      const empty = render(<HomeScreen />);
      expect(await empty.findByTestId('community-month-highlight')).toBeTruthy();
      empty.unmount();

      mockHasModule.mockReturnValue(false);
      expect(await render(<HomeScreen />).findByTestId('community-month-highlight')).toBeTruthy();
    });
  });
});
