// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { getBlogPosts } from '@/lib/api/blog';
import { API_V2 } from '@/lib/constants';
import { SERVER_SEARCH_TYPES, type SearchFilterType, type SearchResultType } from '@/lib/searchTypes';
import { toPlainText } from '@/lib/utils/plainText';

export interface SearchResult {
  id: number;
  type: SearchResultType;
  title: string;
  subtitle: string | null;
  avatar: string | null;
  url: string | null;
  /** Podcast results only: podcast pages are addressed by slug, not by id. */
  show_slug?: string;
  episode_slug?: string;
}

export interface SearchResponse {
  data: SearchResult[];
  meta: {
    total: number;
    has_more: boolean;
    cursor: string | null;
  };
}

export interface SavedSearch {
  id: number;
  name: string;
  query_params: Record<string, string>;
  notify_on_new: boolean;
  last_run_at: string | null;
  last_result_count: number | null;
  created_at: string;
}

type RawSearchItem = Record<string, unknown>;

interface RawSearchResponse {
  data?: unknown;
  meta?: {
    pagination?: { cursor?: string | null; has_more?: boolean };
    search?: { total?: number };
  };
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? toPlainText(value) || null : null;
}

function imagePath(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

/**
 * Turns one server item into a row the screen can draw. Each kind names its fields
 * differently: people and groups have `name`, not `title`.
 *
 * Returns null for a kind this version does not know. The server gained podcasts after this
 * screen was written, and the unknown kind crashed the whole app (NEXUS-MOBILE-B).
 */
function toSearchResult(raw: unknown): SearchResult | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const item = raw as RawSearchItem;
  const id = Number(item.id);
  if (!Number.isFinite(id)) return null;
  const base = { id, avatar: null, url: null };

  switch (item.type) {
    case 'user':
      return { ...base, type: 'user', title: text(item.name) ?? '', subtitle: text(item.tagline), avatar: imagePath(item.avatar_url) ?? imagePath(item.avatar) };
    case 'listing':
      return { ...base, type: 'listing', title: text(item.title) ?? '', subtitle: text(item.category_name) ?? text(item.description) };
    case 'event':
      return { ...base, type: 'event', title: text(item.title) ?? '', subtitle: text(item.location) ?? text(item.description) };
    case 'group':
      return { ...base, type: 'group', title: text(item.name) ?? '', subtitle: text(item.description) };
    case 'podcast_show':
    case 'podcast_episode': {
      const isEpisode = item.type === 'podcast_episode';
      if (typeof item.show_slug !== 'string' || (isEpisode && typeof item.episode_slug !== 'string')) return null;
      return {
        ...base,
        type: item.type,
        title: text(item.title) ?? '',
        subtitle: (isEpisode ? text(item.show_title) : null) ?? text(item.summary),
        show_slug: item.show_slug,
        ...(isEpisode ? { episode_slug: item.episode_slug as string } : {}),
      };
    }
    default:
      return null;
  }
}

/** Stories are not part of /v2/search, so their tab uses the blog's own search. */
async function searchStories(query: string, cursor: string | null): Promise<SearchResponse> {
  const response = await getBlogPosts(cursor, query);
  const posts = Array.isArray(response?.data) ? response.data : [];
  return {
    data: posts.map((post) => ({
      id: post.id,
      type: 'blog_post',
      title: text(post.title) ?? '',
      subtitle: text(post.excerpt),
      avatar: null,
      url: `/blog/${post.slug}`,
    })),
    meta: { total: posts.length, has_more: response?.meta?.has_more ?? false, cursor: response?.meta?.cursor ?? null },
  };
}

/**
 * GET /api/v2/search
 * Full-text search across users, listings, events, groups and podcasts, with optional type
 * filtering. A one-type search can be paged; "all" returns the top results of each type.
 */
export async function search(
  query: string,
  cursor: string | null,
  type?: SearchFilterType,
): Promise<SearchResponse> {
  if (type === 'blog_post') return searchStories(query, cursor);

  const response = await api.get<RawSearchResponse>(`${API_V2}/search`, {
    q: query,
    per_page: '20',
    ...(cursor ? { cursor } : {}),
    ...(type ? { type: SERVER_SEARCH_TYPES[type] } : {}),
  });
  const data = (Array.isArray(response?.data) ? response.data : [])
    .map(toSearchResult)
    .filter((item): item is SearchResult => item !== null);
  const pagination = response?.meta?.pagination;
  // The server ignores the cursor for podcasts and would send the first page again for ever.
  const canPage = type !== 'podcast';
  return {
    data,
    meta: {
      total: response?.meta?.search?.total ?? data.length,
      has_more: canPage && (pagination?.has_more ?? false),
      cursor: canPage ? pagination?.cursor ?? null : null,
    },
  };
}

export function getSavedSearches(): Promise<{ data: SavedSearch[] }> {
  return api.get<{ data: SavedSearch[] }>(`${API_V2}/search/saved`);
}

export function saveSearch(payload: {
  name: string;
  query_params: Record<string, string>;
  notify_on_new?: boolean;
}): Promise<{ data: SavedSearch }> {
  return api.post<{ data: SavedSearch }>(`${API_V2}/search/saved`, {
    notify_on_new: false,
    ...payload,
  });
}

export function deleteSavedSearch(id: number): Promise<{ data: { deleted: boolean } }> {
  return api.delete<{ data: { deleted: boolean } }>(`${API_V2}/search/saved/${id}`);
}

export function runSavedSearch(id: number, resultCount?: number): Promise<{ data: Pick<SavedSearch, 'id' | 'query_params' | 'last_run_at' | 'last_result_count'> }> {
  return api.post<{ data: Pick<SavedSearch, 'id' | 'query_params' | 'last_run_at' | 'last_result_count'> }>(
    `${API_V2}/search/saved/${id}/run`,
    typeof resultCount === 'number' ? { result_count: resultCount } : {},
  );
}
