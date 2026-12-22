// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCanonicalEventFixture, renderEventRoute } from '@/test/events-test-harness';
import { createMockContexts } from '@/test/mock-contexts';

const { mockApi, mockToast, mockLogError, mockAuthUser, mockFeaturesOff } = vi.hoisted(() => ({
  mockApi: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    upload: vi.fn(),
  },
  mockToast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
  mockLogError: vi.fn(),
  // Mutable so a test can flip the server-supplied Event-creation capability.
  mockAuthUser: { current: { id: 1, name: 'Alice' } as { id: number; name: string; can_create_events?: boolean } },
  // Tenant features a test switches off; everything else reports on.
  mockFeaturesOff: new Set<string>(),
}));

vi.mock('@/lib/api', () => ({ api: mockApi }));

vi.mock('@/contexts', () =>
  createMockContexts({
    useTenant: () => ({
      tenant: { id: 2, name: 'Test Tenant', slug: 'test' },
      tenantPath: (path: string) => `/test${path}`,
      hasFeature: vi.fn((feature: string) => !mockFeaturesOff.has(feature)),
      hasModule: vi.fn(() => true),
    }),
    useToast: () => mockToast,
    useAuth: () => ({
      user: mockAuthUser.current,
      isAuthenticated: true,
      login: vi.fn(),
      logout: vi.fn(),
      register: vi.fn(),
      updateUser: vi.fn(),
      refreshUser: vi.fn(),
      status: 'idle' as const,
      error: null,
    }),
  }),
);

vi.mock('@/hooks', () => ({ usePageTitle: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logError: mockLogError }));

vi.mock('@/lib/motion', async () => {
  const { framerMotionMock } = await import('@/test/mocks');
  return framerMotionMock;
});

vi.mock('@/components/navigation', () => ({
  Breadcrumbs: ({ items }: { items: Array<{ label: string }> }) => (
    <nav aria-label="Breadcrumb">
      {items.map((item) => <span key={item.label}>{item.label}</span>)}
    </nav>
  ),
}));

vi.mock('@/components/feedback', () => ({
  LoadingScreen: ({ message }: { message: string }) => (
    <div role="status" aria-label={message} aria-busy="true" />
  ),
}));

vi.mock('@/components/ui/DatePicker', async () => {
  const { parseDate } = await import('@internationalized/date');
  return {
    DatePicker: ({ label, value, onChange, isInvalid, errorMessage, minValue, maxValue }: {
      label: string;
      value?: { toString(): string } | null;
      onChange?: (value: ReturnType<typeof parseDate>) => void;
      isInvalid?: boolean;
      errorMessage?: React.ReactNode;
      minValue?: { toString(): string } | null;
      maxValue?: { toString(): string } | null;
    }) => (
      <label>
        {label}
        <input
          aria-label={label}
          data-min={minValue?.toString()}
          data-max={maxValue?.toString()}
          aria-invalid={isInvalid || undefined}
          value={value?.toString() ?? ''}
          onChange={(event) => event.target.value && onChange?.(parseDate(event.target.value))}
        />
        {isInvalid && errorMessage ? <span>{errorMessage}</span> : null}
      </label>
    ),
  };
});

vi.mock('@/components/ui/TimeInput', async () => {
  const { parseTime } = await import('@internationalized/date');
  return {
    TimeInput: ({ label, value, onChange, isInvalid, errorMessage }: {
      label: string;
      value?: { toString(): string } | null;
      onChange?: (value: ReturnType<typeof parseTime>) => void;
      isInvalid?: boolean;
      errorMessage?: React.ReactNode;
    }) => (
      <label>
        {label}
        <input
          aria-label={label}
          aria-invalid={isInvalid || undefined}
          value={value?.toString() ?? ''}
          onChange={(event) => event.target.value && onChange?.(parseTime(event.target.value))}
        />
        {isInvalid && errorMessage ? <span>{errorMessage}</span> : null}
      </label>
    ),
  };
});

vi.mock('@/components/ui/Select', () => ({
  Select: ({ label, 'aria-label': ariaLabel, selectedKeys, onChange, onSelectionChange, children }: {
    label?: React.ReactNode;
    'aria-label'?: string;
    selectedKeys?: Iterable<string>;
    onChange?: (event: { target: { value: string }; currentTarget: { value: string } }) => void;
    onSelectionChange?: (keys: Set<string>) => void;
    children?: React.ReactNode;
  }) => (
    <label>
      {label}
      <select
        aria-label={ariaLabel ?? (typeof label === 'string' ? label : undefined)}
        value={Array.from(selectedKeys ?? [])[0] ?? ''}
        onChange={(event) => {
          onChange?.({ target: { value: event.target.value }, currentTarget: { value: event.target.value } });
          onSelectionChange?.(new Set([event.target.value]));
        }}
      >
        {children}
      </select>
    </label>
  ),
  SelectItem: ({ id, children }: { id?: string; children?: React.ReactNode }) => <option value={id}>{children}</option>,
}));

vi.mock('@/components/location/PlaceAutocompleteInput', () => ({
  PlaceAutocompleteInput: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <label>
      {label}
      <input
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  ),
}));

import { CreateEventPage } from './CreateEventPage';

async function renderCreateEventPage() {
  renderEventRoute(<CreateEventPage />, {
    route: '/test/events/create',
    path: '/:tenantSlug/events/create',
  });

  await screen.findByRole('heading', { level: 1, name: "Create new event" });
  await waitFor(() => {
    expect(mockApi.get).toHaveBeenCalledWith('/v2/polls?mine=1&status=all&per_page=100');
  });
}

describe('CreateEventPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthUser.current = { id: 1, name: 'Alice' };
    mockFeaturesOff.clear();
    mockApi.get.mockImplementation((endpoint: string) => Promise.resolve({
      success: true,
      data: endpoint === '/v2/events/recurrence-capabilities'
        ? {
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
          }
        : [],
    }));
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    });
  });

  /**
   * A community can restrict Event creation to brokers/admins. The server refuses
   * the POST regardless; this stops the page presenting a long form that cannot
   * be submitted, which is what used to happen.
   */
  it('refuses the create form when the community restricts Event creation', async () => {
    mockAuthUser.current = { id: 1, name: 'Alice', can_create_events: false };
    await renderEventRoute(<CreateEventPage />);

    expect(await screen.findByText(/only staff can create events here/i)).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: /title/i })).not.toBeInTheDocument();
  });

  /**
   * 🔴 The restriction is on CREATING. Editing an existing Event is governed by
   * the Event policy (organiser / delegated staff / admin), so an organiser whose
   * community later restricted creation must still be able to edit what they own.
   */
  it('still allows editing an existing Event when creation is restricted', async () => {
    mockAuthUser.current = { id: 1, name: 'Alice', can_create_events: false };
    // A real event payload, so this asserts the edit FORM renders rather than
    // passing vacuously against the "unable to load" screen.
    const existing = createCanonicalEventFixture({ id: 5, title: 'Existing Event' });
    mockApi.get.mockImplementation((endpoint: string) => Promise.resolve(
      endpoint.startsWith('/v2/events/5')
        ? { success: true, data: existing }
        : { success: true, data: [] },
    ));

    await renderEventRoute(<CreateEventPage />, { route: '/test/events/edit/5', path: '/test/events/edit/:id' });

    expect(await screen.findByDisplayValue('Existing Event')).toBeInTheDocument();
    expect(screen.queryByText(/only staff can create events here/i)).not.toBeInTheDocument();
  });

  // AWID accessibility report, Oct 2026: an event's cover photo can be described.
  it('shows the cover photo description for editing', async () => {
    const existing = createCanonicalEventFixture({ id: 5, title: 'Repair cafe' });
    const withCover = {
      ...existing,
      primary_image: { url: '/uploads/events/cafe.jpg', alt_text: 'Volunteers fixing a bicycle', description: 'Volunteers fixing a bicycle' },
    };
    mockApi.get.mockImplementation((endpoint: string) => Promise.resolve(
      endpoint.startsWith('/v2/events/5')
        ? { success: true, data: withCover }
        : { success: true, data: [] },
    ));

    await renderEventRoute(<CreateEventPage />, { route: '/test/events/edit/5', path: '/test/events/edit/:id' });

    expect(await screen.findByDisplayValue('Volunteers fixing a bicycle')).toBeInTheDocument();
    expect(screen.getByLabelText('Describe this photo (optional)')).toBeInTheDocument();
  });

  // The preview used a fixed seed, so an event with no kind showed a
  // different colour from its card on the events page (audit, 12 Nov 2026).
  it('colours the preview date tile by the event being edited, as its card on the events page', async () => {
    const { colourForSeed, paletteFor } = await import('@/lib/categoryColours');
    const { coverSeed } = await import('@/lib/coverSeeds');
    const palette = paletteFor(null);
    expect(colourForSeed(coverSeed.event(5), palette)).not.toBe(colourForSeed('event-preview', palette));
    const existing = { ...createCanonicalEventFixture({ id: 5, title: 'Existing Event' }), category: null };
    mockApi.get.mockImplementation((endpoint: string) => Promise.resolve(
      endpoint.startsWith('/v2/events/5')
        ? { success: true, data: existing }
        : { success: true, data: [] },
    ));

    await renderEventRoute(<CreateEventPage />, { route: '/test/events/edit/5', path: '/test/events/edit/:id' });

    expect(await screen.findByDisplayValue('Existing Event')).toBeInTheDocument();
    expect(screen.getByTestId('event-preview-date-tile')).toHaveAttribute('data-colour', colourForSeed(coverSeed.event(5), palette));
  });

  // The real card names the event's time zone after its time; the preview
  // showed the bare time (audit, 12 Nov 2026).
  it("names the event's chosen time zone after the time in the preview, as its card does", async () => {
    const { formatDateTime } = await import('@/lib/helpers');
    const fixture = createCanonicalEventFixture({ id: 5, title: 'Existing Event' });
    const existing = {
      ...fixture,
      schedule: { ...fixture.schedule, start_at: '2030-06-01T14:00:00Z', end_at: '2030-06-01T16:00:00Z', timezone: 'America/New_York' },
    };
    mockApi.get.mockImplementation((endpoint: string) => Promise.resolve(
      endpoint.startsWith('/v2/events/5')
        ? { success: true, data: existing }
        : { success: true, data: [] },
    ));

    await renderEventRoute(<CreateEventPage />, { route: '/test/events/edit/5', path: '/test/events/edit/:id' });

    expect(await screen.findByDisplayValue('Existing Event')).toBeInTheDocument();
    const asTheCardFormatsIt = formatDateTime('2030-06-01T14:00:00Z', {
      hour: '2-digit', minute: '2-digit', timeZone: 'America/New_York', timeZoneName: 'short',
    });
    expect(screen.getByTestId('event-preview-time')).toHaveTextContent(asTheCardFormatsIt);
  });

  it('bounds the start date from today to five years ahead (E-104 FN-10)', async () => {
    await renderCreateEventPage();

    const { today, getLocalTimeZone } = await import('@internationalized/date');
    const now = today(getLocalTimeZone());
    const start = screen.getByRole('textbox', { name: "Start date" });
    expect(start).toHaveAttribute('data-min', now.toString());
    expect(start).toHaveAttribute('data-max', now.add({ years: 5 }).toString());
  });

  it('does not refuse the existing past start date when editing a past Event', async () => {
    const past = createCanonicalEventFixture({
      id: 5,
      title: "Past event",
      schedule: {
        ...createCanonicalEventFixture().schedule,
        start_at: '2020-03-04T10:00:00Z',
        end_at: '2020-03-04T12:00:00Z',
        timezone: 'UTC',
      },
    });
    mockApi.get.mockImplementation((endpoint: string) => Promise.resolve(
      endpoint.startsWith('/v2/events/5')
        ? { success: true, data: past }
        : { success: true, data: [] },
    ));

    await renderEventRoute(<CreateEventPage />, { route: '/test/events/edit/5', path: '/test/events/edit/:id' });

    expect(await screen.findByDisplayValue("Past event")).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: "Start date" })).toHaveAttribute('data-min', '2020-03-04');
  });

  it('renders the create-event heading', async () => {
    await renderCreateEventPage();

    expect(screen.getByRole('heading', { level: 1, name: "Create new event" })).toBeInTheDocument();
  });

  it('renders an accessible title input', async () => {
    await renderCreateEventPage();

    expect(screen.getByRole('textbox', { name: "Event title" })).toBeInTheDocument();
  });

  it('renders a tenant-aware Cancel link', async () => {
    await renderCreateEventPage();

    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/test/events');
  });

  it('renders an accessible description textarea', async () => {
    await renderCreateEventPage();

    expect(screen.getByRole('textbox', { name: 'Description' })).toBeInTheDocument();
  });

  it('renders an accessible start-date control', async () => {
    await renderCreateEventPage();

    expect(screen.getByRole('textbox', { name: "Start date" })).toBeInTheDocument();
  });

  it('exposes the canonical timezone and all-day schedule controls', async () => {
    await renderCreateEventPage();

    expect(screen.getByRole('textbox', { name: 'Event time zone' })).toHaveValue(
      Intl.DateTimeFormat().resolvedOptions().timeZone,
    );
    const allDay = screen.getByRole('switch', { name: 'All-day event' });
    expect(allDay).not.toBeChecked();
    expect(screen.getByRole('textbox', { name: "Start time" })).toBeInTheDocument();

    fireEvent.click(allDay);

    expect(allDay).toBeChecked();
    expect(screen.queryByRole('textbox', { name: "Start time" })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Final event day' })).toBeInTheDocument();
  });

  it('renders the max-attendees number input', async () => {
    await renderCreateEventPage();

    expect(screen.getByRole('spinbutton', { name: 'Max Attendees (optional)' })).toBeInTheDocument();
  });

  it('shows concrete validation errors and blocks the mutation for an empty form', async () => {
    await renderCreateEventPage();

    const titleInput = screen.getByRole('textbox', { name: "Event title" });
    const form = titleInput.closest('form');
    expect(form).not.toBeNull();
    fireEvent.submit(form!);

    expect(await screen.findByText("Give your event a title")).toBeInTheDocument();
    expect(screen.getByText("Tell people what the event is about")).toBeInTheDocument();
    expect(screen.getByText("Choose a start date")).toBeInTheDocument();
    expect(screen.getByText("Choose a start time")).toBeInTheDocument();
    expect(mockToast.error).toHaveBeenCalledWith(
      'Please fix the highlighted fields before saving',
    );
    expect(mockApi.post).not.toHaveBeenCalled();
  });

  it('submits yearly never-ending recurrence as structured fields only', async () => {
    const eventFixture = await import('../../../../contracts/events/v2/event-detail.json');
    mockApi.post.mockResolvedValue({
      success: true,
      data: { template: eventFixture.default, occurrences_created: 0 },
    });
    await renderCreateEventPage();

    fireEvent.change(screen.getByRole('textbox', { name: "Event title" }), { target: { value: 'Yearly community assembly' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), { target: { value: 'A detailed annual gathering for the whole community.' } });
    fireEvent.change(screen.getByRole('textbox', { name: "Start date" }), { target: { value: '2099-05-01' } });
    fireEvent.change(screen.getByRole('textbox', { name: "Start time" }), { target: { value: '10:00' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Toggle recurring event' }));
    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith(
      '/v2/events/recurrence-capabilities',
      expect.any(Object),
    ));
    expect(mockLogError).not.toHaveBeenCalled();
    await screen.findByRole('option', { name: 'Never (rolling schedule)' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Recurrence frequency' }), { target: { value: 'yearly' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'How the series ends' }), { target: { value: 'never' } });
    fireEvent.click(screen.getByRole('button', { name: "Create event" }));

    await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith(
      '/v2/events/recurring',
      expect.objectContaining({
        recurrence_frequency: 'yearly',
        recurrence_interval: 1,
        recurrence_ends_type: 'never',
      }),
      expect.any(Object),
    ));
    const recurringPayload = mockApi.post.mock.calls.find(([path]) => path === '/v2/events/recurring')?.[1];
    expect(recurringPayload).not.toHaveProperty('recurrence_rule');
    expect(recurringPayload).not.toHaveProperty('recurrence_rrule');
    expect(recurringPayload).not.toHaveProperty('recurrence_days');
  });

  it('summarises the repeat pattern in words, never as a raw RRULE (E-104 FN-11)', async () => {
    await renderCreateEventPage();

    fireEvent.click(screen.getByRole('switch', { name: 'Toggle recurring event' }));
    await screen.findByRole('option', { name: 'Never (rolling schedule)' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mon' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Thu' }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Number of occurrences' }), { target: { value: '3' } });

    const summary = screen.getByTestId('recurrence-summary');
    const days = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' });
    const monday = days.format(new Date(Date.UTC(2024, 0, 1)));
    const thursday = days.format(new Date(Date.UTC(2024, 0, 4)));
    expect(summary).toHaveTextContent(`Every week on ${monday} and ${thursday}, 3 times`);
    expect(summary.textContent).not.toMatch(/RRULE|FREQ=|COUNT=/);

    fireEvent.change(screen.getByRole('combobox', { name: 'How the series ends' }), { target: { value: 'never' } });
    expect(screen.getByTestId('recurrence-summary')).toHaveTextContent('with no end date');
  });

  it('asks for recurrence capabilities through the shared, cached request (E-104 FN-12)', async () => {
    await renderCreateEventPage();

    const capabilityCalls = mockApi.get.mock.calls.filter(([endpoint]) => endpoint === '/v2/events/recurrence-capabilities');
    expect(capabilityCalls).toHaveLength(1);
    // No abort signal: the API client only shares an in-flight request (and
    // its cached answer) between callers that cannot cancel it.
    const capabilityOptions = capabilityCalls[0]?.[1];
    expect(capabilityOptions).not.toHaveProperty('signal');
    expect(capabilityOptions).toEqual(expect.objectContaining({ cacheTtlMs: expect.any(Number) }));
  });

  it('does not offer a repeating event when the community has switched recurring events off', async () => {
    // E-102: the server offers no frequency when the tenant setting is off;
    // the page used to offer the toggle anyway and the save was refused (403).
    mockApi.get.mockImplementation((endpoint: string) => Promise.resolve({
      success: true,
      data: endpoint === '/v2/events/recurrence-capabilities'
        ? {
            contract_version: 1,
            engine: 'v2',
            structured_input: true,
            supported_frequencies: [],
            max_occurrences: 366,
            supported_end_types: [],
            supports_rolling_never: false,
            supports_effective_revisions: true,
            supports_definition_blueprints: false,
            schema_ready: true,
            rollout_state: 'v2_finite',
          }
        : [],
    }));
    await renderCreateEventPage();

    await waitFor(() => expect(mockApi.get).toHaveBeenCalledWith(
      '/v2/events/recurrence-capabilities',
      expect.any(Object),
    ));
    await waitFor(() => {
      expect(screen.queryByRole('switch', { name: 'Toggle recurring event' })).not.toBeInTheDocument();
    });
    expect(mockLogError).not.toHaveBeenCalled();
  });

  it('renders the legacy runtime maximum in both the input and translated helper copy', async () => {
    mockApi.get.mockImplementation((endpoint: string) => Promise.resolve({
      success: endpoint !== '/v2/events/recurrence-capabilities',
      data: endpoint === '/v2/events/recurrence-capabilities' ? undefined : [],
    }));
    await renderCreateEventPage();

    fireEvent.click(screen.getByRole('switch', { name: 'Toggle recurring event' }));

    expect(screen.getByRole('spinbutton', { name: 'Number of occurrences' })).toHaveAttribute('max', '52');
    expect(screen.getByText('Between 2 and 52 occurrences')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Never (rolling schedule)' })).not.toBeInTheDocument();
  });

  describe('public listing choice', () => {
    async function fillAndSubmitSingleEvent() {
      mockApi.post.mockResolvedValue({ success: true, data: { id: 77 } });
      fireEvent.change(screen.getByRole('textbox', { name: "Event title" }), { target: { value: 'Seed swap' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Description' }), { target: { value: 'Bring seeds, take seeds.' } });
      fireEvent.change(screen.getByRole('textbox', { name: "Start date" }), { target: { value: '2099-05-01' } });
      fireEvent.change(screen.getByRole('textbox', { name: "Start time" }), { target: { value: '10:00' } });
      fireEvent.click(screen.getByRole('button', { name: "Create event" }));
      await waitFor(() => expect(mockApi.post).toHaveBeenCalledWith('/v2/events', expect.any(Object), expect.any(Object)));
      return mockApi.post.mock.calls.find(([path]) => path === '/v2/events')?.[1] as Record<string, unknown>;
    }

    it('is not offered, and not sent, when the community has public events off', async () => {
      mockFeaturesOff.add('public_events');
      await renderCreateEventPage();

      expect(screen.queryByRole('switch', { name: 'List as a public event' })).not.toBeInTheDocument();
      const payload = await fillAndSubmitSingleEvent();
      expect(payload).not.toHaveProperty('is_public_listing');
    });

    it("is offered switched off, and sends the organiser's choice", async () => {
      await renderCreateEventPage();

      const toggle = screen.getByRole('switch', { name: 'List as a public event' });
      expect(toggle).not.toBeChecked();
      fireEvent.click(toggle);
      expect(toggle).toBeChecked();

      const payload = await fillAndSubmitSingleEvent();
      expect(payload).toEqual(expect.objectContaining({ is_public_listing: true }));
    });

    it('shows the saved choice when editing an event', async () => {
      const existing = createCanonicalEventFixture({ id: 5, title: 'Listed Event', is_public_listing: true });
      mockApi.get.mockImplementation((endpoint: string) => Promise.resolve(
        endpoint.startsWith('/v2/events/5')
          ? { success: true, data: existing }
          : { success: true, data: [] },
      ));

      await renderEventRoute(<CreateEventPage />, { route: '/test/events/edit/5', path: '/test/events/edit/:id' });

      expect(await screen.findByDisplayValue('Listed Event')).toBeInTheDocument();
      expect(screen.getByRole('switch', { name: 'List as a public event' })).toBeChecked();
    });
  });

  describe('attached polls', () => {
    const existing = createCanonicalEventFixture({ id: 5, title: 'Polled Event' });

    async function edit(polls: (endpoint: string) => unknown) {
      mockApi.get.mockImplementation((endpoint: string) => Promise.resolve(
        endpoint.startsWith('/v2/polls') ? polls(endpoint)
          : { success: true, data: endpoint.startsWith('/v2/events/5') ? existing : [] },
      ));
      mockApi.put.mockResolvedValue({ success: true, data: existing });
      await renderEventRoute(<CreateEventPage />, { route: '/test/events/edit/5', path: '/test/events/edit/:id' });
      await screen.findByDisplayValue('Polled Event');
    }
    async function save() {
      fireEvent.click(screen.getByRole('button', { name: 'Update event' }));
      await waitFor(() => expect(mockApi.put).toHaveBeenCalled());
      return mockApi.put.mock.calls[0]?.[1] as Record<string, unknown>;
    }
    const twoPolls = (endpoint: string) => ({
      success: true,
      data: endpoint.includes('event_id=5')
        ? [{ id: 9, question: 'Old linked poll?', event_id: 5 }]
        : [{ id: 30, question: 'Newest poll?', event_id: null }],
    });

    it('ticks a linked poll that is too old for the first page, and leaves the links alone on save', async () => {
      await edit(twoPolls);

      expect(await screen.findByRole('combobox', { name: 'Attach Polls (optional)' })).toHaveValue('9');
      expect(mockApi.get).toHaveBeenCalledWith('/v2/polls?mine=1&status=all&per_page=100&event_id=5');
      expect(await save()).not.toHaveProperty('poll_ids');
    });

    it('sends the choice when it changes', async () => {
      await edit(twoPolls);
      fireEvent.change(await screen.findByRole('combobox', { name: 'Attach Polls (optional)' }), { target: { value: '30' } });

      expect(await save()).toMatchObject({ poll_ids: [30] });
    });

    it('never unlinks polls because they could not be loaded', async () => {
      await edit(() => ({ success: false, error: 'Server error' }));

      expect(await save()).not.toHaveProperty('poll_ids');
    });
  });
});
