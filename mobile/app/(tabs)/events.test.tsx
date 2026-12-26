// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, render, fireEvent, waitFor } from '@testing-library/react-native';

// --- Mocks ---

const mockRouterPush = jest.fn();
let mockSearchParams: Record<string, string | undefined> = {};
const mockGetCanonicalEvents = jest.fn();
const mockGetEventCategories = jest.fn();
const mockSetParams = jest.fn();
const mockRequestPermission = jest.fn();
const mockGetPosition = jest.fn();
let mockUser: { id: number; can_create_events?: boolean } = { id: 1 };
let mockFocusEffects: (() => void | (() => void))[] = [];

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    mockFocusEffects.push(effect);
    require('react').useEffect(effect, [effect]);
  },
  useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
  useSegments: () => ['(tabs)'],
  router: { push: (...args: unknown[]) => mockRouterPush(...args), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockSearchParams,
  useNavigation: () => mockNavigation,
}));
const mockNavigation = { setOptions: jest.fn(), setParams: (...args: unknown[]) => mockSetParams(...args) };

jest.mock('@react-navigation/native', () => ({ ...jest.requireActual('@react-navigation/native'), useScrollToTop: jest.fn() }));
jest.mock('expo-location', () => ({
  Accuracy: { Balanced: 3 },
  requestForegroundPermissionsAsync: (...args: unknown[]) => mockRequestPermission(...args),
  getCurrentPositionAsync: (...args: unknown[]) => mockGetPosition(...args),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/lib/hooks/useDebounce', () => ({ useDebounce: (value: unknown) => value }));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({ hasFeature: () => true }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
    borderSubtle: '#eeeeee',
    error: '#e53e3e',
    errorBg: '#fff5f5',
  }),
}));

const mockUsePaginatedApi = jest.fn();
const mockMutateItems = jest.fn();
jest.mock('@/lib/hooks/usePaginatedApi', () => ({
  // The page says which choices it answers; the screen ignores a page that answers others.
  usePaginatedApi: (fetcher: unknown, extract: unknown, deps: unknown[]) => {
    const state = mockUsePaginatedApi(fetcher, extract, deps);
    return { mutateItems: mockMutateItems, response: state.isLoading || state.error ? null : { listKey: deps[0] }, ...state, ...(state.answersOther ? { response: { listKey: 'other' } } : {}) };
  },
}));

// The community's event-category colours (loaded list). Empty unless a test sets one.
let mockEventCategoryColours: Record<string, string> = {};
jest.mock('@/lib/theme/useItemColours', () => ({
  ...jest.requireActual('@/lib/theme/useItemColours'),
  useCategoryListColours: () => (id?: number | string | null) => (id == null ? undefined : mockEventCategoryColours[String(id)]),
}));

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/lib/api/events', () => ({
  getCanonicalEvents: (...args: unknown[]) => mockGetCanonicalEvents(...args),
  getEventCategories: (...args: unknown[]) => mockGetEventCategories(...args),
}));

jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/components/ui/Skeleton', () => ({
  EventCardSkeleton: () => null,
  ExchangeCardSkeleton: () => null,
  ProfileSkeleton: () => null,
}));

// --- Tests ---

import EventsScreen from './events';
import { announceEvent, markEventsStale } from '@/lib/events/eventChanges';

const defaultPaginatedState = {
  items: [],
  isLoading: false,
  isLoadingMore: false,
  error: null,
  hasMore: false,
  loadMore: jest.fn(),
  refresh: jest.fn(),
};

beforeEach(() => {
  mockRouterPush.mockReset();
  mockSearchParams = {};
  mockGetCanonicalEvents.mockReset();
  mockGetEventCategories.mockReset().mockReturnValue(new Promise(() => undefined));
  mockSetParams.mockReset();
  mockMutateItems.mockReset();
  mockRequestPermission.mockReset();
  mockGetPosition.mockReset();
  mockUser = { id: 1 };
  mockFocusEffects = [];
  mockUsePaginatedApi.mockReset().mockReturnValue(defaultPaginatedState);
});

/** The screen's own request, as the paging hook would make it, for the choices now showing. */
function latestFetcher() {
  return mockUsePaginatedApi.mock.calls.at(-1)?.[0] as (cursor: string | null) => Promise<unknown>;
}

/** Fail a page through the screen's own request: that is where it learns which page it was. */
async function failPage(screen: { rerender: (ui: React.ReactElement) => void }, cursor: string | null, state: object) {
  mockGetCanonicalEvents.mockRejectedValueOnce(new Error('offline'));
  await act(async () => { await latestFetcher()(cursor).catch(() => undefined); });
  mockUsePaginatedApi.mockImplementation((_fetcher, _extract, deps: unknown[]) => ({ ...defaultPaginatedState, response: { listKey: deps[0] }, ...state }));
  screen.rerender(<EventsScreen />);
}

const sharedEvent = require('../../../contracts/events/v2/event-list-response.json').data[0];
const mockEvent = {
  ...sharedEvent,
  id: 10,
  title: 'Community Bake Sale',
  schedule: {
    ...sharedEvent.schedule,
    start_at: '2026-06-15T14:00:00Z',
    end_at: '2026-06-15T17:00:00Z',
  },
  location: { ...sharedEvent.location, label: 'Town Hall' },
  metrics: { confirmed_count: 8, interested_count: 3, waitlist_count: 0 },
};

describe('EventsScreen', () => {
  /**
   * 🔴 An event category's colour arrives as a stored NAME ('blue' is the default), not a
   * hex. Used as a colour it painted the card's strip pure #0000ff and, through withAlpha's
   * fallback, the date tile grey. The card now takes the website's colour for the event
   * (events in one category share it) and draws its date on that colour's band.
   */
  it("colours an event's date tile and category as the website does, never the stored name", () => {
    const { bandColours, colourForSeed, coverSeed, paletteFor } = require('@/lib/theme/itemColours');
    const { themeStore } = require('@/lib/theme/themeStore');
    const { StyleSheet } = require('react-native');
    const event = { ...mockEvent, category: { id: 4, name: 'Social', slug: 'social', colour: 'blue' }, primary_image: null };
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [event] });

    const screen = render(<EventsScreen />);
    const band = bandColours(colourForSeed(coverSeed.event(event.id, event.category.id), paletteFor(null)), themeStore.getSnapshot());
    const tile = StyleSheet.flatten(screen.getByTestId('event-card-date').props.style);

    expect(tile.backgroundColor).toBe(band.background);
    expect(tile.backgroundColor).not.toBe('blue');
    expect(StyleSheet.flatten(screen.getByText('Social').props.style)).toEqual(expect.objectContaining({ color: band.text }));
    // No picture: the date stands alone, with no empty space under it.
    expect(screen.queryByTestId('event-card-cover', { includeHiddenElements: true })).toBeNull();
    expect(screen.queryByTestId('event-card-image', { includeHiddenElements: true })).toBeNull();
  });

  it("takes its category's colour from the community's event categories once they are loaded, as the website does", () => {
    const { bandColours } = require('@/lib/theme/itemColours');
    const { themeStore } = require('@/lib/theme/themeStore');
    const { StyleSheet } = require('react-native');
    mockEventCategoryColours = { 4: 'rose' };
    const event = { ...mockEvent, category: { id: 4, name: 'Social', slug: 'social', colour: 'blue' }, primary_image: null };
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [event] });

    const screen = render(<EventsScreen />);
    const band = bandColours('rose', themeStore.getSnapshot());

    expect(StyleSheet.flatten(screen.getByTestId('event-card-date').props.style).backgroundColor).toBe(band.background);
    expect(StyleSheet.flatten(screen.getByText('Social').props.style)).toEqual(expect.objectContaining({ color: band.text }));
    mockEventCategoryColours = {};
  });

  it('renders Upcoming and Past tab buttons', () => {
    const { getByText } = render(<EventsScreen />);
    expect(getByText('Upcoming')).toBeTruthy();
    expect(getByText('Past')).toBeTruthy();
  });

  it('renders empty state when there are no events and not loading', () => {
    const { getByText } = render(<EventsScreen />);
    expect(getByText('No upcoming events')).toBeTruthy();
  });

  it('does not show empty state while loading', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [],
      isLoading: true,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { queryByText } = render(<EventsScreen />);
    expect(queryByText('No upcoming events')).toBeNull();
  });

  it('renders event cards when events are loaded', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [mockEvent],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText } = render(<EventsScreen />);
    expect(getByText('Community Bake Sale')).toBeTruthy();
  });

  it('renders all-day dates in the event IANA timezone instead of the device timezone', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [{
        ...mockEvent,
        schedule: {
          ...mockEvent.schedule,
          start_at: '2026-08-09T12:00:00Z',
          end_at: '2026-08-11T12:00:00Z',
          timezone: 'Pacific/Auckland',
          all_day: true,
        },
      }],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText, queryByText } = render(<EventsScreen />);
    expect(getByText(/^Aug/)).toBeTruthy();
    expect(getByText('10')).toBeTruthy();
    expect(getByText(/10 Aug.*11 Aug/)).toBeTruthy();
    expect(queryByText('9')).toBeNull();
  });

  it('shows the canonical postponed state on an event card', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [{
        ...mockEvent,
        schedule: {
          ...mockEvent.schedule,
          state: 'postponed',
          operational_state: 'postponed',
          lifecycle_version: 2,
        },
      }],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText } = render(<EventsScreen />);
    expect(getByText('Postponed')).toBeTruthy();
  });

  it('opens event details from HeroUI Native-backed event cards', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [mockEvent],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText } = render(<EventsScreen />);
    fireEvent.press(getByText('Community Bake Sale'));

    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/event-detail',
      params: { id: '10' },
    });
  });

  it('shows RSVP going badge on an event the user has RSVPed to', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [{
        ...mockEvent,
        relationship: {
          ...mockEvent.relationship,
          registration: { ...mockEvent.relationship.registration, state: 'confirmed' },
        },
      }],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText } = render(<EventsScreen />);
    expect(getByText('Going')).toBeTruthy();
  });

  it('renders online label for online events', () => {
    mockUsePaginatedApi.mockReturnValue({
      items: [{
        ...mockEvent,
        location: { ...mockEvent.location, label: null, mode: 'online' },
        online_access: { ...mockEvent.online_access, mode: 'online' },
      }],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: false,
      loadMore: jest.fn(),
      refresh: jest.fn(),
    });

    const { getByText } = render(<EventsScreen />);
    expect(getByText('Online')).toBeTruthy();
  });
});

describe('EventsScreen choices', () => {
  it('asks for what is chosen, and says how many filters are on', async () => {
    mockGetEventCategories.mockResolvedValue({ data: [{ id: 4, name: 'Social', slug: 'social', color: 'blue' }] });
    const screen = render(<EventsScreen />);
    await latestFetcher()('cursor-1');
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('upcoming', 'cursor-1', 20, { stepFree: null });

    fireEvent.press(screen.getByTestId('events-filters'));
    fireEvent.press(screen.getByTestId('events-step-free-yes'));
    fireEvent.press(await screen.findByTestId('events-category-4'));
    fireEvent.press(screen.getByTestId('events-when-past'));
    fireEvent.changeText(screen.getByTestId('events-search'), 'cake ');
    await latestFetcher()(null);
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('past', null, 20, { stepFree: 'yes', categoryId: 4, search: 'cake' });
    expect(screen.getByText('Filters (2)')).toBeTruthy();
  });

  it('asks for the place only when Near me is pressed, and takes the choice back on a second press', async () => {
    mockRequestPermission.mockResolvedValue({ status: 'granted' });
    mockGetPosition.mockResolvedValue({ coords: { latitude: 51.5, longitude: -0.1 } });
    const screen = render(<EventsScreen />);
    expect(mockRequestPermission).not.toHaveBeenCalled();
    fireEvent.press(screen.getByTestId('events-near-me'));
    fireEvent.press(await screen.findByTestId('events-radius-10'));
    await latestFetcher()(null);
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('upcoming', null, 20, { stepFree: null, near: { lat: 51.5, lng: -0.1, radiusKm: 10 } });
    fireEvent.press(screen.getByTestId('events-near-me'));
    expect(screen.queryByTestId('events-radius-10')).toBeNull();
  });

  it('says so when the phone will not give the place, with the way to its settings', async () => {
    mockRequestPermission.mockResolvedValue({ status: 'denied', canAskAgain: false });
    const screen = render(<EventsScreen />);
    fireEvent.press(screen.getByTestId('events-near-me'));
    expect(await screen.findByText('Open settings')).toBeTruthy();
    expect(mockGetPosition).not.toHaveBeenCalled();
  });

  it('never shows the answer to other choices', () => {
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockEvent], answersOther: true });
    const { queryByText } = render(<EventsScreen />);
    expect(queryByText('Community Bake Sale')).toBeNull();
    expect(queryByText('No upcoming events')).toBeNull();
  });

  it('counts the events only once they are all here', () => {
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockEvent], hasMore: true });
    const screen = render(<EventsScreen />);
    expect(screen.queryByTestId('events-count')).toBeNull();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockEvent] });
    screen.rerender(<EventsScreen />);
    expect(screen.getByTestId('events-count').props.children).toBe('1 event');
  });

  it('offers New event only to a member who may make one', () => {
    expect(render(<EventsScreen />).getByTestId('events-new')).toBeTruthy();
    mockUser = { id: 1, can_create_events: false };
    const screen = render(<EventsScreen />);
    expect(screen.queryByTestId('events-new')).toBeNull();
    expect(screen.queryByText('Create event')).toBeNull();
  });
});

describe('EventsScreen when a request fails', () => {
  it('says why, with Retry, when there is nothing to show', async () => {
    const refresh = jest.fn();
    const screen = render(<EventsScreen />);
    await failPage(screen, null, { error: 'The events service is unavailable right now.', refresh });
    expect(screen.getByText('The events service is unavailable right now.')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    expect(refresh).toHaveBeenCalled();
  });

  /**
   * 🔴 A failed LATER page used to swap the whole list for the error card, and Retry
   * restarted from page one (audit 2026-09-07, C/F-5).
   */
  it('keeps the loaded events when a later page fails, and retries just that page', async () => {
    const loadMore = jest.fn();
    const refresh = jest.fn();
    const screen = render(<EventsScreen />);
    await failPage(screen, 'cursor-2', { items: [mockEvent], error: 'Page two failed.', hasMore: true, loadMore, refresh });
    expect(screen.getByText('Community Bake Sale')).toBeTruthy();
    expect(screen.getByTestId('events-load-more-error')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    expect(loadMore).toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe('EventsScreen after a visit to an event', () => {
  it('changes just that row, keeping what only the list knows', () => {
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockEvent] });
    render(<EventsScreen />);
    act(() => announceEvent({ ...mockEvent, title: 'Renamed', distance_km: undefined }));
    const change = mockMutateItems.mock.calls[0][0] as (rows: unknown[]) => { title: string; distance_km?: number }[];
    const rows = change([{ ...mockEvent, distance_km: 3 }, { ...mockEvent, id: 11 }]);
    expect(rows[0]).toEqual(expect.objectContaining({ title: 'Renamed', distance_km: 3 }));
    expect(rows[1].title).toBe('Community Bake Sale');
  });

  it('loads again only when something was made, removed or cancelled', async () => {
    const refresh = jest.fn();
    mockUsePaginatedApi.mockReturnValue({ ...defaultPaginatedState, items: [mockEvent], refresh });
    render(<EventsScreen />);
    act(() => { mockFocusEffects.at(-1)?.(); });
    expect(refresh).not.toHaveBeenCalled();
    markEventsStale();
    act(() => { mockFocusEffects.at(-1)?.(); });
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  });
});

/*
  My Events — events the member organises or is going to (GET /v2/events?scope=mine).
  The member's own profile opens it with ?scope=mine.
*/
describe('EventsScreen My Events', () => {
  it('toggles My Events on and off, keeping Upcoming/Past', async () => {
    const { getByTestId } = render(<EventsScreen />);

    await latestFetcher()(null);
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('upcoming', null, 20, { stepFree: null });

    fireEvent.press(getByTestId('events-my-events-toggle'));
    await latestFetcher()(null);
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('upcoming', null, 20, { stepFree: null, mine: true });
    expect(getByTestId('events-my-events-toggle').props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));

    fireEvent.press(getByTestId('events-my-events-toggle'));
    await latestFetcher()(null);
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('upcoming', null, 20, { stepFree: null });
  });

  it('opens straight on My Events from ?scope=mine', async () => {
    mockSearchParams = { scope: 'mine' };
    render(<EventsScreen />);
    // Taken off the address, or the same link would do nothing the second time.
    expect(mockSetParams).toHaveBeenCalledWith({ scope: undefined });

    await latestFetcher()(null);
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('upcoming', null, 20, { stepFree: null, mine: true });
  });

  it("opens on every upcoming event from Explore's See all, whatever was chosen before", async () => {
    const screen = render(<EventsScreen />);
    fireEvent.press(screen.getByTestId('events-my-events-toggle'));
    fireEvent.press(screen.getByTestId('events-when-past'));
    await latestFetcher()(null);
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('past', null, 20, { stepFree: null, mine: true });

    mockSearchParams = { when: 'upcoming' };
    screen.rerender(<EventsScreen />);
    expect(mockSetParams).toHaveBeenCalledWith({ when: undefined });
    await latestFetcher()(null);
    expect(mockGetCanonicalEvents).toHaveBeenLastCalledWith('upcoming', null, 20, { stepFree: null });
  });
});
