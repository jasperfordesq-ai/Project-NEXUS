// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Conversation, Message } from '@/lib/api/messages';
import { conversationPreview, lastMessageFrom, previewWording } from './preview';

type LastMessage = NonNullable<Conversation['last_message']>;
const at = '2026-12-25T10:00:00Z';
const row = (last: Partial<LastMessage> | null, flags: Partial<Conversation> = {}) => (
  conversationPreview({ last_message: last && { created_at: at, ...last }, ...flags })
);
const message = (fields: Partial<Message>): Message => ({
  id: 9, body: '', sender: { id: 2 }, sender_id: 2, created_at: at, is_own: false, is_voice: false,
  audio_url: null, reactions: {}, is_read: false, ...fields,
});
const photo = { id: 1, name: 'a.jpg', url: '/a', type: 'image' };
const file = { id: 2, name: 'a.pdf', url: '/b', type: 'file' };

describe('conversationPreview', () => {
  it.each([
    [{ type: 'text', body: ' Hello ' }, { kind: 'text', text: 'Hello', attachmentCount: 0 }],
    [{ type: 'text', body: 'Look', attachment_count: 2 }, { kind: 'text', text: 'Look', attachmentCount: 2 }],
    [{ type: 'voice', body: '' }, { kind: 'voice', text: '', attachmentCount: 0 }],
    [{ type: 'photo', body: '', attachment_count: 3 }, { kind: 'photo', text: '', attachmentCount: 3 }],
    [{ type: 'file', body: '', attachment_count: 1 }, { kind: 'file', text: '', attachmentCount: 1 }],
    [{ type: 'deleted', body: '[Message deleted]', is_deleted: true }, { kind: 'deleted', text: '', attachmentCount: 0 }],
  ] as [Partial<LastMessage>, unknown][])('reads %j from the new server', (last, expected) => {
    expect(row(last)).toEqual(expected);
  });

  it('works out the kind from what an older server sends', () => {
    expect(row({ body: '' }, { is_voice: true }).kind).toBe('voice');
    expect(row({ body: '[Message deleted]' }, { is_deleted: true }).kind).toBe('deleted');
    expect(row({ body: '[Message deleted]' }).kind).toBe('deleted');
    expect(row({ content: 'Only content' })).toMatchObject({ kind: 'text', text: 'Only content' });
  });

  it('never says nothing was sent when there is a last message', () => {
    expect(row({ body: '' }).kind).toBe('attachment');
    expect(row({ type: 'text', body: '' }).kind).toBe('attachment');
    expect(row({ type: 'sticker' as never, body: '' }).kind).toBe('attachment');
    expect(row(null).kind).toBe('none');
  });

  it('believes a live message over the flags of the one it replaced', () => {
    expect(row(lastMessageFrom(message({ body: 'New words' })), { is_voice: true, is_deleted: true }))
      .toMatchObject({ kind: 'text', text: 'New words' });
  });
});

describe('lastMessageFrom', () => {
  it.each([
    [{ body: 'Hi' }, 'text', 0],
    [{ body: 'Hi', attachments: [photo] }, 'text', 1],
    [{ is_voice: true }, 'voice', 0],
    [{ attachments: [photo, { ...file, type: 'other', mime_type: 'image/png' }] }, 'photo', 2],
    [{ attachments: [photo, file] }, 'file', 2],
    [{ is_deleted: true, attachments: [photo] }, 'deleted', 0],
  ] as [Partial<Message>, string, number][])('types %j as the server would', (fields, type, count) => {
    expect(lastMessageFrom(message(fields))).toMatchObject({ id: 9, sender_id: 2, type, attachment_count: count });
  });
});

describe('previewWording', () => {
  it('names each kind, and counts photos only when there are several', () => {
    const wording = (kind: string, attachmentCount = 0) => previewWording({ kind, text: '', attachmentCount } as never);
    expect(wording('photo', 1)).toEqual({ key: 'preview.photo' });
    expect(wording('photo', 3)).toEqual({ key: 'preview.photos', options: { count: 3 } });
    expect(['voice', 'file', 'deleted', 'attachment'].map((kind) => wording(kind)?.key))
      .toEqual(['preview.voice', 'preview.file', 'preview.deleted', 'preview.attachment']);
    expect([wording('text'), wording('none')]).toEqual([null, null]);
  });
});
