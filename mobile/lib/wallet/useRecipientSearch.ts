// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';

import { searchWalletUsers, type WalletUserSearchResult } from '@/lib/api/wallet';

const WAIT_MS = 350;
export const SHORTEST_SEARCH = 2;

export type RecipientSearch =
  | { status: 'idle' | 'searching'; users: WalletUserSearchResult[]; error: null }
  | { status: 'done'; users: WalletUserSearchResult[]; error: null }
  | { status: 'failed'; users: WalletUserSearchResult[]; error: unknown };

const IDLE: RecipientSearch = { status: 'idle', users: [], error: null };

/** Members who can be sent credits, found as the member types. An answer to an earlier search is dropped. */
export function useRecipientSearch() {
  const [query, setQueryText] = useState('');
  const [search, setSearch] = useState<RecipientSearch>(IDLE);
  const queryRef = useRef('');
  /** The search being waited for or already answered, so Search on the keyboard cannot ask it twice. */
  const askedRef = useRef<string | null>(null);
  const versionRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const run = useCallback(async (text: string) => {
    stopTimer();
    const version = ++versionRef.current;
    askedRef.current = text;
    setSearch({ status: 'searching', users: [], error: null });
    try {
      const response = await searchWalletUsers(text, 10);
      if (version === versionRef.current) setSearch({ status: 'done', users: response.data?.users ?? [], error: null });
    } catch (error) {
      if (version !== versionRef.current) return;
      askedRef.current = null;
      setSearch({ status: 'failed', users: [], error });
    }
  }, []);

  const setQuery = useCallback((value: string) => {
    const text = value.trim();
    const changed = text !== queryRef.current;
    queryRef.current = text;
    setQueryText(value);
    // A keyboard repeats the text when Search is pressed: the same words are not a new search.
    if (!changed) return;
    stopTimer();
    versionRef.current += 1;
    askedRef.current = null;
    if (text.length < SHORTEST_SEARCH) {
      setSearch(IDLE);
      return;
    }
    setSearch({ status: 'searching', users: [], error: null });
    timerRef.current = setTimeout(() => void run(text), WAIT_MS);
  }, [run]);

  /** The Search key and Try again: ask now, unless this very search is already on its way. */
  const searchNow = useCallback(() => {
    const text = queryRef.current;
    if (text.length < SHORTEST_SEARCH || askedRef.current === text) return;
    void run(text);
  }, [run]);

  useEffect(() => () => {
    versionRef.current += 1;
    stopTimer();
  }, []);

  return { query, setQuery, searchNow, search };
}
