// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The polls list: one tab and one category at a time, twenty per page.
 *
 * Every request carries the signal of the view it belongs to. Changing tab
 * cancels the previous view, and a cancelled request changes nothing, so a slow
 * answer for the old tab can neither appear under the new one nor clear its
 * loading state.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '@/contexts';
import { api } from '@/lib/api';
import { logError } from '@/lib/logger';
import type { Poll, PollTab } from './types';

const ITEMS_PER_PAGE = 20;

function listQuery(tab: PollTab, category: string | null, cursor?: string): string {
  const params = new URLSearchParams({ per_page: String(ITEMS_PER_PAGE) });
  if (cursor) params.set('cursor', cursor);
  if (tab === 'mine') {
    params.set('mine', '1');
    // Said outright: without it a closed poll disappeared from its creator's own list.
    params.set('status', 'all');
  } else {
    params.set('status', tab);
  }
  if (category) params.set('category', category);
  return `/v2/polls?${params}`;
}

export function usePollsList(tab: PollTab, category: string | null) {
  const { t } = useTranslation('polls');
  const toast = useToast();
  const latest = useRef({ t, toast });
  latest.current = { t, toast };

  const [polls, setPolls] = useState<Poll[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const shown = useRef({ polls, hasMore });
  shown.current = { polls, hasMore };
  const cursorRef = useRef<string | undefined>(undefined);
  const viewRef = useRef<AbortController | null>(null);

  const reload = useCallback(async () => {
    viewRef.current?.abort();
    const view = new AbortController();
    viewRef.current = view;
    cursorRef.current = undefined;
    setIsLoading(true);
    setIsLoadingMore(false);
    setHasError(false);

    try {
      const response = await api.get<Poll[]>(listQuery(tab, category), { signal: view.signal });
      if (view.signal.aborted) return;
      if (response.success && Array.isArray(response.data)) {
        setPolls(response.data);
        cursorRef.current = response.meta?.cursor ?? undefined;
        setHasMore(Boolean(response.meta?.has_more && response.meta?.cursor));
      } else {
        setHasError(true);
      }
    } catch (err) {
      if (view.signal.aborted) return;
      logError('Failed to load polls', err);
      setHasError(true);
    }
    setIsLoading(false);
  }, [tab, category]);

  useEffect(() => {
    void reload();
    return () => viewRef.current?.abort();
  }, [reload]);

  const loadMore = useCallback(async () => {
    const view = viewRef.current;
    if (!view || !cursorRef.current) return;
    setIsLoadingMore(true);

    try {
      const response = await api.get<Poll[]>(
        listQuery(tab, category, cursorRef.current),
        { signal: view.signal },
      );
      if (view.signal.aborted) return;
      if (response.success && Array.isArray(response.data)) {
        const next = response.data;
        setPolls((prev) => {
          const seen = new Set(prev.map((poll) => poll.id));
          return [...prev, ...next.filter((poll) => !seen.has(poll.id))];
        });
        cursorRef.current = response.meta?.cursor ?? undefined;
        setHasMore(Boolean(response.meta?.has_more && response.meta?.cursor));
      } else {
        latest.current.toast.error(latest.current.t('errors.load_more_failed'));
      }
    } catch (err) {
      if (view.signal.aborted) return;
      logError('Failed to load more polls', err);
      latest.current.toast.error(latest.current.t('errors.load_more_failed'));
    }
    setIsLoadingMore(false);
  }, [tab, category]);

  const replacePoll = useCallback((poll: Poll) => {
    setPolls((prev) => prev.map((existing) => (existing.id === poll.id ? poll : existing)));
  }, []);

  const removePoll = useCallback((pollId: number) => {
    const { polls: onScreen, hasMore: moreWaiting } = shown.current;
    setPolls((prev) => prev.filter((poll) => poll.id !== pollId));
    // An empty page with more behind it is not an empty list.
    if (moreWaiting && onScreen.every((poll) => poll.id === pollId)) void reload();
  }, [reload]);

  return { polls, isLoading, isLoadingMore, hasError, hasMore, reload, loadMore, replacePoll, removePoll };
}
