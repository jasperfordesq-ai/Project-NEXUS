// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dismissThreadNotifications } from '@/lib/notifications';
import {
  AccessibilityInfo,
  AppState,
  FlatList,
  Platform,
  RefreshControl,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from '@/lib/haptics';
import { Spinner, Surface } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';

import { useTranslation } from 'react-i18next';
import { deleteMessage, displayName, getMessagingRestrictionStatus, getOrCreateThread, getThread, markConversationRead, sendMessage, sendMessageWithAttachments, sendVoiceMessage as sendVoiceMessageApi, threadCursorFor, toggleMessageReaction, updateMessage, type Message, type MessageAttachment, type MessageListResponse, type MessagingRestrictionStatus, type SendMessageOptions } from '@/lib/api/messages';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useThreadPolling } from '@/lib/hooks/useThreadPolling';
import { useRealtimeContext, type MessageReadEvent } from '@/lib/context/RealtimeContext';
import { readEventCovers } from '@/lib/messages/readReceipts';
import { spokenContent } from '@/lib/messages/bubbleLabel';
import { compareMessages, mergeRefreshedPage, newestMessageId, oldestMessageId, upsertMessages } from '@/lib/messages/mergeThread';
import { parsePositiveInt, resolveMessageThreadContext, resolveThreadContext } from '@/lib/messages/threadContext';
import ActionSheet from '@/components/ui/ActionSheet';
import ReportMemberSheet from '@/components/ReportMemberSheet';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { useTypingSender, type TypingSender } from '@/lib/hooks/useTypingSender';
import DateSeparator from '@/components/messages/DateSeparator';
import JumpToLatest from '@/components/messages/JumpToLatest';
import MessageBubble from '@/components/messages/MessageBubble';
import PendingPhotos, { type PendingAttachment } from '@/components/messages/PendingPhotos';
import PhotoViewer from '@/components/messages/PhotoViewer';
import ReactionRow from '@/components/messages/ReactionRow';
import { ReviewNoticeBar, ReviewNoticeText } from '@/components/messages/ReviewNotice';
import { RestrictionNotice, SafeguardingNotice } from '@/components/messages/SafeguardingNotice';
import ThreadContextLine from '@/components/messages/ThreadContextLine';
import ThreadHeader from '@/components/messages/ThreadHeader';
import { CenteredState, ThreadShell } from '@/components/messages/ThreadStates';
import TypingRow from '@/components/messages/TypingRow';
import VoiceComposerBar from '@/components/messages/VoiceComposerBar';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import { MESSAGE_EDIT_WINDOW_MS } from '@/lib/messages/reactions';
import { buildThreadRows, type ThreadRow } from '@/lib/messages/threadRows';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { ApiResponseError } from '@/lib/api/client';
import { openAuthenticatedMessageMedia } from '@/lib/messageMedia';
import { describeApiError } from '@/lib/api/describeApiError';
import { isUploadAborted } from '@/lib/api/uploadWithProgress';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import AccentIcon from '@/components/ui/AccentIcon';
import DraftStorageWarning from '@/components/ui/DraftStorageWarning';
import { withRouteGate } from '@/components/withRouteGate';
import { completeMessageOperation, reserveMessageOperation } from '@/lib/messageOperation';
import {
  clearCreationDraft,
  saveCreationDraft,
  type CreationDraftScope,
} from '@/lib/creationDraftStore';
import { resolveMessageDraftScope } from '@/lib/messageDraftScope';
import {
  existingMessageDraftMedia,
  isManagedMessageDraftMedia,
  removeMessageDraftMedia,
  removeMessageDraftMediaBatch,
  removeTransientMessageMedia,
  retainMessageDraftMedia,
} from '@/lib/messageDraftMedia';

const MAX_ATTACHMENTS = 5;
/** The server's limit. The member is told how much is left once they come near it. */
const MAX_MESSAGE_LENGTH = 10_000;
const LENGTH_WARNING_FROM = 9_000;
/** Refusals the conversation itself explains, with a way to ask for help: read it again. */
const SAFEGUARDING_CODES = new Set(['VETTING_REQUIRED', 'SAFEGUARDING_CONTACT_RESTRICTED']);

/** What was typed after Send was tapped. Text that no longer starts with what was sent is all new. */
function textAddedSince(sent: string, now: string): string {
  if (now === sent) return '';
  return now.startsWith(sent) ? now.slice(sent.length).trimStart() : now;
}

type FailedMessageDraft = { body: string; attachments: PendingAttachment[] };
type PendingVoiceDraft = { uri: string; durationSeconds: number };
type PersistedMessageDraft = { text: string; attachments?: PendingAttachment[]; failedDrafts?: FailedMessageDraft[]; voice?: PendingVoiceDraft | null };

function ThreadScreen() {
  const params = useLocalSearchParams<{ id?: string | string[]; recipientId?: string | string[] }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  const routeIdentity = firstParam(params.recipientId) || firstParam(params.id) || 'invalid';
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${routeIdentity}`}>
      <ThreadScreenInner />
    </ModalErrorBoundary>
  );
}

function ThreadScreenInner() {
  const { t } = useTranslation(['messages', 'common']);
  const { id, recipientId, listing, context_type, context_id } = useLocalSearchParams<{
    id?: string | string[];
    recipientId?: string | string[];
    listing?: string | string[];
    context_type?: string | string[];
    context_id?: string | string[];
  }>();
  const { user: authUser } = useAuth();
  const { tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const bottomInset = useBottomInset();
  const { subscribeToConversation, refreshCounts, recoveryVersion = 0 } = useRealtimeContext();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const unknownMemberLabel = t('unknownMember');

  const rawRecipientId = firstParam(recipientId);
  const rawConversationId = firstParam(id);
  const directRecipientId = Number(rawRecipientId);
  const conversationId = Number(rawConversationId);
  const isNewConversation = Number.isFinite(directRecipientId) && directRecipientId > 0;
  const threadLookupId = isNewConversation ? directRecipientId : conversationId;
  const isValidId = Number.isFinite(threadLookupId) && threadLookupId > 0;
  const safeThreadLookupId = isValidId ? threadLookupId : 0;
  /*
    🔴 F-118: a deep link (nexus://messages/new/42?name=…) used to title the conversation
    with its `?name=` — whatever the link's author typed, so a stranger's thread could be
    headed "Community Coordinator". Only the server's description of the other member
    names the thread; until it answers, the title is the generic placeholder. The URL's
    name is deliberately not read at all (the same rule as the wallet recipient, B/F-02).
  */
  const [resolvedTitle, setResolvedTitle] = useState<string | null>(null);
  const threadTitle = resolvedTitle || t('threadTitle');
  const listingId = parsePositiveInt(firstParam(listing));
  const contextType = firstParam(context_type);
  const contextId = parsePositiveInt(firstParam(context_id));
  const messageDraftScope = useMemo<CreationDraftScope | null>(() => {
    const tenantIdentity = tenant?.id ?? tenant?.slug;
    if (!tenantIdentity || !authUser?.id || !isValidId) return null;
    const routeContext = isNewConversation && (listingId || contextType || contextId)
      ? `recipient:${safeThreadLookupId}:listing:${listingId ?? 0}:context:${contextType ?? 'none'}:${contextId ?? 0}`
      : `conversation:${safeThreadLookupId}`;
    return {
      kind: 'message',
      tenantId: tenantIdentity,
      userId: authUser.id,
      contextId: routeContext,
    };
  }, [authUser?.id, contextId, contextType, isNewConversation, isValidId, listingId, safeThreadLookupId, tenant?.id, tenant?.slug]);
  const messageDraftScopeRef = useRef(messageDraftScope);
  messageDraftScopeRef.current = messageDraftScope;
  const legacyMessageDraftScope = useMemo<CreationDraftScope | null>(() => (
    messageDraftScope && !listingId && !contextType && !contextId
      ? { ...messageDraftScope, contextId: `recipient:${safeThreadLookupId}:listing:0:context:none:0` }
      : null
  ), [messageDraftScope, listingId, contextType, contextId, safeThreadLookupId]);
  const draftScopeResolutionRef = useRef<Promise<{ scope: CreationDraftScope; draft: PersistedMessageDraft | null }> | null>(null);

  const [messages, setMessages] = useState<Message[]>([]);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  // The newest message on screen when the last whole page was asked for (see mergeRefreshedPage).
  const newestWhenAskedRef = useRef<number | null>(null);

  const loadNewestPage = () => {
    newestWhenAskedRef.current = newestMessageId(messagesRef.current);
    return isNewConversation ? getOrCreateThread(safeThreadLookupId) : getThread(safeThreadLookupId);
  };
  const { data, isLoading, error, errorStatus, refresh } = useApi(
    loadNewestPage,
    [safeThreadLookupId, isNewConversation],
    { enabled: isValidId },
  );
  // The other member, as the server describes them — the deep link may have carried no
  // name, and never carries an avatar (B/F-20). A later look at the conversation is newer.
  const [polled, setPolled] = useState<{ after: typeof data; conversation: MessageListResponse['meta']['conversation'] } | null>(null);
  const conversation = (polled?.after === data ? polled?.conversation : null) ?? data?.meta?.conversation;
  const otherUser = conversation?.other_user;
  useEffect(() => {
    if (!otherUser) return;
    const name = displayName(otherUser, '');
    if (name) setResolvedTitle(name);
  }, [otherUser]);

  const messageThreadContext = useMemo(() => resolveMessageThreadContext(data?.data), [data?.data]);
  const threadContext = useMemo(
    () => resolveThreadContext(listingId, contextType, contextId) ?? messageThreadContext,
    [contextId, contextType, listingId, messageThreadContext],
  );

  /*
    🔴 S3-13: the thread fetched ONE page (the server sends 50) and offered no way back, so
    a long conversation was silently truncated with nothing on screen to say so. The API has
    always accepted a cursor and returned `meta.has_more`. Older pages join the one list, so
    an edit, a deletion or a reaction reaches a message whichever page it came from.
  */
  const [earlierCursor, setEarlierCursor] = useState<string | null>(null);
  const earlierCursorRef = useRef(earlierCursor);
  earlierCursorRef.current = earlierCursor;
  const [isLoadingEarlier, setIsLoadingEarlier] = useState(false);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const sendInFlightRef = useRef(false);
  const inputTextRef = useRef(inputText);
  const draftHydratedRef = useRef(false);
  const draftChangedRef = useRef(false);
  const draftDiscardedRef = useRef(false);
  const hadPersistedDraftRef = useRef(false);
  const [isFocused, setIsFocused] = useState(true);
  const isFocusedRef = useRef(true);
  const appActiveRef = useRef(AppState.currentState === 'active');
  const [isAppActive, setIsAppActive] = useState(appActiveRef.current);
  const recoveredVersionRef = useRef(recoveryVersion);
  // Bumped when the app returns from the background, so the thread catches up even when
  // realtime is down or has not resubscribed (recoveryVersion only moves on resubscription),
  // and when a live event was too long to carry its text.
  const [resumeVersion, setResumeVersion] = useState(0);
  const recoveredResumeRef = useRef(0);
  const wasInBackgroundRef = useRef(AppState.currentState === 'background');
  const [messagingRestriction, setMessagingRestriction] = useState<MessagingRestrictionStatus | null>(null);
  // The server's own words when it refused a send; the status check only ever gives staff notes.
  const [refusalReason, setRefusalReason] = useState<string | null>(null);
  const [restrictionVersion, setRestrictionVersion] = useState(0);
  // Scrolled well up: the way back down is offered even when nothing new has arrived.
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [isPulling, setIsPulling] = useState(false);
  const [openPhoto, setOpenPhoto] = useState<MessageAttachment | null>(null);
  const openExternalUrl = useOpenExternalUrl();
  useEffect(() => {
    if (!isLoading) setIsPulling(false);
  }, [isLoading]);
  /*
    Messages that arrived while the member was reading older history (or while the screen
    was covered). Shown as a "N new messages" pill; cleared when they reach the bottom.
  */
  const [unseenCount, setUnseenCount] = useState(0);
  // Counts live reaction events, so a toggle knows whether one overtook its own answer.
  const liveReactionsRef = useRef(0);
  const isNearBottomRef = useRef(true);
  /*
    The other member is typing. Cleared when they stop, when their message lands, and
    after 5 s regardless — a lost "stopped" must not leave them typing for ever.
  */
  const [otherTyping, setOtherTyping] = useState(false);
  const typingClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setOtherTypingState = useCallback((typing: boolean) => {
    if (typingClearTimerRef.current) {
      clearTimeout(typingClearTimerRef.current);
      typingClearTimerRef.current = null;
    }
    setOtherTyping(typing);
    if (typing) {
      typingClearTimerRef.current = setTimeout(() => {
        typingClearTimerRef.current = null;
        setOtherTyping(false);
      }, 5_000);
    }
  }, []);
  useEffect(() => () => {
    if (typingClearTimerRef.current) clearTimeout(typingClearTimerRef.current);
  }, []);
  // Assigned once the recipient is known (below); the text handler is declared earlier.
  const typingSenderRef = useRef<TypingSender | null>(null);
  /*
    🔴 Which message shows the 👍 ❤️ 😂 ⋯ quick-react row. It used to be EVERY message: the
    row was as tall as the bubble it belonged to, so a thread showed three messages per
    screen and read as a wall of buttons (emulator, 2026-09-05). Tap a bubble to reveal
    the row for that message only; long-press opens the options sheet directly.
  */
  const [quickReactFor, setQuickReactFor] = useState<number | null>(null);
  const toggleQuickReact = useCallback((messageId: number) => {
    setQuickReactFor((current) => (current === messageId ? null : messageId));
  }, []);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [failedDrafts, setFailedDrafts] = useState<FailedMessageDraft[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceUri, setVoiceUri] = useState<string | null>(null);
  const [draftStorageFailed, setDraftStorageFailed] = useState(false);
  const voiceUriRef = useRef<string | null>(null);
  const recordingSecondsRef = useRef(0);
  const discardActiveVoiceRecordingRef = useRef<(() => Promise<void>) | null>(null);
  const attachmentsRef = useRef(pendingAttachments);
  const failedDraftsRef = useRef(failedDrafts);
  attachmentsRef.current = pendingAttachments;
  failedDraftsRef.current = failedDrafts;
  inputTextRef.current = inputText;
  voiceUriRef.current = voiceUri;
  recordingSecondsRef.current = recordingSeconds;

  const writeCurrentMessageDraft = useCallback(async (force = false): Promise<boolean> => {
    if (!messageDraftScope || draftDiscardedRef.current || (!draftHydratedRef.current && !force)) return true;
    const resolvedScope = (await draftScopeResolutionRef.current)?.scope ?? messageDraftScope;
    const text = inputTextRef.current;
    const attachments = attachmentsRef.current.filter((item) => isManagedMessageDraftMedia(item.uri));
    const retainedFailedDrafts = failedDraftsRef.current
      .map((draft) => ({
        body: draft.body,
        attachments: draft.attachments.filter((item) => isManagedMessageDraftMedia(item.uri)),
      }))
      .filter((draft) => draft.body.length > 0 || draft.attachments.length > 0);
    const voice = voiceUriRef.current && isManagedMessageDraftMedia(voiceUriRef.current)
      ? { uri: voiceUriRef.current, durationSeconds: recordingSecondsRef.current }
      : null;
    if (text.length > 0 || attachments.length > 0 || retainedFailedDrafts.length > 0 || voice) {
      const saved = await saveCreationDraft<PersistedMessageDraft>(resolvedScope, {
        text,
        attachments,
        failedDrafts: retainedFailedDrafts,
        voice,
      });
      if (saved) hadPersistedDraftRef.current = true;
      return saved;
    }
    if (!hadPersistedDraftRef.current) return true;
    const cleared = await clearCreationDraft(resolvedScope);
    if (cleared) hadPersistedDraftRef.current = false;
    return cleared;
  }, [messageDraftScope]);

  const persistMessageDraft = useCallback(async (): Promise<boolean> => {
    // The submitted payload remains the recovery source while a send is unresolved.
    if (sendInFlightRef.current) return true;
    const saved = await writeCurrentMessageDraft();
    if (recordingMountedRef.current && messageDraftScopeRef.current === messageDraftScope) setDraftStorageFailed(!saved);
    return saved;
  }, [messageDraftScope, writeCurrentMessageDraft]);

  const discardPersistedMessageDraft = useCallback(async (): Promise<boolean> => {
    draftDiscardedRef.current = true;
    if (!messageDraftScope) return true;
    const resolvedScope = (await draftScopeResolutionRef.current)?.scope ?? messageDraftScope;
    const cleared = await clearCreationDraft(resolvedScope);
    if (cleared) {
      hadPersistedDraftRef.current = false;
      const ownedUris = [
        ...attachmentsRef.current.map((item) => item.uri),
        ...failedDraftsRef.current.flatMap((draft) => draft.attachments.map((item) => item.uri)),
        ...(voiceUriRef.current ? [voiceUriRef.current] : []),
      ];
      await discardActiveVoiceRecordingRef.current?.();
      await removeMessageDraftMediaBatch(ownedUris);
      return true;
    }
    draftDiscardedRef.current = false;
    showToast({
      title: t('common:errors.alertTitle'),
      description: t('common:errors.generic'),
      variant: 'danger',
    });
    return false;
  }, [messageDraftScope, showToast, t]);

  const handleInputTextChange = useCallback((text: string) => {
    draftChangedRef.current = true;
    inputTextRef.current = text;
    setInputText(text);
    typingSenderRef.current?.onTextChange(text);
  }, []);

  useUnsavedChangesGuard({
    isDirty: Boolean(inputText || pendingAttachments.length || failedDrafts.length || isRecording || voiceUri),
    isSaving: isSending,
    confirm,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
    onDiscard: discardPersistedMessageDraft,
  });
  /*
    🔴 A photo upload showed a spinner with no number, no estimate and no way out: the
    shared client is built on `fetch`, which reports nothing at all while a body is
    going out. On a train that is minutes of "is this working?" with force-quitting the
    app as the only escape. `uploadWithProgress` gives real byte progress and a real
    abort; it existed with one caller. Audit 2026-09-07, fixed 2026-09-08.
  */
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const cancelUpload = useCallback(() => {
    uploadAbortRef.current?.abort();
  }, []);
  const [optionsMessage, setOptionsMessage] = useState<Message | null>(null);
  // A received message the member is reporting to the community's coordinators.
  const [reportingMessage, setReportingMessage] = useState<Message | null>(null);
  const openMessageReport = useCallback((message: Message) => {
    setOptionsMessage(null);
    setReportingMessage(message);
  }, []);
  const flatListRef = useRef<FlatList<ThreadRow>>(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recordingRef = useRef<typeof audioRecorder | null>(null);
  const finalizeVoiceRecordingRef = useRef<(() => Promise<void>) | null>(null);
  const recordingStartRef = useRef(false);
  const recordingMountedRef = useRef(true);
  const recordingTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Once the conversation is open, its "new message" alerts in the tray have done their
  // job: clear them so five pushes from one member do not outlive the reply (push audit,
  // 2026-10-18), however it was opened, and again on coming back to it from the background.
  // Matched by the server's thread_id and by the /messages/<id> link.
  useEffect(() => {
    if (!isValidId || !isFocused || !isAppActive) return;
    void dismissThreadNotifications(String(safeThreadLookupId));
  }, [isAppActive, isFocused, isValidId, safeThreadLookupId]);

  const currentUserId = authUser?.id;
  const complete = useCallback((message: Message): Message => ({
    ...message,
    is_own: message.is_own ?? (currentUserId != null && message.sender_id === currentUserId),
    sender: message.sender ?? { id: message.sender_id ?? 0, first_name: null, last_name: null, avatar_url: null },
  }), [currentUserId]);

  /*
    Every message this screen has been given, from any source. Live updates, polling and a
    refresh can all bring the same one; it is announced and counted once.
  */
  const seenIdsRef = useRef<Set<number> | null>(null);
  /*
    🔴 The newest message up to which the server has told us everything. A message this phone
    has just sent, or one from a live event, does not move it: another may have been stored just
    before it that never reached this screen, and asking from there would skip it for good.
  */
  const confirmedIdRef = useRef<number | null>(null);
  const confirmUpTo = useCallback((incoming: readonly Message[]) => {
    const newest = newestMessageId(incoming);
    if (newest !== null && newest > (confirmedIdRef.current ?? -Infinity)) confirmedIdRef.current = newest;
  }, []);
  const noteArrivals = useCallback((incoming: readonly Message[]) => {
    const seen = seenIdsRef.current;
    // Null until the first page is in: that is the conversation being opened, not news.
    if (!seen) return;
    seenIdsRef.current = new Set([...seen, ...incoming.map((message) => message.id)]);
    // An older one is history that has only now come into view (another was removed, or it was edited).
    const confirmed = confirmedIdRef.current ?? -Infinity;
    const arrivals = incoming.filter((message) => (
      !message.is_own && !message.is_deleted && message.id > confirmed && !seen.has(message.id)
    ));
    if (arrivals.length === 0) return;
    const visible = isFocusedRef.current && appActiveRef.current;
    if (visible) {
      const latest = arrivals[arrivals.length - 1];
      AccessibilityInfo.announceForAccessibility(arrivals.length === 1
        ? t('thread.incoming', { name: displayName(latest.sender, unknownMemberLabel), text: spokenContent(latest, t) })
        : t('thread.newMessages', { count: arrivals.length }));
    }
    // Not on screen, or on screen but reading older history: offer a way down to them.
    if (!visible || !isNearBottomRef.current) setUnseenCount((count) => count + arrivals.length);
  }, [t, unknownMemberLabel]);

  /*
    🔴 A refresh used to REPLACE the list and throw the older pages away, so pulling to
    refresh, or simply coming back to the app, moved the reader to the end. The newest page is
    now merged in: see lib/messages/mergeThread.ts.
  */
  const hasEarlierPagesRef = useRef(false);
  const syncedAtRef = useRef<string | null>(null);
  const applyNewestPage = useCallback((page: MessageListResponse, newestIdWhenAsked: number | null) => {
    const incoming = (page.data ?? []).map(complete).sort(compareMessages);
    if (seenIdsRef.current) noteArrivals(incoming);
    else seenIdsRef.current = new Set(incoming.map((message) => message.id));
    const hasMore = Boolean(page.meta?.has_more);
    setMessages((loaded) => mergeRefreshedPage(loaded, { messages: incoming, hasMore, newestIdWhenAsked }));
    const confirmed = confirmedIdRef.current;
    confirmUpTo(incoming);
    if (!page.meta) return;
    syncedAtRef.current = page.meta.synced_at ?? syncedAtRef.current;
    // Keep the place "Load earlier" had reached, unless so much arrived that there is a gap
    // between this page and what is on screen: then it starts from here and fills the gap.
    const leavesGap = confirmed !== null && incoming.every((message) => message.id > confirmed);
    if (!hasEarlierPagesRef.current || (hasMore && leavesGap)) setEarlierCursor(hasMore ? page.meta.cursor : null);
  }, [complete, confirmUpTo, noteArrivals]);

  // Each answer once: applying an old one again would undo what has happened since.
  const appliedDataRef = useRef<typeof data>(null);
  useEffect(() => {
    if (!isValidId || !data?.data || appliedDataRef.current === data) return;
    appliedDataRef.current = data;
    applyNewestPage(data, newestWhenAskedRef.current);
  }, [applyNewestPage, data, isValidId]);

  const loadEarlier = useCallback(async () => {
    if (!earlierCursor || isLoadingEarlier || !isValidId) return;
    setIsLoadingEarlier(true);
    try {
      const response = await getThread(safeThreadLookupId, earlierCursor);
      const older = (response.data ?? []).map(complete);
      hasEarlierPagesRef.current = true;
      seenIdsRef.current = new Set([...(seenIdsRef.current ?? []), ...older.map((message) => message.id)]);
      setMessages((loaded) => upsertMessages(loaded, older));
      setEarlierCursor(response.meta?.has_more ? response.meta.cursor : null);
    } catch (err) {
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('thread.loadEarlierFailed')),
        variant: 'danger',
      });
    } finally {
      setIsLoadingEarlier(false);
    }
  }, [complete, earlierCursor, isLoadingEarlier, isValidId, safeThreadLookupId, showToast, t]);

  // Day chips and bubble grouping are derived, never stored; the list renders these rows.
  const threadRows = useMemo(
    () => buildThreadRows(messages, { now: Date.now(), t }),
    [t, messages],
  );
  /*
    A deletion for both sides leaves a line in its place. Nothing is left to edit, react to,
    copy or look at.
  */
  const removeLocally = useCallback((messageId: number, scope: 'self' | 'everyone') => {
    setMessages((loaded) => (scope === 'self'
      ? loaded.filter((message) => message.id !== messageId)
      : loaded.map((message) => (message.id === messageId
        ? { ...message, body: '', content: undefined, is_deleted: true, reactions: {}, my_reactions: [], attachments: [], audio_url: null }
        : message))));
    setEditingMessage((current) => (current?.id === messageId ? null : current));
    setOptionsMessage((current) => (current?.id === messageId ? null : current));
    setQuickReactFor((current) => (current === messageId ? null : current));
  }, []);

  // Fetching a thread marks it read server-side (MessagesController::show calls
  // markAsRead), so the badge is now stale by however many messages this
  // conversation held. Force a re-read rather than waiting out the throttle —
  // the member is watching the tab bar as they come back out of the thread.
  useEffect(() => {
    if (!isValidId || !data?.data) return;
    refreshCounts(true);
  }, [data, isValidId, refreshCounts]);

  /*
    Follow the conversation only when the member is already at the bottom, or when the new
    message is their own. A member reading something older used to be yanked to the end by
    every incoming message (audit 2026-09-07, B/F-12). `maintainVisibleContentPosition` on
    the list handles the other direction — older messages loading above the first visible
    one no longer move it.
  */
  const readerHasScrolledRef = useRef(false);
  const [preserveHistoryPosition, setPreserveHistoryPosition] = useState(false);
  const messageContentHeightRef = useRef(0);
  const followMessageLayout = useCallback(() => {
    if (isNearBottomRef.current) {
      // Use measured content rather than FlatList's estimated last-item offset;
      // native scrolling clamps this to the bottom of the viewport.
      flatListRef.current?.scrollToOffset({ offset: messageContentHeightRef.current, animated: false });
    }
  }, []);
  const lastMessage = messages[messages.length - 1];
  useEffect(() => {
    // Keyed on the LAST message, not on how many there are: older pages arriving above must
    // not send a reader to the end because the newest message happens to be their own.
    if (lastMessage?.id === undefined) return;
    if (!isNearBottomRef.current && !lastMessage.is_own) return;
    isNearBottomRef.current = true;
    readerHasScrolledRef.current = false;
    setPreserveHistoryPosition(false);
    setIsScrolledUp(false);
    setUnseenCount((count) => (count === 0 ? count : 0));
    const timer = setTimeout(() => {
      followMessageLayout();
    }, 80);
    return () => clearTimeout(timer);
  }, [lastMessage?.id, lastMessage?.is_own, followMessageLayout]);

  /*
    🔴 RECEIVING and ACKNOWLEDGING are separate things, and were not (audit 2026-09-06,
    F09).

    This screen subscribes in a plain effect rather than a focus-scoped one, deliberately:
    a message that arrives while the member is looking at the conversation's linked listing
    or event should already be in the thread when they come back. But the handler ALSO
    marked every incoming message read - locally and on the server - and its mere existence
    told the realtime provider a viewer had taken the message, so the unread badge never
    rose. Following the "Regarding" card pushes a screen ON TOP of a thread that stays
    mounted, so a member who could not see the message was recorded as having read it and
    got no badge to tell them otherwise.

    Receiving now happens whatever is on screen; acknowledging happens only when this
    screen is focused AND the app is in the foreground. The handler returns whether that
    was true, which is what now decides the badge - see `MessageHandler` in
    lib/context/RealtimeContext.tsx.
  */
  useEffect(() => {
    let active = true;
    draftHydratedRef.current = false;
    draftChangedRef.current = false;
    draftDiscardedRef.current = false;
    hadPersistedDraftRef.current = false;
    setDraftStorageFailed(false);

    if (!messageDraftScope) {
      draftHydratedRef.current = true;
      return () => { active = false; };
    }

    const resolution = resolveMessageDraftScope<PersistedMessageDraft>(messageDraftScope, legacyMessageDraftScope, isNewConversation);
    draftScopeResolutionRef.current = resolution;
    void resolution
      .then(async ({ draft }) => {
        if (!active) return;
        const savedText = typeof draft?.text === 'string' ? draft.text : '';
        const restoreExisting = async (items: PendingAttachment[] | undefined) => {
          const checked = await Promise.all((items ?? []).map(async (item) => (
            await existingMessageDraftMedia(item.uri) ? item : null
          )));
          return checked.filter((item): item is PendingAttachment => item !== null);
        };
        const restoredAttachments = await restoreExisting(draft?.attachments);
        const restoredVoice = draft?.voice && await existingMessageDraftMedia(draft.voice.uri) ? draft.voice : null;
        const restoredFailed = await Promise.all((draft?.failedDrafts ?? []).map(async (failed) => ({
          body: typeof failed.body === 'string' ? failed.body : '',
          attachments: await restoreExisting(failed.attachments),
        })));
        if (!active) return;
        const usableFailed = restoredFailed.filter((failed) => failed.body.length > 0 || failed.attachments.length > 0);
        const expectedMediaCount = (draft?.attachments?.length ?? 0) + (draft?.voice ? 1 : 0)
          + (draft?.failedDrafts ?? []).reduce((count, failed) => count + (failed.attachments?.length ?? 0), 0);
        const restoredMediaCount = restoredAttachments.length + (restoredVoice ? 1 : 0)
          + usableFailed.reduce((count, failed) => count + failed.attachments.length, 0);
        hadPersistedDraftRef.current = Boolean(draft);
        if (!draftChangedRef.current) {
          inputTextRef.current = savedText;
          setInputText(savedText);
          attachmentsRef.current = restoredAttachments;
          setPendingAttachments(restoredAttachments);
          failedDraftsRef.current = usableFailed;
          setFailedDrafts(usableFailed);
          voiceUriRef.current = restoredVoice?.uri ?? null;
          recordingSecondsRef.current = restoredVoice?.durationSeconds ?? 0;
          setVoiceUri(restoredVoice?.uri ?? null);
          setRecordingSeconds(restoredVoice?.durationSeconds ?? 0);
          if (expectedMediaCount !== restoredMediaCount) void writeCurrentMessageDraft(true);
        }
      })
      .catch(() => null)
      .finally(() => {
        if (!active) return;
        draftHydratedRef.current = true;
        if (draftChangedRef.current) void persistMessageDraft();
      });

    return () => { active = false; };
  }, [messageDraftScope, legacyMessageDraftScope, isNewConversation, persistMessageDraft, writeCurrentMessageDraft]);

  useEffect(() => {
    if (!draftHydratedRef.current || editingMessage || !isFocused || !appActiveRef.current || isSending) return undefined;
    const timer = setTimeout(() => { void persistMessageDraft(); }, 300);
    return () => clearTimeout(timer);
  }, [editingMessage, failedDrafts, inputText, isFocused, isSending, pendingAttachments, persistMessageDraft, voiceUri]);

  useFocusEffect(
    useCallback(() => {
      isFocusedRef.current = true;
      setIsFocused(true);
      draftDiscardedRef.current = false;
      return () => {
        if (!draftDiscardedRef.current) void persistMessageDraft();
        isFocusedRef.current = false;
        setIsFocused(false);
      };
    }, [persistMessageDraft]),
  );

  useEffect(() => {
    // GET thread also marks it read: defer recovery while covered/backgrounded
    // and while a local send is still resolving its optimistic message.
    if (!isFocused || !isAppActive || !isValidId || isSending
      || (recoveredVersionRef.current === recoveryVersion && recoveredResumeRef.current === resumeVersion)) return;
    recoveredVersionRef.current = recoveryVersion;
    recoveredResumeRef.current = resumeVersion;
    refresh();
  }, [isFocused, isAppActive, isValidId, isSending, recoveryVersion, resumeVersion, refresh]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (appActiveRef.current && next !== 'active' && isFocusedRef.current) {
        // Finalize into the managed draft directory before Android/iOS can suspend or
        // kill us. A raw recorder file lives in the Expo cache and is not a draft.
        void (async () => {
          if (recordingRef.current) await finalizeVoiceRecordingRef.current?.();
          await persistMessageDraft();
        })();
      }
      // Only a real return from the background counts, not an 'inactive' blip (system
      // dialog, notification shade) where nothing could have been missed. An iPhone passes
      // through 'inactive' on the way back, so the background is remembered until then.
      if (next === 'background') wasInBackgroundRef.current = true;
      if (next === 'active' && wasInBackgroundRef.current) {
        wasInBackgroundRef.current = false;
        setResumeVersion((version) => version + 1);
      }
      appActiveRef.current = next === 'active';
      setIsAppActive(next === 'active');
    });
    return () => subscription.remove();
  }, [persistMessageDraft]);

  useEffect(() => {
    if (!isValidId || !safeThreadLookupId) return undefined;
    return subscribeToConversation(safeThreadLookupId, {
      message: (incoming) => {
        // Read from refs, not from captured values: this handler is registered once and has
        // to know whether the member can see the screen NOW, not when it subscribed.
        const visible = isFocusedRef.current && appActiveRef.current;
        if (incoming.is_own) {
          /*
            The server does not echo a message to the sender's own phone, but a second
            device of the member's does arrive here as own — and so would a future echo. If
            an optimistic bubble is still waiting for the POST with the same content, the
            echo IS that message: replace the bubble rather than showing it twice. Never
            force `is_read` on an own message: that is the other member's tick to earn.
          */
          setMessages((loaded) => upsertMessages(loaded, [{ ...incoming, is_own: true }]));
          if (incoming.is_truncated) setResumeVersion((version) => version + 1);
          return true;
        }
        // Their message has landed, so they are no longer typing it.
        setOtherTypingState(false);
        const arrived = complete(incoming);
        noteArrivals([arrived]);
        setMessages((loaded) => upsertMessages(loaded, [visible ? { ...arrived, is_read: true } : arrived]));
        // Too long for a live event, which carried only the start: fetch the rest. Waits until
        // the member can see the screen, because reading the conversation marks it read.
        if (incoming.is_truncated) setResumeVersion((version) => version + 1);
        if (visible) {
          void markConversationRead(safeThreadLookupId)
            .then(() => refreshCounts(true))
            .catch(() => null);
        }
        // An own message never counted towards the badge. One from the other side counts
        // unless a thread the member can actually see has just shown it to them.
        return visible;
      },
      read: (event: MessageReadEvent) => {
        // The other member read what we sent: flip the ticks in scope.
        setMessages((loaded) => loaded.map((message) => {
          if (!message.is_own || message.is_read || message.local_status === 'sending') return message;
          if (!readEventCovers(event, message.id)) return message;
          return { ...message, is_read: true, read_at: event.read_at ?? message.read_at ?? new Date().toISOString() };
        }));
      },
      typing: (event) => {
        setOtherTypingState(event.is_typing);
      },
      updated: (event) => {
        // A body the server had to cut is not worth showing; the full row comes with a refetch.
        if (event.is_truncated) {
          setResumeVersion((version) => version + 1);
          return;
        }
        setMessages((loaded) => loaded.map((message) => (
          message.id === event.id && !message.is_deleted
            ? { ...message, body: event.body, is_edited: true, is_truncated: false }
            : message
        )));
      },
      deleted: (event) => {
        // The context only forwards a `self` delete when THIS member did it (elsewhere).
        removeLocally(event.id, event.scope === 'self' ? 'self' : 'everyone');
      },
      reaction: (event) => {
        liveReactionsRef.current += 1;
        // Set, never add: the counts are the server's totals after the toggle.
        setMessages((loaded) => loaded.map((message) => (message.id === event.message_id ? {
          ...message,
          reactions: { ...event.counts },
          // My own toggle from another device keeps the "you reacted" pill honest here too.
          my_reactions: event.actor_id === currentUserId
            ? toggled(message.my_reactions, event.emoji, event.action !== 'removed')
            : message.my_reactions,
        } : message)));
      },
    });
  }, [complete, currentUserId, isValidId, noteArrivals, refreshCounts, removeLocally, safeThreadLookupId, setOtherTypingState, subscribeToConversation]);

  /** One quiet look at the conversation; `full` re-reads the newest page. See useThreadPolling. */
  const lookForNews = useCallback(async (full: boolean) => {
    const confirmed = confirmedIdRef.current;
    if (full || confirmed === null) {
      const newestWhenAsked = newestMessageId(messagesRef.current);
      const page = await getThread(safeThreadLookupId);
      if (!recordingMountedRef.current) return;
      applyNewestPage(page, newestWhenAsked);
      setPolled({ after: data, conversation: page.meta?.conversation });
      return;
    }
    const answer = await getThread(safeThreadLookupId, threadCursorFor(confirmed), {
      direction: 'newer',
      updatedSince: syncedAtRef.current,
    });
    if (!recordingMountedRef.current) return;
    syncedAtRef.current = answer.meta?.synced_at ?? syncedAtRef.current;
    setPolled({ after: data, conversation: answer.meta?.conversation });
    if (!answer.data?.length) return;
    // Changes to messages on earlier pages come too. While those pages are not loaded, showing
    // one would leave a hole under it; "Load earlier" brings it as it now is.
    const oldestLoaded = oldestMessageId(messagesRef.current);
    const incoming = answer.data.map(complete).filter((message) => (
      message.id > confirmed || !earlierCursorRef.current || (oldestLoaded !== null && message.id >= oldestLoaded)
    ));
    noteArrivals(incoming);
    confirmUpTo(incoming);
    // Anything new from the other member is marked read by the effect below, while visible.
    setMessages((loaded) => upsertMessages(loaded, incoming));
  }, [applyNewestPage, complete, confirmUpTo, data, noteArrivals, safeThreadLookupId]);
  useThreadPolling(safeThreadLookupId, isValidId && Boolean(data) && isFocused && isAppActive, isSending, lookForNews);

  /*
    Returning to a thread that took messages while it was covered clears them once, here,
    rather than leaving the member to shake off a stale badge by tapping something. Never
    while the app is in the background: the screen stays focused there, unseen.
  */
  useEffect(() => {
    if (!isFocused || !isAppActive || !isValidId || !safeThreadLookupId) return;
    if (!messages.some((message) => !message.is_own && message.is_read === false)) return;
    setMessages((prev) => prev.map((message) => (message.is_own ? message : { ...message, is_read: true })));
    void markConversationRead(safeThreadLookupId)
      .then(() => refreshCounts(true))
      .catch(() => null);
  }, [isAppActive, isFocused, isValidId, messages, refreshCounts, safeThreadLookupId]);

  useEffect(() => {
    recordingMountedRef.current = true;
    return () => {
    recordingMountedRef.current = false;
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
    }
    void recordingRef.current?.stop().catch(() => null);
    };
  }, []);

  const jumpToLatest = useCallback(() => {
    isNearBottomRef.current = true;
    readerHasScrolledRef.current = false;
    setPreserveHistoryPosition(false);
    setUnseenCount(0);
    setIsScrolledUp(false);
    flatListRef.current?.scrollToEnd({ animated: true });
  }, []);

  const openOtherProfile = useCallback(() => {
    if (!otherUser?.id) return;
    router.push({ pathname: '/(modals)/member-profile', params: { id: String(otherUser.id) } } as never);
  }, [otherUser?.id]);

  const resolvedRecipientId = useMemo(() => {
    if (!isValidId) return null;
    if (isNewConversation && safeThreadLookupId > 0) return safeThreadLookupId;
    if (otherUser?.id) return otherUser.id;
    const incoming = data?.data?.find((message) => !message.is_own);
    return incoming?.sender?.id ?? incoming?.sender_id ?? null;
  }, [data, isNewConversation, isValidId, otherUser?.id, safeThreadLookupId]);

  useEffect(() => {
    if (!isValidId) return undefined;
    let cancelled = false;
    // Asked with the partner so the supporter-view notice is answered for this pair.
    getMessagingRestrictionStatus(resolvedRecipientId)
      .then((response) => {
        if (!cancelled) {
          setMessagingRestriction(response.data);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMessagingRestriction(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isValidId, resolvedRecipientId, restrictionVersion]);

  // Told on opening, before anything is typed. An older server says nothing here; the member
  // then learns it from the refusal, as before.
  const safeguarding = conversation?.safeguarding?.restricted ? conversation.safeguarding : null;
  const isComposerClosed = Boolean(safeguarding) || messagingRestriction?.messaging_disabled === true;
  const recheckRestrictions = useCallback(() => {
    setRefusalReason(null);
    setRestrictionVersion((version) => version + 1);
    refresh();
  }, [refresh]);
  /*
    A refused send also closes the box here, for the older server that says nothing about
    safeguarding. When the conversation says contact is now allowed, that must be asked again:
    the notice with the button has gone, so nothing else on the screen would.
  */
  const wasSafeguardedRef = useRef(false);
  const isSafeguarded = Boolean(safeguarding);
  useEffect(() => {
    if (isSafeguarded) {
      wasSafeguardedRef.current = true;
    } else if (wasSafeguardedRef.current) {
      wasSafeguardedRef.current = false;
      setRefusalReason(null);
      setRestrictionVersion((version) => version + 1);
    }
  }, [isSafeguarded]);

  // Same rule and cause-agnostic wording as the websites: shown unless the
  // community copies nothing AND no supporter may view this conversation, so a
  // reader can never tell which cause applies. Fails towards showing.
  const showReviewNotice = messagingRestriction?.review_notice_required !== false
    || messagingRestriction?.supporter_view_notice_required === true;

  const typingSender = useTypingSender(
    resolvedRecipientId,
    !isComposerClosed && isFocused,
  );
  typingSenderRef.current = typingSender;

  const newConversationOptions = useMemo<SendMessageOptions | undefined>(() => {
    if (!isNewConversation) return undefined;
    const options: SendMessageOptions = {};
    if (listingId) {
      options.listing_id = listingId;
      // An older server keeps only the general pair, so a listing is sent both ways.
      options.context_type = 'listing';
      options.context_id = listingId;
    }
    if (contextType && contextId) {
      options.context_type = contextType;
      options.context_id = contextId;
    }
    return Object.keys(options).length > 0 ? options : undefined;
  }, [contextId, contextType, isNewConversation, listingId]);

  /**
   * Tells the member why a text or a voice message was not sent.
   *
   * 🔴 A refusal is not a failure, and must not invite a retry.
   *
   * The legal-acceptance gate is attached per write route, so sending a message is one of
   * the actions it refuses. `lib/api/client.ts` already opens the acceptance screen
   * centrally for `LEGAL_ACCEPTANCE_REQUIRED` — so the member gets the screen that
   * explains it AND, on top of it, a red "Message failed to send. Tap to retry." Measured
   * on a device 2026-08-22. Retrying changes nothing until they accept, and two
   * simultaneous explanations of the same event is worse than one.
   *
   * The caller has restored what was being sent, so accepting and pressing send loses
   * nothing.
   */
  const reportSendFailure = useCallback((err: unknown, fallback: string) => {
    if (err instanceof ApiResponseError && err.code === 'LEGAL_ACCEPTANCE_REQUIRED') {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    const description = describeApiError(err, fallback);
    /*
      🔴 A 403 is a policy answer, not a fault: this member is blocked, needs vetting, is
      under a safeguarding restriction, or messaging is switched off for them. It used
      to be shown as "Message could not be sent. Please try again" — and retried forever
      (audit 2026-09-07, B/F-05). Show the server's sentence, and close the composer the
      way a known restriction does, so the next tap is not another refusal.
    */
    if (err instanceof ApiResponseError && err.status === 403) {
      setRefusalReason(description);
      setMessagingRestriction((previous) => ({
        ...previous,
        messaging_disabled: true,
        under_monitoring: previous?.under_monitoring ?? false,
        restriction_reason: err.message,
      }));
      // The conversation carries the checks needed and the way to ask a coordinator.
      if (err.code && SAFEGUARDING_CODES.has(err.code)) refresh();
    }
    showToast({ title: t('errors.sendFailed'), description, variant: 'danger' });
  }, [refresh, showToast, t]);

  const handleSend = useCallback(async () => {
    const typed = inputTextRef.current;
    const body = typed.trim();
    if ((!body && pendingAttachments.length === 0) || sendInFlightRef.current || resolvedRecipientId === null) return;
    if (isComposerClosed) {
      showToast({ title: t('thread.messagingRestrictedTitle'), description: t('thread.messagingRestrictedContact'), variant: 'warning' });
      return;
    }
    sendInFlightRef.current = true;

    if (editingMessage) {
      setIsSending(true);
      try {
        const response = await updateMessage(editingMessage.id, body);
        if (!recordingMountedRef.current) return;
        setMessages((prev) => prev.map((message) => (
          message.id === editingMessage.id
            ? { ...message, ...(response.data ?? {}), body, is_edited: true }
            : message
        )));
        setEditingMessage(null);
        if (inputTextRef.current.trim() === body) {
          inputTextRef.current = '';
          setInputText('');
        }
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (err) {
        if (!recordingMountedRef.current) return;
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        showToast({ title: t('errors.editFailedTitle'), description: describeApiError(err, t('errors.editFailed')), variant: 'danger' });
      } finally {
        sendInFlightRef.current = false;
        if (recordingMountedRef.current) setIsSending(false);
      }
      return;
    }

    typingSender.onSend();
    const sendIntent = JSON.stringify([
      'message',
      resolvedRecipientId,
      body,
      newConversationOptions ?? null,
      pendingAttachments.map((attachment) => [
        attachment.uri,
        attachment.name ?? null,
        attachment.mimeType ?? null,
        attachment.size ?? null,
      ]),
    ]);
    // Seal the exact payload before reserving or dispatching it. This closes the
    // attach-then-immediately-send window before the background debounce runs.
    const preparedForRecovery = await writeCurrentMessageDraft(true);
    if (!preparedForRecovery) {
      sendInFlightRef.current = false;
      showToast({ title: t('errors.sendFailed'), description: t('thread.sendFailed'), variant: 'danger' });
      return;
    }
    let operation: Awaited<ReturnType<typeof reserveMessageOperation>>;
    try {
      setIsSending(true);
      operation = await reserveMessageOperation(sendIntent);
      if (!recordingMountedRef.current) return;
    } catch (err) {
      sendInFlightRef.current = false;
      if (recordingMountedRef.current) {
        setIsSending(false);
        showToast({ title: t('errors.sendFailed'), description: describeApiError(err, t('thread.sendFailed')), variant: 'danger' });
      }
      return;
    }

    const optimisticAttachments = pendingAttachments.map((attachment, index) => ({
      id: `pending-${attachment.id}`,
      name: attachment.name ?? t('thread.attachmentName', { index: index + 1 }),
      url: attachment.uri,
      type: 'image',
      size: attachment.size ?? null,
      mime_type: attachment.mimeType ?? null,
      alt_text: attachment.alt?.trim() || null,
    }));
    const optimistic: Message = {
      id: Date.now(),
      body,
      sender: { id: -1, name: t('common:labels.you'), avatar_url: null },
      created_at: sendingTime(messagesRef.current),
      is_own: true,
      is_voice: false,
      audio_url: null,
      reactions: {},
      is_read: false,
      local_status: 'sending',
      attachments: optimisticAttachments,
    };

    setMessages((prev) => [...prev, optimistic]);
    // The box stays open while the draft is being sealed: what was added since the tap is the
    // start of the next message, and stays.
    const sentIds = new Set(pendingAttachments.map((attachment) => attachment.id));
    inputTextRef.current = textAddedSince(typed, inputTextRef.current);
    attachmentsRef.current = attachmentsRef.current.filter((attachment) => !sentIds.has(attachment.id));
    setInputText(inputTextRef.current);
    setPendingAttachments(attachmentsRef.current);
    setIsSending(true);

    const controller = pendingAttachments.length > 0 ? new AbortController() : null;
    uploadAbortRef.current = controller;
    if (controller) setUploadPercent(0);

    try {
      const res = pendingAttachments.length > 0
        ? await sendMessageWithAttachments(
            resolvedRecipientId,
            body,
            pendingAttachments,
            newConversationOptions,
            { onProgress: setUploadPercent, signal: controller?.signal, idempotencyKey: operation.key },
          )
        : await sendMessage(resolvedRecipientId, body, newConversationOptions ?? {}, operation.key);
      const mayCompleteOperation = await writeCurrentMessageDraft();
      // If encrypted-draft cleanup failed, retain the operation identity. A restored
      // submitted draft will then replay the server receipt instead of creating a duplicate.
      if (mayCompleteOperation) {
        await removeMessageDraftMediaBatch(pendingAttachments.map((attachment) => attachment.uri));
        await completeMessageOperation(operation);
      }
      if (!recordingMountedRef.current) return;
      setMessages((loaded) => settleSent(loaded, optimistic.id, res.data));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (!recordingMountedRef.current) return;
      setMessages((prev) => prev.filter((message) => message.id !== optimistic.id));
      if (!inputTextRef.current && attachmentsRef.current.length === 0) {
        inputTextRef.current = body;
        attachmentsRef.current = pendingAttachments;
        setInputText(body);
        setPendingAttachments(pendingAttachments);
      } else {
        // The composer may already contain the NEXT message. Keep the failed
        // send separately so neither text nor attachments overwrite that draft.
        setFailedDrafts((drafts) => {
          const next = [...drafts, { body, attachments: pendingAttachments }];
          failedDraftsRef.current = next;
          return next;
        });
      }

      /*
        🔴 The member stopping their own upload is not a failure and must not be
        reported as one. The composer has already been restored above, so cancelling
        leaves the photos and the text exactly where they were.
      */
      if (isUploadAborted(err)) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
        return;
      }

      reportSendFailure(err, t('thread.sendFailed'));
    } finally {
      sendInFlightRef.current = false;
      if (recordingMountedRef.current) {
        setIsSending(false);
        setUploadPercent(null);
      }
      uploadAbortRef.current = null;
    }
  }, [editingMessage, isComposerClosed, newConversationOptions, pendingAttachments, reportSendFailure, resolvedRecipientId, showToast, t, typingSender, writeCurrentMessageDraft]);

  const startEditingMessage = useCallback((message: Message) => {
    if (!message.is_own || message.is_voice || message.is_deleted || message.local_status || isSending || editingMessage) return;
    const draft = { body: inputTextRef.current, attachments: attachmentsRef.current };
    if (draft.body || draft.attachments.length) {
      setFailedDrafts((drafts) => {
        const next = [...drafts, draft];
        failedDraftsRef.current = next;
        return next;
      });
    }
    setEditingMessage(message);
    attachmentsRef.current = [];
    inputTextRef.current = message.body || message.content || '';
    setPendingAttachments([]);
    setInputText(inputTextRef.current);
  }, [editingMessage, isSending]);

  const cancelEditingMessage = useCallback(() => {
    if (isSending) return;
    setEditingMessage(null);
    inputTextRef.current = '';
    setInputText('');
  }, [isSending]);

  const handleDeleteMessage = useCallback((message: Message, scope: 'self' | 'everyone') => {
    confirm({
      title: t('thread.deleteTitle'),
      message: scope === 'everyone' ? t('thread.deleteEveryoneConfirm') : t('thread.deleteSelfConfirm'),
      confirmLabel: t('thread.delete'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        try {
          await deleteMessage(message.id, scope);
          removeLocally(message.id, scope);
        } catch (err) {
          showToast({ title: t('errors.deleteFailedTitle'), description: describeApiError(err, t('errors.deleteFailed')), variant: 'danger' });
        }
      },
    });
  }, [confirm, removeLocally, showToast, t]);

  // Voice messages open it too (reactions and delete); a deleted message has nothing to offer.
  const openMessageOptions = useCallback((message: Message) => {
    if (message.is_deleted || message.local_status) return;
    setOptionsMessage(message);
  }, []);

  const copyMessageText = useCallback(async (message: Message) => {
    const text = message.body || message.content || '';
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
      showToast({ title: t('thread.copied'), variant: 'success' });
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('common:errors.generic')), variant: 'danger' });
    }
  }, [showToast, t]);

  const pickingImagesRef = useRef(false);
  const handlePickImages = useCallback(async () => {
    if (pickingImagesRef.current || !recordingMountedRef.current || pendingAttachments.length >= MAX_ATTACHMENTS) return;
    pickingImagesRef.current = true;
    try {
      const remaining = Math.max(1, MAX_ATTACHMENTS - pendingAttachments.length);
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 0.85,
      });
      if (!recordingMountedRef.current || result.canceled) return;

      const preparedAssets = await Promise.all(
        result.assets.slice(0, remaining).map(async (asset) => ({ ...asset, ...(await prepareImageForUpload(asset)) })),
      );
      if (!recordingMountedRef.current) return;

      let durableCopyFailed = false;
      const retainedUris: string[] = [];
      const nextAttachments = await Promise.all(preparedAssets.map(async (asset, index): Promise<PendingAttachment> => {
        const name = asset.fileName ?? `message-image-${pendingAttachments.length + index + 1}.jpg`;
        const retainedUri = await retainMessageDraftMedia(asset.uri, name);
        if (retainedUri) retainedUris.push(retainedUri);
        if (!retainedUri) durableCopyFailed = true;
        return {
          id: `${Date.now()}-${index}`,
          uri: retainedUri ?? asset.uri,
          name,
          mimeType: asset.mimeType ?? null,
          width: asset.width,
          height: asset.height,
          size: asset.fileSize ?? null,
        };
      }));
      if (!recordingMountedRef.current) {
        await removeMessageDraftMediaBatch(retainedUris);
        return;
      }
      draftChangedRef.current = true;
      setPendingAttachments((current) => {
        const next = [...current, ...nextAttachments].slice(0, MAX_ATTACHMENTS);
        attachmentsRef.current = next;
        return next;
      });
      if (durableCopyFailed) {
        showToast({
          title: t('thread.attachments.draftStorageTitle'),
          description: t('thread.attachments.draftStorageWarning'),
          variant: 'warning',
        });
      }
    } catch (err) {
      if (!recordingMountedRef.current) return;
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('common:errors.generic')), variant: 'danger' });
    } finally {
      pickingImagesRef.current = false;
    }
  }, [pendingAttachments.length, showToast, t]);

  const removePendingAttachment = useCallback((id: string) => {
    draftChangedRef.current = true;
    setPendingAttachments((current) => {
      const removed = current.find((attachment) => attachment.id === id);
      const next = current.filter((attachment) => attachment.id !== id);
      attachmentsRef.current = next;
      if (removed) void removeMessageDraftMedia(removed.uri).catch(() => null);
      return next;
    });
  }, []);

  /** The sender typed a description for one attached photo (AWID report, point 6). */
  const changePendingAttachmentAlt = useCallback((id: string, alt: string) => {
    draftChangedRef.current = true;
    setPendingAttachments((current) => {
      const next = current.map((attachment) => (attachment.id === id ? { ...attachment, alt } : attachment));
      attachmentsRef.current = next;
      return next;
    });
  }, []);

  const stopRecordingTimer = useCallback(() => {
    if (recordingTimerRef.current) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
  }, []);

  const handleStartRecording = useCallback(async () => {
    if (recordingStartRef.current || isRecording || inputTextRef.current.trim() || pendingAttachments.length > 0 || editingMessage) return;
    recordingStartRef.current = true;
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!recordingMountedRef.current) return;
      if (!permission.granted) {
        showToast({ title: t('thread.voice.permissionTitle'), description: t('thread.voice.permissionMessage'), variant: 'warning' });
        return;
      }
      await setAudioModeAsync({
        allowsRecording: true,
        playsInSilentMode: true,
        interruptionMode: 'duckOthers',
        shouldRouteThroughEarpiece: false,
        shouldPlayInBackground: false,
      });
      if (!recordingMountedRef.current) return;
      await audioRecorder.prepareToRecordAsync();
      if (!recordingMountedRef.current) return;
      audioRecorder.record();
      recordingRef.current = audioRecorder;
      voiceUriRef.current = null;
      recordingSecondsRef.current = 0;
      setVoiceUri(null);
      setRecordingSeconds(0);
      setIsRecording(true);
      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((seconds) => {
          const next = seconds + 1;
          recordingSecondsRef.current = next;
          return next;
        });
      }, 1000);
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch (err) {
      if (!recordingMountedRef.current) return;
      stopRecordingTimer();
      setIsRecording(false);
      recordingRef.current = null;
      showToast({ title: t('thread.voice.failedTitle'), description: describeApiError(err, t('thread.voice.startFailed')), variant: 'danger' });
    } finally {
      recordingStartRef.current = false;
    }
  }, [audioRecorder, editingMessage, isRecording, pendingAttachments.length, showToast, stopRecordingTimer, t]);

  const handleStopRecording = useCallback(async () => {
    const recording = recordingRef.current;
    if (!recording) return;
    // Claim this recorder synchronously so a Stop tap and an AppState transition
    // cannot both finalize the same native recording.
    recordingRef.current = null;
    const durationSeconds = recordingSecondsRef.current;
    try {
      stopRecordingTimer();
      await recording.stop();
      if (!recordingMountedRef.current) return;
      const uri = recording.uri;
      setIsRecording(false);
      if (uri) {
        const retainedUri = await retainMessageDraftMedia(uri, `voice-${Date.now()}.m4a`);
        if (retainedUri) await removeTransientMessageMedia(uri).catch(() => null);
        const nextUri = retainedUri ?? uri;
        voiceUriRef.current = nextUri;
        recordingSecondsRef.current = durationSeconds;
        draftChangedRef.current = true;
        setVoiceUri(nextUri);
        if (retainedUri) await writeCurrentMessageDraft(true);
        if (!retainedUri) {
          showToast({
            title: t('thread.voice.draftStorageTitle'),
            description: t('thread.voice.draftStorageWarning'),
            variant: 'warning',
          });
        }
      }
    } catch (err) {
      recordingRef.current = null;
      setIsRecording(false);
      setVoiceUri(null);
      showToast({ title: t('thread.voice.failedTitle'), description: describeApiError(err, t('thread.voice.stopFailed')), variant: 'danger' });
    }
  }, [showToast, stopRecordingTimer, t, writeCurrentMessageDraft]);
  finalizeVoiceRecordingRef.current = handleStopRecording;

  const handleCancelVoice = useCallback(async () => {
    stopRecordingTimer();
    const recording = recordingRef.current;
    const readyVoiceUri = voiceUriRef.current;
    recordingRef.current = null;
    setIsRecording(false);
    setVoiceUri(null);
    voiceUriRef.current = null;
    recordingSecondsRef.current = 0;
    setRecordingSeconds(0);
    await recording?.stop().catch(() => null);
    if (recording?.uri) await removeTransientMessageMedia(recording.uri).catch(() => null);
    if (readyVoiceUri) await removeMessageDraftMedia(readyVoiceUri).catch(() => null);
  }, [stopRecordingTimer]);
  discardActiveVoiceRecordingRef.current = handleCancelVoice;

  const handleSendVoice = useCallback(async () => {
    if (!voiceUri || sendInFlightRef.current || resolvedRecipientId === null) return;
    if (isComposerClosed) {
      showToast({ title: t('thread.messagingRestrictedTitle'), description: t('thread.messagingRestrictedContact'), variant: 'warning' });
      return;
    }
    sendInFlightRef.current = true;
    typingSender.onSend();

    const preparedForRecovery = await writeCurrentMessageDraft(true);
    if (!preparedForRecovery) {
      sendInFlightRef.current = false;
      showToast({ title: t('errors.sendFailed'), description: t('thread.voice.sendFailed'), variant: 'danger' });
      return;
    }

    let operation: Awaited<ReturnType<typeof reserveMessageOperation>>;
    try {
      setIsSending(true);
      operation = await reserveMessageOperation(JSON.stringify([
        'voice',
        resolvedRecipientId,
        voiceUri,
        recordingSeconds,
        newConversationOptions ?? null,
      ]));
      if (!recordingMountedRef.current) return;
    } catch (err) {
      sendInFlightRef.current = false;
      if (recordingMountedRef.current) {
        setIsSending(false);
        showToast({ title: t('errors.sendFailed'), description: describeApiError(err, t('thread.voice.sendFailed')), variant: 'danger' });
      }
      return;
    }

    const optimistic: Message = {
      id: Date.now(),
      body: '',
      sender: { id: -1, name: t('common:labels.you'), avatar_url: null },
      created_at: sendingTime(messagesRef.current),
      is_own: true,
      is_voice: true,
      audio_url: voiceUri,
      audio_duration: recordingSeconds || null,
      reactions: {},
      is_read: false,
      local_status: 'sending',
    };

    // Capture the length BEFORE the counter is reset — the server stores max(1, duration),
    // so a missing duration silently becomes a one-second voice note.
    const voiceSeconds = recordingSeconds;

    setMessages((prev) => [...prev, optimistic]);
    setVoiceUri(null);
    voiceUriRef.current = null;
    recordingSecondsRef.current = 0;
    setRecordingSeconds(0);
    setIsSending(true);

    try {
      const response = await sendVoiceMessageApi(
        resolvedRecipientId,
        voiceUri,
        newConversationOptions,
        voiceSeconds,
        operation.key,
      );
      const mayCompleteOperation = await writeCurrentMessageDraft();
      if (mayCompleteOperation) {
        await removeMessageDraftMedia(voiceUri);
        await completeMessageOperation(operation);
      }
      if (!recordingMountedRef.current) return;
      setMessages((loaded) => settleSent(loaded, optimistic.id, response.data));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (!recordingMountedRef.current) return;
      setMessages((prev) => prev.filter((message) => message.id !== optimistic.id));
      setVoiceUri(voiceUri);
      voiceUriRef.current = voiceUri;
      recordingSecondsRef.current = voiceSeconds;
      setRecordingSeconds(voiceSeconds);
      reportSendFailure(err, t('thread.voice.sendFailed'));
    } finally {
      sendInFlightRef.current = false;
      if (recordingMountedRef.current) setIsSending(false);
    }
  }, [isComposerClosed, newConversationOptions, recordingSeconds, reportSendFailure, resolvedRecipientId, showToast, t, typingSender, voiceUri, writeCurrentMessageDraft]);

  const openFile = useCallback((file: MessageAttachment) => {
    if (!file.url) return;
    // 🔴 S3-12: an unhandled rejection here (a failed download, or a device with no share
    // sheet) meant the tap simply did nothing.
    openAuthenticatedMessageMedia(file.url, file.name || t('thread.attachments.file')).catch((err: unknown) => {
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('thread.attachmentOpenFailed')),
        variant: 'danger',
      });
    });
  }, [showToast, t]);
  const openLink = useCallback((url: string) => { void openExternalUrl(url); }, [openExternalUrl]);

  const handleReaction = useCallback(async (messageId: number, emoji: string) => {
    setQuickReactFor(null);
    void Haptics.selectionAsync();
    const liveBefore = liveReactionsRef.current;
    try {
      const result = (await toggleMessageReaction(messageId, emoji)).data;
      const added = result?.action !== 'removed';
      // An older server sends no totals. Its live event carries them, to this phone as well,
      // so count by hand only when none has arrived: doing both showed 2 for one reaction.
      const alreadyApplied = liveReactionsRef.current !== liveBefore;
      setMessages((loaded) => loaded.map((message) => {
        if (message.id !== messageId) return message;
        const reactions = { ...message.reactions };
        const next = (reactions[emoji] ?? 0) + (added ? 1 : -1);
        if (next > 0) reactions[emoji] = next;
        else delete reactions[emoji];
        return {
          ...message,
          reactions: result?.counts ?? (alreadyApplied ? message.reactions : reactions),
          my_reactions: result?.my_reactions ?? toggled(message.my_reactions, emoji, added),
        };
      }));
    } catch (err) {
      showToast({ title: t('errors.reactionFailedTitle'), description: describeApiError(err, t('errors.reactionFailed')), variant: 'danger' });
    }
  }, [showToast, t]);

  if (!isValidId) {
    return (
      <ThreadShell title={t('threadTitle')} backLabel={t('common:back')}>
        <CenteredState icon="alert-circle-outline" text={t('thread.invalidConversation')} />
      </ThreadShell>
    );
  }

  if (isLoading && !data) {
    return (
      <ThreadShell title={threadTitle} backLabel={t('common:back')}>
        <LoadingSpinner />
      </ThreadShell>
    );
  }

  // One list of refusal statuses for the whole app — see lib/api/refusal.ts. A thread
  // in a conversation this member is not part of answers 403 the same way.
  if (error && !data && isRefusalStatus(errorStatus)) {
    // A stale notification for a conversation that no longer exists. Retry can never
    // succeed on a 404, so offer the way back instead (B/F-14).
    return (
      <ThreadShell title={threadTitle} backLabel={t('common:back')}>
        <CenteredState icon="chatbubble-ellipses-outline" text={t('thread.notFound')} testID="thread-not-found">
          <HeroButton variant="secondary" onPress={() => router.back()}>
            <HeroButton.Label>{t('common:back')}</HeroButton.Label>
          </HeroButton>
        </CenteredState>
      </ThreadShell>
    );
  }

  if (error && !data) {
    return (
      <ThreadShell title={threadTitle} backLabel={t('common:back')}>
        <CenteredState icon="warning-outline" text={t('thread.loadError')}>
          <HeroButton variant="primary" onPress={() => void refresh()}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </CenteredState>
      </ThreadShell>
    );
  }

  const canSendText = Boolean(inputText.trim()) || pendingAttachments.length > 0;

  return (
    <SafeAreaView testID="thread-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <ThreadHeader
        name={threadTitle}
        avatarUrl={otherUser?.avatar_url ?? null}
        isOnline={otherUser?.is_online ?? false}
        isTyping={otherTyping}
        onOpenProfile={otherUser?.id ? openOtherProfile : undefined}
      />
      <KeyboardAvoidingView
        className="flex-1"
        style={{ flex: 1, backgroundColor: theme.bg }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}
      >
        {threadContext ? <ThreadContextLine context={threadContext} /> : null}
        {showReviewNotice ? <ReviewNoticeBar /> : null}
        {safeguarding ? (
          <SafeguardingNotice safeguarding={safeguarding} partnerId={resolvedRecipientId} onContactAllowed={recheckRestrictions} />
        ) : isComposerClosed ? (
          <RestrictionNotice reason={refusalReason} />
        ) : null}

        <View className="flex-1">
          <FlatList<ThreadRow>
            ref={flatListRef}
            data={threadRows}
            keyExtractor={(row) => row.key}
            maintainVisibleContentPosition={preserveHistoryPosition ? { minIndexForVisible: 0 } : undefined}
            onLayout={followMessageLayout}
            onContentSizeChange={(_width, height) => {
              messageContentHeightRef.current = height;
              followMessageLayout();
            }}
            onScrollBeginDrag={() => {
              readerHasScrolledRef.current = true;
              isNearBottomRef.current = false;
              setPreserveHistoryPosition(true);
            }}
            onScroll={({ nativeEvent }) => {
              // Initial native measurements can report y=0 before the last bubbles
              // are laid out. Only a reader gesture should cancel following them.
              if (!readerHasScrolledRef.current) return;
              const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
              const below = contentSize.height - layoutMeasurement.height - contentOffset.y;
              isNearBottomRef.current = below < 120;
              setIsScrolledUp(below > Math.max(240, layoutMeasurement.height));
              // Back at the bottom: everything that arrived meanwhile is now in view.
              if (isNearBottomRef.current) setUnseenCount((count) => (count === 0 ? count : 0));
            }}
            scrollEventThrottle={100}
            /*
              🔴 S3-13: a "Load earlier messages" header, because a long conversation used to
              stop at the server's first page of 50 with nothing to say more existed. It is a
              deliberate tap, not an onEndReached: this list is inverted in reading order and
              an automatic fetch at the top fights the scroll position.
            */
            ListHeaderComponent={
              <View>
                {earlierCursor ? (
                  <View className="items-center py-2">
                    <HeroButton
                      size="sm"
                      variant="secondary"
                      isDisabled={isLoadingEarlier}
                      onPress={() => void loadEarlier()}
                      accessibilityLabel={t('thread.loadEarlier')}
                    >
                      {isLoadingEarlier ? <Spinner size="sm" /> : null}
                      <HeroButton.Label>{t('thread.loadEarlier')}</HeroButton.Label>
                    </HeroButton>
                  </View>
                ) : null}
                {showReviewNotice ? <ReviewNoticeText /> : null}
              </View>
            }
            // Tapping a message or a button with the keyboard up acts on it, first time.
            keyboardShouldPersistTaps="handled"
            renderItem={({ item: row }) => (
              row.kind === 'date' ? (
                <DateSeparator label={row.label} />
              ) : (
                <MessageBubble
                  item={row.message}
                  groupPosition={row.groupPosition}
                  showQuickReactions={quickReactFor === row.message.id}
                  onToggleQuickReactions={toggleQuickReact}
                  onReact={handleReaction}
                  onOptions={openMessageOptions}
                  onOpenPhoto={setOpenPhoto}
                  onOpenFile={openFile}
                  onOpenLink={openLink}
                  isRecording={isRecording}
                />
              )
            )}
            style={{ flex: 1, backgroundColor: theme.bg }}
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: messages.length ? 'flex-start' : 'center',
              backgroundColor: theme.bg,
              paddingHorizontal: 12,
              paddingVertical: 8,
            }}
            ListEmptyComponent={
              <Text className="px-5 py-6 text-center text-sm leading-5" style={{ color: theme.textSecondary }}>{t('thread.noMessages')}</Text>
            }
            refreshControl={
              <RefreshControl
                // Only for a pull: catching up on its own must not throw a spinner at the reader.
                refreshing={isPulling && isLoading}
                onRefresh={() => {
                  setIsPulling(true);
                  recheckRestrictions();
                }}
                tintColor={primary}
                colors={[primary]}
              />
            }
            showsVerticalScrollIndicator={false}
          />
          <JumpToLatest visible={isScrolledUp} unseen={unseenCount} onPress={jumpToLatest} />
        </View>

        <TypingRow visible={otherTyping} name={threadTitle} />

        {editingMessage ? (
          <Surface variant="secondary" className="mx-3 mb-2 flex-row items-center gap-3 rounded-panel-inner px-3 py-2">
            <Ionicons name="pencil-outline" size={16} color={primary} />
            <View className="min-w-0 flex-1">
              <Text className="text-xs font-semibold" style={{ color: theme.text }}>{t('thread.editing')}</Text>
              <Text className="text-xs" style={{ color: theme.textMuted }} numberOfLines={1}>{editingMessage.body || editingMessage.content}</Text>
            </View>
            <HeroButton isIconOnly size="sm" variant="ghost" isDisabled={isSending} accessibilityLabel={t('thread.cancelEdit')} onPress={cancelEditingMessage}>
              <Ionicons name="close-circle-outline" size={18} color={theme.textMuted} />
            </HeroButton>
          </Surface>
        ) : null}

        {isRecording || voiceUri ? (
          <VoiceComposerBar
            isRecording={isRecording}
            uri={voiceUri}
            seconds={recordingSeconds}
            isSending={isSending}
            canSend={!isComposerClosed}
            onStop={() => void handleStopRecording()}
            onSend={() => void handleSendVoice()}
            onCancel={() => void handleCancelVoice()}
          />
        ) : null}

        <Surface
          variant="default"
          className="border-t border-border/50 px-3 py-2"
          style={{ paddingBottom: Math.max(8, bottomInset) }}
        >
          {/*
            Shown only while photos are actually going out. A percentage AND a way to
            stop: the number alone still leaves someone on a slow connection with no
            choice but to force-quit the app.
          */}
          <DraftStorageWarning visible={draftStorageFailed} testID="message-draft-storage-warning" />
          {failedDrafts.length > 0 ? (
            <View className="mb-2 gap-2 rounded-xl border border-warning p-3">
              <Text accessibilityLiveRegion="polite" style={{ color: theme.text }}>{t('thread.unsentDrafts', { count: failedDrafts.length })}</Text>
              {failedDrafts[0].body ? (
                <Text numberOfLines={2} selectable style={{ color: theme.textSecondary }}>{failedDrafts[0].body}</Text>
              ) : null}
              {failedDrafts[0].attachments.length > 0 ? (
                <Text numberOfLines={2} selectable style={{ color: theme.textSecondary }}>
                  {failedDrafts[0].attachments.map((attachment, index) => (
                    attachment.name || t('thread.attachmentName', { index: index + 1 })
                  )).join(', ')}
                </Text>
              ) : null}
              <HeroButton variant="secondary" isDisabled={isSending || Boolean(editingMessage)} style={{ minHeight: 48 }}
                onPress={() => {
                  const first = failedDrafts[0];
                  const current = { body: inputTextRef.current, attachments: attachmentsRef.current };
                  const next = [...failedDrafts.slice(1), ...(current.body || current.attachments.length ? [current] : [])];
                  failedDraftsRef.current = next;
                  inputTextRef.current = first.body;
                  attachmentsRef.current = first.attachments;
                  setFailedDrafts(next);
                  setInputText(first.body);
                  setPendingAttachments(first.attachments);
                }}>
                {t('thread.editUnsentDraft')}
              </HeroButton>
            </View>
          ) : null}
          {uploadPercent !== null ? (
            <View className="mb-2 gap-1.5" testID="thread-upload-progress">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs" style={{ color: theme.textSecondary }}>
                  {t('thread.attachments.uploading', { percent: uploadPercent })}
                </Text>
                <HeroButton
                  size="sm"
                  variant="ghost"
                  className="min-h-0 px-0 py-0"
                  testID="thread-upload-cancel"
                  accessibilityLabel={t('thread.attachments.cancelUpload')}
                  onPress={cancelUpload}
                >
                  <HeroButton.Label className="text-xs">{t('thread.attachments.cancelUpload')}</HeroButton.Label>
                </HeroButton>
              </View>
              <View className="h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: theme.borderSubtle }}>
                <View
                  className="h-full rounded-full"
                  style={{ backgroundColor: primary, width: `${Math.min(100, Math.max(0, uploadPercent))}%` }}
                />
              </View>
            </View>
          ) : null}
          <PendingPhotos attachments={pendingAttachments} onRemove={removePendingAttachment} onChangeAlt={changePendingAttachmentAlt} />
          {inputText.length >= LENGTH_WARNING_FROM ? (
            <Text testID="characters-left" className="mb-1 text-right text-xs" style={{ color: theme.textSecondary }}>
              {t('thread.charactersLeft', { count: Math.max(0, MAX_MESSAGE_LENGTH - inputText.length) })}
            </Text>
          ) : null}
          <View className="flex-row items-end gap-2">
            <HeroButton
              isIconOnly
              variant="secondary"
              onPress={() => void handlePickImages()}
              isDisabled={Boolean(editingMessage) || Boolean(voiceUri) || isRecording || pendingAttachments.length >= MAX_ATTACHMENTS || isComposerClosed}
              accessibilityLabel={t('thread.attachments.add')}
            >
              <Ionicons name="attach-outline" size={20} color={theme.textSecondary} />
            </HeroButton>
            <Input
              containerClassName="mb-0 flex-1"
              inputClassName="min-h-[48px] max-h-[120px] flex-1 rounded-[24px] border border-border px-4 pb-3 pt-3 text-[15px]"
              style={{ color: theme.text, backgroundColor: theme.bg }}
              value={inputText}
              onChangeText={handleInputTextChange}
              onBlur={typingSender.onBlur}
              placeholder={t('thread.inputPlaceholder')}
              placeholderTextColor={theme.textMuted}
              multiline
              maxLength={MAX_MESSAGE_LENGTH}
              editable={!isComposerClosed}
              returnKeyType="default"
              accessibilityLabel={t('thread.inputPlaceholder')}
            />
            {/* One button at the end: the microphone while there is nothing to send. */}
            {canSendText || isSending || editingMessage ? (
              <HeroButton
                isIconOnly
                variant="primary"
                onPress={handleSend}
                isDisabled={isSending || !canSendText || isComposerClosed}
                accessibilityLabel={editingMessage ? t('thread.saveEdit') : t('thread.send')}
              >
                {isSending ? <Spinner size="sm" /> : <AccentIcon name={editingMessage ? 'checkmark' : 'send'} size={18} />}
              </HeroButton>
            ) : (
              <HeroButton
                isIconOnly
                variant="secondary"
                onPress={() => void handleStartRecording()}
                isDisabled={isRecording || Boolean(voiceUri) || isComposerClosed}
                accessibilityLabel={t('thread.voice.record')}
              >
                <Ionicons name="mic-outline" size={20} color={theme.textSecondary} />
              </HeroButton>
            )}
          </View>
        </Surface>
      </KeyboardAvoidingView>
      <PhotoViewer photo={openPhoto} onClose={() => setOpenPhoto(null)} />
      <ActionSheet
        visible={Boolean(optionsMessage)}
        onClose={() => setOptionsMessage(null)}
        title={t('thread.messageOptions')}
        header={optionsMessage && !optionsMessage.is_deleted ? (
          <ReactionRow
            mine={messages.find((message) => message.id === optionsMessage.id)?.my_reactions ?? []}
            onReact={(emoji) => {
              const target = optionsMessage;
              setOptionsMessage(null);
              void handleReaction(target.id, emoji);
            }}
          />
        ) : undefined}
        actions={buildMessageActions(optionsMessage, t, startEditingMessage, handleDeleteMessage, copyMessageText, !isSending && !editingMessage, openMessageReport)}
      />
      <ReportMemberSheet
        visible={Boolean(reportingMessage)}
        target={reportingMessage ? { type: 'message', id: reportingMessage.id } : null}
        subjectName={reportingMessage ? displayName(reportingMessage.sender, unknownMemberLabel) : ''}
        onClose={() => setReportingMessage(null)}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

function buildMessageActions(
  message: Message | null,
  t: (key: string, options?: Record<string, unknown>) => string,
  startEditingMessage: (message: Message) => void,
  handleDeleteMessage: (message: Message, scope: 'self' | 'everyone') => void,
  copyMessageText: (message: Message) => void,
  canEdit: boolean,
  reportMessage: (message: Message) => void,
) {
  if (!message) return [];
  const hasText = !message.is_voice && !message.is_deleted && Boolean(message.body || message.content);
  // The server refuses an edit after 24 h (EDIT_EXPIRED); do not offer what it will refuse.
  const sentAt = new Date(message.created_at).getTime();
  const withinEditWindow = Number.isFinite(sentAt) && Date.now() - sentAt < MESSAGE_EDIT_WINDOW_MS;
  return [
    ...(hasText ? [{
      label: t('thread.copy'),
      icon: 'copy-outline',
      onPress: () => copyMessageText(message),
    }] : []),
    ...(message.is_own && hasText && canEdit && withinEditWindow ? [{
      label: t('thread.edit'),
      icon: 'pencil-outline',
      onPress: () => startEditingMessage(message),
    }] : []),
    {
      label: t('thread.deleteForMe'),
      icon: 'trash-outline',
      destructive: true,
      onPress: () => handleDeleteMessage(message, 'self'),
    },
    // Only the author can unsend for both sides; the server refuses it for anyone else
    // (B/F-15 — the option was offered on every message and then failed).
    ...(message.is_own ? [{
      label: t('thread.deleteForEveryone'),
      icon: 'trash-bin-outline',
      destructive: true,
      onPress: () => handleDeleteMessage(message, 'everyone'),
    }] : []),
    // Only the receiver may report a direct message (the server refuses anyone else), and a
    // message already deleted has nothing left for coordinators to read.
    ...(!message.is_own && !message.is_deleted ? [{
      label: t('common:memberReport.reportMessage'),
      icon: 'flag-outline',
      onPress: () => reportMessage(message),
    }] : []),
  ];
}

function firstParam(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}

/** The member's own reactions after one of them is switched on or off. */
function toggled(mine: readonly string[] | undefined, emoji: string, on: boolean): string[] {
  const others = (mine ?? []).filter((item) => item !== emoji);
  return on ? [...others, emoji] : others;
}

/** Swaps the waiting bubble for the server's message, which a live copy may have brought first. */
function settleSent(loaded: readonly Message[], pendingId: number, sent: Message): Message[] {
  const known = loaded.find((message) => message.id === sent.id);
  return upsertMessages(loaded.filter((message) => message.id !== pendingId), [{ ...known, ...sent, is_own: true }]);
}

/** Now, but never before the newest message: a phone whose clock is slow must not send upwards. */
function sendingTime(loaded: readonly Message[]): string {
  const newest = loaded.length ? new Date(loaded[loaded.length - 1].created_at).getTime() : 0;
  return new Date(Math.max(Date.now(), newest || 0)).toISOString();
}

export default withRouteGate(ThreadScreen, 'thread');
