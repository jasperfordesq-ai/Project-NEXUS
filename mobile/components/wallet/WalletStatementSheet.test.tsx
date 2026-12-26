// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#6366f1' }));
const mockToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
jest.mock('@/components/ui/BottomSheet', () => {
  const { Pressable, View } = require('react-native');
  return ({ children, visible, footer, onClose }: Record<string, unknown>) => (visible ? (
    <View><Pressable testID="sheet-dismiss" onPress={onClose as () => void} />{children as React.ReactNode}{footer as React.ReactNode}</View>
  ) : null);
});
const mockShare = jest.fn();
jest.mock('@/lib/wallet/statement', () => ({
  ...jest.requireActual('@/lib/wallet/statement'),
  shareWalletStatement: (...args: unknown[]) => mockShare(...args),
}));
jest.mock('@/lib/auditedExportCache', () => ({ createAuditedExportDirectory: jest.fn() }));

import WalletStatementSheet from './WalletStatementSheet';
import { ApiResponseError } from '@/lib/api/client';

const today = new Date();
const pad = (part: number) => String(part).padStart(2, '0');
const day = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const press = async (ui: ReturnType<typeof render>, id: string) => { await act(async () => { fireEvent.press(ui.getByTestId(id)); }); };

beforeEach(() => { jest.clearAllMocks(); mockShare.mockResolvedValue('shared'); });

it('asks for this month unless the member chooses otherwise', async () => {
  const ui = render(<WalletStatementSheet visible onClose={jest.fn()} />);
  expect(ui.getByTestId('wallet-statement-thisMonth').props.accessibilityState?.selected).toBe(true);
  await press(ui, 'wallet-statement-share');
  expect(mockShare.mock.calls[0][0]).toEqual({ start: day(new Date(today.getFullYear(), today.getMonth(), 1)), end: day(today) });
  await press(ui, 'wallet-statement-all');
  await press(ui, 'wallet-statement-share');
  expect(mockShare.mock.calls[1][0]).toEqual({ start: null, end: null });
});

it('takes the member’s own dates', async () => {
  const ui = render(<WalletStatementSheet visible onClose={jest.fn()} />);
  await press(ui, 'wallet-statement-custom');
  await press(ui, 'wallet-statement-from');
  act(() => fireEvent(ui.getByTestId('wallet-statement-from-picker'), 'change', { type: 'set' }, new Date(2025, 2, 4)));
  await press(ui, 'wallet-statement-share');
  expect(mockShare.mock.calls[0][0]).toEqual({ start: '2025-03-04', end: day(today) });
});

it('is busy while the file is prepared, and asks only once', async () => {
  let finish!: (value: string) => void;
  mockShare.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  const ui = render(<WalletStatementSheet visible onClose={jest.fn()} />);
  await press(ui, 'wallet-statement-share');
  expect(ui.getByText('statement.preparing')).toBeTruthy();
  expect(ui.getByTestId('wallet-statement-share').props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  await press(ui, 'wallet-statement-share');
  expect(mockShare).toHaveBeenCalledTimes(1);
  await act(async () => finish('empty'));
  expect(ui.getByText('statement.empty')).toBeTruthy();
  expect(ui.getByText('statement.share')).toBeTruthy();
});

it('shows why it failed in the sheet', async () => {
  mockShare.mockRejectedValueOnce(new ApiResponseError(0, 'Network error. Please check your connection.'));
  const ui = render(<WalletStatementSheet visible onClose={jest.fn()} />);
  await press(ui, 'wallet-statement-share');
  expect(ui.getByTestId('wallet-statement-message')).toBeTruthy();
  expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'statement.failedTitle', variant: 'danger' }));
});

it('forgets the file when the sheet is closed', async () => {
  mockShare.mockReturnValueOnce(new Promise(() => undefined));
  const onClose = jest.fn();
  const ui = render(<WalletStatementSheet visible onClose={onClose} />);
  await press(ui, 'wallet-statement-share');
  const isActive = mockShare.mock.calls[0][2] as () => boolean;
  expect(isActive()).toBe(true);
  await press(ui, 'sheet-dismiss');
  expect(onClose).toHaveBeenCalled();
  expect(isActive()).toBe(false);
});
