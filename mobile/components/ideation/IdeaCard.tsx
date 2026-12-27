// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { router, type Href } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { Fact } from '@/components/ideation/ChallengeCard';
import SupportButton from '@/components/ideation/SupportButton';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import type { IdeationIdea } from '@/lib/api/ideation';
import { useTheme } from '@/lib/hooks/useTheme';
import { IDEA_STATUS_COLOUR } from '@/lib/ideation/challengeStage';
import { spoken } from '@/lib/ideation/spoken';
import { formatDecimal } from '@/lib/utils/decimal';
import { formatRelativeTime } from '@/lib/utils/formatRelativeTime';
import { toPlainText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

const PICTURE = { width: 56, height: 56, borderRadius: 14 } as const;

/**
 * One idea in a list: the card opens it, and the button beside the count supports it. A picture
 * appears only when the author added one, so a list of plain ideas stays short.
 */
function IdeaCardRow({ idea, challengeId, isSupporting, isLocked, onSupport }: {
  idea: IdeationIdea;
  challengeId: number;
  isSupporting: boolean;
  /** Another idea's answer is still on its way. */
  isLocked: boolean;
  onSupport: (idea: IdeationIdea) => void;
}) {
  const { t } = useTranslation(['ideation', 'common']);
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;

  const description = toPlainText(idea.description).replace(/\s+/g, ' ');
  const author = idea.creator?.name || t('common:unknown');
  const when = idea.created_at ? formatRelativeTime(idea.created_at, true) : null;
  const comments = idea.comments_count ? t('ideas.comments', { count: idea.comments_count }) : null;
  const statusColour = IDEA_STATUS_COLOUR[idea.status];
  const status = statusColour ? t(`ideaStatus.${idea.status}`) : null;

  return (
    <HeroCard variant="default" className="mx-4 my-1 overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
      <NativePressable
        onPress={() => router.push({
          pathname: '/(modals)/ideation-idea',
          params: { id: String(idea.id), challengeId: String(challengeId) },
        } as unknown as Href)}
        accessibilityLabel={spoken([idea.title, status, author, when, comments, description])}
        feedback="highlight"
        testID={`idea-card-${idea.id}`}
      >
        <View className="flex-row items-start gap-3 p-3 pb-1">
          {idea.image_url ? <RemoteImage uri={resolveImageUrl(idea.image_url)} style={PICTURE} fallbackIcon="image-outline" /> : null}
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-start gap-2">
              <Text className="min-w-0 flex-1 text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 2}>{idea.title}</Text>
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} style={{ marginTop: 4 }} />
            </View>
            {status ? (
              <View className="flex-row"><Chip size="sm" variant="soft" color={statusColour}><Chip.Label>{status}</Chip.Label></Chip></View>
            ) : null}
            {description ? (
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 5 : 3}>{description}</Text>
            ) : null}
          </View>
        </View>
      </NativePressable>
      <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 pb-3">
        {/* The card above already said this to a screen reader. */}
        <View
          className="min-w-0 shrink flex-row flex-wrap items-center gap-x-3"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Fact icon="person-outline" text={[author, when].filter(Boolean).join(' · ')} />
          {comments ? <Fact icon="chatbubble-outline" text={formatDecimal(idea.comments_count ?? 0)} /> : null}
        </View>
        {/* Always at the right, also when a long name pushes it to a line of its own. */}
        <View className="ml-auto">
          <SupportButton idea={idea} isBusy={isSupporting} isLocked={isLocked} onPress={() => onSupport(idea)} />
        </View>
      </View>
    </HeroCard>
  );
}

const IdeaCard = memo(IdeaCardRow);
export default IdeaCard;
