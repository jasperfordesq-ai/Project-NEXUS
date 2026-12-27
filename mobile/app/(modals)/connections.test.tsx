// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { RefreshControl } from 'react-native';

let mockParams: { tab?: string } = {};
let mockFocus: (() => void) | null = null;
jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: (effect: () => void) => {
    const { useEffect } = require('react');
    useEffect(() => { mockFocus = effect; effect(); }, [effect]);
  },
  useLocalSearchParams: () => mockParams,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => false) },
}));

let mockAlert: ((notification: unknown) => void) | null = null;
jest.mock('expo-notifications', () => ({
  addNotificationReceivedListener: (listener: (notification: unknown) => void) => {
    mockAlert = listener;
    return { remove: () => { mockAlert = null; } };
  },
}));

// The real English words, so that a missing or misspelt key shows up here.
jest.mock('react-i18next', () => {
  const words: Record<string, unknown> = {
    members: require('@/locales/en/members.json'),
    common: require('@/locales/en/common.json'),
  };
  const t = (key: string, options: Record<string, unknown> = {}) => {
    const [namespace, path] = key.includes(':') ? key.split(':') : ['members', key];
    const found = path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], words[namespace]);
    if (typeof found !== 'string') return key;
    return found.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => String(options[name] ?? ''));
  };
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

let mockOff: string[] = [];
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({
    tenant: { slug: 'hour-timebank' },
    hasFeature: (key: string) => !mockOff.includes(key),
    hasModule: (key: string) => !mockOff.includes(key),
  }),
  usePrimaryColor: () => '#6366f1',
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 7 } }) }));
jest.mock('@/lib/hooks/useDebounce', () => ({ useDebounce: (value: string) => value }));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff', surface: '#f8f9fa', text: '#000000', textSecondary: '#666666', textMuted: '#999999',
    border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', errorBg: '#ffeeee',
  }),
}));

const mockConfirm = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({ confirm: (...args: unknown[]) => mockConfirm(...args), confirmDialog: null }),
}));

// The sheet itself is a native overlay; what matters here is which actions it is given.
jest.mock('@/components/ui/ActionSheet', () => {
  const { Pressable, Text, View } = require('react-native');
  return function MockSheet({ visible, title, actions }: { visible: boolean; title?: string; actions: { label: string; onPress: () => void }[] }) {
    if (!visible) return null;
    return (
      <View testID="menu">
        <Text>{title}</Text>
        {actions.map((action) => <Pressable key={action.label} onPress={action.onPress}><Text>{action.label}</Text></Pressable>)}
      </View>
    );
  };
});

jest.mock('@/lib/api/connections', () => ({
  acceptConnection: jest.fn(),
  declineConnection: jest.fn(),
  getConnectionCounts: jest.fn(),
  getConnections: jest.fn(),
  getConnectionStatus: jest.fn(),
  removeConnection: jest.fn(),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  return { useAppToast: () => ({ show, hide: jest.fn(), isToastVisible: false }) };
});

import { router } from 'expo-router';
import { useAppToast } from '@/components/ui/AppToast';
import { ApiResponseError } from '@/lib/api/client';
import * as api from '@/lib/api/connections';
import { noteConnectionStatus } from '@/lib/profile/connectionChanges';
import ConnectionsRoute from './connections';

const connectionsApi = jest.mocked(api);
const show = useAppToast().show as jest.Mock;

function person(id: number, name: string, extra: Partial<api.Connection> = {}): api.Connection {
  return {
    id: id * 10,
    connection_id: id * 10,
    status: 'pending',
    created_at: '2026-05-01T12:00:00Z',
    updated_at: '2026-06-02T12:00:00Z',
    user: { id, name, avatar_url: null, location: 'Cork', bio: 'Gardening and repair swaps' },
    ...extra,
  };
}

function page(data: api.Connection[], cursor: string | null = null): api.ConnectionListResponse {
  return { data, meta: { cursor, has_more: cursor !== null } };
}

/** Each tab's first page. */
let lists: Record<api.ConnectionListStatus, api.Connection[]>;

function deferred<T = unknown>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

/** Until the first list and the numbers have arrived. */
async function open(tab?: api.ConnectionListStatus) {
  mockParams = tab ? { tab } : {};
  render(<ConnectionsRoute />);
  await act(async () => { await Promise.resolve(); });
}
const press = (testID: string) => act(async () => { fireEvent.press(screen.getByTestId(testID)); });
const agree = () => act(async () => { mockConfirm.mock.calls.at(-1)[0].onConfirm(); });

beforeEach(() => {
  jest.clearAllMocks();
  mockOff = ['federation'];
  mockFocus = null;
  lists = {
    accepted: [person(1, 'Katherine', { status: 'accepted' })],
    pending_received: [person(2, 'Nina'), person(3, 'Omar')],
    pending_sent: [person(4, 'Grace')],
  };
  connectionsApi.getConnections.mockReset().mockImplementation(async (status) => page(lists[status]));
  connectionsApi.getConnectionCounts.mockReset().mockResolvedValue({ data: { total_friends: 1, received: 2, sent: 1 } });
  connectionsApi.getConnectionStatus.mockReset().mockResolvedValue({ data: { status: 'none', connection_id: null, direction: null } });
  connectionsApi.acceptConnection.mockReset().mockResolvedValue({ data: { connection_id: 1, status: 'accepted' } });
  connectionsApi.declineConnection.mockReset().mockResolvedValue(undefined);
  connectionsApi.removeConnection.mockReset().mockResolvedValue(undefined);
});

describe('Connections: finding your way', () => {
  it('opens on connections and shows how many are in each list', async () => {
    await open();
    expect(screen.getByText('Katherine')).toBeTruthy();
    expect(screen.getByText('Connections (1)')).toBeTruthy();
    expect(screen.getByText('Requests (2)')).toBeTruthy();
    expect(screen.getByText('Sent (1)')).toBeTruthy();
  });

  it('opens on the requests when an alert about one asks for them', async () => {
    await open('pending_received');
    expect(screen.getByText('Nina')).toBeTruthy();
    expect(connectionsApi.getConnections).toHaveBeenCalledTimes(1);
    expect(connectionsApi.getConnections).toHaveBeenCalledWith('pending_received', null, undefined);
  });

  it('ignores a list it does not know', async () => {
    await open('something-else' as api.ConnectionListStatus);
    expect(screen.getByText('Katherine')).toBeTruthy();
  });

  it('shows no numbers rather than wrong ones when they cannot be read, and gets them with the next list', async () => {
    connectionsApi.getConnectionCounts.mockRejectedValueOnce(new Error('offline'));
    connectionsApi.getConnections.mockImplementationOnce(() => new Promise(() => {}));
    await open();
    expect(screen.getByText('Requests')).toBeTruthy();
    await press('connections-tab-pending_received');
    await screen.findByText('Requests (2)');
  });

  it('leads to the member directory from the top of every list', async () => {
    await open('pending_received');
    fireEvent.press(screen.getByLabelText('Browse members'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/members');
  });

  it('leads to partner communities only where this community has them', async () => {
    mockOff = [];
    await open();
    fireEvent.press(screen.getByTestId('connections-partner-communities'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/federation-connections');
  });

  it('says nothing about partner communities otherwise', async () => {
    await open();
    expect(screen.queryByTestId('connections-partner-communities')).toBeNull();
  });

  it.each([
    ['accepted', 'No connections yet', true],
    ['pending_received', 'No requests waiting', false],
    ['pending_sent', 'No sent requests', true],
  ] as const)('says what an empty %s list means', async (tab, title, browse) => {
    lists[tab] = [];
    await open(tab);
    expect(screen.getByText(title)).toBeTruthy();
    expect(screen.queryByTestId('connections-browse') !== null).toBe(browse);
  });
});

describe('Connections: the people', () => {
  it('opens the profile from the name, once however often it is tapped', async () => {
    await open();
    const link = screen.getByLabelText(/^View Katherine/);
    expect(link.props.accessibilityLabel).toContain('Cork');
    fireEvent.press(link);
    fireEvent.press(link);
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '1' } });
  });

  it('opens the conversation', async () => {
    await open();
    fireEvent.press(screen.getByLabelText('Message: Katherine'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/thread', params: { recipientId: '1', name: 'Katherine' } });
  });

  it.each(['messages', 'direct_messaging'])('offers no message where %s is switched off', async (off) => {
    mockOff.push(off);
    await open();
    expect(screen.getByText('Katherine')).toBeTruthy();
    expect(screen.queryByTestId('connection-message-1')).toBeNull();
  });

  it('gives the day the two connected, and for a request the day it was made', async () => {
    await open();
    expect(screen.getByText('Connected since 2 Jun 2026')).toBeTruthy();
    await press('connections-tab-pending_received');
    expect(screen.getAllByText('Requested 1 May 2026')).toHaveLength(2);
    expect(screen.queryByText(/Connected since/)).toBeNull();
  });

  it('shows the words of a bio, not its markup', async () => {
    lists.accepted = [person(1, 'Katherine', { user: { id: 1, name: 'Katherine', bio: '<p>Bread &amp; <b>butter</b></p>' } })];
    await open();
    expect(screen.getByText('Bread & butter')).toBeTruthy();
  });

  it('says whose request each button answers', async () => {
    await open('pending_received');
    for (const label of ['Accept: Nina', 'Decline: Nina', 'Accept: Omar', 'Decline: Omar']) expect(screen.getByLabelText(label)).toBeTruthy();
  });
});

describe('Connections: answering', () => {
  it('accepts a request without asking again, says so, and leaves the others alone', async () => {
    await open('pending_received');
    connectionsApi.getConnectionCounts.mockResolvedValue({ data: { total_friends: 2, received: 1, sent: 1 } });
    await press('connection-accept-2');
    expect(connectionsApi.acceptConnection).toHaveBeenCalledWith(20);
    expect(mockConfirm).not.toHaveBeenCalled();
    expect(screen.queryByText('Nina')).toBeNull();
    expect(screen.getByText('Omar')).toBeTruthy();
    expect(screen.getByText('Requests (1)')).toBeTruthy();
    expect(show).toHaveBeenCalledWith({ title: 'Connected', description: 'You and Nina are now connected.', variant: 'success' });
    // 🔴 No reload: that would take away every page after the first.
    expect(connectionsApi.getConnections).toHaveBeenCalledTimes(1);
  });

  it('asks about declining in its own words, and tells the server it is a decline', async () => {
    await open('pending_received');
    await press('connection-decline-2');
    expect(connectionsApi.declineConnection).not.toHaveBeenCalled();
    expect(mockConfirm.mock.calls[0][0]).toMatchObject({
      title: 'Decline this request?',
      message: 'Nina will be told that you declined. They can ask you again later.',
      confirmLabel: 'Decline',
      variant: 'danger',
    });
    await agree();
    expect(connectionsApi.declineConnection).toHaveBeenCalledWith(20);
    expect(connectionsApi.removeConnection).not.toHaveBeenCalled();
    expect(screen.queryByText('Nina')).toBeNull();
    expect(show).toHaveBeenCalledWith({ title: 'Request declined', variant: 'success' });
  });

  it('cancels a sent request only while it is still waiting, and names both choices', async () => {
    await open('pending_sent');
    await press('connection-cancel-4');
    expect(mockConfirm.mock.calls[0][0]).toMatchObject({ title: 'Cancel this request?', confirmLabel: 'Cancel request', cancelLabel: 'Keep request' });
    await agree();
    expect(connectionsApi.removeConnection).toHaveBeenCalledWith(40, 'pending');
    expect(show).toHaveBeenCalledWith({ title: 'Request cancelled', variant: 'success' });
  });

  it('keeps removing somebody in a menu, and asks first', async () => {
    await open();
    await press('connection-more-1');
    const menu = within(screen.getByTestId('menu'));
    fireEvent.press(menu.getByText('View profile'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '1' } });
    fireEvent.press(menu.getByText('Remove connection'));
    expect(connectionsApi.removeConnection).not.toHaveBeenCalled();
    expect(mockConfirm.mock.calls[0][0]).toMatchObject({ title: 'Remove this connection?', confirmLabel: 'Remove connection', variant: 'danger' });
    await agree();
    expect(connectionsApi.removeConnection).toHaveBeenCalledWith(10, 'accepted');
    expect(screen.queryByTestId('connection-profile-1')).toBeNull();
  });

  it('takes one answer at a time, and shows the wait on the button that was pressed', async () => {
    const answer = deferred<never>();
    connectionsApi.acceptConnection.mockReturnValueOnce(answer.promise);
    await open('pending_received');
    act(() => {
      fireEvent.press(screen.getByTestId('connection-accept-2'));
      fireEvent.press(screen.getByTestId('connection-accept-3'));
    });
    expect(connectionsApi.acceptConnection).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('connection-accept-2').props.accessibilityState).toMatchObject({ busy: true });
    for (const other of ['connection-decline-2', 'connection-accept-3', 'connection-decline-3']) {
      expect(screen.getByTestId(other).props.accessibilityState).toMatchObject({ busy: false, disabled: true });
    }
    await act(async () => answer.resolve(undefined as never));
    expect(screen.getByTestId('connection-accept-3').props.accessibilityState).toMatchObject({ busy: false, disabled: false });
  });

  it('works under StrictMode, and does not wait for the phone to vibrate', async () => {
    const { notificationAsync } = require('@/lib/haptics');
    notificationAsync.mockImplementationOnce(() => new Promise(() => {}));
    mockParams = { tab: 'pending_received' };
    render(<React.StrictMode><ConnectionsRoute /></React.StrictMode>);
    await screen.findByText('Nina');
    await press('connection-accept-2');
    expect(screen.queryByText('Nina')).toBeNull();
  });

  it('shows the new connection when the member moved to Connections before the answer came', async () => {
    const answer = deferred<never>();
    connectionsApi.acceptConnection.mockReturnValueOnce(answer.promise);
    await open('pending_received');
    await press('connection-accept-2');
    await press('connections-tab-accepted');
    expect(screen.queryByText('Nina')).toBeNull();
    lists.accepted = [person(2, 'Nina', { status: 'accepted' }), ...lists.accepted];
    await act(async () => answer.resolve(undefined as never));
    // The same connection number as the request that has just left the other list.
    await screen.findByText('Nina');
    expect(screen.getByText('Katherine')).toBeTruthy();
  });

  it('believes the server when the answer was lost on the way', async () => {
    connectionsApi.acceptConnection.mockRejectedValueOnce(new Error('connection lost'));
    connectionsApi.getConnectionStatus.mockResolvedValueOnce({ data: { status: 'connected', connection_id: 20, direction: null } });
    await open('pending_received');
    await press('connection-accept-2');
    expect(connectionsApi.getConnectionStatus).toHaveBeenCalledWith(2);
    expect(screen.queryByText('Nina')).toBeNull();
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ title: 'Connected', variant: 'success' }));
  });

  it('drops a request that was accepted elsewhere, without saying it was cancelled', async () => {
    connectionsApi.removeConnection.mockRejectedValueOnce(new Error('state changed'));
    connectionsApi.getConnectionStatus.mockResolvedValueOnce({ data: { status: 'connected', connection_id: 40, direction: null } });
    await open('pending_sent');
    await press('connection-cancel-4');
    await agree();
    expect(screen.queryByText('Grace')).toBeNull();
    expect(show).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not update connection', variant: 'danger' }));
  });

  it.each([
    ['SAFEGUARDING_CONTACT_RESTRICTED', 'This needs a coordinator’s help. Please contact your community’s coordinator.'],
    ['VETTING_REQUIRED', 'This needs a coordinator’s help. Please contact your community’s coordinator.'],
    ['SAFEGUARDING_POLICY_UNAVAILABLE', 'We cannot check this right now. Please try again in a few minutes.'],
    ['BLOCKED', 'This connection is not possible.'],
  ])('explains a refusal (%s) to the person who was asked', async (code, description) => {
    connectionsApi.acceptConnection.mockRejectedValueOnce(new ApiResponseError(403, 'Nothing has been sent. The recipient…', undefined, code));
    connectionsApi.getConnectionStatus.mockResolvedValueOnce({ data: { status: 'pending_received', connection_id: 20, direction: 'received' } });
    await open('pending_received');
    await press('connection-accept-2');
    expect(show).toHaveBeenCalledWith({ title: 'Could not update connection', description, variant: 'danger' });
    expect(screen.getByText('Nina')).toBeTruthy();
  });

  it('asks and says nothing more once the page has been left', async () => {
    const answer = deferred<never>();
    connectionsApi.acceptConnection.mockReturnValueOnce(answer.promise);
    await open('pending_received');
    await press('connection-accept-2');
    screen.unmount();
    await act(async () => answer.reject(new Error('Response lost')));
    expect(connectionsApi.getConnectionStatus).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });
});

describe('Connections: long lists', () => {
  const many = Array.from({ length: 8 }, (_, index) => person(100 + index, `Member ${index}`, { status: 'accepted' }));
  const reachEnd = () => act(async () => { screen.getByTestId('connections-list').props.onEndReached(); });

  it('loads further people when the end is reached, and says when that is all', async () => {
    connectionsApi.getConnections.mockResolvedValueOnce(page(many, 'two')).mockResolvedValueOnce(page([person(200, 'Last')]));
    await open();
    expect(screen.queryByText('You\'ve reached the end')).toBeNull();
    await reachEnd();
    expect(connectionsApi.getConnections).toHaveBeenLastCalledWith('accepted', 'two', undefined);
    expect(screen.getByText('You\'ve reached the end')).toBeTruthy();
  });

  it('keeps the people already loaded when the next page fails, and tries that page again', async () => {
    connectionsApi.getConnections
      .mockResolvedValueOnce(page(many, 'two'))
      .mockRejectedValueOnce(new ApiResponseError(422, 'Temporary failure'))
      .mockResolvedValueOnce(page([person(200, 'Recovered')]));
    await open();
    await reachEnd();
    expect(screen.getByText('Member 0')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    await waitFor(() => expect(connectionsApi.getConnections).toHaveBeenLastCalledWith('accepted', 'two', undefined));
    await waitFor(() => expect(screen.queryByText('Retry')).toBeNull());
  });

  /** Somebody who has answered every request they can see must not read "No requests waiting" with more to come. */
  it('fetches the next requests by itself when the ones on screen have been answered', async () => {
    const next = deferred<api.ConnectionListResponse>();
    connectionsApi.getConnections.mockResolvedValueOnce(page([person(2, 'Nina')], 'two')).mockReturnValueOnce(next.promise);
    await open('pending_received');
    await press('connection-accept-2');
    expect(connectionsApi.getConnections).toHaveBeenLastCalledWith('pending_received', 'two', undefined);
    expect(screen.queryByText('No requests waiting')).toBeNull();
    await act(async () => next.resolve(page([person(3, 'Omar')])));
    expect(screen.getByText('Omar')).toBeTruthy();
  });

  /** The list says once that its end was reached, and does not say it again for the same people. */
  it('goes on to the next page when the end was reached during a refresh', async () => {
    const refreshed = deferred<api.ConnectionListResponse>();
    connectionsApi.getConnections
      .mockResolvedValueOnce(page(many, 'two'))
      .mockReturnValueOnce(refreshed.promise)
      .mockResolvedValueOnce(page([person(200, 'Last')], 'three'));
    await open();
    await act(async () => { mockFocus?.(); });
    await reachEnd();
    expect(connectionsApi.getConnections).toHaveBeenCalledTimes(2);
    await act(async () => refreshed.resolve(page(many, 'two')));
    // One page, not all of them.
    expect(connectionsApi.getConnections).toHaveBeenCalledTimes(3);
    expect(connectionsApi.getConnections).toHaveBeenLastCalledWith('accepted', 'two', undefined);
  });

  it('keeps the search box when the numbers cannot be read', async () => {
    connectionsApi.getConnectionCounts.mockRejectedValue(new Error('offline'));
    connectionsApi.getConnections.mockResolvedValueOnce(page(many, 'two'));
    await open();
    expect(screen.getByTestId('connections-search')).toBeTruthy();
  });

  it('does not go on asking after a failure', async () => {
    connectionsApi.getConnections.mockResolvedValueOnce(page([person(2, 'Nina')], 'two')).mockRejectedValue(new ApiResponseError(422, 'No'));
    await open('pending_received');
    await act(async () => { await Promise.resolve(); });
    expect(connectionsApi.getConnections).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Nina')).toBeTruthy();
  });

  it('offers a search only for a list worth searching, and asks the server', async () => {
    await open();
    expect(screen.queryByTestId('connections-search')).toBeNull();
    screen.unmount();

    connectionsApi.getConnectionCounts.mockResolvedValue({ data: { total_friends: 23, received: 0, sent: 0 } });
    await open();
    await act(async () => { fireEvent.changeText(screen.getByTestId('connections-search'), ' kath '); });
    expect(connectionsApi.getConnections).toHaveBeenLastCalledWith('accepted', null, 'kath');
    lists.accepted = [];
    await act(async () => { fireEvent.changeText(screen.getByTestId('connections-search'), 'zz'); });
    expect(screen.getByText('None of your connections matches “zz”')).toBeTruthy();
    // It belongs to the connections: the other lists are never filtered by it.
    await press('connections-tab-pending_sent');
    expect(connectionsApi.getConnections).toHaveBeenLastCalledWith('pending_sent', null, undefined);
  });
});

describe('Connections: keeping up', () => {
  it('never shows one list under the name of another', async () => {
    await open();
    connectionsApi.getConnections.mockReturnValueOnce(new Promise(() => {}));
    await press('connections-tab-pending_received');
    expect(screen.queryByText('Katherine')).toBeNull();
    expect(screen.queryByText('No requests waiting')).toBeNull();
  });

  it('says a refresh failed above the people it kept, and an answered request stays away', async () => {
    await open('pending_received');
    await press('connection-accept-2');
    connectionsApi.getConnections.mockRejectedValueOnce(new ApiResponseError(422, 'Unavailable'));
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
    expect(screen.getByText('Omar')).toBeTruthy();
    expect(screen.queryByText('Nina')).toBeNull();
    await act(async () => { fireEvent.press(screen.getByText('Retry')); });
    expect(screen.queryByTestId('refresh-failed-notice')).toBeNull();
    expect(screen.queryByText('Nina')).toBeNull();
  });

  it('offers another try when nothing could be loaded', async () => {
    connectionsApi.getConnections.mockRejectedValueOnce(new ApiResponseError(422, 'Unavailable'));
    await open();
    expect(screen.getByText('Unavailable')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByText('Retry')); });
    expect(screen.getByText('Katherine')).toBeTruthy();
  });

  it('drops somebody who was removed on their profile, even with more pages loaded', async () => {
    const many = Array.from({ length: 8 }, (_, index) => person(100 + index, `Member ${index}`, { status: 'accepted' }));
    connectionsApi.getConnections.mockResolvedValueOnce(page(many, 'two')).mockResolvedValueOnce(page([person(200, 'Last')]));
    await open();
    await act(async () => { screen.getByTestId('connections-list').props.onEndReached(); });
    noteConnectionStatus(100, 'none');
    noteConnectionStatus(101, 'connected');
    await act(async () => { mockFocus?.(); });
    expect(screen.queryByText('Member 0')).toBeNull();
    expect(screen.getByText('Member 1')).toBeTruthy();
    expect(connectionsApi.getConnections).toHaveBeenCalledTimes(2);
  });

  /** The list was read again, because of an alert, after the profile had said the two were not connected. */
  it('believes the list over a profile that was read before it', async () => {
    await open('pending_received');
    noteConnectionStatus(5, 'none');
    lists.pending_received = [person(5, 'Adaeze'), ...lists.pending_received];
    await act(async () => { mockAlert?.({ request: { content: { data: { type: 'connection_request' } } } }); });
    await act(async () => { mockFocus?.(); });
    expect(screen.getByText('Adaeze')).toBeTruthy();
  });

  it('keeps an empty list settled while it is asked for again', async () => {
    lists.pending_received = [];
    await open('pending_received');
    connectionsApi.getConnections.mockReturnValueOnce(new Promise(() => {}));
    await act(async () => { mockFocus?.(); });
    expect(screen.getByText('No requests waiting')).toBeTruthy();
  });

  it('asks again on coming back, and when an alert about a connection arrives', async () => {
    await open('pending_received');
    lists.pending_received = [person(5, 'Adaeze'), ...lists.pending_received];
    await act(async () => { mockAlert?.({ request: { content: { data: { type: 'new_message' } } } }); });
    expect(screen.queryByText('Adaeze')).toBeNull();
    await act(async () => { mockAlert?.({ request: { content: { data: { type: 'connection_request' } } } }); });
    expect(screen.getByText('Adaeze')).toBeTruthy();
    lists.pending_received = [person(6, 'Bruno')];
    await act(async () => { mockFocus?.(); });
    expect(screen.getByText('Bruno')).toBeTruthy();
    expect(screen.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
  });
});
