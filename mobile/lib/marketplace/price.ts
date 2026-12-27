// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ComponentProps } from 'react';
import type { TFunction } from 'i18next';

import type { Ionicons } from '@/components/ui/Icon';
import type { MarketplaceListingItem } from '@/lib/api/marketplace';
import { formatDecimal } from '@/lib/utils/decimal';
import { formatMarketplaceCurrency } from '@/lib/utils/marketplaceCurrency';

/**
 * The price at the top of a listing.
 *
 * 🔴 "Free" used to be returned for ANY empty price. A "contact seller" listing and one
 * priced only in time credits therefore both showed a green Free chip everywhere — while
 * the detail screen offered "Pay with 3 time credits" underneath it (audit 2026-09-07,
 * D/F-5). Only `price_type: 'free'` is free. A zero or missing money price with no time
 * credits now reads as the formatted zero price (as the web PriceBadge does), not "Free".
 */
export function formatMarketplacePrice(
  price: number | null | undefined,
  priceType: string | undefined,
  currency: string | undefined,
  freeLabel: string,
  fallbackCurrency?: string,
  options?: { timeCreditPrice?: number | null; contactLabel?: string; timeCreditsLabel?: string; borrowLabel?: string },
): string {
  if (priceType === 'free') return freeLabel;
  // A lend listing is never for sale: it shows "Borrow", never a price and never "Free".
  if (priceType === 'lend' && options?.borrowLabel) return options.borrowLabel;
  if (priceType === 'contact' && options?.contactLabel) return options.contactLabel;

  // Same rule as the web PriceBadge: a contact chip only for `contact`, otherwise the
  // formatted price — a zero-priced fixed listing reads as its zero price, never "Free".
  const money = Number(price ?? 0);
  if (!(money > 0)) {
    const credits = Number(options?.timeCreditPrice ?? 0);
    if (credits > 0 && options?.timeCreditsLabel) return options.timeCreditsLabel;
  }

  return formatMarketplaceCurrency(Number.isFinite(money) ? money : 0, currency || fallbackCurrency);
}

/**
 * Every way an item can be paid for, in words: "£85.00 or near offer", "£15.00 or 1.5 time
 * credits". `t` must know the `marketplace` namespace.
 */
export function marketplacePriceLabel(
  item: Pick<MarketplaceListingItem, 'price' | 'price_type' | 'price_currency' | 'time_credit_price'>,
  t: TFunction,
  fallbackCurrency?: string,
): string {
  const credits = Number(item.time_credit_price ?? 0);
  // `count` stays a number for the plural rules; `replace` is what is written.
  const creditsLabel = t('marketplace:common.timeCreditsPrice', { count: credits, replace: { count: formatDecimal(credits, 2) } });
  const label = formatMarketplacePrice(item.price, item.price_type, item.price_currency, t('marketplace:common.free'), fallbackCurrency, {
    timeCreditPrice: credits,
    contactLabel: t('marketplace:priceType.contact'),
    timeCreditsLabel: creditsLabel,
    borrowLabel: t('marketplace:common.borrow'),
  });
  if (!(Number(item.price ?? 0) > 0) || !isForSale(item.price_type) || item.price_type === 'contact') return label;

  const price = item.price_type === 'negotiable' ? t('marketplace:card.orNearOffer', { price: label }) : label;
  return credits > 0 ? t('marketplace:card.orTimeCredits', { price, credits: creditsLabel }) : price;
}

export function isForSale(priceType: string | undefined): boolean {
  return priceType !== 'free' && priceType !== 'lend';
}

/** The glyph beside the price label: gift for free, hammer for borrow & lend, tag otherwise. */
export function priceChipIcon(priceType: string | undefined): ComponentProps<typeof Ionicons>['name'] {
  if (priceType === 'free') return 'gift-outline';
  if (priceType === 'lend') return 'hammer-outline';
  return 'pricetag-outline';
}
