// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ContentTranslation from '@/components/ContentTranslation';
import { useCallback, useEffect, useRef } from 'react';
import {
  RefreshControl,
  ScrollView,
  Share,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';

import { getOrganisation, getOrganisationOpportunities } from '@/lib/api/organisations';
import type { VolunteeringResponse, VolunteerOpportunity } from '@/lib/api/volunteering';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatDecimal } from '@/lib/utils/decimal';
import { toPlainText } from '@/lib/utils/plainText';
import { buildWebUrl } from '@/lib/utils/webUrl';
import { normalizeWebsiteUrl, openExternalUrl } from '@/lib/utils/openExternalUrl';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import NativePressable from '@/components/ui/NativePressable';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { withRouteGate } from '@/components/withRouteGate';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { useAuth } from '@/lib/hooks/useAuth';

/** A date with no time. Read as the day it names, so it does not slip a day west of Greenwich. */
function formatDay(value: string | null | undefined): string | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  if (!parts) return null;
  const day = new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3]));
  return new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }).format(day);
}

function extractOpportunities(response: VolunteeringResponse) {
  return { items: response.data, cursor: response.meta.cursor, hasMore: response.meta.has_more };
}

function ActionPill({ label, icon, onPress, primary, fullWidth }: {
  label: string;
  icon: React.ComponentProps<typeof Ionicons>['name'];
  onPress: () => void;
  primary: string;
  fullWidth: boolean;
}) {
  const theme = useTheme();
  return (
    <HeroButton
      accessibilityLabel={label}
      onPress={onPress}
      className={`min-h-10 flex-row items-center justify-center gap-2 rounded-full px-4 ${fullWidth ? 'w-full' : ''}`}
      size="sm"
      variant="secondary"
      style={{ backgroundColor: withAlpha(primary, 0.12), borderWidth: 1, borderColor: withAlpha(primary, 0.22) }}
    >
      <Ionicons name={icon} size={16} color={primary} />
      <HeroButton.Label className="text-sm font-semibold" style={{ color: theme.text }}>{label}</HeroButton.Label>
    </HeroButton>
  );
}

function OrganisationDetailContent({ safeId }: { safeId: number }) {
  const { t } = useTranslation(['organisations', 'common', 'members', 'volunteering']);
  const { tenant } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const isLargeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const mounted = useRef(true);
  const sharing = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getOrganisation(safeId),
    [safeId],
    { enabled: safeId > 0, clearOnRefusal: true },
  );

  const organisation = data?.data ?? null;

  const opportunityCursor = useRef<string | null>(null);
  const fetchOpportunities = useCallback((cursor: string | null) => {
    opportunityCursor.current = cursor;
    return getOrganisationOpportunities(safeId, cursor);
  }, [safeId]);
  const opportunities = usePaginatedApi<VolunteerOpportunity, VolunteeringResponse>(
    fetchOpportunities, extractOpportunities, [safeId], { enabled: safeId > 0, clearOnRefusal: true },
  );

  // Someone may come back having applied, and the row must say so. The first load is the hook's
  // own. This starts again from the first 50, which is more than one organisation offers.
  const refreshOpportunities = useRef(opportunities.refresh);
  refreshOpportunities.current = opportunities.refresh;
  const hasFocusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (hasFocusedOnce.current) refreshOpportunities.current();
      hasFocusedOnce.current = true;
    }, []),
  );

  function refreshAll() {
    refresh();
    opportunities.refresh();
  }

  if (safeId === 0) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detailTitle')} backLabel={t('common:back')} fallbackHref="/(modals)/organisations" />
        <EmptyState
          icon="business-outline"
          title={t('detail.invalidId')}
          subtitle={t('detail.invalidIdHint')}
          actionLabel={t('detail.browseOrganisations')}
          onAction={() => router.replace('/(modals)/organisations')}
        />
      </SafeAreaView>
    );
  }

  // `&& !organisation`: a pull-to-refresh used to swap the whole screen for a spinner (S4-07).
  if (isLoading && !organisation) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detailTitle')} backLabel={t('common:back')} fallbackHref="/(modals)/organisations" />
        <View className="flex-1 items-center justify-center" style={{ flex: 1 }}>
          <LoadingSpinner />
        </View>
      </SafeAreaView>
    );
  }

  /* 🔴 …and a refusal must not get one. An organisation that is private, or was removed,
     answers 403/404, and a Retry there can never succeed. */
  if (!organisation && isRefusalStatus(errorStatus)) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detailTitle')} backLabel={t('common:back')} fallbackHref="/(modals)/organisations" />
        <EmptyState
          icon="lock-closed-outline"
          title={t('common:errors.notAvailableTitle')}
          subtitle={t('common:errors.notAvailableHint')}
          testID="organisation-detail-refused"
        />
      </SafeAreaView>
    );
  }

  // 🔴 A network failure used to read as "not found" (S4-06). It gets a retry instead.
  if (!organisation && error) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detailTitle')} backLabel={t('common:back')} fallbackHref="/(modals)/organisations" />
        <View className="flex-1 justify-center" style={{ flex: 1 }}>
          <ErrorState subtitle={error} onRetry={refresh} isRetrying={isLoading} testID="organisation-detail-error" />
        </View>
      </SafeAreaView>
    );
  }

  if (!organisation) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detailTitle')} backLabel={t('common:back')} fallbackHref="/(modals)/organisations" />
        <EmptyState
          icon="business-outline"
          title={t('detail.notFound')}
          subtitle={t('detail.notFoundHint')}
          actionLabel={t('detail.browseOrganisations')}
          onAction={() => router.replace('/(modals)/organisations')}
        />
      </SafeAreaView>
    );
  }

  async function handleShare() {
    if (!mounted.current || !organisation || sharing.current) return;
    sharing.current = true;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await Share.share({
        message: `${organisation.name} - ${buildWebUrl(tenant?.slug, `/organisations/${organisation.id}`)}`,
      });
    } catch {
      if (mounted.current) showToast({ title: t('common:errors.generic'), variant: 'danger' });
    } finally {
      sharing.current = false;
    }
  }

  async function handleOpenWebsite() {
    if (!mounted.current || !organisation?.website) return;
    const url = normalizeWebsiteUrl(organisation.website);
    if (await openExternalUrl(url) === 'opened') return;
    if (!mounted.current) return;
    showToast({
      title: t('detail.websiteFailedTitle'),
      description: t('detail.websiteFailedMessage', { url }),
      variant: 'danger',
    });
  }

  async function handleEmail() {
    const address = organisation?.contact_email?.trim();
    if (!mounted.current || !address) return;
    // Encoded, so an address holding a "?" cannot add its own recipients or text.
    const url = `mailto:${encodeURIComponent(address).replace('%40', '@')}`;
    if (await openExternalUrl(url, { allowSchemes: ['mailto:'] }) === 'opened' || !mounted.current) return;
    showToast({ title: t('common:errors.linkOpenFailed'), variant: 'danger' });
  }

  const description = toPlainText(organisation.description);
  const email = organisation.contact_email?.trim();
  const volunteerCount = organisation.volunteer_count ?? 0;
  const opportunityCount = organisation.opportunity_count ?? 0;
  const totalHours = organisation.total_hours ?? 0;
  const reviewCount = organisation.review_count ?? 0;
  const rating = organisation.average_rating ? formatDecimal(organisation.average_rating, 1, 1) : null;
  const reviews = rating && reviewCount > 0 ? t('members:profile.reviewCount', { count: reviewCount }) : null;

  return (
    <ModalErrorBoundary>
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar
          title={t('detailTitle')}
          backLabel={t('common:back')}
          fallbackHref="/(modals)/organisations"
          rightAction={{
            accessibilityLabel: t('detail.share'),
            icon: 'share-outline',
            onPress: handleShare,
          }}
        />
        <ScrollView
          style={{ flex: 1, backgroundColor: theme.bg }}
          contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: 110 }}
          refreshControl={
            <RefreshControl refreshing={isLoading} onRefresh={refreshAll} tintColor={primary} colors={[primary]} />
          }
        >
          <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} />
          <HeroCard className="mb-4 overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: withAlpha(primary, 0.16) }}>
            <View className="h-1" style={{ backgroundColor: primary }} />
            <HeroCard.Body className="gap-4 p-4">
              <View
                testID="organisation-detail-identity"
                className={isLargeText ? 'gap-3' : 'flex-row items-center gap-4'}
              >
                {/* Decorative: the name is read out beside it. */}
                <Avatar uri={organisation.logo_url ?? null} name={organisation.name} size={64} decorative />
                <View className={isLargeText ? 'gap-1' : 'min-w-0 flex-1 gap-1'}>
                  <Text accessibilityRole="header" className="text-2xl font-bold leading-8" style={{ color: theme.text }} numberOfLines={isLargeText ? undefined : 3}>
                    {organisation.name}
                  </Text>
                  {rating ? (
                    <View
                      accessible
                      accessibilityLabel={[t('members:memberCard.rating', { rating }), reviews].filter(Boolean).join('. ')}
                      className="flex-row items-center gap-1"
                    >
                      <Ionicons name="star" size={14} color={theme.warning} />
                      <Text className="text-sm font-semibold" style={{ color: theme.textSecondary }}>
                        {[rating, reviews].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>

              {organisation.website || email ? (
                <View className="gap-2">
                  <View testID="organisation-detail-actions" className={isLargeText ? 'gap-2' : 'flex-row flex-wrap gap-2'}>
                    {organisation.website ? (
                      <ActionPill label={t('website')} icon="globe-outline" primary={primary} fullWidth={isLargeText} onPress={() => void handleOpenWebsite()} />
                    ) : null}
                    {email ? (
                      <ActionPill label={t('detail.email')} icon="mail-outline" primary={primary} fullWidth={isLargeText} onPress={() => void handleEmail()} />
                    ) : null}
                  </View>
                  {/* Written out too: a phone with no mail app can still copy it. */}
                  {email ? (
                    <Text selectable className="text-sm leading-5" style={{ color: theme.textSecondary }}>{email}</Text>
                  ) : null}
                </View>
              ) : null}

              {volunteerCount > 0 || opportunityCount > 0 || totalHours > 0 ? (
                <View testID="organisation-detail-stats" className={`gap-2 ${isLargeText ? '' : 'flex-row'}`}>
                  <StatTile value={formatDecimal(opportunityCount)} label={t('stats.opportunities')} spoken={t('opportunities', { count: opportunityCount })} theme={theme} largeText={isLargeText} />
                  <StatTile value={formatDecimal(volunteerCount)} label={t('stats.volunteers')} spoken={t('volunteers', { count: volunteerCount })} theme={theme} largeText={isLargeText} />
                  <StatTile value={formatDecimal(totalHours)} label={t('stats.hours')} spoken={t('hoursLogged', { hours: formatDecimal(totalHours) })} theme={theme} largeText={isLargeText} />
                </View>
              ) : null}
            </HeroCard.Body>
          </HeroCard>

          <HeroCard className="mb-4 overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: withAlpha(primary, 0.1) }}>
            <HeroCard.Body className="gap-3 p-4">
              <SectionTitle icon="document-text-outline" label={t('detail.about')} primary={primary} theme={theme} />
              <Text className="text-sm leading-6" style={{ color: description ? theme.text : theme.textSecondary }}>
                {description || t('noDescription')}
              </Text>
              <ContentTranslation contentType="organisation" contentId={organisation.id} fields={{ name: organisation.name, body: organisation.description }} />
            </HeroCard.Body>
          </HeroCard>

          {isRefusalStatus(opportunities.errorStatus) ? null : (
            <HeroCard className="mb-4 overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: withAlpha(primary, 0.1) }}>
              <HeroCard.Body className="gap-3 p-4">
                <SectionTitle icon="heart-outline" label={t('stats.opportunities')} primary={primary} theme={theme} />
                {opportunities.items.map((item) => <OpportunityRow key={item.id} item={item} />)}
                {opportunities.items.length === 0 && opportunities.isLoading ? (
                  <View className="items-center py-2"><Spinner size="sm" /></View>
                ) : opportunities.error ? (
                  <View className="items-start gap-2">
                    <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{opportunities.error}</Text>
                    <HeroButton
                      size="sm"
                      variant="secondary"
                      isDisabled={opportunities.isLoadingMore}
                      onPress={opportunityCursor.current ? opportunities.loadMore : opportunities.refresh}
                    >
                      <HeroButton.Label>{t('common:buttons.retry')}</HeroButton.Label>
                    </HeroButton>
                  </View>
                ) : opportunities.items.length === 0 ? (
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('detail.noOpportunities')}</Text>
                ) : opportunities.hasMore ? (
                  <HeroButton size="sm" variant="secondary" isDisabled={opportunities.isLoadingMore} onPress={opportunities.loadMore}>
                    <HeroButton.Label>{t('common:buttons.loadMore')}</HeroButton.Label>
                  </HeroButton>
                ) : null}
              </HeroCard.Body>
            </HeroCard>
          )}
        </ScrollView>
      </SafeAreaView>
    </ModalErrorBoundary>
  );
}

function OrganisationDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const rawId = typeof id === 'string' ? id : undefined;
  const parsedId = /^\d+$/.test(rawId ?? '') ? Number(rawId) : NaN;
  const safeId = Number.isSafeInteger(parsedId) && parsedId > 0 ? parsedId : 0;
  const { user } = useAuth();
  const { tenant } = useTenant();
  return <OrganisationDetailContent safeId={safeId} key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${safeId}`} />;
}

/** One of the organisation's opportunities. Applying happens on its own page, where the shifts are. */
function OpportunityRow({ item }: { item: VolunteerOpportunity }) {
  const { t } = useTranslation(['organisations', 'volunteering']);
  const theme = useTheme();
  const details = [
    item.is_remote ? t('volunteering:remote') : item.location?.trim(),
    formatDay(item.start_date),
  ].filter(Boolean).join(' · ');
  const applied = item.has_applied ? t('detail.applied') : null;

  return (
    <NativePressable
      feedback="highlight"
      accessibilityLabel={[item.title, details, applied].filter(Boolean).join('. ')}
      onPress={() => {
        router.push({ pathname: '/(modals)/volunteering-detail', params: { id: String(item.id) } });
      }}
    >
      <Surface variant="secondary" className="min-h-12 flex-row items-center gap-3 rounded-panel-inner p-3">
        <View className="min-w-0 flex-1 gap-1">
          <Text className="text-base font-semibold leading-6" style={{ color: theme.text }}>{item.title}</Text>
          {details ? (
            <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{details}</Text>
          ) : null}
          {applied ? (
            <View className="flex-row items-center gap-1">
              <Ionicons name="checkmark-circle" size={13} color={theme.success} />
              <Text className="text-xs font-semibold" style={{ color: theme.success }}>{applied}</Text>
            </View>
          ) : null}
        </View>
        <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
      </Surface>
    </NativePressable>
  );
}

function StatTile({ value, label, spoken, theme, largeText }: {
  value: string;
  label: string;
  /** The number and its noun together, in the right plural: "1 volunteer", not "1, Volunteers". */
  spoken: string;
  theme: ReturnType<typeof useTheme>;
  largeText: boolean;
}) {
  return (
    <View accessible accessibilityLabel={spoken} className={largeText ? 'w-full' : 'min-w-0 flex-1'}>
      <Surface variant="secondary" className="flex-1 rounded-panel-inner px-3 py-2">
        <Text className="text-lg font-bold" style={{ color: theme.text }}>{value}</Text>
        <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{label}</Text>
      </Surface>
    </View>
  );
}

function SectionTitle({
  icon,
  label,
  primary,
  theme,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  primary: string;
  theme: ReturnType<typeof useTheme>;
}) {
  return (
    <View className="flex-row items-center gap-2">
      <View className="size-8 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
        <Ionicons name={icon} size={16} color={primary} />
      </View>
      <Text accessibilityRole="header" className="min-w-0 flex-1 text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>
        {label}
      </Text>
    </View>
  );
}

export default withRouteGate(OrganisationDetailScreen, 'organisation-detail');
