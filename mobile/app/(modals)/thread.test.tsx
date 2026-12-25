// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { AccessibilityInfo, AppState, FlatList, Keyboard, KeyboardAvoidingView, Platform } from 'react-native';

// --- Mocks ---

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));
jest.mock('@/lib/messageOperation', () => ({
  reserveMessageOperation: jest.fn().mockResolvedValue({ storageKey: 'saved-message', key: 'message-operation-123', createdAt: 1 }),
  completeMessageOperation: jest.fn().mockResolvedValue(undefined),
}));
const mockLoadCreationDraft = jest.fn().mockResolvedValue(null);
const mockSaveCreationDraft = jest.fn().mockResolvedValue(true);
const mockClearCreationDraft = jest.fn().mockResolvedValue(true);
jest.mock('@/lib/creationDraftStore', () => ({
  loadCreationDraft: (...args: unknown[]) => mockLoadCreationDraft(...args),
  saveCreationDraft: (...args: unknown[]) => mockSaveCreationDraft(...args),
  clearCreationDraft: (...args: unknown[]) => mockClearCreationDraft(...args),
}));
const mockRetainMessageDraftMedia = jest.fn().mockResolvedValue('file:///documents/message-drafts-v1/photo.jpg');
const mockExistingMessageDraftMedia = jest.fn().mockResolvedValue(true);
const mockRemoveMessageDraftMedia = jest.fn().mockResolvedValue(undefined);
const mockRemoveMessageDraftMediaBatch = jest.fn().mockResolvedValue(undefined);
const mockRemoveTransientMessageMedia = jest.fn().mockResolvedValue(undefined);
jest.mock('@/lib/messageDraftMedia', () => ({
  retainMessageDraftMedia: (...args: unknown[]) => mockRetainMessageDraftMedia(...args),
  existingMessageDraftMedia: (...args: unknown[]) => mockExistingMessageDraftMedia(...args),
  removeMessageDraftMedia: (...args: unknown[]) => mockRemoveMessageDraftMedia(...args),
  removeMessageDraftMediaBatch: (...args: unknown[]) => mockRemoveMessageDraftMediaBatch(...args),
  removeTransientMessageMedia: (...args: unknown[]) => mockRemoveTransientMessageMedia(...args),
  isManagedMessageDraftMedia: (uri: string) => uri.includes('/message-drafts-v1/'),
}));

let mockThreadSearchParams: Record<string, string> = { id: '5', name: 'Alice' };
const mockDismissThreadNotifications = jest.fn();
jest.mock('@/lib/notifications', () => ({
  dismissThreadNotifications: (...args: unknown[]) => mockDismissThreadNotifications(...args),
}));
const mockRouterPush = jest.fn();
const mockLaunchImageLibraryAsync = jest.fn();
const mockRequestMediaLibraryPermissionsAsync = jest.fn();
const mockAudioRecording = {
  stop: jest.fn().mockResolvedValue(undefined),
  uri: 'file:///tmp/voice.m4a',
  record: jest.fn(),
  prepareToRecordAsync: (...args: unknown[]) => mockCreateRecordingAsync(...args),
};
const mockCreateRecordingAsync = jest.fn().mockResolvedValue({ recording: mockAudioRecording });
const mockRequestAudioPermissionsAsync = jest.fn().mockResolvedValue({ granted: true });
const mockClipboardSet = jest.fn().mockResolvedValue(undefined);
jest.mock('expo-clipboard', () => ({ setStringAsync: (...args: unknown[]) => mockClipboardSet(...args) }));
const mockSetAudioModeAsync = jest.fn().mockResolvedValue(undefined);
type MockThreadMessage = {
  id: number;
  body: string;
  sender: { id: number; name: string; avatar_url: null };
  sender_id?: number;
  created_at: string;
  is_own: boolean;
  is_voice: boolean;
  audio_url: null;
  reactions: Record<string, number>;
  is_read: boolean;
};
let mockRealtimeCallback: ((message: MockThreadMessage) => boolean | void) | null = null;
type MockConversationHandlers = {
  message?: (message: MockThreadMessage) => boolean | void;
  read?: (event: Record<string, unknown>) => void;
  typing?: (event: { user_id: number; is_typing: boolean }) => void;
  updated?: (event: Record<string, unknown>) => void;
  deleted?: (event: Record<string, unknown>) => void;
  reaction?: (event: Record<string, unknown>) => void;
};
let mockConversationHandlers: MockConversationHandlers | null = null;
const thumbsUpReaction = '\u{1F44D}';

/*
  Captured so a test can put the screen behind another one and watch what changes.

  🔴 An ARRAY, and the tests use the FIRST entry. `AppTopBar` also registers a focus
  effect (its Android back handler, audit F10) and it renders inside this screen, so a
  single slot ends up holding the top bar's callback rather than the thread's — and the
  test would then be driving the wrong component's focus.
*/
const mockFocusCallbacks: (() => (() => void) | void)[] = [];
const mockFocusCallback = {
  get current(): (() => (() => void) | void) | undefined { return mockFocusCallbacks[0]; },
};

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn((cb: () => (() => void) | void) => { mockFocusCallbacks.push(cb); }),
  router: { push: (...args: unknown[]) => mockRouterPush(...args), back: jest.fn() },
  useLocalSearchParams: () => mockThreadSearchParams,
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'thread.invalidConversation': 'Invalid conversation.',
        'thread.loadError': 'Failed to load messages.',
        'thread.inputPlaceholder': 'Type a message...',
        'thread.send': 'Send',
        'thread.voiceMessage': 'Voice message',
        'thread.voice.record': 'Record voice message',
        'thread.voice.recording': 'Recording voice message',
        'thread.voice.ready': 'Voice message ready',
        'thread.voice.stop': 'Stop',
        'thread.voice.cancel': 'Cancel voice message',
        'thread.voice.send': 'Send voice message',
        'thread.voice.permissionTitle': 'Microphone access needed',
        'thread.voice.permissionMessage': 'Allow microphone access to record voice messages.',
        'thread.voice.failedTitle': 'Voice message failed',
        'thread.voice.startFailed': 'Could not start recording. Please try again.',
        'thread.voice.stopFailed': 'Could not save this recording. Please try again.',
        'thread.voice.sendFailed': 'Voice message could not be sent. Please try again.',
        'thread.voice.draftStorageTitle': 'Voice note kept for this session',
        'thread.voice.draftStorageWarning': 'The voice note is ready, but it may not survive if the app closes.',
        'thread.sendFailed': 'Message not sent.',
        'thread.goBack': 'Go back',
        'thread.messagingRestrictedTitle': 'Messaging paused',
        'thread.messagingRestrictedContact': 'Please contact your community team before sending more messages.',
        'thread.reviewNotice': 'Messages in this conversation may be reviewed by a coordinator for safeguarding, or visible to someone a participant trusts to support them.',
        'thread.messageOptions': 'Message options',
        'thread.online': 'Online',
        'thread.bubbleLabel.you': 'You',
        'thread.bubbleLabel.photos': `${String(options?.count ?? '')} photos`,
        'thread.bubbleLabel.photoDescribed': `Photo: ${String(options?.description ?? '')}`,
        'thread.bubbleLabel.voice': `Voice message, ${String(options?.length ?? '')}`,
        'thread.bubbleLabel.time': `Sent at ${String(options?.time ?? '')}`,
        'thread.bubbleHint': 'Press and hold for message options',
        'thread.incoming': `New message from ${String(options?.name ?? '')}: ${String(options?.text ?? '')}`,
        'thread.reactionCount': `${String(options?.emoji ?? '')}, ${String(options?.count ?? '')} reactions`,
        'thread.notice.title': 'Messages may be reviewed for safeguarding',
        'thread.notice.show': 'Show safeguarding notice',
        'thread.notice.hide': 'Hide safeguarding notice',
        'thread.safeguarding.checks': `Checks needed: ${String(options?.checks ?? '')}`,
        'thread.safeguarding.request': 'Ask a coordinator',
        'thread.safeguarding.requested': 'A coordinator has been told.',
        'thread.safeguarding.requestFailed': 'Your request could not be sent.',
        'thread.charactersLeft': `${String(options?.count ?? '')} characters left`,
        'thread.context.unavailable': 'No longer available',
        'thread.context.openItem': `Open ${String(options?.type ?? '')}: ${String(options?.title ?? '')}`,
        'thread.photo.close': 'Close photo',
        'voice.playLength': `Play voice message, ${String(options?.length ?? '')}`,
        'thread.loadEarlier': 'Load earlier messages',
        'thread.loadEarlierFailed': 'Earlier messages could not be loaded.',
        'thread.attachments.add': 'Add attachment',
        'thread.attachments.remove': `Remove ${String(options?.name ?? '')}`,
        'thread.attachments.uploading': `Sending photos… ${String(options?.percent ?? '')}%`,
        'thread.attachments.cancelUpload': 'Cancel upload',
        'thread.attachments.draftStorageTitle': 'Photo kept for this session',
        'thread.attachments.draftStorageWarning': 'The photo is attached, but it may not survive if the app closes.',
        'thread.attachments.removeLabel': 'Remove',
        'thread.attachments.open': `Open ${String(options?.name ?? '')}`,
        'thread.attachments.openPhoto': 'Open photo',
        'thread.attachments.openPhotoDescribed': `Open photo: ${String(options?.description ?? '')}`,
        'thread.attachments.altLabel': 'Describe this photo (optional)',
        'thread.attachments.file': 'Attachment',
        'thread.attachments.permissionTitle': 'Photo access needed',
        'thread.attachments.permissionMessage': 'Allow photo access to attach images.',
        'thread.attachmentName': `Attachment ${String(options?.index ?? '')}`,
        'thread.edit': 'Edit',
        'thread.editUnsentDraft': 'Edit unsent draft',
        'thread.editing': 'Editing message',
        'thread.saveEdit': 'Save edit',
        'thread.cancelEdit': 'Cancel edit',
        'thread.edited': 'Edited',
        'thread.delete': 'Delete',
        'thread.deleteTitle': 'Delete message',
        'thread.deleteForMe': 'Delete for me',
        'thread.deleteForEveryone': 'Delete for everyone',
        'thread.deleteSelfConfirm': 'Remove this message from your view?',
        'thread.deleteEveryoneConfirm': 'Delete this message for everyone?',
        'thread.deletedMessage': 'This message was deleted.',
        'unknownMember': 'Community member',
        'thread.typing': `${String(options?.name ?? '')} is typing…`,
        'thread.today': 'Today',
        'thread.yesterday': 'Yesterday',
        'thread.newMessages': `${String(options?.count ?? '')} new messages`,
        'thread.scrollToLatest': 'Jump to the latest messages',
        'thread.viewProfile': `View ${String(options?.name ?? '')}'s profile`,
        'thread.receipt.sending': 'Sending',
        'thread.receipt.sent': 'Sent',
        'thread.receipt.read': 'Read',
        'thread.reactWith': `React with ${String(options?.emoji ?? '')}`,
        'thread.reactedWith': `You reacted with ${String(options?.emoji ?? '')}`,
        'thread.reactions.title': 'React to this message',
        'thread.copy': 'Copy text',
        'thread.copied': 'Message copied',
        'context.open': 'Open context',
        'context.type.listing': 'Listing',
        'context.type.event': 'Event',
        'context.type.job': 'Job',
        'context.type.volunteering': 'Volunteering',
        'context.type.marketplace': 'Marketplace item',
        'errors.sendFailed': 'Send failed',
        'errors.editFailedTitle': 'Edit failed',
        'errors.editFailed': 'Could not update this message.',
        'errors.deleteFailedTitle': 'Delete failed',
        'errors.deleteFailed': 'Could not delete this message.',
        'errors.reactionFailedTitle': 'Reaction failed',
        'errors.reactionFailed': 'Could not update that reaction.',
        'common:buttons.retry': 'Retry',
        'common:labels.you': 'You',
        'draftStorage.title': 'Draft not protected',
        'draftStorage.message': 'This draft could not be saved securely.',
      };
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
    borderSubtle: '#eeeeee',
    error: '#e53e3e',
    warning: '#b7791f',
  }),
}));

const mockUseApi = jest.fn();
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

const mockRefreshCounts = jest.fn();
let mockRecoveryVersion = 0;

jest.mock('@/lib/context/RealtimeContext', () => ({
  useRealtimeContext: () => ({
    recoveryVersion: mockRecoveryVersion,
    subscribeToMessages: jest.fn((_threadId: number, callback: (message: MockThreadMessage) => boolean | void) => {
      mockRealtimeCallback = callback;
      return jest.fn();
    }),
    subscribeToConversation: jest.fn((_otherUserId: number, handlers: MockConversationHandlers) => {
      mockConversationHandlers = handlers;
      mockRealtimeCallback = handlers.message ?? null;
      return jest.fn();
    }),
    subscribeToInbox: jest.fn(() => jest.fn()),
    refreshCounts: (...args: unknown[]) => mockRefreshCounts(...args),
  }),
}));

const mockMarkConversationRead = jest.fn().mockResolvedValue({ data: { marked_read: 1 } });
const mockSendTypingIndicator = jest.fn().mockResolvedValue({ data: { success: true } });
const mockToggleMessageReaction = jest.fn().mockResolvedValue({ data: { action: 'added', emoji: thumbsUpReaction, message_id: 1 } });
const mockGetMessagingRestrictionStatus = jest.fn().mockResolvedValue({
  data: { messaging_disabled: false, under_monitoring: false, restriction_reason: null },
});
const mockUpdateMessage = jest.fn().mockResolvedValue({ data: { id: 2, body: 'Edited reply', is_edited: true } });
const mockDeleteMessage = jest.fn().mockResolvedValue({ data: { success: true } });
const mockSendMessageWithAttachments = jest.fn().mockResolvedValue({
  data: {
    id: 100,
    body: 'Photo update',
    sender: { id: 1, name: 'Me', avatar_url: null },
    created_at: '2026-03-10T10:03:00Z',
    is_own: true,
    is_voice: false,
    audio_url: null,
    reactions: {},
    is_read: false,
    attachments: [{ id: 8, name: 'photo.jpg', url: 'https://example.test/photo.jpg', type: 'image', size: 2048 }],
  },
});
const mockSendVoiceMessage = jest.fn().mockResolvedValue({
  data: {
    id: 101,
    body: '',
    sender: { id: 1, name: 'Me', avatar_url: null },
    created_at: '2026-03-10T10:04:00Z',
    is_own: true,
    is_voice: true,
    audio_url: 'https://example.test/voice.m4a',
    audio_duration: 38,
    reactions: {},
    is_read: false,
  },
});

const mockGetThread = jest.fn();
const mockRequestCoordinator = jest.fn();

let mockAlertListener: ((notification: unknown) => void) | null = null;
jest.mock('expo-notifications', () => ({
  addNotificationReceivedListener: (listener: (notification: unknown) => void) => {
    mockAlertListener = listener;
    return { remove: jest.fn() };
  },
}));
let mockConnectionState: string | null = null;
jest.mock('@/lib/realtime', () => ({
  getRealtimeClient: () => (mockConnectionState ? { connection: { state: mockConnectionState } } : null),
}));

jest.mock('@/lib/api/messages', () => ({
  getThread: (...args: unknown[]) => mockGetThread(...args),
  getOrCreateThread: jest.fn(),
  getMessagingRestrictionStatus: (...args: unknown[]) => mockGetMessagingRestrictionStatus(...args),
  markConversationRead: (...args: unknown[]) => mockMarkConversationRead(...args),
  sendTypingIndicator: (...args: unknown[]) => mockSendTypingIndicator(...args),
  sendMessage: jest.fn().mockResolvedValue({ data: { id: 99 } }),
  sendMessageWithAttachments: (...args: unknown[]) => mockSendMessageWithAttachments(...args),
  sendVoiceMessage: (...args: unknown[]) => mockSendVoiceMessage(...args),
  toggleMessageReaction: (...args: unknown[]) => mockToggleMessageReaction(...args),
  updateMessage: (...args: unknown[]) => mockUpdateMessage(...args),
  deleteMessage: (...args: unknown[]) => mockDeleteMessage(...args),
  displayName: (user: any, fallback = 'Unknown') => user?.name ?? fallback,
  threadCursorFor: (id: number) => `cursor-${id}`,
  requestCoordinator: (...args: unknown[]) => mockRequestCoordinator(...args),
}));

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));

jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'Images' },
  requestMediaLibraryPermissionsAsync: (...args: unknown[]) => mockRequestMediaLibraryPermissionsAsync(...args),
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchImageLibraryAsync(...args),
}));

jest.mock('expo-audio', () => ({
  AudioModule: { requestRecordingPermissionsAsync: (...args: unknown[]) => mockRequestAudioPermissionsAsync(...args) },
  setAudioModeAsync: (...args: unknown[]) => mockSetAudioModeAsync(...args),
  useAudioRecorder: () => mockAudioRecording,
  RecordingPresets: { HIGH_QUALITY: 'HIGH_QUALITY' },
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 1, name: 'Test User' }, isAuthenticated: true }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ui/Avatar', () => {
  const React = require('react');
  const { View } = require('react-native');
  return ({ name }: { name: string }) => React.createElement(View, { accessibilityLabel: `${name} avatar` });
});
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
// Stand-in for the shared Translate control (its own tests cover the API call).
jest.mock('@/components/ContentTranslation', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return ({ contentType, contentId, fields }: { contentType: string; contentId: number; fields: { body?: string } }) =>
    React.createElement(Text, { testID: `translate-${contentType}-${contentId}`, accessibilityHint: fields.body }, 'translate-stub');
});
jest.mock('@/components/ui/ActionSheet', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return ({ visible, title, actions, header }: { visible: boolean; title?: string; header?: React.ReactNode; actions: { label: string; onPress: () => void }[] }) => {
    if (!visible) return null;
    return (
      <View accessibilityLabel={title}>
        {header}
        {actions.map((action) => (
          <Pressable key={action.label} accessibilityLabel={action.label} onPress={action.onPress}>
            <Text>{action.label}</Text>
          </Pressable>
        ))}
      </View>
    );
  };
});
jest.mock('@/components/ReportMemberSheet', () => {
  const { View } = require('react-native');
  return ({ visible, target, subjectName }: { visible: boolean; target: { type: string; id: number } | null; subjectName: string }) =>
    visible && target ? <View testID="mock-report-sheet" accessibilityLabel={`${target.type}:${target.id}:${subjectName}`} /> : null;
});
jest.mock('@/components/OfflineBanner', () => () => null);
jest.mock('@/components/VoiceMessageBubble', () => {
  const React = require('react');
  const { View } = require('react-native');
  return (props: { durationMs?: number; isDisabled?: boolean }) =>
    React.createElement(View, { testID: `voice-bubble-${props.durationMs ?? 'none'}`, accessibilityState: { disabled: Boolean(props.isDisabled) } });
});

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// Auto-confirm: triggering a destructive action runs onConfirm immediately,
// mirroring the old Alert.alert destructive-button simulation.
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (opts: { onConfirm: () => void | Promise<void> }) => {
      void opts.onConfirm();
    },
    confirmDialog: null,
  }),
}));

// --- Tests ---

import ThreadScreen from './thread';
import { useAppToast } from '@/components/ui/AppToast';
import AppKeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { sendMessage } from '@/lib/api/messages';
import { ApiResponseError } from '@/lib/api/client';

const mockMessages = [
  {
    id: 1,
    body: 'Hello there!',
    sender: { id: 5, name: 'Alice', avatar_url: null },
    created_at: '2026-03-10T10:00:00Z',
    is_own: false,
    is_voice: false,
    audio_url: null,
    reactions: {},
    is_read: true,
  },
  {
    id: 2,
    body: 'Hi back!',
    sender: { id: 1, name: 'Me', avatar_url: null },
    created_at: '2026-03-10T10:01:00Z',
    is_own: true,
    is_voice: false,
    audio_url: null,
    reactions: {},
    is_read: true,
  },
  {
    // id 7, not 3: the realtime test pushes id 3 and the thread dedupes by id.
    id: 7,
    body: '',
    sender: { id: 1, name: 'Me', avatar_url: null },
    created_at: '2026-03-10T10:02:00Z',
    is_own: true,
    is_voice: true,
    audio_url: 'https://example.test/voice.m4a',
    // The server stores the length; the client type carries it since the 2026-09-06 audit.
    audio_duration: 38,
    reactions: {},
    is_read: true,
  },
];

/*
  Edit is offered only inside the server's 24-hour window (EDIT_EXPIRED after that), so the
  tests that edit need messages dated today. Same order and ids as `mockMessages`.
*/
const recentMessages = mockMessages.map((message, index) => ({
  ...message,
  created_at: new Date(Date.now() - (mockMessages.length - index) * 60_000).toISOString(),
}));

beforeEach(() => {
  mockClipboardSet.mockClear();
  mockRecoveryVersion = 0;
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
  mockThreadSearchParams = { id: '5', name: 'Alice' };
  mockRouterPush.mockClear();
  mockRealtimeCallback = null;
  mockConversationHandlers = null;
  mockFocusCallbacks.length = 0;
  mockMarkConversationRead.mockClear();
  mockSendTypingIndicator.mockClear();
  mockToggleMessageReaction.mockClear();
  mockGetMessagingRestrictionStatus.mockClear();
  mockUpdateMessage.mockClear();
  mockDeleteMessage.mockClear();
  mockSendMessageWithAttachments.mockReset().mockResolvedValue({
    data: {
      id: 100,
      body: 'Photo update',
      sender: { id: 1, name: 'Me', avatar_url: null },
      created_at: '2026-03-10T10:03:00Z',
      is_own: true,
      is_voice: false,
      audio_url: null,
      reactions: {},
      is_read: false,
      attachments: [{ id: 8, name: 'photo.jpg', url: 'https://example.test/photo.jpg', type: 'image', size: 2048 }],
    },
  });
  mockSendVoiceMessage.mockClear();
  mockAudioRecording.stop.mockClear();
  mockAudioRecording.record.mockClear();
  mockCreateRecordingAsync.mockClear();
  mockRequestAudioPermissionsAsync.mockClear();
  mockSetAudioModeAsync.mockClear();
  mockCreateRecordingAsync.mockResolvedValue({ recording: mockAudioRecording });
  mockRequestAudioPermissionsAsync.mockResolvedValue({ granted: true });
  mockSetAudioModeAsync.mockResolvedValue(undefined);
  mockRequestMediaLibraryPermissionsAsync.mockReset();
  mockLaunchImageLibraryAsync.mockReset();
  mockRequestMediaLibraryPermissionsAsync.mockResolvedValue({ granted: true });
  mockLaunchImageLibraryAsync.mockResolvedValue({ canceled: true, assets: [] });
  mockGetMessagingRestrictionStatus.mockResolvedValue({
    data: { messaging_disabled: false, under_monitoring: false, restriction_reason: null },
  });
  mockUpdateMessage.mockResolvedValue({ data: { id: 2, body: 'Edited reply', is_edited: true } });
  mockDeleteMessage.mockResolvedValue({ data: { success: true } });
  mockToggleMessageReaction.mockResolvedValue({ data: { action: 'added', emoji: thumbsUpReaction, message_id: 1 } });
  (sendMessage as jest.Mock).mockClear();
  // Restored per test: one case below makes it REJECT, and a leaked rejection would fail
  // every later send silently.
  (sendMessage as jest.Mock).mockResolvedValue({ data: { id: 99 } });
  mockUseApi.mockReturnValue({ data: null, isLoading: false, error: null, refresh: jest.fn() });
  mockRefreshCounts.mockClear();
  jest.restoreAllMocks();
  mockLoadCreationDraft.mockReset().mockResolvedValue(null);
  mockSaveCreationDraft.mockReset().mockResolvedValue(true);
  mockClearCreationDraft.mockReset().mockResolvedValue(true);
  mockRetainMessageDraftMedia.mockReset().mockImplementation((_uri: string, filename: string) => Promise.resolve(
    filename.startsWith('voice-')
      ? 'file:///documents/message-drafts-v1/voice.m4a'
      : 'file:///documents/message-drafts-v1/photo.jpg',
  ));
  mockExistingMessageDraftMedia.mockReset().mockResolvedValue(true);
  mockRemoveMessageDraftMedia.mockReset().mockResolvedValue(undefined);
  mockRemoveMessageDraftMediaBatch.mockReset().mockResolvedValue(undefined);
  mockRemoveTransientMessageMedia.mockReset().mockResolvedValue(undefined);
  (useAppToast().show as jest.Mock).mockClear();
});

describe('ThreadScreen', () => {
  it('clears the tray notifications of the conversation being opened', async () => {
    mockUseApi.mockReturnValue({ data: { data: mockMessages, meta: { conversation: { other_user: { id: 5 } } } }, isLoading: false, error: null, refresh: jest.fn() });
    const view = render(<ThreadScreen />);

    await waitFor(() => expect(mockDismissThreadNotifications).toHaveBeenCalledWith('5'));
    view.unmount();
  });

  const originalPlatformOS = Platform.OS;

  it('clears a recovered legacy draft at its original key after successful send', async () => {
    const legacyContext = 'recipient:5:listing:0:context:none:0';
    mockLoadCreationDraft.mockImplementation(async (scope: { contextId: string }) => (
      scope.contextId === legacyContext ? { text: 'Legacy inbox draft' } : null
    ));
    mockUseApi.mockReturnValue({ data: { data: mockMessages, meta: { conversation: { other_user: { id: 5 } } } }, isLoading: false, error: null, refresh: jest.fn() });
    const view = render(<ThreadScreen />);
    await waitFor(() => expect(view.getByPlaceholderText('Type a message...').props.value).toBe('Legacy inbox draft'));
    fireEvent.press(view.getByLabelText('Send'));
    await waitFor(() => expect(mockClearCreationDraft).toHaveBeenCalledWith(expect.objectContaining({ contextId: legacyContext })));
    expect(mockSaveCreationDraft).toHaveBeenCalledWith(expect.objectContaining({ contextId: legacyContext }), expect.objectContaining({ text: 'Legacy inbox draft' }));
    view.unmount();
  });

  it('uses the same new plain draft scope from inbox and deep-link entry', async () => {
    mockThreadSearchParams = { recipientId: '5', name: 'Alice' };
    const view = render(<ThreadScreen />);
    await act(async () => {});
    fireEvent.changeText(view.getByPlaceholderText('Type a message...'), 'Shared entry draft');
    await waitFor(() => expect(mockSaveCreationDraft).toHaveBeenCalledWith(
      expect.objectContaining({ contextId: 'conversation:5' }),
      expect.objectContaining({ text: 'Shared entry draft' }),
    ));
    view.unmount();
  });

  it('defers recovery reads while the app is backgrounded', async () => {
    Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'background' });
    let onState: ((state: 'active' | 'background' | 'inactive' | 'unknown' | 'extension') => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      onState = handler;
      return { remove: jest.fn() };
    });
    const refresh = jest.fn();
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh });
    const view = render(<ThreadScreen />);
    mockRecoveryVersion = 1;
    view.rerender(<ThreadScreen />);
    expect(refresh).not.toHaveBeenCalled();
    act(() => onState?.('active'));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => {});
    view.unmount();
  });

  it('reloads the open conversation when the member returns to the app, even with no realtime reconnect', async () => {
    let onState: ((state: 'active' | 'background' | 'inactive' | 'unknown' | 'extension') => void) | undefined;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      onState = handler;
      return { remove: jest.fn() };
    });
    const refresh = jest.fn();
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh });
    const view = render(<ThreadScreen />);
    await act(async () => {});
    refresh.mockClear();
    // Realtime may be down or slow to resubscribe; messages sent meanwhile must still appear.
    act(() => onState?.('background'));
    act(() => onState?.('active'));
    expect(refresh).toHaveBeenCalledTimes(1);
    // An inactive blip (notification shade, system dialog) is not a return from the background.
    act(() => onState?.('inactive'));
    act(() => onState?.('active'));
    expect(refresh).toHaveBeenCalledTimes(1);
    await act(async () => {});
    view.unmount();
  });

  it('refetches missed messages on recovery but defers a covered conversation until focus returns', async () => {
    const refresh = jest.fn();
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh });
    const view = render(<ThreadScreen />);
    let blur: (() => void) | void;
    act(() => { blur = mockFocusCallback.current?.(); });
    mockRecoveryVersion = 1;
    view.rerender(<ThreadScreen />);
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => blur?.());
    mockRecoveryVersion = 2;
    view.rerender(<ThreadScreen />);
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => { mockFocusCallback.current?.(); });
    expect(refresh).toHaveBeenCalledTimes(2);
    await act(async () => {});
    view.unmount();
  });

  it('follows late message layout until the reader deliberately scrolls into history', async () => {
    const scrollToEnd = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn() });
    const view = render(<ThreadScreen />);
    await act(async () => {});
    const list = view.UNSAFE_getByType(FlatList);
    // Native measurement can report the initial top position before all bubbles lay out.
    const atTop = { nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 2000 }, layoutMeasurement: { height: 600 } } };
    act(() => list.props.onScroll(atTop));
    scrollToEnd.mockClear();
    act(() => list.props.onContentSizeChange(400, 2400));
    expect(scrollToEnd).toHaveBeenCalledWith({ offset: 2400, animated: false });

    // Deliberate history reading must survive later image/content measurements.
    act(() => list.props.onScrollBeginDrag());
    act(() => list.props.onScroll(atTop));
    scrollToEnd.mockClear();
    act(() => list.props.onContentSizeChange(400, 2800));
    expect(scrollToEnd).not.toHaveBeenCalled();
    view.unmount();
  });

  afterEach(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalPlatformOS });
  });

  it('renders without crashing when data is loaded', () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { toJSON } = render(<ThreadScreen />);
    expect(toJSON()).toBeTruthy();
  });

  it('🔴 refreshes the unread badge after the thread loads', () => {
    // Regression: the message badge came back at every login. Fetching a thread
    // marks it read server-side, but nothing told the badge, so it kept showing
    // a count for messages the member had already read. A forced refresh is
    // required — the throttled call is a no-op this soon after the seed.
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    render(<ThreadScreen />);

    expect(mockRefreshCounts).toHaveBeenCalledWith(true);
  });

  it('does not refresh the badge when the thread failed to load', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: new Error('nope'), refresh: jest.fn() });

    render(<ThreadScreen />);

    expect(mockRefreshCounts).not.toHaveBeenCalled();
  });

  it('gives the microphone the send button\'s place until there is something to send', () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, getByPlaceholderText, queryByLabelText } = render(<ThreadScreen />);
    expect(getByLabelText('Record voice message')).toBeTruthy();
    expect(queryByLabelText('Send')).toBeNull();

    fireEvent.changeText(getByPlaceholderText('Type a message...'), 'Hello');
    expect(getByLabelText('Send')).toBeTruthy();
    expect(queryByLabelText('Record voice message')).toBeNull();
  });

  it('keeps the native chat frame full height with an explicit background', () => {
    mockUseApi.mockReturnValue({
      data: { data: [] },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByTestId, UNSAFE_getByType } = render(<ThreadScreen />);
    const screen = getByTestId('thread-screen');
    const keyboardFrame = UNSAFE_getByType(KeyboardAvoidingView);
    const messageList = UNSAFE_getByType(FlatList);

    expect(screen.props.style).toEqual(expect.objectContaining({
      flex: 1,
      backgroundColor: '#ffffff',
    }));
    expect(keyboardFrame.props.style).toEqual(expect.objectContaining({
      flex: 1,
      backgroundColor: '#ffffff',
    }));
    expect(messageList.props.style).toEqual(expect.objectContaining({
      flex: 1,
      backgroundColor: '#ffffff',
    }));
    expect(messageList.props.contentContainerStyle).toEqual(expect.objectContaining({
      flexGrow: 1,
      backgroundColor: '#ffffff',
    }));
  });

  it('uses Android height keyboard avoidance so the composer is resized instead of panned under the header', () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'android' });
    mockUseApi.mockReturnValue({
      data: { data: [] },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { UNSAFE_getByType } = render(<ThreadScreen />);
    // What the screen asks the app's wrapper for. The wrapper turns Android "height" into
    // "padding" for React Native's own, which looks the same here and leaves no gap once
    // the keyboard closes (components/ui/KeyboardAvoidingView.test.tsx).
    const keyboardFrame = UNSAFE_getByType(AppKeyboardAvoidingView);

    expect(keyboardFrame.props.behavior).toBe('height');
    expect(keyboardFrame.props.keyboardVerticalOffset).toBe(0);
  });

  it('renders message bubbles when messages are loaded', () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByText } = render(<ThreadScreen />);
    expect(getByText('Hello there!')).toBeTruthy();
    expect(getByText('Hi back!')).toBeTruthy();
  });

  it('uses the translated member fallback for unnamed inbound senders', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: [{
          ...mockMessages[0],
          sender: { id: 5, name: null, first_name: null, last_name: null, organization_name: null, avatar_url: null },
        }],
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText } = render(<ThreadScreen />);

    expect(getByLabelText('Community member avatar')).toBeTruthy();
  });

  // F-118: a deep link's `?name=` is whatever the link's author typed. It must never
  // title a conversation — only the server's description of the other member may.
  it('titles the thread with the server-resolved member, never the name in the link', () => {
    mockThreadSearchParams = { recipientId: '42', name: 'Community Coordinator' };
    mockUseApi.mockReturnValue({
      data: { data: mockMessages, meta: { conversation: { other_user: { id: 42, name: 'Mallory' } } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const screen = render(<ThreadScreen />);

    expect(screen.queryByText('Community Coordinator')).toBeNull();
    expect(screen.getAllByText('Mallory').length).toBeGreaterThan(0);
  });

  it('shows a placeholder, not the link name, while the member is still loading', () => {
    mockThreadSearchParams = { recipientId: '42', name: 'Community Coordinator' };
    mockUseApi.mockReturnValue({ data: null, isLoading: true, error: null, refresh: jest.fn() });

    const screen = render(<ThreadScreen />);

    expect(screen.queryByText('Community Coordinator')).toBeNull();
  });

  it('renders loading state without crashing', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: true, error: null, refresh: jest.fn() });

    expect(() => render(<ThreadScreen />)).not.toThrow();
  });

  it('renders error state with retry when load fails', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: 'Network error', refresh: jest.fn() });

    const { getByText } = render(<ThreadScreen />);
    expect(getByText('Failed to load messages.')).toBeTruthy();
    expect(getByText('Retry')).toBeTruthy();
  });

  it('sends replies to the other user from conversation metadata', async () => {
    mockUseApi.mockReturnValue({
      data: {
        data: mockMessages,
        meta: {
          conversation: {
            other_user: { id: 42, name: 'Alice' },
          },
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, getByPlaceholderText } = render(<ThreadScreen />);

    fireEvent.changeText(getByPlaceholderText('Type a message...'), 'Thanks Alice');
    fireEvent.press(getByLabelText('Send'));

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(42, 'Thanks Alice', {}, 'message-operation-123');
    });
  });

  it('restores an encrypted text draft for the current account, community and conversation', async () => {
    mockLoadCreationDraft.mockResolvedValueOnce({ text: 'D62 restored message draft' });
    mockUseApi.mockReturnValue({
      data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn(),
    });

    const screen = render(<ThreadScreen />);

    await waitFor(() => expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('D62 restored message draft'));
    expect(mockLoadCreationDraft).toHaveBeenCalledWith({
      kind: 'message',
      tenantId: 'hour-timebank',
      userId: 1,
      contextId: 'conversation:5',
    });
  });

  it('does not overwrite text entered while an encrypted draft is still loading', async () => {
    let finishLoad!: (draft: { text: string }) => void;
    mockLoadCreationDraft.mockImplementationOnce(() => new Promise((resolve) => { finishLoad = resolve; }));
    mockUseApi.mockReturnValue({
      data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn(),
    });
    const screen = render(<ThreadScreen />);

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Newer text wins');
    await act(async () => { finishLoad({ text: 'Older saved text' }); });

    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('Newer text wins');
    await waitFor(() => expect(mockSaveCreationDraft).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'message', contextId: 'conversation:5' }),
      { text: 'Newer text wins', attachments: [], failedDrafts: [], voice: null },
    ));
  });

  it('autosaves text to the exact conversation and clears it after confirmed send', async () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages, meta: { conversation: { other_user: { id: 42, name: 'Alice' } } } },
      isLoading: false, error: null, refresh: jest.fn(),
    });
    const screen = render(<ThreadScreen />);
    const scope = { kind: 'message', tenantId: 'hour-timebank', userId: 1, contextId: 'conversation:5' };

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Persist this exact reply');
    await waitFor(() => expect(mockSaveCreationDraft).toHaveBeenCalledWith(
      scope,
      { text: 'Persist this exact reply', attachments: [], failedDrafts: [], voice: null },
    ));
    fireEvent.press(screen.getByLabelText('Send'));

    await waitFor(() => expect(mockClearCreationDraft).toHaveBeenCalledWith(scope));
  });

  it('sends one message when Send is tapped twice before busy state renders', async () => {
    let finish!: (value: { data: { id: number } }) => void;
    (sendMessage as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    mockUseApi.mockReturnValue({
      data: { data: mockMessages, meta: { conversation: { other_user: { id: 42, name: 'Alice' } } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });
    const screen = render(<ThreadScreen />);
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Only once');
    const send = screen.getByLabelText('Send');

    fireEvent.press(send);
    fireEvent.press(send);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    finish({ data: { id: 100 } });
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  });

  /**
   * 🔴 The legal-acceptance gate is attached per WRITE route, so sending a message is one of
   * the actions it refuses. `lib/api/client.ts` opens the acceptance screen centrally for that
   * code — so before this, the member got the screen explaining it AND a red "Message failed
   * to send. Tap to retry." on top. Measured on a device 2026-08-22. Retrying changes nothing
   * until they accept, and two explanations of one event is worse than one.
   */
  it('🔴 does not report a legal-acceptance refusal as a failed send', async () => {
    const { ApiResponseError } = jest.requireActual('@/lib/api/client');
    mockUseApi.mockReturnValue({
      data: {
        data: mockMessages,
        meta: { conversation: { other_user: { id: 42, name: 'Alice' } } },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    (sendMessage as jest.Mock).mockRejectedValue(
      new ApiResponseError(403, 'Acceptance required', undefined, 'LEGAL_ACCEPTANCE_REQUIRED'),
    );

    const { getByPlaceholderText, getByLabelText } = render(<ThreadScreen />);

    fireEvent.changeText(getByPlaceholderText('Type a message...'), 'Legal gate walk');
    fireEvent.press(getByLabelText('Send'));

    await waitFor(() => expect(sendMessage).toHaveBeenCalled());
    expect(useAppToast().show).not.toHaveBeenCalled();
    // The body is restored so accepting and pressing send again loses nothing.
    await waitFor(() => expect(getByPlaceholderText('Type a message...').props.value).toBe('Legal gate walk'));
  });

  it('still reports an ordinary send failure', async () => {
    const { ApiResponseError } = jest.requireActual('@/lib/api/client');
    mockUseApi.mockReturnValue({
      data: {
        data: mockMessages,
        meta: { conversation: { other_user: { id: 42, name: 'Alice' } } },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    (sendMessage as jest.Mock).mockRejectedValue(new ApiResponseError(500, 'Server error'));

    const { getByPlaceholderText, getByLabelText } = render(<ThreadScreen />);

    fireEvent.changeText(getByPlaceholderText('Type a message...'), 'Ordinary failure');
    fireEvent.press(getByLabelText('Send'));

    await waitFor(() => expect(useAppToast().show).toHaveBeenCalled());
  });

  it('sends contextual fields for a new conversation from deep-link params', async () => {
    mockThreadSearchParams = {
      recipientId: '42',
      name: 'Alice',
      listing: '9',
      context_type: 'job',
      context_id: '44',
    };
    mockUseApi.mockReturnValue({
      data: { data: [] },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, getByPlaceholderText } = render(<ThreadScreen />);

    fireEvent.changeText(getByPlaceholderText('Type a message...'), 'I can help with this.');
    fireEvent.press(getByLabelText('Send'));

    await waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(42, 'I can help with this.', {
        listing_id: 9,
        context_type: 'job',
        context_id: 44,
      }, 'message-operation-123');
    });
  });

  it('retains a failed photo with its own draft while the next text draft is being written', async () => {
    let rejectUpload!: (reason: Error) => void;
    mockSendMessageWithAttachments.mockImplementation(() => new Promise((_resolve, reject) => { rejectUpload = reject; }));
    const screen = await attachAPhoto();
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Photo caption');
    fireEvent.press(screen.getByLabelText('Send'));
    await waitFor(() => expect(mockSendMessageWithAttachments).toHaveBeenCalled());
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Next text draft');
    await act(async () => rejectUpload(new Error('Upload disconnected')));
    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('Next text draft');
    expect(screen.queryByLabelText('Remove photo.jpg')).toBeNull();
    fireEvent.press(screen.getByText('Edit unsent draft'));
    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('Photo caption');
    expect(screen.getByLabelText('Remove photo.jpg')).toBeTruthy();
    fireEvent.press(screen.getByText('Edit unsent draft'));
    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('Next text draft');
    expect(screen.queryByLabelText('Remove photo.jpg')).toBeNull();
  });

  it('restores and cycles multiple failed drafts without hiding photo-only content', async () => {
    mockLoadCreationDraft.mockResolvedValueOnce({
      text: 'Current draft',
      failedDrafts: [
        {
          body: '',
          attachments: [{
            id: 'failed-photo',
            uri: 'file:///documents/message-drafts-v1/failed-photo.jpg',
            name: 'failed-photo.jpg',
            mimeType: 'image/jpeg',
          }],
        },
        { body: 'Second failed draft', attachments: [] },
      ],
    });
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn() });
    const screen = render(<ThreadScreen />);

    await waitFor(() => expect(screen.getByText('failed-photo.jpg')).toBeTruthy());
    fireEvent.press(screen.getByText('Edit unsent draft'));
    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('');
    expect(screen.getByLabelText('Remove failed-photo.jpg')).toBeTruthy();

    fireEvent.press(screen.getByText('Edit unsent draft'));
    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('Second failed draft');
    expect(screen.queryByLabelText('Remove failed-photo.jpg')).toBeNull();
    await waitFor(() => expect(mockSaveCreationDraft).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'message', contextId: 'conversation:5' }),
      expect.objectContaining({
        text: 'Second failed draft',
        failedDrafts: [
          { body: 'Current draft', attachments: [] },
          expect.objectContaining({ attachments: [expect.objectContaining({ name: 'failed-photo.jpg' })] }),
        ],
      }),
    ));
  });

  it('keeps a visible warning until encrypted message-draft autosave recovers', async () => {
    mockSaveCreationDraft.mockImplementation(async (_scope, draft: { text?: string }) => draft.text !== 'Storage-pressure draft');
    const screen = render(<ThreadScreen />);
    act(() => { mockFocusCallback.current?.(); });
    await waitFor(() => expect(mockLoadCreationDraft).toHaveBeenCalled());

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Storage-pressure draft');
    await waitFor(() => expect(screen.getByTestId('message-draft-storage-warning')).toBeTruthy());

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Storage-pressure draft retry');
    await waitFor(() => expect(mockSaveCreationDraft).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ text: 'Storage-pressure draft retry' }),
    ));
    await waitFor(() => expect(screen.queryByTestId('message-draft-storage-warning')).toBeNull());
  });


  it('preserves a composer draft and photo when editing an older message', async () => {
    const screen = await attachAPhoto();
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Unsent photo caption');
    fireEvent.press(screen.getAllByTestId(/^message-bubble-/)[1]);
    fireEvent.press(screen.getAllByLabelText('Message options')[0]);
    fireEvent.press(screen.getByLabelText('Edit'));
    expect(screen.queryByLabelText('Remove photo.jpg')).toBeNull();
    fireEvent.press(screen.getByLabelText('Cancel edit'));
    fireEvent.press(screen.getByText('Edit unsent draft'));
    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('Unsent photo caption');
    expect(screen.getByLabelText('Remove photo.jpg')).toBeTruthy();
  });

  it('opens the photo library even when photo access was refused for good', async () => {
    // The system picker needs no library permission; asking first made one
    // refusal on iOS permanent.
    mockRequestMediaLibraryPermissionsAsync.mockResolvedValue({ granted: false, canAskAgain: false });
    const screen = render(<ThreadScreen />);
    fireEvent.press(screen.getByLabelText('Add attachment'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalledTimes(1));
    expect(mockRequestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
  });

  it('prevents overlapping photo picker opens', async () => {
    let finish!: (value: unknown) => void;
    mockLaunchImageLibraryAsync.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const screen = render(<ThreadScreen />);
    const pick = screen.getByLabelText('Add attachment');
    act(() => { fireEvent.press(pick); fireEvent.press(pick); });
    expect(mockLaunchImageLibraryAsync).toHaveBeenCalledTimes(1);
    await act(async () => finish({ canceled: true, assets: null }));
  });

  it.each(['picker'])('reports a photo %s failure and allows another attempt with the draft preserved', async (stage) => {
    mockLaunchImageLibraryAsync.mockRejectedValueOnce(new Error('Native picker unavailable'));
    const screen = render(<ThreadScreen />);
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Keep my caption');
    fireEvent.press(screen.getByLabelText('Add attachment'));
    await waitFor(() => expect(useAppToast().show).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' })));
    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('Keep my caption');
    fireEvent.press(screen.getByLabelText('Add attachment'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalledTimes(stage === 'picker' ? 2 : 1));
  });

  it('does not retain picked photos returned after departure', async () => {
    let finish!: (value: unknown) => void;
    mockLaunchImageLibraryAsync.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const screen = render(<ThreadScreen />);
    fireEvent.press(screen.getByLabelText('Add attachment'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalled());
    screen.unmount();
    await act(async () => finish({ canceled: false, assets: [{ uri: 'file:///tmp/late.jpg', fileName: 'late.jpg' }] }));
    expect(mockRetainMessageDraftMedia).not.toHaveBeenCalled();
  });

  it('removes a managed photo copy that finishes after departure', async () => {
    let finishCopy!: (value: string) => void;
    mockLaunchImageLibraryAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/late.jpg', fileName: 'late.jpg', width: 800, height: 600 }] });
    mockRetainMessageDraftMedia.mockReturnValueOnce(new Promise((resolve) => { finishCopy = resolve; }));
    const screen = render(<ThreadScreen />);
    fireEvent.press(screen.getByLabelText('Add attachment'));
    await waitFor(() => expect(mockRetainMessageDraftMedia).toHaveBeenCalled());
    screen.unmount();
    await act(async () => finishCopy('file:///documents/message-drafts-v1/late.jpg'));
    expect(mockRemoveMessageDraftMediaBatch).toHaveBeenCalledWith(['file:///documents/message-drafts-v1/late.jpg']);
  });

  /** Opens the thread, picks one photo from the library, and returns the screen. */
  async function attachAPhoto() {
    mockLaunchImageLibraryAsync.mockResolvedValue({
      canceled: false,
      assets: [{
        uri: 'file:///tmp/photo.jpg',
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        fileSize: 2048,
      }],
    });
    mockUseApi.mockReturnValue({
      data: {
        data: recentMessages,
        meta: { conversation: { other_user: { id: 42, name: 'Alice' } } },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const screen = render(<ThreadScreen />);
    await waitFor(() => expect(mockLoadCreationDraft).toHaveBeenCalled());
    await act(async () => {});
    fireEvent.press(screen.getByLabelText('Add attachment'));
    await waitFor(() => expect(screen.getByText('photo.jpg')).toBeTruthy());
    return screen;
  }

  it('restores an existing managed photo for the exact conversation after process death', async () => {
    mockLoadCreationDraft.mockResolvedValueOnce({
      text: 'Restored caption',
      attachments: [{
        id: 'persisted-photo',
        uri: 'file:///documents/message-drafts-v1/restored.jpg',
        name: 'restored.jpg',
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        size: 2048,
      }],
    });
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn() });

    const screen = render(<ThreadScreen />);

    await waitFor(() => expect(screen.getByLabelText('Remove restored.jpg')).toBeTruthy());
    expect(screen.getByPlaceholderText('Type a message...').props.value).toBe('Restored caption');
    expect(mockExistingMessageDraftMedia).toHaveBeenCalledWith('file:///documents/message-drafts-v1/restored.jpg');
  });

  it('drops persisted attachment metadata when its managed file no longer exists', async () => {
    mockExistingMessageDraftMedia.mockResolvedValueOnce(false);
    mockLoadCreationDraft.mockResolvedValueOnce({
      text: '',
      attachments: [{ id: 'missing', uri: 'file:///documents/message-drafts-v1/missing.jpg', name: 'missing.jpg', mimeType: 'image/jpeg' }],
    });
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn() });

    const screen = render(<ThreadScreen />);

    await waitFor(() => expect(mockExistingMessageDraftMedia).toHaveBeenCalled());
    expect(screen.queryByLabelText('Remove missing.jpg')).toBeNull();
    await waitFor(() => expect(mockClearCreationDraft).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'message', contextId: 'conversation:5' }),
    ));
  });

  it('copies a picked photo into managed storage and persists its metadata', async () => {
    const screen = await attachAPhoto();

    expect(mockRetainMessageDraftMedia).toHaveBeenCalledWith('file:///tmp/photo.jpg', 'photo.jpg');
    await waitFor(() => expect(mockSaveCreationDraft).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'message', contextId: 'conversation:5' }),
      expect.objectContaining({
        attachments: [expect.objectContaining({ uri: 'file:///documents/message-drafts-v1/photo.jpg', name: 'photo.jpg' })],
      }),
    ));
    fireEvent.press(screen.getByLabelText('Remove photo.jpg'));
    expect(mockRemoveMessageDraftMedia).toHaveBeenCalledWith('file:///documents/message-drafts-v1/photo.jpg');
  });

  it('keeps a picked photo visible and warns when the durable copy fails', async () => {
    mockRetainMessageDraftMedia.mockResolvedValueOnce(null);
    const screen = await attachAPhoto();

    expect(screen.getByLabelText('Remove photo.jpg')).toBeTruthy();
    expect(useAppToast().show).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Photo kept for this session',
      variant: 'warning',
    }));
  });

  it('attaches images and sends them through the multipart message helper', async () => {
    mockLaunchImageLibraryAsync.mockResolvedValue({
      canceled: false,
      assets: [{
        uri: 'file:///tmp/photo.jpg',
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        width: 800,
        height: 600,
        fileSize: 2048,
      }],
    });
    mockUseApi.mockReturnValue({
      data: {
        data: mockMessages,
        meta: {
          conversation: {
            other_user: { id: 42, name: 'Alice' },
          },
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, getByPlaceholderText, getByText } = render(<ThreadScreen />);

    fireEvent.press(getByLabelText('Add attachment'));

    await waitFor(() => {
      expect(getByText('photo.jpg')).toBeTruthy();
    });

    fireEvent.changeText(getByPlaceholderText('Type a message...'), 'Photo update');
    fireEvent.press(getByLabelText('Send'));

    await waitFor(() => {
      expect(mockSaveCreationDraft).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'message', contextId: 'conversation:5' }),
        expect.objectContaining({
          text: 'Photo update',
          attachments: [expect.objectContaining({ uri: 'file:///documents/message-drafts-v1/photo.jpg' })],
        }),
      );
      expect(mockSendMessageWithAttachments).toHaveBeenCalledWith(
        42,
        'Photo update',
        expect.arrayContaining([
          expect.objectContaining({ uri: 'file:///documents/message-drafts-v1/photo.jpg', name: 'photo.jpg', mimeType: 'image/jpeg' }),
        ]),
        undefined,
        // 🔴 The fifth argument is what makes the upload observable and stoppable.
        expect.objectContaining({ onProgress: expect.any(Function), signal: expect.anything(), idempotencyKey: 'message-operation-123' }),
      );
    });
    await waitFor(() => expect(mockRemoveMessageDraftMediaBatch).toHaveBeenCalledWith([
      'file:///documents/message-drafts-v1/photo.jpg',
    ]));
  });

  it('does not dispatch an immediate photo send when its recovery manifest cannot be saved', async () => {
    mockSaveCreationDraft.mockResolvedValue(false);
    const screen = await attachAPhoto();
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Must remain recoverable');
    fireEvent.press(screen.getByLabelText('Send'));

    await waitFor(() => expect(mockSaveCreationDraft).toHaveBeenCalled());
    expect(mockSendMessageWithAttachments).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Remove photo.jpg')).toBeTruthy();
  });

  /*
    🔴 A photo upload used to show a spinner with no number and no way out. React
    Native's fetch reports nothing at all while a body is going out, so on a slow
    connection the only escape was force-quitting the app. Audit 2026-09-07, fixed
    2026-09-08.
  */
  describe('sending photos shows progress and can be stopped', () => {
    async function startAnUpload() {
      let reportProgress: ((percent: number) => void) | undefined;
      let abortSignal: AbortSignal | undefined;
      mockSendMessageWithAttachments.mockImplementation(
        (
          _id: number,
          _body: string,
          _attachments: unknown[],
          _options: unknown,
          upload?: { onProgress?: (p: number) => void; signal?: AbortSignal },
        ) => {
          reportProgress = upload?.onProgress;
          abortSignal = upload?.signal;
          return new Promise(() => { /* held open, like a real upload in flight */ });
        },
      );

      const screen = await attachAPhoto();
      fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Photo update');
      fireEvent.press(screen.getByLabelText('Send'));
      await waitFor(() => expect(mockSendMessageWithAttachments).toHaveBeenCalled());
      return { screen, reportProgress: () => reportProgress, abortSignal: () => abortSignal };
    }

    it('shows how far along the upload is', async () => {
      const { screen, reportProgress } = await startAnUpload();

      expect(screen.getByTestId('thread-upload-progress')).toBeTruthy();

      await act(async () => { reportProgress()?.(42); });
      expect(screen.getByTestId('thread-upload-progress')).toHaveTextContent(/42%/);
    });

    it('gives the member a way to stop it', async () => {
      const { screen, abortSignal } = await startAnUpload();

      fireEvent.press(screen.getByTestId('thread-upload-cancel'));

      expect(abortSignal()?.aborted).toBe(true);
    });
  });

  it('renders message attachments with open actions', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: [{
          ...mockMessages[0],
          attachments: [{ id: 8, name: 'photo.jpg', url: 'https://example.test/photo.jpg', type: 'image', size: 2048 }],
        }],
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, queryByLabelText } = render(<ThreadScreen />);

    // AWID accessibility report: a photo is never announced by its file name.
    expect(getByLabelText('Open photo')).toBeTruthy();
    expect(queryByLabelText('Open photo.jpg')).toBeNull();
  });

  // AWID accessibility report, point 6: the sender's description is read out with the photo.
  it('reads a described photo out with its description', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: [{
          ...mockMessages[0],
          attachments: [{ id: 8, name: 'IMG_2041.jpg', url: 'https://example.test/p.jpg', type: 'image', size: 2048, alt_text: 'A red bicycle' }],
        }],
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText } = render(<ThreadScreen />);

    expect(getByLabelText('Open photo: A red bicycle')).toBeTruthy();
  });

  it('keeps a document\'s name, which is what tells it apart', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: [{
          ...mockMessages[0],
          attachments: [{ id: 9, name: 'rota.pdf', url: 'https://example.test/rota.pdf', type: 'file', size: 2048 }],
        }],
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText } = render(<ThreadScreen />);

    expect(getByLabelText('Open rota.pdf')).toBeTruthy();
  });

  it('sends the description written for an attached photo', async () => {
    const screen = await attachAPhoto();
    fireEvent.changeText(screen.getByLabelText('Describe this photo (optional)'), 'Two cups of tea');
    fireEvent.press(screen.getByLabelText('Send'));

    await waitFor(() => expect(mockSendMessageWithAttachments).toHaveBeenCalledWith(
      42,
      '',
      [expect.objectContaining({ name: 'photo.jpg', alt: 'Two cups of tea' })],
      undefined,
      expect.anything(),
    ));
  });

  it('records and sends a voice message through the voice upload helper', async () => {
    mockUseApi.mockReturnValue({
      data: {
        data: mockMessages,
        meta: {
          conversation: {
            other_user: { id: 42, name: 'Alice' },
          },
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, getByText } = render(<ThreadScreen />);

    fireEvent.press(getByLabelText('Record voice message'));

    await waitFor(() => {
      expect(mockRequestAudioPermissionsAsync).toHaveBeenCalled();
      expect(mockSetAudioModeAsync).toHaveBeenCalledWith(expect.objectContaining({
        allowsRecording: true,
        playsInSilentMode: true,
        interruptionMode: 'duckOthers',
        shouldRouteThroughEarpiece: false,
      }));
      expect(mockCreateRecordingAsync).toHaveBeenCalled();
      expect(getByText('Recording voice message')).toBeTruthy();
    });

    fireEvent.press(getByLabelText('Stop'));

    await waitFor(() => {
      expect(mockAudioRecording.stop).toHaveBeenCalled();
      expect(getByText('Voice message ready')).toBeTruthy();
    });

    fireEvent.press(getByLabelText('Send voice message'));

    await waitFor(() => {
      /**
       * 🔴 The fourth argument is the recorded length in seconds, and it must be sent.
       * `MessagesController::sendVoice()` used to pass a literal 0 to the uploader, which
       * stores `max(1, duration)` — so every voice message on the platform was recorded as
       * one second long and shown to the recipient as "0:00" (measured on a device
       * 2026-08-22). It is 0 here because this test never lets the recording timer tick;
       * `lib/api/messages.test.ts` covers the real values, including that 0 means the field
       * is omitted so the server's own floor applies.
       */
      expect(mockSendVoiceMessage).toHaveBeenCalledWith(42, 'file:///documents/message-drafts-v1/voice.m4a', undefined, 0, 'message-operation-123');
    });
    expect(mockRetainMessageDraftMedia).toHaveBeenCalledWith('file:///tmp/voice.m4a', expect.stringMatching(/^voice-\d+\.m4a$/));
    expect(mockRemoveTransientMessageMedia).toHaveBeenCalledWith('file:///tmp/voice.m4a');
    await waitFor(() => expect(mockRemoveMessageDraftMedia).toHaveBeenCalledWith('file:///documents/message-drafts-v1/voice.m4a'));
  });

  it('finalizes and persists an active recording when the app backgrounds', async () => {
    let appStateChange: ((state: 'active' | 'background' | 'inactive' | 'unknown' | 'extension') => void) | null = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
      appStateChange = listener;
      return { remove: jest.fn() };
    });
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn() });
    const ui = render(<ThreadScreen />);

    fireEvent.press(ui.getByLabelText('Record voice message'));
    await waitFor(() => expect(ui.getByText('Recording voice message')).toBeTruthy());
    await act(async () => { appStateChange?.('background'); });

    await waitFor(() => expect(ui.getByText('Voice message ready')).toBeTruthy());
    expect(mockAudioRecording.stop).toHaveBeenCalledTimes(1);
    expect(mockRetainMessageDraftMedia).toHaveBeenCalledWith('file:///tmp/voice.m4a', expect.stringMatching(/^voice-\d+\.m4a$/));
    await waitFor(() => expect(mockSaveCreationDraft).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'message', contextId: 'conversation:5' }),
      expect.objectContaining({ voice: { uri: 'file:///documents/message-drafts-v1/voice.m4a', durationSeconds: 0 } }),
    ));
  });

  it('restores a stopped voice note and its duration from the exact conversation draft', async () => {
    mockLoadCreationDraft.mockResolvedValueOnce({
      text: '',
      voice: { uri: 'file:///documents/message-drafts-v1/restored-voice.m4a', durationSeconds: 12 },
    });
    mockUseApi.mockReturnValue({ data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn() });

    const ui = render(<ThreadScreen />);

    await waitFor(() => expect(ui.getByText('Voice message ready')).toBeTruthy());
    // Its own player, to listen before sending.
    expect(ui.getByTestId('voice-bubble-12000')).toBeTruthy();
    expect(mockExistingMessageDraftMedia).toHaveBeenCalledWith('file:///documents/message-drafts-v1/restored-voice.m4a');
    fireEvent.press(ui.getByLabelText('Cancel voice message'));
    await waitFor(() => expect(mockRemoveMessageDraftMedia).toHaveBeenCalledWith('file:///documents/message-drafts-v1/restored-voice.m4a'));
  });

  it('does not start a recorder when permission returns after leaving', async () => {
    let finish!: (value: { granted: boolean }) => void;
    mockRequestAudioPermissionsAsync.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const screen = render(<ThreadScreen />);
    fireEvent.press(screen.getByLabelText('Record voice message'));
    screen.unmount();
    await act(async () => { finish({ granted: true }); });
    expect(mockCreateRecordingAsync).not.toHaveBeenCalled();
    expect(mockAudioRecording.record).not.toHaveBeenCalled();
  });

  it('prevents overlapping record requests while permission is pending', async () => {
    let finish!: (value: { granted: boolean }) => void;
    mockRequestAudioPermissionsAsync.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    const screen = render(<ThreadScreen />);
    fireEvent.press(screen.getByLabelText('Record voice message'));
    fireEvent.press(screen.getByLabelText('Record voice message'));
    expect(mockRequestAudioPermissionsAsync).toHaveBeenCalledTimes(1);
    await act(async () => { finish({ granted: true }); });
    expect(mockAudioRecording.record).toHaveBeenCalledTimes(1);
    screen.unmount();
  });

  it('preserves a recorded voice duration when a failed upload is retried', async () => {
    jest.useFakeTimers();
    try {
      mockUseApi.mockReturnValue({
        data: { data: mockMessages, meta: { conversation: { other_user: { id: 42, name: 'Alice' } } } },
        isLoading: false, error: null, refresh: jest.fn(),
      });
      mockSendVoiceMessage.mockRejectedValueOnce(new Error('Network unavailable'));
      const ui = render(<ThreadScreen />);
      fireEvent.press(ui.getByLabelText('Record voice message'));
      await waitFor(() => expect(ui.getByText('Recording voice message')).toBeTruthy());
      act(() => { jest.advanceTimersByTime(7000); });
      fireEvent.press(ui.getByLabelText('Stop'));
      await waitFor(() => expect(ui.getByText('Voice message ready')).toBeTruthy());
      fireEvent.press(ui.getByLabelText('Send voice message'));
      await waitFor(() => expect(mockSendVoiceMessage).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(ui.getByText('Voice message ready')).toBeTruthy());
      fireEvent.press(ui.getByLabelText('Send voice message'));
      await waitFor(() => expect(mockSendVoiceMessage).toHaveBeenCalledTimes(2));
      expect(mockSendVoiceMessage.mock.calls[0][3]).toBe(7);
      expect(mockSendVoiceMessage.mock.calls[1][3]).toBe(7);
      ui.unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  describe('safeguarding review notice', () => {
    const reviewNotice = 'Messages in this conversation may be reviewed by a coordinator for safeguarding, or visible to someone a participant trusts to support them.';
    const conversation = () => mockUseApi.mockReturnValue({
      data: { data: mockMessages, meta: { conversation: { other_user: { id: 42, name: 'Alice' } } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    it('tells the member messages may be reviewed, asking about this partner', async () => {
      mockGetMessagingRestrictionStatus.mockResolvedValue({
        data: { messaging_disabled: false, under_monitoring: false, restriction_reason: null, review_notice_required: true },
      });
      conversation();

      const { getByText } = render(<ThreadScreen />);

      await waitFor(() => expect(getByText(reviewNotice)).toBeTruthy());
      expect(mockGetMessagingRestrictionStatus).toHaveBeenCalledWith(42);
    });

    it('shows the same notice when only a supporter may view the conversation', async () => {
      mockGetMessagingRestrictionStatus.mockResolvedValue({
        data: { messaging_disabled: false, under_monitoring: false, restriction_reason: null, review_notice_required: false, supporter_view_notice_required: true },
      });
      conversation();

      const { getByText } = render(<ThreadScreen />);

      await waitFor(() => expect(getByText(reviewNotice)).toBeTruthy());
    });

    it('stays hidden when the community does not copy messages and no supporter can view', async () => {
      mockGetMessagingRestrictionStatus.mockResolvedValue({
        data: { messaging_disabled: false, under_monitoring: false, restriction_reason: null, review_notice_required: false, supporter_view_notice_required: false },
      });
      conversation();

      const { queryByText } = render(<ThreadScreen />);

      await waitFor(() => expect(mockGetMessagingRestrictionStatus).toHaveBeenCalled());
      await waitFor(() => expect(queryByText(reviewNotice)).toBeNull());
    });
  });

  it('shows messaging restriction notice and blocks sends when disabled', async () => {
    mockGetMessagingRestrictionStatus.mockResolvedValue({
      data: { messaging_disabled: true, under_monitoring: true, restriction_reason: 'Safety review' },
    });
    mockUseApi.mockReturnValue({
      data: {
        data: mockMessages,
        meta: {
          conversation: {
            other_user: { id: 42, name: 'Alice' },
          },
        },
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, getByPlaceholderText, getByText } = render(<ThreadScreen />);

    await waitFor(() => {
      expect(getByText('Messaging paused')).toBeTruthy();
      expect(getByText('Please contact your community team before sending more messages.')).toBeTruthy();
    });

    expect(getByPlaceholderText('Type a message...').props.editable).toBe(false);
    expect(getByLabelText('Record voice message').props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
    expect(getByLabelText('Add attachment').props.accessibilityState).toEqual(expect.objectContaining({ disabled: true }));
  });

  it('edits an own text message through message options', async () => {
    mockUseApi.mockReturnValue({
      data: { data: recentMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getAllByLabelText, getAllByTestId, getByDisplayValue, getByLabelText, getByText } = render(<ThreadScreen />);

    // Quick actions are hidden until the bubble is tapped (audit 2026-09-05).
    fireEvent.press(getAllByTestId(/^message-bubble-/)[1]);
    fireEvent.press(getAllByLabelText('Message options')[0]);
    fireEvent.press(getByLabelText('Edit'));

    expect(getByText('Editing message')).toBeTruthy();
    fireEvent.changeText(getByDisplayValue('Hi back!'), 'Edited reply');
    fireEvent.press(getByLabelText('Save edit'));

    await waitFor(() => {
      expect(mockUpdateMessage).toHaveBeenCalledWith(2, 'Edited reply');
      expect(getByText('Edited reply')).toBeTruthy();
      expect(getByText('Edited')).toBeTruthy();
    });
  });

  it('deletes a message for the current user through message options', async () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getAllByLabelText, getAllByTestId, queryByText } = render(<ThreadScreen />);

    fireEvent.press(getAllByTestId(/^message-bubble-/)[0]);
    fireEvent.press(getAllByLabelText('Message options')[0]);
    await act(async () => {
      fireEvent.press(getAllByLabelText('Delete for me')[0]);
    });

    await waitFor(() => {
      expect(mockDeleteMessage).toHaveBeenCalledWith(1, 'self');
      expect(queryByText('Hello there!')).toBeNull();
    });
  });

  it('shows supported context cards that open native detail routes', () => {
    mockThreadSearchParams = {
      recipientId: '42',
      name: 'Alice',
      context_type: 'job',
      context_id: '44',
    };
    mockUseApi.mockReturnValue({
      data: { data: [] },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, getByText, getByTestId } = render(<ThreadScreen />);

    // Until its title is known, and when it cannot be read, its kind alone: never a number.
    expect(getByText('Job')).toBeTruthy();
    expect(getByTestId('thread-context-card').props.style).toEqual(expect.objectContaining({ minHeight: 48 }));

    fireEvent.press(getByLabelText('Job, Open context'));

    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/job-detail',
      params: { id: '44' },
    });
  });

  it('shows context cards from loaded message metadata for existing conversations', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: [
          { ...mockMessages[0], context_type: 'event', context_id: 12 },
          mockMessages[1],
        ],
      },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByLabelText, getByText } = render(<ThreadScreen />);

    expect(getByText('Event')).toBeTruthy();

    fireEvent.press(getByLabelText('Event, Open context'));

    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/event-detail',
      params: { id: '12' },
    });
  });

  it('marks realtime inbound messages as read while the thread is open', async () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByText } = render(<ThreadScreen />);

    expect(mockRealtimeCallback).toBeTruthy();
    act(() => {
      mockRealtimeCallback?.({
        id: 3,
        body: 'Fresh update',
        sender: { id: 5, name: 'Alice', avatar_url: null },
        sender_id: 5,
        created_at: '2026-03-10T10:02:00Z',
        is_own: false,
        is_voice: false,
        audio_url: null,
        reactions: {},
        is_read: false,
      });
    });

    await waitFor(() => {
      expect(getByText('Fresh update')).toBeTruthy();
      expect(mockMarkConversationRead).toHaveBeenCalledWith(5);
    });
  });

  it('toggles message reactions and updates the visible count', async () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getAllByLabelText, getAllByTestId, queryByText } = render(<ThreadScreen />);

    fireEvent.press(getAllByTestId(/^message-bubble-/)[0]);
    fireEvent.press(getAllByLabelText(`React with ${thumbsUpReaction}`)[0]);

    await waitFor(() => {
      expect(mockToggleMessageReaction).toHaveBeenCalledWith(1, thumbsUpReaction);
      // Mine, and the only one: a selected pill with no count.
      expect(getAllByLabelText(new RegExp(`You reacted with ${thumbsUpReaction}$`))[0].props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    });
    expect(queryByText('1')).toBeNull();
  });

  it('offers a way back to older messages instead of stopping at the first page', async () => {
    /*
      🔴 S3-13: the thread fetched one page — the server sends 50 — and offered nothing to
      say more existed. A long conversation was silently truncated (audit 2026-09-06).
    */
    mockUseApi.mockReturnValue({
      data: { data: mockMessages, meta: { per_page: 50, has_more: true, cursor: 'cursor-2' } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });
    mockGetThread.mockResolvedValueOnce({
      data: [{
        id: 40,
        body: 'A much older message',
        sender: { id: 5, name: 'Alice', avatar_url: null },
        created_at: '2026-03-01T09:00:00Z',
        is_own: false,
        is_voice: false,
        audio_url: null,
        reactions: {},
        is_read: true,
      }],
      meta: { per_page: 50, has_more: false, cursor: null },
    });

    const { getByText, queryByText } = render(<ThreadScreen />);

    expect(queryByText('A much older message')).toBeNull();
    fireEvent.press(getByText('Load earlier messages'));

    await waitFor(() => expect(getByText('A much older message')).toBeTruthy());
    // The server said there is nothing above that page, so the button goes.
    await waitFor(() => expect(queryByText('Load earlier messages')).toBeNull());
  });

  it('gives the voice bubble the length the server stored, so it does not read 0:00', () => {
    /*
      🔴 The server records `audio_duration` and the client type never carried it, so every
      voice note showed 0:00 until the member pressed play (emulator, 2026-09-05).
    */
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getByTestId } = render(<ThreadScreen />);

    // 38 seconds, in milliseconds, as the audio component expects.
    expect(getByTestId('voice-bubble-38000')).toBeTruthy();
  });

  /*
    🔴 Audit F09. This screen subscribes in a plain effect rather than a focus-scoped
    one, so following the conversation's "Regarding" card to the listing or event pushes a
    screen ON TOP of a thread that stays mounted and subscribed. The handler nonetheless
    marked every incoming message read - locally and on the server - and its existence told
    the realtime provider a viewer had taken it, so the badge never rose. A member who could
    not see the message was recorded as having read it, with nothing to tell them otherwise.

    The message must still ARRIVE while the thread is covered; only the acknowledgement
    waits. Both halves are asserted.
  */
  it('receives but does not acknowledge a message while another screen covers the thread', async () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn(),
    });

    const { getByText } = render(<ThreadScreen />);
    expect(mockFocusCallback.current).toBeTruthy();

    // Open the linked listing: the thread blurs but stays mounted and subscribed.
    let cleanup: (() => void) | void;
    act(() => { cleanup = mockFocusCallback.current?.(); });
    act(() => { cleanup?.(); });

    mockMarkConversationRead.mockClear();
    let acknowledged: boolean | void = undefined;
    act(() => {
      acknowledged = mockRealtimeCallback?.({
        id: 4,
        body: 'Arrived while you were away',
        sender: { id: 5, name: 'Alice', avatar_url: null },
        sender_id: 5,
        created_at: '2026-03-10T10:05:00Z',
        is_own: false,
        is_voice: false,
        audio_url: null,
        reactions: {},
        is_read: false,
      });
    });

    // Still delivered and cached, so it is there when the member comes back.
    await waitFor(() => expect(getByText('Arrived while you were away')).toBeTruthy());
    // But not marked read, and reported to the provider as unseen so the badge rises.
    expect(mockMarkConversationRead).not.toHaveBeenCalled();
    expect(acknowledged).toBe(false);
  });

  it('clears what arrived while it was covered as soon as the member comes back', async () => {
    // Otherwise a member returns to a thread they are looking at and a stale badge stays up
    // until they happen to tap something.
    mockUseApi.mockReturnValue({
      data: { data: mockMessages }, isLoading: false, error: null, refresh: jest.fn(),
    });

    render(<ThreadScreen />);

    let cleanup: (() => void) | void;
    act(() => { cleanup = mockFocusCallback.current?.(); });
    act(() => { cleanup?.(); });

    act(() => {
      mockRealtimeCallback?.({
        id: 5,
        body: 'Missed you',
        sender: { id: 5, name: 'Alice', avatar_url: null },
        sender_id: 5,
        created_at: '2026-03-10T10:06:00Z',
        is_own: false,
        is_voice: false,
        audio_url: null,
        reactions: {},
        is_read: false,
      });
    });

    mockMarkConversationRead.mockClear();
    act(() => { mockFocusCallback.current?.(); });

    await waitFor(() => expect(mockMarkConversationRead).toHaveBeenCalledWith(5));
  });

  it('shows the quick-react row only for the tapped message, not under every bubble', () => {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });

    const { getAllByTestId, queryAllByLabelText } = render(<ThreadScreen />);

    // Nothing is expanded on first render — the thread reads as messages, not buttons.
    expect(queryAllByLabelText(`React with ${thumbsUpReaction}`)).toHaveLength(0);

    fireEvent.press(getAllByTestId(/^message-bubble-/)[0]);
    expect(queryAllByLabelText(`React with ${thumbsUpReaction}`)).toHaveLength(1);

    // Tapping the same bubble again folds it away.
    fireEvent.press(getAllByTestId(/^message-bubble-/)[0]);
    expect(queryAllByLabelText(`React with ${thumbsUpReaction}`)).toHaveLength(0);
  });
});

/*
  Read receipts: one tick = the server has it, two ticks = the other member has read it.
  Two states only, no "delivered" — the API has no such state. Own bubbles only.
*/
describe('read receipts', () => {
  function renderWith(messages: unknown[]) {
    mockUseApi.mockReturnValue({
      data: { data: messages, meta: { conversation: { other_user: { id: 5, name: 'Alice' } } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });
    return render(<ThreadScreen />);
  }

  it('shows a single tick on an own message the other member has not read', () => {
    const screen = renderWith([{ ...mockMessages[1], is_read: false }]);
    expect(screen.getByTestId('receipt-sent-2')).toBeTruthy();
    expect(screen.queryByTestId('receipt-read-2')).toBeNull();
  });

  it('shows a double tick once the server says the message is read', () => {
    const screen = renderWith([{ ...mockMessages[1], is_read: true }]);
    expect(screen.getByTestId('receipt-read-2')).toBeTruthy();
    // Said once, by the bubble itself; the tick is not a second stop.
    expect(screen.getByTestId('message-bubble-2').props.accessibilityLabel).toMatch(/^You, Hi back!, Sent at .*, Read$/);
  });

  it('shows a double tick when only read_at is set', () => {
    const screen = renderWith([{ ...mockMessages[1], is_read: false, read_at: '2026-03-10T10:05:00Z' }]);
    expect(screen.getByTestId('receipt-read-2')).toBeTruthy();
  });

  it('shows no receipt on a received message', () => {
    const screen = renderWith([{ ...mockMessages[0], is_read: false }]);
    expect(screen.queryByTestId('receipt-sent-1')).toBeNull();
    expect(screen.queryByTestId('receipt-read-1')).toBeNull();
  });

  it('shows a single tick until message.read arrives, then a double tick', () => {
    const screen = renderWith([{ ...mockMessages[1], is_read: false }]);
    expect(screen.getByTestId('receipt-sent-2')).toBeTruthy();

    act(() => { mockConversationHandlers?.read?.({ reader_id: 5, sender_id: 1, up_to_message_id: 2, read_at: '2026-03-10T10:09:00Z' }); });

    expect(screen.getByTestId('receipt-read-2')).toBeTruthy();
    expect(screen.queryByTestId('receipt-sent-2')).toBeNull();
  });

  it('message.read with up_to_message_id flips only messages up to it', () => {
    const later = { ...mockMessages[1], id: 8, body: 'Later one', created_at: '2026-03-10T10:08:00Z', is_read: false };
    const screen = renderWith([{ ...mockMessages[1], is_read: false }, later]);

    act(() => { mockConversationHandlers?.read?.({ reader_id: 5, sender_id: 1, up_to_message_id: 2 }); });

    expect(screen.getByTestId('receipt-read-2')).toBeTruthy();
    expect(screen.getByTestId('receipt-sent-8')).toBeTruthy();
  });

  it('message.read without a scope flips every own message', () => {
    const later = { ...mockMessages[1], id: 8, body: 'Later one', created_at: '2026-03-10T10:08:00Z', is_read: false };
    const screen = renderWith([{ ...mockMessages[1], is_read: false }, later]);

    act(() => { mockConversationHandlers?.read?.({ reader_id: 5 }); });

    expect(screen.getByTestId('receipt-read-2')).toBeTruthy();
    expect(screen.getByTestId('receipt-read-8')).toBeTruthy();
  });

  it('message.updated replaces the text and shows the edited mark', () => {
    const screen = renderWith([mockMessages[0], mockMessages[1]]);
    expect(screen.queryByText('Edited')).toBeNull();

    act(() => {
      mockConversationHandlers?.updated?.({ id: 1, body: 'Hello there! (fixed)', is_edited: true, sender_id: 5, receiver_id: 1 });
    });

    expect(screen.getByText('Hello there! (fixed)')).toBeTruthy();
    expect(screen.queryByText('Hello there!')).toBeNull();
    expect(screen.getByText('Edited')).toBeTruthy();
    // The other bubble is untouched.
    expect(screen.getByText('Hi back!')).toBeTruthy();
  });

  it('message.deleted for everyone turns the bubble into the deleted placeholder', () => {
    const screen = renderWith([{ ...mockMessages[0], reactions: { [thumbsUpReaction]: 2 } }, mockMessages[1]]);
    expect(screen.getByText('2')).toBeTruthy();

    act(() => {
      mockConversationHandlers?.deleted?.({ id: 1, scope: 'everyone', actor_id: 5, sender_id: 5, receiver_id: 1 });
    });

    expect(screen.queryByText('Hello there!')).toBeNull();
    expect(screen.getByText('This message was deleted.')).toBeTruthy();
    // Its reactions went with it.
    expect(screen.queryByText('2')).toBeNull();
    expect(screen.getByText('Hi back!')).toBeTruthy();
  });

  it('message.deleted for self (this member, another device) removes the bubble', () => {
    const screen = renderWith([mockMessages[0], mockMessages[1]]);

    act(() => {
      mockConversationHandlers?.deleted?.({ id: 2, scope: 'self', actor_id: 1, sender_id: 1, receiver_id: 5 });
    });

    expect(screen.queryByText('Hi back!')).toBeNull();
    expect(screen.getByText('Hello there!')).toBeTruthy();
  });

  it('message.reaction sets the counts from the server and marks my own toggle from elsewhere', () => {
    const screen = renderWith([mockMessages[0], mockMessages[1]]);

    // They reacted to my message: a pill with the server's count appears.
    act(() => {
      mockConversationHandlers?.reaction?.({ message_id: 2, emoji: thumbsUpReaction, action: 'added', actor_id: 5, counts: { [thumbsUpReaction]: 2 }, sender_id: 1, receiver_id: 5 });
    });
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByLabelText(`${thumbsUpReaction}, 2 reactions`).props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));

    // I reacted from my other phone: the pill reads as mine.
    act(() => {
      mockConversationHandlers?.reaction?.({ message_id: 2, emoji: thumbsUpReaction, action: 'added', actor_id: 1, counts: { [thumbsUpReaction]: 3 }, sender_id: 1, receiver_id: 5 });
    });
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.getAllByLabelText(new RegExp(`You reacted with ${thumbsUpReaction}$`))[0].props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));

    // A later event with fewer counts wins outright — no local arithmetic.
    act(() => {
      mockConversationHandlers?.reaction?.({ message_id: 2, emoji: thumbsUpReaction, action: 'removed', actor_id: 1, counts: {}, sender_id: 1, receiver_id: 5 });
    });
    expect(screen.queryByText('3')).toBeNull();
    expect(screen.queryByLabelText(new RegExp(`You reacted with ${thumbsUpReaction}$`))).toBeNull();
  });

  it('shows the sending clock on an optimistic message, then the sent tick after the server replies', async () => {
    let finish!: (value: { data: { id: number } }) => void;
    (sendMessage as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const screen = renderWith(mockMessages);

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'On its way');
    fireEvent.press(screen.getByLabelText('Send'));

    await waitFor(() => expect(sendMessage).toHaveBeenCalled());
    expect(screen.getByTestId(/^receipt-sending-/)).toBeTruthy();

    await act(async () => { finish({ data: { id: 99 } }); });
    await waitFor(() => expect(screen.getByTestId('receipt-sent-99')).toBeTruthy());
    expect(screen.queryByTestId(/^receipt-sending-/)).toBeNull();
  });
});

describe('live thread updates', () => {
  function renderThread() {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages, meta: { conversation: { other_user: { id: 5, name: 'Alice' } } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });
    return render(<ThreadScreen />);
  }

  it('sender echo of own message does not duplicate the optimistic bubble', async () => {
    let finish!: (value: { data: { id: number } }) => void;
    (sendMessage as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const screen = renderThread();

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Echo me');
    fireEvent.press(screen.getByLabelText('Send'));
    await waitFor(() => expect(sendMessage).toHaveBeenCalled());
    expect(screen.getAllByText('Echo me')).toHaveLength(1);

    // The server (or another device) echoes the same message before the POST resolves.
    act(() => {
      mockConversationHandlers?.message?.({
        id: 300,
        body: 'Echo me',
        sender: { id: 1, name: 'Me', avatar_url: null },
        sender_id: 1,
        created_at: new Date().toISOString(),
        is_own: true,
        is_voice: false,
        audio_url: null,
        reactions: {},
        is_read: false,
      });
    });

    expect(screen.getAllByText('Echo me')).toHaveLength(1);
    expect(screen.getByTestId('receipt-sent-300')).toBeTruthy();
    expect(screen.queryByTestId(/^receipt-sending-/)).toBeNull();

    await act(async () => { finish({ data: { id: 300 } }); });
    expect(screen.getAllByText('Echo me')).toHaveLength(1);
  });

  it('own message echoed from another device appears as own and unread', async () => {
    const screen = renderThread();

    let acknowledged: boolean | void = undefined;
    act(() => {
      acknowledged = mockConversationHandlers?.message?.({
        id: 301,
        body: 'From my tablet',
        sender: { id: 1, name: 'Me', avatar_url: null },
        sender_id: 1,
        created_at: '2026-03-10T10:10:00Z',
        is_own: true,
        is_voice: false,
        audio_url: null,
        reactions: {},
        is_read: false,
      });
    });

    await waitFor(() => expect(screen.getByText('From my tablet')).toBeTruthy());
    // Own, so a single tick (not forced read), and never counted against the badge.
    expect(screen.getByTestId('receipt-sent-301')).toBeTruthy();
    expect(acknowledged).toBe(true);
    expect(mockMarkConversationRead).not.toHaveBeenCalledWith(5);
  });
});

/*
  Typing, both ways. Receiving: the other member's `typing` event shows a row under the
  list and the header says who is typing; it clears on their stop, on their message, or
  after 5 s of silence (a lost "stopped" must not leave them typing for ever). Sending: a
  signal 500 ms after the member starts, "stopped" 3 s after they pause, on send, on blur.
*/
describe('typing indicator', () => {
  function renderThread(overrides: Record<string, unknown> = {}) {
    mockUseApi.mockReturnValue({
      data: { data: mockMessages, meta: { conversation: { other_user: { id: 5, name: 'Alice' } } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
      ...overrides,
    });
    return render(<ThreadScreen />);
  }

  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('shows who is typing and hides it after 5 s of silence', async () => {
    const screen = renderThread();
    await act(async () => {});
    expect(screen.queryByTestId('thread-typing-row')).toBeNull();

    act(() => { mockConversationHandlers?.typing?.({ user_id: 5, is_typing: true }); });
    expect(screen.getByTestId('thread-typing-row')).toBeTruthy();
    expect(screen.getAllByText('Alice is typing…').length).toBeGreaterThan(0);

    act(() => { jest.advanceTimersByTime(4999); });
    expect(screen.getByTestId('thread-typing-row')).toBeTruthy();
    act(() => { jest.advanceTimersByTime(1); });
    expect(screen.queryByTestId('thread-typing-row')).toBeNull();
    screen.unmount();
  });

  it('hides the row as soon as they stop, or as soon as their message arrives', async () => {
    const screen = renderThread();
    await act(async () => {});

    act(() => { mockConversationHandlers?.typing?.({ user_id: 5, is_typing: true }); });
    act(() => { mockConversationHandlers?.typing?.({ user_id: 5, is_typing: false }); });
    expect(screen.queryByTestId('thread-typing-row')).toBeNull();

    act(() => { mockConversationHandlers?.typing?.({ user_id: 5, is_typing: true }); });
    act(() => {
      mockConversationHandlers?.message?.({
        id: 400, body: 'Here it is', sender: { id: 5, name: 'Alice', avatar_url: null }, sender_id: 5,
        created_at: '2026-03-10T10:20:00Z', is_own: false, is_voice: false, audio_url: null, reactions: {}, is_read: false,
      });
    });
    expect(screen.queryByTestId('thread-typing-row')).toBeNull();
    screen.unmount();
  });

  it('tells the other member 500 ms after typing starts and 3 s after it pauses', async () => {
    const screen = renderThread();
    await act(async () => {});

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Hel');
    act(() => { jest.advanceTimersByTime(499); });
    expect(mockSendTypingIndicator).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(1); });
    expect(mockSendTypingIndicator).toHaveBeenCalledWith(5, true);

    act(() => { jest.advanceTimersByTime(3000); });
    expect(mockSendTypingIndicator).toHaveBeenLastCalledWith(5, false);
    screen.unmount();
  });

  it('tells the other member they stopped when the message is sent', async () => {
    const screen = renderThread();
    await act(async () => {});

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Hello');
    act(() => { jest.advanceTimersByTime(500); });
    expect(mockSendTypingIndicator).toHaveBeenCalledWith(5, true);

    fireEvent.press(screen.getByLabelText('Send'));
    expect(mockSendTypingIndicator).toHaveBeenLastCalledWith(5, false);
    await act(async () => {});
    screen.unmount();
  });

  it('tells the other member they stopped when the composer loses focus', async () => {
    const screen = renderThread();
    await act(async () => {});

    const input = screen.getByPlaceholderText('Type a message...');
    fireEvent.changeText(input, 'Hello');
    act(() => { jest.advanceTimersByTime(500); });
    fireEvent(input, 'blur');
    expect(mockSendTypingIndicator).toHaveBeenLastCalledWith(5, false);
    screen.unmount();
  });

  it('sends nothing while messaging is restricted', async () => {
    mockGetMessagingRestrictionStatus.mockResolvedValue({
      data: { messaging_disabled: true, under_monitoring: true, restriction_reason: 'Safety review' },
    });
    const screen = renderThread();
    await act(async () => {});
    await waitFor(() => expect(screen.getByText('Messaging paused')).toBeTruthy());

    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Can I?');
    act(() => { jest.advanceTimersByTime(1000); });
    expect(mockSendTypingIndicator).not.toHaveBeenCalled();
    screen.unmount();
  });
});

/*
  Reactions must be as easy to find as on the web: long-press any message (voice included)
  and all six are at the top of the sheet; tap a bubble and all six are in the quick row.
  Copy and Edit live in the same sheet; Edit only inside the server's 24-hour window.
*/
describe('reactions made discoverable', () => {
  const allSix = ['\u{1F44D}', '\u2764\uFE0F', '\u{1F602}', '\u{1F62E}', '\u{1F622}', '\u{1F64F}'];

  function renderWith(messages: unknown[]) {
    mockUseApi.mockReturnValue({
      data: { data: messages, meta: { conversation: { other_user: { id: 5, name: 'Alice' } } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });
    return render(<ThreadScreen />);
  }

  it('long-press on an own text message opens the sheet with six reactions, Copy, Edit and Delete', () => {
    const screen = renderWith([recentMessages[1]]);
    fireEvent(screen.getAllByTestId(/^message-bubble-/)[0], 'longPress');

    const sheet = screen.getByLabelText('Message options');
    expect(sheet).toBeTruthy();
    allSix.forEach((emoji) => expect(screen.getByLabelText(`React with ${emoji}`)).toBeTruthy());
    expect(screen.getByLabelText('Copy text')).toBeTruthy();
    expect(screen.getByLabelText('Edit')).toBeTruthy();
    expect(screen.getByLabelText('Delete for me')).toBeTruthy();
    expect(screen.getByLabelText('Delete for everyone')).toBeTruthy();
  });

  it('a reaction picked from the sheet is sent and the sheet closes', async () => {
    const screen = renderWith([recentMessages[1]]);
    fireEvent(screen.getAllByTestId(/^message-bubble-/)[0], 'longPress');
    fireEvent.press(screen.getByLabelText(`React with ${allSix[2]}`));

    await waitFor(() => expect(mockToggleMessageReaction).toHaveBeenCalledWith(2, allSix[2]));
    expect(screen.queryByLabelText('Message options')).toBeNull();
  });

  it('voice long-press offers reactions and delete only', () => {
    const screen = renderWith([recentMessages[2]]);
    fireEvent(screen.getAllByTestId(/^message-bubble-/)[0], 'longPress');

    expect(screen.getByLabelText('Message options')).toBeTruthy();
    allSix.forEach((emoji) => expect(screen.getByLabelText(`React with ${emoji}`)).toBeTruthy());
    expect(screen.queryByLabelText('Copy text')).toBeNull();
    expect(screen.queryByLabelText('Edit')).toBeNull();
    expect(screen.getByLabelText('Delete for me')).toBeTruthy();
  });

  it('Edit is absent for an own message older than 24 h, Copy stays', () => {
    const screen = renderWith([mockMessages[1]]);
    fireEvent(screen.getAllByTestId(/^message-bubble-/)[0], 'longPress');

    expect(screen.getByLabelText('Copy text')).toBeTruthy();
    expect(screen.queryByLabelText('Edit')).toBeNull();
  });

  it('a received message offers Report message, which opens the report sheet for that message', () => {
    const screen = renderWith([mockMessages[0]]);
    fireEvent(screen.getAllByTestId(/^message-bubble-/)[0], 'longPress');

    fireEvent.press(screen.getByLabelText('common:memberReport.reportMessage'));
    expect(screen.queryByLabelText('Message options')).toBeNull();
    expect(screen.getByTestId('mock-report-sheet').props.accessibilityLabel).toBe('message:1:Alice');
  });

  it('your own message does not offer Report message', () => {
    const screen = renderWith([recentMessages[1]]);
    fireEvent(screen.getAllByTestId(/^message-bubble-/)[0], 'longPress');
    expect(screen.queryByLabelText('common:memberReport.reportMessage')).toBeNull();
  });

  it('a deleted message opens nothing', () => {
    const screen = renderWith([{ ...mockMessages[1], is_deleted: true }]);
    fireEvent(screen.getAllByTestId(/^message-bubble-/)[0], 'longPress');
    expect(screen.queryByLabelText('Message options')).toBeNull();
  });

  it('tap reveals six quick reactions and the options button', () => {
    const screen = renderWith([mockMessages[0]]);
    fireEvent.press(screen.getAllByTestId(/^message-bubble-/)[0]);

    allSix.forEach((emoji) => expect(screen.getByLabelText(`React with ${emoji}`)).toBeTruthy());
    expect(screen.getByLabelText('Message options')).toBeTruthy();
  });

  it('my reaction pill is selected and the count hidden at 1; others show their count', () => {
    const screen = renderWith([
      { ...mockMessages[0], reactions: { [allSix[0]]: 1 }, my_reactions: [allSix[0]] },
      { ...mockMessages[1], reactions: { [allSix[1]]: 2 } },
    ]);

    const mine = screen.getByLabelText(`${allSix[0]}, 1 reactions. You reacted with ${allSix[0]}`);
    expect(mine.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    expect(screen.queryByText('1')).toBeNull();
    expect(screen.getByLabelText(`${allSix[1]}, 2 reactions`)).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
  });

  it('Copy writes the clipboard and confirms with a toast', async () => {
    const screen = renderWith([mockMessages[1]]);
    fireEvent(screen.getAllByTestId(/^message-bubble-/)[0], 'longPress');
    fireEvent.press(screen.getByLabelText('Copy text'));

    await waitFor(() => expect(mockClipboardSet).toHaveBeenCalledWith('Hi back!'));
    expect(useAppToast().show).toHaveBeenCalledWith(expect.objectContaining({ title: 'Message copied' }));
  });
});

/*
  Thread polish: day separators and grouped bubbles so a conversation reads as a
  conversation; a "new messages" pill when something arrives while the member is reading
  older history; the header opens the other member's profile.
*/
describe('thread polish', () => {
  function renderThread(messages: unknown[] = recentMessages) {
    mockUseApi.mockReturnValue({
      data: { data: messages, meta: { conversation: { other_user: { id: 5, name: 'Alice', is_online: true } } } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });
    return render(<ThreadScreen />);
  }

  it('renders Today and Yesterday separators and groups consecutive bubbles from one sender', () => {
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const screen = renderThread([
      { ...mockMessages[0], id: 90, body: 'From yesterday', created_at: yesterday },
      ...recentMessages,
    ]);

    expect(screen.getByText('Yesterday')).toBeTruthy();
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByTestId('message-row-90-single')).toBeTruthy();
    expect(screen.getByTestId('message-row-1-single')).toBeTruthy();
    // Messages 2 and 7 are mine, a minute apart: one group.
    expect(screen.getByTestId('message-row-2-first')).toBeTruthy();
    expect(screen.getByTestId('message-row-7-last')).toBeTruthy();
  });

  it('shows a "new messages" pill when a message arrives while scrolled up; tapping scrolls and clears it', async () => {
    const scrollToEnd = jest.spyOn(FlatList.prototype, 'scrollToEnd').mockImplementation(() => {});
    jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    const screen = renderThread();
    await act(async () => {});
    expect(screen.queryByTestId('thread-jump-to-latest')).toBeNull();

    // The member scrolls up into history.
    const list = screen.UNSAFE_getByType(FlatList);
    act(() => list.props.onScrollBeginDrag());
    act(() => list.props.onScroll({ nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 2000 }, layoutMeasurement: { height: 600 } } }));

    act(() => {
      mockConversationHandlers?.message?.({
        id: 500, body: 'While you were reading', sender: { id: 5, name: 'Alice', avatar_url: null }, sender_id: 5,
        created_at: new Date().toISOString(), is_own: false, is_voice: false, audio_url: null, reactions: {}, is_read: false,
      });
    });

    const pill = screen.getByTestId('thread-jump-to-latest');
    expect(screen.getByText('1 new messages')).toBeTruthy();

    fireEvent.press(pill);
    expect(scrollToEnd).toHaveBeenCalled();
    expect(screen.queryByTestId('thread-jump-to-latest')).toBeNull();
    screen.unmount();
  });

  it('clears the pill once the member scrolls back to the bottom', async () => {
    jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    const screen = renderThread();
    await act(async () => {});
    const list = screen.UNSAFE_getByType(FlatList);
    act(() => list.props.onScrollBeginDrag());
    act(() => list.props.onScroll({ nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 2000 }, layoutMeasurement: { height: 600 } } }));
    act(() => {
      mockConversationHandlers?.message?.({
        id: 501, body: 'Another', sender: { id: 5, name: 'Alice', avatar_url: null }, sender_id: 5,
        created_at: new Date().toISOString(), is_own: false, is_voice: false, audio_url: null, reactions: {}, is_read: false,
      });
    });
    expect(screen.getByTestId('thread-jump-to-latest')).toBeTruthy();

    act(() => list.props.onScroll({ nativeEvent: { contentOffset: { y: 1400 }, contentSize: { height: 2000 }, layoutMeasurement: { height: 600 } } }));
    expect(screen.queryByTestId('thread-jump-to-latest')).toBeNull();
    screen.unmount();
  });

  it('opens the other member\'s profile from the header', () => {
    const screen = renderThread();
    fireEvent.press(screen.getByLabelText("View Alice's profile, Online"));
    expect(mockRouterPush).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '5' } });
  });
});

it('AUDIT keeps the next draft when an earlier send fails', async () => {
  mockUseApi.mockReturnValue({
    data: { data: mockMessages, meta: { conversation: { other_user: { id: 42, name: 'Alice' } } } },
    isLoading: false, error: null, refresh: jest.fn(),
  });

  let rejectSend!: (reason: Error) => void;
  (sendMessage as jest.Mock).mockImplementation(() => new Promise((_resolve, reject) => { rejectSend = reject; }));
  const ui = render(<ThreadScreen />);
  fireEvent.changeText(ui.getByPlaceholderText('Type a message...'), 'First message');
  fireEvent.press(ui.getByLabelText('Send'));
  await waitFor(() => expect(sendMessage).toHaveBeenCalledWith(42, 'First message', {}, 'message-operation-123'));
  fireEvent.changeText(ui.getByPlaceholderText('Type a message...'), 'Next draft - do not lose this');
  expect(ui.getByPlaceholderText('Type a message...').props.value).toBe('Next draft - do not lose this');
  await act(async () => { rejectSend(new Error('Network request failed')); });
  expect(ui.getByPlaceholderText('Type a message...').props.value).toBe('Next draft - do not lose this');
  fireEvent.press(ui.getByText('Edit unsent draft'));
  expect(ui.getByPlaceholderText('Type a message...').props.value).toBe('First message');
  fireEvent.press(ui.getByText('Edit unsent draft'));
  expect(ui.getByPlaceholderText('Type a message...').props.value).toBe('Next draft - do not lose this');
});

// AWID report, Oct 2026: the app could translate only partner-community messages.
it('offers Translate under another member\'s message, never under my own or a voice note', () => {
  mockUseApi.mockReturnValue({
    data: { data: mockMessages },
    isLoading: false,
    error: null,
    refresh: jest.fn(),
  });

  const { getByTestId, queryByTestId } = render(<ThreadScreen />);

  expect(getByTestId('translate-message-1')).toBeTruthy();
  expect(queryByTestId('translate-message-2')).toBeNull();
  expect(queryByTestId('translate-message-7')).toBeNull();
});

/*
  Messages audit, 25 December 2026. Each of these failed before the change it names.
*/
describe('conversation audit, 25 December 2026', () => {
  const conversation = (extra: Record<string, unknown> = {}) => ({ other_user: { id: 5, name: 'Alice' }, ...extra });
  const message = (id: number, extra: Record<string, unknown> = {}) => ({
    ...mockMessages[0],
    id,
    body: `Message ${id}`,
    created_at: new Date(Date.UTC(2026, 2, 10, 9, id)).toISOString(),
    ...extra,
  });
  const answer = (messages: unknown[], meta: Record<string, unknown> = {}) => ({
    data: messages,
    meta: { per_page: 50, has_more: false, cursor: null, conversation: conversation(), ...meta },
  });
  const refresh = jest.fn();
  const show = (data: unknown) => {
    mockUseApi.mockReturnValue({ data, isLoading: false, error: null, refresh });
  };
  let onAppState: ((state: string) => void) | undefined;
  let announce: jest.SpyInstance;

  beforeEach(() => {
    refresh.mockClear();
    mockGetThread.mockReset();
    mockRequestCoordinator.mockReset().mockResolvedValue({ data: { success: true } });
    mockConnectionState = null;
    mockAlertListener = null;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
      onAppState = handler as unknown as (state: string) => void;
      return { remove: jest.fn() };
    });
    announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  });
  afterEach(() => { jest.useRealTimers(); announce.mockRestore(); });

  const incoming = (id: number, extra: Record<string, unknown> = {}) => (
    message(id, { sender_id: 5, is_read: false, ...extra }) as unknown as MockThreadMessage
  );

  it('clears the phone alerts when the conversation is opened from a profile or a listing', async () => {
    mockThreadSearchParams = { recipientId: '42' };
    show(answer([]));
    render(<ThreadScreen />);
    await waitFor(() => expect(mockDismissThreadNotifications).toHaveBeenCalledWith('42'));
  });

  it('keeps the older pages and their way up when the newest page is read again', async () => {
    show(answer([message(30), message(31)], { has_more: true, cursor: 'c30' }));
    mockGetThread.mockResolvedValueOnce(answer([message(10), message(11)], { has_more: true, cursor: 'c10' }));
    const screen = render(<ThreadScreen />);
    fireEvent.press(screen.getByLabelText('Load earlier messages'));
    await waitFor(() => expect(screen.getByText('Message 10')).toBeTruthy());

    show(answer([message(30), message(31), message(32)], { has_more: true, cursor: 'c30' }));
    screen.rerender(<ThreadScreen />);
    await waitFor(() => expect(screen.getByText('Message 32')).toBeTruthy());
    expect(screen.getByText('Message 10')).toBeTruthy();

    // "Load earlier" carries on from where it had reached, not from the newest page.
    mockGetThread.mockResolvedValueOnce(answer([message(5)]));
    fireEvent.press(screen.getByLabelText('Load earlier messages'));
    await waitFor(() => expect(mockGetThread).toHaveBeenLastCalledWith(5, 'c10'));
  });

  it('shows an edit, a deletion and a reaction on a message from an older page', async () => {
    mockUpdateMessage.mockResolvedValueOnce({ data: { id: 10, body: 'Edited old', is_edited: true } });
    mockToggleMessageReaction.mockResolvedValueOnce({ data: { action: 'added', emoji: thumbsUpReaction, message_id: 10, counts: { [thumbsUpReaction]: 4 }, my_reactions: [thumbsUpReaction] } });
    show(answer([message(30)], { has_more: true, cursor: 'c30' }));
    const sentNow = new Date().toISOString();
    mockGetThread.mockResolvedValueOnce(answer([message(10, { is_own: true, created_at: sentNow }), message(11)]));
    const screen = render(<ThreadScreen />);
    fireEvent.press(screen.getByLabelText('Load earlier messages'));
    await waitFor(() => expect(screen.getByText('Message 10')).toBeTruthy());

    fireEvent(screen.getByTestId('message-bubble-10'), 'longPress');
    fireEvent.press(screen.getByLabelText('Edit'));
    fireEvent.changeText(screen.getByDisplayValue('Message 10'), 'Edited old');
    fireEvent.press(screen.getByLabelText('Save edit'));
    await waitFor(() => expect(screen.getByText('Edited old')).toBeTruthy());

    fireEvent.press(screen.getByTestId('message-bubble-10'));
    fireEvent.press(screen.getAllByLabelText(`React with ${thumbsUpReaction}`)[0]);
    await waitFor(() => expect(screen.getByText('4')).toBeTruthy());

    fireEvent(screen.getByTestId('message-bubble-11'), 'longPress');
    await act(async () => { fireEvent.press(screen.getByLabelText('Delete for me')); });
    expect(screen.queryByText('Message 11')).toBeNull();
  });

  it('counts one reaction once when the live update overtakes the answer of an older server', async () => {
    let finish!: (value: unknown) => void;
    mockToggleMessageReaction.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    fireEvent.press(screen.getByTestId('message-bubble-30'));
    fireEvent.press(screen.getByLabelText(`React with ${thumbsUpReaction}`));
    act(() => {
      mockConversationHandlers?.reaction?.({ message_id: 30, emoji: thumbsUpReaction, action: 'added', actor_id: 1, counts: { [thumbsUpReaction]: 1 } });
    });
    await act(async () => { finish({ data: { action: 'added', emoji: thumbsUpReaction, message_id: 30 } }); });
    expect(screen.getByLabelText(`${thumbsUpReaction}, 1 reactions. You reacted with ${thumbsUpReaction}`)).toBeTruthy();
    expect(screen.queryByText('2')).toBeNull();
  });

  it('never marks a message read while the app is in the background', async () => {
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    mockMarkConversationRead.mockClear();
    act(() => onAppState?.('background'));
    act(() => { mockConversationHandlers?.message?.(incoming(31)); });
    expect(screen.getByText('Message 31')).toBeTruthy();
    expect(mockMarkConversationRead).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();

    act(() => onAppState?.('active'));
    await waitFor(() => expect(mockMarkConversationRead).toHaveBeenCalledWith(5));
  });

  it('catches up after a return through "inactive", as an iPhone reports it, but not after a blip', async () => {
    show(answer([message(30)]));
    render(<ThreadScreen />);
    await act(async () => {});
    act(() => onAppState?.('inactive'));
    act(() => onAppState?.('active'));
    expect(refresh).not.toHaveBeenCalled();
    act(() => onAppState?.('background'));
    act(() => onAppState?.('inactive'));
    act(() => onAppState?.('active'));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('announces a message once, whether it comes live or from polling', async () => {
    jest.useFakeTimers();
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    act(() => { mockConversationHandlers?.message?.(incoming(31)); });
    mockGetThread.mockResolvedValue(answer([message(31, { is_read: false }), message(32, { is_read: false })], { synced_at: 'T2' }));
    await act(async () => { jest.advanceTimersByTime(6_000); });
    expect(announce.mock.calls).toEqual([['New message from Alice: Message 31'], ['New message from Alice: Message 32']]);
    await act(async () => { jest.advanceTimersByTime(6_000); });
    expect(announce).toHaveBeenCalledTimes(2);
    screen.unmount();
  });

  it('looks for news every 6 s without live updates, marks it read itself, and stops when unseen', async () => {
    jest.useFakeTimers();
    show(answer([message(30)], { synced_at: 'T1' }));
    mockGetThread.mockResolvedValue(answer([message(31, { is_read: false })], { synced_at: 'T2' }));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    mockMarkConversationRead.mockClear();
    await act(async () => { jest.advanceTimersByTime(6_000); });
    expect(mockGetThread).toHaveBeenLastCalledWith(5, 'cursor-30', { direction: 'newer', updatedSince: 'T1' });
    expect(screen.getByText('Message 31')).toBeTruthy();
    expect(mockMarkConversationRead).toHaveBeenCalledWith(5);

    await act(async () => { jest.advanceTimersByTime(6_000); });
    expect(mockGetThread).toHaveBeenLastCalledWith(5, 'cursor-31', { direction: 'newer', updatedSince: 'T2' });

    act(() => onAppState?.('background'));
    const asked = mockGetThread.mock.calls.length;
    await act(async () => { jest.advanceTimersByTime(60_000); });
    expect(mockGetThread).toHaveBeenCalledTimes(asked);
    screen.unmount();
  });

  it('looks every 30 s while live updates work, and at once when an alert for this conversation arrives', async () => {
    jest.useFakeTimers();
    mockConnectionState = 'connected';
    show(answer([message(30)]));
    mockGetThread.mockResolvedValue(answer([]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    await act(async () => { jest.advanceTimersByTime(24_000); });
    expect(mockGetThread).not.toHaveBeenCalled();
    await act(async () => { jest.advanceTimersByTime(6_000); });
    expect(mockGetThread).toHaveBeenCalledTimes(1);

    const alert = (data: Record<string, unknown>) => ({ request: { content: { data } } });
    await act(async () => { mockAlertListener?.(alert({ type: 'new_message', thread_id: 'message:77' })); });
    expect(mockGetThread).toHaveBeenCalledTimes(1);
    await act(async () => { mockAlertListener?.(alert({ type: 'new_message', thread_id: 'message:5' })); });
    expect(mockGetThread).toHaveBeenCalledTimes(2);
    screen.unmount();
  });

  it('fetches the rest of a live message that was too long to carry', async () => {
    show(answer([message(30)]));
    render(<ThreadScreen />);
    await act(async () => {});
    act(() => { mockConversationHandlers?.message?.(incoming(31, { is_truncated: true })); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('says why contact is restricted before anything is typed, and asks a coordinator once', async () => {
    show(answer([], {
      conversation: conversation({
        safeguarding: {
          restricted: true,
          code: 'VETTING_REQUIRED',
          title: 'A check is needed first',
          message: 'Alice asks for checked members only.',
          required_vetting_labels: ['Garda vetting'],
          can_request_coordinator: true,
        },
      }),
    }));
    mockRequestCoordinator.mockRejectedValueOnce(new Error('offline'));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    expect(screen.getByText('A check is needed first')).toBeTruthy();
    expect(screen.getByText('Alice asks for checked members only.')).toBeTruthy();
    expect(screen.getByText('Checks needed: Garda vetting')).toBeTruthy();
    expect(screen.getByPlaceholderText('Type a message...').props.editable).toBe(false);

    await act(async () => { fireEvent.press(screen.getByTestId('request-coordinator')); });
    expect(screen.getByTestId('coordinator-failed')).toBeTruthy();

    await act(async () => { fireEvent.press(screen.getByTestId('request-coordinator')); });
    expect(mockRequestCoordinator).toHaveBeenLastCalledWith(5);
    expect(screen.getByText('A coordinator has been told.')).toBeTruthy();
    expect(screen.queryByTestId('request-coordinator')).toBeNull();
  });

  it('gives a refused voice message the same answer as a refused text: the reason, and a closed composer', async () => {
    mockLoadCreationDraft.mockResolvedValueOnce({ text: '', voice: { uri: 'file:///documents/message-drafts-v1/v.m4a', durationSeconds: 4 } });
    mockSendVoiceMessage.mockRejectedValueOnce(new ApiResponseError(403, 'Alice asks for checked members only.', undefined, 'VETTING_REQUIRED'));
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await waitFor(() => expect(screen.getByLabelText('Send voice message')).toBeTruthy());
    await act(async () => { fireEvent.press(screen.getByLabelText('Send voice message')); });

    await waitFor(() => expect(screen.getByTestId('thread-restriction')).toBeTruthy());
    expect(screen.getByText('Alice asks for checked members only.')).toBeTruthy();
    expect(screen.getByPlaceholderText('Type a message...').props.editable).toBe(false);
    expect(refresh).toHaveBeenCalled();
    // The recording is still there.
    expect(screen.getByTestId('voice-bubble-4000')).toBeTruthy();
  });

  it('keeps the review notice in the conversation and one tap away under the header', async () => {
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    expect(screen.getByTestId('review-notice-text')).toBeTruthy();
    expect(screen.queryByTestId('review-notice-open')).toBeNull();
    fireEvent.press(screen.getByLabelText('Messages may be reviewed for safeguarding. Show safeguarding notice'));
    expect(screen.getByTestId('review-notice-open')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Messages may be reviewed for safeguarding. Hide safeguarding notice'));
    expect(screen.queryByTestId('review-notice-open')).toBeNull();
    expect(screen.getByTestId('review-notice-bar')).toBeTruthy();
  });

  it('names the member once, says Online, and never counts messages', async () => {
    show(answer([message(30, { is_own: true })], { conversation: { other_user: { id: 5, name: 'Alice', is_online: true } } }));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    expect(screen.getAllByText('Alice')).toHaveLength(1);
    expect(screen.getByText('Online')).toBeTruthy();
  });

  it('keeps the keyboard open after sending', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'Quick one');
    await act(async () => { fireEvent.press(screen.getByLabelText('Send')); });
    expect(dismiss).not.toHaveBeenCalled();
    dismiss.mockRestore();
  });

  it('allows 10,000 characters and says how many are left near the end', async () => {
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    const box = screen.getByPlaceholderText('Type a message...');
    expect(box.props.maxLength).toBe(10_000);
    fireEvent.changeText(box, 'x'.repeat(8_999));
    expect(screen.queryByTestId('characters-left')).toBeNull();
    fireEvent.changeText(box, 'x'.repeat(9_400));
    expect(screen.getByText('600 characters left')).toBeTruthy();
  });

  it('offers no options and no reactions on a message still being sent', async () => {
    (sendMessage as jest.Mock).mockImplementationOnce(() => new Promise(() => {}));
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    fireEvent.changeText(screen.getByPlaceholderText('Type a message...'), 'On its way');
    await act(async () => { fireEvent.press(screen.getByLabelText('Send')); });
    const bubble = screen.getByLabelText(/^You, On its way/);
    fireEvent(bubble, 'longPress');
    expect(screen.queryByLabelText('Message options')).toBeNull();
    fireEvent.press(bubble);
    expect(screen.queryByLabelText(`React with ${thumbsUpReaction}`)).toBeNull();
  });

  it('offers the way down whenever the reader is well up, with nothing new', async () => {
    jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    const list = screen.UNSAFE_getByType(FlatList);
    act(() => list.props.onScrollBeginDrag());
    act(() => list.props.onScroll({ nativeEvent: { contentOffset: { y: 0 }, contentSize: { height: 2000 }, layoutMeasurement: { height: 600 } } }));
    expect(screen.getByLabelText('Jump to the latest messages')).toBeTruthy();
  });

  it('opens a photo inside the app', async () => {
    show(answer([message(30, { body: '', attachments: [{ id: 8, name: 'IMG_1.jpg', url: '/api/v2/messages/30/attachments/8', type: 'image', alt_text: 'My garden' }] })]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    expect(screen.queryByTestId('photo-viewer')).toBeNull();
    // By the action a VoiceOver user has: the photo inside the bubble is hidden from it.
    fireEvent(screen.getByTestId('message-bubble-30'), 'accessibilityAction', { nativeEvent: { actionName: 'photo-0' } });
    expect(screen.getByTestId('photo-viewer')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Close photo'));
    expect(screen.queryByTestId('photo-viewer')).toBeNull();
  });

  const box = (screen: ReturnType<typeof render>) => screen.getByPlaceholderText('Type a message...');
  async function send(screen: ReturnType<typeof render>, text: string) {
    fireEvent.changeText(box(screen), text);
    await act(async () => { fireEvent.press(screen.getByLabelText('Send')); });
  }

  it('🔴 still finds a message that was stored just before one I sent', async () => {
    jest.useFakeTimers();
    (sendMessage as jest.Mock).mockResolvedValueOnce({ data: message(105, { is_own: true, body: 'My reply' }) });
    show(answer([message(103)], { synced_at: 'T1' }));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    await send(screen, 'My reply');
    expect(screen.getByText('My reply')).toBeTruthy();

    mockGetThread.mockResolvedValue(answer([message(104, { is_read: false }), message(105, { is_own: true, body: 'My reply' })], { synced_at: 'T2' }));
    await act(async () => { jest.advanceTimersByTime(6_000); });
    expect(mockGetThread).toHaveBeenLastCalledWith(5, 'cursor-103', { direction: 'newer', updatedSince: 'T1' });
    expect(screen.getByText('Message 104')).toBeTruthy();
    expect(screen.getAllByText('My reply')).toHaveLength(1);

    await act(async () => { jest.advanceTimersByTime(6_000); });
    expect(mockGetThread).toHaveBeenLastCalledWith(5, 'cursor-105', { direction: 'newer', updatedSince: 'T2' });
    screen.unmount();
  });

  it.each([['down', null, 6_000], ['working', 'connected', 30_000]])(
    'reads the whole page every fifth look with live updates %s, however often I reply',
    async (_name, connection, every) => {
      jest.useFakeTimers();
      mockConnectionState = connection as string | null;
      show(answer([message(30)]));
      mockGetThread.mockResolvedValue(answer([]));
      const screen = render(<ThreadScreen />);
      await act(async () => {});
      for (let turn = 1; turn <= 5; turn += 1) {
        let finish!: (value: unknown) => void;
        (sendMessage as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
        await send(screen, `Reply ${turn}`);
        await act(async () => { finish({ data: message(30 + turn, { is_own: true, body: `Reply ${turn}` }) }); });
        await act(async () => { jest.advanceTimersByTime(every as number); });
      }
      expect(mockGetThread.mock.calls.map((call) => call.length)).toEqual([3, 3, 3, 3, 1]);
      screen.unmount();
    },
  );

  it('waits for the send to finish, then acts on an alert that came meanwhile', async () => {
    jest.useFakeTimers();
    let finish!: (value: unknown) => void;
    (sendMessage as jest.Mock).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    show(answer([message(30)]));
    mockGetThread.mockResolvedValue(answer([]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    await send(screen, 'On its way');
    await act(async () => {
      mockAlertListener?.({ request: { content: { data: { type: 'new_message', thread_id: 'message:5' } } } });
      jest.advanceTimersByTime(12_000);
    });
    expect(mockGetThread).not.toHaveBeenCalled();
    await act(async () => { finish({ data: message(31, { is_own: true, body: 'On its way' }) }); });
    expect(mockGetThread).toHaveBeenCalledTimes(1);
    screen.unmount();
  });

  it('🔴 keeps what is typed straight after Send for the next message', async () => {
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    fireEvent.changeText(box(screen), 'Hi');
    fireEvent.press(screen.getByLabelText('Send'));
    // The draft is still being sealed; the box is open.
    fireEvent.changeText(box(screen), 'Hi are you free on Friday?');
    await act(async () => {});
    await waitFor(() => expect(sendMessage).toHaveBeenCalledWith(5, 'Hi', expect.anything(), expect.anything()));
    expect(box(screen).props.value).toBe('are you free on Friday?');

    fireEvent.press(screen.getByLabelText('Send'));
    fireEvent.changeText(box(screen), 'Something else');
    await act(async () => {});
    expect(box(screen).props.value).toBe('Something else');
  });

  it('🔴 keeps a photo chosen straight after Send for the next message', async () => {
    let choose!: (value: unknown) => void;
    mockLaunchImageLibraryAsync.mockReturnValueOnce(new Promise((resolve) => { choose = resolve; }));
    let seal!: (value: boolean) => void;
    show(answer([message(30)]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    await act(async () => { fireEvent.press(screen.getByLabelText('Add attachment')); });
    fireEvent.changeText(box(screen), 'Hi');
    mockSaveCreationDraft.mockReturnValueOnce(new Promise((resolve) => { seal = resolve; }));
    fireEvent.press(screen.getByLabelText('Send'));
    await act(async () => { choose({ canceled: false, assets: [{ uri: 'file:///tmp/next.jpg', fileName: 'next.jpg', mimeType: 'image/jpeg', fileSize: 10 }] }); });
    await act(async () => { seal(true); });
    await waitFor(() => expect(sendMessage).toHaveBeenCalled());
    expect(screen.getByLabelText(/^Remove/)).toBeTruthy();
    expect(box(screen).props.value).toBe('');
  });

  it('does not announce or count an old message that only now came into view', async () => {
    jest.useFakeTimers();
    show(answer([message(30), message(31)], { has_more: true, cursor: 'c30' }));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    const list = screen.UNSAFE_getByType(FlatList);
    act(() => list.props.onScrollBeginDrag());

    // One was deleted for me, so the newest page now reaches one further back.
    show(answer([message(29, { is_read: false }), message(31)], { has_more: true, cursor: 'c29' }));
    screen.rerender(<ThreadScreen />);
    await act(async () => {});
    expect(screen.getByText('Message 29')).toBeTruthy();

    // An edit and a deletion on a page that is not loaded: left for "Load earlier".
    mockGetThread.mockResolvedValue(answer([
      message(8, { is_edited: true, body: 'Edited long ago' }), message(9, { is_deleted: true }), message(29, { body: 'Edited 29', is_edited: true }),
    ]));
    await act(async () => { jest.advanceTimersByTime(6_000); });
    expect(screen.getByText('Edited 29')).toBeTruthy();
    expect(screen.queryByText('Edited long ago')).toBeNull();
    expect(screen.queryByTestId(/^message-row-9-/)).toBeNull();
    expect(announce).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/new message/)).toBeNull();
    screen.unmount();
  });

  describe('when a send was refused and contact is allowed later', () => {
    const restricted = () => answer([message(30)], { conversation: conversation({ safeguarding: { restricted: true, code: 'VETTING_REQUIRED', title: 'A check is needed first', message: 'Checked members only.', required_vetting_labels: [], can_request_coordinator: true } }) });

    async function refused() {
      (sendMessage as jest.Mock).mockRejectedValueOnce(new ApiResponseError(403, 'Checked members only.', undefined, 'VETTING_REQUIRED'));
      show(answer([message(30)]));
      const screen = render(<ThreadScreen />);
      await act(async () => {});
      await send(screen, 'Hello');
      await waitFor(() => expect(box(screen).props.editable).toBe(false));
      mockGetMessagingRestrictionStatus.mockClear();
      return screen;
    }

    it('opens the box when the conversation says so', async () => {
      const screen = await refused();
      show(restricted());
      screen.rerender(<ThreadScreen />);
      await act(async () => {});
      expect(screen.getByText('A check is needed first')).toBeTruthy();
      expect(box(screen).props.editable).toBe(false);

      show(answer([message(30)]));
      screen.rerender(<ThreadScreen />);
      await waitFor(() => expect(box(screen).props.editable).toBe(true));
      expect(mockGetMessagingRestrictionStatus).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('thread-restriction')).toBeNull();
      expect(box(screen).props.value).toBe('Hello');
    });

    it('asks again on a pull to refresh, for an older server', async () => {
      const screen = await refused();
      refresh.mockClear();
      await act(async () => { screen.UNSAFE_getByType(FlatList).props.refreshControl.props.onRefresh(); });
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(box(screen).props.editable).toBe(true);
    });
  });

  it('🔴 plays nothing while a voice message is being recorded', async () => {
    show(answer([message(30, { is_voice: true, body: '', audio_url: '/v.m4a', audio_duration: 7 })]));
    const screen = render(<ThreadScreen />);
    await act(async () => {});
    const voice = () => screen.getByTestId('voice-bubble-7000').props.accessibilityState.disabled;
    expect(voice()).toBe(false);
    await act(async () => { fireEvent.press(screen.getByLabelText('Record voice message')); });
    expect(voice()).toBe(true);
    screen.unmount();
  });
});
