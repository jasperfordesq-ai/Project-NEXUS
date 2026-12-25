// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Exchange, OwnedListingGroup } from '@/lib/api/exchanges';

/**
 * Where a member's own listing stands: the same five groups, tried in the same order, as
 * `ListingService::applyOwnerGroup` on the server, which My listings is sorted by.
 */
export function ownerStateOf(listing: Pick<Exchange, 'status' | 'moderation_status'>): OwnedListingGroup {
  const status = listing.status ?? 'active';
  const moderation = listing.moderation_status ?? 'approved';
  if (moderation === 'rejected' || status === 'rejected') return 'rejected';
  if (moderation === 'pending_review' || status === 'pending') return 'review';
  if (status === 'expired') return 'expired';
  return status === 'active' ? 'live' : 'closed';
}
