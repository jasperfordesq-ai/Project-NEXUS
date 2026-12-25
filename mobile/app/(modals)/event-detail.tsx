// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Share, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Spinner } from 'heroui-native';

import ContentTranslation from '@/components/ContentTranslation';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import CommentSheet from '@/components/comments/CommentSheet';
import EventAgenda from '@/components/events/EventAgenda';
import { EventDates, EventNamedSeries } from '@/components/events/EventDates';
import EventFacts from '@/components/events/EventFacts';
import EventJoinBar, { hasJoinBar } from '@/components/events/EventJoinBar';
import EventPeople from '@/components/events/EventPeople';
import EventPolls from '@/components/events/EventPolls';
import EventRegistrationPanel from '@/components/events/EventRegistrationPanel';
import EventSafetyCard from '@/components/events/EventSafetyCard';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import EventYourPlace from '@/components/events/EventYourPlace';
import AccentIcon from '@/components/ui/AccentIcon';
import { useAppToast } from '@/components/ui/AppToast';
import AppTopBar from '@/components/ui/AppTopBar';
import CategoryLabel from '@/components/ui/CategoryLabel';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import { Ionicons } from '@/components/ui/Icon';
import ItemCover from '@/components/ui/ItemCover';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import RemoteImage from '@/components/ui/RemoteImage';
import { Chip } from '@/components/ui/StatusChip';
import { useConfirm } from '@/components/ui/useConfirm';
import { withRouteGate } from '@/components/withRouteGate';
import { ApiResponseError } from '@/lib/api/client';
import { getComments } from '@/lib/api/comments';
import { describeApiError } from '@/lib/api/describeApiError';
import {
  acceptEventWaitlistOffer,
  getEvent,
  joinEventWaitlist,
  leaveEventWaitlist,
  publishEvent,
  removeRsvp,
  rsvpEvent,
  submitEventForReview,
  type CanonicalEvent,
  type EventMetrics,
  type EventRelationship,
} from '@/lib/api/events';
import { isRefusalStatus } from '@/lib/api/refusal';
import { announceEvent, markEventsStale } from '@/lib/events/eventChanges';
import { eventIsOpen, eventRepeatsKey, eventStanding, eventStateChip, mayManageEvent, STANDING_CHIP, type EventStanding } from '@/lib/events/eventState';
import * as Haptics from '@/lib/haptics';
import { useApi } from '@/lib/hooks/useApi';
import { useAuth } from '@/lib/hooks/useAuth';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { colourForSeed, coverSeed } from '@/lib/theme/itemColours';
import { useCategoryListColours, useItemPalette } from '@/lib/theme/useItemColours';
import { imageDescription } from '@/lib/utils/imageDescription';
import { toPlainText } from '@/lib/utils/plainText';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { buildWebUrl } from '@/lib/utils/webUrl';

type Publication = 'submit_for_review' | 'publish';

function mutationKey(action: string, eventId: number): string {
  return `${action}-${eventId}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function EventDetailScreen() {
  const { id } = useLocalSearchParams<{ id?: string | string[] }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  const parsed = typeof id === 'string' ? Number(id) : 0;
  const eventId = Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
  return (
    <ModalErrorBoundary key={`${tenant?.id ?? tenant?.slug ?? 'no-tenant'}:${user?.id ?? 'no-user'}:${eventId}`}>
      <EventDetailContent eventId={eventId} />
    </ModalErrorBoundary>
  );
}

function EventDetailContent({ eventId }: { eventId: number }) {
  const { t } = useTranslation(['events', 'common']);
  const { tenant } = useTenant();
  const theme = useTheme();
  const { data, isLoading, error, errorStatus, refresh } = useApi(() => getEvent(eventId), [eventId], { enabled: eventId > 0, clearOnRefusal: true });
  const event = data?.data ?? null;

  // The row for this event in the list behind this page.
  useEffect(() => { if (event) announceEvent(event); }, [event]);

  // Back from editing or managing it. The first visit is already loading.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  const visited = useRef(false);
  useFocusEffect(useCallback(() => {
    if (visited.current) refreshRef.current();
    visited.current = true;
  }, []));

  async function share() {
    if (!event) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await Share.share({ message: t('detail.shareMessage', { title: event.title, url: buildWebUrl(tenant?.slug, `/events/${event.id}`) }) });
    } catch {
      // The member closed the share sheet.
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={t('detailTitle')}
        backLabel={t('common:back')}
        fallbackHref="/(tabs)/events"
        rightAction={event ? { accessibilityLabel: t('share'), icon: 'share-outline', onPress: share } : undefined}
      />
      {event ? (
        <EventPage event={event} isLoading={isLoading} loadError={error} refresh={refresh} />
      ) : eventId <= 0 ? (
        <EmptyState icon="warning-outline" title={t('detail.invalidId')} />
      ) : isLoading ? (
        <View className="flex-1 items-center justify-center"><LoadingSpinner /></View>
      ) : isRefusalStatus(errorStatus) ? (
        // Asking again cannot help: it was removed, or is not for this member.
        <ErrorState icon="lock-closed-outline" title={t('common:errors.notAvailableTitle')} subtitle={t('common:errors.notAvailableHint')} testID="event-detail-refused" />
      ) : error ? (
        <ErrorState subtitle={error} onRetry={refresh} isRetrying={isLoading} testID="event-detail-error" />
      ) : (
        <EmptyState icon="warning-outline" title={t('detail.notFound')} />
      )}
    </SafeAreaView>
  );
}

function EventPage({ event, isLoading, loadError, refresh }: {
  event: CanonicalEvent;
  isLoading: boolean;
  loadError: string | null;
  refresh: () => void;
}) {
  const { t } = useTranslation(['events', 'common']);
  const { user } = useAuth();
  const primary = usePrimaryColor();
  const palette = useItemPalette();
  const categoryColour = useCategoryListColours('event');
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();

  // What the server answered to the member's last action, until the event is read again.
  const [answered, setAnswered] = useState<{ relationship: EventRelationship; metrics: EventMetrics } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pulled, setPulled] = useState(false);
  const [refreshSignal, setRefreshSignal] = useState(0);
  const busyRef = useRef(false);
  const mounted = useRef(true);
  // Kept until the server has answered, so that trying again is the same request.
  const keys = useRef<Record<string, string>>({});

  useEffect(() => { setAnswered(null); }, [event]);
  useEffect(() => { if (!isLoading) setPulled(false); }, [isLoading]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const relationship = answered?.relationship ?? event.relationship;
  const metrics = answered?.metrics ?? event.metrics;
  const standing = eventStanding({ relationship });
  const isSeriesPage = event.series.recurrence?.is_template === true;
  const isOpen = eventIsOpen(event);
  const isPostponed = event.schedule.operational_state === 'postponed' && event.schedule.publication_state === 'published';

  const refreshAll = useCallback(() => {
    refresh();
    setRefreshSignal((value) => value + 1);
  }, [refresh]);

  function fail(problem: unknown, fallback: string) {
    showToast({ title: t('common:errors.alertTitle'), description: describeApiError(problem, fallback), variant: 'danger' });
  }

  /**
   * One change at a time. When the reply is lost on the way back the event is read again: the
   * change may well have been made, and a member told that it failed would try a second time.
   */
  async function change(
    work: () => Promise<{ relationship: EventRelationship; metrics: EventMetrics } | null>,
    { done, happened, fallback }: {
      done: (relationship: EventRelationship | null) => { title: string; description?: string };
      happened: (relationship: EventRelationship) => boolean;
      fallback: string;
    },
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      let outcome: { relationship: EventRelationship; metrics: EventMetrics } | null;
      try {
        outcome = await work();
      } catch (problem) {
        const lost = problem instanceof ApiResponseError && problem.status === 0;
        const latest = lost ? await getEvent(event.id).then((reply) => reply.data, () => null) : null;
        if (!latest || !happened(latest.relationship)) throw problem;
        outcome = latest;
      }
      if (!mounted.current) return;
      if (outcome) setAnswered({ relationship: outcome.relationship, metrics: outcome.metrics });
      showToast({ ...done(outcome?.relationship ?? null), variant: 'success' });
      refreshAll();
    } catch (problem) {
      if (mounted.current) fail(problem, fallback);
    } finally {
      busyRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function keyFor(action: string): string {
    keys.current[action] ??= mutationKey(action, event.id);
    return keys.current[action];
  }

  function saidYes(next: EventRelationship | null) {
    const now: EventStanding | null = next ? eventStanding({ relationship: next }) : null;
    if (now === 'pending') return { title: t('page.done.pending'), description: t('page.pendingHint') };
    if (now === 'waitlisted') {
      const position = next?.registration.waitlist_position;
      return { title: t('page.done.waitlisted'), description: position ? t('detail.onWaitlistPosition', { position }) : undefined };
    }
    return { title: t('page.done.going') };
  }

  const answer = (status: 'going' | 'interested') => change(async () => {
    const reply = await rsvpEvent(event.id, status, keyFor(`rsvp-${status}`));
    delete keys.current[`rsvp-${status}`];
    return reply.data;
  }, {
    done: (next) => (status === 'going' ? saidYes(next) : { title: t('page.done.interested') }),
    happened: (next) => (status === 'going'
      ? ['confirmed', 'pending', 'waitlisted'].includes(next.registration.state)
      : next.engagement.state === 'interested'),
    fallback: t('rsvpError'),
  });

  const withdraw = (title: string) => change(async () => {
    await removeRsvp(event.id);
    return null;
  }, {
    done: () => ({ title }),
    happened: (next) => next.registration.state !== 'confirmed' && next.registration.state !== 'pending' && next.engagement.state !== 'interested',
    fallback: t('rsvpError'),
  });

  function confirmLeaving() {
    const isRequest = standing === 'pending';
    confirm({
      title: t(isRequest ? 'page.cancelRequestTitle' : 'page.giveUpTitle'),
      message: t(isRequest ? 'page.cancelRequestMessage' : 'page.giveUpMessage'),
      confirmLabel: t(isRequest ? 'page.cancelRequest' : 'page.giveUp'),
      cancelLabel: t(isRequest ? 'page.keepRequest' : 'page.keepPlace'),
      variant: 'danger',
      onConfirm: () => withdraw(t(isRequest ? 'page.done.requestCancelled' : 'page.done.left')),
    });
  }

  function confirmLeavingWaitlist() {
    const declining = standing === 'offered';
    confirm({
      title: t(declining ? 'detail.offerDeclineConfirmTitle' : 'detail.leaveWaitlistConfirmTitle'),
      message: t(declining ? 'detail.offerDeclineConfirmDescription' : 'detail.leaveWaitlistConfirmDescription'),
      confirmLabel: t(declining ? 'detail.declineOffer' : 'detail.leaveWaitlist'),
      cancelLabel: t('common:buttons.cancel'),
      variant: 'danger',
      onConfirm: () => change(async () => {
        await leaveEventWaitlist(event.id);
        return null;
      }, {
        done: () => ({ title: t('page.done.leftWaitlist') }),
        happened: (next) => next.registration.state !== 'waitlisted' && next.registration.state !== 'offered',
        fallback: t(declining ? 'detail.offerDeclineError' : 'detail.leaveWaitlistError'),
      }),
    });
  }

  const joinWaitlist = () => change(async () => (await joinEventWaitlist(event.id)).data, {
    done: saidYes,
    happened: (next) => next.registration.state === 'waitlisted' || next.registration.state === 'offered',
    fallback: t('detail.joinWaitlistError'),
  });

  const acceptOffer = () => change(async () => {
    await acceptEventWaitlistOffer(event.id, keyFor('accept-offer'));
    delete keys.current['accept-offer'];
    return (await getEvent(event.id).catch(() => null))?.data ?? null;
  }, {
    done: () => ({ title: t('page.done.going'), description: t('detail.offerAccepted') }),
    happened: (next) => next.registration.state === 'confirmed',
    fallback: t('detail.offerAcceptError'),
  });

  function confirmPublication(action: Publication) {
    const label = t(action === 'publish' ? 'detail.publishEvent' : 'detail.submitForReview');
    const expected = action === 'publish' ? 'published' : 'pending_review';
    confirm({
      title: label,
      message: t(action === 'publish' ? 'detail.publishEventConfirm' : 'detail.submitForReviewConfirm'),
      confirmLabel: label,
      cancelLabel: t('common:buttons.cancel'),
      variant: 'primary',
      onConfirm: async () => {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        try {
          try {
            await (action === 'publish' ? publishEvent(event.id) : submitEventForReview(event.id));
          } catch (problem) {
            const lost = problem instanceof ApiResponseError && problem.status === 0;
            const latest = lost ? await getEvent(event.id).then((reply) => reply.data, () => null) : null;
            if (latest?.schedule.publication_state !== expected) throw problem;
          }
          markEventsStale();
          if (!mounted.current) return;
          showToast({ title: t(action === 'publish' ? 'detail.publishedSuccessfully' : 'detail.submittedForReview'), variant: 'success' });
          refreshAll();
        } catch (problem) {
          if (mounted.current) fail(problem, t('detail.publicationFailed'));
        } finally {
          busyRef.current = false;
          if (mounted.current) setBusy(false);
        }
      },
    });
  }

  const colour = categoryColour(event.category?.id) ?? colourForSeed(coverSeed.event(event.id, event.category?.id), palette);
  const coverImage = resolveImageUrl(event.primary_image?.url);
  const stateChip = eventStateChip(event);
  const repeatsKey = eventRepeatsKey(event);
  const capacity = relationship.capacity;
  // Nobody signs up for the series itself, so a count there would always say nought.
  const places = isSeriesPage ? '' : [
    t('goingCount', { count: metrics.confirmed_count }),
    metrics.interested_count > 0 ? t('interestedCount', { count: metrics.interested_count }) : null,
    !isOpen ? null
      : capacity.is_full ? t('full')
        : capacity.remaining !== null ? t('placesLeft', { count: capacity.remaining }) : null,
  ].filter(Boolean).join(' · ');
  const description = toPlainText(event.description);
  const showsJoinBar = hasJoinBar(event, relationship);

  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        // iOS only: without it the keyboard covers the fields below. Android is already
        // covered by the manifest's windowSoftInputMode="adjustResize". Audit 2026-09-09.
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        style={{ flex: 1, backgroundColor: theme.bg }}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 24, gap: 12 }}
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => { setPulled(true); refreshAll(); }} tintColor={primary} colors={[primary]} />}
      >
        <RefreshFailedNotice error={loadError} onRetry={refreshAll} isRetrying={isLoading} />

        <EventSection testID="event-summary">
          {coverImage ? (
            // Undescribed, it stays silent: the title is right below it.
            <RemoteImage
              uri={coverImage}
              style={{ width: '100%', height: 170, borderRadius: 12 }}
              contentFit="cover"
              fallback={<ItemCover colour={colour} icon="calendar-outline" style={{ width: '100%', height: 72, borderRadius: 12 }} />}
              accessibilityLabel={imageDescription(event.primary_image?.description) ?? undefined}
              testID="event-detail-cover"
            />
          ) : null}
          {event.category?.name || stateChip || event.schedule.state === 'ended' || standing || repeatsKey ? <View className="flex-row flex-wrap gap-2">
            {event.category?.name ? <CategoryLabel label={event.category.name} colour={colour} icon="pricetag-outline" testID="event-detail-category" /> : null}
            {stateChip ? (
              <Chip size="sm" variant="soft" color={stateChip.color}><Chip.Label>{t(stateChip.labelKey)}</Chip.Label></Chip>
            ) : event.schedule.state === 'ended' ? (
              <Chip size="sm" variant="soft" color="default"><Chip.Label>{t('past')}</Chip.Label></Chip>
            ) : null}
            {standing ? (
              <Chip size="sm" variant="soft" color={STANDING_CHIP[standing].color} testID={`event-standing-${standing}`}>
                <Chip.Label>{t(STANDING_CHIP[standing].labelKey)}</Chip.Label>
              </Chip>
            ) : null}
            {repeatsKey ? <Chip size="sm" variant="soft" color="default"><Chip.Label>{t(repeatsKey)}</Chip.Label></Chip> : null}
          </View> : null}
          <Text accessibilityRole="header" className="text-2xl font-bold leading-8" style={{ color: theme.text }}>{event.title}</Text>
          <StateNotice event={event} />
          {event.permissions.publish || event.permissions.submit_for_review ? (
            <View className="flex-row flex-wrap gap-2">
              {event.permissions.submit_for_review ? (
                <HeroButton isDisabled={busy} onPress={() => confirmPublication('submit_for_review')} testID="event-submit-review">
                  {busy ? <Spinner size="sm" /> : <AccentIcon name="send-outline" size={18} />}
                  <HeroButton.Label>{t('detail.submitForReview')}</HeroButton.Label>
                </HeroButton>
              ) : null}
              {event.permissions.publish ? (
                <HeroButton isDisabled={busy} onPress={() => confirmPublication('publish')} testID="event-publish">
                  {busy ? <Spinner size="sm" /> : <AccentIcon name="cloud-upload-outline" size={18} />}
                  <HeroButton.Label>{t('detail.publishEvent')}</HeroButton.Label>
                </HeroButton>
              ) : null}
            </View>
          ) : null}
          <EventFacts
            event={event}
            places={places}
            isGoing={standing === 'going'}
            canAddToCalendar={Boolean(user) && isOpen && !isSeriesPage}
          />
          {mayManageEvent(event) ? <OrganiserButtons event={event} /> : null}
        </EventSection>

        {isSeriesPage ? <EventDates event={event} /> : null}

        {description ? (
          <EventSection title={t('page.about')} testID="event-description">
            <Text selectable className="text-base leading-6" style={{ color: theme.text }}>{description}</Text>
            <ContentTranslation contentType="event" contentId={event.id} fields={{ title: event.title, body: description }} />
          </EventSection>
        ) : null}

        {user && !isSeriesPage && (isOpen || isPostponed) ? (
          <>
            {/* Not for whoever runs it: they set the questions and the safety rules. */}
            {event.permissions.manage_registration ? null : (
              <EventRegistrationPanel eventId={event.id} primary={primary} theme={theme} refreshSignal={refreshSignal} onChanged={refreshAll} />
            )}
            {event.permissions.edit ? null : (
              <EventSafetyCard eventId={event.id} primary={primary} theme={theme} refreshSignal={refreshSignal} />
            )}
            {standing === 'going' ? <EventYourPlace eventId={event.id} /> : null}
          </>
        ) : null}

        {isSeriesPage ? null : <EventDates event={event} />}
        {user && !isSeriesPage ? <EventAgenda eventId={event.id} canManage={event.permissions.manage_agenda} refreshSignal={refreshSignal} /> : null}
        {user && !isSeriesPage && metrics.confirmed_count > 0 ? (
          <EventPeople eventId={event.id} goingCount={metrics.confirmed_count} waitlistCount={metrics.waitlist_count} refreshSignal={refreshSignal} />
        ) : null}
        <EventPolls eventId={event.id} refreshSignal={refreshSignal} />
        <EventNamedSeries event={event} />
        {user && event.schedule.publication_state === 'published' ? <EventComments eventId={event.id} refreshSignal={refreshSignal} /> : null}
      </ScrollView>

      {showsJoinBar ? (
        <EventJoinBar
          relationship={relationship}
          busy={busy}
          actions={{
            going: () => void answer('going'),
            // Nothing is lost by this one, so it is not asked about.
            interested: () => void (standing === 'interested' ? withdraw(t('page.done.notInterested')) : answer('interested')),
            leave: confirmLeaving,
            joinWaitlist: () => void joinWaitlist(),
            leaveWaitlist: confirmLeavingWaitlist,
            acceptOffer: () => void acceptOffer(),
          }}
        />
      ) : null}
      {confirmDialog}
    </View>
  );
}

/** What a member must know before anything else: it is off, moved, over, or not public yet. */
function StateNotice({ event }: { event: CanonicalEvent }) {
  const { t } = useTranslation('events');
  const theme = useTheme();
  const { publication_state: publication, operational_state: operational, state, cancellation_reason: reason } = event.schedule;
  const notice = publication === 'draft' ? { text: t('page.draft'), icon: 'eye-off-outline' as const, colour: theme.warning }
    : publication === 'pending_review' ? { text: t('page.pendingReview'), icon: 'hourglass-outline' as const, colour: theme.warning }
      : publication === 'archived' ? { text: t('page.archived'), icon: 'archive-outline' as const, colour: theme.textMuted }
        : operational === 'cancelled' ? { text: t('page.cancelled'), icon: 'close-circle-outline' as const, colour: theme.error }
          : operational === 'postponed' ? { text: t('page.postponed'), icon: 'time-outline' as const, colour: theme.warning }
            : state === 'ended' || state === 'completed' ? { text: t('page.ended'), icon: 'flag-outline' as const, colour: theme.textMuted }
              : null;
  if (!notice) return null;
  const said = operational === 'cancelled' || operational === 'postponed' ? reason?.trim() : null;
  return (
    <View
      className="flex-row gap-3 rounded-xl p-3"
      style={{ borderWidth: 1, borderColor: notice.colour, backgroundColor: theme.surface }}
      accessible
      accessibilityLabel={[notice.text, said].filter(Boolean).join(' ')}
      testID="event-notice"
    >
      <Ionicons name={notice.icon} size={20} color={notice.colour} />
      <View className="min-w-0 flex-1">
        <Text className="text-base font-semibold" style={{ color: theme.text }}>{notice.text}</Text>
        {said ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} testID="event-cancellation-reason">{said}</Text> : null}
      </View>
    </View>
  );
}

function OrganiserButtons({ event }: { event: CanonicalEvent }) {
  const { t } = useTranslation('events');
  const primary = usePrimaryColor();
  const open = (screen: 'edit-event' | 'event-manage') => router.push({ pathname: `/(modals)/${screen}`, params: { id: String(event.id) } } as unknown as Href);
  const canEdit = event.permissions.edit && event.schedule.operational_state !== 'cancelled' && event.schedule.publication_state !== 'archived';
  return (
    <View className="flex-row flex-wrap gap-2">
      <HeroButton variant="secondary" className="grow" onPress={() => open('event-manage')} testID="event-manage-button">
        <Ionicons name="settings-outline" size={18} color={primary} />
        <HeroButton.Label>{t('manage.title')}</HeroButton.Label>
      </HeroButton>
      {canEdit ? (
        <HeroButton variant="secondary" className="grow" onPress={() => open('edit-event')} testID="event-edit-button">
          <Ionicons name="create-outline" size={18} color={primary} />
          <HeroButton.Label>{t('detail.edit')}</HeroButton.Label>
        </HeroButton>
      ) : null}
    </View>
  );
}

function EventComments({ eventId, refreshSignal }: { eventId: number; refreshSignal: number }) {
  const { t } = useTranslation(['events', 'common', 'exchanges']);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const commentsApi = useApi(() => getComments('event', eventId), [eventId, refreshSignal]);
  useEffect(() => {
    const reply = commentsApi.data;
    if (!reply) return;
    const comments = 'comments' in reply ? reply : reply.data;
    if (typeof comments?.count === 'number') setCount(comments.count);
  }, [commentsApi.data]);
  const words = (key: string) => t(`exchanges:detail.${key}`);

  return (
    <>
      <EventSection testID="event-comments">
        <EventLinkRow
          icon="chatbubble-outline"
          title={t('page.comments')}
          detail={count === null ? null : count === 0 ? words('noComments') : t('exchanges:detail.comments', { count })}
          onPress={() => setOpen(true)}
          testID="event-comments-open"
        />
      </EventSection>
      <CommentSheet
        visible={open}
        targetType="event"
        targetId={eventId}
        initialCount={count ?? 0}
        strings={{
          title: t('page.comments'),
          placeholder: words('commentPlaceholder'),
          empty: words('noComments'),
          loadFailed: words('commentsFailed'),
          submitFailed: words('commentFailed'),
          actionFailedTitle: words('actionFailedTitle'),
          reactionFailed: words('likeFailed'),
          send: t('common:buttons.send'),
          authorFallback: t('common:labels.member'),
          reply: words('commentReply'),
          replyingTo: words('commentReplyingTo'),
          edit: t('common:buttons.edit'),
          editing: words('commentEditing'),
          delete: t('common:buttons.delete'),
          deleteConfirmTitle: words('commentDeleteTitle'),
          deleteConfirmMessage: words('commentDeleteMessage'),
          edited: words('commentEdited'),
          cancel: t('common:buttons.cancel'),
          like: words('commentLike'),
          editFailed: words('commentEditFailed'),
          deleteFailed: words('commentDeleteFailed'),
        }}
        onClose={() => setOpen(false)}
        onCountChange={setCount}
      />
    </>
  );
}

export default withRouteGate(EventDetailScreen, 'event-detail');
