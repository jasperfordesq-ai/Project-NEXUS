// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { act, fireEvent, render } from '@testing-library/react-native';
import { RefreshControl } from 'react-native';

import enMarketplace from '@/locales/en/marketplace.json';

/* The real page, list, card, API functions and wording. Only the network and the native frames are stand-ins. */

let mockHasCoupons = true;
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
  useTenant: () => ({ tenant: { slug: 'hour-timebank', currency: 'GBP' }, hasFeature: (feature: string) => feature === 'marketplace' || mockHasCoupons, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
}));
jest.mock('@/lib/theme/useItemColours', () => ({
  ...jest.requireActual('@/lib/theme/useItemColours'),
  useCategoryListColours: () => () => null,
}));
const mockShow = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('@/components/ui/BottomSheet', () => {
  const { View } = require('react-native');
  return ({ children, visible, footer }: { children: React.ReactNode; visible: boolean; footer: React.ReactNode }) => (
    visible ? <View>{children}{footer}</View> : null
  );
});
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
import { formatMarketplacePrice } from '@/lib/marketplace/price';
import { forgetMarketplaceSettings, UNKNOWN_MARKETPLACE_SETTINGS } from '@/lib/marketplace/useMarketplaceSettings';
import MarketplaceRoute from './marketplace';

const row = (id: number, more = {}) => ({
  id, title: `Item ${id}`, price: 5, price_type: 'fixed', price_currency: 'GBP', is_saved: false, is_own: false, image: null, delivery_method: 'pickup', ...more,
});
const answer = (rows: unknown[], meta = {}) => ({ data: rows, meta: { cursor: null, has_more: false, ...meta } });
let items: jest.Mock;
let categories: jest.Mock;
let settings = {};
const last = () => items.mock.calls.at(-1)?.[0] as Record<string, string>;
const open = async () => {
  const ui = render(<MarketplaceRoute />);
  await act(async () => undefined);
  return ui;
};
const press = async (ui: ReturnType<typeof render>, id: string) => { await act(async () => { fireEvent.press(ui.getByTestId(id)); }); };
const pause = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };

beforeAll(() => { i18n.addResourceBundle('en', 'marketplace', enMarketplace, true, true); });
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  forgetMarketplaceSettings();
  mockParams = {};
  mockHasCoupons = true;
  settings = {};
  items = jest.fn().mockResolvedValue(answer([row(1), row(2)], { total_items: 2 }));
  categories = jest.fn().mockResolvedValue({ data: [{ id: 4, name: 'Tools', slug: 'tools', listing_count: 1 }] });
  mockGet.mockImplementation((url: string, query: Record<string, string>) => {
    if (url.endsWith('/settings')) return Promise.resolve({ data: { ...UNKNOWN_MARKETPLACE_SETTINGS, ...settings } });
    if (url.endsWith('/categories')) return categories();
    return items(query, url);
  });
});
afterEach(() => { jest.useRealTimers(); });

it('opens on the items, with three doors and no banner above them', async () => {
  const ui = await open();
  expect(ui.getByText('Item 1')).toBeTruthy();
  expect(ui.getByText('2 items')).toBeTruthy();
  // The title is said once, in the bar.
  expect(ui.getAllByText('Marketplace & Freecycle')).toHaveLength(1);
  for (const [id, page] of [['mine', 'my-listings'], ['orders', 'orders'], ['saved', 'saved']]) {
    await press(ui, `marketplace-door-${id}`);
    expect(mockPush).toHaveBeenLastCalledWith(`/(modals)/marketplace-${page}`);
  }
  await press(ui, 'marketplace-near-me');
  expect(mockPush).toHaveBeenLastCalledWith('/(modals)/marketplace-map');
});

it('keeps free items and borrowing in plain sight', async () => {
  const ui = await open();
  fireEvent.press(ui.getByLabelText('Add an item'));
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/(modals)/new-marketplace-listing', params: {} });
  for (const [strip, asked] of [['free', 'free'], ['lend', 'lend'], ['sale', 'fixed,negotiable,contact,auction']]) {
    await press(ui, `marketplace-type-${strip}`);
    expect(last().price_type).toBe(asked);
  }
});

it('keeps every other marketplace page under More', async () => {
  const ui = await open();
  await press(ui, 'marketplace-door-more');
  for (const id of ['offers', 'pickups', 'deliveries', 'tools', 'coupons', 'reports']) {
    await press(ui, 'marketplace-door-more');
    await press(ui, `marketplace-more-${id}`);
    await pause(200);
    expect(mockPush).toHaveBeenLastCalledWith(`/(modals)/marketplace-${id}`);
  }
});

it('leaves out what the community has switched off', async () => {
  settings = { community_delivery: false, free_items: false };
  mockHasCoupons = false;
  const ui = await open();
  await press(ui, 'marketplace-door-more');
  expect(ui.getByTestId('marketplace-more-offers')).toBeTruthy();
  ['marketplace-more-deliveries', 'marketplace-more-coupons', 'marketplace-type-free'].forEach((id) => expect(ui.queryByTestId(id)).toBeNull());
});

it('takes the words and choices along to Advanced search', async () => {
  const ui = await open();
  fireEvent.changeText(ui.getByTestId('marketplace-search'), 'bike');
  await pause(500);
  await press(ui, 'marketplace-type-free');
  await press(ui, 'marketplace-filters');
  await press(ui, 'marketplace-category-4');
  await press(ui, 'marketplace-door-more');
  await press(ui, 'marketplace-more-search');
  await pause(200);
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/(modals)/marketplace-search', params: { q: 'bike', category_id: '4', price_type: 'free' } });
});

it('opens with the words and choices of a link', async () => {
  mockParams = { q: 'drill', category: '4', price_type: 'free' };
  const ui = await open();
  expect(last()).toMatchObject({ q: 'drill', category_id: '4', price_type: 'free' });
  expect(ui.getByTestId('marketplace-type-free').props.accessibilityState.selected).toBe(true);
});

it('shows a type nobody can choose on its own under For sale, so it can be taken off', async () => {
  mockParams = { price_type: 'auction' };
  const ui = await open();
  expect(ui.getByTestId('marketplace-type-sale').props.accessibilityState.selected).toBe(true);
});

it('asks for featured items first, and marks them, until something is chosen', async () => {
  items.mockResolvedValue(answer([row(1, { is_promoted: true })]));
  const ui = await open();
  expect(last().featured_first).toBe('1');
  expect(ui.getByText('Featured')).toBeTruthy();
  await press(ui, 'marketplace-type-free');
  expect(last().featured_first).toBeUndefined();
});

it('loads the categories and the items, featured ones included, again when pulled down', async () => {
  const ui = await open();
  const asked = items.mock.calls.length;
  await act(async () => { fireEvent(ui.UNSAFE_getByType(RefreshControl), 'refresh'); });
  expect(items).toHaveBeenCalledTimes(asked + 1);
  expect(last().featured_first).toBe('1');
  expect(categories).toHaveBeenCalledTimes(2);
});

it('tells a search without results from an empty marketplace', async () => {
  items.mockResolvedValue(answer([]));
  const ui = await open();
  expect(ui.getByText('No items yet')).toBeTruthy();
  fireEvent.changeText(ui.getByTestId('marketplace-search'), 'zzz');
  await pause(500);
  expect(ui.queryByText('No items yet')).toBeNull();
  expect(ui.getByText('No items match')).toBeTruthy();
  expect(ui.getByText('Clear filters')).toBeTruthy();
});

it('keeps the items when the categories cannot be read', async () => {
  categories.mockRejectedValue(new ApiResponseError(500, 'Internal diagnostic'));
  const ui = await open();
  expect(ui.getByText('Item 1')).toBeTruthy();
  expect(ui.queryByText('Internal diagnostic')).toBeNull();
});

it('shows a zero-priced item for sale as its price, not as free', () => {
  const options = { contactLabel: 'Contact seller', timeCreditsLabel: '2 time credits', borrowLabel: 'Borrow' };
  const zeroFixed = formatMarketplacePrice(0, 'fixed', 'EUR', 'Free', undefined, { ...options, timeCreditPrice: null });
  expect(zeroFixed).not.toBe('Free');
  expect(zeroFixed).toContain('0');
  expect(formatMarketplacePrice(null, 'negotiable', 'EUR', 'Free', undefined, { ...options, timeCreditPrice: 2 })).toBe('2 time credits');
  expect(formatMarketplacePrice(null, 'contact', 'EUR', 'Free', undefined, options)).toBe('Contact seller');
  expect(formatMarketplacePrice(0, 'free', 'EUR', 'Free', undefined, options)).toBe('Free');
  expect(formatMarketplacePrice(null, 'lend', 'EUR', 'Free', undefined, options)).toBe('Borrow');
});
