// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * What a member did to a listing on another screen, for the Listings page behind it.
 *
 * 🔴 The page used to load again on every return, which cut a list of 60 back to the first 20
 * and lost the member's place. It now loads again only when `listingsVersion()` has moved: a
 * listing was made, changed or removed, or somebody was blocked. A save changes one card, so
 * it is told directly.
 */

type SavedListener = (listingId: number, saved: boolean) => void;

const savedListeners = new Set<SavedListener>();
let version = 0;

export function announceListingSaved(listingId: number, saved: boolean): void {
  savedListeners.forEach((listener) => listener(listingId, saved));
}

export function onListingSaved(listener: SavedListener): () => void {
  savedListeners.add(listener);
  return () => { savedListeners.delete(listener); };
}

export function markListingsStale(): void {
  version += 1;
}

export function listingsVersion(): number {
  return version;
}
