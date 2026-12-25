// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Conversation, LastMessageType, Message } from '@/lib/api/messages';

/**
 * What an inbox row says about its last message. `attachment` is an older server's message with
 * no words: the phone knows something was sent, not whether it was a photo or a file.
 */
export type PreviewKind = 'none' | LastMessageType | 'attachment';

export interface MessagePreview {
  kind: PreviewKind;
  /** The member's own words, for `text` only. */
  text: string;
  /** How many photos or files came with it; 0 when none or unknown. */
  attachmentCount: number;
}

/** What the server stores as the words of a message deleted for everyone. English on purpose. */
const DELETED_BODY = '[Message deleted]';

type LastMessage = NonNullable<Conversation['last_message']>;

const LAST_MESSAGE_TYPES: readonly string[] = ['text', 'voice', 'photo', 'file', 'deleted'];

/** A conversation whose last message exists is never `none`, whatever the server left out. */
export function conversationPreview(
  conversation: Pick<Conversation, 'last_message' | 'is_voice' | 'is_deleted'>,
): MessagePreview {
  const last = conversation.last_message;
  if (!last) return { kind: 'none', text: '', attachmentCount: 0 };

  const text = (last.body ?? last.content ?? '').trim();
  const attachmentCount = last.attachment_count ?? 0;
  const kind = kindOf(last, conversation, text);
  return { kind, text: kind === 'text' ? text : '', attachmentCount: kind === 'deleted' ? 0 : attachmentCount };
}

function kindOf(last: LastMessage, row: Pick<Conversation, 'is_voice' | 'is_deleted'>, text: string): PreviewKind {
  // The row-level flags describe the last message only while the server wrote both. A live
  // message replaces `last_message` alone, and always brings its own type.
  const typed = last.type !== undefined && LAST_MESSAGE_TYPES.includes(last.type);
  if (last.is_deleted || last.type === 'deleted' || (!typed && (row.is_deleted || text === DELETED_BODY))) return 'deleted';
  if (typed && last.type !== 'text') return last.type as LastMessageType;
  if (!typed && row.is_voice) return 'voice';
  return text ? 'text' : 'attachment';
}

/** `last_message` for a message that arrived live or was just sent, by the server's own rules. */
export function lastMessageFrom(message: Message): LastMessage {
  const body = message.body || message.content || '';
  const attachments = message.is_deleted ? [] : message.attachments ?? [];
  return {
    id: message.id,
    body,
    created_at: message.created_at,
    is_own: message.is_own,
    is_read: message.is_read,
    ...(message.sender_id != null ? { sender_id: message.sender_id } : {}),
    is_deleted: Boolean(message.is_deleted),
    attachment_count: attachments.length,
    type: typeOf(message, body, attachments),
  };
}

function typeOf(message: Message, body: string, attachments: NonNullable<Message['attachments']>): LastMessageType {
  if (message.is_deleted) return 'deleted';
  if (message.is_voice || message.audio_url) return 'voice';
  if (body.trim() || attachments.length === 0) return 'text';
  return attachments.every((file) => file.type === 'image' || file.mime_type?.startsWith('image/')) ? 'photo' : 'file';
}

/**
 * The wording for a preview that has no words of its own, as a `messages` key and its options.
 * Null for `text` (show `preview.text`) and `none` (nothing has been said yet).
 */
export function previewWording(preview: MessagePreview): { key: string; options?: { count: number } } | null {
  switch (preview.kind) {
    case 'none':
    case 'text':
      return null;
    case 'photo':
      return preview.attachmentCount > 1
        ? { key: 'preview.photos', options: { count: preview.attachmentCount } }
        : { key: 'preview.photo' };
    default:
      return { key: `preview.${preview.kind}` };
  }
}
