// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useRef, useState } from 'react';

import { getWalletTransactions, type TransactionItem, type WalletTransactionType } from '@/lib/api/wallet';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';

const PAGE_SIZE = 20;

/** Each answer carries the filter it answers, so rows of one filter are never shown under another. */
type Page = { items: TransactionItem[]; cursor: string | null; hasMore: boolean; filter: WalletTransactionType };

const extractPage = (page: Page) => ({ items: page.items, cursor: page.cursor, hasMore: page.hasMore });
/** A cross-community transfer has its own numbering, so the number alone is not enough. */
const keyOf = (row: TransactionItem) => `${row.source ?? row.transaction_type}:${row.id}`;

/**
 * One filter's history, paged by the server.
 *
 * 🔴 The filters used to sort through the rows already on the phone, so a member whose last fifty
 * transactions were all outgoing saw an empty "Received" list.
 */
export function useWalletHistory(filter: WalletTransactionType) {
  const [failure, setFailure] = useState<{ filter: WalletTransactionType; page: 'first' | 'next' } | null>(null);
  const currentFilter = useRef(filter);
  currentFilter.current = filter;

  const fetchPage = useCallback(async (cursor: string | null): Promise<Page> => {
    try {
      const response = await getWalletTransactions(cursor ?? undefined, PAGE_SIZE, filter);
      // A payload that is present but is not a list must not reach the rows and take the wallet down.
      const items = Array.isArray(response.data) ? response.data : [];
      const next = response.meta?.cursor ?? null;
      return { items, cursor: next, hasMore: Boolean(response.meta?.has_more) && next !== null, filter };
    } catch (error) {
      if (currentFilter.current === filter) setFailure({ filter, page: cursor === null ? 'first' : 'next' });
      throw error;
    }
  }, [filter]);

  const list = usePaginatedApi<TransactionItem, Page>(fetchPage, extractPage, [filter], { getKey: keyOf });
  // The hook asks just after the screen has drawn the new filter: an answer to another one is still loading.
  const isAnswered = list.response?.filter === filter;
  const error = failure?.filter === filter ? list.error : null;

  return {
    items: isAnswered ? list.items : [],
    isLoading: list.isLoading || (!isAnswered && !error),
    isLoadingMore: list.isLoadingMore,
    hasMore: isAnswered && list.hasMore,
    error,
    nextPageFailed: Boolean(error) && failure?.page === 'next',
    loadMore: list.loadMore,
    refresh: list.refresh,
  };
}
