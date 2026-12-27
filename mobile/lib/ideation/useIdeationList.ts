// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';

import { usePaginatedApi, type PaginatedApiState } from '@/lib/hooks/usePaginatedApi';
import type { CursorPage } from '@/lib/api/ideation';

type KeyedPage<T> = CursorPage<T> & { listKey: string };

/**
 * A list that loads as it is scrolled and whose choices (search, sort, stage) can change.
 *
 * `usePaginatedApi` asks just AFTER the page has drawn the new choice, so rows, or an error, that
 * belong to another choice count as "still loading" here. And it says whether it was the first
 * page or the next one that failed, because the two are said in different places.
 */
export function useIdeationList<T extends { id: number }>(
  listKey: string,
  fetchPage: (cursor: string | null) => Promise<CursorPage<T>>,
  enabled = true,
): Pick<PaginatedApiState<T, KeyedPage<T>>, 'isLoadingMore' | 'hasMore' | 'loadMore' | 'refresh' | 'mutateItems' | 'errorStatus'> & {
  items: T[];
  isLoading: boolean;
  firstPageError: string | null;
  nextPageError: string | null;
} {
  const [failure, setFailure] = useState<{ listKey: string; page: 'first' | 'next' } | null>(null);
  const currentKey = useRef(listKey);
  useEffect(() => { currentKey.current = listKey; }, [listKey]);
  const fetchRef = useRef(fetchPage);
  fetchRef.current = fetchPage;

  const load = useCallback(async (cursor: string | null): Promise<KeyedPage<T>> => {
    try {
      return { ...(await fetchRef.current(cursor)), listKey };
    } catch (error) {
      if (currentKey.current === listKey) setFailure({ listKey, page: cursor === null ? 'first' : 'next' });
      throw error;
    }
  }, [listKey]);
  const extract = useCallback((page: KeyedPage<T>) => page, []);

  const { items, response, error, isLoading, ...rest } = usePaginatedApi<T, KeyedPage<T>>(load, extract, [listKey], { enabled });
  const isAnswered = response?.listKey === listKey;
  const shownError = failure?.listKey === listKey ? error : null;

  return {
    ...rest,
    items: isAnswered ? items : [],
    isLoading: enabled && (isLoading || (!isAnswered && !shownError)),
    firstPageError: failure?.page === 'first' ? shownError : null,
    nextPageError: failure?.page === 'next' ? shownError : null,
  };
}
