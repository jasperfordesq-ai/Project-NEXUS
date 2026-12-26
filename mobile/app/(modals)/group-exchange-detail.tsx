// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { useTranslation } from 'react-i18next';

import AddPersonSheet from '@/components/groupExchanges/AddPersonSheet';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import AppTopBar from '@/components/ui/AppTopBar';
import { useAppToast } from '@/components/ui/AppToast';
import Avatar from '@/components/ui/Avatar';
import EmptyState from '@/components/ui/EmptyState';
import { Ionicons } from '@/components/ui/Icon';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import NativePressable from '@/components/ui/NativePressable';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { Chip } from '@/components/ui/StatusChip';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import {
  addGroupExchangePerson,
  cancelGroupExchange,
  completeGroupExchange,
  confirmGroupExchange,
  declineGroupExchange,
  getGroupExchange,
  previewGroupExchange,
  removeGroupExchangePerson,
  startGroupExchange,
  type GroupExchangeDetail,
} from '@/lib/api/groupExchanges';
import { ApiResponseError } from '@/lib/api/client';
import { isRefusalStatus } from '@/lib/api/refusal';
import {
  describeGroupExchangeError,
  groupExchangeDate,
  groupExchangeKindLabel,
  groupExchangeStatusColors,
  isGroupExchangeDraft,
  markGroupExchangesChanged,
} from '@/lib/groupExchanges/presentation';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { useBottomInset } from '@/lib/ui/rootInsets';

type Action = 'start' | 'confirm' | 'complete' | 'cancel';

const LIST_HREF = '/(modals)/group-exchanges' as Href;

/** One line of the people list: a person in one role, with what the server says they earn or pay. */
type PersonLine = {
  key: string;
  userId: number;
  role: string;
  name: string;
  avatar: string | null;
  hours: number | null;
  confirmed: boolean;
  isParticipant: boolean;
  /** Their share of the effort, on an exchange shared that way: it is why two people differ. */
  effort: number | null;
};

function GroupExchangeDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary>
      <GroupExchangeDetailScreenInner key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id ?? 'invalid'}`} />
    </ModalErrorBoundary>
  );
}

function GroupExchangeDetailScreenInner() {
  const { t } = useTranslation(['exchanges', 'common']);
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const { user } = useAuth();
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog, dismiss } = useConfirm();
  const [submitting, setSubmitting] = useState(false);
  const [adding, setAdding] = useState(false);
  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const exchangeId = typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : NaN;
  const safeExchangeId = Number.isSafeInteger(exchangeId) && exchangeId > 0 ? exchangeId : 0;
  const { data, isLoading, error, errorStatus, refresh } = useApi(() => getGroupExchange(safeExchangeId), [safeExchangeId], { enabled: safeExchangeId > 0 });
  const exchange = data?.data ?? null;
  const [awaitingRead, setAwaitingRead] = useState(false);
  const outcomeSnapshot = useRef<typeof exchange>(null);
  useEffect(() => {
    if (outcomeSnapshot.current && exchange && exchange !== outcomeSnapshot.current
      && !isLoading && !error && exchange.id === safeExchangeId) {
      outcomeSnapshot.current = null;
      setAwaitingRead(false);
    }
  }, [exchange, isLoading, error, safeExchangeId]);
  const currentRead = useRef({ exchange, isLoading, error, safeExchangeId });
  currentRead.current = { exchange, isLoading, error, safeExchangeId };
  useEffect(() => {
    dismiss();
  }, [exchange, isLoading, error, dismiss]);

  // Someone else may have confirmed while this screen was behind another one.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const wasLeft = useRef(false);
  const isFocused = useRef(true);
  const hasDeclined = useRef(false);
  // Declining was sent but no answer came, so it may have worked.
  const declineUnanswered = useRef(false);
  useFocusEffect(
    useCallback(() => {
      isFocused.current = true;
      if (hasDeclined.current) router.dismissTo(LIST_HREF);
      else if (wasLeft.current && !submittingRef.current) refreshRef.current();
      return () => {
        wasLeft.current = true;
        isFocused.current = false;
      };
    }, []),
  );
  const scrollRef = useRef<ScrollView>(null);
  const nextTop = useRef(0);

  /*
    Why a draft cannot start yet, in the server's own words. Asked for beforehand: some of its
    reasons are longer than an error message may be, so pressing Start would have hidden them.
  */
  const isDraft = Boolean(exchange && isGroupExchangeDraft(exchange.status));
  const isWaiting = exchange?.status === 'pending_broker';
  // Once people are confirming, a change would undo their confirmations without telling them.
  const canEdit = (isDraft || isWaiting) && exchange?.organizer_id === user?.id;
  const draftPeople = useMemo(() => (canEdit ? exchange?.participants ?? [] : []), [canEdit, exchange]);
  const hasBothSides = draftPeople.some((person) => person.role === 'provider') && draftPeople.some((person) => person.role === 'receiver');
  const [startProblem, setStartProblem] = useState<string | null>(null);
  useEffect(() => {
    setStartProblem(null);
    // A draft with an empty side has its own words. One already waiting can be left that way by a removal.
    if (!exchange || !canEdit || (isDraft && !hasBothSides)) return undefined;
    let current = true;
    previewGroupExchange({
      split_type: exchange.split_type,
      total_hours: Number(exchange.total_hours),
      participants: draftPeople.map((person) => ({
        user_id: person.user_id,
        role: person.role === 'receiver' ? 'receiver' as const : 'provider' as const,
        hours: Number(person.hours),
        weight: Number(person.weight),
      })),
    })
      .then((response) => { if (current) setStartProblem(response.data?.problem?.message ?? null); })
      // Start itself still answers with a reason, so a failed check only loses the early warning.
      .catch(() => undefined);
    return () => { current = false; };
  }, [exchange, canEdit, isDraft, hasBothSides, draftPeople]);

  function runAction(action: Action) {
    return change(
      (current) => (action === 'start' ? startGroupExchange(current.id, current.terms_token)
        : action === 'confirm' ? confirmGroupExchange(current.id, current.terms_token)
          : action === 'complete' ? completeGroupExchange(current.id)
            : cancelGroupExchange(current.id)),
      (nowWaiting) => ({ title: t(`groupExchanges.detail.done.${nowWaiting ? 'waiting' : action}`) }),
      t(`groupExchanges.detail.actions.${action}Failed`),
    );
  }

  function runDecline() {
    return change(
      async (current) => {
        try {
          return await declineGroupExchange(current.id);
        } catch (err) {
          declineUnanswered.current = err instanceof ApiResponseError && err.status === 0;
          throw err;
        }
      },
      () => ({ title: t('groupExchanges.detail.done.decline') }),
      t('groupExchanges.detail.actions.declineFailed'),
      leaveForList,
    );
  }

  /**
   * After declining, the server no longer shows this exchange to the member, so it is not read again.
   * Goes back to the list if it is open behind this page, and puts it here if not (opened from a
   * notification). If something else has been opened on top meanwhile, it waits until that is closed.
   */
  function leaveForList() {
    hasDeclined.current = true;
    if (isFocused.current) router.dismissTo(LIST_HREF);
  }

  // No longer allowed to open it after a decline that was never answered: it did work. A read that
  // overtook the decline can still show the exchange first, so this waits for as long as the page is open.
  useEffect(() => {
    if (!declineUnanswered.current || hasDeclined.current || isLoading || (errorStatus !== 403 && errorStatus !== 404)) return;
    leaveForList();
    showToast({ title: t('groupExchanges.detail.done.decline'), variant: 'success' });
  }, [errorStatus, isLoading, showToast, t]);

  /** `done` is told whether the exchange waits for a coordinator now and did not on this screen before. */
  async function change(
    send: (current: NonNullable<typeof exchange>) => Promise<{ data?: object }>,
    done: (nowWaiting: boolean) => { title: string; description?: string },
    failedMessage: string,
    next: () => void = refresh,
  ) {
    if (!exchange || !mountedRef.current || submittingRef.current || outcomeSnapshot.current) return;
    const current = currentRead.current;
    if (current.exchange !== exchange || current.isLoading || current.error
      || current.safeExchangeId !== exchange.id) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const answer = (await send(exchange))?.data as Partial<GroupExchangeDetail> | undefined;
      const nowWaiting = !isWaiting && answer?.status === 'pending_broker';
      markGroupExchangesChanged();
      if (mountedRef.current) {
        outcomeSnapshot.current = currentRead.current.exchange;
        setAwaitingRead(true);
        next();
        showToast({ ...done(nowWaiting), variant: 'success' });
        // A new warning is shown above the button that was pressed, so it may be out of view.
        if (answer?.credit_warning && answer.credit_warning !== exchange.credit_warning) {
          scrollRef.current?.scrollTo({ y: nextTop.current, animated: true });
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      // A failed response does not prove the server rejected the action.
      // Require fresh details before any further mutation, including dialog replays.
      outcomeSnapshot.current = currentRead.current.exchange;
      setAwaitingRead(true);
      markGroupExchangesChanged();
      refresh();
      showToast({ title: t('common:errors.alertTitle'), description: describeGroupExchangeError(err, t, failedMessage), variant: 'danger' });
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  }

  if (safeExchangeId <= 0) {
    return (
      <ScreenShell title={t('groupExchanges.detail.title')} backLabel={t('common:buttons.back')}>
        <EmptyState icon="warning-outline" title={t('groupExchanges.detail.invalidTitle')} subtitle={t('groupExchanges.detail.invalidDescription')} />
      </ScreenShell>
    );
  }

  if (isLoading && !exchange) {
    return (
      <ScreenShell title={t('groupExchanges.detail.title')} backLabel={t('common:buttons.back')}>
        <ListSkeleton rows={4} showLeadingCircle testID="group-exchange-loading" />
      </ScreenShell>
    );
  }

  /* 🔴 An exchange in a group this member is not in answers 403/404, and the branch
     below offered a Retry that could never clear it. */
  if (isRefusalStatus(errorStatus)) {
    return (
      <ScreenShell title={t('groupExchanges.detail.title')} backLabel={t('common:buttons.back')}>
        <EmptyState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="group-exchange-refused" />
      </ScreenShell>
    );
  }

  // Once something is on screen a failed refresh says so above it, and leaves it there.
  if (error && !exchange) {
    // A load failure with a Retry, not "not found" (audit 2026-09-07, C/F-15).
    return (
      <ScreenShell title={t('groupExchanges.detail.title')} backLabel={t('common:buttons.back')}>
        <EmptyState icon="cloud-offline-outline" title={t('common:errors.generic')} subtitle={error} actionLabel={t('common:buttons.retry')} onAction={refresh} testID="group-exchange-load-error" />
      </ScreenShell>
    );
  }

  if (!exchange) {
    return (
      <ScreenShell title={t('groupExchanges.detail.title')} backLabel={t('common:buttons.back')}>
        <EmptyState icon="warning-outline" title={t('groupExchanges.detail.notFoundTitle')} subtitle={t('groupExchanges.detail.notFoundDescription')} />
      </ScreenShell>
    );
  }

  const participants = exchange.participants ?? [];
  const isOrganizer = exchange.organizer_id === user?.id;
  const mine = participants.filter((participant) => participant.user_id === user?.id);
  const isPending = exchange.status === 'pending_confirmation';
  const isCompleted = exchange.status === 'completed';
  const isCancelled = exchange.status === 'cancelled';
  // An older server sends notes with no decision: those are not a refusal.
  const wasRefused = isCancelled && isOrganizer && exchange.coordinator_decision === 'refused';
  const allConfirmed = participants.length > 0 && participants.every((participant) => participant.confirmed);
  const canConfirm = isPending && mine.some((participant) => !participant.confirmed);
  const canComplete = isOrganizer && isPending && allConfirmed;
  const canCancel = isOrganizer && !isCompleted && !isCancelled;
  const canDecline = exchange.can_decline === true;
  const creditWarning = exchange.credit_warning || null;
  const notices = [exchange.declined_notice, creditWarning].filter((notice): notice is string => Boolean(notice));
  const locked = submitting || awaitingRead || isLoading || Boolean(error);
  /*
    Defend against the shape as well as reading it correctly: an older server, or a
    response that arrives as the previous map form, must not crash the screen or print
    field names again. Anything that is not a list of shares shows nothing.
  */
  const shares = Array.isArray(exchange.calculated_split)
    ? exchange.calculated_split.filter(
        (share) => share && typeof share.user_id === 'number' && typeof share.hours === 'number',
      )
    : [];
  // The community time fund (a workshop's leftover hours) is a number on the exchange, not a line.
  const fundHours = isCancelled ? 0 : Number(exchange.community_fund_hours ?? 0);
  const kindLabel = groupExchangeKindLabel(t, exchange.split_type);
  const organiserName = exchange.organizer_name || participants.find((person) => person.user_id === exchange.organizer_id)?.name
    || t('groupExchanges.unknownOrganizer');
  const status = isPending && allConfirmed ? t('groupExchanges.status.readyToComplete') : t(`groupExchanges.status.${exchange.status}`);
  const statusColor = isPending && allConfirmed ? 'success' : groupExchangeStatusColors[exchange.status] ?? 'default';

  /*
    One list of people. There were two: who is taking part, and then the same people again with
    what each earns or pays. A share whose member is not in the first list still gets its line.
  */
  const shareHours = new Map(shares.map((share) => [`${share.user_id}:${share.role}`, share.hours]));
  const lines: PersonLine[] = participants.map((person) => ({
    key: `${person.user_id}:${person.role}`,
    userId: person.user_id,
    role: person.role,
    name: person.name || t('groupExchanges.unknownOrganizer'),
    avatar: person.avatar_url,
    hours: isCancelled ? null : shareHours.get(`${person.user_id}:${person.role}`) ?? null,
    confirmed: person.confirmed,
    isParticipant: true,
    effort: exchange.split_type === 'weighted' ? Number(person.weight) : null,
  }));
  const known = new Set(lines.map((line) => line.key));
  shares.filter((share) => !isCancelled && !known.has(`${share.user_id}:${share.role}`)).forEach((share, index) => {
    lines.push({
      key: `${share.user_id}:${share.role}:${index}`,
      userId: share.user_id,
      role: share.role,
      name: t('groupExchanges.summary.unknownMember'),
      avatar: null,
      hours: share.hours,
      confirmed: false,
      isParticipant: false,
      effort: null,
    });
  });
  const giving = lines.filter((line) => line.role !== 'receiver');
  const receiving = lines.filter((line) => line.role === 'receiver');
  // Someone who both gives and receives has two results, not one.
  const ownLines = lines
    .filter((line) => line.userId === user?.id && line.hours !== null && line.hours > 0)
    .map((line) => t(`groupExchanges.summary.${line.role === 'receiver'
      ? (isCompleted ? 'youPaid' : 'youWillPay')
      : (isCompleted ? 'youEarned' : 'youWillEarn')}`, { count: line.hours ?? 0 }));
  const sum = (people: PersonLine[]) => Math.round(people.reduce((total, line) => total + (line.hours ?? 0), 0) * 100) / 100;
  const hoursText = (count: number) => t('groupExchanges.hours', { count });
  const totalsLine = shares.length === 0 ? null
    : fundHours > 0
      ? t('groupExchanges.summary.totalsWithFund', { paid: hoursText(sum(receiving)), earned: hoursText(sum(giving)), fund: hoursText(fundHours) })
      : t('groupExchanges.summary.totals', { paid: hoursText(sum(receiving)), earned: hoursText(sum(giving)) });
  const peopleHeading = shares.length === 0 || isCancelled ? t('groupExchanges.detail.participants')
    : t(isCompleted ? 'groupExchanges.summary.headingDone' : 'groupExchanges.summary.heading');

  const waitingFor = [...new Map(participants.filter((person) => !person.confirmed && person.user_id !== user?.id)
    .map((person) => [person.user_id, person.name || t('groupExchanges.unknownOrganizer')])).values()];
  const createdDate = groupExchangeDate(exchange.created_at);
  const completedDate = groupExchangeDate(exchange.completed_at);

  /** What happens now, in one or two sentences for the person reading. */
  const nextSteps: string[] = (() => {
    if (isCompleted) return [completedDate ? t('groupExchanges.detail.next.completedOn', { date: completedDate }) : t('groupExchanges.detail.next.completed')];
    if (wasRefused) {
      return [
        t('groupExchanges.detail.next.refused'),
        ...(exchange.broker_notes ? [t('groupExchanges.detail.next.refusedReason', { reason: exchange.broker_notes })] : []),
      ];
    }
    if (isCancelled) return [t('groupExchanges.detail.next.cancelled')];
    if (isDraft) {
      if (!isOrganizer) return [t('groupExchanges.detail.next.waitingStart', { name: organiserName })];
      if (!hasBothSides) return [t('groupExchanges.detail.next.needPeople')];
      return [startProblem ?? t('groupExchanges.detail.next.readyToStart')];
    }
    if (isPending) {
      if (allConfirmed) {
        return [isOrganizer ? t('groupExchanges.detail.next.everyoneConfirmed') : t('groupExchanges.detail.next.everyoneConfirmedWaiting', { name: organiserName })];
      }
      return [
        canConfirm ? t('groupExchanges.detail.next.confirm') : mine.length > 0 ? t('groupExchanges.detail.next.youConfirmed') : null,
        waitingFor.length > 0 ? t('groupExchanges.detail.next.waitingFor', { names: waitingFor.join(', ') }) : null,
      ].filter((step): step is string => step !== null);
    }
    if (isWaiting) {
      // Only the organiser hears that someone asked for this, and nobody is ever told who.
      if (!isOrganizer) return [t('groupExchanges.detail.next.waitingOthers')];
      return [
        t('groupExchanges.detail.next.waitingOrganiser'),
        t('groupExchanges.detail.next.waitingChange'),
        ...(startProblem ? [startProblem] : []),
      ];
    }
    return exchange.status === 'disputed' ? [t('groupExchanges.detail.next.coordinator')] : [];
  })();
  if (canDecline) nextSteps.push(t('groupExchanges.detail.next.canDecline'));

  /*
    🔴 "Complete" moved credits for every participant on ONE tap, and "Confirm" committed a
    participant's hours the same way; only Cancel asked first (audit 2026-09-07, C/F-1).
  */
  function confirmComplete() {
    confirm({
      title: t('groupExchanges.detail.actions.completeTitle'),
      message: [totalsLine, t('groupExchanges.detail.actions.completeDescription')].filter(Boolean).join('\n\n'),
      confirmLabel: t('groupExchanges.detail.actions.complete'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'group-exchange-complete-confirm',
      onConfirm: () => runAction('complete'),
    });
  }

  function confirmConfirm() {
    confirm({
      title: t('groupExchanges.detail.actions.confirmTitle'),
      // Only someone paying can be short. The organiser may be reading about other people.
      message: [
        ...ownLines,
        mine.some((person) => person.role === 'receiver') ? creditWarning : null,
        t('groupExchanges.detail.actions.confirmDescription'),
      ].filter(Boolean).join('\n\n'),
      confirmLabel: t('groupExchanges.detail.actions.confirm'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'group-exchange-confirm-confirm',
      onConfirm: () => runAction('confirm'),
    });
  }

  function confirmCancel() {
    confirm({
      title: t('groupExchanges.detail.actions.cancelTitle'),
      message: t('groupExchanges.detail.actions.cancelDescription'),
      confirmLabel: t('groupExchanges.detail.actions.cancel'),
      // "Cancel" beside "Cancel exchange" did not say which one leaves things as they are.
      cancelLabel: t('groupExchanges.detail.actions.keep'),
      variant: 'danger',
      onConfirm: () => runAction('cancel'),
    });
  }

  function confirmDecline() {
    confirm({
      title: t('groupExchanges.detail.actions.declineTitle'),
      message: t('groupExchanges.detail.actions.declineDescription'),
      confirmLabel: t('groupExchanges.detail.actions.decline'),
      cancelLabel: t('groupExchanges.detail.actions.stay'),
      variant: 'danger',
      confirmTestID: 'group-exchange-decline-confirm',
      onConfirm: runDecline,
    });
  }

  function confirmStart() {
    confirm({
      title: t('groupExchanges.detail.actions.startTitle'),
      // All of it is always there: said only when it applies, it would tell on someone.
      message: [
        t('groupExchanges.detail.actions.startDescription'),
        t('groupExchanges.detail.actions.startCoordinator'),
        t('groupExchanges.detail.actions.startCredits'),
      ].join('\n\n'),
      confirmLabel: t('groupExchanges.detail.actions.start'),
      cancelLabel: t('common:buttons.cancel'),
      confirmTestID: 'group-exchange-start-confirm',
      onConfirm: () => runAction('start'),
    });
  }

  const changedPeople = (title: string) => (nowWaiting: boolean) => (
    nowWaiting ? { title, description: t('groupExchanges.detail.done.waiting') } : { title }
  );

  function confirmRemove(person: PersonLine) {
    confirm({
      title: t('groupExchanges.detail.actions.removeTitle', { name: person.name }),
      message: t('groupExchanges.detail.actions.removeDescription'),
      confirmLabel: t('groupExchanges.create.remove'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      confirmTestID: 'group-exchange-remove-confirm',
      onConfirm: () => change(
        (current) => removeGroupExchangePerson(current.id, person.userId),
        changedPeople(t('groupExchanges.detail.done.removed', { name: person.name })),
        t('groupExchanges.detail.actions.removeFailed'),
      ),
    });
  }

  const renderPeople = (people: PersonLine[], heading: string) => (people.length === 0 ? null : (
    <View className="gap-1">
      <Text className="text-xs font-semibold leading-5" style={{ color: theme.textSecondary }} accessibilityRole="header">{heading}</Text>
      {people.map((person) => (
        <PersonRow
          key={person.key}
          person={person}
          isViewer={person.userId === user?.id}
          isCompleted={isCompleted}
          showConfirmation={person.isParticipant && (isPending || isCompleted)}
          onRemove={canEdit && person.isParticipant ? () => confirmRemove(person) : undefined}
          removeDisabled={locked}
        />
      ))}
    </View>
  ));

  return (
    <ScreenShell title={t('groupExchanges.detail.title')} backLabel={t('common:buttons.back')} refreshing={isLoading} onRefresh={refresh} scrollRef={scrollRef}>
      <RefreshFailedNotice error={error} onRetry={refresh} isRetrying={isLoading} testID="group-exchange-refresh-failed" />
      <View className="mb-4 gap-2">
        <View className="flex-row">
          <Chip size="sm" variant="soft" color={statusColor}><Chip.Label>{status}</Chip.Label></Chip>
        </View>
        <Text className="text-xl font-bold leading-7" style={{ color: theme.text }} accessibilityRole="header">{exchange.title}</Text>
        <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
          {isOrganizer ? t('groupExchanges.card.youOrganise') : t('groupExchanges.card.organisedBy', { name: organiserName })}
        </Text>
        <View className="flex-row flex-wrap gap-x-3">
          {kindLabel ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{kindLabel}</Text> : null}
          {createdDate ? (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('groupExchanges.detail.created', { date: createdDate })}</Text>
          ) : null}
        </View>
        {exchange.description ? (
          <Text className="text-base leading-6" style={{ color: theme.text }}>{exchange.description}</Text>
        ) : null}
      </View>

      {nextSteps.length > 0 || notices.length > 0 ? (
        <HeroCard
          className="mb-4 rounded-panel p-0"
          style={{ borderWidth: 1, borderColor: theme.borderSubtle }}
          onLayout={(event) => { nextTop.current = event.nativeEvent.layout.y; }}
          testID="group-exchange-next"
        >
          <HeroCard.Body className="gap-3 p-4">
            {isCompleted || isCancelled ? null : (
              <Text className="text-base font-semibold" style={{ color: theme.text }} accessibilityRole="header">{t('groupExchanges.detail.next.title')}</Text>
            )}
            {notices.map((notice) => (
              <View key={notice} accessibilityRole="alert" accessibilityLiveRegion="polite" className="flex-row items-start gap-2 rounded-panel-inner bg-warning/10 p-3" testID="group-exchange-notice">
                <View className="pt-0.5"><Ionicons name="warning-outline" size={16} color={theme.warning} /></View>
                <Text className="min-w-0 flex-1 text-sm leading-5" style={{ color: theme.text }}>{notice}</Text>
              </View>
            ))}
            {isDraft ? null : ownLines.map((line) => (
              <Text key={line} className="text-base font-semibold" style={{ color: theme.text }} testID="group-exchange-you-will">{line}</Text>
            ))}
            {nextSteps.map((step) => (
              <Text key={step} className="text-sm leading-5" style={{ color: theme.textSecondary }}>{step}</Text>
            ))}
            {canEdit && isDraft && hasBothSides ? (
              <HeroButton variant="primary" onPress={confirmStart} isDisabled={locked || startProblem !== null} testID="group-exchange-start">
                <HeroButton.Label>{t('groupExchanges.detail.actions.start')}</HeroButton.Label>
              </HeroButton>
            ) : null}
            {canConfirm ? (
              <HeroButton variant="primary" onPress={confirmConfirm} isDisabled={locked}>
                <HeroButton.Label>{t('groupExchanges.detail.actions.confirm')}</HeroButton.Label>
              </HeroButton>
            ) : null}
            {canComplete ? (
              <HeroButton variant="primary" onPress={confirmComplete} isDisabled={locked}>
                <HeroButton.Label>{t('groupExchanges.detail.actions.complete')}</HeroButton.Label>
              </HeroButton>
            ) : null}
          </HeroCard.Body>
        </HeroCard>
      ) : null}

      {/*
        🔴 This block used to read `calculated_split` as a from-member / to-member matrix,
        which the server has never sent, and printed the response's own field names at the
        member. The server sends one row per person: who earns and who pays.
      */}
      <HeroCard className="mb-4 rounded-panel p-0" style={{ borderWidth: 1, borderColor: theme.borderSubtle }}>
        <HeroCard.Body className="gap-3 p-4">
          <Text className="text-base font-semibold" style={{ color: theme.text }} accessibilityRole="header">{peopleHeading}</Text>
          {lines.length === 0 ? (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('groupExchanges.detail.noParticipants')}</Text>
          ) : null}
          {renderPeople(giving, t('groupExchanges.create.providers', { count: giving.length }))}
          {renderPeople(receiving, t('groupExchanges.create.receivers', { count: receiving.length }))}
          {fundHours > 0 ? (
            <Text className="text-sm leading-5" style={{ color: theme.text }}>{t(isCompleted ? 'groupExchanges.summary.fundDone' : 'groupExchanges.summary.fund', { count: fundHours })}</Text>
          ) : null}
          {canEdit ? (
            <HeroButton variant="secondary" onPress={() => setAdding(true)} isDisabled={locked} testID="group-exchange-add-people">
              <Ionicons name="person-add-outline" size={16} color={theme.text} />
              <HeroButton.Label>{t('groupExchanges.detail.addPeople')}</HeroButton.Label>
            </HeroButton>
          ) : null}
        </HeroCard.Body>
      </HeroCard>

      {canCancel ? (
        <HeroButton variant="danger-soft" onPress={confirmCancel} isDisabled={locked}>
          <HeroButton.Label>{t('groupExchanges.detail.actions.cancel')}</HeroButton.Label>
        </HeroButton>
      ) : null}

      {canDecline ? (
        <HeroButton variant="danger-soft" onPress={confirmDecline} isDisabled={locked} testID="group-exchange-decline">
          <HeroButton.Label>{t('groupExchanges.detail.actions.decline')}</HeroButton.Label>
        </HeroButton>
      ) : null}

      {canEdit ? (
        <AddPersonSheet
          viewer={user}
          visible={adding}
          onClose={() => setAdding(false)}
          kind={exchange.split_type}
          usualHours={Number(exchange.total_hours)}
          excludeIds={new Set(participants.map((person) => person.user_id))}
          busy={locked}
          error={error}
          onRetry={refresh}
          isRetrying={isLoading}
          onAdd={(person, payload) => {
            void change(
              (current) => addGroupExchangePerson(current.id, payload),
              changedPeople(t('groupExchanges.detail.done.added', { name: person.name })),
              t('groupExchanges.detail.actions.addFailed'),
            );
          }}
        />
      ) : null}
      {confirmDialog}
    </ScreenShell>
  );
}

function ScreenShell({ children, title, backLabel, refreshing = false, onRefresh, scrollRef }: { children: React.ReactNode; title: string; backLabel: string; refreshing?: boolean; onRefresh?: () => void; scrollRef?: React.RefObject<ScrollView | null> }) {
  const primary = usePrimaryColor();
  const theme = useTheme();
  const bottomInset = useBottomInset();
  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={title} backLabel={backLabel} fallbackHref={LIST_HREF} />
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1, backgroundColor: theme.bg }}
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={primary} colors={[primary]} /> : undefined}
        contentContainerStyle={{ padding: 16, paddingBottom: 24 + bottomInset, flexGrow: 1 }}
      >
        {children}
      </ScrollView>
    </SafeAreaView>
  );
}

/** A person, what they earn or pay, and whether they have confirmed. Pressing it opens their profile. */
function PersonRow({ person, isViewer, isCompleted, showConfirmation, onRemove, removeDisabled }: {
  person: PersonLine;
  isViewer: boolean;
  isCompleted: boolean;
  showConfirmation: boolean;
  onRemove?: () => void;
  removeDisabled: boolean;
}) {
  const { t } = useTranslation('exchanges');
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const name = isViewer ? t('groupExchanges.detail.you', { name: person.name }) : person.name;
  const line = person.hours !== null && person.hours > 0
    ? t(`groupExchanges.summary.${person.role === 'receiver' ? (isCompleted ? 'paid' : 'pays') : (isCompleted ? 'earned' : 'earns')}`, { name, count: person.hours })
    : name;
  const confirmation = showConfirmation ? t(person.confirmed ? 'groupExchanges.detail.confirmed' : 'groupExchanges.detail.unconfirmed') : null;
  const effort = person.effort !== null ? t('groupExchanges.detail.effort', { share: person.effort }) : null;
  const spoken = [line, effort, confirmation].filter(Boolean).join('. ');
  const opensProfile = person.isParticipant && !isViewer;

  const body = (
    <View className="min-h-12 flex-row items-center gap-3 py-1">
      <Avatar uri={person.avatar} name={person.name} size={36} decorative />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-semibold leading-5" style={{ color: theme.text }} numberOfLines={fontScale > 1.3 ? undefined : 2}>{line}</Text>
        {effort ? <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{effort}</Text> : null}
        {confirmation ? (
          <View className="flex-row items-center gap-1">
            <Ionicons name={person.confirmed ? 'checkmark-circle' : 'time-outline'} size={13} color={person.confirmed ? theme.success : theme.textSecondary} />
            <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>{confirmation}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );

  return (
    <View className="flex-row items-center">
      {opensProfile ? (
        <NativePressable
          className="min-w-0 flex-1"
          accessibilityLabel={spoken}
          accessibilityHint={t('groupExchanges.detail.opensProfile')}
          feedback="highlight"
          onPress={() => router.push({ pathname: '/(modals)/member-profile', params: { id: String(person.userId) } })}
        >
          {body}
        </NativePressable>
      ) : (
        <View className="min-w-0 flex-1" accessible accessibilityLabel={spoken}>{body}</View>
      )}
      {onRemove ? (
        <NativePressable
          className="h-12 w-12 items-center justify-center"
          accessibilityLabel={t('groupExchanges.create.removeParticipant', { name: person.name })}
          disabled={removeDisabled}
          feedback="highlight"
          onPress={onRemove}
        >
          <Ionicons name="close" size={20} color={theme.textSecondary} />
        </NativePressable>
      ) : null}
    </View>
  );
}

export default withRouteGate(GroupExchangeDetailScreen, 'group-exchange-detail');
