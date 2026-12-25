// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import type { Group } from '@/lib/api/groups';
import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import { groupVisibilityDisplay } from '@/lib/groups/visibility';
import { useTheme } from '@/lib/hooks/useTheme';
import { appSeed, colourForSeed } from '@/lib/theme/itemColours';
import { useItemPalette } from '@/lib/theme/useItemColours';
import { groupThumbnail, labelWithImageDescription } from '@/lib/utils/imageDescription';
import { toPlainText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

export const GROUP_PICTURE = { width: 56, height: 56, borderRadius: 14 } as const;

/** One group in the list, in the shape of `MemberCard`: the whole card opens it. */
function GroupCardRow({ group }: { group: Group }) {
  const { t } = useTranslation('groups');
  const theme = useTheme();
  const palette = useItemPalette();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;

  const privacy = groupVisibilityDisplay(group.visibility);
  const typeName = typeof group.type === 'string' ? group.type : group.type?.name;
  const about = [
    t(privacy.labelKey),
    typeof group.member_count === 'number' ? t('members', { count: group.member_count }) : null,
    typeName,
  ].filter(Boolean);
  const membership = group.viewer_membership?.status;
  const mark = group.is_member === true || membership === 'active'
    ? { label: t('joined'), icon: 'checkmark-circle' as const, color: theme.success }
    : membership === 'pending'
      ? { label: t('joinRequestedLabel'), icon: 'time-outline' as const, color: theme.warning }
      : null;
  const description = toPlainText(group.description).replace(/\s+/g, ' ');
  const picture = groupThumbnail(group);

  // The card is one button, so a screen reader reads this label and nothing inside it.
  const spoken = [
    labelWithImageDescription(group.name, picture.description),
    group.is_featured ? t('featured') : null,
    mark?.label,
    ...about,
    description,
  ].filter(Boolean).join('. ');

  const cover = (
    <ItemCover
      // The group's own colour, as on the website.
      colour={colourForSeed(appSeed.group(group.id), palette)}
      icon="people-outline"
      size="sm"
      style={GROUP_PICTURE}
      testID="group-card-cover"
    />
  );

  return (
    <NativePressable
      className="mx-4 my-1"
      onPress={() => {
        router.push({ pathname: '/(modals)/group-detail', params: { id: String(group.id) } });
      }}
      accessibilityLabel={spoken}
      feedback="highlight"
    >
      <HeroCard
        variant="default"
        className="w-full overflow-hidden rounded-panel p-0"
        style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
      >
        <HeroCard.Body className="flex-row items-start gap-3 p-3">
          <RemoteImage uri={resolveImageUrl(picture.uri)} style={GROUP_PICTURE} fallback={cover} testID="group-card-picture" />
          <View className="min-h-14 min-w-0 flex-1 justify-center gap-0.5">
            <View className="flex-row items-center gap-2">
              <Text
                className="min-w-0 flex-1 text-base font-bold leading-6"
                style={{ color: theme.text }}
                numberOfLines={largeText ? undefined : 2}
              >
                {group.name}
              </Text>
              {group.is_featured ? <Ionicons name="star" size={14} color={theme.warning} testID="group-card-featured" /> : null}
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
            </View>

            <View className="flex-row flex-wrap items-center gap-x-3">
              <View className="flex-row items-center gap-1" style={{ maxWidth: '100%' }}>
                <Ionicons name={privacy.icon} size={13} color={theme.textMuted} />
                <Text className="shrink text-xs leading-4" style={{ color: theme.textSecondary }}>{about.join(' · ')}</Text>
              </View>
              {mark ? (
                <View className="flex-row items-center gap-1">
                  <Ionicons name={mark.icon} size={13} color={mark.color} />
                  <Text className="text-xs font-semibold leading-4" style={{ color: mark.color }}>{mark.label}</Text>
                </View>
              ) : null}
            </View>

            {description ? (
              <Text
                className="text-sm leading-5"
                style={{ color: theme.textSecondary }}
                numberOfLines={largeText ? 4 : 2}
              >
                {description}
              </Text>
            ) : null}
          </View>
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}

/** Memoised like the other list cards: the list re-renders on every keystroke in its search box. */
const GroupCard = memo(GroupCardRow);

export default GroupCard;
