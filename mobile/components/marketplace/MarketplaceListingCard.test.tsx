// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { fireEvent, render } from '@testing-library/react-native';

import enMarketplace from '@/locales/en/marketplace.json';
import type { MarketplaceListingItem } from '@/lib/api/marketplace';

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank', currency: 'GBP' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
}));
jest.mock('@/lib/theme/useItemColours', () => ({
  ...jest.requireActual('@/lib/theme/useItemColours'),
  useCategoryListColours: () => () => null,
}));

import MarketplaceListingCard from './MarketplaceListingCard';

const item = (extra: Partial<MarketplaceListingItem> = {}): MarketplaceListingItem => ({
  id: 7, title: 'Oak table', price: 85, price_currency: 'GBP', price_type: 'fixed', condition: 'good', delivery_method: 'pickup',
  seller_type: 'private', status: 'active', image: null, image_count: 0, is_saved: false, is_own: false, is_promoted: false, views_count: 0,
  location: 'Kilkenny', created_at: new Date(Date.now() - 2 * 86_400_000).toISOString(), user: { id: 3, name: 'Ann' }, ...extra,
});
const show = (extra: Partial<MarketplaceListingItem> = {}, props: Partial<React.ComponentProps<typeof MarketplaceListingCard>> = {}) => (
  render(<MarketplaceListingCard item={item(extra)} onPress={jest.fn()} onSavePress={jest.fn()} {...props} />)
);
const card = (ui: ReturnType<typeof render>) => ui.getByTestId('marketplace-item-7');

beforeAll(() => { i18n.addResourceBundle('en', 'marketplace', enMarketplace, true, true); });

it('opens the item from anywhere on the card, and saves without opening it', () => {
  const onPress = jest.fn();
  const onSavePress = jest.fn();
  const ui = show({}, { onPress, onSavePress });
  fireEvent.press(ui.getByText('Oak table'));
  expect(onPress).toHaveBeenCalledTimes(1);
  fireEvent.press(ui.getByTestId('marketplace-save-7'));
  expect(onSavePress).toHaveBeenCalledTimes(1);
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(ui.queryByText('View')).toBeNull();
});

it('names the item on the save button and says whether it is saved', () => {
  const ui = show();
  expect(ui.getByLabelText('Save. Oak table').props.accessibilityState).toMatchObject({ selected: false });
  ui.rerender(<MarketplaceListingCard item={item({ is_saved: true })} onPress={jest.fn()} onSavePress={jest.fn()} />);
  expect(ui.getByLabelText('Remove from saved. Oak table').props.accessibilityState).toMatchObject({ selected: true });
});

it('is busy as soon as a save starts, and takes no second tap', () => {
  const onSavePress = jest.fn();
  const same = item();
  const ui = render(<MarketplaceListingCard item={same} onPress={jest.fn()} onSavePress={onSavePress} />);
  ui.rerender(<MarketplaceListingCard item={same} onPress={jest.fn()} onSavePress={onSavePress} isSaving />);
  const button = ui.getByTestId('marketplace-save-7');
  expect(button.props.accessibilityState).toMatchObject({ busy: true, disabled: true });
  fireEvent.press(button);
  expect(onSavePress).not.toHaveBeenCalled();
});

it('marks the member’s own item instead of offering to save it', () => {
  const ui = show({ is_own: true });
  expect(ui.getByText('Yours')).toBeTruthy();
  expect(ui.queryByTestId('marketplace-save-7')).toBeNull();
  expect(card(ui).props.accessibilityLabel).toContain('Yours');
  // The server gives a member their own full name; a card is no place for it.
  expect(card(ui).props.accessibilityLabel).not.toContain('Ann');
  expect(ui.getByText('2d ago')).toBeTruthy();
});

it('shows place, time posted and first name, and is read as one thing', () => {
  const ui = show();
  expect(ui.getByText('Ann · 2d ago')).toBeTruthy();
  expect(ui.getByText('Good · Kilkenny · Local pickup')).toBeTruthy();
  expect(card(ui).props.accessibilityLabel).toBe('Oak table. £85.00. Good. Kilkenny. Local pickup. Ann. 2d ago');
});

it('says who gives an item away and who owns one to borrow', () => {
  expect(show({ price_type: 'free', price: null }).getByText(/^Given by Ann/)).toBeTruthy();
  const ui = show({ price_type: 'lend', price: null, loan_terms: 'Back within a week' });
  expect(ui.getByText(/^Owner: Ann/)).toBeTruthy();
  expect(ui.getByText('Back within a week')).toBeTruthy();
});

it('does not guess how an item is handed over', () => {
  const ui = show({ delivery_method: '', location: null });
  expect(ui.getByText('Good')).toBeTruthy();
  expect(ui.queryByText(/Delivery options/)).toBeNull();
});

it('counts the stock only when several are for sale', () => {
  expect(show({ inventory_count: 3 }).getByText(/3 available/)).toBeTruthy();
  expect(show({ inventory_count: 1 }).queryByText(/available/)).toBeNull();
  expect(show({ inventory_count: 0 }).getByText(/Sold out/)).toBeTruthy();
  expect(show({ stock_status: 'sold_out' }).getByText(/Sold out/)).toBeTruthy();
  expect(show({ stock_status: 'low' }).getByText(/Few left/)).toBeTruthy();
  expect(show({ stock_status: 'in_stock' }).queryByText(/left|Sold out|Quantity/)).toBeNull();
  expect(show({ inventory_count: 3, price_type: 'free', price: null }).queryByText(/available/)).toBeNull();
});

it('says when a saved item has gone', () => {
  const ui = show({ is_available: false, status: 'sold', stock_status: 'sold_out', is_saved: true });
  expect(ui.getByText(/^No longer available · /)).toBeTruthy();
});

it.each([
  [{ price_type: 'negotiable' as const }, '£85.00 or near offer'],
  [{ time_credit_price: 1.5 }, '£85.00 or 1.5 time credits'],
  [{ price_type: 'negotiable' as const, time_credit_price: 1 }, '£85.00 or near offer or 1 time credit'],
  [{ price: null, time_credit_price: 2 }, '2 time credits'],
  [{ price_type: 'contact' as const, time_credit_price: 2 }, 'Contact seller'],
  [{ price_type: 'free' as const, price: null }, 'Free'],
  [{ price_type: 'lend' as const, price: null }, 'Borrow'],
])('says every way to pay: %j', (extra, words) => {
  expect(show(extra).getByText(words)).toBeTruthy();
});

it('says that an item is featured, and how far away it is', () => {
  const ui = show({ is_promoted: true, distance_km: 3.4 });
  expect(ui.getByText('Featured')).toBeTruthy();
  expect(ui.getByText(/3 km away/)).toBeTruthy();
});

it('is not a button when there is no page to open, and can still be taken out of Saved', () => {
  const onSavePress = jest.fn();
  const ui = show({ is_available: false, is_saved: true }, { onPress: undefined, onSavePress });
  const card = ui.getByTestId('marketplace-item-7');
  expect(card.props.accessibilityLabel).toContain('No longer available');
  expect(card.props.accessibilityRole).toBeUndefined();
  fireEvent.press(ui.getByTestId('marketplace-save-7'));
  expect(onSavePress).toHaveBeenCalledTimes(1);
});
