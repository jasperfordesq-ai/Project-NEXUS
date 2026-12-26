// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

const mockParams = jest.fn();
const mockPush = jest.fn();
let mockOff: string[] = [];
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: { push: (...args: unknown[]) => mockPush(...args), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams(),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

/** The real English wording, so a kind or status with no name of its own fails here. */
jest.mock('react-i18next', () => {
  const catalogues: Record<string, unknown> = {
    wallet: require('../../locales/en/wallet.json'),
    common: require('../../locales/en/common.json'),
  };
  const t = (key: string, options: Record<string, unknown> = {}) => {
    const [namespace, path] = key.includes(':') ? key.split(':') : ['wallet', key];
    const find = (at: string) => at.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalogues[namespace]);
    const text = (options.count === 1 ? find(`${path}_one`) : undefined) ?? find(path);
    return typeof text === 'string' ? text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name] ?? '')) : `MISSING ${key}`;
  };
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({
    tenant: { slug: 'hour-timebank' },
    hasFeature: (name: string) => !mockOff.includes(name),
    hasModule: (name: string) => !mockOff.includes(name),
  }),
  usePrimaryColor: () => '#2563eb',
}));

const mockUseApi = jest.fn();
jest.mock('@/lib/hooks/useApi', () => ({ useApi: (...args: unknown[]) => mockUseApi(...args) }));
jest.mock('@/lib/api/wallet', () => ({ getWalletTransaction: jest.fn() }));
jest.mock('@/components/ui/AppTopBar', () => 'View');
jest.mock('@/components/ui/Avatar', () => 'Avatar');
jest.mock('@/components/ui/LoadingSpinner', () => () => null);

import WalletTransactionScreen from './wallet-transaction';

/** Copied from the live endpoint on 2026-08-23. Note `avatar`, not `avatar_url`. */
const realTransaction = {
  id: 270,
  type: 'credit' as const,
  status: 'completed',
  amount: 1,
  description: 'Time credit transfer',
  transaction_type: 'transfer',
  sender: { id: 674, name: 'E2E UserA', avatar: null },
  receiver: { id: 675, name: 'E2E UserB', avatar: null },
  other_user: { id: 674, name: 'E2E UserA', avatar: '/a.jpg' },
  balance_after: null,
  created_at: '2026-08-22T07:26:55+00:00',
};

function show(overrides: Record<string, unknown> = {}, state: Record<string, unknown> = {}) {
  mockUseApi.mockReturnValue({ data: { data: { ...realTransaction, ...overrides } }, isLoading: false, error: null, errorStatus: null, refresh: jest.fn(), ...state });
  return render(<WalletTransactionScreen />);
}
function fail(error: string | null, errorStatus: number | null, refresh = jest.fn()) {
  mockUseApi.mockReturnValue({ data: null, isLoading: false, error, errorStatus, refresh });
  return render(<WalletTransactionScreen />);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockOff = [];
  mockParams.mockReturnValue({ id: '270' });
});

describe('WalletTransactionScreen', () => {
  it('shows received and sent credits with their direction', () => {
    const received = show();
    expect(received.getByText('Received')).toBeTruthy();
    expect(received.getByTestId('transaction-amount').props.children).toBe('+1h');
    expect(received.getByTestId('transaction-amount').props.accessibilityLabel).toBe('1 hour');
    expect(received.getByLabelText('From: E2E UserA')).toBeTruthy();
    const sent = show({ type: 'debit' });
    expect(sent.getByText('Sent')).toBeTruthy();
    expect(sent.getByTestId('transaction-amount').props.children).toBe('-1h');
    expect(sent.getByLabelText('To: E2E UserA')).toBeTruthy();
  });

  it.each([
    ['admin_grant', 'Change made by an administrator'],
    ['community_delivery', 'Community delivery'],
    ['event_attendance_reward', 'Event attendance'],
    ['marketplace_refund', 'Marketplace refund'],
    ['a_kind_from_the_future', 'Other'],
  ])('names the kind %s in words', (kind, words) => {
    const ui = show({ transaction_type: kind });
    expect(ui.getByLabelText(`Kind: ${words}`)).toBeTruthy();
    expect(ui.queryByText(kind)).toBeNull();
  });

  it('says what an exchange was for, and opens it', () => {
    // An older server sends only its own label.
    const ui = show({ transaction_type: 'exchange', description: 'Exchange #44 for listing: Tutoring' });
    expect(ui.getByText('Tutoring')).toBeTruthy();
    expect(ui.queryByText(/#44/)).toBeNull();
    fireEvent.press(ui.getByTestId('wallet-transaction-exchange'));
    // Not `exchange-detail`: that screen is a listing.
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/exchange-request-detail', params: { id: '44' } });
  });

  it('opens a group exchange on its own screen, and calls it one', () => {
    const ui = show({ transaction_type: 'exchange', subject: 'Garden day', related: { type: 'group_exchange', id: 9 } });
    expect(ui.getByLabelText('Kind: Group exchange')).toBeTruthy();
    fireEvent.press(ui.getByTestId('wallet-transaction-exchange'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/group-exchange-detail', params: { id: '9' } });
  });

  it('offers no exchange the community has switched off', () => {
    mockOff = ['exchange_workflow', 'group_exchanges'];
    expect(show({ transaction_type: 'exchange', related: { type: 'exchange', id: 9 } }).queryByTestId('wallet-transaction-exchange')).toBeNull();
    expect(show({ transaction_type: 'exchange', related: { type: 'group_exchange', id: 9 } }).queryByTestId('wallet-transaction-exchange')).toBeNull();
  });

  it('leads to the member’s profile and to a message', () => {
    const ui = show();
    fireEvent.press(ui.getByTestId('wallet-transaction-profile'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/(modals)/member-profile', params: { id: '674' } });
    fireEvent.press(ui.getByTestId('wallet-transaction-message'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/(modals)/thread', params: { recipientId: '674' } });
  });

  it.each([
    ['the server says there is no profile', { other_user: { ...realTransaction.other_user, profile_available: false } }],
    ['the credits came from the system', { other_user: { id: 0, name: 'System' } }],
    ['the member belongs to another community', { transaction_type: 'federation' }],
  ])('offers neither when %s', (_why, overrides) => {
    const ui = show(overrides);
    expect(ui.queryByTestId('wallet-transaction-profile')).toBeNull();
    expect(ui.queryByTestId('wallet-transaction-message')).toBeNull();
  });

  it('offers no message when messages are switched off', () => {
    mockOff = ['direct_messaging'];
    const ui = show();
    expect(ui.getByTestId('wallet-transaction-profile')).toBeTruthy();
    expect(ui.queryByTestId('wallet-transaction-message')).toBeNull();
  });

  it('shows the photo, and no balance the server does not record', () => {
    const ui = show({ balance_after: 23 });
    expect(ui.UNSAFE_getByType('Avatar' as never).props.uri).toBe('/a.jpg');
    expect(ui.queryByText(/23/)).toBeNull();
    expect(ui.getByLabelText('Reference number: 270')).toBeTruthy();
  });

  it('accepts a negative id, which addresses a cross-community transaction, and does not print it', () => {
    mockParams.mockReturnValue({ id: '-14' });
    const ui = show({ id: -14, transaction_type: 'federation', other_user: { id: 0, name: 'Maria' }, federation: { partner_id: 3, partner_name: 'Bristol Timebank' } });
    expect(ui.getByText('Maria (Bristol Timebank)')).toBeTruthy();
    expect(ui.queryByText(/-14/)).toBeNull();
    expect(mockUseApi).toHaveBeenCalledWith(expect.any(Function), [-14], { enabled: true });
  });

  it('does not call a lost connection "could not be found"', () => {
    const refresh = jest.fn();
    const ui = fail('Network error', 0, refresh);
    expect(ui.queryByText('That transaction could not be found.')).toBeNull();
    expect(ui.getByText('We could not load this transaction')).toBeTruthy();
    expect(ui.getByText('Network error')).toBeTruthy();
    fireEvent.press(ui.getByText('Retry'));
    expect(refresh).toHaveBeenCalled();
  });

  it('says a transaction that is not theirs is unavailable, with no dead Retry', () => {
    const ui = fail('Forbidden', 403);
    expect(ui.getByTestId('wallet-transaction-refused')).toBeTruthy();
    expect(ui.queryByText('Retry')).toBeNull();
  });

  it('says a link without a number was not found', () => {
    mockParams.mockReturnValue({ id: 'abc' });
    const ui = fail(null, null);
    expect(ui.getByText('That transaction could not be found.')).toBeTruthy();
    expect(ui.queryByText('Retry')).toBeNull();
  });

  it('keeps the transaction on screen when a refresh fails', () => {
    const ui = show({}, { error: 'Network error' });
    expect(ui.getByTestId('transaction-amount')).toBeTruthy();
    expect(ui.getByText('Couldn’t refresh')).toBeTruthy();
  });
});
