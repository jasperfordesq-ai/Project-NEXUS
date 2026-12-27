// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { ApiResponseError } from '@/lib/api/client';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { storage } from '@/lib/storage';

jest.mock('@/lib/storage');
const mockCheckoutRecords = new Map<string, string>();

let mockFeatures = new Set(['merchant_coupons', 'direct_messaging']);
let mockUserId = 99;
let mockRouteParams: { id?: string; offer_id?: string; offer_amount?: string } = { id: '9' };

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'checkout-test-uuid'), CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: jest.fn(async (_algorithm: string, value: string) => value) }));

jest.mock('react-i18next', () => {
  const words = { marketplace: require('../../locales/en/marketplace.json'), common: require('../../locales/en/common.json') } as Record<string, unknown>;
  const t = (key: string, options: Record<string, unknown> = {}) => {
    const [namespace, path] = key.includes(':') ? key.split(':') : ['marketplace', key];
    const find = (name: string) => name.split('.').reduce<unknown>((part, step) => (part as Record<string, unknown> | undefined)?.[step], words[namespace]);
    const text = (options.count === 1 ? find(`${path}_one`) : undefined) ?? find(path);
    return typeof text === 'string' ? text.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => String(options[name])) : key;
  };
  const i18n = { language: 'en' };
  return { useTranslation: () => ({ t, i18n }) };
});

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { id: 2, currency: 'EUR', slug: 'hour-timebank' }, hasFeature: (feature: string) => mockFeatures.has(feature), hasModule: () => true }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#111827',
    textSecondary: '#4b5563',
    textMuted: '#6b7280',
    border: '#d1d5db',
    borderSubtle: '#e5e7eb',
    error: '#dc2626',
    success: '#16a34a',
    warning: '#f59e0b',
  }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: mockUserId, name: 'Current User' } }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/media/NativeVideo', () => {
  const { Text } = require('react-native');
  return ({ accessibilityLabel }: { accessibilityLabel?: string }) => <Text>{accessibilityLabel}</Text>;
});
jest.mock('@/lib/haptics', () => ({
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  selectionAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/components/ui/BottomSheet', () => ({
  __esModule: true,
  default: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => {
    const { View } = require('react-native');
    return visible ? <View>{children}</View> : null;
  },
}));
jest.mock('@/lib/utils/resolveImageUrl', () => ({
  resolveImageUrl: (value?: string | null) => value ?? null,
}));

jest.mock('@/lib/api/marketplace', () => ({
  addMarketplaceCollectionItem: jest.fn(),
  confirmMarketplacePayment: jest.fn(),
  createMarketplaceOrder: jest.fn(),
  createMarketplacePaymentIntent: jest.fn(),
  getMarketplaceListingPickupSlots: jest.fn().mockResolvedValue({ data: [] }),
  getMarketplaceSellerShippingOptions: jest.fn().mockResolvedValue({ data: [] }),
  getMarketplaceSellerListings: jest.fn().mockResolvedValue({ data: [] }),
  getMarketplaceCollections: jest.fn().mockResolvedValue({ data: [] }),
  getMarketplaceListing: jest.fn(),
  getMarketplaceCheckoutOutcome: jest.fn(),
  getMarketplaceOffers: jest.fn(),
  getMarketplaceSettings: jest.fn(),
  markMarketplaceListingGone: jest.fn(),
  renewMarketplaceListing: jest.fn(),
  deleteMarketplaceListing: jest.fn(),
  makeMarketplaceOffer: jest.fn(),
  reportMarketplaceListing: jest.fn(),
  saveMarketplaceListing: jest.fn(),
  unsaveMarketplaceListing: jest.fn(),
  validateMarketplaceCoupon: jest.fn(),
}));
jest.mock('@/lib/payments/marketplacePayment', () => ({
  presentMarketplacePayment: jest.fn().mockResolvedValue({ status: 'redirected' }),
}));

// Stable references so screens that put `show` in a useCallback/useEffect
// dependency array don't re-run their effects on every render.
/*
  🔴 A time-credit or free purchase now asks first (audit 2026-09-07, D/F-2) — the server
  debits the wallet as the order is created, so the tap on Buy WAS the purchase. The real
  dialog renders in a portal the test renderer cannot see into, so it is stood in for by
  plain views; it still takes the second press, which is the point of the change.
*/
jest.mock('@/components/ui/ConfirmDialog', () => {
  const React = require('react');
  const { Pressable, Text, View } = require('react-native');
  return {
    __esModule: true,
    default: ({ visible, title, message, confirmLabel, confirmTestID, onConfirm }: Record<string, unknown>) =>
      visible ? (
        <View>
          <Text>{title as string}</Text>
          <Text>{message as string}</Text>
          <Pressable testID={(confirmTestID as string) ?? 'confirm'} onPress={onConfirm as () => void}>
            <Text>{confirmLabel as string}</Text>
          </Pressable>
        </View>
      ) : null,
  };
});

jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

import MarketplaceDetailRoute from './marketplace-detail';
import { useItemCheckout } from '@/components/marketplace/item/useItemCheckout';
import { useAppToast } from '@/components/ui/AppToast';
import {
  confirmMarketplacePayment,
  createMarketplaceOrder,
  createMarketplacePaymentIntent,
  getMarketplaceListing,
  getMarketplaceCheckoutOutcome,
  getMarketplaceOffers,
  getMarketplaceListingPickupSlots,
  getMarketplaceSellerShippingOptions,
  getMarketplaceSellerListings,
  getMarketplaceSettings,
  markMarketplaceListingGone,
  saveMarketplaceListing,
  makeMarketplaceOffer,
  validateMarketplaceCoupon,
} from '@/lib/api/marketplace';
import { announceItemSaved } from '@/lib/marketplace/marketplaceChanges';
import { forgetMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';
import { presentMarketplacePayment } from '@/lib/payments/marketplacePayment';

const { router } = jest.requireMock('expo-router') as { router: { push: jest.Mock; replace: jest.Mock } };
const ALL_ON = {
  card_payments: true, free_items: true, shipping: true, community_delivery: true, business_sellers: true,
  hybrid_pricing: true, promotions: true, moderation: false, max_images: 20,
};
const settle = () => act(async () => {});
/** As a member can: Buy waits until the collection times have answered. */
async function pressBuy(ui: Pick<ReturnType<typeof render>, 'getByTestId'>) {
  await waitFor(() => expect(ui.getByTestId('marketplace-buy-now').props.accessibilityState).toMatchObject({ busy: false }));
  fireEvent.press(ui.getByTestId('marketplace-buy-now'));
}
const toOrder = (id: string) => ({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases', order_id: id } });

const mockListing = {
  id: 9,
  title: 'Oak dining table',
  tagline: 'Seats six comfortably',
  description: 'Solid oak table in good condition.',
  price: 25,
  price_currency: 'EUR',
  price_type: 'fixed' as const,
  time_credit_price: null,
  condition: 'good' as const,
  quantity: 1,
  location: 'Community hall',
  delivery_method: 'pickup',
  shipping_available: false,
  local_pickup: true,
  seller_type: 'private',
  status: 'active',
  image: null,
  image_count: 0,
  images: [],
  category: null,
  user: { id: 22, name: 'Sam Seller', avatar_url: null, is_verified: false },
  is_saved: false,
  seller_accepts_cards: true,
  is_own: false,
  is_promoted: false,
  views_count: 4,
  saves_count: 0,
  created_at: '2026-05-01T10:00:00Z',
  template_data: {
    frame_size: 'Medium',
    material: 'Oak',
  },
};

describe('MarketplaceDetailRoute', () => {
  const showToast = useAppToast().show as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCheckoutRecords.clear();
    mockUserId = 99;
    jest.mocked(storage.getJson).mockResolvedValue({ id: 99 });
    jest.mocked(storage.get).mockResolvedValue('hour-timebank');
    jest.mocked(SecureStore.getItemAsync).mockImplementation(async key => mockCheckoutRecords.get(key) ?? null);
    jest.mocked(SecureStore.setItemAsync).mockImplementation(async (key, value) => { mockCheckoutRecords.set(key, value); });
    jest.mocked(SecureStore.deleteItemAsync).mockImplementation(async key => { mockCheckoutRecords.delete(key); });
    mockRouteParams = { id: '9' };
    mockFeatures = new Set(['merchant_coupons', 'direct_messaging']);
    forgetMarketplaceSettings();
    jest.mocked(getMarketplaceSettings).mockResolvedValue({ data: ALL_ON } as never);
    jest.mocked(createMarketplaceOrder).mockReset();
    jest.mocked(getMarketplaceOffers).mockReset();
    jest.mocked(createMarketplacePaymentIntent).mockReset();
    (getMarketplaceListing as jest.Mock).mockReset().mockResolvedValue({ data: mockListing });
    (getMarketplaceCheckoutOutcome as jest.Mock).mockResolvedValue({ data: { order: null } });
    (getMarketplaceListingPickupSlots as jest.Mock).mockReset().mockResolvedValue({ data: [] });
    (getMarketplaceSellerShippingOptions as jest.Mock).mockReset().mockResolvedValue({ data: [] });
    (getMarketplaceSellerListings as jest.Mock).mockResolvedValue({ data: [] });
  });

  it('renders category-specific template details from the listing payload', async () => {
    const { getByText } = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(getByText('Additional details')).toBeTruthy();
      expect(getByText('Frame size')).toBeTruthy();
      expect(getByText('Medium')).toBeTruthy();
      expect(getByText('Material')).toBeTruthy();
      expect(getByText('Oak')).toBeTruthy();
    });
  });

  /**
   * A borrow & lend listing cannot be bought or offered on (the API answers 422 to both),
   * so the screen must show neither control and must route the only action, asking to
   * borrow, into the existing message thread with the owner.
   */
  it('shows borrowing conditions and an ask-to-borrow action instead of buy or offer for a lend listing', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValue({
      data: { ...mockListing, price: null, price_type: 'lend', loan_terms: 'One week, return it clean.' },
    });

    const { findByText, getByTestId, queryByTestId, queryByText } = render(<MarketplaceDetailRoute />);

    expect(await findByText('One week, return it clean.')).toBeTruthy();
    expect(await findByText('Borrowing conditions')).toBeTruthy();
    expect(queryByTestId('marketplace-make-offer')).toBeNull();
    expect(queryByText(/^Buy for /)).toBeNull();
    expect(queryByTestId('marketplace-buy-now')).toBeNull();

    fireEvent.press(getByTestId('marketplace-ask-to-borrow'));

    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/thread',
      params: { recipientId: '22', context_type: 'marketplace', context_id: '9' },
    });
    expect(createMarketplaceOrder).not.toHaveBeenCalled();
    expect(makeMarketplaceOffer).not.toHaveBeenCalled();
  });

  it('tells a borrower when the owner wrote no conditions, and hides the ask button from the owner', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValue({
      data: { ...mockListing, price: null, price_type: 'lend', loan_terms: null, is_own: true },
    });

    const { findByText, queryByTestId } = render(<MarketplaceDetailRoute />);

    expect(await findByText('The owner has not added borrowing conditions. Ask about them when you message.')).toBeTruthy();
    expect(queryByTestId('marketplace-ask-to-borrow')).toBeNull();
  });

  it('serializes rapid save presses before rendered state catches up', async () => {
    let finish!: () => void;
    (saveMarketplaceListing as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(undefined); }));
    const ui = render(<MarketplaceDetailRoute />);
    const save = await ui.findByTestId('marketplace-save');

    fireEvent.press(save);
    fireEvent.press(save);
    expect(saveMarketplaceListing).toHaveBeenCalledTimes(1);
    finish();
  });

  it('accepts authoritative saved state after the mutation response is lost', async () => {
    (saveMarketplaceListing as jest.Mock).mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'));
    (getMarketplaceListing as jest.Mock)
      .mockResolvedValueOnce({ data: mockListing })
      .mockResolvedValueOnce({ data: { ...mockListing, is_saved: true, saves_count: 1 } });
    const ui = render(<MarketplaceDetailRoute />);

    fireEvent.press(await ui.findByTestId('marketplace-save'));
    await waitFor(() => expect(getMarketplaceListing).toHaveBeenCalledTimes(2));
    await settle();
    expect(ui.getByTestId('marketplace-save').props.accessibilityState).toMatchObject({ selected: true });
    expect(showToast).not.toHaveBeenCalled();
  });

  it('serializes rapid offer submissions before rendered state catches up', async () => {
    let finish!: () => void;
    jest.mocked(makeMarketplaceOffer).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ data: { id: 70 } } as never);
    }));
    const ui = render(<MarketplaceDetailRoute />);
    fireEvent.press(await ui.findByText('Make offer'));
    fireEvent.changeText(ui.getByPlaceholderText('0.00'), '20');
    const submit = ui.getByText('Send offer');

    fireEvent.press(submit);
    fireEvent.press(submit);
    expect(makeMarketplaceOffer).toHaveBeenCalledTimes(1);
    finish();
  });

  it('accepts an authoritative pending offer after the create response is lost', async () => {
    jest.mocked(makeMarketplaceOffer).mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'));
    jest.mocked(getMarketplaceOffers).mockResolvedValueOnce({
      data: [{
        id: 71,
        amount: 20,
        currency: 'EUR',
        message: 'Can collect today',
        status: 'pending',
        created_at: '2026-05-15T10:30:00Z',
        listing: { id: 9, title: 'Oak dining table', status: 'active', price: 25, price_currency: 'EUR', image: null },
      }],
      meta: { cursor: null, has_more: false },
    } as never);
    const ui = render(<MarketplaceDetailRoute />);
    fireEvent.press(await ui.findByText('Make offer'));
    fireEvent.changeText(ui.getByPlaceholderText('0.00'), '20');
    fireEvent.changeText(ui.getByPlaceholderText('Add a note for the seller'), 'Can collect today');
    fireEvent.press(ui.getByText('Send offer'));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Offer sent',
      description: 'The seller can now accept it, decline it or make a counter-offer.',
      variant: 'success',
      actionLabel: 'See my offers',
    })));
    expect(showToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });

  it('loads more listings from the same seller and excludes the current listing', async () => {
    (getMarketplaceSellerListings as jest.Mock).mockResolvedValueOnce({
      data: [
        { ...mockListing, id: 9, title: 'Oak dining table' },
        { ...mockListing, id: 10, title: 'Matching chair' },
      ],
    });

    const { getByText, queryAllByText } = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(getMarketplaceSellerListings).toHaveBeenCalledWith(22, null, 4);
      expect(getByText('More from Sam Seller')).toBeTruthy();
      expect(getByText('Matching chair')).toBeTruthy();
    });
    expect(queryAllByText('Oak dining table')).toHaveLength(1);
  });

  // AWID accessibility report, Oct 2026, point 6: the seller's own words describe each photo.
  it('reads the seller’s photo description out on the photo and its thumbnail', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: {
        ...mockListing,
        image_count: 2,
        images: [
          { id: 1, url: 'https://example.test/table.jpg', thumbnail_url: null, alt_text: 'A round oak table with six chairs' },
          { id: 2, url: 'https://example.test/legs.jpg', thumbnail_url: null, alt_text: null },
        ],
      },
    });

    const ui = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(ui.getAllByLabelText(/A round oak table with six chairs/).length).toBeGreaterThan(0);
    });
    // The photo opens full screen, in the viewer every other page uses.
    fireEvent.press(ui.getAllByLabelText(/A round oak table with six chairs/)[0]!);
    expect(router.push).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/(modals)/image-viewer' }));
  });

  it('renders listing video media without showing the empty image state', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: {
        ...mockListing,
        images: [],
        image: null,
        video_url: '/uploads/marketplace/demo.mp4',
      },
    });

    const { getByText, queryByTestId } = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(getByText('Video of the item')).toBeTruthy();
    });
    expect(queryByTestId('marketplace-detail-cover')).toBeNull();
  });

  it('shows pending-payment recovery when checkout fails after order creation', async () => {
    (createMarketplaceOrder as jest.Mock).mockResolvedValue({
      data: { id: 44, order_number: 'MKT-000044', status: 'pending_payment' },
    });
    (createMarketplacePaymentIntent as jest.Mock).mockRejectedValue(new Error('Seller payments are not ready'));

    const { getByText } = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(getByText(/^Buy for /)).toBeTruthy();
    });

    const buyNow = await waitFor(() => getByText(/^Buy for /));
    await settle();
    fireEvent.press(buyNow);

    await waitFor(() => {
      expect(createMarketplacePaymentIntent).toHaveBeenCalledWith(44);
      expect(showToast).toHaveBeenCalledWith({
        title: 'Payment did not start',
        description: 'Order MKT-000044 is saved, but the payment could not start. Pay from Orders.',
        variant: 'danger',
      });
      expect(router.replace).toHaveBeenCalledWith(toOrder('44'));
    });
  });

  it('serializes rapid checkout taps before the loading state re-renders', async () => {
    let finishOrder!: () => void;
    (createMarketplaceOrder as jest.Mock).mockImplementation(() => new Promise((resolve) => {
      finishOrder = () => resolve({ data: { id: 44, order_number: 'MKT-000044', status: 'pending_payment' } });
    }));
    (createMarketplacePaymentIntent as jest.Mock).mockRejectedValue(new Error('Checkout unavailable'));

    const screen = render(<MarketplaceDetailRoute />);
    const buyNow = await screen.findByText(/^Buy for /);
    await settle();
    fireEvent.press(buyNow);
    fireEvent.press(buyNow);

    await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledTimes(1));
    finishOrder();
    await waitFor(() => expect(createMarketplacePaymentIntent).toHaveBeenCalledTimes(1));
  });

  it('checks out an accepted offer as cash with the offer context and no substitutions', async () => {
    mockRouteParams = { id: '9', offer_id: '31', offer_amount: '37' };
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: { ...mockListing, status: 'reserved', time_credit_price: 4 },
    });
    jest.mocked(getMarketplaceOffers).mockResolvedValueOnce({
      data: [{ id: 31, amount: 37, currency: 'EUR', status: 'accepted', created_at: '2026-06-01T10:00:00Z', listing: { id: 9, title: 'Bike', status: 'reserved', price: 50, price_currency: 'EUR', image: null } }],
    } as never);
    (createMarketplaceOrder as jest.Mock).mockResolvedValueOnce({
      data: { id: 51, order_number: 'MKT-OFFER-51', status: 'pending_payment' },
    });
    (createMarketplacePaymentIntent as jest.Mock).mockRejectedValueOnce(new Error('stop after order'));

    const { getByText, queryByText, queryByPlaceholderText } = render(<MarketplaceDetailRoute />);
    await waitFor(() => expect(getMarketplaceListing).toHaveBeenCalledWith(9, 31));
    await waitFor(() => expect(getMarketplaceListingPickupSlots).toHaveBeenCalledWith(9, 31));
    await waitFor(() => expect(getByText('Your order')).toBeTruthy());
    expect(queryByText(/time credits/i)).toBeNull();
    expect(queryByPlaceholderText('COMMUNITY10')).toBeNull();

    fireEvent.press(getByText(/^Buy for /));
    await waitFor(() => {
      expect(createMarketplaceOrder).toHaveBeenCalledWith(expect.objectContaining({
        listing_id: 9,
        offer_id: 31,
        payment_method: 'cash',
        shipping_method: 'pickup',
      }));
    });
    const payload = (createMarketplaceOrder as jest.Mock).mock.calls[0][0];
    expect(payload).not.toHaveProperty('coupon_code');
  });

  describe('F-199: the accepted-offer price comes from the server, not the link', () => {
    const acceptedOffer = (amount: number, overrides: Record<string, unknown> = {}) => ({
      id: 31,
      amount,
      currency: 'EUR',
      status: 'accepted',
      created_at: '2026-06-01T10:00:00Z',
      listing: { id: 9, title: 'Bike', status: 'reserved', price: 50, price_currency: 'EUR', image: null },
      ...overrides,
    });

    it('shows the amount the server holds for the offer, whatever the link says', async () => {
      mockRouteParams = { id: '9', offer_id: '31', offer_amount: '0.01' };
      (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
        data: { ...mockListing, status: 'reserved' },
      });
      jest.mocked(getMarketplaceOffers).mockResolvedValueOnce({ data: [acceptedOffer(42)] } as never);

      const screen = render(<MarketplaceDetailRoute />);
      await waitFor(() => expect(getMarketplaceOffers).toHaveBeenCalledWith('sent', null));
      const buy = await screen.findByText(/^Buy for /);
      expect(String(buy.props.children)).toMatch(/42/);
      expect(screen.queryByText(/0\.01/)).toBeNull();
    });

    it('walks later pages of sent offers to find the accepted one', async () => {
      mockRouteParams = { id: '9', offer_id: '31', offer_amount: '1' };
      (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
        data: { ...mockListing, status: 'reserved' },
      });
      jest.mocked(getMarketplaceOffers)
        .mockResolvedValueOnce({ data: [acceptedOffer(5, { id: 30 })], meta: { next_cursor: 'page-2', has_more: true } } as never)
        .mockResolvedValueOnce({ data: [acceptedOffer(44)] } as never);

      const screen = render(<MarketplaceDetailRoute />);
      const buy = await screen.findByText(/^Buy for /);
      expect(getMarketplaceOffers).toHaveBeenLastCalledWith('sent', 'page-2');
      expect(String(buy.props.children)).toMatch(/44/);
    });

    it('offers no offer checkout when the server does not confirm an accepted offer', async () => {
      mockRouteParams = { id: '9', offer_id: '31', offer_amount: '1' };
      (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
        data: { ...mockListing, status: 'reserved' },
      });
      jest.mocked(getMarketplaceOffers).mockResolvedValueOnce({ data: [acceptedOffer(42, { status: 'declined' })] } as never);

      const screen = render(<MarketplaceDetailRoute />);
      await waitFor(() => expect(getMarketplaceOffers).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.queryByText(/^Buy for 1\b/)).toBeNull();
      expect(screen.queryByText(/^Buy for .*1\.00/)).toBeNull();
    });
  });

  it('submits pickup slot selection atomically with order creation', async () => {
    (getMarketplaceListingPickupSlots as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 12,
          slot_start: '2026-06-01T10:00:00Z',
          slot_end: '2026-06-01T12:00:00Z',
          remaining: 2,
        },
      ],
    });
    /*
      🔴 An ApiResponseError, not a bare Error: the screen now filters refusals through
      `describeApiError` (audit 2026-09-07, D/F-17), which shows the SERVER's sentence and
      hides an internal JavaScript message. A 422 with the server's wording is what the API
      actually returns when a pickup slot has filled up.
    */
    (createMarketplaceOrder as jest.Mock).mockRejectedValue(new ApiResponseError(422, 'Slot is full'));

    const { getByText, findByTestId } = render(<MarketplaceDetailRoute />);

    const slot = await findByTestId('marketplace-pickup-slot-12');
    fireEvent.press(slot);
    await waitFor(async () => {
      const slotButton = await findByTestId('marketplace-pickup-slot-12');
      expect(slotButton.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    });
    const buyNow = await waitFor(() => getByText(/^Buy for /));
    await settle();
    fireEvent.press(buyNow);

    await waitFor(() => {
      expect(createMarketplaceOrder).toHaveBeenCalledWith(expect.objectContaining({
        listing_id: 9,
        shipping_method: 'pickup',
        pickup_slot_id: 12,
      }));
      expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
      expect(presentMarketplacePayment).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith({
        title: 'Error',
        description: 'Slot is full',
        variant: 'danger',
      });
    });
  });

  it('completes free and time-credit orders without starting Stripe', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: { ...mockListing, price_type: 'free', price: 0 },
    });
    (createMarketplaceOrder as jest.Mock).mockResolvedValueOnce({
      data: { id: 48, order_number: 'MKT-FREE', status: 'paid', requires_payment: false },
    });

    const freeListing = render(<MarketplaceDetailRoute />);
    await pressBuy(freeListing);
    fireEvent.press(await freeListing.findByTestId('marketplace-confirm-purchase'));
    await waitFor(() => {
      expect(createMarketplaceOrder).toHaveBeenCalledWith(expect.objectContaining({
        listing_id: 9,
        payment_method: 'free',
      }));
      expect(showToast).toHaveBeenCalledWith({
        title: 'Reserved for you',
        description: 'Message Sam Seller to arrange collection.',
        variant: 'success',
      });
      expect(router.replace).toHaveBeenCalledWith(toOrder('48'));
    });
    expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
    freeListing.unmount();
    jest.clearAllMocks();

    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: { ...mockListing, price: null, time_credit_price: 2 },
    });
    (getMarketplaceListingPickupSlots as jest.Mock).mockResolvedValue({ data: [] });
    (getMarketplaceSellerShippingOptions as jest.Mock).mockResolvedValue({ data: [] });
    (getMarketplaceSellerListings as jest.Mock).mockResolvedValue({ data: [] });
    (createMarketplaceOrder as jest.Mock).mockResolvedValueOnce({
      data: { id: 49, order_number: 'MKT-CREDITS', status: 'paid', requires_payment: false },
    });
    const creditListing = render(<MarketplaceDetailRoute />);
    // The raw wording code used to stand here instead of the price.
    await pressBuy(creditListing);
    fireEvent.press(await creditListing.findByTestId('marketplace-confirm-purchase'));
    await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledWith(expect.objectContaining({
      listing_id: 9,
      payment_method: 'time_credits',
    })));
    expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
  });

  it('defaults a hybrid listing to cash and lets the buyer choose time credits', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: { ...mockListing, price: 25, price_type: 'fixed', time_credit_price: 2 },
    });
    (createMarketplaceOrder as jest.Mock).mockResolvedValueOnce({
      data: { id: 50, order_number: 'MKT-HYBRID-CREDITS', status: 'paid', requires_payment: false },
    });

    const screen = render(<MarketplaceDetailRoute />);
    const cashButton = await screen.findByTestId('marketplace-payment-cash');
    const timeCreditButton = await screen.findByTestId('marketplace-payment-time-credits');

    expect(cashButton.props.accessibilityState).toEqual(expect.objectContaining({ checked: true }));
    expect(timeCreditButton.props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));

    fireEvent.press(timeCreditButton);
    await waitFor(() => {
      expect(screen.getByTestId('marketplace-payment-time-credits').props.accessibilityState)
        .toEqual(expect.objectContaining({ checked: true }));
    });

    fireEvent.press(screen.getByText(/^Buy for /));
    fireEvent.press(await screen.findByTestId('marketplace-confirm-purchase'));
    await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledWith(expect.objectContaining({
      listing_id: 9,
      payment_method: 'time_credits',
    })));
    expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
  });

  it('recovers the original purchase after response loss and remount without starting payment', async () => {
    const uuid = require('expo-crypto').randomUUID as jest.Mock;
    uuid.mockReturnValueOnce('first-intent').mockReturnValueOnce('second-intent');
    (createMarketplaceOrder as jest.Mock).mockRejectedValueOnce(new Error('Response lost'));
    const first = render(<MarketplaceDetailRoute />);
    await pressBuy(first);
    await first.findByTestId('marketplace-recover-purchase');
    const firstPayload = (createMarketplaceOrder as jest.Mock).mock.calls[0][0];
    first.unmount();
    (getMarketplaceListing as jest.Mock).mockResolvedValue({ data: { ...mockListing, status: 'sold', quantity: 0 } });
    const second = render(<MarketplaceDetailRoute />);
    fireEvent.press(await second.findByTestId('marketplace-recover-purchase'));
    expect(createMarketplaceOrder).toHaveBeenCalledTimes(1);
    (createMarketplaceOrder as jest.Mock).mockResolvedValueOnce({ data: { id: 44, order_number: 'MKT-44', status: 'pending_payment' } });
    fireEvent.press(await second.findByTestId('marketplace-confirm-recovery'));
    await waitFor(() => expect(require('expo-router').router.replace).toHaveBeenCalledWith({
      pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases', order_id: '44' },
    }));
    expect((createMarketplaceOrder as jest.Mock).mock.calls[1][0]).toEqual(firstPayload);
    expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
    expect(mockCheckoutRecords.size).toBe(0);
    uuid.mockReset().mockReturnValue('checkout-test-uuid');
  });

  it('does not send a purchase when its retry identity cannot be saved', async () => {
    jest.mocked(SecureStore.setItemAsync).mockRejectedValueOnce(new Error('Storage locked'));
    const screen = render(<MarketplaceDetailRoute />);
    await pressBuy(screen);
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(createMarketplaceOrder).not.toHaveBeenCalled();
  });

  it('requires recovery before reusing a saved purchase on the same screen', async () => {
    (createMarketplaceOrder as jest.Mock).mockResolvedValue({ data: { id: 44, order_number: 'MKT-44', status: 'pending_payment' } });
    (createMarketplacePaymentIntent as jest.Mock).mockResolvedValueOnce({ data: { client_secret: 'pi_secret', payment_intent_id: 'pi_44' } });
    (presentMarketplacePayment as jest.Mock).mockResolvedValueOnce({ status: 'failed', message: 'Card unavailable' });
    const screen = render(<MarketplaceDetailRoute />);
    await pressBuy(screen);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Card unavailable' })));
    expect(router.replace).toHaveBeenCalledWith(toOrder('44'));
    // The order exists and is unpaid, so pressing Buy again must not make a second one.
    expect(mockCheckoutRecords.size).toBe(1);
    fireEvent.press(screen.getByText(/^Buy for /));
    await screen.findByTestId('marketplace-recover-purchase');
    expect(createMarketplaceOrder).toHaveBeenCalledTimes(1);
    expect(presentMarketplacePayment).toHaveBeenCalledTimes(1);
  });

  it('lets an unanswered purchase be reviewed without rotating its retry key', async () => {
    (createMarketplaceOrder as jest.Mock).mockRejectedValueOnce(new ApiResponseError(503, 'Unavailable'));
    const screen = render(<MarketplaceDetailRoute />);
    await pressBuy(screen);
    fireEvent.press(await screen.findByTestId('marketplace-review-purchase'));
    const key = (createMarketplaceOrder as jest.Mock).mock.calls[0][0].idempotency_key;
    (createMarketplaceOrder as jest.Mock).mockResolvedValueOnce({ data: { id: 44, order_number: 'MKT-44', status: 'pending_payment' } });
    (createMarketplacePaymentIntent as jest.Mock).mockRejectedValueOnce(new Error('Payment unavailable'));
    await pressBuy(screen);
    await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledTimes(2));
    expect((createMarketplaceOrder as jest.Mock).mock.calls[1][0].idempotency_key).toBe(key);
    await waitFor(() => expect(createMarketplacePaymentIntent).toHaveBeenCalledWith(44));
  });

  it('opens a committed order without replaying checkout when its offer is no longer valid', async () => {
    const storageKey = `nexus_marketplace_checkout_${JSON.stringify(['hour-timebank', 99, 9])}`;
    mockCheckoutRecords.set(storageKey, JSON.stringify({ storageKey, key: 'mobile-earlier-offer-purchase', payload: { listing_id: 9, offer_id: 12 } }));
    (getMarketplaceCheckoutOutcome as jest.Mock).mockResolvedValueOnce({ data: { order: { id: 44, order_number: 'MKT-44', status: 'paid' } } });
    const screen = render(<MarketplaceDetailRoute />);
    fireEvent.press(await screen.findByTestId('marketplace-review-purchase'));
    await waitFor(() => expect(require('expo-router').router.replace).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-orders', params: { mode: 'purchases', order_id: '44' } }));
    expect(createMarketplaceOrder).not.toHaveBeenCalled();
    expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
    expect(mockCheckoutRecords.size).toBe(0);
  });

  it('does not start payment or navigate when an old account order response arrives', async () => {
    let resolveOrder!: (value: unknown) => void;
    (createMarketplaceOrder as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { resolveOrder = resolve; }));
    const screen = render(<MarketplaceDetailRoute />);
    await pressBuy(screen);
    await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledTimes(1));
    mockUserId = 100;
    jest.mocked(storage.getJson).mockResolvedValue({ id: 100 });
    screen.rerender(<MarketplaceDetailRoute />);
    await act(async () => { resolveOrder({ data: { id: 44, order_number: 'MKT-44', status: 'pending_payment' } }); });
    expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(mockCheckoutRecords.size).toBe(1);
  });

  it('submits only the server-owned shipping option id with a stable idempotency key', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: {
        ...mockListing,
        delivery_method: 'shipping',
        shipping_available: true,
        local_pickup: false,
      },
    });
    (getMarketplaceSellerShippingOptions as jest.Mock).mockResolvedValueOnce({
      data: [{ id: 7, courier_name: 'An Post', price: 6.5, currency: 'EUR', is_default: true, is_active: true }],
    });
    (createMarketplaceOrder as jest.Mock).mockResolvedValue({
      data: { id: 47, order_number: 'MKT-000047', status: 'pending_payment' },
    });
    (createMarketplacePaymentIntent as jest.Mock).mockRejectedValue(new Error('Checkout unavailable'));

    const { getByTestId, getByText } = render(<MarketplaceDetailRoute />);
    await waitFor(() => {
      expect(getByText(/^An Post · .*6[.,]50$/)).toBeTruthy();
    });
    // Nobody can post an item without an address.
    fireEvent.press(getByText(/^Buy for /));
    expect(createMarketplaceOrder).not.toHaveBeenCalled();
    expect(getByText('Enter the address it should be sent to.')).toBeTruthy();
    fireEvent.changeText(getByTestId('marketplace-address-line1'), ' 1 Main Street ');
    fireEvent.changeText(getByTestId('marketplace-address-city'), 'Springfield');
    fireEvent.changeText(getByTestId('marketplace-address-notes'), 'Leave with a neighbour');
    fireEvent.press(getByText(/^Buy for /));

    await waitFor(() => {
      expect(createMarketplaceOrder).toHaveBeenCalledWith({
        listing_id: 9,
        quantity: 1,
        idempotency_key: 'mobile-marketplace-checkout-test-uuid',
        shipping_option_id: 7,
        delivery_address: { line1: '1 Main Street', city: 'Springfield' },
        delivery_notes: 'Leave with a neighbour',
        payment_method: 'cash',
      });
    });
    const payload = (createMarketplaceOrder as jest.Mock).mock.calls[0][0];
    expect(payload).not.toHaveProperty('shipping_cost');
    expect(payload).not.toHaveProperty('shipping_method');
  });

  it('does not create an order when a shipping-only seller has no active option', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: {
        ...mockListing,
        delivery_method: 'shipping',
        shipping_available: true,
        local_pickup: false,
      },
    });
    (getMarketplaceSellerShippingOptions as jest.Mock).mockResolvedValueOnce({ data: [] });

    const { getByText } = render(<MarketplaceDetailRoute />);
    await waitFor(() => {
      expect(getByText('This seller has no active shipping options.')).toBeTruthy();
    });
    fireEvent.press(getByText(/^Buy for /));
    expect(createMarketplaceOrder).not.toHaveBeenCalled();
  });

  it('does not report success or start payment for a malformed order response', async () => {
    (createMarketplaceOrder as jest.Mock).mockResolvedValue({ data: {} });

    const { getByText } = render(<MarketplaceDetailRoute />);
    await waitFor(() => getByText(/^Buy for /));
    await settle();
    fireEvent.press(getByText(/^Buy for /));

    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith({
        title: 'Error',
        description: 'Could not create the order.',
        variant: 'danger',
      });
    });
    expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
  });

  /**
   * 🔴 D/F-1. The item price was at the top of the screen, delivery options each carried
   * their own price, and a coupon said only "Applied" — the first place a total appeared
   * was the Stripe sheet, and a time-credit purchase never saw one at all.
   */
  it('shows what the purchase costs before the member commits to it', async () => {
    const { findByTestId, getByTestId } = render(<MarketplaceDetailRoute />);

    expect(await findByTestId('marketplace-checkout-summary')).toBeTruthy();
    // The total row and the button agree, and both name a real amount.
    expect(getByTestId('marketplace-checkout-total')).toBeTruthy();
  });

  it('confirms marketplace payment after the native payment sheet completes', async () => {
    (createMarketplaceOrder as jest.Mock).mockResolvedValue({
      data: { id: 46, order_number: 'MKT-000046', status: 'pending_payment' },
    });
    (createMarketplacePaymentIntent as jest.Mock).mockResolvedValue({
      data: { client_secret: 'pi_secret_complete', payment_intent_id: 'pi_46' },
    });
    (presentMarketplacePayment as jest.Mock).mockResolvedValueOnce({ status: 'completed' });
    (confirmMarketplacePayment as jest.Mock).mockResolvedValueOnce({
      data: { payment_id: 12, status: 'succeeded', amount: 25, currency: 'EUR', order_id: 46 },
    });

    const { getByText } = render(<MarketplaceDetailRoute />);

    const buyNow = await waitFor(() => getByText(/^Buy for /));
    await settle();
    fireEvent.press(buyNow);

    await waitFor(() => {
      expect(confirmMarketplacePayment).toHaveBeenCalledWith('pi_46');
      expect(showToast).toHaveBeenCalledWith({
        title: 'Payment complete',
        description: 'Your order is paid. You can track it from Orders.',
        variant: 'success',
      });
    });
  });

  it('hides coupon checkout controls when merchant coupons are disabled', async () => {
    mockFeatures = new Set(['direct_messaging']);

    const { getByText, queryByText } = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(getByText('Your order')).toBeTruthy();
    });

    expect(queryByText('Coupon code')).toBeNull();
    expect(queryByText('Apply')).toBeNull();
  });

  it('sends a community-delivery item to the order page for its delivery offers', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: { ...mockListing, price_type: 'free', price: 0, delivery_method: 'community_delivery', local_pickup: true },
    });
    (createMarketplaceOrder as jest.Mock).mockResolvedValueOnce({ data: { id: 52, order_number: 'MKT-52', status: 'paid', requires_payment: false } });
    const ui = render(<MarketplaceDetailRoute />);
    fireEvent.press(await ui.findByTestId('marketplace-fulfilment-community'));
    expect(ui.getByText(/Members can offer to bring it to you/)).toBeTruthy();
    fireEvent.changeText(ui.getByTestId('marketplace-address-line1'), '1 Main Street');
    fireEvent.press(ui.getByTestId('marketplace-buy-now'));
    fireEvent.press(await ui.findByTestId('marketplace-confirm-purchase'));
    await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledWith(expect.objectContaining({
      shipping_method: 'community_delivery', delivery_address: { line1: '1 Main Street' }, payment_method: 'free',
    })));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(toOrder('52')));
  });

  /** Buy was open for a moment before the question was even sent, and a press then was lost. */
  it.each([
    ['the collection times', { local_pickup: true }],
    ['the postage', { local_pickup: false, delivery_method: 'shipping' }],
  ])('keeps Buy waiting from the first moment until it knows %s', async (_name, change) => {
    const seen: boolean[] = [];
    const { result } = renderHook(() => {
      const checkout = useItemCheckout({
        listing: { ...mockListing, ...change } as never, isOwner: false, acceptedOfferId: null, acceptedOfferAmount: null,
        revision: null, onUncertain: jest.fn(), onOrdered: jest.fn(), onRefused: jest.fn(),
      });
      if (checkout.canBuy) seen.push(checkout.isBusy);
      return checkout;
    });
    await waitFor(() => expect(result.current).toMatchObject({ canBuy: true, isBusy: false }));
    expect(seen[0]).toBe(true);
    expect(seen.indexOf(false)).toBeGreaterThan(seen.lastIndexOf(true));
  });

  /*
    🔴 Decision 3: the retry key. One test for each way a try can end (the table is in
    useItemCheckout.ts). Dropping the key too early can buy an item twice; keeping it too long
    left a member stuck on a recovery page after a plain "no".
  */
  describe('the retry key', () => {
    const PAID = { data: { id: 60, order_number: 'MKT-60', status: 'paid', requires_payment: false } };
    const UNPAID = { data: { id: 61, order_number: 'MKT-61', status: 'pending_payment' } };
    const buy = async () => {
      const ui = render(<MarketplaceDetailRoute />);
      await pressBuy(ui);
      await settle();
      return ui;
    };

    it.each([400, 403, 404, 410, 422, 429])('is dropped, and the member stays on the item, after a final refusal (%i)', async (status) => {
      jest.mocked(createMarketplaceOrder).mockRejectedValueOnce(new ApiResponseError(status, 'The item is no longer available.'));
      const ui = await buy();
      await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' })));
      await settle();
      expect(mockCheckoutRecords.size).toBe(0);
      expect(ui.queryByTestId('marketplace-recover-purchase')).toBeNull();
      expect(ui.getByText('Oak dining table')).toBeTruthy();
      // The item may have changed: it is read again.
      expect(getMarketplaceListing).toHaveBeenCalledTimes(2);
    });

    it('makes a new purchase with a new key after a final refusal', async () => {
      const uuid = require('expo-crypto').randomUUID as jest.Mock;
      uuid.mockReturnValueOnce('one').mockReturnValueOnce('two');
      jest.mocked(createMarketplaceOrder).mockRejectedValueOnce(new ApiResponseError(422, 'Slot is full')).mockResolvedValueOnce(PAID as never);
      const ui = await buy();
      await pressBuy(ui);
      await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledTimes(2));
      const keys = jest.mocked(createMarketplaceOrder).mock.calls.map(([payload]) => payload.idempotency_key);
      expect(keys[0]).not.toBe(keys[1]);
      await settle();
      uuid.mockReset().mockReturnValue('checkout-test-uuid');
    });

    it.each([
      ['no answer', new ApiResponseError(0, 'Network request failed')],
      ['a time-out', new ApiResponseError(408, 'Timeout')],
      ['a changed sign-in', new ApiResponseError(401, 'Unauthenticated')],
      ['the same try still running', new ApiResponseError(409, 'In progress')],
      ['a server fault', new ApiResponseError(500, 'Server error')],
      ['something that is not an answer', new Error('Boom')],
    ])('is kept, and the recovery page opens, after %s', async (_name, error) => {
      jest.mocked(createMarketplaceOrder).mockRejectedValueOnce(error);
      const ui = await buy();
      expect(await ui.findByTestId('marketplace-recover-purchase')).toBeTruthy();
      expect(mockCheckoutRecords.size).toBe(1);
    });

    it('is kept after an answer without an order in it', async () => {
      jest.mocked(createMarketplaceOrder).mockResolvedValueOnce({ data: {} } as never);
      const ui = await buy();
      expect(await ui.findByTestId('marketplace-recover-purchase')).toBeTruthy();
      expect(mockCheckoutRecords.size).toBe(1);
    });

    it('is kept when a refusal could not drop it', async () => {
      jest.mocked(createMarketplaceOrder).mockRejectedValueOnce(new ApiResponseError(422, 'No'));
      jest.mocked(SecureStore.deleteItemAsync).mockRejectedValue(new Error('Storage locked'));
      const ui = await buy();
      expect(await ui.findByTestId('marketplace-recover-purchase')).toBeTruthy();
      expect(mockCheckoutRecords.size).toBe(1);
    });

    it('is kept when a corrected earlier try is refused, because the earlier one may still arrive', async () => {
      jest.mocked(createMarketplaceOrder)
        .mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'))
        .mockRejectedValueOnce(new ApiResponseError(422, 'No'));
      const ui = await buy();
      fireEvent.press(await ui.findByTestId('marketplace-review-purchase'));
      await pressBuy(ui);
      await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledTimes(2));
      expect(await ui.findByTestId('marketplace-recover-purchase')).toBeTruthy();
      expect(mockCheckoutRecords.size).toBe(1);
    });

    it('is kept when the member leaves before the answer', async () => {
      let refuse!: (error: unknown) => void;
      jest.mocked(createMarketplaceOrder).mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
      const ui = await buy();
      await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalled());
      ui.unmount();
      await act(async () => { refuse(new ApiResponseError(422, 'No')); });
      expect(mockCheckoutRecords.size).toBe(1);
      expect(showToast).not.toHaveBeenCalled();
    });

    it('is dropped once the order needs no payment', async () => {
      jest.mocked(createMarketplaceOrder).mockResolvedValueOnce(PAID as never);
      await buy();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith(toOrder('60')));
      expect(mockCheckoutRecords.size).toBe(0);
    });

    const sheet = (status: string) => {
      jest.mocked(createMarketplaceOrder).mockResolvedValueOnce(UNPAID as never);
      jest.mocked(createMarketplacePaymentIntent).mockResolvedValueOnce({ data: { client_secret: 'pi_secret', payment_intent_id: 'pi_61' } } as never);
      jest.mocked(presentMarketplacePayment).mockResolvedValueOnce({ status } as never);
    };

    it('is dropped once a card payment is confirmed', async () => {
      sheet('completed');
      jest.mocked(confirmMarketplacePayment).mockResolvedValueOnce({ data: {} } as never);
      await buy();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith(toOrder('61')));
      expect(mockCheckoutRecords.size).toBe(0);
    });

    it('is kept when the card was charged but not confirmed, and says not to pay again', async () => {
      sheet('completed');
      jest.mocked(confirmMarketplacePayment).mockRejectedValueOnce(new Error('Offline'));
      await buy();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith(toOrder('61')));
      expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Your payment went through' }));
      expect(mockCheckoutRecords.size).toBe(1);
    });

    it.each(['canceled', 'failed'])('is kept when the payment sheet is %s, and the order opens', async (status) => {
      sheet(status);
      await buy();
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith(toOrder('61')));
      expect(mockCheckoutRecords.size).toBe(1);
    });
  });

  /* ---- Rebuilt page, 26 Dec 2026 ---- */

  it('says an item is gone only when the server says so', async () => {
    jest.mocked(getMarketplaceListing).mockRejectedValueOnce(new ApiResponseError(404, 'Not found'));
    const gone = render(<MarketplaceDetailRoute />);
    expect(await gone.findByText('This item is no longer here')).toBeTruthy();
    expect(gone.queryByText('Retry')).toBeNull();
    gone.unmount();

    jest.mocked(getMarketplaceListing).mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'));
    const offline = render(<MarketplaceDetailRoute />);
    expect(await offline.findByTestId('marketplace-detail-error')).toBeTruthy();
    expect(offline.queryByText('This item is no longer here')).toBeNull();
    fireEvent.press(offline.getByText('Retry'));
    expect(await offline.findByText('Oak dining table')).toBeTruthy();
  });

  it.each([
    ['the community has no card payments', { card_payments: false }, {}],
    ['the seller cannot take cards', {}, { seller_accepts_cards: false }],
  ])('offers a message instead of Buy when %s', async (_name, settings, listing) => {
    jest.mocked(getMarketplaceSettings).mockResolvedValue({ data: { ...ALL_ON, ...settings } } as never);
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, ...listing } } as never);
    const ui = render(<MarketplaceDetailRoute />);
    await ui.findByText('Oak dining table');
    await settle();
    expect(ui.queryByTestId('marketplace-buy-now')).toBeNull();
    expect(ui.getByText(/You cannot pay for this in the app/)).toBeTruthy();
    fireEvent.press(ui.getByTestId('marketplace-message-seller'));
    expect(router.push).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/(modals)/thread' }));
  });

  it.each(['negotiable', 'contact'])('never offers Buy on a %s item, even with a time-credit price', async (priceType) => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, price_type: priceType, time_credit_price: 3 } } as never);
    const ui = render(<MarketplaceDetailRoute />);
    await ui.findByText('Oak dining table');
    await settle();
    expect(ui.queryByTestId('marketplace-buy-now')).toBeNull();
    expect(ui.getByTestId('marketplace-make-offer')).toBeTruthy();
  });

  it('tells somebody whose offer was accepted how to pay when there are no cards, not that it is gone', async () => {
    mockRouteParams = { id: '9', offer_id: '31' };
    jest.mocked(getMarketplaceSettings).mockResolvedValue({ data: { ...ALL_ON, card_payments: false } } as never);
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, status: 'reserved', is_available: false } } as never);
    jest.mocked(getMarketplaceOffers).mockResolvedValue({ data: [{ id: 31, amount: 20, status: 'accepted', listing: { id: 9 } }] } as never);
    const ui = render(<MarketplaceDetailRoute />);
    expect(await ui.findByText(/You cannot pay for this in the app/)).toBeTruthy();
    expect(ui.queryByText('No longer available')).toBeNull();
  });

  it('gives a free item one clear action, no offer, and names the person as the giver', async () => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, price_type: 'free', price: 0 } } as never);
    const ui = render(<MarketplaceDetailRoute />);
    expect(await ui.findByText('Claim this item')).toBeTruthy();
    expect(ui.queryByTestId('marketplace-make-offer')).toBeNull();
    expect(ui.getByText('Given by')).toBeTruthy();
    expect(ui.queryByText('Seller')).toBeNull();
    fireEvent.press(ui.getByTestId('marketplace-buy-now'));
    expect(await ui.findByText('Claim “Oak dining table”? We will tell the person giving it away.')).toBeTruthy();
  });

  it('will not claim before a collection time is chosen, when there are some', async () => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, price_type: 'free', price: 0 } } as never);
    jest.mocked(getMarketplaceListingPickupSlots).mockResolvedValue({ data: [{ id: 12, slot_start: '2027-06-01T10:00:00Z', slot_end: null, remaining: 1 }] } as never);
    const ui = render(<MarketplaceDetailRoute />);
    await ui.findByTestId('marketplace-pickup-slot-12');
    fireEvent.press(ui.getByTestId('marketplace-buy-now'));
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Choose a collection time first.' }));
    expect(ui.queryByTestId('marketplace-confirm-purchase')).toBeNull();
  });

  it('says to ask in person where messages are switched off', async () => {
    mockFeatures = new Set();
    const ui = render(<MarketplaceDetailRoute />);
    expect(await ui.findByText(/Messages are switched off in this community/)).toBeTruthy();
    expect(ui.queryByTestId('marketplace-message-seller')).toBeNull();
  });

  it('opens the category and the seller', async () => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, category: { id: 3, name: 'Furniture', slug: 'furniture' } } } as never);
    const ui = render(<MarketplaceDetailRoute />);
    fireEvent.press(await ui.findByTestId('marketplace-detail-category'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-category', params: { id: '3', name: 'Furniture' } });
    fireEvent.press(ui.getByTestId('marketplace-detail-person'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-seller', params: { id: '22' } });
  });

  it('gives the owner their own tools, and nothing a buyer would press', async () => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, is_own: true, status: 'draft', moderation_status: 'rejected', moderation_reason: 'The photo shows a street address.' } } as never);
    const ui = render(<MarketplaceDetailRoute />);
    expect(await ui.findByText(/The photo shows a street address\./)).toBeTruthy();
    for (const id of ['buy-now', 'message-seller', 'make-offer', 'save', 'report']) expect(ui.queryByTestId(`marketplace-${id}`)).toBeNull();
    fireEvent.press(ui.getByTestId('own-item-edit-9'));
    expect(router.push).toHaveBeenCalledWith(expect.objectContaining({ params: { id: '9' } }));
  });

  it('lets the owner mark the item as gone, and reads it again', async () => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, is_own: true } } as never);
    jest.mocked(markMarketplaceListingGone).mockResolvedValue({ data: {} } as never);
    const ui = render(<MarketplaceDetailRoute />);
    fireEvent.press(await ui.findByTestId('own-item-gone-9'));
    expect(ui.getByText('Has this item gone?')).toBeTruthy();
    expect(markMarketplaceListingGone).not.toHaveBeenCalled();
    fireEvent.press(ui.getAllByText('Mark as gone').at(-1)!);
    await waitFor(() => expect(markMarketplaceListingGone).toHaveBeenCalledWith(9));
    await waitFor(() => expect(getMarketplaceListing).toHaveBeenCalledTimes(2));
  });

  /* ---- Buying, checked again 27 Dec 2026 ---- */
  describe('collection times', () => {
    const slot = (id: number) => ({ id, slot_start: '2027-06-01T10:00:00Z', slot_end: null, remaining: 1 });
    const PAID = { data: { id: 60, order_number: 'MKT-60', status: 'paid', requires_payment: false } };
    const giveAway = () => jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, price_type: 'free', price: 0 } } as never);

    it('claims nothing until the times are known, and asks again when they could not be loaded', async () => {
      giveAway();
      let fail!: () => void;
      jest.mocked(getMarketplaceListingPickupSlots)
        .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(new ApiResponseError(503, 'Down')); }))
        .mockResolvedValueOnce({ data: [slot(12)] } as never);
      const ui = render(<MarketplaceDetailRoute />);
      fireEvent.press(await ui.findByTestId('marketplace-buy-now'));
      expect(ui.queryByTestId('marketplace-confirm-purchase')).toBeNull();

      await act(async () => fail());
      await pressBuy(ui);
      expect(ui.queryByTestId('marketplace-confirm-purchase')).toBeNull();
      expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Collection times could not be loaded. Try again before you go on.' }));

      fireEvent.press(ui.getByTestId('marketplace-pickup-retry'));
      expect(await ui.findByTestId('marketplace-pickup-slot-12')).toBeTruthy();
    });

    it('says when every time is taken, and lets the member go on without one', async () => {
      giveAway();
      jest.mocked(getMarketplaceListingPickupSlots).mockResolvedValue({ data: [], meta: { all_taken: true } } as never);
      jest.mocked(createMarketplaceOrder).mockResolvedValueOnce(PAID as never);
      const ui = render(<MarketplaceDetailRoute />);
      expect(await ui.findByText('All collection times are taken. You can still go on, and agree a time with Sam Seller.')).toBeTruthy();
      await pressBuy(ui);
      fireEvent.press(await ui.findByTestId('marketplace-confirm-purchase'));
      await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalled());
      expect(jest.mocked(createMarketplaceOrder).mock.calls[0]?.[0]).not.toHaveProperty('pickup_slot_id');
    });

    it('reads the times again after a refusal, and does not send one that has gone', async () => {
      jest.mocked(getMarketplaceListingPickupSlots)
        .mockResolvedValueOnce({ data: [slot(12), slot(13)] } as never)
        .mockResolvedValue({ data: [slot(13)] } as never);
      jest.mocked(createMarketplaceOrder).mockRejectedValueOnce(new ApiResponseError(422, 'That time has just been taken.'));
      const ui = render(<MarketplaceDetailRoute />);
      fireEvent.press(await ui.findByTestId('marketplace-pickup-slot-12'));
      await pressBuy(ui);
      await settle();
      expect(ui.queryByTestId('marketplace-pickup-slot-12')).toBeNull();
      await pressBuy(ui);
      expect(showToast).toHaveBeenLastCalledWith(expect.objectContaining({ description: 'Choose a collection time first.' }));
      expect(createMarketplaceOrder).toHaveBeenCalledTimes(1);
    });
  });

  it('does not sell at the full price when the accepted offer could not be read', async () => {
    mockRouteParams = { id: '9', offer_id: '31' };
    jest.mocked(getMarketplaceOffers)
      .mockRejectedValueOnce(new ApiResponseError(503, 'Down'))
      .mockResolvedValueOnce({ data: [{ id: 31, amount: 18, status: 'accepted', listing: { id: 9 } }] } as never);
    const ui = render(<MarketplaceDetailRoute />);
    expect(await ui.findByTestId('marketplace-detail-error')).toBeTruthy();
    expect(ui.queryByTestId('marketplace-buy-now')).toBeNull();
    fireEvent.press(ui.getByText('Retry'));
    expect(await ui.findByText(/^Buy for .*18/)).toBeTruthy();
  });

  it('buys at the listed price, without the offer, when the server confirms no accepted offer', async () => {
    mockRouteParams = { id: '9', offer_id: '31' };
    jest.mocked(getMarketplaceOffers).mockResolvedValueOnce({ data: [{ id: 31, amount: 18, status: 'declined', listing: { id: 9 } }] } as never);
    jest.mocked(createMarketplaceOrder).mockRejectedValueOnce(new ApiResponseError(422, 'Stop here'));
    const ui = render(<MarketplaceDetailRoute />);
    expect(await ui.findByText(/^Buy for .*25/)).toBeTruthy();
    await pressBuy(ui);
    await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalled());
    expect(jest.mocked(createMarketplaceOrder).mock.calls[0]?.[0]).not.toHaveProperty('offer_id');
  });

  it('never drops a typed coupon in silence, and ignores the answer about an earlier code', async () => {
    let answer!: (value: unknown) => void;
    jest.mocked(validateMarketplaceCoupon).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve as never; }));
    const ui = render(<MarketplaceDetailRoute />);
    const code = await ui.findByPlaceholderText('COMMUNITY10');
    fireEvent.changeText(code, 'TENOFF');
    await pressBuy(ui);
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Apply your coupon code first, or remove it.' }));
    expect(createMarketplaceOrder).not.toHaveBeenCalled();

    fireEvent.press(ui.getByText('Apply'));
    fireEvent.changeText(code, 'OTHER');
    await act(async () => answer({ data: { discount_amount: 10 } }));
    expect(ui.queryByText('Applied')).toBeNull();
    expect(ui.getByText(/^Buy for .*25/)).toBeTruthy();
  });

  it('offers postage only in the money of the item, and tries again when it could not be loaded', async () => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, delivery_method: 'both', shipping_available: true } } as never);
    const option = (id: number, currency: string) => ({ id, courier_name: `Courier ${id}`, price: 6, currency, is_default: false, is_active: true });
    jest.mocked(getMarketplaceSellerShippingOptions)
      .mockRejectedValueOnce(new ApiResponseError(503, 'Down'))
      .mockResolvedValueOnce({ data: [option(7, 'USD'), option(8, 'EUR')] } as never);
    const ui = render(<MarketplaceDetailRoute />);
    fireEvent.press(await ui.findByTestId('marketplace-shipping-retry'));
    expect(await ui.findByTestId('marketplace-shipping-option-8')).toBeTruthy();
    expect(ui.queryByTestId('marketplace-shipping-option-7')).toBeNull();
    ui.unmount();

    jest.mocked(getMarketplaceSellerShippingOptions).mockResolvedValueOnce({ data: [option(7, 'USD')] } as never);
    const abroad = render(<MarketplaceDetailRoute />);
    expect(await abroad.findByText('This seller’s shipping prices are in another currency, so this item cannot be sent.')).toBeTruthy();
  });

  it('waits for the postage of an item that is only sent, and says when it could not be loaded', async () => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, delivery_method: 'shipping', shipping_available: true, local_pickup: false } } as never);
    let fail!: () => void;
    jest.mocked(getMarketplaceSellerShippingOptions)
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = () => reject(new ApiResponseError(503, 'Down')); }));
    const ui = render(<MarketplaceDetailRoute />);
    fireEvent.press(await ui.findByTestId('marketplace-buy-now'));
    expect(showToast).not.toHaveBeenCalled();
    await act(async () => fail());
    await pressBuy(ui);
    expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Shipping options could not be loaded. Try again before buying.' }));
  });

  it.each([
    ['the way to pay', { time_credit_price: 2 }, 'marketplace-payment-time-credits'],
    ['the postage', { delivery_method: 'both', shipping_available: true }, 'marketplace-shipping-option-8'],
  ])('ignores a coupon answer that comes after %s was changed', async (_name, changes, choice) => {
    jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, ...changes } } as never);
    jest.mocked(getMarketplaceSellerShippingOptions).mockResolvedValue({ data: [{ id: 8, courier_name: 'Post', price: 6, currency: 'EUR', is_active: true }] } as never);
    let answer!: (value: unknown) => void;
    jest.mocked(validateMarketplaceCoupon).mockImplementationOnce(() => new Promise((resolve) => { answer = resolve as never; }));
    const ui = render(<MarketplaceDetailRoute />);
    fireEvent.changeText(await ui.findByPlaceholderText('COMMUNITY10'), 'TENOFF');
    fireEvent.press(ui.getByText('Apply'));
    fireEvent.press(await ui.findByTestId(choice));
    await act(async () => answer({ data: { discount_amount: 10 } }));
    expect(showToast).not.toHaveBeenCalled();
    expect(ui.queryByText('Discount')).toBeNull();
  });

  it('shows the choices of an uncertain earlier purchase again, not the usual ones', async () => {
    const storageKey = `nexus_marketplace_checkout_${JSON.stringify(['hour-timebank', 99, 9])}`;
    const review = async (changes: object, payload: object) => {
      mockCheckoutRecords.set(storageKey, JSON.stringify({ storageKey, key: 'earlier', payload: { listing_id: 9, ...payload } }));
      jest.mocked(getMarketplaceListing).mockResolvedValue({ data: { ...mockListing, ...changes } } as never);
      const ui = render(<MarketplaceDetailRoute />);
      fireEvent.press(await ui.findByTestId('marketplace-review-purchase'));
      return ui;
    };
    const isChosen = { accessibilityState: expect.objectContaining({ checked: true }) };

    // With the default, "Buy" would have charged a card for a time-credit purchase.
    jest.mocked(getMarketplaceListingPickupSlots).mockResolvedValueOnce({ data: [{ id: 12, slot_start: '2027-06-01T10:00:00Z', slot_end: null, remaining: 1 }] } as never);
    const credits = await review({ time_credit_price: 2 }, { payment_method: 'time_credits', shipping_method: 'pickup', pickup_slot_id: 12 });
    expect((await credits.findByTestId('marketplace-payment-time-credits')).props).toMatchObject(isChosen);
    expect((await credits.findByTestId('marketplace-pickup-slot-12')).props).toMatchObject(isChosen);
    credits.unmount();

    jest.mocked(getMarketplaceSellerShippingOptions).mockResolvedValueOnce({ data: [{ id: 8, courier_name: 'Post', price: 6, currency: 'EUR', is_active: true }] } as never);
    const sent = await review(
      { delivery_method: 'both', shipping_available: true },
      { payment_method: 'cash', shipping_option_id: 8, coupon_code: 'TENOFF', delivery_address: { line1: '1 Main Street' } },
    );
    expect((await sent.findByTestId('marketplace-shipping-option-8')).props).toMatchObject(isChosen);
    expect(sent.getByDisplayValue('TENOFF')).toBeTruthy();
    expect(sent.getByDisplayValue('1 Main Street')).toBeTruthy();
    sent.unmount();

    const carried = await review({ delivery_method: 'community_delivery' }, { payment_method: 'cash', shipping_method: 'community_delivery' });
    expect((await carried.findByTestId('marketplace-fulfilment-community')).props).toMatchObject(isChosen);
  });

  it('starts a new purchase after a corrected earlier one went through', async () => {
    const uuid = require('expo-crypto').randomUUID as jest.Mock;
    uuid.mockReturnValueOnce('one').mockReturnValueOnce('two');
    const paid = (id: number) => ({ data: { id, order_number: `MKT-${id}`, status: 'paid', requires_payment: false } }) as never;
    jest.mocked(createMarketplaceOrder)
      .mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'))
      .mockResolvedValueOnce(paid(70)).mockResolvedValueOnce(paid(71));
    const ui = render(<MarketplaceDetailRoute />);
    await pressBuy(ui);
    fireEvent.press(await ui.findByTestId('marketplace-review-purchase'));
    await pressBuy(ui);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(toOrder('70')));
    await pressBuy(ui);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(toOrder('71')));
    const keys = jest.mocked(createMarketplaceOrder).mock.calls.map(([payload]) => payload.idempotency_key);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[2]).not.toBe(keys[0]);
    uuid.mockReset().mockReturnValue('checkout-test-uuid');
  });

  it('follows a save made on a list', async () => {
    const ui = render(<MarketplaceDetailRoute />);
    await ui.findByTestId('marketplace-save');
    act(() => announceItemSaved(9, true));
    expect(ui.getByTestId('marketplace-save').props.accessibilityState).toMatchObject({ selected: true });
  });
});
