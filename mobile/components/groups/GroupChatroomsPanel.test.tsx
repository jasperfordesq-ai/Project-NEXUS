// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { AppState } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockApi = {
  getRooms: jest.fn(), getMessages: jest.fn(), getPinned: jest.fn(), postMessage: jest.fn(),
  createRoom: jest.fn(), deleteRoom: jest.fn(), deleteMessage: jest.fn(), pin: jest.fn(), unpin: jest.fn(),
};
const mockOperation = { load: jest.fn(), reserve: jest.fn(), complete: jest.fn(), discard: jest.fn() };
const mockToast = jest.fn();
const mockChannel = { bind: jest.fn(), unbind: jest.fn() };
const mockPusher = { subscribe: jest.fn((_name: string) => mockChannel), channel: jest.fn((_name: string) => mockChannel), unsubscribe: jest.fn() };
jest.mock('@/lib/realtime', () => ({ getRealtimeClient: () => mockPusher }));
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]) }));

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/lib/hooks/useTheme', () => ({ useTheme: () => ({
  text: '#111', textSecondary: '#555', textMuted: '#777', borderSubtle: '#eee', surface: '#fff', error: '#c00', onPrimary: '#fff',
}) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: jest.fn(), confirmDialog: null }) }));
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/ErrorState', () => {
  const { Pressable, Text } = require('react-native');
  return ({ subtitle, onRetry }: { subtitle: string; onRetry: () => void }) => <Pressable testID="chatroom-retry" onPress={onRetry}><Text>{subtitle}</Text></Pressable>;
});
jest.mock('@/lib/api/groups', () => ({
  getGroupChatrooms: (...args: unknown[]) => mockApi.getRooms(...args),
  getGroupChatroomMessages: (...args: unknown[]) => mockApi.getMessages(...args),
  getPinnedGroupChatroomMessages: (...args: unknown[]) => mockApi.getPinned(...args),
  postGroupChatroomMessage: (...args: unknown[]) => mockApi.postMessage(...args),
  createGroupChatroom: (...args: unknown[]) => mockApi.createRoom(...args),
  deleteGroupChatroom: (...args: unknown[]) => mockApi.deleteRoom(...args),
  deleteGroupChatroomMessage: (...args: unknown[]) => mockApi.deleteMessage(...args),
  pinGroupChatroomMessage: (...args: unknown[]) => mockApi.pin(...args),
  unpinGroupChatroomMessage: (...args: unknown[]) => mockApi.unpin(...args),
}));
// Stand-in for the shared Translate control (its own tests cover the API call).
jest.mock('@/components/ContentTranslation', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return ({ contentType, contentId, fields }: { contentType: string; contentId: number; fields: { body?: string } }) =>
    React.createElement(Text, { testID: `translate-${contentType}-${contentId}`, accessibilityHint: fields.body }, 'translate-stub');
});
jest.mock('@/lib/groupContentCreationOperation', () => ({
  loadGroupContentCreationOperation: (...args: unknown[]) => mockOperation.load(...args),
  reserveGroupContentCreationOperation: (...args: unknown[]) => mockOperation.reserve(...args),
  completeGroupContentCreationOperation: (...args: unknown[]) => mockOperation.complete(...args),
  discardGroupContentCreationOperation: (...args: unknown[]) => mockOperation.discard(...args),
}));

import { ApiResponseError } from '@/lib/api/client';

import GroupChatroomsPanel from './GroupChatroomsPanel';

const room = { id: 7, group_id: 23, name: 'General', description: null, category: null, is_default: true, is_private: false, created_by: 4, created_at: null };
const message = { id: 9, body: 'Hello', user_id: 4, author: { id: 4, name: 'Alex', avatar_url: null }, created_at: '2026-09-26T12:00:00Z', updated_at: null };

beforeEach(() => {
  jest.clearAllMocks();
  mockApi.getRooms.mockResolvedValue({ data: [room] });
  mockApi.getMessages.mockReset().mockResolvedValue({ data: [message], meta: { cursor: null, has_more: false } });
  mockApi.getPinned.mockResolvedValue({ data: [] });
  mockApi.postMessage.mockResolvedValue({ data: { id: 10, _idempotent_replay: false } });
  mockOperation.load.mockResolvedValue(null);
  mockOperation.complete.mockResolvedValue(undefined);
  mockOperation.discard.mockResolvedValue(undefined);
  mockOperation.reserve.mockImplementation(async (_groupId: number, kind: string, payload: unknown) => ({
    storageKey: `saved-${kind}`, key: `key-${kind}`, kind, groupId: 23, intent: JSON.stringify(payload), payload, createdAt: 1,
  }));
});

// AWID report, Oct 2026: "posts inside groups aren't translated".
it('offers Translate under another member\'s channel message, not under my own', async () => {
  mockApi.getMessages.mockResolvedValue({
    data: [message, { ...message, id: 11, body: 'Hola a todos', user_id: 8, author: { id: 8, name: 'Ana', avatar_url: null } }],
    meta: { cursor: null, has_more: false },
  });
  const screen = render(<GroupChatroomsPanel groupId={23} currentUserId={4} canManage={false} canView refreshToken={0} />);

  await waitFor(() => expect(screen.getByTestId('translate-group_chatroom_message-11')).toBeTruthy());
  expect(screen.getByTestId('translate-group_chatroom_message-11').props.accessibilityHint).toBe('Hola a todos');
  expect(screen.queryByTestId('translate-group_chatroom_message-9')).toBeNull();
});

it('keeps the chatroom API closed to a non-member', async () => {
  const screen = render(<GroupChatroomsPanel groupId={23} currentUserId={4} canManage={false} canView={false} refreshToken={0} />);
  expect(screen.getByText('detail.chatrooms.joinTitle')).toBeTruthy();
  expect(mockApi.getRooms).not.toHaveBeenCalled();
  expect(mockApi.getMessages).not.toHaveBeenCalled();
});

it('loads the selected group channel and sends with the durable operation key', async () => {
  const screen = render(<GroupChatroomsPanel groupId={23} currentUserId={4} canManage={false} canView refreshToken={0} />);
  await waitFor(() => expect(mockApi.getMessages).toHaveBeenCalledWith(7, null));

  fireEvent.changeText(screen.getByTestId('group-chatroom-message-input'), '  New status  ');
  fireEvent.press(screen.getByTestId('group-chatroom-send'));

  await waitFor(() => expect(mockOperation.reserve).toHaveBeenCalledWith(23, 'chatroom-message', { chatroomId: 7, body: '  New status  ' }));
  expect(mockApi.postMessage).toHaveBeenCalledWith(7, '  New status  ', 'key-chatroom-message');
  expect(mockOperation.complete).toHaveBeenCalledWith(expect.objectContaining({ key: 'key-chatroom-message' }));
});

it('restores an interrupted message into its exact channel', async () => {
  mockOperation.load.mockImplementation(async (_groupId: number, kind: string) => kind === 'chatroom-message' ? ({
    storageKey: 'saved-message', key: 'retry-key', kind, groupId: 23,
    intent: JSON.stringify({ chatroomId: 7, body: 'Saved message' }),
    payload: { chatroomId: 7, body: 'Saved message' }, createdAt: 1,
  }) : null);

  const screen = render(<GroupChatroomsPanel groupId={23} currentUserId={4} canManage={false} canView refreshToken={0} />);
  expect(await screen.findByDisplayValue('Saved message')).toBeTruthy();
  expect(screen.getByTestId('group-chatroom-recovery')).toBeTruthy();
});

it('reloads channel membership on the parent pull-to-refresh signal', async () => {
  const screen = render(<GroupChatroomsPanel groupId={23} currentUserId={4} canManage={false} canView refreshToken={0} />);
  await waitFor(() => expect(mockApi.getRooms).toHaveBeenCalledTimes(1));
  screen.rerender(<GroupChatroomsPanel groupId={23} currentUserId={4} canManage={false} canView refreshToken={1} />);
  await waitFor(() => expect(mockApi.getRooms).toHaveBeenCalledTimes(2));
});

it('opens the exact channel named by a notification deep link', async () => {
  const secondRoom = { ...room, id: 8, name: 'Planning' };
  mockApi.getRooms.mockResolvedValue({ data: [room, secondRoom] });
  render(<GroupChatroomsPanel groupId={23} initialChatroomId={8} currentUserId={4} canManage={false} canView refreshToken={0} />);
  await waitFor(() => expect(mockApi.getMessages).toHaveBeenCalledWith(8, null));
});

const panel = <GroupChatroomsPanel groupId={23} currentUserId={4} canManage canView refreshToken={0} />;
const page = (ids: number[], cursor: string | null = null) => ({
  data: ids.map(id => ({ ...message, id, body: `Message ${id}` })), meta: { cursor, has_more: cursor !== null },
});

describe('new messages while the channel is open', () => {
  const inFront = (state: string) => Object.defineProperty(AppState, 'currentState', { value: state, configurable: true });
  beforeEach(() => { jest.useFakeTimers(); inFront('active'); });
  afterEach(() => jest.useRealTimers());

  it('brings them in every 15 seconds and keeps the older ones already read', async () => {
    mockApi.getMessages.mockResolvedValueOnce(page([12, 11], 'older')).mockResolvedValueOnce(page([10, 9]));
    const screen = render(panel);
    await act(async () => {});
    await act(async () => { fireEvent.press(screen.getByTestId('group-chatroom-load-older')); });
    mockApi.getMessages.mockResolvedValueOnce(page([13, 12, 10], 'newer-cursor'));
    await act(async () => { jest.advanceTimersByTime(15_000); });
    expect(screen.getAllByText(/^Message /).map(node => node.props.children)).toEqual([9, 10, 12, 13].map(id => `Message ${id}`));
    // Message 11 was deleted meanwhile; the end of the channel had already been reached.
    expect(screen.queryByTestId('group-chatroom-load-older')).toBeNull();
  });

  it('starts again from the newest page when more arrived than one page holds', async () => {
    mockApi.getMessages.mockResolvedValueOnce(page([2, 1]));
    const screen = render(panel);
    await act(async () => {});
    mockApi.getMessages.mockResolvedValueOnce(page([9, 8], 'gap'));
    await act(async () => { jest.advanceTimersByTime(15_000); });
    expect(screen.queryByText('Message 2')).toBeNull();
    expect(screen.getByTestId('group-chatroom-load-older')).toBeTruthy();
  });

  it('brings one in at once when the server announces it, and stops listening on leaving', async () => {
    mockApi.getMessages.mockResolvedValueOnce(page([1]));
    const screen = render(panel);
    await act(async () => {});
    expect(mockPusher.subscribe).toHaveBeenLastCalledWith('private-tenant.2.group.23');
    const [event, onPosted] = mockChannel.bind.mock.calls[mockChannel.bind.mock.calls.length - 1];
    expect(event).toBe('chatroom.message_posted');
    mockApi.getMessages.mockResolvedValueOnce(page([2, 1]));
    await act(async () => { onPosted({ chatroom_id: 8 }); });
    expect(screen.queryByText('Message 2')).toBeNull();
    await act(async () => { onPosted({ chatroom_id: 7 }); });
    expect(screen.getByText('Message 2')).toBeTruthy();
    screen.unmount();
    expect(mockPusher.unsubscribe).toHaveBeenLastCalledWith('private-tenant.2.group.23');
    const reads = mockApi.getMessages.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(mockApi.getMessages).toHaveBeenCalledTimes(reads);
  });

  it('asks for nothing while the app is in the background', async () => {
    render(panel);
    await act(async () => {});
    const reads = mockApi.getMessages.mock.calls.length;
    inFront('background');
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(mockApi.getMessages).toHaveBeenCalledTimes(reads);
  });

  it('says nothing when one of these quiet reads fails', async () => {
    mockApi.getMessages.mockResolvedValueOnce(page([1])).mockRejectedValueOnce(new Error('No connection'));
    const screen = render(panel);
    await act(async () => {});
    await act(async () => { jest.advanceTimersByTime(15_000); });
    expect(screen.getByText('Message 1')).toBeTruthy();
    expect(screen.queryByTestId('chatroom-retry')).toBeNull();
  });
});

it('puts the button for older messages above them, and names whose message each button acts on', async () => {
  mockApi.getMessages.mockResolvedValue(page([9], 'older'));
  const screen = render(panel);
  await screen.findByTestId('group-chatroom-load-older');
  const order = JSON.stringify(screen.toJSON());
  expect(order.indexOf('group-chatroom-load-older')).toBeLessThan(order.indexOf('group-chatroom-message-9'));
  expect(screen.getByLabelText('detail.chatrooms.pinNamed')).toBeTruthy();
  expect(screen.getByLabelText('detail.chatrooms.deleteMessageNamed')).toBeTruthy();
});

it.each([[422, true], [409, false], [503, false]])('after a %s the unsent message is dropped: %s', async (status, dropped) => {
  mockApi.postMessage.mockRejectedValue(new ApiResponseError(status, 'Message refused'));
  const screen = render(panel);
  await waitFor(() => expect(mockApi.getMessages).toHaveBeenCalled());
  fireEvent.changeText(screen.getByTestId('group-chatroom-message-input'), 'Hello all');
  await act(async () => { fireEvent.press(screen.getByTestId('group-chatroom-send')); });
  expect(mockOperation.discard).toHaveBeenCalledTimes(dropped ? 1 : 0);
  expect(Boolean(screen.queryByTestId('group-chatroom-recovery'))).toBe(!dropped);
  // The words stay in the box either way.
  expect(screen.getByDisplayValue('Hello all')).toBeTruthy();
});

it('lets a refused channel name be changed and sent again', async () => {
  mockApi.createRoom.mockRejectedValue(new ApiResponseError(422, 'Name taken'));
  const screen = render(panel);
  fireEvent.press(await screen.findByTestId('group-chatroom-create-toggle'));
  fireEvent.changeText(screen.getByLabelText('detail.chatrooms.nameLabel'), 'General');
  await act(async () => { fireEvent.press(screen.getByTestId('group-chatroom-create')); });
  expect(mockOperation.discard).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('detail.chatrooms.channelRecoveryNotice')).toBeNull();
  expect(screen.getByDisplayValue('General')).toBeTruthy();
});
