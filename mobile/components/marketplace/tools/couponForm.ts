// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { MerchantCoupon } from '@/lib/api/marketplace';
import { formatLocalDateTimeInput } from '@/lib/utils/dateTimeInput';
import { parseDecimalInput } from '@/lib/utils/decimal';

export type CouponAppliesTo = NonNullable<MerchantCoupon['applies_to']>;

/** What the seller types. Money is typed as money, although the server keeps hundredths. */
export interface CouponFormState {
  code: string;
  title: string;
  description: string;
  discountType: MerchantCoupon['discount_type'];
  discountValue: string;
  minOrder: string;
  maxUses: string;
  maxUsesPerMember: string;
  validFrom: string;
  validUntil: string;
  status: MerchantCoupon['status'];
  appliesTo: CouponAppliesTo;
  appliesToIds: number[];
}

export const COUPON_DISCOUNT_TYPES: readonly MerchantCoupon['discount_type'][] = ['percent', 'fixed', 'bogo'];
export const COUPON_STATUSES: readonly MerchantCoupon['status'][] = ['draft', 'active', 'paused', 'expired'];
export const COUPON_APPLIES_TO: readonly CouponAppliesTo[] = ['all_listings', 'listing_ids', 'category_ids'];

export const emptyCouponForm: CouponFormState = {
  code: '',
  title: '',
  description: '',
  discountType: 'percent',
  discountValue: '10',
  minOrder: '',
  maxUses: '',
  maxUsesPerMember: '1',
  validFrom: '',
  validUntil: '',
  status: 'draft',
  appliesTo: 'all_listings',
  appliesToIds: [],
};

function hundredthsToInput(value: number | null | undefined): string {
  return value == null ? '' : String(value / 100);
}

export function couponToForm(coupon: MerchantCoupon): CouponFormState {
  return {
    code: coupon.code ?? '',
    title: coupon.title ?? '',
    description: coupon.description ?? '',
    discountType: coupon.discount_type ?? 'percent',
    discountValue: coupon.discount_type === 'fixed'
      ? hundredthsToInput(coupon.discount_value)
      : String(coupon.discount_value ?? ''),
    minOrder: hundredthsToInput(coupon.min_order_cents),
    maxUses: coupon.max_uses != null ? String(coupon.max_uses) : '',
    maxUsesPerMember: coupon.max_uses_per_member != null ? String(coupon.max_uses_per_member) : '1',
    validFrom: formatLocalDateTimeInput(coupon.valid_from),
    validUntil: formatLocalDateTimeInput(coupon.valid_until),
    status: coupon.status ?? 'active',
    appliesTo: coupon.applies_to ?? 'all_listings',
    appliesToIds: coupon.applies_to_ids ?? [],
  };
}

/** A whole number from a decimal-pad field, comma separators included. Null when unusable. */
function roundedOrNull(value: string, times = 1): number | null {
  const parsed = parseDecimalInput(value);
  return parsed === null || !Number.isFinite(parsed) ? null : Math.round(parsed * times);
}

/**
 * The dates arrive as instants. Sent as typed they were read in the server's own time zone,
 * and moved again each time the coupon was opened and saved.
 */
export function couponPayload(form: CouponFormState, validFrom: string | null, validUntil: string | null) {
  return {
    code: form.code.trim() || null,
    title: form.title.trim(),
    description: form.description.trim() || null,
    discount_type: form.discountType,
    discount_value: form.discountType === 'bogo'
      ? null
      : form.discountType === 'fixed' ? roundedOrNull(form.discountValue, 100) : parseDecimalInput(form.discountValue),
    min_order_cents: form.minOrder ? roundedOrNull(form.minOrder, 100) : null,
    max_uses: form.maxUses ? roundedOrNull(form.maxUses) : null,
    max_uses_per_member: form.maxUsesPerMember ? roundedOrNull(form.maxUsesPerMember) ?? 1 : 1,
    valid_from: validFrom,
    valid_until: validUntil,
    status: form.status,
    applies_to: form.appliesTo,
    applies_to_ids: form.appliesTo === 'all_listings' ? [] : form.appliesToIds,
  };
}
