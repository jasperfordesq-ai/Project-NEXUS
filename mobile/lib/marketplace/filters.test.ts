// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { countFilters, filtersToQuery, NO_FILTERS, withType } from './filters';

it('asks for everything that is neither free nor lent as "for sale"', () => {
  expect(filtersToQuery({ ...NO_FILTERS, type: 'sale' }).price_type).toBe('fixed,negotiable,contact,auction');
  expect(filtersToQuery({ ...NO_FILTERS, type: 'negotiable' }).price_type).toBe('negotiable');
  expect(filtersToQuery({ ...NO_FILTERS, conditions: ['new', 'good'], priceMin: 12.5 })).toMatchObject({ condition: 'new,good', price_min: 12.5, sort: undefined });
});

it('lets go of prices when the member turns to items without one', () => {
  const chosen = { ...NO_FILTERS, type: 'sale' as const, priceMin: 5, priceMax: 20, sort: 'price_asc' as const, categoryId: 4 };
  expect(withType(chosen, 'free')).toEqual({ ...NO_FILTERS, type: 'free', categoryId: 4 });
  expect(withType(chosen, 'negotiable')).toEqual({ ...chosen, type: 'negotiable' });
});

it('counts what is behind the Filters button, not the type shown on the page', () => {
  expect(countFilters({ ...NO_FILTERS, type: 'free' })).toBe(0);
  expect(countFilters({ ...NO_FILTERS, type: 'sale' })).toBe(0);
  expect(countFilters({ ...NO_FILTERS, type: 'fixed', priceMin: 1, priceMax: 2, conditions: ['new', 'good'], sort: 'popular' })).toBe(4);
});
