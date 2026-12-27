// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { router, type Href } from 'expo-router';

import type { MarketplaceCondition, MarketplaceDeliveryMethod } from '@/lib/api/marketplace';
import {
  filtersToQuery, withType, type MarketplaceFilters, type MarketplacePostedWithin, type MarketplaceSort, type MarketplaceTypeFilter,
} from '@/lib/marketplace/filters';

/** What a link, a saved search or another page put in the address. */
type RouteParams = { [name: string]: string | string[] | undefined };

const CONDITIONS: MarketplaceCondition[] = ['new', 'like_new', 'good', 'fair', 'poor'];
const DELIVERY: MarketplaceDeliveryMethod[] = ['pickup', 'shipping', 'both', 'community_delivery'];
const PRICED: MarketplaceTypeFilter[] = ['fixed', 'negotiable', 'contact'];
const ANY_SALE = ['sale', 'auction', ...PRICED];
const SORTS: MarketplaceSort[] = ['newest', 'price_asc', 'price_desc', 'popular'];

/** An address can carry the same name twice; the first one counts. */
export function firstParam(value: string | string[] | undefined): string {
  return ((Array.isArray(value) ? value[0] : value) ?? '').trim();
}

function pick<T extends string>(allowed: readonly T[], value: string): T | '' {
  return allowed.find((option) => option === value) ?? '';
}

function positive(value: string): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** Only what the page can show as chosen: a choice nobody can see could not be taken off again. */
function readType(value: string): MarketplaceTypeFilter {
  if (value === 'free' || value === 'lend') return value;
  return pick(PRICED, value) || (value !== '' && value.split(',').every((type) => ANY_SALE.includes(type)) ? 'sale' : '');
}

/** The words and choices of an address, for a page of items to start with. */
export function readMarketplaceParams(params: RouteParams): { query: string; filters: Partial<MarketplaceFilters> } {
  const query = firstParam(params.q);
  const sort = pick(SORTS, firstParam(params.sort));
  const posted = firstParam(params.posted_within);
  const filters = {
    categoryId: positive(firstParam(params.category_id) || firstParam(params.category)),
    priceMin: positive(firstParam(params.price_min)),
    priceMax: positive(firstParam(params.price_max)),
    conditions: firstParam(params.condition).split(',').map((value) => pick(CONDITIONS, value.trim())).filter((value) => value !== ''),
    delivery: pick(DELIVERY, firstParam(params.delivery_method)),
    // The website also has "3 days".
    postedWithin: pick<MarketplacePostedWithin>(['1', '7', '30'], posted === '3' ? '7' : posted),
    // Without words newest comes first anyway, so it is not a choice.
    sort: sort === 'newest' && query === '' ? '' as const : sort,
    type: '' as const,
  };
  return { query, filters: withType(filters, readType(firstParam(params.price_type))) };
}

/** The same the other way round: for opening another page, and for saving a search. */
export function marketplaceParams(query: string, filters: MarketplaceFilters): Record<string, string> {
  return Object.fromEntries(
    Object.entries({ q: query, ...filtersToQuery(filters) })
      .filter(([, value]) => value !== undefined && value !== null && value !== '')
      .map(([name, value]) => [name, String(value)]),
  );
}

/** The form for a new item, starting with the type the member was looking at. */
export function openNewMarketplaceItem(type: MarketplaceTypeFilter): void {
  const params: Record<string, string> = type === '' ? {} : { price_type: type === 'sale' ? 'fixed' : type };
  router.push({ pathname: '/(modals)/new-marketplace-listing', params } as unknown as Href);
}
