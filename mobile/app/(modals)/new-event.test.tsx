// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockCreateEvent = jest.fn().mockResolvedValue({ data: { id: 6 } });
const mockCreateRecurringEvent = jest.fn().mockResolvedValue({ data: { template: { id: 60 }, occurrences_created: 10 } });
const mockCommitEventRecurrenceRevision = jest.fn();
const mockGetEvent = jest.fn();
const mockGetEventCategories = jest.fn();
const mockGetEventRecurrenceCapabilities = jest.fn();
const mockUpdateEvent = jest.fn().mockResolvedValue({ data: { id: 7 } });
const mockUpdateRecurringEvent = jest.fn().mockResolvedValue({ data: { id: 7 } });
const mockPreviewEventRecurrenceRevision = jest.fn();
const mockUploadEventImage = jest.fn();
const mockLaunchImageLibraryAsync = jest.fn();
const mockSetEventImageDescription = jest.fn().mockResolvedValue(undefined);
const mockReplace = jest.fn();
const mockDismissTo = jest.fn();
const mockBack = jest.fn();
const mockConfirm = jest.fn();
// The unsaved-changes guard subscribes to `beforeRemove`; capture the handler so a test
// can fire it the way Back / a swipe would.
const mockNavListeners: Record<string, (e: unknown) => void> = {};
const mockNavDispatch = jest.fn();
let mockSearchParams: Record<string, string> = {};
const v2RecurrenceCapabilitiesResponse = {
  data: {
    contract_version: 1,
    engine: 'v2',
    structured_input: true,
    supported_frequencies: ['daily', 'weekly', 'monthly', 'yearly'],
    max_occurrences: 366,
    supported_end_types: ['after_count', 'on_date', 'never'],
    supports_rolling_never: true,
    supports_effective_revisions: true,
    supports_definition_blueprints: false,
    schema_ready: true,
    rollout_state: 'v2_rolling',
  },
};

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: {
    replace: (...args: unknown[]) => mockReplace(...args),
    dismissTo: (...args: unknown[]) => mockDismissTo(...args),
    back: (...args: unknown[]) => mockBack(...args),
    canGoBack: () => true,
  },
  useLocalSearchParams: () => mockSearchParams,
  useNavigation: () => ({
    addListener: (event: string, handler: (e: unknown) => void) => {
      mockNavListeners[event] = handler;
      return () => { delete mockNavListeners[event]; };
    },
    dispatch: (...args: unknown[]) => mockNavDispatch(...args),
  }),
}));

jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (...args: unknown[]) => mockConfirm(...args),
    confirmDialog: null,
  }),
}));
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/components/events/EventDateTimeField', () => require('@/lib/test/eventDateTimeFieldMock'));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'create.title': 'Create Event',
        'create.error.title': 'Give the event a title.',
        'create.error.titleShort': 'The title needs at least 3 letters.',
        'create.error.time': 'This time does not exist on that day.',
        'create.error.accessPlace': 'Add the place first.',
        'create.error.link': 'The link must start with https://',
        'create.error.some': 'Some details need your attention.',
        'create.zoneInvalid': 'We do not know this time zone.',
        'create.addEnd': 'Add an end time',
        'create.seriesAll': 'Your changes apply to every date still to come.',
        'create.savedDraft': 'Saved as a draft',
        'common:imageDescription.label': 'Photo description',
        'create.editTitle': 'Edit Event',
        'create.titleLabel': 'Title',
        'create.titlePlaceholder': 'What is happening?',
        'create.descriptionLabel': 'Description',
        'create.descriptionPlaceholder': 'Tell members what to expect.',
        'create.coverImageHint': 'Add a photo.',
        'create.addImage': 'Add image',
        'create.replaceImage': 'Replace image',
        'create.removeImage': 'Remove',
        'create.imageTypeError': 'Choose a JPEG, PNG, WebP, or GIF image.',
        'create.imageSizeError': 'Choose an image under 5 MB.',
        'create.imagePickFailedTitle': 'Image not selected',
        'create.imagePickFailedDescription': 'We could not open your photo library.',
        'create.imageUploadFailedTitle': 'Event saved',
        'create.imageUploadFailedDescription': 'The event was saved, but the cover image could not be uploaded.',
        'create.categoryLabel': 'Category',
        'create.timezoneLabel': 'Event time zone',
        'create.timezonePlaceholder': 'Europe/Dublin',
        'create.timezoneHint': 'Use an IANA time zone.',
        'create.allDay': 'All-day event',
        'create.allDayEndLabel': 'Final event day',
        'create.locationLabel': 'Location',
        'create.locationPlaceholder': 'Venue, town, or meeting place',
        'create.venueAccessibilityTitle': 'Venue accessibility',
        'create.venueAccessibilityHint': 'Share confirmed information.',
        'create.venueAccessibilityFeatures.step_free_access': 'Step-free access',
        'create.venueAccessibilityFeatures.accessible_toilet': 'Accessible toilet',
        'create.venueAccessibilityFeatures.hearing_loop': 'Hearing loop',
        'create.venueAccessibilityFeatures.quiet_space': 'Quiet space',
        'create.venueAccessibilityFeatures.seating_available': 'Seating available',
        'create.venueAccessibilityFeatures.accessible_parking': 'Accessible parking',
        'create.venueAccessibilityStatus.unknown': 'Not known',
        'create.venueAccessibilityStatus.yes': 'Yes',
        'create.venueAccessibilityStatus.no': 'No',
        'create.venueAccessibilityParkingDetails': 'Accessible parking details',
        'create.venueAccessibilityParkingPlaceholder': 'Spaces, access route, or booking instructions',
        'create.venueAccessibilityTransitDetails': 'Public transport and arrival details',
        'create.venueAccessibilityTransitPlaceholder': 'Nearest stop, station, or drop-off point',
        'create.venueAccessibilityAssistanceContact': 'Accessibility contact',
        'create.venueAccessibilityAssistancePlaceholder': 'Name, email, or phone for assistance',
        'create.venueAccessibilityNotes': 'Other accessibility notes',
        'create.venueAccessibilityNotesPlaceholder': 'Anything else members should know',
        'create.venueAccessibilityPrivacy': 'Share safe contact details only.',
        'create.remoteAttendance': 'Allow remote attendance',
        'create.publicListing': 'List as a public event',
        'create.publicListingHint': 'Show this event on the community public events page.',
        'create.videoUrlLabel': 'Video link',
        'create.videoUrlPlaceholder': 'https://...',
        'create.maxAttendeesLabel': 'Capacity',
        'create.maxAttendeesPlaceholder': 'Optional attendee limit',
        'create.federated': 'Share with federation',
        'create.recurrenceToggle': 'Make this a recurring event',
        'create.recurrenceFrequency': 'Frequency',
        'create.recurrenceFrequencies.daily': 'Daily',
        'create.recurrenceFrequencies.weekly': 'Weekly',
        'create.recurrenceFrequencies.biweekly': 'Every two weeks',
        'create.recurrenceFrequencies.monthly': 'Monthly',
        'create.recurrenceFrequencies.yearly': 'Yearly',
        'create.recurrenceDays': 'Repeat on',
        'create.recurrenceWeekdays.MO': 'Mon',
        'create.recurrenceWeekdays.TU': 'Tue',
        'create.recurrenceWeekdays.WE': 'Wed',
        'create.recurrenceWeekdays.TH': 'Thu',
        'create.recurrenceWeekdays.FR': 'Fri',
        'create.recurrenceWeekdays.SA': 'Sat',
        'create.recurrenceWeekdays.SU': 'Sun',
        'create.recurrenceEnds': 'Ends',
        'create.recurrenceEndTypes.after_count': 'After a number of events',
        'create.recurrenceEndTypes.on_date': 'On a date',
        'create.recurrenceEndTypes.never': 'Never',
        'create.recurrenceCount': 'Number of events',
        'create.recurrenceCountPlaceholder': '2 to {{max}}',
        'create.recurrenceEndDate': 'Series end date',
        'create.recurrenceNeverHint': 'Future dates are added automatically.',
        'create.recurrenceValidation': 'Choose valid recurrence details.',
        'create.recurrenceEditScope': 'Apply changes to',
        'create.recurrenceScopeSingle': 'Only this event',
        'create.recurrenceScopeFuture': 'This and future events',
        'create.recurrenceScopeSingleHint': 'Only this occurrence.',
        'create.recurrenceScopeFutureHint': 'Preview the impact.',
        'create.revisionPreview': 'Preview changes',
        'create.revisionImpactTitle': 'Review recurring changes',
        'create.revisionConfirm': 'Apply changes',
        'create.revisionPreviewStale': 'Preview is stale.',
        'create.revisionCommitFailed': 'Commit failed.',
        'create.reviewTitle': 'Ready to publish?',
        'create.reviewSubtitle': 'Review first.',
        'create.editReviewTitle': 'Ready to update?',
        'create.editReviewSubtitle': 'Save your changes.',
        'create.submit': 'Create event',
        'create.updateSubmit': 'Update event',
        'create.validationTitle': 'Check event details',
        'create.validationStartFuture': 'Choose a future start time.',
        'create.validationEndAfterStart': 'End time must be after the start time.',
        'create.validationCapacity': 'Capacity must be between 1 and 10,000.',
        'create.loadFailed': 'Could not load event.',
        'create.loadFailedTitle': "Couldn't open this event",
        'create.reviewMissing': 'Add a title, description and start time before continuing.',
        'create.unsavedTitle': 'Discard this event?',
        'create.unsavedMessage': 'You have unsaved details.',
        'create.discard': 'Discard',
        'create.failedTitle': 'Event not created',
        'create.failedDescription': 'We could not create the event.',
        'common:buttons.retry': 'Retry',
        'common:buttons.cancel': 'Cancel',
        'category.workshop': 'Workshop',
        'category.social': 'Social',
        'category.outdoor': 'Outdoor',
        'category.online': 'Online',
        'category.meeting': 'Meeting',
        'category.training': 'Training',
        'category.other': 'Other',
        'common:back': 'Back',
      };
      let value = map[key] ?? key;
      Object.entries(options ?? {}).forEach(([name, replacement]) => {
        value = value.split(`{{${name}}}`).join(String(replacement));
      });
      return value;
    },
    i18n: { language: 'en' },
  }),
}));

let mockDisabledFeatures: string[] = [];
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({
    tenant: { slug: 'hour-timebank' },
    hasFeature: (feature: string) => !mockDisabledFeatures.includes(feature),
    hasModule: () => true,
  }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
    error: '#e53e3e',
  }),
}));

jest.mock('@/lib/api/events', () => ({
  createEvent: (...args: unknown[]) => mockCreateEvent(...args),
  createRecurringEvent: (...args: unknown[]) => mockCreateRecurringEvent(...args),
  commitEventRecurrenceRevision: (...args: unknown[]) => mockCommitEventRecurrenceRevision(...args),
  getEvent: (...args: unknown[]) => mockGetEvent(...args),
  getEventCategories: (...args: unknown[]) => mockGetEventCategories(...args),
  getEventRecurrenceCapabilities: (...args: unknown[]) => mockGetEventRecurrenceCapabilities(...args),
  previewEventRecurrenceRevision: (...args: unknown[]) => mockPreviewEventRecurrenceRevision(...args),
  updateEvent: (...args: unknown[]) => mockUpdateEvent(...args),
  updateRecurringEvent: (...args: unknown[]) => mockUpdateRecurringEvent(...args),
  setEventImageDescription: (...args: unknown[]) => mockSetEventImageDescription(...args),
  uploadEventImage: (...args: unknown[]) => mockUploadEventImage(...args),
}));

jest.mock('expo-crypto', () => ({ randomUUID: () => 'mobile-revision-key-1' }));

jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  impactAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success' },
  ImpactFeedbackStyle: { Light: 'light' },
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('expo-image', () => ({ Image: 'View' }));
jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'Images' },
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchImageLibraryAsync(...args),
}));
jest.mock('@/components/ui/AppTopBar', () => 'View');
jest.mock('@/components/ui/Toggle', () => {
  const { Text } = require('react-native');
  return function MockToggle({ value, onValueChange, accessibilityLabel }: {
    value: boolean;
    onValueChange: (value: boolean) => void;
    accessibilityLabel?: string;
  }) {
    return (
      <Text accessibilityRole="switch" accessibilityLabel={accessibilityLabel} accessibilityState={{ checked: value }} onPress={() => onValueChange(!value)}>
        {value ? 'on' : 'off'}
      </Text>
    );
  };
});

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

jest.mock('@/components/ui/FormActionFooter', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return function MockFormActionFooter({ subtitle, submitLabel, isDisabled, onSubmit }: { subtitle: string; submitLabel: string; isDisabled?: boolean; onSubmit: () => void }) {
    return (
      <View>
        <Text>{subtitle}</Text>
        <Pressable accessibilityRole="button" testID="footer-submit" accessibilityState={{ disabled: !!isDisabled }} onPress={onSubmit}>
          <Text>{submitLabel}</Text>
        </Pressable>
      </View>
    );
  };
});

jest.mock('heroui-native', () => {
  const React = require('react');
  const { Pressable, Text, TextInput, View } = require('react-native');
  const Button = ({ children, onPress, accessibilityLabel, accessibilityState }: { children: React.ReactNode; onPress?: () => void; accessibilityLabel?: string; accessibilityState?: Record<string, unknown> }) => (
    <Pressable onPress={onPress} accessibilityLabel={accessibilityLabel} accessibilityState={accessibilityState}>
      <View>{children}</View>
    </Pressable>
  );
  Button.Label = ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>;
  const Card = ({ children }: { children: React.ReactNode }) => <View>{children}</View>;
  Card.Body = ({ children }: { children: React.ReactNode }) => <View>{children}</View>;
  const TagGroupContext = React.createContext(null);
  const TagGroup = ({ children, onSelectionChange }: { children: React.ReactNode; onSelectionChange?: (keys: Set<string | number>) => void }) => (
    <TagGroupContext.Provider value={{ onSelectionChange }}>
      <View>{children}</View>
    </TagGroupContext.Provider>
  );
  TagGroup.List = ({ children }: { children: React.ReactNode }) => <View>{children}</View>;
  TagGroup.Item = ({ children, id }: { children: React.ReactNode; id: string | number }) => {
    const ctx = React.useContext(TagGroupContext);
    return (
      <Pressable onPress={() => ctx?.onSelectionChange?.(new Set([id]))}>
        <View>{children}</View>
      </Pressable>
    );
  };
  TagGroup.ItemLabel = ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>;
  const Switch = ({ isSelected, onSelectedChange, accessibilityLabel }: { isSelected?: boolean; onSelectedChange?: (next: boolean) => void; accessibilityLabel?: string }) => (
    <Pressable accessibilityRole="switch" accessibilityLabel={accessibilityLabel} accessibilityState={{ checked: !!isSelected }} onPress={() => onSelectedChange?.(!isSelected)} />
  );
  return {
    Button,
    Card,
    Description: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
    PressableFeedback: ({ children, ...props }: { children: React.ReactNode }) => <Pressable {...props}>{children}</Pressable>,
    Switch,
    Text,
    TextField: ({ children }: { children: React.ReactNode }) => <View>{children}</View>,
    Label: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
    Input: React.forwardRef((props: Record<string, unknown>, ref: React.Ref<unknown>) => <TextInput ref={ref} {...props} />),
    FieldError: ({ children }: { children: React.ReactNode }) => <Text>{children}</Text>,
    TagGroup,
  };
});

import NewEventRoute from './new-event';
import { useAppToast } from '@/components/ui/AppToast';
import { firePreventedRemoval, isGuardArmed } from '@/lib/test/unsavedGuardHarness';

const showToast = useAppToast().show as jest.Mock;
const sharedEvent = require('../../../contracts/events/v2/event-detail.json');
const canonicalEditEvent = {
  ...sharedEvent,
  id: 7,
  title: 'Existing workshop',
  description: 'Existing details for attendees.',
  schedule: {
    ...sharedEvent.schedule,
    start_at: '2099-01-02T12:00:00.000Z',
    end_at: '2099-01-02T13:00:00.000Z',
  },
  location: {
    ...sharedEvent.location,
    label: 'Old hall',
    latitude: 51.5,
    longitude: -0.12,
    mode: 'hybrid',
  },
  online_access: {
    ...sharedEvent.online_access,
    mode: 'hybrid',
    reveal_state: 'available',
    join_url: 'https://meet.example/old',
  },
  relationship: {
    ...sharedEvent.relationship,
    capacity: { ...sharedEvent.relationship.capacity, limit: 25 },
  },
  category: { id: 4, name: 'Workshop', slug: 'workshop', colour: '#f59e0b' },
  permissions: { ...sharedEvent.permissions, edit: true },
  federated_visibility: 'listed',
};

describe('NewEventRoute', () => {
  beforeEach(() => {
    showToast.mockClear();
    mockSearchParams = {};
    mockDisabledFeatures = [];
    mockCreateEvent.mockClear();
    mockCreateRecurringEvent.mockClear();
    mockCommitEventRecurrenceRevision.mockReset();
    mockGetEvent.mockReset();
    mockGetEventCategories.mockReset().mockReturnValue(new Promise(() => undefined));
    mockGetEventRecurrenceCapabilities.mockReset().mockReturnValue(new Promise(() => undefined));
    mockUpdateEvent.mockClear();
    mockUpdateRecurringEvent.mockClear();
    mockPreviewEventRecurrenceRevision.mockReset();
    mockUploadEventImage.mockReset().mockResolvedValue({ data: { image_url: '/uploads/events/cover.jpg' } });
    mockLaunchImageLibraryAsync.mockReset().mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///tmp/event-cover.jpg', mimeType: 'image/jpeg', fileSize: 1024 }],
    });
    mockReplace.mockClear();
    mockDismissTo.mockClear();
    mockSetEventImageDescription.mockClear();
    mockBack.mockClear();
    mockConfirm.mockClear();
    mockNavDispatch.mockClear();
    Object.keys(mockNavListeners).forEach((key) => { delete mockNavListeners[key]; });
  });

  it('keeps the native create event frame full height with an explicit background', () => {
    const { getByTestId } = render(<NewEventRoute />);
    const screen = getByTestId('new-event-screen');
    const scroll = getByTestId('new-event-scroll');

    expect(screen.props.style).toEqual(expect.objectContaining({
      flex: 1,
      backgroundColor: '#ffffff',
    }));
    expect(scroll.props.style).toEqual(expect.objectContaining({
      flex: 1,
      backgroundColor: '#ffffff',
    }));
    expect(scroll.props.contentContainerStyle).toEqual(expect.objectContaining({
      flexGrow: 1,
      backgroundColor: '#ffffff',
    }));
  });

  it('blocks event starts in the past', async () => {
    const { getByPlaceholderText, getByTestId, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend together.');
    fireEvent.changeText(getByTestId('event-start'), '2000-01-01T09:00');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => {
      expect(getByText('Choose a future start time.')).toBeTruthy();
    });
    expect(mockCreateEvent).not.toHaveBeenCalled();
  });

  it('blocks end times before the start time', async () => {
    const { getByPlaceholderText, getByTestId, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend together.');
    fireEvent.changeText(getByTestId('event-start'), '2099-01-02T12:00');
    fireEvent.press(getByText('Add an end time'));
    fireEvent.changeText(getByTestId('event-end'), '2099-01-02T11:00');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => {
      expect(getByText('End time must be after the start time.')).toBeTruthy();
    });
    expect(mockCreateEvent).not.toHaveBeenCalled();
  });

  it('blocks capacity outside the supported range', async () => {
    const { getByPlaceholderText, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend together.');
    fireEvent.changeText(getByPlaceholderText('Optional attendee limit'), '0');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => {
      expect(getByText('Capacity must be between 1 and 10,000.')).toBeTruthy();
    });
    expect(mockCreateEvent).not.toHaveBeenCalled();
  });

  it('submits category and remote attendance fields using the event API contract', async () => {
    const { getByLabelText, getByPlaceholderText, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend.');
    fireEvent.changeText(getByPlaceholderText('Venue, town, or meeting place'), 'Community hall');
    fireEvent.press(getByText('Workshop'));
    fireEvent.press(getByLabelText('Allow remote attendance'));
    fireEvent.changeText(getByPlaceholderText('https://...'), 'https://meet.example/workshop');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith(expect.objectContaining({
        category_id: null,
        category_name: 'workshop',
        location: 'Community hall',
        is_online: true,
        allow_remote_attendance: true,
        video_url: 'https://meet.example/workshop',
        timezone: expect.any(String),
        all_day: false,
      }));
    });
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/event-detail', params: { id: '6' } }));
  });

  it('hides the public listing switch and sends nothing when the community has no public events', async () => {
    mockDisabledFeatures = ['public_events'];
    const { getByPlaceholderText, getByText, queryByLabelText, queryByText } = render(<NewEventRoute />);

    expect(queryByLabelText('List as a public event')).toBeNull();
    expect(queryByText('List as a public event')).toBeNull();

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend.');
    fireEvent.changeText(getByPlaceholderText('Venue, town, or meeting place'), 'Community hall');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalledTimes(1));
    expect(mockCreateEvent.mock.calls[0][0]).not.toHaveProperty('is_public_listing');
  });

  it('shows the public listing switch off by default and sends it when switched on', async () => {
    const { getByLabelText, getByPlaceholderText, getByText } = render(<NewEventRoute />);

    const toggle = getByLabelText('List as a public event');
    expect(toggle.props.accessibilityState).toEqual({ checked: false });
    expect(getByText('Show this event on the community public events page.')).toBeTruthy();

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend.');
    fireEvent.changeText(getByPlaceholderText('Venue, town, or meeting place'), 'Community hall');
    fireEvent.press(toggle);
    expect(getByLabelText('List as a public event').props.accessibilityState).toEqual({ checked: true });
    fireEvent.press(getByText('Create event'));

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith(expect.objectContaining({ is_public_listing: true }));
    });
  });

  it('sends an untouched public listing switch as false', async () => {
    const { getByPlaceholderText, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend.');
    fireEvent.changeText(getByPlaceholderText('Venue, town, or meeting place'), 'Community hall');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith(expect.objectContaining({ is_public_listing: false }));
    });
  });

  it('prefills the public listing switch from the loaded event when editing', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({ data: { ...canonicalEditEvent, is_public_listing: true } });

    const { getByDisplayValue, getByLabelText, getByText } = render(<NewEventRoute />);

    await waitFor(() => expect(getByDisplayValue('Existing workshop')).toBeTruthy());
    expect(getByLabelText('List as a public event').props.accessibilityState).toEqual({ checked: true });
    fireEvent.changeText(getByDisplayValue('Existing workshop'), 'Updated workshop');
    fireEvent.press(getByText('Update event'));

    await waitFor(() => {
      expect(mockUpdateEvent).toHaveBeenCalledWith(7, expect.objectContaining({ is_public_listing: true }));
    });
  });

  it('creates canonical venue-accessibility facts', async () => {
    const { getAllByText, getByPlaceholderText, getByTestId, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Accessible repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'A detailed workshop with confirmed venue access information.');
    fireEvent.changeText(getByPlaceholderText('Venue, town, or meeting place'), 'Community hall');
    fireEvent.press(getByTestId('event-access-toggle'));
    fireEvent.press(getAllByText('Yes')[0]);
    fireEvent.changeText(getByPlaceholderText('Spaces, access route, or booking instructions'), 'Two bays beside the east entrance');
    fireEvent.changeText(getByPlaceholderText('Name, email, or phone for assistance'), 'access@example.test');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalledWith(expect.objectContaining({
      venue_accessibility: expect.objectContaining({
        step_free_access: true,
        parking_details: 'Two bays beside the east entrance',
        assistance_contact: 'access@example.test',
      }),
    })));
  });

  it('creates a structured biweekly never-ending series without a client-authored RRULE', async () => {
    mockGetEventRecurrenceCapabilities.mockResolvedValueOnce(v2RecurrenceCapabilitiesResponse);
    const { getByLabelText, getByPlaceholderText, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Recurring repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend together.');
    fireEvent.press(getByLabelText('Make this a recurring event'));
    await waitFor(() => expect(getByText('Never')).toBeTruthy());
    fireEvent.press(getByText('Every two weeks'));
    fireEvent.press(getByText('Mon'));
    fireEvent.press(getByText('Never'));
    fireEvent.press(getByText('Create event'));

    await waitFor(() => expect(mockCreateRecurringEvent).toHaveBeenCalledWith(expect.objectContaining({
      recurrence_frequency: 'weekly',
      recurrence_interval: 2,
      recurrence_days: 'MO',
      recurrence_ends_type: 'never',
    })));
    const payload = mockCreateRecurringEvent.mock.calls[0][0];
    expect(payload).not.toHaveProperty('recurrence_rule');
    expect(payload).not.toHaveProperty('recurrence_rrule');
    expect(mockCreateEvent).not.toHaveBeenCalled();
    // Its page has the dates and the Publish button; the list would show it like any other.
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/event-detail', params: { id: '60' } }));
  });

  it('hides the repeat control when the community offers no recurrence frequency', async () => {
    // A community with recurring events switched off: the capability endpoint
    // offers no frequency, and the server refuses a new series.
    mockGetEventRecurrenceCapabilities.mockResolvedValueOnce({
      data: { ...v2RecurrenceCapabilitiesResponse.data, supported_frequencies: [], supported_end_types: [] },
    });
    const { getByPlaceholderText, getByText, queryByText } = render(<NewEventRoute />);
    expect(getByText('Make this a recurring event')).toBeTruthy();

    await waitFor(() => expect(queryByText('Make this a recurring event')).toBeNull());

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'One-off repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend together.');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled());
    expect(mockCreateRecurringEvent).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalledWith(expect.objectContaining({ description: 'Choose valid recurrence details.' }));
  });

  it('turns the repeat choice off if recurrence becomes unavailable after it was chosen', async () => {
    let resolveCapabilities: (value: unknown) => void = () => undefined;
    mockGetEventRecurrenceCapabilities.mockReturnValueOnce(new Promise((resolve) => { resolveCapabilities = resolve; }));
    const { getByLabelText, getByPlaceholderText, getByText, queryByText } = render(<NewEventRoute />);
    fireEvent.press(getByLabelText('Make this a recurring event'));
    expect(getByText('Frequency')).toBeTruthy();

    await act(async () => {
      resolveCapabilities({
        data: { ...v2RecurrenceCapabilitiesResponse.data, supported_frequencies: [], supported_end_types: [] },
      });
    });
    expect(queryByText('Frequency')).toBeNull();

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'One-off repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend together.');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled());
    expect(mockCreateRecurringEvent).not.toHaveBeenCalled();
  });

  it('falls back to legacy recurrence limits when runtime capability negotiation fails', async () => {
    mockGetEventRecurrenceCapabilities.mockRejectedValueOnce(new Error('offline'));

    const { getByLabelText, getByPlaceholderText, queryByText } = render(<NewEventRoute />);
    await waitFor(() => expect(mockGetEventRecurrenceCapabilities).toHaveBeenCalledTimes(1));
    fireEvent.press(getByLabelText('Make this a recurring event'));

    expect(getByPlaceholderText('2 to 52')).toBeTruthy();
    expect(queryByText('Never')).toBeNull();
  });

  it('previews and commits this-and-future edits instead of using the generic update endpoint', async () => {
    mockGetEventRecurrenceCapabilities.mockResolvedValueOnce(v2RecurrenceCapabilitiesResponse);
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({
      data: {
        ...canonicalEditEvent,
        series: {
          ...canonicalEditEvent.series,
          recurrence: {
            parent_event_id: 70,
            root_event_id: 70,
            is_template: false,
            frequency: 'weekly',
            interval: 1,
            rrule: 'FREQ=WEEKLY;COUNT=10',
            occurrence_count: 10,
            occurrences: [],
          },
        },
      },
    });
    mockPreviewEventRecurrenceRevision.mockResolvedValue({
      data: {
        preview_token: 'preview-token',
        preview_expires_at: '2099-01-01T00:05:00Z',
        scope: 'this_and_future',
        selected_event_id: 7,
        root_event_id: 70,
        effective_from_utc: '2099-01-02 12:00:00',
        can_commit: true,
        impact: {
          changed_count: 4,
          unique_recipient_count: 2,
          blocking_conflicts: [],
        },
      },
    });
    mockCommitEventRecurrenceRevision
      .mockRejectedValueOnce(new Error('lost response'))
      .mockResolvedValueOnce({ data: { revision_id: 8 } });

    const { getByDisplayValue, getByPlaceholderText, getByTestId, getByText } = render(<NewEventRoute />);
    await waitFor(() => expect(getByDisplayValue('Existing workshop')).toBeTruthy());
    fireEvent.changeText(getByDisplayValue('Existing workshop'), 'Updated future workshops');
    fireEvent.press(getByText('This and future events'));
    fireEvent.press(getByText('Preview changes'));

    await waitFor(() => expect(mockPreviewEventRecurrenceRevision).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ title: 'Updated future workshops' }),
    ));
    expect(mockUpdateEvent).not.toHaveBeenCalled();
    expect(mockUpdateRecurringEvent).not.toHaveBeenCalled();

    fireEvent.press(getByTestId('event-access-toggle'));
    fireEvent.changeText(getByPlaceholderText('Anything else members should know'), 'Changed after preview');
    fireEvent.press(getByText('Apply changes'));
    expect(mockCommitEventRecurrenceRevision).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Preview is stale.' }));

    fireEvent.press(getByText('Preview changes'));
    await waitFor(() => expect(mockPreviewEventRecurrenceRevision).toHaveBeenCalledTimes(2));
    fireEvent.press(getByText('Apply changes'));
    await waitFor(() => expect(mockCommitEventRecurrenceRevision).toHaveBeenCalledTimes(1));
    fireEvent.press(getByText('Apply changes'));
    await waitFor(() => expect(mockCommitEventRecurrenceRevision).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ accessibility_notes: 'Changed after preview' }),
      'preview-token',
      'mobile-revision-key-1',
    ));
    expect(mockCommitEventRecurrenceRevision.mock.calls[0][3]).toBe('mobile-revision-key-1');
    expect(mockCommitEventRecurrenceRevision.mock.calls[1][3]).toBe('mobile-revision-key-1');
  });

  it('converts an inclusive all-day range in the selected IANA timezone', async () => {
    const { getByLabelText, getByPlaceholderText, getByTestId, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Brisbane community weekend');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'A two-day community programme.');
    fireEvent.press(getByTestId('event-timezone'));
    fireEvent.changeText(getByPlaceholderText('Europe/Dublin'), 'Australia/Brisbane');
    fireEvent.press(getByLabelText('All-day event'));
    fireEvent.changeText(getByTestId('event-start'), '2099-01-02');
    fireEvent.changeText(getByTestId('event-end'), '2099-01-03');
    fireEvent.press(getByText('Create event'));

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalledWith(expect.objectContaining({
        start_time: '2099-01-01T14:00:00.000Z',
        end_time: '2099-01-03T14:00:00.000Z',
        timezone: 'Australia/Brisbane',
        all_day: true,
      }));
    });
  });

  it('uploads a selected cover image after creating the event', async () => {
    const { getByPlaceholderText, getByText } = render(<NewEventRoute />);

    fireEvent.changeText(getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend.');
    fireEvent.press(getByText('Add image'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalled());
    fireEvent.press(getByText('Create event'));

    await waitFor(() => {
      expect(mockCreateEvent).toHaveBeenCalled();
    });
    expect(mockUploadEventImage).toHaveBeenCalledWith(6, 'file:///tmp/event-cover.jpg', undefined, '');
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/event-detail', params: { id: '6' } }));
  });

  it('hydrates an existing event and updates it in edit mode', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({ data: canonicalEditEvent });

    const { getByDisplayValue, getByText } = render(<NewEventRoute />);

    await waitFor(() => expect(getByDisplayValue('Existing workshop')).toBeTruthy());
    fireEvent.changeText(getByDisplayValue('Existing workshop'), 'Updated workshop');
    fireEvent.press(getByText('Update event'));

    await waitFor(() => {
      expect(mockUpdateEvent).toHaveBeenCalledWith(7, expect.objectContaining({
        title: 'Updated workshop',
        description: 'Existing details for attendees.',
        location: 'Old hall',
        category_id: 4,
        category_name: null,
        series_id: 12,
        is_online: true,
        video_url: 'https://meet.example/old',
        max_attendees: 25,
        federated_visibility: 'listed',
        timezone: canonicalEditEvent.schedule.timezone,
        all_day: canonicalEditEvent.schedule.all_day,
      }));
    });
    expect(mockCreateEvent).not.toHaveBeenCalled();
    // Back to the page it was opened from, not a second copy of it.
    await waitFor(() => expect(mockDismissTo).toHaveBeenCalledWith({ pathname: '/(modals)/event-detail', params: { id: '7' } }));
  });

  it('does not submit a deep-linked edit when the server denies edit permission', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({
      data: {
        ...canonicalEditEvent,
        permissions: { ...canonicalEditEvent.permissions, edit: false },
      },
    });

    const { findByTestId, queryByText } = render(<NewEventRoute />);

    /*
      🔴 C/F-11 (2026-09-07). A denied edit is an ANSWER: it gets its own screen with the way
      back, not "Could not load event" with a Retry that can never succeed. S4-03 still
      holds — no form and no live submit over blank fields.
    */
    expect(await findByTestId('new-event-not-allowed')).toBeTruthy();
    expect(queryByText('Update event')).toBeNull();
    expect(queryByText('Retry')).toBeNull();
    expect(mockUpdateEvent).not.toHaveBeenCalled();
    expect(mockGetEvent).toHaveBeenCalledTimes(1);
  });

  it('shows a retry when the event genuinely fails to load in edit mode', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockRejectedValueOnce(new Error('Network request failed'));

    const { getByText, queryByText } = render(<NewEventRoute />);

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({
      description: 'Could not load event.',
      variant: 'danger',
    })));
    // S4-03: no form and no live submit over blank fields — the failure is shown with a retry.
    expect(queryByText('Update event')).toBeNull();
    expect(getByText("Couldn't open this event")).toBeTruthy();
    expect(mockUpdateEvent).not.toHaveBeenCalled();

    mockGetEvent.mockResolvedValueOnce({ data: canonicalEditEvent });
    fireEvent.press(getByText('Retry'));
    await waitFor(() => expect(mockGetEvent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(getByText('Update event')).toBeTruthy());
  });

  it('does not silently disable federation when v2 omits legacy visibility state', async () => {
    mockSearchParams = { id: '7' };
    const eventWithoutFederation: Partial<typeof canonicalEditEvent> = { ...canonicalEditEvent };
    delete eventWithoutFederation.federated_visibility;
    mockGetEvent.mockResolvedValueOnce({ data: eventWithoutFederation });

    const { getByDisplayValue, getByText } = render(<NewEventRoute />);

    await waitFor(() => expect(getByDisplayValue('Existing workshop')).toBeTruthy());
    fireEvent.press(getByText('Update event'));

    await waitFor(() => expect(mockUpdateEvent).toHaveBeenCalled());
    expect(mockUpdateEvent.mock.calls[0][1]).not.toEqual(expect.objectContaining({
      federated_visibility: 'none',
    }));
  });

  it('shows an existing cover image and uploads a replacement in edit mode', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({
      data: {
        ...canonicalEditEvent,
        schedule: { ...canonicalEditEvent.schedule, end_at: null },
        location: { ...canonicalEditEvent.location, mode: 'in_person' },
        online_access: {
          ...canonicalEditEvent.online_access,
          mode: 'in_person',
          reveal_state: 'not_applicable',
          join_url: null,
          video_url: null,
        },
        relationship: {
          ...canonicalEditEvent.relationship,
          capacity: { ...canonicalEditEvent.relationship.capacity, limit: null },
        },
        federated_visibility: 'none',
        primary_image: { url: '/uploads/events/existing.jpg', alt_text: 'Existing workshop' },
      },
    });

    const { getByText } = render(<NewEventRoute />);

    await waitFor(() => expect(getByText('Replace image')).toBeTruthy());
    fireEvent.press(getByText('Replace image'));
    // Wait for the pick to reach state, not merely for the picker to have been called:
    // the chosen photo is now resized before it is stored, so "Remove" appearing is the
    // first moment the form actually holds an image to upload.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    fireEvent.press(getByText('Update event'));

    await waitFor(() => expect(mockUpdateEvent).toHaveBeenCalled());
    expect(mockUploadEventImage).toHaveBeenCalledWith(7, 'file:///tmp/event-cover.jpg', undefined, '');
  });

  it('retains a failed event image for retry without creating another event', async () => {
    mockUploadEventImage.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ data: {} });
    const ui = render(<NewEventRoute />);
    fillValidEvent(ui);
    fireEvent.press(ui.getByText('Add image'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalled());
    fireEvent.press(ui.getByText('Create event'));
    fireEvent.press(await ui.findByText('mediaRecovery.retry'));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(mockCreateEvent).toHaveBeenCalledTimes(1);
    expect(mockUploadEventImage).toHaveBeenCalledTimes(2);
    expect(mockUploadEventImage).toHaveBeenLastCalledWith(6, 'file:///tmp/event-cover.jpg', undefined, '');
  });

  function fillValidEvent(screen: ReturnType<typeof render>) {
    fireEvent.changeText(screen.getByPlaceholderText('What is happening?'), 'Repair workshop');
    fireEvent.changeText(screen.getByPlaceholderText('Tell members what to expect.'), 'Bring something small to mend together.');
    fireEvent.changeText(screen.getByTestId('event-start'), '2099-01-02T12:00');
  }

  /**
   * 🔴 S4-01. A rejected create used to toast for a frame and then run the same navigation
   * as a success, taking every typed field with it.
   */
  it('stays on the form with the input intact when the save is rejected', async () => {
    mockCreateEvent.mockRejectedValueOnce(new Error('offline'));
    const screen = render(<NewEventRoute />);
    fillValidEvent(screen);

    fireEvent.press(screen.getByText('Create event'));
    await waitFor(() => expect(mockCreateEvent).toHaveBeenCalled());
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Event not created', variant: 'danger' })));
    // The old navigation ran on a 0ms timer; give it every chance to fire.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Repair workshop')).toBeTruthy();
    expect(screen.getByDisplayValue('Bring something small to mend together.')).toBeTruthy();
  });

  /** S4-04. Back, Cancel and gestures pop the screen via `beforeRemove`; dirty input is guarded. */
  it('asks before discarding unsaved input, and lets an untouched form leave freely', () => {
    const screen = render(<NewEventRoute />);
    expect(isGuardArmed()).toBe(false);

    fireEvent.changeText(screen.getByPlaceholderText('What is happening?'), 'Half-typed title');
    expect(isGuardArmed()).toBe(true);

    firePreventedRemoval();
    expect(mockNavDispatch).not.toHaveBeenCalled();
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Discard this event?', variant: 'danger' }));
  });

  /** A time the clocks skip cannot be worked out: that is said at the time itself. */
  it('says at the field that a time does not exist on that day', async () => {
    const screen = render(<NewEventRoute />);
    fillValidEvent(screen);
    fireEvent.press(screen.getByTestId('event-timezone'));
    fireEvent.changeText(screen.getByPlaceholderText('Europe/Dublin'), 'Europe/London');
    fireEvent.changeText(screen.getByTestId('event-start'), '2099-03-29T01:30');

    fireEvent.press(screen.getByText('Create event'));

    expect(await screen.findByText('This time does not exist on that day.')).toBeTruthy();
    expect(mockCreateEvent).not.toHaveBeenCalled();
  });

  /** S4-18. An event that has already started can still be edited when its start is left alone. */
  it('lets an already-started event be edited without touching its start, but not moved into the past', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({
      data: {
        ...canonicalEditEvent,
        schedule: { ...canonicalEditEvent.schedule, start_at: '2001-01-02T12:00:00.000Z', end_at: null },
      },
    });

    const { findByText, getByDisplayValue, getByTestId, getByText } = render(<NewEventRoute />);
    await waitFor(() => expect(getByDisplayValue('Existing workshop')).toBeTruthy());

    fireEvent.changeText(getByDisplayValue('Existing workshop'), 'Renamed workshop');
    fireEvent.press(getByText('Update event'));
    await waitFor(() => expect(mockUpdateEvent).toHaveBeenCalledWith(7, expect.objectContaining({ title: 'Renamed workshop' })));
    // Sent back unchanged, the server would refuse it for being in the past.
    expect(mockUpdateEvent.mock.calls[0][1]).not.toHaveProperty('start_time');

    fireEvent.changeText(getByTestId('event-start'), '2001-01-03T12:00');
    fireEvent.press(getByText('Update event'));
    expect(await findByText('Choose a future start time.')).toBeTruthy();
    expect(mockUpdateEvent).toHaveBeenCalledTimes(1);
  });

  /** S4-26. The switches announce their state to assistive technology. */
  it('exposes the all-day toggle state to accessibility', () => {
    const { getByLabelText } = render(<NewEventRoute />);
    expect(getByLabelText('All-day event').props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
    fireEvent.press(getByLabelText('All-day event'));
    expect(getByLabelText('All-day event').props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
  });

  /** S6-07. The footer says what is missing and is disabled until the required fields are filled. */
  it('derives the footer copy and disabled state from the required fields', () => {
    const screen = render(<NewEventRoute />);
    expect(screen.getByText('Add a title, description and start time before continuing.')).toBeTruthy();
    expect(screen.getByTestId('footer-submit').props.accessibilityState.disabled).toBe(true);

    fillValidEvent(screen);
    expect(screen.getByText('Review first.')).toBeTruthy();
    expect(screen.getByTestId('footer-submit').props.accessibilityState.disabled).toBe(false);
  });

  /** The server looks an address up only when no position comes with it. */
  it('sends a changed place without the old position, so that the pin moves with it', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({ data: canonicalEditEvent });
    const screen = render(<NewEventRoute />);
    fireEvent.changeText(await screen.findByDisplayValue('Old hall'), 'New hall');
    fireEvent.press(screen.getByText('Update event'));
    await waitFor(() => expect(mockUpdateEvent).toHaveBeenCalledWith(7, expect.objectContaining({ location: 'New hall' })));
    expect(mockUpdateEvent.mock.calls[0][1]).not.toHaveProperty('latitude');
    expect(mockUpdateEvent.mock.calls[0][1]).not.toHaveProperty('longitude');
    expect(mockUpdateEvent.mock.calls[0][1]).not.toHaveProperty('online_link');
  });

  it('takes the older stored link away when the link changes, because members would be shown that one', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({ data: canonicalEditEvent });
    const screen = render(<NewEventRoute />);
    fireEvent.changeText(await screen.findByDisplayValue('https://meet.example/old'), 'meet.example/new');
    fireEvent.press(screen.getByText('Update event'));
    expect(await screen.findByText('The link must start with https://')).toBeTruthy();
    expect(mockUpdateEvent).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByDisplayValue('meet.example/new'), 'https://meet.example/new');
    fireEvent.press(screen.getByText('Update event'));
    await waitFor(() => expect(mockUpdateEvent).toHaveBeenCalledWith(7, expect.objectContaining({ video_url: 'https://meet.example/new', online_link: null })));
  });

  it('changes a whole series with every date to come, and never sends it a day or a time', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({
      data: {
        ...canonicalEditEvent,
        series: { ...canonicalEditEvent.series, recurrence: { is_template: true, frequency: 'weekly', occurrences: [] } },
        primary_image: { url: '/uploads/events/existing.jpg', alt_text: 'x', description: null },
      },
    });
    const screen = render(<NewEventRoute />);
    fireEvent.changeText(await screen.findByDisplayValue('Existing workshop'), 'Renamed series');
    expect(screen.queryByTestId('event-start')).toBeNull();
    expect(screen.getByText('Your changes apply to every date still to come.')).toBeTruthy();
    fireEvent.changeText(screen.getByTestId('event-image-alt'), 'A workbench');
    fireEvent.press(screen.getByText('Update event'));
    await waitFor(() => expect(mockUpdateRecurringEvent).toHaveBeenCalledWith(7, expect.objectContaining({ scope: 'all', title: 'Renamed series' })));
    for (const field of ['start_time', 'end_time', 'timezone', 'all_day']) {
      expect(mockUpdateRecurringEvent.mock.calls[0][1]).not.toHaveProperty(field);
    }
    await waitFor(() => expect(mockSetEventImageDescription).toHaveBeenCalledWith(7, 'A workbench', 'all'));
  });

  it('can take the cover photo away', async () => {
    mockSearchParams = { id: '7' };
    mockGetEvent.mockResolvedValueOnce({ data: { ...canonicalEditEvent, primary_image: { url: '/uploads/events/existing.jpg', alt_text: 'x', description: 'A hall' } } });
    const screen = render(<NewEventRoute />);
    fireEvent.press(await screen.findByText('Remove'));
    expect(screen.getByText('Add image')).toBeTruthy();
    fireEvent.press(screen.getByText('Update event'));
    await waitFor(() => expect(mockUpdateEvent).toHaveBeenCalledWith(7, expect.objectContaining({ cover_image: null, image_url: null })));
    expect(mockSetEventImageDescription).not.toHaveBeenCalled();
  });

  it('says that a new event is only a draft', async () => {
    const screen = render(<NewEventRoute />);
    fillValidEvent(screen);
    fireEvent.press(screen.getByText('Create event'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Saved as a draft', variant: 'success' })));
  });

  it('keeps the event as long as it was when its start moves', () => {
    const screen = render(<NewEventRoute />);
    fireEvent.changeText(screen.getByTestId('event-start'), '2099-01-02T12:00');
    fireEvent.press(screen.getByText('Add an end time'));
    expect(screen.getByTestId('event-end').props.value).toBe('2099-01-02T14:00');
    fireEvent.changeText(screen.getByTestId('event-start'), '2099-01-05T23:00');
    expect(screen.getByTestId('event-end').props.value).toBe('2099-01-06T01:00');
  });
});
