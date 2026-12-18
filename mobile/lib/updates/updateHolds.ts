// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * "Not now": the things that stop a downloaded over-the-air update being applied by
 * restarting the app when the member comes back to it.
 *
 * `ResumeUpdateHost` restarts the app onto a waiting update when the member returns after
 * a while away. A restart throws away everything held in memory, so it must never happen
 * while the member has something to lose. Two kinds of "something":
 *
 * 1. **A hold** taken by a screen: unsaved typing, an attachment not yet sent, a voice
 *    message being recorded, a save in progress. Every screen that uses
 *    `useUnsavedChangesGuard` takes one automatically while it is dirty or saving; any
 *    other screen can take one with `useUpdateHold`.
 * 2. **A write in flight**: any request that sends data (anything but GET/HEAD/OPTIONS),
 *    counted by `installNetworkWriteTracking`. The app sends data from 22 places, many
 *    with their own `fetch`, so counting at the one shared `fetch` is the only way to be
 *    sure none is missed.
 *
 * Holds are counted, not flagged: two screens can each hold, and one releasing must not
 * clear the other.
 */

import { useEffect } from 'react';

const holds = new Map<number, string>();
let nextHoldId = 1;
let writesInFlight = 0;

/** Take a hold. Returns the function that releases it (safe to call more than once). */
export function holdUpdates(reason: string): () => void {
  const id = nextHoldId++;
  holds.set(id, reason);
  return () => {
    holds.delete(id);
  };
}

/** Why an update may not be applied right now. Empty means nothing is in the way. */
export function updateBlockers(): string[] {
  const reasons = Array.from(holds.values());
  if (writesInFlight > 0) reasons.push('network-write');
  return reasons;
}

/** Hold updates for as long as `active` is true and the calling component is mounted. */
export function useUpdateHold(active: boolean, reason: string): void {
  useEffect(() => {
    if (!active) return undefined;
    return holdUpdates(reason);
  }, [active, reason]);
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
let installed = false;

/**
 * Count requests that send data, for as long as each is in flight. Wraps the global
 * `fetch` once; every caller, the shared API client and the 21 direct `fetch` calls
 * alike, goes through it. The wrapper changes nothing about the request or its result.
 */
export function installNetworkWriteTracking(): void {
  if (installed || typeof globalThis.fetch !== 'function') return;
  installed = true;
  const originalFetch = globalThis.fetch;

  const tracked = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const method = (
      init?.method
      ?? (typeof input === 'object' && input !== null && 'method' in input ? String((input as Request).method) : 'GET')
    ).toUpperCase();
    if (READ_METHODS.has(method)) {
      return originalFetch(input, init);
    }
    writesInFlight++;
    let settled = false;
    const done = () => {
      if (!settled) {
        settled = true;
        writesInFlight = Math.max(0, writesInFlight - 1);
      }
    };
    let result: ReturnType<typeof fetch>;
    try {
      result = originalFetch(input, init);
    } catch (error) {
      done();
      throw error;
    }
    // A stand-in fetch (tests, some libraries) may not return a promise.
    if (result && typeof (result as Promise<Response>).finally === 'function') {
      return result.finally(done);
    }
    done();
    return result;
  }) as typeof fetch;

  globalThis.fetch = tracked;
}

/** Test helper: forget every hold and in-flight write. */
export function __resetUpdateHoldsForTests(): void {
  holds.clear();
  writesInFlight = 0;
}
