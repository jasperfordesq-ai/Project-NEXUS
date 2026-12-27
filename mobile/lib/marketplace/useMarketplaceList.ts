// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { describeApiError } from '@/lib/api/describeApiError';
import {
  marketplaceHasMore,
  marketplaceNextCursor,
  type MarketplaceCollectionResponse,
  type MarketplaceListingItem,
} from '@/lib/api/marketplace';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { marketplaceVersion, onItemSaved, savedClock, savedSince } from '@/lib/marketplace/marketplaceChanges';
import { useMarketplaceSave, type MarketplaceSave } from '@/components/marketplace/useMarketplaceSave';

type Page = MarketplaceCollectionResponse<MarketplaceListingItem>;
/** A page marked with the choices it answers. */
type AnsweredPage = Page & { listKey: string; total: number | null };

/** Away longer than this, a member is shown what is new rather than where they were. */
const FRESH_FOR_MS = 10 * 60_000;

export interface MarketplaceList extends MarketplaceSave {
  items: MarketplaceListingItem[];
  /** How many there are in all, when known. */
  total: number | null;
  /** Nothing to show yet for these choices. */
  isLoading: boolean;
  /** The member pulled the list down (not a quiet refresh). */
  isRefreshing: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  /** The first page failed. With items on screen they are older ones: say so above them. */
  error: string | null;
  /** The server's answer to the request that failed: some are a refusal, which no retry changes. */
  errorStatus: number | null;
  /** The next page failed. Nothing more is asked for until `retryMore`. */
  moreError: string | null;
  refresh: () => void;
  /** For the end of the list. */
  loadMore: () => void;
  retryMore: () => void;
}

function readPage(page: AnsweredPage) {
  return { items: page.data ?? [], cursor: marketplaceNextCursor(page), hasMore: marketplaceHasMore(page) };
}

/**
 * One list of marketplace items: any address that answers in pages.
 *
 * @param listKey   Everything the answer depends on (words, choices, member). A new key empties
 *                  the list and starts again; an answer to an older one is dropped.
 * @param fetchPage Asks for one page. It may be a new function on every draw.
 */
export function useMarketplaceList(
  listKey: string,
  fetchPage: (cursor: string | null) => Promise<Page>,
  options: { enabled?: boolean } = {},
): MarketplaceList {
  const { t, i18n } = useTranslation(['marketplace', 'common']);
  const enabled = options.enabled ?? true;
  // The server names categories in the member's language.
  const key = `${i18n?.language ?? ''}|${listKey}`;
  const currentKey = useRef(key);
  currentKey.current = key;
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  const totalRef = useRef<{ key: string; total: number | null }>({ key, total: null });
  const [failure, setFailure] = useState<{ key: string; page: 'first' | 'next'; message: string } | null>(null);
  // The member asked for the current load, rather than the list itself.
  const [wasPulled, setWasPulled] = useState(false);

  const fetchAnswered = useCallback(async (cursor: string | null): Promise<AnsweredPage> => {
    const askedAt = savedClock();
    try {
      const page = await fetchRef.current(cursor);
      // Only the first page is counted by the server.
      if (typeof page.meta?.total_items === 'number') totalRef.current = { key, total: page.meta.total_items };
      else if (cursor === null) totalRef.current = { key, total: null };
      const data = (page.data ?? []).map((item) => {
        const saved = savedSince(item.id, askedAt);
        return saved === undefined ? item : { ...item, is_saved: saved };
      });
      return { ...page, data, listKey: key, total: totalRef.current.key === key ? totalRef.current.total : null };
    } catch (err) {
      if (currentKey.current === key) {
        setFailure({ key, page: cursor === null ? 'first' : 'next', message: describeApiError(err, t('list.loadFailed')) });
      }
      throw err;
    }
  }, [key, t]);

  const list = usePaginatedApi<MarketplaceListingItem, AnsweredPage>(fetchAnswered, readPage, [key], { enabled });
  const { mutateItems, refresh: reload, loadMore } = list;
  // The hook starts the new request just AFTER the screen has drawn the new choice, so an answer
  // to another choice, or its error, counts as still loading.
  const isAnswered = list.response?.listKey === key;
  const items = isAnswered ? list.items : [];
  const message = list.error && failure?.key === key ? failure : null;
  const isEmptyPage = isAnswered && items.length === 0 && list.hasMore;
  const isLoading = enabled && !message && items.length === 0 && (list.isLoading || !isAnswered || isEmptyPage);

  // The server can hide every item of a page and still have more after it.
  useEffect(() => {
    if (isEmptyPage && !message && !list.isLoadingMore) loadMore();
  }, [isEmptyPage, list.isLoadingMore, loadMore, message]);

  const refresh = useCallback(() => {
    setWasPulled(true);
    reload();
  }, [reload]);

  /*
    Coming back from an item keeps the member's place. The list loads again, quietly, only when
    an item was made, changed or taken, or after a long time away.
  */
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  const seenVersion = useRef(marketplaceVersion());
  const leftAt = useRef<number | null>(null);
  useFocusEffect(useCallback(() => {
    const wasAwayLong = leftAt.current !== null && Date.now() - leftAt.current > FRESH_FOR_MS;
    if (seenVersion.current !== marketplaceVersion() || wasAwayLong) {
      seenVersion.current = marketplaceVersion();
      setWasPulled(false);
      reloadRef.current();
    }
    return () => { leftAt.current = Date.now(); };
  }, []));

  useEffect(() => onItemSaved((id, saved) => {
    mutateItems((rows) => rows.map((row) => (row.id === id ? { ...row, is_saved: saved } : row)));
  }), [mutateItems]);

  const moreError = message?.page === 'next' ? message.message : null;
  return {
    items,
    total: isAnswered ? list.response?.total ?? null : null,
    isLoading,
    isRefreshing: wasPulled && list.isLoading && items.length > 0,
    isLoadingMore: list.isLoadingMore,
    hasMore: isAnswered && list.hasMore,
    error: message?.page === 'first' ? message.message : null,
    errorStatus: message ? list.errorStatus : null,
    moreError,
    refresh,
    // 🔴 After a failure only Retry asks again. A FlatList calls this each time its footer
    // changes height, so the message itself would set off the next request.
    loadMore: () => { if (!moreError) loadMore(); },
    retryMore: loadMore,
    ...useMarketplaceSave(),
  };
}
