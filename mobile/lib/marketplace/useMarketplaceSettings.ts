// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';

import { getMarketplaceSettings, type MarketplaceSettings } from '@/lib/api/marketplace';
import { useTenant } from '@/lib/hooks/useTenant';
import { onReconnect } from '@/lib/network/reconnectSignal';

/**
 * Until the community's choices are known, or when they cannot be read: everything is shown
 * except paying by card, which could only fail. `moderation` is off because it is said to the
 * member as a fact ("your item will wait for approval").
 */
export const UNKNOWN_MARKETPLACE_SETTINGS: MarketplaceSettings = {
  card_payments: false,
  free_items: true,
  shipping: true,
  community_delivery: true,
  business_sellers: true,
  hybrid_pricing: true,
  promotions: true,
  moderation: false,
  max_images: 20,
};

const known = new Map<string, MarketplaceSettings>();
const asking = new Map<string, Promise<MarketplaceSettings>>();

function readSettings(community: string): Promise<MarketplaceSettings> {
  const current = asking.get(community);
  if (current) return current;
  const request = getMarketplaceSettings()
    .then(({ data }) => {
      const settings = { ...UNKNOWN_MARKETPLACE_SETTINGS, ...data };
      known.set(community, settings);
      return settings;
    })
    // A failure is not remembered: the next screen, or the connection coming back, asks again.
    .finally(() => { asking.delete(community); });
  asking.set(community, request);
  return request;
}

/** For tests. */
export function forgetMarketplaceSettings(): void {
  known.clear();
  asking.clear();
}

/** What this community has switched on, read once per community. */
export function useMarketplaceSettings(): { settings: MarketplaceSettings; isKnown: boolean } {
  const { tenant } = useTenant();
  const community = tenant?.slug ?? null;
  const [, redraw] = useState(0);

  useEffect(() => {
    if (!community) return undefined;
    let isMounted = true;
    const ask = () => {
      if (known.has(community)) return;
      // Failing leaves the careful answer above in place, which is what a failure should show.
      readSettings(community).then(() => { if (isMounted) redraw((n) => n + 1); }, () => undefined);
    };
    ask();
    const stop = onReconnect(ask);
    return () => { isMounted = false; stop(); };
  }, [community]);

  const settings = community ? known.get(community) : undefined;
  return { settings: settings ?? UNKNOWN_MARKETPLACE_SETTINGS, isKnown: settings !== undefined };
}
