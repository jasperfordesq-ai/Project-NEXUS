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
import MarketplaceSavedRoute from './marketplace-saved';

const row = (id: number, more = {}) => ({
  id, title: `Item ${id}`, price: 5, price_type: 'fixed', price_currency: 'GBP', is_saved: false, is_own: false, image: null, delivery_method: 'pickup', ...more,
});
const answer = (rows: unknown[], meta = {}) => ({ data: rows, meta: { cursor: null, has_more: false, ...meta } });
let items: jest.Mock;
let categories: jest.Mock;
let settings = {};
const last = () => items.mock.calls.at(-1)?.[0] as Record<string, string>;
const open = async () => {
  const ui = render(<MarketplaceSavedRoute />);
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

it('lists the saved items, gone ones included, a page at a time', async () => {
  items.mockResolvedValueOnce(answer([row(1, { is_saved: true }), row(2, { is_saved: true, is_available: false })], { cursor: 'b', has_more: true }));
  const ui = await open();
  expect(items).toHaveBeenLastCalledWith(expect.objectContaining({ include_unavailable: '1' }), expect.stringMatching(/\/listings\/saved$/));
  expect(ui.getByText('Item 1')).toBeTruthy();
  expect(ui.getByText(/No longer available/)).toBeTruthy();
  items.mockResolvedValueOnce(answer([row(3, { is_saved: true })]));
  await act(async () => { fireEvent(ui.getByTestId('marketplace-saved-items'), 'endReached'); });
  expect(last().cursor).toBe('b');
  expect(ui.getByText('Item 3')).toBeTruthy();
});

it('leaves an item in place when its bookmark is taken off, so it can be put back', async () => {
  items.mockResolvedValue(answer([row(1, { is_saved: true })]));
  const ui = await open();
  await press(ui, 'marketplace-save-1');
  expect(ui.getByTestId('marketplace-save-1').props.accessibilityState.selected).toBe(false);
  expect(ui.getByText('Item 1')).toBeTruthy();
});

it('leads to collections and saved searches', async () => {
  const ui = await open();
  await press(ui, 'marketplace-saved-collections');
  expect(mockPush).toHaveBeenLastCalledWith('/(modals)/marketplace-collections');
  await press(ui, 'marketplace-saved-searches');
  expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/(modals)/marketplace-collections', params: { tab: 'saved' } });
});

it('says how to save an item when there is none, and a failure is not "nothing saved"', async () => {
  items.mockRejectedValueOnce(new ApiResponseError(422, 'Not today'));
  const ui = await open();
  expect(ui.getByText('Not today')).toBeTruthy();
  expect(ui.queryByText('Nothing saved yet')).toBeNull();
  items.mockResolvedValue(answer([]));
  await act(async () => { fireEvent.press(ui.getByText('Retry')); });
  expect(ui.getByText('Nothing saved yet')).toBeTruthy();
  fireEvent.press(ui.getByText('Browse the marketplace'));
  expect(mockReplace).toHaveBeenCalledWith('/(modals)/marketplace');
});

/** Finding L4: the page of an item that has gone answers "not here" to everybody but its owner. */
it('opens what can be opened, and not an item that has gone', async () => {
  items.mockResolvedValue(answer([row(1), row(2, { is_available: false }), row(3, { is_available: false, is_own: true })]));
  const ui = await open();
  await press(ui, 'marketplace-item-2');
  expect(mockPush).not.toHaveBeenCalled();
  await press(ui, 'marketplace-item-1');
  await press(ui, 'marketplace-item-3');
  expect(mockPush.mock.calls.map(([to]) => to.params.id)).toEqual(['1', '3']);
});
