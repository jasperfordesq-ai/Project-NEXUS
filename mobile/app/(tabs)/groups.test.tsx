// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import i18next from 'i18next';

import enCommon from '@/locales/en/common.json';
import enGroups from '@/locales/en/groups.json';

/*
  The real paging hook, the real API functions and the real English wording, as on Organisations.
  The old version of this file replaced all three, so a list cut short on return, a filter asked
  for twice and a retry that threw rows away were never seen by a test. Only the network is a
  stand-in.
*/

const mockPush = jest.fn();
let mockSearchParams: Record<string, string | undefined> = {};
let mockFocus: (() => void | (() => void)) | undefined;
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return {
    router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
    useLocalSearchParams: () => mockSearchParams,
    // As the real one: runs on focus, and again whenever the callback changes while focused.
    useFocusEffect: (cb: () => void | (() => void)) => {
      useEffect(() => { mockFocus = cb; return cb(); }, [cb]);
    },
  };
});

const mockI18n = i18next.createInstance();
jest.mock('react-i18next', () => {
  const t = (key: string, opts?: Record<string, unknown>) => mockI18n.t(key, { ns: ['groups', 'common'], ...opts });
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ hasFeature: () => true, hasModule: () => true, tenant: { id: 2, slug: 'hour-timebank' } }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 7 } }) }));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff', surface: '#f8f9fa', text: '#000000', textSecondary: '#666666', textMuted: '#999999',
    border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', errorBg: '#fff5f5', warning: '#aa4c00', success: '#00753c',
  }),
}));
jest.mock('@/lib/hooks/useDebounce', () => ({ useDebounce: (value: string) => value }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));

const mockGet = jest.fn();
jest.mock('@/lib/api/client', () => {
  class ApiResponseError extends Error {
    status: number;
    constructor(status: number, message: string) { super(message); this.status = status; }
  }
  return { api: { get: (...args: unknown[]) => mockGet(...args) }, ApiResponseError };
});

import { FlatList, RefreshControl } from 'react-native';
import { ApiResponseError } from '@/lib/api/client';
import { markGroupsChanged } from '@/lib/groups/listVersion';
import * as ListMessageModule from '@/components/ui/ListMessage';
import GroupsScreen from './groups';

const row = (id: number, extra: Record<string, unknown> = {}) => ({
  id, name: `Group ${id}`, description: `What group ${id} does.`, visibility: 'public', image_url: null, cover_image_url: null,
  is_featured: false, member_count: 3, type: null, viewer_membership: null, ...extra,
});
const page = (rows: unknown[], meta: Record<string, unknown> = {}) => ({
  data: rows, meta: { per_page: 20, cursor: null, has_more: false, ...meta },
});
// 422, not 500: the hook retries a server error by itself after two seconds.
const down = () => new ApiResponseError(422, 'Temporary failure');

/** What GET /v2/groups answers: a value, or a function of the query. */
let list: (query: Record<string, string>) => unknown;
/** What GET /v2/groups/form-capabilities answers. */
let options: () => unknown;
const capabilities = (extra: Record<string, unknown> = {}) => ({
  data: { templates: [], parent_candidates: [], fields: { parent: false }, ...extra },
});
const queries = () => mockGet.mock.calls.filter(([url]) => url === '/api/v2/groups').map(([, query]) => query as Record<string, string>);

beforeAll(() => mockI18n.init({
  lng: 'en', defaultNS: 'groups', resources: { en: { groups: enGroups, common: enCommon } }, interpolation: { escapeValue: false },
}));
beforeEach(() => {
  mockPush.mockReset();
  mockSearchParams = {};
  list = () => page([row(1)]);
  options = () => capabilities();
  mockGet.mockReset();
  mockGet.mockImplementation(async (url: string, query: Record<string, string>) => (
    url.endsWith('/form-capabilities') ? options() : list(query)));
});
afterEach(() => jest.restoreAllMocks());

/** Two pages of twenty, the way the server pages. */
const twoPages = (query: Record<string, string>) => (query.cursor
  ? page(Array.from({ length: 20 }, (_, i) => row(21 + i)))
  : page(Array.from({ length: 20 }, (_, i) => row(1 + i)), { cursor: 'c2', has_more: true }));

type Screen = ReturnType<typeof render>;
const rowIds = (screen: Screen) => (screen.UNSAFE_getByType(FlatList).props.data as { id: number }[]).map(({ id }) => id);
const loadNextPage = (screen: Screen) => act(async () => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
const isChosen = (screen: Screen, testID: string) => screen.getByTestId(testID).props.accessibilityState?.selected;

async function openTwoPages() {
  list = twoPages;
  const screen = render(<GroupsScreen />);
  await screen.findByText('Group 1');
  await loadNextPage(screen);
  await waitFor(() => expect(rowIds(screen)).toHaveLength(40));
  return screen;
}

describe('the choices', () => {
  it('asks once for each choice', async () => {
    const screen = render(<GroupsScreen />);
    await screen.findByText('Group 1');
    expect(queries()).toEqual([{ per_page: '20' }]);

    fireEvent.press(screen.getByTestId('groups-view-private'));
    await screen.findByText('Group 1');
    expect(queries().slice(1)).toEqual([{ per_page: '20', visibility: 'private' }]);
  });

  it("asks for the signed-in member's groups under My Groups", async () => {
    const screen = render(<GroupsScreen />);
    await screen.findByText('Group 1');
    fireEvent.press(screen.getByText('My Groups'));
    await screen.findByText('Group 1');
    expect(queries().at(-1)).toEqual({ per_page: '20', user_id: '7' });
  });

  it("offers the community's group types and asks for the chosen one", async () => {
    options = () => capabilities({ group_types: [{ id: 3, name: 'Local hubs', color: null }] });
    const screen = render(<GroupsScreen />);
    fireEvent.press(await screen.findByText('Local hubs'));
    await screen.findByText('Group 1');
    expect(queries().at(-1)).toEqual({ per_page: '20', type_id: '3' });
    expect(isChosen(screen, 'groups-view-type-3')).toBe(true);
    expect(isChosen(screen, 'groups-view-all')).toBe(false);
  });

  it('leaves the types out, and keeps the list, when they cannot be loaded', async () => {
    options = () => { throw down(); };
    const screen = render(<GroupsScreen />);
    expect(await screen.findByText('Group 1')).toBeTruthy();
    expect(screen.queryByTestId(/groups-view-type-/)).toBeNull();
  });
});

describe('links', () => {
  it.each([
    [{ scope: 'joined' }, { user_id: '7' }],
    [{ visibility: 'private' }, { visibility: 'private' }],
    [{ q: 'garden' }, { q: 'garden' }],
    [{ scope: 'everything', visibility: 'hidden', type: 'x' }, {}],
  ])('opens %j on what it asks for', async (params, query) => {
    mockSearchParams = params;
    const screen = render(<GroupsScreen />);
    await screen.findByText('Group 1');
    expect(queries()).toEqual([{ per_page: '20', ...query }]);
  });

  it('opens on a linked type, and on everything when the community no longer has it', async () => {
    mockSearchParams = { type: '3' };
    options = () => capabilities({ group_types: [{ id: 3, name: 'Local hubs', color: null }] });
    const known = render(<GroupsScreen />);
    await known.findByText('Local hubs');
    expect(isChosen(known, 'groups-view-type-3')).toBe(true);
    expect(queries()).toEqual([{ per_page: '20', type_id: '3' }]);
    known.unmount();

    options = () => capabilities({ group_types: [] });
    const unknown = render(<GroupsScreen />);
    await waitFor(() => expect(isChosen(unknown, 'groups-view-all')).toBe(true));
    await waitFor(() => expect(queries().at(-1)).toEqual({ per_page: '20' }));
  });
});

describe('starting a group', () => {
  it('offers + when the server allows it, does not say, or cannot be asked', async () => {
    for (const answer of [
      () => capabilities({ capabilities: { can_create: true } }),
      () => capabilities(),
      () => { throw down(); },
    ]) {
      options = answer;
      const screen = render(<GroupsScreen />);
      await screen.findByText('Group 1');
      fireEvent.press(screen.getByLabelText('New group'));
      expect(mockPush).toHaveBeenLastCalledWith('/(modals)/new-group');
      screen.unmount();
    }
    expect(mockPush).toHaveBeenCalledTimes(3);
  });

  it('hides + where only organisers start groups', async () => {
    options = () => capabilities({ capabilities: { can_create: false } });
    list = () => page([]);
    const screen = render(<GroupsScreen />);
    expect(await screen.findByText('There are no groups here yet')).toBeTruthy();
    await waitFor(() => expect(screen.queryByLabelText('New group')).toBeNull());
    expect(screen.queryByText('New group')).toBeNull();
  });
});

describe('coming back from a group', () => {
  async function leaveAndReturn(change?: () => void) {
    const leave = mockFocus?.();
    await act(async () => {
      if (leave) leave();
      change?.();
      mockFocus?.();
    });
  }

  it('keeps every row that was loaded', async () => {
    const screen = await openTwoPages();
    await leaveAndReturn();
    expect(rowIds(screen)).toHaveLength(40);
    expect(queries()).toHaveLength(2);
  });

  it('asks again when a group was joined, left, made or changed', async () => {
    await openTwoPages();
    await leaveAndReturn(markGroupsChanged);
    expect(queries()).toHaveLength(3);
    // Once for one change, not on every later return.
    await leaveAndReturn();
    expect(queries()).toHaveLength(3);
  });

  it('asks again after more than ten minutes away', async () => {
    await openTwoPages();
    const now = Date.now();
    await leaveAndReturn(() => { jest.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000); });
    expect(queries()).toHaveLength(3);
  });
});

describe('when a request fails', () => {
  it('asks for the page that failed, and keeps the rows', async () => {
    list = (query) => { if (query.cursor) throw down(); return twoPages(query); };
    const screen = render(<GroupsScreen />);
    await screen.findByText('Group 1');
    await loadNextPage(screen);
    expect(await screen.findByText('Temporary failure')).toBeTruthy();
    expect(screen.queryByTestId('refresh-failed-notice')).toBeNull();

    // Scrolling does not ask again by itself; the button does.
    await loadNextPage(screen);
    expect(queries()).toHaveLength(2);
    list = twoPages;
    fireEvent.press(screen.getByText('Retry'));
    await waitFor(() => expect(rowIds(screen)).toHaveLength(40));
    expect(queries().at(-1)).toEqual({ per_page: '20', cursor: 'c2' });
  });

  it('says a failed refresh at the top, and keeps the rows', async () => {
    const screen = render(<GroupsScreen />);
    await screen.findByText('Group 1');
    list = () => { throw down(); };
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect(await screen.findByTestId('refresh-failed-notice')).toBeTruthy();
    expect(screen.getByText('Group 1')).toBeTruthy();
    expect(screen.queryByText('Temporary failure')).toBeNull();
  });

  it('offers a retry when nothing was loaded', async () => {
    list = () => { throw down(); };
    const screen = render(<GroupsScreen />);
    expect(await screen.findByText('Temporary failure')).toBeTruthy();
    list = () => page([row(1)]);
    fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('Group 1')).toBeTruthy();
  });
});

describe('when there is nothing to show', () => {
  beforeEach(() => { list = () => page([]); });

  it('offers to clear a search that found nothing', async () => {
    const screen = render(<GroupsScreen />);
    fireEvent.changeText(screen.getByTestId('groups-search'), 'garden');
    expect(await screen.findByText('No groups match “garden”')).toBeTruthy();
    list = () => page([row(1)]);
    fireEvent.press(screen.getByTestId('groups-clear-search'));
    expect(await screen.findByText('Group 1')).toBeTruthy();
    expect(queries().at(-1)).toEqual({ per_page: '20' });
  });

  it.each([
    ['groups-view-joined', 'You have not joined a group yet'],
    ['groups-view-private', 'You are not in a private group'],
    ['groups-view-public', 'No groups found.'],
  ])('says why under %s, and leads back to all groups', async (choice, message) => {
    const screen = render(<GroupsScreen />);
    fireEvent.press(screen.getByTestId(choice));
    expect(await screen.findByText(message)).toBeTruthy();
    fireEvent.press(screen.getByTestId('groups-show-all'));
    expect(await screen.findByText('There are no groups here yet')).toBeTruthy();
  });

  it('never says so before the server has answered', async () => {
    const shown = jest.spyOn(ListMessageModule, 'default');
    list = () => page([row(1)]);
    const screen = render(<GroupsScreen />);
    await screen.findByText('Group 1');
    fireEvent.press(screen.getByTestId('groups-view-joined'));
    await screen.findByText('Group 1');
    expect(shown).not.toHaveBeenCalled();
  });
});

describe('the page', () => {
  it('lets one tap open a result while the keyboard is up', async () => {
    const screen = render(<GroupsScreen />);
    await screen.findByText('Group 1');
    const { keyboardShouldPersistTaps, keyboardDismissMode } = screen.UNSAFE_getByType(FlatList).props;
    expect([keyboardShouldPersistTaps, keyboardDismissMode]).toEqual(['handled', 'on-drag']);
  });

  it('shows no figures counted from the rows that happen to be loaded', async () => {
    list = () => page([row(1, { member_count: 12 }), row(2, { member_count: 30 })]);
    const screen = render(<GroupsScreen />);
    await screen.findByText('Group 2');
    expect(screen.queryByText('42')).toBeNull();
    expect(screen.getAllByText('Groups')).toHaveLength(1);
  });
});
