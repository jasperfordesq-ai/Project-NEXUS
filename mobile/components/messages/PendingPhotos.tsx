// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Image, Text, View } from 'react-native';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import Input from '@/components/ui/Input';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import type { MessageAttachmentUpload } from '@/lib/api/messages';
import { useTheme } from '@/lib/hooks/useTheme';

export type PendingAttachment = MessageAttachmentUpload & {
  id: string;
  width?: number | null;
  height?: number | null;
  size?: number | null;
};

/** The photos chosen for the next message, each with room for a description. */
export default function PendingPhotos({
  attachments,
  onRemove,
  onChangeAlt,
}: {
  attachments: readonly PendingAttachment[];
  onRemove: (id: string) => void;
  onChangeAlt: (id: string, alt: string) => void;
}) {
  const { t } = useTranslation('messages');
  const theme = useTheme();
  if (attachments.length === 0) return null;
  return (
    <View className="mb-2 gap-2">
      {attachments.map((attachment) => (
        <View key={attachment.id} className="flex-row items-start gap-2">
          <HeroCard variant="secondary" className="w-[96px] overflow-hidden rounded-panel-inner p-0">
            <Image source={{ uri: attachment.uri }} className="h-[64px] w-full" resizeMode="cover" />
            <HeroCard.Body className="gap-1 px-2 py-1.5">
              <Text className="text-[11px] font-medium" style={{ color: theme.text }} numberOfLines={1}>
                {attachment.name}
              </Text>
              <HeroButton
                size="sm"
                variant="ghost"
                accessibilityLabel={t('thread.attachments.remove', { name: attachment.name })}
                className="min-h-0 justify-start px-0 py-0"
                onPress={() => onRemove(attachment.id)}
              >
                <HeroButton.Label className="text-[11px]">{t('thread.attachments.removeLabel')}</HeroButton.Label>
              </HeroButton>
            </HeroCard.Body>
          </HeroCard>
          {/* AWID accessibility report, point 6: every photo a member sends can be described. */}
          <Input
            containerClassName="mb-0 flex-1"
            inputClassName="min-h-[44px] rounded-panel-inner border border-border px-3 py-2 text-[14px]"
            style={{ color: theme.text, backgroundColor: theme.bg }}
            value={attachment.alt ?? ''}
            onChangeText={(value) => onChangeAlt(attachment.id, value)}
            placeholder={t('thread.attachments.altLabel')}
            placeholderTextColor={theme.textMuted}
            maxLength={255}
            accessibilityLabel={t('thread.attachments.altLabel')}
          />
        </View>
      ))}
    </View>
  );
}
