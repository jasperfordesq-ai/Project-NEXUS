// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { getFeedAuthor, type FeedItem } from '@/lib/api/feed';

/** At most one question to the server in this time, and only when the member comes back. */
export const NEW_POSTS_CHECK_MS = 2 * 60_000;

interface NewPostsNoticeOptions {
  enabled: boolean;
  items: readonly FeedItem[];
  isLoading: boolean;
  /** The last read failed, so the list on screen is still the older one. */
  failed: boolean;
  ownUserId: number | null;
  /** The newest few items for the view on screen, newest first. */
  fetchLatest: () => Promise<FeedItem[]>;
}

/**
 * "There are new posts", without moving the list under the reader's thumb.
 *
 * It asks only when the member returns to the app or to this screen (`check`), never on a
 * timer. The list itself is left alone: the screen offers a button and the member decides.
 */
export function useNewPostsNotice({ enabled, items, isLoading, failed, ownUserId, fetchLatest }: NewPostsNoticeOptions) {
  const [hasNewPosts, setHasNewPosts] = useState(false);
  // When the list on screen was asked for, and the same for a read still under way.
  const loadedAtRef = useRef(Date.now());
  const askedAtRef = useRef(loadedAtRef.current);
  const checkedAtRef = useRef(Date.now());
  // Counts loads, so an answer about an older list is dropped.
  const loadRef = useRef(0);
  const latest = useRef({ enabled, items, isLoading, failed, ownUserId, fetchLatest });
  latest.current = { enabled, items, isLoading, failed, ownUserId, fetchLatest };

  useEffect(() => {
    loadRef.current += 1;
    setHasNewPosts(false);
    if (isLoading) {
      askedAtRef.current = Date.now();
      return;
    }
    checkedAtRef.current = Date.now();
    if (!latest.current.failed) loadedAtRef.current = askedAtRef.current;
  }, [isLoading]);

  const check = useCallback(() => {
    const view = latest.current;
    if (!view.enabled || view.isLoading || view.items.length === 0) return;
    if (Date.now() - checkedAtRef.current < NEW_POSTS_CHECK_MS) return;
    checkedAtRef.current = Date.now();
    const load = loadRef.current;
    view.fetchLatest().then((newest) => {
      if (load !== loadRef.current) return;
      const shown = new Set(latest.current.items.map((item) => `${item.type}-${item.id}`));
      setHasNewPosts(newest.some((item) => (
        !shown.has(`${item.type}-${item.id}`)
        && getFeedAuthor(item, '').id !== view.ownUserId
        && new Date(item.created_at).getTime() > loadedAtRef.current
      )));
    }).catch(() => {
      // Only a convenience: the list on screen still works.
    });
  }, []);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') check();
    });
    return () => subscription.remove();
  }, [check]);

  return { hasNewPosts, check };
}
