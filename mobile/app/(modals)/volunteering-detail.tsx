// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import ContentTranslation from '@/components/ContentTranslation';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  RefreshControl,
  ScrollView,
  Share,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type Href, router, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@/components/ui/Icon';
import { Card as HeroCard, Spinner, Surface } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';

import {
  cancelShiftSignup,
  expressInterest,
  getMyShifts,
  getOpportunityApplications,
  getOpportunity,
  handleVolunteerApplication,
  type MyShiftsResponse,
  type OpportunityApplication,
  signUpForShift,
  type VolunteerOpportunity,
  type VolunteerShift,
  type VolunteerShiftRegistration,
  type VolunteeringOrganisation,
} from '@/lib/api/volunteering';
import { getMyWaitlists, joinWaitlist, leaveWaitlist, volunteerSwitchOn, type WaitlistEntry } from '@/lib/api/volunteeringVolunteer';
import { describeApiError } from '@/lib/api/describeApiError';
import { ApiResponseError } from '@/lib/api/client';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useAuth } from '@/lib/hooks/useAuth';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { withAlpha } from '@/lib/utils/color';
import { buildWebUrl } from '@/lib/utils/webUrl';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import BottomSheet from '@/components/ui/BottomSheet';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { useConfirm } from '@/components/ui/useConfirm';
import { dateLocale } from '@/lib/utils/dateLocale';
import { useReadableColour } from '@/lib/theme/accentForeground';
import AccentIcon from '@/components/ui/AccentIcon';
import { withRouteGate } from '@/components/withRouteGate';
import { hasEnded, hasStarted, parseDay } from '@/lib/volunteering/format';
import { announceApplied } from '@/lib/volunteering/opportunityChanges';

type ApiOpportunity = VolunteerOpportunity & {
  organization?: VolunteeringOrganisation | null;
};

function formatDate(value?: string | null, mode: 'short' | 'long' = 'long') {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(), mode === 'short'
    ? { weekday: 'short', month: 'short', day: 'numeric' }
    : { day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

/** The role's first and last day are stored days, not moments (see `parseDay`). */
function formatStoredDay(value?: string | null) {
  return formatDate(parseDay(value)?.toISOString());
}

function formatTime(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(), { hour: '2-digit', minute: '2-digit' }).format(date);
}

function stripHtml(value?: string | null) {
  return (value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function organizationFor(opportunity: ApiOpportunity) {
  return opportunity.organisation ?? opportunity.organization ?? null;
}

function normalizedSkills(skills: VolunteerOpportunity['skills_needed']): string[] {
  if (Array.isArray(skills)) return skills;
  if (typeof skills === 'string') return skills.split(',').map((skill) => skill.trim()).filter(Boolean);
  return [];
}

function isOpenOpportunity(opportunity: ApiOpportunity) {
  // The server keeps a role open until somebody closes it, however long ago it ended. One with
  // a shift still to come is open whatever its last day says.
  if (hasEnded(opportunity) && !(opportunity.shifts ?? []).some((shift) => !hasStarted(shift))) return false;
  if (typeof opportunity.is_active === 'boolean') return opportunity.is_active;
  return opportunity.status !== 'closed' && opportunity.status !== 'filled';
}

function statusLabelKey(opportunity: ApiOpportunity) {
  if (!isOpenOpportunity(opportunity)) {
    return opportunity.status === 'filled' ? 'status.filled' : 'status.closed';
  }
  return 'status.open';
}

function StateMessage({
  title,
  action,
  primary,
}: {
  title: string;
  action: string;
  primary: string;
}) {
  const theme = useTheme();
  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={title} backLabel={action} fallbackHref="/(modals)/volunteering" />
      <View className="flex-1 items-center justify-center px-6" style={{ flex: 1 }}>
        <Surface variant="secondary" className="items-center gap-4 rounded-panel p-8">
          <View className="size-12 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(primary, 0.12) }}>
            <Ionicons name="heart-outline" size={24} color={primary} />
          </View>
          <Text className="text-center text-sm" style={{ color: theme.textSecondary }}>{title}</Text>
          <HeroButton variant="secondary" onPress={() => router.back()}>
            <HeroButton.Label>{action}</HeroButton.Label>
          </HeroButton>
        </Surface>
      </View>
    </SafeAreaView>
  );
}

function MetaRow({
  icon,
  label,
  value,
  tint,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  label: string;
  value: string;
  tint?: string;
}) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  return (
    <Surface variant="secondary" className={`${largeText ? 'items-start' : 'flex-row items-center'} gap-3 rounded-panel-inner p-3`}>
      <View className="size-9 items-center justify-center rounded-full" style={{ backgroundColor: withAlpha(tint ?? theme.textMuted, 0.12) }}>
        <Ionicons name={icon} size={17} color={tint ?? theme.textSecondary} />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }} numberOfLines={largeText ? undefined : 1}>
          {label}
        </Text>
        <Text className="mt-0.5 text-sm font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 2}>
          {value}
        </Text>
      </View>
    </Surface>
  );
}

function ShiftCard({
  shift,
  onSignUp,
  onCancel,
  signingUp,
  cancelling,
  busy,
  canSignUp,
  isMine,
  waitlistOn,
  waitlistEntry,
  onJoinWaitlist,
  onLeaveWaitlist,
}: {
  shift: VolunteerShift;
  onSignUp: () => void;
  onCancel: () => void;
  signingUp: boolean;
  cancelling: boolean;
  busy: boolean;
  canSignUp: boolean;
  /**
   * 🔴 The shift this member is actually on. Without it every card looked
   * identical, including the one they had just joined — see the block comment
   * on `myShiftForThisOpportunity`.
   */
  isMine: boolean;
  /** The community's `tab_waitlist` switch; off hides every waiting-list control. */
  waitlistOn: boolean;
  /** The member's own entry on this shift's waiting list, when they are on it. */
  waitlistEntry: WaitlistEntry | null;
  onJoinWaitlist: () => void;
  onLeaveWaitlist: () => void;
}) {
  const readable = useReadableColour();
  const { t } = useTranslation(['volunteering', 'volunteeringVolunteer']);
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const date = formatDate(shift.start_time, 'short');
  const start = formatTime(shift.start_time);
  const end = formatTime(shift.end_time);
  // The website's rule: a shift with no capacity is open; one with 0 places is full.
  const isFull = shift.spots_available !== null && shift.spots_available <= 0;
  // Once a shift has begun the server refuses to join, leave or wait for it, so nothing is offered.
  const isPast = hasStarted(shift);
  const canAct = canSignUp && !isPast;

  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        <View testID={`volunteer-shift-${shift.id}-header`} className={`${largeText ? 'items-start' : 'flex-row items-start'} gap-3`}>
          <View className="size-12 items-center justify-center rounded-panel-inner" style={{ backgroundColor: withAlpha(primary, 0.14) }}>
            <Ionicons name="calendar-outline" size={22} color={primary} />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="text-base font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 1}>
              {date ?? t('shiftDateUnavailable')}
            </Text>
            <Text className="mt-1 text-sm" style={{ color: theme.textSecondary }} numberOfLines={largeText ? undefined : 1}>
              {[start, end].filter(Boolean).join(' - ')}
            </Text>
            <Text className="mt-1 text-xs" style={{ color: theme.textSecondary }} numberOfLines={largeText ? undefined : 1}>
              {isPast ? t('shiftPast') : shift.spots_available === null
                ? t('shiftCapacity', { count: shift.signup_count })
                : t('shiftSpots', { count: shift.spots_available })}
            </Text>
          </View>
          {isMine ? (
            <Chip size="sm" color="success" testID={`shift-mine-${shift.id}`}>
              <Chip.Label>{t('myShifts.confirmed')}</Chip.Label>
            </Chip>
          ) : isFull && !isPast ? (
            <Chip size="sm" variant="secondary" color="default" testID={`shift-full-${shift.id}`}>
              <Chip.Label>{t('volunteeringVolunteer:waitlist.full')}</Chip.Label>
            </Chip>
          ) : null}
        </View>
        {canAct && isMine ? (
          <HeroButton
            size="sm"
            variant="tertiary"
            isDisabled={busy}
            onPress={onCancel}
            testID={`shift-cancel-${shift.id}`}
            accessibilityState={{ busy: cancelling }}
          >
            {cancelling ? <Spinner size="sm" /> : null}
            <HeroButton.Label>{t('myShifts.cancel')}</HeroButton.Label>
          </HeroButton>
        ) : null}
        {canAct && !isMine && !isFull ? (
          <HeroButton size="sm" variant="secondary" isDisabled={busy} onPress={onSignUp} accessibilityState={{ busy: signingUp }}>
            {signingUp ? <Spinner size="sm" /> : null}
            <HeroButton.Label>{t('signUpForShift')}</HeroButton.Label>
          </HeroButton>
        ) : null}
        {/*
          🔴 A full shift used to be a dead end: the sign-up button was offered, the server
          refused it, and the member had no way to wait for a place. The website offers
          "Join waitlist" exactly here — approved, not already on the shift, shift full —
          and this follows it. Position and the claim action live on the Waiting lists
          screen; this card only needs to say "you are on it".
        */}
        {canAct && !isMine && isFull && waitlistOn ? (
          waitlistEntry ? (
            <View className="gap-2" testID={`shift-waitlisted-${shift.id}`}>
              <Text className="text-sm font-semibold" style={{ color: readable(primary) }}>
                {t('volunteeringVolunteer:waitlist.onList', { position: waitlistEntry.position })}
              </Text>
              <View className={`${largeText ? '' : 'flex-row'} gap-2`} style={largeText ? { flexDirection: 'column' } : undefined}>
                <HeroButton
                  className={largeText ? 'w-full' : 'flex-1'}
                  size="sm"
                  variant="secondary"
                  onPress={() => router.push('/(modals)/volunteering-my-waitlists' as Href)}
                  testID={`shift-waitlist-view-${shift.id}`}
                >
                  <Ionicons name="hourglass-outline" size={16} color={primary} />
                  <HeroButton.Label>{t('volunteeringVolunteer:waitlist.viewAll')}</HeroButton.Label>
                </HeroButton>
                <HeroButton
                  className={largeText ? 'w-full' : 'flex-1'}
                  size="sm"
                  variant="danger-soft"
                  isDisabled={busy}
                  onPress={onLeaveWaitlist}
                  testID={`shift-waitlist-leave-${shift.id}`}
                  accessibilityLabel={t('volunteeringVolunteer:waitlist.leaveLabel', { title: date ?? '' })}
                >
                  <HeroButton.Label>{t('volunteeringVolunteer:waitlist.leave')}</HeroButton.Label>
                </HeroButton>
              </View>
            </View>
          ) : (
            <HeroButton
              size="sm"
              variant="secondary"
              isDisabled={busy}
              onPress={onJoinWaitlist}
              testID={`shift-waitlist-join-${shift.id}`}
              accessibilityLabel={t('volunteeringVolunteer:waitlist.joinLabel', { date: date ?? '' })}
              accessibilityState={{ busy: signingUp }}
            >
              {signingUp ? <Spinner size="sm" /> : <Ionicons name="hourglass-outline" size={16} color={primary} />}
              <HeroButton.Label>{t('volunteeringVolunteer:waitlist.join')}</HeroButton.Label>
            </HeroButton>
          )
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}

function opportunityApplicationItems(data: unknown): OpportunityApplication[] {
  const response = data as { data?: { items?: OpportunityApplication[] } } | null;
  return Array.isArray(response?.data?.items) ? response.data.items : [];
}

function applicationStatusLabelKey(status: OpportunityApplication['status']) {
  return status === 'pending' || status === 'approved' || status === 'declined'
    ? `applicationStatus.${status}`
    : 'applicationStatus.unknown';
}

function ApplicationCard({
  application,
  actionId,
  onAction,
}: {
  application: OpportunityApplication;
  actionId: number | null;
  onAction: (applicationId: number, action: 'approve' | 'decline', orgNote?: string) => void;
}) {
  const { t } = useTranslation('volunteering');
  const theme = useTheme();
  const primary = usePrimaryColor();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const isPending = application.status === 'pending';
  const isActing = actionId === application.id;
  const [decisionNote, setDecisionNote] = useState('');
  const { tenant } = useTenant();
  const declineNoteRequired = tenant?.volunteering_config?.['volunteering.require_org_note_on_decline'] === true;
  const statusKey = applicationStatusLabelKey(application.status);

  return (
    <HeroCard className="rounded-panel p-0">
      <HeroCard.Body className="gap-3 p-4">
        <View className={`${largeText ? 'items-start' : 'flex-row items-start'} gap-3`}>
          <Avatar uri={application.user.avatar_url ?? undefined} name={application.user.name} size={42} />
          <View className="min-w-0 flex-1">
            <View className={`${largeText ? 'items-start' : 'flex-row items-start justify-between'} gap-2`}>
              <Text className="min-w-0 flex-1 text-sm font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 1}>
                {application.user.name}
              </Text>
              <Chip size="sm" variant="secondary" color={isPending ? 'warning' : 'default'}>
                <Chip.Label>{t(statusKey)}</Chip.Label>
              </Chip>
            </View>
            {application.message ? (
              <Text className="mt-2 text-sm leading-5" style={{ color: theme.textSecondary }}>
                {application.message}
              </Text>
            ) : (
              <Text className="mt-2 text-sm italic" style={{ color: theme.textMuted }}>
                {t('applications.messageFallback')}
              </Text>
            )}
          </View>
        </View>

        {application.shift ? (
          <Surface variant="secondary" className={`${largeText ? 'items-start' : 'flex-row items-center'} gap-2 rounded-panel-inner px-3 py-2`}>
            <Ionicons name="calendar-outline" size={16} color={primary} />
            <Text className="min-w-0 flex-1 text-xs font-medium" style={{ color: theme.textSecondary }} numberOfLines={largeText ? undefined : 1}>
              {[formatDate(application.shift.start_time, 'short'), formatTime(application.shift.start_time), formatTime(application.shift.end_time)]
                .filter(Boolean)
                .join(' - ')}
            </Text>
          </Surface>
        ) : null}

        {isPending ? (
          <Input
            label={t('applications.decisionNoteLabel')}
            placeholder={t('applications.decisionNotePlaceholder')}
            accessibilityLabel={t('applications.decisionNoteLabel')}
            value={decisionNote}
            onChangeText={setDecisionNote}
            editable={actionId === null}
            multiline
            maxLength={2000}
          />
        ) : null}
        {isPending && declineNoteRequired ? (
          <Text style={{ color: theme.textSecondary }}>{t('applications.decisionNoteRequired')}</Text>
        ) : null}
        {isPending ? (
          <View className={`${largeText ? '' : 'flex-row'} gap-2`}>
            <HeroButton
              className={largeText ? 'w-full' : 'flex-1'}
              size="sm"
              variant="secondary"
              isDisabled={actionId !== null || (declineNoteRequired && !decisionNote.trim())}
              onPress={() => onAction(application.id, 'decline', decisionNote)}
              accessibilityState={{ busy: isActing }}
            >
              {isActing ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{t('applications.decline')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              className={largeText ? 'w-full' : 'flex-1'}
              size="sm"
              isDisabled={actionId !== null}
              onPress={() => onAction(application.id, 'approve', decisionNote)}
              accessibilityState={{ busy: isActing }}
            >
              {isActing ? <Spinner size="sm" /> : null}
              <HeroButton.Label>{t('applications.approve')}</HeroButton.Label>
            </HeroButton>
          </View>
        ) : null}
      </HeroCard.Body>
    </HeroCard>
  );
}

function VolunteeringDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <VolunteeringDetailScreenInner key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id}`} />
    </ModalErrorBoundary>
  );
}

function VolunteeringDetailScreenInner() {
  const { t } = useTranslation(['volunteering', 'common']);
  const { isAuthenticated } = useAuth();
  const { tenant } = useTenant();
  const { id } = useLocalSearchParams<{ id: string }>();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const { show: showToast } = useAppToast();
  const [interestSent, setInterestSent] = useState(false);
  const [interestLoading, setInterestLoading] = useState(false);
  const interestPending = useRef(false);
  const mountedRef = useRef(true);
  const [applySheetOpen, setApplySheetOpen] = useState(false);
  const [applyMessage, setApplyMessage] = useState('');
  const [signingShiftId, setSigningShiftId] = useState<number | null>(null);
  const [cancellingShiftId, setCancellingShiftId] = useState<number | null>(null);
  const shiftPending = useRef(false);
  const [applicationActionId, setApplicationActionId] = useState<number | null>(null);
  const applicationActionPending = useRef(false);
  const { confirm, confirmDialog } = useConfirm();

  useEffect(() => () => {
    mountedRef.current = false;
  }, []);

  const opportunityId = Number(id);
  const safeId = Number.isFinite(opportunityId) && opportunityId > 0 ? opportunityId : 0;

  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getOpportunity(safeId),
    [safeId],
    { enabled: safeId > 0 },
  );

  // 🔴 No whole-list fallback fetch (S4-28). It loaded every opportunity on every visit to
  // paper over a failed detail request; the error state below is the honest answer.
  const opportunity = (data?.data ?? null) as ApiOpportunity | null;

  const ownerApplicationsApi = useApi(
    () => getOpportunityApplications(safeId, 'pending'),
    [safeId, Boolean(opportunity?.is_owner)],
    { enabled: safeId > 0 && Boolean(opportunity?.is_owner) },
  );
  const ownerApplications = opportunityApplicationItems(ownerApplicationsApi.data);

  const org = opportunity ? organizationFor(opportunity) : null;
  const skills = useMemo(() => normalizedSkills(opportunity?.skills_needed ?? null), [opportunity?.skills_needed]);
  const shifts = opportunity?.shifts ?? [];
  const hasApplied = interestSent || Boolean(opportunity?.has_applied)
    || opportunity?.application?.status === 'pending'
    || opportunity?.application?.status === 'approved';
  const open = opportunity ? isOpenOpportunity(opportunity) : false;
  const canSignUpForShifts = Boolean(opportunity?.application?.status === 'approved' && !opportunity.is_owner);

  /**
   * 🔴 A volunteer can hold exactly ONE shift per opportunity, and nothing said so.
   *
   * The server stores the sign-up as `vol_applications.shift_id` — a single column on
   * the application, not a row per shift — so `signUpForShift()` on a second shift
   * silently moves the volunteer off the first. Walked on a device 2026-08-23: joined
   * Mon Aug 24 (shift 65), then Wed Aug 26 (shift 66); the toast said "Shift joined —
   * You have signed up for this shift" both times, Monday's card went back to "4 spots
   * available", and `vol_applications.shift_id` had simply changed 65 → 66. The
   * volunteer was dropped from Monday and told nothing.
   *
   * The opportunity payload carries no per-viewer flag on its shifts (no
   * `is_signed_up`), so the shift they hold has to come from `GET /v2/volunteering/shifts`,
   * which returns it with `opportunity_id` and is therefore filterable to this screen.
   */
  const myShiftsApi = useApi<MyShiftsResponse>(
    () => getMyShifts(),
    [safeId, canSignUpForShifts],
    { enabled: safeId > 0 && canSignUpForShifts },
  );
  const myShiftForThisOpportunity: VolunteerShiftRegistration | null = useMemo(() => {
    const items = myShiftsApi.data?.data?.items;
    if (!Array.isArray(items)) return null;
    return items.find((item) => item.opportunity_id === safeId) ?? null;
  }, [myShiftsApi.data, safeId]);

  /**
   * Waiting lists (gap M3). The community's `tab_waitlist` switch hides every control;
   * the member's own entries come from `GET /v2/volunteering/my-waitlists` so a full
   * shift's card can say "you are on it" instead of offering a sign-up the server refuses.
   */
  const waitlistOn = volunteerSwitchOn(tenant?.volunteering_config, 'tab_waitlist');
  const waitlistsApi = useApi<{ data: WaitlistEntry[] }>(
    () => getMyWaitlists(),
    [safeId, canSignUpForShifts, waitlistOn],
    { enabled: safeId > 0 && canSignUpForShifts && waitlistOn },
  );
  const waitlistEntries: WaitlistEntry[] = useMemo(() => {
    const items = waitlistsApi.data?.data;
    return Array.isArray(items) ? items : [];
  }, [waitlistsApi.data]);
  const waitlistEntryFor = (shiftId: number): WaitlistEntry | null =>
    waitlistEntries.find((entry) => entry.shift?.id === shiftId) ?? null;

  async function handleShare() {
    if (!opportunity) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await Share.share({
        message: `${opportunity.title} - ${buildWebUrl(tenant?.slug, `/volunteering/opportunities/${opportunity.id}`)}`,
      });
    } catch {
      // Native share can be cancelled.
    }
  }

  async function handleApply() {
    if (!opportunity || interestPending.current || hasApplied) return;
    if (!isAuthenticated) {
      showToast({ title: t('signInRequiredTitle'), description: t('signInRequiredMessage'), variant: 'warning' });
      return;
    }

    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    interestPending.current = true;
    setInterestLoading(true);
    const finishAcceptedApplication = () => {
      // Told first: the member may have gone back to the list before the answer came.
      announceApplied(opportunity.id, true);
      if (!mountedRef.current) return;
      setInterestSent(true);
      setApplyMessage('');
      setApplySheetOpen(false);
      refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('interestSentTitle'), description: t('interestSentMessage'), variant: 'success' });
    };
    try {
      await expressInterest(opportunity.id, applyMessage.trim() || undefined);
      finishAcceptedApplication();
    } catch (err) {
      const uncertain = err instanceof ApiResponseError && err.status === 0;
      const duplicate = err instanceof ApiResponseError && err.status === 409;
      if (uncertain || duplicate) {
        try {
          const verification = await getOpportunity(opportunity.id);
          if (!mountedRef.current) return;
          const latest = verification.data;
          const applicationActive = latest.has_applied === true
            || latest.application?.status === 'pending'
            || latest.application?.status === 'approved';
          if (applicationActive) {
            finishAcceptedApplication();
            return;
          }
        } catch {
          // A failed verification does not prove the write failed. Keep the draft and
          // present the uncertainty below so the member can inspect the opportunity.
        }
      }
      if (!mountedRef.current) return;
      setInterestSent(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        //  rather than the raw message: it keeps the guards for a 500's
        // internal text, an HTML error page and codes the app answers itself (E/F-16).
        description: uncertain ? t('interestNoAnswer') : describeApiError(err, t('interestError')),
        variant: 'danger',
      });
    } finally {
      interestPending.current = false;
      if (mountedRef.current) setInterestLoading(false);
    }
  }

  async function performSignUpForShift(shiftId: number) {
    if (shiftPending.current) return;
    shiftPending.current = true;
    setSigningShiftId(shiftId);
    const finishConfirmedSignup = () => {
      if (!mountedRef.current) return;
      refresh();
      myShiftsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('shiftSignupTitle'), description: t('shiftSignupMessage'), variant: 'success' });
    };
    try {
      await signUpForShift(shiftId, myShiftForThisOpportunity?.id ?? null);
      finishConfirmedSignup();
    } catch (err) {
      try {
        const verification = await getOpportunity(safeId);
        if (!mountedRef.current) return;
        const confirmed = verification.data?.application?.shift_id === shiftId;
        if (confirmed) {
          finishConfirmedSignup();
          return;
        }
      } catch {
        // An unreadable schedule cannot prove whether an indeterminate write committed.
      }
      if (!mountedRef.current) return;
      refresh();
      myShiftsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: err instanceof ApiResponseError && err.status === 0
          ? t('shiftResultUnknown')
          : describeApiError(err, t('shiftSignupError')),
        variant: 'danger',
      });
    } finally {
      shiftPending.current = false;
      setSigningShiftId(null);
    }
  }

  function handleSignUpForShift(shiftId: number) {
    if (shiftPending.current || myShiftsApi.isLoading || myShiftsApi.error) return;
    if (!isAuthenticated) {
      showToast({ title: t('signInRequiredTitle'), description: t('signInRequiredMessage'), variant: 'warning' });
      return;
    }

    // Already holding a different shift here: say what will be lost before doing it.
    const held = myShiftForThisOpportunity;
    if (held && held.id !== shiftId) {
      confirm({
        title: t('shiftMove.title'),
        message: t('shiftMove.message', {
          date: formatDate(held.start_time, 'short') ?? t('myShifts.dateUnknown'),
        }),
        confirmLabel: t('shiftMove.confirm'),
        cancelLabel: t('common:buttons.cancel'),
        variant: 'primary',
        confirmTestID: 'shift-move-confirm',
        cancelTestID: 'shift-move-cancel',
        onConfirm: () => performSignUpForShift(shiftId),
      });
      return;
    }

    void performSignUpForShift(shiftId);
  }

  async function handleJoinWaitlist(shiftId: number) {
    if (shiftPending.current) return;
    if (!isAuthenticated) {
      showToast({ title: t('signInRequiredTitle'), description: t('signInRequiredMessage'), variant: 'warning' });
      return;
    }
    shiftPending.current = true;
    setSigningShiftId(shiftId);
    try {
      await joinWaitlist(shiftId);
      if (!mountedRef.current) return;
      waitlistsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({
        title: t('volunteeringVolunteer:waitlist.joinedTitle'),
        description: t('volunteeringVolunteer:waitlist.joinedBody'),
        variant: 'success',
      });
    } catch (err) {
      if (!mountedRef.current) return;
      // A 409 means the server already has us on the list: show that, do not complain.
      waitlistsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('volunteeringVolunteer:waitlist.joinError')),
        variant: 'danger',
      });
    } finally {
      shiftPending.current = false;
      setSigningShiftId(null);
    }
  }

  function handleLeaveWaitlist(shiftId: number) {
    if (shiftPending.current) return;
    confirm({
      title: t('volunteeringVolunteer:waitlist.leaveConfirmTitle'),
      message: t('volunteeringVolunteer:waitlist.leaveConfirmMessage'),
      confirmLabel: t('volunteeringVolunteer:waitlist.leave'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'shift-waitlist-leave-confirm',
      onConfirm: () => performLeaveWaitlist(shiftId),
    });
  }

  async function performLeaveWaitlist(shiftId: number) {
    if (shiftPending.current) return;
    shiftPending.current = true;
    setCancellingShiftId(shiftId);
    try {
      await leaveWaitlist(shiftId);
      if (!mountedRef.current) return;
      waitlistsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('volunteeringVolunteer:waitlist.leftTitle'), variant: 'success' });
    } catch (err) {
      if (!mountedRef.current) return;
      waitlistsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: describeApiError(err, t('volunteeringVolunteer:waitlist.leaveError')),
        variant: 'danger',
      });
    } finally {
      shiftPending.current = false;
      setCancellingShiftId(null);
    }
  }

  function handleCancelShift(shiftId: number) {
    if (shiftPending.current) return;
    // 🔴 Destructive: one tap used to release the place with no way back (S4-16).
    confirm({
      title: t('myShifts.cancelConfirmTitle'),
      message: t('myShifts.cancelConfirmMessage'),
      confirmLabel: t('myShifts.cancel'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'shift-cancel-confirm',
      onConfirm: () => performCancelShift(shiftId),
    });
  }

  async function performCancelShift(shiftId: number) {
    if (shiftPending.current) return;
    shiftPending.current = true;
    setCancellingShiftId(shiftId);
    const finishConfirmedCancellation = () => {
      if (!mountedRef.current) return;
      refresh();
      myShiftsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({ title: t('shiftCancelledTitle'), description: t('shiftCancelledMessage'), variant: 'success' });
    };
    try {
      await cancelShiftSignup(shiftId);
      finishConfirmedCancellation();
    } catch (err) {
      try {
        const verification = await getOpportunity(safeId);
        if (!mountedRef.current) return;
        const stillRegistered = verification.data?.application?.shift_id === shiftId;
        if (!stillRegistered) {
          finishConfirmedCancellation();
          return;
        }
      } catch {
        // An unreadable schedule cannot prove whether an indeterminate write committed.
      }
      if (!mountedRef.current) return;
      refresh();
      myShiftsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({
        title: t('common:errors.alertTitle'),
        description: err instanceof ApiResponseError && err.status === 0
          ? t('shiftResultUnknown')
          : describeApiError(err, t('myShifts.cancelError')),
        variant: 'danger',
      });
    } finally {
      shiftPending.current = false;
      setCancellingShiftId(null);
    }
  }

  async function handleApplicationAction(applicationId: number, action: 'approve' | 'decline', orgNote?: string) {
    if (applicationActionPending.current) return;
    applicationActionPending.current = true;
    setApplicationActionId(applicationId);
    try {
      if (orgNote?.trim()) {
        await handleVolunteerApplication(applicationId, action, orgNote.trim());
      } else {
        await handleVolunteerApplication(applicationId, action);
      }
      ownerApplicationsApi.refresh();
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast({
        title: t(action === 'approve' ? 'applications.approvedTitle' : 'applications.declinedTitle'),
        description: t(action === 'approve' ? 'applications.approvedMessage' : 'applications.declinedMessage'),
        variant: 'success',
      });
    } catch (err) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('common:errors.alertTitle'), description: describeApiError(err, t('applications.actionFailed')), variant: 'danger' });
    } finally {
      applicationActionPending.current = false;
      setApplicationActionId(null);
    }
  }

  if (!safeId) {
    return <StateMessage title={t('detail.invalidId')} action={t('detail.goBack')} primary={primary} />;
  }

  // `&& !opportunity`: a pull-to-refresh used to swap the whole screen for a spinner (S4-07).
  if (isLoading && !opportunity) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref="/(modals)/volunteering" />
        <View className="flex-1 items-center justify-center" style={{ flex: 1 }}>
          <LoadingSpinner />
        </View>
      </SafeAreaView>
    );
  }

  /* 🔴 …and a refusal must not get one. An opportunity that was withdrawn, or one this
     community does not share, answers 403/404 and no amount of retrying clears it. */
  if (!opportunity && isRefusalStatus(errorStatus)) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref="/(modals)/volunteering" />
        <EmptyState
          icon="lock-closed-outline"
          title={t('common:errors.notAvailableTitle')}
          subtitle={t('common:errors.notAvailableHint')}
          testID="volunteering-detail-refused"
        />
      </SafeAreaView>
    );
  }

  // 🔴 A network failure used to read as "not found" (S4-06). It gets a retry instead.
  if (!opportunity && error) {
    return (
      <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
        <AppTopBar title={t('detail.title')} backLabel={t('common:back')} fallbackHref="/(modals)/volunteering" />
        <View className="flex-1 justify-center" style={{ flex: 1 }}>
          <ErrorState subtitle={error} onRetry={refresh} isRetrying={isLoading} testID="volunteering-detail-error" />
        </View>
      </SafeAreaView>
    );
  }

  if (!opportunity) {
    return <StateMessage title={t('detail.notFound')} action={t('detail.goBack')} primary={primary} />;
  }

  const statusTone = open ? theme.success : opportunity.status === 'filled' ? theme.warning : theme.textMuted;
  const startDate = formatStoredDay(opportunity.start_date);
  const endDate = formatStoredDay(opportunity.end_date);
  const category = typeof opportunity.category === 'string' ? opportunity.category : opportunity.category?.name;
  const isApproved = opportunity.application?.status === 'approved';
  const createdDate = formatDate(opportunity.created_at);

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={t('detail.title')}
        backLabel={t('common:back')}
        fallbackHref="/(modals)/volunteering"
        rightAction={{
          accessibilityLabel: t('share'),
          icon: 'share-outline',
          onPress: handleShare,
        }}
      />

      <ScrollView
        className="flex-1"
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ flexGrow: 1, gap: 16, paddingHorizontal: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refresh} tintColor={primary} colors={[primary]} />}
      >
        <HeroCard className="overflow-hidden rounded-panel p-0">
          <View className="h-1.5" style={{ backgroundColor: '#e11d48' }} />
          <HeroCard.Body className="gap-5 p-5">
            <View testID="volunteer-hero-identity" className={`${largeText ? 'items-start' : 'flex-row items-start justify-between'} gap-3`}>
              <View className="min-w-0 flex-1">
                <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>
                  {t('opportunityEyebrow')}
                </Text>
                <Text className="mt-1 text-2xl font-bold" style={{ color: theme.text }}>
                  {opportunity.title}
                </Text>
              </View>
              <Chip size="sm" variant="secondary" color="default">
                <Ionicons name="radio-button-on-outline" size={12} color={statusTone} />
                <Chip.Label>{t(statusLabelKey(opportunity))}</Chip.Label>
              </Chip>
            </View>

            {org ? (
              <View className={`${largeText ? 'items-start' : 'flex-row items-center'} gap-3`}>
                <Avatar uri={org.avatar ?? org.logo_url ?? undefined} name={org.name} size={46} />
                <View className="min-w-0 flex-1">
                  <Text className="text-sm font-semibold" style={{ color: theme.text }} numberOfLines={largeText ? undefined : 1}>
                    {org.name}
                  </Text>
                  <Text className="text-xs" style={{ color: theme.textSecondary }} numberOfLines={largeText ? undefined : 1}>
                    {t('detail.organisation')}
                  </Text>
                </View>
              </View>
            ) : null}

            <View className="flex-row flex-wrap gap-2">
              {opportunity.is_remote ? (
                <Chip size="sm" variant="secondary" color="default">
                  <Ionicons name="wifi-outline" size={12} color={primary} />
                  <Chip.Label>{t('remote')}</Chip.Label>
                </Chip>
              ) : null}
              {category ? (
                <Chip size="sm" variant="secondary" color="default">
                  <Chip.Label>{category}</Chip.Label>
                </Chip>
              ) : null}
              {hasApplied ? (
                <Chip size="sm" variant="secondary" color="success">
                  <Ionicons name="checkmark-circle-outline" size={12} color={theme.success} />
                  <Chip.Label>{t('interestSent')}</Chip.Label>
                </Chip>
              ) : null}
              {opportunity.is_owner ? (
                <Chip size="sm" variant="secondary" color="default">
                  <Ionicons name="briefcase-outline" size={12} color={theme.textSecondary} />
                  <Chip.Label>{t('yourOpportunity')}</Chip.Label>
                </Chip>
              ) : null}
            </View>
          </HeroCard.Body>
        </HeroCard>

        {/* 🔴 An accepted volunteer used to be told the organiser had yet to look at the application. */}
        {!opportunity.is_owner && hasApplied ? (
          <HeroCard className="rounded-panel p-0" testID="volunteer-application-status">
            <HeroCard.Body className="p-4">
              <Text className="text-base font-semibold" style={{ color: theme.text }}>
                {t(isApproved ? 'applicationApprovedTitle' : 'applicationSubmitted')}
              </Text>
              <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }}>
                {t(isApproved ? 'applicationApprovedHint' : 'applicationSubmittedHint')}
              </Text>
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            {opportunity.is_remote ? (
              <MetaRow icon="wifi-outline" label={t('meta.location')} value={t('remote')} tint={primary} />
            ) : opportunity.location ? (
              <MetaRow icon="location-outline" label={t('meta.location')} value={opportunity.location} />
            ) : null}
            {opportunity.commitment ? (
              <MetaRow icon="repeat-outline" label={t('meta.commitment')} value={opportunity.commitment} />
            ) : null}
            {startDate ? (
              <MetaRow icon="calendar-outline" label={t('meta.starts')} value={startDate} />
            ) : null}
            {endDate ? (
              <MetaRow icon="calendar-outline" label={t('meta.ends')} value={endDate} />
            ) : null}
            {typeof opportunity.spots_available === 'number' ? (
              <MetaRow icon="people-outline" label={t('meta.spots')} value={t('spots', { count: opportunity.spots_available })} />
            ) : null}
            {createdDate ? (
              <MetaRow icon="briefcase-outline" label={t('meta.posted')} value={createdDate} />
            ) : null}
          </HeroCard.Body>
        </HeroCard>

        <HeroCard className="rounded-panel p-0">
          <HeroCard.Body className="gap-3 p-4">
            <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>
              {t('detail.about')}
            </Text>
            <Text className="text-sm leading-6" style={{ color: theme.text }}>
              {stripHtml(opportunity.description) || t('noDescription')}
            </Text>
            <ContentTranslation contentType="vol_opportunity" contentId={opportunity.id} fields={{ title: opportunity.title, body: opportunity.description }} />
          </HeroCard.Body>
        </HeroCard>

        {skills.length > 0 ? (
          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>
                {t('skills')}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                {skills.map((skill) => (
                  <Chip key={skill} size="sm" variant="secondary" color="default">
                    <Chip.Label>{skill}</Chip.Label>
                  </Chip>
                ))}
              </View>
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {shifts.length > 0 ? (
          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-3 p-4">
              <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>
                {t('shifts')}
              </Text>
              {shifts.map((shift) => (
                <ShiftCard
                  key={shift.id}
                  shift={shift}
                  signingUp={signingShiftId === shift.id}
                  cancelling={cancellingShiftId === shift.id}
                  busy={signingShiftId !== null || cancellingShiftId !== null}
                  canSignUp={canSignUpForShifts && !myShiftsApi.isLoading && !myShiftsApi.error}
                  isMine={myShiftForThisOpportunity?.id === shift.id}
                  onSignUp={() => handleSignUpForShift(shift.id)}
                  onCancel={() => handleCancelShift(shift.id)}
                  waitlistOn={waitlistOn && !waitlistsApi.error}
                  waitlistEntry={waitlistEntryFor(shift.id)}
                  onJoinWaitlist={() => handleJoinWaitlist(shift.id)}
                  onLeaveWaitlist={() => handleLeaveWaitlist(shift.id)}
                />
              ))}
              {canSignUpForShifts && myShiftsApi.error ? (
                <ErrorState onRetry={myShiftsApi.refresh} isRetrying={myShiftsApi.isLoading} />
              ) : canSignUpForShifts && myShiftsApi.isLoading ? <LoadingSpinner /> : null}
            </HeroCard.Body>
          </HeroCard>
        ) : null}

        {opportunity.is_owner ? (
          <HeroCard className="rounded-panel p-0">
            <HeroCard.Body className="gap-4 p-4">
              <View className="gap-2">
                <Text className="text-base font-semibold" style={{ color: theme.text }}>
                  {t('ownerOpportunityTitle')}
                </Text>
                <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                  {t('ownerOpportunityHint')}
                </Text>
              </View>
              <HeroButton
                variant="secondary"
                onPress={() => router.push({ pathname: '/(modals)/edit-volunteering', params: { id: String(opportunity.id) } } as never)}
              >
                <Ionicons name="create-outline" size={16} color={primary} />
                <HeroButton.Label>{t('editOpportunity')}</HeroButton.Label>
              </HeroButton>

              <View className="gap-3">
                <Text className="text-xs font-semibold uppercase" style={{ color: theme.textSecondary }}>
                  {t('applications.heading')}
                </Text>
                {ownerApplicationsApi.isLoading ? (
                  <View className="items-center py-4">
                    <Spinner size="sm" />
                  </View>
                ) : ownerApplicationsApi.error ? (
                  <Surface variant="secondary" className="gap-3 rounded-panel-inner p-4">
                    <Text className="text-sm" style={{ color: theme.textSecondary }}>
                      {t('applications.loadFailed')}
                    </Text>
                    <HeroButton size="sm" variant="secondary" onPress={ownerApplicationsApi.refresh}>
                      <HeroButton.Label>{t('tryAgain')}</HeroButton.Label>
                    </HeroButton>
                  </Surface>
                ) : ownerApplications.length > 0 ? (
                  ownerApplications.map((application) => (
                    <ApplicationCard
                      key={application.id}
                      application={application}
                      actionId={applicationActionId}
                      onAction={(applicationId, action, orgNote) => void handleApplicationAction(applicationId, action, orgNote)}
                    />
                  ))
                ) : (
                  <Surface variant="secondary" className="rounded-panel-inner p-4">
                    <Text className="text-sm" style={{ color: theme.textSecondary }}>
                      {t('applications.emptyOwner')}
                    </Text>
                  </Surface>
                )}
              </View>
            </HeroCard.Body>
          </HeroCard>
        ) : null}
      </ScrollView>
      {/* Pinned, as on events and jobs: the button was below every shift, off the first screen. */}
      {!opportunity.is_owner && !hasApplied ? (
        <View
          testID="volunteer-apply-footer"
          className="px-4 py-3"
          style={{ backgroundColor: theme.bg, borderTopWidth: 1, borderTopColor: theme.borderSubtle }}
        >
          <HeroButton
            isDisabled={!open || interestLoading}
            onPress={() => setApplySheetOpen(true)}
            accessibilityState={{ busy: interestLoading }}
          >
            {interestLoading ? <Spinner size="sm" /> : <AccentIcon name="send-outline" size={18} />}
            <HeroButton.Label>{open ? t('expressInterest') : t(statusLabelKey(opportunity))}</HeroButton.Label>
          </HeroButton>
        </View>
      ) : null}
      <BottomSheet visible={!opportunity.is_owner && applySheetOpen} onClose={() => setApplySheetOpen(false)} snapPoints={['52%', '84%']} scrollable>
        <View className="gap-4 py-2">
          <View>
            <Text className="text-lg font-bold" style={{ color: theme.text }}>
              {t('applyToVolunteer')}
            </Text>
            <Text className="mt-1 text-sm leading-5" style={{ color: theme.textSecondary }}>
              {t('coverMessageHint')}
            </Text>
          </View>
          <Input
            value={applyMessage}
            editable={!interestLoading}
            onChangeText={setApplyMessage}
            placeholder={t('coverMessagePlaceholder')}
            placeholderTextColor={theme.textMuted}
            multiline
            className="min-h-[124px] text-base"
            style={{ color: theme.text, textAlignVertical: 'top' }}
            accessibilityLabel={t('coverMessagePlaceholder')}
          />
          <View testID="volunteer-apply-actions" className={`${largeText ? '' : 'flex-row'} gap-3`}>
            <HeroButton className={largeText ? 'w-full' : 'flex-1'} variant="secondary" isDisabled={interestLoading} onPress={() => setApplySheetOpen(false)}>
              <HeroButton.Label>{t('common:buttons.cancel')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              className={largeText ? 'w-full' : 'flex-1'}
              isDisabled={!open || hasApplied || interestLoading}
              onPress={() => void handleApply()}
            >
              {interestLoading ? <Spinner size="sm" /> : <AccentIcon name="send-outline" size={18} />}
              <HeroButton.Label>{t('expressInterest')}</HeroButton.Label>
            </HeroButton>
          </View>
        </View>
      </BottomSheet>
      {confirmDialog}
    </SafeAreaView>
  );
}

export default withRouteGate(VolunteeringDetailScreen, 'volunteering-detail');
