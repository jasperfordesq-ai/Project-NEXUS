// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';

import { getConversations, threadCursorFor, type Conversation, type ConversationListResponse } from '@/lib/api/messages';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { mergeConversationPage, newestLastId, oldestLastId } from '@/lib/messages/conversationList';

/** A page of conversations, marked with the tab and search it answers. */
type ConversationPageAnswer = ConversationListResponse & { listKey: string };

function extractPage(response: ConversationPageAnswer) {
  return {
    items: response.data,
    cursor: response.meta.cursor ?? null,
    hasMore: response.meta.has_more,
  };
}

/** The Inbox, the Archived list, or a search of either. */
export function useConversationList({ archived = false, q = '', enabled = true }: {
  archived?: boolean;
  q?: string;
  enabled?: boolean;
} = {}) {
  const listKey = `${archived ? 'archived' : 'inbox'}|${q}`;
  // Which request failed, and for which list: an error must not show under a choice made since.
  const [failure, setFailure] = useState<{ listKey: string; page: 'first' | 'next' } | null>(null);
  const [syncFailedKey, setSyncFailedKey] = useState<string | null>(null);
  // The newest last message in any first page the server has sent: everything up to it is loaded or on a later page.
  const newestAnsweredRef = useRef(-Infinity);

  const fetchPage = useCallback(async (cursor: string | null): Promise<ConversationPageAnswer> => {
    try {
      const answer = await getConversations(cursor, { archived, q });
      if (cursor === null) newestAnsweredRef.current = newestLastId(answer.data);
      return { ...answer, listKey };
    } catch (err) {
      setFailure({ listKey, page: cursor === null ? 'first' : 'next' });
      throw err;
    }
  }, [archived, listKey, q]);

  const page = usePaginatedApi<Conversation, ConversationPageAnswer>(fetchPage, extractPage, [listKey], { enabled });
  const { refresh: reload, loadMore, mutateItems } = page;

  const latestRef = useRef({ listKey, page });
  latestRef.current = { listKey, page };
  // One number for every catch-up: an answer overtaken by a later question is out of date.
  const syncTurnRef = useRef(0);
  // The conversation to look for, kept until an answer has settled it, and whether it was in the list.
  const wantedRef = useRef<{ listKey: string; row: Conversation; wasListed: boolean } | null>(null);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => { isMountedRef.current = false; };
  }, []);

  /** Start again from the first page: for a pull to refresh, or a retry. */
  const refresh = useCallback(() => {
    setSyncFailedKey(null);
    wantedRef.current = null;
    reload();
  }, [reload]);

  /**
   * Catch up with the server without losing the loaded pages or the reader's place. `around` is
   * a conversation known to have changed: when it is further down than the first page, or was
   * listed and has left it, the pages it can be on are read again too.
   */
  const sync = useCallback(async (around?: Conversation) => {
    if (!enabled) return;
    const before = latestRef.current.page;
    if (before.isLoading || (before.error && before.items.length === 0)) {
      refresh();
      return;
    }

    const turn = ++syncTurnRef.current;
    if (around) {
      const listed = before.items.find((row) => row.id === around.id);
      wantedRef.current = { listKey, row: listed ?? around, wasListed: Boolean(listed) };
    } else if (wantedRef.current?.listKey !== listKey) {
      wantedRef.current = null;
    }
    const isCurrent = () => isMountedRef.current && latestRef.current.listKey === listKey && syncTurnRef.current === turn;
    try {
      const first = await getConversations(null, { archived, q });
      if (!isCurrent()) return;
      // More new conversations than one page holds: some would be missing in between, so start again.
      if (first.meta.has_more && oldestLastId(first.data) > newestAnsweredRef.current) {
        refresh();
        return;
      }
      newestAnsweredRef.current = Math.max(newestAnsweredRef.current, newestLastId(first.data));
      mutateItems((loaded) => mergeConversationPage(loaded, before.items, { data: first.data, hasMore: first.meta.has_more }));

      const wanted = wantedRef.current;
      const wantedId = wanted?.row.last_message?.id;
      if (wanted && wantedId != null && first.meta.has_more && !first.data.some((row) => row.id === wanted.row.id)) {
        const endOfFirst = oldestLastId(first.data);
        const loadedDownTo = before.hasMore ? oldestLastId(before.items) : -Infinity;
        // It was on this page and is not any more. Its last message was removed, so it now stands
        // further down; or it has gone. Below everything loaded, scrolling down will bring it.
        let hasLeftRows = wantedId >= endOfFirst;
        let from = hasLeftRows ? endOfFirst : wantedId + 1;
        while (from > loadedDownTo && (wanted.wasListed || !hasLeftRows)) {
          const cursorId = from;
          const asked = latestRef.current.page.items.filter((row) => !hasLeftRows || row.id !== wanted.row.id);
          const next = await getConversations(threadCursorFor(cursorId), { archived, q });
          if (!isCurrent()) return;
          mutateItems((loaded) => mergeConversationPage(loaded, asked, { data: next.data, hasMore: next.meta.has_more, before: cursorId }));
          if (!next.meta.has_more || next.data.length === 0 || next.data.some((row) => row.id === wanted.row.id)) break;
          hasLeftRows = true;
          from = Math.min(oldestLastId(next.data), cursorId - 1);
        }
      }
      wantedRef.current = null;
      setSyncFailedKey(null);
    } catch {
      // The loaded rows stay; the screen says they may be out of date.
      if (isCurrent()) setSyncFailedKey(listKey);
    }
  }, [archived, enabled, listKey, mutateItems, q, refresh]);

  return {
    ...page,
    refresh,
    /** Ask again for what failed: a failed next page must not throw away the loaded ones. */
    retry: failure?.listKey === listKey && failure.page === 'next' ? loadMore : refresh,
    sync,
    /** The first page could not be read again: the rows shown may be old. A failed next page is not that. */
    isOutOfDate: syncFailedKey === listKey
      || (page.error !== null && failure?.listKey === listKey && failure.page === 'first'),
    /** False while the rows still belong to the previous search or tab. */
    isAnswered: page.response?.listKey === listKey,
    /** True when it is this search or tab that could not be loaded, not the one before it. */
    hasFailed: page.error !== null && failure?.listKey === listKey,
  };
}
