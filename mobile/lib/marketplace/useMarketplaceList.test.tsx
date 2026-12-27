// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, renderHook, waitFor } from '@testing-library/react-native';

let mockFocus: () => void | (() => void);
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return { useFocusEffect: (cb: () => void | (() => void)) => { useEffect(() => { mockFocus = cb; return cb(); }, [cb]); } };
});
const mockToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/lib/haptics', () => ({
  selectionAsync: jest.fn(), notificationAsync: jest.fn(), NotificationFeedbackType: { Error: 'error' },
}));
jest.mock('@/lib/api/marketplace', () => ({
  ...jest.requireActual('@/lib/api/marketplace'),
  saveMarketplaceListing: jest.fn(),
  unsaveMarketplaceListing: jest.fn(),
}));

import { ApiResponseError } from '@/lib/api/client';
import { saveMarketplaceListing, unsaveMarketplaceListing, type MarketplaceCollectionResponse, type MarketplaceListingItem } from '@/lib/api/marketplace';
import { markMarketplaceStale } from './marketplaceChanges';
import { useMarketplaceList } from './useMarketplaceList';

type Page = MarketplaceCollectionResponse<MarketplaceListingItem>;
const page = (ids: number[], meta: Page['meta'] = {}, extra: Partial<MarketplaceListingItem> = {}): Page => ({
  data: ids.map((id) => ({ id, title: `Item ${id}`, is_saved: false, ...extra }) as MarketplaceListingItem),
  meta: { cursor: null, has_more: false, ...meta },
});
// 422, not 500: the paging hook retries a server error by itself after two seconds.
const refused = () => new ApiResponseError(422, 'Not today');
function later<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const fetchPage = jest.fn<Promise<Page>, [string | null, string]>();
const start = (key = 'all') => renderHook(
  ({ listKey }: { listKey: string }) => useMarketplaceList(listKey, (cursor) => fetchPage(cursor, listKey)),
  { initialProps: { listKey: key } },
);
const ids = (ui: ReturnType<typeof start>) => ui.result.current.items.map((row) => row.id);

beforeEach(() => { jest.resetAllMocks(); });

it('drops the answer to an older choice, and shows none of its items under the new one', async () => {
  const old = later<Page>();
  fetchPage.mockReturnValueOnce(old.promise).mockResolvedValueOnce(page([2]));
  const ui = start('all');
  ui.rerender({ listKey: 'free' });
  await waitFor(() => expect(ids(ui)).toEqual([2]));
  await act(async () => old.resolve(page([1])));
  expect(ids(ui)).toEqual([2]);

  const next = later<Page>();
  fetchPage.mockReturnValueOnce(next.promise);
  ui.rerender({ listKey: 'lend' });
  expect(ids(ui)).toEqual([]);
  expect(ui.result.current.isLoading).toBe(true);
  await act(async () => next.resolve(page([3])));
});

it('adds a page without repeating an item, and does not ask for one during a refresh', async () => {
  fetchPage.mockResolvedValueOnce(page([1, 2], { cursor: 'b', has_more: true, total_items: 3 })).mockResolvedValueOnce(page([2, 3]));
  const ui = start();
  await waitFor(() => expect(ids(ui)).toEqual([1, 2]));
  await act(async () => ui.result.current.loadMore());
  expect(fetchPage).toHaveBeenLastCalledWith('b', 'all');
  expect(ids(ui)).toEqual([1, 2, 3]);
  // Counted by the first page only.
  expect(ui.result.current.total).toBe(3);

  fetchPage.mockReturnValueOnce(later<Page>().promise);
  act(() => ui.result.current.refresh());
  expect(ui.result.current.isRefreshing).toBe(true);
  act(() => ui.result.current.loadMore());
  expect(fetchPage).toHaveBeenCalledTimes(3);
});

it('says that the next page failed and asks again only when told to', async () => {
  fetchPage.mockResolvedValueOnce(page([1], { cursor: 'b', has_more: true })).mockRejectedValueOnce(refused());
  const ui = start();
  await waitFor(() => expect(ids(ui)).toEqual([1]));
  await act(async () => ui.result.current.loadMore());
  expect(ui.result.current).toMatchObject({ moreError: 'Not today', error: null });
  await act(async () => ui.result.current.loadMore());
  expect(fetchPage).toHaveBeenCalledTimes(2);

  fetchPage.mockResolvedValueOnce(page([2]));
  await act(async () => ui.result.current.retryMore());
  expect(ids(ui)).toEqual([1, 2]);
  expect(ui.result.current.moreError).toBeNull();
});

it('says that a refresh failed while the older items stay, and can still go on', async () => {
  fetchPage.mockResolvedValueOnce(page([1], { cursor: 'b', has_more: true })).mockRejectedValueOnce(refused()).mockResolvedValueOnce(page([2]));
  const ui = start();
  await waitFor(() => expect(ids(ui)).toEqual([1]));
  await act(async () => ui.result.current.refresh());
  expect(ui.result.current).toMatchObject({ error: 'Not today', moreError: null, isRefreshing: false });
  expect(ids(ui)).toEqual([1]);
  await act(async () => ui.result.current.loadMore());
  expect(ids(ui)).toEqual([1, 2]);
});

it('never puts a failure of one choice under another', async () => {
  fetchPage.mockRejectedValueOnce(refused()).mockReturnValueOnce(later<Page>().promise);
  const ui = start('all');
  await waitFor(() => expect(ui.result.current.error).toBe('Not today'));
  ui.rerender({ listKey: 'free' });
  expect(ui.result.current).toMatchObject({ error: null, isLoading: true });
});

it('goes past a page whose items were all hidden', async () => {
  fetchPage.mockResolvedValueOnce(page([], { cursor: 'b', has_more: true })).mockResolvedValueOnce(page([], { cursor: 'c', has_more: true })).mockResolvedValueOnce(page([9]));
  const ui = start();
  await waitFor(() => expect(ids(ui)).toEqual([9]));
  expect(fetchPage).toHaveBeenCalledTimes(3);
});

it('loads again on return only when something changed, without a spinner', async () => {
  fetchPage.mockResolvedValue(page([1]));
  const ui = start();
  await waitFor(() => expect(ids(ui)).toEqual([1]));
  act(() => { mockFocus(); });
  expect(fetchPage).toHaveBeenCalledTimes(1);

  const quiet = later<Page>();
  fetchPage.mockReturnValueOnce(quiet.promise);
  markMarketplaceStale();
  act(() => { mockFocus(); });
  expect(fetchPage).toHaveBeenCalledTimes(2);
  expect(ui.result.current.isRefreshing).toBe(false);
  expect(ids(ui)).toEqual([1]);
  await act(async () => quiet.resolve(page([2, 1])));
  expect(ids(ui)).toEqual([2, 1]);
});

describe('saving', () => {
  const load = async (saved = false) => {
    fetchPage.mockResolvedValueOnce(page([1], {}, { is_saved: saved }));
    const ui = start();
    await waitFor(() => expect(ids(ui)).toEqual([1]));
    return ui;
  };
  const isSaved = (ui: ReturnType<typeof start>) => ui.result.current.items[0].is_saved;

  it('sends one request for a double tap', async () => {
    const ui = await load();
    const sent = later<void>();
    jest.mocked(saveMarketplaceListing).mockReturnValueOnce(sent.promise);
    const row = ui.result.current.items[0];
    act(() => { void ui.result.current.toggleSave(row); });
    act(() => { void ui.result.current.toggleSave(ui.result.current.items[0]); });
    expect(isSaved(ui)).toBe(true);
    expect(ui.result.current.isSaving(1)).toBe(true);
    await act(async () => sent.resolve());
    expect(saveMarketplaceListing).toHaveBeenCalledTimes(1);
    expect(unsaveMarketplaceListing).not.toHaveBeenCalled();
    expect(ui.result.current.isSaving(1)).toBe(false);
    expect(isSaved(ui)).toBe(true);
  });

  it('puts the bookmark back and says why when the server refuses', async () => {
    const ui = await load(true);
    jest.mocked(unsaveMarketplaceListing).mockRejectedValueOnce(refused());
    await act(async () => ui.result.current.toggleSave(ui.result.current.items[0]));
    expect(isSaved(ui)).toBe(true);
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Not today', variant: 'danger' }));
  });

  it('keeps a save that an older page answer does not know about', async () => {
    const ui = await load();
    const older = later<Page>();
    fetchPage.mockReturnValueOnce(older.promise);
    act(() => ui.result.current.refresh());
    jest.mocked(saveMarketplaceListing).mockResolvedValueOnce(undefined);
    await act(async () => ui.result.current.toggleSave(ui.result.current.items[0]));
    await act(async () => older.resolve(page([1])));
    expect(isSaved(ui)).toBe(true);

    // A page asked for afterwards is the server's own word.
    fetchPage.mockResolvedValueOnce(page([1]));
    await act(async () => ui.result.current.refresh());
    expect(isSaved(ui)).toBe(false);
  });
});
