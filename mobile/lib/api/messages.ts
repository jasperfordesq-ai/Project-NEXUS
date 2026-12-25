// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { api } from '@/lib/api/client';
import { uploadWithProgress } from '@/lib/api/uploadWithProgress';
import { API_V2 } from '@/lib/constants';
import { Platform } from 'react-native';

/** Helper to compute a display name from API user objects that may have
 *  `name`, `first_name`/`last_name`, or `organization_name`. */
export function displayName(user: {
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  organization_name?: string | null;
} | null | undefined, fallback = 'Unknown'): string {
  if (!user) return fallback;
  if (user.name) return user.name;
  if (user.organization_name) return user.organization_name;
  const first = user.first_name ?? '';
  const last = user.last_name ?? '';
  const full = `${first} ${last}`.trim();
  return full || fallback;
}

export interface ConversationOtherUser {
  id: number;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  organization_name?: string | null;
  avatar_url: string | null;
  is_online?: boolean;
}

/**
 * What the last message is, so the inbox can describe one that has no words. A photo or file
 * sent WITH words is `text`. Servers before 25 December 2026 do not send it: read it through
 * `conversationPreview()` in lib/messages/preview.ts, never directly.
 */
export type LastMessageType = 'text' | 'voice' | 'photo' | 'file' | 'deleted';

export interface Conversation {
  id: number;
  other_user: ConversationOtherUser;
  /** The API returns `last_message` with `content` (not `body`) and `sender_id` (not `is_own`). */
  last_message: {
    id?: number;
    body?: string;
    content?: string;
    sender_id?: number;
    created_at: string;
    is_own?: boolean;
    is_read?: boolean;
    type?: LastMessageType;
    attachment_count?: number;
    is_deleted?: boolean;
  } | null;
  unread_count: number;
  /** About the last message, on the row itself: all an older server says about its kind. */
  is_voice?: boolean;
  is_deleted?: boolean;
  /** The authenticated user's ID, populated from conversation metadata. */
  sender_id?: number;
}

export interface MessageSender {
  id: number;
  name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  organization_name?: string | null;
  avatar_url?: string | null;
}

export interface Message {
  id: number;
  body: string;
  content?: string;
  sender: MessageSender;
  sender_id?: number;
  receiver_id?: number;
  receiver?: MessageSender | null;
  created_at: string;
  is_own: boolean;
  is_voice: boolean;
  audio_url: string | null;
  /** Seconds, as stored by the server (`max(1, duration)`); null for text messages. */
  audio_duration?: number | null;
  reactions: Record<string, number>;
  /** Emoji this member has put on the message, when the server includes them. */
  my_reactions?: string[];
  is_read: boolean;
  /** When the other member read it; `is_read` alone is enough for the double tick. */
  read_at?: string | null;
  /**
   * Client-only. Set on the optimistic bubble between tapping Send and the server's reply so
   * the receipt can show a clock. The server never sends this field.
   */
  local_status?: 'sending';
  is_edited?: boolean;
  is_deleted?: boolean;
  listing_id?: number | null;
  context_type?: string | null;
  context_id?: number | null;
  attachments?: MessageAttachment[];
  /** Live events only: the text was too long to push whole. Fetch the thread for all of it. */
  is_truncated?: boolean;
}

export interface MessageAttachment {
  id: number | string;
  name: string;
  url: string;
  type: 'image' | 'file' | 'audio' | 'video' | string;
  size?: number | null;
  mime_type?: string | null;
  /** A photo's description for screen-reader users, written by its sender; null when none. */
  alt_text?: string | null;
}

export interface ConversationListResponse {
  data: Conversation[];
  meta: {
    per_page: number;
    has_more: boolean;
    cursor: string | null;
    base_url?: string;
  };
}

/** Why these two members may not message each other until a coordinator arranges it. */
export interface ThreadSafeguarding {
  restricted: boolean;
  code?: string;
  title?: string | null;
  message?: string | null;
  detail?: string | null;
  action_label?: string | null;
  required_vetting_types?: string[];
  required_vetting_labels?: string[];
  can_request_coordinator?: boolean;
}

export interface MessageListResponse {
  data: Message[];
  meta: {
    per_page: number;
    has_more: boolean;
    cursor: string | null;
    base_url?: string;
    /** Server time of this answer: pass it back as `updatedSince` on the next poll. */
    synced_at?: string | null;
    conversation?: {
      id: number;
      other_user?: ConversationOtherUser | null;
      unread_count?: number;
      message_count?: number;
      /** Null when the two members may message each other freely. */
      safeguarding?: ThreadSafeguarding | null;
    } | null;
  };
}

export interface ThreadOptions {
  /**
   * `newer`: messages after the cursor, oldest first, plus older ones edited or deleted since
   * `updatedSince`. It does NOT mark the conversation read, and reaction changes are not in it.
   */
  direction?: 'older' | 'newer';
  updatedSince?: string | null;
}

export interface SendMessageOptions {
  listing_id?: number;
  context_type?: string;
  context_id?: number;
}

export interface MessageAttachmentUpload {
  uri: string;
  name?: string | null;
  mimeType?: string | null;
  /** A photo's description for screen-reader users, written by the sender. */
  alt?: string | null;
}

export interface MessagingRestrictionStatus {
  messaging_disabled: boolean;
  under_monitoring: boolean;
  restriction_reason: string | null;
  /** Community copies some messages to coordinators for safeguarding review. */
  review_notice_required?: boolean;
  /** Someone supporting a participant may view this conversation (asked with partner_id). */
  supporter_view_notice_required?: boolean;
}

export interface ConversationListOptions {
  archived?: boolean;
  /** Search every conversation in the chosen tab, not only the loaded ones. */
  q?: string;
}

/** GET /api/v2/messages — list conversations for current user */
export function getConversations(cursor?: string | null, options: ConversationListOptions = {}): Promise<ConversationListResponse> {
  const params: Record<string, string> = {};
  if (cursor) params.cursor = cursor;
  if (options.archived) params.archived = 'true';
  const q = options.q?.trim();
  if (q) params.q = q;
  return api.get<ConversationListResponse>(`${API_V2}/messages`, params);
}

/** GET /api/v2/messages/:otherUserId — message thread for a conversation */
export function getThread(otherUserId: number, cursor?: string | null, options: ThreadOptions = {}): Promise<MessageListResponse> {
  const params: Record<string, string> = {};
  if (cursor) params.cursor = cursor;
  if (options.direction) params.direction = options.direction;
  if (options.updatedSince) params.updated_since = options.updatedSince;
  return api.get<MessageListResponse>(`${API_V2}/messages/${otherUserId}`, params);
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/**
 * The thread cursor for a message id: the id in base64, as the server writes it. An answer with
 * nothing more to load has no cursor, so asking for messages newer than the last one on screen
 * needs the phone to make its own. Digits only, hence no need for a general encoder.
 */
export function threadCursorFor(messageId: number): string {
  const digits = String(messageId);
  let encoded = '';
  for (let i = 0; i < digits.length; i += 3) {
    const [a, b, c] = [digits.charCodeAt(i), digits.charCodeAt(i + 1), digits.charCodeAt(i + 2)];
    encoded += BASE64.charAt(a >> 2) + BASE64.charAt(((a & 3) << 4) | ((b || 0) >> 4));
    encoded += Number.isNaN(b) ? '=' : BASE64.charAt(((b & 15) << 2) | ((c || 0) >> 6));
    encoded += Number.isNaN(c) ? '=' : BASE64.charAt(c & 63);
  }
  return encoded;
}

/**
 * POST /api/v2/messages/:partnerId/request-coordinator — ask staff to arrange contact with a
 * member whose safeguarding settings stop direct messages. This, not opening the conversation,
 * is what tells staff. Refused with 422 when contact is in fact allowed; 5 tries in 5 minutes.
 */
export function requestCoordinator(partnerId: number): Promise<{ data?: { success?: boolean; code?: string } }> {
  return api.post(`${API_V2}/messages/${partnerId}/request-coordinator`, {});
}

/**
 * GET /api/v2/messages/:otherUserId — but returns an empty list on 404
 * (conversation doesn't exist yet). Used when navigating from a member profile
 * or exchange detail to start a new conversation.
 */
export async function getOrCreateThread(otherUserId: number): Promise<MessageListResponse> {
  try {
    return await getThread(otherUserId);
  } catch (err: unknown) {
    // If 404 (no conversation yet), return empty data so the UI shows an empty thread
    const status = (err as { status?: number })?.status;
    if (status === 404) {
      return {
        data: [],
        meta: { per_page: 50, has_more: false, cursor: null },
      };
    }
    throw err;
  }
}

/** DELETE /api/v2/messages/conversations/:conversationId — archive a conversation for the current user */
export function archiveConversation(conversationId: number): Promise<void> {
  return api.delete(`${API_V2}/messages/conversations/${conversationId}`);
}

export function restoreConversation(conversationId: number): Promise<{ data?: { success?: boolean; restored_count?: number } }> {
  return api.post(`${API_V2}/messages/conversations/${conversationId}/restore`, {});
}

/**
 * Count of genuinely unread messages for the signed-in member.
 *
 * 🔴 This is the ONLY correct source for the message badge. Do not use
 * `notifications/counts.messages`: that counts unread rows in the
 * `notifications` table, which reading a conversation does not clear, so the
 * badge survived being read and came back at the next login.
 */
export function getUnreadMessageCount(): Promise<{ data: { count: number } }> {
  return api.get<{ data: { count: number } }>(`${API_V2}/messages/unread-count`);
}

export function markConversationRead(otherUserId: number): Promise<{ data?: { marked_read?: number } }> {
  return api.put(`${API_V2}/messages/${otherUserId}/read`, {});
}

/**
 * POST /api/v2/messages/typing — tell `recipientId` this member started or stopped typing.
 * Limited to 60 a minute server-side; `useTypingSender` keeps well under that.
 */
export function sendTypingIndicator(recipientId: number, isTyping: boolean): Promise<{ data?: { success?: boolean } }> {
  return api.post(`${API_V2}/messages/typing`, { recipient_id: recipientId, is_typing: isTyping });
}

/** Pass the conversation partner so the supporter-view notice can be answered for this pair. */
export function getMessagingRestrictionStatus(partnerId?: number | null): Promise<{ data: MessagingRestrictionStatus }> {
  const params: Record<string, string> = {};
  if (partnerId && partnerId > 0) params.partner_id = String(partnerId);
  return api.get<{ data: MessagingRestrictionStatus }>(`${API_V2}/messages/restriction-status`, params);
}

export interface ReactionToggleResult {
  action?: 'added' | 'removed';
  emoji?: string;
  message_id?: number;
  /** Totals after this tap. Set these rather than adding one; an older server omits them. */
  counts?: Record<string, number>;
  /** The emoji this member now has on the message. */
  my_reactions?: string[];
}

export function toggleMessageReaction(messageId: number, emoji: string): Promise<{ data?: ReactionToggleResult }> {
  return api.post(`${API_V2}/messages/${messageId}/reactions`, { emoji });
}

export function updateMessage(messageId: number, body: string): Promise<{ data: Message }> {
  return api.put<{ data: Message }>(`${API_V2}/messages/${messageId}`, { body });
}

export function deleteMessage(messageId: number, scope: 'self' | 'everyone' = 'self'): Promise<{ data?: { success?: boolean } }> {
  return api.delete(`${API_V2}/messages/${messageId}?scope=${scope}`);
}

/** POST /api/v2/messages — send a message to a recipient */
export function sendMessage(recipientId: number, body: string, options: SendMessageOptions = {}, idempotencyKey?: string): Promise<{ data: Message }> {
  const payload = {
    recipient_id: recipientId,
    body,
    ...options,
  };
  return idempotencyKey
    ? api.post<{ data: Message }>(`${API_V2}/messages`, payload, { headers: { 'Idempotency-Key': idempotencyKey } })
    : api.post<{ data: Message }>(`${API_V2}/messages`, payload);
}

/**
 * 🔴 Sending photos went out through `api.upload()`, which is built on `fetch` — and
 * React Native's `fetch` reports NOTHING while a request body is uploading. So a
 * member attaching three photos on a train saw a spinner with no number, no estimate
 * and no way to stop it, for as long as it took. If it took longer than the shared
 * client's 60-second upload timeout it simply failed, having given no sign of progress
 * to suggest waiting would have helped.
 *
 * `uploadWithProgress` exists precisely for this — real byte progress and a real
 * abort, on `XMLHttpRequest` — and had exactly one caller (the podcast studio). It
 * carries the same Authorization and X-Tenant-Slug handling as the shared client.
 *
 * The signature stays backward compatible: with no `onProgress` and no `signal` the
 * behaviour is unchanged apart from the longer timeout, which is the right timeout for
 * an upload. Audit 2026-09-07, fixed 2026-09-08.
 */
export interface SendAttachmentOptions {
  /** 0–100, integral and monotonic. */
  onProgress?: (percent: number) => void;
  /** Abort handle; rejects with an `UPLOAD_ABORTED` `ApiResponseError` when fired. */
  signal?: AbortSignal;
  idempotencyKey?: string;
}

export async function sendMessageWithAttachments(
  recipientId: number,
  body: string,
  attachments: MessageAttachmentUpload[],
  options: SendMessageOptions = {},
  upload: SendAttachmentOptions = {},
): Promise<{ data: Message }> {
  const formData = new FormData();
  formData.append('recipient_id', String(recipientId));
  formData.append('body', body);
  Object.entries(options).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      formData.append(key, String(value));
    }
  });

  for (const attachment of attachments) {
    await appendMessageAttachmentFile(formData, attachment);
    // attachment_alts[i] describes attachments[i]; blank for a document (AWID report, point 6).
    const type = getMimeType(getUploadFilename(attachment.uri, attachment.name), attachment.mimeType);
    formData.append('attachment_alts[]', type.startsWith('image/') ? (attachment.alt ?? '').trim() : '');
  }

  return uploadWithProgress<{ data: Message }>(`${API_V2}/messages`, formData, {
    onProgress: upload.onProgress,
    signal: upload.signal,
    ...(upload.idempotencyKey ? { idempotencyKey: upload.idempotencyKey } : {}),
  });
}

/**
 * 🔴 `durationSeconds` is not optional in practice — send it.
 *
 * The server stores `max(1, duration)` (`app/Core/AudioUploader.php`) and takes `duration`
 * straight from the request. Nothing sent it, so EVERY voice message on the platform was
 * stored as one second long. Measured on a device on 2026-08-22: a recording the sender's own
 * screen had just labelled 0:38 arrived as `audio_duration = 1`.
 *
 * The website has the same gap (`ConversationPage.tsx` appends only `recipient_id` and the
 * blob), which is recorded rather than changed from here.
 */
export async function sendVoiceMessage(
  recipientId: number,
  uri: string,
  options: SendMessageOptions = {},
  durationSeconds?: number,
  idempotencyKey?: string,
): Promise<{ data: Message }> {
  const formData = new FormData();
  formData.append('recipient_id', String(recipientId));
  if (typeof durationSeconds === 'number' && durationSeconds > 0) {
    formData.append('duration', String(Math.round(durationSeconds)));
  }
  Object.entries(options).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      formData.append(key, String(value));
    }
  });
  await appendMessageVoiceFile(formData, uri);

  return idempotencyKey
    ? api.upload<{ data: Message }>(`${API_V2}/messages/voice`, formData, { headers: { 'Idempotency-Key': idempotencyKey } })
    : api.upload<{ data: Message }>(`${API_V2}/messages/voice`, formData);
}

function getUploadFilename(uri: string, providedName?: string | null): string {
  if (providedName?.trim()) return providedName.trim();
  const cleanUri = uri.split('?')[0] ?? uri;
  const lastSegment = cleanUri.split('/').pop();
  return lastSegment && lastSegment.includes('.') ? lastSegment : 'message-attachment.jpg';
}

function getMimeType(filename: string, fallback?: string | null): string {
  if (fallback?.includes('/')) return fallback;
  const extension = filename.split('.').pop()?.toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'heic') return 'image/heic';
  if (extension === 'heif') return 'image/heif';
  return 'image/jpeg';
}

async function appendMessageAttachmentFile(formData: FormData, attachment: MessageAttachmentUpload): Promise<void> {
  const filename = getUploadFilename(attachment.uri, attachment.name);

  if (Platform.OS === 'web') {
    const response = await fetch(attachment.uri);
    const blob = await response.blob();
    const type = getMimeType(filename, attachment.mimeType ?? blob.type);
    if (typeof File !== 'undefined') {
      formData.append('attachments[]', new File([blob], filename, { type }));
      return;
    }
    formData.append('attachments[]', blob, filename);
    return;
  }

  const type = getMimeType(filename, attachment.mimeType);
  formData.append('attachments[]', { uri: attachment.uri, name: filename, type } as unknown as Blob);
}

async function appendMessageVoiceFile(formData: FormData, uri: string): Promise<void> {
  const filename = getUploadFilename(uri, 'voice-message.m4a');

  if (Platform.OS === 'web') {
    const response = await fetch(uri);
    const blob = await response.blob();
    if (typeof File !== 'undefined') {
      formData.append('voice_message', new File([blob], filename, { type: blob.type || 'audio/mp4' }));
      return;
    }
    formData.append('voice_message', blob, filename);
    return;
  }

  formData.append('voice_message', { uri, name: filename, type: 'audio/mp4' } as unknown as Blob);
}
