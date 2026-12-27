// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { router, type Href } from 'expo-router';

import type { MarketplaceListingItem } from '@/lib/api/marketplace';
import { useTenant } from '@/lib/hooks/useTenant';

/** Whether this community lets members write to each other, as `routeRequirements` asks of a thread. */
export function useMessagingOn(): boolean {
  const { hasFeature, hasModule } = useTenant();
  return hasModule('messages') && hasFeature('direct_messaging');
}

/**
 * Opens a message to an item's owner with the item attached. Null on the member's own item, when
 * the owner is gone, and where messaging is off: hide the button then, and where messaging is off
 * say `messaging.inPerson` instead.
 */
export function useMessageSeller(
  item: Pick<MarketplaceListingItem, 'id' | 'is_own' | 'user'> | null | undefined,
): (() => void) | null {
  const messagingOn = useMessagingOn();
  const sellerId = item?.user?.id;
  if (!item || item.is_own || !sellerId || !messagingOn) return null;
  return () => router.push({
    pathname: '/(modals)/thread',
    params: { recipientId: String(sellerId), context_type: 'marketplace', context_id: String(item.id) },
  } as unknown as Href);
}
