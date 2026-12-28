// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * One exchange, and the actions the signed-in member can take on it.
 *
 * 🔴 NEW on 2026-08-21. This screen is the missing half of the timebanking exchange on
 * mobile. The app could create a request (`POST /v2/exchanges`) and nothing else: the
 * provider had no way to accept, neither side could start, complete, confirm hours or
 * cancel, and the notification telling the provider a request had arrived linked to the
 * LISTING screen with the exchange's id, which showed "Listing not found".
 *
 * The credit transfer happens on the SECOND confirmation, server-side, inside a database
 * transaction. Two refusals are therefore ordinary rather than exceptional and are shown
 * with the server's own wording: not enough credits (422), and the other party having left
 * the community mid-exchange (409). Neither moves any credits.
 */

import { useConfirm } from '@/components/ui/useConfirm';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { Card as HeroCard } from 'heroui-native';
import { Chip } from '@/components/ui/StatusChip';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import { useTranslation } from 'react-i18next';

import {
  acceptExchangeRequest,
  cancelExchangeRequest,
  completeExchangeRequest,
  confirmExchangeRequest,
  declineExchangeRequest,
  disputeExchangeRequest,
  DISPUTE_REASONS,
  EXCHANGE_STATUSES,
  exchangeRequestActions,
  exchangeSides,
  getExchangeRequest,
  startExchangeRequest,
  type DisputeReason,
  type ExchangeRequest,
  type ExchangeRequestHistoryEntry,
  type ExchangeRequestStatus,
  type ExchangeYearThanks,
} from '@/lib/api/exchangeRequests';
import { getExchangeWorkflowConfig } from '@/lib/api/exchanges';
import { describeApiError } from '@/lib/api/describeApiError';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import * as Haptics from '@/lib/haptics';
import AppTopBar from '@/components/ui/AppTopBar';
import Avatar from '@/components/ui/Avatar';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import { Ionicons } from '@/components/ui/Icon';
import NativePressable from '@/components/ui/NativePressable';
import { useAppToast } from '@/components/ui/AppToast';
import BottomSheet from '@/components/ui/BottomSheet';
import TextArea from '@/components/ui/TextArea';
import ErrorState from '@/components/ui/ErrorState';
import Input from '@/components/ui/Input';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import MemberLink from '@/components/MemberLink';
import ExchangeThanks from '@/components/exchanges/ExchangeThanks';
import { dateLocale } from '@/lib/utils/dateLocale';

import { formatDecimal, parseDecimalInput } from '@/lib/utils/decimal';
import { ApiResponseError } from '@/lib/api/client';
import { withRouteGate } from '@/components/withRouteGate';

/** Still going on: there is something to arrange with the other member. */
const OPEN_STATUSES: ReadonlySet<ExchangeRequestStatus> = new Set([
  'pending_provider', 'pending_broker', 'accepted', 'in_progress', 'pending_confirmation', 'disputed',
]);
/** From here on somebody can have confirmed hours. */
const CONFIRMABLE_STATUSES: ReadonlySet<ExchangeRequestStatus> = new Set(['in_progress', 'pending_confirmation', 'completed', 'disputed']);
/** What the server writes in the history, and the words for it. */
const HISTORY_KEYS: Record<string, string> = {
  request_created: 'request_created',
  provider_confirmed: 'confirmed',
  requester_confirmed: 'confirmed',
  dispute_resolved: 'dispute_resolved',
  reversed: 'reversed',
};

function formatDateTime(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(dateLocale(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function ExchangeRequestDetailScreen() {
  const { t } = useTranslation('exchanges');
  const theme = useTheme();
  const { user } = useAuth();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const params = useLocalSearchParams<{ id?: string }>();
  const id = typeof params.id === 'string' && /^\d+$/.test(params.id) ? Number(params.id) : 0;

  const { data, isLoading, error, errorStatus, refresh } = useApi(
    () => getExchangeRequest(id),
    [id],
    { enabled: id > 0 },
  );

  // 🔴 Re-read whenever the screen comes back into focus.
  //
  // An exchange is a TWO-PARTY record: the other member accepts, starts or confirms on
  // their own phone, and this screen would otherwise keep showing whatever it fetched when
  // it first opened. Measured on 2026-08-21: after the requester confirmed on the second
  // emulator, the provider's already-open screen still read "Awaiting confirmation" and
  // "Not confirmed yet" while the API and database both said completed. Deep-linking to the
  // same id does not remount the screen, so `useApi`'s dependency array never changes and
  // nothing refetches.
  //
  // Not on the first showing: the page is loading then already.
  const hasShown = useRef(false);
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  useFocusEffect(
    useCallback(() => {
      if (hasShown.current) latestRefresh.current();
      hasShown.current = true;
    }, []),
  );

  const exchange = (data?.data ?? null) as ExchangeRequest | null;
  const viewerId = user?.id ?? null;
  const sides = exchange ? exchangeSides(exchange, viewerId) : null;
  const other = sides?.other;
  const otherName = other?.name ?? t('requests.withMemberUnknown');

  const actions = useMemo(
    () =>
      exchange
        ? exchangeRequestActions(exchange, viewerId)
        : {
            canAccept: false,
            canDecline: false,
            canStart: false,
            canComplete: false,
            canConfirm: false,
            canCancel: false,
            awaitingOtherConfirmation: false,
            canReportProblem: false,
          },
    [exchange, viewerId],
  );

  const [busy, setBusy] = useState<string | null>(null);
  // The thank-you shown when THIS member's confirmation completed the exchange (AWID
  // feedback, Nov 2026: "warmth, and community"), with their year so far.
  const [thanks, setThanks] = useState<ExchangeYearThanks | null>(null);
  const { hasModule, hasFeature } = useTenant();
  // Both are needed, as on the website: the button led to a page that refused to send.
  const canMessage = hasModule('messages') && hasFeature('direct_messaging') && Boolean(other?.id) && other?.id !== viewerId;
  const openMessages = () => router.push({
    pathname: '/(modals)/thread',
    // The name too, or the thread opens titled "Conversation" (B/F-28).
    params: { recipientId: String(other?.id), ...(other?.name ? { name: other.name } : {}) },
  } as never);
  const pendingActionRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const [confirmSheetOpen, setConfirmSheetOpen] = useState(false);
  // Journey 3.20 — reporting a problem. No reason is pre-selected: a pre-ticked answer in
  // a report is a guess put in the member's mouth, and a broker reads these.
  const [reportSheetOpen, setReportSheetOpen] = useState(false);
  const [reportReason, setReportReason] = useState<DisputeReason | null>(null);
  const [reportDetails, setReportDetails] = useState('');
  // Pre-filled with the hours already agreed, because that is the answer in most cases and
  // an empty field invites a typo into the one step that moves credits.
  const [hoursInput, setHoursInput] = useState('');
  const [hoursError, setHoursError] = useState<string | null>(null);
  const [declineSheetOpen, setDeclineSheetOpen] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  /*
    🔴 The server moves hours that are too far from the proposed ones to the nearest it allows, and
    says nothing: somebody who confirmed 3 of 2 proposed had 2.5 recorded. So they are told first.
  */
  const [variance, setVariance] = useState<number | null>(null);
  useEffect(() => {
    if (!confirmSheetOpen || variance !== null) return;
    // Without an answer nothing is checked here; the server still decides.
    void getExchangeWorkflowConfig().then((response) => {
      const percent = ('data' in response ? response.data : response)?.max_hour_variance_percent;
      if (mountedRef.current && typeof percent === 'number' && percent >= 0) setVariance(percent / 100);
    }).catch(() => undefined);
  }, [confirmSheetOpen, variance]);
  const allowedHours = exchange && variance !== null && exchange.proposed_hours > 0
    ? { min: exchange.proposed_hours * Math.max(0, 1 - variance), max: exchange.proposed_hours * (1 + variance) }
    : null;

  const run = useCallback(
    async (key: string, fn: () => Promise<unknown>, successMessage: string): Promise<boolean> => {
      if (pendingActionRef.current || !mountedRef.current || isLoading || error) return false;
      pendingActionRef.current = true;
      setBusy(key);
      try {
        await fn();
        if (!mountedRef.current) return false;
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast({ title: successMessage, variant: 'success' });
        refresh();
        return true;
      } catch (err) {
        if (!mountedRef.current) return false;
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        showToast({
          variant: 'danger',
          title: t('requests.actionFailedTitle'),
          // The server's own sentence when it is fit to show — "not enough credits" is
          // worth far more to a member than "something went wrong".
          description: describeApiError(err, t('requests.actionFailedFallback')),
        });
        // 🔴 Resolving here used to look exactly like success to the caller, whose
        // `.then(() => router.back())` then popped the member back to the list with the
        // exchange still open (audit 2026-09-05, S2-01).
        //
        // A refusal (409 the other member moved first, 422 no longer allowed, 404 gone)
        // means the screen is showing a state the server no longer has — so the buttons
        // that just failed would stay on screen, inviting the same tap again. Re-read
        // (audit 2026-09-07, B/F-07).
        // A lost response can also hide a committed action. Re-read without
        // automatically repeating the write or claiming it succeeded.
        if (err instanceof ApiResponseError && ([0, 404, 409, 422].includes(err.status) || err.status >= 500)) {
          refresh();
        }
        return false;
      } finally {
        pendingActionRef.current = false;
        if (mountedRef.current) setBusy(null);
      }
    },
    [refresh, showToast, t, isLoading, error],
  );

  const submitReport = useCallback(async () => {
    if (!exchange || !reportReason) return;
    /*
      The sheet closes FIRST, then the request runs. The other way round leaves a sheet
      sitting over the screen while a slow request finishes, and this app has already been
      bitten by a sheet outliving the screen underneath it.
    */
    setReportSheetOpen(false);
    await run(
      'report',
      () => disputeExchangeRequest(exchange.id, reportReason, reportDetails),
      // Matches the server's own message, which is translated for this member's language.
      t('requests.dispute.sent'),
    );
  }, [exchange, reportReason, reportDetails, run, t]);

  /*
    Which hours the OTHER member has already confirmed, if they went first. The server
    (`ExchangeWorkflowService::processConfirmations`) completes the exchange when both
    figures match, averages them when they differ by 0.25 h or less, and otherwise marks
    the exchange DISPUTED — no credits move and a broker has to step in.
  */
  const otherPartyConfirmedHours = useMemo(() => {
    if (!exchange || !viewerId) return null;
    const viewerIsRequester = exchange.requester?.id === viewerId;
    const value = viewerIsRequester ? exchange.provider_confirmed_hours : exchange.requester_confirmed_hours;
    return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
  }, [exchange, viewerId]);

  const openConfirmSheet = useCallback(() => {
    if (!exchange) return;
    /*
      🔴 The pre-fill used to be the PROPOSED figure even when the other member had already
      confirmed a different one. Requester confirms 2.5 h, provider's sheet says "2",
      provider taps Confirm → Disputed, although both agreed (audit 2026-09-07, B/F-04).
      The other member's confirmed figure comes first, then the agreed final figure, then
      the proposal — and it is written the way this member's locale writes decimals.
    */
    const suggested = otherPartyConfirmedHours ?? exchange.final_hours ?? exchange.proposed_hours;
    setHoursInput(typeof suggested === 'number' && suggested > 0 ? formatDecimal(suggested, 2) : '');
    setHoursError(null);
    setConfirmSheetOpen(true);
  }, [exchange, otherPartyConfirmedHours]);

  const submitConfirmation = async () => {
    if (!exchange) return;
    const hours = parseDecimalInput(hoursInput) ?? Number.NaN;
    if (!Number.isFinite(hours) || hours <= 0) {
      setHoursError(t('requests.hoursInvalidBody'));
      return;
    }
    if (allowedHours && (hours < allowedHours.min - 0.005 || hours > allowedHours.max + 0.005)) {
      setHoursError(t('requests.hoursOutside', { min: formatDecimal(allowedHours.min, 2), max: formatDecimal(allowedHours.max, 2) }));
      return;
    }
    setConfirmSheetOpen(false);
    // Filled inside the request, read after it (an object, so the type is not narrowed to null).
    const outcome: { thanks: ExchangeYearThanks | null } = { thanks: null };
    const confirmed = await run(
      'confirm',
      async () => {
        const response = await confirmExchangeRequest(exchange.id, hours);
        // Only when this confirmation completed it: the server then adds the member's year.
        const result = response?.data;
        if (result?.status === 'completed' && result.thanks) outcome.thanks = result.thanks;
      },
      t('requests.confirmedToast'),
    );
    if (confirmed && outcome.thanks && mountedRef.current) setThanks(outcome.thanks);
  };

  /** Back to where the member came from, or to their exchanges when a notification opened this. */
  const leave = () => {
    if (typeof router.canGoBack === 'function' && !router.canGoBack()) router.replace('/(modals)/exchange-requests' as Href);
    else router.back();
  };

  const submitDecline = async () => {
    if (!exchange) return;
    setDeclineSheetOpen(false);
    const hasDeclined = await run('decline', () => declineExchangeRequest(exchange.id, declineReason.trim()), t('requests.declinedToast'));
    if (hasDeclined) leave();
  };

  /** Whose turn it is, when it is not this member's. */
  const waitingLine = (): string | null => {
    if (!exchange) return null;
    if (actions.awaitingOtherConfirmation) return t('requests.awaitingOther');
    switch (exchange.status) {
      case 'pending_provider': return actions.canAccept ? null : t('requests.waiting.answer', { name: otherName });
      case 'pending_broker': return t('requests.waiting.coordinator');
      case 'accepted': return actions.canStart ? null : t('requests.waiting.start', { name: otherName });
      case 'disputed': return t('requests.waiting.review');
      default: return null;
    }
  };

  const renderActions = () => {
    if (!exchange) return null;

    const buttons: {
      key: string;
      label: string;
      onPress: () => void;
      variant?: 'primary' | 'secondary' | 'tertiary';
    }[] = [];

    if (actions.canAccept) {
      buttons.push({
        key: 'accept',
        label: t('requests.actions.accept'),
        onPress: () =>
          void run('accept', () => acceptExchangeRequest(exchange.id), t('requests.acceptedToast')),
      });
    }
    if (actions.canStart) {
      buttons.push({
        key: 'start',
        label: t('requests.actions.start'),
        onPress: () =>
          void run('start', () => startExchangeRequest(exchange.id), t('requests.startedToast')),
      });
    }
    if (actions.canComplete) {
      buttons.push({
        key: 'complete',
        label: t('requests.actions.complete'),
        onPress: () =>
          void run(
            'complete',
            () => completeExchangeRequest(exchange.id),
            t('requests.completedToast'),
          ),
      });
    }
    if (actions.canConfirm) {
      buttons.push({
        key: 'confirm',
        label: t('requests.actions.confirm'),
        // One main button: while the work goes on, "Mark as done" is the usual next step.
        variant: actions.canComplete ? 'secondary' : 'primary',
        onPress: openConfirmSheet,
      });
    }
    if (actions.canDecline) {
      buttons.push({
        key: 'decline',
        label: t('requests.actions.decline'),
        variant: 'secondary',
        // The other member is told, and it cannot be taken back: one tap was too little.
        onPress: () => {
          setDeclineReason('');
          setDeclineSheetOpen(true);
        },
      });
    }
    if (actions.canReportProblem) {
      buttons.push({
        key: 'report',
        label: t('requests.dispute.action'),
        variant: 'secondary',
        onPress: () => {
          setReportReason(null);
          setReportDetails('');
          setReportSheetOpen(true);
        },
      });
    }
    if (actions.canCancel) {
      buttons.push({
        key: 'cancel',
        label: t('requests.actions.cancel'),
        variant: 'tertiary',
        onPress: () =>
          confirm({
            title: t('requests.cancelConfirmTitle'),
            message: t('requests.cancelConfirmMessage'),
            confirmLabel: t('requests.cancelConfirmAction'),
            // "Cancel" beside "Cancel exchange" did not say which of the two leaves it alone.
            cancelLabel: t('requests.actions.cancelSheet'),
            variant: 'danger',
            onConfirm: () =>
              void run(
                'cancel',
                () => cancelExchangeRequest(exchange.id),
                t('requests.cancelledToast'),
              ).then((ok) => {
                if (ok) leave();
              }),
          }),
      });
    }

    /*
      🔴 The waiting line is NOT an else-branch of "there are no buttons", and that
      distinction is a real defect this caught. Adding "Report a problem" gave this member
      a button, which silently removed "You have confirmed, waiting for the other member"
      — the one thing they needed to read. State and actions are separate things.
    */
    const statusLine = waitingLine();

    // Wrapping row with grow-to-fit buttons: the same shape as FormActionFooter, and for
    // the same reason — a fixed row clipped its last button at every screen width.
    return (
      <>
        {statusLine ? (
          <Text className="text-sm leading-5" style={{ color: theme.text }} testID="exchange-waiting">{statusLine}</Text>
        ) : null}
        {buttons.length > 0 ? (
          <View className="flex-row flex-wrap gap-2">
            {buttons.map((button) => (
              <HeroButton
                key={button.key}
                variant={button.variant ?? 'primary'}
                isDisabled={busy !== null || isLoading || Boolean(error)}
                onPress={button.onPress}
                style={{ flexGrow: 1, flexBasis: 'auto' }}
                testID={`exchange-action-${button.key}`}
              >
                <HeroButton.Label>{button.label}</HeroButton.Label>
              </HeroButton>
            ))}
          </View>
        ) : null}
      </>
    );
  };

  const hoursText = (key: string, value: number | null, more: Record<string, unknown> = {}) => {
    const hours = Number(value) || 0;
    // `count` stays a number for the plural; `replace` is what is written.
    return t(key, { count: hours, ...more, replace: { ...more, count: formatDecimal(hours, 2) } });
  };

  const confirmationLine = (name: string | null, at: string | null, hours: number | null) => (
    <View className="flex-row flex-wrap items-center gap-x-2">
      <Text className="text-sm font-semibold" style={{ color: theme.text }}>{name ?? t('requests.withMemberUnknown')}</Text>
      <Text className="text-sm" style={{ color: theme.textSecondary }}>
        {at ? hoursText('requests.confirmedHoursAt', hours, { when: formatDateTime(at) ?? '' }) : t('requests.notConfirmedYet')}
      </Text>
    </View>
  );

  const historyText = ({ action, new_status: status }: ExchangeRequestHistoryEntry) => {
    const key = HISTORY_KEYS[action];
    if (key) return t(`requests.history.${key}`);
    // What it changed to says more than that it changed.
    return status && (EXCHANGE_STATUSES as readonly string[]).includes(status)
      ? t(`requests.status.${status}`) : t('requests.history.status_changed');
  };

  const heading = (text: string) => (
    <Text className="text-base font-bold" style={{ color: theme.text }} accessibilityRole="header">{text}</Text>
  );
  const note = (label: string, text: string) => (
    <View className="gap-1">
      <Text className="text-xs font-bold uppercase" style={{ color: theme.textSecondary }}>{label}</Text>
      <Text className="text-sm leading-5" style={{ color: theme.text }}>{text}</Text>
    </View>
  );
  const isUnavailable = id <= 0 || isRefusalStatus(errorStatus);
  const listingTitle = exchange?.listing?.title;
  const creditsMove = exchange && sides && exchange.status !== 'cancelled' && exchange.status !== 'expired'
    ? (sides.viewerHelps ? t('requests.creditsToYou') : t('requests.creditsTo', { name: sides.helper?.name ?? t('requests.withMemberUnknown') }))
    : null;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={t('requests.detailTitle')} backLabel={t('common:back')} fallbackHref={'/(modals)/exchange-requests' as Href} />

      {isLoading && !exchange ? (
        <LoadingSpinner />
      ) : isUnavailable && !exchange ? (
        /* 🔴 An exchange between two other members answers 403/404. Retrying it produces
           the same answer for ever. */
        <View className="px-4">
          <ErrorState
            icon="lock-closed-outline"
            title={t('common:errors.notAvailableTitle')}
            subtitle={t('common:errors.notAvailableHint')}
            testID="exchange-request-detail-refused"
          />
        </View>
      ) : error || !exchange ? (
        <View className="px-4">
          <ErrorState
            title={t('requests.detailLoadFailed')}
            subtitle={error ?? undefined}
            onRetry={refresh}
            testID="exchange-request-detail-error"
          />
        </View>
      ) : (
        <ScrollView
          className="flex-1"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 40, gap: 12 }}
          refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refresh} />}
        >
          {thanks ? (
            <ExchangeThanks
              neighbours={thanks.neighbours_this_year}
              hours={thanks.hours_this_year}
              onClose={() => setThanks(null)}
              partnerName={other?.name?.split(' ')[0] ?? null}
              onSendMessage={canMessage ? openMessages : null}
            />
          ) : null}
          <HeroCard variant="default" className="rounded-panel p-0">
            <HeroCard.Body className="gap-4 p-4">
              <View className="gap-2">
                <Chip size="sm" variant="soft" className="self-start" color={exchange.status === 'completed' ? 'success' : 'default'}>
                  <Chip.Label>{t(`requests.status.${exchange.status}`)}</Chip.Label>
                </Chip>
                {listingTitle ? (
                  <NativePressable
                    onPress={() => router.push({ pathname: '/(modals)/exchange-detail', params: { id: String(exchange.listing_id) } })}
                    accessibilityLabel={t('requests.openListing', { title: listingTitle })}
                    className="w-full"
                    contentClassName="min-h-12 flex-row items-center gap-2"
                    testID="exchange-listing-link"
                  >
                    <Text className="min-w-0 flex-1 text-lg font-bold" style={{ color: theme.text }}>{listingTitle}</Text>
                    <Ionicons name="chevron-forward" size={18} color={theme.textMuted} />
                  </NativePressable>
                ) : (
                  <Text className="text-lg font-bold" style={{ color: theme.text }}>{t('requests.untitledListing')}</Text>
                )}
              </View>

              <MemberLink
                memberId={other?.id}
                name={otherName}
                details={[sides?.viewerHelps ? t('requests.roleProvider') : t('requests.roleRequester')]}
                className="w-full"
                contentClassName="flex-row items-center gap-3"
                testID="exchange-other-member"
              >
                <Avatar uri={other?.avatar} name={other?.name} size={44} decorative />
                <View className="min-w-0 flex-1">
                  <Text className="text-base font-semibold" style={{ color: theme.text }}>{otherName}</Text>
                  <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>
                    {sides?.viewerHelps ? t('requests.roleProvider') : t('requests.roleRequester')}
                  </Text>
                </View>
              </MemberLink>

              <View className="gap-1">
                <Text className="text-sm leading-5" style={{ color: theme.text }}>
                  {[
                    hoursText('requests.proposedHours', exchange.proposed_hours),
                    exchange.final_hours !== null ? hoursText('requests.finalHours', exchange.final_hours) : null,
                  ].filter(Boolean).join(' · ')}
                </Text>
                {creditsMove ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} testID="exchange-credits">{creditsMove}</Text> : null}
              </View>

              {exchange.message ? note(t('requests.noteLabel'), exchange.message) : null}
              {exchange.broker_notes ? note(t('requests.coordinatorNoteLabel'), exchange.broker_notes) : null}

              {renderActions()}
              {canMessage && OPEN_STATUSES.has(exchange.status) ? (
                <HeroButton variant="secondary" onPress={openMessages} testID="exchange-message">
                  <HeroButton.Label>{t('requests.messageOtherParty', { name: otherName })}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </HeroCard.Body>
          </HeroCard>

          {CONFIRMABLE_STATUSES.has(exchange.status) ? (
            <HeroCard variant="default" className="rounded-panel p-0">
              <HeroCard.Body className="gap-2 p-4">
                {heading(t('requests.confirmationsLabel'))}
                {confirmationLine(exchange.requester?.name, exchange.requester_confirmed_at, exchange.requester_confirmed_hours)}
                {confirmationLine(exchange.provider?.name, exchange.provider_confirmed_at, exchange.provider_confirmed_hours)}
              </HeroCard.Body>
            </HeroCard>
          ) : null}

          {Array.isArray(exchange.status_history) && exchange.status_history.length > 0 ? (
            <HeroCard variant="default" className="rounded-panel p-0">
              <HeroCard.Body className="gap-2 p-4">
                {heading(t('requests.historyLabel'))}
                {exchange.status_history.map((entry, index) => (
                  <View key={`${entry.action}-${index}`}>
                    <Text className="text-sm" style={{ color: theme.text }}>{historyText(entry)}</Text>
                    <Text className="text-xs leading-4" style={{ color: theme.textSecondary }}>
                      {[entry.actor_name, formatDateTime(entry.created_at)].filter(Boolean).join(' · ')}
                    </Text>
                  </View>
                ))}
              </HeroCard.Body>
            </HeroCard>
          ) : null}
        </ScrollView>
      )}

      <BottomSheet
        visible={declineSheetOpen}
        scrollable
        onClose={() => setDeclineSheetOpen(false)}
        title={t('requests.decline.title')}
      >
        <View className="gap-3 pt-2">
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('requests.decline.body', { name: otherName })}</Text>
          <TextArea
            label={t('requests.decline.reasonLabel')}
            value={declineReason}
            onChangeText={setDeclineReason}
            maxLength={500}
            containerClassName="mb-0"
            testID="exchange-decline-reason"
          />
          <View className="flex-row flex-wrap gap-2">
            <HeroButton variant="secondary" onPress={() => setDeclineSheetOpen(false)} style={{ flexGrow: 1, flexBasis: 'auto' }}>
              <HeroButton.Label>{t('requests.actions.cancelSheet')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              variant="danger"
              onPress={() => void submitDecline()}
              isDisabled={busy !== null || isLoading || Boolean(error)}
              style={{ flexGrow: 1, flexBasis: 'auto' }}
              testID="exchange-decline-submit"
            >
              <HeroButton.Label>{t('requests.actions.decline')}</HeroButton.Label>
            </HeroButton>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={reportSheetOpen}
        scrollable
        onClose={() => setReportSheetOpen(false)}
        title={t('requests.dispute.title')}
      >
        <View className="gap-3 pt-2">
          <Text className="text-sm text-muted-foreground">{t('requests.dispute.body')}</Text>
          {/*
            🔴 The safety line is not decoration. This routes to the community's brokers as
            an exchange problem; it is NOT a safeguarding case, and a member in danger must
            not be left thinking it is.
          */}
          <Text className="text-sm text-muted-foreground">{t('requests.dispute.safetyNote')}</Text>
          {/* The reasons were 20 dp high, too small to press with any certainty. */}
          <ChoiceChips
            options={toOptions(DISPUTE_REASONS, (reason) => t(`requests.dispute.reasons.${reason}`))}
            selected={reportReason}
            onSelect={(reason) => { if (reason) setReportReason(reason); }}
            testID="exchange-dispute-reason"
          />
          <TextArea
            value={reportDetails}
            onChangeText={setReportDetails}
            placeholder={t('requests.dispute.detailsPlaceholder')}
            accessibilityLabel={t('requests.dispute.detailsPlaceholder')}
            numberOfLines={4}
            containerClassName="mb-0"
            testID="exchange-dispute-details"
          />
          <View className="flex-row flex-wrap gap-2">
            <HeroButton
              variant="secondary"
              onPress={() => setReportSheetOpen(false)}
              style={{ flexGrow: 1, flexBasis: 'auto' }}
            >
              <HeroButton.Label>{t('requests.actions.cancelSheet')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              onPress={() => void submitReport()}
              // Disabled until a reason is chosen: the server refuses without one, and a
              // button that fails on purpose is worse than one that waits.
              isDisabled={busy !== null || isLoading || Boolean(error) || reportReason === null}
              style={{ flexGrow: 1, flexBasis: 'auto' }}
              testID="exchange-dispute-submit"
            >
              <HeroButton.Label>{t('requests.dispute.submit')}</HeroButton.Label>
            </HeroButton>
          </View>
        </View>
      </BottomSheet>

      <BottomSheet
        visible={confirmSheetOpen}
        scrollable
        onClose={() => setConfirmSheetOpen(false)}
        title={t('requests.confirmSheetTitle')}
      >
        <View className="gap-3 pt-2">
          <Text className="text-sm text-muted-foreground">{t('requests.confirmSheetBody')}</Text>
          {otherPartyConfirmedHours !== null ? (
            <Text className="text-sm font-medium" style={{ color: theme.warning }} testID="exchange-confirm-other-hours">
              {t('requests.confirmSheetOtherConfirmed', { count: otherPartyConfirmedHours, hours: formatDecimal(otherPartyConfirmedHours, 2) })}
            </Text>
          ) : null}
          <Input
            label={t('requests.hoursFieldLabel')}
            accessibilityLabel={t('requests.hoursFieldLabel')}
            value={hoursInput}
            onChangeText={(text) => { setHoursInput(text); setHoursError(null); }}
            keyboardType="decimal-pad"
            helper={allowedHours ? t('requests.hoursAllowed', { min: formatDecimal(allowedHours.min, 2), max: formatDecimal(allowedHours.max, 2) }) : undefined}
            error={hoursError ?? undefined}
            testID="exchange-confirm-hours"
          />
          <View className="flex-row flex-wrap gap-2">
            <HeroButton
              variant="secondary"
              onPress={() => setConfirmSheetOpen(false)}
              style={{ flexGrow: 1, flexBasis: 'auto' }}
            >
              <HeroButton.Label>{t('requests.actions.cancelSheet')}</HeroButton.Label>
            </HeroButton>
            <HeroButton
              onPress={() => void submitConfirmation()}
              isDisabled={busy !== null || isLoading || Boolean(error)}
              style={{ flexGrow: 1, flexBasis: 'auto' }}
              testID="exchange-confirm-submit"
            >
              <HeroButton.Label>{t('requests.actions.confirm')}</HeroButton.Label>
            </HeroButton>
          </View>
        </View>
      </BottomSheet>
      {confirmDialog}
    </SafeAreaView>
  );
}

function ExchangeRequestDetailModal() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${id ?? 'invalid'}`}>
      <ExchangeRequestDetailScreen />
    </ModalErrorBoundary>
  );
}

export default withRouteGate(ExchangeRequestDetailModal, 'exchange-request-detail');
