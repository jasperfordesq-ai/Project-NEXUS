// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { RefreshControl } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import i18next from 'i18next';

const NAMESPACES = ['explore', 'common', 'events', 'exchanges', 'groups', 'home', 'jobs', 'blog', 'members', 'organisations'];
const mockPush = jest.fn();
const mockNavigate = jest.fn();
const mockRefresh = jest.fn();
const mockUseApi = jest.fn();
let mockFocusEffects: (() => void | (() => void))[] = [];
let mockLanguage = 'en';
let mockOff: string[] = [];

jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => { mockFocusEffects.push(effect); },
  router: { push: (...args: unknown[]) => mockPush(...args), navigate: (...args: unknown[]) => mockNavigate(...args) },
}));
jest.mock('@react-navigation/native', () => ({ useScrollToTop: jest.fn() }));

const mockI18n = i18next.createInstance();
jest.mock('react-i18next', () => {
  const t = (key: string, opts?: Record<string, unknown>) => mockI18n.t(key, { ns: ['explore', 'common'], ...opts });
  return { useTranslation: () => ({ t, i18n: { language: mockLanguage } }) };
});
jest.mock('@/lib/hooks/useApi', () => ({ useApi: (...args: unknown[]) => mockUseApi(...args) }));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 9 } }) }));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({ hasFeature: () => true, hasModule: () => true }),
}));
jest.mock('@/lib/context/TenantContext', () => ({
  ...jest.requireActual('@/lib/context/TenantContext'),
  useOptionalTenantCapabilities: () => {
    const on = { get: (_target: object, key: string) => !mockOff.includes(key) };
    return { features: new Proxy({}, on), modules: new Proxy({}, on) };
  },
}));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff', surface: '#f8f9fa', text: '#000000', textSecondary: '#666666', textMuted: '#999999',
    border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', errorBg: '#fff5f5',
  }),
}));
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/lib/api/explore', () => ({ getExplore: jest.fn() }));

import ExploreScreen from './explore';

const listing = (id: number) => ({
  id, title: `Listing ${id}`, type: 'offer', image_url: null, location: 'Mill Lane', category_name: 'Garden', category_slug: 'garden',
  category_color: 'green', author_name: 'Alice', author_avatar: null,
});
const payload = {
  data: {
    community_stats: { total_members: 927, exchanges_this_month: 0, hours_exchanged: 1932, active_listings: 81 },
    popular_listings: [1, 2, 3, 4].map(listing),
    upcoming_events: [{
      id: 4, title: 'Community meetup', image_url: null, start_at: '2026-06-01 18:30:00', end_at: null, timezone: 'UTC',
      location: 'Community Hall', is_online: false, rsvp_count: 2,
    }],
    new_members: [{ id: 257, name: 'New Member', avatar: null, tagline: 'Happy to help' }],
    suggested_connections: [], recommended_listings: [], near_you_listings: [], trending_posts: [], active_groups: [], top_contributors: [],
    trending_blog_posts: [], volunteering_opportunities: [], active_organisations: [], active_polls: [], latest_jobs: [],
    categories: [{ id: 7, name: 'Garden', slug: 'garden', color: 'green' }],
  },
};
const loaded = (more: Record<string, unknown> = {}) => ({ data: payload, isLoading: false, error: null, refresh: mockRefresh, ...more });

beforeAll(async () => {
  await mockI18n.init({
    lng: 'en', ns: NAMESPACES, defaultNS: 'explore', interpolation: { escapeValue: false },
    resources: { en: Object.fromEntries(NAMESPACES.map((ns) => [ns, require(`../../locales/en/${ns}.json`)])) },
  });
});

beforeEach(() => {
  jest.clearAllMocks();
  mockOff = [];
  mockFocusEffects = [];
  mockLanguage = 'en';
  mockUseApi.mockReturnValue(loaded());
});
afterEach(() => { jest.restoreAllMocks(); });

describe('Explore', () => {
  it('opens each item, and all of a kind', () => {
    const screen = render(<ExploreScreen />);
    fireEvent.press(screen.getByTestId('explore-row-popularListings-1'));
    fireEvent.press(screen.getByTestId('explore-row-events-4'));
    fireEvent.press(screen.getByTestId('explore-person-people-257'));
    fireEvent.press(screen.getByLabelText('See all: Upcoming events'));
    expect(mockPush.mock.calls.map(([href]) => href)).toEqual([
      { pathname: '/(modals)/exchange-detail', params: { id: '1' } },
      { pathname: '/(modals)/event-detail', params: { id: '4' } },
      { pathname: '/(modals)/member-profile', params: { id: '257' } },
      { pathname: '/(tabs)/events', params: { when: 'upcoming' } },
    ]);
  });

  it('goes back to the More menu, which is where it is opened from', () => {
    fireEvent.press(render(<ExploreScreen />).getByLabelText('Back'));
    expect(mockNavigate).toHaveBeenCalledWith('/(tabs)/profile');
  });

  it('opens the listings of a theme', () => {
    fireEvent.press(render(<ExploreScreen />).getByLabelText('Listings: Garden'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(tabs)/exchanges', params: { category: '7' } });
  });

  it('shows a few of each kind, and all of the kind a member chooses', () => {
    const screen = render(<ExploreScreen />);
    expect(screen.queryByText('Listing 3')).toBeNull();
    fireEvent.press(screen.getByTestId('explore-tab-listings'));
    expect(screen.getByText('Listing 4')).toBeTruthy();
    expect(screen.queryByText('Community meetup')).toBeNull();
    expect(screen.queryByTestId('explore-figures')).toBeNull();
  });

  it('falls back to everything when the chosen kind has gone', () => {
    const screen = render(<ExploreScreen />);
    fireEvent.press(screen.getByTestId('explore-tab-events'));
    mockUseApi.mockReturnValue(loaded({ data: { data: { ...payload.data, upcoming_events: [] } } }));
    screen.rerender(<ExploreScreen />);
    expect(screen.queryByTestId('explore-tab-events')).toBeNull();
    expect(screen.getByText('Listing 1')).toBeTruthy();
  });

  it('opens search only where the community has it', () => {
    const screen = render(<ExploreScreen />);
    fireEvent.press(screen.getByTestId('explore-search'));
    expect(mockPush).toHaveBeenCalledWith('/(modals)/search');
    mockOff = ['search'];
    screen.rerender(<ExploreScreen />);
    expect(screen.queryByTestId('explore-search')).toBeNull();
  });

  it('offers nothing about listings when the community has them switched off', () => {
    mockOff = ['listings'];
    const screen = render(<ExploreScreen />);
    expect(screen.queryByTestId('explore-section-popularListings')).toBeNull();
    expect(screen.queryByTestId('explore-theme-7')).toBeNull();
    expect(screen.queryByTestId('explore-figure-listings')).toBeNull();
    expect(screen.getByText('Community meetup')).toBeTruthy();
  });

  it('says each figure once, and leaves out a figure of nothing', () => {
    const screen = render(<ExploreScreen />);
    expect(within(screen.getByTestId('explore-figures')).getByLabelText('Members: 927')).toBeTruthy();
    expect(screen.queryByTestId('explore-figure-exchanges')).toBeNull();
  });

  it('keeps what is on screen when a refresh fails', () => {
    mockUseApi.mockReturnValue(loaded({ error: 'No connection' }));
    const screen = render(<ExploreScreen />);
    expect(screen.getByText('Listing 1')).toBeTruthy();
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Retry'));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('shows the reason and a retry when nothing could be loaded', () => {
    mockUseApi.mockReturnValue(loaded({ data: null, error: 'No connection' }));
    const screen = render(<ExploreScreen />);
    expect(screen.getByText('No connection')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('shows the shape of the page, and no figures, while it loads', () => {
    mockUseApi.mockReturnValue(loaded({ data: null, isLoading: true }));
    const screen = render(<ExploreScreen />);
    expect(screen.getByLabelText('Loading Explore')).toBeTruthy();
    expect(screen.queryByTestId('explore-figures')).toBeNull();
    expect(screen.queryByText('Nothing to explore yet')).toBeNull();
  });

  it('refreshes when pulled, and after a long time away', () => {
    const screen = render(<ExploreScreen />);
    act(() => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect(mockRefresh).toHaveBeenCalledTimes(1);

    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    // The screen's own effect is the first one; the top bar's follows it.
    const [focus] = mockFocusEffects;
    const visitThenLeaveAt = (time: number) => {
      now.mockReturnValue(time);
      const leave = focus?.();
      if (leave) leave();
    };
    visitThenLeaveAt(1_000_000);
    visitThenLeaveAt(1_000_000 + 5 * 60_000);
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    visitThenLeaveAt(1_000_000 + 20 * 60_000);
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it('asks again in a new language', () => {
    mockLanguage = 'de';
    render(<ExploreScreen />);
    expect(mockUseApi).toHaveBeenLastCalledWith(expect.any(Function), ['de']);
  });
});
