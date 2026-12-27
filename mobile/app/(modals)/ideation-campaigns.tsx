// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { FlatList, RefreshControl, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import { ChallengeCardSkeleton, Fact } from '@/components/ideation/ChallengeCard';
import { ListEnd, ListFailed } from '@/components/ideation/listParts';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import ListMessage from '@/components/ui/ListMessage';
import NativePressable from '@/components/ui/NativePressable';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import { withRouteGate } from '@/components/withRouteGate';
import { getIdeationCampaigns, type IdeationCampaign } from '@/lib/api/ideation';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { CAMPAIGN_STATUS_COLOUR } from '@/lib/ideation/challengeStage';
import { useIdeationList } from '@/lib/ideation/useIdeationList';
import { colourForSeed, coverSeed } from '@/lib/theme/itemColours';
import { useItemPalette } from '@/lib/theme/useItemColours';
import { spoken } from '@/lib/ideation/spoken';
import { toPlainText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';

const PICTURE = { width: 56, height: 56, borderRadius: 14 } as const;

function CampaignCard({ campaign }: { campaign: IdeationCampaign }) {
  const { t } = useTranslation('ideation');
  const theme = useTheme();
  const palette = useItemPalette();
  const largeText = useWindowDimensions().fontScale > 1.3;
  const status = campaign.status ? t(`campaigns.status.${campaign.status}`) : null;
  const count = t('campaigns.challenges_count', { count: campaign.challenges_count });
  const description = toPlainText(campaign.description).replace(/\s+/g, ' ');

  return (
    <NativePressable
      className="mx-4 my-1"
      accessibilityLabel={spoken([campaign.title, status, count, description])}
      onPress={() => router.push({ pathname: '/(modals)/ideation-campaign-detail', params: { id: String(campaign.id) } } as unknown as Href)}
      feedback="highlight"
      testID={`campaign-card-${campaign.id}`}
    >
      <HeroCard variant="default" className="w-full overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        <HeroCard.Body className="flex-row items-start gap-3 p-3">
          <RemoteImage
            uri={resolveImageUrl(campaign.cover_image)}
            style={PICTURE}
            fallback={<ItemCover colour={colourForSeed(coverSeed.campaign(campaign.id), palette)} icon="layers-outline" size="sm" style={PICTURE} />}
          />
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-start gap-2">
              <Text className="min-w-0 flex-1 text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 2}>{campaign.title}</Text>
              <Ionicons name="chevron-forward" size={16} color={theme.textMuted} style={{ marginTop: 4 }} />
            </View>
            <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
              {campaign.status ? (
                <Chip size="sm" variant="soft" color={CAMPAIGN_STATUS_COLOUR[campaign.status] ?? 'default'}><Chip.Label>{status}</Chip.Label></Chip>
              ) : null}
              <Fact icon="flag-outline" text={count} />
            </View>
            {description ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 4 : 2}>{description}</Text> : null}
          </View>
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}

function IdeationCampaignsScreen() {
  const { t } = useTranslation(['ideation', 'common']);
  const primary = usePrimaryColor();
  const [pulling, setPulling] = useState(false);
  const { items, isLoading, isLoadingMore, hasMore, firstPageError, nextPageError, loadMore, refresh } =
    useIdeationList<IdeationCampaign>('campaigns', (cursor) => getIdeationCampaigns(cursor));
  useEffect(() => { if (!isLoading) setPulling(false); }, [isLoading]);

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }} testID="ideation-campaigns-screen">
      <AppTopBar title={t('ideation:campaigns.title')} backLabel={t('common:back')} fallbackHref={'/(modals)/ideation' as Href} />
      <FlatList<IdeationCampaign>
        testID="ideation-campaigns-scroll"
        data={items}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <CampaignCard campaign={item} />}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={() => { setPulling(true); refresh(); }} tintColor={primary} colors={[primary]} />}
        onEndReached={() => { if (!nextPageError) loadMore(); }}
        onEndReachedThreshold={0.3}
        ListHeaderComponent={items.length > 0 && firstPageError ? (
          <View className="px-4 pb-2"><RefreshFailedNotice error={firstPageError} onRetry={refresh} isRetrying={isLoading} /></View>
        ) : null}
        ListEmptyComponent={isLoading
          ? <>{[0, 1, 2].map((key) => <ChallengeCardSkeleton key={key} />)}</>
          : firstPageError
            ? <ListFailed title={t('ideation:campaigns.load_error')} error={firstPageError} onRetry={refresh} />
            : <ListMessage icon="layers-outline" title={t('ideation:campaigns.empty_title')} subtitle={t('ideation:campaigns.empty_member')} />}
        ListFooterComponent={<ListEnd count={items.length} isLoading={isLoading} isLoadingMore={isLoadingMore} hasMore={hasMore} error={nextPageError} onRetry={loadMore} />}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 }}
      />
    </SafeAreaView>
  );
}

function IdeationCampaignsRoute() {
  return <ModalErrorBoundary><IdeationCampaignsScreen /></ModalErrorBoundary>;
}

export default withRouteGate(IdeationCampaignsRoute, 'ideation-campaigns');
