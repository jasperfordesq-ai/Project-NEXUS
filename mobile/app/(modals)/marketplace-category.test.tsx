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
import MarketplaceCategoryRoute from './marketplace-category';

const row = (id: number, more = {}) => ({
  id, title: `Item ${id}`, price: 5, price_type: 'fixed', price_currency: 'GBP', is_saved: false, is_own: false, image: null, delivery_method: 'pickup', ...more,
});
const answer = (rows: unknown[], meta = {}) => ({ data: rows, meta: { cursor: null, has_more: false, ...meta } });
let items: jest.Mock;
let categories: jest.Mock;
let settings = {};
const last = () => items.mock.calls.at(-1)?.[0] as Record<string, string>;
const open = async () => {
  const ui = render(<MarketplaceCategoryRoute />);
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

it('opens on the category it was given, with its name as a heading', async () => {
  mockParams = { id: '12', name: 'Garden' };
  const ui = await open();
  expect(last()).toMatchObject({ category_id: '12' });
  expect(ui.getByRole('header', { name: 'Garden' })).toBeTruthy();
});

it('finds the category of a shared link by its slug', async () => {
  mockParams = { slug: 'tools', q: 'drill' };
  const ui = await open();
  expect(last()).toMatchObject({ category_id: '4', q: 'drill' });
  expect(ui.getByRole('header', { name: 'Tools' })).toBeTruthy();
});

it('names the category chosen under Filters, not the one it was opened on', async () => {
  categories.mockResolvedValue({ data: [{ id: 4, name: 'Tools', slug: 'tools' }, { id: 5, name: 'Books', slug: 'books' }] });
  mockParams = { slug: 'tools' };
  const ui = await open();
  await press(ui, 'marketplace-filters');
  await press(ui, 'marketplace-category-5');
  expect(last()).toMatchObject({ category_id: '5' });
  expect(ui.getByRole('header', { name: 'Books' })).toBeTruthy();
  expect(ui.queryByRole('header', { name: 'Tools' })).toBeNull();
});

it('says that a link could not be read, with Retry and Back, instead of "not found"', async () => {
  mockParams = { slug: 'tools' };
  categories.mockRejectedValueOnce(new ApiResponseError(500, 'SQLSTATE diagnostic'));
  const ui = await open();
  expect(ui.queryByText('Category not found')).toBeNull();
  expect(ui.queryByText('SQLSTATE diagnostic')).toBeNull();
  expect(ui.getByText('Back')).toBeTruthy();
  expect(items).not.toHaveBeenCalled();
  await act(async () => { fireEvent.press(ui.getByText('Retry')); });
  expect(last()).toMatchObject({ category_id: '4' });
});

it('keeps Back on screen while a link is looked up', async () => {
  mockParams = { slug: 'tools' };
  categories.mockReturnValue(new Promise(() => undefined));
  const ui = await open();
  expect(ui.getByText('Back')).toBeTruthy();
  expect(ui.queryByText('Category not found')).toBeNull();
});

it('says "not found" once the server has answered without it, and leads to the marketplace', async () => {
  mockParams = { slug: 'old-name' };
  const ui = await open();
  expect(ui.getByText('Category not found')).toBeTruthy();
  fireEvent.press(ui.getByText('Browse the marketplace'));
  expect(mockReplace).toHaveBeenCalledWith('/(modals)/marketplace');
});

it('sends several conditions together', async () => {
  mockParams = { id: '12' };
  const ui = await open();
  await press(ui, 'marketplace-filters');
  await press(ui, 'marketplace-condition-new');
  await press(ui, 'marketplace-condition-good');
  expect(last()).toMatchObject({ category_id: '12', condition: 'new,good' });
});
