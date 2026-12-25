// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Message } from '@/lib/api/messages';

/**
 * Putting a fresh answer from the server into the messages already on screen, so a refresh or a
 * return from the background keeps the older pages and the reader's place.
 */

/** Oldest first. The id settles two messages stored in the same second. */
export function compareMessages(a: Message, b: Message): number {
  const gap = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  if (gap) return gap;
  if (isPending(a) !== isPending(b)) return isPending(a) ? 1 : -1;
  return a.id - b.id;
}

/** Is `pending` the optimistic bubble for the server's `incoming` copy of the same message? */
export function isPendingTwin(pending: Message, incoming: Message): boolean {
  if (!isPending(pending) || !incoming.is_own || pending.is_voice !== Boolean(incoming.is_voice)) return false;
  if ((pending.body ?? '').trim() !== (incoming.body ?? incoming.content ?? '').trim()) return false;
  if ((pending.attachments?.length ?? 0) !== (incoming.attachments?.length ?? 0)) return false;
  const gap = Math.abs(new Date(pending.created_at).getTime() - new Date(incoming.created_at).getTime());
  return Number.isFinite(gap) && gap < 60_000;
}

/** The newest message the server knows about: where `direction: 'newer'` starts from. */
export function newestMessageId(messages: readonly Message[]): number | null {
  return messages.reduce<number | null>(
    (newest, message) => (isPending(message) || (newest !== null && newest >= message.id) ? newest : message.id),
    null,
  );
}

/** The oldest message on screen that the server knows about. */
export function oldestMessageId(messages: readonly Message[]): number | null {
  return messages.reduce<number | null>(
    (oldest, message) => (isPending(message) || (oldest !== null && oldest <= message.id) ? oldest : message.id),
    null,
  );
}

/**
 * Adds and updates only; nothing is taken away. For `direction: 'newer'` answers, older pages
 * and live messages.
 */
export function upsertMessages(loaded: readonly Message[], incoming: readonly Message[]): Message[] {
  const byId = new Map<number, Message>();
  const waiting: Message[] = [];
  for (const message of loaded) {
    if (isPending(message)) waiting.push(message);
    else byId.set(message.id, message);
  }
  for (const message of incoming) {
    const known = byId.get(message.id);
    if (!known) {
      // One server copy settles one bubble, so the same words sent twice stay two bubbles.
      const twin = waiting.findIndex((bubble) => isPendingTwin(bubble, message));
      if (twin >= 0) waiting.splice(twin, 1);
    }
    byId.set(message.id, known ? mergeMessage(known, message) : message);
  }
  return [...byId.values(), ...waiting].sort(compareMessages);
}

export interface RefreshedPage {
  /** The newest page, in any order. */
  messages: readonly Message[];
  /** `meta.has_more`: false means there is nothing older than this page. */
  hasMore: boolean;
  /**
   * `newestMessageId()` taken BEFORE asking. A loaded message newer than the page is kept
   * because it may have arrived while the answer was on its way; one the server already knew
   * about when it was asked has been removed.
   */
  newestIdWhenAsked?: number | null;
}

/** The newest page again: edits, deletions and new messages, and removals within what it covers. */
export function mergeRefreshedPage(loaded: readonly Message[], page: RefreshedPage): Message[] {
  const ids = new Set(page.messages.map((message) => message.id));
  const newest = Math.max(page.newestIdWhenAsked ?? -Infinity, ...ids);
  const oldest = page.hasMore ? Math.min(...ids) : -Infinity;
  const stillThere = loaded.filter((message) => (
    isPending(message) || ids.has(message.id) || message.id < oldest || message.id > newest
  ));
  return upsertMessages(stillThere, page.messages);
}

function isPending(message: Message): boolean {
  return message.local_status === 'sending';
}

/** The server's copy, without undoing a live event that overtook it or a field it does not send. */
function mergeMessage(known: Message, fresh: Message): Message {
  if (known.is_deleted && !fresh.is_deleted) return known;
  if (fresh.is_truncated && !known.is_truncated) return known;
  return {
    ...fresh,
    is_read: fresh.is_read || known.is_read,
    read_at: fresh.read_at ?? known.read_at,
    my_reactions: fresh.my_reactions ?? (fresh.is_deleted ? [] : known.my_reactions),
  };
}
