// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Message } from '@/lib/api/messages';
import { mergeRefreshedPage, newestMessageId, upsertMessages } from './mergeThread';

const time = (second: number) => new Date(Date.UTC(2026, 11, 25, 10, 0, second)).toISOString();
const message = (id: number, fields: Partial<Message> = {}): Message => ({
  id, body: `m${id}`, sender: { id: 2 }, created_at: time(id), is_own: false, is_voice: false,
  audio_url: null, reactions: {}, is_read: false, ...fields,
});
const sending = (id: number, body: string, second: number) => (
  message(id, { body, is_own: true, local_status: 'sending', created_at: time(second) })
);
const ids = (messages: Message[]) => messages.map((item) => item.id);

describe('mergeRefreshedPage', () => {
  it('keeps the older pages and takes in new messages, edits and deletions', () => {
    const loaded = [1, 2, 3, 4, 5].map((id) => message(id));
    const merged = mergeRefreshedPage(loaded, {
      messages: [message(6), message(5, { is_deleted: true, body: '[Message deleted]' }), message(4, { body: 'edited', is_edited: true })],
      hasMore: true,
    });
    expect(ids(merged)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(merged[3]).toMatchObject({ body: 'edited', is_edited: true });
    expect(merged[4]?.is_deleted).toBe(true);
  });

  it('removes a message missing from the page, but only inside what the page covers', () => {
    const loaded = [1, 2, 3, 4, 5].map((id) => message(id));
    expect(ids(mergeRefreshedPage(loaded, { messages: [message(3), message(5)], hasMore: true }))).toEqual([1, 2, 3, 5]);
    expect(ids(mergeRefreshedPage(loaded, { messages: [message(3), message(5)], hasMore: false }))).toEqual([3, 5]);
  });

  it('keeps a message that arrived while the answer was on its way', () => {
    const page = { messages: [message(1), message(2)], hasMore: false };
    expect(ids(mergeRefreshedPage([1, 2, 3].map((id) => message(id)), { ...page, newestIdWhenAsked: 2 }))).toEqual([1, 2, 3]);
    // The server knew about 3 when it was asked, and left it out: it has been removed.
    expect(ids(mergeRefreshedPage([1, 2, 3].map((id) => message(id)), { ...page, newestIdWhenAsked: 3 }))).toEqual([1, 2]);
  });

  it('empties a conversation only when the server says there is nothing left', () => {
    const loaded = [message(1), message(2)];
    expect(ids(mergeRefreshedPage(loaded, { messages: [], hasMore: false, newestIdWhenAsked: 2 }))).toEqual([]);
    expect(ids(mergeRefreshedPage(loaded, { messages: [], hasMore: false }))).toEqual([1, 2]);
  });

  it('keeps a bubble still sending, and replaces it once when its copy arrives', () => {
    const loaded = [message(1), sending(-1, 'same', 2), sending(-2, 'same', 3)];
    expect(ids(mergeRefreshedPage(loaded, { messages: [message(1)], hasMore: false }))).toEqual([1, -1, -2]);
    const copy = message(9, { body: 'same', is_own: true, created_at: time(4) });
    expect(ids(mergeRefreshedPage(loaded, { messages: [message(1), copy], hasMore: false }))).toEqual([1, -2, 9]);
  });

  it("does not take the other member's identical words for the copy of a bubble", () => {
    expect(ids(upsertMessages([sending(-1, 'Yes', 2)], [message(9, { body: 'Yes', created_at: time(4) })]))).toEqual([-1, 9]);
  });

  it('does not undo a deletion, a read tick or an own reaction that is already on screen', () => {
    const loaded = [
      message(1, { is_deleted: true }),
      message(2, { is_read: true, read_at: time(9), my_reactions: ['👍'] }),
      message(3, { body: 'the whole text' }),
    ];
    const merged = mergeRefreshedPage(loaded, {
      messages: [message(1), message(2), message(3, { body: 'the wh', is_truncated: true })],
      hasMore: false,
    });
    expect(merged[0]?.is_deleted).toBe(true);
    expect(merged[1]).toMatchObject({ is_read: true, read_at: time(9), my_reactions: ['👍'] });
    expect(merged[2]?.body).toBe('the whole text');
  });

  it('puts the whole text in place of a shortened live copy', () => {
    const [merged] = upsertMessages([message(1, { body: 'the wh', is_truncated: true })], [message(1, { body: 'the whole text' })]);
    expect(merged?.body).toBe('the whole text');
    expect(merged?.is_truncated).toBeUndefined();
  });
});

describe('upsertMessages', () => {
  it('adds what is newer and updates what changed without removing anything', () => {
    const merged = upsertMessages([message(1), message(2)], [message(3), message(1, { body: 'edited' })]);
    expect(merged.map((item) => item.body)).toEqual(['edited', 'm2', 'm3']);
  });
});

it('starts the next check from the newest message the server knows', () => {
  expect(newestMessageId([message(4), message(7), sending(99, 'x', 8)])).toBe(7);
  expect(newestMessageId([sending(-1, 'x', 8)])).toBeNull();
});
