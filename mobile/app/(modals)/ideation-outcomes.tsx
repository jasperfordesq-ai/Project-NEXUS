// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import { openIdea } from '@/components/ideation/challengeSections';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import EmptyState from '@/components/ui/EmptyState';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { Chip } from '@/components/ui/StatusChip';
import { withRouteGate } from '@/components/withRouteGate';
import { getIdeationOutcomes, type IdeationOutcomeEntry } from '@/lib/api/ideation';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { OUTCOME_STATUS_COLOUR, OUTCOME_STATUSES } from '@/lib/ideation/challengeStage';
import { onIdeationChange } from '@/lib/ideation/ideationChanges';
import { formatDecimal } from '@/lib/utils/decimal';
import { memberText } from '@/lib/utils/plainText';

function OutcomeCard({ entry }: { entry: IdeationOutcomeEntry }) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const { winning_idea_id: winnerId, winning_idea_title: winnerTitle } = entry;
  const impact = memberText(entry.impact_description);
  return (
    <EventSection testID={`outcome-${entry.challenge_id}`}>
      <View className="flex-row">
        <Chip size="sm" variant="soft" color={OUTCOME_STATUS_COLOUR[entry.status] ?? 'default'}><Chip.Label>{t(`outcomes.status_${entry.status}`)}</Chip.Label></Chip>
      </View>
      {impact ? <Text className="text-base leading-6" style={{ color: theme.text }}>{impact}</Text> : null}
      <EventLinkRow
        icon="flag-outline"
        title={entry.challenge_title}
        detail={t('challengeTitle')}
        onPress={() => router.push({ pathname: '/(modals)/ideation-detail', params: { id: String(entry.challenge_id) } } as unknown as Href)}
        testID={`outcome-challenge-${entry.challenge_id}`}
      />
      {winnerId && winnerTitle ? (
        <EventLinkRow
          icon="trophy-outline"
          title={winnerTitle}
          detail={t('outcomes.winning_idea')}
          accessibilityLabel={t('outcomes.open_idea', { title: winnerTitle })}
          onPress={() => openIdea(winnerId, entry.challenge_id)}
          testID={`outcome-winner-${entry.challenge_id}`}
        />
      ) : null}
    </EventSection>
  );
}

function IdeationOutcomesScreen() {
  const { t } = useTranslation(['ideation', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const [pulling, setPulling] = useState(false);
  const { data: dashboard, isLoading, error, refresh } = useApi(getIdeationOutcomes, []);
  useEffect(() => { if (!isLoading) setPulling(false); }, [isLoading]);
  // A result recorded on the challenge's own page, one page further on, is told here too.
  useEffect(() => onIdeationChange((change) => {
    if (change.type === 'outcome' || change.type === 'challenge-deleted' || change.type === 'challenges-stale') refresh();
  }), [refresh]);

  function renderPage() {
    if (!dashboard) {
      return error
        ? <EmptyState icon="warning-outline" title={t('ideation:outcomes.load_error')} subtitle={error} actionLabel={t('common:buttons.retry')} onAction={refresh} />
        : <LoadingSpinner />;
    }
    if (dashboard.outcomes.length === 0) {
      return <ListMessage icon="trophy-outline" title={t('ideation:outcomes.empty_title')} subtitle={t('ideation:outcomes.empty_member')} />;
    }
    return (
      <View className="gap-3 px-4">
        <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
        <View className="flex-row flex-wrap gap-2">
          {OUTCOME_STATUSES.map((status) => {
            const label = t(`ideation:outcomes.status_${status}`);
            return (
              <View
                key={status}
                className="items-center gap-0.5 rounded-panel bg-surface p-3"
                style={{ flexGrow: 1, flexBasis: '45%', borderWidth: 1, borderColor: theme.borderSubtle }}
                accessible
                accessibilityLabel={`${label}: ${formatDecimal(dashboard[status])}`}
                testID={`outcomes-total-${status}`}
              >
                <Text className="text-xl font-bold" style={{ color: theme.text }}>{formatDecimal(dashboard[status])}</Text>
                <Text className="text-center text-xs" style={{ color: theme.textSecondary }}>{label}</Text>
              </View>
            );
          })}
        </View>
        {dashboard.outcomes.map((entry) => <OutcomeCard key={entry.challenge_id} entry={entry} />)}
      </View>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }} testID="ideation-outcomes-screen">
      <AppTopBar title={t('ideation:outcomes.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/ideation' as Href} />
      <ScrollView
        contentContainerStyle={{ paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); refresh(); }} tintColor={primary} colors={[primary]} />}
      >
        {renderPage()}
      </ScrollView>
    </SafeAreaView>
  );
}

function IdeationOutcomesRoute() {
  return <ModalErrorBoundary><IdeationOutcomesScreen /></ModalErrorBoundary>;
}

export default withRouteGate(IdeationOutcomesRoute, 'ideation-outcomes');
