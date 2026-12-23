// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Kinds of result the search screen can draw. */
export type SearchResultType =
  | 'user' | 'listing' | 'event' | 'group' | 'blog_post' | 'podcast_show' | 'podcast_episode';

/** The search screen's tabs, besides "All". */
export type SearchFilterType = 'user' | 'listing' | 'event' | 'group' | 'blog_post' | 'podcast';

/**
 * What `GET /v2/search?type=` accepts. The server answers 400 to anything else, so the
 * singular names the app sent until 23 Dec 2026 made every tab fail. Stories have no
 * entry: that endpoint does not search them (see `search()` in lib/api/search.ts).
 */
export const SERVER_SEARCH_TYPES: Record<Exclude<SearchFilterType, 'blog_post'>, string> = {
  user: 'users',
  listing: 'listings',
  event: 'events',
  group: 'groups',
  podcast: 'podcasts',
};

/** The name stored in a saved search, which the website reads too. */
export function savedSearchType(filter: SearchFilterType): string {
  return filter === 'blog_post' ? filter : SERVER_SEARCH_TYPES[filter];
}

/** Reads a type from a link or saved search: the server's plural or the app's older singular. */
export function parseSearchFilterType(value: unknown): SearchFilterType | null {
  if (value === 'blog_post') return value;
  for (const [filter, serverType] of Object.entries(SERVER_SEARCH_TYPES)) {
    if (value === filter || value === serverType) return filter as SearchFilterType;
  }
  return null;
}
