// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * What a member did to an opportunity on another screen, for the volunteering page behind it.
 *
 * As on Listings (`lib/listings/listingChanges.ts`): the page used to load again on every
 * return, which cut a long list back to its first 20 and lost the member's place. It now loads
 * again only when an opportunity was made or changed. Applying changes one card, so the page
 * is told directly.
 */

type AppliedListener = (opportunityId: number, applied: boolean) => void;

const appliedListeners = new Set<AppliedListener>();
let version = 0;

export function announceApplied(opportunityId: number, applied: boolean): void {
  appliedListeners.forEach((listener) => listener(opportunityId, applied));
}

export function onApplied(listener: AppliedListener): () => void {
  appliedListeners.add(listener);
  return () => { appliedListeners.delete(listener); };
}

export function markOpportunitiesStale(): void {
  version += 1;
}

export function opportunitiesVersion(): number {
  return version;
}
