// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useRef } from 'react';
import * as Notifications from 'expo-notifications';

import { getRealtimeClient } from '@/lib/realtime';

/** How often to look: live updates down, and live updates working (a safety net only). */
export const POLL_DISCONNECTED_MS = 6_000;
export const POLL_CONNECTED_MS = 30_000;
/** Every fifth look reads the whole page: ticks, reactions, and anything a live event missed. */
const FULL_EVERY = 5;

/**
 * Keeps an open conversation current when live updates are down.
 *
 * 🔴 Live updates give up silently (switched off, a failed set-up, a lost channel) and are
 * only set up again when the member comes back to the app, so an open conversation used to
 * stay still until they left it. `enabled` must be true only while the member can see the
 * screen: a full look marks the conversation read on the server.
 *
 * `isPaused` holds the looks back while a message is being sent. It does not start the count
 * again: a member who keeps replying would otherwise never get a full look.
 *
 * A "new message" alert that arrives for this conversation asks at once, or as soon as the
 * send is over.
 */
export function useThreadPolling(
  otherUserId: number,
  enabled: boolean,
  isPaused: boolean,
  poll: (full: boolean) => Promise<void>,
): void {
  const pollRef = useRef(poll);
  pollRef.current = poll;
  const pausedRef = useRef(isPaused);
  pausedRef.current = isPaused;
  const alertedRef = useRef(false);
  const lookNowRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let lastAt = Date.now();
    let failures = 0;
    let turns = 0;
    let inFlight = false;

    const look = async (full: boolean) => {
      if (inFlight) return;
      inFlight = true;
      lastAt = Date.now();
      try {
        await pollRef.current(full);
        failures = 0;
      } catch {
        // Nothing to tell the member: the next look tries again, less often each time.
        failures = Math.min(failures + 1, 3);
      } finally {
        inFlight = false;
      }
    };

    // The connection is read on every tick, so losing it takes effect within seconds.
    const timer = setInterval(() => {
      if (pausedRef.current) return;
      const connected = getRealtimeClient()?.connection?.state === 'connected';
      const wait = (connected ? POLL_CONNECTED_MS : POLL_DISCONNECTED_MS) * 2 ** failures;
      // Half a second of slack: a timer that fires a moment early must not cost a whole turn.
      if (Date.now() - lastAt < wait - 500) return;
      turns += 1;
      void look(turns % FULL_EVERY === 0);
    }, POLL_DISCONNECTED_MS);
    const alerts = Notifications.addNotificationReceivedListener((notification) => {
      const data = notification.request?.content?.data as Record<string, unknown> | undefined;
      // An older server sends no thread_id: any new message alert is then worth one look.
      const isThisThread = typeof data?.thread_id === 'string'
        ? data.thread_id === `message:${otherUserId}`
        : data?.type === 'new_message';
      if (!isThisThread) return;
      if (pausedRef.current) alertedRef.current = true;
      else void look(false);
    });
    lookNowRef.current = () => { void look(false); };

    return () => {
      clearInterval(timer);
      alerts.remove();
      lookNowRef.current = null;
      alertedRef.current = false;
    };
  }, [enabled, otherUserId]);

  useEffect(() => {
    if (isPaused || !alertedRef.current) return;
    alertedRef.current = false;
    lookNowRef.current?.();
  }, [isPaused]);
}
