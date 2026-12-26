// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Actionable counts for the admin sidebar badges.
 *
 * 🔴 Why this exists. The sidebar's NavItem type has always had a `badge`
 * field, and `renderBadge` has always known how to draw one — but nothing in
 * the codebase ever set a badge value, and the backend service that computes
 * the counts (AdminBadgeCountService) had no route reaching it. So the admin
 * panel listed "Pending approvals" with no number beside it, and a coordinator
 * could not tell that somebody was locked out waiting for them without opening
 * the screen to look. Reported from a live community (Minehead & Coast,
 * 2026-08-13). This hook is the frontend half of that missing wire.
 *
 * Deliberately quiet on failure: a badge is a convenience, and a sidebar that
 * throws or shows an error because a count could not be fetched is worse than
 * one showing no number. `api.ts` never throws, so the `res.success` check
 * below is the real guard — a `catch` here would be dead code.
 */

import { useState, useEffect, useCallback } from 'react';
import { api } from '@/lib/api';

export interface AdminBadgeCounts {
  pending_users?: number;
  pending_listings?: number;
  pending_orgs?: number;
  fraud_alerts?: number;
  gdpr_requests?: number;
  pending_exchanges?: number;
  /** Group exchanges waiting for a coordinator's approval. */
  pending_group_exchanges?: number;
  unreviewed_messages?: number;
  '404_errors'?: number;
  // Volunteering queues (2026-10-18): the same counts feed the volunteering
  // Overview's "Needs your attention" row (AdminBadgeCountService).
  pending_vol_applications?: number;
  pending_vol_hours?: number;
  pending_vol_expenses?: number;
  pending_vol_projects?: number;
  pending_vol_swaps?: number;
  /** Volunteers who said they are struggling and nobody has acknowledged yet. */
  active_wellbeing_alerts?: number;
}

/** How often to re-check while the admin sits on a page. */
const REFRESH_MS = 60_000;

export function useAdminBadgeCounts() {
  const [counts, setCounts] = useState<AdminBadgeCounts>({});
  // Whether at least one request has finished (well or badly). The dashboard's
  // "Needs attention" strip must not say "All clear" before the first answer.
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    const res = await api.get<AdminBadgeCounts>('/v2/admin/badge-counts');
    if (res.success && res.data && typeof res.data === 'object') {
      setCounts(res.data);
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    let cancelled = false;

    const run = () => {
      if (!cancelled) void load();
    };

    // Re-check the moment the admin returns, not up to a minute later: a queue
    // worked through in another tab (the broker panel, say) must not leave the
    // old figure on the dashboard. Skipped while hidden, so a background tab
    // costs nothing extra.
    const onReturn = () => {
      if (document.visibilityState !== 'hidden') run();
    };

    run();
    const timer = window.setInterval(run, REFRESH_MS);
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [load]);

  return { counts, loaded, refresh: load };
}

/**
 * Badge text for a count.
 *
 * Returns undefined for zero — a badge reading "0" is visual noise that trains
 * people to ignore the badge, which defeats the point of adding it.
 */
export function badgeForCount(count: number | undefined): string | undefined {
  if (!count || count < 1) return undefined;
  return count > 99 ? '99+' : String(count);
}
