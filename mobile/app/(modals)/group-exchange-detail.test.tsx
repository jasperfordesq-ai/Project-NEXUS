// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { ScrollView } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';

const mockUseApi = jest.fn();
const mockRefresh = jest.fn();
const mockConfirmGroupExchange = jest.fn();
const mockCompleteGroupExchange = jest.fn();
const mockCancelGroupExchange = jest.fn();
const mockGetGroupExchange = jest.fn();
const mockDecline = jest.fn();
const mockStart = jest.fn();
const mockAdd = jest.fn();
const mockRemove = jest.fn();
const mockPreview = jest.fn();
const mockGetMembers = jest.fn();
const mockPush = jest.fn();
const mockDismissTo = jest.fn();
let mockFocus: (() => void | (() => void)) | null = null;
const mockDismiss = jest.fn();
let mockParams: { id?: string | string[] } = { id: '42' };
let mockHoldConfirmation = false;
let mockUserId = 7;
let mockTenantId = 2;

jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args), dismissTo: (...args: unknown[]) => mockDismissTo(...args) },
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: (effect: () => void | (() => void)) => { mockFocus = effect; },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

// A sheet is drawn outside the signed-in part of the app: asking who is signed in from inside one crashes.
const mockInsideSheet = React.createContext(false);
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => {
    const { useContext } = jest.requireActual('react');
    if (useContext(mockInsideSheet)) throw new Error('useAuthContext must be used within <AuthProvider>');
    return { user: { id: mockUserId } };
  },
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { id: mockTenantId, slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#fff',
    surface: '#f8f9fa',
    text: '#000',
    textSecondary: '#666',
    textMuted: '#999',
    border: '#ddd',
    warning: '#a50',
  }),
}));

jest.mock('@/lib/api/groupExchanges', () => ({
  getGroupExchange: (...args: unknown[]) => mockGetGroupExchange(...args),
  cancelGroupExchange: (...args: unknown[]) => mockCancelGroupExchange(...args),
  confirmGroupExchange: (...args: unknown[]) => mockConfirmGroupExchange(...args),
  completeGroupExchange: (...args: unknown[]) => mockCompleteGroupExchange(...args),
  declineGroupExchange: (...args: unknown[]) => mockDecline(...args),
  startGroupExchange: (...args: unknown[]) => mockStart(...args),
  addGroupExchangePerson: (...args: unknown[]) => mockAdd(...args),
  removeGroupExchangePerson: (...args: unknown[]) => mockRemove(...args),
  previewGroupExchange: (...args: unknown[]) => mockPreview(...args),
}));

jest.mock('@/lib/api/members', () => ({ getMembers: (...args: unknown[]) => mockGetMembers(...args) }));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ui/AppTopBar', () => 'View');
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/EmptyState', () => {
  const React = require('react');
  const { Text, View, Pressable } = require('react-native');
  return function EmptyState({ title, subtitle, actionLabel, onAction }: { title?: string; subtitle?: string; actionLabel?: string; onAction?: () => void }) {
    return <View>{title ? <Text>{title}</Text> : null}{subtitle ? <Text>{subtitle}</Text> : null}{actionLabel && onAction ? <Pressable testID="empty-state-action" onPress={onAction}><Text>{actionLabel}</Text></Pressable> : null}</View>;
  };
});

jest.mock('@/components/ui/BottomSheet', () => {
  const { View } = require('react-native');
  return ({ visible, children }: { visible: boolean; children: React.ReactNode }) => visible ? <mockInsideSheet.Provider value><View>{children}</View></mockInsideSheet.Provider> : null;
});

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// Auto-confirm: invoking confirm() runs the action immediately, mirroring the
// old Alert.alert destructive button-press simulation.
const mockConfirmCalls: { title?: string; message?: string; confirmLabel?: string; cancelLabel?: string; variant?: string; onConfirm: () => void | Promise<void> }[] = [];
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (opts: { title?: string; message?: string; onConfirm: () => void | Promise<void> }) => {
      mockConfirmCalls.push(opts);
      if (!mockHoldConfirmation) void opts.onConfirm();
    },
    confirmDialog: null,
    dismiss: mockDismiss,
  }),
}));

import GroupExchangeDetailScreen from './group-exchange-detail';
import { ApiResponseError } from '@/lib/api/client';
import { groupExchangeChanges } from '@/lib/groupExchanges/presentation';

const baseExchange = {
  id: 42,
  terms_token: 'reviewed-terms',
  tenant_id: 2,
  title: 'Community garden shift',
  description: 'Three members worked together.',
  organizer_id: 7,
  listing_id: null,
  status: 'pending_confirmation',
  split_type: 'weighted',
  total_hours: 6,
  broker_id: null,
  broker_notes: null,
  completed_at: null,
  created_at: '2026-05-01T12:00:00Z',
  updated_at: '2026-05-01T12:00:00Z',
  participants: [
    { id: 1, user_id: 7, name: 'Alice Smith', avatar_url: null, role: 'provider', hours: 2, weight: 1, confirmed: false, confirmed_at: null, notes: null },
    { id: 2, user_id: 8, name: 'Ben Jones', avatar_url: null, role: 'receiver', hours: 4, weight: 2, confirmed: true, confirmed_at: '2026-05-02T12:00:00Z', notes: null },
  ],
  /*
    🔴 This fixture used to be `{ '8': { '7': 2 } }` — a from-member / to-member map
    invented from the client's own (wrong) type, not from the server. `calculateSplit()`
    returns a flat list of per-participant shares for every split type. Because the fixture
    agreed with the wrong type, the suite stayed green while the screen showed members the
    response's own field names on a real group exchange.
  */
  calculated_split: [
    { user_id: 7, role: 'provider', hours: 2 },
    { user_id: 8, role: 'receiver', hours: 2 },
  ],
};

beforeEach(() => {
  mockHoldConfirmation = false;
  mockUserId = 7;
  mockTenantId = 2;
  mockParams = { id: '42' };
  mockUseApi.mockReset().mockReturnValue({
    data: { data: baseExchange },
    isLoading: false,
    error: null,
    refresh: mockRefresh,
  });
  mockRefresh.mockReset();
  mockGetGroupExchange.mockReset();
  mockDismiss.mockClear();
  mockConfirmGroupExchange.mockReset().mockResolvedValue({});
  mockCompleteGroupExchange.mockReset().mockResolvedValue({});
  mockConfirmCalls.length = 0;
  mockCancelGroupExchange.mockReset().mockResolvedValue({});
  mockDecline.mockReset().mockResolvedValue({ data: { declined: true } });
  mockDismissTo.mockReset();
  mockFocus = null;
  mockStart.mockReset().mockResolvedValue({});
  mockAdd.mockReset().mockResolvedValue({});
  mockRemove.mockReset().mockResolvedValue({});
  mockPreview.mockReset().mockResolvedValue({ data: { problem: null } });
  mockGetMembers.mockReset().mockResolvedValue({ data: [] });
  mockPush.mockReset();
});

describe('GroupExchangeDetailScreen', () => {
  it.each(['route', 'account', 'tenant'] as const)('discards a late accepted-action refresh after %s replacement with the real hook', async identity => {
    let resolveOldRead!: (value: { data: typeof baseExchange }) => void;
    const oldRead = new Promise<{ data: typeof baseExchange }>(resolve => { resolveOldRead = resolve; });
    const replacement = { ...baseExchange, id: identity === 'route' ? 43 : 42, title: 'Replacement exchange' };
    mockGetGroupExchange.mockResolvedValueOnce({ data: baseExchange })
      .mockReturnValueOnce(oldRead).mockResolvedValueOnce({ data: replacement });
    mockUseApi.mockImplementation(jest.requireActual('@/lib/hooks/useApi').useApi);
    const screen = render(<GroupExchangeDetailScreen />);
    await act(async () => {});
    await act(async () => fireEvent.press(screen.getByText('Confirm hours')));
    const oldConfirmation = mockConfirmCalls[0]!.onConfirm;
    expect(mockGetGroupExchange).toHaveBeenCalledTimes(2);
    if (identity === 'route') mockParams = { id: '43' };
    if (identity === 'account') mockUserId = 8;
    if (identity === 'tenant') mockTenantId = 3;
    screen.rerender(<GroupExchangeDetailScreen />);
    await act(async () => {});
    expect(screen.getByText('Replacement exchange')).toBeTruthy();
    await act(async () => resolveOldRead({ data: { ...baseExchange, status: 'completed' } }));
    await act(async () => oldConfirmation());
    expect(screen.getByText('Replacement exchange')).toBeTruthy();
    expect(screen.queryByText('Community garden shift')).toBeNull();
    expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
    expect(mockGetGroupExchange).toHaveBeenCalledTimes(3);
  });

  it.each([['confirm', false], ['complete', false], ['cancel', false], ['confirm', true], ['complete', true], ['cancel', true]] as const)('keeps %s read-only through actual hook recovery (lost response=%s)', async (action, lostResponse) => {
    jest.useFakeTimers();
    const initial = action === 'complete'
      ? { ...baseExchange, participants: baseExchange.participants.map(p => ({ ...p, confirmed: true })) }
      : baseExchange;
    const fresh = action === 'confirm'
      ? { ...initial, participants: initial.participants.map(p => ({ ...p, confirmed: true })) }
      : { ...initial, status: action === 'complete' ? 'completed' : 'cancelled' };
    const mutation = action === 'confirm' ? mockConfirmGroupExchange : action === 'complete' ? mockCompleteGroupExchange : mockCancelGroupExchange;
    if (lostResponse) mutation.mockRejectedValueOnce(new ApiResponseError(0, 'Response lost'));
    const label = action === 'confirm' ? 'Confirm hours' : action === 'complete' ? 'Complete exchange' : 'Cancel exchange';
    let resolveRecovery!: (value: { data: typeof fresh }) => void;
    const recovery = new Promise<{ data: typeof fresh }>(resolve => { resolveRecovery = resolve; });
    mockGetGroupExchange.mockResolvedValueOnce({ data: initial })
      .mockRejectedValueOnce(new ApiResponseError(0, 'Offline'))
      .mockRejectedValueOnce(new ApiResponseError(0, 'Offline'))
      .mockReturnValueOnce(recovery);
    mockUseApi.mockImplementation(jest.requireActual('@/lib/hooks/useApi').useApi);
    const screen = render(<GroupExchangeDetailScreen />);
    try {
      await act(async () => {});
      await act(async () => fireEvent.press(screen.getByText(label)));
      const oldConfirmation = mockConfirmCalls[0]!.onConfirm;
      expect(mockGetGroupExchange).toHaveBeenCalledTimes(2);
      await act(async () => oldConfirmation());
      expect(mutation).toHaveBeenCalledTimes(1);
      await act(async () => jest.advanceTimersByTime(2000));
      expect(mockGetGroupExchange).toHaveBeenCalledTimes(3);
      // What was loaded stays on screen, with a notice above it and nothing to press but Retry.
      expect(screen.getByText('Community garden shift')).toBeTruthy();
      expect(screen.getByTestId('group-exchange-refresh-failed')).toBeTruthy();
      await act(async () => fireEvent.press(screen.getByText('Retry')));
      expect(mockGetGroupExchange).toHaveBeenCalledTimes(4);
      await act(async () => oldConfirmation());
      expect(mutation).toHaveBeenCalledTimes(1);
      await act(async () => resolveRecovery({ data: fresh }));
      expect(screen.queryByTestId('group-exchange-refresh-failed')).toBeNull();
      expect(screen.queryByText(label)).toBeNull();
      await act(async () => oldConfirmation());
      expect(mutation).toHaveBeenCalledTimes(1);
      expect(mockGetGroupExchange.mock.calls.every(([id]) => id === 42)).toBe(true);
    } finally {
      screen.unmount();
      jest.useRealTimers();
    }
  });

  it('does not replay an accepted action before fresh details arrive or after refresh fails', async () => {
    const screen = render(<GroupExchangeDetailScreen />);
    await act(async () => fireEvent.press(screen.getByText('Confirm hours')));
    const oldConfirmation = mockConfirmCalls[0]!.onConfirm;
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    await act(async () => oldConfirmation());
    expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
    mockUseApi.mockReturnValue({ data: { data: baseExchange }, isLoading: false, error: 'Offline', errorStatus: 0, refresh: mockRefresh });
    screen.rerender(<GroupExchangeDetailScreen />);
    await act(async () => oldConfirmation());
    expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
    await act(async () => fireEvent.press(screen.getByText('Retry')));
    expect(mockRefresh).toHaveBeenCalledTimes(2);
    expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
    mockUseApi.mockReturnValue({ data: { data: { ...baseExchange, participants: baseExchange.participants.map(p => ({ ...p, confirmed: true })) } }, isLoading: false, error: null, refresh: mockRefresh });
    screen.rerender(<GroupExchangeDetailScreen />);
    expect(screen.queryByText('Confirm hours')).toBeNull();
    await act(async () => fireEvent.press(screen.getByText('Complete exchange')));
    expect(mockCompleteGroupExchange).toHaveBeenCalledTimes(1);
  });

  it.each(['1.5', '0x2a', '4.2e1', '9007199254740993', ['42'], ['42', '43']])('does not load malformed group exchange ID %j', id => {
    mockParams = { id };
    const screen = render(<GroupExchangeDetailScreen />);
    expect(screen.getByText('Group exchange not available')).toBeTruthy();
    expect(mockUseApi).toHaveBeenLastCalledWith(expect.any(Function), [0], { enabled: false });
  });

  it.each(['refreshing', 'refused', 'changed'])('does not accept an old confirmation after the displayed read is %s', async state => {
    mockHoldConfirmation = true;
    const screen = render(<GroupExchangeDetailScreen />);
    fireEvent.press(screen.getByText('Confirm hours'));
    const accept = mockConfirmCalls[0]!.onConfirm;
    mockDismiss.mockClear();
    mockUseApi.mockReturnValue({
      data: { data: state === 'changed' ? { ...baseExchange, total_hours: 9 } : baseExchange },
      isLoading: state === 'refreshing', error: state === 'refused' ? 'Unavailable' : null,
      errorStatus: state === 'refused' ? 403 : null, refresh: mockRefresh,
    });
    screen.rerender(<GroupExchangeDetailScreen />);
    expect(mockDismiss).toHaveBeenCalled();
    act(() => { void accept(); });
    expect(mockConfirmGroupExchange).not.toHaveBeenCalled();
    if (state === 'changed') {
      fireEvent.press(screen.getByText('Confirm hours'));
      await act(async () => mockConfirmCalls[1]!.onConfirm());
      expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    }
  });

  it('refreshes rejected terms without silently confirming the refreshed version', async () => {
    mockConfirmGroupExchange.mockRejectedValueOnce(new Error('Terms changed'));
    const screen = render(<GroupExchangeDetailScreen />);
    fireEvent.press(screen.getByText('Confirm hours'));
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(mockConfirmGroupExchange).toHaveBeenCalledWith(42, 'reviewed-terms');
    mockUseApi.mockReturnValue({ data: { data: { ...baseExchange, total_hours: 8, terms_token: 'fresh-terms' } }, isLoading: false, error: null, refresh: mockRefresh });
    screen.rerender(<GroupExchangeDetailScreen />);
    expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
    fireEvent.press(screen.getByText('Confirm hours'));
    await waitFor(() => expect(mockConfirmGroupExchange).toHaveBeenLastCalledWith(42, 'fresh-terms'));
  });

  it.each(['route', 'account', 'tenant'])('ignores an earlier confirmation and response after %s replacement', async replacement => {
    let reject!: (error: Error) => void;
    mockConfirmGroupExchange.mockImplementationOnce(() => new Promise((_, decline) => { reject = decline; }));
    const toast = jest.requireMock('@/components/ui/AppToast').useAppToast().show;
    const screen = render(<GroupExchangeDetailScreen />);
    fireEvent.press(screen.getByText('Confirm hours'));
    const oldConfirmation = mockConfirmCalls[0]!.onConfirm;
    if (replacement === 'route') mockParams = { id: '43' };
    if (replacement === 'account') mockUserId = 8;
    if (replacement === 'tenant') mockTenantId = 3;
    screen.rerender(<GroupExchangeDetailScreen />);
    toast.mockClear();
    await act(async () => reject(new Error('Old failure')));
    await act(async () => oldConfirmation());
    expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('sends only one mutation when the confirmation callback repeats before rendering', async () => {
    let resolve!: () => void;
    mockConfirmGroupExchange.mockImplementationOnce(() => new Promise<void>(accept => { resolve = accept; }));
    const screen = render(<GroupExchangeDetailScreen />);
    fireEvent.press(screen.getByText('Confirm hours'));
    await act(async () => { void mockConfirmCalls[0]!.onConfirm(); });
    expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
    await act(async () => resolve());
  });

  it.each([false, true])('does not publish an action response after unmount (failure=%s)', async failure => {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    mockConfirmGroupExchange.mockImplementationOnce(() => new Promise<void>((accept, decline) => { resolve = accept; reject = decline; }));
    const toast = jest.requireMock('@/components/ui/AppToast').useAppToast().show;
    const screen = render(<GroupExchangeDetailScreen />);
    fireEvent.press(screen.getByText('Confirm hours'));
    screen.unmount();
    toast.mockClear();
    await act(async () => { if (failure) reject(new Error('Late failure')); else resolve(); });
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('renders participant and per-person lines from the backend shape', () => {
    const { getByText, queryByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText('Community garden shift')).toBeTruthy();
    expect(getByText('Needs confirmation')).toBeTruthy();
    expect(getByText('What everyone will earn or pay')).toBeTruthy();
    // Each line names the member and what happens to them — never a raw field name or a bare id.
    expect(getByText('Alice Smith (you) earns 2 hours')).toBeTruthy();
    expect(getByText('Ben Jones pays 2 hours')).toBeTruthy();
    expect(queryByText(/#user_id/)).toBeNull();
    expect(queryByText(/#role/)).toBeNull();
    expect(queryByText(/From member/)).toBeNull();
  });

  it('shows the kind by its name, never by its stored value', () => {
    const { getByText, queryByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText('Shared by effort')).toBeTruthy();
    expect(queryByText('weighted')).toBeNull();
  });

  it.each([
    ['workshop', 'Workshop or class'],
    ['team', 'A team helping someone'],
    ['equal', 'Shared equally'],
    ['weighted', 'Shared by effort'],
    ['custom', 'Hours set for each person'],
  ])('names the %s kind "%s"', (kind, name) => {
    mockUseApi.mockReturnValue({
      data: { data: { ...baseExchange, split_type: kind } },
      isLoading: false,
      error: null,
      refresh: mockRefresh,
    });

    const { getByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText(name)).toBeTruthy();
  });

  it('shows an exchange made before the new kinds as "Shared equally", working as before', () => {
    mockUseApi.mockReturnValue({
      data: { data: { ...baseExchange, split_type: 'equal' } },
      isLoading: false,
      error: null,
      refresh: mockRefresh,
    });

    const { getByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText('Shared equally')).toBeTruthy();
    expect(getByText('Confirm hours')).toBeTruthy();
    expect(getByText('Alice Smith (you) earns 2 hours')).toBeTruthy();
  });

  it('tells a giving participant what they will earn, beside Confirm', () => {
    const { getByText, queryByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText('You will earn 2 hours')).toBeTruthy();
    expect(queryByText(/You will pay/)).toBeNull();
  });

  it('tells a receiving participant what they will pay', () => {
    mockUserId = 8;
    mockUseApi.mockReturnValue({
      data: { data: { ...baseExchange, split_type: 'equal' } },
      isLoading: false,
      error: null,
      refresh: mockRefresh,
    });

    const { getByText, queryByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText('You will pay 2 hours')).toBeTruthy();
    expect(queryByText(/You will earn/)).toBeNull();
  });

  it('says nothing about "you" to someone who is not taking part', () => {
    mockUserId = 99;

    const { queryByText } = render(<GroupExchangeDetailScreen />);

    expect(queryByText(/You will (earn|pay)/)).toBeNull();
  });

  it('shows the community fund line from the exchange, which is not one of the lines', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...baseExchange,
          split_type: 'workshop',
          community_fund_hours: 6,
          calculated_split: [
            { user_id: 7, role: 'provider', hours: 2 },
            { user_id: 8, role: 'receiver', hours: 8 },
          ],
        },
      },
      isLoading: false,
      error: null,
      refresh: mockRefresh,
    });

    const { getByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText('Alice Smith (you) earns 2 hours')).toBeTruthy();
    expect(getByText('Ben Jones pays 8 hours')).toBeTruthy();
    expect(getByText('6 hours go to the community time fund')).toBeTruthy();
  });

  it('leaves out the fund line when there is no fund', () => {
    const { queryByText } = render(<GroupExchangeDetailScreen />);

    expect(queryByText(/go(es)? to the community time fund/)).toBeNull();
  });

  it('never calls anyone a provider or a receiver', () => {
    const { queryAllByText } = render(<GroupExchangeDetailScreen />);

    expect(queryAllByText(/provider|receiver|transfer/i)).toHaveLength(0);
  });

  it('names a share whose member is not in the participants list', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...baseExchange,
          participants: [],
          calculated_split: [{ user_id: 99, role: 'provider', hours: 3 }],
        },
      },
      isLoading: false,
      error: null,
      refresh: mockRefresh,
    });

    const { getByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText('A member earns 3 hours')).toBeTruthy();
  });

  /*
    A response in the old map shape, or any other unexpected value, must not crash the
    screen and must not print field names — it shows no per-person lines at all.
  */
  it('shows no per-person lines when the shares are not a list', () => {
    mockUseApi.mockReturnValue({
      data: {
        data: {
          ...baseExchange,
          calculated_split: { '8': { '7': 2 } } as unknown as [],
        },
      },
      isLoading: false,
      error: null,
      refresh: mockRefresh,
    });

    const { queryByText } = render(<GroupExchangeDetailScreen />);

    expect(queryByText('What everyone will earn or pay')).toBeNull();
    expect(queryByText(/#7/)).toBeNull();
  });

  it('confirms the current participant hours and refreshes', async () => {
    const { getByText } = render(<GroupExchangeDetailScreen />);

    fireEvent.press(getByText('Confirm hours'));

    await waitFor(() => expect(mockConfirmGroupExchange).toHaveBeenCalledWith(42, 'reviewed-terms'));
    expect(mockRefresh).toHaveBeenCalled();
  });

  it('shows an invalid link state without calling the endpoint', () => {
    mockParams = { id: 'abc' };
    const { getByText } = render(<GroupExchangeDetailScreen />);

    expect(getByText('Group exchange not available')).toBeTruthy();
    expect(mockUseApi).toHaveBeenCalledWith(expect.any(Function), [0], { enabled: false });
  });

  it('cancels the exchange through the branded confirm flow', async () => {
    const { getByText } = render(<GroupExchangeDetailScreen />);

    fireEvent.press(getByText('Cancel exchange'));

    await waitFor(() => expect(mockCancelGroupExchange).toHaveBeenCalledWith(42));
    expect(mockRefresh).toHaveBeenCalled();
  });

  /**
   * 🔴 "Complete" moved credits for every participant on ONE tap (audit 2026-09-07, C/F-1).
   * The mock above confirms automatically, so the assertion is that a confirmation was ASKED
   * — with the completion wording — before the server was called.
   */
  it('asks before completing, because completing moves credits', async () => {
    mockUseApi.mockReturnValue({
      data: { data: { ...baseExchange, participants: baseExchange.participants.map(participant => ({ ...participant, confirmed: true })) } },
      isLoading: false,
      error: null,
      refresh: jest.fn(),
    });
    const { getByText } = render(<GroupExchangeDetailScreen />);
    const button = getByText('Complete exchange');
    fireEvent.press(button);
    await waitFor(() => expect(mockCompleteGroupExchange).toHaveBeenCalledWith(42));
    expect(mockConfirmCalls[0]?.title).toBe('Complete this group exchange?');
    expect(mockConfirmCalls[0]?.message).not.toMatch(/transfer/i);
  });

  function show(exchange: Record<string, unknown>) {
    mockUseApi.mockReturnValue({ data: { data: { ...baseExchange, ...exchange } }, isLoading: false, error: null, refresh: mockRefresh });
    return render(<GroupExchangeDetailScreen />);
  }
  const unconfirmed = baseExchange.participants.map(p => ({ ...p, confirmed: false }));

  /*
    🔴 The app could create a group exchange and then do nothing with it but cancel: there was no
    way to start one, so nobody was ever asked to confirm.
  */
  describe('a draft', () => {
    it('can be started by its organiser, after asking', async () => {
      const screen = show({ status: 'draft', participants: unconfirmed });
      await act(async () => {});
      await act(async () => fireEvent.press(screen.getByText('Start exchange')));
      expect(mockConfirmCalls[0]?.title).toBe('Start this group exchange?');
      expect(mockStart).toHaveBeenCalledWith(42, 'reviewed-terms');
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    });

    it('says why it cannot start, in full, and does not offer to', async () => {
      const reason = `The people giving time would earn more than is paid. ${'x'.repeat(260)}`;
      mockPreview.mockResolvedValue({ data: { problem: { code: 'EARNED_EXCEEDS_PAID', message: reason } } });
      const screen = show({ status: 'draft', participants: unconfirmed });
      await act(async () => {});
      expect(screen.getByText(reason)).toBeTruthy();
      await act(async () => fireEvent.press(screen.getByText('Start exchange')));
      expect(mockStart).not.toHaveBeenCalled();
    });

    it('asks for people first when a side is empty', async () => {
      const screen = show({ status: 'draft', participants: [unconfirmed[0]] });
      await act(async () => {});
      expect(screen.queryByText('Start exchange')).toBeNull();
      expect(screen.getByText(/^Add at least one person giving time and one person receiving time/)).toBeTruthy();
      expect(mockPreview).not.toHaveBeenCalled();
    });

    it('tells everyone else that the organiser is still setting it up', () => {
      mockUserId = 8;
      const screen = show({ status: 'draft', participants: unconfirmed });
      expect(screen.getByText(/^Alice Smith is still setting this up/)).toBeTruthy();
      for (const label of ['Start exchange', 'Add people', 'Confirm hours', 'Cancel exchange']) expect(screen.queryByText(label)).toBeNull();
      expect(screen.queryByLabelText(/^Remove /)).toBeNull();
    });

    it('lets the organiser remove someone, after asking', async () => {
      const screen = show({ status: 'draft', participants: unconfirmed });
      await act(async () => fireEvent.press(screen.getByLabelText('Remove Ben Jones')));
      expect(mockConfirmCalls[0]?.title).toBe('Remove Ben Jones?');
      expect(mockRemove).toHaveBeenCalledWith(42, 8);
    });

    it.each([
      ['workshop', 'Add to receiving time', { user_id: 9, role: 'receiver', hours: 6 }],
      ['team', 'Add to giving time', { user_id: 9, role: 'provider', hours: 6 }],
      ['team', 'Add to receiving time', { user_id: 9, role: 'receiver' }],
      ['equal', 'Add to giving time', { user_id: 9, role: 'provider' }],
      ['weighted', 'Add to giving time', { user_id: 9, role: 'provider', weight: 1 }],
    ])('adds someone to a %s exchange (%s)', async (kind, button, payload) => {
      mockGetMembers.mockResolvedValue({ data: [{ id: 9, name: 'Cara' }, { id: 8, name: 'Ben Jones' }] });
      const screen = show({ status: 'draft', split_type: kind, participants: unconfirmed });
      fireEvent.press(screen.getByText('Add people'));
      fireEvent.changeText(screen.getByPlaceholderText('Search by name or skill'), 'garden');
      await act(async () => { fireEvent(screen.getByPlaceholderText('Search by name or skill'), 'submitEditing'); });
      // Someone already taking part is not offered again.
      expect(screen.queryByLabelText(/: Ben Jones$/)).toBeNull();
      await act(async () => fireEvent.press(screen.getByLabelText(`${button}: Cara`)));
      expect(mockAdd).toHaveBeenCalledWith(42, payload);
    });

    it('says inside the sheet when the page could not be read again, with a way to retry', async () => {
      const screen = show({ status: 'draft', participants: unconfirmed });
      await act(async () => {});
      fireEvent.press(screen.getByText('Add people'));
      mockUseApi.mockReturnValue({ data: { data: { ...baseExchange, status: 'draft', participants: unconfirmed } }, isLoading: false, error: 'Offline', errorStatus: 0, refresh: mockRefresh });
      screen.rerender(<GroupExchangeDetailScreen />);
      expect(screen.getByTestId('group-exchange-add-person-stale')).toBeTruthy();
    });

    // Nothing can change a saved person's hours, and one on 0 hours stops the exchange for ever.
    it('will not add anyone to a custom exchange before their hours are given', async () => {
      mockGetMembers.mockResolvedValue({ data: [{ id: 9, name: 'Cara' }] });
      const screen = show({ status: 'draft', split_type: 'custom', participants: unconfirmed });
      fireEvent.press(screen.getByText('Add people'));
      fireEvent.changeText(screen.getByPlaceholderText('Search by name or skill'), 'garden');
      await act(async () => { fireEvent(screen.getByPlaceholderText('Search by name or skill'), 'submitEditing'); });
      await act(async () => fireEvent.press(screen.getByLabelText('Add to giving time: Cara')));
      expect(mockAdd).not.toHaveBeenCalled();
      fireEvent.changeText(screen.getByTestId('group-exchange-add-person-figure'), '2.5');
      await act(async () => fireEvent.press(screen.getByLabelText('Add to giving time: Cara')));
      expect(mockAdd).toHaveBeenCalledWith(42, { user_id: 9, role: 'provider', hours: 2.5 });
    });
  });

  /*
    Someone here asked for a coordinator to look over their exchanges. Nobody may be told who, and
    nobody has been asked to confirm yet.
  */
  describe('waiting for a coordinator', () => {
    const waiting = { status: 'pending_broker', participants: unconfirmed, coordinator_decision: null };
    const toast = () => jest.requireMock('@/components/ui/AppToast').useAppToast().show as jest.Mock;
    beforeEach(() => { toast().mockClear(); });

    it('tells the organiser what it waits for, and lets them change or cancel it but not confirm it', async () => {
      const screen = show(waiting);
      await act(async () => {});
      expect(screen.getByText('Waiting for a coordinator')).toBeTruthy();
      expect(screen.getByText(/^Someone in this exchange asked for a coordinator to look over their exchanges\./)).toBeTruthy();
      expect(screen.getByText('You can still change who is taking part, or cancel it.')).toBeTruthy();
      for (const label of ['Add people', 'Cancel exchange']) expect(screen.getByText(label)).toBeTruthy();
      expect(screen.getByLabelText('Remove Ben Jones')).toBeTruthy();
      for (const label of ['Start exchange', 'Confirm hours', 'Complete exchange']) expect(screen.queryByText(label)).toBeNull();
      expect(screen.queryByText(/not confirmed|Still to confirm/i)).toBeNull();
    });

    it('offers no Complete even if every confirmation is somehow in', () => {
      const screen = show({ ...waiting, participants: unconfirmed.map(p => ({ ...p, confirmed: true })) });
      expect(screen.queryByText('Complete exchange')).toBeNull();
      expect(screen.queryByText('Ready to complete')).toBeNull();
    });

    it('tells everyone else there is nothing to do yet, and not that anyone asked', async () => {
      mockUserId = 8;
      const screen = show(waiting);
      await act(async () => {});
      expect(screen.getByText('This exchange is waiting for a coordinator to look at it. There is nothing for you to do yet.')).toBeTruthy();
      expect(screen.queryByText(/asked/i)).toBeNull();
      for (const label of ['Add people', 'Cancel exchange', 'Confirm hours', 'Complete exchange']) expect(screen.queryByText(label)).toBeNull();
      expect(screen.queryByLabelText(/^Remove /)).toBeNull();
      expect(mockPreview).not.toHaveBeenCalled();
    });

    // A coordinator cannot approve one that could not start.
    it('says what is wrong when a change leaves it without someone giving or receiving time', async () => {
      mockPreview.mockResolvedValue({ data: { problem: { code: 'NO_RECEIVERS', message: 'Add someone who receives time.' } } });
      const screen = show({ ...waiting, participants: [unconfirmed[0]] });
      await act(async () => {});
      expect(screen.getByText('Add someone who receives time.')).toBeTruthy();
    });

    it('says so after Start, instead of saying everyone was asked to confirm', async () => {
      mockStart.mockResolvedValue({ data: { ...baseExchange, ...waiting } });
      const screen = show({ status: 'draft', participants: unconfirmed });
      await act(async () => {});
      await act(async () => fireEvent.press(screen.getByText('Start exchange')));
      expect(toast()).toHaveBeenCalledTimes(1);
      expect(toast()).toHaveBeenCalledWith({ title: 'This exchange is now waiting for a coordinator.', variant: 'success' });
    });

    it('still says everyone was asked to confirm when it does not wait', async () => {
      mockStart.mockResolvedValue({ data: baseExchange });
      const screen = show({ status: 'draft', participants: unconfirmed });
      await act(async () => {});
      await act(async () => fireEvent.press(screen.getByText('Start exchange')));
      expect(toast()).toHaveBeenCalledWith({ title: 'Started. Everyone has been asked to confirm.', variant: 'success' });
      // Always asked in the same words, so the question gives nobody away.
      expect(mockConfirmCalls[0]?.message).toContain('If anyone in it has asked for a coordinator to look over their exchanges, a coordinator reads it first.');
    });

    // The page can be behind the server: it was started on the website while a draft was on screen here.
    it('tells the organiser when a change to the people makes it wait for a coordinator', async () => {
      mockRemove.mockResolvedValue({ data: { ...baseExchange, ...waiting } });
      const screen = show({ status: 'draft', participants: unconfirmed });
      await act(async () => fireEvent.press(screen.getByLabelText('Remove Ben Jones')));
      expect(toast()).toHaveBeenCalledWith({ title: 'Ben Jones removed.', description: 'This exchange is now waiting for a coordinator.', variant: 'success' });
    });

    it('does not repeat that after a change to one already waiting', async () => {
      mockRemove.mockResolvedValue({ data: { ...baseExchange, ...waiting } });
      const screen = show(waiting);
      await act(async () => fireEvent.press(screen.getByLabelText('Remove Ben Jones')));
      expect(mockRemove).toHaveBeenCalledWith(42, 8);
      expect(toast()).toHaveBeenCalledWith({ title: 'Ben Jones removed.', variant: 'success' });
    });
  });

  describe('not approved by a coordinator', () => {
    const refused = { status: 'cancelled', coordinator_decision: 'refused', broker_notes: 'Please meet at the hall instead.' };

    it('tells the organiser, with the reason', () => {
      const screen = show(refused);
      expect(screen.getByText('Cancelled')).toBeTruthy();
      expect(screen.getByText('A coordinator did not approve this exchange, so it was cancelled. No hours were earned or paid.')).toBeTruthy();
      expect(screen.getByText('Reason: Please meet at the hall instead.')).toBeTruthy();
    });

    it.each([
      ['someone taking part', 8, refused],
      ['the organiser of one that an older server says nothing about', 7, { status: 'cancelled', broker_notes: 'An old note' }],
      ['the organiser who cancelled one that had been approved', 7, { status: 'cancelled', coordinator_decision: 'approved', broker_notes: null }],
    ])('only says it was cancelled to %s', (_who, viewer, exchange) => {
      mockUserId = viewer;
      const screen = show(exchange);
      expect(screen.getByText('This exchange was cancelled. No hours were earned or paid.')).toBeTruthy();
      expect(screen.queryByText(/coordinator|Reason|An old note|at the hall/)).toBeNull();
    });
  });

  describe('declining', () => {
    const LIST = '/(modals)/group-exchanges';
    const toast = () => jest.requireMock('@/components/ui/AppToast').useAppToast().show as jest.Mock;
    beforeEach(() => {
      mockUserId = 8;
      toast().mockClear();
    });

    it.each([
      ['a draft', { status: 'draft' }],
      ['one waiting for a coordinator', { status: 'pending_broker' }],
      ['one they are asked to confirm', { participants: unconfirmed }],
      ['one they have confirmed', {}],
    ])('is offered on %s, below what happens next, and says so there', async (_which, exchange) => {
      const screen = show({ ...exchange, can_decline: true });
      expect(screen.getByText('Decline exchange')).toBeTruthy();
      expect(screen.getByText('If you do not want to take part, you can decline.')).toBeTruthy();
      expect(within(screen.getByTestId('group-exchange-next')).queryByText('Decline exchange')).toBeNull();
    });

    // An older server does not send the field, and has nowhere to send the answer.
    it.each([undefined, false, null, 1])('is not offered when the server says %s', (value) => {
      const screen = show({ participants: unconfirmed, can_decline: value });
      expect(screen.getByText('Confirm hours')).toBeTruthy();
      expect(screen.queryByText(/decline/i)).toBeNull();
    });

    it('asks first, in plain words, and sends nothing until the answer', async () => {
      mockHoldConfirmation = true;
      const screen = show({ can_decline: true });
      fireEvent.press(screen.getByText('Decline exchange'));
      expect(mockConfirmCalls).toHaveLength(1);
      expect(mockConfirmCalls[0]).toMatchObject({
        title: 'Decline this group exchange?',
        message: 'You will be taken out of this exchange and the organiser will be told. If you change your mind, the organiser has to add you again.',
        confirmLabel: 'Decline exchange',
        cancelLabel: 'Stay in exchange',
        variant: 'danger',
      });
      expect(mockDecline).not.toHaveBeenCalled();
    });

    it('leaves for the list and says it worked, without reading an exchange it may no longer see', async () => {
      const changes = groupExchangeChanges();
      const screen = show({ can_decline: true });
      await act(async () => fireEvent.press(screen.getByText('Decline exchange')));
      expect(mockDecline.mock.calls).toEqual([[42]]);
      expect(mockDismissTo.mock.calls).toEqual([[LIST]]);
      expect(toast().mock.calls).toEqual([[{ title: 'Exchange declined. You are no longer in it.', variant: 'success' }]]);
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(groupExchangeChanges()).toBe(changes + 1);
      // Nothing on the page that is closing can be pressed again.
      await act(async () => mockConfirmCalls[0]!.onConfirm());
      await act(async () => fireEvent.press(screen.getByText('Decline exchange')));
      expect(mockDecline).toHaveBeenCalledTimes(1);
      expect(mockDismissTo).toHaveBeenCalledTimes(1);
    });

    it('sends one request when pressed twice', async () => {
      let accept!: (value: unknown) => void;
      mockDecline.mockImplementationOnce(() => new Promise((resolve) => { accept = resolve; }));
      const screen = show({ can_decline: true });
      fireEvent.press(screen.getByText('Decline exchange'));
      await act(async () => { void mockConfirmCalls[0]!.onConfirm(); });
      expect(mockDecline).toHaveBeenCalledTimes(1);
      await act(async () => accept({ data: { declined: true } }));
      expect(mockDismissTo).toHaveBeenCalledTimes(1);
    });

    it('gives the server’s reason when it fails, stays, and reads the exchange again', async () => {
      mockDecline.mockRejectedValueOnce(new ApiResponseError(409, 'This exchange has already been completed or cancelled.', undefined, 'EXCHANGE_CLOSED'));
      const screen = show({ can_decline: true });
      await act(async () => fireEvent.press(screen.getByText('Decline exchange')));
      expect(toast().mock.calls).toEqual([[expect.objectContaining({ description: 'This exchange has already been completed or cancelled.', variant: 'danger' })]]);
      expect(mockRefresh).toHaveBeenCalledTimes(1);
      expect(mockDismissTo).not.toHaveBeenCalled();
    });

    // The answer was lost: the server no longer opens the exchange to them, so it did work.
    it('leaves and says it worked when no answer came and the exchange can no longer be opened', async () => {
      mockDecline.mockRejectedValueOnce(new ApiResponseError(0, 'Network error'));
      const screen = show({ can_decline: true });
      await act(async () => fireEvent.press(screen.getByText('Decline exchange')));
      // A read that overtook the decline still shows the exchange.
      mockUseApi.mockReturnValue({ data: { data: { ...baseExchange, can_decline: true } }, isLoading: false, error: null, errorStatus: null, refresh: mockRefresh });
      screen.rerender(<GroupExchangeDetailScreen />);
      expect(mockDismissTo).not.toHaveBeenCalled();
      mockUseApi.mockReturnValue({ data: null, isLoading: false, error: 'Forbidden', errorStatus: 403, refresh: mockRefresh });
      screen.rerender(<GroupExchangeDetailScreen />);
      expect(mockDismissTo.mock.calls).toEqual([[LIST]]);
      expect(toast()).toHaveBeenLastCalledWith({ title: 'Exchange declined. You are no longer in it.', variant: 'success' });
    });

    it.each([[403, 403], [0, 401]])('does not say it worked when declining answered %i and reading it answers %i', async (declining, reading) => {
      mockDecline.mockRejectedValueOnce(new ApiResponseError(declining, 'No'));
      const screen = show({ can_decline: true });
      await act(async () => fireEvent.press(screen.getByText('Decline exchange')));
      mockUseApi.mockReturnValue({ data: null, isLoading: false, error: 'Forbidden', errorStatus: reading, refresh: mockRefresh });
      screen.rerender(<GroupExchangeDetailScreen />);
      expect(mockDismissTo).not.toHaveBeenCalled();
    });

    it.each([false, true])('does nothing on screen once the page is gone (failure=%s)', async (failure) => {
      let accept!: (value: unknown) => void;
      let refuse!: (error: Error) => void;
      mockDecline.mockImplementationOnce(() => new Promise((resolve, reject) => { accept = resolve; refuse = reject; }));
      const screen = show({ can_decline: true });
      fireEvent.press(screen.getByText('Decline exchange'));
      screen.unmount();
      await act(async () => { if (failure) refuse(new Error('Late')); else accept({ data: { declined: true } }); });
      expect(mockDismissTo).not.toHaveBeenCalled();
      expect(mockRefresh).not.toHaveBeenCalled();
      expect(toast()).not.toHaveBeenCalled();
    });

    // A notification opened while the request was on its way must not be closed under the reader.
    it('waits to leave until a page opened on top of it is closed', async () => {
      let accept!: (value: unknown) => void;
      mockDecline.mockImplementationOnce(() => new Promise((resolve) => { accept = resolve; }));
      const screen = show({ can_decline: true });
      const blur = mockFocus!() as () => void;
      fireEvent.press(screen.getByText('Decline exchange'));
      blur();
      await act(async () => accept({ data: { declined: true } }));
      expect(mockDismissTo).not.toHaveBeenCalled();
      act(() => { mockFocus!(); });
      expect(mockDismissTo.mock.calls).toEqual([[LIST]]);
      expect(mockRefresh).not.toHaveBeenCalled();
    });
  });

  describe('notices from the server', () => {
    const declined = 'No longer in this exchange because they declined: Rory. Check the people and the hours before it goes ahead.';
    const short = 'Not enough time credits yet to pay their share: Ben. The exchange can still go ahead.';
    const ownShort = 'You do not have enough time credits yet to pay your share.';
    const paying = baseExchange.participants.map(p => ({ ...p, confirmed: false, role: p.user_id === 7 ? 'provider' : 'receiver' }));

    it('shows who declined and who is short with what happens next, and stops nothing', async () => {
      const screen = show({ status: 'draft', participants: unconfirmed, declined_notice: declined, credit_warning: ownShort });
      await act(async () => {});
      const next = within(screen.getByTestId('group-exchange-next'));
      expect(next.getByText(declined)).toBeTruthy();
      expect(next.getByText(ownShort)).toBeTruthy();
      await act(async () => fireEvent.press(screen.getByText('Start exchange')));
      expect(mockStart).toHaveBeenCalledWith(42, 'reviewed-terms');
    });

    it('does not stop Complete', async () => {
      const screen = show({ participants: baseExchange.participants.map(p => ({ ...p, confirmed: true })), credit_warning: short });
      expect(screen.getByText(short)).toBeTruthy();
      await act(async () => fireEvent.press(screen.getByText('Complete exchange')));
      expect(mockCompleteGroupExchange).toHaveBeenCalledWith(42);
    });

    it.each([{}, { declined_notice: null, credit_warning: null, can_decline: false }])('shows none when there is nothing to say, or an older server says nothing', (fields) => {
      expect(show(fields).queryByTestId('group-exchange-notice')).toBeNull();
    });

    it('brings a warning that comes with Start into view', async () => {
      const scrollTo = jest.spyOn(ScrollView.prototype as unknown as { scrollTo: () => void }, 'scrollTo').mockImplementation(() => undefined);
      mockStart.mockResolvedValue({ data: { ...baseExchange, credit_warning: short } });
      const screen = show({ status: 'draft', participants: unconfirmed, credit_warning: null });
      await act(async () => {});
      fireEvent(screen.getByTestId('group-exchange-next'), 'layout', { nativeEvent: { layout: { x: 0, y: 240, width: 300, height: 200 } } });
      await act(async () => fireEvent.press(screen.getByText('Start exchange')));
      expect(mockRefresh).toHaveBeenCalledTimes(1);
      expect(scrollTo.mock.calls).toEqual([[{ y: 240, animated: true }]]);
      scrollTo.mockRestore();
    });

    it('says before Start where such a warning will appear, whether or not anyone is short', async () => {
      const screen = show({ status: 'draft', participants: unconfirmed });
      await act(async () => {});
      await act(async () => fireEvent.press(screen.getByText('Start exchange')));
      expect(mockConfirmCalls[0]?.message).toContain('If someone does not have enough credits to pay, you will see it on this screen once everyone has been asked to confirm.');
    });

    it('repeats it in the Confirm question to someone who pays, and lets them confirm', async () => {
      mockUserId = 8;
      const screen = show({ participants: paying, credit_warning: ownShort });
      await act(async () => fireEvent.press(screen.getByText('Confirm hours')));
      expect(mockConfirmCalls[0]?.message).toContain(ownShort);
      expect(mockConfirmGroupExchange).toHaveBeenCalledTimes(1);
    });

    it('leaves it out of the Confirm question to an organiser who only gives time', async () => {
      const screen = show({ participants: paying, credit_warning: short });
      await act(async () => fireEvent.press(screen.getByText('Confirm hours')));
      expect(mockConfirmCalls[0]?.message).not.toContain(short);
    });
  });

  // Each change to the people wipes the confirmations already given, without telling anyone.
  it('does not offer to change the people once it has started', () => {
    const screen = show({});
    expect(screen.queryByText('Add people')).toBeNull();
    expect(screen.queryByLabelText(/^Remove /)).toBeNull();
    expect(screen.queryByText('Start exchange')).toBeNull();
  });

  it('says who has still to confirm', () => {
    const screen = show({ participants: [{ ...baseExchange.participants[0], confirmed: true }, { ...baseExchange.participants[1], confirmed: false }] });
    expect(screen.getByText('Still to confirm: Ben Jones')).toBeTruthy();
    expect(screen.getByText('You have confirmed your hours.')).toBeTruthy();
  });

  it('shows both what the viewer earns and what they pay when they do both', () => {
    const me = { ...baseExchange.participants[0], confirmed: false };
    const screen = show({
      participants: [me, { ...me, id: 3, role: 'receiver' }, baseExchange.participants[1]],
      calculated_split: [{ user_id: 7, role: 'provider', hours: 3 }, { user_id: 7, role: 'receiver', hours: 1 }, { user_id: 8, role: 'receiver', hours: 2 }],
    });
    expect(screen.getByText('You will earn 3 hours')).toBeTruthy();
    expect(screen.getByText('You will pay 1 hour')).toBeTruthy();
  });

  it('speaks of a completed exchange in the past', () => {
    const screen = show({ status: 'completed', completed_at: '2026-05-03 10:00:00', participants: baseExchange.participants.map(p => ({ ...p, confirmed: true })) });
    expect(screen.getByText('What everyone earned or paid')).toBeTruthy();
    expect(screen.getByText('Ben Jones paid 2 hours')).toBeTruthy();
    expect(screen.getByText('You earned 2 hours')).toBeTruthy();
    expect(screen.getByText(/^Completed on .*2026\. The hours have been earned and paid\.$/)).toBeTruthy();
    expect(screen.queryByText(/will earn|will pay/)).toBeNull();
  });

  it('promises no hours on a cancelled exchange', () => {
    const screen = show({ status: 'cancelled' });
    expect(screen.getByText('This exchange was cancelled. No hours were earned or paid.')).toBeTruthy();
    expect(screen.queryByText(/2 hours/)).toBeNull();
    expect(screen.getByText('Ben Jones')).toBeTruthy();
    expect(screen.queryByText(/confirmed/i)).toBeNull();
  });

  it('opens a person from the list, but not the viewer', () => {
    const screen = show({});
    fireEvent.press(screen.getByLabelText(/^Ben Jones pays 2 hours/));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '8' } });
    fireEvent.press(screen.getByLabelText(/^Alice Smith \(you\)/));
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['VETTING_REQUIRED', 403, /without a coordinator’s help/],
    ['SAFEGUARDING_POLICY_UNAVAILABLE', 503, /^We cannot check this right now/],
    ['BLOCKED', 403, 'This exchange is not possible with these people.'],
  ])('explains a %s refusal instead of saying "try again"', async (code, status, message) => {
    mockConfirmGroupExchange.mockRejectedValueOnce(new ApiResponseError(status, 'x'.repeat(300), undefined, code));
    const toast = jest.requireMock('@/components/ui/AppToast').useAppToast().show;
    toast.mockClear();
    const screen = show({});
    await act(async () => fireEvent.press(screen.getByText('Confirm hours')));
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger', description: typeof message === 'string' ? message : expect.stringMatching(message) }));
  });
});
