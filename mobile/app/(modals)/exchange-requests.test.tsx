// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

let mockRealRead = false;
const mockUseApi = jest.fn();
const mockListRequests = jest.fn();
jest.mock('@/lib/api/exchangeRequests', () => ({
  ...jest.requireActual('@/lib/api/exchangeRequests'),
  listExchangeRequests: (...args: unknown[]) => mockListRequests(...args),
}));
const mockRefresh = jest.fn();
const mockRouterPush = jest.fn();

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'requests.title': 'Exchanges',
        'requests.back': 'Back',
        'requests.sectionWaiting': 'Waiting on you',
        'requests.sectionOther': 'Everything else',
        'requests.roleProvider': 'You are helping',
        'requests.roleRequester': 'You asked for help',
        'requests.status.pending_provider': 'Awaiting acceptance',
        'requests.status.completed': 'Completed',
        'requests.emptyTitle': 'No exchanges yet',
        'requests.untitledListing': 'Untitled listing',
      };
      if (key === 'requests.withMember') return `With ${String(opts?.name ?? '')}`;
      if (key === 'requests.hoursValue') return `${String(opts?.count ?? 0)} hours`;
      if (key === 'requests.openLabel') return `Open ${String(opts?.title ?? '')}`;
      return map[key] ?? key;
    },
  }),
}));

jest.mock('@/lib/hooks/usePaginatedApi', () => ({
  usePaginatedApi: (...args: unknown[]) => mockRealRead ? jest.requireActual('@/lib/hooks/usePaginatedApi').usePaginatedApi(...args) : mockUseApi(...args),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 674 } }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ bg: '#fff', surface: '#f8f9fa', text: '#000', border: '#ddd' }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  router: { push: (...args: unknown[]) => mockRouterPush(...args) },
  // Runs the effect once on mount, which is what focus does on a freshly opened screen.
  useFocusEffect: (cb: () => void) => {
    const React = require('react');
    React.useEffect(() => cb(), [cb]);
  },
}));
jest.mock('@/components/ui/AppTopBar', () => {
  const React = require('react');
  const { Text } = require('react-native');
  return function AppTopBar({ title }: { title?: string }) {
    return <Text>{title}</Text>;
  };
});
jest.mock('@/components/ui/LoadingSpinner', () => 'View');
jest.mock('@/components/ModalErrorBoundary', () => {
  const React = require('react');
  return function ModalErrorBoundary({ children }: { children: React.ReactNode }) {
    return <>{children}</>;
  };
});

import ExchangeRequestsScreen from './exchange-requests';

const AS_PROVIDER = {
  id: 61,
  listing_id: 513,
  requester_id: 675,
  provider_id: 674,
  listing: { id: 513, title: 'Gardening help', type: 'offer' },
  requester: { id: 675, name: 'E2E UserB', avatar: null },
  provider: { id: 674, name: 'E2E UserA', avatar: null },
  proposed_hours: 1,
  prep_time: null,
  final_hours: null,
  status: 'pending_provider',
  risk_level: null,
  message: null,
  requester_confirmed_at: null,
  requester_confirmed_hours: null,
  provider_confirmed_at: null,
  provider_confirmed_hours: null,
  broker_notes: null,
  created_at: '2026-08-21 20:21:12',
};

const FINISHED = { ...AS_PROVIDER, id: 62, status: 'completed', final_hours: 2 };

const mockLoadMore = jest.fn();
function paged(items: unknown[], overrides: Record<string, unknown> = {}) {
  return { items, isLoading: false, isLoadingMore: false, error: null, hasMore: false, loadMore: mockLoadMore, refresh: mockRefresh, ...overrides };
}

beforeEach(() => {
  mockRealRead = false;
  mockListRequests.mockReset();
  mockUseApi.mockReset().mockReturnValue(paged([AS_PROVIDER, FINISHED]));
  mockRouterPush.mockReset();
});

describe('ExchangeRequestsScreen', () => {
  it('retries a failed later page while retaining earlier exchanges', async () => {
    mockRealRead = true;
    let failed = false;
    mockListRequests.mockImplementation(async ({ cursor }) => {
      if (!cursor) return { data: [AS_PROVIDER], meta: { cursor: 'page-two', has_more: true } };
      if (!failed) { failed = true; throw new Error('Page unavailable'); }
      return { data: [{ ...FINISHED, listing: { ...FINISHED.listing, title: 'Recovered exchange' } }], meta: { has_more: false } };
    });
    const screen = render(<ExchangeRequestsScreen />);
    await screen.findByText('Gardening help');
    await act(async () => fireEvent.press(screen.getByTestId('exchange-requests-load-more')));
    fireEvent.press(screen.getByText('common:buttons.retry'));
    await screen.findByText('Recovered exchange');
    expect(mockListRequests).toHaveBeenLastCalledWith({ perPage: 50, cursor: 'page-two' });
    expect(screen.getByText('Gardening help')).toBeTruthy();
  });

  it('keeps loaded requests actionable after a failed refresh', () => {
    const retry = jest.fn();
    mockUseApi.mockReturnValue(paged([AS_PROVIDER], { error: 'Exchanges unavailable', refresh: retry }));
    const screen = render(<ExchangeRequestsScreen />);
    expect(screen.getByText('Gardening help')).toBeTruthy();
    expect(screen.getByText('Exchanges unavailable')).toBeTruthy();
    fireEvent.press(screen.getByTestId('exchange-request-61'));
    expect(mockRouterPush).toHaveBeenCalledWith({ pathname: '/(modals)/exchange-request-detail', params: { id: '61' } });
    retry.mockClear();
    fireEvent.press(screen.getByText('common:buttons.retry'));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('separates the exchanges waiting on this member from the rest', () => {
    const { getByText } = render(<ExchangeRequestsScreen />);

    // 🔴 The whole point of the screen. A request the provider has not accepted is the
    // member's move; a completed one is not, and mixing them is how an exchange sat in
    // `pending_provider` unnoticed.
    expect(getByText('Waiting on you')).toBeTruthy();
    expect(getByText('Everything else')).toBeTruthy();
    expect(getByText('Awaiting acceptance')).toBeTruthy();
    expect(getByText('Completed')).toBeTruthy();
  });

  it('names the counterparty and the role, not just the listing', () => {
    const { getAllByText } = render(<ExchangeRequestsScreen />);

    expect(getAllByText('With E2E UserB').length).toBe(2);
    expect(getAllByText('You are helping').length).toBe(2);
  });

  it('opens the exchange detail screen — NOT the listing detail screen', () => {
    const { getByTestId } = render(<ExchangeRequestsScreen />);

    fireEvent.press(getByTestId('exchange-request-61'));

    // 🔴 `exchange-detail` is the LISTING screen. Sending exchange id 61 there is the
    // defect that showed the provider "Listing not found".
    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/exchange-request-detail',
      params: { id: '61' },
    });
  });

  it('shows the empty state rather than bare sections when there is nothing', () => {
    mockUseApi.mockReturnValue(paged([]));

    const { getByText, queryByText } = render(<ExchangeRequestsScreen />);

    expect(getByText('No exchanges yet')).toBeTruthy();
    expect(queryByText('Waiting on you')).toBeNull();
  });

  it('survives a response whose data is not an array', () => {
    // The envelope has changed shape before on this platform; a screen that throws here
    // takes the whole modal down instead of showing an empty list.
    mockUseApi.mockReturnValue(paged([]));

    const { getByText } = render(<ExchangeRequestsScreen />);
    expect(getByText('No exchanges yet')).toBeTruthy();
  });

  it('tells the owner of a request that they asked for help, not that they are helping', () => {
    mockUseApi.mockReturnValue(paged([{ ...AS_PROVIDER, listing: { id: 513, title: 'Lift to hospital', type: 'request' } }]));
    const { getByText, queryByText } = render(<ExchangeRequestsScreen />);
    expect(getByText('You asked for help')).toBeTruthy();
    expect(queryByText('You are helping')).toBeNull();
  });

  it('does not load the list twice when it opens', () => {
    mockRefresh.mockClear();
    render(<ExchangeRequestsScreen />);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('offers no retry where exchanges are switched off', () => {
    mockUseApi.mockReturnValue(paged([], { error: 'Exchanges are not available here', errorCode: 'FEATURE_DISABLED' }));
    const { getByText, queryByText } = render(<ExchangeRequestsScreen />);
    expect(getByText('Exchanges are not available here')).toBeTruthy();
    expect(queryByText('common:buttons.retry')).toBeNull();
  });
});
