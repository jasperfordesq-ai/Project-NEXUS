// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockPush = jest.fn();
const mockShow = jest.fn();
const mockOpenExternal = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) }, useFocusEffect: jest.fn() }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('@/components/ui/useOpenExternalUrl', () => {
  const useOpenExternalUrl = () => mockOpenExternal;
  return { __esModule: true, default: useOpenExternalUrl, useOpenExternalUrl };
});
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006FEE', useTenant: () => ({ tenant: { id: 2 }, hasFeature: () => true }) }));
jest.mock('@/components/ui/ActionSheet', () => {
  const { Pressable, Text } = require('react-native');
  return ({ visible, actions }: { visible: boolean; actions: { label: string; onPress: () => void }[] }) => (visible
    ? actions.map((action) => <Pressable key={action.label} onPress={action.onPress}><Text>{action.label}</Text></Pressable>) : null);
});
jest.mock('@/components/events/EventAgendaEnterprisePanel', () => ({ EventAgendaEnterprisePanel: () => null }));
jest.mock('@/components/events/EventCheckinCredentialCard', () => {
  const { View } = require('react-native');
  return () => <View testID="checkin-card" />;
});
jest.mock('@/lib/api/eventTickets', () => ({ getEventTickets: jest.fn() }));
jest.mock('@/lib/api/events', () => ({
  getEventAgenda: jest.fn(), getEventAttendees: jest.fn(), getEventCalendarLinks: jest.fn(), downloadEventCalendarFile: jest.fn(),
  getEventReminders: jest.fn(), updateEventReminders: jest.fn(), deleteEventReminders: jest.fn(), getEventSeries: jest.fn(),
}));

import EventAgenda from './EventAgenda';
import { EventDates } from './EventDates';
import EventFacts from './EventFacts';
import EventPeople from './EventPeople';
import EventYourPlace from './EventYourPlace';
import { ApiResponseError } from '@/lib/api/client';
import * as api from '@/lib/api/events';
import { getEventTickets } from '@/lib/api/eventTickets';

const shared = require('../../../contracts/events/v2/event-detail.json') as api.CanonicalEvent;
const event = {
  ...shared,
  id: 7,
  schedule: { ...shared.schedule, publication_state: 'published', operational_state: 'scheduled', state: 'upcoming', start_at: '2099-06-15T14:00:00Z', end_at: '2099-06-15T17:00:00Z', timezone: 'UTC', all_day: false },
  location: { ...shared.location, label: 'Town Hall', latitude: null, longitude: null, accessibility: { ...shared.location.accessibility, provided: false } },
  online_access: { ...shared.online_access, mode: 'in_person', reveal_state: 'not_applicable', join_url: null, video_url: null, reveal_at: null },
  organizer: { ...shared.organizer, id: 3, display_name: 'Rosalind', actions: { ...shared.organizer.actions, view_profile: true } },
} as unknown as api.CanonicalEvent;

beforeEach(() => jest.clearAllMocks());

describe('EventFacts', () => {
  const facts = (over: object = {}, isGoing = false) => render(<EventFacts event={{ ...event, ...over } as api.CanonicalEvent} places="4 going" isGoing={isGoing} canAddToCalendar />);

  it('says when, where and who, and opens the way there and the organiser', () => {
    const screen = facts();
    expect(screen.getByText('Town Hall')).toBeTruthy();
    expect(screen.getByText('4 going')).toBeTruthy();
    fireEvent.press(screen.getByTestId('event-directions'));
    expect(mockOpenExternal).toHaveBeenCalledWith(expect.stringContaining('Town%20Hall'));
    fireEvent.press(screen.getByTestId('event-organiser'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '3' } });
  });

  it('goes to the exact spot when there is one', () => {
    fireEvent.press(facts({ location: { ...event.location, latitude: 51.5, longitude: -0.12 } }).getByTestId('event-directions'));
    expect(mockOpenExternal).toHaveBeenCalledWith(expect.stringContaining(encodeURIComponent('51.5,-0.12')));
  });

  it('opens the link of an online event once the server gives it, and otherwise says who gets it', () => {
    const online = { ...event.online_access, mode: 'online' };
    const ready = facts({ online_access: { ...online, reveal_state: 'available', join_url: 'https://meet.example/a' } }, true);
    fireEvent.press(ready.getByTestId('event-join-online'));
    expect(mockOpenExternal).toHaveBeenCalledWith('https://meet.example/a');
    expect(ready.queryByTestId('event-directions')).toBeNull();

    // Even if a link slipped into the answer, it is not shown until the server says so.
    const closed = facts({ online_access: { ...online, reveal_state: 'restricted', join_url: 'https://meet.example/a' } });
    expect(closed.queryByTestId('event-join-online')).toBeNull();
  });

  it('leaves out what the organiser did not say about access', () => {
    const access = { ...event.location.accessibility, provided: true, step_free_access: true, accessible_toilet: false, accessible_parking: null, hearing_loop: null, quiet_space: null, seating_available: null, parking_details: null, transit_details: null, assistance_contact: null, notes: null };
    const screen = facts({ location: { ...event.location, accessibility: access } });
    expect(screen.getAllByText(/: (Yes|No)$/)).toHaveLength(2);
  });

  it('adds it to a calendar in the three ways the website has', async () => {
    jest.mocked(api.getEventCalendarLinks).mockResolvedValue({ google_url: 'https://calendar.google.com/x', outlook_url: 'https://outlook.live.com/x' } as never);
    const screen = facts();
    fireEvent.press(screen.getByTestId('event-add-to-calendar'));
    fireEvent.press(screen.getByText('Outlook'));
    await waitFor(() => expect(mockOpenExternal).toHaveBeenCalledWith('https://outlook.live.com/x'));

    jest.mocked(api.getEventCalendarLinks).mockRejectedValue(new Error('offline'));
    fireEvent.press(screen.getByText('Outlook'));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' })));
  });
});

describe('EventDates', () => {
  const at = (id: number, start_at: string) => ({ id, start_at, end_at: null, status: 'scheduled' });
  const series = (is_template: boolean, occurrences: object[]) => ({ ...event, series: { named: null, recurrence: { is_template, frequency: 'weekly', occurrence_count: occurrences.length, occurrences } } }) as unknown as api.CanonicalEvent;

  it('lists the dates still to come, but not this one', () => {
    const screen = render(<EventDates event={series(false, [at(5, '2001-01-01T10:00:00Z'), at(7, '2099-06-15T14:00:00Z'), at(8, '2099-06-22T14:00:00Z')])} />);
    expect(screen.queryByTestId('event-date-5')).toBeNull();
    expect(screen.queryByTestId('event-date-7')).toBeNull();
    expect(screen.getByTestId('event-date-8')).toBeTruthy();
  });

  it('says so on the page of a series that has no dates left, and nothing on the page of a date', () => {
    expect(render(<EventDates event={series(true, [])} />).getByTestId('event-dates')).toBeTruthy();
    expect(render(<EventDates event={series(false, [])} />).toJSON()).toBeNull();
  });

  it('shows a long series in full only when asked', () => {
    const many = Array.from({ length: 7 }, (_, index) => at(20 + index, `2099-07-0${index + 1}T10:00:00Z`));
    const screen = render(<EventDates event={series(true, many)} />);
    expect(screen.queryByTestId('event-date-26')).toBeNull();
    fireEvent.press(screen.getByTestId('event-dates-all'));
    expect(screen.getByTestId('event-date-26')).toBeTruthy();
  });
});

describe('EventAgenda', () => {
  const session = (id: number, start_at: string) => ({ id, title: `Session ${id}`, start_at, end_at: null, status: 'scheduled', type: 'session', visibility: 'public', description: null, track: null, room: 'Main room', speakers: [] });
  const agenda = (sessions: object[]) => jest.mocked(api.getEventAgenda).mockResolvedValue({ data: { event_id: 7, timezone: 'Pacific/Auckland', sessions } } as never);

  it("reads the times on the event's own clock, and names the days when there are several", async () => {
    agenda([session(1, '2099-06-15T21:00:00Z'), session(2, '2099-06-16T21:00:00Z')]);
    const screen = render(<EventAgenda eventId={7} canManage={false} refreshSignal={0} />);
    expect(await screen.findByText('Session 1')).toBeTruthy();
    expect(screen.getAllByText(/^0?9:00/)).toHaveLength(2);
    expect(screen.getByText(/16 June/)).toBeTruthy();
    expect(screen.getByText(/17 June/)).toBeTruthy();
  });

  it('is not there at all without sessions, or when it is not for this member', async () => {
    agenda([]);
    const none = render(<EventAgenda eventId={7} canManage={false} refreshSignal={0} />);
    await act(async () => {});
    expect(none.toJSON()).toBeNull();
    jest.mocked(api.getEventAgenda).mockRejectedValue(new ApiResponseError(403, 'No'));
    const refused = render(<EventAgenda eventId={7} canManage={false} refreshSignal={0} />);
    await act(async () => {});
    expect(refused.toJSON()).toBeNull();
  });
});

describe('EventPeople', () => {
  it('shows eight people, then everybody it was given, and opens a profile', async () => {
    const people = Array.from({ length: 10 }, (_, index) => ({ member: { id: index + 1, display_name: `Member ${index + 1}`, avatar_url: null } }));
    jest.mocked(api.getEventAttendees).mockResolvedValue({ data: people } as never);
    const screen = render(<EventPeople eventId={7} goingCount={12} waitlistCount={0} refreshSignal={0} />);
    expect(await screen.findByTestId('event-person-8')).toBeTruthy();
    expect(screen.queryByTestId('event-person-9')).toBeNull();
    fireEvent.press(screen.getByTestId('event-people-more'));
    fireEvent.press(screen.getByTestId('event-person-10'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '10' } });
  });
});

describe('EventYourPlace', () => {
  const rule = (offset_minutes: number) => ({ offset_minutes, enabled: true, email_enabled: null, in_app_enabled: null, web_push_enabled: null, fcm_enabled: null, realtime_enabled: null });
  const preferences = {
    revision: 4,
    overrides: { reminders_enabled: null, cadence: null, email_enabled: null, in_app_enabled: null, web_push_enabled: null, fcm_enabled: null },
    resolved: { reminders_enabled: true, channels: { email: true, in_app: true, web_push: true, fcm: true } },
    rules: [rule(1440)],
    limits: { default_offsets_minutes: [1440, 60], minimum_offset_minutes: 5, maximum_offset_minutes: 43200, maximum_rules: 5 },
  };
  beforeEach(() => {
    jest.mocked(getEventTickets).mockResolvedValue({ own_entitlements: [], ticket_types: [] } as never);
    jest.mocked(api.getEventReminders).mockResolvedValue({ data: preferences } as never);
  });

  it('keeps the code closed until it is wanted, and has no ticket row without tickets', async () => {
    const screen = render(<EventYourPlace eventId={7} />);
    await act(async () => {});
    expect(screen.queryByTestId('checkin-card')).toBeNull();
    expect(screen.queryByTestId('event-tickets-row')).toBeNull();
    fireEvent.press(screen.getByTestId('event-checkin-code-toggle'));
    expect(screen.getByTestId('checkin-card')).toBeTruthy();
  });

  it('leads to the tickets when there are some', async () => {
    jest.mocked(getEventTickets).mockResolvedValue({ own_entitlements: [], ticket_types: [{ status: 'active' }] } as never);
    const screen = render(<EventYourPlace eventId={7} />);
    fireEvent.press(await screen.findByTestId('event-tickets-row'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/event-tickets', params: { id: '7' } });
  });

  it('saves reminders once for two quick presses, with the version it was shown', async () => {
    jest.mocked(api.updateEventReminders).mockReturnValue(new Promise(() => undefined) as never);
    const screen = render(<EventYourPlace eventId={7} />);
    await act(async () => {});
    fireEvent.press(screen.getByTestId('event-reminders-toggle'));
    fireEvent.press(screen.getByLabelText('1 hour before'));
    const save = screen.getByText('Save reminders');
    act(() => { fireEvent.press(save); fireEvent.press(save); });
    expect(api.updateEventReminders).toHaveBeenCalledTimes(1);
    expect(api.updateEventReminders).toHaveBeenCalledWith(7, expect.objectContaining({ expected_revision: 4, rules: [rule(1440), rule(60)] }));
  });

  it('puts them back to the usual ones', async () => {
    jest.mocked(api.deleteEventReminders).mockResolvedValue(undefined as never);
    const screen = render(<EventYourPlace eventId={7} />);
    await act(async () => {});
    fireEvent.press(screen.getByTestId('event-reminders-toggle'));
    await act(async () => { fireEvent.press(screen.getByText('Use the usual reminders')); });
    expect(api.deleteEventReminders).toHaveBeenCalledWith(7, 4);
  });

  it('says nothing about reminders where the community has them off', async () => {
    jest.mocked(api.getEventReminders).mockRejectedValue(new ApiResponseError(403, 'Off'));
    const screen = render(<EventYourPlace eventId={7} />);
    await act(async () => {});
    expect(screen.queryByTestId('event-reminders')).toBeNull();
  });
});
