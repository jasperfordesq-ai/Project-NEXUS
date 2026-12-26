// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ContentTranslation from '@/components/ContentTranslation';
import { formatDecimal , parseDecimalInput } from '@/lib/utils/decimal';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useBottomInset } from '@/lib/ui/rootInsets';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { useTranslation } from 'react-i18next';
import * as Haptics from '@/lib/haptics';
import { Accordion, Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';

import {
  acceptFederationConnection,
  getFederationConnectionStatus,
  getFederationMember,
  getFederationMemberReviews,
  rejectFederationConnection,
  removeFederationConnection,
  sendFederationTransaction,
  sendFederationConnectionRequest,
  type FederatedConnectionStatus,
} from '@/lib/api/federation';
import {
  acceptConnection,
  declineConnection,
  getConnectionStatus,
  removeConnection,
  sendConnectionRequest,
  type ConnectionStatusType,
} from '@/lib/api/connections';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme, type Theme } from '@/lib/hooks/useTheme';
import Avatar from '@/components/ui/Avatar';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import NativePressable from '@/components/ui/NativePressable';
import BottomSheet from '@/components/ui/BottomSheet';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import TextArea from '@/components/ui/TextArea';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import { memberText } from '@/lib/utils/plainText';
import { buildWebUrl } from '@/lib/utils/webUrl';
import VerificationBadgeRow from '@/components/verification/VerificationBadgeRow';
import {
  getMember,
  getMemberListings,
  getMemberReviews,
  type MemberReview,
} from '@/lib/api/members';
import type { Exchange } from '@/lib/api/exchanges';
import { isRefusalStatus } from '@/lib/api/refusal';
import { dateLocale } from '@/lib/utils/dateLocale';
import { describeApiError } from '@/lib/api/describeApiError';
import { reserveWalletOperation, completeWalletOperation, isUnresolvedWalletOperationError } from '@/lib/walletOperation';
import WalletReconciliationNotice from '@/components/wallet/WalletReconciliationNotice';
import { endorseSkill } from '@/lib/api/endorsements';
import { sendAppreciation } from '@/lib/api/appreciations';
import { blockUser } from '@/lib/api/settings';
import { markEventsStale } from '@/lib/events/eventChanges';
import { markListingsStale } from '@/lib/listings/listingChanges';
import ReportMemberSheet from '@/components/ReportMemberSheet';
import AccentIcon from '@/components/ui/AccentIcon';
import {
  getBadges,
  getGamificationProfile,
  type Badge,
  type GamificationProfile,
} from '@/lib/api/gamification';
import { withRouteGate } from '@/components/withRouteGate';
import { appResolvedMember } from '@/lib/federation/appResolvedMembers';
import { useReadableColour } from '@/lib/theme/accentForeground';

interface MemberProfile {
  id: number | string;
  name?: string;
  first_name?: string;
  last_name?: string;
  bio?: string | null;
  avatar?: string | null;
  avatar_url?: string | null;
  location: string | null;
  time_balance?: number;
  skills?: string[];
  joined_at?: string;
  last_active_at?: string | null;
  total_hours_given?: number;
  total_hours_received?: number;
  groups_count?: number;
  events_attended?: number;
  stats?: {
    listings_count?: number;
  };
  rating?: number | null;
  is_verified?: boolean;
  tenant_id?: number | string;
  tenant_name?: string;
  timebank?: {
    id: number | string;
    name: string;
  };
  service_reach?: string | null;
  messaging_enabled?: boolean;
  transactions_enabled?: boolean;
  reputation_score?: number;
  reputation_count?: number;
  connection_status?: FederatedConnectionStatus;
  listings?: {
    id: number | string;
    title: string;
    type?: string | null;
    category_name?: string | null;
    description?: string | null;
    image_url?: string | null;
    hours_estimate?: number | null;
    estimated_hours?: number | null;
  }[];
  reviews?: MemberReview[];
  achievements?: MemberAchievements;
}

type TFunction = (key: string, options?: Record<string, unknown>) => string;
type IoniconName = React.ComponentProps<typeof Ionicons>['name'];
type MemberBadge = Badge & {
  badge_key?: string;
  earned?: boolean;
};

interface MemberAchievements {
  profile: GamificationProfile | null;
  badges: MemberBadge[];
}

function MemberProfileScreen() {
  return (
    <ModalErrorBoundary>
      <MemberProfileScreenInner />
    </ModalErrorBoundary>
  );
}

function MemberProfileScreenInner() {
  const { t } = useTranslation(['members', 'federation', 'common']);
  const { id, tenant_id: tenantIdParam } = useLocalSearchParams<{ id?: string; tenant_id?: string }>();
  const primary = usePrimaryColor();
  const { hasFeature, hasModule, tenant } = useTenant();
  const theme = useTheme();
  const bottomInset = useBottomInset();
  const [footerHeight, setFooterHeight] = useState(0);
  const { user } = useAuth();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  /** The skill currently being endorsed, so the chips disable while one is in flight. */
  const [endorsingSkill, setEndorsingSkill] = useState<string | null>(null);
  const [thanksOpen, setThanksOpen] = useState(false);
  const [thanksMessage, setThanksMessage] = useState('');
  const [thanksPublic, setThanksPublic] = useState(true);
  const [sendingThanks, setSendingThanks] = useState(false);

  const rawMemberId = typeof id === 'string' ? id.trim() : '';
  const isExternalFederatedProfile = rawMemberId.startsWith('ext-');
  const routeMemberId = isExternalFederatedProfile ? Number.NaN : Number(rawMemberId || id);
  const authMemberId = Number(user?.id);
  const memberId = isExternalFederatedProfile ? 0 : (Number.isFinite(routeMemberId) && routeMemberId > 0 ? routeMemberId : authMemberId);
  const safeMemberId = Number.isFinite(memberId) && memberId > 0 ? memberId : 0;
  const routeTenantId = Number(tenantIdParam);
  const authTenantId = Number(user?.tenant_id);
  const safeTenantId = Number.isFinite(routeTenantId) && routeTenantId > 0 ? routeTenantId : null;
  const isFederatedProfile = isExternalFederatedProfile || (safeTenantId !== null && (!Number.isFinite(authTenantId) || safeTenantId !== authTenantId));
  const isOwnProfile = !isFederatedProfile && user?.id === safeMemberId;
  const sameTenantCanSendCredits = !isOwnProfile && !isFederatedProfile && (hasModule('wallet') || hasFeature('wallet'));
  const statLinks = useMemo(
    () => ownProfileStatLinks({
      isOwnProfile,
      wallet: hasModule('wallet') || hasFeature('wallet'),
      listings: hasModule('listings'),
      groups: hasFeature('groups'),
      events: hasFeature('events'),
    }),
    [isOwnProfile, hasModule, hasFeature],
  );

  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => loadMemberProfileData(safeMemberId, safeTenantId, isFederatedProfile),
    [safeMemberId, safeTenantId, isFederatedProfile],
    { enabled: safeMemberId > 0 && !isExternalFederatedProfile },
  );

  // Coming back from Edit profile, the page underneath still held the old name, bio and photo.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const hasFocusedOnce = useRef(false);
  useFocusEffect(useCallback(() => {
    if (hasFocusedOnce.current && isOwnProfile) void refreshRef.current();
    hasFocusedOnce.current = true;
  }, [isOwnProfile]));

  const member = useMemo(() => normalizeMember(data?.data as MemberProfile | undefined), [data]);
  const [connStatus, setConnStatus] = useState<ConnectionStatusType>('none');
  const [connId, setConnId] = useState<number | null>(null);
  const [connLoading, setConnLoading] = useState(false);
  // True when the status request failed: "Connect" is then hidden in favour of a retry,
  // because offering it would send a duplicate request to someone already connected.
  const [connStatusFailed, setConnStatusFailed] = useState(false);
  const [connActionLoading, setConnActionLoading] = useState(false);
  const connActionPendingRef = useRef(false);
  const isMountedRef = useRef(true);
  const [isBlocking, setIsBlocking] = useState(false);
  const [reportVisible, setReportVisible] = useState(false);
  const [showFederationTransfer, setShowFederationTransfer] = useState(false);

  useEffect(() => () => { isMountedRef.current = false; }, []);

  function beginConnectionAction(): boolean {
    if (connActionPendingRef.current) return false;
    connActionPendingRef.current = true;
    setConnActionLoading(true);
    return true;
  }

  function finishConnectionAction(): void {
    connActionPendingRef.current = false;
    if (isMountedRef.current) setConnActionLoading(false);
  }

  const loadConnectionStatus = useCallback(async () => {
    if (!safeMemberId || isOwnProfile) return;
    if (isMountedRef.current) setConnLoading(true);
    try {
      if (isFederatedProfile && safeTenantId) {
        const res = await getFederationConnectionStatus(safeMemberId, safeTenantId);
        if (!isMountedRef.current) return;
        setConnStatus(mapFederatedConnectionStatus(res.data));
        setConnId(res.data.connection_id);
      } else {
        const res = await getConnectionStatus(safeMemberId);
        if (!isMountedRef.current) return;
        setConnStatus(res.data.status);
        setConnId(res.data.connection_id);
      }
      setConnStatusFailed(false);
    } catch {
      // Non-critical for the profile itself, but the connect button must not guess.
      if (isMountedRef.current) setConnStatusFailed(true);
    } finally {
      if (isMountedRef.current) setConnLoading(false);
    }
  }, [safeMemberId, safeTenantId, isOwnProfile, isFederatedProfile]);

  useEffect(() => {
    if (member) {
      if (isFederatedProfile && member.connection_status) {
        setConnStatus(mapFederatedConnectionStatus(member.connection_status));
        setConnId(member.connection_status.connection_id);
        return;
      }
      void loadConnectionStatus();
    }
  }, [member, isFederatedProfile, loadConnectionStatus]);

  async function handleConnect() {
    if (!beginConnectionAction()) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      if (isFederatedProfile && safeTenantId) {
        const res = await sendFederationConnectionRequest(safeMemberId, safeTenantId);
        if (isMountedRef.current) setConnId(res.data.connection_id ?? null);
      } else {
        const res = await sendConnectionRequest(safeMemberId);
        if (isMountedRef.current) setConnId(res.data.connection_id);
      }
      if (isMountedRef.current) setConnStatus('pending_sent');
    } catch (error) {
      if (!isMountedRef.current) return;
      if (!isFederatedProfile) {
        const status = await getConnectionStatus(safeMemberId).catch(() => null);
        if (!isMountedRef.current) return;
        if (status?.data.status === 'pending_sent' || status?.data.status === 'connected') {
          setConnStatus(status.data.status);
          setConnId(status.data.connection_id);
          return;
        }
      }
      showToast({ title: t('profile.connectionError'), description: describeApiError(error, '') || undefined, variant: 'danger' });
    } finally {
      finishConnectionAction();
    }
  }

  async function handleAccept() {
    if (!connId || !beginConnectionAction()) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      if (isFederatedProfile) {
        await acceptFederationConnection(connId);
      } else {
        await acceptConnection(connId);
      }
      if (isMountedRef.current) setConnStatus('connected');
    } catch (error) {
      if (!isMountedRef.current) return;
      if (!isFederatedProfile) {
        const status = await getConnectionStatus(safeMemberId).catch(() => null);
        if (!isMountedRef.current) return;
        if (status?.data.status === 'connected') {
          setConnStatus('connected');
          setConnId(status.data.connection_id);
          return;
        }
      }
      showToast({ title: t('profile.connectionError'), description: describeApiError(error, '') || undefined, variant: 'danger' });
    } finally {
      finishConnectionAction();
    }
  }

  async function handleDecline() {
    if (!connId || !beginConnectionAction()) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      if (isFederatedProfile) {
        await rejectFederationConnection(connId);
      } else {
        await declineConnection(connId);
      }
      if (isMountedRef.current) {
        setConnStatus('none');
        setConnId(null);
      }
    } catch (error) {
      if (!isMountedRef.current) return;
      if (!isFederatedProfile) {
        const status = await getConnectionStatus(safeMemberId).catch(() => null);
        if (!isMountedRef.current) return;
        if (status?.data.status === 'none') {
          setConnStatus('none');
          setConnId(null);
          return;
        }
      }
      showToast({ title: t('profile.connectionError'), description: describeApiError(error, '') || undefined, variant: 'danger' });
    } finally {
      finishConnectionAction();
    }
  }

  function handleDisconnect() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    confirm({
      title: t('profile.disconnectConfirm'),
      message: t('profile.disconnectMessage'),
      confirmLabel: t('profile.disconnect'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!connId || !beginConnectionAction()) return;
        try {
          if (isFederatedProfile) {
            await removeFederationConnection(connId, 'accepted');
          } else {
            await removeConnection(connId, 'accepted');
          }
          if (isMountedRef.current) {
            setConnStatus('none');
            setConnId(null);
          }
        } catch (error) {
          if (!isMountedRef.current) return;
          if (!isFederatedProfile) {
            const status = await getConnectionStatus(safeMemberId).catch(() => null);
            if (!isMountedRef.current) return;
            if (status?.data.status === 'none') {
              setConnStatus('none');
              setConnId(null);
              return;
            }
          }
          showToast({ title: t('profile.connectionError'), description: describeApiError(error, '') || undefined, variant: 'danger' });
        } finally {
          finishConnectionAction();
        }
      },
    });
  }

  function handleCancelRequest() {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    confirm({
      title: t('connections.cancelConfirmTitle'),
      message: t('connections.cancelConfirmMessage'),
      confirmLabel: t('connections.cancel'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        if (!connId || !beginConnectionAction()) return;
        try {
          if (isFederatedProfile) {
            await removeFederationConnection(connId, 'pending');
          } else {
            await removeConnection(connId, 'pending');
          }
          if (isMountedRef.current) {
            setConnStatus('none');
            setConnId(null);
          }
        } catch (error) {
          if (!isMountedRef.current) return;

          const authoritative = isFederatedProfile && safeTenantId
            ? await getFederationConnectionStatus(safeMemberId, safeTenantId).then((response) => ({
                status: mapFederatedConnectionStatus(response.data),
                connectionId: response.data.connection_id,
              })).catch(() => null)
            : await getConnectionStatus(safeMemberId).then((response) => ({
                status: response.data.status,
                connectionId: response.data.connection_id,
              })).catch(() => null);

          if (!isMountedRef.current) return;
          if (authoritative?.status === 'none') {
            setConnStatus('none');
            setConnId(null);
            return;
          }
          if (authoritative && authoritative.status !== 'pending_sent') {
            setConnStatus(authoritative.status);
            setConnId(authoritative.connectionId);
          }
          showToast({ title: t('profile.connectionError'), description: describeApiError(error, '') || undefined, variant: 'danger' });
        } finally {
          finishConnectionAction();
        }
      },
    });
  }

  async function handleShare() {
    if (!member) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await Share.share({
        // Slug-prefixed so the link resolves to this community on the shared host.
        message: t('profile.shareMessage', {
          name: getMemberDisplayName(member),
          url: buildWebUrl(tenant?.slug, `/members/${member.id}`),
        }),
      });
    } catch {
      // Native share cancellation is not an error state.
    }
  }

  function handleBlock() {
    if (!safeMemberId || isOwnProfile || isFederatedProfile || isBlocking) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    confirm({
      title: t('profile.blockConfirmTitle', { name: member ? getMemberDisplayName(member) : '' }),
      message: t('profile.blockConfirmMessage'),
      confirmLabel: t('profile.block'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: async () => {
        setIsBlocking(true);
        try {
          await blockUser(safeMemberId);
          markListingsStale(); // their listings and events are hidden from now on
          markEventsStale();
          showToast({
            title: t('profile.blockSuccessTitle'),
            description: t('profile.blockSuccessMessage'),
            variant: 'success',
          });
          router.replace('/(modals)/members' as Href);
        } catch (err) {
          showToast({
            title: t('profile.blockFailed'),
            description: describeApiError(err, t('profile.blockFailed')),
            variant: 'danger',
          });
        } finally {
          setIsBlocking(false);
        }
      },
    });
  }

  if (isExternalFederatedProfile && rawMemberId) {
    return (
      <ExternalFederatedMemberState
        memberId={rawMemberId}
        tenantId={externalTenantIdFromMemberId(rawMemberId) ?? tenantIdParam ?? ''}
        // F-118: never the link's `?name=` — only what the app's directory read from the server.
        displayName={appResolvedMember(rawMemberId, externalTenantIdFromMemberId(rawMemberId) ?? tenantIdParam)?.name || t('profile.externalFederatedMember')}
        primary={primary}
        theme={theme}
        t={t}
      />
    );
  }

  if (safeMemberId <= 0) {
    return (
      <ScreenShell t={t} title={t('profileTitle')}>
        <CenteredState icon="alert-circle-outline" color={theme.error} text={t('profile.signInRequired')} />
      </ScreenShell>
    );
  }

  if (isLoading && !data) {
    return (
      <ScreenShell t={t} title={t('profileTitle')}>
        <View className="flex-1 items-center justify-center">
          <LoadingSpinner />
        </View>
      </ScreenShell>
    );
  }

  /*
    🔴 404 (profile hidden — unfinished onboarding, private, or gone) and 403 (blocked) are
    answers, not faults. They rendered as "Could not load member profile — Retry", and a
    retry can never succeed on a 4xx (audit 2026-09-07, B/F-06). Say what it is and offer
    the way back.
  */
  // One list of refusal statuses for the whole app — see lib/api/refusal.ts.
  if (!member && isRefusalStatus(errorStatus)) {
    return (
      <ScreenShell t={t} title={t('profileTitle')}>
        <CenteredState icon="person-circle-outline" color={theme.textMuted} text={t(errorStatus === 403 ? 'profile.notVisible' : 'profile.notAvailable')} testID="member-profile-unavailable">
          <HeroButton variant="secondary" onPress={() => router.back()}>
            <HeroButton.Label>{t('common:buttons.back')}</HeroButton.Label>
          </HeroButton>
        </CenteredState>
      </ScreenShell>
    );
  }

  if (!member) {
    return (
      <ScreenShell t={t} title={t('profileTitle')}>
        <CenteredState icon="warning-outline" color={theme.error} text={t('profile.loadError')}>
          <HeroButton variant="primary" onPress={() => void refresh()}>
            <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
          </HeroButton>
        </CenteredState>
      </ScreenShell>
    );
  }

  const bio = memberText(member.bio).trim();
  // The server fills an empty tagline with the start of the bio. Shown above that same bio, it would repeat it.
  const storedTagline = 'tagline' in member ? String(member.tagline || '') : '';
  const tagline = storedTagline && !String(member.bio ?? '').startsWith(storedTagline) ? memberText(storedTagline).trim() : '';
  const displayName = getMemberDisplayName(member) || t('federation:directory.members.memberFallback');
  /**
   * Endorsing is offered only where the server would accept it: not your own profile
   * (`SELF_ENDORSEMENT`) and not a member of another community (the service scopes the
   * lookup to the current tenant, so it would answer NOT_FOUND).
   */
  const canEndorse = !isOwnProfile && !isFederatedProfile;

  async function handleEndorse(skill: string) {
    if (endorsingSkill !== null) return;
    setEndorsingSkill(skill);
    try {
      await endorseSkill(safeMemberId, skill);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({
        title: t('profile.endorsedTitle'),
        description: t('profile.endorsedMessage', { skill, name: displayName }),
        variant: 'success',
      });
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      // The server distinguishes "you already endorsed this" (409) from everything else,
      // and that is exactly what the member needs to hear.
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('profile.endorseError')),
        variant: 'danger',
      });
    } finally {
      setEndorsingSkill(null);
    }
  }

  async function handleSendThanks() {
    if (sendingThanks) return;
    const message = thanksMessage.trim();
    if (!message) return;
    setSendingThanks(true);
    try {
      await sendAppreciation({ receiver_id: safeMemberId, message, is_public: thanksPublic });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setThanksMessage('');
      setThanksOpen(false);
      showToast({
        title: t('profile.thanksSentTitle'),
        description: t('profile.thanksSentMessage', { name: displayName }),
        variant: 'success',
      });
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      // The server rate-limits this and refuses with its own code, so the member is told
      // which refusal it was rather than a fixed sentence.
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('profile.thanksError')),
        variant: 'danger',
      });
    } finally {
      setSendingThanks(false);
    }
  }
  const communityName = member.timebank?.name ?? member.tenant_name;
  const totalGiven = member.total_hours_given ?? member.time_balance ?? 0;
  const totalReceived = member.total_hours_received ?? 0;
  const totalExchanged = totalGiven + totalReceived;
  const activeListings = member.stats?.listings_count ?? member.listings?.length ?? 0;
  const groupsCount = member.groups_count ?? 0;
  const eventsAttended = member.events_attended ?? 0;

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={isOwnProfile ? t('profile.myProfile') : isFederatedProfile ? t('federation:directory.members.title') : t('profileTitle')}
        backLabel={t('common:buttons.back')}
        fallbackHref={(isFederatedProfile ? '/(modals)/federation-members' : '/(modals)/members') as Href}
        rightAction={
          isOwnProfile
            ? { accessibilityLabel: t('profile.editProfile'), icon: 'create-outline', onPress: openEditProfile }
            : { accessibilityLabel: t('share'), icon: 'share-outline', onPress: handleShare }
        }
      />
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.bg }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1, paddingBottom: Math.max(96 + bottomInset, footerHeight + 16) }}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => void refresh()} tintColor={primary} colors={[primary]} />}
      >
        <View className="px-4">
          {/* A failed refresh never takes away a profile already on screen. */}
          <RefreshFailedNotice error={error ? t('profile.loadError') : null} onRetry={() => void refresh()} isRetrying={isLoading} />
          <HeroCard variant="default" className="overflow-hidden">
            <View className="h-1 w-full" style={{ backgroundColor: primary }} />
            <HeroCard.Body className="items-center gap-4 px-5 py-6">
              <Avatar uri={member.avatar_url ?? member.avatar ?? null} alt={'avatar_alt' in member ? String(member.avatar_alt || '') : undefined} name={displayName} size={96} />
              {isFederatedProfile ? (
                <Chip size="sm" variant="soft" color="accent">
                  <Ionicons name="globe-outline" size={12} color={primary} />
                  <Chip.Label>{t('profile.federatedMember')}</Chip.Label>
                </Chip>
              ) : null}
              <View className="items-center gap-2">
                <View className="flex-row flex-wrap items-center justify-center gap-2">
                  <Text className="text-center text-2xl font-bold leading-8" style={{ color: theme.text }}>
                    {displayName}
                  </Text>
                </View>
                {tagline ? (
                  <Text className="text-center text-sm font-medium leading-5" style={{ color: theme.text }}>
                    {tagline}
                  </Text>
                ) : null}
                <VerificationBadgeRow userId={member.id} showUnverified disabled={isFederatedProfile} />

                <View className="flex-row flex-wrap justify-center gap-2">
                  {member.rating != null ? (
                    <Chip size="sm" variant="soft" color="warning">
                      <Ionicons name="star" size={12} color={theme.warning} />
                      <Chip.Label>{formatDecimal(member.rating, 1, 1)}</Chip.Label>
                    </Chip>
                  ) : null}
                  {member.location ? (
                    <Chip size="sm" variant="soft" color="default">
                      <Ionicons name="location-outline" size={12} color={theme.textMuted} />
                      <Chip.Label>{member.location}</Chip.Label>
                    </Chip>
                  ) : null}
                  {communityName ? (
                    <Chip size="sm" variant="soft" color="accent">
                      <Ionicons name="business-outline" size={12} color={primary} />
                      <Chip.Label>{communityName}</Chip.Label>
                    </Chip>
                  ) : null}
                </View>
              </View>

              {bio ? (
                <Text className="text-center text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {bio}
                </Text>
              ) : (
                <Text className="text-center text-sm italic leading-5" style={{ color: theme.textSecondary }}>
                  {isOwnProfile ? t('profile.noBioOwn') : t('profile.noBio')}
                </Text>
              )}
              {/* Skills translate with the bio, one per line (AWID report, Oct 2026). */}
              <ContentTranslation
                contentType="profile_bio"
                contentId={member.id}
                disabled={isFederatedProfile}
                fields={{ body: bio, tagline: storedTagline }}
                companionFields={{ skills: (member.skills ?? []).filter(Boolean).join('\n') }}
              />
            </HeroCard.Body>
          </HeroCard>

          {isOwnProfile ? (
            <HeroCard variant="secondary" className="mt-3">
              <HeroCard.Body className="gap-3 px-4 py-4">
                <SectionTitle icon="person-circle-outline" title={t('profile.myProfile')} primary={primary} theme={theme} />
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {t('profile.ownProfileHint')}
                </Text>
                <View className="flex-row gap-2">
                  <HeroButton className="flex-1" variant="primary" onPress={openEditProfile}>
                    <AccentIcon name="create-outline" size={18} />
                    <HeroButton.Label>{t('profile.editProfile')}</HeroButton.Label>
                  </HeroButton>
                  <HeroButton className="flex-1" variant="secondary" onPress={handleShare}>
                    <Ionicons name="share-outline" size={18} color={primary} />
                    <HeroButton.Label>{t('share')}</HeroButton.Label>
                  </HeroButton>
                </View>
              </HeroCard.Body>
            </HeroCard>
          ) : null}

          {isFederatedProfile ? (
            <HeroCard variant="secondary" className="mt-3">
              <HeroCard.Body className="gap-3 px-4 py-4">
                <SectionTitle icon="globe-outline" title={t('profile.federatedProfile')} primary={primary} theme={theme} />
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {t('profile.federatedProfileHint', { community: communityName ?? t('federation:directory.unknownCommunity') })}
                </Text>
                <View className="flex-row flex-wrap gap-2">
                  {member.service_reach ? (
                    <Chip size="sm" variant="soft" color="accent">
                      <Ionicons name={reachIcon(member.service_reach)} size={12} color={primary} />
                      <Chip.Label>{t(`federation:directory.members.reach.${member.service_reach}`)}</Chip.Label>
                    </Chip>
                  ) : null}
                  {member.messaging_enabled ? (
                    <Chip size="sm" variant="soft" color="success">
                      <Ionicons name="chatbubble-outline" size={12} color={theme.success} />
                      <Chip.Label>{t('profile.federatedMessaging')}</Chip.Label>
                    </Chip>
                  ) : null}
                  {member.transactions_enabled ? (
                    <Chip size="sm" variant="soft" color="warning">
                      <Ionicons name="swap-horizontal-outline" size={12} color={theme.warning} />
                      <Chip.Label>{t('profile.federatedExchanges')}</Chip.Label>
                    </Chip>
                  ) : null}
                </View>
              </HeroCard.Body>
            </HeroCard>
          ) : null}

          {showFederationTransfer && isFederatedProfile && member.transactions_enabled ? (
            <FederatedTransferCard
              member={member}
              displayName={displayName}
              primary={primary}
              theme={theme}
              t={t}
              onCancel={() => setShowFederationTransfer(false)}
              onComplete={() => {
                setShowFederationTransfer(false);
                refresh();
              }}
            />
          ) : null}

          {/*
            On your OWN profile each number opens the records behind it, as on the website:
            hours -> Wallet, listings -> My Listings, groups -> My Groups, events -> My Events.
            Someone else's profile (and every federated one) keeps them as plain numbers.
            Each destination respects the community's switches, so a card never leads to
            "Not available here".
          */}
          <View className="mt-3 gap-3">
            <View className="flex-row gap-3">
              <StatCard testID="profile-stat-hours-given" value={formatDecimal(totalGiven)} label={t('profile.hoursGiven')} icon="arrow-up-outline" primary={primary} theme={theme} t={t} link={statLinks.wallet} />
              <StatCard testID="profile-stat-hours-received" value={formatDecimal(totalReceived)} label={t('profile.hoursReceived')} icon="arrow-down-outline" primary={primary} theme={theme} t={t} link={statLinks.wallet} />
              <StatCard testID="profile-stat-total-hours" value={formatDecimal(totalExchanged)} label={t('profile.totalHours')} icon="swap-horizontal-outline" primary={primary} theme={theme} t={t} link={statLinks.wallet} />
            </View>
            <View className="flex-row gap-3">
              <StatCard testID="profile-stat-listings" value={activeListings} label={t('profile.activeListings')} icon="list-outline" primary={primary} theme={theme} t={t} link={statLinks.listings} />
              <StatCard testID="profile-stat-groups" value={groupsCount} label={t('profile.groups')} icon="people-outline" primary={primary} theme={theme} t={t} link={statLinks.groups} />
              <StatCard testID="profile-stat-events" value={eventsAttended} label={t('profile.events')} icon="calendar-outline" primary={primary} theme={theme} t={t} link={statLinks.events} />
            </View>
          </View>

          {!isOwnProfile && !connLoading && connStatus !== 'none' ? (
            <ConnectionActions
              t={t}
              primary={primary}
              theme={theme}
              status={connStatus}
              isLoading={connActionLoading}
              onConnect={handleConnect}
              onAccept={handleAccept}
              onDecline={handleDecline}
              onCancelRequest={handleCancelRequest}
              onDisconnect={handleDisconnect}
            />
          ) : null}

          <HeroCard variant="secondary" className="mt-3">
            <HeroCard.Body className="gap-3 px-4 py-4">
              <SectionTitle icon="sparkles-outline" title={t('profile.skills')} primary={primary} theme={theme} />
              {(member.skills?.length ?? 0) > 0 ? (
                <>
                  {/*
                    🔴 A member could not endorse anyone from the app — at all.

                    `endorseSkill` existed in the client with zero callers, these chips were
                    inert grey text, and there was no other route to it anywhere, so
                    endorsements could only ever arrive from the website. Found by the
                    2026-09-07 audit (F/F-3). Not offered on your own profile (the server
                    refuses self-endorsement) or on a member from another community.
                  */}
                  <View className="flex-row flex-wrap gap-2">
                    {(member.skills ?? []).map((skill) => (
                      canEndorse ? (
                        <NativePressable
                          key={skill}
                          accessibilityRole="button"
                          accessibilityLabel={t('profile.endorseLabel', { skill, name: displayName })}
                          disabled={endorsingSkill !== null}
                          testID={`profile-endorse-${skill}`}
                          onPress={() => handleEndorse(skill)}
                        >
                          <Chip size="sm" variant="soft" color="accent">
                            <Ionicons name="add-circle-outline" size={12} color={primary} />
                            <Chip.Label>{skill}</Chip.Label>
                          </Chip>
                        </NativePressable>
                      ) : (
                        <Chip key={skill} size="sm" variant="soft" color="accent">
                          <Chip.Label>{skill}</Chip.Label>
                        </Chip>
                      )
                    ))}
                  </View>
                  {canEndorse ? (
                    <Text className="text-xs" style={{ color: theme.textSecondary }}>
                      {t('profile.endorseHint')}
                    </Text>
                  ) : null}
                </>
              ) : (
                <Text className="text-sm italic" style={{ color: theme.textSecondary }}>{t('profile.noSkills')}</Text>
              )}
            </HeroCard.Body>
          </HeroCard>

          <TrustSummaryCard memberId={member.id} isFederatedProfile={isFederatedProfile} primary={primary} theme={theme} t={t} />

          <AchievementsAccordion
            achievements={member.achievements}
            isOwnProfile={isOwnProfile}
            isFederatedProfile={isFederatedProfile}
            primary={primary}
            theme={theme}
            t={t}
          />

          <ListingsSection
            listings={member.listings ?? []}
            isFederatedProfile={isFederatedProfile}
            primary={primary}
            theme={theme}
            t={t}
          />

          <ReviewsSection reviews={member.reviews ?? []} rating={member.rating} primary={primary} theme={theme} t={t} />

          {!isFederatedProfile ? (
            <ProfileExtrasCard member={member} displayName={displayName} isOwnProfile={isOwnProfile} primary={primary} theme={theme} t={t} />
          ) : null}

          {!isOwnProfile && !isFederatedProfile ? (
            <HeroCard variant="secondary" className="mt-3">
              <HeroCard.Body className="gap-3 px-4 py-4">
                <SectionTitle icon="shield-checkmark-outline" title={t('profile.safety')} primary={primary} theme={theme} />
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {t('profile.safetyHint')}
                </Text>
                <HeroButton variant="danger" isDisabled={isBlocking} onPress={handleBlock}>
                  {isBlocking ? <Spinner size="sm" /> : <Ionicons name="ban-outline" size={18} color="#ffffff" />}
                  <HeroButton.Label>{t('profile.block')}</HeroButton.Label>
                </HeroButton>
                {/* Reports go to this community's coordinators; never offered on your own or a federated profile. */}
                <HeroButton
                  variant="secondary"
                  onPress={() => setReportVisible(true)}
                  testID="member-profile-report"
                  accessibilityLabel={t('common:memberReport.reportMemberA11y', { name: displayName })}
                >
                  <Ionicons name="flag-outline" size={18} color={theme.text} />
                  <HeroButton.Label>{t('common:memberReport.reportMember')}</HeroButton.Label>
                </HeroButton>
              </HeroCard.Body>
            </HeroCard>
          ) : null}

          <HeroCard variant="secondary" className="mt-3">
            <HeroCard.Body className="gap-3 px-4 py-4">
              <SectionTitle icon="information-circle-outline" title={t('profile.about')} primary={primary} theme={theme} />
              {member.joined_at ? (
                <InfoRow icon="calendar-outline" label={t('profile.memberSince', { date: formatDate(member.joined_at) })} theme={theme} />
              ) : null}
              {member.last_active_at ? (
                <InfoRow icon="pulse-outline" label={t('profile.lastActive', { date: formatDate(member.last_active_at) })} theme={theme} />
              ) : null}
              {member.location ? <InfoRow icon="location-outline" label={member.location} theme={theme} /> : null}
            </HeroCard.Body>
          </HeroCard>
        </View>
      </ScrollView>

      {/*
        🔴 Absolutely positioned, so the SafeAreaView's bottom padding does not reach it —
        and on Android modal screens that padding is 0 anyway. Owner's screenshot,
        2026-09-05: Connect / Send credits / Send Message sat under the 3-button nav bar.
      */}
      <Surface
        testID="member-profile-footer"
        onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
        variant="default"
        className="absolute bottom-0 left-0 right-0 border-t border-border px-3 pt-3"
        style={{ paddingBottom: Math.max(12, bottomInset + 12) }}
      >
        {/* Two per row: four actions in one row truncated to "Send c…" / "Say th…" at normal text size. */}
        <View className="flex-row flex-wrap items-center gap-2">
          {isOwnProfile ? (
            <HeroButton
              className="min-w-0 flex-1"
              variant="primary"
              style={{ minHeight: 48, paddingHorizontal: 8, flexBasis: '47%' }}
              accessibilityLabel={t('profile.editProfile')}
              onPress={openEditProfile}
            >
              <AccentIcon name="create-outline" size={16} />
              <HeroButton.Label numberOfLines={2} style={{ fontSize: 13, lineHeight: 16 }}>{t('profile.editProfile')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {!isOwnProfile && connStatusFailed ? (
            <HeroButton className="min-w-0 flex-1" variant="secondary" style={{ minHeight: 48, paddingHorizontal: 8, flexBasis: '47%' }} isDisabled={connLoading} accessibilityLabel={t('profile.connectionStatusUnavailable')} onPress={() => void loadConnectionStatus()}>
              <Ionicons name="refresh-outline" size={16} color={primary} />
              <HeroButton.Label numberOfLines={2} style={{ fontSize: 13, lineHeight: 16 }}>{t('profile.connectionStatusUnavailable')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {!isOwnProfile && !connStatusFailed && connStatus === 'none' ? (
            <HeroButton className="min-w-0 flex-1" variant="secondary" style={{ minHeight: 48, paddingHorizontal: 8, flexBasis: '47%' }} isDisabled={connActionLoading} accessibilityLabel={t('profile.connect')} onPress={() => void handleConnect()}>
              {connActionLoading ? <Spinner size="sm" /> : <Ionicons name="person-add-outline" size={16} color={primary} />}
              <HeroButton.Label numberOfLines={2} style={{ fontSize: 13, lineHeight: 16 }}>{t('profile.connect')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {isFederatedProfile && member.transactions_enabled ? (
            <HeroButton
              className="min-w-0 flex-1"
              variant="secondary"
              style={{ minHeight: 48, paddingHorizontal: 8, flexBasis: '47%' }}
              accessibilityLabel={t('profile.sendCredits')}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setShowFederationTransfer((current) => !current);
              }}
            >
              <Ionicons name="wallet-outline" size={16} color={primary} />
              <HeroButton.Label numberOfLines={2} style={{ fontSize: 13, lineHeight: 16 }}>{t('profile.sendCredits')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {sameTenantCanSendCredits ? (
            <HeroButton
              className="min-w-0 flex-1"
              variant="secondary"
              style={{ minHeight: 48, paddingHorizontal: 8, flexBasis: '47%' }}
              accessibilityLabel={t('profile.sendCredits')}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                router.push({
                  pathname: '/(modals)/wallet',
                  params: { to: String(member.id), name: displayName },
                } as unknown as Href);
              }}
            >
              <Ionicons name="wallet-outline" size={16} color={primary} />
              <HeroButton.Label numberOfLines={2} style={{ fontSize: 13, lineHeight: 16 }}>{t('profile.sendCredits')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {!isOwnProfile ? (
            <HeroButton
              className="min-w-0 flex-1"
              variant="primary"
              style={{ minHeight: 48, paddingHorizontal: 8, flexBasis: '47%' }}
              accessibilityLabel={t('profile.sendMessage')}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                if (isFederatedProfile) {
                  router.push({
                    pathname: '/(modals)/federation-messages',
                    params: { compose: 'true', to_user: String(member.id), to_tenant: String(member.timebank?.id ?? member.tenant_id ?? '') },
                  } as unknown as Href);
                  return;
                }
                router.push({ pathname: '/(modals)/thread', params: { recipientId: String(member.id), name: displayName } });
              }}
            >
              <AccentIcon name="chatbubble-outline" size={16} />
              <HeroButton.Label numberOfLines={2} style={{ fontSize: 13, lineHeight: 16 }}>{t('profile.sendMessage')}</HeroButton.Label>
            </HeroButton>
          ) : null}
          {/*
            🔴 The appreciations wall was read-only. A member could read other people's
            thank-you notes and react with a heart, and there was no way anywhere in the
            app to WRITE one, though `POST /v2/appreciations` has been live all along.
            Found by the 2026-09-07 audit (F/F-4). This is the entry point.
          */}
          {canEndorse ? (
            <HeroButton
              className="min-w-0 flex-1"
              variant="secondary"
              style={{ minHeight: 48, paddingHorizontal: 8, flexBasis: '47%' }}
              accessibilityLabel={t('profile.sayThanks')}
              testID="profile-say-thanks"
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                setThanksOpen(true);
              }}
            >
              <Ionicons name="heart-outline" size={16} color={primary} />
              <HeroButton.Label numberOfLines={2} style={{ fontSize: 13, lineHeight: 16 }}>{t('profile.sayThanks')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </View>
      </Surface>

      <BottomSheet visible={thanksOpen} onClose={() => setThanksOpen(false)} scrollable>
        <View className="gap-3 p-4" testID="profile-thanks-sheet">
          <Text className="text-lg font-bold" style={{ color: theme.text }}>
            {t('profile.thanksTitle', { name: displayName })}
          </Text>
          <Text className="text-sm" style={{ color: theme.textSecondary }}>
            {thanksPublic ? t('profile.thanksPublicHint') : t('profile.thanksPrivateHint')}
          </Text>
          <TextArea
            value={thanksMessage}
            onChangeText={setThanksMessage}
            placeholder={t('profile.thanksPlaceholder')}
            numberOfLines={4}
            editable={!sendingThanks}
            containerClassName="mb-0"
            testID="profile-thanks-input"
          />
          <HeroButton
            size="sm"
            variant={thanksPublic ? 'primary' : 'secondary'}
            isDisabled={sendingThanks}
            onPress={() => setThanksPublic((value) => !value)}
            testID="profile-thanks-visibility"
          >
            <Ionicons
              name={thanksPublic ? 'earth-outline' : 'lock-closed-outline'}
              size={16}
              color={thanksPublic ? theme.onPrimary : primary}
            />
            <HeroButton.Label>{thanksPublic ? t('profile.thanksPublic') : t('profile.thanksPrivate')}</HeroButton.Label>
          </HeroButton>
          <HeroButton
            isDisabled={sendingThanks || thanksMessage.trim().length === 0}
            onPress={() => void handleSendThanks()}
            testID="profile-thanks-send"
          >
            <HeroButton.Label>
              {sendingThanks ? t('profile.thanksSending') : t('profile.thanksSend')}
            </HeroButton.Label>
          </HeroButton>
        </View>
      </BottomSheet>
      <ReportMemberSheet
        visible={reportVisible}
        target={!isOwnProfile && !isFederatedProfile && safeMemberId ? { type: 'member', id: safeMemberId } : null}
        subjectName={displayName}
        onClose={() => setReportVisible(false)}
      />
      {confirmDialog}
    </SafeAreaView>
  );
}

function ExternalFederatedMemberState({
  memberId,
  tenantId,
  displayName,
  primary,
  theme,
  t,
}: {
  memberId: string;
  tenantId: string;
  displayName: string;
  primary: string;
  theme: Theme;
  t: TFunction;
}) {
  const canMessage = tenantId.trim().length > 0;
  const {
    data: reviewsResponse,
    isLoading: reviewsLoading,
    refresh: refreshReviews,
  } = useApi(
    () => getFederationMemberReviews(memberId, tenantId),
    [memberId, tenantId],
    { enabled: memberId.trim().length > 0 },
  );
  const reviews = useMemo(
    () => Array.isArray(reviewsResponse?.data) ? reviewsResponse.data : [],
    [reviewsResponse],
  );
  const averageRating = useMemo(() => {
    if (reviews.length === 0) return null;
    const total = reviews.reduce((sum, review) => sum + Number(review.rating || 0), 0);
    return total > 0 ? total / reviews.length : null;
  }, [reviews]);

  function openMessage() {
    if (!canMessage) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    router.push({
      pathname: '/(modals)/federation-messages',
      params: {
        compose: 'true',
        to_user: memberId,
        to_tenant: tenantId,
      },
    } as unknown as Href);
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={t('profile.externalFederatedMember')} backLabel={t('common:buttons.back')} fallbackHref={'/(modals)/federation-members' as Href} />
      <ScrollView
        style={{ flex: 1, backgroundColor: theme.bg }}
        refreshControl={<RefreshControl refreshing={reviewsLoading} onRefresh={() => void refreshReviews()} tintColor={primary} colors={[primary]} />}
        contentContainerStyle={{ flexGrow: 1, padding: 16, paddingBottom: 40 }}
      >
        <HeroCard variant="default" className="overflow-hidden">
          <View className="h-1 w-full" style={{ backgroundColor: primary }} />
          <HeroCard.Body className="items-center gap-4 px-5 py-6">
            <View className="size-16 items-center justify-center rounded-3xl" style={{ backgroundColor: `${primary}22` }}>
              <Ionicons name="globe-outline" size={30} color={primary} />
            </View>
            <View className="items-center gap-2">
              <Text className="text-center text-xl font-bold" style={{ color: theme.text }}>
                {displayName}
              </Text>
              <Chip size="sm" variant="soft" color="accent">
                <Ionicons name="git-network-outline" size={12} color={primary} />
                <Chip.Label>{t('profile.externalFederatedMember')}</Chip.Label>
              </Chip>
              <Text className="text-center text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t('profile.externalFederatedMemberDescription')}
              </Text>
            </View>
            <View className="w-full gap-3">
              <HeroButton variant="primary" isDisabled={!canMessage} onPress={openMessage}>
                <AccentIcon name="chatbubble-ellipses-outline" size={18} />
                <HeroButton.Label>{t('profile.sendMessage')}</HeroButton.Label>
              </HeroButton>
              <HeroButton variant="secondary" onPress={() => router.replace('/(modals)/federation-members' as Href)}>
                <Ionicons name="arrow-back-outline" size={18} color={primary} />
                <HeroButton.Label>{t('profile.backToFederatedMembers')}</HeroButton.Label>
              </HeroButton>
            </View>
          </HeroCard.Body>
        </HeroCard>

        <Surface variant="secondary" className="mt-3 gap-3 rounded-panel px-4 py-4">
          <SectionTitle icon="shield-checkmark-outline" title={t('profile.trustStatus')} primary={primary} theme={theme} />
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
            {t('profile.externalFederatedTrustHint')}
          </Text>
          {reviewsLoading ? (
            <Surface variant="secondary" className="items-center rounded-panel-inner px-3 py-4">
              <Spinner size="sm" />
            </Surface>
          ) : (
            <ReviewsSection reviews={reviews} rating={averageRating} primary={primary} theme={theme} t={t} />
          )}
        </Surface>
      </ScrollView>
    </SafeAreaView>
  );
}

function FederatedTransferCard({
  member,
  displayName,
  primary,
  theme,
  t,
  onCancel,
  onComplete,
}: {
  member: MemberProfile;
  displayName: string;
  primary: string;
  theme: Theme;
  t: TFunction;
  onCancel: () => void;
  onComplete: () => void;
}) {
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [operationUnresolved, setOperationUnresolved] = useState(false);
  const submittingRef = useRef(false);
  const tenantId = member.timebank?.id ?? member.tenant_id;

  /*
    🔴 Up to 100 hours left the member's wallet on ONE tap.

    This is a CROSS-COMMUNITY transfer and it is not reversible from the app. Every
    comparable movement of credits — the personal wallet transfer, the group exchange, the
    organisation wallet deposit, a paid course enrolment — has been behind a confirmation
    since 2026-09-06/07; this one was missed. Found by the 2026-09-07 audit (G/F-4).
  */
  function submit() {
    const parsedAmount = parseDecimalInput(amount) ?? Number.NaN;
    if (!Number.isInteger(parsedAmount) || parsedAmount < 1 || parsedAmount > 100) {
      showToast({ title: t('profile.transferValidationTitle'), description: t('profile.transferAmountRequired'), variant: 'warning' });
      return;
    }
    if (!description.trim()) {
      showToast({ title: t('profile.transferValidationTitle'), description: t('profile.transferDescriptionRequired'), variant: 'warning' });
      return;
    }
    if (!tenantId) {
      showToast({ title: t('profile.transferFailedTitle'), description: t('profile.transferFailedMessage'), variant: 'danger' });
      return;
    }

    confirm({
      title: t('profile.transferConfirmTitle'),
      message: t('profile.transferConfirmMessage', {
        amount: formatDecimal(parsedAmount, 1),
        name: displayName,
        community: member.timebank?.name ?? member.tenant_name ?? '',
      }),
      confirmLabel: t('profile.sendCredits'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'primary',
      confirmTestID: 'federation-confirm-transfer',
      onConfirm: () => runTransfer(parsedAmount, tenantId),
    });
  }

  async function runTransfer(parsedAmount: number, receiverTenantId: number | string) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    setOperationUnresolved(false);
    try {
      const transferDescription = description.trim();
      const operation = await reserveWalletOperation('federation', JSON.stringify([Number(member.id), Number(receiverTenantId), parsedAmount, transferDescription]));
      await sendFederationTransaction({
        idempotency_key: operation.key,
        receiver_id: member.id,
        receiver_tenant_id: receiverTenantId,
        amount: parsedAmount,
        description: transferDescription,
      });
      await completeWalletOperation(operation);
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('profile.transferSuccessTitle'), description: t('profile.transferSuccessMessage', { amount: parsedAmount, name: displayName }), variant: 'success' });
      setAmount('');
      setDescription('');
      onComplete();
    } catch (err) {
      setOperationUnresolved(isUnresolvedWalletOperationError(err));
      showToast({ title: t('profile.transferFailedTitle'), description: describeApiError(err, t('profile.transferFailedMessage')), variant: 'danger' });
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <HeroCard variant="secondary" className="mt-3 overflow-hidden">
      <View className="h-1" style={{ backgroundColor: theme.warning }} />
      <HeroCard.Body className="gap-4 px-4 py-4">
        <View className="flex-row items-start justify-between gap-3">
          <View className="min-w-0 flex-1">
            <SectionTitle icon="wallet-outline" title={t('profile.sendCreditsTo', { name: displayName })} primary={primary} theme={theme} />
            <Text className="mt-2 text-sm leading-5" style={{ color: theme.textSecondary }}>
              {t('profile.transferSummary', { amount: amount || '0', name: displayName })}
            </Text>
          </View>
          <HeroButton size="sm" variant="secondary" isIconOnly onPress={onCancel} accessibilityLabel={t('profile.cancelTransfer')}>
            <Ionicons name="close-outline" size={18} color={primary} />
          </HeroButton>
        </View>

        <View className="gap-2">
          <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>{t('profile.amountHours')}</Text>
          <Input
            className="min-h-12 text-sm"
            style={{ color: theme.text }}
            placeholder={t('profile.amountPlaceholder')}
            placeholderTextColor={theme.textMuted}
            value={amount}
            onChangeText={(value) => { setAmount(value); setOperationUnresolved(false); }}
            editable={!isSubmitting}
            keyboardType="number-pad"
            accessibilityLabel={t('profile.amountHours')}
          />
        </View>

        <View className="gap-2">
          <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>{t('profile.transferDescription')}</Text>
          <Input
            className="min-h-20 text-sm"
            style={{ color: theme.text, textAlignVertical: 'top' }}
            placeholder={t('profile.transferDescriptionPlaceholder')}
            placeholderTextColor={theme.textMuted}
            value={description}
            onChangeText={(value) => { setDescription(value); setOperationUnresolved(false); }}
            editable={!isSubmitting}
            multiline
            accessibilityLabel={t('profile.transferDescription')}
          />
        </View>

        {operationUnresolved ? (
          <WalletReconciliationNotice onReview={() => router.push('/(modals)/wallet')} />
        ) : null}

        <HeroButton variant="primary" isDisabled={isSubmitting || operationUnresolved} onPress={submit} testID="federation-send-credits">
          {isSubmitting ? <Spinner size="sm" /> : <AccentIcon name="send-outline" size={16} />}
          <HeroButton.Label>{t('profile.sendCredits')}</HeroButton.Label>
        </HeroButton>
        {confirmDialog}
      </HeroCard.Body>
    </HeroCard>
  );
}

function externalTenantIdFromMemberId(memberId?: number | string | null): string | null {
  const raw = String(memberId ?? '');
  if (!raw.startsWith('ext-')) return null;
  const parts = raw.split('-', 3);
  return parts[1] ? `ext-${parts[1]}` : null;
}

async function loadMemberProfileData(
  memberId: number,
  tenantId: number | null,
  isFederatedProfile: boolean,
): Promise<{ data: MemberProfile }> {
  if (isFederatedProfile) {
    const [profileRes, reviewsRes] = await Promise.all([
      getFederationMember(memberId, tenantId ?? undefined) as Promise<{ data: MemberProfile }>,
      getFederationMemberReviews(memberId, tenantId ?? undefined).catch(() => ({ data: [] as MemberReview[] })),
    ]);

    return {
      data: {
        ...profileRes.data,
        rating: profileRes.data.rating ?? profileRes.data.reputation_score ?? null,
        reviews: reviewsRes.data ?? [],
      },
    };
  }

  const [profileRes, listingsRes, reviewsRes, achievementsRes, badgesRes] = await Promise.all([
    getMember(memberId) as Promise<{ data: MemberProfile }>,
    getMemberListings(memberId, 6).catch(() => ({ data: [] as Exchange[] })),
    getMemberReviews(memberId, 6).catch(() => ({ data: [] as MemberReview[] })),
    getGamificationProfile(memberId).catch(() => ({ data: null as GamificationProfile | null })),
    getBadges(memberId).catch(() => ({ data: [] as MemberBadge[] })),
  ]);

  return {
    data: {
      ...profileRes.data,
      listings: listingsRes.data ?? [],
      reviews: reviewsRes.data ?? [],
      achievements: {
        profile: achievementsRes.data,
        badges: badgesRes.data ?? [],
      },
    },
  };
}

function openEditProfile() {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  router.push('/(modals)/edit-profile');
}

function normalizeMember(member: MemberProfile | undefined): MemberProfile | undefined {
  if (!member) return undefined;
  const name = getMemberDisplayName(member);
  return {
    ...member,
    name,
    avatar_url: member.avatar_url ?? member.avatar ?? null,
    skills: Array.isArray(member.skills) ? member.skills.filter(Boolean) : [],
  };
}

function getMemberDisplayName(member: MemberProfile): string {
  return (
    member.name?.trim() ||
    `${member.first_name ?? ''} ${member.last_name ?? ''}`.trim() ||
    ''
  );
}

function mapFederatedConnectionStatus(status: FederatedConnectionStatus): ConnectionStatusType {
  if (status.status === 'accepted') return 'connected';
  if (status.status === 'pending') {
    return status.direction === 'incoming' ? 'pending_received' : 'pending_sent';
  }
  return 'none';
}

function reachIcon(reach: string): IoniconName {
  if (reach === 'remote_ok') return 'wifi-outline';
  if (reach === 'travel_ok') return 'car-outline';
  return 'home-outline';
}

function ScreenShell({ t, title, children }: { t: TFunction; title: string; children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={title} backLabel={t('common:buttons.back')} fallbackHref="/(modals)/members" />
      <View className="flex-1 px-4" style={{ flex: 1 }}>
      {children}
      </View>
    </SafeAreaView>
  );
}

function CenteredState({ icon, color, text, children, testID }: { icon: IoniconName; color: string; text: string; children?: React.ReactNode; testID?: string }) {
  return (
    <HeroCard variant="secondary" className="my-8" testID={testID}>
      <HeroCard.Body className="items-center gap-4">
        <Ionicons name={icon} size={34} color={color} />
        <Text className="text-center text-sm font-medium text-muted-foreground">{text}</Text>
        {children}
      </HeroCard.Body>
    </HeroCard>
  );
}

function SectionTitle({ icon, title, primary, theme }: { icon: IoniconName; title: string; primary: string; theme: Theme }) {
  return (
    <View className="flex-row items-center gap-2">
      <Ionicons name={icon} size={18} color={primary} />
      <Text className="text-base font-semibold" style={{ color: theme.text }}>{title}</Text>
    </View>
  );
}

/** Where a stat card on the member's own profile leads, and what a screen reader says it does. */
interface StatLink {
  open: () => void;
  hintKey: string;
}

interface StatLinks {
  wallet?: StatLink;
  listings?: StatLink;
  groups?: StatLink;
  events?: StatLink;
}

/**
 * The stat-card destinations for the signed-in member's own profile, or none at all.
 *
 * Wallet, My Listings and My Groups open over the profile like every other screen it links
 * to. Events is a tab, so it is reached the way the app reaches every tab from a link
 * (`lib/utils/navigateToLink.ts`): replace, carrying `scope=mine` so it opens on My Events.
 */
function ownProfileStatLinks({
  isOwnProfile,
  wallet,
  listings,
  groups,
  events,
}: {
  isOwnProfile: boolean;
  wallet: boolean;
  listings: boolean;
  groups: boolean;
  events: boolean;
}): StatLinks {
  if (!isOwnProfile) return {};
  const links: StatLinks = {};
  if (wallet) links.wallet = { open: () => router.push('/(modals)/wallet'), hintKey: 'profile.statOpensWallet' };
  if (listings) links.listings = { open: () => router.push('/(modals)/my-listings' as Href), hintKey: 'profile.statOpensListings' };
  if (groups) {
    links.groups = {
      open: () => router.push({ pathname: '/(modals)/groups', params: { scope: 'joined' } } as unknown as Href),
      hintKey: 'profile.statOpensGroups',
    };
  }
  if (events) {
    links.events = {
      open: () => router.replace({ pathname: '/(tabs)/events', params: { scope: 'mine' } } as unknown as Href),
      hintKey: 'profile.statOpensEvents',
    };
  }
  return links;
}

function StatCard({
  value,
  label,
  icon,
  primary,
  theme,
  t,
  link,
  testID,
}: {
  value: number | string;
  label: string;
  icon: IoniconName;
  primary: string;
  theme: Theme;
  t: TFunction;
  link?: StatLink;
  testID?: string;
}) {
  const readable = useReadableColour();
  const card = (
    <HeroCard variant="secondary" className="flex-1">
      <HeroCard.Body className="items-center gap-1 px-2 py-3">
        <Ionicons name={icon} size={16} color={primary} />
        <Text className="text-xl font-bold" style={{ color: readable(primary) }}>{value}</Text>
        <View className="flex-row items-center justify-center gap-0.5">
          <Text className="text-center text-[11px] leading-4" style={{ color: theme.textSecondary }} numberOfLines={2}>{label}</Text>
          {/* A phone has no hover, so a card that opens something shows the arrow list rows use. */}
          {link ? <Ionicons name="chevron-forward" size={11} color={theme.textSecondary} /> : null}
        </View>
      </HeroCard.Body>
    </HeroCard>
  );

  if (!link) return card;

  return (
    <NativePressable
      className="flex-1"
      contentClassName="flex-1"
      onPress={link.open}
      accessibilityRole="button"
      accessibilityLabel={t('profile.statA11y', { label, value })}
      accessibilityHint={t(link.hintKey)}
      testID={testID}
    >
      {card}
    </NativePressable>
  );
}

function ConnectionActions({
  t,
  primary,
  theme,
  status,
  isLoading,
  onConnect,
  onAccept,
  onDecline,
  onCancelRequest,
  onDisconnect,
}: {
  t: TFunction;
  primary: string;
  theme: Theme;
  status: ConnectionStatusType;
  isLoading: boolean;
  onConnect: () => Promise<void>;
  onAccept: () => Promise<void>;
  onDecline: () => Promise<void>;
  onCancelRequest: () => void;
  onDisconnect: () => void;
}) {
  if (status === 'none') {
    return (
      <HeroCard variant="secondary" className="mt-3">
        <HeroCard.Body className="gap-3 px-4 py-4">
          <SectionTitle icon="person-add-outline" title={t('profile.connect')} primary={primary} theme={theme} />
          <HeroButton variant="secondary" isDisabled={isLoading} onPress={() => void onConnect()}>
            {isLoading ? <Spinner size="sm" /> : <Ionicons name="person-add-outline" size={18} color={primary} />}
            <HeroButton.Label>{t('profile.connect')}</HeroButton.Label>
          </HeroButton>
        </HeroCard.Body>
      </HeroCard>
    );
  }

  if (status === 'pending_sent') {
    return (
      <HeroCard variant="secondary" className="mt-3">
        <HeroCard.Body className="gap-3 px-4 py-4">
          <SectionTitle icon="time-outline" title={t('profile.pendingSent')} primary={primary} theme={theme} />
          <HeroButton variant="secondary" isDisabled={isLoading} onPress={onCancelRequest}>
            <Ionicons name="close-circle-outline" size={18} color={theme.error} />
            <HeroButton.Label>{t('connections.cancel')}</HeroButton.Label>
          </HeroButton>
        </HeroCard.Body>
      </HeroCard>
    );
  }

  if (status === 'pending_received') {
    return (
      <HeroCard variant="secondary" className="mt-3">
        <HeroCard.Body className="gap-3 px-4 py-4">
          <SectionTitle icon="person-add-outline" title={t('profile.pendingReceived')} primary={primary} theme={theme} />
          <View className="flex-row gap-2">
            <HeroButton className="flex-1" variant="primary" isDisabled={isLoading} onPress={() => void onAccept()}>
              <HeroButton.Label>{t('profile.accept')}</HeroButton.Label>
            </HeroButton>
            <HeroButton className="flex-1" variant="secondary" isDisabled={isLoading} onPress={() => void onDecline()}>
              <HeroButton.Label>{t('profile.decline')}</HeroButton.Label>
            </HeroButton>
          </View>
        </HeroCard.Body>
      </HeroCard>
    );
  }

  return (
    <Surface variant="secondary" className="mt-3 flex-row items-center justify-between gap-3 rounded-panel-inner px-4 py-3">
      <View className="flex-row items-center gap-2">
        <Ionicons name="checkmark-circle" size={18} color={theme.success} />
        <Text className="text-sm font-semibold" style={{ color: theme.success }}>{t('profile.connected')}</Text>
      </View>
      <HeroButton size="sm" variant="ghost" isDisabled={isLoading} onPress={onDisconnect}>
        <HeroButton.Label>{t('profile.disconnect')}</HeroButton.Label>
      </HeroButton>
    </Surface>
  );
}

const BADGE_ICON_MAP: Record<string, IoniconName> = {
  achievement: 'trophy-outline',
  achievements: 'trophy-outline',
  badge: 'ribbon-outline',
  badges: 'ribbon-outline',
  calendar: 'calendar-outline',
  community: 'people-outline',
  event: 'calendar-outline',
  events: 'calendar-outline',
  exchange: 'swap-horizontal-outline',
  exchanges: 'swap-horizontal-outline',
  fire: 'flame-outline',
  first_exchange: 'swap-horizontal-outline',
  gift: 'gift-outline',
  heart: 'heart-outline',
  level: 'flash-outline',
  listing: 'list-outline',
  medal: 'medal-outline',
  message: 'chatbubble-ellipses-outline',
  offer: 'gift-outline',
  profile: 'person-circle-outline',
  request: 'hand-left-outline',
  review: 'star-outline',
  ribbon: 'ribbon-outline',
  shield: 'shield-checkmark-outline',
  star: 'star-outline',
  streak: 'flame-outline',
  time: 'time-outline',
  trophy: 'trophy-outline',
  volunteer: 'heart-outline',
  wallet: 'wallet-outline',
  xp: 'sparkles-outline',
};

function AchievementsAccordion({
  achievements,
  isOwnProfile,
  isFederatedProfile,
  primary,
  theme,
  t,
}: {
  achievements?: MemberAchievements;
  isOwnProfile: boolean;
  isFederatedProfile: boolean;
  primary: string;
  theme: Theme;
  t: TFunction;
}) {
  if (isFederatedProfile || (!achievements?.profile && (achievements?.badges.length ?? 0) === 0)) {
    return null;
  }

  const safeAchievements = achievements ?? { profile: null, badges: [] };
  const profile = safeAchievements.profile;
  const badges = safeAchievements.badges ?? [];
  const showcasedBadges = profile?.showcased_badges ?? [];
  const visibleBadges = (showcasedBadges.length > 0 ? showcasedBadges : badges).slice(0, 6) as MemberBadge[];
  const earnedCount = profile?.badges_count ?? badges.length;
  const level = profile?.level ?? 1;
  const xp = profile?.xp ?? 0;
  const nextLevelXp = profile?.next_level_xp ?? profile?.level_progress?.xp_for_next_level ?? xp;
  const remainingXp = Math.max(0, nextLevelXp - xp);

  return (
    <Accordion
      selectionMode="single"
      variant="surface"
      hideSeparator
      className="mt-3 overflow-hidden rounded-panel"
    >
      <Accordion.Item value="achievements">
        <Accordion.Trigger className="px-4 py-4">
          <View className="min-w-0 flex-1 flex-row items-center gap-3">
            <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withColorAlpha(primary, 0.14) }}>
              <Ionicons name="trophy-outline" size={20} color={primary} />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                {t('profile.achievements')}
              </Text>
              <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
                {t('profile.achievementsSummary', { level, count: earnedCount })}
              </Text>
            </View>
            <Chip size="sm" variant="soft" color="warning">
              <Ionicons name="flash-outline" size={12} color={theme.warning} />
              <Chip.Label>{t('profile.level', { level })}</Chip.Label>
            </Chip>
          </View>
          <Accordion.Indicator iconProps={{ color: theme.textSecondary }} />
        </Accordion.Trigger>
        <Accordion.Content className="px-4 pb-4">
          <View className="gap-3">
            <View className="flex-row gap-3">
              <MiniMetric icon="sparkles-outline" label={t('profile.xp')} value={String(xp)} primary={primary} theme={theme} />
              <MiniMetric icon="ribbon-outline" label={t('profile.badges')} value={String(earnedCount)} primary={primary} theme={theme} />
              <MiniMetric icon="trending-up-outline" label={t('profile.nextLevel')} value={String(remainingXp)} primary={primary} theme={theme} />
            </View>

            {visibleBadges.length > 0 ? (
              <View className="flex-row flex-wrap gap-2">
                {visibleBadges.map((badge) => (
                  <BadgePill key={getBadgeKey(badge)} badge={badge} primary={primary} theme={theme} />
                ))}
              </View>
            ) : (
              <Text className="text-sm italic" style={{ color: theme.textSecondary }}>
                {t('profile.noBadges')}
              </Text>
            )}

            {isOwnProfile ? (
              <HeroButton
                variant="secondary"
                onPress={() => router.push('/(modals)/gamification')}
                accessibilityLabel={t('profile.viewAllAchievements')}
              >
                <Ionicons name="trophy-outline" size={18} color={primary} />
                <HeroButton.Label>{t('profile.viewAllAchievements')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </View>
        </Accordion.Content>
      </Accordion.Item>
    </Accordion>
  );
}

function MiniMetric({
  icon,
  label,
  value,
  primary,
  theme,
}: {
  icon: IoniconName;
  label: string;
  value: string;
  primary: string;
  theme: Theme;
}) {
  return (
    <Surface variant="secondary" className="flex-1 rounded-panel-inner px-2 py-3">
      <View className="items-center gap-1">
        <Ionicons name={icon} size={16} color={primary} />
        <Text className="text-base font-bold" style={{ color: theme.text }} numberOfLines={1}>
          {value}
        </Text>
        <Text className="text-center text-[11px]" style={{ color: theme.textSecondary }} numberOfLines={1}>
          {label}
        </Text>
      </View>
    </Surface>
  );
}

function BadgePill({ badge, primary, theme }: { badge: MemberBadge; primary: string; theme: Theme }) {
  return (
    <Surface variant="secondary" className="min-w-[47%] flex-1 rounded-panel-inner px-3 py-3">
      <View className="flex-row items-center gap-2">
        <View className="size-9 items-center justify-center rounded-xl" style={{ backgroundColor: withColorAlpha(primary, 0.13) }}>
          <Ionicons name={normalizeBadgeIcon(badge.icon ?? badge.badge_key)} size={18} color={primary} />
        </View>
        <View className="min-w-0 flex-1">
          <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>
            {badge.name}
          </Text>
          {badge.description ? (
            <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={1}>
              {badge.description}
            </Text>
          ) : null}
        </View>
      </View>
    </Surface>
  );
}

function getBadgeKey(badge: MemberBadge) {
  return String(badge.id ?? badge.badge_key ?? badge.name);
}

function normalizeBadgeIcon(icon: string | null | undefined): IoniconName {
  const raw = (icon ?? '').trim();
  const key = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const glyphMap = (Ionicons as unknown as { glyphMap?: Record<string, number> }).glyphMap;

  if (key && BADGE_ICON_MAP[key]) {
    return BADGE_ICON_MAP[key];
  }

  const candidates = [
    raw,
    raw ? `${raw}-outline` : '',
    key.replace(/_/g, '-'),
    key ? `${key.replace(/_/g, '-')}-outline` : '',
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (glyphMap?.[candidate]) {
      return candidate as IoniconName;
    }
  }

  const firstToken = key.split('_')[0];
  return BADGE_ICON_MAP[firstToken] ?? 'ribbon-outline';
}

function withColorAlpha(hex: string, alpha: number): string {
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6) return hex;
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function TrustSummaryCard({
  memberId,
  isFederatedProfile,
  primary,
  theme,
  t,
}: {
  memberId: number | string;
  isFederatedProfile: boolean;
  primary: string;
  theme: Theme;
  t: TFunction;
}) {
  return (
    <HeroCard variant="secondary" className="mt-3">
      <HeroCard.Body className="gap-3 px-4 py-4">
        <SectionTitle icon="shield-checkmark-outline" title={t('profile.trustStatus')} primary={primary} theme={theme} />
        <VerificationBadgeRow userId={memberId} showUnverified disabled={isFederatedProfile} />
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
          {isFederatedProfile ? t('profile.federatedTrustHint') : t('profile.trustStatusHint')}
        </Text>
      </HeroCard.Body>
    </HeroCard>
  );
}

function ListingsSection({
  listings,
  isFederatedProfile,
  primary,
  theme,
  t,
}: {
  listings: NonNullable<MemberProfile['listings']>;
  isFederatedProfile: boolean;
  primary: string;
  theme: Theme;
  t: TFunction;
}) {
  return (
    <HeroCard variant="secondary" className="mt-3">
      <HeroCard.Body className="gap-3 px-4 py-4">
        <SectionTitle
          icon="list-outline"
          title={isFederatedProfile ? t('profile.sharedListings') : t('profile.memberListings')}
          primary={primary}
          theme={theme}
        />
        {listings.length > 0 ? (
          listings.map((listing) => {
            const isOffer = listing.type === 'offer';
            return (
              <NativePressable
                key={String(listing.id)}
                className="w-full"
                accessibilityLabel={t('profile.viewListing', { title: listing.title })}
                disabled={isFederatedProfile}
                onPress={
                  isFederatedProfile
                    ? undefined
                    : () => router.push({ pathname: '/(modals)/exchange-detail', params: { id: String(listing.id) } })
                }
              >
                {/* HeroButton collapsed raw children to content width — the rows
                    rendered as bare chip-coloured slivers with no text. */}
                <Surface variant="secondary" className="w-full rounded-panel-inner px-3 py-3">
                <View className="flex-row items-start justify-between gap-3">
                  <View className="min-w-0 flex-1 gap-1">
                    <View className="flex-row flex-wrap items-center gap-2">
                      {listing.type ? (
                        <Chip size="sm" variant="soft" color={isOffer ? 'success' : 'warning'}>
                          <Chip.Label>{isOffer ? t('profile.offer') : t('profile.request')}</Chip.Label>
                        </Chip>
                      ) : null}
                      {listing.category_name ? (
                        <Text className="min-w-0 flex-1 text-xs" numberOfLines={1} style={{ color: theme.textSecondary }}>
                          {listing.category_name}
                        </Text>
                      ) : null}
                    </View>
                    <Text className="text-sm font-semibold" numberOfLines={2} style={{ color: theme.text }}>
                      {listing.title}
                    </Text>
                    {listing.description ? (
                      <Text className="text-xs leading-4" numberOfLines={2} style={{ color: theme.textSecondary }}>
                        {stripHtml(listing.description)}
                      </Text>
                    ) : null}
                    {listing.hours_estimate != null || listing.estimated_hours != null ? (
                      <View className="mt-1 flex-row items-center gap-1">
                        <Ionicons name="time-outline" size={13} color={theme.textMuted} />
                        <Text className="text-xs" style={{ color: theme.textSecondary }}>
                          {t('profile.hoursEstimate', { hours: listing.hours_estimate ?? listing.estimated_hours })}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {!isFederatedProfile ? <Ionicons name="chevron-forward" size={18} color={primary} /> : null}
                </View>
                </Surface>
              </NativePressable>
            );
          })
        ) : (
          <Text className="text-sm italic" style={{ color: theme.textSecondary }}>
            {t('profile.noListings')}
          </Text>
        )}
      </HeroCard.Body>
    </HeroCard>
  );
}

function ReviewsSection({
  reviews,
  rating,
  primary,
  theme,
  t,
}: {
  reviews: MemberReview[];
  rating?: number | null;
  primary: string;
  theme: Theme;
  t: TFunction;
}) {
  return (
    <HeroCard variant="secondary" className="mt-3">
      <HeroCard.Body className="gap-3 px-4 py-4">
        <SectionTitle icon="star-outline" title={t('profile.reviews')} primary={primary} theme={theme} />
        {reviews.length > 0 ? (
          <>
            {typeof rating === 'number' && rating > 0 ? (
              <Surface variant="secondary" className="rounded-panel-inner px-3 py-3">
                <View className="flex-row items-center gap-3">
                  <Text className="text-3xl font-bold" style={{ color: theme.text }}>
                    {formatDecimal(rating, 1, 1)}
                  </Text>
                  <View>
                    <View className="flex-row gap-0.5">
                      {[1, 2, 3, 4, 5].map((star) => (
                        <Ionicons key={star} name={star <= Math.round(rating) ? 'star' : 'star-outline'} size={14} color={theme.warning} />
                      ))}
                    </View>
                    <Text className="text-xs" style={{ color: theme.textSecondary }}>
                      {t('profile.reviewCount', { count: reviews.length })}
                    </Text>
                  </View>
                </View>
              </Surface>
            ) : null}
            {reviews.map((review) => (
              <Surface key={review.id} variant="secondary" className="rounded-panel-inner px-3 py-3">
                <View className="flex-row items-start gap-3">
                  <Avatar
                    uri={review.reviewer?.avatar_url ?? review.reviewer?.avatar ?? null}
                    name={getReviewerName(review, t)}
                    size={36}
                  />
                  <View className="min-w-0 flex-1 gap-1">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="min-w-0 flex-1 text-sm font-semibold" numberOfLines={1} style={{ color: theme.text }}>
                        {getReviewerName(review, t)}
                      </Text>
                      <View className="flex-row gap-0.5">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <Ionicons key={star} name={star <= Math.round(review.rating) ? 'star' : 'star-outline'} size={12} color={theme.warning} />
                        ))}
                      </View>
                    </View>
                    {review.comment ? (
                      <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>
                        {stripHtml(review.comment)}
                      </Text>
                    ) : null}
                    {review.listing_title ? (
                      <Text className="text-xs" numberOfLines={1} style={{ color: theme.textMuted }}>
                        {review.listing_title}
                      </Text>
                    ) : null}
                    {review.partner?.name || review.verified ? (
                      <View className="flex-row flex-wrap gap-2">
                        {review.partner?.name ? (
                          <Chip size="sm" variant="soft" color="accent">
                            <Ionicons name="globe-outline" size={12} color={primary} />
                            <Chip.Label>{t('federation:reviews.fromPartner', { partner: review.partner.name })}</Chip.Label>
                          </Chip>
                        ) : null}
                        {review.verified ? (
                          <Chip size="sm" variant="soft" color="success">
                            <Ionicons name="shield-checkmark-outline" size={12} color={theme.success} />
                            <Chip.Label>{t('federation:reviews.verified')}</Chip.Label>
                          </Chip>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                </View>
              </Surface>
            ))}
          </>
        ) : (
          <Text className="text-sm italic" style={{ color: theme.textSecondary }}>
            {t('profile.noReviews')}
          </Text>
        )}
      </HeroCard.Body>
    </HeroCard>
  );
}

/**
 * Compact two-row card linking to the member's appreciation wall and saved
 * collections. Replaces two full-width CTA cards that read as disconnected
 * "weird graphics" under the achievements accordion.
 */
function ProfileExtrasCard({
  member,
  displayName,
  isOwnProfile,
  primary,
  theme,
  t,
}: {
  member: MemberProfile;
  displayName: string;
  isOwnProfile: boolean;
  primary: string;
  theme: Theme;
  t: (key: string, opts?: Record<string, unknown>) => string;
}) {
  const rows: {
    key: string;
    icon: IoniconName;
    title: string;
    hint: string;
    accessibilityLabel: string;
    onPress: () => void;
  }[] = [
    {
      key: 'appreciations',
      icon: 'chatbubble-ellipses-outline',
      title: t('profile.appreciations'),
      hint: t('profile.appreciationsHint', { name: displayName }),
      accessibilityLabel: t('profile.viewAppreciationsFor', { name: displayName }),
      onPress: () => router.push({ pathname: '/(modals)/appreciations', params: { userId: String(member.id), name: displayName } } as unknown as Href),
    },
    {
      key: 'collections',
      icon: 'folder-open-outline',
      title: t('profile.collections'),
      hint: isOwnProfile ? t('profile.collectionsOwnHint') : t('profile.collectionsPublicHint', { name: displayName }),
      accessibilityLabel: isOwnProfile ? t('profile.viewMyCollections') : t('profile.viewCollectionsFor', { name: displayName }),
      onPress: () =>
        router.push({
          pathname: '/(modals)/profile-collections',
          params: isOwnProfile ? {} : { userId: String(member.id), name: displayName, scope: 'public' },
        } as unknown as Href),
    },
  ];

  return (
    <HeroCard variant="secondary" className="mt-3 overflow-hidden p-0">
      <HeroCard.Body className="p-0">
        {rows.map((row, index) => (
          <Fragment key={row.key}>
            {index > 0 ? <View className="h-px" style={{ backgroundColor: theme.borderSubtle }} /> : null}
            <NativePressable
              onPress={row.onPress}
              accessibilityLabel={row.accessibilityLabel}
              feedback="highlight"
              className="w-full"
            >
              <View className="flex-row items-center gap-3 px-4 py-3.5">
                <View className="size-10 items-center justify-center rounded-2xl" style={{ backgroundColor: withColorAlpha(primary, 0.12) }}>
                  <Ionicons name={row.icon} size={19} color={primary} />
                </View>
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                    {row.title}
                  </Text>
                  <Text className="text-xs leading-4" style={{ color: theme.textSecondary }} numberOfLines={2}>
                    {row.hint}
                  </Text>
                </View>
                <Ionicons name="chevron-forward-outline" size={17} color={theme.textMuted} />
              </View>
            </NativePressable>
          </Fragment>
        ))}
      </HeroCard.Body>
    </HeroCard>
  );
}

function getReviewerName(review: MemberReview, t: TFunction): string {
  return (
    review.reviewer?.name?.trim() ||
    `${review.reviewer?.first_name ?? ''} ${review.reviewer?.last_name ?? ''}`.trim() ||
    t('profile.anonymousReviewer')
  );
}

function InfoRow({ icon, label, theme }: { icon: IoniconName; label: string; theme: Theme }) {
  return (
    <View className="flex-row items-center gap-2">
      <Ionicons name={icon} size={16} color={theme.textMuted} />
      <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }}>{label}</Text>
    </View>
  );
}

function stripHtml(value: string | null | undefined): string {
  if (!value) return '';
  return decodeHtmlEntities(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function formatDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString(dateLocale(), {
      year: 'numeric',
      month: 'long',
    });
  } catch {
    return iso;
  }
}

function MemberProfileRoute() {
  const params = useLocalSearchParams<{ id?: string; tenant_id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <MemberProfileScreen key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${params.tenant_id ?? 'local'}:${params.id ?? 'self'}`} />;
}

export default withRouteGate(MemberProfileRoute, 'member-profile');
