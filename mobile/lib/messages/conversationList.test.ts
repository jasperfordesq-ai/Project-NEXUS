// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Conversation, Message } from '@/lib/api/messages';

import { applyLiveMessage, applyReadEvent, joinSearchResults, matchConversations, mergeConversationPage } from './conversationList';

const row = (id: number, lastId: number, extra: Partial<Conversation> = {}): Conversation => ({
  id,
  other_user: { id, name: `Member ${id}`, avatar_url: null },
  last_message: { id: lastId, body: `Words ${lastId}`, sender_id: id, created_at: '2026-12-25T10:00:00Z', is_read: false, type: 'text' },
  unread_count: 0,
  ...extra,
});
const ids = (rows: Conversation[]) => rows.map((conversation) => conversation.id);

describe('mergeConversationPage', () => {
  const loaded = [row(1, 100), row(2, 90), row(3, 80), row(4, 70)];

  it('keeps the pages below the one that was read again', () => {
    const next = mergeConversationPage(loaded, loaded, { data: [row(5, 110), row(1, 100), row(2, 90)], hasMore: true });
    expect(ids(next)).toEqual([5, 1, 2, 3, 4]);
  });

  it('drops a conversation that should be on the page and is not: archived elsewhere', () => {
    expect(ids(mergeConversationPage(loaded, loaded, { data: [row(1, 100), row(3, 80)], hasMore: true }))).toEqual([1, 3, 4]);
  });

  it('takes a page that is the whole list as the whole list', () => {
    expect(ids(mergeConversationPage(loaded, loaded, { data: [row(2, 90)], hasMore: false }))).toEqual([2]);
    expect(mergeConversationPage(loaded, loaded, { data: [], hasMore: false })).toEqual([]);
  });

  it('leaves everything above a later page alone', () => {
    const next = mergeConversationPage(loaded, loaded, { data: [row(3, 80, { unread_count: 2 })], hasMore: false, before: 81 });
    expect(ids(next)).toEqual([1, 2, 3]);
    expect(next[2]!.unread_count).toBe(2);
  });

  it('🔴 does not undo what happened while the page was on its way', () => {
    // Asked, then: member 3 wrote (live), member 2 was archived here.
    const now = [row(3, 120, { unread_count: 1 }), loaded[0]!, loaded[3]!];
    const next = mergeConversationPage(now, loaded, { data: [row(1, 100), row(2, 90), row(3, 80)], hasMore: true });
    expect(ids(next)).toEqual([3, 1, 4]);
    expect(next[0]!.unread_count).toBe(1);
  });

  it('accepts an older last message when the newest one was deleted', () => {
    expect(ids(mergeConversationPage(loaded, loaded, { data: [row(2, 90), row(3, 80), row(1, 75)], hasMore: true }))).toEqual([2, 3, 1, 4]);
  });
});

describe('live changes', () => {
  const message = (extra: Partial<Message>) => ({ id: 200, body: '', sender: { id: 2 }, sender_id: 2, created_at: '2026-12-25T11:00:00Z', is_own: false, is_voice: false, audio_url: null, reactions: {}, is_read: false, ...extra }) as Message;

  it('moves the conversation to the top and keeps the kind of message', () => {
    const next = applyLiveMessage([row(1, 100), row(2, 90)], 2, message({ is_voice: true }));
    expect(ids(next)).toEqual([2, 1]);
    expect(next[0]).toMatchObject({ unread_count: 1, last_message: { id: 200, type: 'voice' } });
  });

  it('leaves the list as it is when nothing in it is concerned', () => {
    const rows = [row(1, 100)];
    expect(applyLiveMessage(rows, 9, message({}))).toBe(rows);
    expect(applyReadEvent(rows, { reader_id: 9 }, 5)).toBe(rows);
  });
});

describe('search', () => {
  const name = (conversation: Conversation) => conversation.other_user.name ?? '';

  it('matches a name or the words of the last message, and never the stored text of a deleted one', () => {
    const deleted = row(3, 80);
    deleted.last_message = { ...deleted.last_message!, body: '[Message deleted]', type: 'deleted' };
    const rows = [row(1, 100), row(2, 90), deleted];
    expect(ids(matchConversations(rows, ' MEMBER 2 ', name))).toEqual([2]);
    expect(ids(matchConversations(rows, 'words 100', name))).toEqual([1]);
    expect(matchConversations(rows, 'deleted', name)).toEqual([]);
  });

  it('lists a conversation found both ways once', () => {
    expect(ids(joinSearchResults([row(2, 90), row(4, 70)], [row(1, 100), row(2, 90)]))).toEqual([1, 2, 4]);
  });
});
