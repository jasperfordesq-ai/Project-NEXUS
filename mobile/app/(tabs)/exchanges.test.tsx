// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import i18next from 'i18next';

import enCommon from '@/locales/en/common.json';
import enExchanges from '@/locales/en/exchanges.json';
import enMembers from '@/locales/en/members.json';
import enNotifications from '@/locales/en/notifications.json';

/*
  The real paging hook, the real API functions and the real English wording, as on Members: the
  old version of this file replaced all three, so "20 results" for 52 listings, a Retry that
  went back to the start and a list cut short on return were never seen by a test. Only the
  network is a stand-in.
*/

const mockPush = jest.fn();
let mockFocus: (() => void | (() => void)) | undefined;
let mockFocusEffects = 0;
let mockSearchParams: Record<string, string> = {};
const mockSetParams = jest.fn();
const mockNavigation = { setParams: (...args: unknown[]) => mockSetParams(...args) };
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return {
    useNavigation: () => mockNavigation,
    useLocalSearchParams: () => mockSearchParams,
    router: { push: (...args: unknown[]) => mockPush(...args) },
    // As the real one: runs on focus, and again whenever the callback changes while focused.
    useFocusEffect: (cb: () => void | (() => void)) => {
      useEffect(() => { mockFocus = cb; mockFocusEffects += 1; return cb(); }, [cb]);
    },
  };
});

const mockUseScrollToTop = jest.fn();
jest.mock('@react-navigation/native', () => ({ useScrollToTop: (ref: unknown) => mockUseScrollToTop(ref) }));

const mockI18n = i18next.createInstance();
let mockLanguage = 'en';
jest.mock('react-i18next', () => {
  const t = (key: string, opts?: Record<string, unknown>) => mockI18n.t(key, { ns: ['exchanges', 'common'], ...opts });
  return { useTranslation: () => ({ t, i18n: { language: mockLanguage } }) };
});

let mockListingConfig: Record<string, unknown> | undefined;
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank', listing_config: mockListingConfig }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff', surface: '#f8f9fa', text: '#000000', textSecondary: '#666666', textMuted: '#999999',
    border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', errorBg: '#fff5f5', warning: '#aa4c00', success: '#00753c',
  }),
}));

let mockDebounced: ((value: string) => string) | null = null;
jest.mock('@/lib/hooks/useDebounce', () => ({ useDebounce: (value: string) => (mockDebounced ? mockDebounced(value) : value) }));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockDelete = jest.fn();
jest.mock('@/lib/api/client', () => {
  class ApiResponseError extends Error {
    status: number;
    constructor(status: number, message: string) { super(message); this.status = status; }
  }
  return {
    api: {
      get: (...args: unknown[]) => mockGet(...args),
      post: (...args: unknown[]) => mockPost(...args),
      delete: (...args: unknown[]) => mockDelete(...args),
    },
    ApiResponseError,
  };
});

jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));

jest.mock('@/components/ExchangeCard', () => {
  const { Pressable, Text } = require('react-native');
  return function MockExchangeCard({ exchange, onToggleSave }: {
    exchange: { id: number; title: string; is_favorited?: boolean };
    onToggleSave?: (id: number, saved: boolean) => void;
  }) {
    return (
      <Pressable
        accessibilityLabel={onToggleSave ? `${exchange.is_favorited ? 'Unsave' : 'Save'} ${exchange.title}` : exchange.title}
        onPress={() => onToggleSave?.(exchange.id, Boolean(exchange.is_favorited))}
      >
        <Text>{exchange.title}</Text>
      </Pressable>
    );
  };
});

const mockShowToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({
  useAppToast: () => ({ show: mockShowToast, hide: jest.fn(), isToastVisible: false }),
}));
jest.mock('@/components/ui/Skeleton', () => ({ ExchangeCardSkeleton: () => null }));

import { FlatList, Linking, RefreshControl } from 'react-native';
import * as Location from 'expo-location';
import { ApiResponseError } from '@/lib/api/client';
import { announceListingSaved, markListingsStale } from '@/lib/listings/listingChanges';
import ExchangesScreen from './exchanges';

const row = (id: number, extra: Record<string, unknown> = {}) => ({ id, title: `Listing ${id}`, type: 'offer', is_favorited: false, ...extra });
const page = (ids: number[], meta: Record<string, unknown> = {}) => ({
  data: ids.map((id) => row(id)),
  meta: { per_page: 20, cursor: null, has_more: false, total_items: ids.length, ...meta },
});
// 403, not 500: the hook retries a server error by itself after two seconds.
const refused = () => new ApiResponseError(403, 'Not available');

let listings: jest.Mock;
let categories: jest.Mock;
const lastQuery = () => listings.mock.calls.at(-1)?.[0] as Record<string, string>;

beforeAll(() => mockI18n.init({
  lng: 'en', defaultNS: 'exchanges',
  resources: { en: { exchanges: enExchanges, common: enCommon, members: enMembers, notifications: enNotifications } },
  interpolation: { escapeValue: false },
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockFocus = undefined;
  mockFocusEffects = 0;
  mockLanguage = 'en';
  mockDebounced = null;
  mockListingConfig = undefined;
  mockSearchParams = {};
  listings = jest.fn().mockResolvedValue(page([1, 2]));
  categories = jest.fn().mockResolvedValue({ data: [{ id: 3, name: 'Gardening', color: '#22aa55' }] });
  mockGet.mockImplementation((url: string, params: Record<string, string>) => (
    url.endsWith('/categories') ? categories(params) : listings(params)
  ));
  mockPost.mockResolvedValue({});
  mockDelete.mockResolvedValue(undefined);
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: 'granted' } as never);
  jest.mocked(Location.getCurrentPositionAsync).mockResolvedValue({ coords: { latitude: 53.3498, longitude: -6.2603 } } as never);
});

async function open() {
  const screen = render(<ExchangesScreen />);
  await screen.findByText('Listing 1');
  return screen;
}
type Screen = Awaited<ReturnType<typeof open>>;
const scrollToEnd = (screen: Screen) => act(async () => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
const returnToTab = () => act(async () => { mockFocus?.(); });

describe('ExchangesScreen', () => {
  it('shows the title, the search box and the listings', async () => {
    const screen = await open();
    expect(screen.getByText('Listings')).toBeTruthy();
    expect(screen.getByTestId('listings-search')).toBeTruthy();
    expect(listings).toHaveBeenCalledTimes(1);
    expect(lastQuery()).toEqual({ personalised: 'true' });
  });

  it('says how many listings there are, not how many have loaded', async () => {
    listings.mockResolvedValue(page([1, 2], { total_items: 52, has_more: true, cursor: 'c2' }));
    const screen = await open();
    expect(screen.getByTestId('listings-count')).toHaveTextContent('52 results');
  });

  it('claims no number when the server sends none', async () => {
    listings.mockResolvedValue(page([1, 2], { total_items: undefined }));
    const screen = await open();
    expect(screen.queryByTestId('listings-count')).toBeNull();
  });

  it('keeps one of a listing the server sends twice', async () => {
    listings.mockResolvedValue(page([1, 1, 2]));
    const screen = await open();
    expect(screen.getAllByText('Listing 1')).toHaveLength(1);
  });

  it('goes to the top when the tab is pressed again', async () => {
    const screen = await open();
    expect(mockUseScrollToTop.mock.calls.at(-1)?.[0].current).toBe(screen.UNSAFE_getByType(FlatList).instance);
  });

  describe('loading and failing', () => {
    it('says the first load failed, without a count, and tries again', async () => {
      listings.mockRejectedValue(refused());
      const screen = render(<ExchangesScreen />);
      await screen.findByText('Not available');
      expect(screen.queryByTestId('listings-count')).toBeNull();
      listings.mockResolvedValue(page([1]));
      fireEvent.press(screen.getByText('Retry'));
      await screen.findByText('Listing 1');
    });

    it('loads the next page, and after a failure asks for that page again, not the first', async () => {
      listings.mockResolvedValue(page([1, 2], { total_items: 3, has_more: true, cursor: 'c2' }));
      const screen = await open();
      listings.mockRejectedValue(refused());
      await scrollToEnd(screen);
      await screen.findByText('Not available');
      expect(lastQuery().cursor).toBe('c2');

      // The message changes the height of the list's end, and a FlatList then asks again by itself.
      const asked = listings.mock.calls.length;
      await scrollToEnd(screen);
      expect(listings).toHaveBeenCalledTimes(asked);

      listings.mockResolvedValue(page([3], { total_items: 3 }));
      fireEvent.press(screen.getByText('Retry'));
      await screen.findByText('Listing 3');
      expect(lastQuery().cursor).toBe('c2');
      expect(screen.getByText('Listing 1')).toBeTruthy();
      expect(screen.queryByText('Not available')).toBeNull();
    });

    it('says at the top of the list that a refresh failed, and keeps the list', async () => {
      const screen = await open();
      listings.mockRejectedValue(refused());
      await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
      expect(screen.getByText(enCommon.errors.refreshFailedTitle)).toBeTruthy();
      expect(screen.getByText('Listing 1')).toBeTruthy();
    });

    it('invites the first listing when there are none, and a clearer search when there is one', async () => {
      listings.mockResolvedValue(page([]));
      const screen = render(<ExchangesScreen />);
      await screen.findByText(enExchanges.emptyNoListings);
      fireEvent.changeText(screen.getByTestId('listings-search'), 'zz');
      await screen.findByText(enExchanges.emptySubtitle);
      expect(lastQuery().search).toBe('zz');
    });

    it('does not say the community has no listings while a cleared search is still settling', async () => {
      listings.mockResolvedValue(page([]));
      const screen = render(<ExchangesScreen />);
      fireEvent.changeText(screen.getByTestId('listings-search'), 'zz');
      await screen.findByText(enExchanges.emptySubtitle);
      mockDebounced = () => 'zz'; // the box is empty, the delayed text is not yet
      fireEvent.changeText(screen.getByTestId('listings-search'), '');
      expect(screen.queryByText(enExchanges.emptyNoListings)).toBeNull();
    });
  });

  describe('coming back from a listing', () => {
    it('keeps the place: nothing is asked for again', async () => {
      await open();
      await returnToTab();
      expect(listings).toHaveBeenCalledTimes(1);
    });

    it('loads again after a listing was made, changed or removed', async () => {
      await open();
      markListingsStale();
      await returnToTab();
      expect(listings).toHaveBeenCalledTimes(2);
      await returnToTab();
      expect(listings).toHaveBeenCalledTimes(2);
    });

    it('loads again after a long time away', async () => {
      const screen = await open();
      screen.unmount();
      const now = jest.spyOn(Date, 'now');
      const start = 1_800_000_000_000;
      now.mockReturnValue(start);
      const again = await open();
      const leave = mockFocus?.();
      if (typeof leave === 'function') leave();
      const asked = listings.mock.calls.length;
      now.mockReturnValue(start + 11 * 60_000);
      await returnToTab();
      expect(listings).toHaveBeenCalledTimes(asked + 1);
      again.unmount();
      now.mockRestore();
    });

    it('asks the server once, not twice, for each new choice', async () => {
      const screen = await open();
      fireEvent.press(screen.getByTestId('listings-type-offer'));
      await waitFor(() => expect(lastQuery().type).toBe('offer'));
      await act(async () => {});
      expect(listings).toHaveBeenCalledTimes(2);
      expect(mockFocusEffects).toBe(1);
    });
  });

  describe('saving', () => {
    it('fills the mark at once, and takes it back with a reason when the save fails', async () => {
      mockPost.mockRejectedValueOnce(new Error('offline'));
      const screen = await open();
      fireEvent.press(screen.getByLabelText('Save Listing 1'));
      expect(screen.getByLabelText('Unsave Listing 1')).toBeTruthy();
      await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith({
        title: 'Action failed', description: enExchanges.detail.saveFailed, variant: 'danger',
      }));
      expect(screen.getByLabelText('Save Listing 1')).toBeTruthy();
    });

    it('follows a listing saved, then unsaved, on its own page', async () => {
      const screen = await open();
      fireEvent.press(screen.getByLabelText('Save Listing 1'));
      await waitFor(() => expect(mockPost).toHaveBeenCalled());
      act(() => announceListingSaved(1, false));
      expect(screen.getByLabelText('Save Listing 1')).toBeTruthy();
      act(() => announceListingSaved(2, true));
      expect(screen.getByLabelText('Unsave Listing 2')).toBeTruthy();
    });

    it('is not offered where the community has switched saving off', async () => {
      mockListingConfig = { 'listing.enable_favourites': false };
      const screen = await open();
      expect(screen.queryByLabelText('Save Listing 1')).toBeNull();
    });
  });

  describe('choosing', () => {
    it('sends the offer/request type when that choice is made', async () => {
      const screen = await open();
      fireEvent.press(screen.getByTestId('listings-type-request'));
      await waitFor(() => expect(lastQuery().type).toBe('request'));
      expect(screen.getByTestId('listings-type-request').props.accessibilityState).toMatchObject({ selected: true });
    });

    it.each([
      ['1-3 hours', { min_hours: '1', max_hours: '3' }],
      ['3-6 hours', { min_hours: '3', max_hours: '6' }],
      ['6+ hours', { min_hours: '6' }],
      ['Remote', { service_type: 'remote_only,hybrid' }],
      // The form's own default is Hybrid: "In person" hid most of what is offered in person.
      ['In person', { service_type: 'physical_only,hybrid,location_dependent' }],
      ['This week', { posted_within: '7' }],
      ['Newest', { sort: 'newest', personalised: 'false' }],
      ['Gardening', { category_id: '3' }],
    ])('filters by %s', async (label, expected) => {
      const screen = await open();
      fireEvent.press(screen.getByTestId('listings-filters'));
      fireEvent.press(await screen.findByLabelText(label));
      await waitFor(() => expect(lastQuery()).toMatchObject(expected));
      expect(screen.getByText('Filters (1)')).toBeTruthy();
      fireEvent.press(screen.getByText('Clear filters'));
      await waitFor(() => expect(lastQuery()).toEqual({ personalised: 'true' }));
    });

    it('offers a retry when the categories fail', async () => {
      categories.mockRejectedValueOnce(new Error('offline'));
      const screen = await open();
      fireEvent.press(screen.getByTestId('listings-filters'));
      fireEvent.press(await screen.findByLabelText(enExchanges.categoriesRetry));
      await screen.findByLabelText('Gardening');
      expect(screen.queryByLabelText(enExchanges.categoriesRetry)).toBeNull();
    });

    it('asks for the categories and listings again in a new language', async () => {
      const screen = await open();
      mockLanguage = 'de';
      screen.rerender(<ExchangesScreen />);
      await waitFor(() => expect(categories).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(listings).toHaveBeenCalledTimes(2));
    });
  });

  describe('near me', () => {
    it('uses the phone position, nearest first, so no other order is offered', async () => {
      const screen = await open();
      expect(screen.queryByTestId('listings-radius-25')).toBeNull();
      fireEvent.press(screen.getByTestId('listings-near-me'));
      await waitFor(() => expect(lastQuery()).toMatchObject({ near_lat: '53.3498', near_lng: '-6.2603', radius_km: '25' }));
      expect(Location.getCurrentPositionAsync).toHaveBeenCalledWith({ accuracy: Location.Accuracy.Balanced });
      expect(await screen.findByText(enExchanges.nearMeNote)).toBeTruthy();
      fireEvent.press(screen.getByTestId('listings-filters'));
      expect(screen.queryByLabelText('Newest')).toBeNull();

      fireEvent.press(screen.getByTestId('listings-radius-50'));
      await waitFor(() => expect(lastQuery().radius_km).toBe('50'));
      fireEvent.press(screen.getByTestId('listings-near-me'));
      await waitFor(() => expect(lastQuery().near_lat).toBeUndefined());
    });

    it.each([[false, true], [true, false]])('explains a refusal without a distance choice that would do nothing (can ask again: %s)', async (canAskAgain, offersSettings) => {
      const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
      jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'denied', canAskAgain } as never);
      const screen = await open();
      fireEvent.press(screen.getByTestId('listings-near-me'));
      await screen.findByText(enExchanges.locationPermissionDenied);
      expect(screen.queryByTestId('listings-radius-25')).toBeNull();
      expect(listings).toHaveBeenCalledTimes(1);
      const settings = screen.queryByText(enNotifications.permissionCard.openSettings);
      if (offersSettings) {
        fireEvent.press(settings!);
        expect(openSettings).toHaveBeenCalledTimes(1);
      } else {
        expect(settings).toBeNull();
      }
      openSettings.mockRestore();
    });

    it('takes the refusal away once the member searches instead', async () => {
      jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({ status: 'denied', canAskAgain: false } as never);
      const screen = await open();
      fireEvent.press(screen.getByTestId('listings-near-me'));
      await screen.findByText(enExchanges.locationPermissionDenied);
      fireEvent.changeText(screen.getByTestId('listings-search'), 'spanish');
      await waitFor(() => expect(screen.queryByText(enExchanges.locationPermissionDenied)).toBeNull());
    });
  });

  // Explore's themes and its "Near you: See all".
  describe('opened from Explore', () => {
    it('shows one theme, without the choices made before, and obeys the link only once', async () => {
      const screen = await open();
      fireEvent.press(screen.getByTestId('listings-type-request'));
      await waitFor(() => expect(lastQuery().type).toBe('request'));

      mockSearchParams = { category: '3' };
      screen.rerender(<ExchangesScreen />);
      await waitFor(() => expect(lastQuery().category_id).toBe('3'));
      expect(lastQuery().type).toBeUndefined();
      expect(mockSetParams).toHaveBeenCalledWith({ category: undefined, near: undefined, all: undefined });

      mockSearchParams = { all: '1' };
      screen.rerender(<ExchangesScreen />);
      await waitFor(() => expect(lastQuery().category_id).toBeUndefined());
    });

    it('does not let a late position narrow the theme opened after it', async () => {
      let answer: (value: unknown) => void = () => undefined;
      jest.mocked(Location.getCurrentPositionAsync).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }) as never);
      const screen = await open();
      fireEvent.press(screen.getByTestId('listings-near-me'));
      await waitFor(() => expect(Location.getCurrentPositionAsync).toHaveBeenCalled());

      mockSearchParams = { category: '3' };
      screen.rerender(<ExchangesScreen />);
      await waitFor(() => expect(lastQuery().category_id).toBe('3'));
      await act(async () => { answer({ coords: { latitude: 1, longitude: 2 } }); });
      expect(screen.queryByTestId('listings-radius-25')).toBeNull();
      expect(lastQuery().near_lat).toBeUndefined();
      expect(screen.getByTestId('listings-near-me').props.accessibilityState).toEqual(expect.objectContaining({ busy: false }));
    });

    it('shows what is near the phone', async () => {
      mockSearchParams = { near: '1' };
      render(<ExchangesScreen />);
      await waitFor(() => expect(lastQuery()).toMatchObject({ near_lat: '53.3498', near_lng: '-6.2603', radius_km: '25' }));
    });
  });

  /*
    🔴 `exchange-requests` — what you are giving and receiving, and the ONLY route to
    `exchange-request-detail` — was reachable by deep link alone until 6 Sep 2026. "My
    listings" is the way back to the member's own, including expired and refused ones.
  */
  it.each([
    ['exchanges-my-exchanges', 'Exchanges', '/(modals)/exchange-requests'],
    ['exchanges-my-listings', 'My listings', '/(modals)/my-listings'],
    ['listings-new', null, '/(modals)/new-exchange'],
  ])('opens %s', async (testID, words, target) => {
    const screen = await open();
    if (words) expect(screen.getByText(words)).toBeTruthy();
    fireEvent.press(screen.getByTestId(testID));
    expect(mockPush).toHaveBeenCalledWith(target);
  });

  it('stacks the header at large text so the title does not break mid-word', async () => {
    const RN = require('react-native');
    const spy = jest.spyOn(RN, 'useWindowDimensions').mockReturnValue({ width: 411, height: 914, scale: 2.6, fontScale: 2 });
    const large = await open();
    expect(large.getByTestId('exchanges-header-row').props.className).not.toContain('flex-row');
    large.unmount();
    spy.mockReturnValue({ width: 411, height: 914, scale: 2.6, fontScale: 1 });
    const normal = await open();
    expect(normal.getByTestId('exchanges-header-row').props.className).toContain('flex-row');
    spy.mockRestore();
  });
});
