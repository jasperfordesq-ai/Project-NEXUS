// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { MarketplaceListingDetail, MarketplaceSettings } from '@/lib/api/marketplace';
import { changedPayload, deliveryChoices, emptyItem, itemFrom, missingFields, priceChoices, toPayload } from './itemForm';

const ON: MarketplaceSettings = {
  card_payments: true, free_items: true, shipping: true, community_delivery: true, business_sellers: true,
  hybrid_pricing: true, promotions: true, moderation: false, max_images: 20,
} as MarketplaceSettings;
const OFF = { ...ON, free_items: false, shipping: false, community_delivery: false } as MarketplaceSettings;
const listing = (over: Partial<MarketplaceListingDetail>) => ({
  title: 'Bike', description: 'Blue.', price: null, price_currency: 'EUR', price_type: 'free', quantity: 1, inventory_count: 1, ...over,
}) as MarketplaceListingDetail;

describe('a new item', () => {
  it('is one item, never an endless one', () => {
    expect(toPayload(emptyItem('free', 'EUR'))).toMatchObject({ quantity: 1, inventory_count: 1, price: 0 });
  });

  it('can be endless only when it is for sale', () => {
    const endless = { ...emptyItem('fixed', 'EUR'), isUnlimited: true };
    expect(toPayload(endless).inventory_count).toBeNull();
    // The seller changed their mind and gives it away: one item.
    expect(toPayload({ ...endless, price: 'free' }).inventory_count).toBe(1);
  });

  it('keeps time credits only on a fixed price, because the server refuses the order on any other', () => {
    const credits = { ...emptyItem('negotiable', 'EUR'), amount: '10', credits: '2' };
    expect(toPayload(credits).time_credit_price).toBeNull();
    expect(toPayload({ ...credits, price: 'fixed' }).time_credit_price).toBe(2);
    expect(toPayload({ ...credits, price: 'time_credits' })).toMatchObject({ price_type: 'fixed', price: null, time_credit_price: 2 });
  });

  it('reads a decimal comma as it was meant', () => {
    expect(toPayload({ ...emptyItem('fixed', 'EUR'), amount: '12,50' }).price).toBe(12.5);
  });
});

describe('what is missing', () => {
  it('names each thing, in the order of the page', () => {
    expect(missingFields({ ...emptyItem('fixed', 'EUR'), quantity: '1.5' }, [{ key: 'size', label: 'Size', type: 'text', required: true }]))
      .toEqual(['title', 'description', 'price', 'details', 'quantity']);
  });

  it('asks for no price when there is none to give', () => {
    const filled = { ...emptyItem('contact', 'EUR'), title: 'Bike', description: 'Blue.' };
    for (const price of ['contact', 'free', 'lend'] as const) expect(missingFields({ ...filled, price }, [])).toEqual([]);
    expect(missingFields({ ...filled, price: 'time_credits' }, [])).toEqual(['credits']);
  });
});

describe('what may be chosen', () => {
  it('follows what the community has switched on', () => {
    expect(priceChoices(OFF)).not.toContain('free');
    expect(deliveryChoices('fixed', OFF)).toEqual(['pickup']);
    expect(deliveryChoices('fixed', ON)).toEqual(['pickup', 'shipping', 'both', 'community_delivery']);
  });

  it('keeps what the item already has, so an edit does not change it unasked', () => {
    expect(priceChoices(OFF, 'free')).toContain('free');
    expect(priceChoices(ON, 'auction')[0]).toBe('auction');
    expect(deliveryChoices('fixed', OFF, 'shipping')).toEqual(['pickup', 'shipping']);
  });

  it('never posts something that is lent', () => {
    expect(deliveryChoices('lend', ON, 'both')).toEqual(['pickup', 'community_delivery']);
  });
});

describe('a saved item', () => {
  it('reads time credits without money as its own choice', () => {
    expect(itemFrom(listing({ price_type: 'fixed', time_credit_price: 3 }), 'EUR')).toMatchObject({ price: 'time_credits', credits: '3' });
  });

  it('shows an old free item without a number as one item, not as endless', () => {
    expect(itemFrom(listing({ inventory_count: null }), 'EUR')).toMatchObject({ isUnlimited: false, quantity: '1' });
    expect(itemFrom(listing({ price_type: 'fixed', price: 5, inventory_count: null }), 'EUR').isUnlimited).toBe(true);
  });
});

describe('an edit', () => {
  const before = toPayload({ ...emptyItem('fixed', 'EUR'), title: 'Bike', description: 'Blue.', amount: '10', location: 'Galway', template: { size: 'M' } });

  it('sends the title and description, and nothing else that is the same', () => {
    expect(changedPayload(before, before)).toEqual({ title: 'Bike', description: 'Blue.' });
  });

  it('sends together what the server reads together', () => {
    expect(changedPayload(before, { ...before, price: 12 })).toMatchObject({ price: 12, price_type: 'fixed', price_currency: 'EUR' });
    expect(changedPayload(before, { ...before, price: 12 })).not.toHaveProperty('inventory_count');
  });

  /** Sending the old number back would undo a sale made while the form was open. */
  it('leaves the number of items alone when only the stock settings changed', () => {
    const change = changedPayload(before, { ...before, low_stock_threshold: 3, is_oversold_protected: !before.is_oversold_protected });
    expect(change).toHaveProperty('low_stock_threshold', 3);
    expect(change).not.toHaveProperty('inventory_count');
    expect(change).not.toHaveProperty('quantity');
  });

  it('puts one back in stock when nothing was left', () => {
    const soldOut = itemFrom(listing({ price_type: 'fixed', price: 5, inventory_count: 0 }), 'EUR');
    expect(changedPayload(toPayload(soldOut), toPayload({ ...soldOut, quantity: '1' }))).toMatchObject({ quantity: 1, inventory_count: 1 });
  });

  it('says that an emptied answer is empty', () => {
    const { template_data: _gone, ...after } = before;
    expect(changedPayload(before, after)).toMatchObject({ template_data: null });
  });
});
