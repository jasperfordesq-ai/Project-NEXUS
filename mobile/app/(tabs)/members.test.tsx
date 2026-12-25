// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import i18next from 'i18next';

import enCommon from '@/locales/en/common.json';
import enMembers from '@/locales/en/members.json';

/*
  The real paging hook, the real API client functions and the real English wording: the old
  version of this file replaced all three, which is why "0 members" after a failed load and
  the wording around it were never seen by a test. Only the network is a stand-in.
*/

const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: (...args: unknown[]) => mockPush(...args) },
}));

const mockI18n = i18next.createInstance();
jest.mock('react-i18next', () => {
  const t = (key: string, opts?: Record<string, unknown>) => mockI18n.t(key, { ns: ['members', 'common'], ...opts });
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff', surface: '#f8f9fa', text: '#000000', textSecondary: '#666666', textMuted: '#999999',
    border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', errorBg: '#ffeeee', warning: '#f59e0b',
  }),
}));

jest.mock('@/lib/hooks/useDebounce', () => ({ useDebounce: (value: string) => value }));

const mockGet = jest.fn();
jest.mock('@/lib/api/client', () => {
  class ApiResponseError extends Error {
    status: number;
    constructor(status: number, message: string) { super(message); this.status = status; }
  }
  return { api: { get: (...args: unknown[]) => mockGet(...args) }, ApiResponseError };
});

type TestUser = { id: number; location: string | null; latitude: number | null; longitude: number | null } | null;
let mockUser: TestUser = null;
const mockRefreshUser = jest.fn();
const mockGuard = () => () => true;
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser, refreshUser: mockRefreshUser, captureSessionGuard: mockGuard }),
}));
const mockGetMe = jest.fn();
jest.mock('@/lib/api/auth', () => ({ getMe: () => mockGetMe() }));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/MemberCard', () => {
  const { Text } = require('react-native');
  return function MockMemberCard(props: { member: { name: string } }) {
    return <Text>{props.member.name}</Text>;
  };
});

import { ApiResponseError } from '@/lib/api/client';
import { FlatList, RefreshControl } from 'react-native';
import MembersScreen from './members';

const page = (names: string[], meta: Record<string, unknown> = {}, firstId = 1) => ({
  data: names.map((name, index) => ({ id: firstId + index, name })),
  meta: { total_items: names.length, per_page: 50, offset: 0, has_more: false, ...meta },
});
const inCork = { id: 9, location: 'Cork', latitude: 51.9, longitude: -8.47 };
// 403, not 500: the hook retries a server error by itself after two seconds.
const refused = () => new ApiResponseError(403, 'Not available');

beforeAll(() => mockI18n.init({
  lng: 'en', defaultNS: 'members', resources: { en: { members: enMembers, common: enCommon } }, interpolation: { escapeValue: false },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockUser = inCork;
  mockGetMe.mockResolvedValue({ data: inCork });
  mockGet.mockResolvedValue(page(['Alice', 'Bob']));
});

describe('MembersScreen', () => {
  it('lists members in the community order with the real total', async () => {
    mockGet.mockResolvedValue(page(['Alice', 'Bob'], { total_items: 43 }));
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    expect(screen.getByText('43 members')).toBeTruthy();
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(mockGet).toHaveBeenCalledWith('/api/v2/users', { offset: '0' });
  });

  it('searches', async () => {
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    mockGet.mockResolvedValue(page([]));
    fireEvent.changeText(screen.getByTestId('members-search'), 'zz');
    await screen.findByText('No members found for "zz"');
    expect(mockGet).toHaveBeenLastCalledWith('/api/v2/users', { offset: '0', q: 'zz' });
    expect(screen.getAllByText('Clear search').length).toBeGreaterThan(0);
  });

  it.each([
    ['joined', { sort: 'joined', order: 'desc' }],
    ['hours_given', { sort: 'hours_given', order: 'desc' }],
    ['rating', { sort: 'rating', order: 'desc' }],
    ['name', { sort: 'name' }],
  ])('sorts by %s', async (view, expected) => {
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    fireEvent.press(screen.getByTestId(`members-view-${view}`));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/api/v2/users', { offset: '0', ...expected }));
  });

  it('does not claim "0 members" when the first load fails', async () => {
    mockGet.mockRejectedValue(refused());
    const screen = render(<MembersScreen />);
    await screen.findByText('Not available');
    expect(screen.queryByTestId('members-count')).toBeNull();
    mockGet.mockResolvedValue(page(['Alice']));
    fireEvent.press(screen.getByText('Retry'));
    await screen.findByText('Alice');
  });

  it('says so at the top, keeping the list, when a refresh fails', async () => {
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    mockGet.mockRejectedValue(refused());
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect(await screen.findByTestId('refresh-failed-notice')).toBeTruthy();
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getAllByText('Retry')).toHaveLength(1);
  });

  it('says so at the end, and retries that page, when the next page fails', async () => {
    mockGet.mockResolvedValue(page(['Alice', 'Bob'], { has_more: true, total_items: 3 }));
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    mockGet.mockRejectedValue(refused());
    await act(async () => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
    await screen.findByText('Not available');
    expect(screen.queryByTestId('refresh-failed-notice')).toBeNull();

    mockGet.mockResolvedValue(page(['Cara'], { offset: 2 }, 3));
    fireEvent.press(screen.getByText('Retry'));
    await screen.findByText('Cara');
    expect(mockGet).toHaveBeenLastCalledWith('/api/v2/users', { offset: '2' });
    expect(screen.getByText('Alice')).toBeTruthy();
  });

  it('keeps a failed refresh at the top when the member scrolls on', async () => {
    mockGet.mockResolvedValue(page(['Alice', 'Bob'], { has_more: true, total_items: 3 }));
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    mockGet.mockRejectedValue(refused());
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    await screen.findByTestId('refresh-failed-notice');
    mockGet.mockReturnValue(new Promise(() => {}));
    await act(async () => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
    expect(screen.getAllByText('Retry')).toHaveLength(1);
  });

  it('does not carry an error over to the next choice', async () => {
    mockGet.mockRejectedValue(refused());
    const screen = render(<MembersScreen />);
    await screen.findByText('Not available');
    const built = jest.spyOn(mockI18n, 't');
    mockGet.mockReturnValue(new Promise(() => {}));
    fireEvent.press(screen.getByTestId('members-view-joined'));
    await screen.findByText('Loading');
    const keys = built.mock.calls.map(([key]) => key as unknown as string);
    built.mockRestore();
    expect(keys).toContain('resultsLoading');
    expect(keys).not.toContain('common:buttons.retry');
  });

  it('tells an empty community that nobody is here yet, without mentioning a search', async () => {
    mockGet.mockResolvedValue(page([]));
    const screen = render(<MembersScreen />);
    await screen.findByText('Members will appear here as they join.');
    expect(screen.queryByText('Clear search')).toBeNull();
  });
});

describe('MembersScreen near me', () => {
  const nearParams = (over: Record<string, string> = {}) => ({ lat: '51.9', lon: '-8.47', radius_km: '25', limit: '50', offset: '0', ...over });

  it('lists from the town on the profile, and pages on although the server sends no offset', async () => {
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    const near = page(['Near', 'Nearer'], { has_more: true, total_items: 3 }, 10);
    delete (near.meta as Record<string, unknown>).offset;
    mockGet.mockResolvedValue(near);
    fireEvent.press(screen.getByTestId('members-view-nearby'));
    await screen.findByText('Near');
    expect(mockGet).toHaveBeenLastCalledWith('/api/v2/members/nearby', nearParams());
    expect(screen.getByText('3 members within 25 km')).toBeTruthy();
    expect(screen.getByText(/Measured from Cork/)).toBeTruthy();

    await act(async () => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
    expect(mockGet).toHaveBeenLastCalledWith('/api/v2/members/nearby', nearParams({ offset: '2' }));
  });

  it('makes no number up when an older server sends no total', async () => {
    mockGet.mockImplementation(async (url: string) => page(['Alice'], url.includes('nearby') ? { total_items: null } : {}));
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    fireEvent.press(screen.getByTestId('members-view-nearby'));
    await screen.findByText('Members within 25 km');
  });

  it('says nothing about who is near until that search has been answered', async () => {
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    // The wrong sentence lived for one frame, before the request began, so the finished
    // screen cannot show it. Every sentence the screen builds is recorded instead.
    const built = jest.spyOn(mockI18n, 't');
    mockGet.mockReturnValue(new Promise(() => {}));
    fireEvent.press(screen.getByTestId('members-view-nearby'));
    await screen.findByText('Loading');
    const keys = built.mock.calls.map(([key]) => key as unknown as string);
    built.mockRestore();
    expect(keys).toContain('nearby.measuredFrom');
    expect(keys).not.toContain('nearby.count');
    expect(keys).not.toContain('nearby.emptyTitle');
    expect(screen.queryByText('Alice')).toBeNull();
  });

  it('offers a wider search when nobody is near', async () => {
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    mockGet.mockResolvedValue(page([]));
    fireEvent.press(screen.getByTestId('members-view-nearby'));
    await screen.findByText('No members within 25 km');
    fireEvent.press(screen.getByTestId('members-widen'));
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith('/api/v2/members/nearby', nearParams({ radius_km: '50' })));
  });

  it('asks a member with no town to add one, and sends no search', async () => {
    mockUser = { id: 9, location: null, latitude: null, longitude: null };
    mockGetMe.mockResolvedValue({ data: mockUser });
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    fireEvent.press(screen.getByTestId('members-view-nearby'));
    fireEvent.press(await screen.findByText('Add my town'));
    expect(mockPush).toHaveBeenCalledWith('/(modals)/edit-profile');
    expect(mockGet).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Alice')).toBeNull();
  });

  it('explains a town that is not on the map yet, then lists once it is', async () => {
    mockUser = { ...inCork, latitude: null, longitude: null };
    mockGetMe.mockResolvedValue({ data: mockUser });
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    fireEvent.press(screen.getByTestId('members-view-nearby'));
    await screen.findByText('Finding Cork on the map');

    mockGetMe.mockResolvedValue({ data: inCork });
    mockRefreshUser.mockImplementation((next: TestUser) => { mockUser = next; });
    mockGet.mockResolvedValue(page(['Near'], {}, 10));
    fireEvent.press(screen.getByText('Check again'));
    await screen.findByText('Near');
    expect(mockGet).toHaveBeenLastCalledWith('/api/v2/members/nearby', nearParams());
  });

  it('offers a retry when the town cannot be checked', async () => {
    mockUser = { ...inCork, latitude: null, longitude: null };
    mockGetMe.mockRejectedValue(new Error('offline'));
    const screen = render(<MembersScreen />);
    await screen.findByText('Alice');
    fireEvent.press(screen.getByTestId('members-view-nearby'));
    await screen.findByText('We could not check your town. Please try again.');
    expect(screen.getByText('Retry')).toBeTruthy();
  });
});
