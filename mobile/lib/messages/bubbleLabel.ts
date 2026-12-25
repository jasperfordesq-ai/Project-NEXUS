// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { displayName, type Message, type MessageAttachment } from '@/lib/api/messages';
import { formatLength, formatMessageTime } from '@/lib/messages/format';

type Translate = (key: string, options?: Record<string, unknown>) => string;

/*
  Read receipts, two states only: one tick = the server has it, two ticks = the other member
  has read it. There is no "delivered" — the API has no such state and inventing one would
  tell the sender something nobody knows. A clock shows while the optimistic bubble waits for
  the server. Own messages only; a received message carries no receipt.
*/
export type ReceiptState = 'sending' | 'sent' | 'read';

export function receiptState(item: Message): ReceiptState {
  if (item.local_status === 'sending') return 'sending';
  if (item.is_read || item.read_at) return 'read';
  return 'sent';
}

export function isPhoto(attachment: MessageAttachment): boolean {
  return attachment.type === 'image' || Boolean(attachment.mime_type?.startsWith('image/'));
}

/** What a message says, for a screen reader: its words, or what kind of thing it is. */
export function spokenContent(item: Message, t: Translate): string {
  if (item.is_deleted) return t('thread.deletedMessage');
  if (item.is_voice) {
    return item.audio_duration && item.audio_duration > 0
      ? t('thread.bubbleLabel.voice', { length: formatLength(item.audio_duration) })
      : t('thread.voiceMessage');
  }
  const parts = [(item.body || item.content || '').trim()];
  let undescribed = 0;
  for (const attachment of item.attachments ?? []) {
    // A photo is never announced by its file name (AWID accessibility report, point 6).
    const description = (attachment.alt_text ?? '').trim();
    if (!isPhoto(attachment)) parts.push(t('thread.bubbleLabel.file', { name: attachment.name || t('thread.attachments.file') }));
    else if (description) parts.push(t('thread.bubbleLabel.photoDescribed', { description }));
    else undescribed += 1;
  }
  if (undescribed > 0) parts.push(t('thread.bubbleLabel.photos', { count: undescribed }));
  return parts.filter(Boolean).join(', ');
}

/** Everything the bubble shows, in one sentence: who, what, when, edited, and the receipt. */
export function bubbleLabel(item: Message, t: Translate, unknownMemberLabel: string): string {
  return [
    item.is_own ? t('thread.bubbleLabel.you') : displayName(item.sender, unknownMemberLabel),
    spokenContent(item, t),
    t('thread.bubbleLabel.time', { time: formatMessageTime(item.created_at) }),
    item.is_edited && !item.is_deleted ? t('thread.edited') : '',
    item.is_own ? t(`thread.receipt.${receiptState(item)}`) : '',
  ].filter(Boolean).join(', ');
}
