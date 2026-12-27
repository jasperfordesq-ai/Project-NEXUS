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
import { forgetMarketplaceSettings, UNKNOWN_MARKETPLACE_SETTINGS } from '@/lib/marketplace/useMarketplaceSettings';
import MarketplaceSearchRoute from './marketplace-search';

const row = (id: number, more = {}) => ({
  id, title: `Item ${id}`, price: 5, price_type: 'fixed', price_currency: 'GBP', is_saved: false, is_own: false, image: null, delivery_method: 'pickup', ...more,
});
const answer = (rows: unknown[], meta = {}) => ({ data: rows, meta: { cursor: null, has_more: false, ...meta } });
let items: jest.Mock;
let categories: jest.Mock;
let settings = {};
const last = () => items.mock.calls.at(-1)?.[0] as Record<string, string>;
const open = async () => {
  const ui = render(<MarketplaceSearchRoute />);
  await act(async () => undefined);
  return ui;
};
const press = async (ui: ReturnType<typeof render>, id: string) => { await act(async () => { fireEvent.press(ui.getByTestId(id)); }); };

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

it('has its results under the search box, not under the filters', async () => {
  const ui = await open();
  expect(ui.getByPlaceholderText('Search by title or keyword')).toBeTruthy();
  expect(ui.getByText('Item 1')).toBeTruthy();
  expect(ui.queryByTestId('marketplace-condition-new')).toBeNull();
  await press(ui, 'marketplace-filters');
  expect(ui.getByTestId('marketplace-condition-new')).toBeTruthy();
});

it('opens with everything the marketplace page or a saved search passes on', async () => {
  mockParams = {
    q: 'bike', category_id: '4', price_min: '5', price_max: '50', price_type: 'fixed,negotiable,contact,auction',
    condition: 'new,good', delivery_method: 'pickup', posted_within: '7', sort: 'price_asc',
  };
  await open();
  expect(last()).toMatchObject(mockParams);
});

it('saves the words and the choices under a name', async () => {
  mockPost.mockResolvedValue({ data: { id: 1 } });
  mockParams = { q: 'bike', category_id: '4', price_type: 'free' };
  const ui = await open();
  await press(ui, 'marketplace-save-search');
  expect(ui.getByTestId('marketplace-save-search-name').props.value).toBe('bike');
  fireEvent.changeText(ui.getByTestId('marketplace-save-search-name'), ' Bikes ');
  await press(ui, 'marketplace-save-search-confirm');
  expect(mockPost).toHaveBeenCalledTimes(1);
  expect(mockPost).toHaveBeenCalledWith(expect.stringMatching(/\/marketplace\/saved-searches$/), {
    name: 'Bikes', search_query: 'bike', filters: { category_id: '4', price_type: 'free' },
  });
  expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ title: 'Search saved', variant: 'success' }));
  expect(ui.queryByTestId('marketplace-save-search-name')).toBeNull();
});

it('keeps the name and says why when a search cannot be saved', async () => {
  mockPost.mockRejectedValue(new ApiResponseError(422, 'Too many saved searches'));
  mockParams = { q: 'bike' };
  const ui = await open();
  await press(ui, 'marketplace-save-search');
  await press(ui, 'marketplace-save-search-confirm');
  expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ description: 'Too many saved searches', variant: 'danger' }));
  expect(ui.getByTestId('marketplace-save-search-name').props.value).toBe('bike');
});

it('offers to save only when something is typed or chosen, and never without a name', async () => {
  const ui = await open();
  expect(ui.queryByTestId('marketplace-save-search')).toBeNull();
  await press(ui, 'marketplace-type-free');
  await press(ui, 'marketplace-save-search');
  await press(ui, 'marketplace-save-search-confirm');
  expect(mockPost).not.toHaveBeenCalled();
});
