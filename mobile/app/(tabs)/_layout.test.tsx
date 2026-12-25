// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { render } from '@testing-library/react-native';

const tabScreens: { name: string; options?: Record<string, unknown>; listeners?: Record<string, (event: { preventDefault: () => void }) => void> }[] = [];
const mockRouterPush = jest.fn();
const mockRefreshCounts = jest.fn();

let mockPathname = '/home';
let mockAuth = { isLoading: false, isAuthenticated: true };

jest.mock('expo-router', () => {
  const React = require('react');
  const { View } = require('react-native');
  const Tabs = ({ children }: { children: React.ReactNode }) => React.createElement(View, { testID: 'tabs' }, children);
  Tabs.Screen = (props: { name: string; options?: Record<string, unknown>; listeners?: Record<string, (event: { preventDefault: () => void }) => void> }) => {
    tabScreens.push(props);
    return null;
  };

  return {
    Tabs,
    router: { push: (...args: unknown[]) => mockRouterPush(...args) },
    usePathname: () => mockPathname,
  };
});

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    surface: '#ffffff',
    border: '#dddddd',
    textSecondary: '#666666',
  }),
}));

let mockCapabilities: { features: Record<string, boolean>; modules: Record<string, boolean> } | null = null;
jest.mock('@/lib/context/TenantContext', () => ({
  useOptionalTenantCapabilities: () => mockCapabilities,
  useOptionalPrimaryColor: () => '#006FEE',
}));

jest.mock('@/lib/context/RealtimeContext', () => ({
  useRealtimeContext: () => ({
    unreadMessages: 0,
    refreshCounts: mockRefreshCounts,
  }),
}));

jest.mock('@/lib/context/AuthContext', () => ({
  useAuthContext: () => mockAuth,
}));

import TabsLayout from './_layout';

describe('TabsLayout', () => {
  beforeEach(() => {
    tabScreens.length = 0;
    mockPathname = '/home';
    mockAuth = { isLoading: false, isAuthenticated: true };
    mockCapabilities = null;
    jest.clearAllMocks();
  });

  it.each([
    ['while session restoration is still running', { isLoading: true, isAuthenticated: false }],
    ['after session restoration confirms the member is signed out', { isLoading: false, isAuthenticated: false }],
  ])('does not mount protected tabs %s', (_label, auth) => {
    // Regression: `(tabs)` is the router anchor, so it mounted Home during a
    // signed-out cold launch. Home called the protected feed endpoint, the 401
    // reached the global unauthorized handler, and Login displayed a false
    // "session expired" notice to somebody who had already signed out.
    mockAuth = auth;

    const { queryByTestId } = render(<TabsLayout />);

    expect(queryByTestId('tabs')).toBeNull();
    expect(tabScreens).toHaveLength(0);
    expect(mockRefreshCounts).not.toHaveBeenCalled();
  });

  it('matches the source-of-truth mobile bottom navigation order', () => {
    render(<TabsLayout />);

    expect(tabScreens.slice(0, 5).map((screen) => screen.name)).toEqual([
      'home',
      'exchanges',
      'create',
      'messages',
      'profile',
    ]);
    expect(tabScreens.find((screen) => screen.name === 'explore')?.options?.href).toBeNull();
    expect(tabScreens.find((screen) => screen.name === 'search')?.options?.href).toBeNull();
    expect(tabScreens.find((screen) => screen.name === 'groups')?.options?.href).toBeNull();
  });

  it('🔴 re-reads the real unread count on arriving at Messages, rather than zeroing the badge', () => {
    // Regression: the message badge came back at every login. This effect used
    // to call resetUnread(), which set local state to 0 and told the server
    // nothing — so the count was still there at the next launch. Opening the
    // conversation list does not read any message, so the badge must come from
    // the server, not from the act of looking.
    mockPathname = '/messages';

    render(<TabsLayout />);

    expect(mockRefreshCounts).toHaveBeenCalledWith(true);
  });

  it('does not touch the counts from other tabs', () => {
    mockPathname = '/home';

    render(<TabsLayout />);

    expect(mockRefreshCounts).not.toHaveBeenCalled();
  });

  it('opens quick create from the Create tab instead of navigating to a blank tab', () => {
    const preventDefault = jest.fn();
    render(<TabsLayout />);

    tabScreens.find((screen) => screen.name === 'create')?.listeners?.tabPress?.({ preventDefault });

    expect(preventDefault).toHaveBeenCalled();
    expect(mockRouterPush).toHaveBeenCalledWith('/(modals)/quick-create');
  });

  /**
   * 🔴 React hides the Messages tab when the `messages` module is off and the Listings tab
   * when `listings` is off. The native bar showed both regardless (audit 2026-09-07).
   */
  it('removes a tab whose module the community has switched off', () => {
    mockCapabilities = { features: {}, modules: { messages: false, listings: true, dashboard: true } };

    render(<TabsLayout />);

    expect(tabScreens.find((screen) => screen.name === 'messages')?.options?.href).toBeNull();
    expect(tabScreens.find((screen) => screen.name === 'exchanges')?.options).not.toHaveProperty('href');
    expect(tabScreens.find((screen) => screen.name === 'home')?.options).not.toHaveProperty('href');
  });

  it('keeps every tab while the community configuration is unknown', () => {
    mockCapabilities = null;

    render(<TabsLayout />);

    for (const name of ['home', 'exchanges', 'messages', 'profile']) {
      expect(tabScreens.find((screen) => screen.name === name)?.options).not.toHaveProperty('href');
    }
  });
});
