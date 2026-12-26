// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useMemo, useRef, useState } from 'react';

import type { ProfilePart } from '@/lib/profile/memberProfile';

interface Page<T> {
  data?: T[] | null;
  meta?: { cursor?: string | null; next_cursor?: string | null; has_more?: boolean } | null;
}

/**
 * A short list that opens out: a few rows, then the rest of the first page, then more pages.
 * They stay open when the profile underneath is fetched again, unless its first page now
 * holds other rows: the later pages then no longer follow on from it, and would leave a gap.
 */
export function usePagedItems<T extends { id: number | string }>(
  first: ProfilePart<T>,
  shownAtFirst: number,
  loadPage: ((cursor: string) => Promise<Page<T>>) | null,
) {
  const [expanded, setExpanded] = useState(false);
  const firstPage = first.items.map((item) => item.id).join();
  const [opened, setMore] = useState<{ after: string; items: T[]; cursor: string | null } | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const pending = useRef(false);

  const more = opened?.after === firstPage ? opened : null;
  const all = useMemo(() => {
    const seen = new Set<string>();
    return [...first.items, ...(more?.items ?? [])].filter((item) => {
      const key = String(item.id);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [first.items, more]);

  const cursor = more ? more.cursor : first.hasMore ? first.cursor : null;
  const items = expanded ? all : all.slice(0, shownAtFirst);
  const canShowMore = items.length < all.length || (loadPage !== null && cursor !== null);

  const showMore = useCallback(async () => {
    if (!expanded && all.length > shownAtFirst) {
      setExpanded(true);
      return;
    }
    if (!loadPage || !cursor || pending.current) return;
    pending.current = true;
    setLoading(true);
    setFailed(false);
    try {
      const page = await loadPage(cursor);
      const next = page.meta?.cursor ?? page.meta?.next_cursor ?? null;
      setExpanded(true);
      setMore((current) => ({
        after: firstPage,
        items: [...(current?.after === firstPage ? current.items : []), ...(page.data ?? [])],
        cursor: page.meta?.has_more && next !== cursor ? next : null,
      }));
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setLoading(false);
    }
  }, [all.length, cursor, expanded, firstPage, loadPage, shownAtFirst]);

  return { items, canShowMore, showMore, loading, failed };
}
