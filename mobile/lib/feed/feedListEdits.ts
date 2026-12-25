// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect } from 'react';

import { getFeedAuthor, type FeedItem, type PollData, type ReactionsSummary } from '@/lib/api/feed';

type FeedItemRef = Pick<FeedItem, 'type' | 'id'>;
type Edit = (items: FeedItem[]) => FeedItem[];

const listeners = new Set<(edit: Edit) => void>();

function announce(edit: Edit): void {
  listeners.forEach((listener) => listener(edit));
}

const same = (item: FeedItem, target: FeedItemRef) => item.type === target.type && item.id === target.id;

/**
 * Tells every open list what a member just did on a card.
 *
 * 🔴 A long list throws away cards that are far off screen. Until 25 Dec 2026 a like, a save,
 * a vote or a hide lived only inside the card, so it was gone after scrolling away and back,
 * and tapping the heart again REMOVED the like the server had saved. The same happened to a
 * like made on a post's own page: the feed behind it never heard.
 */
export function announceFeedChange(target: FeedItemRef, patch: Partial<FeedItem>): void {
  announce((items) => (
    items.some((item) => same(item, target))
      ? items.map((item) => (same(item, target) ? { ...item, ...patch } : item))
      : items
  ));
}

/**
 * A like given or taken away outside a feed card. The server keeps likes as reactions, and a
 * card draws its heart from `reactions`, so both have to say the same thing. `summary` is the
 * server's own; without it the card names nobody, because the names it had may include the member.
 */
export function announceFeedLike(target: FeedItemRef, liked: boolean, likesCount: number, summary?: ReactionsSummary): void {
  announce((items) => items.map((item) => {
    if (!same(item, target)) return item;
    if (summary) return { ...item, is_liked: liked, likes_count: likesCount, reactions: summary };
    const before = item.reactions ?? { counts: {}, total: 0, user_reaction: null };
    const counts = { ...before.counts };
    let reaction = before.user_reaction;
    if (liked && !reaction) {
      reaction = 'like';
      counts.like = (counts.like ?? 0) + 1;
    } else if (!liked && reaction) {
      counts[reaction] = Math.max(0, (counts[reaction] ?? 1) - 1);
      reaction = null;
    }
    return {
      ...item,
      is_liked: liked,
      likes_count: likesCount,
      reactions: { counts, total: likesCount, user_reaction: reaction },
    };
  }));
}

/** A vote, an edit or a close. Older polls repeat the question as their text, so that goes when it is reworded. */
export function announceFeedPoll(poll: PollData): void {
  announce((items) => items.map((item) => {
    if (!same(item, { type: 'poll', id: poll.id })) return item;
    const repeated = item.title !== poll.question && item.content === item.title;
    return { ...item, title: poll.question, poll_data: poll, ...(repeated ? { content: null } : {}) };
  }));
}

/** Drops a hidden row. With `mutedAuthorId`, everything that member wrote goes too. */
export function announceFeedRemoval(target: FeedItemRef, mutedAuthorId?: number): void {
  const goes = (item: FeedItem) => same(item, target)
    || (mutedAuthorId !== undefined && getFeedAuthor(item, '').id === mutedAuthorId);
  announce((items) => (items.some(goes) ? items.filter((item) => !goes(item)) : items));
}

/** Keeps a list of feed cards up to date. `mutateItems` must be stable, as usePaginatedApi's is. */
export function useFeedListEdits(mutateItems: (edit: Edit) => void): void {
  useEffect(() => {
    listeners.add(mutateItems);
    return () => {
      listeners.delete(mutateItems);
    };
  }, [mutateItems]);
}
