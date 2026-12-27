// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { router } from 'expo-router';

import { NO_FILTERS } from '@/lib/marketplace/filters';
import { firstParam, marketplaceParams, openNewMarketplaceItem, readMarketplaceParams } from './marketplaceParams';

jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const read = (params: Record<string, string | string[]>) => {
  const { query, filters } = readMarketplaceParams(params);
  return { query, filters: { ...NO_FILTERS, ...filters } };
};

it('gives back what it was given, words and choices alike', () => {
  const filters = {
    ...NO_FILTERS, type: 'sale' as const, categoryId: 4, priceMin: 5, priceMax: 12.5, conditions: ['new' as const, 'good' as const],
    delivery: 'pickup' as const, postedWithin: '7' as const, sort: 'price_asc' as const,
  };
  expect(read(marketplaceParams('bike', filters))).toEqual({ query: 'bike', filters });
  expect(marketplaceParams('', NO_FILTERS)).toEqual({});
});

it('leaves out what the page could not show as chosen', () => {
  expect(read({ price_type: 'nonsense', condition: 'new,broken', delivery_method: 'drone', sort: 'random', category_id: '-1', price_min: 'abc' }).filters)
    .toEqual({ ...NO_FILTERS, conditions: ['new'] });
});

it('reads links from the website', () => {
  expect(read({ category: '4', price_type: 'auction', posted_within: '3' }).filters).toMatchObject({ categoryId: 4, type: 'sale', postedWithin: '7' });
  // The website always sends an order; without words it is the usual one, not a choice.
  expect(read({ sort: 'newest' }).filters.sort).toBe('');
  expect(read({ sort: 'newest', q: 'bike' }).filters.sort).toBe('newest');
  expect(firstParam(['drill', 'saw'])).toBe('drill');
  expect(firstParam(undefined)).toBe('');
});

it('drops a price range for things that have no price', () => {
  expect(read({ price_type: 'free', price_min: '5', price_max: '9', sort: 'price_asc' }).filters).toEqual({ ...NO_FILTERS, type: 'free' });
});

it('starts a new item with the type on show', () => {
  const pathname = '/(modals)/new-marketplace-listing';
  openNewMarketplaceItem('');
  expect(router.push).toHaveBeenLastCalledWith({ pathname, params: {} });
  openNewMarketplaceItem('sale');
  expect(router.push).toHaveBeenLastCalledWith({ pathname, params: { price_type: 'fixed' } });
  openNewMarketplaceItem('lend');
  expect(router.push).toHaveBeenLastCalledWith({ pathname, params: { price_type: 'lend' } });
});
