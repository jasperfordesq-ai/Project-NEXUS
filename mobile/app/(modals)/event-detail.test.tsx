// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { StrictMode } from 'react';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import { Share } from 'react-native';

let mockId: string | string[] | undefined = '7';
let mockUser: { id: number } | null = { id: 1 };
const mockPush = jest.fn();
const mockShow = jest.fn();
const mockConfirm = jest.fn();
let mockFocus: (() => void)[] = [];

jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn() },
  useFocusEffect: (effect: () => void) => { mockFocus.push(effect); require('react').useEffect(effect, [effect]); },
  useLocalSearchParams: () => ({ id: mockId }),
}));
jest.mock('@/components/ui/AppTopBar', () => {
  const { Pressable } = require('react-native');
  return ({ rightAction }: { rightAction?: { accessibilityLabel: string; onPress: () => void } }) => (rightAction
    ? <Pressable accessibilityLabel={rightAction.accessibilityLabel} onPress={rightAction.onPress} /> : null);
});
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/components/ui/LoadingSpinner', () => {
  const { View } = require('react-native');
  return () => <View testID="loading" />;
});
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006FEE', useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }) }));
jest.mock('@/lib/theme/useItemColours', () => ({
  useCategoryListColours: () => () => undefined,
  useColourScheme: () => 'light',
  useItemPalette: () => jest.requireActual('@/lib/theme/itemColours').paletteFor(null),
}));
// Each has a test of its own; here it only matters whether the page shows it.
jest.mock('@/components/ContentTranslation', () => () => null);
jest.mock('@/components/comments/CommentSheet', () => () => null);
jest.mock('@/components/events/EventAgenda', () => mockPart('part-agenda'));
jest.mock('@/components/events/EventPeople', () => mockPart('part-people'));
jest.mock('@/components/events/EventPolls', () => mockPart('part-polls'));
jest.mock('@/components/events/EventRegistrationPanel', () => mockPart('part-registration'));
jest.mock('@/components/events/EventSafetyCard', () => mockPart('part-safety'));
jest.mock('@/components/events/EventYourPlace', () => mockPart('part-your-place'));
function mockPart(testID: string) {
  const { View } = require('react-native');
  return () => <View testID={testID} />;
}
jest.mock('@/lib/api/comments', () => ({ getComments: jest.fn().mockResolvedValue({ data: { comments: [], count: 0 } }) }));
jest.mock('@/lib/api/events', () => ({
  getEvent: jest.fn(), rsvpEvent: jest.fn(), removeRsvp: jest.fn(), joinEventWaitlist: jest.fn(), leaveEventWaitlist: jest.fn(),
  acceptEventWaitlistOffer: jest.fn(), publishEvent: jest.fn(), submitEventForReview: jest.fn(), getEventSeries: jest.fn(), getEventCalendarLinks: jest.fn(),
}));

import EventDetailScreen from './event-detail';
import { ApiResponseError } from '@/lib/api/client';
import * as api from '@/lib/api/events';
import { eventsVersion, onEventAnnounced } from '@/lib/events/eventChanges';

const shared = require('../../../contracts/events/v2/event-detail.json') as api.CanonicalEvent;
const NOTHING = Object.fromEntries(Object.keys(shared.permissions).map((key) => [key, false])) as unknown as api.CanonicalEvent['permissions'];
const noStanding = {
  ...shared.relationship,
  registration: { ...shared.relationship.registration, state: 'none', waitlist_position: null, can_register: true, can_withdraw: false, can_join_waitlist: false, can_leave_waitlist: false },
  engagement: { ...shared.relationship.engagement, state: 'none', can_change: true },
  capacity: { ...shared.relationship.capacity, limit: 10, remaining: 3, is_full: false },
} as unknown as api.EventRelationship;
const holding = (state: string, over: object = {}) => ({ ...noStanding, registration: { ...noStanding.registration, state, can_register: false, ...over } }) as unknown as api.EventRelationship;
const event = {
  ...shared,
  id: 7,
  title: 'Seed swap',
  description: '<p>Bring spare seeds.</p>',
  primary_image: null,
  schedule: { ...shared.schedule, publication_state: 'published', operational_state: 'scheduled', state: 'upcoming', cancellation_reason: null, start_at: '2099-06-15T14:00:00Z', end_at: '2099-06-15T17:00:00Z', timezone: 'UTC', all_day: false },
  metrics: { confirmed_count: 4, interested_count: 0, waitlist_count: 0 },
  series: { named: null, recurrence: null },
  relationship: noStanding,
  permissions: NOTHING,
} as unknown as api.CanonicalEvent;
const schedule = (over: object) => ({ schedule: { ...event.schedule, ...over } });
const serve = (over: object = {}) => jest.mocked(api.getEvent).mockResolvedValue({ data: { ...event, ...over } } as never);
const metrics = event.metrics;
const lost = () => new ApiResponseError(0, 'Network request failed');

async function open(over: object = {}) {
  serve(over);
  const screen = render(<EventDetailScreen />);
  await screen.findByText('Seed swap');
  await act(async () => {});
  return screen;
}
/** Say yes in the question the page has just asked. */
const agree = () => act(async () => { await mockConfirm.mock.calls.at(-1)?.[0].onConfirm(); });

beforeEach(() => {
  jest.clearAllMocks();
  mockId = '7';
  mockUser = { id: 1 };
  mockFocus = [];
});

describe('EventDetailScreen: opening an event', () => {
  it.each([[['7']], ['7.5'], ['9007199254740993'], [undefined], ['']])('asks the server nothing for the link %j', (id) => {
    mockId = id;
    const screen = render(<EventDetailScreen />);
    expect(screen.getByText('This event link is not valid.')).toBeTruthy();
    expect(api.getEvent).not.toHaveBeenCalled();
  });

  it('says plainly when the event is not for this member, with no Retry that could never work', async () => {
    jest.mocked(api.getEvent).mockRejectedValue(new ApiResponseError(404, 'Not found'));
    const screen = render(<EventDetailScreen />);
    expect(await screen.findByTestId('event-detail-refused')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
  });

  it('offers Retry when it could not be loaded', async () => {
    jest.mocked(api.getEvent).mockRejectedValue(new ApiResponseError(400, 'The server is busy.'));
    const screen = render(<EventDetailScreen />);
    expect(await screen.findByTestId('event-detail-error')).toBeTruthy();
    serve();
    fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('Seed swap')).toBeTruthy();
  });

  it('tells the list behind it what it read, and reads again on return', async () => {
    const heard = jest.fn();
    const stop = onEventAnnounced(heard);
    await open();
    expect(heard).toHaveBeenCalledWith(expect.objectContaining({ id: 7, title: 'Seed swap' }));
    expect(api.getEvent).toHaveBeenCalledTimes(1);
    act(() => { new Set(mockFocus).forEach((effect) => effect()); });
    await waitFor(() => expect(api.getEvent).toHaveBeenCalledTimes(2));
    stop();
  });

  it('shares the address with the community in it', async () => {
    const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction' } as never);
    const screen = await open();
    fireEvent.press(screen.getByLabelText('Share event'));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect((share.mock.calls[0][0] as { message: string }).message).toContain('/hour-timebank/events/7');
    share.mockRestore();
  });

  it('describes the cover when the organiser did, and otherwise leaves it silent', async () => {
    const described = await open({ primary_image: { url: '/uploads/a.jpg', alt_text: 'Seed swap', description: 'A table of seeds' } });
    expect(described.getByTestId('event-detail-cover', { includeHiddenElements: true }).props.accessibilityLabel).toBe('A table of seeds');
    const silent = await open({ primary_image: { url: '/uploads/a.jpg', alt_text: 'Seed swap', description: null } });
    expect(silent.getByTestId('event-detail-cover', { includeHiddenElements: true }).props.accessibilityLabel).toBeUndefined();
  });
});

describe('EventDetailScreen: what a member is told first', () => {
  it.each([
    ['cancelled', { operational_state: 'cancelled', state: 'cancelled', cancellation_reason: 'The hall is flooded' }],
    ['postponed', { operational_state: 'postponed', state: 'postponed', cancellation_reason: 'New date soon' }],
  ])('says that it is %s, and why', async (_state, over) => {
    const screen = await open(schedule(over));
    expect(screen.getByTestId('event-notice')).toBeTruthy();
    expect(screen.getByText(over.cancellation_reason)).toBeTruthy();
  });

  it('counts no places and gives no directions to an event that is off', async () => {
    const screen = await open({ ...schedule({ operational_state: 'cancelled', state: 'cancelled' }), relationship: { ...noStanding, registration: { ...noStanding.registration, can_register: false }, engagement: { ...noStanding.engagement, can_change: false } } });
    expect(screen.queryByTestId('event-places')).toBeNull();
    expect(screen.queryByTestId('event-directions')).toBeNull();
    expect(screen.queryByTestId('event-rsvp-footer')).toBeNull();
  });

  it('shows how many are going and how many places are left', async () => {
    expect((await open()).getByTestId('event-places').props.children).toBe('4 going · 3 places left');
  });

  it('keeps the member parts from a visitor', async () => {
    mockUser = null;
    const screen = await open();
    for (const part of ['registration', 'safety', 'your-place', 'agenda', 'people']) expect(screen.queryByTestId(`part-${part}`)).toBeNull();
    expect(screen.queryByTestId('event-comments')).toBeNull();
  });

  it('gives the check-in code only to somebody who has a place', async () => {
    expect((await open()).queryByTestId('part-your-place')).toBeNull();
    expect((await open({ relationship: holding('pending') })).queryByTestId('part-your-place')).toBeNull();
    expect((await open({ relationship: holding('confirmed') })).getByTestId('part-your-place')).toBeTruthy();
  });

  it('offers the dates of a series instead of a sign-up that cannot work', async () => {
    const screen = await open({ series: { named: null, recurrence: { is_template: true, frequency: 'weekly', occurrence_count: 1, occurrences: [{ id: 71, start_at: '2099-07-01T10:00:00Z', end_at: null, status: 'scheduled' }] } } });
    expect(screen.queryByTestId('event-rsvp-footer')).toBeNull();
    expect(screen.queryByTestId('event-places')).toBeNull();
    fireEvent.press(screen.getByTestId('event-date-71'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/event-detail', params: { id: '71' } });
  });
});

describe('EventDetailScreen: answering', () => {
  it.each([false, true])('says yes, shows it at once and reads the event again (StrictMode=%s)', async (strict) => {
    serve();
    jest.mocked(api.rsvpEvent).mockResolvedValue({ data: { relationship: holding('confirmed', { can_withdraw: true }), metrics: { ...metrics, confirmed_count: 5 } } } as never);
    const screen = render(strict ? <StrictMode><EventDetailScreen /></StrictMode> : <EventDetailScreen />);
    const going = await screen.findByTestId('event-going-action');
    const before = jest.mocked(api.getEvent).mock.calls.length;
    serve({ relationship: holding('confirmed', { can_withdraw: true }), metrics: { ...metrics, confirmed_count: 5 } });
    fireEvent.press(going);
    expect(await screen.findByTestId('event-give-up')).toBeTruthy();
    expect(screen.getByTestId('event-places').props.children).toContain('5 going');
    expect(api.rsvpEvent).toHaveBeenCalledWith(7, 'going', expect.any(String));
    await waitFor(() => expect(jest.mocked(api.getEvent).mock.calls.length).toBeGreaterThan(before));
  });

  it('sends one answer for two quick presses', async () => {
    jest.mocked(api.rsvpEvent).mockReturnValue(new Promise(() => undefined) as never);
    const screen = await open();
    const going = screen.getByTestId('event-going-action');
    act(() => { fireEvent.press(going); fireEvent.press(going); });
    expect(api.rsvpEvent).toHaveBeenCalledTimes(1);
  });

  it('does not say yes for a request that still needs the organiser', async () => {
    jest.mocked(api.rsvpEvent).mockResolvedValue({ data: { relationship: holding('pending', { can_withdraw: true }), metrics } } as never);
    const screen = await open();
    fireEvent.press(screen.getByTestId('event-going-action'));
    expect(await screen.findByTestId('event-cancel-request')).toBeTruthy();
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success', description: expect.any(String) }));
    expect(mockShow).not.toHaveBeenCalledWith(expect.objectContaining({ title: "You're going" }));
  });

  it('believes a yes whose reply was lost only when the event says so', async () => {
    jest.mocked(api.rsvpEvent).mockRejectedValue(lost());
    const screen = await open();
    fireEvent.press(screen.getByTestId('event-going-action'));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' })));
    await act(async () => {});
    const firstKey = jest.mocked(api.rsvpEvent).mock.calls[0][2];

    mockShow.mockClear();
    serve({ relationship: holding('confirmed', { can_withdraw: true }) });
    fireEvent.press(screen.getByTestId('event-going-action'));
    await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' })));
    // The same request again, so that the server cannot count it twice.
    expect(jest.mocked(api.rsvpEvent).mock.calls[1][2]).toBe(firstKey);
  });

  it.each([
    ['confirmed', 'event-give-up'],
    ['pending', 'event-cancel-request'],
  ])('asks before a %s place is given up, and never offers Interested beside it', async (state, button) => {
    const screen = await open({ relationship: holding(state, { can_withdraw: true }) });
    expect(screen.queryByTestId('event-interested-action')).toBeNull();
    fireEvent.press(screen.getByTestId(button));
    expect(api.removeRsvp).not.toHaveBeenCalled();
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
    await agree();
    expect(api.removeRsvp).toHaveBeenCalledWith(7);
  });

  it('turns Interested on and off without a question', async () => {
    jest.mocked(api.rsvpEvent).mockResolvedValue({ data: { relationship: { ...noStanding, engagement: { ...noStanding.engagement, state: 'interested' } }, metrics } } as never);
    const screen = await open();
    serve({ relationship: { ...noStanding, engagement: { ...noStanding.engagement, state: 'interested' } } });
    fireEvent.press(screen.getByTestId('event-interested-action'));
    await waitFor(() => expect(screen.getByTestId('event-standing-interested')).toBeTruthy());
    await act(async () => {});
    fireEvent.press(screen.getByTestId('event-interested-action'));
    await waitFor(() => expect(api.removeRsvp).toHaveBeenCalledWith(7));
    expect(mockConfirm).not.toHaveBeenCalled();
  });

  it('joins the waiting list of a full event, says the place in it, and asks before leaving', async () => {
    const full = { ...noStanding, registration: { ...noStanding.registration, can_register: false, can_join_waitlist: true }, capacity: { ...noStanding.capacity, remaining: 0, is_full: true } };
    const waiting = holding('waitlisted', { waitlist_position: 2, can_leave_waitlist: true });
    jest.mocked(api.joinEventWaitlist).mockResolvedValue({ data: { relationship: waiting, metrics } } as never);
    const screen = await open({ relationship: full });
    expect(screen.getByTestId('event-places').props.children).toContain('Full');
    serve({ relationship: waiting });
    fireEvent.press(screen.getByTestId('event-join-waitlist'));
    fireEvent.press(await screen.findByTestId('event-leave-waitlist'));
    expect(within(screen.getByTestId('event-rsvp-footer')).getByText(/2/)).toBeTruthy();
    expect(api.leaveEventWaitlist).not.toHaveBeenCalled();
    await agree();
    expect(api.leaveEventWaitlist).toHaveBeenCalledWith(7);
  });

  it('takes or declines a place that came free', async () => {
    jest.mocked(api.acceptEventWaitlistOffer).mockResolvedValue(undefined as never);
    const screen = await open({ relationship: holding('offered', { can_leave_waitlist: true }) });
    fireEvent.press(screen.getByTestId('event-decline-offer'));
    await agree();
    expect(api.leaveEventWaitlist).toHaveBeenCalledWith(7);
    serve({ relationship: holding('confirmed', { can_withdraw: true }) });
    await act(async () => { fireEvent.press(screen.getByTestId('event-accept-offer')); });
    expect(api.acceptEventWaitlistOffer).toHaveBeenCalledWith(7, expect.any(String));
    expect(await screen.findByTestId('event-give-up')).toBeTruthy();
  });
});

describe('EventDetailScreen: whoever runs it', () => {
  it('shows a member no organiser buttons', async () => {
    const screen = await open();
    for (const button of ['event-manage-button', 'event-edit-button', 'event-publish', 'event-submit-review']) expect(screen.queryByTestId(button)).toBeNull();
  });

  it('opens the organiser page and the form', async () => {
    const screen = await open({ permissions: { ...NOTHING, edit: true } });
    fireEvent.press(screen.getByTestId('event-manage-button'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/event-manage', params: { id: '7' } });
    fireEvent.press(screen.getByTestId('event-edit-button'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/edit-event', params: { id: '7' } });
    // They set the safety rules themselves.
    expect(screen.queryByTestId('part-safety')).toBeNull();
  });

  it('gives a helper at the door the organiser page, and no Edit', async () => {
    const screen = await open({ permissions: { ...NOTHING, check_in: true } });
    expect(screen.getByTestId('event-manage-button')).toBeTruthy();
    expect(screen.queryByTestId('event-edit-button')).toBeNull();
  });

  it('publishes a draft after a question, and believes a lost reply only when it is public', async () => {
    const draft = { ...schedule({ publication_state: 'draft' }), permissions: { ...NOTHING, edit: true, publish: true } };
    jest.mocked(api.publishEvent).mockRejectedValueOnce(lost());
    const screen = await open(draft);
    const before = eventsVersion();
    fireEvent.press(screen.getByTestId('event-publish'));
    expect(api.publishEvent).not.toHaveBeenCalled();
    await agree();
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
    expect(eventsVersion()).toBe(before);

    jest.mocked(api.publishEvent).mockRejectedValueOnce(lost());
    serve({ permissions: { ...NOTHING, edit: true } });
    await agree();
    expect(mockShow).toHaveBeenLastCalledWith(expect.objectContaining({ variant: 'success' }));
    expect(eventsVersion()).toBe(before + 1);
  });
});
