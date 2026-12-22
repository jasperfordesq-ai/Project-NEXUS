// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The offers and requests page's address <-> filters, and the list it keeps
 * while a member looks at one offer, so Back returns to the same place.
 */

import type { ProximityFilterParams } from '@/components/proximity/ProximityFilter';
import type { Listing } from '@/types/api';

export type ListingType = 'all' | 'offer' | 'request';
export type ViewMode = 'grid' | 'list' | 'map';
export type SortMode = 'recommended' | 'newest';

export interface ListingFilterValues {
  q: string;
  type: ListingType;
  category: string;
  hours: string;
  service: string;
  posted: string;
  sort: SortMode;
  proximity: ProximityFilterParams | null;
}

export type ListingsAddress = ListingFilterValues & { view: ViewMode };

const oneOf = <T extends string>(value: string | null, allowed: readonly T[], fallback: T): T =>
  allowed.includes(value as T) ? (value as T) : fallback;

function proximityFrom(params: URLSearchParams): ProximityFilterParams | null {
  const rawLat = params.get('near_lat');
  const rawLng = params.get('near_lng');
  if (params.get('near_me') !== '1' || rawLat === null || rawLng === null) return null;
  const near_lat = Number(rawLat);
  const near_lng = Number(rawLng);
  return Number.isFinite(near_lat) && Number.isFinite(near_lng)
    ? { near_lat, near_lng, radius_km: Number(params.get('radius_km')) || 2 }
    : null;
}

export function readListingsAddress(params: URLSearchParams, canUseMap: boolean): ListingsAddress {
  const view = oneOf<ViewMode>(params.get('view'), ['grid', 'list', 'map'], 'grid');
  return {
    q: params.get('q') || '',
    type: oneOf<ListingType>(params.get('type'), ['all', 'offer', 'request'], 'all'),
    category: params.get('category') || '',
    hours: oneOf(params.get('hours'), ['any', 'quick', 'short', 'half_day', 'full_day'], 'any'),
    service: oneOf(params.get('service'), ['any', 'remote', 'in_person'], 'any'),
    posted: oneOf(params.get('posted'), ['any', '1', '7', '30'], 'any'),
    sort: oneOf<SortMode>(params.get('sort'), ['recommended', 'newest'], 'recommended'),
    proximity: proximityFrom(params),
    view: view === 'map' && !canUseMap ? 'grid' : view,
  };
}

export function writeListingsAddress(a: ListingsAddress): URLSearchParams {
  const params = new URLSearchParams();
  if (a.q) params.set('q', a.q);
  if (a.type !== 'all') params.set('type', a.type);
  if (a.category) params.set('category', a.category);
  if (a.hours !== 'any') params.set('hours', a.hours);
  if (a.service !== 'any') params.set('service', a.service);
  if (a.posted !== 'any') params.set('posted', a.posted);
  if (a.proximity) {
    params.set('near_me', '1');
    params.set('near_lat', String(a.proximity.near_lat));
    params.set('near_lng', String(a.proximity.near_lng));
    params.set('radius_km', String(a.proximity.radius_km));
  }
  if (a.sort !== 'recommended') params.set('sort', a.sort);
  if (a.view !== 'grid') params.set('view', a.view);
  return params;
}

export interface ListingsSnapshot {
  listings: Listing[];
  cursor: string | null;
  hasMore: boolean;
  totalItems: number | null;
}

const KEEP_MS = 10 * 60 * 1000;

// Only the last list, only in memory, and only for the same member,
// community and filters (all three are in the key).
let kept: { key: string; at: number; snapshot: ListingsSnapshot } | null = null;

export function keepListings(key: string, snapshot: ListingsSnapshot): void {
  kept = { key, at: Date.now(), snapshot };
}

export function forgetListings(): void {
  kept = null;
}

export function keptListings(key: string): ListingsSnapshot | null {
  return kept && kept.key === key && Date.now() - kept.at < KEEP_MS ? kept.snapshot : null;
}
