// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { TFunction } from 'i18next';

import type { MerchantCoupon } from '@/lib/api/marketplace';
import { formatLegacyCouponMinorAmount } from '@/lib/utils/marketplaceCurrency';

/** What a coupon takes off, in a few words. */
export function couponDiscountLabel(coupon: MerchantCoupon, currency: string | undefined, t: TFunction): string {
  if (coupon.discount_type === 'percent') return `${coupon.discount_value ?? 0}${t('publicCoupons.percentSuffix')}`;
  if (coupon.discount_type === 'fixed') {
    return t('publicCoupons.fixedValue', { value: formatLegacyCouponMinorAmount(coupon.discount_value ?? 0, currency) });
  }
  return t('publicCoupons.bogo');
}

/** What has to be true before it counts. The buyer reads these, and so does the seller at the till. */
export function couponTerms(coupon: MerchantCoupon, currency: string | undefined, t: TFunction): string[] {
  return [
    coupon.min_order_cents
      ? t('publicCoupons.minOrder', { value: formatLegacyCouponMinorAmount(coupon.min_order_cents, currency) })
      : null,
    coupon.max_uses ? t('publicCoupons.usage', { used: coupon.usage_count ?? coupon.used_count ?? 0, max: coupon.max_uses }) : null,
    coupon.max_uses_per_member ? t('publicCoupons.perMember', { count: coupon.max_uses_per_member }) : null,
    coupon.applies_to && coupon.applies_to !== 'all_listings' ? t(`publicCoupons.appliesTo.${coupon.applies_to}`) : null,
  ].filter((term): term is string => term !== null);
}
