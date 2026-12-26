// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import * as SecureStore from 'expo-secure-store';
import { ApiResponseError } from '@/lib/api/client';
import { reserveWalletOperation, completeWalletOperation, settleFailedWalletOperation, WALLET_OPERATION_UNRESOLVED_CODE } from './walletOperation';
import { getWalletOperationStatus } from '@/lib/api/wallet';
jest.mock('@/lib/api/wallet', () => ({ getWalletOperationStatus: jest.fn() }));
const mockIdentity = { user: 1, tenant: 'one' };
jest.mock('@/lib/storage', () => ({ storage: {
  get: async () => mockIdentity.tenant,
  getJson: async () => ({ id: mockIdentity.user }),
} }));
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA256' },
  digestStringAsync: async (_: unknown, text: string) => require('crypto').createHash('sha256').update(text).digest('hex'),
}));
const persisted = new Map<string, string>();
beforeEach(() => {
  jest.clearAllMocks();
  persisted.clear();
  mockIdentity.user = 1;
  mockIdentity.tenant = 'one';
  jest.mocked(getWalletOperationStatus).mockResolvedValue({ data: { status: 'unknown' } });
  jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => persisted.get(key) ?? null);
  jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { persisted.set(key, value); });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { persisted.delete(key); });
});

it.each(['transfer', 'federation'] as const)('retains an unresolved %s key across module reload and starts a new operation after confirmation', async (kind) => {
  const intent = kind === 'federation' ? '[1,5,2,"help"]' : '[1,2,"help"]';
  const first = await reserveWalletOperation(kind, intent);
  let reloaded!: typeof import('./walletOperation');
  jest.isolateModules(() => { reloaded = require('./walletOperation'); });
  expect((await reloaded.reserveWalletOperation(kind, intent)).key).toBe(first.key);
  await completeWalletOperation(first);
  expect((await reserveWalletOperation(kind, intent)).key).not.toBe(first.key);
});

it('isolates account, community, operation kind and changed intent', async () => {
  const keys = [(await reserveWalletOperation('transfer', 'same')).key];
  mockIdentity.user = 2;
  keys.push((await reserveWalletOperation('transfer', 'same')).key);
  mockIdentity.tenant = 'two';
  keys.push((await reserveWalletOperation('transfer', 'same')).key);
  keys.push((await reserveWalletOperation('donation', 'same')).key);
  keys.push((await reserveWalletOperation('donation', 'different')).key);
  expect(new Set(keys).size).toBe(5);
});

it('does not let a late duplicate success erase the next intentional transfer retry key', async () => {
  const first = await reserveWalletOperation('transfer', 'repeated intent');
  await completeWalletOperation(first);
  const second = await reserveWalletOperation('transfer', 'repeated intent');
  await completeWalletOperation(first);
  let reloaded!: typeof import('./walletOperation');
  jest.isolateModules(() => { reloaded = require('./walletOperation'); });
  expect((await reloaded.reserveWalletOperation('transfer', 'repeated intent')).key).toBe(second.key);
});

it('persists completion when deletion fails so an intentional repeat gets a new key after reload', async () => {
  const first = await reserveWalletOperation('transfer', 'cleanup failure');
  jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('Delete unavailable'));
  await expect(completeWalletOperation(first)).resolves.toBeUndefined();
  let reloaded!: typeof import('./walletOperation');
  jest.isolateModules(() => { reloaded = require('./walletOperation'); });
  expect((await reloaded.reserveWalletOperation('transfer', 'cleanup failure')).key).not.toBe(first.key);
});

it('waits for delayed cleanup before persisting the next identical intent', async () => {
  const first = await reserveWalletOperation('transfer', 'overlapping cleanup');
  let finishDelete!: () => void;
  const deleting = new Promise<void>(resolve => { finishDelete = resolve; });
  jest.mocked(SecureStore.deleteItemAsync).mockImplementationOnce(async key => {
    await deleting;
    persisted.delete(key);
  });
  const completion = completeWalletOperation(first);
  const reservation = reserveWalletOperation('transfer', 'overlapping cleanup');
  finishDelete();
  await completion;
  const second = await reservation;
  expect(second.key).not.toBe(first.key);
  expect(JSON.parse(persisted.get(second.storageKey)!).key).toBe(second.key);
});

it('does not overwrite an unreadable record when success arrives', async () => {
  const first = await reserveWalletOperation('transfer', 'unreadable completion');
  jest.mocked(SecureStore.getItemAsync).mockRejectedValueOnce(new Error('Locked'));
  await expect(completeWalletOperation(first)).resolves.toBeUndefined();
  expect(SecureStore.deleteItemAsync).not.toHaveBeenCalled();
  expect(JSON.parse(persisted.get(first.storageKey)!).key).toBe(first.key);
  expect((await reserveWalletOperation('transfer', 'unreadable completion')).key).not.toBe(first.key);
});

it('keeps success during a total cleanup outage but refuses a new send until it can persist', async () => {
  const first = await reserveWalletOperation('transfer', 'storage outage');
  jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('Delete unavailable'));
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('Write unavailable'));
  await expect(completeWalletOperation(first)).resolves.toBeUndefined();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('Still unavailable'));
  await expect(reserveWalletOperation('transfer', 'storage outage')).rejects.toThrow('Still unavailable');
  expect((await reserveWalletOperation('transfer', 'storage outage')).key).not.toBe(first.key);
});

it('refuses to send if encrypted persistence fails or the server replay window has elapsed', async () => {
  jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('Disk full'));
  await expect(reserveWalletOperation('transfer', 'same')).rejects.toThrow('Disk full');
  const saved = await reserveWalletOperation('transfer', 'same');
  persisted.set(saved.storageKey, JSON.stringify({ ...saved, createdAt: Date.now() - 24 * 60 * 60 * 1000 }));
  await expect(reserveWalletOperation('transfer', 'same')).rejects.toThrow('earlier wallet action');
  expect(persisted.has(saved.storageKey)).toBe(true);
});

it.each(['transfer', 'federation'] as const)('recovers an expired confirmed %s operation using its original retry identity', async (kind) => {
  const intent = kind === 'federation' ? '[2,5,3,"help"]' : '[2,3,"help"]';
  const saved = await reserveWalletOperation(kind, intent);
  persisted.set(saved.storageKey, JSON.stringify({ ...saved, createdAt: Date.now() - 48 * 60 * 60 * 1000 }));
  jest.mocked(getWalletOperationStatus).mockResolvedValueOnce({ data: { status: 'confirmed' } });
  expect((await reserveWalletOperation(kind, intent)).key).toBe(saved.key);
  expect(getWalletOperationStatus).toHaveBeenCalledWith(kind, saved.key, JSON.parse(intent));
  expect(JSON.parse(persisted.get(saved.storageKey)!).key).toBe(saved.key);
});

it.each(['unknown', 'offline'])('keeps an expired %s operation blocked without replacing its key', async (state) => {
  const intent = '[2,3,"help"]';
  const saved = await reserveWalletOperation('transfer', intent);
  persisted.set(saved.storageKey, JSON.stringify({ ...saved, createdAt: Date.now() - 48 * 60 * 60 * 1000 }));
  if (state === 'offline') jest.mocked(getWalletOperationStatus).mockRejectedValueOnce(new Error('Offline'));
  await expect(reserveWalletOperation('transfer', intent)).rejects.toMatchObject({
    code: WALLET_OPERATION_UNRESOLVED_CODE,
  });
  expect(JSON.parse(persisted.get(saved.storageKey)!).key).toBe(saved.key);
});

it.each(['user', 'tenant'] as const)('rejects recovery when the %s changes while confirmation is pending', async (identityField) => {
  const intent = '[2,3,"help"]';
  const saved = await reserveWalletOperation('transfer', intent);
  persisted.set(saved.storageKey, JSON.stringify({ ...saved, createdAt: Date.now() - 48 * 60 * 60 * 1000 }));
  jest.mocked(getWalletOperationStatus).mockImplementationOnce(async () => {
    if (identityField === 'user') mockIdentity.user = 9;
    else mockIdentity.tenant = 'another-community';
    return { data: { status: 'confirmed' } };
  });
  await expect(reserveWalletOperation('transfer', intent)).rejects.toThrow();
  expect(JSON.parse(persisted.get(saved.storageKey)!).key).toBe(saved.key);
});

/*
  🔴 A transfer the server REFUSED ("not enough credits", "that member cannot receive credits")
  left its key behind. Twenty-three hours later the same details were blocked as "an earlier
  wallet action is still unconfirmed", although nothing had ever been sent.
*/
describe('after a failure', () => {
  const refusal = (status: number, code?: string) => new ApiResponseError(status, 'Refused', undefined, code);

  it.each([
    [400, 'INSUFFICIENT_FUNDS'], [400, 'DONATION_FAILED'], [403, 'SAFEGUARDING_CONTACT_RESTRICTED'], [404, 'NOT_FOUND'], [422, 'VALIDATION_ERROR'],
  ])('releases a fresh key when the server refuses with %s %s', async (status, code) => {
    const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
    expect(await settleFailedWalletOperation(first, refusal(status, code))).toBe('refused');
    expect(persisted.has(first.storageKey)).toBe(false);
    const next = await reserveWalletOperation('transfer', '[2,3,"help"]');
    expect(next.key).not.toBe(first.key);
  });

  it.each([0, 408, 409, 429, 500, 503])('keeps the key after status %s', async (status) => {
    const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
    expect(await settleFailedWalletOperation(first, refusal(status))).not.toBe('refused');
    expect((await reserveWalletOperation('transfer', '[2,3,"help"]')).key).toBe(first.key);
  });

  /*
    🔴 The server answers 422 TRANSFER_FAILED for anything it did not expect, including a database
    fault AFTER the credits moved. And this app raises its own 401, with no code, when an answer
    arrives after the member has signed out. Neither says that nothing was sent.
  */
  it.each([
    [422, 'TRANSFER_FAILED'], [422, 'EXTERNAL_TX_FAILED'], [422, undefined], [401, undefined], [403, undefined], [429, undefined], [429, 'DUPLICATE_REQUEST'], [409, 'DUPLICATE_TRANSACTION'],
  ])('does not take %s %s as proof that nothing was sent', async (status, code) => {
    const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
    expect(await settleFailedWalletOperation(first, refusal(status, code))).toBe('uncertain');
    const again = await reserveWalletOperation('transfer', '[2,3,"help"]');
    expect(again).toMatchObject({ key: first.key, uncertain: true });
  });

  describe.each([
    [429, 'RATE_LIMIT_EXCEEDED'], [429, 'rate_limited'], [409, 'SAFEGUARDING_JURISDICTION_REQUIRED'],
  ])('when it was turned away before anything was sent (%s %s)', (status, code) => {
    it('keeps the key without calling it uncertain, so a later refusal ends it', async () => {
      const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
      expect(await settleFailedWalletOperation(first, refusal(status, code))).toBe('retry');
      const second = await reserveWalletOperation('transfer', '[2,3,"help"]');
      expect(second.key).toBe(first.key);
      expect(await settleFailedWalletOperation(second, refusal(400, 'INSUFFICIENT_FUNDS'))).toBe('refused');
      expect(persisted.size).toBe(0);
    });

    it('does not block the same transfer a day later', async () => {
      const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
      await settleFailedWalletOperation(first, refusal(status, code));
      const saved = JSON.parse(persisted.get(first.storageKey)!);
      persisted.set(first.storageKey, JSON.stringify({ ...saved, createdAt: Date.now() - 48 * 60 * 60 * 1000 }));
      expect((await reserveWalletOperation('transfer', '[2,3,"help"]')).createdAt).toBeGreaterThan(Date.now() - 60_000);
    });

    it('forgets that nothing was sent as soon as the key is used again', async () => {
      const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
      await settleFailedWalletOperation(first, refusal(status, code));
      const second = await reserveWalletOperation('transfer', '[2,3,"help"]');
      await settleFailedWalletOperation(second, refusal(0));
      const third = await reserveWalletOperation('transfer', '[2,3,"help"]');
      expect(await settleFailedWalletOperation(third, refusal(400, 'INSUFFICIENT_FUNDS'))).toBe('uncertain');
      expect(third.key).toBe(first.key);
    });

    it('stays uncertain when an earlier attempt had no answer', async () => {
      const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
      await settleFailedWalletOperation(first, refusal(0));
      const second = await reserveWalletOperation('transfer', '[2,3,"help"]');
      expect(await settleFailedWalletOperation(second, refusal(status, code))).toBe('uncertain');
      expect(await reserveWalletOperation('transfer', '[2,3,"help"]')).toMatchObject({ key: first.key, uncertain: true });
    });
  });

  it.each(['one after the other', 'at the same moment'])('never releases a key that a second send took up, %s', async (timing) => {
    const intent = '[2,3,"help"]';
    const [first] = timing === 'at the same moment'
      ? await Promise.all([reserveWalletOperation('transfer', intent), reserveWalletOperation('transfer', intent)])
      : [await reserveWalletOperation('transfer', intent), await reserveWalletOperation('transfer', intent)];
    // The second may have moved credits with this key, whatever the first was told.
    await settleFailedWalletOperation(first, refusal(400, 'INSUFFICIENT_FUNDS'));
    expect(JSON.parse(persisted.get(first.storageKey)!).key).toBe(first.key);
    await settleFailedWalletOperation(first, refusal(429, 'RATE_LIMIT_EXCEEDED'));
    expect(await reserveWalletOperation('transfer', intent)).toMatchObject({ key: first.key, uncertain: true });
  });

  it('keeps the key when the failure was not an answer from the server at all', async () => {
    const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
    expect(await settleFailedWalletOperation(first, new Error('Network request failed'))).toBe('uncertain');
    expect((await reserveWalletOperation('transfer', '[2,3,"help"]')).key).toBe(first.key);
  });

  it('keeps the key when a refusal follows an attempt nobody had an answer to', async () => {
    const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
    await settleFailedWalletOperation(first, refusal(0));
    // The first attempt may have moved the credits, which is why the second is refused.
    const second = await reserveWalletOperation('transfer', '[2,3,"help"]');
    expect(await settleFailedWalletOperation(second, refusal(400, 'INSUFFICIENT_FUNDS'))).toBe('uncertain');
    expect((await reserveWalletOperation('transfer', '[2,3,"help"]')).key).toBe(first.key);
  });

  it('treats a key left by a caller that records nothing, or by an older app, as uncertain', async () => {
    const first = await reserveWalletOperation('federation', '[1,5,2,"help"]');
    let reloaded!: typeof import('./walletOperation');
    jest.isolateModules(() => { reloaded = require('./walletOperation'); });
    const again = await reloaded.reserveWalletOperation('federation', '[1,5,2,"help"]');
    expect(again).toMatchObject({ key: first.key, uncertain: true });
    expect(await settleFailedWalletOperation(again, refusal(422, 'INVALID_AMOUNT'))).toBe('uncertain');
    expect(persisted.has(first.storageKey)).toBe(true);
  });

  it('never releases a newer key that has taken the same place', async () => {
    const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
    persisted.set(first.storageKey, JSON.stringify({ ...first, key: 'newer' }));
    await settleFailedWalletOperation(first, refusal(400, 'NOT_FOUND'));
    expect(JSON.parse(persisted.get(first.storageKey)!).key).toBe('newer');
  });

  it('does not throw when secure storage cannot delete the refused key', async () => {
    const first = await reserveWalletOperation('transfer', '[2,3,"help"]');
    jest.mocked(SecureStore.deleteItemAsync).mockRejectedValueOnce(new Error('Locked'));
    await expect(settleFailedWalletOperation(first, refusal(400, 'NOT_FOUND'))).resolves.toBe('refused');
  });
});
