// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useMemo, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';

import AccentIcon from '@/components/ui/AccentIcon';
import AppTopBar from '@/components/ui/AppTopBar';
import EmptyState from '@/components/ui/EmptyState';
import { Ionicons } from '@/components/ui/Icon';
import { Button } from '@/components/ui/NativeButton';
import { EventSection } from '@/components/events/EventSection';
import ProfileReviews from '@/components/profile/ProfileReviews';
import type { MemberReview } from '@/lib/api/members';
import { getFederationMemberReviews } from '@/lib/api/federation';
import { isRefusalStatus } from '@/lib/api/refusal';
import { hasBlockedUser } from '@/lib/api/settings';
import { appResolvedMember } from '@/lib/federation/appResolvedMembers';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { externalTenantId, type ProfilePart } from '@/lib/profile/memberProfile';
import { withAlpha } from '@/lib/utils/color';

/** The bar and background every state of this page shares. */
export function ProfileShell({ title, fallback, children }: { title: string; fallback: Href; children: React.ReactNode }) {
  const { t } = useTranslation('common');
  const theme = useTheme();
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={title} backLabel={t('common:buttons.back')} fallbackHref={fallback} />
      {children}
    </SafeAreaView>
  );
}

/** The server knows this member and will not show them until the reader has joined federation. */
const OPT_IN_CODES = new Set(['FEDERATION_NOT_ENABLED', 'SENDER_NOT_OPTED_IN']);

/**
 * A profile the server will not show. That is an answer, not a fault, so there is no "Try
 * again" — and the way on is offered where there is one.
 */
export function ProfileUnavailable({ memberId, status, code, fallback }: {
  /** The member's number where a block of your own could be the reason, otherwise null. */
  memberId: number | null;
  status: number | null;
  code: string | null;
  fallback: Href;
}) {
  const { t } = useTranslation(['members', 'federation', 'common']);
  const [blockedByMe, setBlockedByMe] = useState(false);

  useEffect(() => {
    if (!memberId) return undefined;
    let cancelled = false;
    // Only ever your own block. The server never says it is the other way round.
    hasBlockedUser(memberId).then((blocked) => { if (!cancelled) setBlockedByMe(blocked); }, () => {});
    return () => { cancelled = true; };
  }, [memberId]);

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace(fallback);
  };

  if (blockedByMe) {
    return (
      <EmptyState testID="member-profile-unavailable" icon="ban-outline" title={t('profile.youBlocked')} actionLabel={t('profile.manageBlocked')} onAction={() => router.push('/(modals)/settings-blocked-users')} />
    );
  }
  if (code && OPT_IN_CODES.has(code)) {
    return (
      <EmptyState
        testID="member-profile-unavailable" icon="globe-outline" title={t('federation:directory.optIn.title')} subtitle={t('federation:directory.optIn.description')}
        actionLabel={t('federation:directory.optIn.action')} onAction={() => router.push('/(modals)/federation-onboarding')}
      />
    );
  }
  const text = code === 'PROFILE_PRIVATE' ? t('profile.notShared')
    : code === 'PROFILE_INCOMPLETE' ? t('profile.notAvailable')
      : status === 403 ? t('profile.notVisible') : t('profile.notFound');
  return <EmptyState testID="member-profile-unavailable" icon="person-circle-outline" title={text} actionLabel={t('common:buttons.back')} onAction={back} />;
}

const NO_REVIEWS: MemberReview[] = [];

/** A member on another platform: only what the partner shares, which is reviews at most. */
export function ExternalMemberProfile({ memberId, tenantIdParam }: { memberId: string; tenantIdParam: string | undefined }) {
  const { t } = useTranslation('members');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const tenantId = externalTenantId(memberId) ?? tenantIdParam?.trim() ?? '';
  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getFederationMemberReviews(memberId, tenantId),
    [memberId, tenantId],
  );
  const reviews = useMemo<ProfilePart<MemberReview>>(() => ({
    items: Array.isArray(data?.data) ? data.data as MemberReview[] : NO_REVIEWS,
    cursor: null,
    hasMore: false,
    failed: !data && Boolean(error) && !isRefusalStatus(errorStatus),
  }), [data, error, errorStatus]);
  const rating = reviews.items.length > 0
    ? { average: reviews.items.reduce((sum, review) => sum + Number(review.rating || 0), 0) / reviews.items.length, count: reviews.items.length }
    : null;
  // F-118: never the link's `?name=` — only what the app's directory read from the server.
  const name = appResolvedMember(memberId, tenantId)?.name || t('profile.externalFederatedMember');

  return (
    <ProfileShell title={t('profileTitle')} fallback={'/(modals)/federation-members'}>
      <ScrollView
        style={{ flex: 1 }}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={() => void refresh()} tintColor={primary} colors={[primary]} />}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 40, gap: 12 }}
      >
        <EventSection testID="member-profile-external">
          <View className="items-center gap-3">
            <View className="size-16 items-center justify-center rounded-3xl" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
              <Ionicons name="globe-outline" size={30} color={primary} />
            </View>
            <Text accessibilityRole="header" className="text-center text-2xl font-bold leading-8" style={{ color: theme.text }}>{name}</Text>
            <Text className="text-center text-base leading-6" style={{ color: theme.textSecondary }}>{t('profile.externalFederatedMemberDescription')}</Text>
          </View>
          <Button
            variant="primary"
            isDisabled={!tenantId}
            onPress={() => router.push({ pathname: '/(modals)/federation-messages', params: { compose: 'true', to_user: memberId, to_tenant: tenantId } } as unknown as Href)}
            testID="member-profile-message"
          >
            <AccentIcon name="chatbubble-outline" size={18} />
            <Button.Label>{t('profile.sendMessage')}</Button.Label>
          </Button>
        </EventSection>
        <ProfileReviews memberId={0} reviews={reviews} rating={rating} federated onRetry={() => void refresh()} isRetrying={isLoading} />
      </ScrollView>
    </ProfileShell>
  );
}
