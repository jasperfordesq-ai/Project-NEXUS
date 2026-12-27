// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Linking, Platform } from 'react-native';
import * as Location from 'expo-location';

import enMarketplace from '@/locales/en/marketplace.json';

/* The real page, list, card, API functions and wording. Only the network and the native frames are stand-ins. */

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string | string[] | undefined> = {};
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return {
    router: {
      push: (...args: unknown[]) => mockPush(...args), replace: (...args: unknown[]) => mockReplace(...args), canGoBack: () => true, back: jest.fn(),
    },
    useLocalSearchParams: () => mockParams,
    useFocusEffect: (cb: () => void | (() => void)) => { useEffect(() => cb(), [cb]); },
  };
});
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank', currency: 'GBP' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
}));
jest.mock('@/lib/theme/useItemColours', () => ({
  ...jest.requireActual('@/lib/theme/useItemColours'),
  useCategoryListColours: () => () => null,
}));
const mockShow = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('expo-location', () => ({
  requestForegroundPermissionsAsync: jest.fn(),
  getCurrentPositionAsync: jest.fn(),
  // The phone's own place lookup.
  geocodeAsync: jest.fn(),
  Accuracy: { Balanced: 3 },
}));
const mockGet = jest.fn();
const mockPost = jest.fn();
jest.mock('@/lib/api/client', () => {
  class ApiResponseError extends Error {
    status: number;
    constructor(status: number, message: string) { super(message); this.status = status; }
  }
  return {
    ApiResponseError,
    api: { get: (...args: unknown[]) => mockGet(...args), post: (...args: unknown[]) => mockPost(...args), delete: jest.fn().mockResolvedValue({}) },
  };
});

import { ApiResponseError } from '@/lib/api/client';
import { forgetMarketplaceSettings, UNKNOWN_MARKETPLACE_SETTINGS } from '@/lib/marketplace/useMarketplaceSettings';
import MarketplaceMapRoute from './marketplace-map';

const row = (id: number, more = {}) => ({
  id, title: `Item ${id}`, price: 5, price_type: 'fixed', price_currency: 'GBP', is_saved: false, is_own: false, image: null, delivery_method: 'pickup', ...more,
});
let items: jest.Mock;
let categories: jest.Mock;
let settings = {};
const last = () => items.mock.calls.at(-1)?.[0] as Record<string, string>;
const open = async () => {
  const ui = render(<MarketplaceMapRoute />);
  await act(async () => undefined);
  return ui;
};
const press = async (ui: ReturnType<typeof render>, id: string) => { await act(async () => { fireEvent.press(ui.getByTestId(id)); }); };
const typePlace = async (ui: ReturnType<typeof render>, place: string) => {
  fireEvent.changeText(ui.getByTestId('marketplace-map-place'), place);
  await press(ui, 'marketplace-map-place-search');
};
const pause = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };

beforeAll(() => { i18n.addResourceBundle('en', 'marketplace', enMarketplace, true, true); });
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  forgetMarketplaceSettings();
  mockParams = {};
  settings = {};
  Platform.OS = 'ios';
  jest.mocked(Location.requestForegroundPermissionsAsync).mockReset().mockResolvedValue({ status: 'granted', canAskAgain: true } as never);
  jest.mocked(Location.getCurrentPositionAsync).mockReset().mockResolvedValue({ coords: { latitude: 53.3498, longitude: -6.2603 } } as never);
  jest.mocked(Location.geocodeAsync).mockReset().mockResolvedValue([{ latitude: 53.2707, longitude: -9.0568 }] as never);
  items = jest.fn().mockResolvedValue({ data: [row(1, { distance_km: 1.8 }), row(2, { distance_km: 4.2 })] });
  categories = jest.fn().mockResolvedValue({ data: [{ id: 4, name: 'Tools', slug: 'tools', listing_count: 1 }] });
  mockGet.mockImplementation((url: string, query: Record<string, string>) => {
    if (url.endsWith('/settings')) return Promise.resolve({ data: { ...UNKNOWN_MARKETPLACE_SETTINGS, ...settings } });
    if (url.endsWith('/categories')) return categories();
    return items(query, url);
  });
});
afterEach(() => { jest.useRealTimers(); });

it('starts with one button and one place box, and never asks for coordinates', async () => {
  const ui = await open();
  expect(ui.getByText('Where are you looking?')).toBeTruthy();
  expect(ui.getByText('Use my location')).toBeTruthy();
  expect(ui.getByPlaceholderText('Town, city or postcode')).toBeTruthy();
  expect(ui.queryByText(/coordinate|latitude|longitude/i)).toBeNull();
  expect(items).not.toHaveBeenCalled();
});

it('shows what is near the member, with the distance once and a bookmark', async () => {
  const ui = await open();
  await press(ui, 'marketplace-map-here');
  expect(last()).toMatchObject({ latitude: '53.3498', longitude: '-6.2603', radius: '25', limit: '100' });
  expect(ui.getByTestId('marketplace-map-summary')).toHaveTextContent('Near you · 2 items');
  expect(ui.getAllByText(/km away/)).toHaveLength(2);
  expect(ui.getByTestId('marketplace-save-1')).toBeTruthy();
});

it('searches near a typed place, by button or by the search key', async () => {
  const ui = await open();
  await typePlace(ui, ' Galway ');
  expect(Location.geocodeAsync).toHaveBeenCalledWith('Galway');
  expect(last()).toMatchObject({ latitude: '53.2707', longitude: '-9.0568' });
  expect(ui.getByTestId('marketplace-map-summary')).toHaveTextContent('Near Galway · 2 items');
  // iOS looks a place up without being allowed the member's position, so it must not ask.
  expect(Location.requestForegroundPermissionsAsync).not.toHaveBeenCalled();

  jest.mocked(Location.geocodeAsync).mockResolvedValue([{ latitude: 51.9, longitude: -8.47 }] as never);
  fireEvent.changeText(ui.getByTestId('marketplace-map-place'), 'Cork');
  await act(async () => { fireEvent(ui.getByTestId('marketplace-map-place'), 'submitEditing'); });
  expect(last()).toMatchObject({ latitude: '51.9' });
});

it('searches at once for a shared link, west of Greenwich too', async () => {
  mockParams = { lat: '40.7128', lng: '-74.0060', radius: '30' };
  const ui = await open();
  // 30 km is not offered: the next one up covers it.
  expect(last()).toMatchObject({ latitude: '40.7128', longitude: '-74.006', radius: '50' });
  expect(ui.getByText('Item 1')).toBeTruthy();
});

it.each([{ lat: '95', lng: '10' }, { lat: 'abc', lng: '10' }, { lat: '52.5' }])('ignores a link to nowhere: %p', async (params) => {
  mockParams = params;
  const ui = await open();
  expect(items).not.toHaveBeenCalled();
  expect(ui.getByText('Where are you looking?')).toBeTruthy();
});

it('searches again as soon as the distance changes', async () => {
  mockParams = { lat: '53.3', lng: '-6.2' };
  const ui = await open();
  items.mockResolvedValue({ data: [row(9)] });
  await press(ui, 'marketplace-map-distance-50');
  expect(last()).toMatchObject({ radius: '50' });
  expect(ui.getByText('Item 9')).toBeTruthy();
  expect(ui.queryByText('Item 1')).toBeNull();
});

it('narrows by word and category', async () => {
  mockParams = { lat: '53.3', lng: '-6.2' };
  const ui = await open();
  expect(last().q).toBeUndefined();
  fireEvent.changeText(ui.getByTestId('marketplace-map-words'), 'drill');
  await pause(500);
  await press(ui, 'marketplace-map-category-4');
  expect(last()).toMatchObject({ q: 'drill', category_id: '4' });
});

it('offers a wider distance when there is nothing', async () => {
  mockParams = { lat: '53.3', lng: '-6.2' };
  items.mockResolvedValue({ data: [] });
  const ui = await open();
  expect(ui.getByText('Nothing within 25 km')).toBeTruthy();
  await press(ui, 'marketplace-map-wider');
  expect(last()).toMatchObject({ radius: '50' });
});

it('does not say how many there are when the server stopped at its limit', async () => {
  mockParams = { lat: '53.3', lng: '-6.2' };
  items.mockResolvedValue({ data: Array.from({ length: 100 }, (_, index) => row(index + 1)) });
  const ui = await open();
  expect(ui.getByTestId('marketplace-map-summary')).toHaveTextContent('100+ items');
});

it('repeats the place, not something else, on Retry', async () => {
  jest.mocked(Location.geocodeAsync).mockRejectedValueOnce(new Error('Geocoder is not running'));
  const ui = await open();
  await typePlace(ui, 'Galway');
  expect(ui.getByText(/could not look up that place/)).toBeTruthy();
  expect(ui.queryByText('Geocoder is not running')).toBeNull();
  await press(ui, 'marketplace-map-again');
  expect(Location.geocodeAsync).toHaveBeenLastCalledWith('Galway');
  expect(last()).toMatchObject({ latitude: '53.2707' });
  expect(ui.queryByTestId('marketplace-map-problem')).toBeNull();
});

it('repeats the search for the member on Retry, when the phone could not find them', async () => {
  jest.mocked(Location.getCurrentPositionAsync).mockRejectedValueOnce(new Error('no fix'));
  const ui = await open();
  await press(ui, 'marketplace-map-here');
  expect(ui.getByText(/could not find where you are/)).toBeTruthy();
  await press(ui, 'marketplace-map-again');
  expect(last()).toMatchObject({ latitude: '53.3498' });
});

it('says that a place does not exist, with nothing to repeat', async () => {
  jest.mocked(Location.geocodeAsync).mockResolvedValue([]);
  const ui = await open();
  await typePlace(ui, 'Nowhere at all');
  expect(ui.getByText(/could not find that place/)).toBeTruthy();
  expect(ui.queryByTestId('marketplace-map-again')).toBeNull();
  expect(items).not.toHaveBeenCalled();
});

it('does not blame the place when the place was found and the items could not be loaded', async () => {
  items.mockRejectedValue(new ApiResponseError(500, 'SQLSTATE diagnostic'));
  const ui = await open();
  await typePlace(ui, 'Galway');
  // The list tries again by itself first.
  for (let i = 0; i < 5; i += 1) await pause(5000);
  expect(ui.queryByText(/could not look up that place/)).toBeNull();
  expect(ui.queryByText('SQLSTATE diagnostic')).toBeNull();
  expect(ui.queryByText(/^Nothing within/)).toBeNull();
  items.mockResolvedValue({ data: [row(1)] });
  await act(async () => { fireEvent.press(ui.getByText('Retry')); });
  expect(ui.getByText('Item 1')).toBeTruthy();
});

it('keeps a place search when a slower answer about the member arrives afterwards', async () => {
  let locate!: (value: unknown) => void;
  jest.mocked(Location.getCurrentPositionAsync).mockImplementation(() => new Promise((resolve) => { locate = resolve; }) as never);
  const ui = await open();
  await press(ui, 'marketplace-map-here');
  await typePlace(ui, 'Galway');
  await act(async () => { locate({ coords: { latitude: 51.5, longitude: -0.12 } }); });
  expect(items).toHaveBeenCalledTimes(1);
  expect(last()).toMatchObject({ latitude: '53.2707' });
});

it('leads to the phone settings when location was refused for good', async () => {
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: 'denied', canAskAgain: false } as never);
  const ui = await open();
  await press(ui, 'marketplace-map-here');
  expect(ui.getByText(/Allow location for this app/)).toBeTruthy();
  fireEvent.press(ui.getByText('Open settings'));
  expect(openSettings).toHaveBeenCalledTimes(1);
  openSettings.mockRestore();
});

it('explains on Android that a place needs location, because the phone looks nothing up without it', async () => {
  Platform.OS = 'android';
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: 'denied', canAskAgain: true } as never);
  const ui = await open();
  await typePlace(ui, 'Galway');
  expect(ui.getByText(/can only look up a place when location is allowed/)).toBeTruthy();
  expect(Location.geocodeAsync).not.toHaveBeenCalled();
  jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValue({ status: 'granted' } as never);
  await press(ui, 'marketplace-map-again');
  expect(last()).toMatchObject({ latitude: '53.2707' });
});
