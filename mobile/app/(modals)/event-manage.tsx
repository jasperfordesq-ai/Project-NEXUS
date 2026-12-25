// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';

import AppTopBar from '@/components/ui/AppTopBar';
import RefreshFailedNotice from '@/components/ui/RefreshFailedNotice';
import EmptyState from '@/components/ui/EmptyState';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { EventDates } from '@/components/events/EventDates';
import EventEndSheet, { type EventEndAction } from '@/components/events/EventEndSheet';
import { EventLinkRow, EventSection } from '@/components/events/EventSection';
import EventTemplateCaptureTool from '@/components/events/EventTemplateCaptureTool';
import { Ionicons } from '@/components/ui/Icon';
import { getEvent, type CanonicalEvent } from '@/lib/api/events';
import { mayManageEvent } from '@/lib/events/eventState';
import { isRefusalStatus } from '@/lib/api/refusal';
import { useApi } from '@/lib/hooks/useApi';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useAuth } from '@/lib/hooks/useAuth';
import { useTheme } from '@/lib/hooks/useTheme';
import { withRouteGate } from '@/components/withRouteGate';

type ManagementSection = 'overview' | 'people' | 'check-in' | 'agenda' | 'safety' | 'analytics' | 'tickets' | 'communications' | 'registration' | 'templates' | 'series-definitions' | 'team' | 'federation';

export function eventManagementRoute(eventId: number, section?: string): Href | null {
  const params = { id: String(eventId) };
  switch (section as ManagementSection) {
    case 'people':
      return { pathname: '/(modals)/event-people', params } as unknown as Href;
    case 'check-in':
      return { pathname: '/(modals)/event-attendance', params } as unknown as Href;
    case 'tickets': return { pathname: '/(modals)/event-tickets', params } as unknown as Href;
    case 'communications': return { pathname: '/(modals)/event-communications', params } as unknown as Href;
    case 'registration': return { pathname: '/(modals)/event-registration-settings', params } as unknown as Href;
    case 'templates': return '/(modals)/event-templates' as Href;
    case 'series-definitions': return { pathname: '/(modals)/event-recurrence-blueprints', params } as unknown as Href;
    case 'agenda': return { pathname: '/(modals)/event-agenda', params } as Href;
    case 'analytics': return { pathname: '/(modals)/event-analytics', params } as Href;
    case 'federation': return { pathname: '/(modals)/event-federation', params } as Href;
    case 'team': return { pathname: '/(modals)/event-team', params } as Href;
    case 'safety': return { pathname: '/(modals)/event-safety', params } as Href;
    default: return null;
  }
}

function EventManageScreen() {
  const { id, section } = useLocalSearchParams<{ id?: string | string[]; section?: string | string[] }>();
  const { user } = useAuth();
  const { tenant } = useTenant();
  const parsedId = Number(id ?? 0);
  const eventId = typeof id === 'string' && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(parsedId) ? parsedId : 0;
  return (
    <ModalErrorBoundary>
      <EventManageContent key={JSON.stringify([tenant?.id, user?.id, id])} eventId={eventId} section={typeof section === 'string' ? section : undefined} />
    </ModalErrorBoundary>
  );
}

function EventManageContent({ eventId, section }: { eventId: number; section?: string }) {
  const { t } = useTranslation(['events', 'common']);
  const { hasFeature } = useTenant();
  const primary = usePrimaryColor();
  const theme = useTheme();
  const eventState = useApi(() => getEvent(eventId), [eventId], { enabled: eventId > 0, clearOnRefusal: true });
  /* 🔴 Managing an event you do not run answers 403/404, and the load-failure branch
     below offered a Try again that could never clear it. */
  const refused = isRefusalStatus(eventState.errorStatus);
  const event = eventState.data?.data;

  useEffect(() => {
    if (!event || !section || section === 'overview') return;
    const allowed: Partial<Record<ManagementSection, boolean>> = {
      people: event.permissions.manage_people,
      'check-in': event.permissions.check_in,
      agenda: event.permissions.manage_agenda,
      safety: event.permissions.edit,
      analytics: event.permissions.edit,
      tickets: event.permissions.manage_finance || event.permissions.reconcile_tickets,
      communications: event.permissions.broadcast,
      registration: event.permissions.manage_registration,
      templates: event.permissions.edit,
      'series-definitions': event.permissions.manage_agenda && Boolean(event.series.recurrence),
      team: event.permissions.manage_staff,
      // Both viewStatus and manageAgenda use EventPolicy::manage; edit is also
      // constrained by publication state and would hide read-only diagnostics.
      federation: event.permissions.manage_agenda,
    };
    if (!allowed[section as ManagementSection]) return;
    const target = eventManagementRoute(eventId, section);
    if (target) router.replace(target);
  }, [event, eventId, section]);

  // Back from editing it, checking people in or changing the team.
  const refreshRef = useRef(eventState.refresh);
  refreshRef.current = eventState.refresh;
  const visited = useRef(false);
  useFocusEffect(useCallback(() => {
    if (visited.current) refreshRef.current();
    visited.current = true;
  }, []));

  const [endAction, setEndAction] = useState<EventEndAction | null>(null);
  const [pulled, setPulled] = useState(false);
  useEffect(() => { if (!eventState.isLoading) setPulled(false); }, [eventState.isLoading]);

  return (
    <SafeAreaView className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar title={t('manage.title')} backLabel={t('common:back')} fallbackHref={eventId > 0 ? ({ pathname: '/(modals)/event-detail', params: { id: String(eventId) } } as unknown as Href) : '/(tabs)/events'} />
      {event && mayManageEvent(event) ? (
        <ScrollView
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 32, gap: 12 }}
          refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => { setPulled(true); eventState.refresh(); }} tintColor={primary} colors={[primary]} />}
        >
          <RefreshFailedNotice error={eventState.error} onRetry={eventState.refresh} isRetrying={eventState.isLoading} />
          <EventTools event={event} hasFederation={hasFeature('federation')} onEnd={setEndAction} />
          <EventEndSheet event={event} action={endAction} onClose={() => setEndAction(null)} onDone={eventState.refresh} />
        </ScrollView>
      ) : (
        <View className="flex-1 justify-center p-4">
          {eventId <= 0 ? <EmptyState icon="warning-outline" title={t('detail.invalidId')} />
            : eventState.isLoading ? <LoadingSpinner />
              : refused || event ? (
                <EmptyState icon="lock-closed-outline" title={t('manage.access_denied_title')} subtitle={t('manage.access_denied_desc')} testID="event-manage-refused" />
              ) : (
                <EmptyState icon="warning-outline" title={t('manage.load_error_title')} subtitle={eventState.error ?? t('manage.load_error_desc')} actionLabel={t('manage.try_again')} onAction={eventState.refresh} />
              )}
        </View>
      )}
    </SafeAreaView>
  );
}

type Tool = { key: string; icon: React.ComponentProps<typeof Ionicons>['name']; label: string; route: Href };

/** Everything this person may do for the event, grouped by what they came to do. */
function EventTools({ event, hasFederation, onEnd }: { event: CanonicalEvent; hasFederation: boolean; onEnd: (action: EventEndAction) => void }) {
  const { t } = useTranslation(['events', 'eventSafety', 'event_templates', 'event_tickets', 'event_communications', 'event_recurrence_blueprints', 'event_federation']);
  const theme = useTheme();
  const may = event.permissions;
  const { publication_state: publication, operational_state: operational } = event.schedule;
  const isCancelled = operational === 'cancelled';
  const isArchived = publication === 'archived';
  // The page of a series stands for no single day, so nobody can be checked in there.
  const isSeriesPage = event.series.recurrence?.is_template === true;
  const params = { id: String(event.id) };
  const tool = (allowed: boolean, section: string, icon: Tool['icon'], label: string): Tool | null => {
    const route = allowed ? eventManagementRoute(event.id, section) : null;
    return route ? { key: section, icon, label, route } : null;
  };

  const groups: { key: string; tools: (Tool | null)[] }[] = [
    { key: 'event', tools: [
      may.edit && !isCancelled && !isArchived ? { key: 'edit', icon: 'create-outline', label: t('manage.overview.edit_event'), route: { pathname: '/(modals)/edit-event', params } as unknown as Href } : null,
      tool(may.manage_agenda && !isSeriesPage, 'agenda', 'list-outline', t('manage.overview.agenda')),
      tool(may.edit && !isSeriesPage, 'safety', 'shield-checkmark-outline', t('eventSafety:safety.organizer.title')),
      tool(may.manage_agenda && hasFederation, 'federation', 'share-social-outline', t('event_federation:manage.federation.overview')),
    ] },
    { key: 'people', tools: [
      tool(may.manage_people && !isSeriesPage, 'people', 'people-outline', t('manage.overview.people')),
      tool(may.check_in && !isSeriesPage, 'check-in', 'checkmark-done-outline', t('manage.overview.check_in')),
      tool(may.manage_registration && !isSeriesPage, 'registration', 'clipboard-outline', t('registrationSettings.title')),
      tool((may.manage_finance || may.reconcile_tickets) && !isSeriesPage, 'tickets', 'ticket-outline', t('event_tickets:tickets.mobile.title')),
      tool(may.broadcast && !isSeriesPage, 'communications', 'mail-outline', t('event_communications:title')),
      tool(may.manage_staff, 'team', 'person-add-outline', t('manage.team.title')),
    ] },
    { key: 'reuse', tools: [
      tool(may.edit, 'templates', 'copy-outline', t('event_templates:templates.mobile.title')),
      tool(may.manage_agenda && Boolean(event.series.recurrence), 'series-definitions', 'repeat-outline', t('event_recurrence_blueprints:title')),
    ] },
    { key: 'records', tools: [
      tool(may.edit && !isSeriesPage, 'analytics', 'bar-chart-outline', t('analytics.title')),
      { key: 'history', icon: 'time-outline', label: t('lifecycleHistory.title'), route: { pathname: '/(modals)/event-lifecycle-history', params } as unknown as Href },
    ] },
  ];
  const canCancel = may.cancel && publication === 'published' && !isCancelled && operational !== 'completed';
  const canArchive = may.edit && !isArchived;

  return (
    <>
      <Text accessibilityRole="header" className="text-xl font-bold leading-7" style={{ color: theme.text }}>{event.title}</Text>
      {isSeriesPage ? (
        <>
          <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('manage.seriesHint')}</Text>
          <EventDates event={event} />
        </>
      ) : null}
      {groups.map(({ key, tools }) => {
        const shown = tools.filter((item): item is Tool => item !== null);
        return shown.length === 0 ? null : (
          <EventSection key={key} title={t(`manage.group.${key}`)} testID={`event-manage-${key}`}>
            <View>
              {shown.map((item) => (
                <EventLinkRow key={item.key} icon={item.icon} title={item.label} onPress={() => router.push(item.route)} testID={`event-tool-${item.key}`} />
              ))}
            </View>
          </EventSection>
        );
      })}
      {may.manage_agenda ? <EventTemplateCaptureTool event={event} /> : null}
      {canCancel || canArchive ? (
        <EventSection title={t('manage.group.end')} testID="event-manage-end">
          <View>
            {canCancel ? <EventLinkRow icon="close-circle-outline" title={t('manage.cancelEvent.action')} onPress={() => onEnd('cancelEvent')} testID="event-tool-cancel" /> : null}
            {canArchive ? <EventLinkRow icon="archive-outline" title={t('manage.archiveEvent.action')} onPress={() => onEnd('archiveEvent')} testID="event-tool-archive" /> : null}
          </View>
        </EventSection>
      ) : null}
    </>
  );
}

export default withRouteGate(EventManageScreen, 'event-manage');
