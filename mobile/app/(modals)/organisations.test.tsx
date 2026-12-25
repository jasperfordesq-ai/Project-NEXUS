// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import i18next from 'i18next';

import enCommon from '@/locales/en/common.json';
import enMembers from '@/locales/en/members.json';
import enOrganisations from '@/locales/en/organisations.json';

/*
  The real paging hook, the real API function and the real English wording, as on Members and
  Listings. The old version of this file replaced all three and fed the screen fields the server
  never sends (`verified`, `location`, `members_count`), so a list cut short on return and a badge
  that was true of every row were never seen by a test. Only the network is a stand-in.
*/

const mockPush = jest.fn();
let mockFocus: (() => void | (() => void)) | undefined;
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return {
    router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
    // As the real one: runs on focus, and again whenever the callback changes while focused.
    useFocusEffect: (cb: () => void | (() => void)) => {
      useEffect(() => { mockFocus = cb; return cb(); }, [cb]);
    },
  };
});

const mockI18n = i18next.createInstance();
jest.mock('react-i18next', () => {
  const t = (key: string, opts?: Record<string, unknown>) => mockI18n.t(key, { ns: ['organisations', 'common'], ...opts });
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
    border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', warning: '#aa4c00', success: '#00753c',
  }),
}));
jest.mock('@/lib/hooks/useDebounce', () => ({ useDebounce: (value: string) => value }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ui/Avatar', () => () => null);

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
import * as ListMessageModule from '@/components/ui/ListMessage';
import OrganisationsScreen from './organisations';

/** The fields `GET /v2/volunteering/organisations` really sends. */
const row = (id: number, extra: Record<string, unknown> = {}) => ({
  id, name: `Organisation ${id}`, description: `What organisation ${id} does.`, logo_url: null, website: null,
  contact_email: null, status: 'active', created_at: '2026-01-01T00:00:00Z',
  opportunity_count: 0, volunteer_count: 0, total_hours: 0, average_rating: 0, review_count: 0, ...extra,
});
const page = (rows: unknown[], meta: Record<string, unknown> = {}) => ({
  data: rows, meta: { per_page: 20, cursor: null, has_more: false, ...meta },
});
// 422, not 500: the hook retries a server error by itself after two seconds.
const down = () => new ApiResponseError(422, 'Temporary failure');
const lastQuery = () => mockGet.mock.calls.at(-1)?.[1] as Record<string, string>;

beforeAll(() => mockI18n.init({
  lng: 'en', defaultNS: 'organisations',
  resources: { en: { organisations: enOrganisations, common: enCommon, members: enMembers } },
  interpolation: { escapeValue: false },
}));
beforeEach(() => {
  mockPush.mockReset();
  mockGet.mockReset();
  mockGet.mockResolvedValue(page([row(1)]));
});
afterEach(() => jest.restoreAllMocks());

describe('the list', () => {
  it('opens an organisation when any part of its card is pressed', async () => {
    const screen = render(<OrganisationsScreen />);
    fireEvent.press(await screen.findByText('What organisation 1 does.'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/organisation-detail', params: { id: '1' } });
  });

  it('says what a card holds in one label that starts with the name', async () => {
    mockGet.mockResolvedValue(page([row(1, {
      name: 'Canal Keepers', opportunity_count: 1, volunteer_count: 3, total_hours: 6.5, average_rating: 4.7, review_count: 2,
    })]));
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Canal Keepers');
    const card = screen.getByLabelText(/^Canal Keepers\./);
    expect(card.props.accessibilityLabel).toBe(
      'Canal Keepers. Rated 4.7 out of 5. 2 reviews. 1 opportunity. 3 volunteers. 6.5h logged. What organisation 1 does.',
    );
  });

  it('shows the number of ratings beside the rating', async () => {
    mockGet.mockResolvedValue(page([row(1, { average_rating: 5, review_count: 3 })]));
    const screen = render(<OrganisationsScreen />);
    expect(await screen.findByText('5.0 (3)')).toBeTruthy();
  });

  it('leaves out counts of nothing, a rating nobody gave and a description nobody wrote', async () => {
    mockGet.mockResolvedValue(page([row(1, { description: null })]));
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    expect(screen.queryByText(/opportunit|volunteer|logged|0\.0/)).toBeNull();
    expect(screen.queryByText(enOrganisations.noDescription)).toBeNull();
  });

  it('does not call every organisation verified', async () => {
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    expect(screen.queryByText('Verified')).toBeNull();
  });

  it('shows a description written on the website as plain text', async () => {
    mockGet.mockResolvedValue(page([row(1, { description: '<p>Hot <strong>meals</strong></p>' })]));
    const screen = render(<OrganisationsScreen />);
    expect(await screen.findByText('Hot meals')).toBeTruthy();
  });

  it('offers registration', async () => {
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    fireEvent.press(screen.getByText('Register organisation'));
    expect(mockPush).toHaveBeenCalledWith('/(modals)/new-organisation');
  });
});

describe('the count', () => {
  it('is exact when everything is loaded, and says so aloud', async () => {
    mockGet.mockResolvedValue(page([row(1), row(2)]));
    const screen = render(<OrganisationsScreen />);
    const count = await screen.findByText('2 organisations');
    expect(count.props.accessibilityLiveRegion).toBe('polite');
  });

  it('does not pass the loaded rows off as the total when there are more', async () => {
    mockGet.mockResolvedValue(page([row(1), row(2)], { cursor: 'two', has_more: true }));
    const screen = render(<OrganisationsScreen />);
    expect(await screen.findByText('2+ organisations')).toBeTruthy();
  });

  it('claims nothing while loading or after a failure', async () => {
    mockGet.mockRejectedValue(down());
    const screen = render(<OrganisationsScreen />);
    expect(screen.queryByTestId('organisations-count')).toBeNull();
    await screen.findByText('Temporary failure');
    expect(screen.queryByTestId('organisations-count')).toBeNull();
  });
});

describe('searching', () => {
  it('keeps the search box outside the scrolling list, above the keyboard', async () => {
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    const list = screen.UNSAFE_getByType(FlatList);
    expect(list.findAllByProps({ testID: 'organisations-search' })).toHaveLength(0);
    expect(screen.getByTestId('organisations-search')).toBeTruthy();
  });

  it('lets the first press through while the keyboard is open', async () => {
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    expect(screen.UNSAFE_getByType(FlatList).props.keyboardShouldPersistTaps).toBe('handled');
  });

  it('asks the server for what was typed', async () => {
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    mockGet.mockResolvedValue(page([row(9)]));
    fireEvent.changeText(screen.getByTestId('organisations-search'), 'canal');
    await screen.findByText('Organisation 9');
    expect(lastQuery()).toEqual({ search: 'canal' });
  });

  it('names what was not found and offers to clear it', async () => {
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    mockGet.mockResolvedValue(page([]));
    fireEvent.changeText(screen.getByTestId('organisations-search'), 'zzz');
    await screen.findByText('No organisations found for "zzz"');
    mockGet.mockResolvedValue(page([row(1)]));
    fireEvent.press(screen.getByTestId('organisations-clear-search'));
    await screen.findByText('Organisation 1');
  });

  it('does not say nothing was found before the server has answered', async () => {
    mockGet.mockResolvedValue(page([]));
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('No organisations yet');
    const drawn: string[] = [];
    const title = ListMessageModule.default;
    jest.spyOn(ListMessageModule, 'default').mockImplementation((props) => { drawn.push(props.title ?? ''); return title(props); });
    let answer!: (value: unknown) => void;
    mockGet.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    fireEvent.changeText(screen.getByTestId('organisations-search'), 'canal');
    expect(drawn).toEqual([]);
    await act(async () => answer(page([])));
    expect(screen.getByText('No organisations found for "canal"')).toBeTruthy();
  });

  it('tells an empty community apart from an empty search', async () => {
    mockGet.mockResolvedValue(page([]));
    const screen = render(<OrganisationsScreen />);
    expect(await screen.findByText('No organisations yet')).toBeTruthy();
    expect(screen.queryByTestId('organisations-clear-search')).toBeNull();
  });
});

describe('keeping the place', () => {
  async function twoPages() {
    mockGet
      .mockResolvedValueOnce(page([row(1)], { cursor: 'two', has_more: true }))
      .mockResolvedValueOnce(page([row(2)]));
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    await act(async () => screen.UNSAFE_getByType(FlatList).props.onEndReached());
    await screen.findByText('Organisation 2');
    return screen;
  }

  it('does not load again on coming back from an organisation', async () => {
    const screen = await twoPages();
    await act(async () => { const leave = mockFocus?.(); leave?.(); mockFocus?.(); });
    expect(mockGet).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Organisation 2')).toBeTruthy();
  });

  it('shows what is new after a long time away', async () => {
    await twoPages();
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
    await act(async () => { const leave = mockFocus?.(); leave?.(); });
    clock.mockReturnValue(now + 11 * 60_000);
    await act(async () => { mockFocus?.(); });
    await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(3));
  });
});

describe('failures', () => {
  it('retries a failed later page where it stopped, keeping what is loaded', async () => {
    mockGet
      .mockResolvedValueOnce(page([row(1)], { cursor: 'page-two', has_more: true }))
      .mockRejectedValueOnce(down())
      .mockResolvedValueOnce(page([row(2)]));
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    await act(async () => screen.UNSAFE_getByType(FlatList).props.onEndReached());
    await screen.findByText('Temporary failure');
    await act(async () => screen.UNSAFE_getByType(FlatList).props.onEndReached());
    expect(mockGet).toHaveBeenCalledTimes(2);
    fireEvent.press(screen.getByText('Retry'));
    await screen.findByText('Organisation 2');
    expect(lastQuery()).toEqual({ cursor: 'page-two' });
    expect(screen.getByText('Organisation 1')).toBeTruthy();
  });

  it('keeps the rows and warns when a refresh fails', async () => {
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    mockGet.mockRejectedValueOnce(down());
    await act(async () => screen.UNSAFE_getByType(RefreshControl).props.onRefresh());
    expect(await screen.findByTestId('refresh-failed-notice')).toBeTruthy();
    expect(screen.getByText('Organisation 1')).toBeTruthy();
  });

  it('still loads more on scrolling down after a refresh failed', async () => {
    mockGet.mockResolvedValue(page([row(1)], { cursor: 'page-two', has_more: true }));
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    mockGet.mockRejectedValueOnce(down());
    await act(async () => screen.UNSAFE_getByType(RefreshControl).props.onRefresh());
    await screen.findByTestId('refresh-failed-notice');
    mockGet.mockResolvedValueOnce(page([row(2)]));
    await act(async () => screen.UNSAFE_getByType(FlatList).props.onEndReached());
    expect(await screen.findByText('Organisation 2')).toBeTruthy();
    expect(lastQuery()).toEqual({ cursor: 'page-two' });
  });

  it.each([401, 403, 404])('clears the page after a refusal (%s)', async (status) => {
    const screen = render(<OrganisationsScreen />);
    await screen.findByText('Organisation 1');
    mockGet.mockRejectedValueOnce(new ApiResponseError(status, 'Unavailable'));
    await act(async () => screen.UNSAFE_getByType(RefreshControl).props.onRefresh());
    await screen.findByText(enCommon.errors.notAvailableTitle);
    expect(screen.queryByText('Organisation 1')).toBeNull();
    expect(screen.queryByTestId('organisations-search')).toBeNull();
  });
});
