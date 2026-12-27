// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { RefreshControl, Text } from 'react-native';

import enMarketplace from '@/locales/en/marketplace.json';

/* The real hooks, API functions and wording. Only the network and the sheet's native frame are stand-ins. */

const mockPush = jest.fn();
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return {
    router: { push: (...args: unknown[]) => mockPush(...args), canGoBack: () => true, back: jest.fn() },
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
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: jest.fn() }) }));
jest.mock('@/components/ui/BottomSheet', () => {
  const { View } = require('react-native');
  return ({ children, visible, footer }: { children: React.ReactNode; visible: boolean; footer: React.ReactNode }) => (
    visible ? <View>{children}{footer}</View> : null
  );
});
const mockGet = jest.fn();
jest.mock('@/lib/api/client', () => {
  class ApiResponseError extends Error {
    status: number;
    constructor(status: number, message: string) { super(message); this.status = status; }
  }
  return { ApiResponseError, api: { get: (...args: unknown[]) => mockGet(...args), post: jest.fn(), delete: jest.fn() } };
});

import { ApiResponseError } from '@/lib/api/client';
import { forgetMarketplaceSettings, UNKNOWN_MARKETPLACE_SETTINGS } from '@/lib/marketplace/useMarketplaceSettings';
import MarketplaceListScreen from './MarketplaceListScreen';

const row = (id: number) => ({
  id, title: `Item ${id}`, price: 5, price_type: 'fixed', price_currency: 'GBP', is_saved: false, is_own: false, image: null, delivery_method: 'pickup',
});
const answer = (ids: number[], meta = {}) => ({ data: ids.map(row), meta: { cursor: null, has_more: false, ...meta } });
let items: jest.Mock;
let settings = {};
const last = () => items.mock.calls.at(-1)?.[0] as Record<string, string>;
const add = { label: 'Create listing', onPress: jest.fn() };
const empty = { title: 'Nothing here yet', subtitle: 'Be the first' };
const open = async (props: Partial<React.ComponentProps<typeof MarketplaceListScreen>> = {}) => {
  const ui = render(<MarketplaceListScreen title="Marketplace" add={add} empty={empty} {...props} />);
  await act(async () => undefined);
  return ui;
};
const press = async (ui: ReturnType<typeof render>, id: string) => { await act(async () => { fireEvent.press(ui.getByTestId(id)); }); };
const selected = (ui: ReturnType<typeof render>, id: string) => ui.getByTestId(id).props.accessibilityState.selected;
const pause = async (ms: number) => { await act(async () => { jest.advanceTimersByTime(ms); }); };

beforeAll(() => { i18n.addResourceBundle('en', 'marketplace', enMarketplace, true, true); });
beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  forgetMarketplaceSettings();
  settings = {};
  items = jest.fn().mockResolvedValue(answer([1, 2], { total_items: 2 }));
  mockGet.mockImplementation((url: string, query: Record<string, string>) => {
    if (url.endsWith('/settings')) return Promise.resolve({ data: { ...UNKNOWN_MARKETPLACE_SETTINGS, ...settings } });
    if (url.endsWith('/categories')) return Promise.resolve({ data: [{ id: 4, name: 'Tools', slug: 'tools', listing_count: 1 }] });
    return items(query);
  });
});
afterEach(() => { jest.useRealTimers(); });

it('shows items with featured ones first, and opens one', async () => {
  const ui = await open({ header: <Text>Doors</Text> });
  expect(last()).toMatchObject({ featured_first: '1' });
  expect(last().sort).toBeUndefined();
  expect(last().price_type).toBeUndefined();
  expect(ui.getByText('2 items')).toBeTruthy();
  expect(ui.getByText('Doors')).toBeTruthy();
  fireEvent.press(ui.getByText('Item 1'));
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-detail', params: { id: '1' } });
});

it('tells a screen reader which type is chosen, and asks for it', async () => {
  const ui = await open();
  expect(selected(ui, 'marketplace-type-all')).toBe(true);
  await press(ui, 'marketplace-type-sale');
  expect(selected(ui, 'marketplace-type-sale')).toBe(true);
  expect(selected(ui, 'marketplace-type-all')).toBe(false);
  expect(last()).toMatchObject({ price_type: 'fixed,negotiable,contact,auction' });
  expect(last().featured_first).toBeUndefined();
  // The + starts the form with the type on show.
  fireEvent.press(ui.getByLabelText('Create listing'));
  expect(add.onPress).toHaveBeenLastCalledWith('sale');
});

it('sends a typed price once, when typing stops, with a comma or a point', async () => {
  const ui = await open();
  await press(ui, 'marketplace-filters');
  const before = items.mock.calls.length;
  fireEvent.changeText(ui.getByTestId('marketplace-price-min'), '1');
  await pause(200);
  fireEvent.changeText(ui.getByTestId('marketplace-price-min'), '12,5');
  await pause(500);
  expect(items).toHaveBeenCalledTimes(before);
  await pause(200);
  expect(items).toHaveBeenCalledTimes(before + 1);
  expect(last().price_min).toBe('12.5');
  expect(ui.getByTestId('marketplace-price-min').props.value).toBe('12,5');
  expect(ui.getByText('Filters (1)')).toBeTruthy();

  // A range that cannot be is explained and not sent.
  fireEvent.changeText(ui.getByTestId('marketplace-price-max'), '3');
  await pause(700);
  expect(items).toHaveBeenCalledTimes(before + 1);
  expect(ui.getByText('Use numbers, with the lower price first.')).toBeTruthy();

  await press(ui, 'marketplace-filters-clear');
  await pause(700);
  expect(last().price_min).toBeUndefined();
  expect(ui.getByTestId('marketplace-price-min').props.value).toBe('');
  expect(ui.getByTestId('marketplace-price-max').props.value).toBe('');
});

it('marks each choice in the sheet as chosen and asks for them together', async () => {
  const ui = await open();
  await press(ui, 'marketplace-filters');
  await press(ui, 'marketplace-condition-new');
  await press(ui, 'marketplace-condition-good');
  await press(ui, 'marketplace-category-4');
  await press(ui, 'marketplace-price-type-negotiable');
  await press(ui, 'marketplace-delivery-pickup');
  await press(ui, 'marketplace-posted-7');
  await press(ui, 'marketplace-sort-price_asc');
  ['condition-new', 'condition-good', 'category-4', 'price-type-negotiable', 'delivery-pickup', 'posted-7', 'sort-price_asc', 'type-sale']
    .forEach((id) => expect(selected(ui, `marketplace-${id}`)).toBe(true));
  expect(last()).toMatchObject({
    condition: 'new,good', category_id: '4', price_type: 'negotiable', delivery_method: 'pickup', posted_within: '7', sort: 'price_asc',
  });
  // "For sale" is chosen on the page, so clearing the sheet leaves it.
  await press(ui, 'marketplace-filters-clear');
  expect(selected(ui, 'marketplace-type-sale')).toBe(true);
  expect(last()).toMatchObject({ price_type: 'fixed,negotiable,contact,auction' });
  expect(last().sort).toBeUndefined();
  expect(last().condition).toBeUndefined();
});

it('leaves the best match first for a word search, until the member chooses an order', async () => {
  const ui = await open({ initialQuery: 'drill' });
  expect(last()).toMatchObject({ q: 'drill' });
  expect(last().sort).toBeUndefined();
  await press(ui, 'marketplace-filters');
  await press(ui, 'marketplace-sort-newest');
  expect(last()).toMatchObject({ q: 'drill', sort: 'newest' });
});

it('offers only what the community has switched on', async () => {
  settings = { shipping: false, community_delivery: false, free_items: false };
  const ui = await open();
  expect(ui.queryByTestId('marketplace-type-free')).toBeNull();
  await press(ui, 'marketplace-filters');
  expect(ui.getByTestId('marketplace-delivery-pickup')).toBeTruthy();
  ['shipping', 'both', 'community_delivery'].forEach((id) => expect(ui.queryByTestId(`marketplace-delivery-${id}`)).toBeNull());
});

it('fixes the type of the free page, with categories where the types would be', async () => {
  const ui = await open({ type: 'free', title: 'Free items (Freecycle)' });
  expect(last()).toMatchObject({ price_type: 'free' });
  expect(ui.queryByTestId('marketplace-type-all')).toBeNull();
  await press(ui, 'marketplace-strip-category-4');
  expect(selected(ui, 'marketplace-strip-category-4')).toBe(true);
  expect(last()).toMatchObject({ price_type: 'free', category_id: '4' });
  await press(ui, 'marketplace-filters');
  expect(ui.queryByTestId('marketplace-price-min')).toBeNull();
});

it('says so when the community does not use free items', async () => {
  settings = { free_items: false };
  const ui = await open({ type: 'free' });
  expect(ui.getByText('This community does not use free items.')).toBeTruthy();
  expect(ui.queryByLabelText('Create listing')).toBeNull();
});

it('tells an empty search from an empty marketplace', async () => {
  items.mockResolvedValue(answer([]));
  const ui = await open();
  expect(ui.getByText('Nothing here yet')).toBeTruthy();
  fireEvent.changeText(ui.getByTestId('marketplace-search'), ' drill ');
  await pause(500);
  expect(last().q).toBe('drill');
  expect(ui.getByText('No items match')).toBeTruthy();
  items.mockResolvedValue(answer([1]));
  await act(async () => { fireEvent.press(ui.getByText('Clear filters')); });
  await pause(500);
  expect(last().q).toBeUndefined();
  expect(ui.getByText('Item 1')).toBeTruthy();
});

it('opens with the words and choices of a link', async () => {
  const header = jest.fn(() => null);
  await open({ initialQuery: 'drill', initialFilters: { categoryId: 4 }, header });
  expect(last()).toMatchObject({ q: 'drill', category_id: '4' });
  expect(header).toHaveBeenLastCalledWith(expect.objectContaining({ query: 'drill', isNarrowed: true }));
});

it('keeps the items and says so when a refresh fails', async () => {
  const ui = await open();
  items.mockRejectedValueOnce(new ApiResponseError(422, 'Not today'));
  await act(async () => { fireEvent(ui.UNSAFE_getByType(RefreshControl), 'refresh'); });
  expect(ui.getByText('Item 1')).toBeTruthy();
  const notice = ui.getByTestId('refresh-failed-notice');
  await act(async () => { fireEvent.press(within(notice).getByText('Retry')); });
  expect(ui.queryByTestId('refresh-failed-notice')).toBeNull();
});

it('puts a failed next page at the end of the list, with Retry', async () => {
  items.mockResolvedValueOnce(answer([1], { cursor: 'b', has_more: true }));
  const ui = await open();
  expect(ui.getByText('1+ items')).toBeTruthy();
  items.mockRejectedValueOnce(new ApiResponseError(422, 'Not today'));
  await act(async () => { fireEvent(ui.getByTestId('marketplace-items'), 'endReached'); });
  expect(ui.getByText('Not today')).toBeTruthy();
  const asked = items.mock.calls.length;
  await act(async () => { fireEvent(ui.getByTestId('marketplace-items'), 'endReached'); });
  expect(items).toHaveBeenCalledTimes(asked);
  items.mockResolvedValueOnce(answer([2]));
  await act(async () => { fireEvent.press(ui.getByText('Retry')); });
  await waitFor(() => expect(ui.getByText('Item 2')).toBeTruthy());
});

it('offers Retry when nothing could be loaded', async () => {
  items.mockRejectedValueOnce(new ApiResponseError(422, 'Not today'));
  const ui = await open();
  expect(ui.getByText('Not today')).toBeTruthy();
  await act(async () => { fireEvent.press(ui.getByText('Retry')); });
  expect(ui.getByText('Item 1')).toBeTruthy();
});
