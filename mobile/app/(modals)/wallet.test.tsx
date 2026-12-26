// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { RefreshControl } from 'react-native';
import * as Haptics from 'expo-haptics';
import * as SecureStore from 'expo-secure-store';

import { ApiResponseError } from '@/lib/api/client';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

const mockSearchParams = jest.fn((): Record<string, string | undefined> => ({}));
const mockSetParams = jest.fn();
const mockPush = jest.fn();
let mockUserId = 1;
let mockTenantSlug = 'hour-timebank';
let mockOff: string[] = [];
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: mockUserId } }) }));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: { push: (...args: unknown[]) => mockPush(...args), setParams: (...args: unknown[]) => mockSetParams(...args), replace: jest.fn(), back: jest.fn() },
  useLocalSearchParams: () => mockSearchParams(),
  useNavigation: () => ({ setOptions: jest.fn() }),
}));

/** The real English wording, so a key that does not exist fails here rather than on a phone. */
jest.mock('react-i18next', () => {
  const catalogues: Record<string, unknown> = {
    wallet: require('../../locales/en/wallet.json'),
    common: require('../../locales/en/common.json'),
  };
  const find = (key: string): unknown => {
    const [namespace, path] = key.includes(':') ? key.split(':') : ['wallet', key];
    return path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalogues[namespace]);
  };
  const t = (key: string, options: Record<string, unknown> = {}) => {
    const text = (options.count === 1 ? find(`${key}_one`) : undefined) ?? find(key);
    return typeof text === 'string' ? text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(options[name] ?? '')) : `MISSING ${key}`;
  };
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({
    tenant: { slug: mockTenantSlug },
    hasFeature: (name: string) => !mockOff.includes(name),
    hasModule: (name: string) => !mockOff.includes(name),
  }),
}));

interface QueryState { data: unknown; isLoading: boolean; error: string | null; refresh: jest.Mock }
const mockQueries: Record<string, QueryState> = {};
/** Each query is recognised by what it asks for, so adding one cannot shift the others. */
jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (ask: () => string, _deps: unknown, options?: { enabled?: boolean }) => (
    options?.enabled === false ? { data: null, isLoading: false, error: null, refresh: jest.fn() } : mockQueries[ask()]
  ),
}));
const mockGetTransactions = jest.fn();
jest.mock('@/lib/api/wallet', () => ({
  getWalletBalance: () => 'balance',
  getCommunityFundBalance: () => 'fund',
  getWalletConfig: () => 'config',
  getWalletTransactions: (...args: unknown[]) => mockGetTransactions(...args),
  donateWalletCredits: jest.fn(),
  searchWalletUsers: jest.fn(),
  transferWalletCredits: jest.fn(),
}));
jest.mock('@/lib/api/members', () => ({ getMember: jest.fn() }));

const mockAssertCurrent = jest.fn(async () => undefined);
jest.mock('@/lib/api/client', () => ({
  ...jest.requireActual('@/lib/api/client'),
  authenticatedApiIdentity: jest.fn(async () => ({ token: 'token', tenantSlug: 'hour-timebank', assertCurrent: () => mockAssertCurrent() })),
}));

const mockStorage = new Map<string, string>();
jest.mock('@/lib/storage', () => ({
  storage: {
    get: jest.fn(async (key: string) => (key === 'user_data' ? JSON.stringify({ id: 1 }) : 'hour-timebank')),
    getJson: jest.fn(async () => ({ id: 1 })),
  },
}));
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => { mockStorage.set(key, value); }),
  deleteItemAsync: jest.fn(async (key: string) => { mockStorage.delete(key); }),
}));

jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA256' },
  digestStringAsync: async (_algorithm: unknown, text: string) => require('crypto').createHash('sha256').update(text).digest('hex'),
}));

const mockToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast, hide: jest.fn(), isToastVisible: false }) }));
jest.mock('@/components/ui/Avatar', () => 'Avatar');
jest.mock('@/components/ui/AppTopBar', () => 'AppTopBar');
jest.mock('@/components/ui/ConfirmDialog', () => {
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ visible, title, message, confirmLabel, confirmTestID, onConfirm }: Record<string, unknown>) => (visible ? (
      <View>
        <Text>{title as string}</Text>
        <Text>{message as string}</Text>
        <Pressable testID={confirmTestID as string} onPress={onConfirm as () => void}><Text>{confirmLabel as string}</Text></Pressable>
      </View>
    ) : null),
  };
});
jest.mock('@/components/ui/BottomSheet', () => {
  const { Pressable, Text, View } = require('react-native');
  return ({ children, visible, title, footer, onClose, dismissible, testID }: Record<string, unknown>) => (visible ? (
    <View testID={testID as string} accessibilityHint={dismissible === false ? 'locked' : 'open'}>
      <Text>{title as string}</Text>
      <Pressable testID="sheet-dismiss" onPress={onClose as () => void} />
      {children as React.ReactNode}
      {footer as React.ReactNode}
    </View>
  ) : null);
});

import WalletModal from './wallet';
import { donateWalletCredits, searchWalletUsers, transferWalletCredits } from '@/lib/api/wallet';
import { getMember } from '@/lib/api/members';
import * as walletOperations from '@/lib/walletOperation';

const ok = (data: unknown): QueryState => ({ data: { data }, isLoading: false, error: null, refresh: jest.fn() });
const credit = {
  id: 101, type: 'credit', amount: 2.5, description: 'Exchange #44 for listing: Tutoring session', status: 'completed',
  transaction_type: 'exchange', created_at: '2026-02-14T10:00:00Z', other_user: { id: 5, name: 'Bob', avatar: '/bob.jpg' },
};
const debit = {
  id: 102, type: 'debit', amount: 1, description: 'Garden help', status: 'completed', transaction_type: 'transfer',
  created_at: '2026-02-15T12:00:00Z', other_user: { id: 6, name: 'Carol', avatar: null },
};
const page = (rows: unknown[], cursor: string | null = null) => ({ data: rows, meta: { per_page: 20, has_more: cursor !== null, ...(cursor ? { cursor } : {}) } });

beforeEach(() => {
  jest.clearAllMocks();
  mockStorage.clear();
  mockUserId = 1;
  mockTenantSlug = 'hour-timebank';
  mockOff = [];
  mockSearchParams.mockReset().mockReturnValue({});
  mockAssertCurrent.mockReset().mockResolvedValue(undefined);
  mockQueries.balance = ok({ balance: 12.25, total_earned: 20, total_spent: 7.75, pending_in: 0, pending_out: 0 });
  mockQueries.fund = ok({ balance: 3, total_deposited: 5, total_donated: 2 });
  mockQueries.config = ok({ max_transfer: 8 });
  mockGetTransactions.mockReset().mockResolvedValue(page([]));
  jest.mocked(transferWalletCredits).mockReset().mockResolvedValue({ success: true } as never);
  jest.mocked(donateWalletCredits).mockReset().mockResolvedValue({ success: true } as never);
  jest.mocked(searchWalletUsers).mockReset().mockResolvedValue({ data: { users: [] } } as never);
  jest.mocked(getMember).mockReset().mockResolvedValue({ data: { id: 260, name: 'Jasper', avatar: '/jasper.jpg' } } as never);
});

async function renderWallet() {
  const ui = render(<WalletModal />);
  await act(async () => {});
  return ui;
}

const settle = () => act(async () => {});

describe('the page', () => {
  it('shows the exact balance and what was received and sent', async () => {
    const ui = await renderWallet();
    expect(ui.getByTestId('wallet-balance').props.children).toBe('12.25');
    expect(ui.getByText('Received 20 hours · Sent 7.75 hours')).toBeTruthy();
    expect(ui.queryByTestId('wallet-pending')).toBeNull();
  });

  it('names the direction of pending credits and never adds the two together', async () => {
    mockQueries.balance = ok({ balance: 5, pending_in: 7, pending_out: 4 });
    const ui = await renderWallet();
    expect(ui.getByText('7 hours coming in · 4 hours going out')).toBeTruthy();
    expect(ui.queryByText(/11/)).toBeNull();
  });

  it('writes one hour in the singular', async () => {
    mockQueries.balance = ok({ balance: 1, total_earned: 1, total_spent: 0 });
    const ui = await renderWallet();
    expect(ui.getByText('hour')).toBeTruthy();
    expect(ui.getByText('Received 1 hour · Sent 0 hours')).toBeTruthy();
  });

  it('says so when the balance could not be loaded, and lets the member try again', async () => {
    mockQueries.balance = { data: null, isLoading: false, error: 'Network error', refresh: jest.fn() };
    const ui = await renderWallet();
    expect(ui.getByText('We could not load your balance.')).toBeTruthy();
    fireEvent.press(ui.getByTestId('wallet-balance-retry'));
    expect(mockQueries.balance.refresh).toHaveBeenCalled();
    // The rest of the page does not depend on it.
    expect(ui.getByText('Transactions')).toBeTruthy();
  });

  it('keeps the page and what was typed when a refresh fails', async () => {
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-send'));
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '2');
    mockQueries.balance = { ...mockQueries.balance, error: 'Network error' };
    ui.rerender(<WalletModal />);
    expect(ui.getByTestId('wallet-balance')).toBeTruthy();
    expect(ui.getByText('Couldn’t refresh')).toBeTruthy();
    expect(ui.getByTestId('wallet-amount').props.value).toBe('2');
  });

  it('opens the statement, the pass and help', async () => {
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-link-venue-pass'));
    expect(mockPush).toHaveBeenLastCalledWith('/(modals)/venue-pass');
    fireEvent.press(ui.getByTestId('wallet-link-help'));
    expect(mockPush).toHaveBeenLastCalledWith({ pathname: '/(modals)/help-guide', params: { section: 'wallet' } });
    fireEvent.press(ui.getByTestId('wallet-link-statement'));
    expect(ui.getByTestId('wallet-statement-sheet')).toBeTruthy();
  });

  it('offers no pass when the community has no partner venues', async () => {
    mockOff = ['partner_venues'];
    const ui = await renderWallet();
    expect(ui.queryByTestId('wallet-link-venue-pass')).toBeNull();
  });

  it('never shows a fund it could not load as empty', async () => {
    mockQueries.fund = { data: null, isLoading: false, error: 'Network error', refresh: jest.fn() };
    const ui = await renderWallet();
    expect(ui.getByText('We could not load the fund.')).toBeTruthy();
    expect(ui.queryByText(/0 hours for community support/)).toBeNull();
    fireEvent.press(ui.getByTestId('wallet-fund-retry'));
    expect(mockQueries.fund.refresh).toHaveBeenCalled();
  });

  it('does not offer to send or donate credits a member does not have', async () => {
    mockQueries.balance = ok({ balance: 0 });
    const ui = await renderWallet();
    for (const id of ['wallet-send', 'wallet-donate', 'wallet-fund-donate']) {
      expect(ui.getByTestId(id).props.accessibilityState?.disabled).toBe(true);
    }
    expect(ui.getByText(/You have no credits to send yet/)).toBeTruthy();
  });

  it('refreshes everything on the page, and keeps the indicator until all of it has arrived', async () => {
    mockGetTransactions.mockResolvedValue(page([debit]));
    const ui = await renderWallet();
    const control = () => ui.UNSAFE_getByType(RefreshControl).props as { refreshing: boolean; onRefresh: () => void };
    let finish!: (value: unknown) => void;
    mockGetTransactions.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    await act(async () => control().onRefresh());
    expect(mockQueries.balance.refresh).toHaveBeenCalled();
    expect(mockQueries.fund.refresh).toHaveBeenCalled();
    expect(control().refreshing).toBe(true);
    // Rows stay while the new ones are on their way.
    expect(ui.getByText('Garden help')).toBeTruthy();
    await act(async () => finish(page([debit])));
    expect(control().refreshing).toBe(false);
  });
});

describe('history', () => {
  it('gives each row a plain title, a name, a photo and a signed amount', async () => {
    mockGetTransactions.mockResolvedValue(page([credit, debit]));
    const ui = await renderWallet();
    expect(ui.getByText('Tutoring session')).toBeTruthy();
    expect(ui.queryByText(/Exchange #44/)).toBeNull();
    expect(ui.getByText('+2.5h')).toBeTruthy();
    expect(ui.getByText('-1h')).toBeTruthy();
    expect(ui.UNSAFE_getAllByType('Avatar' as never)[0].props.uri).toBe('/bob.jpg');
  });

  it('reads the whole row to a screen reader', async () => {
    mockGetTransactions.mockResolvedValue(page([credit, { ...debit, status: 'cancelled' }]));
    const ui = await renderWallet();
    expect(ui.getByLabelText(/^2\.5 hours received from Bob\. Tutoring session\. .*2026$/)).toBeTruthy();
    expect(ui.getByLabelText(/^1 hour sent to Carol\. Garden help\. .*2026\. Cancelled$/)).toBeTruthy();
  });

  it('opens the transaction', async () => {
    mockGetTransactions.mockResolvedValue(page([credit]));
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-transaction-101'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/wallet-transaction', params: { id: '101' } });
  });

  it('names the partner community on credits from another one', async () => {
    mockGetTransactions.mockResolvedValue(page([{
      ...credit, id: -12, source: 'federation', transaction_type: 'federation', description: 'Partner support',
      other_user: { id: 0, name: 'Maria' }, federation: { partner_name: 'TimeOverflow' },
    }]));
    const ui = await renderWallet();
    expect(ui.getByText(/^Maria \(TimeOverflow\) · /)).toBeTruthy();
  });

  it('asks the server for received credits instead of sorting the rows it happens to have', async () => {
    mockGetTransactions.mockImplementation(async (_cursor: unknown, _size: unknown, type: string) => page(type === 'received' ? [credit] : [debit]));
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-filter-received'));
    // Rows of the other filter are not left under this one while it loads.
    expect(ui.queryByText('Garden help')).toBeNull();
    await settle();
    expect(mockGetTransactions).toHaveBeenLastCalledWith(undefined, 20, 'received');
    expect(ui.getByText('Tutoring session')).toBeTruthy();
    expect(ui.getByTestId('wallet-filter-received').props.accessibilityState?.selected).toBe(true);
  });

  it('loads the next page of the chosen filter, and stops when the server says it has ended', async () => {
    mockGetTransactions.mockResolvedValueOnce(page([debit], 'next')).mockResolvedValueOnce(page([credit]));
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-load-more'));
    await settle();
    expect(mockGetTransactions).toHaveBeenLastCalledWith('next', 20, 'all');
    expect(ui.getByText('Tutoring session')).toBeTruthy();
    expect(ui.queryByTestId('wallet-load-more')).toBeNull();
  });

  it('says so when the history could not be loaded, rather than that it is empty', async () => {
    mockGetTransactions.mockRejectedValue(new ApiResponseError(403, 'Not today'));
    const ui = await renderWallet();
    expect(ui.getByText('We could not load your transactions')).toBeTruthy();
    expect(ui.queryByText('No transactions yet')).toBeNull();
    mockGetTransactions.mockResolvedValue(page([debit]));
    fireEvent.press(ui.getByTestId('wallet-history-retry'));
    await settle();
    expect(ui.getByText('Garden help')).toBeTruthy();
  });

  it('survives an answer that is not a list', async () => {
    mockGetTransactions.mockResolvedValue({ data: { unexpected: true }, meta: {} });
    const ui = await renderWallet();
    expect(ui.getByText('No transactions yet')).toBeTruthy();
  });

  it('gives an empty history and an empty filter each a next step', async () => {
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-browse-offers'));
    expect(mockPush).toHaveBeenCalledWith('/(tabs)/exchanges');
    fireEvent.press(ui.getByTestId('wallet-filter-sent'));
    await settle();
    expect(ui.getByText('No credits sent yet')).toBeTruthy();
    fireEvent.press(ui.getByTestId('wallet-show-all'));
    await settle();
    expect(ui.getByText('No transactions yet')).toBeTruthy();
  });

  it('offers Pending only while something is, and goes back to All when the last one settles', async () => {
    const ui = await renderWallet();
    expect(ui.queryByTestId('wallet-filter-pending')).toBeNull();
    mockQueries.balance = ok({ balance: 5, pending_in: 7 });
    ui.rerender(<WalletModal />);
    fireEvent.press(ui.getByTestId('wallet-filter-pending'));
    await settle();
    expect(mockGetTransactions).toHaveBeenLastCalledWith(undefined, 20, 'pending');
    mockQueries.balance = ok({ balance: 12, pending_in: 0 });
    ui.rerender(<WalletModal />);
    await settle();
    expect(ui.getByTestId('wallet-filter-all').props.accessibilityState?.selected).toBe(true);
  });
});

describe('choosing who to send to', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const bob = { id: 43, name: 'Bob', username: 'bob-j', avatar: '/bob.jpg' };
  const openSend = async () => {
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-send'));
    return ui;
  };
  const wait = (ms = 400) => act(async () => { jest.advanceTimersByTime(ms); });

  it('searches as the member types, once they pause, from two letters', async () => {
    jest.mocked(searchWalletUsers).mockResolvedValue({ data: { users: [bob] } } as never);
    const ui = await openSend();
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'B');
    await wait();
    expect(searchWalletUsers).not.toHaveBeenCalled();
    expect(ui.getByText('Type at least 2 letters.')).toBeTruthy();
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'Bo');
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'Bob');
    await wait();
    expect(jest.mocked(searchWalletUsers).mock.calls).toEqual([['Bob', 10]]);
    expect(ui.getByText('1 member found')).toBeTruthy();
    expect(ui.getByTestId('wallet-recipient-search').props.autoCorrect).toBe(false);
  });

  it('keeps the answer when the keyboard repeats the same words on Search', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(searchWalletUsers).mockReturnValue(new Promise((resolve) => { finish = resolve; }) as never);
    const ui = await openSend();
    const field = () => ui.getByTestId('wallet-recipient-search');
    fireEvent.changeText(field(), 'Bob');
    fireEvent(field(), 'submitEditing');
    // Android sends the text again as the Search key is pressed.
    fireEvent.changeText(field(), 'Bob ');
    await wait();
    await act(async () => finish({ data: { users: [bob] } }));
    expect(searchWalletUsers).toHaveBeenCalledTimes(1);
    expect(ui.getByTestId('wallet-recipient-43')).toBeTruthy();
  });

  it('drops an answer to an earlier search', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(searchWalletUsers)
      .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }) as never)
      .mockResolvedValueOnce({ data: { users: [bob] } } as never);
    const ui = await openSend();
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'Alice');
    await wait();
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'Bob');
    await wait();
    await act(async () => finish({ data: { users: [{ id: 42, name: 'Alice' }] } }));
    expect(ui.queryByTestId('wallet-recipient-42')).toBeNull();
    expect(ui.getByTestId('wallet-recipient-43')).toBeTruthy();
  });

  it('says when nobody was found, and when the search itself failed', async () => {
    const ui = await openSend();
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'Zed');
    await wait();
    expect(ui.getByText('Nobody found for “Zed”. Check the spelling or try another name.')).toBeTruthy();
    jest.mocked(searchWalletUsers).mockRejectedValueOnce(new Error('offline'));
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'Zoe');
    await wait();
    expect(ui.queryByTestId('wallet-recipient-nobody')).toBeNull();
    jest.mocked(searchWalletUsers).mockResolvedValueOnce({ data: { users: [bob] } } as never);
    fireEvent.press(ui.getByTestId('wallet-recipient-retry'));
    await settle();
    expect(ui.getByTestId('wallet-recipient-43')).toBeTruthy();
  });

  it('replaces the list with the chosen person, and tells people with the same name apart', async () => {
    jest.mocked(searchWalletUsers).mockResolvedValue({ data: { users: [
      { id: 43, name: 'Mary', username: 'mary-gardens' }, { id: 44, name: 'Mary', username: 'mary-repairs' },
    ] } } as never);
    const ui = await openSend();
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'Mary');
    await wait();
    expect(ui.getByLabelText('Mary, @mary-gardens')).toBeTruthy();
    fireEvent.press(ui.getByLabelText('Mary, @mary-repairs'));
    expect(ui.queryByTestId('wallet-recipient-43')).toBeNull();
    expect(ui.getByLabelText('Sending to: Mary (@mary-repairs)')).toBeTruthy();
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '0.25');
    fireEvent.press(ui.getByTestId('wallet-action-submit'));
    expect(ui.getByText('You are about to send 0.25 hours to Mary (@mary-repairs). This cannot be undone.')).toBeTruthy();
    fireEvent.press(ui.getByTestId('wallet-recipient-change'));
    expect(ui.getByTestId('wallet-recipient-search')).toBeTruthy();
  });

  it.each(['success', 'failure'])('keeps a person chosen by hand after a late %s about the link’s', async (outcome) => {
    let finish!: (value: unknown) => void;
    jest.mocked(getMember).mockReturnValueOnce(new Promise((resolve, reject) => { finish = outcome === 'success' ? resolve : reject; }) as never);
    jest.mocked(searchWalletUsers).mockResolvedValue({ data: { users: [bob] } } as never);
    mockSearchParams.mockReturnValue({ to: '260' });
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-recipient-change'));
    fireEvent.changeText(ui.getByTestId('wallet-recipient-search'), 'Bob');
    await wait();
    fireEvent.press(ui.getByTestId('wallet-recipient-43'));
    await act(async () => finish(outcome === 'success' ? { data: { id: 260, name: 'Link person' } } : new Error('Lookup failed')));
    expect(ui.queryByText('Link person')).toBeNull();
    expect(ui.getByText('Bob')).toBeTruthy();
    expect(mockToast).not.toHaveBeenCalled();
  });
});

describe('a link that names the recipient', () => {
  it('shows the server’s name, never the link’s, and is used only once', async () => {
    const ui = await renderWallet();
    expect(ui.queryByTestId('wallet-transfer-sheet')).toBeNull();
    mockSearchParams.mockReturnValue({ to: '260', name: 'Mallory' });
    ui.rerender(<WalletModal />);
    await settle();
    expect(ui.getByText('Jasper')).toBeTruthy();
    expect(ui.queryByText('Mallory')).toBeNull();
    expect(mockSetParams).toHaveBeenCalledWith({ to: undefined, name: undefined });
    mockSearchParams.mockReturnValue({});
    fireEvent.press(ui.getByTestId('wallet-action-cancel'));
    fireEvent.press(ui.getByTestId('wallet-send'));
    expect(ui.queryByText('Jasper')).toBeNull();
    expect(getMember).toHaveBeenCalledTimes(1);
  });

  it('explains when there is nothing to send, instead of showing a form that cannot work', async () => {
    mockQueries.balance = ok({ balance: 0 });
    mockSearchParams.mockReturnValue({ to: '260' });
    const ui = await renderWallet();
    expect(ui.getByTestId('wallet-nothing-to-send')).toBeTruthy();
    expect(ui.queryByTestId('wallet-amount')).toBeNull();
    expect(ui.queryByTestId('wallet-action-submit')).toBeNull();
  });

  it('says so when that member cannot be loaded', async () => {
    jest.mocked(getMember).mockRejectedValueOnce(new ApiResponseError(404, 'No'));
    mockSearchParams.mockReturnValue({ to: '260' });
    const ui = await renderWallet();
    expect(ui.getByText('We could not load that member. Search for them instead.')).toBeTruthy();
    expect(ui.getByTestId('wallet-recipient-search')).toBeTruthy();
  });
});

describe('sending', () => {
  async function openTransfer(amount = '2', note = 'Garden help') {
    mockSearchParams.mockReturnValue({ to: '260' });
    const ui = await renderWallet();
    mockSearchParams.mockReturnValue({});
    ui.rerender(<WalletModal />);
    fireEvent.changeText(ui.getByTestId('wallet-amount'), amount);
    fireEvent.changeText(ui.getByTestId('wallet-note'), note);
    return ui;
  }
  type Ui = Awaited<ReturnType<typeof renderWallet>>;
  const send = async (ui: Ui) => {
    fireEvent.press(ui.getByTestId('wallet-action-submit'));
    await act(async () => { fireEvent.press(ui.getByTestId('wallet-confirm-submit')); });
    await settle();
  };
  const keys = () => jest.mocked(transferWalletCredits).mock.calls.map(([payload]) => (payload as { idempotency_key?: string }).idempotency_key);
  const offline = () => new ApiResponseError(0, 'Network error');

  it('sends after a second tap, says what was sent, and clears the form', async () => {
    const ui = await openTransfer('1', '');
    fireEvent.press(ui.getByTestId('wallet-action-submit'));
    expect(ui.getByText('You are about to send 1 hour to Jasper. This cannot be undone.')).toBeTruthy();
    expect(transferWalletCredits).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(ui.getByTestId('wallet-confirm-submit')); });
    await settle();
    expect(transferWalletCredits).toHaveBeenCalledWith({ recipient: 260, amount: 1, description: '', idempotency_key: expect.any(String) });
    expect(mockToast).toHaveBeenCalledWith({ title: 'Credits sent', description: 'You sent 1 hour to Jasper.', variant: 'success' });
    expect(ui.queryByTestId('wallet-transfer-sheet')).toBeNull();
    expect(mockQueries.balance.refresh).toHaveBeenCalled();
    fireEvent.press(ui.getByTestId('wallet-send'));
    expect(ui.getByTestId('wallet-amount').props.value).toBe('');
    expect(mockStorage.size).toBe(0);
  });

  it.each([
    ['', 'Enter a number of hours greater than zero.'],
    ['0', 'Enter a number of hours greater than zero.'],
    ['1.255', 'Use no more than 2 decimal places, for example 1.25.'],
    ['13', 'That is more than you have. You have 12.25 hours.'],
    ['9', 'That is over your community’s limit of 8 hours at a time.'],
  ])('explains the amount "%s" in the form before anything is confirmed', async (amount, message) => {
    const ui = await openTransfer(amount);
    expect(ui.getByText('You can send up to 8 hours at a time.')).toBeTruthy();
    fireEvent.press(ui.getByTestId('wallet-action-submit'));
    expect(ui.getByText(message)).toBeTruthy();
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ description: message }));
    expect(ui.queryByTestId('wallet-confirm-submit')).toBeNull();
  });

  it('still works when the limit is not known', async () => {
    mockQueries.config = { data: null, isLoading: false, error: 'Network error', refresh: jest.fn() };
    const ui = await openTransfer('9');
    expect(ui.queryByTestId('wallet-limit')).toBeNull();
    await send(ui);
    expect(transferWalletCredits).toHaveBeenCalledTimes(1);
  });

  it('shows the server’s reason in the form, and starts afresh after a refusal', async () => {
    jest.mocked(transferWalletCredits).mockRejectedValueOnce(new ApiResponseError(403, 'That member cannot receive credits.', undefined, 'SAFEGUARDING_CONTACT_RESTRICTED'));
    const ui = await openTransfer();
    await send(ui);
    expect(ui.getByTestId('wallet-action-error').props.children).toBe('That member cannot receive credits.');
    expect(ui.queryByTestId('wallet-uncertain')).toBeNull();
    // Nothing moved, so nothing is left behind to block the same transfer tomorrow.
    expect(mockStorage.size).toBe(0);
    await send(ui);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('says the credits may already have gone after a lost connection, and repeats the same send safely', async () => {
    jest.mocked(transferWalletCredits).mockRejectedValueOnce(offline());
    const ui = await openTransfer();
    await send(ui);
    expect(ui.getByTestId('wallet-uncertain')).toBeTruthy();
    expect(ui.getByText(/may already have gone. It is safe to try again with the same details/)).toBeTruthy();
    expect(mockQueries.balance.refresh).toHaveBeenCalled();
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '3');
    expect(ui.getByText(/You have changed the details since/)).toBeTruthy();
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '2');
    await send(ui);
    expect(keys()[1]).toBe(keys()[0]);
    expect(ui.queryByTestId('wallet-transfer-sheet')).toBeNull();
  });

  /*
    🔴 When the credits really went, the refreshed balance no longer covers them. The phone's own
    check then refused the very retry the form had just called safe, so nobody could find out.
  */
  it.each([[1, 'part of the balance'], [0, 'all of it']])('lets the server settle an uncertain send when only %s is left (it took %s)', async (left) => {
    jest.mocked(transferWalletCredits).mockImplementationOnce(async () => {
      mockQueries.balance = ok({ balance: left });
      throw offline();
    });
    const ui = await openTransfer();
    await send(ui);
    // Closed and opened again: with nothing left, this form is still the only way to find out.
    fireEvent.press(ui.getByTestId('wallet-action-cancel'));
    expect(ui.queryByTestId('wallet-transfer-sheet')).toBeNull();
    fireEvent.press(ui.getByTestId('wallet-send'));
    expect(ui.getByTestId('wallet-uncertain')).toBeTruthy();
    await send(ui);
    expect(keys()).toHaveLength(2);
    expect(keys()[1]).toBe(keys()[0]);
    expect(ui.queryByTestId('wallet-transfer-sheet')).toBeNull();
    expect(mockStorage.size).toBe(0);
    if (left === 0) expect(ui.getByTestId('wallet-send')).toBeDisabled();
  });

  it('does the same for a donation, and leaves the other button off', async () => {
    jest.mocked(donateWalletCredits).mockImplementationOnce(async () => {
      mockQueries.balance = ok({ balance: 0 });
      throw offline();
    });
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-donate'));
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '12.25');
    await send(ui);
    fireEvent.press(ui.getByTestId('wallet-action-cancel'));
    expect(ui.getByTestId('wallet-send')).toBeDisabled();
    fireEvent.press(ui.getByTestId('wallet-donate'));
    await send(ui);
    const sent = jest.mocked(donateWalletCredits).mock.calls.map(([payload]) => payload.idempotency_key);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toBe(sent[0]);
    expect(ui.getByTestId('wallet-donate')).toBeDisabled();
  });

  it('still checks the balance once the details of an uncertain send have changed', async () => {
    jest.mocked(transferWalletCredits).mockImplementationOnce(async () => {
      mockQueries.balance = ok({ balance: 1 });
      throw offline();
    });
    const ui = await openTransfer();
    await send(ui);
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '3');
    fireEvent.press(ui.getByTestId('wallet-action-submit'));
    expect(ui.getByText('That is more than you have. You have 1 hour.')).toBeTruthy();
    expect(ui.queryByTestId('wallet-confirm-submit')).toBeNull();
  });

  it('says plainly that nothing was sent when there were too many tries', async () => {
    jest.mocked(transferWalletCredits)
      .mockRejectedValueOnce(new ApiResponseError(429, 'Too many tries. Wait a minute.', undefined, 'RATE_LIMIT_EXCEEDED'))
      .mockRejectedValueOnce(new ApiResponseError(400, 'Not enough credits.', undefined, 'INSUFFICIENT_FUNDS'));
    const ui = await openTransfer();
    await send(ui);
    expect(ui.getByTestId('wallet-action-error').props.children).toBe('Too many tries. Wait a minute.');
    await send(ui);
    expect(ui.getByTestId('wallet-action-error').props.children).toBe('Not enough credits.');
    expect(ui.queryByTestId('wallet-uncertain')).toBeNull();
    expect(mockStorage.size).toBe(0);
  });

  /* The stored key replays the first payment, so "sent" alone would claim a second one was made. */
  it('says the credits went once when the same details had been tried before', async () => {
    jest.mocked(transferWalletCredits).mockRejectedValueOnce(offline());
    const ui = await openTransfer();
    await send(ui);
    await send(ui);
    expect(mockToast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'The credits went once', variant: 'success' }));
  });

  it('keeps the warning about the first send when a different one is refused', async () => {
    jest.mocked(transferWalletCredits)
      .mockRejectedValueOnce(offline())
      .mockRejectedValueOnce(new ApiResponseError(403, 'That member cannot receive credits.', undefined, 'SAFEGUARDING_CONTACT_RESTRICTED'));
    const ui = await openTransfer();
    await send(ui);
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '3');
    await send(ui);
    expect(ui.getByText('That member cannot receive credits.')).toBeTruthy();
    expect(ui.getByText(/You have changed the details since/)).toBeTruthy();
  });

  it('uses a new key when the details change', async () => {
    jest.mocked(transferWalletCredits).mockRejectedValueOnce(offline());
    const ui = await openTransfer();
    await send(ui);
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '3');
    await send(ui);
    expect(keys()[1]).not.toBe(keys()[0]);
  });

  it('keeps the form, the warning and the key after closing and opening it again', async () => {
    jest.mocked(transferWalletCredits).mockRejectedValueOnce(offline());
    const ui = await openTransfer();
    await send(ui);
    fireEvent.press(ui.getByTestId('wallet-action-cancel'));
    fireEvent.press(ui.getByTestId('wallet-send'));
    expect(ui.getByTestId('wallet-uncertain')).toBeTruthy();
    expect(ui.getByTestId('wallet-amount').props.value).toBe('2');
    await send(ui);
    expect(keys()[1]).toBe(keys()[0]);
  });

  it('carries nothing from a send into a donation', async () => {
    jest.mocked(transferWalletCredits).mockRejectedValueOnce(offline());
    const ui = await openTransfer();
    await send(ui);
    fireEvent.press(ui.getByTestId('wallet-action-cancel'));
    fireEvent.press(ui.getByTestId('wallet-donate'));
    expect(ui.queryByTestId('wallet-uncertain')).toBeNull();
    expect(ui.getByTestId('wallet-amount').props.value).toBe('');
    expect(ui.getByTestId('wallet-note').props.value).toBe('');
  });

  it('cannot be closed, or left by the back button, while the credits are being sent', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(transferWalletCredits).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }) as never);
    const ui = await openTransfer();
    const back = () => ui.UNSAFE_getByType('AppTopBar' as never).props.onBack as (() => void) | undefined;
    expect(back()).toBeUndefined();
    await send(ui);
    expect(ui.getByTestId('wallet-transfer-sheet').props.accessibilityHint).toBe('locked');
    fireEvent.press(ui.getByTestId('sheet-dismiss'));
    expect(ui.getByTestId('wallet-transfer-sheet')).toBeTruthy();
    act(() => back()!());
    expect(mockToast).toHaveBeenCalledTimes(2);
    expect(mockToast).toHaveBeenLastCalledWith({ title: 'Your credits are still being sent. Please wait a moment.', variant: 'warning' });
    await act(async () => finish({ success: true }));
    expect(ui.queryByTestId('wallet-transfer-sheet')).toBeNull();
    expect(back()).toBeUndefined();
  });

  it.each([['success', 'Credits sent'], ['failure', 'We are not sure the credits went']])('still reports a %s after the member has left the wallet', async (outcome, title) => {
    let finish!: (value: unknown) => void;
    jest.mocked(transferWalletCredits).mockReturnValueOnce(new Promise((resolve, reject) => { finish = outcome === 'success' ? resolve : reject; }) as never);
    const ui = await openTransfer();
    await send(ui);
    ui.unmount();
    mockQueries.balance.refresh.mockClear();
    await act(async () => finish(outcome === 'success' ? { success: true } : offline()));
    expect(mockToast).toHaveBeenLastCalledWith(expect.objectContaining({ title }));
    expect(mockStorage.size).toBe(outcome === 'success' ? 0 : 1);
    // A wallet nobody is looking at is not reloaded.
    expect(mockQueries.balance.refresh).not.toHaveBeenCalled();
  });

  it('tells nobody else about the credits when someone else has signed in', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(transferWalletCredits).mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }) as never);
    const ui = await openTransfer();
    await send(ui);
    ui.unmount();
    mockAssertCurrent.mockRejectedValue(new Error('unauthorized'));
    await act(async () => finish({ success: true }));
    expect(mockToast).not.toHaveBeenCalled();
  });

  it.each(['account', 'community', 'screen'])('does not send when the %s changes while it is being prepared', async (change) => {
    let finish!: (value: walletOperations.WalletOperation) => void;
    const reservation = jest.spyOn(walletOperations, 'reserveWalletOperation').mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    try {
      const ui = await openTransfer();
      await send(ui);
      expect(reservation).toHaveBeenCalled();
      if (change === 'account') mockUserId = 2;
      if (change === 'community') mockTenantSlug = 'other-community';
      if (change === 'screen') ui.unmount();
      else ui.rerender(<WalletModal />);
      await act(async () => finish({ storageKey: 'original', key: 'original-key', createdAt: Date.now() }));
      expect(transferWalletCredits).not.toHaveBeenCalled();
      if (change === 'screen') return;
      fireEvent.press(ui.getByTestId('wallet-send'));
      expect(ui.getByTestId('wallet-amount').props.value).toBe('');
      expect(ui.getByTestId('wallet-note').props.value).toBe('');
    } finally {
      reservation.mockRestore();
    }
  });

  it.each(['clean-up', 'vibration'])('does not call credits that went a failure because the %s failed', async (part) => {
    if (part === 'clean-up') jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('Locked'));
    else jest.mocked(Haptics.notificationAsync).mockRejectedValueOnce(new Error('No haptics'));
    const ui = await openTransfer();
    await send(ui);
    expect(ui.queryByTestId('wallet-transfer-sheet')).toBeNull();
    expect(mockToast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Credits sent' }));
  });

  it('stops at an old unconfirmed action, and lets the member check it or send something else', async () => {
    const reservation = jest.spyOn(walletOperations, 'reserveWalletOperation').mockRejectedValueOnce(
      new ApiResponseError(409, 'Unconfirmed', undefined, walletOperations.WALLET_OPERATION_UNRESOLVED_CODE),
    );
    const ui = await openTransfer();
    await send(ui);
    reservation.mockRestore();
    expect(ui.getByTestId('wallet-unresolved-operation')).toBeTruthy();
    expect(ui.getByTestId('wallet-action-submit').props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(ui.getByText('Contact your community'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/static-page', params: { key: 'contact' } });
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '3');
    expect(ui.queryByTestId('wallet-unresolved-operation')).toBeNull();
    expect(ui.getByTestId('wallet-action-submit').props.accessibilityState?.disabled).toBe(false);
  });

  it('donates to the fund without a member’s limit, and never keeps the link’s person', async () => {
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-fund-donate'));
    expect(ui.queryByTestId('wallet-limit')).toBeNull();
    fireEvent.changeText(ui.getByTestId('wallet-amount'), '9');
    fireEvent.press(ui.getByTestId('wallet-action-submit'));
    expect(ui.getByText('You are about to donate 9 hours to the community fund. This cannot be undone.')).toBeTruthy();
    await act(async () => { fireEvent.press(ui.getByTestId('wallet-confirm-submit')); });
    await settle();
    expect(donateWalletCredits).toHaveBeenCalledWith({ recipient_type: 'community_fund', recipient_id: undefined, amount: 9, message: '', idempotency_key: expect.any(String) });
    expect(mockToast).toHaveBeenLastCalledWith(expect.objectContaining({ description: 'Thank you. You donated 9 hours to the community fund.' }));
  });

  it('applies the community’s limit to a donation to a member', async () => {
    const ui = await renderWallet();
    fireEvent.press(ui.getByTestId('wallet-donate'));
    fireEvent.press(ui.getByTestId('wallet-donate-member'));
    expect(ui.getByTestId('wallet-limit')).toBeTruthy();
  });
});
