// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  acceptConnection,
  declineConnection,
  getConnectionStatus,
  removeConnection,
  sendConnectionRequest,
  type ConnectionStatusType,
} from '@/lib/api/connections';
import {
  acceptFederationConnection,
  getFederationConnectionStatus,
  rejectFederationConnection,
  removeFederationConnection,
  sendFederationConnectionRequest,
  type FederatedConnectionStatus,
} from '@/lib/api/federation';
import { noteConnectionStatus } from '@/lib/profile/connectionChanges';

interface Known {
  status: ConnectionStatusType;
  id: number | null;
}

export interface MemberConnection {
  /** Null until the server has answered: "Connect" must never be guessed. */
  status: ConnectionStatusType | null;
  /** The status could not be read, and none is known. */
  failed: boolean;
  /** An action is on its way. */
  busy: boolean;
  /** The status is being read again after it could not be. */
  checking: boolean;
  reload: () => Promise<void>;
  connect: () => Promise<void>;
  accept: () => Promise<void>;
  decline: () => Promise<void>;
  cancelRequest: () => Promise<void>;
  disconnect: () => Promise<void>;
}

export function federatedStatus(value: FederatedConnectionStatus): Known {
  const id = value.connection_id ?? null;
  if (value.status === 'accepted') return { status: 'connected', id };
  if (value.status === 'pending') return { status: value.direction === 'incoming' ? 'pending_received' : 'pending_sent', id };
  return { status: 'none', id: null };
}

/**
 * Where two members stand, and the ways to change it.
 *
 * 🔴 A failed action is not proof that nothing happened: the answer may have been lost on
 * the way back, or the other person may have acted first. So after any failure the server
 * is asked again, and the member is told of an error only when nothing changed.
 */
export function useMemberConnection({ memberId, tenantId, federated, enabled, loaded, onDone, onError }: {
  memberId: number;
  tenantId: number | null;
  federated: boolean;
  enabled: boolean;
  /** Each freshly loaded profile. A federated one brings its own status. */
  loaded: { connection_status?: unknown } | null;
  onDone: (now: ConnectionStatusType, was: ConnectionStatusType | null) => void;
  onError: (error: unknown) => void;
}): MemberConnection {
  const [known, setKnown] = useState<Known | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const knownRef = useRef<Known | null>(null);
  const pending = useRef(false);
  /** Goes up with every write, so an older read cannot put back what it replaced. */
  const version = useRef(0);
  /** Actions finished, and how many of them the last profile we believed already knew about. */
  const actions = useRef(0);
  const actionsSeen = useRef(0);
  const mounted = useRef(true);
  const callbacks = useRef({ onDone, onError });
  callbacks.current = { onDone, onError };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const remember = useCallback((next: Known) => {
    version.current += 1;
    // A member of another community can have the same number as somebody here.
    if (!federated) noteConnectionStatus(memberId, next.status);
    if (!mounted.current) return;
    knownRef.current = next;
    setKnown(next);
    setFailed(false);
  }, [federated, memberId]);

  const read = useCallback(async (): Promise<Known> => {
    if (federated) return federatedStatus((await getFederationConnectionStatus(memberId, tenantId ?? '')).data);
    const { data } = await getConnectionStatus(memberId);
    return { status: data.status, id: data.connection_id };
  }, [federated, memberId, tenantId]);

  const reload = useCallback(async () => {
    const startedAt = version.current;
    setChecking(true);
    try {
      const next = await read();
      if (!pending.current && version.current === startedAt) remember(next);
    } catch {
      // What was already known stays on screen; only an unknown status is reported.
      if (mounted.current && !knownRef.current) setFailed(true);
    } finally {
      if (mounted.current) setChecking(false);
    }
  }, [read, remember]);

  useEffect(() => {
    if (!enabled || !loaded) return;
    const sent = loaded.connection_status;
    // A profile that was on its way while the member pressed Connect still says what was so
    // before. After an action, ask afresh instead of believing it.
    const outdated = actionsSeen.current !== actions.current;
    actionsSeen.current = actions.current;
    if (federated && sent && typeof sent === 'object' && !outdated) {
      if (!pending.current) remember(federatedStatus(sent as FederatedConnectionStatus));
      return;
    }
    void reload();
  }, [enabled, federated, loaded, reload, remember]);

  const act = useCallback(async (request: (id: number | null) => Promise<Known>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    const was = knownRef.current?.status ?? null;
    try {
      remember(await request(knownRef.current?.id ?? null));
      if (mounted.current && knownRef.current) callbacks.current.onDone(knownRef.current.status, was);
    } catch (error) {
      const now = await read().catch(() => null);
      if (now) remember(now);
      if (!mounted.current) return;
      if (now && now.status !== was) callbacks.current.onDone(now.status, was);
      else callbacks.current.onError(error);
    } finally {
      actions.current += 1;
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [read, remember]);

  const connect = useCallback(() => act(async () => {
    const { data } = federated
      ? await sendFederationConnectionRequest(memberId, tenantId ?? '')
      : await sendConnectionRequest(memberId);
    return { status: 'pending_sent', id: data.connection_id ?? null };
  }), [act, federated, memberId, tenantId]);

  /** Every other action needs the connection's own number; without one, ask for it first. */
  const withId = useCallback((run: (id: number) => Promise<unknown>, result: ConnectionStatusType) => act(async (id) => {
    const connectionId = id ?? (await read()).id;
    if (!connectionId) throw new Error('No connection to change');
    await run(connectionId);
    return { status: result, id: result === 'none' ? null : connectionId };
  }), [act, read]);

  const accept = useCallback(() => withId(federated ? acceptFederationConnection : acceptConnection, 'connected'), [federated, withId]);
  const decline = useCallback(() => withId(federated ? rejectFederationConnection : declineConnection, 'none'), [federated, withId]);
  const cancelRequest = useCallback(() => withId((id) => (federated ? removeFederationConnection(id, 'pending') : removeConnection(id, 'pending')), 'none'), [federated, withId]);
  const disconnect = useCallback(() => withId((id) => (federated ? removeFederationConnection(id, 'accepted') : removeConnection(id, 'accepted')), 'none'), [federated, withId]);

  return { status: known?.status ?? null, failed: failed && !known, busy, checking, reload, connect, accept, decline, cancelRequest, disconnect };
}
