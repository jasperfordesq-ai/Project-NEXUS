// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { MarketplaceCondition, MarketplaceDeliveryMethod, MarketplaceListingFilters, MarketplacePriceType } from '@/lib/api/marketplace';

/** `sale` is everything that is neither given away nor lent. */
export type MarketplaceTypeFilter = '' | 'sale' | MarketplacePriceType;
/** Not chosen (''): best match first when words are searched for, otherwise newest first. */
export type MarketplaceSort = '' | NonNullable<MarketplaceListingFilters['sort']>;
export type MarketplacePostedWithin = '' | '1' | '7' | '30';

/** What the member has chosen, apart from the words they typed. */
export interface MarketplaceFilters {
  type: MarketplaceTypeFilter;
  categoryId: number | null;
  priceMin: number | null;
  priceMax: number | null;
  conditions: MarketplaceCondition[];
  delivery: MarketplaceDeliveryMethod | '';
  postedWithin: MarketplacePostedWithin;
  sort: MarketplaceSort;
}

export const NO_FILTERS: MarketplaceFilters = {
  type: '',
  categoryId: null,
  priceMin: null,
  priceMax: null,
  conditions: [],
  delivery: '',
  postedWithin: '',
  sort: '',
};

const SALE_TYPES: MarketplacePriceType[] = ['fixed', 'negotiable', 'contact', 'auction'];

/** Free and lent items have no price, so a price range or order would only empty the list. */
export function hasPrices(type: MarketplaceTypeFilter): boolean {
  return type !== 'free' && type !== 'lend';
}

/** Choose a type, letting go of price choices the new type cannot use. */
export function withType(filters: MarketplaceFilters, type: MarketplaceTypeFilter): MarketplaceFilters {
  if (hasPrices(type)) return { ...filters, type };
  const isPriceSort = filters.sort === 'price_asc' || filters.sort === 'price_desc';
  return { ...filters, type, priceMin: null, priceMax: null, sort: isPriceSort ? '' : filters.sort };
}

/** How many choices are made behind the Filters button. All, Free, Borrow and For sale are not. */
export function countFilters(filters: MarketplaceFilters): number {
  return [
    SALE_TYPES.includes(filters.type as MarketplacePriceType),
    filters.categoryId !== null,
    filters.priceMin !== null || filters.priceMax !== null,
    filters.conditions.length > 0,
    filters.delivery !== '',
    filters.postedWithin !== '',
    filters.sort !== '',
  ].filter(Boolean).length;
}

/** The choices as the server wants them, for the list and for saving a search. */
export function filtersToQuery(filters: MarketplaceFilters): MarketplaceListingFilters {
  return {
    price_type: filters.type === 'sale' ? SALE_TYPES.join(',') : filters.type,
    category_id: filters.categoryId ?? undefined,
    price_min: filters.priceMin ?? undefined,
    price_max: filters.priceMax ?? undefined,
    condition: filters.conditions.join(','),
    delivery_method: filters.delivery,
    posted_within: filters.postedWithin,
    sort: filters.sort || undefined,
  };
}
