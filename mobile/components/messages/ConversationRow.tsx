// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo, type ComponentProps } from 'react';
import { Text, useWindowDimensions, View } from 'react-native';
import { Swipeable } from 'react-native-gesture-handler';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import Avatar from '@/components/ui/Avatar';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import { displayName, type Conversation } from '@/lib/api/messages';
import * as Haptics from '@/lib/haptics';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { lastMessageIsOwn } from '@/lib/messages/conversationList';
import { conversationPreview, previewWording, type PreviewKind } from '@/lib/messages/preview';
import { contrastText } from '@/lib/utils/color';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';

/** Two lines never hold more than this, and a screen reader should not read out a whole letter. */
const PREVIEW_LENGTH = 200;

const PREVIEW_ICONS: Partial<Record<PreviewKind, ComponentProps<typeof Ionicons>['name']>> = {
  voice: 'mic-outline',
  photo: 'image-outline',
  file: 'document-outline',
  attachment: 'attach-outline',
};

/** From here the time gets a line of its own: beside the name it leaves the name no room on a narrow phone. */
export const LARGE_TEXT_SCALE = 1.3;

interface ConversationRowProps {
  conversation: Conversation;
  /** In the Archived list: the row offers Restore where the inbox offers Archive. */
  archived?: boolean;
  onOpen: (conversation: Conversation) => void;
  /** Press and hold. */
  onOptions: (conversation: Conversation) => void;
  /** Archive it, or restore it when it is archived. */
  onMove: (conversation: Conversation) => void;
}

function shorten(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > PREVIEW_LENGTH ? `${line.slice(0, PREVIEW_LENGTH).trimEnd()}…` : line;
}

function ConversationRowView({ conversation, archived = false, onOpen, onOptions, onMove }: ConversationRowProps) {
  const { t } = useTranslation(['messages', 'common']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { fontScale } = useWindowDimensions();
  const isLargeText = fontScale > LARGE_TEXT_SCALE;

  const name = displayName(conversation.other_user, t('unknownMember'));
  const last = conversation.last_message;
  const preview = conversationPreview(conversation);
  const wording = previewWording(preview);
  const said = wording ? t(wording.key, wording.options) : shorten(preview.text);
  // A deleted message is nobody's words any more: no "You:" and no tick.
  const isOwn = preview.kind !== 'none' && preview.kind !== 'deleted' && lastMessageIsOwn(conversation);
  const line = preview.kind === 'none' ? t('thread.noMessages') : isOwn ? t('list.rowLabel.fromYou', { text: said }) : said;
  const icon = PREVIEW_ICONS[preview.kind];

  const unread = conversation.unread_count ?? 0;
  const isUnread = unread > 0;
  const isOnline = conversation.other_user?.is_online ?? false;

  // The row is one button, so a screen reader reads this label and nothing inside it.
  const spoken = [
    name,
    isUnread ? t('list.rowLabel.unread', { count: unread }) : null,
    preview.kind === 'none' ? line : t('list.rowLabel.lastMessage', { text: line }),
    last ? t('list.rowLabel.time', { time: formatRelativeTime(last.created_at) }) : null,
    isOwn && last?.is_read ? t('thread.receipt.read') : null,
    isOnline ? t('list.rowLabel.online') : null,
  ].filter(Boolean).join('. ');

  const move = archived
    ? { icon: 'refresh-outline' as const, label: t('restore'), labelWithName: t('restoreConversationWithName', { name }) }
    : { icon: 'archive-outline' as const, label: t('archive'), labelWithName: t('archiveConversationWithName', { name }) };

  const time = last ? (
    <Text testID="conversation-time" className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
      {formatRelativeTime(last.created_at, true)}
    </Text>
  ) : null;

  return (
    <Swipeable
      renderRightActions={(_progress, _drag, swipeable) => (
        <HeroButton
          variant="primary"
          className="my-1 mr-4 h-auto w-[92px] flex-col items-center justify-center gap-1 rounded-2xl px-1"
          accessibilityLabel={move.labelWithName}
          onPress={() => {
            swipeable?.close();
            onMove(conversation);
          }}
        >
          <AccentIcon name={move.icon} size={21} />
          {/* Two lines: "Cuir sa chartlann" does not fit on one. */}
          <HeroButton.Label className="text-center text-xs font-semibold" numberOfLines={2}>{move.label}</HeroButton.Label>
        </HeroButton>
      )}
      overshootRight={false}
      onSwipeableWillOpen={() => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium)}
    >
      <NativePressable
        testID={`conversation-${conversation.id}`}
        className="mx-4 my-1"
        accessibilityLabel={spoken}
        accessibilityHint={t('list.archiveHint')}
        accessibilityActions={[{ name: 'move', label: archived ? t('restore') : t('archiveConversation') }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'move') onMove(conversation);
        }}
        onPress={() => onOpen(conversation)}
        onLongPress={() => {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
          onOptions(conversation);
        }}
        feedback="highlight"
      >
        <HeroCard
          variant="default"
          className="w-full overflow-hidden rounded-panel p-0"
          style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
        >
          <HeroCard.Body className="flex-row items-start gap-3 p-3">
            <Avatar uri={conversation.other_user?.avatar_url ?? null} name={name} size={48} showOnline={isOnline} decorative />

            <View className="min-h-12 min-w-0 flex-1 justify-center gap-0.5">
              <View testID="conversation-name-line" className="flex-row items-center gap-2">
                <Text
                  className={`min-w-0 flex-1 text-base leading-6 ${isUnread ? 'font-bold' : 'font-medium'}`}
                  style={{ color: theme.text }}
                  numberOfLines={1}
                >
                  {name}
                </Text>
                {isLargeText ? null : time}
              </View>
              {isLargeText ? time : null}

              <View className="flex-row items-start gap-1.5">
                {/* One tick = sent, two = the other member read it. The label above says so in words. */}
                {isOwn ? (
                  <View className="h-5 justify-center">
                    <Ionicons
                      name={last?.is_read ? 'checkmark-done' : 'checkmark'}
                      size={14}
                      color={last?.is_read ? theme.info : theme.textSecondary}
                      testID={last?.is_read ? 'inbox-receipt-read' : 'inbox-receipt-sent'}
                    />
                  </View>
                ) : null}
                {icon ? (
                  <View className="h-5 justify-center">
                    <Ionicons name={icon} size={14} color={theme.textSecondary} />
                  </View>
                ) : null}
                <Text
                  className={`min-w-0 flex-1 text-sm leading-5 ${isUnread ? 'font-semibold' : ''}`}
                  style={{ color: isUnread ? theme.text : theme.textSecondary }}
                  numberOfLines={2}
                >
                  {line}
                </Text>
                {isUnread ? (
                  <View
                    testID="conversation-unread"
                    className="min-w-[22px] items-center justify-center rounded-full px-1.5 py-0.5"
                    style={{ backgroundColor: primary }}
                  >
                    <Text className="text-[11px] font-bold" style={{ color: contrastText(primary) }}>{unread > 99 ? '99+' : unread}</Text>
                  </View>
                ) : null}
              </View>
            </View>

            {/* Restoring is what the Archived list is for, so it does not hide behind a gesture there. */}
            {archived ? (
              <HeroButton
                isIconOnly
                size="md"
                variant="secondary"
                style={{ minHeight: 48, minWidth: 48 }}
                accessibilityLabel={move.labelWithName}
                onPress={() => onMove(conversation)}
              >
                <Ionicons name={move.icon} size={17} color={primary} />
              </HeroButton>
            ) : null}
          </HeroCard.Body>
        </HeroCard>
      </NativePressable>
    </Swipeable>
  );
}

/** Memoised: the inbox re-renders on every letter typed, and only changed rows are new objects. */
const ConversationRow = memo(ConversationRowView);

export default ConversationRow;
