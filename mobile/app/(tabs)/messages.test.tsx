// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.
import React from 'react';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';
import { Dimensions } from 'react-native';

// --- Mocks ---

const mockShowToast = jest.fn();

const mockRouterPush = jest.fn();
const mockRouterReplace = jest.fn();
const mockSearchParams = jest.fn(() => ({}));
/** The screen's focus callback: call it as the navigator would, on mount and on each return. */
let mockFocus: (() => void) | null = null;

jest.mock('expo-router', () => ({
  __esModule: true,
  useRouter: () => ({ push: mockRouterPush, replace: mockRouterReplace, back: jest.fn() }),
  useSegments: () => ['(tabs)'],
  router: { push: mockRouterPush, replace: mockRouterReplace, back: jest.fn() },
  useLocalSearchParams: () => mockSearchParams(),
  useNavigation: () => ({ setOptions: jest.fn() }),
  useFocusEffect: (callback: () => void) => { mockFocus = callback; },
}));

// The real English wording, so a test fails when a key is missing.
jest.mock('react-i18next', () => {
  const catalogues: Record<string, unknown> = {
    messages: jest.requireActual('@/locales/en/messages.json'),
    common: jest.requireActual('@/locales/en/common.json'),
  };
  const lookUp = (key: string): string | undefined => {
    const [namespace, path] = key.includes(':') ? key.split(':') : ['messages', key];
    const value = path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalogues[namespace]);
    return typeof value === 'string' ? value : undefined;
  };
  const t = (key: string, options: Record<string, unknown> = {}) => {
    const plural = typeof options.count === 'number' ? lookUp(`${key}_${options.count === 1 ? 'one' : 'other'}`) : undefined;
    const values = (options.replace ?? options) as Record<string, unknown>;
    return (plural ?? lookUp(key) ?? key).replace(/{{(\w+)}}/g, (_match, name: string) => String(values[name]));
  };
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({ hasFeature: () => true }),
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

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 1, name: 'Me' }, isAuthenticated: true }),
}));

type MockInboxHandlers = {
  message?: (otherUserId: number, message: Record<string, unknown>) => void;
  read?: (event: Record<string, unknown>) => void;
};
let mockInboxHandlers: MockInboxHandlers | null = null;
let mockServerUnread = 0;
const mockRefreshCounts = jest.fn();
jest.mock('@/lib/context/RealtimeContext', () => ({
  useRealtimeContext: () => ({
    unreadMessages: mockServerUnread,
    unreadNotifications: 0,
    recoveryVersion: 0,
    refreshCounts: mockRefreshCounts,
    subscribeToMessages: jest.fn(() => jest.fn()),
    subscribeToConversation: jest.fn(() => jest.fn()),
    subscribeToInbox: jest.fn((handlers: MockInboxHandlers) => {
      mockInboxHandlers = handlers;
      return jest.fn();
    }),
  }),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

// Make Swipeable transparent so FlatList items render their children in tests
jest.mock('react-native-gesture-handler', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    Swipeable: ({ children, renderRightActions }: { children: React.ReactNode; renderRightActions?: () => React.ReactNode }) => (
      React.createElement(View, null, children, renderRightActions?.())
    ),
    GestureHandlerRootView: ({ children }: { children: React.ReactNode }) => React.createElement(View, null, children),
    PanGestureHandler: ({ children }: { children: React.ReactNode }) => React.createElement(View, null, children),
    State: {},
  };
});

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/lib/api/messages', () => ({
  getConversations: jest.fn(),
  threadCursorFor: (id: number) => `cursor-${id}`,
  archiveConversation: jest.fn().mockResolvedValue(undefined),
  restoreConversation: jest.fn().mockResolvedValue({ data: { success: true } }),
  displayName: (user: any, fallback = 'Unknown') => user?.name ?? fallback,
}));

jest.mock('@/lib/utils/formatRelativeTime', () => ({
  formatRelativeTime: (_iso: string, short?: boolean) => (short ? '2h' : '2h ago'),
}));

jest.mock('@/components/ui/Avatar', () => () => null);
jest.mock('@/components/ui/Skeleton', () => ({
  ConversationSkeleton: () => null,
  ExchangeCardSkeleton: () => null,
  ProfileSkeleton: () => null,
}));

jest.mock('@/components/ui/ActionSheet', () => {
  const { Pressable, Text, View } = require('react-native');
  return ({ visible, title, actions }: { visible: boolean; title?: string; actions: { label: string; onPress: () => void }[] }) => (
    visible ? (
      <View accessibilityLabel={title}>
        {actions.map((action) => (
          <Pressable key={action.label} testID={`sheet-${action.label}`} onPress={action.onPress}><Text>{action.label}</Text></Pressable>
        ))}
      </View>
    ) : null
  );
});

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const hide = jest.fn();
  return { useAppToast: () => ({ show: mockShowToast, hide, isToastVisible: false }) };
});

// Auto-confirm: pressing the archive button runs the action immediately,
// mirroring the old Alert.alert button-press simulation.
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (opts: { onConfirm: () => void | Promise<void> }) => {
      void opts.onConfirm();
    },
    confirmDialog: null,
  }),
}));

// --- Tests ---

import MessagesScreen from './messages';
import { archiveConversation, getConversations, restoreConversation, type Conversation } from '@/lib/api/messages';

const mockGetConversations = jest.mocked(getConversations);

/** An answer from the server; a cursor means there is more. */
const answer = (data: unknown[], cursor: string | null = null) => ({
  data: data as Conversation[],
  meta: { per_page: 20, has_more: cursor !== null, cursor },
});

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
  mockInboxHandlers = null;
  mockFocus = null;
  mockServerUnread = 0;
  mockGetConversations.mockReset().mockResolvedValue(answer([]));
  jest.mocked(archiveConversation).mockClear();
  jest.mocked(restoreConversation).mockClear();
  mockRouterPush.mockReset();
  mockRouterReplace.mockReset();
  mockShowToast.mockReset();
  mockSearchParams.mockReturnValue({});
  mockUsePaginatedApi.mockReset().mockReturnValue(defaultPaginatedState);
});

const mockConversation = {
  id: 7,
  other_user: { id: 2, name: 'Bob Builder', avatar_url: null },
  last_message: {
    body: 'Can you help with plumbing?',
    created_at: '2026-03-20T14:30:00Z',
    is_own: false,
  },
  unread_count: 0,
};

describe('MessagesScreen', () => {
  it('offers recovery without losing loaded rows after a later request fails', () => {
    const refresh = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState,
      items: [mockConversation], error: 'Connection interrupted', hasMore: true, refresh });
    const screen = render(<MessagesScreen />);
    expect(screen.getByText('Bob Builder')).toBeTruthy();
    expect(screen.getByText('Connection interrupted')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    expect(refresh).toHaveBeenCalledTimes(1);
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockConversation], refresh });
    screen.rerender(<MessagesScreen />);
    expect(screen.getByText('Bob Builder')).toBeTruthy();
    expect(screen.queryByText('Connection interrupted')).toBeNull();
  });

  it('renders the screen title', () => {
    const { getByText } = render(<MessagesScreen />);
    expect(getByText('Messages')).toBeTruthy();
  });

  it('renders empty state when there are no conversations and not loading', () => {
    const { getByText } = render(<MessagesScreen />);
    expect(getByText('No conversations yet')).toBeTruthy();
  });

  it('does not show empty text while loading', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      isLoading: true,
    });

    const { queryByText } = render(<MessagesScreen />);
    expect(queryByText('No conversations yet')).toBeNull();
  });

  it('renders conversation rows when conversations are loaded', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [mockConversation],
    });

    const { getByText } = render(<MessagesScreen />);
    expect(getByText('Bob Builder')).toBeTruthy();
    expect(getByText('Can you help with plumbing?')).toBeTruthy();
  });

  it('filters conversations through the shared input-backed search field', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [
        mockConversation,
        {
          ...mockConversation,
          id: 8,
          other_user: { id: 3, name: 'Alice Artist', avatar_url: null },
          last_message: { body: 'Mural planning', created_at: '2026-03-21T09:00:00Z', is_own: false },
        },
      ],
    });

    const { getByPlaceholderText, getByLabelText, queryByText } = render(<MessagesScreen />);
    fireEvent.changeText(getByPlaceholderText('Search by name or recent message'), 'alice');

    expect(queryByText('Bob Builder')).toBeNull();
    expect(queryByText('Alice Artist')).toBeTruthy();
    expect(getByLabelText('Clear search')).toBeTruthy();
  });

  it('uses the translated member fallback when conversation user names are missing', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [{
        ...mockConversation,
        other_user: { id: 2, name: null, first_name: null, last_name: null, organization_name: null, avatar_url: null },
      }],
    });

    const { getByText, getByLabelText } = render(<MessagesScreen />);

    expect(getByText('Community member')).toBeTruthy();
    fireEvent.press(getByLabelText('Community member. Last message: Can you help with plumbing?. Sent 2h ago'));

    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/thread',
      params: { recipientId: '2', name: 'Community member' },
    });
  });

  it('shows unread badge on conversation with unread messages', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [{ ...mockConversation, unread_count: 4 }],
    });

    const { getByText } = render(<MessagesScreen />);
    expect(getByText('4')).toBeTruthy();
  });

  it('shows error message with Retry when conversations fail to load', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      error: 'Could not load messages.',
    });

    const { getByText } = render(<MessagesScreen />);
    expect(getByText('Could not load messages.')).toBeTruthy();
    expect(getByText('Retry')).toBeTruthy();
  });

  it('prefixes own last message with "You: "', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [{
        ...mockConversation,
        last_message: { body: 'Sure, on my way!', created_at: '2026-03-20T15:00:00Z', is_own: true },
      }],
    });

    const { getByText } = render(<MessagesScreen />);
    expect(getByText('You: Sure, on my way!')).toBeTruthy();
  });

  it('shows a single tick on an own last message until it is read, then a double tick', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [{
        ...mockConversation,
        last_message: { body: 'Sure, on my way!', created_at: '2026-03-20T15:00:00Z', is_own: true, is_read: false },
      }],
    });
    const screen = render(<MessagesScreen />);
    expect(screen.getByTestId('inbox-receipt-sent')).toBeTruthy();
    expect(screen.queryByTestId('inbox-receipt-read')).toBeNull();

    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [{
        ...mockConversation,
        last_message: { body: 'Sure, on my way!', created_at: '2026-03-20T15:00:00Z', is_own: true, is_read: true },
      }],
    });
    screen.rerender(<MessagesScreen />);
    expect(screen.getByTestId('inbox-receipt-read')).toBeTruthy();
    expect(screen.queryByTestId('inbox-receipt-sent')).toBeNull();
  });

  it('shows no tick on a last message from the other member', () => {
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockConversation] });
    const screen = render(<MessagesScreen />);
    expect(screen.queryByTestId('inbox-receipt-sent')).toBeNull();
    expect(screen.queryByTestId('inbox-receipt-read')).toBeNull();
  });

  /*
    Live inbox: a message or read receipt arriving on the member's channel updates the row in
    place — preview, tick, count and position — without waiting for a refetch.
  */
  describe('live inbox updates', () => {
    const convA = { ...mockConversation, id: 7, other_user: { id: 2, name: 'Bob Builder', avatar_url: null } };
    const convB = {
      ...mockConversation,
      id: 8,
      other_user: { id: 3, name: 'Alice Artist', avatar_url: null },
      last_message: { id: 40, body: 'Mural planning', created_at: '2026-03-21T09:00:00Z', sender_id: 3, is_read: true },
      unread_count: 0,
    };

    function renderInbox(items: unknown[]) {
      const mutateItems = jest.fn();
      const refresh = jest.fn();
      mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items, mutateItems, refresh });
      render(<MessagesScreen />);
      expect(mockInboxHandlers).toBeTruthy();
      const applyLastMutation = (): any[] => {
        const updater = mutateItems.mock.calls[mutateItems.mock.calls.length - 1][0];
        return updater(items);
      };
      return { mutateItems, refresh, applyLastMutation };
    }

    it('a realtime message moves its conversation to the top and bumps unread', () => {
      const { mutateItems, applyLastMutation } = renderInbox([convA, convB]);

      mockInboxHandlers?.message?.(3, {
        id: 50, body: 'New one', sender_id: 3, receiver_id: 1, created_at: '2026-03-22T10:00:00Z', is_own: false, is_read: false,
      });

      expect(mutateItems).toHaveBeenCalledTimes(1);
      const next = applyLastMutation();
      expect(next.map((c) => c.id)).toEqual([8, 7]);
      expect(next[0].last_message).toEqual({ id: 50, body: 'New one', sender_id: 3, created_at: '2026-03-22T10:00:00Z', is_own: false, is_read: false, is_deleted: false, attachment_count: 0, type: 'text' });
      expect(next[0].unread_count).toBe(1);
    });

    it('an own echo updates the preview without bumping unread', () => {
      const { applyLastMutation } = renderInbox([convA, convB]);

      mockInboxHandlers?.message?.(2, {
        id: 51, body: 'Mine', sender_id: 1, receiver_id: 2, created_at: '2026-03-22T10:01:00Z', is_own: true, is_read: false,
      });

      const next = applyLastMutation();
      expect(next[0].id).toBe(7);
      expect(next[0].last_message).toEqual({ id: 51, body: 'Mine', sender_id: 1, created_at: '2026-03-22T10:01:00Z', is_own: true, is_read: false, is_deleted: false, attachment_count: 0, type: 'text' });
      expect(next[0].unread_count).toBe(0);
    });

    it('message.read flips the preview tick when the other member reads our last message', () => {
      const ownLast = { ...convA, last_message: { id: 60, body: 'Sent by me', sender_id: 1, created_at: '2026-03-22T10:02:00Z', is_read: false } };
      const { applyLastMutation } = renderInbox([ownLast, convB]);

      mockInboxHandlers?.read?.({ reader_id: 2, sender_id: 1, up_to_message_id: 60 });

      const next = applyLastMutation();
      expect(next[0].last_message.is_read).toBe(true);
      expect(next[1].last_message.is_read).toBe(true);
    });

    it('message.read by this member elsewhere clears that conversation\'s unread count', () => {
      const unreadA = { ...convA, unread_count: 4 };
      const { applyLastMutation } = renderInbox([unreadA, convB]);

      mockInboxHandlers?.read?.({ reader_id: 1, sender_id: 2 });

      const next = applyLastMutation();
      expect(next[0].unread_count).toBe(0);
      expect(next[1].unread_count).toBe(0);
    });

    it('a voice note keeps its kind, so the row does not claim there are no messages', () => {
      const { applyLastMutation } = renderInbox([convA, convB]);

      mockInboxHandlers?.message?.(3, {
        id: 53, body: '', sender_id: 3, receiver_id: 1, created_at: '2026-03-22T10:04:00Z', is_own: false, is_read: false, is_voice: true, audio_url: '/v.m4a',
      });

      expect(applyLastMutation()[0].last_message).toMatchObject({ id: 53, type: 'voice' });
    });

    it('an unknown conversation is fetched, not invented', () => {
      const { mutateItems, refresh } = renderInbox([convA]);

      mockInboxHandlers?.message?.(99, {
        id: 52, body: 'Stranger', sender_id: 99, receiver_id: 1, created_at: '2026-03-22T10:03:00Z', is_own: false, is_read: false,
      });

      expect(mockGetConversations).toHaveBeenCalledTimes(1);
      expect(mutateItems).not.toHaveBeenCalled();
      expect(refresh).not.toHaveBeenCalled();
    });
  });

  it('shows relative timestamp next to the last message', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [mockConversation],
    });

    const { getByText } = render(<MessagesScreen />);
    expect(getByText('2h')).toBeTruthy();
  });

  it('opens conversation cards by other user id instead of conversation id', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [mockConversation],
    });

    const { getByLabelText } = render(<MessagesScreen />);
    fireEvent.press(getByLabelText('Bob Builder. Last message: Can you help with plumbing?. Sent 2h ago'));

    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/thread',
      params: { recipientId: '2', name: 'Bob Builder' },
    });
  });

  it('does not open stale conversation cards without a valid recipient', () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [{ ...mockConversation, other_user: { ...mockConversation.other_user, id: 0 } }],
    });

    const { getByLabelText } = render(<MessagesScreen />);
    fireEvent.press(getByLabelText('Bob Builder. Last message: Can you help with plumbing?. Sent 2h ago'));

    expect(mockRouterPush).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith({
      title: 'Conversation unavailable',
      description: 'This conversation no longer has a valid recipient. Refresh messages and try again.',
      variant: 'danger',
    });
  });

  it('routes deep-linked recipients to the native thread composer', () => {
    mockSearchParams.mockReturnValue({ to: '260', name: 'Jasper Ford', listing: '90624' });

    render(<MessagesScreen />);

    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/thread',
      params: {
        recipientId: '260',
        name: 'Jasper Ford',
        listing: '90624',
      },
    });
  });

  it('routes contextual user query links to the native thread composer', () => {
    mockSearchParams.mockReturnValue({ user: '260', name: 'Jasper Ford', context: 'job', context_id: '44' });

    render(<MessagesScreen />);

    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/thread',
      params: {
        recipientId: '260',
        name: 'Jasper Ford',
        context_type: 'job',
        context_id: '44',
      },
    });
  });

  it('has no button for group chats, which are not on the phone', () => {
    const { queryByLabelText } = render(<MessagesScreen />);
    expect(queryByLabelText(/group/i)).toBeNull();
  });

  it('opens the native new-message route from the header action', () => {
    const { getByLabelText } = render(<MessagesScreen />);

    fireEvent.press(getByLabelText('New message'));

    expect(mockRouterPush).toHaveBeenCalledWith('/(modals)/new-message');
  });

  it('archives conversations through the branded confirm dialog', async () => {
    mockUsePaginatedApi.mockReturnValue({
      ...defaultPaginatedState,
      items: [mockConversation],
    });

    const { getByLabelText } = render(<MessagesScreen />);

    fireEvent.press(getByLabelText('Archive conversation with Bob Builder'));

    await waitFor(() => {
      expect(archiveConversation).toHaveBeenCalledWith(7);
    });
  });

  describe('with the server answering', () => {
    const row = (id: number, name: string, lastId: number, extra: Record<string, unknown> = {}) => ({
      id,
      other_user: { id, name, avatar_url: null },
      last_message: { id: lastId, body: `Words ${lastId}`, sender_id: id, created_at: '2026-03-20T14:30:00Z', is_read: true, type: 'text', ...extra },
      unread_count: 0,
    });
    type Query = { archived?: boolean; q?: string };
    let server: (cursor: string | null, query: Query) => unknown;

    beforeEach(() => {
      const { usePaginatedApi } = jest.requireActual('@/lib/hooks/usePaginatedApi');
      mockUsePaginatedApi.mockImplementation(usePaginatedApi);
      server = () => answer([]);
      mockGetConversations.mockImplementation((async (cursor: string | null, query: Query) => server(cursor, query)) as typeof getConversations);
    });

    afterEach(() => jest.useRealTimers());

    async function open() {
      const screen = render(<MessagesScreen />);
      act(() => mockFocus?.());
      await act(async () => undefined);
      return screen;
    }
    const comeBack = () => act(async () => { mockFocus?.(); });
    const names = (screen: ReturnType<typeof render>) =>
      screen.getAllByTestId(/^conversation-\d+$/).map((item) => String(item.props.accessibilityLabel).split('. ')[0]);

    it('🔴 coming back keeps the pages scrolled through, and takes in what changed', async () => {
      const older = answer([row(3, 'Cara', 80), row(4, 'Dan', 70)]);
      server = (cursor, { archived }) => archived ? answer([]) : cursor ? older : answer([row(1, 'Ann', 100), row(2, 'Ben', 90)], 'next');
      const screen = await open();
      await act(async () => { screen.UNSAFE_getByType(require('react-native').FlatList).props.onEndReached(); });
      expect(names(screen)).toEqual(['Ann', 'Ben', 'Cara', 'Dan']);

      // Meanwhile Dan wrote, and Ben was archived on another phone.
      server = (cursor, { archived }) => archived || cursor ? answer([]) : answer([row(4, 'Dan', 110), row(1, 'Ann', 100), row(3, 'Cara', 80)], 'next');
      await comeBack();
      expect(names(screen)).toEqual(['Dan', 'Ann', 'Cara']);
      expect(screen.getByText('Words 110')).toBeTruthy();
    });

    it('reads again the page of the conversation that was opened, however far down it is', async () => {
      const unreadCara = { ...row(3, 'Cara', 80), unread_count: 2 };
      server = (cursor, { archived }) => archived ? answer([]) : cursor ? answer([unreadCara, row(4, 'Dan', 70)]) : answer([row(1, 'Ann', 100), row(2, 'Ben', 90)], 'next');
      const screen = await open();
      await act(async () => { screen.UNSAFE_getByType(require('react-native').FlatList).props.onEndReached(); });
      fireEvent.press(screen.getByTestId('conversation-3'));

      server = (cursor, { archived }) => archived ? answer([]) : cursor === 'cursor-81' ? answer([row(3, 'Cara', 80), row(4, 'Dan', 70)]) : answer([row(1, 'Ann', 100), row(2, 'Ben', 90)], 'next');
      await comeBack();
      expect(names(screen)).toEqual(['Ann', 'Ben', 'Cara', 'Dan']);
      expect(screen.queryByTestId('conversation-unread')).toBeNull();
    });

    describe('when the last message of the opened conversation was deleted for me', () => {
      const pages = (inbox: Record<string, unknown>) => (cursor: string | null, { archived }: Query) => (archived ? answer([]) : inbox[cursor ?? 'first'] ?? answer([]));
      async function openBen(loadedPages: number) {
        server = pages({
          first: answer([row(1, 'Ann', 100), row(2, 'Ben', 90), row(3, 'Cara', 80)], 'p2'),
          p2: answer([row(4, 'Dan', 70), row(5, 'Eve', 60), row(6, 'Finn', 50)], 'p3'),
          p3: answer([row(7, 'Gil', 40), row(8, 'Hana', 30), row(9, 'Ivo', 20)]),
        });
        const screen = await open();
        const scroll = () => act(async () => { screen.UNSAFE_getByType(require('react-native').FlatList).props.onEndReached(); });
        for (let page = 1; page < loadedPages; page += 1) await scroll();
        fireEvent.press(screen.getByTestId('conversation-2'));
        return { screen, scroll };
      }

      it('🔴 shows it at its new place, on whichever loaded page that is', async () => {
        const { screen } = await openBen(3);
        server = pages({
          first: answer([row(1, 'Ann', 100), row(3, 'Cara', 80), row(4, 'Dan', 70)], 'n2'),
          'cursor-70': answer([row(5, 'Eve', 60), row(6, 'Finn', 50), row(7, 'Gil', 40)], 'n3'),
          'cursor-40': answer([row(2, 'Ben', 35), row(8, 'Hana', 30), row(9, 'Ivo', 20)]),
        });
        await comeBack();
        expect(names(screen)).toEqual(['Ann', 'Cara', 'Dan', 'Eve', 'Finn', 'Gil', 'Ben', 'Hana', 'Ivo']);
        expect(screen.getByText('Words 35')).toBeTruthy();
      });

      it('leaves it for scrolling when its new place is below everything loaded', async () => {
        const { screen, scroll } = await openBen(1);
        server = pages({
          first: answer([row(1, 'Ann', 100), row(3, 'Cara', 80), row(4, 'Dan', 70)], 'n2'),
          p2: answer([row(4, 'Dan', 70), row(2, 'Ben', 65), row(5, 'Eve', 60)]),
        });
        mockGetConversations.mockClear();
        await comeBack();
        expect(mockGetConversations.mock.calls.filter(([, query]) => !query?.archived)).toHaveLength(1);
        await scroll();
        expect(names(screen)).toEqual(['Ann', 'Cara', 'Dan', 'Ben', 'Eve']);
      });

      it('lets it go when it has no messages left, without asking for ever', async () => {
        const { screen } = await openBen(2);
        server = pages({
          first: answer([row(1, 'Ann', 100), row(3, 'Cara', 80), row(4, 'Dan', 70)], 'n2'),
          'cursor-70': answer([row(5, 'Eve', 60), row(6, 'Finn', 50), row(7, 'Gil', 40)], 'n3'),
        });
        mockGetConversations.mockClear();
        await comeBack();
        expect(names(screen)).toEqual(['Ann', 'Cara', 'Dan', 'Eve', 'Finn', 'Gil']);
        expect(mockGetConversations.mock.calls.filter(([, query]) => !query?.archived)).toHaveLength(2);
      });
    });

    it('🔴 believes the newer of two overlapping refreshes', async () => {
      const unreadAnn = { ...row(1, 'Ann', 100), unread_count: 2 };
      server = (_cursor, { archived }) => answer(archived ? [] : [unreadAnn]);
      const screen = await open();
      expect(screen.getByTestId('conversation-unread')).toBeTruthy();

      const waiting: ((value: unknown) => void)[] = [];
      server = () => new Promise((resolve) => { waiting.push(resolve); });
      await comeBack();
      mockServerUnread = 3;
      screen.rerender(<MessagesScreen />);
      await act(async () => undefined);
      expect(waiting).toHaveLength(2);
      // The first was answered before the conversation was marked read.
      await act(async () => { waiting[0](answer([{ ...unreadAnn }])); });
      await act(async () => { waiting[1](answer([row(1, 'Ann', 100)])); });
      expect(screen.queryByTestId('conversation-unread')).toBeNull();
    });

    it('says so when it could not catch up, and keeps the rows', async () => {
      server = (_cursor, { archived }) => answer(archived ? [] : [row(1, 'Ann', 100)]);
      const screen = await open();
      server = () => { throw new Error('offline'); };
      await comeBack();
      expect(names(screen)).toEqual(['Ann']);
      expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
    });

    it('says at the top of the list that a pull to refresh failed', async () => {
      jest.useFakeTimers();
      server = (_cursor, { archived }) => answer(archived ? [] : [row(1, 'Ann', 100)]);
      const screen = await open();
      server = () => { throw new Error('offline'); };
      await act(async () => { screen.UNSAFE_getByType(require('react-native').FlatList).props.refreshControl.props.onRefresh(); });
      // The first failure is tried once more by itself.
      await act(async () => { jest.advanceTimersByTime(10000); });
      expect(names(screen)).toEqual(['Ann']);
      expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
    });

    it('🔴 searches every conversation on the server, in the chosen tab, once typing stops', async () => {
      jest.useFakeTimers();
      server = (_cursor, { archived, q }) => answer(q ? [row(9, `Zoe ${archived ? 'archived' : 'inbox'}`, 5)] : archived ? [] : [row(1, 'Ann', 100)]);
      const screen = await open();
      mockGetConversations.mockClear();
      fireEvent.changeText(screen.getByTestId('messages-search'), 'z');
      fireEvent.changeText(screen.getByTestId('messages-search'), 'zoe');
      expect(mockGetConversations).not.toHaveBeenCalled();
      await act(async () => { jest.advanceTimersByTime(300); });
      expect(mockGetConversations.mock.calls).toEqual([[null, { archived: false, q: 'zoe' }]]);
      expect(names(screen)).toEqual(['Zoe inbox']);

      await act(async () => { fireEvent.press(screen.getByText('Archived')); });
      expect(names(screen)).toEqual(['Zoe archived']);
    });

    it('🔴 never shows the answer to an earlier search under a new one', async () => {
      jest.useFakeTimers();
      const waiting: Record<string, (value: unknown) => void> = {};
      server = (_cursor, { q }) => q ? new Promise((resolve) => { waiting[q] = resolve; }) : answer([]);
      const screen = await open();
      fireEvent.changeText(screen.getByTestId('messages-search'), 'an');
      await act(async () => { jest.advanceTimersByTime(300); });
      await act(async () => { waiting.an(answer([row(1, 'Ann', 100)])); });
      expect(names(screen)).toEqual(['Ann']);

      fireEvent.changeText(screen.getByTestId('messages-search'), 'zoe');
      expect(screen.queryByText('Ann')).toBeNull();
      expect(screen.queryByText('No matching conversations')).toBeNull();
      await act(async () => { jest.advanceTimersByTime(300); });
      expect(screen.queryByText('Ann')).toBeNull();
      await act(async () => { waiting.zoe(answer([])); });
      expect(screen.getByText('No matching conversations')).toBeTruthy();
    });

    it('still finds a loaded conversation by its last message, which the server does not search', async () => {
      jest.useFakeTimers();
      server = (_cursor, { archived, q }) => answer(q || archived ? [] : [row(1, 'Ann', 100, { body: 'Mural planning' }), row(2, 'Ben', 90)]);
      const screen = await open();
      fireEvent.changeText(screen.getByTestId('messages-search'), 'mural');
      await act(async () => { jest.advanceTimersByTime(300); });
      expect(names(screen)).toEqual(['Ann']);
    });

    it('counts the conversations of the chosen tab', async () => {
      server = (_cursor, { archived }) => archived ? answer([row(5, 'Eve', 50)]) : answer([row(1, 'Ann', 100), row(2, 'Ben', 90)], 'next');
      const screen = await open();
      expect(screen.getByTestId('messages-count').props.children).toBe('2+ conversations');
      await act(async () => { fireEvent.press(screen.getByText('Archived')); });
      expect(screen.getByTestId('messages-count').props.children).toBe('1 conversation');
    });

    it('🔴 archives from the press-and-hold menu, without a swipe', async () => {
      let isArchived = false;
      const ann = row(1, 'Ann', 100);
      server = (_cursor, { archived }) => answer(archived === isArchived ? [ann] : []);
      const screen = await open();
      fireEvent(screen.getByTestId('conversation-1'), 'longPress');
      expect(screen.getByLabelText('Options for conversation with Ann')).toBeTruthy();
      isArchived = true;
      await act(async () => { fireEvent.press(screen.getByTestId('sheet-Archive conversation')); });
      expect(archiveConversation).toHaveBeenCalledWith(1);
      expect(mockRefreshCounts).toHaveBeenCalledWith(true);
      expect(screen.queryByTestId('conversation-1')).toBeNull();

      await act(async () => { fireEvent.press(screen.getByText('Archived')); });
      expect(names(screen)).toEqual(['Ann']);
    });

    it.each([[1, 'flex-row'], [2, undefined]])('at %s times the text size the tabs sit side by side: %s', async (fontScale, sideBySide) => {
      const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
      server = () => answer([row(1, 'Ann', 100)]);
      const screen = await open();
      expect(/flex-row/.exec(screen.getByTestId('messages-tabs').props.className)?.[0]).toBe(sideBySide);
      dimensions.mockRestore();
    });

    it('opens an archived conversation, and restores it to its place in the inbox', async () => {
      let isRestored = false;
      const ben = row(2, 'Ben', 90);
      server = (_cursor, { archived }) => archived
        ? answer(isRestored ? [] : [ben])
        : answer([row(1, 'Ann', 100), ...(isRestored ? [ben] : []), row(3, 'Cara', 80)]);
      const screen = await open();
      await act(async () => { fireEvent.press(screen.getByText('Archived')); });
      fireEvent.press(screen.getByTestId('conversation-2'));
      expect(mockRouterPush).toHaveBeenCalledWith({ pathname: '/(modals)/thread', params: { recipientId: '2', name: 'Ben' } });

      isRestored = true;
      await act(async () => {
        fireEvent(screen.getByTestId('conversation-2'), 'accessibilityAction', { nativeEvent: { actionName: 'move' } });
      });
      expect(restoreConversation).toHaveBeenCalledWith(2);
      expect(mockRefreshCounts).toHaveBeenCalledWith(true);
      expect(screen.getByText('No archived conversations')).toBeTruthy();
      expect(mockShowToast).toHaveBeenCalledWith({ title: 'Conversation moved back to your inbox', variant: 'success' });
      await act(async () => { fireEvent.press(screen.getByText('Inbox')); });
      expect(names(screen)).toEqual(['Ann', 'Ben', 'Cara']);
    });
  });
});
