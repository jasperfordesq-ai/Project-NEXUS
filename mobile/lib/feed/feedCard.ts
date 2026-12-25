// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { dateLocale } from '@/lib/utils/dateLocale';

interface FeedLinkItem {
  type: string;
  id: number;
  slug?: string | null;
  show_slug?: string | null;
}

/**
 * The website address of a feed item, for sharing.
 *
 * 🔴 Every path must be a route in `react-frontend/src/routes/AppRoutes.tsx`; mirrors
 * `getItemDetailPath` in `react-frontend/src/components/feed/types.ts`. Until 25 Dec 2026
 * this built `/feed/{id}`, `/volunteering/{id}` and `/blog/{id}`, none of which exist, so a
 * shared post, poll, review, challenge, opportunity or article opened "page not found".
 */
export function webPathForFeedItem({ type, id, slug, show_slug: showSlug }: FeedLinkItem): string {
  const part = (value: string) => encodeURIComponent(value);
  switch (type) {
    case 'post': return `/feed/posts/${id}`;
    case 'listing': return `/listings/${id}`;
    case 'event': return `/events/${id}`;
    case 'job': return `/jobs/${id}`;
    case 'goal': return `/goals/${id}`;
    case 'poll': return `/polls/${id}`;
    case 'challenge': return `/ideation/${id}`;
    case 'volunteer': return `/volunteering/opportunities/${id}`;
    case 'blog': return slug ? `/blog/${part(slug)}` : `/feed/item/blog/${id}`;
    case 'course': return `/courses/${slug ? part(slug) : id}`;
    case 'podcast_show': return slug ? `/podcasts/${part(slug)}` : '/podcasts';
    case 'podcast_episode': return slug && showSlug ? `/podcasts/${part(showSlug)}/${part(slug)}` : '/podcasts';
    case 'review':
    case 'discussion':
    case 'resource':
      return `/feed/item/${type}/${id}`;
    default: return '/feed';
  }
}

/** A server time. One that names no zone is UTC, which is how the server stores them. */
export function parseServerInstant(value: string | null | undefined): Date | null {
  if (!value) return null;
  const iso = value.trim().replace(' ', 'T');
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso);
  const date = new Date(hasZone || !iso.includes('T') ? iso : `${iso}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * When an event starts, in the reader's language and the phone's time zone (as on the
 * website's feed card).
 *
 * The feed does not say whether an event lasts all day. Such an event starts at midnight, so
 * midnight is shown as the day alone rather than as "00:00".
 */
export function feedStartLabel(value: string | null | undefined, now: Date = new Date()): string | null {
  const start = parseServerInstant(value);
  if (!start) return null;
  const day = start.toLocaleDateString(dateLocale(), {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(start.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
  if (start.getHours() === 0 && start.getMinutes() === 0) return day;
  return `${day}, ${start.toLocaleTimeString(dateLocale(), { hour: '2-digit', minute: '2-digit' })}`;
}

/** Card margins plus card padding, both sides. */
const CARD_INSET = 64;
/** Average letter width of the card's 16dp text; slightly generous, so a doubtful case offers the button. */
const LETTER_WIDTH = 8;

/**
 * Whether a card's text is longer than the lines it is given.
 *
 * Estimated: React Native reports only the lines it drew, not whether more were cut. The old
 * rule ("more than 150 letters") offered "Read more" under text that was already all there.
 */
export function needsReadMore(
  text: string,
  shortenedByServer: boolean,
  { width, fontScale, maxLines }: { width: number; fontScale: number; maxLines: number },
): boolean {
  if (shortenedByServer) return true;
  const lettersPerLine = Math.max(1, Math.floor((width - CARD_INSET) / (LETTER_WIDTH * fontScale)));
  const lines = text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / lettersPerLine)), 0);
  return lines > maxLines;
}
