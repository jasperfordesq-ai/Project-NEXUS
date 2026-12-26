// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import * as SecureStore from 'expo-secure-store';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import i18n from 'i18next';
import { storage } from '@/lib/storage';
import { STORAGE_KEYS } from '@/lib/constants';
import { ApiResponseError } from '@/lib/api/client';
import { mutationIdempotencyKey } from '@/lib/utils/idempotencyKey';
import { getWalletOperationStatus, type WalletOperationKind } from '@/lib/api/wallet';

export interface WalletOperation {
  storageKey: string;
  key: string;
  createdAt: number;
  /** An earlier attempt with this key ended without a known answer, so it may have moved credits. */
  uncertain?: boolean;
}
/**
 * What is stored. A record that says neither thing counts as uncertain: that is what an older app,
 * a caller that settles nothing, or an app closed half way through a send leaves behind.
 */
interface StoredOperation extends WalletOperation {
  completed?: boolean;
  /** The server turned the last attempt away before looking at it, so this key has moved nothing. */
  unsent?: boolean;
}
/**
 * What a failed attempt means. `refused`: nothing moved and the key is gone. `retry`: nothing
 * moved, and the key is kept for next time. `uncertain`: the credits may already have moved.
 */
export type WalletFailure = 'refused' | 'retry' | 'uncertain';
export const WALLET_OPERATION_UNRESOLVED_CODE = 'WALLET_OPERATION_UNRESOLVED';
const reservations = new Map<string, Promise<WalletOperation>>();
const completedKeys = new Set<string>();
const storageWrites = new Map<string, Promise<void>>();

function unresolvedWalletOperation(): ApiResponseError {
  return new ApiResponseError(
    0,
    i18n.t('wallet:actions.unresolvedOperation'),
    undefined,
    WALLET_OPERATION_UNRESOLVED_CODE,
  );
}

export function isUnresolvedWalletOperationError(error: unknown): boolean {
  return error instanceof ApiResponseError && error.code === WALLET_OPERATION_UNRESOLVED_CODE;
}

function withOperationStorage<T>(key: string, action: () => Promise<T>): Promise<T> {
  const result = (storageWrites.get(key) ?? Promise.resolve()).then(action);
  const settled = result.then(() => undefined, () => undefined);
  storageWrites.set(key, settled);
  void settled.then(() => {
    if (storageWrites.get(key) === settled) storageWrites.delete(key);
  });
  return result;
}

/**
 * Change or (null) remove the stored record while it still holds this operation's key. Call it inside
 * `withOperationStorage`. A storage fault leaves the record as it was, which is always the safe side.
 */
async function updateStored(
  operation: Pick<WalletOperation, 'key' | 'storageKey'>,
  change: (saved: StoredOperation) => StoredOperation | null,
): Promise<void> {
  const { storageKey } = operation;
  try {
    const raw = await SecureStore.getItemAsync(storageKey);
    const saved = raw ? JSON.parse(raw) as StoredOperation : null;
    if (!saved || saved.key !== operation.key) return;
    const next = change(saved);
    if (next === saved) return;
    if (next) await SecureStore.setItemAsync(storageKey, JSON.stringify(next));
    else await SecureStore.deleteItemAsync(storageKey);
  } catch {
    // The key stays and is replayed next time, which is safe.
  }
}

/** Persist BEFORE sending; an unreadable store must never manufacture a second debit. */
export async function reserveWalletOperation(kind: WalletOperationKind, intent: string): Promise<WalletOperation> {
  const [user, tenant] = await Promise.all([
    storage.getJson<{ id: number }>(STORAGE_KEYS.USER_DATA),
    storage.get(STORAGE_KEYS.TENANT_SLUG),
  ]);
  if (!user?.id || !tenant) throw new Error('Wallet identity unavailable');
  const forOriginalIdentity = async (pending: Promise<WalletOperation>): Promise<WalletOperation> => {
    const operation = await pending;
    const [currentUser, currentTenant] = await Promise.all([
      storage.getJson<{ id: number }>(STORAGE_KEYS.USER_DATA),
      storage.get(STORAGE_KEYS.TENANT_SLUG),
    ]);
    if (currentUser?.id !== user.id || currentTenant !== tenant) {
      // Keep the original account's retry record; a changed session must not
      // continue this submission with another account's credentials.
      throw unresolvedWalletOperation();
    }
    return operation;
  };
  const hash = await digestStringAsync(CryptoDigestAlgorithm.SHA256, JSON.stringify([tenant, user.id, kind, intent]));
  const storageKey = `nexus_wallet_operation_${hash}`;
  const existing = reservations.get(storageKey);
  // Two sends sharing a key: neither may release it, because the other may have used it.
  if (existing) {
    const shared = await forOriginalIdentity(existing);
    await withOperationStorage(storageKey, () => updateStored(shared, (saved) => ({ ...saved, uncertain: true })));
    return { ...shared, uncertain: true };
  }
  const reservation = withOperationStorage(storageKey, async () => {
    const raw = await SecureStore.getItemAsync(storageKey);
    if (raw) {
      const saved = JSON.parse(raw) as StoredOperation;
      if (saved.completed || completedKeys.has(saved.key)) {
        const next = { storageKey, key: mutationIdempotencyKey('mobile-wallet'), createdAt: Date.now() };
        // A new intentional operation still must be durable before it can send.
        await SecureStore.setItemAsync(storageKey, JSON.stringify(next));
        completedKeys.delete(saved.key);
        return next;
      }
      if (!saved.key || !Number.isFinite(saved.createdAt)) {
        throw unresolvedWalletOperation();
      }
      if (saved.unsent && !saved.uncertain) {
        // About to be used, so from here it is an ordinary key again until its answer is known.
        const again = { storageKey, key: saved.key, createdAt: Date.now() };
        await SecureStore.setItemAsync(storageKey, JSON.stringify(again));
        return again;
      }
      // Older servers used expiring cache receipts. Beyond that window only a
      // positive durable-ledger check permits replay, always with the SAME key.
      if (Date.now() - saved.createdAt >= 23 * 60 * 60 * 1000) {
        let confirmed = false;
        try {
          const parsedIntent: unknown = JSON.parse(intent);
          if (Array.isArray(parsedIntent)) {
            const result = await getWalletOperationStatus(kind, saved.key, parsedIntent);
            confirmed = result.data.status === 'confirmed';
          }
        } catch {
          // Offline, old API, or unreadable response: preserve the unresolved key.
        }
        if (!confirmed) throw unresolvedWalletOperation();
      }
      /*
        A key that is still here was never confirmed and never refused: whoever reserved it
        did not get an answer, or did not record one. Marked for every caller, so one that
        knows nothing about refusals can never cause a used key to be released. Also written down,
        because the send that first reserved it may still be running and be refused after this one.
      */
      if (!saved.uncertain) await updateStored({ key: saved.key, storageKey }, (stored) => ({ ...stored, uncertain: true }));
      return { ...saved, storageKey, uncertain: true };
    }
    const operation = { storageKey, key: mutationIdempotencyKey('mobile-wallet'), createdAt: Date.now() };
    await SecureStore.setItemAsync(storageKey, JSON.stringify(operation));
    return operation;
  });
  reservations.set(storageKey, reservation);
  try { return await forOriginalIdentity(reservation); }
  finally { reservations.delete(storageKey); }
}

/** Answers given before the server looks at the credits at all, whatever their status usually means. */
const TURNED_AWAY_CODES = ['RATE_LIMIT_EXCEEDED', 'RATE_LIMITED', 'rate_limited', 'SAFEGUARDING_JURISDICTION_REQUIRED'];

/**
 * Refusals that do not prove nothing moved. `TRANSFER_FAILED` is the answer to anything unexpected.
 * `EXTERNAL_TX_FAILED` is sent after the credits were taken, also when giving them back failed.
 */
const UNPROVEN_CODES = ['TRANSFER_FAILED', 'EXTERNAL_TX_FAILED'];

/**
 * Whether the server certainly moved nothing.
 *
 * 🔴 A 4xx alone is not proof, and guessing wrong sends a member's credits twice:
 * - See UNPROVEN_CODES: an older server answers a database fault after the credits moved that way.
 * - The API client raises its own 401, with no code, when an answer arrives after the member has
 *   signed out. A server that really refuses says why in a code.
 */
function isDefiniteRefusal(error: unknown): boolean {
  return error instanceof ApiResponseError
    && error.status >= 400 && error.status < 500
    && ![408, 409, 429].includes(error.status)
    && Boolean(error.code) && !UNPROVEN_CODES.includes(error.code ?? '');
}

/**
 * Call when a send that used `operation` failed. A definite refusal of a key that was new for
 * this attempt ends the operation: nothing moved, so the same details may be sent afresh.
 *
 * 🔴 The key used to be kept after every failure. A transfer refused for lack of credits then
 * blocked the same transfer a day later as "still unconfirmed", when nothing had been sent.
 *
 * Never throws: the member is owed the reason the send failed, not a storage error.
 */
export async function settleFailedWalletOperation(operation: WalletOperation, error: unknown): Promise<WalletFailure> {
  if (operation.uncertain) return 'uncertain';
  if (error instanceof ApiResponseError && error.code && TURNED_AWAY_CODES.includes(error.code)) {
    await withOperationStorage(operation.storageKey, () => updateStored(operation, (saved) => (saved.uncertain ? saved : { ...saved, unsent: true })));
    return 'retry';
  }
  if (!isDefiniteRefusal(error)) return 'uncertain';
  await releaseUnsentWalletOperation(operation);
  return 'refused';
}

/** Forget a key reserved for a send that was never made. A key that may have been used is kept. */
export async function releaseUnsentWalletOperation(operation: WalletOperation): Promise<void> {
  if (operation.uncertain) return;
  await withOperationStorage(operation.storageKey, () => updateStored(operation, (saved) => (saved.uncertain ? saved : null)));
}

/** Only a confirmed API success ends an operation here. See settleFailedWalletOperation for refusals. */
export async function completeWalletOperation(operation: WalletOperation): Promise<void> {
  completedKeys.add(operation.key);
  await withOperationStorage(operation.storageKey, async () => {
    // A duplicate response may arrive after the next intentional transfer began.
    // Never remove or replace that newer operation's durable retry identity.
    try {
      const raw = await SecureStore.getItemAsync(operation.storageKey);
      if (!raw || (JSON.parse(raw) as WalletOperation).key !== operation.key) {
        completedKeys.delete(operation.key);
        return;
      }
    } catch {
      // The debit is confirmed, but an unreadable record cannot safely be changed.
      return;
    }
    try {
      await SecureStore.deleteItemAsync(operation.storageKey);
      completedKeys.delete(operation.key);
    } catch {
      try {
        // A tombstone lets the next process distinguish success from an uncertain send.
        await SecureStore.setItemAsync(operation.storageKey, JSON.stringify({ ...operation, completed: true }));
        completedKeys.delete(operation.key);
      } catch {
        // The API already confirmed success. Never turn a storage outage into a
        // failed-transfer prompt. Keep the in-process completion; after a restart,
        // the retained original key conservatively replays rather than debits twice.
      }
    }
  });
}

