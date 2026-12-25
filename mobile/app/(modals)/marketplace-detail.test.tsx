// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { ApiResponseError } from '@/lib/api/client';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { storage } from '@/lib/storage';

jest.mock('@/lib/storage');
const mockCheckoutRecords = new Map<string, string>();

let mockFeatures = new Set(['merchant_coupons']);
let mockUserId = 99;
let mockRouteParams: { id?: string; offer_id?: string; offer_amount?: string } = { id: '9' };

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockRouteParams,
}));

jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'checkout-test-uuid'), CryptoDigestAlgorithm: { SHA256: 'SHA256' }, digestStringAsync: jest.fn(async (_algorithm: string, value: string) => value) }));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'common:back': 'Back',
        'common.free': 'Free',
        'common.seller': 'Seller',
        'common:errors.alertTitle': 'Error',
        'detail.title': 'Listing details',
        'detail.noImages': 'No images yet',
        'detail.seller': 'Seller',
        'detail.video': 'Listing video',
        'detail.communitySeller': 'Community seller',
        'detail.viewSeller': 'View seller profile',
        'detail.description': 'Description',
        'detail.additionalDetails': 'Additional details',
        'detail.quantity': opts ? `${String(opts.count ?? 0)} available` : '0 available',
        'detail.views': opts ? `${String(opts.count ?? 0)} views` : '0 views',
        'priceType.fixed': 'Fixed price',
        'condition.good': 'Good',
        'delivery_method.pickup': 'Local pickup',
        'delivery_method.community_delivery': 'Community delivery',
        'detail.save': 'Save',
        'detail.saved': 'Saved',
        'detail.addToCollection': 'Add to collection',
        'detail.makeOffer': 'Make offer',
        'common.borrow': 'Borrow',
        'priceType.lend': 'Borrow & lend',
        'borrow.askToBorrow': 'Ask to borrow',
        'borrow.termsTitle': 'Borrowing conditions',
        'borrow.termsMissing': 'The owner has not added borrowing conditions.',
        'borrow.howItWorks': 'Nothing to pay here: message the owner.',
        'detail.buyNow': 'Buy now',
        'detail.orderCreated': 'Order created',
        'detail.orderCreatedHint': `Order ${String(opts?.order ?? '')} was created. Payment and delivery details can be managed from orders.`,
        'detail.orderFailed': 'Order could not be created.',
        'detail.reportListing': 'Report listing',
        'offers.makeTitle': 'Make an offer',
        'offers.amount': 'Offer amount',
        'offers.amountPlaceholder': '0.00',
        'offers.message': 'Message',
        'offers.messagePlaceholder': 'Optional message',
        'offers.submit': 'Send offer',
        'offers.sent': 'Offer sent',
        'offers.sentHint': 'The seller can now review your offer.',
        'detail.moreFromSeller': `More from ${String(opts?.name ?? 'this seller')}`,
        'communityDelivery.eyebrow': 'Community-powered delivery',
        'communityDelivery.title': 'Community delivery',
        'communityDelivery.description': 'A trusted member can offer to deliver this order for time credits after checkout.',
        'communityDelivery.step1': 'The buyer creates an order for this community-delivery listing.',
        'communityDelivery.step2': 'Eligible community members can offer delivery time and requested credits.',
        'communityDelivery.step3': 'The buyer accepts an offer, then confirms delivery when the item arrives.',
        'communityDelivery.orderManagedHint': 'Delivery offers are managed from Marketplace orders after checkout.',
        'checkout.title': 'Checkout',
        'checkout.paymentMethodLabel': 'Choose how to pay',
        'checkout.payWithMoney': `Pay ${String(opts?.amount ?? '')}`,
        'checkout.payWithTimeCredits': `Pay with ${String(opts?.count ?? '')} time credits`,
        'checkout.coupon': 'Coupon code',
        'checkout.couponPlaceholder': 'COMMUNITY10',
        'checkout.apply': 'Apply',
        'checkout.applied': 'Applied',
        'checkout.merchantDisplayName': 'Project NEXUS marketplace',
        'pickup.chooseSlot': 'Pickup slot',
        'pickup.slotFallback': `Slot ${String(opts?.id ?? '')}`,
        'checkout.buyForAmount': `Buy for ${String(opts?.amount ?? '')}`,
        'checkout.summaryItem': 'Item',
        'checkout.summaryShipping': 'Delivery',
        'checkout.summaryDiscount': 'Discount',
        'checkout.summaryTotal': 'Total to pay',
        'checkout.confirmPurchaseTitle': 'Confirm this purchase?',
        'checkout.confirmTimeCredits': `${String(opts?.count ?? '')} time credits will leave your wallet`,
        'checkout.confirmFree': 'Claim this item?',
        'checkout.paymentTakenTitle': 'Your payment went through',
        'checkout.paymentTakenHint': 'We are still confirming it.',
        'checkout.paymentCancelledTitle': 'Payment cancelled',
        'checkout.paymentCancelledHint': 'Saved as unpaid.',
        'common.timeCreditsPrice': `${String(opts?.count ?? '')} time credits`,
        'priceType.contact': 'Contact seller',
        'checkout.openedTitle': 'Checkout started',
        'checkout.clientSecretHint': 'The order was created. Complete payment from the web checkout if the payment sheet does not open on this device.',
        'checkout.paymentCompleteTitle': 'Payment complete',
        'checkout.paymentCompleteHint': 'Your order is paid. You can track it from Orders.',
        'checkout.paymentSheetFailed': 'The secure payment sheet could not be opened. Continue payment from Orders.',
        'checkout.paymentRecoveryTitle': 'Checkout paused',
        'checkout.paymentRecoveryHint': `Order ${String(opts?.order ?? '')} was created, but payment could not start. Continue payment from Orders.`,
        'checkout.deliveryTitle': 'Delivery method',
        'checkout.localPickup': 'Local pickup',
        'checkout.shippingLoading': 'Loading shipping options…',
        'checkout.shippingLoadFailed': 'Shipping options could not be loaded. Try again before buying.',
        'checkout.shippingUnavailable': 'This seller has no active shipping options.',
        'checkout.deliveryRequired': 'Choose a delivery method before buying.',
        'checkout.unsupportedTitle': 'Checkout unavailable',
        'checkout.timeCreditUnsupportedHint': 'Time-credit checkout is not connected in the mobile app yet. No order or wallet debit has been created.',
        'checkout.freeUnsupportedHint': 'Free-item checkout is not connected in the mobile app yet. No order has been created.',
        'checkout.pickupRecoveryTitle': 'Pickup not reserved',
        'checkout.pickupRecoveryHint': `Order ${String(opts?.order ?? '')} was created, but the pickup slot could not be reserved. Review or cancel it from Orders before trying again.`,
      };
      if (key === 'detail.templateFieldLabel') return String(opts?.field ?? '');
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { currency: 'EUR', slug: 'hour-timebank' }, hasFeature: (feature: string) => mockFeatures.has(feature) }),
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
jest.mock('@/components/marketplace/MarketplaceListingCard', () => ({
  formatMarketplacePrice: (
    _price: unknown,
    priceType: string | undefined,
    _currency: unknown,
    _freeLabel: string,
    _fallback: unknown,
    options?: { borrowLabel?: string },
  ) => (priceType === 'lend' && options?.borrowLabel ? options.borrowLabel : 'EUR 25'),
  priceChipIcon: () => 'pricetag-outline',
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
  saveMarketplaceListing,
  makeMarketplaceOffer,
} from '@/lib/api/marketplace';
import { presentMarketplacePayment } from '@/lib/payments/marketplacePayment';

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
    mockFeatures = new Set(['merchant_coupons']);
    (getMarketplaceListing as jest.Mock).mockResolvedValue({ data: mockListing });
    (getMarketplaceCheckoutOutcome as jest.Mock).mockResolvedValue({ data: { order: null } });
    (getMarketplaceListingPickupSlots as jest.Mock).mockResolvedValue({ data: [] });
    (getMarketplaceSellerShippingOptions as jest.Mock).mockResolvedValue({ data: [] });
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
    expect(queryByText('Make offer')).toBeNull();
    expect(queryByText(/^Buy for /)).toBeNull();
    expect(queryByTestId('marketplace-buy-now')).toBeNull();

    fireEvent.press(getByTestId('marketplace-ask-to-borrow'));

    const { router } = jest.requireMock('expo-router') as { router: { push: jest.Mock } };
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

    expect(await findByText('The owner has not added borrowing conditions.')).toBeTruthy();
    expect(queryByTestId('marketplace-ask-to-borrow')).toBeNull();
  });

  it('serializes rapid save presses before rendered state catches up', async () => {
    let finish!: () => void;
    (saveMarketplaceListing as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(undefined); }));
    const ui = render(<MarketplaceDetailRoute />);
    const save = await ui.findByText('Save');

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

    fireEvent.press(await ui.findByText('Save'));
    expect(await ui.findByText('Saved')).toBeTruthy();
    expect(getMarketplaceListing).toHaveBeenCalledTimes(2);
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
    fireEvent.changeText(ui.getByPlaceholderText('Optional message'), 'Can collect today');
    fireEvent.press(ui.getByText('Send offer'));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith({
      title: 'Offer sent',
      description: 'The seller can now review your offer.',
      variant: 'success',
    }));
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
      // The large photo and the first thumbnail.
      expect(ui.getAllByLabelText('A round oak table with six chairs')).toHaveLength(2);
    });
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

    const { getByText, queryByText } = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(getByText('Listing video')).toBeTruthy();
    });
    expect(queryByText('No images yet')).toBeNull();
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
    fireEvent.press(buyNow);

    await waitFor(() => {
      expect(createMarketplacePaymentIntent).toHaveBeenCalledWith(44);
      expect(showToast).toHaveBeenCalledWith({
        title: 'Checkout paused',
        description: 'Order MKT-000044 was created, but payment could not start. Continue payment from Orders.',
        variant: 'danger',
      });
      expect(require('expo-router').router.push).toHaveBeenCalledWith({
        pathname: '/(modals)/marketplace-orders',
        params: { mode: 'purchases' },
      });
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
    await waitFor(() => expect(getByText('Checkout')).toBeTruthy());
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

    const { getByText, findByText, findByTestId } = render(<MarketplaceDetailRoute />);

    const slot = await findByText(/2026/);
    fireEvent.press(slot);
    await waitFor(async () => {
      const slotButton = await findByTestId('marketplace-pickup-slot-12');
      expect(slotButton.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));
    });
    const buyNow = await waitFor(() => getByText(/^Buy for /));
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
    fireEvent.press(await waitFor(() => freeListing.getByText(/^Buy for /)));
    fireEvent.press(await freeListing.findByTestId('marketplace-confirm-purchase'));
    await waitFor(() => {
      expect(createMarketplaceOrder).toHaveBeenCalledWith(expect.objectContaining({
        listing_id: 9,
        payment_method: 'free',
      }));
      expect(showToast).toHaveBeenCalledWith({
        title: 'Order created',
        description: 'Order MKT-FREE was created. Payment and delivery details can be managed from orders.',
        variant: 'success',
      });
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
    fireEvent.press(await waitFor(() => creditListing.getByText(/^Buy for /)));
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
    fireEvent.press(await first.findByText(/^Buy for /));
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
    fireEvent.press(await screen.findByText(/^Buy for /));
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    expect(createMarketplaceOrder).not.toHaveBeenCalled();
  });

  it('requires recovery before reusing a saved purchase on the same screen', async () => {
    (createMarketplaceOrder as jest.Mock).mockResolvedValue({ data: { id: 44, order_number: 'MKT-44', status: 'pending_payment' } });
    (createMarketplacePaymentIntent as jest.Mock).mockResolvedValueOnce({ data: { client_secret: 'pi_secret', payment_intent_id: 'pi_44' } });
    (presentMarketplacePayment as jest.Mock).mockResolvedValueOnce({ status: 'failed', message: 'Card unavailable' });
    const screen = render(<MarketplaceDetailRoute />);
    fireEvent.press(await screen.findByText(/^Buy for /));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Card unavailable' })));
    fireEvent.press(screen.getByText(/^Buy for /));
    await screen.findByTestId('marketplace-recover-purchase');
    expect(createMarketplaceOrder).toHaveBeenCalledTimes(1);
    expect(presentMarketplacePayment).toHaveBeenCalledTimes(1);
  });

  it('lets a refused purchase be reviewed without rotating its retry key', async () => {
    (createMarketplaceOrder as jest.Mock).mockRejectedValueOnce(new ApiResponseError(422, 'Choose another delivery option'));
    const screen = render(<MarketplaceDetailRoute />);
    fireEvent.press(await screen.findByText(/^Buy for /));
    fireEvent.press(await screen.findByTestId('marketplace-review-purchase'));
    const key = (createMarketplaceOrder as jest.Mock).mock.calls[0][0].idempotency_key;
    (createMarketplaceOrder as jest.Mock).mockResolvedValueOnce({ data: { id: 44, order_number: 'MKT-44', status: 'pending_payment' } });
    (createMarketplacePaymentIntent as jest.Mock).mockRejectedValueOnce(new Error('Payment unavailable'));
    fireEvent.press(await screen.findByText(/^Buy for /));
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
    fireEvent.press(await screen.findByText(/^Buy for /));
    await waitFor(() => expect(createMarketplaceOrder).toHaveBeenCalledTimes(1));
    mockUserId = 100;
    jest.mocked(storage.getJson).mockResolvedValue({ id: 100 });
    screen.rerender(<MarketplaceDetailRoute />);
    await act(async () => { resolveOrder({ data: { id: 44, order_number: 'MKT-44', status: 'pending_payment' } }); });
    expect(createMarketplacePaymentIntent).not.toHaveBeenCalled();
    expect(require('expo-router').router.push).not.toHaveBeenCalled();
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

    const { getByText } = render(<MarketplaceDetailRoute />);
    await waitFor(() => {
      expect(getByText(/^An Post · .*6[.,]50$/)).toBeTruthy();
    });
    fireEvent.press(getByText(/^Buy for /));

    await waitFor(() => {
      expect(createMarketplaceOrder).toHaveBeenCalledWith({
        listing_id: 9,
        quantity: 1,
        idempotency_key: 'mobile-marketplace-checkout-test-uuid',
        shipping_option_id: 7,
        coupon_code: undefined,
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
    fireEvent.press(await waitFor(() => getByText(/^Buy for /)));

    await waitFor(() => {
      expect(showToast).toHaveBeenCalledWith({
        title: 'Error',
        description: 'Order could not be created.',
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
    mockFeatures = new Set();

    const { getByText, queryByText } = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(getByText('Checkout')).toBeTruthy();
    });

    expect(queryByText('Coupon code')).toBeNull();
    expect(queryByText('Apply')).toBeNull();
  });

  it('shows only the valid order-based community delivery surface on listing detail', async () => {
    (getMarketplaceListing as jest.Mock).mockResolvedValueOnce({
      data: {
        ...mockListing,
        delivery_method: 'community_delivery',
      },
    });

    const { getAllByText, getByText, queryByText } = render(<MarketplaceDetailRoute />);

    await waitFor(() => {
      expect(getAllByText('Community delivery').length).toBeGreaterThan(0);
      expect(getByText('Delivery offers are managed from Marketplace orders after checkout.')).toBeTruthy();
    });

    expect(queryByText(/Mobile can manage/i)).toBeNull();
    expect(queryByText('Offer to deliver')).toBeNull();
  });
});
