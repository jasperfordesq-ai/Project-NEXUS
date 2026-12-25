// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { downloadAuthenticatedFile, SHARING_UNAVAILABLE } from '@/lib/volunteering/authenticatedFileDownload';
import { eventIsoToLocalInput, localEventTimeZone } from '@/lib/utils/eventDateTime';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Platform,
  RefreshControl,
  ScrollView,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useParamTab } from '@/lib/hooks/useParamTab';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Choice } from '@/components/ui/ChoiceStrip';
import ChoiceChips from '@/components/ui/ChoiceChips';
import ErrorState from '@/components/ui/ErrorState';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import NativePressable from '@/components/ui/NativePressable';
import Toggle from '@/components/ui/Toggle';
import NumberRow from '@/components/volunteering/NumberRow';
import OpportunityCard, { OpportunityCardSkeleton } from '@/components/volunteering/OpportunityCard';
import WorkedOnField from '@/components/volunteering/WorkedOnField';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { formatDate, formatDay, formatMoney, formatMoneyTotal, formatShiftTime, hasStarted } from '@/lib/volunteering/format';
import { announceApplied, onApplied, opportunitiesVersion } from '@/lib/volunteering/opportunityChanges';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { Chip } from '@/components/ui/StatusChip';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';

import {
  cancelShiftSwap,
  cancelShiftSignup,
  getOpportunityShifts,
  requestShiftSwap,
  generateVolunteerCertificate,
  getHoursSummary,
  getMyApplications,
  getMyOrganisations,
  getMyShifts,
  getOpportunity,
  getOpportunities,
  getVolunteerCertificates,
  getVolunteerDonations,
  getVolunteerExpenses,
  getVolunteerGivingDays,
  getShiftSwaps,
  logVolunteerHours,
  respondToShiftSwap,
  submitVolunteerExpense,
  submitVolunteerDonation,
  withdrawApplication,
  type MyOrganisationsResponse,
  type MyShiftsResponse,
  type VolunteerApplication,
  type VolunteerApplicationsResponse,
  type VolunteerCertificate,
  type VolunteerCertificatesResponse,
  type VolunteerExpense,
  type VolunteerExpensesResponse,
  type VolunteerExpenseType,
  type VolunteerDonation,
  type VolunteerDonationsResponse,
  type VolunteerGivingDay,
  type VolunteerGivingDaysResponse,
  type VolunteerHoursSummary,
  type VolunteerOpportunity,
  type VolunteerShift,
  type VolunteerShiftRegistration,
  type VolunteerShiftSwap,
  type VolunteerShiftSwapsResponse,
  type VolunteeringOrganisation,
  type VolunteeringResponse,
} from '@/lib/api/volunteering';
import { submitVolunteerExpenseWithReceipt, volunteerSwitchOn, type VolunteerSwitch } from '@/lib/api/volunteeringVolunteer';
import * as ImagePicker from 'expo-image-picker';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import { useOpenExternalUrl } from '@/components/ui/useOpenExternalUrl';
import { buildWebUrl } from '@/lib/utils/webUrl';
import { useAuth } from '@/lib/hooks/useAuth';
import { describeApiError } from '@/lib/api/describeApiError';
import { ApiResponseError } from '@/lib/api/client';
import { canPostAnyOpportunity } from '@/lib/volunteering/postingPermission';
import { useApi } from '@/lib/hooks/useApi';
import { usePaginatedApi } from '@/lib/hooks/usePaginatedApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import BottomSheet from '@/components/ui/BottomSheet';
import EmptyState from '@/components/ui/EmptyState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { ListSkeleton } from '@/components/ui/Skeleton';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import SearchInput from '@/components/ui/SearchInput';
import AccentIcon from '@/components/ui/AccentIcon';
import { parseDecimalInput } from '@/lib/utils/decimal';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { mutationIdempotencyKey } from '@/lib/utils/idempotencyKey';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import {
  completeShiftSwapRequestOperation,
  reserveShiftSwapRequestOperation,
} from '@/lib/shiftSwapRequestOperation';

type TabKey = 'opportunities' | 'applications' | 'shifts' | 'swaps' | 'hours' | 'certificates' | 'expenses' | 'donations' | 'organisations' | 'tools';

/**
 * The same ten keys as a value, for validating a `?tab=` deep link. Declared next to the
 * type on purpose: a tab added to one and not the other is a tab no link can reach, and
 * `deepLinkTabs.test.ts` fails if they fall out of step.
 *
 * `tools` (2026-10-08) is the volunteer's own list of the rest: waiting lists, wellbeing,
 * urgent requests, qualifications, concerns, accessibility needs, group sign-ups. Each is
 * its own screen rather than a tab, because each has a community switch of its own.
 */
const TAB_KEYS: readonly TabKey[] = [
  'opportunities', 'applications', 'shifts', 'swaps', 'hours',
  'certificates', 'expenses', 'donations', 'organisations', 'tools',
];
type IoniconName = React.ComponentProps<typeof Ionicons>['name'];
const EXPENSE_TYPES: VolunteerExpenseType[] = ['travel', 'meals', 'supplies', 'equipment', 'parking', 'other'];
type DraftState = { isDirty: boolean; isSaving: boolean };

function useMutationAttempt(prefix: string) {
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  return {
    keyFor(payload: unknown) {
      const fingerprint = JSON.stringify(payload);
      if (attempt.current?.fingerprint !== fingerprint) {
        attempt.current = { fingerprint, key: mutationIdempotencyKey(prefix) };
      }
      return attempt.current.key;
    },
    clear() {
      attempt.current = null;
    },
  };
}

function getLoggableOrganisations(
  organisations: VolunteeringOrganisation[],
  applications: VolunteerApplication[],
): VolunteeringOrganisation[] {
  const byId = new Map<number, VolunteeringOrganisation>();

  organisations.forEach((organisation) => {
    if (organisation.id) {
      byId.set(organisation.id, organisation);
    }
  });

  applications.forEach((application) => {
    if (application.status !== 'approved' || !application.organization?.id) {
      return;
    }

    byId.set(application.organization.id, {
      id: application.organization.id,
      name: application.organization.name,
      logo_url: application.organization.logo_url ?? null,
      status: 'approved',
      member_role: 'volunteer',
    });
  });

  return Array.from(byId.values());
}

/** One status, in its own soft colour: grey tags with a tiny coloured ring all looked alike. */
function StatusChip({ label, tone, icon }: { label: string; tone: 'success' | 'warning' | 'danger' | 'default'; icon?: IoniconName }) {
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const chip = useChipColours(tone);
  return (
    <Chip size={largeText ? 'md' : 'sm'} variant="soft" color={tone}>
      {icon ? <Ionicons name={icon} size={12} color={chip} /> : null}
      <Chip.Label>{label}</Chip.Label>
    </Chip>
  );
}

function useChipColours(tone: 'success' | 'warning' | 'danger' | 'default') {
  const theme = useTheme();
  return tone === 'success' ? theme.success : tone === 'warning' ? theme.warning : tone === 'danger' ? theme.error : theme.textSecondary;
}

function PanelHeading({ children }: { children: string }) {
  const theme = useTheme();
  return (
    <Text accessibilityRole="header" className="pt-1 text-sm font-semibold" style={{ color: theme.textSecondary }}>
      {children}
    </Text>
  );
}

/** A picture and a line of words, for the facts on a card. */
function FactLine({ icon, text }: { icon: IoniconName; text: string }) {
  const theme = useTheme();
  return (
    <View className="flex-row items-start gap-1.5">
      <Ionicons name={icon} size={14} color={theme.textSecondary} style={{ marginTop: 2 }} />
      <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.textSecondary }}>{text}</Text>
    </View>
  );
}

/** The five sections that open from More. They keep their own `?tab=` name, so links still work. */
const MORE_TABS: readonly TabKey[] = ['swaps', 'certificates', 'expenses', 'donations', 'organisations'];

/**
 * The strip of sections, pinned under the title.
 *
 * It scrolls to the chosen one: opened from a link to Hours, it used to sit at its start with
 * nothing marked as chosen.
 */
function SectionStrip({ tabs, selected, onSelect }: {
  tabs: readonly { key: TabKey; label: string }[];
  selected: TabKey;
  onSelect: (key: TabKey) => void;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const offsets = useRef(new Map<TabKey, number>());
  const reveal = useCallback((key: TabKey) => {
    const x = offsets.current.get(key);
    if (x !== undefined) scrollRef.current?.scrollTo({ x: Math.max(0, x - 64), animated: true });
  }, []);
  useEffect(() => { reveal(selected); }, [reveal, selected]);

  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      testID="volunteering-sections"
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingBottom: 8 }}
    >
      {tabs.map((tab) => (
        <View
          key={tab.key}
          onLayout={(event) => {
            offsets.current.set(tab.key, event.nativeEvent.layout.x);
            if (tab.key === selected) reveal(tab.key);
          }}
        >
          <Choice label={tab.label} selected={tab.key === selected} onPress={() => onSelect(tab.key)} testID={`volunteering-section-${tab.key}`} />
        </View>
      ))}
    </ScrollView>
  );
}

/** One row of the More list. The whole row opens it. */
function MoreRow({ icon, title, hint, onPress, testID }: {
  icon: IoniconName;
  title: string;
  hint: string;
  onPress: () => void;
  testID: string;
}) {
  const theme = useTheme();
  const primary = usePrimaryColor();
  return (
    <NativePressable onPress={onPress} accessibilityLabel={`${title}. ${hint}`} testID={testID} feedback="highlight">
      <HeroCard variant="default" className="w-full overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        <HeroCard.Body className="flex-row items-center gap-3 p-3">
          <Ionicons name={icon} size={22} color={primary} />
          <View className="min-w-0 flex-1">
            <Text className="text-base font-semibold" style={{ color: theme.text }}>{title}</Text>
            <Text className="mt-0.5 text-sm leading-5" style={{ color: theme.textSecondary }}>{hint}</Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={theme.textMuted} />
        </HeroCard.Body>
      </HeroCard>
    </NativePressable>
  );
}

/**
 * Everything that is not in the strip: the five sections of this page, then the volunteer-side
 * screens of their own (gap M3, 2026-10-08). Every entry is gated by the community switch the
 * website gates its tab with; group sign-ups is OFF unless the community opted in. No data is
 * fetched here, so this adds no `useApi` call to a screen whose tests stub those positionally.
 */
function MorePanel({ sections, onOpenSection }: { sections: readonly TabKey[]; onOpenSection: (key: TabKey) => void }) {
  const { t } = useTranslation(['volunteering', 'volunteeringVolunteer']);
  const { tenant } = useTenant();
  const config = tenant?.volunteering_config;

  const sectionRows: { key: TabKey; icon: IoniconName; title: string; hint: string }[] = [
    { key: 'swaps', icon: 'swap-horizontal-outline', title: t('tabs.swaps'), hint: t('swaps.description') },
    { key: 'certificates', icon: 'ribbon-outline', title: t('tabs.certificates'), hint: t('certificates.description') },
    { key: 'expenses', icon: 'receipt-outline', title: t('tabs.expenses'), hint: t('expenses.submitHint') },
    { key: 'donations', icon: 'heart-outline', title: t('tabs.donations'), hint: t('donations.makeDonationHint') },
    { key: 'organisations', icon: 'business-outline', title: t('tabs.organisations'), hint: t('org.toolHint') },
  ];
  const entries: { key: string; switchKey: VolunteerSwitch; icon: IoniconName; href: Href }[] = [
    { key: 'waitlists', switchKey: 'tab_waitlist', icon: 'hourglass-outline', href: '/(modals)/volunteering-my-waitlists' as Href },
    { key: 'alerts', switchKey: 'tab_alerts', icon: 'megaphone-outline', href: '/(modals)/volunteering-my-alerts' as Href },
    { key: 'wellbeing', switchKey: 'tab_wellbeing', icon: 'heart-circle-outline', href: '/(modals)/volunteering-my-wellbeing' as Href },
    { key: 'qualifications', switchKey: 'tab_credentials', icon: 'school-outline', href: '/(modals)/volunteering-my-qualifications' as Href },
    { key: 'incident', switchKey: 'tab_safeguarding', icon: 'shield-outline', href: '/(modals)/volunteer-incident-report' as Href },
    { key: 'accessibility', switchKey: 'tab_accessibility', icon: 'accessibility-outline', href: '/(modals)/volunteering-my-accessibility' as Href },
    { key: 'groupSignups', switchKey: 'tab_group_signups', icon: 'people-outline', href: '/(modals)/volunteering-my-group-signups' as Href },
  ];
  const visible = entries.filter((entry) => volunteerSwitchOn(config, entry.switchKey));
  const visibleSections = sectionRows.filter((row) => sections.includes(row.key));

  return (
    <View className="gap-2" testID="volunteering-tools">
      {visible.length === 0 && visibleSections.length === 0 ? (
        <EmptyState icon="apps-outline" title={t('volunteeringVolunteer:tools.empty')} testID="volunteering-tools-empty" />
      ) : null}
      {visibleSections.map((row) => (
        <MoreRow key={row.key} icon={row.icon} title={row.title} hint={row.hint} onPress={() => onOpenSection(row.key)} testID={`volunteering-more-${row.key}`} />
      ))}
      {visible.map((entry) => (
        <MoreRow
          key={entry.key}
          icon={entry.icon}
          title={t(`volunteeringVolunteer:tools.${entry.key}`)}
          hint={t(`volunteeringVolunteer:tools.${entry.key}Hint`)}
          onPress={() => router.push(entry.href)}
          testID={`volunteering-tool-open-${entry.key}`}
        />
      ))}
    </View>
  );
}

function OrganisationsPanel({
  organisations,
  isLoading,
  error,
  onRefresh,
}: {
  organisations: VolunteeringOrganisation[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
}) {
  const { t } = useTranslation('volunteering');
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  /*
    🔴 A declined registration used to look approved.

    There were two buckets: `pending`, and everything else. So when an admin DECLINED a
    registration, the card slid quietly out of the amber "awaiting approval" block and into
    the ordinary managed list with a "Manage" button — no red chip, no sentence, nothing.
    The "Create opportunity" pill stayed hidden (`canPostForOrganisation` refuses a
    non-approved status) with no explanation, so the member was looking at an organisation
    they apparently managed but could not post for, and was never told it had been refused.
    `organisation-detail.tsx` already knows `declined` is a real status. Found by the
    2026-09-07 audit (E/F-5).
  */
  const isDeclined = (org: VolunteeringOrganisation) => org.status === 'declined' || org.status === 'rejected';
  const managed = organisations.filter(
    (org) => ['owner', 'admin'].includes(org.member_role ?? '') && org.status !== 'pending' && !isDeclined(org),
  );
  const pending = organisations.filter((org) => org.status === 'pending');
  const declined = organisations.filter(isDeclined);

  if (isLoading && organisations.length === 0) {
    return <ListSkeleton rows={3} testID="volunteering-organisations-skeleton" />;
  }

  if (!error && managed.length === 0 && pending.length === 0 && declined.length === 0) {
    return (
      <EmptyState
        icon="business-outline"
        title={t('org.emptyTitle')}
        subtitle={t('org.emptyDescription')}
        actionLabel={t('org.register')}
        onAction={() => router.push('/(modals)/organisations')}
      />
    );
  }

  return (
    <View className="gap-3">
      <RefreshFailedNotice error={error} onRetry={onRefresh} isRetrying={isLoading} testID="volunteering-organisations-error" />
      {pending.length > 0 ? (
        <HeroCard className="overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: withAlpha(theme.warning, 0.14) }}>
          <View className="h-1" style={{ backgroundColor: theme.warning }} />
          <HeroCard.Body className="gap-3 p-4">
            <View className="flex-row items-center gap-2">
              <View className="size-8 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(theme.warning, 0.12) }}>
                <Ionicons name="time-outline" size={16} color={theme.warning} />
              </View>
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>
                {t('org.pendingHeading')}
              </Text>
            </View>
            {pending.map((org) => (
              <View
                key={org.id}
                testID={`volunteering-pending-organisation-${org.id}`}
                className={`${largeText ? '' : 'flex-row items-center'} gap-3 rounded-panel-inner p-3`}
                style={{ backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.borderSubtle }}
              >
                <Avatar uri={org.logo_url ?? org.avatar ?? undefined} name={org.name} size={38} />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 1}>
                    {org.name}
                  </Text>
                  <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 2}>
                    {t('org.pendingDescription')}
                  </Text>
                </View>
                <Chip size={largeText ? 'md' : 'sm'} variant="secondary" color="default">
                  <Chip.Label>{t('org.status.pending')}</Chip.Label>
                </Chip>
              </View>
            ))}
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {declined.length > 0 ? (
        <HeroCard
          className="overflow-hidden rounded-panel p-0"
          style={{ borderWidth: 1, borderColor: withAlpha(theme.error, 0.14) }}
          testID="volunteering-declined-organisations"
        >
          <View className="h-1" style={{ backgroundColor: theme.error }} />
          <HeroCard.Body className="gap-3 p-4">
            <View className="flex-row items-center gap-2">
              <View className="size-8 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(theme.error, 0.12) }}>
                <Ionicons name="close-circle-outline" size={16} color={theme.error} />
              </View>
              <Text className="text-sm font-semibold" style={{ color: theme.text }}>
                {t('org.declinedHeading')}
              </Text>
            </View>
            {declined.map((org) => (
              <View
                key={org.id}
                testID={`volunteering-declined-organisation-${org.id}`}
                className={`${largeText ? '' : 'flex-row items-center'} gap-3 rounded-panel-inner p-3`}
                style={{ backgroundColor: theme.surface, borderWidth: 1, borderColor: theme.borderSubtle }}
              >
                <Avatar uri={org.logo_url ?? org.avatar ?? undefined} name={org.name} size={38} />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 1}>
                    {org.name}
                  </Text>
                  <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 3}>
                    {t('org.declinedDescription')}
                  </Text>
                </View>
                <Chip size={largeText ? 'md' : 'sm'} variant="secondary" color="default">
                  <Ionicons name="ellipse" size={9} color={theme.error} />
                  <Chip.Label>{t('org.status.declined', { defaultValue: org.status ?? '' })}</Chip.Label>
                </Chip>
              </View>
            ))}
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {managed.map((org) => (
        <HeroCard
          key={org.id}
          className="overflow-hidden rounded-panel p-0"
          style={{ borderWidth: 1, borderColor: withAlpha(primary, 0.14) }}
        >
          <HeroCard.Body className="gap-4 p-4">
            <View className="absolute bottom-0 left-0 top-0 w-1" style={{ backgroundColor: withAlpha(primary, 0.75) }} />
            <View testID={`volunteering-managed-organisation-${org.id}`} className={`${largeText ? '' : 'flex-row items-start'} gap-3 pl-1`} style={largeText ? { flexDirection: 'column' } : undefined}>
              <Avatar uri={org.logo_url ?? org.avatar ?? undefined} name={org.name} size={48} />
              <View className="min-w-0 flex-1 gap-2">
                <View className="flex-row flex-wrap items-center gap-2">
                  <Text className="min-w-0 flex-1 text-base font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 2}>
                    {org.name}
                  </Text>
                  <Chip size={largeText ? 'md' : 'sm'} variant="secondary" color="default">
                    <Chip.Label>{t(`org.roles.${org.member_role ?? 'member'}`, { defaultValue: org.member_role ?? '' })}</Chip.Label>
                  </Chip>
                </View>
                {org.description ? (
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 3}>
                    {org.description}
                  </Text>
                ) : null}
              </View>
            </View>
            <View testID={`volunteering-managed-actions-${org.id}`} className={`${largeText ? '' : 'flex-row flex-wrap items-center justify-between'} gap-3 pl-1`}>
              {typeof org.balance === 'number' ? (
                <Surface variant="secondary" className="flex-row items-center gap-2 rounded-full px-3 py-2">
                  <Ionicons name="wallet-outline" size={15} color={theme.success} />
                  <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={1}>
                    {t('org.walletBalance', { count: org.balance })}
                  </Text>
                </Surface>
              ) : (
                <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={2}>
                  {t('org.managerTools')}
                </Text>
              )}
              <HeroButton
                size={largeText ? 'md' : 'sm'}
                variant="secondary"
                onPress={() => router.push({ pathname: '/(modals)/volunteering-org-dashboard', params: { id: String(org.id) } } as unknown as Href)}
                accessibilityLabel={t('org.openDashboardLabel', { name: org.name })}
              >
                <HeroButton.Label>{t('org.manage')}</HeroButton.Label>
              </HeroButton>
            </View>
          </HeroCard.Body>
        </HeroCard>
      ))}
    </View>
  );
}

/**
 * The end of one of this screen's paged tabs.
 *
 * A button rather than `onEndReached`: the outer FlatList's `data` is the Opportunities
 * list, and every other tab renders inside its header, so scroll-to-end only ever fires
 * for opportunities. Same choice, for the same reason, as the group detail screen.
 */
function TabLoadMore({ hasMore, isLoadingMore, onPress, testID }: {
  hasMore: boolean;
  isLoadingMore: boolean;
  onPress: () => void;
  testID: string;
}) {
  const { t } = useTranslation(['volunteering', 'common']);
  if (!hasMore) return null;
  return (
    <View className="pb-4">
      <HeroButton variant="secondary" isDisabled={isLoadingMore} testID={testID} onPress={onPress}>
        {isLoadingMore ? <Spinner size="sm" /> : <HeroButton.Label>{t('common:buttons.loadMore')}</HeroButton.Label>}
      </HeroButton>
    </View>
  );
}

function ApplicationsPanel({
  applications,
  isLoading,
  error,
  onRefresh,
  onFindOpportunities,
}: {
  applications: VolunteerApplication[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onFindOpportunities?: () => void;
}) {
  const { t } = useTranslation('volunteering');
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [withdrawingId, setWithdrawingId] = useState<number | null>(null);
  const withdrawPending = useRef(false);

  /*
    🔴 Withdrawing asks first. One tap on this list used to pull the application with no way
    back and no question (audit 2026-09-07, E/F-12).
  */
  function handleWithdraw(id: number, opportunityId: number, title: string) {
    confirm({
      title: t('withdrawConfirmTitle'),
      message: t('withdrawConfirmMessage', { title }),
      confirmLabel: t('withdraw'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: `volunteering-confirm-withdraw-${id}`,
      onConfirm: () => runWithdraw(id, opportunityId),
    });
  }

  async function runWithdraw(id: number, opportunityId: number) {
    if (withdrawPending.current) return;
    withdrawPending.current = true;
    setWithdrawingId(id);
    try {
      await withdrawApplication(id);
      announceApplied(opportunityId, false);
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('withdrawnTitle'), variant: 'success' });
    } catch (err) {
      // Reconcile a lost response or a competing coordinator decision before
      // the member can act on the stale pending row again.
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('withdrawError')), variant: 'danger' });
    } finally {
      withdrawPending.current = false;
      setWithdrawingId(null);
    }
  }

  if (isLoading && applications.length === 0) {
    return <ListSkeleton rows={3} testID="volunteering-applications-skeleton" />;
  }

  if (!error && applications.length === 0) {
    return (
      <EmptyState
        icon="send-outline"
        title={t('noApplications')}
        subtitle={t('noApplicationsHint')}
        actionLabel={onFindOpportunities ? t('findOpportunities') : undefined}
        onAction={onFindOpportunities}
      />
    );
  }

  return (
    <View className="gap-3">
      <RefreshFailedNotice error={error} onRetry={onRefresh} isRetrying={isLoading} testID="volunteering-applications-error" />
      {applications.map((application) => {
        const statusTone = application.status === 'approved' ? 'success' : application.status === 'declined' ? 'danger' : 'warning';
        const statusLabel = t(`applicationStatus.${application.status}`);
        const appliedOn = t('appliedOn', { date: formatDate(application.created_at) ?? '' });
        return (
          <HeroCard key={application.id} variant="default" className="overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
            <NativePressable
              testID={`volunteering-application-${application.id}`}
              onPress={() => router.push({ pathname: '/(modals)/volunteering-detail', params: { id: String(application.opportunity.id) } })}
              accessibilityLabel={[application.opportunity.title, statusLabel, application.organization.name, appliedOn, application.org_note].filter(Boolean).join('. ')}
              feedback="highlight"
            >
              <View className="gap-1.5 p-3">
                <View testID={`volunteering-application-identity-${application.id}`} className={`${largeText ? '' : 'flex-row items-start justify-between'} gap-2`} style={largeText ? { flexDirection: 'column' } : undefined}>
                  <Text className={`${largeText ? '' : 'min-w-0 flex-1'} text-base font-bold leading-6`} style={{ color: theme.text }} numberOfLines={largeText ? 0 : 2}>
                    {application.opportunity.title}
                  </Text>
                  <StatusChip label={statusLabel} tone={statusTone} />
                </View>
                <Text className="text-sm" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 1}>
                  {application.organization.name}
                </Text>
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{appliedOn}</Text>
                {application.org_note ? (
                  <Text className="text-sm leading-5" style={{ color: theme.text }}>{application.org_note}</Text>
                ) : null}
              </View>
            </NativePressable>
            {application.status === 'pending' ? (
              <View className="px-3 pb-3">
                <HeroButton
                  size="sm"
                  variant="secondary"
                  isDisabled={withdrawingId !== null}
                  onPress={() => handleWithdraw(application.id, application.opportunity.id, application.opportunity.title ?? '')}
                  accessibilityLabel={`${t('withdraw')}: ${application.opportunity.title}`}
                  testID={`volunteering-withdraw-${application.id}`}
                >
                  {withdrawingId === application.id ? <Spinner size="sm" /> : <HeroButton.Label>{t('withdraw')}</HeroButton.Label>}
                </HeroButton>
              </View>
            ) : null}
          </HeroCard>
        );
      })}
      {confirmDialog}
    </View>
  );
}

function ShiftsPanel({
  shifts,
  isLoading,
  error,
  onRefresh,
  hasMore,
  swapsOn,
  onFindOpportunities,
}: {
  shifts: VolunteerShiftRegistration[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  /** The server has more shifts than are loaded. */
  hasMore: boolean;
  /** The community's `tab_swaps` switch. */
  swapsOn: boolean;
  onFindOpportunities?: () => void;
}) {
  const { t } = useTranslation(['volunteering', 'volunteeringVolunteer']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { tenant } = useTenant();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const cancelPending = useRef(false);
  // The member's own check-in code lives on its own screen (volunteer-shift-code.tsx);
  // the website shows it under the same `enable_qr_checkin` switch.
  const qrCheckinOn = volunteerSwitchOn(tenant?.volunteering_config, 'enable_qr_checkin');

  /**
   * 🔴 Asking for a swap did not exist anywhere on the platform until 2026-08-24 — not in
   * this app, not on the website — because `POST /v2/volunteering/swaps` demanded the id of
   * the volunteer you wanted to swap with, and nothing tells a member who is on which shift.
   * The server now resolves that itself, so the member picks a SHIFT and never sees a name.
   *
   * The list below is the opportunity's own shift list, which already publishes a signup
   * count per shift, so nothing new is exposed: only shifts in the future, other than this
   * one, with at least one person on them — because there has to be somebody to swap with.
   */
  const [swapForShift, setSwapForShift] = useState<VolunteerShiftRegistration | null>(null);
  const [swapOptions, setSwapOptions] = useState<VolunteerShift[] | null>(null);
  const [swapOptionsError, setSwapOptionsError] = useState<string | null>(null);
  const [sendingSwapFor, setSendingSwapFor] = useState<number | null>(null);
  const swapPending = useRef(false);
  const swapOptionsRequest = useRef(0);

  async function openSwapSheet(shift: VolunteerShiftRegistration) {
    if (swapPending.current || cancelPending.current) return;
    const request = ++swapOptionsRequest.current;
    setSwapForShift(shift);
    setSwapOptions(null);
    setSwapOptionsError(null);
    try {
      const response = await getOpportunityShifts(shift.opportunity_id);
      const now = Date.now();
      const options = (response?.data ?? []).filter((candidate) => (
        candidate.id !== shift.id
        && (candidate.signup_count ?? 0) > 0
        && new Date(candidate.start_time).getTime() > now
      ));
      if (request !== swapOptionsRequest.current) return;
      setSwapOptions(options);
    } catch (err) {
      if (request !== swapOptionsRequest.current) return;
      setSwapOptionsError(describeApiError(err, t('swaps.optionsError')));
      setSwapOptions([]);
    }
  }

  async function handleRequestSwap(target: VolunteerShift) {
    if (!swapForShift || swapPending.current || cancelPending.current) return;
    swapPending.current = true;
    setSendingSwapFor(target.id);
    try {
      const payload = { from_shift_id: swapForShift.id, to_shift_id: target.id };
      const operation = await reserveShiftSwapRequestOperation(JSON.stringify(payload));
      const send = () => requestShiftSwap(payload, operation.key);
      try {
        await send();
      } catch (error) {
        if (!(error instanceof ApiResponseError) || error.status !== 0) throw error;
        await send();
      }
      await completeShiftSwapRequestOperation(operation);
      setSwapForShift(null);
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // A swap request is invisible until the other person answers, so say it was sent.
      showToast({
        title: t('swaps.requestSentTitle'),
        description: t('swaps.requestSentBody'),
        variant: 'success',
      });
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: err instanceof ApiResponseError && err.status === 0
          ? t('shiftResultUnknown')
          : describeApiError(err, t('swaps.requestError')),
        variant: 'danger',
      });
    } finally {
      swapPending.current = false;
      setSendingSwapFor(null);
    }
  }

  /*
    🔴 Cancelling asks first, releasing a place is not undoable.

    The DETAIL screen has confirmed this same `cancelShiftSignup` call since S4-16 — "one
    tap used to release the place with no way back" — and the hub was never brought along,
    so the identical action a tap away was still unguarded (audit 2026-09-07, E/F-12).
    It reuses the detail screen's own wording.
  */
  function handleCancel(id: number, opportunityId: number) {
    confirm({
      title: t('myShifts.cancelConfirmTitle'),
      message: t('myShifts.cancelConfirmMessage'),
      confirmLabel: t('myShifts.cancel'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: `volunteering-confirm-cancel-shift-${id}`,
      onConfirm: () => runCancel(id, opportunityId),
    });
  }

  async function runCancel(id: number, opportunityId: number) {
    if (cancelPending.current || swapPending.current) return;
    cancelPending.current = true;
    setCancellingId(id);
    try {
      await cancelShiftSignup(id);
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('shiftCancelledTitle'), description: t('shiftCancelledMessage'), variant: 'success' });
    } catch (err) {
      try {
        const verification = await getOpportunity(opportunityId);
        const stillRegistered = verification.data?.application?.shift_id === id;
        if (!stillRegistered) {
          onRefresh();
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          showToast({ title: t('shiftCancelledTitle'), description: t('shiftCancelledMessage'), variant: 'success' });
          return;
        }
      } catch {
        // An unreadable schedule cannot prove whether an indeterminate write committed.
      }
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: err instanceof ApiResponseError && err.status === 0
          ? t('shiftResultUnknown')
          : describeApiError(err, t('myShifts.cancelError')),
        variant: 'danger',
      });
    } finally {
      cancelPending.current = false;
      setCancellingId(null);
    }
  }

  if (isLoading && shifts.length === 0) {
    return <ListSkeleton rows={3} testID="volunteering-shifts-skeleton" />;
  }

  if (!error && shifts.length === 0) {
    return (
      <EmptyState
        icon="calendar-outline"
        title={t('myShifts.empty')}
        subtitle={t('myShifts.emptyHint')}
        actionLabel={onFindOpportunities ? t('findOpportunities') : undefined}
        onAction={onFindOpportunities}
      />
    );
  }

  /*
    🔴 The server sends shifts newest-made first, past and future together, so a finished shift
    could sit on top and still offer Cancel and Swap, which the server refuses. What is coming
    up is now first, soonest at the top. A shift stays there until it ends: the check-in code is
    needed while it is running.
  */
  const now = Date.now();
  const byStart = (a: VolunteerShiftRegistration, b: VolunteerShiftRegistration) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime();
  const endOf = (shift: VolunteerShiftRegistration) => new Date(shift.end_time ?? shift.start_time).getTime();
  const isOver = (shift: VolunteerShiftRegistration) => endOf(shift) <= now;
  // The organiser scans the code again when the volunteer leaves, which is after the end.
  const codeNeeded = (shift: VolunteerShiftRegistration) => qrCheckinOn && endOf(shift) + CODE_KEPT_MS > now;
  const upcoming = shifts.filter((shift) => !isOver(shift)).sort(byStart);
  const past = shifts.filter(isOver).sort((a, b) => byStart(b, a));
  const busy = cancellingId !== null || sendingSwapFor !== null;

  const openOpportunity = (shift: VolunteerShiftRegistration) =>
    router.push({ pathname: '/(modals)/volunteering-detail', params: { id: String(shift.opportunity_id) } });

  function renderShift(shift: VolunteerShiftRegistration, over: boolean) {
    const when = formatShiftTime(shift) ?? t('myShifts.dateUnknown');
    const canChange = !over && !hasStarted(shift, now);
    const showCode = codeNeeded(shift);
    return (
      <HeroCard key={shift.id} variant="default" className="overflow-hidden rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        <NativePressable
          onPress={() => openOpportunity(shift)}
          accessibilityLabel={[t('myShifts.openOpportunityLabel', { title: shift.opportunity_title }), when, shift.location].filter(Boolean).join('. ')}
          testID={`volunteering-shift-${shift.id}`}
          feedback="highlight"
        >
          <View testID={`volunteering-shift-identity-${shift.id}`} className="gap-1.5 p-3" style={{ flexDirection: 'column' }}>
            <Text className="text-base font-bold leading-6" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 2}>
              {shift.opportunity_title}
            </Text>
            <FactLine icon="calendar-outline" text={when} />
            {shift.location ? <FactLine icon="location-outline" text={shift.location} /> : null}
          </View>
        </NativePressable>
        {showCode || canChange ? (
          <View testID={`volunteering-shift-actions-${shift.id}`} className={`${largeText ? '' : 'flex-row flex-wrap'} gap-2 px-3 pb-3`} style={largeText ? { flexDirection: 'column' } : undefined}>
            {showCode ? (
              <HeroButton
                size="sm"
                variant="secondary"
                onPress={() => router.push({ pathname: '/(modals)/volunteer-shift-code', params: { id: String(shift.id), title: shift.opportunity_title } } as unknown as Href)}
                accessibilityLabel={t('volunteeringVolunteer:code.showCodeLabel', { title: shift.opportunity_title })}
                testID={`shift-code-${shift.id}`}
              >
                <Ionicons name="qr-code-outline" size={16} color={primary} />
                <HeroButton.Label>{t('volunteeringVolunteer:code.showCode')}</HeroButton.Label>
              </HeroButton>
            ) : null}
            {canChange && swapsOn ? (
              <HeroButton
                size="sm"
                variant="secondary"
                isDisabled={busy}
                onPress={() => void openSwapSheet(shift)}
                accessibilityLabel={t('swaps.askLabel', { title: shift.opportunity_title })}
                testID={`shift-swap-ask-${shift.id}`}
              >
                <HeroButton.Label>{t('swaps.ask')}</HeroButton.Label>
              </HeroButton>
            ) : null}
            {canChange ? (
              <HeroButton
                size="sm"
                variant="danger-soft"
                isDisabled={busy}
                onPress={() => handleCancel(shift.id, shift.opportunity_id)}
                accessibilityLabel={t('myShifts.cancelLabel', { title: shift.opportunity_title })}
                testID={`volunteering-cancel-shift-${shift.id}`}
              >
                {cancellingId === shift.id ? <Spinner size="sm" /> : <HeroButton.Label>{t('myShifts.cancel')}</HeroButton.Label>}
              </HeroButton>
            ) : null}
          </View>
        ) : null}
      </HeroCard>
    );
  }

  return (
    <View className="gap-2">
      <RefreshFailedNotice error={error} onRetry={onRefresh} isRetrying={isLoading} testID="volunteering-shifts-error" />
      {/* With more pages to come, an upcoming shift may be on one of them. */}
      {upcoming.length > 0 || !hasMore ? <PanelHeading>{t('myShifts.upcoming')}</PanelHeading> : null}
      {upcoming.length === 0 ? hasMore ? null : (
        <Text className="pb-2 text-sm" style={{ color: theme.textSecondary }}>{t('myShifts.noUpcoming')}</Text>
      ) : upcoming.map((shift) => renderShift(shift, false))}
      {past.length > 0 ? (
        <>
          <PanelHeading>{t('myShifts.past')}</PanelHeading>
          {past.map((shift) => renderShift(shift, true))}
        </>
      ) : null}

      <BottomSheet visible={swapForShift !== null} onClose={() => {
        if (swapPending.current) return;
        swapOptionsRequest.current += 1;
        setSwapForShift(null);
      }} scrollable>
        <View className="gap-3 p-4">
          <Text className="text-lg font-bold" style={{ color: theme.text }}>{t('swaps.askTitle')}</Text>
          <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('swaps.askBody')}</Text>

          {swapOptions === null ? (
            <LoadingSpinner />
          ) : swapOptionsError ? (
            <Text className="text-sm" style={{ color: theme.error }}>{swapOptionsError}</Text>
          ) : swapOptions.length === 0 ? (
            <Text className="text-sm" style={{ color: theme.textSecondary }} testID="shift-swap-no-options">
              {t('swaps.askEmpty')}
            </Text>
          ) : (
            swapOptions.map((option) => {
              const optionTime = formatShiftTime(option) ?? '';
              return (
                <HeroButton
                  key={option.id}
                  variant="secondary"
                  isDisabled={sendingSwapFor !== null}
                  onPress={() => void handleRequestSwap(option)}
                  testID={`shift-swap-option-${option.id}`}
                  accessibilityLabel={t('swaps.askOptionLabel', { date: optionTime })}
                >
                  {sendingSwapFor === option.id ? (
                    <Spinner size="sm" />
                  ) : (
                    <HeroButton.Label>{optionTime}</HeroButton.Label>
                  )}
                </HeroButton>
              );
            })
          )}
        </View>
      </BottomSheet>
      {confirmDialog}
    </View>
  );
}

function swapStatusTone(status: string): 'success' | 'warning' | 'danger' | 'default' {
  if (['accepted', 'admin_approved'].includes(status)) return 'success';
  if (['rejected', 'admin_rejected', 'cancelled'].includes(status)) return 'danger';
  return status === 'expired' ? 'default' : 'warning';
}

/**
 * A lost mutation response does not tell us whether Laravel committed the decision.
 * Swap accept/reject/cancel transitions are row-locked and idempotent for the same
 * action, so one exact replay is the authoritative readback path. Never use this for
 * swap creation: a request that was already rejected may legitimately be created again.
 */
async function replaySwapDecisionOnce<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!(error instanceof ApiResponseError) || error.status !== 0) throw error;
    return operation();
  }
}

function SwapsPanel({
  swaps,
  isLoading,
  error,
  onRefresh,
}: {
  swaps: VolunteerShiftSwap[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
}) {
  const { t } = useTranslation(['volunteering', 'common']);
  const { confirm, confirmDialog } = useConfirm();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const [filter, setFilter] = useState<'all' | 'sent' | 'received'>('all');
  const [actioningId, setActioningId] = useState<number | null>(null);
  const actionPending = useRef(false);

  const filteredSwaps = swaps.filter((swap) => (filter === 'all' ? true : swap.direction === filter));
  const sentCount = swaps.filter((swap) => swap.direction === 'sent').length;
  const receivedCount = swaps.filter((swap) => swap.direction === 'received').length;

  /*
    Accepting trades the member's own shift away and cannot be taken back in the app, so it
    says what they give up and what they get before it is sent. One tap used to do it.
  */
  function askRespond(swap: VolunteerShiftSwap, action: 'accept' | 'reject') {
    const describe = (shift: VolunteerShiftSwap['original_shift']) =>
      [shift?.opportunity_title, formatShiftTime(shift)].filter(Boolean).join(', ');
    confirm({
      title: t(action === 'accept' ? 'swaps.acceptConfirmTitle' : 'swaps.rejectConfirmTitle'),
      message: action === 'accept'
        // On a received request the proposed shift is the member's own (see the note below).
        ? t('swaps.acceptConfirmMessage', { yours: describe(swap.proposed_shift), theirs: describe(swap.original_shift) })
        : t('swaps.rejectConfirmMessage'),
      confirmLabel: t(action === 'accept' ? 'swaps.accept' : 'swaps.reject'),
      cancelLabel: t('common:buttons.cancel'),
      variant: action === 'accept' ? 'primary' : 'danger',
      confirmTestID: `volunteering-confirm-swap-${action}-${swap.id}`,
      onConfirm: () => handleRespond(swap.id, action),
    });
  }

  function askCancel(id: number) {
    confirm({
      title: t('swaps.cancelConfirmTitle'),
      message: t('swaps.cancelConfirmMessage'),
      confirmLabel: t('swaps.cancel'),
      cancelLabel: t('common:buttons.back'),
      variant: 'danger',
      confirmTestID: `volunteering-confirm-swap-cancel-${id}`,
      onConfirm: () => handleCancel(id),
    });
  }

  async function handleRespond(id: number, action: 'accept' | 'reject') {
    if (actionPending.current) return;
    actionPending.current = true;
    setActioningId(id);
    try {
      await replaySwapDecisionOnce(() => respondToShiftSwap(id, action));
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('swaps.answerSentTitle'), variant: 'success' });
    } catch (err) {
      // Two unreadable responses still do not prove whether the row-locked decision
      // committed. Refresh the canonical list and avoid presenting an ordinary refusal.
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: err instanceof ApiResponseError && err.status === 0
          ? t('shiftResultUnknown')
          : describeApiError(err, t(action === 'accept' ? 'swaps.acceptError' : 'swaps.rejectError')),
        variant: 'danger',
      });
    } finally {
      actionPending.current = false;
      setActioningId(null);
    }
  }

  async function handleCancel(id: number) {
    if (actionPending.current) return;
    actionPending.current = true;
    setActioningId(id);
    try {
      await replaySwapDecisionOnce(() => cancelShiftSwap(id));
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('swaps.cancelledTitle'), variant: 'success' });
    } catch (err) {
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: err instanceof ApiResponseError && err.status === 0
          ? t('shiftResultUnknown')
          : describeApiError(err, t('swaps.cancelError')),
        variant: 'danger',
      });
    } finally {
      actionPending.current = false;
      setActioningId(null);
    }
  }

  if (isLoading && swaps.length === 0) {
    return <ListSkeleton rows={3} testID="volunteering-swaps-skeleton" />;
  }

  return (
    <View className="gap-4">
      <RefreshFailedNotice error={error} onRetry={onRefresh} isRetrying={isLoading} testID="volunteering-swaps-error" />
      {swaps.length > 0 ? (
        <ChoiceChips
          testID="volunteering-swaps-filter"
          selected={filter}
          onSelect={(value) => setFilter(value || 'all')}
          options={[
            { value: 'all', label: t('swaps.all', { count: swaps.length }) },
            { value: 'sent', label: t('swaps.sent', { count: sentCount }) },
            { value: 'received', label: t('swaps.received', { count: receivedCount }) },
          ]}
        />
      ) : null}

      {!error && filteredSwaps.length === 0 ? (
        <EmptyState icon="swap-horizontal-outline" title={t('swaps.emptyTitle')} subtitle={t('swaps.emptyHint', { ask: t('swaps.ask') })} />
      ) : (
        filteredSwaps.map((swap) => {
          const actorName = swap.direction === 'sent' ? swap.recipient?.name : swap.requester?.name;
          const statusTone = swapStatusTone(String(swap.status));

          /**
           * 🔴 The payload is REQUESTER-relative, and labelling it viewer-relative got
           * the two shifts the wrong way round on every request you can act on.
           *
           * `original_shift` is always the requester's own shift and `proposed_shift`
           * always the one they are asking for. Reading `original_shift` as "your
           * shift" is therefore right only when `direction === 'sent'`. Measured on a
           * device 2026-08-23: UserB (on Aug 26) asked UserA (on Aug 29) to swap, and
           * UserA's card read "YOUR SHIFT — Aug 26 / PROPOSED SHIFT — Aug 29" — both
           * backwards, on the one card that carries Accept and Reject. A member
           * checking their diary would decline a swap that suited them.
           *
           * The website has the same fault at `ShiftSwapsTab.tsx` (`swaps.your_shift`
           * hardcoded onto `original_shift`); it is fixed separately.
           */
          const isReceived = swap.direction === 'received';
          const ownShift = isReceived ? swap.proposed_shift : swap.original_shift;
          const otherShift = isReceived ? swap.original_shift : swap.proposed_shift;
          /*
            Once the swap has gone through the two volunteers have changed places, so
            "Your shift" would name the shift the viewer no longer has (found walking the
            journey, 19 Oct 2026). A completed card says which shift the viewer gave up
            and which they now hold instead.
          */
          const isCompleted = swap.status === 'accepted' || swap.status === 'admin_approved';
          const ownShiftLabel = isCompleted ? t('swaps.shiftGaveUp') : t('swaps.yourShift');
          const otherShiftLabel = isCompleted
            ? t('swaps.shiftNowHave')
            : isReceived ? t('swaps.theirShift') : t('swaps.proposedShift');

          const ownWhen = formatShiftTime(ownShift) ?? t('myShifts.dateUnknown');
          const otherWhen = formatShiftTime(otherShift) ?? t('myShifts.dateUnknown');

          return (
            <HeroCard key={swap.id} className="rounded-panel p-0">
              <HeroCard.Body className="gap-4 p-4">
                <View testID={`volunteering-swap-identity-${swap.id}`} className={`${largeText ? '' : 'flex-row items-start justify-between'} gap-3`} style={largeText ? { flexDirection: 'column' } : undefined}>
                  <View className="min-w-0 flex-1">
                    <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 2}>
                      {swap.direction === 'sent' && !actorName
                        // The server names the other volunteer only once they agree (shift swap privacy, 6 Oct 2026).
                        ? t('swaps.sentToUnnamed')
                        : t(swap.direction === 'sent' ? 'swaps.sentTo' : 'swaps.receivedFrom', { name: actorName })}
                    </Text>
                    <Text className="mt-1 text-xs" style={{ color: theme.textMuted }}>
                      {t('swaps.requested', { date: formatDate(swap.created_at) ?? '' })}
                    </Text>
                  </View>
                  <StatusChip label={t(`swaps.status.${swap.status}`, { defaultValue: String(swap.status) })} tone={statusTone} />
                </View>

                <View className="gap-2">
                  <Surface variant="secondary" className="rounded-panel-inner p-3">
                    <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }} testID={`swap-own-label-${swap.id}`}>{ownShiftLabel}</Text>
                    <Text className="mt-1 text-sm font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 2}>
                      {ownShift?.opportunity_title}
                    </Text>
                    <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 2} testID={`swap-own-detail-${swap.id}`}>
                      {ownWhen} · {ownShift?.organization_name}
                    </Text>
                  </Surface>
                  <Surface variant="secondary" className="rounded-panel-inner p-3">
                    <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }} testID={`swap-other-label-${swap.id}`}>{otherShiftLabel}</Text>
                    <Text className="mt-1 text-sm font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 2}>
                      {otherShift?.opportunity_title}
                    </Text>
                    <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 2} testID={`swap-other-detail-${swap.id}`}>
                      {otherWhen} · {otherShift?.organization_name}
                    </Text>
                  </Surface>
                </View>

                {swap.message ? (
                  <Text className="text-sm italic leading-5" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 3}>
                    {swap.message}
                  </Text>
                ) : null}

                {swap.direction === 'received' && swap.status === 'pending' ? (
                  <View testID={`volunteering-swap-actions-${swap.id}`} className={`${largeText ? '' : 'flex-row'} gap-2`} style={largeText ? { flexDirection: 'column' } : undefined}>
                    <HeroButton className={largeText ? 'w-full' : 'flex-1'} size={largeText ? 'md' : 'sm'} isDisabled={actioningId !== null} onPress={() => askRespond(swap, 'accept')} accessibilityLabel={`${t('swaps.accept')}: ${otherShift?.opportunity_title ?? ''}, ${otherWhen}`} testID={`volunteering-swap-accept-${swap.id}`}>
                      {actioningId === swap.id ? <Spinner size="sm" /> : <HeroButton.Label>{t('swaps.accept')}</HeroButton.Label>}
                    </HeroButton>
                    <HeroButton className={largeText ? 'w-full' : 'flex-1'} size={largeText ? 'md' : 'sm'} variant="danger-soft" isDisabled={actioningId !== null} onPress={() => askRespond(swap, 'reject')} accessibilityLabel={`${t('swaps.reject')}: ${otherShift?.opportunity_title ?? ''}, ${otherWhen}`} testID={`volunteering-swap-reject-${swap.id}`}>
                      <HeroButton.Label>{t('swaps.reject')}</HeroButton.Label>
                    </HeroButton>
                  </View>
                ) : null}

                {/* A sent request can be withdrawn until it is decided — including while an
                    admin has it (the server allowed that all along; this card hid the button
                    once the other volunteer had agreed). */}
                {swap.direction === 'sent' && (swap.status === 'pending' || swap.status === 'admin_pending') ? (
                  <HeroButton size="sm" variant="danger-soft" isDisabled={actioningId !== null} onPress={() => askCancel(swap.id)} accessibilityLabel={`${t('swaps.cancel')}: ${ownShift?.opportunity_title ?? ''}, ${ownWhen}`} testID={`volunteering-swap-cancel-${swap.id}`}>
                    {actioningId === swap.id ? <Spinner size="sm" /> : <HeroButton.Label>{t('swaps.cancel')}</HeroButton.Label>}
                  </HeroButton>
                ) : null}
              </HeroCard.Body>
            </HeroCard>
          );
        })
      )}
      {confirmDialog}
    </View>
  );
}

function CertificatesPanel({
  certificates,
  isLoading,
  error,
  onRefresh,
}: {
  certificates: VolunteerCertificate[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
}) {
  const { t } = useTranslation('volunteering');
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const [generating, setGenerating] = useState(false);
  const generatePending = useRef(false);
  const generateAttempt = useMutationAttempt('volunteer-certificate');

  async function handleGenerate() {
    if (generatePending.current) return;
    generatePending.current = true;
    setGenerating(true);
    try {
      await generateVolunteerCertificate(generateAttempt.keyFor({ scope: 'all' }));
      generateAttempt.clear();
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('certificates.generatedTitle'), description: t('certificates.generatedBody'), variant: 'success' });
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('certificates.generateError')), variant: 'danger' });
    } finally {
      generatePending.current = false;
      setGenerating(false);
    }
  }

  const [openingCode, setOpeningCode] = useState<string | null>(null);

  async function openCertificate(code: string) {
    if (openingCode !== null) return;
    setOpeningCode(code);
    /*
      🔴 S4-11: this opened an authenticated API URL in the system browser, which carries no
      bearer token — the member got a JSON "Unauthenticated." page instead of a certificate.
    */
    try {
      await downloadAuthenticatedFile(
        `/api/v2/volunteering/certificates/${encodeURIComponent(code)}/html`,
        `${code}.html`,
      );
    } catch (err) {
      const description = (err as Error)?.message === SHARING_UNAVAILABLE
        ? t('certificates.sharingUnavailable')
        : describeApiError(err, t('certificates.openFailed'));
      showToast({ title: t('common:errors.alertTitle'), description, variant: 'danger' });
    } finally {
      setOpeningCode(null);
    }
  }

  if (isLoading && certificates.length === 0) {
    return <ListSkeleton rows={2} testID="volunteering-certificates-skeleton" />;
  }

  return (
    <View className="gap-3">
      <RefreshFailedNotice error={error} onRetry={onRefresh} isRetrying={isLoading} testID="volunteering-certificates-error" />
      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-3 p-4">
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
            {t('certificates.description')}
          </Text>
          <HeroButton isDisabled={generating} onPress={() => void handleGenerate()}>
            {generating ? <Spinner size="sm" /> : <AccentIcon name="add-outline" size={16} />}
            <HeroButton.Label>{t('certificates.generate')}</HeroButton.Label>
          </HeroButton>
        </HeroCard.Body>
      </HeroCard>

      {!error && certificates.length === 0 ? (
        <EmptyState icon="ribbon-outline" title={t('certificates.emptyTitle')} subtitle={t('certificates.emptyHint')} />
      ) : (
        certificates.map((certificate) => {
          const start = formatDay(certificate.date_range?.start);
          const end = formatDay(certificate.date_range?.end);
          return (
            <HeroCard key={certificate.id} className="rounded-panel p-0">
              <HeroCard.Body className="gap-3 p-4">
                <View testID={`volunteering-certificate-identity-${certificate.id}`} className={`${largeText ? '' : 'flex-row items-start justify-between'} gap-3`} style={largeText ? { flexDirection: 'column' } : undefined}>
                  <View className="min-w-0 flex-1">
                    <Text className="text-base font-semibold" style={{ color: theme.text }}>
                      {t('certificates.verifiedHours', { count: certificate.total_hours })}
                    </Text>
                    <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }}>
                      {start && end ? t('certificates.dateRange', { start, end }) : t('certificates.dateUnknown')}
                    </Text>
                    <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }}>{certificate.verification_code}</Text>
                  </View>
                  {certificate.revoked_at ? <StatusChip label={t('certificates.revoked')} tone="danger" /> : null}
                </View>

                {certificate.organizations?.length ? (
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                    {certificate.organizations.map((organization) => t('certificates.organizationHours', { name: organization.name, hours: organization.hours })).join(' · ')}
                  </Text>
                ) : null}

                {/* 🔴 The server refuses to produce a withdrawn certificate, so opening it could only fail. */}
                {certificate.revoked_at ? (
                  <Text className="text-sm leading-5" style={{ color: theme.text }} testID={`volunteering-certificate-revoked-${certificate.id}`}>
                    {t('certificates.revokedNote')}
                  </Text>
                ) : (
                  <HeroButton
                    size="sm"
                    variant="secondary"
                    isDisabled={openingCode !== null}
                    onPress={() => void openCertificate(certificate.verification_code)}
                    accessibilityLabel={t('certificates.openLabel', { code: certificate.verification_code })}
                    accessibilityState={{ busy: openingCode === certificate.verification_code }}
                  >
                    {openingCode === certificate.verification_code ? <Spinner size="sm" /> : <Ionicons name="open-outline" size={16} color={primary} />}
                    <HeroButton.Label>{t('certificates.open')}</HeroButton.Label>
                  </HeroButton>
                )}
              </HeroCard.Body>
            </HeroCard>
          );
        })
      )}
    </View>
  );
}

function ExpensesPanel({
  expenses,
  organisations,
  isLoading,
  error,
  onRefresh,
  onDraftStateChange,
}: {
  expenses: VolunteerExpense[];
  organisations: VolunteeringOrganisation[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onDraftStateChange: (state: DraftState) => void;
}) {
  const { t } = useTranslation(['volunteering', 'volunteeringVolunteer']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const [selectedOrgId, setSelectedOrgId] = useState<number | null>(null);
  const [expenseType, setExpenseType] = useState<VolunteerExpenseType>('travel');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  // The server records every claim in the community's own currency, whatever is sent.
  const { tenant } = useTenant();
  const currency = tenant?.currency ?? expenses[0]?.currency;
  /*
    A receipt photo, attached the way an avatar is picked (system photo picker, no
    library permission, shrunk before upload) and sent as the multipart `receipt` field
    the website's form uses. The server accepts jpg/png/webp/pdf up to 10 MB; a photo
    picker cannot offer a PDF, so this is photos only and says so.
  */
  const [receipt, setReceipt] = useState<{ uri: string; mimeType?: string | null } | null>(null);
  const [pickingReceipt, setPickingReceipt] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitPending = useRef(false);
  const pickPending = useRef(false);
  const submitAttempt = useMutationAttempt('volunteer-expense');

  useEffect(() => {
    onDraftStateChange({
      isDirty: amount.trim() !== '' || description.trim() !== '' || receipt !== null,
      isSaving: submitting,
    });
  }, [amount, description, onDraftStateChange, receipt, submitting]);

  async function handlePickReceipt() {
    if (pickPending.current || submitting) return;
    pickPending.current = true;
    setPickingReceipt(true);
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsMultipleSelection: false,
      });
      const asset = result.canceled ? null : result.assets?.[0];
      if (!asset?.uri) return;
      if (typeof asset.fileSize === 'number' && asset.fileSize > 10 * 1024 * 1024) {
        showToast({ title: t('common:errors.alertTitle'), description: t('volunteeringVolunteer:expenses.receiptTooLarge'), variant: 'warning' });
        return;
      }
      // Shrunk, and re-encoded when the phone hands over a format the server refuses (HEIC).
      const prepared = await prepareImageForUpload(asset, { convertUnsupportedFormats: true });
      setReceipt({ uri: prepared.uri, mimeType: prepared.mimeType ?? asset.mimeType ?? null });
    } catch (err) {
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('volunteeringVolunteer:expenses.receiptPickError')), variant: 'danger' });
    } finally {
      pickPending.current = false;
      setPickingReceipt(false);
    }
  }

  useEffect(() => {
    if (selectedOrgId === null && organisations.length > 0) {
      setSelectedOrgId(organisations[0]?.id ?? null);
    }
  }, [organisations, selectedOrgId]);

  async function handleSubmit() {
    if (submitPending.current) return;
    // The shared parser: "1,5" from a German or French keypad used to be rejected outright (E/F-7).
    const parsedAmount = parseDecimalInput(amount) ?? Number.NaN;
    if (!selectedOrgId || !Number.isFinite(parsedAmount) || parsedAmount <= 0 || description.trim().length === 0) {
      showToast({ title: t('common:errors.alertTitle'), description: t('expenses.validation'), variant: 'warning' });
      return;
    }

    submitPending.current = true;
    setSubmitting(true);
    try {
      const payload = {
        organization_id: selectedOrgId,
        expense_type: expenseType,
        amount: parsedAmount,
        ...(currency ? { currency } : {}),
        description: description.trim(),
      };
      const key = submitAttempt.keyFor({ ...payload, receipt: receipt?.uri ?? null });
      if (receipt) await submitVolunteerExpenseWithReceipt(payload, receipt, key);
      else await submitVolunteerExpense(payload, key);
      submitAttempt.clear();
      setAmount('');
      setDescription('');
      setReceipt(null);
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('expenses.submittedTitle'), description: t('expenses.submittedBody'), variant: 'success' });
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('expenses.submitError')), variant: 'danger' });
    } finally {
      submitPending.current = false;
      setSubmitting(false);
    }
  }

  if (isLoading && expenses.length === 0 && organisations.length === 0) {
    return <ListSkeleton rows={2} testID="volunteering-expenses-skeleton" />;
  }

  const approved = expenses.filter((expense) => ['approved', 'paid'].includes(String(expense.status)));

  return (
    <View className="gap-4">
      <RefreshFailedNotice error={error} onRetry={onRefresh} isRetrying={isLoading} testID="volunteering-expenses-error" />
      {expenses.length > 0 ? (
        <NumberRow
          numbers={[
            { key: 'claimed', label: t('expenses.stats.claimed'), value: formatMoneyTotal(expenses, currency) },
            { key: 'approved', label: t('expenses.stats.approved'), value: formatMoneyTotal(approved, currency) },
          ]}
        />
      ) : null}

      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-4 p-4">
          <View>
            <Text className="text-base font-semibold" style={{ color: theme.text }}>
              {t('expenses.submit')}
            </Text>
            <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }}>
              {organisations.length > 0 || isLoading ? t('expenses.submitHint') : t('expenses.noOrganisations')}
            </Text>
          </View>

          {organisations.length > 0 ? (
            <>
              <ChoiceChips
                testID="volunteering-expense-organisation"
                label={t('detail.organisation')}
                selected={selectedOrgId === null ? null : String(selectedOrgId)}
                onSelect={(value) => { if (value) setSelectedOrgId(Number(value)); }}
                options={organisations.map((org) => ({ value: String(org.id), label: org.name, disabled: submitting }))}
              />
              <ChoiceChips
                testID="volunteering-expense-type"
                label={t('expenses.typeLabel')}
                selected={expenseType}
                onSelect={(value) => { if (value) setExpenseType(value); }}
                options={EXPENSE_TYPES.map((type) => ({ value: type, label: t(`expenses.types.${type}`), disabled: submitting }))}
              />
              <Input
                label={currency ? t('expenses.amountLabel', { currency }) : t('expenses.amountPlaceholder')}
                value={amount}
                onChangeText={setAmount}
                keyboardType="decimal-pad"
                containerClassName="mb-0"
                style={{ color: theme.text }}
                testID="volunteering-expense-amount"
                editable={!submitting}
              />
              <Input
                label={t('expenses.descriptionPlaceholder')}
                value={description}
                onChangeText={setDescription}
                multiline
                containerClassName="mb-0"
                className="min-h-[92px] text-base"
                style={{ color: theme.text, textAlignVertical: 'top' }}
                testID="volunteering-expense-description"
                editable={!submitting}
              />
              <View className="gap-2" testID="volunteering-expense-receipt">
                <View className={`${largeText ? '' : 'flex-row flex-wrap items-center'} gap-2`} style={largeText ? { flexDirection: 'column' } : undefined}>
                  <HeroButton
                    size="sm"
                    variant="secondary"
                    isDisabled={submitting || pickingReceipt}
                    onPress={() => void handlePickReceipt()}
                    testID="volunteering-expense-attach-receipt"
                    accessibilityState={{ busy: pickingReceipt }}
                  >
                    {pickingReceipt ? <Spinner size="sm" /> : <Ionicons name="camera-outline" size={16} color={primary} />}
                    <HeroButton.Label>{t(receipt ? 'volunteeringVolunteer:expenses.changeReceipt' : 'volunteeringVolunteer:expenses.attachReceipt')}</HeroButton.Label>
                  </HeroButton>
                  {receipt ? (
                    <HeroButton size="sm" variant="tertiary" isDisabled={submitting} onPress={() => setReceipt(null)} testID="volunteering-expense-remove-receipt">
                      <Ionicons name="close-outline" size={16} color={theme.textSecondary} />
                      <HeroButton.Label>{t('volunteeringVolunteer:expenses.removeReceipt')}</HeroButton.Label>
                    </HeroButton>
                  ) : null}
                </View>
                <Text className="text-xs leading-4" style={{ color: receipt ? theme.success : theme.textMuted }} testID="volunteering-expense-receipt-status">
                  {receipt ? t('volunteeringVolunteer:expenses.receiptAttached') : t('volunteeringVolunteer:expenses.receiptHint')}
                </Text>
              </View>
              <HeroButton isDisabled={submitting} onPress={() => void handleSubmit()}>
                {submitting ? <Spinner size="sm" /> : <HeroButton.Label>{t('expenses.submit')}</HeroButton.Label>}
              </HeroButton>
            </>
          ) : null}
        </HeroCard.Body>
      </HeroCard>

      {!error && !isLoading && expenses.length === 0 ? (
        <EmptyState icon="receipt-outline" title={t('expenses.emptyTitle')} />
      ) : (
        expenses.map((expense) => {
          const statusTone = expense.status === 'paid' || expense.status === 'approved'
            ? 'success'
            : expense.status === 'rejected' ? 'danger' : 'warning';
          return (
            <HeroCard key={expense.id} className="rounded-panel p-0">
              <HeroCard.Body className="gap-2 p-4">
                <View testID={`volunteering-expense-identity-${expense.id}`} className={`${largeText ? '' : 'flex-row items-start justify-between'} gap-3`} style={largeText ? { flexDirection: 'column' } : undefined}>
                  <View className="min-w-0 flex-1">
                    <Text className="text-base font-semibold" style={{ color: theme.text }}>
                      {formatMoney(expense.amount, expense.currency)}
                    </Text>
                    <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 2}>
                      {expense.description}
                    </Text>
                  </View>
                  <StatusChip label={t(`expenses.status.${expense.status}`, { defaultValue: String(expense.status) })} tone={statusTone} />
                </View>
                <Text className="text-xs" style={{ color: theme.textMuted }}>
                  {t(`expenses.types.${expense.expense_type}`)} · {formatDate(expense.submitted_at) ?? t('expenses.dateUnknown')}
                </Text>
                {(expense as VolunteerExpense & { has_receipt?: boolean }).has_receipt ? (
                  <Text className="text-xs" style={{ color: theme.textSecondary }} testID={`volunteering-expense-has-receipt-${expense.id}`}>
                    {t('volunteeringVolunteer:expenses.hasReceipt')}
                  </Text>
                ) : null}
              </HeroCard.Body>
            </HeroCard>
          );
        })
      )}
    </View>
  );
}

function DonationsPanel({
  givingDays,
  donations,
  isLoading,
  error,
  onRefresh,
  onDraftStateChange,
}: {
  givingDays: VolunteerGivingDay[];
  donations: VolunteerDonation[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onDraftStateChange: (state: DraftState) => void;
}) {
  const { t } = useTranslation(['volunteering', 'volunteeringVolunteer']);
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { tenant } = useTenant();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const openExternalUrl = useOpenExternalUrl();
  /*
    Card payments are deliberately NOT taken in the app (no Stripe here). The website's
    Donations tab has the card form, so the app sends the member there in their browser
    — one of the external destinations the handoff allows. Only when the community has a
    slug to build the address from.
  */
  const cardDonationUrl = tenant?.slug ? buildWebUrl(tenant.slug, '/volunteering?tab=donations') : null;
  const [selectedDayId, setSelectedDayId] = useState<number | null>(null);
  const [amount, setAmount] = useState('');
  /*
    🔴 The community's own currency, not a box that started at EUR. The server refuses a pledge
    in any other, so in a community that uses pounds every pledge failed until the member
    worked out that the box had to say GBP.
  */
  const currency = tenant?.currency ?? donations[0]?.currency;
  const [message, setMessage] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitPending = useRef(false);
  const submitAttempt = useMutationAttempt('volunteer-donation');

  useEffect(() => {
    onDraftStateChange({
      isDirty: amount.trim() !== '' || message.trim() !== '' || anonymous || selectedDayId !== null,
      isSaving: submitting,
    });
  }, [amount, anonymous, message, onDraftStateChange, selectedDayId, submitting]);

  async function handleSubmit() {
    if (submitPending.current) return;
    // The shared parser: "1,5" from a German or French keypad used to be rejected outright (E/F-7).
    const parsedAmount = parseDecimalInput(amount) ?? Number.NaN;
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      showToast({ title: t('common:errors.alertTitle'), description: t('donations.validation'), variant: 'warning' });
      return;
    }
    submitPending.current = true;
    setSubmitting(true);
    try {
      const payload = {
        giving_day_id: selectedDayId,
        amount: parsedAmount,
        ...(currency ? { currency } : {}),
        payment_method: 'bank_transfer',
        message: message.trim() || null,
        is_anonymous: anonymous,
      };
      await submitVolunteerDonation(payload, submitAttempt.keyFor(payload));
      submitAttempt.clear();
      setAmount('');
      setMessage('');
      // Put back as they were: left set, they counted as an unsaved draft and asked about it on leaving.
      setAnonymous(false);
      setSelectedDayId(null);
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      /*
        🔴 Say so. A recorded donation is a PLEDGE — the server stores it as `pending` until
        someone confirms the money arrived — so the campaign totals on this very screen
        cannot move, and the pledge itself only appears in a list below the form. Measured
        on a device on 2026-08-24: `POST /v2/volunteering/donations` returned 201, the form
        cleared, "raised" stayed at €0.00 and 0 donors, and nothing said the pledge had been
        taken. A member who does not scroll has no way to tell it worked, which is the same
        shape as a success that reads as a failure.
      */
      showToast({
        title: t('donations.submitSuccessTitle'),
        description: t('donations.submitSuccess'),
        variant: 'success',
      });
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('donations.submitError')), variant: 'danger' });
    } finally {
      submitPending.current = false;
      setSubmitting(false);
    }
  }

  if (isLoading && givingDays.length === 0 && donations.length === 0) {
    return <ListSkeleton rows={2} testID="volunteering-donations-skeleton" />;
  }

  const raised = givingDays.reduce((sum, day) => sum + Number(day.raised_amount ?? 0), 0);
  const donorCount = givingDays.reduce((sum, day) => sum + Number(day.donor_count ?? 0), 0);

  return (
    <View className="gap-4">
      <RefreshFailedNotice error={error} onRetry={onRefresh} isRetrying={isLoading} testID="volunteering-donations-error" />
      {givingDays.length > 0 ? (
        <NumberRow
          numbers={[
            { key: 'raised', label: t('donations.stats.raised'), value: formatMoney(raised, currency) },
            { key: 'donors', label: t('donations.stats.donors'), value: String(donorCount) },
          ]}
        />
      ) : null}

      {givingDays.length > 0 ? (
        <View className="gap-3">
          <PanelHeading>{t('donations.activeGivingDays')}</PanelHeading>
          {givingDays.map((day) => {
            const goal = Number(day.goal_amount ?? 0);
            const current = Number(day.raised_amount ?? 0);
            const pct = goal > 0 ? Math.min(100, Math.round((current / goal) * 100)) : 0;
            return (
              <HeroCard key={day.id} className="rounded-panel p-0">
                <HeroCard.Body className="gap-3 p-4">
                  <View testID={`volunteering-giving-day-identity-${day.id}`} className={`${largeText ? '' : 'flex-row items-start justify-between'} gap-3`} style={largeText ? { flexDirection: 'column' } : undefined}>
                    <View className="min-w-0 flex-1">
                      <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 2}>{day.title}</Text>
                      {day.description ? (
                        <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 2}>{day.description}</Text>
                      ) : null}
                    </View>
                    <Chip size={largeText ? 'md' : 'sm'} variant="secondary"><Chip.Label>{t('donations.progress', { percent: pct })}</Chip.Label></Chip>
                  </View>
                  <View className="h-2 overflow-hidden rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
                    <View className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: primary }} />
                  </View>
                  <Text className="text-xs" style={{ color: theme.textMuted }}>
                    {t('donations.raisedOfGoal', { raised: formatMoney(current, currency), goal: formatMoney(goal, currency) })}
                  </Text>
                  <HeroButton
                    size="sm"
                    variant={selectedDayId === day.id ? 'primary' : 'secondary'}
                    isDisabled={submitting}
                    accessibilityLabel={`${selectedDayId === day.id ? t('donations.selected') : t('donations.selectCampaign')}: ${day.title}`}
                    accessibilityState={{ selected: selectedDayId === day.id }}
                    onPress={() => setSelectedDayId(selectedDayId === day.id ? null : day.id)}
                  >
                    <HeroButton.Label>{selectedDayId === day.id ? t('donations.selected') : t('donations.selectCampaign')}</HeroButton.Label>
                  </HeroButton>
                </HeroCard.Body>
              </HeroCard>
            );
          })}
        </View>
      ) : null}

      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-4 p-4">
          <View>
            <Text className="text-base font-semibold" style={{ color: theme.text }}>{t('donations.makeDonation')}</Text>
            <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }}>{t('donations.makeDonationHint')}</Text>
          </View>
          <Input
            label={currency ? t('expenses.amountLabel', { currency }) : t('donations.amountPlaceholder')}
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            containerClassName="mb-0"
            style={{ color: theme.text }}
            testID="volunteering-donation-amount"
            editable={!submitting}
          />
          <Input
            label={t('donations.messagePlaceholder')}
            value={message}
            onChangeText={setMessage}
            multiline
            containerClassName="mb-0"
            className="min-h-[86px] text-base"
            style={{ color: theme.text, textAlignVertical: 'top' }}
            testID="volunteering-donation-message"
            editable={!submitting}
          />
          {/* A switch that says what it does: the old button read "Show my name" while it was off. */}
          <Toggle label={t('donations.anonymous_toggle')} value={anonymous} onValueChange={setAnonymous} disabled={submitting} />
          <HeroButton isDisabled={submitting} onPress={() => void handleSubmit()}>
            {submitting ? <Spinner size="sm" /> : <HeroButton.Label>{t('donations.confirm')}</HeroButton.Label>}
          </HeroButton>
        </HeroCard.Body>
      </HeroCard>

      {cardDonationUrl ? (
        <HeroCard className="rounded-panel p-0" testID="volunteering-donate-by-card">
          <HeroCard.Body className="gap-3 p-4">
            <View>
              <Text className="text-base font-semibold" style={{ color: theme.text }}>{t('volunteeringVolunteer:donations.cardHeading')}</Text>
              <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }}>{t('volunteeringVolunteer:donations.cardBody')}</Text>
            </View>
            <HeroButton
              variant="secondary"
              onPress={() => void openExternalUrl(cardDonationUrl)}
              accessibilityLabel={t('volunteeringVolunteer:donations.cardLabel')}
              testID="volunteering-donate-by-card-button"
            >
              <Ionicons name="card-outline" size={16} color={primary} />
              <HeroButton.Label>{t('volunteeringVolunteer:donations.cardButton')}</HeroButton.Label>
            </HeroButton>
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {!error && !isLoading && donations.length === 0 ? (
        <EmptyState icon="heart-outline" title={t('donations.emptyTitle')} />
      ) : (
        donations.map((donation) => (
          <HeroCard key={donation.id} className="rounded-panel p-0">
            <HeroCard.Body className="gap-2 p-4">
              <View testID={`volunteering-donation-identity-${donation.id}`} className={`${largeText ? '' : 'flex-row items-start justify-between'} gap-3`} style={largeText ? { flexDirection: 'column' } : undefined}>
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-semibold" style={{ color: theme.text }}>
                    {formatMoney(donation.amount, donation.currency)}
                  </Text>
                  {donation.message ? (
                    <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={largeText ? 0 : 2}>{donation.message}</Text>
                  ) : null}
                </View>
                <StatusChip label={t(`donations.status.${donation.status}`, { defaultValue: String(donation.status) })} tone={donation.status === 'completed' ? 'success' : donation.status === 'failed' ? 'danger' : donation.status === 'refunded' ? 'default' : 'warning'} />
              </View>
              <Text className="text-xs" style={{ color: theme.textMuted }}>
                {formatDate(donation.created_at) ?? t('expenses.dateUnknown')}
              </Text>
            </HeroCard.Body>
          </HeroCard>
        ))
      )}
    </View>
  );
}

function HoursPanel({
  summary,
  organisations,
  isLoading,
  error,
  onRefresh,
  onDraftStateChange,
}: {
  summary: VolunteerHoursSummary | null;
  organisations: VolunteeringOrganisation[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
  onDraftStateChange: (state: DraftState) => void;
}) {
  const { t } = useTranslation('volunteering');
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const [selectedOrgId, setSelectedOrgId] = useState<number | null>(null);
  const [hours, setHours] = useState('');
  const [description, setDescription] = useState('');
  const [logging, setLogging] = useState(false);
  const logPending = useRef(false);
  const logAttempt = useMutationAttempt('volunteer-hours');
  /*
    🔴 The date the work was done, not the date it is being recorded.

    This was hard-coded to today, so a volunteer who worked yesterday evening and opened
    the app the next morning could not record it AT ALL — there was no field to change.
    The website's form has had an editable date, defaulting to today, all along. Found by
    the 2026-09-07 audit (E/F-6). Picked from a calendar that ends today; a future date is
    still refused before the request is sent.
  */
  const [workedOn, setWorkedOn] = useState(() =>
    eventIsoToLocalInput(new Date().toISOString(), localEventTimeZone()).slice(0, 10),
  );
  const initialWorkedOn = useRef(workedOn);

  useEffect(() => {
    onDraftStateChange({
      isDirty: hours.trim() !== '' || description.trim() !== '' || workedOn !== initialWorkedOn.current,
      isSaving: logging,
    });
  }, [description, hours, logging, onDraftStateChange, workedOn]);

  useEffect(() => {
    if (selectedOrgId === null && organisations.length > 0) {
      setSelectedOrgId(organisations[0]?.id ?? null);
    }
  }, [organisations, selectedOrgId]);

  async function handleLogHours() {
    if (logPending.current) return;
    // The shared parser: "1,5" from a German or French keypad used to be rejected outright (E/F-7).
    const parsedHours = parseDecimalInput(hours) ?? Number.NaN;
    if (!selectedOrgId || !Number.isFinite(parsedHours) || parsedHours <= 0) {
      showToast({ title: t('common:errors.alertTitle'), description: t('hoursRequired'), variant: 'warning' });
      return;
    }

    // 🔴 S4-15: the default is the LOCAL date. A volunteer logging at 00:30 local in UTC+1
    // used to record YESTERDAY, and the server's "already logged for this date" refusal
    // then fired on the wrong day. The member can now change it, so it is validated.
    const today = eventIsoToLocalInput(new Date().toISOString(), localEventTimeZone()).slice(0, 10);
    const date = workedOn.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(new Date(`${date}T00:00:00`).getTime())) {
      showToast({ title: t('common:errors.alertTitle'), description: t('hoursDateInvalid'), variant: 'warning' });
      return;
    }
    if (date > today) {
      showToast({ title: t('common:errors.alertTitle'), description: t('hoursDateFuture'), variant: 'warning' });
      return;
    }

    logPending.current = true;
    setLogging(true);
    try {
      const payload = {
        organization_id: selectedOrgId,
        date,
        hours: parsedHours,
        description: description.trim() || undefined,
      };
      await logVolunteerHours(payload, logAttempt.keyFor(payload));
      logAttempt.clear();
      setHours('');
      setDescription('');
      setWorkedOn(today);
      onRefresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      /*
        🔴 Say what happened, and say that it is not credits yet.

        The fields cleared, a haptic fired, and nothing was said. The only signal was the
        "Pending" tile quietly incrementing after eight parallel refetches, and nothing
        anywhere told the member the organisation has to verify the hours before they
        become time credits (E/F-6). The website has said so all along.
      */
      showToast({
        title: t('hoursLoggedTitle'),
        description: t('hoursLoggedMessage'),
        variant: 'success',
      });
    } catch (error) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      // 🔴 Show the server's reason. It answers this one precisely — "You have already
      // logged hours for this organization and date" — and the generic fallback told a
      // member nothing, so they would simply try again. See lib/api/describeApiError.ts.
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(error, t('hoursLogError')),
        variant: 'danger',
      });
    } finally {
      logPending.current = false;
      setLogging(false);
    }
  }

  if (isLoading && !summary && organisations.length === 0) {
    return <ListSkeleton rows={2} testID="volunteering-hours-skeleton" />;
  }

  const verified = summary?.total_verified ?? 0;
  const pending = summary?.total_pending ?? 0;
  const declined = summary?.total_declined ?? 0;

  return (
    <View className="gap-4">
      <RefreshFailedNotice error={error} onRetry={onRefresh} isRetrying={isLoading} testID="volunteering-hours-error" />
      {summary ? (
        <NumberRow
          testID="volunteering-hours-numbers"
          numbers={[
            { key: 'verified', label: t('hoursStats.verified'), value: String(verified) },
            { key: 'pending', label: t('hoursStats.pending'), value: String(pending) },
            { key: 'declined', label: t('hoursStats.declined'), value: String(declined) },
          ]}
        />
      ) : null}

      <HeroCard className="rounded-panel p-0">
        <HeroCard.Body className="gap-4 p-4">
          <View>
            <Text className="text-base font-semibold" style={{ color: theme.text }}>
              {t('logHours')}
            </Text>
            <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }}>
              {organisations.length > 0 || isLoading ? t('logHoursHint') : t('noLoggableOrganisations')}
            </Text>
          </View>

          {organisations.length > 0 ? (
            <>
              <ChoiceChips
                testID="volunteering-hours-organisation"
                label={t('detail.organisation')}
                selected={selectedOrgId === null ? null : String(selectedOrgId)}
                onSelect={(value) => { if (value) setSelectedOrgId(Number(value)); }}
                options={organisations.map((org) => ({ value: String(org.id), label: org.name, disabled: logging }))}
              />
              <WorkedOnField value={workedOn} onChange={setWorkedOn} disabled={logging} />
              <Input
                label={t('hoursPlaceholder')}
                value={hours}
                onChangeText={setHours}
                keyboardType="decimal-pad"
                containerClassName="mb-0"
                style={{ color: theme.text }}
                testID="volunteering-hours-amount"
                editable={!logging}
              />
              <Input
                label={t('hoursDescriptionPlaceholder')}
                value={description}
                onChangeText={setDescription}
                multiline
                containerClassName="mb-0"
                className="min-h-[92px] text-base"
                style={{ color: theme.text, textAlignVertical: 'top' }}
                testID="volunteering-hours-description"
                editable={!logging}
              />
              <HeroButton isDisabled={logging} onPress={() => void handleLogHours()}>
                {logging ? <Spinner size="sm" /> : <HeroButton.Label>{t('submitHours')}</HeroButton.Label>}
              </HeroButton>
            </>
          ) : null}
        </HeroCard.Body>
      </HeroCard>

      {summary?.by_organization?.length ? (
        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>
              {t('byOrganisation')}
            </Text>
            {summary.by_organization.map((item) => (
              <View key={item.name} className={`${largeText ? '' : 'flex-row items-center justify-between'} gap-3`} style={largeText ? { flexDirection: 'column' } : undefined}>
                <Text className="min-w-0 flex-1 text-sm" style={{ color: theme.text }} numberOfLines={largeText ? 0 : 1}>
                  {item.name}
                </Text>
                <Text className="text-sm font-semibold" style={{ color: theme.text }}>
                  {t('hoursValue', { count: item.hours })}
                </Text>
              </View>
            ))}
          </HeroCard.Body>
        </HeroCard>
      ) : null}
    </View>
  );
}

/** How long after a shift its check-in code stays to hand. */
const CODE_KEPT_MS = 24 * 60 * 60_000;

/** Away longer than this, a member is shown what is new rather than where they were. */
const FRESH_FOR_MS = 10 * 60_000;

/** Each answer carries the search it answers. */
type OpportunitiesPage = VolunteeringResponse & { search: string };

function extractOpportunities(response: OpportunitiesPage) {
  return { items: response.data, cursor: response.meta.cursor, hasMore: response.meta.has_more };
}

function VolunteeringScreen() {
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}`}>
      <VolunteeringScreenInner />
    </ModalErrorBoundary>
  );
}

function VolunteeringScreenInner() {
  const { t } = useTranslation(['volunteering', 'common', 'organisations']);
  const { tenant, hasFeature } = useTenant();
  const params = useLocalSearchParams<{ tab?: string; submitted?: string }>();
  /*
    🔴 Registering an organisation replaced this screen with itself, carrying
    `tab=organisations&submitted=<id>`. If it was already mounted — and it always is, because
    Register is reached from this very tab — React reuses the instance, and the organisations
    fetch has an empty dependency list, so it never asked again. The member landed on a list
    that did not contain the organisation they had just created and had no way to tell
    whether it had worked. Carrying the id into the deps makes the arrival a refetch.
  */
  const submittedOrganisationId = typeof params.submitted === 'string' ? params.submitted : '';
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const primary = usePrimaryColor();
  const theme = useTheme();
  /**
   * 🔴 Every tab, not just one. This read `params.tab === 'organisations' ? … :
   * 'opportunities'`, so of the nine tabs a link could name, eight silently landed on
   * Opportunities — including `?tab=hours`, which is where a volunteer records the hours
   * they worked. Verified on a device on 2026-08-20: `nexus://volunteering?tab=hours`
   * opened Opportunities and gave no hint that it had ignored the request.
   *
   * Validated against TAB_KEYS rather than cast, so an unknown value still falls back to
   * Opportunities instead of leaving the screen on a tab that does not exist.
   */
  const resolveTab = useCallback(
    (raw: string | undefined): TabKey | null => (TAB_KEYS.includes(raw as TabKey) ? (raw as TabKey) : null),
    [],
  );
  /*
    🔴 `useParamTab`, not `useState(() => …)`. A link naming a tab has to work when this
    screen is ALREADY OPEN: expo-router updates the parameters without remounting, so a
    once-only initial value left the member on whichever tab they were already looking at.
    Measured again on a device on 2026-08-24 — `volunteering?tab=donations` opened
    Opportunities — which is the half of journey 7.2 that stayed broken after the hook was
    written for `jobs`. A member's own tap still wins; see the hook's own note.
  */
  const [activeTab, setActiveTab] = useParamTab<TabKey>(params.tab, resolveTab, 'opportunities');
  const [hoursDraft, setHoursDraft] = useState<DraftState>({ isDirty: false, isSaving: false });
  const [expensesDraft, setExpensesDraft] = useState<DraftState>({ isDirty: false, isSaving: false });
  const [donationsDraft, setDonationsDraft] = useState<DraftState>({ isDirty: false, isSaving: false });
  const updateHoursDraft = useCallback((state: DraftState) => setHoursDraft((current) => (
    current.isDirty === state.isDirty && current.isSaving === state.isSaving ? current : state
  )), []);
  const updateExpensesDraft = useCallback((state: DraftState) => setExpensesDraft((current) => (
    current.isDirty === state.isDirty && current.isSaving === state.isSaving ? current : state
  )), []);
  const updateDonationsDraft = useCallback((state: DraftState) => setDonationsDraft((current) => (
    current.isDirty === state.isDirty && current.isSaving === state.isSaving ? current : state
  )), []);
  const { confirm: confirmDraftLeave, confirmDialog: draftLeaveDialog } = useConfirm();
  const hasMemberDraft = hoursDraft.isDirty || expensesDraft.isDirty || donationsDraft.isDirty;
  const isMemberDraftSaving = hoursDraft.isSaving || expensesDraft.isSaving || donationsDraft.isSaving;

  useUnsavedChangesGuard({
    isDirty: hasMemberDraft,
    isSaving: isMemberDraftSaving,
    confirm: confirmDraftLeave,
    title: t('common:unsavedChanges.title'),
    message: t('common:unsavedChanges.message'),
    discardLabel: t('common:unsavedChanges.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  /*
    The effect that used to live here applied the parameter ONCE, via a `hasHonouredLink`
    ref. That was written because a deep-linked screen mounts before expo-router populates
    the parameters, so a `useState` initialiser always saw `undefined` — true, and worth
    keeping in mind. But once-only means a SECOND link naming a different tab does nothing
    while the screen is open. `useParamTab` applies the parameter whenever its raw value
    changes, and only then, which honours a late arrival and a later link without ever
    undoing a member's own tap.
  */
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search.trim(), 350);
  const [failure, setFailure] = useState<{ search: string; page: 'first' | 'next' } | null>(null);
  const currentSearch = useRef(debouncedSearch);
  useEffect(() => { currentSearch.current = debouncedSearch; }, [debouncedSearch]);

  const fetchFn = useCallback(
    async (cursor: string | null): Promise<OpportunitiesPage> => {
      try {
        return { ...await getOpportunities(cursor, debouncedSearch || undefined), search: debouncedSearch };
      } catch (err) {
        if (currentSearch.current === debouncedSearch) setFailure({ search: debouncedSearch, page: cursor === null ? 'first' : 'next' });
        throw err;
      }
    },
    [debouncedSearch],
  );

  const opportunitiesApi = usePaginatedApi<VolunteerOpportunity, OpportunitiesPage>(fetchFn, extractOpportunities, [debouncedSearch]);
  // The hook asks just AFTER the screen has drawn the new search, so an answer to another
  // search, or its error, counts as still loading (as on Listings).
  const isAnswered = opportunitiesApi.response?.search === debouncedSearch;
  const opportunities = isAnswered ? opportunitiesApi.items : [];
  const opportunitiesError = failure?.search === debouncedSearch ? opportunitiesApi.error : null;
  const opportunitiesLoading = opportunitiesApi.isLoading || (!isAnswered && !opportunitiesError);
  const nextPageFailed = Boolean(opportunitiesError) && failure?.page === 'next';

  /*
    A community can switch each section off, and the website hides it. The app hid only the
    ones in the More list, so a member could open Expenses where nobody handles them.
    Organisations has no switch of its own: it follows the community's Organisations feature,
    and the server refuses "my organisations" without it.
  */
  const config = tenant?.volunteering_config;
  const organisationsOn = hasFeature('organisations');
  const sectionOn = useCallback((key: TabKey): boolean => {
    switch (key) {
      case 'opportunities': return volunteerSwitchOn(config, 'tab_opportunities');
      case 'applications': return volunteerSwitchOn(config, 'tab_applications');
      case 'hours': return volunteerSwitchOn(config, 'tab_hours');
      case 'swaps': return volunteerSwitchOn(config, 'tab_swaps');
      case 'certificates': return volunteerSwitchOn(config, 'tab_certificates');
      case 'expenses': return volunteerSwitchOn(config, 'tab_expenses') && volunteerSwitchOn(config, 'expenses_enabled');
      case 'donations': return volunteerSwitchOn(config, 'tab_donations');
      case 'organisations': return organisationsOn;
      default: return true;
    }
  }, [config, organisationsOn]);

  /*
    Each section asks for its own data the first time it is opened. All ten used to ask as the
    page opened, and again on every pull.
  */
  const [openedTabs, setOpenedTabs] = useState<ReadonlySet<TabKey>>(() => new Set([activeTab]));
  useEffect(() => {
    setOpenedTabs((current) => (current.has(activeTab) ? current : new Set([...current, activeTab])));
  }, [activeTab]);
  const needs = (...keys: TabKey[]) => ({ enabled: isAuthenticated && keys.some((key) => key === activeTab || openedTabs.has(key)) });

  /*
    🔴 Only the Opportunities tab paged. Applications, shifts, my organisations, expenses
    and donations each asked for one page of twenty and stopped, though every one of those
    endpoints accepts a `cursor` and answers with the next one — so a volunteer with more
    than twenty applications could not see their oldest, and an organiser's expense list
    ended without saying so. Audit 2026-09-07, fixed 2026-09-09.

    🔴 One list on this screen is deliberately NOT paged, because the SERVER does not
    offer it: `VolunteerCertificateController::myCertificates` calls
    `getUserCertificates($userId)` with no filters even though the service supports a
    cursor. Adding a "Load more" there would be a button that cannot work; it needs an
    API change first. (Swaps were in that list too, but `GET /v2/volunteering/swaps`
    has answered with `meta.cursor` / `meta.has_more` since September 2026, and this
    screen kept reading one page of twenty and stopping until 19 Oct 2026.)
  */
  const applicationsApi = usePaginatedApi<VolunteerApplication, VolunteerApplicationsResponse>(
    (cursor) => getMyApplications(undefined, cursor),
    // `Array.isArray` rather than `?? []`: this endpoint puts the list at the top level,
    // and the screen must never hand a non-array to a renderer. The unpaged code checked
    // the same thing.
    (response) => ({ items: Array.isArray(response.data) ? response.data : [], cursor: response.meta?.cursor ?? null, hasMore: Boolean(response.meta?.has_more) }),
    [],
    needs('applications', 'hours', 'expenses'),
  );
  const shiftsApi = usePaginatedApi<VolunteerShiftRegistration, MyShiftsResponse>(
    (cursor) => getMyShifts(cursor),
    (response) => ({ items: Array.isArray(response.data?.items) ? response.data.items : [], cursor: response.data?.cursor ?? null, hasMore: Boolean(response.data?.has_more) }),
    [],
    needs('shifts'),
  );
  const hoursApi = useApi<{ data: VolunteerHoursSummary }>(() => getHoursSummary(), [], needs('hours'));
  const organisationsApi = usePaginatedApi<VolunteeringOrganisation, MyOrganisationsResponse>(
    (cursor) => getMyOrganisations(cursor),
    (response) => ({ items: Array.isArray(response.data) ? response.data : [], cursor: response.meta?.cursor ?? null, hasMore: Boolean(response.meta?.has_more) }),
    [submittedOrganisationId],
    { enabled: isAuthenticated && organisationsOn },
  );
  const certificatesApi = useApi<VolunteerCertificatesResponse>(() => getVolunteerCertificates(), [], needs('certificates'));
  const expensesApi = usePaginatedApi<VolunteerExpense, VolunteerExpensesResponse>(
    (cursor) => getVolunteerExpenses(cursor),
    (response) => ({
      items: Array.isArray(response.data?.items) ? response.data.items
        : Array.isArray(response.data?.expenses) ? response.data.expenses : [],
      cursor: response.data?.cursor ?? null,
      hasMore: Boolean(response.data?.has_more),
    }),
    [],
    needs('expenses'),
  );
  const givingDaysApi = useApi<VolunteerGivingDaysResponse>(() => getVolunteerGivingDays(), [], needs('donations'));
  const donationsApi = usePaginatedApi<VolunteerDonation, VolunteerDonationsResponse>(
    (cursor) => getVolunteerDonations(cursor),
    // This endpoint answers with `next_cursor` alone — null means there is no more.
    (response) => ({
      items: Array.isArray(response.data?.items) ? response.data.items : [],
      cursor: response.data?.next_cursor != null ? String(response.data.next_cursor) : null,
      hasMore: response.data?.next_cursor != null,
    }),
    [],
    needs('donations'),
  );
  const swapsApi = usePaginatedApi<VolunteerShiftSwap, VolunteerShiftSwapsResponse>(
    (cursor) => getShiftSwaps('all', cursor),
    // The server answers with a flat `data` array; the older `{ swaps: [] }` shape is
    // still accepted so a cached or older response cannot blank the tab.
    (response) => ({
      items: Array.isArray(response.data) ? response.data
        : Array.isArray(response.data?.swaps) ? response.data.swaps : [],
      cursor: response.meta?.cursor ?? null,
      hasMore: Boolean(response.meta?.has_more),
    }),
    [],
    needs('swaps'),
  );

  // Waiting for its first answer counts as loading, or a section says "nothing here" for a moment.
  const waiting = (api: { isLoading: boolean; response: unknown; error: string | null }) =>
    api.isLoading || (isAuthenticated && api.response === null && !api.error);
  const waitingFor = (api: { isLoading: boolean; data: unknown; error: string | null }) =>
    api.isLoading || (isAuthenticated && api.data === null && !api.error);
  const organisationsWaiting = organisationsOn && waiting(organisationsApi);
  const organisationsError = organisationsOn ? organisationsApi.error : null;

  /*
    What a pull, or coming back to the page, loads again: the section on screen, with the lists
    it is built from. `refresh` does nothing for a section that was never opened.
  */
  const refreshSection = (tab: TabKey) => {
    switch (tab) {
      // The organisations decide whether the create button is there.
      case 'opportunities': opportunitiesApi.refresh(); organisationsApi.refresh(); break;
      case 'applications': applicationsApi.refresh(); break;
      case 'shifts': shiftsApi.refresh(); break;
      case 'swaps': swapsApi.refresh(); shiftsApi.refresh(); break;
      case 'hours': hoursApi.refresh(); applicationsApi.refresh(); organisationsApi.refresh(); break;
      case 'certificates': certificatesApi.refresh(); break;
      case 'expenses': expensesApi.refresh(); applicationsApi.refresh(); organisationsApi.refresh(); break;
      case 'donations': givingDaysApi.refresh(); donationsApi.refresh(); break;
      case 'organisations': organisationsApi.refresh(); break;
      default: break;
    }
  };

  /*
    Coming back keeps the member's place in the list of opportunities (as on Listings): it loads
    again only when one was made or changed, or after a long time away. Applying on the
    opportunity's page changes the one card (S4-09). The member's own lists are short and are
    asked for again. Through a ref, so that changing section does not run it.
  */
  const onReturn = useRef<(awayLong: boolean) => void>(() => undefined);
  const seenVersion = useRef(opportunitiesVersion());
  const behind = useRef(new Set<TabKey>());
  onReturn.current = (awayLong) => {
    const stale = seenVersion.current !== opportunitiesVersion();
    seenVersion.current = opportunitiesVersion();
    if (stale || awayLong) refreshSection('opportunities');
    if (activeTab !== 'opportunities') refreshSection(activeTab);
    // The others load again when they are next opened: a member who applied on the
    // opportunity's page has to find it in Applications.
    behind.current = new Set([...openedTabs].filter((tab) => tab !== activeTab && tab !== 'opportunities'));
  };
  const leftAt = useRef<number | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (leftAt.current !== null) onReturn.current(Date.now() - leftAt.current > FRESH_FOR_MS);
      return () => { leftAt.current = Date.now(); };
    }, []),
  );

  const onSectionShown = useRef<() => void>(() => undefined);
  onSectionShown.current = () => {
    if (behind.current.delete(activeTab)) refreshSection(activeTab);
    // One list holds every section, so the next one would open part-way down.
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  };
  const listRef = useRef<FlatList<VolunteerOpportunity>>(null);
  useEffect(() => { onSectionShown.current(); }, [activeTab]);

  const mutateOpportunities = opportunitiesApi.mutateItems;
  useEffect(() => onApplied((opportunityId, applied) => {
    mutateOpportunities((rows) => rows.map((row) => (row.id === opportunityId ? { ...row, has_applied: applied } : row)));
  }), [mutateOpportunities]);

  /*
    🔴 S4-27: the pull indicator followed the Opportunities list on every one of the nine
    tabs, so a pull on any other tab showed nothing while its requests ran. It follows
    whichever tab is on screen, and only once that tab already has something to redraw.
  */
  const activeTabIsLoading = (
    activeTab === 'opportunities' ? opportunitiesLoading && opportunities.length > 0
      : activeTab === 'applications' ? applicationsApi.isLoading && applicationsApi.items.length > 0
      : activeTab === 'shifts' ? shiftsApi.isLoading && shiftsApi.items.length > 0
      : activeTab === 'hours' ? hoursApi.isLoading && Boolean(hoursApi.data)
      : activeTab === 'organisations' ? organisationsApi.isLoading && organisationsApi.items.length > 0
      : activeTab === 'certificates' ? certificatesApi.isLoading && Boolean(certificatesApi.data)
      : activeTab === 'expenses' ? expensesApi.isLoading && expensesApi.items.length > 0
      : activeTab === 'donations' ? donationsApi.isLoading && donationsApi.items.length > 0
      : activeTab === 'swaps' ? swapsApi.isLoading && swapsApi.items.length > 0
      : false
  );

  const applications = applicationsApi.items;
  const shifts = shiftsApi.items;
  const summary = hoursApi.data?.data ?? null;
  const organisations = organisationsApi.items;
  const certificatesPayload = certificatesApi.data?.data.items;
  const certificates = Array.isArray(certificatesPayload) ? certificatesPayload : [];
  const expenses = expensesApi.items;
  const givingDaysPayload = givingDaysApi.data?.data;
  const givingDays = Array.isArray(givingDaysPayload) ? givingDaysPayload : [];
  const donations = donationsApi.items;
  const swaps = swapsApi.items;
  const loggableOrganisations = useMemo(
    () => getLoggableOrganisations(organisations, applications),
    [applications, organisations],
  );

  // The strip holds what most volunteers use; the other sections open from More.
  const tabs: { key: TabKey; label: string; requiresAuth?: boolean }[] = useMemo(() => [
    { key: 'opportunities', label: t('tabs.opportunities') },
    { key: 'applications', label: t('tabs.applications'), requiresAuth: true },
    { key: 'shifts', label: t('tabs.shifts'), requiresAuth: true },
    { key: 'hours', label: t('tabs.hours'), requiresAuth: true },
    { key: 'swaps', label: t('tabs.swaps'), requiresAuth: true },
    { key: 'certificates', label: t('tabs.certificates'), requiresAuth: true },
    { key: 'expenses', label: t('tabs.expenses'), requiresAuth: true },
    { key: 'donations', label: t('tabs.donations'), requiresAuth: true },
    { key: 'organisations', label: t('tabs.organisations'), requiresAuth: true },
    { key: 'tools', label: t('tabs.more'), requiresAuth: true },
  ], [t]);

  const visibleTabs = useMemo(
    () => tabs.filter((tab) => (!tab.requiresAuth || isAuthenticated) && sectionOn(tab.key)),
    [isAuthenticated, sectionOn, tabs],
  );

  /*
    🔴 This is what actually swallowed a `?tab=` link, and the hook alone did not fix it.

    Eight of the nine tabs need a signed-in member, and the session is restored from device
    storage AFTER the first render — so for a moment `isAuthenticated` is false and only
    "Opportunities" is visible. This effect then judged the requested tab unreachable and
    reset it, before the session had loaded. By the time the member was signed in and the
    tab existed, the parameter had not changed, so nothing re-applied it. Measured on a
    device on 2026-08-24: a cold start on `volunteering?tab=donations` landed on
    Opportunities every time, with the intent mapper proven correct and the tab valid.

    Waiting for the session to be known costs nothing — the tab strip is already rendering
    — and it is the difference between honouring a link and quietly ignoring it.
  */
  useEffect(() => {
    if (isAuthLoading) return;
    if (!visibleTabs.some((tab) => tab.key === activeTab)) {
      setActiveTab(visibleTabs[0]?.key ?? 'opportunities');
    }
  }, [activeTab, visibleTabs, isAuthLoading, setActiveTab]);

  const stripTabs = visibleTabs.filter((tab) => !MORE_TABS.includes(tab.key));
  const moreSections = visibleTabs.filter((tab) => MORE_TABS.includes(tab.key)).map((tab) => tab.key);
  const inMore = MORE_TABS.includes(activeTab);
  // Opened from the More list, Back returns to that list. Opened by a link, it leaves the page.
  const [openedFromMore, setOpenedFromMore] = useState(false);
  const selectTab = (key: TabKey, fromMore = false) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setOpenedFromMore(fromMore);
    setActiveTab(key);
  };
  const findOpportunities = sectionOn('opportunities') ? () => selectTab('opportunities') : undefined;

  // The server sends no total, so until the last page is in, the number is what is loaded "and more".
  const count = opportunities.length;
  const countLabel = count === 0 ? null
    : t('organisations:opportunities', { count, ...(opportunitiesApi.hasMore ? { replace: { count: `${count}+` } } : {}) });
  const canCreate = canPostAnyOpportunity(organisations);

  function renderNoOpportunities() {
    if (opportunitiesLoading) return <>{[0, 1, 2, 3].map((key) => <OpportunityCardSkeleton key={key} />)}</>;
    if (opportunitiesError) return <ErrorState subtitle={opportunitiesError} onRetry={opportunitiesApi.refresh} />;
    return debouncedSearch ? (
      <EmptyState
        icon="search-outline"
        title={t('noMatches', { query: debouncedSearch })}
        subtitle={t('noMatchesHint')}
        actionLabel={t('clearSearch')}
        onAction={() => setSearch('')}
      />
    ) : (
      <EmptyState icon="heart-outline" title={t('empty')} subtitle={t('emptyHint')} />
    );
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1 }}>
      {draftLeaveDialog}
      <AppTopBar
        title={inMore ? t(`tabs.${activeTab}`) : t('title')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/home"
        onBack={inMore && openedFromMore ? () => selectTab('tools') : undefined}
      />
      {stripTabs.length > 1 ? (
        <SectionStrip tabs={stripTabs} selected={inMore ? 'tools' : activeTab} onSelect={(key) => selectTab(key)} />
      ) : null}
      {/* Pinned, as on Listings: inside the list it sat behind the keyboard with its own results. */}
      {activeTab === 'opportunities' ? (
        <View className="px-4 pb-2">
          <SearchInput
            testID="volunteering-search"
            placeholder={t('searchPlaceholder')}
            value={search}
            onChangeText={setSearch}
            clearLabel={t('clearSearch')}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={t('searchPlaceholder')}
            containerClassName="mb-0"
          />
        </View>
      ) : null}
      {/* The forms on Hours, Expenses and Donations sit in the list, so the list makes room for the keyboard. */}
      <KeyboardAvoidingView className="flex-1" style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <FlatList<VolunteerOpportunity>
        ref={listRef}
        data={activeTab === 'opportunities' ? opportunities : []}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => <OpportunityCard opportunity={item} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        // After a failed page the button at the end asks again. A failed refresh does not stop the list.
        onEndReached={() => {
          if (activeTab === 'opportunities' && opportunitiesApi.hasMore && !nextPageFailed) opportunitiesApi.loadMore();
        }}
        onEndReachedThreshold={0.3}
        refreshControl={
          <RefreshControl
            refreshing={activeTabIsLoading}
            onRefresh={() => refreshSection(activeTab)}
            tintColor={primary}
            colors={[primary]}
          />
        }
        ListHeaderComponent={
          <View className="gap-2 pb-1">
            {activeTab === 'opportunities' ? (
              <>
                {countLabel || organisationsOn || canCreate ? (
                  <View className="flex-row flex-wrap items-center gap-2">
                    {countLabel ? (
                      <Text
                        testID="volunteering-count"
                        accessibilityLiveRegion="polite"
                        className="text-sm font-semibold"
                        style={{ color: theme.textSecondary }}
                      >
                        {countLabel}
                      </Text>
                    ) : null}
                    <View className="ml-auto flex-row flex-wrap items-center gap-2">
                      {organisationsOn ? (
                        <HeroButton size="sm" variant="secondary" onPress={() => router.push('/(modals)/organisations')}>
                          <HeroButton.Label>{t('browseOrganisations')}</HeroButton.Label>
                        </HeroButton>
                      ) : null}
                      {/*
                        🔴 Gated by the same rule as the form (lib/volunteering/postingPermission.ts).
                        Shown to everyone, it let a member with no approved organisation fill in the
                        whole form and find its submit button dead.
                      */}
                      {canCreate ? (
                        <HeroButton
                          isIconOnly
                          size="sm"
                          variant="primary"
                          testID="volunteering-create"
                          onPress={() => router.push('/(modals)/new-volunteering' as Href)}
                          accessibilityLabel={t('createOpportunity')}
                        >
                          <AccentIcon name="add" size={20} />
                        </HeroButton>
                      ) : null}
                    </View>
                  </View>
                ) : null}
                <RefreshFailedNotice
                  error={opportunities.length > 0 && !nextPageFailed ? opportunitiesError : null}
                  onRetry={opportunitiesApi.refresh}
                  isRetrying={opportunitiesLoading}
                />
              </>
            ) : null}

            {activeTab === 'applications' ? (
              <>
              <ApplicationsPanel
                applications={applications}
                isLoading={waiting(applicationsApi)}
                error={applicationsApi.error}
                onRefresh={applicationsApi.refresh}
                onFindOpportunities={findOpportunities}
              />
              <TabLoadMore hasMore={applicationsApi.hasMore} isLoadingMore={applicationsApi.isLoadingMore} onPress={applicationsApi.loadMore} testID="volunteering-applications-load-more" />
              </>
            ) : null}

            {activeTab === 'organisations' ? (
              <>
              <OrganisationsPanel
                organisations={organisations}
                isLoading={organisationsWaiting}
                error={organisationsError}
                onRefresh={organisationsApi.refresh}
              />
              <TabLoadMore hasMore={organisationsApi.hasMore} isLoadingMore={organisationsApi.isLoadingMore} onPress={organisationsApi.loadMore} testID="volunteering-organisations-load-more" />
              </>
            ) : null}

            <View
              style={activeTab === 'hours' ? undefined : { display: 'none' }}
              accessibilityElementsHidden={activeTab !== 'hours'}
              importantForAccessibility={activeTab === 'hours' ? 'auto' : 'no-hide-descendants'}
            >
              <HoursPanel
                summary={summary}
                organisations={loggableOrganisations}
                isLoading={waitingFor(hoursApi) || organisationsWaiting || waiting(applicationsApi)}
                error={hoursApi.error || applicationsApi.error || organisationsError}
                onRefresh={() => refreshSection('hours')}
                onDraftStateChange={updateHoursDraft}
              />
            </View>

            {activeTab === 'shifts' ? (
              <>
              <ShiftsPanel
                shifts={shifts}
                isLoading={waiting(shiftsApi)}
                error={shiftsApi.error}
                onRefresh={() => {
                  shiftsApi.refresh();
                  applicationsApi.refresh();
                  swapsApi.refresh();
                }}
                hasMore={shiftsApi.hasMore}
                swapsOn={sectionOn('swaps')}
                onFindOpportunities={findOpportunities}
              />
              <TabLoadMore hasMore={shiftsApi.hasMore} isLoadingMore={shiftsApi.isLoadingMore} onPress={shiftsApi.loadMore} testID="volunteering-shifts-load-more" />
              </>
            ) : null}

            {activeTab === 'tools' ? <MorePanel sections={moreSections} onOpenSection={(key) => selectTab(key, true)} /> : null}

            {activeTab === 'swaps' ? (
              <>
                <SwapsPanel
                  swaps={swaps}
                  isLoading={waiting(swapsApi)}
                  error={swapsApi.error}
                  onRefresh={() => refreshSection('swaps')}
                />
                <TabLoadMore hasMore={swapsApi.hasMore} isLoadingMore={swapsApi.isLoadingMore} onPress={swapsApi.loadMore} testID="volunteering-swaps-load-more" />
              </>
            ) : null}

            {activeTab === 'certificates' ? (
              <CertificatesPanel
                certificates={certificates}
                isLoading={waitingFor(certificatesApi)}
                error={certificatesApi.error}
                onRefresh={certificatesApi.refresh}
              />
            ) : null}

            <View
              style={activeTab === 'expenses' ? undefined : { display: 'none' }}
              accessibilityElementsHidden={activeTab !== 'expenses'}
              importantForAccessibility={activeTab === 'expenses' ? 'auto' : 'no-hide-descendants'}
            >
              <ExpensesPanel
                expenses={expenses}
                organisations={loggableOrganisations}
                isLoading={waiting(expensesApi) || organisationsWaiting || waiting(applicationsApi)}
                error={expensesApi.error || applicationsApi.error || organisationsError}
                onRefresh={() => refreshSection('expenses')}
                onDraftStateChange={updateExpensesDraft}
              />
              <TabLoadMore hasMore={expensesApi.hasMore} isLoadingMore={expensesApi.isLoadingMore} onPress={expensesApi.loadMore} testID="volunteering-expenses-load-more" />
            </View>

            <View
              style={activeTab === 'donations' ? undefined : { display: 'none' }}
              accessibilityElementsHidden={activeTab !== 'donations'}
              importantForAccessibility={activeTab === 'donations' ? 'auto' : 'no-hide-descendants'}
            >
              <DonationsPanel
                givingDays={givingDays}
                donations={donations}
                isLoading={waitingFor(givingDaysApi) || waiting(donationsApi)}
                error={givingDaysApi.error || donationsApi.error}
                onRefresh={() => refreshSection('donations')}
                onDraftStateChange={updateDonationsDraft}
              />
              <TabLoadMore hasMore={donationsApi.hasMore} isLoadingMore={donationsApi.isLoadingMore} onPress={donationsApi.loadMore} testID="volunteering-donations-load-more" />
            </View>
          </View>
        }
        ListEmptyComponent={activeTab === 'opportunities' ? renderNoOpportunities() : null}
        ListFooterComponent={
          activeTab !== 'opportunities' ? null
            : opportunitiesError && nextPageFailed && opportunities.length > 0 ? (
              <ErrorState subtitle={opportunitiesError} onRetry={opportunitiesApi.loadMore} isRetrying={opportunitiesApi.isLoadingMore} />
            ) : opportunitiesApi.isLoadingMore ? (
              <View className="items-center py-4"><Spinner size="sm" /></View>
            ) : !opportunitiesApi.hasMore && !opportunitiesError && opportunities.length > 0 && !opportunitiesLoading ? (
              <View className="items-center py-4">
                <Text className="text-xs" style={{ color: theme.textSecondary }}>{t('common:endOfList')}</Text>
              </View>
            ) : null
        }
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingBottom: 40 }}
      />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export default withRouteGate(VolunteeringScreen, 'volunteering');
