// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { renderHook } from '@testing-library/react-native';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args) } }));
let mockOff: string[] = [];
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ hasFeature: (name: string) => !mockOff.includes(name), hasModule: (name: string) => !mockOff.includes(name) }),
}));

import { useMessageSeller } from './useMessageSeller';

const item = { id: 7, is_own: false, user: { id: 3, name: 'Ann' } };
const ask = (value: Parameters<typeof useMessageSeller>[0]) => renderHook(() => useMessageSeller(value)).result.current;

beforeEach(() => { mockOff = []; mockPush.mockClear(); });

it('opens a message to the owner with the item attached', () => {
  ask(item)?.();
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/thread', params: { recipientId: '3', context_type: 'marketplace', context_id: '7' } });
});

it.each(['messages', 'direct_messaging'])('offers nothing where %s is switched off', (name) => {
  mockOff = [name];
  expect(ask(item)).toBeNull();
});

it('offers nothing on the member’s own item, or when the owner is gone', () => {
  expect(ask({ ...item, is_own: true })).toBeNull();
  expect(ask({ ...item, user: null })).toBeNull();
  expect(ask(null)).toBeNull();
});
