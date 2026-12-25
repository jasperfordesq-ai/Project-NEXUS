// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo, useMemo, useRef, useState } from 'react';
import { Pressable, Text, useWindowDimensions, View, type AccessibilityActionInfo } from 'react-native';
import { useTranslation } from 'react-i18next';

import ContentTranslation from '@/components/ContentTranslation';
import LinkedText from '@/components/messages/LinkedText';
import MessagePhoto from '@/components/messages/MessagePhoto';
import VoiceMessageBubble, { type VoicePlayback } from '@/components/VoiceMessageBubble';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { displayName, type Message, type MessageAttachment } from '@/lib/api/messages';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { bubbleLabel, isPhoto, receiptState, type ReceiptState } from '@/lib/messages/bubbleLabel';
import { formatFileSize, formatLength, formatMessageTime } from '@/lib/messages/format';
import { linkify } from '@/lib/messages/linkify';
import { REACTION_EMOJIS } from '@/lib/messages/reactions';
import type { GroupPosition } from '@/lib/messages/threadRows';
import { useReadableColour } from '@/lib/theme/accentForeground';
import { contrastText, readReceiptColor, withAlpha } from '@/lib/utils/color';
import { resolveMediaUrl } from '@/lib/utils/resolveImageUrl';

/** What the avatar, the margins, the bubble's padding and its 82% limit leave free, at least. */
const VOICE_SIDE_ROOM = 171;

export interface MessageBubbleProps {
  item: Message;
  groupPosition: GroupPosition;
  showQuickReactions: boolean;
  onToggleQuickReactions: (messageId: number) => void;
  onReact: (messageId: number, emoji: string) => void;
  onOptions: (message: Message) => void;
  onOpenPhoto: (photo: MessageAttachment) => void;
  onOpenFile: (file: MessageAttachment) => void;
  onOpenLink: (url: string) => void;
  /** The member is recording a voice message: nothing may be played meanwhile. */
  isRecording?: boolean;
}

const RECEIPT_ICONS = { sending: 'time-outline', sent: 'checkmark', read: 'checkmark-done' } as const satisfies Record<ReceiptState, string>;

function MessageBubble({
  item,
  groupPosition,
  showQuickReactions,
  onToggleQuickReactions,
  onReact,
  onOptions,
  onOpenPhoto,
  onOpenFile,
  onOpenLink,
  isRecording = false,
}: MessageBubbleProps) {
  const { t } = useTranslation(['messages', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const readable = useReadableColour();
  const { width: windowWidth } = useWindowDimensions();
  const playVoiceRef = useRef<() => void>(null);
  const [voicePlayback, setVoicePlayback] = useState<VoicePlayback>('idle');

  const isOwn = item.is_own;
  // Own bubbles are painted with the community colour; white text on a pale one is unreadable.
  // Small print keeps the full colour: faded, it falls under 4.5:1 on many palettes.
  const ink = isOwn ? contrastText(primary) : theme.text;
  const smallInk = isOwn ? ink : theme.textSecondary;
  const unknownMemberLabel = t('unknownMember');
  const body = item.is_deleted ? '' : item.body || item.content || '';
  const isSending = item.local_status === 'sending';
  // Nothing to react to, copy or delete until the server has the message.
  const hasOptions = !item.is_deleted && !isSending;
  const openOptions = hasOptions ? () => onOptions(item) : undefined;
  const attachments = item.is_deleted ? [] : item.attachments ?? [];
  const photos = attachments.filter(isPhoto);
  const files = attachments.filter((attachment) => !isPhoto(attachment));
  const reactions = Object.entries(item.is_deleted ? {} : item.reactions ?? {}).filter(([, count]) => count > 0);
  const mine = item.my_reactions ?? [];
  const links = useMemo(() => linkify(body).filter((segment) => segment.type === 'link'), [body]);

  const fileName = (file: MessageAttachment) => file.name || t('thread.attachments.file');
  const photoLabel = (photo: MessageAttachment) => {
    // A photo is never announced by its file name; its sender's description when there is one
    // (AWID accessibility report, point 6).
    const description = (photo.alt_text ?? '').trim();
    return description ? t('thread.attachments.openPhotoDescribed', { description }) : t('thread.attachments.openPhoto');
  };
  const voiceSeconds = typeof item.audio_duration === 'number' && item.audio_duration > 0 ? item.audio_duration : null;
  const canPlayVoice = item.is_voice && !item.is_deleted && Boolean(item.audio_url);

  /*
    🔴 VoiceOver treats the whole bubble as one thing, so the play button, the photos and the
    links inside it cannot be reached with a finger. Each is offered as an action instead.
  */
  const actions: { info: AccessibilityActionInfo; run: () => void }[] = [];
  if (openOptions) actions.push({ info: { name: 'options', label: t('thread.messageOptions') }, run: openOptions });
  if (canPlayVoice && !isRecording) {
    const action = voicePlayback === 'playing' ? 'pause' : 'play';
    actions.push({
      info: { name: 'voice', label: voiceSeconds ? t(`voice.${action}Length`, { length: formatLength(voiceSeconds) }) : t(`voice.${action}`) },
      run: () => playVoiceRef.current?.(),
    });
  }
  if (!isSending) {
    photos.forEach((photo, index) => actions.push({ info: { name: `photo-${index}`, label: photoLabel(photo) }, run: () => onOpenPhoto(photo) }));
    files.forEach((file, index) => actions.push({
      info: { name: `file-${index}`, label: t('thread.attachments.open', { name: fileName(file) }) },
      run: () => onOpenFile(file),
    }));
  }
  links.forEach((link, index) => {
    if (link.type !== 'link') return;
    actions.push({ info: { name: `link-${index}`, label: t('thread.attachments.open', { name: link.text }) }, run: () => onOpenLink(link.url) });
  });

  // Grouped bubbles sit closer together and share one avatar, on the last of the run.
  const grouped = groupPosition !== 'single';
  const showAvatar = groupPosition === 'single' || groupPosition === 'last';
  const receipt = receiptState(item);
  const label = bubbleLabel(item, t, unknownMemberLabel);

  return (
    <View
      testID={`message-row-${item.id}-${groupPosition}`}
      className={`${grouped ? 'my-0.5' : 'my-1'} flex-row items-end gap-2 ${isOwn ? 'justify-end pl-12' : 'justify-start pr-12'}`}
    >
      {!isOwn ? (
        showAvatar
          ? <Avatar uri={item.sender?.avatar_url ?? null} name={displayName(item.sender, unknownMemberLabel)} decorative compact />
          : <View style={{ width: 24 }} />
      ) : null}
      <View className={`max-w-[82%] gap-1.5 ${isOwn ? 'items-end' : 'items-start'}`}>
        <Pressable
          testID={`message-bubble-${item.id}`}
          onPress={hasOptions ? () => onToggleQuickReactions(item.id) : undefined}
          onLongPress={openOptions}
          accessible
          accessibilityRole={hasOptions ? 'button' : 'text'}
          accessibilityLabel={canPlayVoice && voicePlayback === 'failed' ? `${label}, ${t('voice.failed')}` : label}
          accessibilityHint={hasOptions ? t('thread.bubbleHint') : undefined}
          accessibilityState={hasOptions ? { expanded: showQuickReactions } : undefined}
          accessibilityActions={actions.map(({ info }) => info)}
          onAccessibilityAction={({ nativeEvent }) => actions.find(({ info }) => info.name === nativeEvent.actionName)?.run()}
          className="rounded-[20px] px-3.5 py-2 shadow-sm"
          style={isOwn
            ? { backgroundColor: primary, borderBottomRightRadius: 4 }
            : { backgroundColor: theme.surface, borderBottomLeftRadius: 4, borderColor: theme.borderSubtle, borderWidth: 1 }}
        >
          {item.is_deleted ? (
            <Text className="text-[14px] italic" style={{ color: smallInk }}>{t('thread.deletedMessage')}</Text>
          ) : item.is_voice && item.audio_url ? (
            /* The bubble is as wide as its contents, and the bars have no width of their own: without one they spill out. */
            <View testID={`voice-box-${item.id}`} style={{ width: Math.min(200, windowWidth - VOICE_SIDE_ROOM) }}>
              <VoiceMessageBubble
                audioUrl={isSending ? item.audio_url : resolveMediaUrl(item.audio_url) ?? item.audio_url}
                isLocal={isSending}
                durationMs={voiceSeconds ? voiceSeconds * 1000 : undefined}
                isOwn={isOwn}
                primaryColor={primary}
                textColor={theme.text}
                textColorSecondary={theme.textSecondary}
                controlRef={playVoiceRef}
                onPlaybackChange={setVoicePlayback}
                isDisabled={isRecording}
              />
            </View>
          ) : item.is_voice ? (
            <View className="flex-row items-center gap-1.5">
              <Ionicons name="mic" size={16} color={smallInk} />
              <Text className="text-[14px] italic" style={{ color: ink }}>{t('thread.voiceMessage')}</Text>
            </View>
          ) : body ? (
            <LinkedText text={body} textColor={ink} linkColor={isOwn ? ink : readable(primary)} onOpenLink={onOpenLink} onLongPress={openOptions} />
          ) : null}
          {attachments.length > 0 ? (
            <View className={`${body ? 'mt-2' : ''} gap-2`}>
              {photos.map((photo) => (
                <MessagePhoto
                  key={String(photo.id)}
                  path={photo.url}
                  isLocal={isSending}
                  label={photoLabel(photo)}
                  onOpen={() => onOpenPhoto(photo)}
                  onLongPress={openOptions}
                />
              ))}
              {files.map((file) => (
                <HeroButton
                  key={String(file.id)}
                  variant="ghost"
                  accessibilityLabel={t('thread.attachments.open', { name: fileName(file) })}
                  className="self-start rounded-panel-inner p-0"
                  onPress={() => onOpenFile(file)}
                >
                  <View className="max-w-[220px] flex-row items-center gap-2 rounded-panel-inner px-3 py-2" style={{ backgroundColor: isOwn ? withAlpha(ink, 0.12) : theme.bg }}>
                    <Ionicons name="document-text-outline" size={18} color={smallInk} />
                    <View className="min-w-0 flex-1">
                      <Text className="text-xs font-medium" style={{ color: ink }} numberOfLines={1}>{fileName(file)}</Text>
                      {file.size ? <Text className="text-[11px]" style={{ color: smallInk }}>{formatFileSize(file.size)}</Text> : null}
                    </View>
                  </View>
                </HeroButton>
              ))}
            </View>
          ) : null}
          <View className="mt-0.5 flex-row items-center justify-end gap-1">
            {item.is_edited && !item.is_deleted ? (
              <Text className="text-[11px]" style={{ color: smallInk }}>{t('thread.edited')}</Text>
            ) : null}
            <Text className="text-[11px]" style={{ color: smallInk }}>{formatMessageTime(item.created_at)}</Text>
            {/* Said by the bubble's own label, so the tick is not a second stop. */}
            {isOwn ? (
              <Ionicons
                name={RECEIPT_ICONS[receipt]}
                size={13}
                color={receipt === 'read' ? readReceiptColor(primary) : ink}
                testID={`receipt-${receipt}-${item.id}`}
              />
            ) : null}
          </View>
        </Pressable>
        {/*
          Translate another member's message (AWID report, Oct 2026: the app could
          translate only partner-community messages). The shared control hides itself
          when the text is already in the reader's language, as on both websites.
        */}
        {!isOwn && !item.is_voice && body ? (
          <ContentTranslation contentType="message" contentId={item.id} fields={{ body }} />
        ) : null}
        {reactions.length > 0 ? (
          <View className="flex-row flex-wrap gap-1.5">
            {reactions.map(([emoji, count]) => {
              // Mine reads as selected and in the community colour; the number only matters
              // once somebody else has joined in.
              const isMine = mine.includes(emoji);
              const label = t('thread.reactionCount', { emoji, count });
              return (
                <HeroButton
                  key={emoji}
                  testID={`reaction-${item.id}-${emoji}`}
                  size="sm"
                  variant="outline"
                  accessibilityRole="button"
                  accessibilityLabel={isMine ? `${label}. ${t('thread.reactedWith', { emoji })}` : label}
                  accessibilityState={{ selected: isMine }}
                  className="rounded-full px-2 py-1"
                  style={isMine ? { borderColor: primary, backgroundColor: withAlpha(primary, 0.12) } : undefined}
                  onPress={() => onReact(item.id, emoji)}
                >
                  <Text className="text-xs">{emoji}</Text>
                  {count > 1 ? (
                    <Text className="text-[11px] font-semibold" style={{ color: theme.textSecondary }}>{count}</Text>
                  ) : null}
                </HeroButton>
              );
            })}
          </View>
        ) : null}
        {hasOptions && showQuickReactions ? (
          <View className="flex-row flex-wrap gap-1">
            {REACTION_EMOJIS.map((emoji) => (
              <HeroButton
                key={emoji}
                isIconOnly
                size="sm"
                variant={mine.includes(emoji) ? 'primary' : 'secondary'}
                accessibilityRole="button"
                accessibilityLabel={t('thread.reactWith', { emoji })}
                accessibilityState={{ selected: mine.includes(emoji) }}
                className="h-10 w-10 rounded-full"
                style={{ width: 40, height: 40, minWidth: 40, minHeight: 40 }}
                hitSlop={4}
                onPress={() => onReact(item.id, emoji)}
              >
                <Text className="text-base">{emoji}</Text>
              </HeroButton>
            ))}
            <HeroButton
              isIconOnly
              size="sm"
              variant="secondary"
              accessibilityRole="button"
              accessibilityLabel={t('thread.messageOptions')}
              className="h-10 w-10 rounded-full"
              style={{ width: 40, height: 40, minWidth: 40, minHeight: 40 }}
              hitSlop={4}
              onPress={() => onOptions(item)}
            >
              <Ionicons name="ellipsis-horizontal" size={16} color={theme.textSecondary} />
            </HeroButton>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export default memo(MessageBubble);
