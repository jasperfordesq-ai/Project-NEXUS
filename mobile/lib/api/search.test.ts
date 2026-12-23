// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/api/client', () => ({
  api: { get: jest.fn(), post: jest.fn(), delete: jest.fn(), patch: jest.fn() },
  ApiResponseError: class ApiResponseError extends Error {
    status!: number;
    constructor(status: number, message: string) { super(message); this.status = status; this.name = 'ApiResponseError'; }
  },
  registerUnauthorizedCallback: jest.fn(),
}));
jest.mock('@/lib/constants', () => ({
  API_V2: '/api/v2',
  API_BASE_URL: 'https://test.api',
  STORAGE_KEYS: { AUTH_TOKEN: 'auth_token', REFRESH_TOKEN: 'refresh_token', TENANT_SLUG: 'tenant_slug', USER_DATA: 'user_data' },
  TIMEOUTS: { API_REQUEST: 15_000 },
  DEFAULT_TENANT: 'test-tenant',
}));

import { api } from '@/lib/api/client';
import { deleteSavedSearch, getSavedSearches, runSavedSearch, saveSearch, search } from './search';
import type { SearchResponse } from './search';

const mockSearchResponse: SearchResponse = {
  data: [
    {
      id: 1,
      type: 'listing',
      title: 'Guitar Lessons',
      subtitle: 'Music tuition',
      avatar: null,
      url: '/listings/1',
    },
  ],
  meta: { total: 1, has_more: false, cursor: null },
};

describe('search', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('calls the correct endpoint with query and per_page', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockSearchResponse);
    const result = await search('guitar', null);
    expect(api.get).toHaveBeenCalledWith('/api/v2/search', { q: 'guitar', per_page: '20' });
    expect(result.data).toHaveLength(1);
    expect(result.meta.total).toBe(1);
  });

  it('includes cursor when provided', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockSearchResponse);
    await search('guitar', 'cursor-xyz');
    expect(api.get).toHaveBeenCalledWith('/api/v2/search', {
      q: 'guitar',
      per_page: '20',
      cursor: 'cursor-xyz',
    });
  });

  it('omits cursor when null', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockSearchResponse);
    await search('guitar', null);
    const call = (api.get as jest.Mock).mock.calls[0][1] as Record<string, string>;
    expect(call).not.toHaveProperty('cursor');
  });

  it('includes type filter when provided', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockSearchResponse);
    await search('meeting', null, 'event');
    expect(api.get).toHaveBeenCalledWith('/api/v2/search', {
      q: 'meeting',
      per_page: '20',
      type: 'events',
    });
  });

  it('omits type when not provided', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockSearchResponse);
    await search('meeting', null);
    const call = (api.get as jest.Mock).mock.calls[0][1] as Record<string, string>;
    expect(call).not.toHaveProperty('type');
  });

  it('includes cursor and type together', async () => {
    (api.get as jest.Mock).mockResolvedValue(mockSearchResponse);
    await search('alice', 'cursor-1', 'user');
    expect(api.get).toHaveBeenCalledWith('/api/v2/search', {
      q: 'alice',
      per_page: '20',
      cursor: 'cursor-1',
      type: 'users',
    });
  });
});

/** Trimmed copies of what GET /api/v2/search really returns (captured 23 Dec 2026). */
const serverItems = [
  { id: 532, type: 'listing', listing_type: 'offer', title: 'Shelf assembly', description: '<p>I can put up shelves</p>', category_name: 'Home and Garden', created_at: 1787490209 },
  { id: 990038, type: 'user', first_name: 'Jane', name: 'Jane', avatar_url: '/uploads/jane.jpg', bio: '<p>Hello &amp; welcome</p>', tagline: '<p>Hello &amp; welcome</p>' },
  { id: 166, type: 'event', title: 'Welcome Event', description: 'An event', location: 'Community Centre' },
  { id: 979, type: 'group', name: 'Gardeners', description: 'We garden' },
  { id: 4, type: 'podcast_show', podcast_kind: 'show', show_slug: 'e088-show', title: 'E088 Show', summary: null },
  { id: 5, type: 'podcast_episode', podcast_kind: 'episode', show_slug: 'time-stories', show_title: 'Time Stories', episode_slug: 'first-hour', title: 'First hour', summary: null },
];

describe('search against the real server contract', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('gives every row a title and a type the screen can draw', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: serverItems, meta: { base_url: 'x', pagination: { cursor: null, per_page: 20, has_more: false }, search: { query: 'a', total: 6, type: 'all' } } });
    const { data, meta } = await search('garden', null);
    expect(data.map((r) => [r.type, r.title, r.subtitle])).toEqual([
      ['listing', 'Shelf assembly', 'Home and Garden'],
      ['user', 'Jane', 'Hello & welcome'],
      ['event', 'Welcome Event', 'Community Centre'],
      ['group', 'Gardeners', 'We garden'],
      ['podcast_show', 'E088 Show', null],
      ['podcast_episode', 'First hour', 'Time Stories'],
    ]);
    expect(data[1].avatar).toBe('/uploads/jane.jpg');
    expect(data[5]).toMatchObject({ show_slug: 'time-stories', episode_slug: 'first-hour' });
    expect(meta).toEqual({ total: 6, has_more: false, cursor: null });
  });

  it('drops a kind of result this version of the app does not know', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [{ id: 1, type: 'hologram', title: 'Future' }, null, serverItems[0]], meta: {} });
    expect((await search('garden', null)).data.map((r) => r.type)).toEqual(['listing']);
  });

  it('reads the next page from meta.pagination', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [serverItems[0]], meta: { pagination: { cursor: 'bzoyMA==', has_more: true }, search: { total: 20 } } });
    expect((await search('garden', null, 'listing')).meta).toEqual({ total: 20, has_more: true, cursor: 'bzoyMA==' });
  });

  it.each([['user', 'users'], ['listing', 'listings'], ['event', 'events'], ['group', 'groups'], ['podcast', 'podcasts']] as const)(
    'asks for %s with the name the server accepts (%s)', async (filter, sent) => {
      (api.get as jest.Mock).mockResolvedValue({ data: [], meta: {} });
      await search('garden', null, filter);
      expect(api.get).toHaveBeenCalledWith('/api/v2/search', { q: 'garden', per_page: '20', type: sent });
    });

  it('searches stories through the blog endpoint, which /v2/search does not cover', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [{ id: 8, title: 'Our year', slug: 'our-year', excerpt: '<p>Good</p>' }], meta: { has_more: true, cursor: 'c2' } });
    const result = await search('year', 'c1', 'blog_post');
    expect(api.get).toHaveBeenCalledWith('/api/v2/blog', { cursor: 'c1', search: 'year' });
    expect(result.data[0]).toMatchObject({ id: 8, type: 'blog_post', title: 'Our year', subtitle: 'Good', url: '/blog/our-year' });
    expect(result.meta).toMatchObject({ has_more: true, cursor: 'c2' });
  });
});

describe('saved search API', () => {
  beforeEach(() => { jest.clearAllMocks(); });

  it('loads saved searches from the V2 endpoint', async () => {
    (api.get as jest.Mock).mockResolvedValue({ data: [] });
    await getSavedSearches();
    expect(api.get).toHaveBeenCalledWith('/api/v2/search/saved');
  });

  it('saves current search parameters with notifications disabled by default', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 1 } });
    await saveSearch({ name: 'Garden events', query_params: { q: 'garden', type: 'event' } });
    expect(api.post).toHaveBeenCalledWith('/api/v2/search/saved', {
      name: 'Garden events',
      query_params: { q: 'garden', type: 'event' },
      notify_on_new: false,
    });
  });

  it('deletes saved searches by id', async () => {
    (api.delete as jest.Mock).mockResolvedValue({ data: { deleted: true } });
    await deleteSavedSearch(7);
    expect(api.delete).toHaveBeenCalledWith('/api/v2/search/saved/7');
  });

  it('records saved search runs with result counts', async () => {
    (api.post as jest.Mock).mockResolvedValue({ data: { id: 7 } });
    await runSavedSearch(7, 3);
    expect(api.post).toHaveBeenCalledWith('/api/v2/search/saved/7/run', { result_count: 3 });
  });
});
