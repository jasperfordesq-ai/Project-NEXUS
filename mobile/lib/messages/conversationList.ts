// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Conversation, Message } from '@/lib/api/messages';
import type { MessageReadEvent } from '@/lib/context/RealtimeContext';
import { conversationPreview, lastMessageFrom } from '@/lib/messages/preview';
import { readEventCovers } from '@/lib/messages/readReceipts';

/**
 * Changes to a loaded list of conversations. The server lists them newest message first and
 * pages by that message's id, so the id decides both a row's place and which page it is on.
 */
const lastId = (conversation: Conversation): number | null => conversation.last_message?.id ?? null;

const newestFirst = (a: Conversation, b: Conversation) => (lastId(b) ?? 0) - (lastId(a) ?? 0);

const withoutNulls = (ids: (number | null)[]) => ids.filter((id): id is number => id !== null);

/** The newest last-message id in the rows, or -Infinity when there is none. */
export function newestLastId(conversations: readonly Conversation[]): number {
  return Math.max(-Infinity, ...withoutNulls(conversations.map(lastId)));
}

/** The oldest last-message id in the rows, or Infinity when there is none. */
export function oldestLastId(conversations: readonly Conversation[]): number {
  return Math.min(Infinity, ...withoutNulls(conversations.map(lastId)));
}

export function lastMessageIsOwn(conversation: Conversation): boolean {
  const last = conversation.last_message;
  if (!last) return false;
  return last.is_own ?? !(last.sender_id != null && last.sender_id === conversation.other_user?.id);
}

export interface ConversationPage {
  data: readonly Conversation[];
  hasMore: boolean;
  /** The page holds only conversations whose last message is older than this one. */
  before?: number;
}

/**
 * Put a page the server has just sent into the loaded rows. Rows on other pages stay, so the
 * reader keeps their place; a loaded row that belongs on this page and is not there has been
 * archived or emptied, and goes.
 *
 * `asked` is the list as it was when the page was requested. A row that has changed since then
 * was changed by something newer than the page (a live message, an archive), so the page does
 * not undo it.
 */
export function mergeConversationPage(
  loaded: readonly Conversation[],
  asked: readonly Conversation[],
  page: ConversationPage,
): Conversation[] {
  const loadedById = new Map(loaded.map((row) => [row.id, row]));
  const askedById = new Map(asked.map((row) => [row.id, row]));
  const changedSince = (row: Conversation) => askedById.get(row.id) !== row;

  const fresh = page.data
    .filter((row) => loadedById.has(row.id) || !askedById.has(row.id))
    .map((row) => {
      const current = loadedById.get(row.id);
      return current && changedSince(current) ? current : row;
    });

  const onPage = new Set(page.data.map((row) => row.id));
  const from = page.hasMore ? oldestLastId(page.data) : -Infinity;
  const to = page.before ?? Infinity;
  const kept = loaded.filter((row) => {
    if (onPage.has(row.id)) return false;
    if (changedSince(row)) return true;
    const id = lastId(row) ?? 0;
    return id < from || id >= to;
  });

  return [...fresh, ...kept].sort(newestFirst);
}

export function removeConversation(conversations: Conversation[], id: number): Conversation[] {
  return conversations.some((row) => row.id === id) ? conversations.filter((row) => row.id !== id) : conversations;
}

/** A message sent or received: its conversation goes to the top with the new preview. */
export function applyLiveMessage(conversations: Conversation[], otherUserId: number, message: Message): Conversation[] {
  const current = conversations.find((row) => row.other_user?.id === otherUserId);
  if (!current) return conversations;
  const updated: Conversation = {
    ...current,
    last_message: lastMessageFrom(message),
    unread_count: (current.unread_count ?? 0) + (message.is_own ? 0 : 1),
  };
  return [updated, ...conversations.filter((row) => row !== current)];
}

export function applyReadEvent(conversations: Conversation[], event: MessageReadEvent, myUserId: number | null): Conversation[] {
  const next = conversations.map((conversation) => {
    const otherId = conversation.other_user?.id;
    // We read it on another device: that conversation has nothing unread any more.
    if (myUserId !== null && event.reader_id === myUserId) {
      return otherId === event.sender_id && (conversation.unread_count ?? 0) > 0
        ? { ...conversation, unread_count: 0 }
        : conversation;
    }
    // They read it: our last message earns its double tick.
    const last = conversation.last_message;
    if (event.reader_id !== otherId || !last || last.is_read) return conversation;
    if (!lastMessageIsOwn(conversation) || (typeof last.id === 'number' && !readEventCovers(event, last.id))) return conversation;
    return { ...conversation, last_message: { ...last, is_read: true } };
  });
  return next.some((row, index) => row !== conversations[index]) ? next : conversations;
}

/** Loaded rows whose name or last message contains the words typed. */
export function matchConversations(
  conversations: readonly Conversation[],
  query: string,
  nameOf: (conversation: Conversation) => string,
): Conversation[] {
  const wanted = query.trim().toLowerCase();
  return conversations.filter((conversation) =>
    nameOf(conversation).toLowerCase().includes(wanted)
    || conversationPreview(conversation).text.toLowerCase().includes(wanted));
}

/** What the server found, plus the loaded rows that match, each conversation once. */
export function joinSearchResults(found: readonly Conversation[], matched: readonly Conversation[]): Conversation[] {
  const ids = new Set(found.map((row) => row.id));
  return [...found, ...matched.filter((row) => !ids.has(row.id))].sort(newestFirst);
}
