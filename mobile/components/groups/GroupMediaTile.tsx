// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { Text, View } from 'react-native';
import { Card as HeroCard, Spinner } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { formatDate } from '@/components/groups/panels/shared';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import type { GroupMediaItem } from '@/lib/api/groups';
import { useGroupMediaSource } from '@/lib/groups/groupMediaSource';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';

/** One photo or video in the gallery. Tapping the picture opens it. */
export default function GroupMediaTile({ item, canDelete, isDeleting, isOpening, onOpen, onDelete }: {
  item: GroupMediaItem;
  canDelete: boolean;
  isDeleting: boolean;
  isOpening: boolean;
  onOpen: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation(['groups']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const picture = item.type === 'image' ? item.thumbnail_url ?? item.url : null;
  const { source } = useGroupMediaSource(picture);
  // Caption, else a generic label. Never `original_name`: "IMG_0042.jpg" describes nothing.
  const caption = item.caption?.trim();
  const name = caption || t(item.type === 'video' ? 'detail.media.type.video' : 'detail.media.photoAlt');
  const actionKey = item.type === 'video' ? 'detail.media.openVideo' : 'detail.media.openPhoto';

  return (
    <HeroCard className="w-[47%] rounded-panel p-0">
      <HeroCard.Body className="gap-2 p-3">
        <NativePressable
          testID={`group-media-open-${item.id}`}
          accessibilityLabel={t(actionKey, { name })}
          accessibilityState={{ busy: isOpening, disabled: isOpening }}
          disabled={isOpening}
          onPress={onOpen}
        >
          {picture ? (
            <RemoteImage
              uri={source?.uri}
              headers={source?.headers}
              className="h-28 w-full rounded-panel-inner"
              accessibilityLabel={name}
              testID={`group-media-image-${item.id}`}
            />
          ) : (
            <View className="h-28 w-full items-center justify-center rounded-panel-inner" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
              {isOpening ? <Spinner size="sm" /> : <Ionicons name={item.type === 'video' ? 'play-circle-outline' : 'image-outline'} size={32} color={primary} />}
            </View>
          )}
        </NativePressable>
        <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={2}>
          {caption || t(`detail.media.type.${item.type}`)}
        </Text>
        <Text className="text-xs" style={{ color: theme.textMuted }}>
          {[item.uploader_name, formatDate(item.created_at)].filter(Boolean).join(' - ')}
        </Text>
        {canDelete ? (
          <HeroButton
            size="sm"
            variant="danger-soft"
            className="self-start"
            isDisabled={isDeleting}
            testID={`group-media-delete-${item.id}`}
            accessibilityLabel={t('detail.media.deleteNamed', { name })}
            accessibilityState={{ busy: isDeleting, disabled: isDeleting }}
            onPress={onDelete}
          >
            {isDeleting ? <Spinner size="sm" /> : null}
            <HeroButton.Label>{t('detail.media.delete')}</HeroButton.Label>
          </HeroButton>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}
