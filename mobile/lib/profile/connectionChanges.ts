// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ConnectionStatusType } from '@/lib/api/connections';

/**
 * Where the member stands with somebody, as last heard on that person's profile, for the
 * Connections list underneath it: somebody removed on their profile was still listed after
 * going back. Only member numbers are kept, and only while the app is open.
 */
const heard = new Map<number, { status: ConnectionStatusType; at: number }>();
let count = 0;

export function noteConnectionStatus(memberId: number, status: ConnectionStatusType): void {
  count += 1;
  heard.set(memberId, { status, at: count });
}

/** A mark to pass to `connectionStatusesSince` later. */
export function connectionStatusMark(): number {
  return count;
}

/** What has been heard since the mark, by member number. */
export function connectionStatusesSince(mark: number): Map<number, ConnectionStatusType> {
  return new Map([...heard].filter(([, { at }]) => at > mark).map(([memberId, { status }]) => [memberId, status]));
}
