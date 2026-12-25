// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { CanonicalEvent } from '@/lib/api/events';

/**
 * What a member did to an event on another screen, for the Events list behind it.
 *
 * 🔴 The list used to load again on every return, which cut it back to its first 20 and lost
 * the member's place. An event that was read again on its own page replaces its row; the list
 * loads again only when `eventsVersion()` has moved (one was made, cancelled or removed, or
 * somebody was blocked).
 */

type EventListener = (event: CanonicalEvent) => void;

const listeners = new Set<EventListener>();
let version = 0;

export function announceEvent(event: CanonicalEvent): void {
  listeners.forEach((listener) => listener(event));
}

export function onEventAnnounced(listener: EventListener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function markEventsStale(): void {
  version += 1;
}

export function eventsVersion(): number {
  return version;
}
