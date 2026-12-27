// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { act, fireEvent, render } from '@testing-library/react-native';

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
import MarketplaceFreeRoute from './marketplace-free';

const row = (id: number, more = {}) => ({
  id, title: `Item ${id}`, price: 5, price_type: 'fixed', price_currency: 'GBP', is_saved: false, is_own: false, image: null, delivery_method: 'pickup', ...more,
});
const answer = (rows: unknown[], meta = {}) => ({ data: rows, meta: { cursor: null, has_more: false, ...meta } });
let items: jest.Mock;
let categories: jest.Mock;
let settings = {};
const last = () => items.mock.calls.at(-1)?.[0] as Record<string, string>;
const open = async () => {
  const ui = render(<MarketplaceFreeRoute />);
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

it('shows only its own type, with search and categories and no banner', async () => {
  mockParams = { q: 'pots', category_id: '4' };
  const ui = await open();
  expect(last()).toMatchObject({ price_type: 'free', q: 'pots', category_id: '4' });
  expect(ui.getAllByText('Free items (Freecycle)')).toHaveLength(1);
  expect(ui.getByTestId('marketplace-strip-category-4').props.accessibilityState.selected).toBe(true);
  fireEvent.changeText(ui.getByTestId('marketplace-search'), 'vase');
  await pause(500);
  expect(last()).toMatchObject({ price_type: 'free', q: 'vase', category_id: '4' });
  fireEvent.press(ui.getByText('Item 1'));
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/(modals)/marketplace-detail', params: { id: '1' } });
});

it('has one button that starts a new item of this type, and again where there is nothing yet', async () => {
  const ui = await open();
  fireEvent.press(ui.getByLabelText('Give something away'));
  const form = { pathname: '/(modals)/new-marketplace-listing', params: { price_type: 'free' } };
  expect(mockPush).toHaveBeenLastCalledWith(form);
  ui.unmount();

  items.mockResolvedValue(answer([]));
  const none = await open();
  expect(none.getByText('No free items yet')).toBeTruthy();
  mockPush.mockClear();
  fireEvent.press(none.getByText('Give something away'));
  expect(mockPush).toHaveBeenLastCalledWith(form);
});

it('leads to the other page without piling the two up', async () => {
  const ui = await open();
  await press(ui, 'marketplace-free-to-borrow');
  expect(mockReplace).toHaveBeenCalledWith('/(modals)/marketplace-borrow');
  expect(mockPush).not.toHaveBeenCalled();
});

it('offers Retry, and not an empty page, when the items cannot be loaded', async () => {
  items.mockRejectedValueOnce(new ApiResponseError(422, 'Not today'));
  const ui = await open();
  expect(ui.getByText('Not today')).toBeTruthy();
  expect(ui.queryByText('No free items yet')).toBeNull();
  await act(async () => { fireEvent.press(ui.getByText('Retry')); });
  expect(ui.getByText('Item 1')).toBeTruthy();
});

it('says that the community does not use free items, and offers none', async () => {
  settings = { free_items: false };
  const ui = await open();
  expect(ui.getByText('This community does not use free items.')).toBeTruthy();
  expect(ui.queryByLabelText('Give something away')).toBeNull();
});
