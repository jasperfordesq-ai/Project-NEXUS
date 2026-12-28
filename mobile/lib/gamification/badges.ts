// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Badge } from '@/lib/api/gamification';

export const SHOWCASE_MAX = 5;

/** What each kind of badge needs switched on, as on the website: nobody is sent after one they cannot earn. */
const BADGE_NEEDS: Record<string, { feature?: string; module?: string }> = {
  vol: { feature: 'volunteering' },
  vol_org: { feature: 'volunteering' },
  offer: { module: 'listings' },
  request: { module: 'listings' },
  earn: { module: 'wallet' },
  spend: { module: 'wallet' },
  transaction: { module: 'wallet' },
  diversity: { module: 'wallet' },
  connection: { feature: 'connections' },
  message: { module: 'messages' },
  review_given: { feature: 'reviews' },
  '5star': { feature: 'reviews' },
  event_attend: { feature: 'events' },
  event_host: { feature: 'events' },
  group_join: { feature: 'groups' },
  group_create: { feature: 'groups' },
  post: { module: 'feed' },
  likes_received: { module: 'feed' },
};

/** `awarded_at` is the date the server always fills in; `earned` it sends only with the badges still to earn. */
export function isEarned(badge: Badge): boolean {
  if (typeof badge.earned === 'boolean') return badge.earned;
  return badge.is_earned === true || Boolean(badge.awarded_at) || Boolean(badge.earned_at);
}

export function badgeKey(badge: Badge): string {
  return String(badge.badge_key ?? badge.id ?? badge.name);
}

/** 0 to 1 for a badge still to earn; null when it cannot be counted. */
export function badgeRatio(badge: Badge): number | null {
  return typeof badge.progress === 'number' && badge.threshold
    ? Math.max(0, Math.min(1, badge.progress / badge.threshold)) : null;
}

/** The badges still to earn that this community makes possible, nearest first. */
export function badgesToEarn(badges: Badge[], has: { feature: (name: string) => boolean; module: (name: string) => boolean }): Badge[] {
  return badges
    .filter((badge) => {
      const needs = BADGE_NEEDS[badge.type ?? ''];
      return !isEarned(badge) && (!needs?.feature || has.feature(needs.feature)) && (!needs?.module || has.module(needs.module));
    })
    .sort((a, b) => (badgeRatio(b) ?? -1) - (badgeRatio(a) ?? -1));
}
