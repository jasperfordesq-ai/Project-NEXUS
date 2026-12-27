// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { TFunction } from 'i18next';

import type { MarketplaceOrder } from '@/lib/api/marketplace';
import { dateLocale } from '@/lib/utils/dateLocale';
import { formatDecimal } from '@/lib/utils/decimal';

export type OrderMode = 'purchases' | 'sales';

const ORDER_STATUSES = new Set(['pending', 'pending_payment', 'paid', 'processing', 'shipped', 'delivered', 'completed', 'cancelled', 'disputed', 'refunded']);

/**
 * Handed over in person, so nothing is "shipped". The server words its notices by the same rule.
 */
export function isCollected(order: MarketplaceOrder): boolean {
  if (order.tracking_number) return false;
  if (order.shipping_method) return order.shipping_method === 'pickup';
  return order.given_away === true || order.listing?.delivery_method === 'pickup';
}

/** What a helper is paid, with the decimal mark of the member's language. */
export function timeCreditsText(credits: number, t: TFunction): string {
  return t('orders.deliveryTimeCredits', { count: credits, replace: { count: formatDecimal(credits, 2) } });
}

/** The server only cancels a paid order when nothing was paid. */
export function canCancel(order: MarketplaceOrder): boolean {
  return order.status === 'pending_payment' || (order.status === 'paid' && order.payment_method === 'free');
}

export function canReportProblem(order: MarketplaceOrder): boolean {
  return ['paid', 'shipped', 'delivered'].includes(order.status) && order.can_report_problem !== false;
}

/** The collection time is booked and the code has not been scanned yet. */
export function hasOpenPickup(order: MarketplaceOrder): boolean {
  return order.pickup?.status === 'reserved' && ['paid', 'shipped'].includes(order.status);
}

export function pickupTime(order: MarketplaceOrder): string | null {
  const start = order.pickup?.slot_start ? new Date(order.pickup.slot_start) : null;
  if (!start || Number.isNaN(start.getTime())) return null;
  return start.toLocaleString(dateLocale(), { dateStyle: 'medium', timeStyle: 'short' });
}

export function orderStatusLabel(order: MarketplaceOrder, t: TFunction): string {
  if (isCollected(order)) {
    if (order.status === 'paid' && order.given_away) return t('orders.collect.status.reserved');
    if (['shipped', 'delivered'].includes(order.status)) return t('orders.collect.status.collected');
  }
  return ORDER_STATUSES.has(order.status) ? t(`orders.status.${order.status}`) : t('orders.status.unknown');
}

/** What is going on, and who has to do something next. `name` is the other person. */
export function orderStatusHint(
  order: MarketplaceOrder,
  mode: OrderMode,
  name: string,
  canMessage: boolean,
  t: TFunction,
): string {
  if (!ORDER_STATUSES.has(order.status)) return t('orders.statusHint.unknown');
  if (isCollected(order)) {
    const time = hasOpenPickup(order) ? pickupTime(order) : null;
    if (order.status === 'paid' && time) return t(`orders.collect.booked.${mode}`, { name, time });
    if (order.status === 'paid' && order.given_away) {
      return canMessage
        ? t(`orders.collect.reserved.${mode}`, { name })
        : `${t(`orders.collect.reservedOnly.${mode}`, { name })} ${t('messaging.inPerson')}`;
    }
    if (order.status === 'paid') return t(`orders.collect.waiting.${mode}`, { name });
    if (order.status === 'shipped') return t(`orders.collect.toConfirm.${mode}`, { name });
    if (order.status === 'delivered') return t(`orders.collect.done.${mode}`, { name });
  }
  return t(`orders.statusHint.${mode}.${order.status}`);
}
