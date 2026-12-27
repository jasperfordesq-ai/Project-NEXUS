// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, renderHook, waitFor } from '@testing-library/react-native';

let mockSlug = 'one';
jest.mock('@/lib/hooks/useTenant', () => ({ useTenant: () => ({ tenant: { slug: mockSlug } }) }));
jest.mock('@/lib/api/marketplace', () => ({ getMarketplaceSettings: jest.fn() }));

import { getMarketplaceSettings, type MarketplaceSettings } from '@/lib/api/marketplace';
import { emitReconnect } from '@/lib/network/reconnectSignal';
import { forgetMarketplaceSettings, UNKNOWN_MARKETPLACE_SETTINGS, useMarketplaceSettings } from './useMarketplaceSettings';

const read = jest.mocked(getMarketplaceSettings);
const answer = (settings: Partial<MarketplaceSettings>) => ({ data: { ...UNKNOWN_MARKETPLACE_SETTINGS, ...settings } });

beforeEach(() => {
  read.mockReset();
  forgetMarketplaceSettings();
  mockSlug = 'one';
});

it('offers everything but paying by card until the answer is known', async () => {
  read.mockResolvedValue(answer({ card_payments: true, free_items: false }));
  const { result } = renderHook(() => useMarketplaceSettings());
  expect(result.current).toMatchObject({ isKnown: false, settings: { card_payments: false, free_items: true, shipping: true } });
  await waitFor(() => expect(result.current).toMatchObject({ isKnown: true, settings: { card_payments: true, free_items: false } }));
});

it('is read once per community, however many screens ask', async () => {
  read.mockResolvedValue(answer({}));
  const first = renderHook(() => useMarketplaceSettings());
  const second = renderHook(() => useMarketplaceSettings());
  await waitFor(() => expect(first.result.current.isKnown && second.result.current.isKnown).toBe(true));
  expect(renderHook(() => useMarketplaceSettings()).result.current.isKnown).toBe(true);
  expect(read).toHaveBeenCalledTimes(1);

  mockSlug = 'two';
  read.mockResolvedValue(answer({ card_payments: true }));
  const other = renderHook(() => useMarketplaceSettings());
  expect(other.result.current.isKnown).toBe(false);
  await waitFor(() => expect(other.result.current.settings.card_payments).toBe(true));
});

it('stays careful after a failure, and asks again when the connection is back', async () => {
  read.mockRejectedValueOnce(new Error('offline'));
  const { result } = renderHook(() => useMarketplaceSettings());
  await act(async () => undefined);
  expect(result.current).toEqual({ isKnown: false, settings: UNKNOWN_MARKETPLACE_SETTINGS });
  read.mockResolvedValueOnce(answer({ card_payments: true }));
  await act(async () => emitReconnect());
  expect(result.current).toMatchObject({ isKnown: true, settings: { card_payments: true } });
});
