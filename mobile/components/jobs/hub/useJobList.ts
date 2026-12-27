// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { describeApiError } from '@/lib/api/describeApiError';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { useRefreshOnReturn } from '@/lib/marketplace/useRefreshOnReturn';

export interface JobListPage<T> {
  data: T[];
  meta?: { has_more?: boolean; cursor?: string | null; total?: number };
}

export interface JobList<T> {
  items: T[];
  /** How many there are in all, when the server said. */
  total: number | null;
  /** Nothing to show yet. */
  isLoading: boolean;
  /** The member pulled the list down (not a quiet refresh). */
  isRefreshing: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  /** The first page failed. With rows on screen they are older ones: say so above them. */
  error: string | null;
  /** The next page failed. Nothing more is asked for until `retryMore`. */
  moreError: string | null;
  /** For a pull and for Retry. */
  refresh: () => void;
  /** Brings the rows up to date without a sign of it. */
  reload: () => void;
  loadMore: () => void;
  retryMore: () => void;
  mutateItems: (updater: (items: T[]) => T[]) => void;
}

function readPage<T>(page: JobListPage<T>) {
  return { items: page.data ?? [], cursor: page.meta?.cursor ?? null, hasMore: page.meta?.has_more ?? false };
}

/**
 * One list of the Jobs page.
 *
 * It asks again, quietly, each time the member comes back to it: from another page, or from
 * another tab. The rows stay on screen meanwhile, and as many of them as the member had loaded.
 *
 * @param isShown The tab of this list is the one on screen.
 * @param key     What the answer depends on. A new key empties the list and starts again.
 */
export function useJobList<T extends { id: number }>(
  isShown: boolean,
  key: string,
  fetchPage: (cursor: string | null) => Promise<JobListPage<T>>,
): JobList<T> {
  const { t } = useTranslation('common');
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;
  /** How far down the list the member was, for a quiet refresh. */
  const keepRows = useRef({ key, count: 0 });
  const [failure, setFailure] = useState<{ page: 'first' | 'next'; message: string } | null>(null);
  // The member asked for the current load, rather than the page itself.
  const [wasPulled, setWasPulled] = useState(false);

  const fetchAll = useCallback(async (cursor: string | null) => {
    try {
      const wanted = cursor === null && keepRows.current.key === key ? keepRows.current.count : 0;
      let page = await fetchRef.current(cursor);
      // A refresh begins at the first page: go on to where the member was.
      while (page.data.length < wanted && page.meta?.has_more && page.meta.cursor) {
        const next = await fetchRef.current(page.meta.cursor);
        page = { data: [...page.data, ...next.data], meta: { ...page.meta, ...next.meta, cursor: next.meta?.cursor ?? null } };
      }
      setFailure(null);
      return page;
    } catch (err) {
      setFailure({ page: cursor === null ? 'first' : 'next', message: describeApiError(err, t('errors.generic')) });
      throw err;
    }
  }, [key, t]);

  const list = usePaginatedApi<T, JobListPage<T>>(fetchAll, readPage, [key]);
  const { refresh: startAgain, loadMore } = list;
  const count = list.items.length;

  const reload = useCallback(() => {
    keepRows.current = { key, count };
    setWasPulled(false);
    startAgain();
  }, [key, count, startAgain]);
  const refresh = useCallback(() => {
    keepRows.current = { key, count: 0 };
    setWasPulled(true);
    startAgain();
  }, [key, startAgain]);

  useRefreshOnReturn(() => { if (isShown) reload(); });
  const wasShown = useRef(isShown);
  useEffect(() => {
    if (isShown && !wasShown.current) reload();
    wasShown.current = isShown;
  }, [isShown, reload]);

  const failed = list.error ? failure : null;
  const moreError = failed?.page === 'next' ? failed.message : null;
  return {
    items: list.items,
    total: list.response?.meta?.total ?? null,
    isLoading: list.isLoading && list.items.length === 0,
    isRefreshing: wasPulled && list.isLoading && list.items.length > 0,
    isLoadingMore: list.isLoadingMore,
    hasMore: list.hasMore,
    error: failed?.page === 'first' ? failed.message : null,
    moreError,
    refresh,
    reload,
    // After a failure only Retry asks again: the message changes the height of the list, which
    // a FlatList takes for its end being reached. A tab out of sight has no height at all.
    loadMore: () => { if (isShown && !moreError) loadMore(); },
    retryMore: loadMore,
    mutateItems: list.mutateItems,
  };
}
