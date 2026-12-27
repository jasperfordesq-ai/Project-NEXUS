// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type {
  MarketplaceCategoryTemplateField,
  MarketplaceCondition,
  MarketplaceDeliveryMethod,
  MarketplaceListingDetail,
  MarketplaceListingPayload,
  MarketplacePriceType,
  MarketplaceSettings,
} from '@/lib/api/marketplace';
import { isForSale } from '@/lib/marketplace/price';
import { parseDecimalInput } from '@/lib/utils/decimal';

/** The server's own limits, so typing stops there instead of the save being refused. */
export const ITEM_LIMITS = { title: 200, tagline: 300, description: 10_000, location: 255, loanTerms: 500 } as const;

/** How an item is offered. "Time credits" is a fixed price without money; the server has no word for it. */
export type ItemPrice = MarketplacePriceType | 'time_credits';
const PRICES: ItemPrice[] = ['free', 'lend', 'fixed', 'time_credits', 'negotiable', 'contact'];
const DELIVERY: MarketplaceDeliveryMethod[] = ['pickup', 'shipping', 'both', 'community_delivery'];

/** Everything typed or chosen, except the photos and the video. */
export interface ItemForm {
  title: string;
  tagline: string;
  description: string;
  price: ItemPrice;
  amount: string;
  credits: string;
  currency: string;
  loanTerms: string;
  condition: MarketplaceCondition;
  categoryId: number | null;
  template: Record<string, string>;
  quantity: string;
  /** Never runs out. Only for something sold: a free item without a number is one item. */
  isUnlimited: boolean;
  lowStock: string;
  isOversoldProtected: boolean;
  location: string;
  delivery: MarketplaceDeliveryMethod;
  sellerType: 'private' | 'business';
}

export function emptyItem(price: ItemPrice, currency: string): ItemForm {
  return {
    title: '', tagline: '', description: '', price, amount: '', credits: '', currency, loanTerms: '',
    condition: 'good', categoryId: null, template: {}, quantity: '1', isUnlimited: false, lowStock: '5',
    isOversoldProtected: true, location: '', delivery: 'pickup', sellerType: 'private',
  };
}

const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));

export function itemFrom(listing: MarketplaceListingDetail, currency: string): ItemForm {
  const isCreditsOnly = listing.price_type === 'fixed' && !(Number(listing.price ?? 0) > 0) && Number(listing.time_credit_price ?? 0) > 0;
  const isUncounted = listing.inventory_count === null || listing.inventory_count === undefined;
  return {
    title: text(listing.title),
    tagline: text(listing.tagline),
    description: text(listing.description),
    price: isCreditsOnly ? 'time_credits' : listing.price_type ?? 'fixed',
    amount: Number(listing.price ?? 0) > 0 ? text(listing.price) : '',
    credits: text(listing.time_credit_price),
    currency: /^[A-Z]{3}$/.test(text(listing.price_currency).toUpperCase()) ? listing.price_currency.toUpperCase() : currency,
    loanTerms: listing.price_type === 'lend' ? text(listing.loan_terms) : '',
    condition: listing.condition ?? 'good',
    categoryId: listing.category?.id ?? null,
    template: Object.fromEntries(Object.entries(listing.template_data ?? {}).map(([key, value]) => [key, text(value)])),
    quantity: text(isUncounted ? listing.quantity ?? 1 : listing.inventory_count),
    isUnlimited: isUncounted && isForSale(listing.price_type),
    lowStock: text(listing.low_stock_threshold ?? 5),
    isOversoldProtected: listing.is_oversold_protected ?? true,
    location: text(listing.location),
    delivery: (listing.delivery_method as MarketplaceDeliveryMethod) ?? 'pickup',
    sellerType: listing.seller_type === 'business' ? 'business' : 'private',
  };
}

export const needsAmount = (price: ItemPrice) => price === 'fixed' || price === 'negotiable' || price === 'auction';

/** What may be chosen here. What an item already has stays on offer, so an edit never changes it unasked. */
export function priceChoices(settings: MarketplaceSettings, saved?: ItemPrice): ItemPrice[] {
  const offered = PRICES.filter((price) => price !== 'free' || settings.free_items || saved === 'free');
  return saved && !offered.includes(saved) ? [saved, ...offered] : offered;
}

export function deliveryChoices(price: ItemPrice, settings: MarketplaceSettings, saved?: MarketplaceDeliveryMethod): MarketplaceDeliveryMethod[] {
  return DELIVERY.filter((method) => {
    // Something lent is handed over and comes back: the server refuses to post it.
    const isPosted = method === 'shipping' || method === 'both';
    if (isPosted && price === 'lend') return false;
    if (method === saved) return true;
    if (isPosted) return settings.shipping;
    return method !== 'community_delivery' || settings.community_delivery;
  });
}

function wholeNumber(value: string): number | null {
  const parsed = parseDecimalInput(value);
  return parsed !== null && Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

const positive = (value: string) => {
  const parsed = parseDecimalInput(value);
  return parsed !== null && parsed > 0 ? parsed : null;
};

export type MissingField = 'title' | 'description' | 'price' | 'credits' | 'quantity' | 'details';

/** What the item still needs before it can go on show, in the order of the page. */
export function missingFields(form: ItemForm, templateFields: MarketplaceCategoryTemplateField[]): MissingField[] {
  const quantity = wholeNumber(form.quantity);
  return [
    ...(form.title.trim() ? [] : ['title' as const]),
    ...(form.description.trim() ? [] : ['description' as const]),
    ...(needsAmount(form.price) && positive(form.amount) === null ? ['price' as const] : []),
    ...(form.price === 'time_credits' && positive(form.credits) === null ? ['credits' as const] : []),
    ...(templateFields.some((field) => field.required && !form.template[field.key]?.trim()) ? ['details' as const] : []),
    ...(form.isUnlimited || (quantity !== null && quantity > 0) ? [] : ['quantity' as const]),
  ];
}

export function toPayload(form: ItemForm): MarketplaceListingPayload {
  const { price } = form;
  const forSale = isForSale(price);
  const isPosted = form.delivery === 'shipping' || form.delivery === 'both';
  const template = Object.fromEntries(Object.entries(form.template).filter(([, value]) => value.trim() !== ''));
  const count = wholeNumber(form.quantity) ?? 1;
  return {
    title: form.title.trim(),
    tagline: form.tagline.trim() || null,
    description: form.description.trim(),
    price: price === 'free' ? 0 : needsAmount(price) ? positive(form.amount) : null,
    ...(form.currency ? { price_currency: form.currency } : {}),
    price_type: price === 'time_credits' ? 'fixed' : price,
    // Only a fixed price can also be paid in time credits; on any other the server refuses the order.
    time_credit_price: price === 'time_credits' || price === 'fixed' ? positive(form.credits) : null,
    ...(price === 'lend' ? { loan_terms: form.loanTerms.trim() || null } : {}),
    category_id: form.categoryId,
    condition: form.condition,
    // An item of which nothing is left stands at 0, so that "1" is seen as a change.
    quantity: Math.max(1, count),
    inventory_count: forSale && form.isUnlimited ? null : count,
    low_stock_threshold: wholeNumber(form.lowStock) ?? 0,
    is_oversold_protected: form.isOversoldProtected,
    // No position: the server finds it from the place, and again when the place changes.
    location: form.location.trim() || null,
    delivery_method: form.delivery,
    shipping_available: isPosted,
    local_pickup: form.delivery !== 'shipping',
    seller_type: form.sellerType,
    ...(Object.keys(template).length > 0 ? { template_data: template } : {}),
  };
}

/** Fields the server reads together. */
const TOGETHER: (keyof MarketplaceListingPayload)[][] = [
  ['price', 'price_currency', 'price_type', 'time_credit_price', 'loan_terms'],
  ['quantity', 'inventory_count'],
  ['delivery_method', 'shipping_available', 'local_pickup'],
];

/**
 * What an edit sends: only what was changed. Sending the rest back would undo what happened in the
 * meantime (an item claimed while the form was open), and be refused for a choice the community has
 * since switched off.
 */
export function changedPayload(before: MarketplaceListingPayload, after: MarketplaceListingPayload): MarketplaceListingPayload {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)] as (keyof MarketplaceListingPayload)[]);
  const changed = new Set([...keys].filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])));
  for (const group of TOGETHER) {
    if (group.some((key) => changed.has(key))) group.forEach((key) => { if (key in after) changed.add(key); });
  }
  const sent = Object.fromEntries([...changed].map((key) => [key, key in after ? after[key] : null]));
  return { ...sent, title: after.title, description: after.description };
}
