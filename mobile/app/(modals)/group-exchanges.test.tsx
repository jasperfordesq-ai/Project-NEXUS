// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

const mockGetGroupExchanges = jest.fn();
const mockPush = jest.fn();
let mockFocus: (() => void | (() => void)) | null = null;

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 7 } }) }));
jest.mock('@/lib/hooks/useTheme', () => ({ useTheme: () => ({ text: '#000', textSecondary: '#666', error: '#b00' }) }));
jest.mock('@/lib/api/groupExchanges', () => ({ getGroupExchanges: (...args: unknown[]) => mockGetGroupExchanges(...args) }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args) },
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() }),
  useFocusEffect: (effect: () => void | (() => void)) => { mockFocus = effect; },
}));
jest.mock('@/components/ui/AppTopBar', () => 'View');

import { ApiResponseError } from '@/lib/api/client';
import { markGroupExchangesChanged } from '@/lib/groupExchanges/presentation';
import GroupExchangesScreen from './group-exchanges';

const row = {
  id: 10,
  title: 'Community garden shift',
  description: 'Three members worked together.',
  organizer_id: 1,
  organizer_name: 'Alice Smith',
  organizer_avatar: null,
  status: 'pending_confirmation',
  split_type: 'weighted',
  total_hours: 6,
  participant_count: 3,
  created_at: '2026-05-01T12:00:00Z',
};
/*
  🔴 The server sends `{ data: [row], meta: { has_more } }`. This suite once used the client's own
  invented envelope, and stayed green while the list was empty on every device.
*/
const page = (items: unknown[], hasMore = false) => ({ data: items, meta: { has_more: hasMore } });

beforeEach(() => {
  mockGetGroupExchanges.mockReset().mockResolvedValue(page([row]));
  mockPush.mockReset();
  mockFocus = null;
});

async function show() {
  render(<GroupExchangesScreen />);
  await act(async () => {});
}

describe('GroupExchangesScreen', () => {
  it('lists the exchanges the server sends', async () => {
    await show();
    expect(screen.getByText('Community garden shift')).toBeTruthy();
    // Once as a filter, once on the card.
    expect(screen.getAllByText('Needs confirmation')).toHaveLength(2);
    expect(screen.getByText(/^Shared by effort · 3 /)).toBeTruthy();
    expect(mockGetGroupExchanges).toHaveBeenCalledWith({ status: 'all', limit: 20, offset: 0 });
  });

  it('still shows a row when the server wraps the list, so an envelope change cannot empty the screen', async () => {
    mockGetGroupExchanges.mockResolvedValue({ data: { data: [row], has_more: false } });
    await show();
    expect(screen.getByText('Community garden shift')).toBeTruthy();
  });

  it('says there are none only when the server really sent none', async () => {
    mockGetGroupExchanges.mockResolvedValue(page([]));
    await show();
    expect(screen.getByText('No group exchanges found')).toBeTruthy();
  });

  // For a workshop the figure is the session length, which was shown as if everyone shared it.
  it('does not show a figure of hours, which means something different for each kind', async () => {
    await show();
    expect(screen.queryByText(/6 hours/)).toBeNull();
    expect(screen.queryByLabelText(/6 hours/)).toBeNull();
  });

  it('asks the server for the chosen status, and offers drafts but not a status nothing has', async () => {
    await show();
    expect(screen.queryByTestId('group-exchanges-filter-active')).toBeNull();
    await act(async () => fireEvent.press(screen.getByTestId('group-exchanges-filter-draft')));
    expect(mockGetGroupExchanges).toHaveBeenLastCalledWith({ status: 'draft', limit: 20, offset: 0 });
  });

  it('shows the ones waiting for a coordinator, and does not ask anyone to confirm them', async () => {
    mockGetGroupExchanges.mockResolvedValue(page([{ ...row, status: 'pending_broker', confirmed_count: 0, needs_my_confirmation: true }]));
    await show();
    await act(async () => fireEvent.press(screen.getByTestId('group-exchanges-filter-pending_broker')));
    expect(mockGetGroupExchanges).toHaveBeenLastCalledWith({ status: 'pending_broker', limit: 20, offset: 0 });
    // Once as a filter, once on the card.
    expect(screen.getAllByText('Waiting for a coordinator')).toHaveLength(2);
    expect(screen.queryByText(/Please confirm your hours|of 3 confirmed|Ready to complete/)).toBeNull();
  });

  // It used to ask for the first 20, 40, 60… again, and the server stops at 100.
  it('loads the next page from where the last one ended and keeps the rows', async () => {
    const first = Array.from({ length: 20 }, (_, index) => ({ ...row, id: index + 1, title: `Exchange ${index + 1}` }));
    mockGetGroupExchanges.mockResolvedValueOnce(page(first, true)).mockResolvedValueOnce(page([{ ...row, id: 99, title: 'The oldest one' }]));
    await show();
    await act(async () => fireEvent(screen.getByText('Exchange 1'), 'endReached'));
    await waitFor(() => expect(mockGetGroupExchanges).toHaveBeenLastCalledWith({ status: 'all', limit: 20, offset: 20 }));
    expect(screen.getByText('Exchange 1')).toBeTruthy();
  });

  it('keeps the rows when a refresh fails, and says so', async () => {
    await show();
    mockGetGroupExchanges.mockRejectedValue(new ApiResponseError(0, 'Offline'));
    act(() => { markGroupExchangesChanged(); });
    const leave = mockFocus?.();
    if (leave) leave();
    act(() => { markGroupExchangesChanged(); });
    jest.useFakeTimers();
    try {
      await act(async () => { mockFocus?.(); });
      await act(async () => { jest.advanceTimersByTime(5000); });
      await act(async () => {});
    } finally {
      jest.useRealTimers();
    }
    expect(screen.getByText('Community garden shift')).toBeTruthy();
    expect(screen.getByTestId('refresh-failed-notice')).toBeTruthy();
  });

  it('keeps the member\'s place on return when nothing has changed', async () => {
    await show();
    const leave = mockFocus?.();
    if (leave) leave();
    await act(async () => { mockFocus?.(); });
    expect(mockGetGroupExchanges).toHaveBeenCalledTimes(1);
  });

  it('says it is not available when the server refuses', async () => {
    mockGetGroupExchanges.mockRejectedValue(new ApiResponseError(403, 'Forbidden'));
    await show();
    expect(screen.getByTestId('group-exchanges-refused')).toBeTruthy();
  });

  it('opens an exchange, and the form for a new one', async () => {
    await show();
    fireEvent.press(screen.getByText('Community garden shift'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/group-exchange-detail', params: { id: '10' } });
    fireEvent.press(screen.getByLabelText('Create group exchange'));
    expect(mockPush).toHaveBeenLastCalledWith('/(modals)/new-group-exchange');
  });

  it('points out the exchange that is waiting for the viewer, when the server says so', async () => {
    mockGetGroupExchanges.mockResolvedValue(page([{ ...row, confirmed_count: 1, needs_my_confirmation: true }]));
    await show();
    expect(screen.getByText('Please confirm your hours')).toBeTruthy();
  });

  it.each([
    ['workshop', 'Workshop or class'],
    ['team', 'A team helping someone'],
    ['equal', 'Shared equally'],
    ['weighted', 'Shared by effort'],
    ['custom', 'Hours set for each person'],
  ])('names a %s exchange "%s"', async (kind, name) => {
    mockGetGroupExchanges.mockResolvedValue(page([{ ...row, split_type: kind }]));
    await show();
    expect(screen.getByText(new RegExp(`^${name} · `))).toBeTruthy();
    expect(screen.queryByText(new RegExp(`(^|· )${kind}( ·|$)`))).toBeNull();
  });

  it('leaves a kind it does not know unnamed rather than printing the stored value', async () => {
    mockGetGroupExchanges.mockResolvedValue(page([{ ...row, split_type: 'some_future_kind' }]));
    await show();
    expect(screen.queryByText(/some_future_kind|kindLabel|split\./)).toBeNull();
    expect(screen.getByText('Community garden shift')).toBeTruthy();
  });
});
