// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { memo } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import type { GroupExchange } from '@/lib/api/groupExchanges';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { Chip } from '@/components/ui/StatusChip';
import { groupExchangeDate, groupExchangeKindLabel, groupExchangeStatusColors } from '@/lib/groupExchanges/presentation';
import { useTheme } from '@/lib/hooks/useTheme';

/** One group exchange in the list: the whole card opens it. */
function GroupExchangeCardRow({ exchange, viewerId }: { exchange: GroupExchange; viewerId?: number }) {
  const { t } = useTranslation('exchanges');
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();

  const people = exchange.participant_count ?? 0;
  const confirmed = exchange.confirmed_count;
  const awaiting = exchange.status === 'pending_confirmation';
  // Both facts come from a newer server. An older one sends neither, and the card says less.
  const everyoneConfirmed = awaiting && people > 0 && confirmed === people;
  const mineNeeded = awaiting && exchange.needs_my_confirmation === true;
  // The two cases where the exchange waits for the person reading: to confirm, or to complete it.
  const needsViewer = mineNeeded || (everyoneConfirmed && exchange.organizer_id === viewerId);

  const status = everyoneConfirmed ? t('groupExchanges.status.readyToComplete') : t(`groupExchanges.status.${exchange.status}`);
  const progress = mineNeeded
    ? t('groupExchanges.card.yourConfirmation')
    : awaiting && !everyoneConfirmed && typeof confirmed === 'number'
      ? t('groupExchanges.card.confirmedOf', { confirmed, total: people })
      : null;
  const organiser = viewerId !== undefined && exchange.organizer_id === viewerId
    ? t('groupExchanges.card.youOrganise')
    : t('groupExchanges.card.organisedBy', { name: exchange.organizer_name || t('groupExchanges.unknownOrganizer') });
  /*
    No hours here. For a workshop or a team the stored figure is what is filled in for EACH person,
    so "2 hours" on a class for five people was not the size of the exchange.
  */
  const facts = [
    groupExchangeKindLabel(t, exchange.split_type),
    t('groupExchanges.participants', { count: people }),
    groupExchangeDate(exchange.created_at),
  ].filter(Boolean);

  // The card is one button, so a screen reader reads this label and nothing inside it.
  const spoken = [exchange.title, status, progress, organiser, ...facts].filter(Boolean).join('. ');

  return (
    <NativePressable
      className="mx-4 my-1"
      onPress={() => {
        router.push({ pathname: '/(modals)/group-exchange-detail', params: { id: String(exchange.id) } });
      }}
      accessibilityLabel={spoken}
      feedback="highlight"
    >
      <HeroCard
        variant="default"
        className="w-full overflow-hidden rounded-panel p-0"
        style={{ borderWidth: 1, borderColor: needsViewer ? theme.warning : theme.borderSubtle }}
      >
        <HeroCard.Body className="gap-1.5 p-3">
          <View className="flex-row items-center gap-2">
            <Text
              className="min-w-0 flex-1 text-base font-bold leading-6"
              style={{ color: theme.text }}
              numberOfLines={fontScale > 1.3 ? undefined : 2}
            >
              {exchange.title}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
          </View>
          <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
            <Chip size="sm" variant="soft" color={everyoneConfirmed ? 'success' : groupExchangeStatusColors[exchange.status] ?? 'default'}>
              <Chip.Label>{status}</Chip.Label>
            </Chip>
            {progress ? (
              <Text className={`text-xs leading-4 ${mineNeeded ? 'font-semibold' : ''}`} style={{ color: mineNeeded ? theme.text : theme.textSecondary }}>
                {progress}
              </Text>
            ) : null}
          </View>
          <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{organiser}</Text>
          <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{facts.join(' · ')}</Text>
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}

const GroupExchangeCard = memo(GroupExchangeCardRow);

export default GroupExchangeCard;
