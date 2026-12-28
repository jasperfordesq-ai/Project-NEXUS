// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Linking, RefreshControl } from 'react-native';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

jest.mock('expo-router', () => ({
  // AppTopBar registers its Android back handler only while the screen is focused
  // (audit 2026-09-06, F10), so every screen mock needs this hook to exist.
  useFocusEffect: jest.fn(),
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'title': 'Notifications',
        'allCaughtUp': 'You are all caught up!',
        'allCaughtUpSub': 'You have no new notifications.',
        'markAllRead': 'Mark all read',
        'markRead': 'Mark read',
        'markGroupRead': 'Mark group read',
        'delete': 'Delete',
        'swipeMarkRead': 'Swipe action: mark read',
        'swipeMarkGroupRead': 'Swipe action: mark group read',
        'swipeDelete': 'Swipe action: delete notification',
        'marking': 'Marking...',
        'markError': 'Failed to mark as read.',
        'deleteError': 'Could not delete notification.',
        'justNow': 'Just now',
        'unreadItem': opts ? `Unread: ${String(opts.label ?? '')}` : 'Unread',
        'filterAll': 'All',
        'filterUnread': 'Unread',
        'moreOptions': 'More options',
        'settingsLink': 'Notification settings',
        'deleteAll': 'Delete all',
        'emptyTitle': 'No notifications yet',
        'showAllInGroup': opts ? `Show all ${String(opts.total ?? 0)}` : 'Show all',
        'showLatestInGroup': opts ? `Show the latest ${String(opts.total ?? 0)}` : 'Show the latest',
        'showFewer': 'Show fewer',
        'category.achievements': 'Achievements',
        'unknownActor': 'Community member',
        'andOthers': opts ? `And ${String(opts.count ?? 0)} others` : 'And others',
        'category.message': 'Message',
        'category.transaction': 'Transaction',
        'category.social': 'Social',
        'category.system': 'System',
        'category.event': 'Event',
        'category.group': 'Group',
        'category.listing': 'Listing',
        'category.connection': 'Connection',
        'category.mention': 'Mention',
        'category.other': 'Notification',
        'category.safeguarding': 'Safeguarding',
        'common:errors.alertTitle': 'Error',
        'common:buttons.retry': 'Retry',
        'common:back': 'Back',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 1 } }) }));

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
    success: '#22c55e',
    warning: '#f59e0b',
    info: '#3b82f6',
  }),
}));

const mockUsePaginatedApi = jest.fn();
jest.mock('@/lib/hooks/usePaginatedApi', () => ({
  usePaginatedApi: (...args: unknown[]) => mockUsePaginatedApi(...args),
}));

const mockUseApi = jest.fn();
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success' },
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('react-native-gesture-handler', () => {
  const React = require('react');
  const { View } = require('react-native');

  return {
    Swipeable: ({
      children,
      renderRightActions,
    }: {
      children: React.ReactNode;
      renderRightActions?: () => React.ReactNode;
    }) => (
      <View>
        {children}
        {renderRightActions ? renderRightActions() : null}
      </View>
    ),
  };
});

jest.mock('@/lib/api/notifications', () => ({
  getNotifications: jest.fn(),
  getNotificationCounts: jest.fn(),
  markAllRead: jest.fn().mockResolvedValue(undefined),
  markGroupRead: jest.fn().mockResolvedValue(undefined),
  markRead: jest.fn().mockResolvedValue(undefined),
  deleteNotification: jest.fn().mockResolvedValue(undefined),
  deleteAllNotifications: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => () => null);

const mockToastShow = jest.fn();
jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = (...args: unknown[]) => mockToastShow(...args);
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// Auto-confirm: triggering the confirm runs the action immediately,
// mirroring the old Alert.alert button-press simulation.
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (opts: { onConfirm: () => void | Promise<void> }) => {
      void opts.onConfirm();
    },
    confirmDialog: null,
  }),
}));

// The menu's actions as plain buttons: the sheet itself has its own tests.
jest.mock('@/components/ui/ActionSheet', () => {
  const { Pressable, Text } = require('react-native');
  return function MockActionSheet({ visible, actions }: { visible: boolean; actions: { label: string; onPress: () => void }[] }) {
    return visible ? actions.map((action) => (
      <Pressable key={action.label} onPress={action.onPress}><Text>{`menu: ${action.label}`}</Text></Pressable>
    )) : null;
  };
});

jest.mock('@/lib/utils/navigateToLink', () => ({
  navigateToLink: jest.fn(),
}));

jest.mock('@/lib/utils/formatRelativeTime', () => ({
  formatRelativeTime: jest.fn(() => '5 min ago'),
}));

import NotificationsScreen from './notifications';
import { router } from 'expo-router';
import { deleteAllNotifications, deleteNotification, getNotifications, markAllRead, markGroupRead, markRead } from '@/lib/api/notifications';
import { navigateToLink } from '@/lib/utils/navigateToLink';

const defaultApiState = { data: null, isLoading: false, error: null, refresh: jest.fn() };

/** The list is paginated since the 2026-09-06 audit; older notifications used to be unreachable. */
function pageState(items: unknown[] = [], overrides: Record<string, unknown> = {}) {
  return {
    items,
    isLoading: false,
    isLoadingMore: false,
    error: null,
    hasMore: false,
    loadMore: jest.fn(),
    refresh: jest.fn(),
    mutateItems: jest.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUseApi.mockReturnValue(defaultApiState);
  mockUsePaginatedApi.mockReturnValue(pageState());
});

const mockNotification = {
  id: 1,
  title: 'New message from Alice',
  message: 'Alice sent you a message about your listing.',
  is_read: false,
  category: 'message',
  link: '/messages/1',
  created_at: new Date(Date.now() - 300_000).toISOString(),
  actor: { id: 2, name: 'Alice', avatar_url: null },
};

describe('NotificationsScreen', () => {
  it('renders without crashing', () => {
    const { toJSON } = render(<NotificationsScreen />);
    expect(toJSON()).toBeTruthy();
  });

  it('renders the Notifications heading', () => {
    const { getAllByText } = render(<NotificationsScreen />);
    expect(getAllByText('Notifications').length).toBeGreaterThan(0);
  });

  it('renders the empty state when there are no notifications', () => {
    const { getByText } = render(<NotificationsScreen />);
    expect(getByText('No notifications yet')).toBeTruthy();
  });

  it('renders a loading spinner when data is loading', () => {
    mockUsePaginatedApi.mockReturnValueOnce(pageState([], { isLoading: true }));

    const { toJSON } = render(<NotificationsScreen />);
    expect(toJSON()).toBeTruthy();
  });

  // Deep audit 21 Oct 2026: wellbeing alerts were filed under `other` and drawn as the grey
  // bell. The server now sends `safeguarding`; rows stored before that still say `other`.
  it.each(['other', 'safeguarding'])('shows a wellbeing alert stored as %s as a safeguarding row with a heart icon', (category) => {
    mockUsePaginatedApi.mockReturnValueOnce(pageState([{
      ...mockNotification,
      id: 77,
      type: 'volunteer_wellbeing',
      category,
      title: 'Wellbeing alert',
      message: 'A volunteer asked for someone to get in touch.',
      link: '/admin/volunteering/wellbeing?alert=3',
      actor: null,
    }]));
    const { getByText, getByTestId } = render(<NotificationsScreen />);
    expect(getByText('Safeguarding')).toBeTruthy();
    expect(getByTestId('notification-icon-77').props.name).toBe('heart-circle-outline');
  });

  it('renders notification items when data is available', () => {
    mockUsePaginatedApi.mockReturnValueOnce(pageState([mockNotification]));

    const { getByText, queryByText } = render(<NotificationsScreen />);
    // The title is the server's type code in English words, in every language.
    expect(queryByText('New message from Alice')).toBeNull();
    expect(getByText('Alice sent you a message about your listing.')).toBeTruthy();
  });

  /**
   * 🔴 The header counted only the page that happened to be loaded. On a device with 26
   * unread notifications it read "10 unread", because the list is paginated at 20 and then
   * grouped. `/v2/notifications/counts` has the real total. Journey 7.15.
   */
  /*
    🔴 Reported by the owner on 2026-09-06: "There are things that say 'Expand', and it
    expands nothing." Reproduced on the emulator the same day — a row reading "You earned
    the 'First 5-Star' badge!" with a chip saying "18 notifications" and an "Expand group"
    button that flipped to "Collapse group" and changed nothing else on the screen.

    Two causes, one visible symptom. The control was offered for ANY grouped notification,
    and the expanded body rendered only actor avatars — so a group whose notifications carry
    no `actor_id` (an achievement, a wallet movement, a listing expiry: most types) had
    nothing to show. The server now sends the group's own notifications, and the control is
    offered only when there is something behind it.
  */
  function groupedNotification(overrides: Record<string, unknown> = {}) {
    return {
      id: 900,
      message: "You earned the 'First 5-Star' badge!",
      title: 'Achievement',
      link: null,
      is_read: false,
      created_at: '2026-09-01T10:00:00Z',
      category: 'system',
      is_grouped: true,
      group_key: 'achievement:/badges',
      group_count: 18,
      remaining_count: 0,
      actors: [],
      ...overrides,
    };
  }

  it('expands a group that has no actors into the notifications it is made of', async () => {
    mockUsePaginatedApi.mockReturnValue(pageState([groupedNotification({
      group_items: [
          { id: 901, title: 'Achievement', message: "You earned the 'First 5-Star' badge!", link: null, is_read: false, created_at: '2026-09-01T10:00:00Z' },
          { id: 902, title: 'Achievement', message: "You earned the 'Ten Exchanges' badge!", link: null, is_read: false, created_at: '2026-08-30T10:00:00Z' },
        ],
      })]));

    const { getByTestId, queryByTestId, getByText } = render(<NotificationsScreen />);

    // Nothing is expanded to begin with.
    expect(queryByTestId('notification-group-900')).toBeNull();

    fireEvent.press(getByTestId('notification-expand-900'));

    // The rows the group is actually made of — not a toggled label and an unchanged screen.
    expect(getByTestId('notification-group-900')).toBeTruthy();
    // The row reads "<title> — <message>", so match the part that identifies it.
    expect(getByText(/Ten Exchanges/)).toBeTruthy();
  });

  it('does not offer to expand a group with nothing behind it', () => {
    // No actors AND no group items: an older server, or a group whose rows did not survive
    // the cap. Offering a control that cannot do anything is the bug, so it is not offered.
    mockUsePaginatedApi.mockReturnValue(pageState([groupedNotification({ group_items: [] })]));

    const { queryByTestId } = render(<NotificationsScreen />);

    expect(queryByTestId('notification-expand-900')).toBeNull();
  });

  it('still expands to the actors when that is what the group has', () => {
    // The original behaviour, which was right for "Alice and 4 others liked your post".
    mockUsePaginatedApi.mockReturnValue(pageState([groupedNotification({
      actors: [{ id: 5, name: 'Alice Byrne', avatar_url: null }],
      group_items: [],
    })]));

    const { getByTestId, getByText } = render(<NotificationsScreen />);
    fireEvent.press(getByTestId('notification-expand-900'));

    expect(getByText('Alice Byrne')).toBeTruthy();
  });

  it('shows the unread total from the server, not the count on the loaded page', () => {
    mockUsePaginatedApi.mockReturnValue(pageState([mockNotification]));
    mockUseApi.mockReturnValue({ data: { data: { total: 26 } }, isLoading: false, error: null, refresh: jest.fn() });

    const { getByText } = render(<NotificationsScreen />);

    expect(getByText('Unread (26)')).toBeTruthy();
  });

  it('falls back to the loaded page when the count request gives nothing', () => {
    mockUsePaginatedApi.mockReturnValue(pageState([mockNotification]));
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: 'offline', refresh: jest.fn() });

    const { getByText } = render(<NotificationsScreen />);

    expect(getByText('Unread (1)')).toBeTruthy();
  });

  it('refreshes both the notification list and the server unread total on pull', () => {
    const listRefresh = jest.fn();
    const countRefresh = jest.fn();
    // The list is paginated and the count is a separate request; a pull must touch both.
    mockUsePaginatedApi.mockReturnValue(pageState([mockNotification], { refresh: listRefresh }));
    mockUseApi.mockReturnValue({ data: { data: { total: 26 } }, isLoading: false, error: null, refresh: countRefresh });

    const { UNSAFE_getByType } = render(<NotificationsScreen />);
    fireEvent(UNSAFE_getByType(RefreshControl), 'refresh');

    expect(listRefresh).toHaveBeenCalledTimes(1);
    expect(countRefresh).toHaveBeenCalledTimes(1);
  });

  it('reaches past the first page, so older notifications are not stranded', () => {
    /*
      🔴 S3-03: the screen fetched exactly ONE page of 25 and offered no load-more. On the
      emulator fixture (47 unread) the header said 47 and the list held 25; the other 22
      could not be reached from inside the app at all.
    */
    const loadMore = jest.fn();
    mockUsePaginatedApi.mockReturnValue(pageState([mockNotification], { hasMore: true, loadMore }));

    const { UNSAFE_getByType } = render(<NotificationsScreen />);
    const list = UNSAFE_getByType(require('react-native').FlatList);

    expect(typeof list.props.onEndReached).toBe('function');
    list.props.onEndReached();
    expect(loadMore).toHaveBeenCalled();
  });

  it('marks a single notification as read from the card action', async () => {
    const mutateItems = jest.fn();
    mockUsePaginatedApi.mockReturnValueOnce(pageState([mockNotification], { mutateItems }));

    const { getAllByText } = render(<NotificationsScreen />);
    fireEvent.press(getAllByText('Mark read')[0]);

    await waitFor(() => expect(markRead).toHaveBeenCalledWith(1));
    // The row changes where it stands; a refetch threw the reader back to the top.
    await waitFor(() => expect(mutateItems).toHaveBeenCalled());
  });

  it('deletes a notification from the card action', async () => {
    const mutateItems = jest.fn();
    mockUsePaginatedApi.mockReturnValueOnce(pageState([mockNotification], { mutateItems }));

    const { getAllByText } = render(<NotificationsScreen />);
    fireEvent.press(getAllByText('Delete')[0]);

    await waitFor(() => expect(deleteNotification).toHaveBeenCalledWith(1));
    // The row changes where it stands; a refetch threw the reader back to the top.
    await waitFor(() => expect(mutateItems).toHaveBeenCalled());
  });

  it('serializes rapid notification mutations before the busy state re-renders', async () => {
    let finish!: () => void;
    jest.mocked(deleteNotification).mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(undefined); }));
    mockUsePaginatedApi.mockReturnValueOnce(pageState([mockNotification]));
    const { getAllByText } = render(<NotificationsScreen />);
    const deleteAction = getAllByText('Delete')[0];

    fireEvent.press(deleteAction);
    fireEvent.press(deleteAction);
    expect(deleteNotification).toHaveBeenCalledTimes(1);
    expect(markAllRead).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(deleteNotification).toHaveBeenCalledTimes(1));
  });

  it('exposes a swipe action for marking an ungrouped notification read', async () => {
    const mutateItems = jest.fn();
    mockUsePaginatedApi.mockReturnValue(pageState([mockNotification], { mutateItems }));

    const { getByLabelText } = render(<NotificationsScreen />);

    fireEvent.press(getByLabelText('Swipe action: mark read'));
    await waitFor(() => expect(markRead).toHaveBeenCalledWith(1));
    // The row changes where it stands; a refetch threw the reader back to the top.
    await waitFor(() => expect(mutateItems).toHaveBeenCalled());
  });

  it('exposes a swipe action for deleting an ungrouped notification', async () => {
    const mutateItems = jest.fn();
    mockUsePaginatedApi.mockReturnValue(pageState([mockNotification], { mutateItems }));

    const { getByLabelText } = render(<NotificationsScreen />);
    fireEvent.press(getByLabelText('Swipe action: delete notification'));
    await waitFor(() => expect(deleteNotification).toHaveBeenCalledWith(1));
    // The row changes where it stands; a refetch threw the reader back to the top.
    await waitFor(() => expect(mutateItems).toHaveBeenCalled());
  });

  it('opens a notification link and marks it read when the card body is pressed', async () => {
    const mutateItems = jest.fn();
    mockUsePaginatedApi.mockReturnValueOnce(pageState([mockNotification], { mutateItems }));

    const { getByLabelText } = render(<NotificationsScreen />);
    fireEvent.press(getByLabelText('Unread: Alice sent you a message about your listing.'));

    await waitFor(() => expect(markRead).toHaveBeenCalledWith(1));
    expect(navigateToLink).toHaveBeenCalledWith('/messages/1');
  });

  // Both are sent with the same link; a request is answered in a list of its own.
  it.each([
    ['connection_request', '/connections?tab=pending_received'],
    ['connection_accepted', '/connections'],
    ['federation_connection', '/federation/connections'],
  ])('opens a %s notice where it can be answered', async (type, target) => {
    mockUsePaginatedApi.mockReturnValue(pageState([{ ...mockNotification, type, link: '/connections' }]));
    const { getByLabelText } = render(<NotificationsScreen />);
    fireEvent.press(getByLabelText('Unread: Alice sent you a message about your listing.'));
    await waitFor(() => expect(navigateToLink).toHaveBeenCalledWith(target));
  });

  it('opens a staff page on the website, and says so when the phone cannot', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('no browser'));
    jest.mocked(navigateToLink).mockClear();
    mockUsePaginatedApi.mockReturnValue(pageState([{ ...mockNotification, link: '/admin/users' }]));

    const { getByLabelText } = render(<NotificationsScreen />);
    const card = getByLabelText('Unread: Alice sent you a message about your listing.');
    fireEvent.press(card);
    await waitFor(() => expect(openURL).toHaveBeenCalledWith('https://app.project-nexus.net/hour-timebank/admin/users'));
    expect(mockToastShow).not.toHaveBeenCalled();

    fireEvent.press(card);
    await waitFor(() => expect(mockToastShow).toHaveBeenCalledWith(expect.objectContaining({ description: 'common:errors.linkOpenFailed' })));
    expect(navigateToLink).not.toHaveBeenCalled();
    openURL.mockRestore();
  });

  it('renders grouped notifications and marks the group as read', async () => {
    const grouped = {
      ...mockNotification,
      id: 9,
      title: 'Federation messages',
      message: 'Two partners sent federation messages.',
      is_grouped: true,
      group_count: 2,
      group_key: 'federation_message:/federation/messages',
      actors: [
        { id: 3, name: 'Mina', avatar_url: null },
        { id: 4, name: 'Jo', avatar_url: null },
      ],
      remaining_count: 1,
      latest_at: new Date(Date.now() - 120_000).toISOString(),
    };
    const mutateItems = jest.fn();
    mockUsePaginatedApi.mockReturnValue(pageState([grouped], { mutateItems }));

    const { getAllByText, getByLabelText, getByText, queryByText } = render(<NotificationsScreen />);

    expect(queryByText('Delete')).toBeNull();

    fireEvent.press(getByLabelText('Show all 2'));
    expect(getByText('Mina')).toBeTruthy();
    expect(getByText('Jo')).toBeTruthy();
    expect(getByText('And 1 others')).toBeTruthy();

    fireEvent.press(getAllByText('Mark group read')[0]);

    await waitFor(() => expect(markGroupRead).toHaveBeenCalledWith('federation_message:/federation/messages'));
    // The row changes where it stands; a refetch threw the reader back to the top.
    await waitFor(() => expect(mutateItems).toHaveBeenCalled());
  });

  it('renders the "Mark all read" button when unread notifications exist', () => {
    mockUsePaginatedApi.mockReturnValueOnce(pageState([mockNotification]));

    const { getByText } = render(<NotificationsScreen />);
    expect(getByText('Mark all read')).toBeTruthy();
  });

  it('does not render "Mark all read" when all notifications are read', () => {
    mockUsePaginatedApi.mockReturnValueOnce(pageState([{ ...mockNotification, is_read: true }]));

    const { queryByText } = render(<NotificationsScreen />);
    expect(queryByText('Mark all read')).toBeNull();
  });

  it('renders error state with retry button when there is an error', () => {
    mockUsePaginatedApi.mockReturnValueOnce(pageState([], { error: 'Failed to load notifications.' }));

    const { getByText } = render(<NotificationsScreen />);
    expect(getByText('Failed to load notifications.')).toBeTruthy();
    expect(getByText('Retry')).toBeTruthy();
  });

  /** Applies what the screen asked the list to do, to the rows it was given. */
  function applied(mutateItems: jest.Mock, rows: unknown[]) {
    return mutateItems.mock.calls[0][0](rows) as Array<Record<string, unknown> & { group_items?: Array<{ id: number; is_read: boolean }> }>;
  }

  it('marks a whole group read when its row is opened, and leaves other rows alone', async () => {
    const mutateItems = jest.fn();
    const rows = [groupedNotification({ group_items: [{ id: 901, message: 'One', link: null, is_read: false }] }), mockNotification];
    mockUsePaginatedApi.mockReturnValue(pageState(rows, { mutateItems }));
    const { getByLabelText } = render(<NotificationsScreen />);

    fireEvent.press(getByLabelText("Unread: You earned the 'First 5-Star' badge!"));

    await waitFor(() => expect(markGroupRead).toHaveBeenCalledWith('achievement:/badges'));
    expect(markRead).not.toHaveBeenCalled();
    await waitFor(() => expect(mutateItems).toHaveBeenCalled());
    const [group, other] = applied(mutateItems, rows);
    expect(group.is_read).toBe(true);
    expect(group.group_items?.[0].is_read).toBe(true);
    expect(other.is_read).toBe(false);
  });

  it('marks only the notification that was opened inside a group', async () => {
    const mutateItems = jest.fn();
    const rows = [groupedNotification({ group_count: 2, group_items: [
      { id: 901, message: 'One', link: '/achievements', is_read: false },
      { id: 902, message: 'Two', link: '/achievements', is_read: false },
    ] })];
    mockUsePaginatedApi.mockReturnValue(pageState(rows, { mutateItems }));
    const { getByTestId, getByLabelText } = render(<NotificationsScreen />);
    fireEvent.press(getByTestId('notification-expand-900'));
    fireEvent.press(getByLabelText('Unread: Two'));

    await waitFor(() => expect(markRead).toHaveBeenCalledWith(902));
    expect(markGroupRead).not.toHaveBeenCalled();
    await waitFor(() => expect(mutateItems).toHaveBeenCalled());
    const [group] = applied(mutateItems, rows);
    expect(group.group_items?.map((entry) => entry.is_read)).toEqual([false, true]);
    expect(group.is_read).toBe(false);
  });

  it('says how many it can show when a group is longer than the server sends', () => {
    mockUsePaginatedApi.mockReturnValue(pageState([groupedNotification({
      group_count: 230, remaining_count: 228,
      group_items: [{ id: 901, message: 'One', is_read: true }, { id: 902, message: 'Two', is_read: true }],
    })]));
    const { getByText } = render(<NotificationsScreen />);
    expect(getByText('Show the latest 2')).toBeTruthy();
  });

  it('asks the server for unread notifications only when that is chosen', () => {
    const { getByTestId, getByText } = render(<NotificationsScreen />);
    fireEvent.press(getByTestId('notifications-filter-unread'));

    const [fetchPage, , dependencies] = mockUsePaginatedApi.mock.calls.at(-1) as [(cursor: string | null) => unknown, unknown, unknown[]];
    void fetchPage('c1');
    expect(getNotifications).toHaveBeenCalledWith('c1', true);
    expect(dependencies).toEqual(['unread']);
    expect(getByText('You are all caught up!')).toBeTruthy();
  });

  it('deletes everything, after asking, and reloads the list', async () => {
    const refresh = jest.fn();
    mockUsePaginatedApi.mockReturnValue(pageState([mockNotification], { refresh }));
    const { getByLabelText, getByText } = render(<NotificationsScreen />);
    fireEvent.press(getByLabelText('More options'));
    fireEvent.press(getByText('menu: Delete all'));
    await waitFor(() => expect(deleteAllNotifications).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('leads to the notification settings, and offers no delete when there is nothing to delete', () => {
    const { getByLabelText, getByText, queryByText } = render(<NotificationsScreen />);
    fireEvent.press(getByLabelText('More options'));
    expect(queryByText('menu: Delete all')).toBeNull();
    fireEvent.press(getByText('menu: Notification settings'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/settings-notifications');
  });

  it('shows a badge under Achievements with a trophy', () => {
    mockUsePaginatedApi.mockReturnValue(pageState([{ ...mockNotification, id: 5, type: 'achievement', category: 'system', actor: null }]));
    const { getByTestId, getByText } = render(<NotificationsScreen />);
    expect(getByTestId('notification-icon-5').props.name).toBe('trophy-outline');
    expect(getByText('Achievements')).toBeTruthy();
  });
});
