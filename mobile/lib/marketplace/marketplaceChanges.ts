// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * What a member did to an item on another screen, for the lists behind it (as
 * `lib/listings/listingChanges.ts` does for listings).
 *
 * A list loads again on return only when `marketplaceVersion()` has moved: call
 * `markMarketplaceStale()` after an item was made, changed, removed, claimed, bought or marked
 * as gone. A save changes one card, so it is told directly.
 */

type SavedListener = (itemId: number, saved: boolean) => void;

const savedListeners = new Set<SavedListener>();
const savedMarks = new Map<number, { saved: boolean; at: number }>();
let clock = 0;
let version = 0;

export function announceItemSaved(itemId: number, saved: boolean): void {
  clock += 1;
  savedMarks.set(itemId, { saved, at: clock });
  savedListeners.forEach((listener) => listener(itemId, saved));
}

export function onItemSaved(listener: SavedListener): () => void {
  savedListeners.add(listener);
  return () => { savedListeners.delete(listener); };
}

/** Note this before asking for a page, and give it to `savedSince` with the answer. */
export function savedClock(): number {
  return clock;
}

/** The item's saved state if it changed after `askedAt`: the server's answer is then too old. */
export function savedSince(itemId: number, askedAt: number): boolean | undefined {
  const mark = savedMarks.get(itemId);
  return mark && mark.at > askedAt ? mark.saved : undefined;
}

export function markMarketplaceStale(): void {
  version += 1;
}

export function marketplaceVersion(): number {
  return version;
}
