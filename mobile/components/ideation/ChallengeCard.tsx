// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { router, type Href } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import { SkeletonBox } from '@/components/ui/Skeleton';
import { Chip } from '@/components/ui/StatusChip';
import type { IdeationCampaignChallenge, IdeationChallenge } from '@/lib/api/ideation';
import { useTheme } from '@/lib/hooks/useTheme';
import { CHALLENGE_STATUS_COLOUR, timeLeft } from '@/lib/ideation/challengeStage';
import { colourForSeed, coverSeed } from '@/lib/theme/itemColours';
import { useItemPalette } from '@/lib/theme/useItemColours';
import { spoken } from '@/lib/ideation/spoken';
import { toPlainText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

const PICTURE = { width: 56, height: 56, borderRadius: 14 } as const;

/** One challenge in a list, in the shape of the group cards: the whole card opens it. */
function ChallengeCardRow({ challenge }: { challenge: IdeationChallenge | IdeationCampaignChallenge }) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const palette = useItemPalette();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;

  const left = timeLeft(challenge);
  const ideas = t('ideasCount', { count: challenge.ideas_count ?? 0 });
  const status = t(`status.${challenge.status}`);
  const time = left ? t(left.key, { count: left.count }) : null;
  const description = toPlainText(challenge.description).replace(/\s+/g, ' ');
  const isSaved = Boolean(challenge.is_favorited);

  // The card is one button, so a screen reader reads this label and nothing inside it.
  const label = spoken([
    challenge.title, status, challenge.is_featured ? t('featured') : null, isSaved ? t('save.saved') : null,
    time, ideas, challenge.category, description,
  ]);

  return (
    <NativePressable
      className="mx-4 my-1"
      onPress={() => router.push({ pathname: '/(modals)/ideation-detail', params: { id: String(challenge.id) } } as unknown as Href)}
      accessibilityLabel={label}
      feedback="highlight"
      testID={`challenge-card-${challenge.id}`}
    >
      <HeroCard variant="default" className="w-full overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        <HeroCard.Body className="flex-row items-start gap-3 p-3">
          <RemoteImage
            uri={resolveImageUrl(challenge.cover_image)}
            style={PICTURE}
            fallback={<ItemCover colour={colourForSeed(coverSeed.challenge(challenge.id), palette)} icon="bulb-outline" size="sm" style={PICTURE} />}
          />
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-start gap-2">
              <Text className="min-w-0 flex-1 text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 3}>
                {challenge.title}
              </Text>
              {isSaved ? <Ionicons name="bookmark" size={14} color={theme.textSecondary} style={{ marginTop: 5 }} /> : null}
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} style={{ marginTop: 4 }} />
            </View>
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
              <Chip size="sm" variant="soft" color={CHALLENGE_STATUS_COLOUR[challenge.status] ?? 'default'}>
                <Chip.Label>{status}</Chip.Label>
              </Chip>
              {challenge.is_featured ? <Fact icon="star" text={t('ideation:featured')} /> : null}
              <Fact icon="bulb-outline" text={ideas} />
              {time ? <Fact icon="time-outline" text={time} /> : null}
              {challenge.category ? <Fact icon="pricetag-outline" text={challenge.category} /> : null}
            </View>
            {description ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 4 : 2}>{description}</Text>
            ) : null}
          </View>
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}

export function Fact({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  const theme = useTheme();
  return (
    <View className="flex-row items-center gap-1" style={{ maxWidth: '100%' }}>
      <Ionicons name={icon} size={13} color={theme.textMuted} />
      <Text className="shrink text-xs leading-4" style={{ color: theme.textSecondary }}>{text}</Text>
    </View>
  );
}

/** The shape of the card, so the page does not jump when the list arrives. Ideas use it too. */
export function ChallengeCardSkeleton() {
  const theme = useTheme();
  return (
    <View className="mx-4 my-1 flex-row items-start gap-3 overflow-hidden rounded-panel bg-surface p-3" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
      <SkeletonBox width={PICTURE.width} height={PICTURE.height} borderRadius={PICTURE.borderRadius} />
      <View className="flex-1 gap-2">
        <SkeletonBox width="70%" height={18} />
        <SkeletonBox width="50%" height={14} />
        <SkeletonBox width="100%" height={12} />
        <SkeletonBox width="80%" height={12} />
      </View>
    </View>
  );
}

const ChallengeCard = memo(ChallengeCardRow);
export default ChallengeCard;
