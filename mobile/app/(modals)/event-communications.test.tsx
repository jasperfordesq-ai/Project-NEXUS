// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { storage } from '@/lib/storage';
import { prepareEventCommunicationOperation, loadEventCommunicationOperation } from '@/lib/eventCommunicationOperationStore';

const mockStoredValues = new Map<string, string>();
let mockUserId = 7;
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: mockUserId } }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006FEE', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/events/EventDateTimeField', () => require('@/lib/test/eventDateTimeFieldMock'));
jest.mock('@/lib/storage', () => ({ storage: { get: jest.fn(), set: jest.fn(), getJson: jest.fn(), setJson: jest.fn(), remove: jest.fn() } }));

const mockGet = jest.fn();
const mockGetDetail = jest.fn();
const mockPreview = jest.fn();
const mockCreate = jest.fn();
const mockRevise = jest.fn();
const mockSchedule = jest.fn();
const mockCancel = jest.fn();
const mockRetry = jest.fn();
const mockShowToast = jest.fn();
let mockEventId = '42';

const mockConfirm = jest.fn();
const mockNavListeners: Record<string, (e: unknown) => void> = {};
const mockNavDispatch = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({ confirm: (...args: unknown[]) => mockConfirm(...args), confirmDialog: null }),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useNavigation: () => ({
    addListener: (event: string, handler: (e: unknown) => void) => {
      mockNavListeners[event] = handler;
      return () => { delete mockNavListeners[event]; };
    },
    dispatch: (...args: unknown[]) => mockNavDispatch(...args),
  }),
  useLocalSearchParams: () => ({ id: mockEventId }),
  router: { canGoBack: () => true, back: jest.fn(), replace: jest.fn() },
}));
jest.mock('@/components/ui/AppTopBar', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return ({ title }: { title: string }) => <Text>{title}</Text>;
});
jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/AppToast', () => ({
  useAppToast: () => ({ show: mockShowToast }),
}));
jest.mock('@/lib/api/eventCommunications', () => ({
  ...jest.requireActual('@/lib/api/eventCommunications'),
  getEventCommunications: (...args: unknown[]) => mockGet(...args),
  getEventCommunicationDetail: (...args: unknown[]) => mockGetDetail(...args),
  previewEventCommunication: (...args: unknown[]) => mockPreview(...args),
  createEventCommunication: (...args: unknown[]) => mockCreate(...args),
  reviseEventCommunication: (...args: unknown[]) => mockRevise(...args),
  scheduleEventCommunication: (...args: unknown[]) => mockSchedule(...args),
  cancelEventCommunication: (...args: unknown[]) => mockCancel(...args),
  retryEventCommunication: (...args: unknown[]) => mockRetry(...args),
}));
jest.mock('react-i18next', () => {
  const labels: Record<string, string> = {
    title: 'Organizer communications',
    privacy_title: 'Audience privacy is protected',
    privacy_description: 'Only aggregate delivery totals are shown.',
    new_message: 'New message',
    compose_title: 'Compose message',
    compose_description: 'Write a message for an exact audience.',
    compose_edit_title: 'Revise draft',
    compose_edit_description: 'Review the current draft before saving a new version.',
    variant_label: 'Message type',
    segments_label: 'Audience segments',
    segments_description: 'Canonical event audiences.',
    channels_label: 'Delivery channels',
    body_label: 'Message',
    preview_button: 'Preview audience',
    save_draft_button: 'Save draft',
    revise_draft_button: 'Save changes',
    preview_title: 'Exact audience preview',
    preview_summary: '{{recipients}} recipients, {{deliveries}} deliveries',
    schedule_title: 'Schedule message',
    schedule_description: 'Leave blank to send now.',
    schedule_label: 'Date and time',
    confirm_schedule: 'Confirm schedule',
    cancel_title: 'Cancel message',
    cancel_description: 'Cancellation is available only before delivery starts.',
    cancel_reason_label: 'Cancellation reason',
    confirm_cancel: 'Confirm cancellation',
    status_title: 'Message status',
    loading: 'Loading communications',
    empty_title: 'No messages',
    empty_description: 'Create a message draft.',
    schedule_button: 'Schedule',
    cancel_button: 'Cancel',
    retry_button: 'Retry',
    history_button: 'Audit history',
    history_title: '{{type}} audit history',
    history_description: 'Append-only lifecycle evidence.',
    history_immutable_title: 'History cannot be changed',
    history_immutable_description: 'Every lifecycle transition remains available.',
    history_loading: 'Loading audit history',
    history_load_failed_title: 'Audit history unavailable',
    history_load_failed_description: 'Try again.',
    history_empty: 'No history entries.',
    history_entry_version: 'Version {{version}} on {{date}}',
    history_transition: '{{from}} to {{to}}',
    history_initial_status: 'Initial status: {{status}}',
    'history_actions.created': 'Draft created',
    'history_actions.revised': 'Draft revised',
    not_recorded: 'Not recorded',
    version: 'Version {{version}}',
    audience_summary: '{{count}} recipients across {{segments}}',
    draft_audience_summary: 'Audience: {{segments}}',
    draft_delivery_description: 'Totals are finalized when scheduled.',
    channels_summary: 'Channels: {{channels}}',
    delivery_summary: '{{delivered}} of {{total}} delivered; {{suppressed}} suppressed; {{dead}} dead-lettered',
    scheduled_for: 'Scheduled: {{date}}',
    'variants.announcement': 'Announcement',
    'variants.follow_up': 'Post-event follow-up',
    'variants.review_request': 'Review request',
    'statuses.draft': 'Draft',
    'statuses.scheduled': 'Scheduled',
    'segments.registration_confirmed': 'Confirmed registrations',
    'segments.waitlist_active': 'Active waitlist',
    'segments.attendance_attended': 'Attended',
    'segments.attendance_no_show': 'Did not attend',
    'channels.email': 'Email',
    'channels.in_app': 'In-app notification',
    'channels.push': 'Push notification',
    'common:buttons.loadMore': 'Load more',
    'common:buttons.edit': 'Edit',
    'common:buttons.done': 'Done',
    unsaved_title: 'Discard this message?',
    unsaved_message: 'You have unsaved wording.',
    discard: 'Discard',
    schedule_invalid_title: 'Check the schedule',
    schedule_invalid_description: 'Enter a valid local date and time.',
  };
  return {
    useTranslation: () => ({
      t: (key: string, values?: Record<string, unknown>) => {
        let value = labels[key] ?? key;
        Object.entries(values ?? {}).forEach(([name, replacement]) => {
          value = value.replace(`{{${name}}}`, String(replacement));
        });
        return value;
      },
      i18n: { language: 'en' },
    }),
  };
});

import EventCommunicationsScreen from './event-communications';
import { isGuardArmed } from '@/lib/test/unsavedGuardHarness';

function broadcast(overrides: Record<string, unknown> = {}) {
  return {
    contract_version: 1,
    id: 8,
    event_id: 42,
    variant: 'announcement',
    status: 'draft',
    version: 1,
    audience: { segments: ['registration_confirmed'], recipient_count: 12 },
    channels: ['email', 'in_app'],
    body: null,
    delivery: { total: 0, delivered: 0, suppressed: 0, dead_lettered: 0, failure_code: null },
    capabilities: { edit: true, schedule: true, cancel: true, retry: false },
    scheduled_at: null,
    cancelled_at: null,
    sent_at: null,
    failed_at: null,
    created_at: '2026-07-11T10:00:00+00:00',
    updated_at: '2026-07-11T10:00:00+00:00',
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockStoredValues.clear();
  mockUserId = 7;
  jest.mocked(storage.get).mockImplementation(async key => mockStoredValues.get(key) ?? null);
  jest.mocked(storage.set).mockImplementation(async (key, value) => { mockStoredValues.set(key, value); });
  jest.mocked(storage.getJson).mockImplementation(async key => {
    const raw = mockStoredValues.get(key); return raw === undefined ? null : JSON.parse(raw);
  });
  jest.mocked(storage.setJson).mockImplementation(async (key, value) => { mockStoredValues.set(key, JSON.stringify(value)); });
  jest.mocked(storage.remove).mockImplementation(async key => { mockStoredValues.delete(key); });
  mockEventId = '42';
  Object.keys(mockNavListeners).forEach((key) => { delete mockNavListeners[key]; });
  mockGet.mockResolvedValue({
    data: [broadcast()],
    meta: { base_url: '', current_page: 1, per_page: 50, total: 1, total_pages: 1, has_more: false },
  });
  mockPreview.mockResolvedValue({
    contract_version: 1,
    event_id: 42,
    variant: 'announcement',
    segments: ['registration_confirmed'],
    channels: ['email', 'in_app'],
    recipient_count: 12,
    delivery_count: 24,
    segment_counts: { registration_confirmed: 12 },
    generated_at: '2026-07-11T10:00:00+00:00',
  });
  mockCreate.mockResolvedValue(broadcast({ body: '  Exact organizer prose.\n  ' }));
  mockGetDetail.mockResolvedValue({
    broadcast: broadcast({ body: 'Original draft body' }),
    history: [{
      id: 31,
      version: 1,
      action: 'created',
      from_status: null,
      to_status: 'draft',
      metadata: { recipient_count: 12 },
      created_at: '2026-07-11T10:00:00+00:00',
    }],
    history_meta: {
      current_page: 1,
      per_page: 50,
      total: 1,
      total_pages: 1,
      has_more: false,
    },
  });
  mockRevise.mockResolvedValue(broadcast({ body: 'Revised organizer prose.', version: 2 }));
  mockSchedule.mockResolvedValue(broadcast({
    status: 'scheduled',
    version: 2,
    capabilities: { edit: false, schedule: false, cancel: true, retry: false },
    scheduled_at: '2026-07-11T10:05:00+00:00',
  }));
  mockCancel.mockResolvedValue(broadcast({
    status: 'cancelled',
    version: 3,
    capabilities: { edit: false, schedule: false, cancel: false, retry: false },
  }));
});

describe('EventCommunicationsScreen', () => {
  it('keeps a recovered newer version when an older initial list finishes afterward', async () => {
    await prepareEventCommunicationOperation({ tenantId: 2, userId: 7, eventId: 42 }, {
      action: 'create', input: { variant: 'announcement', segments: ['registration_confirmed'], channels: ['in_app'], body: 'Saved request' },
    });
    let finishList!: (value: unknown) => void;
    mockGet.mockImplementationOnce(() => new Promise(resolve => { finishList = resolve; }));
    mockCreate.mockResolvedValueOnce(broadcast({ version: 4, status: 'sent', capabilities: { edit: false, schedule: false, cancel: false, retry: false } }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByTestId('event-operation-recovery');
    fireEvent.press(screen.getByText('recovery_button'));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    await act(async () => {});
    await waitFor(() => expect(screen.queryByTestId('event-operation-recovery')).toBeNull());
    await act(async () => finishList({ data: [broadcast({ version: 1 })], meta: { current_page: 1, has_more: false } }));
    expect(screen.getByText('Version 4')).toBeTruthy();
    expect(screen.queryByText('Version 1')).toBeNull();
    expect(screen.queryByText('Schedule')).toBeNull();
  });

  it('does not roll back a scheduled message when an overlapping next page returns an old version', async () => {
    let finishPage!: (value: unknown) => void;
    mockGet.mockResolvedValueOnce({ data: [broadcast()], meta: { current_page: 1, has_more: true } })
      .mockImplementationOnce(() => new Promise(resolve => { finishPage = resolve; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Load more');
    fireEvent.press(screen.getByText('Load more'));
    fireEvent.press(screen.getByText('Schedule'));
    fireEvent.press(screen.getByText('Confirm schedule'));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));
    await act(async () => {});
    await screen.findByText('Version 2');
    await act(async () => finishPage({ data: [broadcast({ version: 1 })], meta: { current_page: 2, has_more: false } }));
    expect(screen.getByText('Version 2')).toBeTruthy();
    expect(screen.queryByText('Version 1')).toBeNull();
  });

  it('shows draft audience selection without presenting unfinalized counts as zero recipients', async () => {
    mockGet.mockResolvedValueOnce({ data: [broadcast({ audience: { segments: ['registration_confirmed'], recipient_count: 0 } })], meta: { current_page: 1, has_more: false } });
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Audience: Confirmed registrations');
    expect(screen.getByText('Totals are finalized when scheduled.')).toBeTruthy();
    expect(screen.queryByText('0 recipients across Confirmed registrations')).toBeNull();
    expect(screen.queryByText('Scheduled: Not recorded')).toBeNull();
  });

  it('retains finalized audience and delivery counts for scheduled broadcasts', async () => {
    mockGet.mockResolvedValueOnce({ data: [broadcast({ status: 'scheduled' })], meta: { current_page: 1, has_more: false } });
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('12 recipients across Confirmed registrations');
    expect(screen.queryByText('Totals are finalized when scheduled.')).toBeNull();
  });

  const operationScope = { tenantId: 2, userId: 7, eventId: 42 };
  const savedInput = { variant: 'announcement' as const, segments: ['registration_confirmed' as const], channels: ['in_app' as const], body: 'Saved original wording' };

  it('restores a pending request after remount without automatically sending it', async () => {
    const saved = await prepareEventCommunicationOperation(operationScope, { action: 'create', input: savedInput });
    const first = render(<EventCommunicationsScreen />);
    await first.findByTestId('event-operation-recovery');
    expect(mockCreate).not.toHaveBeenCalled();
    first.unmount();
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByTestId('event-operation-recovery');
    fireEvent.press(screen.getByText('New message'));
    expect(screen.queryByTestId('event-communication-body')).toBeNull();
    mockCreate.mockResolvedValueOnce(broadcast({ id: 19, body: savedInput.body }));
    fireEvent.press(screen.getByText('recovery_button'));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(mockShowToast.mock.calls).toEqual([]);
    await waitFor(() => expect(screen.queryByTestId('event-operation-recovery')).toBeNull());
    expect(mockCreate).toHaveBeenCalledWith(42, savedInput, saved.key);
    expect(await loadEventCommunicationOperation(operationScope)).toMatchObject({ status: 'acknowledged' });
  });

  it.each([false, true])('preserves newer wording when recovered creation is already sent: %s', async (alreadySent) => {
    mockCreate.mockRejectedValueOnce(new Error('Response lost'));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), savedInput.body);
    fireEvent.press(screen.getByText('Preview audience'));
    await screen.findByText('12 recipients, 24 deliveries');
    fireEvent.press(screen.getByText('Save draft'));
    await screen.findByTestId('event-operation-recovery');
    const original = mockCreate.mock.calls[0];
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Newer unsaved wording');
    mockCreate.mockResolvedValueOnce(broadcast({ id: 19, body: savedInput.body,
      ...(alreadySent ? { status: 'sent', version: 4, capabilities: { edit: false, schedule: false, cancel: false, retry: false } } : {}),
    }));
    fireEvent.press(screen.getByText('recovery_button'));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(2));
    await act(async () => {});
    await waitFor(() => expect(screen.queryByTestId('event-operation-recovery')).toBeNull());
    expect(mockCreate.mock.calls[1]).toEqual(original);
    expect(screen.getByDisplayValue('Newer unsaved wording')).toBeTruthy();
    expect(screen.getByText('Save changes')).toBeTruthy();
    expect(isGuardArmed()).toBe(true);
    if (alreadySent) {
      fireEvent.press(screen.getByText('Preview audience'));
      await screen.findByText('12 recipients, 24 deliveries');
      fireEvent.press(screen.getByText('Save changes'));
      expect(mockRevise).not.toHaveBeenCalled();
      expect(screen.getByDisplayValue('Newer unsaved wording')).toBeTruthy();
    }
  });

  it('lets the organizer correct a definitively rejected schedule without losing the form', async () => {
    const { ApiResponseError } = require('@/lib/api/client');
    mockSchedule.mockRejectedValueOnce(new ApiResponseError(422, 'Past schedule', undefined, 'EVENT_BROADCAST_SCHEDULE_IN_PAST'));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('Schedule'));
    fireEvent.changeText(screen.getByTestId('event-communication-scheduled-at'), '2020-01-01T10:00');
    fireEvent.press(screen.getByText('Confirm schedule'));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(1));
    await act(async () => {});
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'schedule_failed_title' })));
    expect(screen.getByDisplayValue('2020-01-01T10:00')).toBeTruthy();
    expect(screen.queryByTestId('event-operation-recovery')).toBeNull();
    fireEvent.changeText(screen.getByTestId('event-communication-scheduled-at'), '');
    fireEvent.press(screen.getByText('Confirm schedule'));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(mockSchedule.mock.calls[1].slice(0, 3)).toEqual([8, 1, null]);
    expect(mockSchedule.mock.calls[1][3]).not.toBe(mockSchedule.mock.calls[0][3]);
    await waitFor(() => expect(screen.queryByTestId('event-communication-scheduled-at')).toBeNull());
  });

  it('does not expose another account pending operation after switching accounts', async () => {
    await prepareEventCommunicationOperation(operationScope, { action: 'create', input: savedInput });
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByTestId('event-operation-recovery');
    mockUserId = 8;
    screen.rerender(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    expect(screen.queryByTestId('event-operation-recovery')).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(await loadEventCommunicationOperation(operationScope)).toMatchObject({ status: 'pending' });
  });

  it('blocks writes when saved operations cannot be read and offers a storage retry', async () => {
    jest.mocked(storage.get).mockRejectedValueOnce(new Error('Keychain unavailable'));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('recovery_storage_title');
    fireEvent.press(screen.getByText('New message'));
    expect(screen.queryByTestId('event-communication-body')).toBeNull();
    fireEvent.press(screen.getByText('recovery_reload'));
    await waitFor(() => expect(storage.get).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByTestId('event-operation-recovery')).toBeNull(), { timeout: 5000 });
    fireEvent.press(screen.getByText('New message'));
    expect(screen.getByTestId('event-communication-body')).toBeTruthy();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it.each(['invalid', 'refused', 'failed', 'loading'])('does not open a composer while the event is %s', async (state) => {
    const { ApiResponseError } = require('@/lib/api/client');
    if (state === 'invalid') mockEventId = 'not-an-event';
    else if (state === 'loading') mockGet.mockImplementationOnce(() => new Promise(() => {}));
    else mockGet.mockRejectedValueOnce(new ApiResponseError(state === 'refused' ? 403 : 500, 'Unavailable'));
    const screen = render(<EventCommunicationsScreen />);
    if (state === 'refused') await screen.findByTestId('event-communications-refused');
    if (state === 'failed') await screen.findByText('load_failed_title');
    fireEvent.press(screen.getByText('New message'));
    expect(screen.queryByTestId('event-communication-body')).toBeNull();
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it('enables composing after a failed list load recovers', async () => {
    mockGet.mockRejectedValueOnce(new Error('offline'));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('load_failed_title');
    fireEvent.press(screen.getByText('New message'));
    expect(screen.queryByTestId('event-communication-body')).toBeNull();
    fireEvent.press(screen.getByText('common:buttons.retry'));
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('New message'));
    expect(screen.getByTestId('event-communication-body')).toBeTruthy();
  });

  async function openAction(action: string) {
    if (action === 'retry') mockGet.mockResolvedValueOnce({
      data: [broadcast({ status: 'failed', capabilities: { edit: false, schedule: false, cancel: false, retry: true } })],
      meta: { current_page: 1, has_more: false },
    });
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    if (action === 'schedule') fireEvent.press(screen.getByText('Schedule'));
    if (action === 'cancel') {
      fireEvent.press(screen.getByText('Cancel'));
      fireEvent.changeText(screen.getByTestId('event-communication-cancel-reason'), 'Changed plans');
    }
    const label = action === 'schedule' ? 'Confirm schedule' : action === 'cancel' ? 'Confirm cancellation' : 'Retry';
    let button = screen.getByText(label);
    while (!button.props.onPress && button.parent) button = button.parent;
    return { screen, press: button.props.onPress as () => void };
  }

  it.each(['schedule', 'cancel', 'retry'])('serializes repeated %s callbacks', async (action) => {
    const request = action === 'schedule' ? mockSchedule : action === 'cancel' ? mockCancel : mockRetry;
    let finish!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { press } = await openAction(action);
    act(() => { press(); press(); });
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    await act(async () => finish(broadcast({ version: 2 })));
  });

  it.each(['schedule', 'cancel', 'retry'])('ignores %s failure after screen departure', async (action) => {
    const request = action === 'schedule' ? mockSchedule : action === 'cancel' ? mockCancel : mockRetry;
    let reject!: (error: Error) => void;
    request.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const { screen, press } = await openAction(action);
    act(() => press());
    await waitFor(() => expect(request).toHaveBeenCalledTimes(1));
    screen.unmount();
    await act(async () => reject(new Error('offline')));
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('shows aggregate status without participant identities', async () => {
    mockGet.mockResolvedValueOnce({ data: [broadcast({ status: 'scheduled' })], meta: { current_page: 1, has_more: false } });
    const screen = render(<EventCommunicationsScreen />);

    expect(await screen.findByText('Announcement')).toBeTruthy();
    expect(screen.getByText('Audience privacy is protected')).toBeTruthy();
    expect(screen.getByText('12 recipients across Confirmed registrations')).toBeTruthy();
    expect(screen.queryByText(/@/)).toBeNull();
  });

  it('requires an exact preview and preserves organizer wording when saving', async () => {
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');

    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), '  Exact organizer prose.\n  ');
    fireEvent.press(screen.getByText('Preview audience'));

    expect(await screen.findByText('12 recipients, 24 deliveries')).toBeTruthy();
    fireEvent.press(screen.getByText('Save draft'));

    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ body: '  Exact organizer prose.\n  ' }),
      expect.any(String),
    ));
  });

  it('preserves edits made during creation and saves them as a revision', async () => {
    let finish!: (value: unknown) => void;
    mockCreate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'First wording');
    fireEvent.press(screen.getByText('Preview audience'));
    await screen.findByText('12 recipients, 24 deliveries');
    fireEvent.press(screen.getByText('Save draft'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Later wording');
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    await act(async () => finish(broadcast({ id: 19, body: 'First wording' })));
    expect(screen.getByDisplayValue('Later wording')).toBeTruthy();
    expect(isGuardArmed()).toBe(true);
    fireEvent.press(screen.getByText('Preview audience'));
    await screen.findByText('12 recipients, 24 deliveries');
    mockRevise.mockResolvedValueOnce(broadcast({ id: 19, version: 2, body: 'Later wording' }));
    fireEvent.press(screen.getByText('Save changes'));
    await waitFor(() => expect(mockRevise).toHaveBeenCalledWith(19, 1,
      expect.objectContaining({ body: 'Later wording' }), expect.any(String)));
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });

  it('ignores draft save failure after screen unmount', async () => {
    let reject!: (error: Error) => void;
    mockCreate.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Draft wording');
    fireEvent.press(screen.getByText('Preview audience'));
    await screen.findByText('12 recipients, 24 deliveries');
    fireEvent.press(screen.getByText('Save draft'));
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    screen.unmount();
    await act(async () => reject(new Error('offline')));
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('serializes repeated draft save callbacks before the button rerenders', async () => {
    let finish!: (value: unknown) => void;
    mockCreate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Draft wording');
    fireEvent.press(screen.getByText('Preview audience'));
    await screen.findByText('12 recipients, 24 deliveries');
    let button = screen.getByText('Save draft');
    while (!button.props.onPress && button.parent) button = button.parent;
    expect(button.props.onPress).toEqual(expect.any(Function));
    act(() => { button.props.onPress(); button.props.onPress(); });
    await waitFor(() => expect(mockCreate).toHaveBeenCalledTimes(1));
    await act(async () => finish(broadcast({ id: 19, body: 'Draft wording' })));
  });

  it('does not restore an audience preview after the audience changes', async () => {
    let finish!: (value: unknown) => void;
    mockPreview.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Draft notice');
    fireEvent.press(screen.getByText('Preview audience'));
    fireEvent.press(screen.getByText('Active waitlist'));
    await act(async () => finish({ recipient_count: 12, delivery_count: 24 }));
    expect(screen.queryByText('12 recipients, 24 deliveries')).toBeNull();
    fireEvent.press(screen.getByText('Save draft'));
    expect(mockCreate).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('Preview audience'));
    expect(await screen.findByText('12 recipients, 24 deliveries')).toBeTruthy();
    expect(mockPreview).toHaveBeenLastCalledWith(42, expect.objectContaining({
      segments: ['registration_confirmed', 'waitlist_active'],
    }));
  });

  it('ignores a preview failure after leaving the screen', async () => {
    let reject!: (error: Error) => void;
    mockPreview.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Draft notice');
    fireEvent.press(screen.getByText('Preview audience'));
    screen.unmount();
    await act(async () => reject(new Error('offline')));
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('schedules immediately and cancels with optimistic versions', async () => {
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');

    fireEvent.press(screen.getByText('Schedule'));
    fireEvent.press(screen.getByText('Confirm schedule'));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledWith(8, 1, null, expect.any(String)));

    fireEvent.press(screen.getByText('Cancel'));
    fireEvent.changeText(screen.getByTestId('event-communication-cancel-reason'), 'Plan changed');
    fireEvent.press(screen.getByText('Confirm cancellation'));

    await waitFor(() => expect(mockCancel).toHaveBeenCalledWith(8, 2, 'Plan changed', expect.any(String)));
  });

  /** 🔴 S4-04. The composer's Cancel (and Back) used to drop organiser wording silently. */
  it('asks before closing a composer that holds unsaved wording, and closes only on confirmation', async () => {
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');

    fireEvent.press(screen.getByText('New message'));
    // A pristine composer closes freely and no navigation guard is armed.
    expect(isGuardArmed()).toBe(false);
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Half-written notice');
    expect(isGuardArmed()).toBe(true);

    fireEvent.press(screen.getByText('common:buttons.cancel'));
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Discard this message?', variant: 'danger' }));
    // Still open, wording intact.
    expect(screen.getByDisplayValue('Half-written notice')).toBeTruthy();

    const options = mockConfirm.mock.calls[0][0] as { onConfirm: () => void };
    act(() => { options.onConfirm(); });
    expect(screen.queryByTestId('event-communication-body')).toBeNull();
  });

  /** S4-23. The label stays beside the spinner while a preview is in flight. */
  it('keeps the preview label visible while the preview request is pending', async () => {
    let resolvePreview: (value: unknown) => void = () => undefined;
    mockPreview.mockReturnValueOnce(new Promise((resolve) => { resolvePreview = resolve; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');

    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Notice');
    fireEvent.press(screen.getByText('Preview audience'));

    await waitFor(() => expect(mockPreview).toHaveBeenCalled());
    expect(screen.getByText('Preview audience')).toBeTruthy();
    await act(async () => { resolvePreview({ recipient_count: 12, delivery_count: 24 }); });
  });

  /** S4-25. The schedule field is a local wall-clock time; a mistyped one is refused, not sent as "now". */
  it('converts a typed local schedule to an instant and refuses one it cannot parse', async () => {
    const { eventLocalInputToIso, localEventTimeZone } = jest.requireActual('@/lib/utils/eventDateTime');
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');

    fireEvent.press(screen.getByText('Schedule'));
    fireEvent.changeText(screen.getByTestId('event-communication-scheduled-at'), 'tomorrow 10am');
    fireEvent.press(screen.getByText('Confirm schedule'));
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Check the schedule' })));
    expect(mockSchedule).not.toHaveBeenCalled();

    fireEvent.changeText(screen.getByTestId('event-communication-scheduled-at'), '2030-08-01T10:00');
    fireEvent.press(screen.getByText('Confirm schedule'));
    await waitFor(() => expect(mockSchedule).toHaveBeenCalledWith(
      8,
      1,
      eventLocalInputToIso('2030-08-01T10:00', localEventTimeZone()),
      expect.any(String),
    ));
  });

  it('loads the current draft and saves a revision with optimistic versioning', async () => {
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');

    fireEvent.press(screen.getByText('Edit'));
    const body = await screen.findByDisplayValue('Original draft body');
    fireEvent.changeText(body, 'Revised organizer prose.');
    fireEvent.press(screen.getByText('Preview audience'));
    await screen.findByText('12 recipients, 24 deliveries');
    fireEvent.press(screen.getByText('Save changes'));

    await waitFor(() => expect(mockRevise).toHaveBeenCalledWith(
      8,
      1,
      expect.objectContaining({ body: 'Revised organizer prose.' }),
      expect.any(String),
    ));
  });

  it.each([false, true])('keeps a new composer when an old draft load settles (failure: %s)', async (failure) => {
    let resolve!: (value: unknown) => void;
    let reject!: (error: Error) => void;
    mockGetDetail.mockImplementationOnce(() => new Promise((done, fail) => { resolve = done; reject = fail; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('Edit'));
    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'New wording to preserve');
    await act(async () => {
      if (failure) reject(new Error('offline'));
      else resolve({ broadcast: broadcast({ body: 'Old draft body' }) });
    });
    expect(screen.getByDisplayValue('New wording to preserve')).toBeTruthy();
    expect(screen.getByText('Compose message')).toBeTruthy();
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('ignores draft load failure after screen unmount', async () => {
    let reject!: (error: Error) => void;
    mockGetDetail.mockImplementationOnce(() => new Promise((_done, fail) => { reject = fail; }));
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('Edit'));
    screen.unmount();
    await act(async () => reject(new Error('offline')));
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('shows the privacy-filtered append-only communication audit ledger', async () => {
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');

    fireEvent.press(screen.getByText('Audit history'));

    expect(await screen.findByText('Announcement audit history')).toBeTruthy();
    expect(screen.getByText('History cannot be changed')).toBeTruthy();
    expect(screen.getByText('Draft created')).toBeTruthy();
    expect(screen.getByText('Initial status: Draft')).toBeTruthy();
    expect(mockGetDetail).toHaveBeenCalledWith(8, 1, 50);
    expect(screen.queryByText(/@/)).toBeNull();
  });

  it('loads every bounded page of an individual communication history', async () => {
    mockGetDetail
      .mockResolvedValueOnce({
        broadcast: broadcast({ body: 'Original draft body' }),
        history: [{
          id: 31,
          version: 1,
          action: 'created',
          from_status: null,
          to_status: 'draft',
          metadata: {},
          created_at: '2026-07-11T10:00:00+00:00',
        }],
        history_meta: {
          current_page: 1,
          per_page: 50,
          total: 51,
          total_pages: 2,
          has_more: true,
        },
      })
      .mockResolvedValueOnce({
        broadcast: broadcast({ body: 'Original draft body', version: 51 }),
        history: [{
          id: 81,
          version: 51,
          action: 'revised',
          from_status: 'draft',
          to_status: 'draft',
          metadata: {},
          created_at: '2026-07-12T10:00:00+00:00',
        }],
        history_meta: {
          current_page: 2,
          per_page: 50,
          total: 51,
          total_pages: 2,
          has_more: false,
        },
      });
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');

    fireEvent.press(screen.getByText('Audit history'));
    fireEvent.press(await screen.findByText('Load more'));

    await waitFor(() => expect(mockGetDetail).toHaveBeenLastCalledWith(8, 2, 50));
    expect(await screen.findByText('Draft revised')).toBeTruthy();
  });

  it('loads every page of the communication ledger', async () => {
    mockGet
      .mockResolvedValueOnce({
        data: [broadcast()],
        meta: { base_url: '', current_page: 1, per_page: 50, total: 51, total_pages: 2, has_more: true },
      })
      .mockResolvedValueOnce({
        data: [broadcast({ id: 9, status: 'scheduled', audience: { segments: ['registration_confirmed'], recipient_count: 3 } })],
        meta: { base_url: '', current_page: 2, per_page: 50, total: 51, total_pages: 2, has_more: false },
      });
    const screen = render(<EventCommunicationsScreen />);

    await screen.findByText('Load more');
    fireEvent.press(screen.getByText('Load more'));

    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith(42, 2));
    expect(await screen.findByText('3 recipients across Confirmed registrations')).toBeTruthy();
  });

  it('ignores the previous event list after switching events', async () => {
    let finish!: (value: unknown) => void;
    mockGet.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const screen = render(<EventCommunicationsScreen />);
    mockGet.mockResolvedValueOnce({
      data: [broadcast({ id: 9, event_id: 43, status: 'scheduled', audience: { segments: ['registration_confirmed'], recipient_count: 3 } })],
      meta: { current_page: 1, has_more: false },
    });
    mockEventId = '43';
    screen.rerender(<EventCommunicationsScreen />);
    await screen.findByText('3 recipients across Confirmed registrations');
    await act(async () => finish({ data: [broadcast()], meta: { current_page: 1, has_more: false } }));
    expect(screen.getByText('3 recipients across Confirmed registrations')).toBeTruthy();
    expect(screen.queryByText('12 recipients across Confirmed registrations')).toBeNull();
  });

  it('does not carry a composer into another event', async () => {
    const screen = render(<EventCommunicationsScreen />);
    await screen.findByText('Announcement');
    fireEvent.press(screen.getByText('New message'));
    fireEvent.changeText(screen.getByTestId('event-communication-body'), 'Event 42 wording');
    mockEventId = '43';
    screen.rerender(<EventCommunicationsScreen />);
    await waitFor(() => expect(mockGet).toHaveBeenLastCalledWith(43));
    expect(screen.queryByTestId('event-communication-body')).toBeNull();
  });

  it('ignores a pagination failure after leaving the screen', async () => {
    mockGet.mockResolvedValueOnce({ data: [broadcast()], meta: { current_page: 1, has_more: true } });
    let reject!: (error: Error) => void;
    mockGet.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    const screen = render(<EventCommunicationsScreen />);
    fireEvent.press(await screen.findByText('Load more'));
    screen.unmount();
    await act(async () => reject(new Error('offline')));
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  /*
    🔴 A refusal is not a failure. Opened by someone who is not the organiser — or who
    was one and no longer is — this screen used to say "could not load" and offer Try
    again, a button that can never work. Audit 2026-09-07, fixed 2026-09-08.
  */
  it('says the broadcasts are not theirs on a 403, with no dead Try again', async () => {
    const { ApiResponseError } = require('@/lib/api/client');
    mockGet.mockRejectedValue(new ApiResponseError(403, 'Forbidden'));

    const screen = render(<EventCommunicationsScreen />);

    expect(await screen.findByTestId('event-communications-refused')).toBeTruthy();
    expect(screen.queryByText('Try again')).toBeNull();
  });
});
