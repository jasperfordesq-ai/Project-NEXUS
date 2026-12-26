// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFormattingLocale } from '@/lib/helpers';
import { createCanonicalEventFixture, renderEventRoute } from '@/test/events-test-harness';
import type { EventRosterMember } from '@/lib/events-api';

const { mockApi, mockToast, mockConfirm } = vi.hoisted(() => ({
  mockApi: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    download: vi.fn(),
  },
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
  mockConfirm: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ api: mockApi }));
vi.mock('@/components/ui/ConfirmDialog', () => ({
  useConfirm: () => mockConfirm,
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 99, first_name: 'Alice', last_name: 'Test', name: 'Alice Test' },
    isAuthenticated: true,
  }),
}));

vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => mockToast,
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
    tenantPath: (path: string) => `/test${path}`,
    hasFeature: vi.fn(() => true),
    hasModule: vi.fn(() => true),
  }),
}));

vi.mock('@/hooks/usePageTitle', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: vi.fn() }));
vi.mock('@/components/location/LocationMapCard', () => ({
  LocationMapCard: () => <div aria-label="Event location map" />,
}));
vi.mock('@/components/i18n/TranslateButton', () => ({
  TranslateButton: () => null,
}));
vi.mock('@/components/social/SocialInteractionPanel', () => ({
  SocialInteractionPanel: () => null,
}));
vi.mock('./components/EventCheckinCredentialCard', () => ({
  EventCheckinCredentialCard: ({ eventId }: { eventId: number }) => (
    <section aria-label="Attendee check-in credential">credential-{eventId}</section>
  ),
}));
vi.mock('./components/EventCheckInWorkspace', () => ({
  EventCheckInWorkspace: ({ eventId }: { eventId: number }) => (
    <section aria-label="Paginated check-in workspace">checkin-{eventId}</section>
  ),
}));
vi.mock('./components/EventSafetyAttendeeCard', () => ({
  EventSafetyAttendeeCard: () => null,
}));
vi.mock('./components/EventRegistrationAttendeeCard', () => ({
  default: ({ eventId }: { eventId: number }) => (
    <section aria-label="Attendee registration workspace">registration-{eventId}</section>
  ),
}));

import { EventDetailPage } from './EventDetailPage';

const mockEvent = createCanonicalEventFixture();

function createRosterMember(id: number, displayName: string): EventRosterMember {
  return {
    contract_version: 2,
    member: { id, display_name: displayName, avatar_url: null },
    engagement: { state: 'none', can_change: false },
    registration: {
      state: 'confirmed',
      waitlist_position: null,
      can_register: false,
      can_withdraw: false,
      can_join_waitlist: false,
      can_leave_waitlist: false,
    },
    attendance: { state: 'not_checked_in', checked_in_at: null, checked_out_at: null },
    registered_at: '2026-01-01T10:00:00Z',
  };
}

function installSuccessfulEventResponses() {
  mockApi.get.mockImplementation((url: string) => {
    if (url.includes('/attendees')) {
      return Promise.resolve({ success: true, data: [] });
    }
    if (url.startsWith('/v2/polls?') || url.includes('series_id=')) {
      return Promise.resolve({ success: true, data: [] });
    }
    return Promise.resolve({ success: true, data: mockEvent });
  });
}

async function renderLoadedEvent(includeEventsIndex = false) {
  const result = renderEventRoute(<EventDetailPage />, {
    route: '/test/events/1',
    path: '/:tenantSlug/events/:id',
    routes: includeEventsIndex
      ? [
          { path: '/:tenantSlug/events/:id', element: <EventDetailPage /> },
          { path: '/:tenantSlug/events', element: <div>Events index</div> },
        ]
      : undefined,
  });

  await screen.findByRole('heading', { level: 1, name: 'Community Garden Day' });
  await waitFor(() => {
    expect(mockApi.get).toHaveBeenCalledWith(expect.stringContaining('/v2/polls?event_id=1'));
  });

  return result;
}

describe('EventDetailPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockConfirm.mockResolvedValue(true);
    installSuccessfulEventResponses();
  });

  it('shows an aria-busy loading region while the event request is pending', async () => {
    let resolveEvent!: (value: { success: boolean; data: typeof mockEvent }) => void;
    const eventRequest = new Promise<{ success: boolean; data: typeof mockEvent }>((resolve) => {
      resolveEvent = resolve;
    });

    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees')) return Promise.resolve({ success: true, data: [] });
      if (url.startsWith('/v2/polls?')) return Promise.resolve({ success: true, data: [] });
      return eventRequest;
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });

    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      resolveEvent({ success: true, data: mockEvent });
    });
    await screen.findByRole('heading', { level: 1, name: 'Community Garden Day' });
  });

  it('never renders not found while a replacement detail request is still in flight', async () => {
    let resolveFirst!: (value: { success: boolean; data: typeof mockEvent }) => void;
    let resolveSecond!: (value: { success: boolean; data: typeof mockEvent }) => void;
    const firstRequest = new Promise<{ success: boolean; data: typeof mockEvent }>((resolve) => {
      resolveFirst = resolve;
    });
    const secondRequest = new Promise<{ success: boolean; data: typeof mockEvent }>((resolve) => {
      resolveSecond = resolve;
    });
    const replacementEvent = createCanonicalEventFixture({ id: 2, title: 'Replacement Event' });

    mockApi.get.mockImplementation((url: string) => {
      if (url === '/v2/events/1') return firstRequest;
      if (url === '/v2/events/2') return secondRequest;
      return Promise.resolve({ success: true, data: [] });
    });

    const { router } = renderEventRoute(
      <EventDetailPage />,
      { route: '/test/events/1', path: '/:tenantSlug/events/:id' },
    );

    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith(
      '/v2/events/1',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    await router.navigate('/test/events/2');
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith(
      '/v2/events/2',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));
    await act(async () => {
      resolveFirst({ success: true, data: mockEvent });
      await Promise.resolve();
    });

    expect(screen.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText("We can't find that event")).not.toBeInTheDocument();

    await act(async () => {
      resolveSecond({ success: true, data: replacementEvent });
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Replacement Event' }))
      .toBeInTheDocument();
  });

  it("gives an event without a picture the community's colour, not a dark box", async () => {
    await renderLoadedEvent();

    const cover = screen.getByTestId('event-hero-cover');
    expect(cover).toHaveAttribute('aria-hidden', 'true');
    // The button shade: white text on it reads at 4.5:1 in both themes.
    expect(cover.className).toContain('from-accent-strong');
    expect(cover.className).not.toContain('amber');
  });

  it('renders the event title after loading', async () => {
    await renderLoadedEvent();

    expect(screen.getByRole('heading', { level: 1, name: 'Community Garden Day' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Attendee registration workspace' }))
      .toHaveTextContent('registration-1');
  });

  it('renders authoritative event detail while the independent roster request is still pending', async () => {
    const user = userEvent.setup();
    const attendee = createRosterMember(101, 'Deferred Attendee');
    let resolveRoster!: (value: { success: boolean; data: EventRosterMember[] }) => void;
    const rosterRequest = new Promise<{ success: boolean; data: EventRosterMember[] }>((resolve) => {
      resolveRoster = resolve;
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees')) return rosterRequest;
      if (url.startsWith('/v2/polls?') || url.includes('series_id=')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: mockEvent });
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });

    expect(await screen.findByRole('heading', { level: 1, name: 'Community Garden Day' }))
      .toBeInTheDocument();
    expect(screen.queryByText("We can't find that event")).not.toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Attendees/ }));
    expect(screen.getByRole('status')).toHaveTextContent('Loading event people');

    await act(async () => {
      resolveRoster({ success: true, data: [attendee] });
    });
    expect(await screen.findByText('Deferred Attendee')).toBeInTheDocument();
  });

  it('does not let a stale roster response overwrite people from the replacement route', async () => {
    const user = userEvent.setup();
    const staleAttendee = createRosterMember(101, 'Stale Attendee');
    const replacementAttendee = createRosterMember(202, 'Replacement Attendee');
    const replacementEvent = createCanonicalEventFixture({ id: 2, title: 'Replacement Event' });
    let resolveStaleRoster!: (value: { success: boolean; data: EventRosterMember[] }) => void;
    const staleRosterRequest = new Promise<{ success: boolean; data: EventRosterMember[] }>((resolve) => {
      resolveStaleRoster = resolve;
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/v2/events/1/attendees')) return staleRosterRequest;
      if (url.includes('/v2/events/2/attendees')) {
        return Promise.resolve({ success: true, data: [replacementAttendee] });
      }
      if (url === '/v2/events/2') return Promise.resolve({ success: true, data: replacementEvent });
      if (url.startsWith('/v2/polls?') || url.includes('series_id=')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: mockEvent });
    });

    const { router } = renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });
    await screen.findByRole('heading', { level: 1, name: 'Community Garden Day' });

    await router.navigate('/test/events/2');
    expect(await screen.findByRole('heading', { level: 1, name: 'Replacement Event' }))
      .toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Attendees/ }));
    expect(await screen.findByText('Replacement Attendee')).toBeInTheDocument();

    await act(async () => {
      resolveStaleRoster({ success: true, data: [staleAttendee] });
      await Promise.resolve();
    });
    expect(screen.getByText('Replacement Attendee')).toBeInTheDocument();
    expect(screen.queryByText('Stale Attendee')).not.toBeInTheDocument();
  });

  it('loads the policy-filtered agenda only when its detail tab is opened', async () => {
    mockApi.get.mockImplementation((url: string) => {
      if (url === '/v2/events/1/agenda?include_cancelled=false') {
        return Promise.resolve({
          success: true,
          data: {
            contract_version: 1,
            event_id: 1,
            agenda_version: 1,
            timezone: 'UTC',
            permissions: { manage: false },
            sessions: [{
              id: 501,
              version: 1,
              title: 'Community welcome',
              description: null,
              type: 'session',
              visibility: 'public',
              capacity: { limit: null, registered: 0, remaining: null, is_full: false },
              registration: {
                state: 'not_registered',
                version: 0,
                can_register: false,
                can_withdraw: false,
              },
              status: 'scheduled',
              start_at: '2030-06-01T10:00:00Z',
              end_at: '2030-06-01T10:30:00Z',
              timezone: 'UTC',
              track: null,
              room: null,
              position: 1,
              cancellation_reason: null,
              speakers: [],
              resources: [],
            }],
          },
        });
      }
      if (url.includes('/attendees') || url.startsWith('/v2/polls?') || url.includes('series_id=')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: mockEvent });
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    const detailsTab = screen.getByRole('tab', { name: 'Details' });
    const detailsPanel = document.getElementById(detailsTab.getAttribute('aria-controls') ?? '');
    expect(detailsPanel).toContainElement(screen.getByText('Join us for a community garden event'));

    expect(mockApi.get).not.toHaveBeenCalledWith(
      '/v2/events/1/agenda?include_cancelled=false',
      expect.anything(),
    );
    const agendaTab = screen.getByRole('tab', { name: 'Agenda' });
    await user.click(agendaTab);

    const agendaHeading = await screen.findByRole('heading', { name: 'Community welcome' });
    const agendaPanel = document.getElementById(agendaTab.getAttribute('aria-controls') ?? '');
    expect(agendaPanel).toContainElement(agendaHeading);
    expect(screen.getByText(/View the event running order/)).toBeInTheDocument();
  });

  it('deep-links confirmed attendees to the free-ticket catalogue', async () => {
    const confirmedEvent = createCanonicalEventFixture();
    confirmedEvent.relationship = {
      ...confirmedEvent.relationship,
      registration: {
        ...confirmedEvent.relationship.registration,
        state: 'confirmed',
        can_register: false,
        can_withdraw: true,
      },
    };
    mockApi.get.mockImplementation((url: string) => {
      if (url === '/v2/events/1/tickets') {
        return Promise.resolve({
          success: true,
          data: {
            contract_version: 1,
            event_id: 1,
            currency: 'time_credit',
            payment_gateway: { free_supported: true, time_credit_supported: false, money_supported: false },
            permissions: { manage: false, reconcile: false, allocate_self: true },
            ticket_types: [],
            own_entitlements: [],
          },
        });
      }
      if (url.includes('/attendees') || url.startsWith('/v2/polls?') || url.includes('series_id=')) {
        return Promise.resolve({ success: true, data: [] });
      }
      if (url.endsWith('/calendar-actions') || url.endsWith('/safety') || url.endsWith('/reminders')) {
        return Promise.resolve({ success: false });
      }
      return Promise.resolve({ success: true, data: confirmedEvent });
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1?tab=tickets',
      path: '/:tenantSlug/events/:id',
    });

    expect(await screen.findByRole('tab', { name: 'Tickets' }))
      .toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('heading', { name: 'Tickets' })).toBeInTheDocument();
    expect(screen.getByText('No ticket types have been configured for this event.')).toBeInTheDocument();
    expect(mockApi.get).toHaveBeenCalledWith(
      '/v2/events/1/tickets',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(screen.getByRole('region', { name: 'Attendee check-in credential' }))
      .toHaveTextContent('credential-1');
  });

  it('does not expose an attendee check-in credential before registration is confirmed', async () => {
    await renderLoadedEvent();

    expect(screen.queryByRole('region', { name: 'Attendee check-in credential' }))
      .not.toBeInTheDocument();
  });

  it('shows calendar actions only after a successful fetch and translates download failure', async () => {
    let resolveCalendarActions!: (value: {
      success: boolean;
      data: { google_url: string; outlook_url: string; download_path: string };
    }) => void;
    const calendarActionsRequest = new Promise<{
      success: boolean;
      data: { google_url: string; outlook_url: string; download_path: string };
    }>((resolve) => {
      resolveCalendarActions = resolve;
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.endsWith('/calendar-actions')) return calendarActionsRequest;
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: mockEvent });
    });
    mockApi.download.mockRejectedValueOnce(new Error('raw download transport detail'));

    const user = userEvent.setup();
    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });
    await screen.findByRole('heading', { level: 1, name: 'Community Garden Day' });
    expect(screen.queryByRole('heading', { name: 'Add to your calendar' })).not.toBeInTheDocument();

    await act(async () => resolveCalendarActions({
      success: true,
      data: {
        google_url: 'https://calendar.google.com/calendar/r/eventedit?action=TEMPLATE',
        outlook_url: 'https://outlook.office.com/calendar/deeplink/compose/',
        download_path: '/v2/events/1/calendar.ics',
      },
    }));
    expect(await screen.findByRole('heading', { name: 'Add to your calendar' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Download .ics' }));
    await waitFor(() => expect(mockApi.download).toHaveBeenCalledWith(
      '/v2/events/1/calendar.ics',
      expect.objectContaining({ filename: 'event-1.ics' }),
    ));
    expect(mockToast.error).toHaveBeenCalledWith('The event calendar file could not be downloaded.');
    expect(mockToast.error).not.toHaveBeenCalledWith('raw download transport detail');
  });

  it('renders the event description', async () => {
    await renderLoadedEvent();

    expect(screen.getByText('Join us for a community garden event')).toBeInTheDocument();
  });


  // F-568 (E-093): the description box is a plain text box, so markup in it is shown as words.
  it('shows markup in the description as words, never as a link or heading', async () => {
    const injected = createCanonicalEventFixture({
      description: '<h1>Your session has expired</h1><a href="https://google.com">Click here to re-authenticate</a>',
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees')) return Promise.resolve({ success: true, data: [] });
      if (url.startsWith('/v2/polls?') || url.includes('series_id=')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: true, data: injected });
    });
    const { container } = await renderLoadedEvent();

    expect(screen.getByText(/Click here to re-authenticate/)).toBeInTheDocument();
    expect(container.querySelector('a[href="https://google.com"]')).toBeNull();
    expect(container.querySelector('h1')?.textContent).not.toContain('Your session has expired');
  });

  it('renders the event location', async () => {
    await renderLoadedEvent();

    expect(screen.getAllByText('Dublin Park').length).toBeGreaterThan(0);
  });

  it('renders the event-local day and time instead of the browser timezone', async () => {
    const zonedEvent = createCanonicalEventFixture({
      schedule: {
        ...mockEvent.schedule,
        start_at: '2026-07-11T00:30:00+00:00',
        end_at: '2026-07-11T01:30:00+00:00',
        timezone: 'America/Los_Angeles',
        all_day: false,
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: zonedEvent });
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });
    await screen.findByRole('heading', { level: 1, name: 'Community Garden Day' });

    const locale = getFormattingLocale();
    const start = new Date('2026-07-11T00:30:00+00:00');
    const expectedDate = new Intl.DateTimeFormat(locale, {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      timeZone: 'America/Los_Angeles',
    }).format(start);
    const expectedTime = start.toLocaleString(locale, {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'America/Los_Angeles',
      timeZoneName: 'short',
    });

    expect(screen.getByText(expectedDate)).toBeInTheDocument();
    expect(screen.getByText(expectedTime)).toBeInTheDocument();
  });

  it('labels all-day events without exposing midnight as a meeting time', async () => {
    const allDayEvent = createCanonicalEventFixture({
      schedule: {
        ...mockEvent.schedule,
        start_at: '2026-07-11T00:00:00+00:00',
        end_at: '2026-07-12T00:00:00+00:00',
        timezone: 'Europe/Dublin',
        all_day: true,
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: allDayEvent });
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });
    await screen.findByRole('heading', { level: 1, name: 'Community Garden Day' });

    expect(screen.getByText('All day')).toBeInTheDocument();
    expect(screen.queryByText(/00:00/)).not.toBeInTheDocument();
  });

  it('links authorised event staff to the server-gated management workspace', async () => {
    const staffEvent = createCanonicalEventFixture({
      permissions: {
        ...mockEvent.permissions,
        manage_staff: true,
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: staffEvent });
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });

    const manageLink = await screen.findByRole('link', { name: 'Manage Community Garden Day' });
    expect(manageLink).toHaveAttribute('href', '/test/events/1/manage');
  });

  it('announces a postponed operational state without relying on colour', async () => {
    const postponedEvent = createCanonicalEventFixture({
      schedule: {
        ...mockEvent.schedule,
        state: 'postponed',
        operational_state: 'postponed',
        lifecycle_version: 2,
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: postponedEvent });
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });

    await screen.findByRole('heading', { level: 1, name: 'Community Garden Day' });
    expect(screen.getByRole('status')).toHaveTextContent('Event postponed');
  });

  // A new event is a draft until its organiser publishes it, so "Your first
  // event is up!" belongs to Publish, not to saving the draft (audit of
  // warmth phase 5, 12 Nov 2026).
  it('celebrates the member\'s first event when they publish it', async () => {
    const draft = createCanonicalEventFixture({
      permissions: { ...mockEvent.permissions, publish: true },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: draft });
    });
    mockApi.post.mockImplementation((url: string) => (url === '/v2/events/1/publish'
      ? Promise.resolve({ success: true, data: draft, meta: { celebrate: 'first_event' } })
      : Promise.resolve({ success: true, data: {} })));
    mockConfirm.mockResolvedValueOnce(true);
    const celebrated: string[] = [];
    const listener = (e: Event) => celebrated.push(String((e as CustomEvent).detail));
    window.addEventListener('nexus:celebrate', listener);

    try {
      const user = userEvent.setup();
      await renderLoadedEvent(true);
      await user.click(screen.getByRole('button', { name: 'Publish Community Garden Day' }));

      await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith('Event published successfully.'));
      expect(celebrated).toEqual(['first_event']);
    } finally {
      window.removeEventListener('nexus:celebrate', listener);
    }
  });

  it('archives instead of claiming to delete event history', async () => {
    const ownerEvent = createCanonicalEventFixture({
      permissions: {
        ...mockEvent.permissions,
        edit: true,
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: ownerEvent });
    });
    mockApi.delete.mockResolvedValueOnce({
      success: true,
      data: {
        action: 'archive',
        requested_action: 'delete',
        outcome: 'archived',
        event_id: 1,
        changed: true,
        replayed: false,
        idempotent_replay: false,
        archived: true,
        already_archived: false,
        deleted: false,
        publication_status: 'archived',
        operational_status: 'cancelled',
        lifecycle_version: 2,
        reason: null,
      },
    });

    const user = userEvent.setup();
    await renderLoadedEvent(true);
    await user.click(screen.getByRole('button', { name: 'Archive Community Garden Day' }));

    expect(screen.getByRole('dialog')).toHaveTextContent('preserving its history');
    await user.click(screen.getByRole('button', { name: "Archive event" }));

    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith(
      '/v2/events/1',
      expect.objectContaining({ headers: expect.any(Headers) }),
    ));
    expect(mockToast.success).toHaveBeenCalledWith('Event archived');
    expect(screen.queryByText(/cannot be undone/i)).not.toBeInTheDocument();
  });

  it('requires a cancellation reason before enabling the destructive transition', async () => {
    const ownerEvent = createCanonicalEventFixture({
      permissions: {
        ...mockEvent.permissions,
        cancel: true,
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: ownerEvent });
    });

    const user = userEvent.setup();
    await renderLoadedEvent();
    await user.click(screen.getByRole('button', { name: 'Cancel Community Garden Day' }));

    expect(screen.getByRole('button', { name: "Cancel event" })).toBeDisabled();
    expect(screen.getByRole('textbox', { name: /Reason for cancellation/i })).toBeRequired();
  });

  // E-104: a refused "leave waitlist" produced no feedback at all.
  it('tells the member why leaving the waitlist was refused', async () => {
    const waitlisted = createCanonicalEventFixture();
    waitlisted.relationship.registration.state = 'waitlisted';
    waitlisted.relationship.registration.waitlist_position = 2;
    waitlisted.relationship.registration.can_leave_waitlist = true;
    waitlisted.relationship.registration.can_register = false;
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: waitlisted });
    });
    mockApi.delete.mockResolvedValue({
      success: false,
      errors: [{ code: 'EVENT_WAITLIST_CLOSED', message: 'The waitlist closed an hour before the event.', reason: 'cutoff' }],
    });

    renderEventRoute(<EventDetailPage />, { route: '/test/events/1', path: '/:tenantSlug/events/:id' });
    const [leave] = await screen.findAllByRole('button', { name: /leave the waitlist/i });
    expect(leave).toBeDefined();
    fireEvent.click(leave!);

    await waitFor(() => {
      expect(mockApi.delete).toHaveBeenCalledWith('/v2/events/1/waitlist', expect.anything());
    });
    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith('The waitlist closed an hour before the event.');
    });
  });

  it('shows an error state when the API rejects', async () => {
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees')) return Promise.resolve({ success: true, data: [] });
      return Promise.reject(new Error('Network error'));
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load this event");
    // The heading names what failed; the line under it says what to do, not the same words again.
    expect(screen.getAllByText("We couldn't load this event")).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Please try again in a moment');
  });

  it('shows the not-found description when the event API returns a genuine 404', async () => {
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: false, data: null, code: 'HTTP_404' });
    });

    renderEventRoute(<EventDetailPage />, {
      route: '/test/events/1',
      path: '/:tenantSlug/events/:id',
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "It may have been cancelled or removed, or the link may be wrong.",
    );
  });

  it('renders accessible RSVP controls for an authenticated non-organizer', async () => {
    await renderLoadedEvent();

    expect(screen.getByRole('radiogroup', { name: 'RSVP options' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Mark yourself as going' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Mark yourself as interested' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Mark yourself as not going' })).toBeInTheDocument();
  });

  it('confirms before leaving an active confirmed RSVP and honours cancellation', async () => {
    const confirmedEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        registration: {
          ...mockEvent.relationship.registration,
          state: 'confirmed',
          can_register: false,
          can_withdraw: true,
        },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: confirmedEvent });
    });
    mockConfirm.mockResolvedValueOnce(false);
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('radio', { name: 'Mark yourself as not going' }));

    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Give up your place?',
      body: expect.stringContaining('your place is released'),
      confirmLabel: "Not going",
      status: 'warning',
    }));
    expect(mockApi.post).not.toHaveBeenCalledWith(
      '/v2/events/1/rsvp',
      expect.anything(),
      expect.anything(),
    );
  });

  it('confirms before clearing the currently selected interested RSVP', async () => {
    const interestedEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        engagement: { state: 'interested', can_change: true },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: interestedEvent });
    });
    mockApi.delete.mockResolvedValueOnce({ success: true });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('radio', { name: 'Mark yourself as interested' }));

    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith(
      '/v2/events/1/rsvp',
      expect.objectContaining({ headers: expect.any(Headers) }),
    ));
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Change your response?',
      confirmLabel: "Not going",
      status: 'warning',
    }));
  });

  it('shows a request awaiting the organizer as pending, never as going', async () => {
    const pendingEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        registration: {
          ...mockEvent.relationship.registration,
          state: 'pending',
          can_register: false,
          can_withdraw: true,
        },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: pendingEvent });
    });
    await renderLoadedEvent();

    expect(screen.getByText('Requested — waiting for the organizer to approve')).toBeInTheDocument();
    expect(screen.queryByText("You're Going")).not.toBeInTheDocument();
  });

  it('does not say "You\'re going!" when an RSVP only creates a request for approval', async () => {
    const pendingRelationship = {
      ...mockEvent.relationship,
      registration: {
        ...mockEvent.relationship.registration,
        state: 'pending' as const,
        can_register: false,
        can_withdraw: true,
      },
    };
    installSuccessfulEventResponses();
    mockApi.post.mockResolvedValueOnce({
      success: true,
      data: {
        contract_version: 2,
        event_id: 1,
        relationship: pendingRelationship,
        metrics: mockEvent.metrics,
        status: 'pending',
        rsvp_counts: { going: 0, interested: 0 },
        waitlist_position: null,
        message: null,
      },
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('radio', { name: 'Mark yourself as going' }));

    await waitFor(() => expect(mockToast.info).toHaveBeenCalledWith(
      'Request sent. The organizer needs to approve your place.',
    ));
    expect(mockToast.success).not.toHaveBeenCalledWith("You're going!");
  });

  it('shows the server\'s reason when cancelling a confirmed place is refused', async () => {
    const confirmedEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        registration: {
          ...mockEvent.relationship.registration,
          state: 'confirmed',
          can_register: false,
          can_withdraw: true,
        },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: confirmedEvent });
    });
    mockConfirm.mockResolvedValueOnce(true);
    mockApi.post.mockResolvedValueOnce({
      success: false,
      error: 'Validation failed',
      errors: [{
        code: 'RSVP_FAILED',
        message: 'The deadline for cancelling has passed. Contact the organiser.',
        reason: 'event_registration_cancellation_cutoff_passed',
      }],
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('radio', { name: 'Mark yourself as not going' }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(
      'The deadline for cancelling has passed. Contact the organiser.',
    ));
    expect(mockToast.error).not.toHaveBeenCalledWith("We couldn't save your RSVP. Please try again.");
  });

  it('shows the server\'s reason when removing an RSVP is refused, and the generic text otherwise', async () => {
    const interestedEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        engagement: { state: 'interested', can_change: true },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: interestedEvent });
    });
    mockApi.delete
      .mockResolvedValueOnce({
        success: false,
        errors: [{
          code: 'RSVP_FAILED',
          message: 'The deadline for cancelling has passed. Contact the organiser.',
          reason: 'event_registration_cancellation_cutoff_passed',
        }],
      })
      .mockResolvedValueOnce({ success: false, errors: [{ code: 'RSVP_FAILED', message: 'Validation failed' }] });
    const user = userEvent.setup();
    await renderLoadedEvent();

    const interested = screen.getByRole('radio', { name: 'Mark yourself as interested' });
    await user.click(interested);
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(
      'The deadline for cancelling has passed. Contact the organiser.',
    ));

    // A refusal without an explained reason keeps the local, generic text.
    await user.click(interested);
    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith("We couldn't remove your RSVP. Please try again."));
  });

  it('confirms before leaving the waitlist and does not mutate when dismissed', async () => {
    const waitlistedEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        registration: {
          ...mockEvent.relationship.registration,
          state: 'waitlisted',
          waitlist_position: 4,
          can_register: false,
          can_join_waitlist: false,
          can_leave_waitlist: true,
        },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: waitlistedEvent });
    });
    mockConfirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    mockApi.delete.mockResolvedValueOnce({ success: true });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('button', { name: 'Leave the waitlist for this event' }));

    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({
      title: "Leave waitlist",
      body: 'Are you sure you want to leave this waitlist? You will lose your position.',
      status: 'warning',
    }));
    expect(mockApi.delete).not.toHaveBeenCalledWith(
      '/v2/events/1/waitlist',
      expect.anything(),
    );

    await user.click(screen.getByRole('button', { name: 'Leave the waitlist for this event' }));
    await waitFor(() => expect(mockApi.delete).toHaveBeenCalledWith(
      '/v2/events/1/waitlist',
      expect.objectContaining({ headers: expect.any(Headers) }),
    ));
  });

  it('does not infer RSVP or waitlist actions when canonical capabilities deny them', async () => {
    const lockedEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        engagement: { state: 'none', can_change: false },
        registration: {
          ...mockEvent.relationship.registration,
          can_register: false,
          can_withdraw: false,
          can_join_waitlist: false,
          can_leave_waitlist: false,
        },
        capacity: {
          ...mockEvent.relationship.capacity,
          remaining: 0,
          is_full: true,
        },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: lockedEvent });
    });

    await renderLoadedEvent();

    expect(screen.queryByRole('radiogroup', { name: 'RSVP options' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join the waitlist for this event' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Leave the waitlist for this event' })).not.toBeInTheDocument();
  });

  it('shows the waitlist action when the canonical capability allows it', async () => {
    const waitlistEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        registration: {
          ...mockEvent.relationship.registration,
          can_register: false,
          can_join_waitlist: true,
        },
        capacity: {
          ...mockEvent.relationship.capacity,
          is_full: false,
        },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: waitlistEvent });
    });

    await renderLoadedEvent();

    expect(screen.getByRole('button', { name: 'Join the waitlist for this event' })).toBeInTheDocument();
  });

  it('distinguishes a roster load failure from a genuinely empty roster', async () => {
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees')) return Promise.reject(new Error('roster unavailable'));
      if (url.startsWith('/v2/polls?')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: true, data: mockEvent });
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('tab', { name: /Attendees/ }));

    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't load the people for this event");
    expect(screen.queryByText('No attendees yet')).not.toBeInTheDocument();
  });

  it('does not say that nobody is going when the server names none of them (F-750)', async () => {
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: true, data: mockEvent });
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('tab', { name: /Attendees/ }));

    expect(await screen.findByRole('heading', { name: /^\d+ responses?$/ })).toBeInTheDocument();
    expect(screen.queryByText('No attendees yet')).not.toBeInTheDocument();
  });

  it('loads the attendee roster across cursor pages without truncating at 50', async () => {
    const firstPerson = createRosterMember(101, 'First Attendee');
    const secondPerson = createRosterMember(102, 'Second Attendee');
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') && url.includes('cursor=next-roster')) {
        return Promise.resolve({
          success: true,
          data: [secondPerson],
          meta: { cursor: null, has_more: false, per_page: 50 },
        });
      }
      if (url.includes('/attendees')) {
        return Promise.resolve({
          success: true,
          data: [firstPerson],
          meta: { cursor: 'next-roster', has_more: true, per_page: 50 },
        });
      }
      if (url.startsWith('/v2/polls?')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: true, data: mockEvent });
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('tab', { name: /Attendees/ }));
    expect(screen.getByText('First Attendee')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /more/ }));

    expect(await screen.findByText('Second Attendee')).toBeInTheDocument();
    expect(mockApi.get).toHaveBeenCalledWith(
      expect.stringContaining('cursor=next-roster'),
      expect.objectContaining({ headers: expect.any(Headers) }),
    );
  });

  it('mounts the canonical paginated check-in workspace for authorised staff', async () => {
    const checkInEvent = createCanonicalEventFixture({
      permissions: { ...mockEvent.permissions, check_in: true },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: checkInEvent });
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('tab', { name: 'Check-in' }));

    expect(screen.getByRole('region', { name: 'Paginated check-in workspace' }))
      .toHaveTextContent('checkin-1');
  });

  it('presents and accepts a live waitlist offer without conflicting RSVP controls', async () => {
    const offeredEvent = createCanonicalEventFixture({
      relationship: {
        ...mockEvent.relationship,
        registration: {
          ...mockEvent.relationship.registration,
          state: 'offered',
          waitlist_position: 1,
          can_register: false,
          can_join_waitlist: false,
          can_leave_waitlist: true,
        },
        capacity: {
          ...mockEvent.relationship.capacity,
          remaining: 0,
          is_full: true,
          waitlist_count: 1,
        },
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: offeredEvent });
    });
    mockApi.post.mockResolvedValueOnce({
      success: true,
      data: {
        relationship: {
          registration: { state: 'confirmed' },
          waitlist: { state: 'accepted', position: 1, offer_active: false },
        },
        mutation: {
          changed: true,
          idempotent_replay: false,
          history_entry_id: 901,
          next_offer_created: false,
        },
      },
    });

    const user = userEvent.setup();
    await renderLoadedEvent();

    expect(screen.getByText('A place is available for you')).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: 'RSVP options' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Decline the available place for this event' }))
      .toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accept the available place for this event' }));

    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(
      '/v2/events/1/registration/waitlist/accept',
      {},
      expect.objectContaining({ headers: expect.any(Headers) }),
    ));
    const options = mockApi.post.mock.calls[0]?.[2];
    expect(new Headers(options.headers).get('Idempotency-Key')).toBeTruthy();
    expect(new Headers(options.headers).get('X-Events-Contract')).toBe('2');
    expect(mockToast.success).toHaveBeenCalledWith('Your place at the event is confirmed.');
  });

  it('refreshes the event in place after an RSVP instead of flashing the loading screen (E-104 FN-12)', async () => {
    const confirmedRelationship = {
      ...mockEvent.relationship,
      registration: {
        ...mockEvent.relationship.registration,
        state: 'confirmed' as const,
        can_register: false,
        can_withdraw: true,
      },
    };
    mockApi.post.mockResolvedValueOnce({
      success: true,
      data: {
        contract_version: 2,
        event_id: 1,
        relationship: confirmedRelationship,
        metrics: mockEvent.metrics,
        status: 'going',
        rsvp_counts: { going: 1, interested: 0 },
        waitlist_position: null,
        message: null,
      },
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    // Hold the post-RSVP reload open so the in-between state can be inspected.
    let resolveReload!: (value: { success: boolean; data: typeof mockEvent }) => void;
    const reload = new Promise<{ success: boolean; data: typeof mockEvent }>((resolve) => {
      resolveReload = resolve;
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url === '/v2/events/1') return reload;
      return Promise.resolve({ success: true, data: [] });
    });

    await user.click(screen.getByRole('radio', { name: 'Mark yourself as going' }));
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith(
      '/v2/events/1',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ));

    // The page stays on screen while it refreshes: no loading skeleton.
    expect(screen.getByRole('heading', { level: 1, name: 'Community Garden Day' })).toBeInTheDocument();
    expect(screen.queryByText('Loading event...')).not.toBeInTheDocument();

    await act(async () => {
      resolveReload({ success: true, data: { ...mockEvent, relationship: confirmedRelationship } });
    });
    await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("You're going!"));
    expect(screen.getByRole('heading', { level: 1, name: 'Community Garden Day' })).toBeInTheDocument();
  });

  it('keeps the event on screen and says so when a post-action refresh fails', async () => {
    mockApi.post.mockResolvedValueOnce({
      success: true,
      data: {
        contract_version: 2,
        event_id: 1,
        relationship: mockEvent.relationship,
        metrics: mockEvent.metrics,
        status: 'interested',
        rsvp_counts: { going: 0, interested: 1 },
        waitlist_position: null,
        message: null,
      },
    });
    const user = userEvent.setup();
    await renderLoadedEvent();

    mockApi.get.mockImplementation((url: string) => {
      if (url === '/v2/events/1') return Promise.reject(new Error('network down'));
      return Promise.resolve({ success: true, data: [] });
    });

    await user.click(screen.getByRole('radio', { name: 'Mark yourself as interested' }));

    await waitFor(() => expect(mockToast.error).toHaveBeenCalledWith(
      "Couldn't refresh this event. What you see may be out of date.",
    ));
    expect(screen.getByRole('heading', { level: 1, name: 'Community Garden Day' })).toBeInTheDocument();
    expect(screen.queryByText("We couldn't load this event")).not.toBeInTheDocument();
  });

  it('clears a loaded event after navigation to an event that fails to load', async () => {
    const { router } = await renderLoadedEvent();

    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: false, data: null });
    });

    await act(async () => {
      await router.navigate('/test/events/2');
    });

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "It may have been cancelled or removed, or the link may be wrong.",
    );
    expect(screen.queryByText('Community Garden Day')).not.toBeInTheDocument();
  });

  it('submits a moderated draft through the canonical publication action', async () => {
    const draftEvent = createCanonicalEventFixture({
      schedule: {
        ...mockEvent.schedule,
        state: 'draft',
        publication_state: 'draft',
      },
      permissions: {
        ...mockEvent.permissions,
        publish: false,
        submit_for_review: true,
      },
    });
    const pendingEvent = createCanonicalEventFixture({
      schedule: {
        ...draftEvent.schedule,
        state: 'pending_review',
        publication_state: 'pending_review',
        lifecycle_version: 1,
      },
      permissions: {
        ...draftEvent.permissions,
        submit_for_review: false,
      },
    });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees') || url.startsWith('/v2/polls?')) {
        return Promise.resolve({ success: true, data: [] });
      }
      return Promise.resolve({ success: true, data: draftEvent });
    });
    mockApi.post.mockResolvedValueOnce({ success: true, data: pendingEvent });
    const user = userEvent.setup();
    await renderLoadedEvent();

    await user.click(screen.getByRole('button', {
      name: 'Submit Community Garden Day for review',
    }));

    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(
      '/v2/events/1/submit',
      {},
      expect.objectContaining({ headers: expect.any(Headers) }),
    ));
    expect(mockToast.success).toHaveBeenCalledWith('Event submitted for review.');
    expect(screen.queryByRole('button', {
      name: 'Submit Community Garden Day for review',
    })).not.toBeInTheDocument();
  });
});

describe('attendance reward badge', () => {
  it('shows the earn-credits chip when the event pays a reward', async () => {
    const rewardEvent = createCanonicalEventFixture({ attendance_credit_amount: 1.5 });
    mockApi.get.mockImplementation((url: string) => {
      if (url.includes('/attendees')) return Promise.resolve({ success: true, data: [] });
      if (url.startsWith('/v2/polls?') || url.includes('series_id=')) return Promise.resolve({ success: true, data: [] });
      return Promise.resolve({ success: true, data: rewardEvent });
    });

    renderEventRoute(<EventDetailPage />, { route: '/test/events/1', path: '/:tenantSlug/events/:id' });

    expect(await screen.findByText('Earn 1.5 time credits for attending')).toBeInTheDocument();
  });

  it('shows no reward chip when the event has no reward', async () => {
    installSuccessfulEventResponses();
    await renderLoadedEvent();

    expect(screen.queryByText(/time credits for attending/)).not.toBeInTheDocument();
  });
});
