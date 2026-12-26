// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { API_V2 } from '@/lib/constants';
import type { Exchange } from '@/lib/api/exchanges';
import type { VerificationBadge } from '@/lib/api/verification';

export interface Member {
  id: number;
  /** May be empty string — use first_name + last_name as fallback */
  name: string;
  first_name: string;
  /**
   * 🔴 NOT sent by `GET /v2/users/{id}` — measured 2026-08-24. That is deliberate: another
   * member sees `name` and `first_name`, and surnames are withheld. Declaring it required
   * promised a value that is always `undefined`.
   */
  last_name?: string;
  /** List endpoint returns `avatar`; single-user endpoint returns `avatar_url` */
  avatar?: string | null;
  avatar_alt?: string | null;
  avatar_url?: string | null;
  tagline: string | null;
  location: string | null;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
  /** NOT sent by `GET /v2/users/{id}` — measured 2026-08-24. */
  is_verified?: boolean;
  rating: number | null;
  total_hours_given: number;
  total_hours_received: number;
  /** Kilometres, only from the nearby list. Measured to a position rounded to about 1 km. */
  distance?: number | null;
  /** Sent with both lists since December 2026; absent from an older server. */
  verification_badges?: VerificationBadge[];
}

export interface MemberListResponse {
  data: Member[];
  meta: {
    /** Null when the server did not count: an older one does not count nearby members. */
    total_items: number | null;
    per_page: number;
    offset: number;
    has_more: boolean;
  };
}

export interface MemberReview {
  id: number | string;
  reviewer?: {
    id?: number | string | null;
    first_name?: string;
    last_name?: string;
    name?: string;
    avatar?: string | null;
    avatar_url?: string | null;
  } | null;
  rating: number;
  comment?: string | null;
  listing_id?: number | null;
  listing_title?: string | null;
  created_at: string;
  partner?: {
    id?: number | string;
    name: string;
    slug?: string | null;
  } | null;
  verified?: boolean;
}

/** Orders the directory offers. Left out, the server uses the community's own default. */
export type MemberSort = 'name' | 'joined' | 'hours_given' | 'rating';

/** GET /api/v2/users — paginated member directory for the current tenant */
export function getMembers(
  offset = 0,
  search?: string,
  sort?: MemberSort,
): Promise<MemberListResponse> {
  const params: Record<string, string> = { offset: String(offset) };
  if (search) params.q = search;
  if (sort) {
    params.sort = sort;
    // The server sorts upwards unless told otherwise: oldest, idlest and unrated first.
    if (sort !== 'name') params.order = 'desc';
  }
  return api.get<MemberListResponse>(`${API_V2}/users`, params);
}

/** GET /api/v2/members/nearby — members within `radiusKm` of a point, nearest first */
export async function getNearbyMembers(
  { latitude, longitude, radiusKm, offset = 0, search }: {
    latitude: number;
    longitude: number;
    radiusKm: number;
    offset?: number;
    search?: string;
  },
): Promise<MemberListResponse> {
  const params: Record<string, string> = {
    lat: String(latitude),
    lon: String(longitude),
    radius_km: String(radiusKm),
    limit: '50',
    offset: String(offset),
  };
  if (search) params.q = search;
  const response = await api.get<MemberListResponse>(`${API_V2}/members/nearby`, params);
  // This endpoint does not repeat the offset, and paging needs it to ask for the next page.
  return { ...response, meta: { ...response.meta, offset } };
}

/** GET /api/v2/users/:id */
export function getMember(id: number): Promise<{ data: Member }> {
  return api.get<{ data: Member }>(`${API_V2}/users/${id}`);
}

/** Where the next page of a list starts. */
export interface PageMeta {
  cursor?: string | null;
  next_cursor?: string | null;
  has_more?: boolean;
}

/** GET /api/v2/users/:id/listings */
export function getMemberListings(id: number, limit = 6, cursor?: string | null): Promise<{ data: Exchange[]; meta?: PageMeta }> {
  return api.get<{ data: Exchange[]; meta?: PageMeta }>(`${API_V2}/users/${id}/listings`, { limit: String(limit), ...(cursor ? { cursor } : {}) });
}

/** GET /api/v2/reviews/user/:id */
export function getMemberReviews(id: number, perPage = 6, cursor?: string | null): Promise<{ data: MemberReview[]; meta?: PageMeta }> {
  return api.get<{ data: MemberReview[]; meta?: PageMeta }>(`${API_V2}/reviews/user/${id}`, { per_page: String(perPage), ...(cursor ? { cursor } : {}) });
}
