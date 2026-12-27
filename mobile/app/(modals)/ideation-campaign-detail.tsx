// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type Href, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { EventSection } from '@/components/events/EventSection';
import ChallengeCard, { Fact } from '@/components/ideation/ChallengeCard';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import EmptyState from '@/components/ui/EmptyState';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import { withRouteGate } from '@/components/withRouteGate';
import { getIdeationCampaign } from '@/lib/api/ideation';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { CAMPAIGN_STATUS_COLOUR } from '@/lib/ideation/challengeStage';
import { onIdeationChange } from '@/lib/ideation/ideationChanges';
import { memberText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

function IdeationCampaignDetailScreen() {
  const { t } = useTranslation(['ideation', 'common']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const campaignId = Number(id ?? 0) || 0;
  const [pulling, setPulling] = useState(false);
  const { data: campaign, isLoading, error, errorStatus, refresh } = useApi(() => getIdeationCampaign(campaignId), [campaignId], { enabled: campaignId > 0 });
  useEffect(() => { if (!isLoading) setPulling(false); }, [isLoading]);
  const shownRef = useRef(campaign);
  shownRef.current = campaign;
  // A challenge opened from here may be deleted, or moved to another stage, before the member returns.
  useEffect(() => onIdeationChange((change) => {
    const shown = change.type === 'challenge' || change.type === 'challenge-deleted'
      ? shownRef.current?.challenges?.find((item) => item.id === change.id) : undefined;
    if (change.type === 'challenges-stale' || (shown && (change.type !== 'challenge' || (change.fields.status && change.fields.status !== shown.status)))) refresh();
  }), [refresh]);

  function renderPage() {
    if (!campaign) {
      if (campaignId <= 0 || isRefusalStatus(errorStatus)) {
        return <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="ideation-campaign-refused" />;
      }
      return error
        ? <EmptyState icon="warning-outline" title={t('ideation:campaigns.load_error')} subtitle={error} actionLabel={t('common:buttons.retry')} onAction={refresh} />
        : <LoadingSpinner />;
    }
    const challenges = campaign.challenges ?? [];
    const description = memberText(campaign.description);
    return (
      <>
        <View className="gap-3 px-4 pb-2">
          <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
          {campaign.cover_image ? (
            <RemoteImage uri={resolveImageUrl(campaign.cover_image)} style={{ width: '100%', height: 180, borderRadius: 16 }} fallbackIcon="layers-outline" />
          ) : null}
          <EventSection>
            <Text accessibilityRole="header" className="text-2xl font-bold leading-8" style={{ color: theme.text }}>{campaign.title}</Text>
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
              {campaign.status ? (
                <Chip size="sm" variant="soft" color={CAMPAIGN_STATUS_COLOUR[campaign.status] ?? 'default'}>
                  <Chip.Label>{t(`ideation:campaigns.status.${campaign.status}`)}</Chip.Label>
                </Chip>
              ) : null}
              <Fact icon="flag-outline" text={t('ideation:campaigns.challenges_count', { count: campaign.challenges_count })} />
            </View>
            {description ? <Text selectable className="text-base leading-7" style={{ color: theme.textSecondary }}>{description}</Text> : null}
          </EventSection>
        </View>
        {challenges.length === 0
          ? <ListMessage icon="flag-outline" title={t('ideation:list.none')} />
          : challenges.map((challenge) => <ChallengeCard key={challenge.id} challenge={challenge} />)}
      </>
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }} testID="ideation-campaign-screen">
      <AppTopBar title={t('ideation:campaigns.fallback_title')} backLabel={t('common:back')} fallbackHref={'/(modals)/ideation-campaigns' as Href} />
      <ScrollView
        contentContainerStyle={{ paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); refresh(); }} tintColor={primary} colors={[primary]} />}
      >
        {renderPage()}
      </ScrollView>
    </SafeAreaView>
  );
}

function IdeationCampaignDetailRoute() {
  return <ModalErrorBoundary><IdeationCampaignDetailScreen /></ModalErrorBoundary>;
}

export default withRouteGate(IdeationCampaignDetailRoute, 'ideation-campaign-detail');
