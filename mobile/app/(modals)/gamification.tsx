// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Achievements: level, badges, challenges, journeys, the leaderboard, the Nexus Score and the
 * XP shop. Also reached as /achievements, /leaderboard and /nexus-score, which open on a tab.
 *
 * Only the level and the daily reward load at once; a tab loads when it is first opened.
 */

import { useCallback, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, usePathname } from 'expo-router';
import { useTranslation } from 'react-i18next';

import AchievementsHeader from '@/components/gamification/AchievementsHeader';
import BadgesTab from '@/components/gamification/BadgesTab';
import ChallengesTab from '@/components/gamification/ChallengesTab';
import JourneysTab from '@/components/gamification/JourneysTab';
import LeaderboardTab from '@/components/gamification/LeaderboardTab';
import NexusScoreTab from '@/components/gamification/NexusScoreTab';
import ShopTab, { shopItemCost } from '@/components/gamification/ShopTab';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceChips from '@/components/ui/ChoiceChips';
import { Choice, ChoiceStrip } from '@/components/ui/ChoiceStrip';
import ErrorState from '@/components/ui/ErrorState';
import ListMessage from '@/components/ui/ListMessage';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  claimChallengeReward, claimDailyReward, getBadgeCollections, getChallenges, getDailyRewardStatus, getGamificationProfile,
  getLeaderboard, getMyBadges, getNexusScore, getShopItems, LEADERBOARD_MAX, purchaseShopItem, type Challenge, type ShopItem,
} from '@/lib/api/gamification';
import { useApi } from '@/lib/hooks/useApi';
import { useParamTab } from '@/lib/hooks/useParamTab';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { formatDecimal } from '@/lib/utils/decimal';
import { mutationIdempotencyKey } from '@/lib/utils/idempotencyKey';

const TABS = ['badges', 'challenges', 'journeys', 'leaderboard', 'score', 'shop'] as const;
type Tab = (typeof TABS)[number];
const TITLES: Record<Tab, string> = {
  badges: 'badges.title', challenges: 'challenges.title', journeys: 'journeys.title',
  leaderboard: 'leaderboard.title', score: 'nexusScore.title', shop: 'shop.title',
};
const PERIODS = ['weekly', 'monthly', 'all_time'] as const;
type Period = (typeof PERIODS)[number];
const PERIOD_LABELS: Record<Period, string> = { weekly: 'leaderboard.weekly', monthly: 'leaderboard.monthly', all_time: 'leaderboard.allTime' };

function getInitialTab(pathname: string, tab?: string | string[]): Tab {
  const requested = Array.isArray(tab) ? tab[0] : tab;
  if (requested === 'nexus-score') return 'score';
  if (requested === 'collections') return 'journeys';
  const known = TABS.find((value) => value === requested);
  if (known) return known;
  if (pathname.includes('leaderboard')) return 'leaderboard';
  return pathname.includes('nexus-score') ? 'score' : 'badges';
}

function GamificationScreen() {
  const { t } = useTranslation(['gamification', 'common']);
  const primary = usePrimaryColor();
  const pathname = usePathname();
  const params = useLocalSearchParams<{ tab?: string }>();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();

  // A link naming a tab works while this page is already open; without one the address decides.
  const resolveTab = useCallback((raw: string | undefined): Tab => getInitialTab(pathname, raw), [pathname]);
  const [tab, setTab] = useParamTab<Tab>(params.tab, resolveTab, getInitialTab(pathname, undefined));
  const opened = useRef(new Set<Tab>());
  opened.current.add(tab);
  const when = (value: Tab) => ({ enabled: opened.current.has(value) });

  const [period, setPeriod] = useState<Period>('monthly');
  const [limit, setLimit] = useState(20);
  const profile = useApi(() => getGamificationProfile(), []);
  const reward = useApi(() => getDailyRewardStatus(), []);
  const badges = useApi(() => getMyBadges(), [], when('badges'));
  const challenges = useApi(() => getChallenges(), [], when('challenges'));
  const journeys = useApi(() => getBadgeCollections(), [], when('journeys'));
  // A longer list is a refresh of the same one, so the rows stay and the member keeps their place.
  const board = useApi(() => getLeaderboard(period, limit), [period], when('leaderboard'));
  const score = useApi(() => getNexusScore(), [], when('score'));
  const shop = useApi(() => getShopItems(), [], when('shop'));
  const section = { badges, challenges, journeys, leaderboard: board, score, shop }[tab];

  const [claimedToday, setClaimedToday] = useState(false);
  const [claimedChallenges, setClaimedChallenges] = useState<number[]>([]);
  // One change at a time: `busy` says which, the ref holds off a second tap in the same moment.
  const [busy, setBusy] = useState<'reward' | 'shop' | number | null>(null);
  const busyRef = useRef(false);
  const purchaseKeys = useRef(new Map<number, string>());

  async function run(what: 'reward' | 'shop' | number, failed: string, action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(what);
    try {
      await action();
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t(failed)), variant: 'danger' });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function refreshAll() {
    setClaimedToday(false);
    profile.refresh();
    reward.refresh();
    section.refresh();
  }

  function claimReward() {
    void run('reward', 'dailyReward.claimError', async () => {
      const { data } = await claimDailyReward();
      setClaimedToday(true);
      showToast({ title: t('dailyReward.claimedMessage', { xp: data.reward?.xp_earned ?? reward.data?.data.reward_xp ?? 0 }), variant: 'success' });
      profile.refresh();
      reward.refresh();
    });
  }

  function claimChallenge(challenge: Challenge) {
    void run(challenge.id, 'challenges.claimError', async () => {
      await claimChallengeReward(challenge.id);
      setClaimedChallenges((current) => [...current, challenge.id]);
      showToast({ title: t('dailyReward.claimedMessage', { xp: challenge.reward_xp }), variant: 'success' });
      profile.refresh();
      challenges.refresh();
    });
  }

  /** Spending XP asks first: nothing can give it back. */
  function askToPurchase(item: ShopItem) {
    confirm({
      title: t('shop.confirmTitle'),
      message: t('shop.confirmMessage', { name: item.name, xp: formatDecimal(shopItemCost(item)) }),
      confirmLabel: t('shop.purchase'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'primary',
      confirmTestID: 'gamification-confirm-purchase',
      onConfirm: () => run('shop', 'shop.purchaseError', async () => {
        // The same key after an uncertain failure, so a purchase that did arrive is not made twice.
        const key = purchaseKeys.current.get(item.id) ?? mutationIdempotencyKey('mobile-xp-shop');
        purchaseKeys.current.set(item.id, key);
        await purchaseShopItem(item.id, key);
        purchaseKeys.current.delete(item.id);
        showToast({ title: t('shop.purchaseComplete'), description: t('shop.purchaseCompleteDescription', { name: item.name }), variant: 'success' });
        profile.refresh();
        shop.refresh();
      }),
    });
  }

  function renderSection() {
    if (section.error && !section.data) {
      return <ErrorState testID="gamification-section-failed" title={t('sectionLoadFailed')} subtitle={section.error} onRetry={section.refresh} isRetrying={section.isLoading} />;
    }
    if (tab === 'badges' && badges.data) return <BadgesTab badges={badges.data.data ?? []} onShowcaseSaved={badges.refresh} />;
    if (tab === 'challenges' && challenges.data) {
      const list = (challenges.data.data ?? []).map((challenge) => (claimedChallenges.includes(challenge.id) ? { ...challenge, reward_claimed: true } : challenge));
      return <ChallengesTab challenges={list} claimingId={typeof busy === 'number' ? busy : null} onClaim={claimChallenge} />;
    }
    if (tab === 'journeys' && journeys.data) return <JourneysTab collections={journeys.data.data ?? []} />;
    if (tab === 'leaderboard' && board.data) {
      return <LeaderboardTab board={board.data} limit={limit} isLoading={board.isLoading} onShowMore={() => { setLimit((current) => Math.min(current + 40, LEADERBOARD_MAX)); board.refresh(); }} />;
    }
    if (tab === 'score' && score.data) {
      return score.data.data ? <NexusScoreTab score={score.data.data} /> : <ListMessage icon="analytics-outline" title={t('nexusScore.empty')} />;
    }
    if (tab === 'shop' && shop.data) {
      return <ShopTab items={shop.data.data ?? []} balance={shop.data.meta?.user_xp ?? profile.data?.data.xp ?? 0} isBusy={busy === 'shop' || shop.isLoading} onPurchase={askToPurchase} />;
    }
    return <LoadingSpinner />;
  }

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
        <AppTopBar title={t('title')} backLabel={t('common:back')} fallbackHref="/(tabs)/home" />
        {profile.data ? (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={{ gap: 12, paddingTop: 4, paddingBottom: 48 }}
            refreshControl={<RefreshControl refreshing={profile.isLoading} onRefresh={refreshAll} tintColor={primary} colors={[primary]} />}
          >
            <View className="gap-3 px-4">
              <RefreshFailedNotice error={profile.error ?? (section.data ? section.error : null)} onRetry={refreshAll} />
              <AchievementsHeader
                profile={profile.data.data}
                reward={reward.data?.data ?? null}
                isClaimed={claimedToday || Boolean(reward.data?.data.claimed_today)}
                isClaiming={busy === 'reward'}
                onClaim={claimReward}
              />
            </View>
            <ChoiceStrip label={t('tabsLabel')}>
              {TABS.map((value) => (
                <Choice key={value} label={t(TITLES[value])} selected={value === tab} onPress={() => setTab(value)} testID={`achievements-tab-${value}`} />
              ))}
            </ChoiceStrip>
            <View className="gap-3 px-4">
              {tab === 'leaderboard' ? (
                <ChoiceChips<Period>
                  options={PERIODS.map((value) => ({ value, label: t(PERIOD_LABELS[value]) }))}
                  selected={period}
                  onSelect={(value) => { if (value) { setPeriod(value); setLimit(20); } }}
                  testID="leaderboard-period"
                />
              ) : null}
              {renderSection()}
            </View>
          </ScrollView>
        ) : profile.isLoading ? <LoadingSpinner /> : (
          <ErrorState testID="gamification-load-failed" subtitle={profile.error ?? undefined} onRetry={refreshAll} />
        )}
        {confirmDialog}
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

export default withRouteGate(GamificationScreen, 'gamification');
