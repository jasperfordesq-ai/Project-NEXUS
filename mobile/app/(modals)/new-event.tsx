// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import KeyboardAvoidingView from '@/components/ui/KeyboardAvoidingView';
import { ApiResponseError } from '@/lib/api/client';
import { Ionicons } from '@/components/ui/Icon';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { randomUUID } from 'expo-crypto';
import { Text } from 'heroui-native';
import { Button as HeroButton } from '@/components/ui/NativeButton';
import * as Haptics from '@/lib/haptics';
import { useTranslation } from 'react-i18next';
import { markFeedStale } from '@/lib/feedRefreshSignal';

import {
  createEvent,
  createRecurringEvent,
  commitEventRecurrenceRevision,
  getEvent,
  getEventCategories,
  getEventRecurrenceCapabilities,
  previewEventRecurrenceRevision,
  updateEvent,
  setEventImageDescription,
  updateRecurringEvent,
  uploadEventImage,
  type CanonicalEvent,
  type CreateEventPayload,
  type EventCategory,
  type EventFederatedVisibilityMutation,
  type EventRecurrenceCapabilities,
  type EventRecurrenceRevisionPatch,
  type EventRecurrenceRevisionPreview,
} from '@/lib/api/events';
import { usePrimaryColor, useTenant } from '@/lib/hooks/useTenant';
import { useTheme } from '@/lib/hooks/useTheme';
import { resolveImageUrl } from '@/lib/utils/resolveImageUrl';
import { withAlpha } from '@/lib/utils/color';
import { describeApiError } from '@/lib/api/describeApiError';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import {
  eventIsoToLocalInput,
  eventLocalInputToIso,
  isValidTimeZone,
  localEventTimeZone,
  shiftEventLocalDate,
} from '@/lib/utils/eventDateTime';
import EventDateTimeField from '@/components/events/EventDateTimeField';
import { EventLinkRow } from '@/components/events/EventSection';
import { FormSection } from '@/components/ui/FormSection';
import { markEventsStale } from '@/lib/events/eventChanges';
import { useScrollToFirstError } from '@/lib/hooks/useScrollToFirstError';
import AppTopBar from '@/components/ui/AppTopBar';
import ChoiceChips, { toOptions } from '@/components/ui/ChoiceChips';
import { useAppToast } from '@/components/ui/AppToast';
import { useConfirm } from '@/components/ui/useConfirm';
import EmptyState from '@/components/ui/EmptyState';
import FormActionFooter from '@/components/ui/FormActionFooter';
import Input from '@/components/ui/Input';
import Toggle from '@/components/ui/Toggle';
import LoadingSpinner from '@/components/ui/LoadingSpinner';
import SavedImageRecovery from '@/components/ui/SavedImageRecovery';
import ModalErrorBoundary from '@/components/ModalErrorBoundary';
import { withRouteGate } from '@/components/withRouteGate';

const eventCategoryIds = ['workshop', 'social', 'outdoor', 'online', 'meeting', 'training', 'other'] as const;
const MAX_COVER_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_COVER_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
const DEFAULT_EVENT_TIME_ZONE = localEventTimeZone();
const RECURRENCE_WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const;
type RecurrenceFrequency = 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'yearly';
type RecurrenceEndType = 'after_count' | 'on_date' | 'never';
type RecurrenceEditScope = 'single' | 'this_and_future';
const SAFE_RECURRENCE_CAPABILITIES: EventRecurrenceCapabilities = {
  contract_version: 1,
  engine: 'legacy',
  structured_input: true,
  supported_frequencies: ['daily', 'weekly', 'monthly', 'yearly'],
  max_occurrences: 52,
  supported_end_types: ['after_count', 'on_date'],
  supports_rolling_never: false,
  supports_effective_revisions: false,
  supports_definition_blueprints: false,
  schema_ready: false,
  rollout_state: 'legacy',
};
type AccessibilityBooleanKey = 'step_free_access' | 'accessible_toilet' | 'hearing_loop' | 'quiet_space' | 'seating_available' | 'accessible_parking';
interface VenueAccessibilityDraft {
  step_free_access: boolean | null;
  accessible_toilet: boolean | null;
  hearing_loop: boolean | null;
  quiet_space: boolean | null;
  seating_available: boolean | null;
  accessible_parking: boolean | null;
  parking_details: string;
  transit_details: string;
  assistance_contact: string;
  notes: string;
}
const EMPTY_VENUE_ACCESSIBILITY: VenueAccessibilityDraft = {
  step_free_access: null,
  accessible_toilet: null,
  hearing_loop: null,
  quiet_space: null,
  seating_available: null,
  accessible_parking: null,
  parking_details: '',
  transit_details: '',
  assistance_contact: '',
  notes: '',
};

function tomorrowLocalValue(timeZone = DEFAULT_EVENT_TIME_ZONE) {
  const value = eventIsoToLocalInput(
    new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
    timeZone,
  );
  // Ten in the morning rather than whatever hour it is now, which at night nobody means.
  return value ? `${value.slice(0, 10)}T10:00` : '';
}

function addHours(local: string, hours: number): string {
  const start = Date.parse(`${local}:00Z`);
  return Number.isNaN(start) ? '' : new Date(start + hours * 60 * 60 * 1000).toISOString().slice(0, 16);
}

function toApiDate(value: string, timeZone: string, allDay: boolean, isEnd: boolean) {
  const trimmed = value.trim();
  const dateOnly = trimmed.slice(0, 10);
  const localValue = allDay
    ? `${isEnd ? shiftEventLocalDate(dateOnly, 1) : dateOnly}T00:00`
    : trimmed;
  return eventLocalInputToIso(localValue, timeZone) ?? '';
}

function resolveEventCategory(event: CanonicalEvent): string {
  if (event.category?.id) return String(event.category.id);
  return event.category?.slug?.trim().toLowerCase() ?? '';
}

type Field = 'title' | 'description' | 'timezone' | 'start' | 'end' | 'location' | 'link' | 'capacity';
type FieldErrors = Partial<Record<Field, string>>;
/** Top to bottom, as on the page: the first one with something wrong is brought into view. */
const FIELD_ORDER: readonly Field[] = ['title', 'description', 'start', 'end', 'timezone', 'location', 'link', 'capacity'];

function eventPage(id: number): Href {
  return { pathname: '/(modals)/event-detail', params: { id: String(id) } } as unknown as Href;
}

function NewEventRoute() {
  return (
    <ModalErrorBoundary>
      <NewEventScreen />
    </ModalErrorBoundary>
  );
}

function NewEventScreen() {
  const { t } = useTranslation(['events', 'common']);
  const params = useLocalSearchParams<{ group_id?: string; id?: string; series_id?: string }>();
  const primary = usePrimaryColor();
  const { hasFeature } = useTenant();
  // The "List as a public event" choice only means anything when the community runs
  // public (signed-out) events pages; the server ignores it otherwise, so it is neither
  // shown nor sent.
  const publicEventsEnabled = hasFeature('public_events');
  const theme = useTheme();
  const { show: showToast } = useAppToast();
  const { confirm, confirmDialog } = useConfirm();
  const parsedGroupId = Number(params.group_id);
  const groupId = Number.isFinite(parsedGroupId) && parsedGroupId > 0 ? parsedGroupId : null;
  const eventId = Number(params.id);
  const isEditing = Number.isFinite(eventId) && eventId > 0;
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [timezone, setTimezone] = useState(DEFAULT_EVENT_TIME_ZONE);
  const [allDay, setAllDay] = useState(false);
  const [startTime, setStartTime] = useState(tomorrowLocalValue(DEFAULT_EVENT_TIME_ZONE));
  const [endTime, setEndTime] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState<EventCategory[]>([]);
  const [location, setLocation] = useState('');
  const [venueAccessibility, setVenueAccessibility] = useState<VenueAccessibilityDraft>({ ...EMPTY_VENUE_ACCESSIBILITY });
  const [videoUrl, setVideoUrl] = useState('');
  const [maxAttendees, setMaxAttendees] = useState('');
  const [allowRemoteAttendance, setAllowRemoteAttendance] = useState(false);
  const [isPublicListing, setIsPublicListing] = useState(false);
  const [federatedVisibility, setFederatedVisibility] = useState<EventFederatedVisibilityMutation | undefined>(
    isEditing ? undefined : 'none',
  );
  const [isRecurring, setIsRecurring] = useState(false);
  const [recurrenceFrequency, setRecurrenceFrequency] = useState<RecurrenceFrequency>('weekly');
  const [recurrenceDays, setRecurrenceDays] = useState<string[]>([]);
  const [recurrenceEndType, setRecurrenceEndType] = useState<RecurrenceEndType>('after_count');
  const [recurrenceCount, setRecurrenceCount] = useState('10');
  const [recurrenceEndDate, setRecurrenceEndDate] = useState('');
  const [recurrenceCapabilities, setRecurrenceCapabilities] = useState<EventRecurrenceCapabilities>(
    SAFE_RECURRENCE_CAPABILITIES,
  );
  const [isRecurringSeries, setIsRecurringSeries] = useState(false);
  /** The page of the whole series: it has no day of its own, and changes reach every date to come. */
  const [isSeriesTemplate, setIsSeriesTemplate] = useState(false);
  const [recurrenceEditScope, setRecurrenceEditScope] = useState<RecurrenceEditScope>('single');
  const [revisionPreview, setRevisionPreview] = useState<EventRecurrenceRevisionPreview | null>(null);
  const [revisionPatch, setRevisionPatch] = useState<EventRecurrenceRevisionPatch | null>(null);
  const [revisionFingerprint, setRevisionFingerprint] = useState<string | null>(null);
  const revisionIdempotencyKeyRef = useRef<string | null>(null);
  const originalScheduleRef = useRef<{
    timezone: string;
    allDay: boolean;
    startDate: string;
    endDate: string | null;
    startClock: string | null;
    endClock: string | null;
    /** The stored start instant, so an unchanged past start is not re-validated as "future" (S4-18). */
    startIso: string | null;
  } | null>(null);
  const originalRef = useRef<{ location: string; link: string; imageAlt: string }>({ location: '', link: '', imageAlt: '' });
  const [imageAlt, setImageAlt] = useState('');
  const [removeCover, setRemoveCover] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [zoneOpen, setZoneOpen] = useState(false);
  const [accessOpen, setAccessOpen] = useState(false);
  const scrollRef = useRef<ScrollView>(null);
  const errorScroll = useScrollToFirstError<Field>(scrollRef);
  const [selectedImageUri, setSelectedImageUri] = useState<string | null>(null);
  const [existingCoverImage, setExistingCoverImage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [pendingImage, setPendingImage] = useState<{ id: number; scope?: 'single' | 'all'; destination: Href } | null>(null);
  const [hasSaved, setHasSaved] = useState(false);
  const [hasHydratedEdit, setHasHydratedEdit] = useState(false);
  const [editLoadFailed, setEditLoadFailed] = useState(false);
  const [editNotAllowed, setEditNotAllowed] = useState(false);
  const [editRetryToken, setEditRetryToken] = useState(0);
  const attemptedEditRetryRef = useRef<number | null>(null);
  const parsedSeriesId = Number(params.series_id);
  const [seriesId, setSeriesId] = useState<number | null>(
    Number.isFinite(parsedSeriesId) && parsedSeriesId > 0 ? parsedSeriesId : null,
  );
  const fallbackHref = isEditing
    ? ({ pathname: '/(modals)/event-detail', params: { id: String(eventId) } } as unknown as Href)
    : groupId
      ? ({ pathname: '/(modals)/group-detail', params: { id: String(groupId) } } as unknown as Href)
      : '/(tabs)/events';

  // Mount tracking lives in its own effect so a re-render mid-fetch (a toast, a category
  // response, a re-created `t`) cannot cancel the hydration through a dependency cleanup.
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!isEditing || hasHydratedEdit || attemptedEditRetryRef.current === editRetryToken) return;
    attemptedEditRetryRef.current = editRetryToken;

    setEditLoadFailed(false);
    getEvent(eventId)
      .then((response) => {
        if (!isMountedRef.current) return;
        if (!response.data.permissions.edit) throw new Error('EVENT_EDIT_NOT_ALLOWED');
        hydrateFromEvent(response.data);
        setHasHydratedEdit(true);
      })
      .catch((err: unknown) => {
        if (!isMountedRef.current) return;
        /*
          🔴 "You may not edit this event" is an answer, not a fault. A shared or stale link
          to someone else's event used to show "Could not load event" with a Retry that
          failed for ever (audit 2026-09-07, C/F-11). Refusals get their own screen with
          the way back; only genuine failures get a Retry.
        */
        const refused = (err instanceof Error && err.message === 'EVENT_EDIT_NOT_ALLOWED')
          || (err instanceof ApiResponseError && (err.status === 403 || err.status === 404));
        if (refused) {
          setEditNotAllowed(true);
          return;
        }
        // 🔴 Not a dead form. A failed hydration used to leave the empty fields on screen
        // with a live "Update event" button — one tap would have overwritten the server
        // record with blanks (audit 2026-09-05, S4-03). The form is withheld until the
        // event loads, and the failure is shown with a retry.
        setEditLoadFailed(true);
        showToastRef.current({
          title: tRef.current('create.failedTitle'),
          description: tRef.current('create.loadFailed'),
          variant: 'danger',
        });
      });
    // hydrateFromEvent is a plain closure over setters; the ref-based reads above are
    // deliberate so the fetch does not restart on every render.
     
  }, [editRetryToken, eventId, hasHydratedEdit, isEditing]);

  useEffect(() => {
    let isMounted = true;
    getEventCategories()
      .then((response) => {
        if (isMounted) setCategories(response.data);
      })
      .catch(() => {
        if (isMounted) setCategories([]);
      });
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    getEventRecurrenceCapabilities()
      .then((response) => {
        if (!isMounted) return;
        const capabilities = response.data;
        setRecurrenceCapabilities(capabilities);
        // No frequency offered = the community has switched recurring events
        // off, and the server refuses a new series.
        if (capabilities.supported_frequencies.length === 0) setIsRecurring(false);
        setRecurrenceFrequency((current) => {
          const serverFrequency = current === 'biweekly' ? 'weekly' : current;
          return capabilities.supported_frequencies.includes(serverFrequency)
            ? current
            : (capabilities.supported_frequencies[0] ?? 'weekly');
        });
        setRecurrenceEndType((current) => (
          capabilities.supported_end_types.includes(current)
            && (current !== 'never' || capabilities.supports_rolling_never)
            && (current !== 'after_count' || capabilities.max_occurrences >= 2)
            ? current
            : (capabilities.max_occurrences >= 2 && capabilities.supported_end_types.includes('after_count')
                ? 'after_count'
                : capabilities.supported_end_types.includes('on_date')
                  ? 'on_date'
                  : 'never')
        ));
        setRecurrenceCount((current) => {
          const count = Number(current);
          return Number.isInteger(count) && count > capabilities.max_occurrences
            ? String(capabilities.max_occurrences)
            : current;
        });
        if (!capabilities.supports_effective_revisions) {
          setRecurrenceEditScope('single');
          setRevisionPreview(null);
        }
      })
      .catch(() => {
        // Keep the conservative legacy contract when capability negotiation fails.
      });
    return () => {
      isMounted = false;
    };
  }, []);

  function hydrateFromEvent(event: CanonicalEvent) {
    const eventTimezone = event.schedule.timezone || 'UTC';
    const startLocal = eventIsoToLocalInput(event.schedule.start_at, eventTimezone);
    const endBoundaryLocal = eventIsoToLocalInput(event.schedule.end_at, eventTimezone);
    const visibleEndLocal = event.schedule.all_day && endBoundaryLocal
      ? shiftEventLocalDate(endBoundaryLocal.slice(0, 10), -1)
      : endBoundaryLocal;
    originalScheduleRef.current = {
      timezone: eventTimezone,
      allDay: event.schedule.all_day,
      startDate: startLocal.slice(0, 10),
      endDate: visibleEndLocal ? visibleEndLocal.slice(0, 10) : null,
      startClock: event.schedule.all_day ? null : startLocal.slice(11, 16),
      endClock: event.schedule.all_day || !endBoundaryLocal ? null : endBoundaryLocal.slice(11, 16),
      startIso: event.schedule.start_at,
    };
    setTitle(event.title ?? '');
    setDescription(event.description ?? '');
    setTimezone(eventTimezone);
    setAllDay(event.schedule.all_day);
    setStartTime(event.schedule.all_day ? startLocal.slice(0, 10) : startLocal);
    setEndTime(visibleEndLocal);
    setCategory(resolveEventCategory(event));
    setLocation(event.location.label ?? '');
    setVenueAccessibility({
      step_free_access: event.location.accessibility.step_free_access,
      accessible_toilet: event.location.accessibility.accessible_toilet,
      hearing_loop: event.location.accessibility.hearing_loop,
      quiet_space: event.location.accessibility.quiet_space,
      seating_available: event.location.accessibility.seating_available,
      accessible_parking: event.location.accessibility.accessible_parking,
      parking_details: event.location.accessibility.parking_details ?? '',
      transit_details: event.location.accessibility.transit_details ?? '',
      assistance_contact: event.location.accessibility.assistance_contact ?? '',
      notes: event.location.accessibility.notes ?? '',
    });
    const link = event.online_access.video_url ?? event.online_access.join_url ?? '';
    setVideoUrl(link);
    const words = event.primary_image?.description ?? '';
    setImageAlt(words);
    setRemoveCover(false);
    originalRef.current = { location: event.location.label ?? '', link, imageAlt: words };
    setMaxAttendees(event.relationship.capacity.limit !== null ? String(event.relationship.capacity.limit) : '');
    setAllowRemoteAttendance(event.location.mode !== 'in_person');
    setIsPublicListing(event.is_public_listing === true);
    setFederatedVisibility(
      event.federated_visibility === 'bookable'
        ? 'joinable'
        : event.federated_visibility ?? undefined,
    );
    setExistingCoverImage(event.primary_image?.url ?? null);
    setSeriesId(event.series.named?.id ?? null);
    setIsRecurringSeries(event.series.recurrence !== null);
    setIsSeriesTemplate(event.series.recurrence?.is_template === true);
    setSelectedImageUri(null);
  }

  /** Typing or choosing something takes its complaint away. */
  function edit<Value>(field: Field, change: (value: Value) => void) {
    return (value: Value) => {
      change(value);
      setFieldErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
    };
  }

  /** Moving the start takes the end along, so that the event stays as long as it was. */
  function changeStart(next: string) {
    setEndTime((end) => {
      if (!end || end.length !== next.length) return end;
      const asTime = (value: string) => Date.parse(value.length === 10 ? `${value}T00:00:00Z` : `${value}:00Z`);
      const moved = new Date(asTime(end) + asTime(next) - asTime(startTime));
      return Number.isNaN(moved.getTime()) ? end : moved.toISOString().slice(0, end.length);
    });
    setStartTime(next);
  }

  function removeImage() {
    // Taking away a photo just chosen brings the saved one back; its words with it.
    if (selectedImageUri) {
      setSelectedImageUri(null);
      setImageAlt(originalRef.current.imageAlt);
    } else {
      setRemoveCover(true);
    }
  }

  function toggleAllDay() {
    const next = !allDay;
    setAllDay(next);
    setStartTime((current) => next
      ? current.slice(0, 10)
      : (current.length === 10 ? `${current}T09:00` : current));
    setEndTime((current) => next
      ? (current || startTime).slice(0, 10)
      : (current.length === 10 ? `${current}T10:00` : current));
  }

  function currentRevisionFingerprint(): string {
    return JSON.stringify([
      title, description, timezone, allDay, startTime, endTime, category,
      location, videoUrl, maxAttendees,
      allowRemoteAttendance, federatedVisibility, seriesId, selectedImageUri,
      venueAccessibility, publicEventsEnabled ? isPublicListing : null, imageAlt, removeCover,
    ]);
  }

  // Everything the member can type or choose. Recurrence settings count only once the
  // recurring toggle is on, because capability negotiation may normalise them silently.
  const formFingerprint = JSON.stringify([
    currentRevisionFingerprint(),
    isRecurring,
    isRecurring ? [recurrenceFrequency, recurrenceDays, recurrenceEndType, recurrenceCount, recurrenceEndDate] : null,
  ]);
  // The baseline is the form as first shown: the defaults for a new event, the hydrated
  // values for an edit. Anything different from it is unsaved input worth asking about.
  const baselineRef = useRef<string | null>(null);
  if (!isEditing && baselineRef.current === null) baselineRef.current = formFingerprint;
  useEffect(() => {
    if (isEditing && hasHydratedEdit && baselineRef.current === null) baselineRef.current = formFingerprint;
  }, [formFingerprint, hasHydratedEdit, isEditing]);
  const isDirty = baselineRef.current !== null && formFingerprint !== baselineRef.current;
  // 🔴 A mistaken Back used to drop a whole event description without a word (S4-04).
  useUnsavedChangesGuard({
    isDirty,
    isSaving: isSubmitting,
    hasSaved,
    confirm,
    title: t('create.unsavedTitle'),
    message: t('create.unsavedMessage'),
    discardLabel: t('create.discard'),
    cancelLabel: t('common:buttons.cancel'),
  });

  const requiredFieldsFilled = title.trim().length > 0
    && description.trim().length > 0
    && startTime.trim().length > 0
    && (!isEditing || hasHydratedEdit);

  async function pickCoverImage() {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        quality: 0.85,
        allowsMultipleSelection: false,
      });
      if (result.canceled || !result.assets?.[0]?.uri) return;

      const asset = result.assets[0];
      if (asset.mimeType && !ALLOWED_COVER_IMAGE_TYPES.includes(asset.mimeType)) {
        showToast({ title: t('create.validationTitle'), description: t('create.imageTypeError'), variant: 'warning' });
        return;
      }
      /*
        🔴 Resize BEFORE the size check, and only apply the check if the resize did not
        happen. The 5 MB limit was rejecting ordinary phone photos that the app can now
        upload perfectly well — a 12-megapixel picture is several megabytes as it comes off
        the camera and a few hundred kilobytes once shrunk to 1600px. The check still stands
        for the case where the resize was skipped or failed, which is the only case where
        the original is what leaves the device.
      */
      const prepared = await prepareImageForUpload(asset);
      if (prepared.uri === asset.uri && asset.fileSize && asset.fileSize > MAX_COVER_IMAGE_SIZE) {
        showToast({ title: t('create.validationTitle'), description: t('create.imageSizeError'), variant: 'warning' });
        return;
      }

      setSelectedImageUri(prepared.uri);
      setRemoveCover(false);
      // The words described the photo that was here before.
      setImageAlt('');
    } catch (err) {
      showToast({ title: t('create.imagePickFailedTitle'), description: describeApiError(err, t('create.imagePickFailedDescription')), variant: 'danger' });
    }
  }

  async function submit() {
    if (isEditing && !hasHydratedEdit) {
      showToast({ title: t('create.failedTitle'), description: t('create.loadFailed'), variant: 'danger' });
      return;
    }

    const eventTimezone = timezone.trim();
    const endInput = endTime.trim();
    const errors: FieldErrors = {};
    if (!title.trim()) errors.title = t('create.error.title');
    else if (title.trim().length < 3) errors.title = t('create.error.titleShort');
    if (!description.trim()) errors.description = t('create.error.description');

    let start = '';
    let end: string | null = null;
    // An event that has already started may still be edited as long as its start is left
    // alone; only a start the member actually changed has to be in the future (S4-18).
    let startUnchanged = false;
    if (!isSeriesTemplate) {
      if (!isValidTimeZone(eventTimezone)) {
        errors.timezone = t('create.zoneInvalid');
      } else {
        start = toApiDate(startTime, eventTimezone, allDay, false);
        end = endInput ? toApiDate(endTime, eventTimezone, allDay, true) : null;
        const originalStart = originalScheduleRef.current?.startIso;
        startUnchanged = isEditing && Boolean(start) && Boolean(originalStart)
          && new Date(originalStart as string).getTime() === new Date(start).getTime();
        // Chosen with the pickers, a time that cannot be worked out is one the clocks skip.
        if (!start) errors.start = t('create.error.time');
        else if (!startUnchanged && new Date(start) <= new Date()) errors.start = t('create.validationStartFuture');
        if (endInput && !end) errors.end = t('create.error.time');
        else if (allDay && !end) errors.end = t('create.error.endDay');
        else if (start && end && new Date(end) <= new Date(start)) errors.end = t('create.validationEndAfterStart');
      }
    }

    const parsedMaxAttendees = maxAttendees.trim() ? Number(maxAttendees) : null;
    if (parsedMaxAttendees !== null && (!Number.isInteger(parsedMaxAttendees) || parsedMaxAttendees < 1 || parsedMaxAttendees > 10000)) {
      errors.capacity = t('create.validationCapacity');
    }
    if (allowRemoteAttendance && videoUrl.trim() && videoUrl.trim() !== originalRef.current.link && !/^https:\/\/\S+$/i.test(videoUrl.trim())) errors.link = t('create.error.link');
    const describesAccess = Object.values(venueAccessibility).some((value) => (typeof value === 'string' ? value.trim() !== '' : value !== null));
    if (describesAccess && !location.trim()) errors.location = t('create.error.accessPlace');

    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      if (errors.timezone) setZoneOpen(true);
      errorScroll.reveal(FIELD_ORDER, errors);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      showToast({ title: t('create.validationTitle'), description: t('create.error.some'), variant: 'warning' });
      return;
    }

    if (!isEditing && isRecurring) {
      const count = Number(recurrenceCount);
      const serverFrequency = recurrenceFrequency === 'biweekly' ? 'weekly' : recurrenceFrequency;
      if (
        !recurrenceCapabilities.supported_frequencies.includes(serverFrequency)
        || !recurrenceCapabilities.supported_end_types.includes(recurrenceEndType)
        || (recurrenceEndType === 'never' && !recurrenceCapabilities.supports_rolling_never)
        || (recurrenceEndType === 'after_count' && recurrenceCapabilities.max_occurrences < 2)
        || ((recurrenceFrequency === 'weekly' || recurrenceFrequency === 'biweekly') && recurrenceDays.length === 0)
        || (recurrenceEndType === 'after_count' && (!Number.isInteger(count) || count < 2 || count > recurrenceCapabilities.max_occurrences))
        || (recurrenceEndType === 'on_date' && !/^\d{4}-\d{2}-\d{2}$/.test(recurrenceEndDate))
      ) {
        showToast({
          title: t('create.validationTitle'),
          description: t('create.recurrenceValidation', { max: recurrenceCapabilities.max_occurrences }),
          variant: 'warning',
        });
        return;
      }
    }

    setIsSubmitting(true);
    let successDestination: Parameters<typeof router.push>[0] | null = null;
    let saved = false;
    let attemptedRecurrenceRevision = false;
    try {
      const selectedCategory = categories.find((option) => String(option.id) === category);
      const numericCategoryId = /^\d+$/.test(category) ? Number(category) : null;
      const content = {
        title: title.trim(),
        description: description.trim(),
        group_id: isEditing ? undefined : groupId,
        // 🔴 The place goes without a position: the server looks up a new or changed one, and
        // leaves the pin where it is otherwise. Sending the old position kept a moved event
        // on the map at its old venue.
        location: location.trim() || null,
        category_id: selectedCategory?.id ?? numericCategoryId,
        category_name: selectedCategory || numericCategoryId ? null : category || null,
        series_id: seriesId,
        is_online: allowRemoteAttendance,
        allow_remote_attendance: allowRemoteAttendance,
        video_url: allowRemoteAttendance && videoUrl.trim() ? videoUrl.trim() : null,
        max_attendees: parsedMaxAttendees,
        federated_visibility: federatedVisibility,
        venue_accessibility: {
          step_free_access: venueAccessibility.step_free_access,
          accessible_toilet: venueAccessibility.accessible_toilet,
          hearing_loop: venueAccessibility.hearing_loop,
          quiet_space: venueAccessibility.quiet_space,
          seating_available: venueAccessibility.seating_available,
          accessible_parking: venueAccessibility.accessible_parking,
          parking_details: venueAccessibility.parking_details.trim() || null,
          transit_details: venueAccessibility.transit_details.trim() || null,
          assistance_contact: venueAccessibility.assistance_contact.trim() || null,
          notes: venueAccessibility.notes.trim() || null,
        },
        ...(publicEventsEnabled ? { is_public_listing: isPublicListing } : {}),
        // An older link is kept beside this one and would be shown to members first.
        ...(isEditing && (!allowRemoteAttendance || videoUrl.trim() !== originalRef.current.link) ? { online_link: null } : {}),
        ...(removeCover && !selectedImageUri ? { cover_image: null, image_url: null } : {}),
      };
      const payload: CreateEventPayload = {
        ...content,
        start_time: start,
        end_time: end,
        timezone: eventTimezone,
        all_day: allDay,
      };

      if (!isEditing && isRecurring) {
        payload.recurrence_frequency = recurrenceFrequency === 'biweekly' ? 'weekly' : recurrenceFrequency;
        payload.recurrence_interval = recurrenceFrequency === 'biweekly' ? 2 : 1;
        if (recurrenceFrequency === 'weekly' || recurrenceFrequency === 'biweekly') {
          payload.recurrence_days = recurrenceDays.join(',');
        }
        payload.recurrence_ends_type = recurrenceEndType;
        if (recurrenceEndType === 'after_count') payload.recurrence_ends_after_count = Number(recurrenceCount);
        if (recurrenceEndType === 'on_date') payload.recurrence_ends_on_date = recurrenceEndDate;
      }

      const effectivePatch: EventRecurrenceRevisionPatch = {
        title: payload.title,
        description: payload.description,
        location: payload.location,
        // This way of saving does not look places up, so a new place takes the old pin away.
        ...(location.trim() !== originalRef.current.location.trim() ? { latitude: null, longitude: null } : {}),
        category_id: payload.category_id,
        max_attendees: payload.max_attendees,
        is_online: allowRemoteAttendance,
        allow_remote_attendance: allowRemoteAttendance,
        video_url: payload.video_url,
        ...('online_link' in content ? { online_link: null } : {}),
        accessibility_step_free: venueAccessibility.step_free_access,
        accessibility_toilet: venueAccessibility.accessible_toilet,
        accessibility_hearing_loop: venueAccessibility.hearing_loop,
        accessibility_quiet_space: venueAccessibility.quiet_space,
        accessibility_seating: venueAccessibility.seating_available,
        accessibility_parking: venueAccessibility.accessible_parking,
        accessibility_parking_details: venueAccessibility.parking_details.trim() || null,
        accessibility_transit_details: venueAccessibility.transit_details.trim() || null,
        accessibility_assistance_contact: venueAccessibility.assistance_contact.trim() || null,
        accessibility_notes: venueAccessibility.notes.trim() || null,
      };
      if (publicEventsEnabled) effectivePatch.is_public_listing = isPublicListing;
      const originalSchedule = originalScheduleRef.current;
      const startClock = allDay ? null : startTime.slice(11, 16);
      const endClock = allDay || !endTime ? null : endTime.slice(11, 16);
      if (!originalSchedule || originalSchedule.timezone !== eventTimezone) effectivePatch.timezone = eventTimezone;
      if (!originalSchedule || originalSchedule.allDay !== allDay) effectivePatch.all_day = allDay;
      if (startClock !== null && (!originalSchedule || originalSchedule.startClock !== startClock)) {
        effectivePatch.local_start_time = startClock;
      }
      if (!allDay && (!originalSchedule || originalSchedule.endClock !== endClock)) {
        effectivePatch.local_end_time = endClock;
      }

      if (isEditing && isRecurringSeries && !isSeriesTemplate && recurrenceEditScope === 'this_and_future') {
        if (!recurrenceCapabilities.supports_effective_revisions) {
          showToast({ title: t('create.validationTitle'), description: t('create.revisionUnavailable'), variant: 'warning' });
          setRecurrenceEditScope('single');
          return;
        }
        if (selectedImageUri || removeCover || imageAlt.trim() !== originalRef.current.imageAlt.trim()) {
          showToast({ title: t('create.validationTitle'), description: t('create.revisionImageUnsupported'), variant: 'warning' });
          return;
        }
        if (originalSchedule && (
          originalSchedule.startDate !== startTime.slice(0, 10)
          || originalSchedule.endDate !== (endTime ? endTime.slice(0, 10) : null)
        )) {
          showToast({ title: t('create.validationTitle'), description: t('create.revisionDateUnsupported'), variant: 'warning' });
          return;
        }
        attemptedRecurrenceRevision = true;
        const preview = await previewEventRecurrenceRevision(eventId, effectivePatch);
        setRevisionPatch(effectivePatch);
        setRevisionPreview(preview.data);
        setRevisionFingerprint(currentRevisionFingerprint());
        revisionIdempotencyKeyRef.current = null;
        return;
      }

      let id = eventId;
      let createdRecurring = false;
      // 🔴 A start that has passed is refused even when it is the one already stored.
      const { start_time: sentStart, ...withoutStart } = payload;
      const changes = startUnchanged ? withoutStart : { ...withoutStart, start_time: sentStart };
      if (isEditing && isSeriesTemplate) {
        const result = await updateRecurringEvent(eventId, { ...content, scope: 'all' });
        id = result.data.id;
      } else if (isEditing && isRecurringSeries) {
        const result = await updateRecurringEvent(eventId, { ...changes, scope: 'single' });
        id = result.data.id;
      } else if (isEditing) {
        const result = await updateEvent(eventId, changes);
        id = result.data.id;
      } else if (isRecurring) {
        const result = await createRecurringEvent(payload);
        id = result.data.template.id;
        createdRecurring = true;
      } else {
        const result = await createEvent(payload);
        id = result.data.id;
      }
      saved = true;
      setHasSaved(true);
      markFeedStale();
      markEventsStale();
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      if (id) {
        const imageScope = createdRecurring || (isEditing && isSeriesTemplate) ? 'all' : isEditing && isRecurringSeries ? 'single' : undefined;
        if (selectedImageUri) {
          try {
            await uploadEventImage(id, selectedImageUri, imageScope, imageAlt);
          } catch (err) {
            showToast({ title: t('create.imageUploadFailedTitle'), description: describeApiError(err, t('create.imageUploadFailedDescription')), variant: 'danger' });
            setPendingImage({ id, scope: imageScope, destination: eventPage(id) });
            return;
          }
        } else if (isEditing && !removeCover && existingCoverImage && imageAlt.trim() !== originalRef.current.imageAlt.trim()) {
          try {
            await setEventImageDescription(id, imageAlt, imageScope);
          } catch (err) {
            // Everything else is saved, so the page still closes; this says what is not.
            showToast({ title: t('create.imagePickFailedTitle'), description: describeApiError(err, t('create.failedDescription')), variant: 'danger' });
          }
        }
        // A new event is a draft nobody else can see. Its page has the Publish button.
        showToast(isEditing
          ? { title: t('create.savedChanges'), variant: 'success' }
          : { title: t('create.savedDraft'), description: t('create.savedDraftHint'), variant: 'success' });
        successDestination = eventPage(id);
      } else {
        // No id came back, so there is nothing to land on — the else branch below leaves the form.
      }
    } catch (err) {
      showToast({
        title: t('create.failedTitle'),
        description: describeApiError(err, t(attemptedRecurrenceRevision ? 'create.revisionUnavailable' : 'create.failedDescription')),
        variant: 'danger',
      });
    } finally {
      setIsSubmitting(false);
    }

    // 🔴 A rejected save used to fall through to the navigation below and leave the form
    // anyway — the toast showed for a frame and every typed field was gone (S4-01).
    if (!saved) return;

    // 🔴 `replace`, not `push`, and it is the difference between working and silent.
    //
    // Measured on a device on 2026-08-22: posting a listing returned 201, the row was
    // written — and the member was left sitting on the filled form with no confirmation of
    // any kind. `router.push` from a screen that was opened as the deep-link ROOT does
    // nothing, and `router.back()` from a root has nothing to go back to, so both arms of
    // the old branch could no-op. The next thing a member does is tap the button again,
    // which posts a duplicate.
    //
    // `replace` lands on the created event whether or not there is a back stack, and it is
    // also the right history: going "back" to a form whose contents have already been
    // posted is a duplicate-post trap in itself.
    if (successDestination) {
      // After an edit the event is usually still open behind the form: go back to that page
      // (it reads itself again) instead of putting a second copy on top of it.
      setTimeout(() => (isEditing ? router.dismissTo(successDestination) : router.replace(successDestination)), 0);
    } else {
      setTimeout(() => {
        if (typeof router.canGoBack === 'function' && router.canGoBack()) router.back();
        else router.replace('/(tabs)/events');
      }, 0);
    }
  }

  async function commitRevision() {
    if (!revisionPreview?.can_commit || !revisionPatch || !isEditing
      || !recurrenceCapabilities.supports_effective_revisions) return;
    if (revisionFingerprint !== currentRevisionFingerprint()) {
      setRevisionPreview(null);
      setRevisionPatch(null);
      setRevisionFingerprint(null);
      revisionIdempotencyKeyRef.current = null;
      showToast({ title: t('create.validationTitle'), description: t('create.revisionPreviewStale'), variant: 'warning' });
      return;
    }
    setIsSubmitting(true);
    try {
      const idempotencyKey = revisionIdempotencyKeyRef.current ?? randomUUID();
      revisionIdempotencyKeyRef.current = idempotencyKey;
      await commitEventRecurrenceRevision(
        eventId,
        revisionPatch,
        revisionPreview.preview_token,
        idempotencyKey,
      );
      await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setHasSaved(true);
      setRevisionPreview(null);
      setRevisionPatch(null);
      setRevisionFingerprint(null);
      revisionIdempotencyKeyRef.current = null;
      markEventsStale();
      showToast({ title: t('create.savedChanges'), variant: 'success' });
      router.dismissTo(eventPage(eventId));
    } catch (err) {
      showToast({ title: t('create.failedTitle'), description: describeApiError(err, t('create.revisionCommitFailed')), variant: 'danger' });
    } finally {
      setIsSubmitting(false);
    }
  }

  const categoryOptions = categories.length > 0
    ? categories.map((option) => ({
        id: String(option.id),
        label: option.name,
      }))
    : eventCategoryIds.map((id) => ({
        id,
        label: t(`category.${id}`),
      }));
  const recurrenceAvailable = recurrenceCapabilities.supported_frequencies.length > 0;
  const supportedRecurrenceFrequencies = recurrenceCapabilities.supported_frequencies
    .flatMap<RecurrenceFrequency>((frequency) => frequency === 'weekly' ? ['weekly', 'biweekly'] : [frequency]);
  const supportedRecurrenceEndTypes = recurrenceCapabilities.supported_end_types.filter(
    (endType) => (endType !== 'never' || recurrenceCapabilities.supports_rolling_never)
      && (endType !== 'after_count' || recurrenceCapabilities.max_occurrences >= 2),
  );

  if (pendingImage !== null) {
    const continueSaved = () => router.replace(pendingImage.destination);
    return <SavedImageRecovery
      title={t('create.imageUploadFailedTitle')}
      message={t('create.imageUploadFailedDescription')}
      uri={selectedImageUri}
      onChoose={pickCoverImage}
      onContinue={continueSaved}
      onRetry={async () => {
        if (!selectedImageUri) return false;
        try {
          await uploadEventImage(pendingImage.id, selectedImageUri, pendingImage.scope, imageAlt);
          return true;
        } catch (err) {
          if (isMountedRef.current) showToast({ title: t('create.imageUploadFailedTitle'), description: describeApiError(err, t('create.imageUploadFailedDescription')), variant: 'danger' });
          return false;
        }
      }}
    />;
  }

  return (
    <SafeAreaView testID="new-event-screen" className="flex-1 bg-background" style={{ flex: 1, backgroundColor: theme.bg }}>
      <AppTopBar
        title={isEditing ? t('create.editTitle') : t('create.title')}
        backLabel={t('common:back')}
        fallbackHref={fallbackHref}
      />
      {isEditing && editNotAllowed ? (
        <View className="flex-1 justify-center" style={{ flex: 1, backgroundColor: theme.bg }} testID="new-event-not-allowed">
          <EmptyState
            icon="lock-closed-outline"
            title={t('create.notAllowedTitle')}
            subtitle={t('create.notAllowed')}
            actionLabel={t('common:buttons.back')}
            onAction={() => router.back()}
          />
        </View>
      ) : isEditing && editLoadFailed ? (
        <View className="flex-1 justify-center" style={{ flex: 1, backgroundColor: theme.bg }} testID="new-event-load-failed">
          <EmptyState
            icon="calendar-outline"
            title={t('create.loadFailedTitle')}
            subtitle={t('create.loadFailed')}
            actionLabel={t('common:buttons.retry')}
            onAction={() => setEditRetryToken((value) => value + 1)}
          />
        </View>
      ) : isEditing && !hasHydratedEdit ? (
        <View className="flex-1 items-center justify-center" style={{ flex: 1, backgroundColor: theme.bg }} testID="new-event-loading">
          <LoadingSpinner />
        </View>
      ) : (
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: theme.bg }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
      <ScrollView
        ref={scrollRef}
        testID="new-event-scroll"
        className="flex-1"
        style={{ flex: 1, backgroundColor: theme.bg }}
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 4, paddingBottom: 32, gap: 12, backgroundColor: theme.bg }}
        keyboardShouldPersistTaps="handled"
      >
        <FormSection title={t('create.section.basics')} icon="calendar-outline">
          <Anchored refFor={errorScroll.anchor('title')}>
            <FormField label={t('create.titleLabel')} value={title} onChangeText={edit('title', setTitle)} placeholder={t('create.titlePlaceholder')} error={fieldErrors.title} maxLength={255} theme={theme} />
          </Anchored>
          <Anchored refFor={errorScroll.anchor('description')}>
            <FormField label={t('create.descriptionLabel')} value={description} onChangeText={edit('description', setDescription)} placeholder={t('create.descriptionPlaceholder')} error={fieldErrors.description} theme={theme} multiline />
          </Anchored>
          <ChoiceChips
            label={t('create.categoryLabel')}
            options={categoryOptions.map((option) => ({ value: option.id, label: option.label }))}
            selected={category}
            onSelect={(value) => setCategory(value)}
            allowDeselect
          />
        </FormSection>

        <FormSection title={t('create.section.when')} icon="time-outline">
          {isSeriesTemplate ? (
            <Text className="text-sm leading-5" style={{ color: theme.textSecondary }} testID="event-series-all">{t('create.seriesAll')}</Text>
          ) : (
            <>
              <SwitchRow label={t('create.allDay')} value={allDay} onChange={toggleAllDay} testID="event-all-day" />
              <Anchored refFor={errorScroll.anchor('start')}>
                <EventDateTimeField dateLabel={t('create.startDate')} timeLabel={t('create.startClock')} value={startTime} dateOnly={allDay} error={fieldErrors.start} onChange={edit('start', changeStart)} testID="event-start" />
              </Anchored>
              <Anchored refFor={errorScroll.anchor('end')}>
                {endTime || allDay ? (
                  <View className="gap-2">
                    <EventDateTimeField dateLabel={t(allDay ? 'create.allDayEndLabel' : 'create.endDate')} timeLabel={t('create.endClock')} value={endTime} startFrom={startTime} dateOnly={allDay} firstDay={startTime.slice(0, 10)} error={fieldErrors.end} onChange={edit('end', setEndTime)} testID="event-end" />
                    {allDay ? null : (
                      <HeroButton variant="ghost" size="sm" className="self-start" onPress={() => setEndTime('')} testID="event-end-remove">
                        <HeroButton.Label>{t('create.removeEnd')}</HeroButton.Label>
                      </HeroButton>
                    )}
                  </View>
                ) : (
                  <HeroButton variant="secondary" className="self-start" onPress={() => setEndTime(addHours(startTime, 2))} testID="event-end-add">
                    <Ionicons name="add-outline" size={18} color={primary} />
                    <HeroButton.Label>{t('create.addEnd')}</HeroButton.Label>
                  </HeroButton>
                )}
              </Anchored>
              <Anchored refFor={errorScroll.anchor('timezone')}>
                {zoneOpen ? (
                  <FormField label={t('create.timezoneLabel')} value={timezone} onChangeText={edit('timezone', setTimezone)} placeholder={t('create.timezonePlaceholder')} helper={t('create.timezoneHint')} error={fieldErrors.timezone} autoCapitalize="none" theme={theme} />
                ) : (
                  <EventLinkRow icon="globe-outline" title={t('create.zoneLine', { zone: timezone.replace(/_/g, ' ') })} accessibilityLabel={`${t('create.zoneLine', { zone: timezone.replace(/_/g, ' ') })}. ${t('create.zoneChange')}`} trailingIcon="create-outline" onPress={() => setZoneOpen(true)} testID="event-timezone" />
                )}
              </Anchored>
            {/* Hidden when the community has switched recurring events off. */}
            {!isEditing && recurrenceAvailable ? (
              <View className="gap-3">
                <SwitchRow label={t('create.recurrenceToggle')} value={isRecurring} onChange={setIsRecurring} testID="event-recurring" />
                {isRecurring ? (
                  <>
                    <ChoiceChips
                      label={t('create.recurrenceFrequency')}
                      options={toOptions(supportedRecurrenceFrequencies, (value) => t(`create.recurrenceFrequencies.${value}`))}
                      selected={recurrenceFrequency}
                      onSelect={(value) => { if (value) setRecurrenceFrequency(value as RecurrenceFrequency); }}
                    />
                    {recurrenceFrequency === 'weekly' || recurrenceFrequency === 'biweekly' ? (
                      <ChoiceChips
                        label={t('create.recurrenceDays')}
                        selectionMode="multiple"
                        options={toOptions(RECURRENCE_WEEKDAYS, (value) => t(`create.recurrenceWeekdays.${value}`))}
                        selected={recurrenceDays as (typeof RECURRENCE_WEEKDAYS)[number][]}
                        onSelectionChange={(values) => setRecurrenceDays(values)}
                      />
                    ) : null}
                    <ChoiceChips
                      label={t('create.recurrenceEnds')}
                      options={toOptions(supportedRecurrenceEndTypes, (value) => t(`create.recurrenceEndTypes.${value}`))}
                      selected={recurrenceEndType}
                      onSelect={(value) => { if (value) setRecurrenceEndType(value as RecurrenceEndType); }}
                    />
                    {recurrenceEndType === 'after_count' ? (
                      <FormField label={t('create.recurrenceCount')} value={recurrenceCount} onChangeText={setRecurrenceCount} placeholder={t('create.recurrenceCountPlaceholder', { max: recurrenceCapabilities.max_occurrences })} theme={theme} keyboardType="number-pad" />
                    ) : recurrenceEndType === 'on_date' ? (
                      <EventDateTimeField dateLabel={t('create.recurrenceEndDate')} value={recurrenceEndDate} startFrom={startTime.slice(0, 10)} dateOnly firstDay={startTime.slice(0, 10)} onChange={setRecurrenceEndDate} testID="event-recurrence-end" />
                    ) : (
                      <Text className="text-xs leading-5" style={{ color: theme.textMuted }}>{t('create.recurrenceNeverHint')}</Text>
                    )}
                  </>
                ) : null}
              </View>
            ) : null}
            {isEditing && isRecurringSeries && !isSeriesTemplate ? (
              <View className="gap-3 rounded-panel-inner border p-3" style={{ borderColor: theme.border, backgroundColor: withAlpha(primary, 0.06) }}>
                <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('create.recurrenceEditScope')}</Text>
                <ChoiceChips
                  options={[
                    { value: 'single' as RecurrenceEditScope, label: t('create.recurrenceScopeSingle') },
                    ...(recurrenceCapabilities.supports_effective_revisions
                      ? [{ value: 'this_and_future' as RecurrenceEditScope, label: t('create.recurrenceScopeFuture') }]
                      : []),
                  ]}
                  selected={recurrenceEditScope}
                  onSelect={(value) => {
                    if (value) {
                      setRecurrenceEditScope(value);
                      setRevisionPreview(null);
                    }
                  }}
                />
                <Text className="text-xs leading-5" style={{ color: theme.textMuted }}>
                  {t(recurrenceCapabilities.supports_effective_revisions && recurrenceEditScope === 'this_and_future'
                    ? 'create.recurrenceScopeFutureHint'
                    : recurrenceCapabilities.supports_effective_revisions
                      ? 'create.recurrenceScopeSingleHint'
                      : 'create.revisionUnavailable')}
                </Text>
              </View>
            ) : null}
            {revisionPreview ? (
              <View className="gap-3 rounded-panel-inner border p-3" style={{ borderColor: revisionPreview.can_commit ? theme.border : theme.error, backgroundColor: theme.surface }}>
                <Text className="text-sm font-bold" style={{ color: theme.text }}>{t('create.revisionImpactTitle')}</Text>
                <Text className="text-sm" style={{ color: theme.textSecondary }}>{t('create.revisionImpact', { count: revisionPreview.impact.changed_count })}</Text>
                <Text className="text-xs" style={{ color: theme.textMuted }}>{t('create.revisionRecipients', { count: revisionPreview.impact.unique_recipient_count })}</Text>
                {revisionPreview.impact.blocking_conflicts.length > 0 ? (
                  <Text className="text-sm" style={{ color: theme.error }}>{t('create.revisionBlocked', { count: revisionPreview.impact.blocking_conflicts.length })}</Text>
                ) : (
                  <HeroButton variant="primary" onPress={() => void commitRevision()} isDisabled={isSubmitting}>
                    <HeroButton.Label>{t('create.revisionConfirm')}</HeroButton.Label>
                  </HeroButton>
                )}
              </View>
            ) : null}
            </>
          )}
        </FormSection>

        <FormSection title={t('create.section.where')} icon="location-outline">
          <Anchored refFor={errorScroll.anchor('location')}>
            <FormField label={t('create.locationLabel')} value={location} onChangeText={edit('location', setLocation)} placeholder={t('create.locationPlaceholder')} helper={t('create.locationMapHint')} error={fieldErrors.location} maxLength={255} theme={theme} />
          </Anchored>
          <SwitchRow label={t('create.remoteAttendance')} value={allowRemoteAttendance} onChange={setAllowRemoteAttendance} testID="event-remote" />
          {allowRemoteAttendance ? (
            <Anchored refFor={errorScroll.anchor('link')}>
              <FormField label={t('create.videoUrlLabel')} value={videoUrl} onChangeText={edit('link', setVideoUrl)} placeholder={t('create.videoUrlPlaceholder')} error={fieldErrors.link} keyboardType="url" autoCapitalize="none" theme={theme} />
            </Anchored>
          ) : null}
          <EventLinkRow icon="accessibility-outline" title={t('create.venueAccessibilityTitle')} detail={t('create.venueAccessibilityHint')} onPress={() => setAccessOpen((value) => !value)} expanded={accessOpen} trailingIcon={accessOpen ? 'chevron-up' : 'chevron-down'} testID="event-access-toggle" />
          {accessOpen ? (
            <>
              {(['step_free_access', 'accessible_toilet', 'hearing_loop', 'quiet_space', 'seating_available', 'accessible_parking'] as AccessibilityBooleanKey[]).map((key) => (
                <AccessibilityChoice
                  key={key}
                  label={t(`create.venueAccessibilityFeatures.${key}`)}
                  value={venueAccessibility[key]}
                  onChange={(value) => setVenueAccessibility((current) => ({ ...current, [key]: value }))}
                  unknownLabel={t('create.venueAccessibilityStatus.unknown')}
                  yesLabel={t('create.venueAccessibilityStatus.yes')}
                  noLabel={t('create.venueAccessibilityStatus.no')}
                  primary={primary}
                />
              ))}
              <FormField label={t('create.venueAccessibilityParkingDetails')} value={venueAccessibility.parking_details} onChangeText={(value) => setVenueAccessibility((current) => ({ ...current, parking_details: value }))} placeholder={t('create.venueAccessibilityParkingPlaceholder')} theme={theme} multiline />
              <FormField label={t('create.venueAccessibilityTransitDetails')} value={venueAccessibility.transit_details} onChangeText={(value) => setVenueAccessibility((current) => ({ ...current, transit_details: value }))} placeholder={t('create.venueAccessibilityTransitPlaceholder')} theme={theme} multiline />
              <FormField label={t('create.venueAccessibilityAssistanceContact')} value={venueAccessibility.assistance_contact} onChangeText={(value) => setVenueAccessibility((current) => ({ ...current, assistance_contact: value }))} placeholder={t('create.venueAccessibilityAssistancePlaceholder')} theme={theme} />
              <FormField label={t('create.venueAccessibilityNotes')} value={venueAccessibility.notes} onChangeText={(value) => setVenueAccessibility((current) => ({ ...current, notes: value }))} placeholder={t('create.venueAccessibilityNotesPlaceholder')} theme={theme} multiline />
              <Text className="text-xs leading-5" style={{ color: theme.textMuted }}>{t('create.venueAccessibilityPrivacy')}</Text>
            </>
          ) : null}
        </FormSection>

        <FormSection title={t('create.imageShort')} icon="image-outline">
          {selectedImageUri || (existingCoverImage && !removeCover) ? (
            <>
              <Image
                source={{ uri: selectedImageUri ?? resolveImageUrl(existingCoverImage) ?? undefined }}
                style={{ width: '100%', height: 170, borderRadius: 12, backgroundColor: theme.surface }}
                contentFit="cover"
                accessible={false}
              />
              <View className="flex-row flex-wrap gap-2">
                <HeroButton className="grow" variant="secondary" onPress={() => void pickCoverImage()}>
                  <Ionicons name="image-outline" size={18} color={primary} />
                  <HeroButton.Label>{t('create.replaceImage')}</HeroButton.Label>
                </HeroButton>
                <HeroButton className="grow" variant="danger-soft" onPress={removeImage} testID="event-image-remove">
                  <Ionicons name="trash-outline" size={18} color={theme.error} />
                  <HeroButton.Label>{t('create.removeImage')}</HeroButton.Label>
                </HeroButton>
              </View>
              <Input label={t('common:imageDescription.label')} value={imageAlt} onChangeText={setImageAlt} maxLength={255} testID="event-image-alt" />
            </>
          ) : (
            <>
              <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{t('create.coverImageHint')}</Text>
              <HeroButton variant="secondary" onPress={() => void pickCoverImage()}>
                <Ionicons name="image-outline" size={18} color={primary} />
                <HeroButton.Label>{t('create.addImage')}</HeroButton.Label>
              </HeroButton>
            </>
          )}
        </FormSection>

        <FormSection title={t('create.section.places')} icon="people-outline">
          <Anchored refFor={errorScroll.anchor('capacity')}>
            <FormField label={t('create.maxAttendeesLabel')} value={maxAttendees} onChangeText={edit('capacity', setMaxAttendees)} placeholder={t('create.maxAttendeesPlaceholder')} error={fieldErrors.capacity} keyboardType="number-pad" theme={theme} />
          </Anchored>
          {publicEventsEnabled ? (
            <SwitchRow label={t('create.publicListing')} hint={t('create.publicListingHint')} value={isPublicListing} onChange={setIsPublicListing} testID="event-public" />
          ) : null}
          {/* The server ignores this unless the community shares with others. */}
          {hasFeature('federation') ? (
            <SwitchRow
              label={t('create.federated')}
              value={federatedVisibility === 'listed' || federatedVisibility === 'joinable'}
              onChange={(on) => setFederatedVisibility(on ? 'joinable' : 'none')}
              testID="event-federated"
            />
          ) : null}
        </FormSection>
      </ScrollView>
        <FormActionFooter
          title={isEditing ? t('create.editReviewTitle') : t('create.reviewTitle')}
          subtitle={!requiredFieldsFilled
            ? t('create.reviewMissing')
            : isEditing ? t('create.editReviewSubtitle') : t('create.reviewSubtitle')}
          submitLabel={isEditing && isRecurringSeries && !isSeriesTemplate && recurrenceEditScope === 'this_and_future'
            ? t('create.revisionPreview')
            : isEditing
              ? t('create.updateSubmit')
              : t('create.submit')}
          primary={primary}
          isSubmitting={isSubmitting}
          isDisabled={!requiredFieldsFilled}
          onSubmit={submit}
        />
      </KeyboardAvoidingView>
      )}
      {confirmDialog}
    </SafeAreaView>
  );
}

/** Marks where a field starts, so that the page can be scrolled to it when it needs attention. */
function Anchored({ refFor, children }: { refFor: (view: View | null) => void; children: ReactNode }) {
  return <View ref={refFor} collapsable={false}>{children}</View>;
}

function FormField({ placeholder, theme, multiline = false, ...rest }: React.ComponentProps<typeof Input> & { theme: ReturnType<typeof useTheme> }) {
  return (
    <Input
      style={{ color: theme.text, minHeight: multiline ? 112 : undefined, textAlignVertical: multiline ? 'top' : 'center' }}
      placeholder={placeholder}
      placeholderTextColor={theme.textMuted}
      multiline={multiline}
      {...rest}
    />
  );
}

function SwitchRow({ label, hint, value, onChange, testID }: { label: string; hint?: string; value: boolean; onChange: (value: boolean) => void; testID: string }) {
  const theme = useTheme();
  return (
    <View className="gap-1" testID={testID}>
      <View className="min-h-12 flex-row items-center justify-between gap-3">
        <Text className="min-w-0 flex-1 text-base" style={{ color: theme.text }}>{label}</Text>
        <Toggle value={value} onValueChange={onChange} accessibilityLabel={label} />
      </View>
      {hint ? <Text className="text-sm leading-5" style={{ color: theme.textSecondary }}>{hint}</Text> : null}
    </View>
  );
}

function AccessibilityChoice({
  label,
  value,
  onChange,
  unknownLabel,
  yesLabel,
  noLabel,
  primary,
}: {
  label: string;
  value: boolean | null;
  onChange: (value: boolean | null) => void;
  unknownLabel: string;
  yesLabel: string;
  noLabel: string;
  primary: string;
}) {
  const selected = value === true ? 'yes' : value === false ? 'no' : 'unknown';
  return (
    <ChoiceChips
      label={label}
      options={[
        { value: 'unknown', label: unknownLabel },
        { value: 'yes', label: yesLabel },
        { value: 'no', label: noLabel },
      ]}
      selected={selected}
      onSelect={(next) => onChange(next === 'yes' ? true : next === 'no' ? false : null)}
    />
  );
}

export default withRouteGate(NewEventRoute, 'new-event');
