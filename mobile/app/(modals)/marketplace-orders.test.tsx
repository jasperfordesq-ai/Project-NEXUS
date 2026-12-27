// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { ApiResponseError } from '@/lib/api/client';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';

let mockAuthState: {
  isAuthenticated: boolean;
  isLoading: boolean;
} = {
  isAuthenticated: true,
  isLoading: false,
};
let mockParams: Record<string, string> = {};
let mockMessagingOn = true;

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'common:back': 'Back',
        'orders.confirmDelivery': 'Confirm delivery',
        'orders.confirmDeliveryTitle': 'Confirm you received this?',
        'orders.confirmDeliveryMessage': 'This starts a 14-day dispute period before payment is released.',
        'orders.confirmDeliveryAction': 'Confirm receipt',
        'orders.paymentTakenTitle': 'Your payment went through',
        'orders.paymentTakenHint': 'We are still confirming it.',
        'orders.paymentCancelledTitle': 'Payment cancelled',
        'orders.paymentCancelledHint': 'Still unpaid.',
        'orders.title': 'Orders',
        'orders.purchases': 'Purchases',
        'orders.sales': 'Sales',
        'orders.signInTitle': 'Sign in to view marketplace orders',
        'orders.signInHint': 'Purchases, sales, and payment recovery are available after you sign in.',
        'orders.tabs.all': 'All',
        'orders.tabs.active': 'Active',
        'orders.tabs.completed': 'Completed',
        'orders.tabs.cancelled': 'Closed',
        'orders.sellerLabel': 'Seller',
        'orders.buyerLabel': 'Buyer',
        'orders.deliveryOffers': 'Delivery offers',
        'orders.waitingShipment': 'Waiting for shipment',
        'orders.continuePayment': 'Continue payment',
        'orders.paymentMerchantDisplayName': 'Project NEXUS marketplace',
        'orders.paymentCompleteTitle': 'Payment complete',
        'orders.paymentCompleteHint': 'Your order is paid. The seller can now prepare it.',
        'orders.paymentStartedTitle': 'Payment started',
        'orders.paymentClientSecretHint': 'The payment is ready. Complete checkout from the secure payment sheet or web checkout.',
        'orders.paymentSheetFailed': 'The secure payment sheet could not be opened. Try again from Orders.',
        'orders.buyerRated': 'Buyer rated',
        'orders.rate': 'Rate order',
        'orders.rated': 'Rated',
        'orders.deliveryOffersTitle': 'Community delivery',
        'orders.deliveryVerified': 'Verified',
        'orders.acceptDeliveryOffer': 'Accept offer',
        'orders.deliveryBuyerDecides': 'The buyer chooses an offer and confirms the completed delivery.',
        'orders.status.paid': 'Paid',
        'orders.status.pending_payment': 'Pending payment',
        'orders.status.shipped': 'Shipped',
        'orders.status.delivered': 'Delivered',
        'orders.status.completed': 'Completed',
        'orders.status.disputed': 'Problem reported',
        'orders.status.unknown': 'Unknown status',
        'orders.deliveryStatus.pending': 'Pending',
        'orders.statusHint.purchases.pending_payment': 'Payment is not complete yet. Continue checkout to keep this purchase moving.',
        'orders.statusHint.purchases.paid': 'Payment is complete. The seller can now prepare the order.',
        'orders.statusHint.purchases.delivered': 'You have it. You can rate it once the order completes.',
        'orders.statusHint.purchases.completed': 'This purchase is complete. You can still review the order details.',
        'orders.statusHint.sales.pending_payment': 'The buyer still needs to finish payment before you ship.',
        'orders.statusHint.sales.paid': 'Payment is complete. Mark the order shipped when it is ready.',
        'orders.statusHint.sales.shipped': 'The order is on its way. Wait for the buyer to confirm delivery.',
        'orders.statusHint.sales.delivered': 'Delivery is confirmed. The order will complete after review or auto-completion.',
        'orders.statusHint.sales.completed': 'This sale is complete.',
        'orders.statusHint.sales.disputed': 'A problem was reported.',
        'orders.dispute': 'Report a problem',
        'orders.cancel': 'Cancel order',
        'orders.markShipped': 'Mark shipped',
        'orders.message': 'Message',
        'orders.collect.cancel': 'Cancel claim',
        'orders.collect.markCollected': 'Mark as collected',
        'orders.collect.showCode': 'Show pickup code',
        'orders.collect.scanCode': 'Scan pickup code',
        'orders.collect.status.reserved': 'Reserved',
        'orders.track': 'Track',
        'common.free': 'Free',
        'orders.statusHint.unknown': 'This order is in a status the app does not recognise yet.',
        'actions.view': 'View',
        'auth:login.submit': 'Sign in',
      };
      if (key === 'orders.number') return `Order ${String(opts?.number ?? '')}`;
      if (key === 'orders.deliveryTimeCredits') return `${String(opts?.count ?? '')} time credits`;
      if (key === 'orders.totalTimeCredits') {
        return Number(opts?.count) === 1
          ? `${String(opts?.count ?? '')} time credit`
          : `${String(opts?.count ?? '')} time credits`;
      }
      if (key === 'orders.deliveryEstimate') return `${String(opts?.count ?? '')} minutes`;
      if (key.startsWith('orders.helper.')) return `${key} ${String(opts?.name)} ${String(opts?.credits)}`;
      if (key.startsWith('orders.collect.') && opts?.name) return `${key} ${String(opts.name)}${opts.time ? ` ${String(opts.time)}` : ''}`;
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { currency: 'EUR', slug: 'hour-timebank' }, hasModule: () => mockMessagingOn, hasFeature: () => true }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ ...mockAuthState, user: { id: 41 } }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#111827',
    textSecondary: '#4b5563',
    textMuted: '#6b7280',
    border: '#d1d5db',
    error: '#dc2626',
    success: '#16a34a',
    warning: '#f59e0b',
  }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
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
  acceptMarketplaceDeliveryOffer: jest.fn(),
  cancelMarketplaceDeliveryOffer: jest.fn(),
  cancelMarketplaceOrder: jest.fn(),
  confirmMarketplacePayment: jest.fn(),
  confirmMarketplaceDeliveryOffer: jest.fn(),
  confirmMarketplaceOrderDelivery: jest.fn(),
  createMarketplacePaymentIntent: jest.fn(),
  disputeMarketplaceOrder: jest.fn(),
  getMarketplaceDeliveryOffers: jest.fn(),
  getMarketplaceOrder: jest.fn(),
  getMarketplaceOrders: jest.fn(),
  marketplaceHasMore: jest.fn(() => false),
  marketplaceNextCursor: jest.fn(() => null),
  rateMarketplaceOrder: jest.fn(),
  shipMarketplaceOrder: jest.fn(),
}));
jest.mock('@/lib/payments/marketplacePayment', () => ({
  presentMarketplacePayment: jest.fn().mockResolvedValue({ status: 'redirected' }),
}));

// Stable references so screens that put `show` in a useCallback/useEffect
// dependency array don't re-run their effects on every render.
/*
  🔴 Confirming delivery releases the seller's money and ends buyer protection, and it used
  to happen on one untitled tap beside "Dispute" (audit 2026-09-07, D/F-6). The real dialog
  renders in a portal the test renderer cannot see into; this stand-in keeps the second tap.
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

import MarketplaceOrdersRoute from './marketplace-orders';
import { router, useFocusEffect } from 'expo-router';
import { useAppToast } from '@/components/ui/AppToast';
import {
  acceptMarketplaceDeliveryOffer,
  cancelMarketplaceDeliveryOffer,
  confirmMarketplaceDeliveryOffer,
  confirmMarketplaceOrderDelivery,
  disputeMarketplaceOrder,
  shipMarketplaceOrder,
  confirmMarketplacePayment,
  createMarketplacePaymentIntent,
  getMarketplaceDeliveryOffers,
  getMarketplaceOrder,
  getMarketplaceOrders,
  marketplaceHasMore,
  marketplaceNextCursor,
} from '@/lib/api/marketplace';
import { markMarketplaceStale } from '@/lib/marketplace/marketplaceChanges';
import { presentMarketplacePayment } from '@/lib/payments/marketplacePayment';

describe('MarketplaceOrdersRoute', () => {
  const showToast = useAppToast().show as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState = {
      isAuthenticated: true,
      isLoading: false,
    };
    mockParams = {};
    mockMessagingOn = true;
    (getMarketplaceOrders as jest.Mock).mockResolvedValue({
      data: [],
      meta: { cursor: null, has_more: false },
    });
    (getMarketplaceDeliveryOffers as jest.Mock).mockResolvedValue({ data: [] });
    (getMarketplaceOrder as jest.Mock).mockResolvedValue({ data: null });
    (createMarketplacePaymentIntent as jest.Mock).mockResolvedValue({
      data: { client_secret: 'pi_secret', payment_intent_id: 'pi_42' },
    });
  });

  it('includes pending-payment recovery states in the active orders filter', async () => {
    const { getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getMarketplaceOrders).toHaveBeenCalledWith('purchases', null, null);
    });

    fireEvent.press(getByText('Active'));

    await waitFor(() => {
      expect(getMarketplaceOrders).toHaveBeenCalledWith(
        'purchases',
        null,
        'pending_payment,paid,processing,shipped,disputed',
      );
    });

    unmount();
  });

  it('opens the requested sales order first and highlights its exact card', async () => {
    mockParams = { mode: 'sales', order_id: '72' };
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 71,
          order_number: 'MKT-000071',
          quantity: 1,
          unit_price: 10,
          total_price: 10,
          currency: 'EUR',
          status: 'paid',
          created_at: '2026-08-01T10:00:00Z',
          listing: { id: 101, title: 'Other sale', image: null, delivery_method: 'shipping' },
        },
        {
          id: 72,
          order_number: 'MKT-000072',
          quantity: 1,
          unit_price: 12,
          total_price: 12,
          currency: 'EUR',
          status: 'paid',
          created_at: '2026-08-02T10:00:00Z',
          listing: { id: 102, title: 'Payout sale', image: null, delivery_method: 'shipping' },
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { getByTestId, getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getMarketplaceOrders).toHaveBeenCalledWith('sales', null, null);
      expect(getByText('Payout sale')).toBeTruthy();
    });
    expect(getByTestId('marketplace-order-card-72')).toHaveStyle({ borderWidth: 2 });
    expect(getByTestId('marketplace-order-card-71')).toHaveStyle({ borderWidth: 1 });
    unmount();
  });

  it('loads the referenced order directly when it has fallen off the first list page', async () => {
    mockParams = { mode: 'sales', order_id: '99' };
    (getMarketplaceOrder as jest.Mock).mockResolvedValueOnce({
      data: {
        id: 99,
        order_number: 'MKT-000099',
        quantity: 1,
        unit_price: 22,
        total_price: 22,
        currency: 'EUR',
        status: 'completed',
        created_at: '2026-01-02T10:00:00Z',
        listing: { id: 199, title: 'Older referenced sale', image: null, delivery_method: 'shipping' },
      },
    });

    const { getByTestId, getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getMarketplaceOrder).toHaveBeenCalledWith(99);
      expect(getByText('Older referenced sale')).toBeTruthy();
    });
    expect(getByTestId('marketplace-order-card-99')).toHaveStyle({ borderWidth: 2 });
    unmount();
  });

  it('shows the sign-in state without calling protected order APIs when unauthenticated', () => {
    mockAuthState = { isAuthenticated: false, isLoading: false };

    const { getByText, unmount } = render(<MarketplaceOrdersRoute />);

    expect(getByText('Sign in to view marketplace orders')).toBeTruthy();
    expect(getMarketplaceOrders).not.toHaveBeenCalled();
    unmount();
  });

  it('shows the waiting-for-shipment state for paid purchase orders', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 41,
          order_number: 'MKT-000041',
          quantity: 1,
          unit_price: 18,
          total_price: 18,
          currency: 'EUR',
          status: 'paid',
          created_at: '2026-05-22T10:00:00Z',
          listing: {
            id: 71,
            title: 'Paid order lamp',
            image: null,
            delivery_method: 'shipping',
          },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getByText('Paid order lamp')).toBeTruthy();
    });

    expect(getByText('Waiting for shipment')).toBeTruthy();
    expect(getByText('Payment is complete. The seller can now prepare the order.')).toBeTruthy();
    unmount();
  });

  /**
   * 🔴 A time-credit purchase has a cash total of zero. The row printed that cash total, so
   * the buyer saw "€0.00" for an order they had paid two credits for — measured on a device
   * on 2026-08-22 against real orders 34 and 35.
   */
  it('shows what a time-credit order actually cost, not €0.00', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 43,
          order_number: 'MKT-000043',
          quantity: 1,
          unit_price: 0,
          total_price: 0,
          currency: 'EUR',
          time_credits_used: 2,
          status: 'paid',
          created_at: '2026-08-22T10:00:00Z',
          listing: { id: 100, title: 'Folding wooden drying rack', image: null, delivery_method: 'pickup' },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { getByText, queryByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => expect(getByText('Folding wooden drying rack')).toBeTruthy());
    expect(getByText('2 time credits')).toBeTruthy();
    expect(queryByText('€0.00')).toBeNull();
    unmount();
  });

  it('still shows the cash total for an ordinary paid order', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 44,
          order_number: 'MKT-000044',
          quantity: 1,
          unit_price: 18,
          total_price: 18,
          currency: 'EUR',
          time_credits_used: 0,
          status: 'paid',
          created_at: '2026-08-22T10:00:00Z',
          listing: { id: 71, title: 'Cash order lamp', image: null, delivery_method: 'pickup' },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => expect(getByText('Cash order lamp')).toBeTruthy());
    expect(getByText('€18.00')).toBeTruthy();
    unmount();
  });

  it('surfaces pending-payment recovery guidance and action', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 42,
          order_number: 'MKT-000042',
          quantity: 1,
          unit_price: 18,
          total_price: 18,
          currency: 'EUR',
          status: 'pending_payment',
          created_at: '2026-05-22T10:00:00Z',
          listing: {
            id: 72,
            title: 'Pending payment lamp',
            image: null,
            delivery_method: 'pickup',
          },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { getAllByText, getByTestId, getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getByText('Pending payment lamp')).toBeTruthy();
    });

    expect(getAllByText('Pending payment').length).toBeGreaterThan(0);
    expect(getByText('Payment is not complete yet. Continue checkout to keep this purchase moving.')).toBeTruthy();
    expect(getByText('Continue payment')).toBeTruthy();
    expect(getByTestId('marketplace-order-action-continue-payment')).toHaveStyle({
      flexBasis: '100%',
      flexGrow: 1,
    });
    expect(getByTestId('marketplace-order-action-continue-payment-label')).toHaveProp('numberOfLines', 2);
    unmount();
  });

  it('restarts and confirms pending marketplace payments with the native payment sheet', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 42,
          order_number: 'MKT-000042',
          quantity: 1,
          unit_price: 18,
          total_price: 18,
          currency: 'EUR',
          status: 'pending_payment',
          created_at: '2026-05-22T10:00:00Z',
          listing: {
            id: 72,
            title: 'Pending payment lamp',
            image: null,
            delivery_method: 'pickup',
          },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
        },
      ],
      meta: { cursor: null, has_more: false },
    });
    (presentMarketplacePayment as jest.Mock).mockResolvedValueOnce({ status: 'completed' });
    (confirmMarketplacePayment as jest.Mock).mockResolvedValueOnce({
      data: { payment_id: 15, status: 'succeeded', amount: 18, currency: 'EUR', order_id: 42 },
    });

    const { getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getByText('Pending payment lamp')).toBeTruthy();
    });

    fireEvent.press(getByText('Continue payment'));

    await waitFor(() => {
      expect(createMarketplacePaymentIntent).toHaveBeenCalledWith(42);
      // 🔴 tenantSlug is asserted deliberately: without it the web fallback lands
      // on the platform page, not this community's orders.
      expect(presentMarketplacePayment).toHaveBeenCalledWith({
        clientSecret: 'pi_secret',
        merchantDisplayName: 'Project NEXUS marketplace',
        tenantSlug: 'hour-timebank',
      });
      expect(confirmMarketplacePayment).toHaveBeenCalledWith('pi_42');
      expect(showToast).toHaveBeenCalledWith({
        title: 'Payment complete',
        description: 'Your order is paid. The seller can now prepare it.',
        variant: 'success',
      });
    });
    unmount();
  });

  it('offers a rating only once the order has completed, and not twice', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 43,
          order_number: 'MKT-000043',
          quantity: 1,
          unit_price: 20,
          total_price: 20,
          currency: 'EUR',
          status: 'delivered',
          created_at: '2026-05-23T10:00:00Z',
          listing: {
            id: 73,
            title: 'Delivered basket',
            image: null,
            delivery_method: 'shipping',
          },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
          ratings: [],
        },
        {
          id: 44,
          order_number: 'MKT-000044',
          quantity: 1,
          unit_price: 22,
          total_price: 22,
          currency: 'EUR',
          status: 'completed',
          created_at: '2026-05-24T10:00:00Z',
          listing: {
            id: 74,
            title: 'Rated chair',
            image: null,
            delivery_method: 'pickup',
          },
          seller: { id: 3, name: 'Sam Seller', avatar_url: null },
          ratings: [{ id: 10, rater_role: 'buyer', rating: 5 }],
        },
        {
          id: 45,
          order_number: 'MKT-000045',
          quantity: 1,
          unit_price: 5,
          total_price: 5,
          currency: 'EUR',
          status: 'completed',
          created_at: '2026-05-24T10:00:00Z',
          listing: { id: 75, title: 'Unrated stool', image: null, delivery_method: 'pickup' },
          seller: { id: 3, name: 'Sam Seller', avatar_url: null },
          ratings: [],
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { getByText, getAllByText, getByTestId, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getByText('Delivered basket')).toBeTruthy();
      expect(getByText('Rated chair')).toBeTruthy();
    });

    expect(getByText('You have it. You can rate it once the order completes.')).toBeTruthy();
    // The server refuses a rating on an order that is only delivered.
    expect(getAllByText('Rate order')).toHaveLength(1);
    expect(within(getByTestId('marketplace-order-card-45')).getByText('Rate order')).toBeTruthy();
    expect(getByText('Rated')).toBeTruthy();
    unmount();
  });

  /**
   * 🔴 D/F-6. "Confirm delivery" starts the buyer's 14-day dispute window. It fired on a
   * single tap next to "Dispute", and its confirmation used to misstate that protection.
   */
  it('asks before confirming delivery, because that releases the seller\'s money', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 51,
          order_number: 'MKT-000051',
          quantity: 1,
          unit_price: 30,
          total_price: 30,
          currency: 'EUR',
          status: 'shipped',
          created_at: '2026-05-25T10:00:00Z',
          listing: { id: 81, title: 'Shipped lamp', image: null, delivery_method: 'shipping' },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
          ratings: [],
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { findByText, getByTestId, getByText } = render(<MarketplaceOrdersRoute />);

    fireEvent.press(await findByText('Confirm delivery'));
    expect(confirmMarketplaceOrderDelivery).not.toHaveBeenCalled();
    expect(getByText('This starts a 14-day dispute period before payment is released.')).toBeTruthy();

    fireEvent.press(getByTestId('marketplace-confirm-delivery'));
    await waitFor(() => expect(confirmMarketplaceOrderDelivery).toHaveBeenCalledWith(51));
  });

  it('serializes repeated delivery confirmations before the loading state re-renders', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [{
        id: 51,
        order_number: 'MKT-000051',
        quantity: 1,
        unit_price: 30,
        total_price: 30,
        currency: 'EUR',
        status: 'shipped',
        created_at: '2026-05-25T10:00:00Z',
        listing: { id: 81, title: 'Shipped lamp', image: null, delivery_method: 'shipping' },
        seller: { id: 2, name: 'Pat Seller', avatar_url: null },
        ratings: [],
      }],
      meta: { cursor: null, has_more: false },
    });
    let finishConfirmation!: () => void;
    (confirmMarketplaceOrderDelivery as jest.Mock).mockImplementation(() => new Promise((resolve) => {
      finishConfirmation = () => resolve({ data: {} });
    }));

    const screen = render(<MarketplaceOrdersRoute />);
    fireEvent.press(await screen.findByText('Confirm delivery'));
    const confirmButton = screen.getByTestId('marketplace-confirm-delivery');
    fireEvent.press(confirmButton);
    fireEvent.press(confirmButton);

    expect(confirmMarketplaceOrderDelivery).toHaveBeenCalledTimes(1);
    finishConfirmation();
    await waitFor(() => expect(getMarketplaceOrders).toHaveBeenCalledTimes(2));
  });

  it('accepts authoritative delivered state after the confirmation response is lost', async () => {
    const shippedOrder = {
      id: 53,
      order_number: 'MKT-000053',
      quantity: 1,
      unit_price: 30,
      total_price: 30,
      currency: 'EUR',
      status: 'shipped',
      created_at: '2026-05-25T10:00:00Z',
      listing: { id: 81, title: 'Shipped lamp', image: null, delivery_method: 'shipping' },
      seller: { id: 2, name: 'Pat Seller', avatar_url: null },
      ratings: [],
    };
    (getMarketplaceOrders as jest.Mock).mockResolvedValue({
      data: [shippedOrder],
      meta: { cursor: null, has_more: false },
    });
    jest.mocked(confirmMarketplaceOrderDelivery).mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'));
    jest.mocked(getMarketplaceOrder).mockResolvedValueOnce({ data: { ...shippedOrder, status: 'delivered' } } as never);
    const ui = render(<MarketplaceOrdersRoute />);

    fireEvent.press(await ui.findByText('Confirm delivery'));
    fireEvent.press(ui.getByTestId('marketplace-confirm-delivery'));

    await waitFor(() => expect(getMarketplaceOrder).toHaveBeenCalledWith(53));
    await waitFor(() => expect(getMarketplaceOrders).toHaveBeenCalledTimes(2));
    expect(showToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });

  it('resumes the provider-bound payment intent after the first response is lost', async () => {
    const pendingOrder = {
      id: 54,
      order_number: 'MKT-000054',
      quantity: 1,
      unit_price: 30,
      total_price: 30,
      currency: 'EUR',
      status: 'pending_payment',
      created_at: '2026-05-25T10:00:00Z',
      listing: { id: 81, title: 'Lamp', image: null, delivery_method: 'shipping' },
      seller: { id: 2, name: 'Pat Seller', avatar_url: null },
      ratings: [],
    };
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({ data: [pendingOrder], meta: { cursor: null, has_more: false } });
    jest.mocked(createMarketplacePaymentIntent)
      .mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'))
      .mockResolvedValueOnce({ data: { client_secret: 'pi_resumed_secret', payment_intent_id: 'pi_54' } } as never);
    const ui = render(<MarketplaceOrdersRoute />);

    fireEvent.press(await ui.findByText('Continue payment'));

    await waitFor(() => expect(createMarketplacePaymentIntent).toHaveBeenCalledTimes(2));
    expect(presentMarketplacePayment).toHaveBeenCalledWith(expect.objectContaining({ clientSecret: 'pi_resumed_secret' }));
    expect(showToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });

  it('shows seller-side payment and delivery status actions', async () => {
    mockParams = { mode: 'sales' };
    (getMarketplaceOrders as jest.Mock)
      .mockResolvedValueOnce({
        data: [
          {
            id: 61,
            order_number: 'MKT-000061',
            quantity: 1,
            unit_price: 12,
            total_price: 12,
            currency: 'EUR',
            status: 'pending_payment',
            created_at: '2026-05-22T10:00:00Z',
            listing: { id: 91, title: 'Pending seller sale', image: null, delivery_method: 'pickup' },
            buyer: { id: 4, name: 'Bea Buyer', avatar_url: null },
          },
          {
            id: 62,
            order_number: 'MKT-000062',
            quantity: 1,
            unit_price: 14,
            total_price: 14,
            currency: 'EUR',
            status: 'shipped',
            created_at: '2026-05-23T10:00:00Z',
            listing: { id: 92, title: 'Shipped seller sale', image: null, delivery_method: 'shipping' },
            buyer: { id: 5, name: 'Bo Buyer', avatar_url: null },
          },
          {
            id: 63,
            order_number: 'MKT-000063',
            quantity: 1,
            unit_price: 16,
            total_price: 16,
            currency: 'EUR',
            status: 'delivered',
            created_at: '2026-05-24T10:00:00Z',
            listing: { id: 93, title: 'Delivered seller sale', image: null, delivery_method: 'shipping' },
            buyer: { id: 6, name: 'Bay Buyer', avatar_url: null },
          },
          {
            id: 64,
            order_number: 'MKT-000064',
            quantity: 1,
            unit_price: 18,
            total_price: 18,
            currency: 'EUR',
            status: 'disputed',
            created_at: '2026-05-25T10:00:00Z',
            listing: { id: 94, title: 'Disputed seller sale', image: null, delivery_method: 'shipping' },
            buyer: { id: 7, name: 'Bex Buyer', avatar_url: null },
          },
          {
            id: 65,
            order_number: 'MKT-000065',
            quantity: 1,
            unit_price: 20,
            total_price: 20,
            currency: 'EUR',
            status: 'completed',
            created_at: '2026-05-26T10:00:00Z',
            listing: { id: 95, title: 'Rated seller sale', image: null, delivery_method: 'shipping' },
            buyer: { id: 8, name: 'Ben Buyer', avatar_url: null },
            ratings: [{ id: 11, rater_role: 'buyer', rating: 4 }],
          },
        ],
        meta: { cursor: null, has_more: false },
      });

    const { getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getMarketplaceOrders).toHaveBeenCalledWith('sales', null, null);
      expect(getByText('Pending seller sale')).toBeTruthy();
    });

    // What is going on is said once, in the sentence, and not again on a dead button.
    expect(getByText('The buyer still needs to finish payment before you ship.')).toBeTruthy();
    expect(getByText('The order is on its way. Wait for the buyer to confirm delivery.')).toBeTruthy();
    expect(getByText('Problem reported')).toBeTruthy();
    expect(getByText('Buyer rated')).toBeTruthy();
    unmount();
  });

  it('shows delivery-offer actions only for community-delivery orders', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 31,
          order_number: 'MKT-000031',
          quantity: 1,
          unit_price: 25,
          total_price: 25,
          currency: 'EUR',
          status: 'paid',
          created_at: '2026-05-20T10:00:00Z',
          listing: {
            id: 61,
            title: 'Pickup-only lamp',
            image: null,
            delivery_method: 'pickup',
          },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
        },
        {
          id: 32,
          order_number: 'MKT-000032',
          quantity: 1,
          unit_price: 30,
          total_price: 30,
          currency: 'EUR',
          status: 'paid',
          created_at: '2026-05-21T10:00:00Z',
          listing: {
            id: 62,
            title: 'Community vase',
            image: null,
            delivery_method: 'community_delivery',
          },
          seller: { id: 3, name: 'Sam Seller', avatar_url: null },
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { getByText, getAllByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getByText('Community vase')).toBeTruthy();
    });

    expect(getAllByText('Delivery offers')).toHaveLength(1);
    unmount();
  });

  it('shows community delivery offer identity and verification details', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 32,
          order_number: 'MKT-000032',
          quantity: 1,
          unit_price: 30,
          total_price: 30,
          currency: 'EUR',
          status: 'paid',
          created_at: '2026-05-21T10:00:00Z',
          listing: {
            id: 62,
            title: 'Community vase',
            image: null,
            delivery_method: 'community_delivery',
          },
          seller: { id: 3, name: 'Sam Seller', avatar_url: null },
        },
      ],
      meta: { cursor: null, has_more: false },
    });
    (getMarketplaceDeliveryOffers as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 91,
          order_id: 32,
          deliverer_id: 77,
          time_credits: 1.5,
          estimated_minutes: 45,
          notes: 'I can deliver after lunch.',
          status: 'pending',
          deliverer: {
            id: 77,
            name: 'Dana Deliverer',
            avatar_url: null,
            is_verified: true,
          },
        },
      ],
    });

    const { getByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getByText('Community vase')).toBeTruthy();
    });

    fireEvent.press(getByText('Delivery offers'));

    await waitFor(() => {
      expect(getMarketplaceDeliveryOffers).toHaveBeenCalledWith(32);
      expect(getByText('Dana Deliverer')).toBeTruthy();
    });
    expect(getByText('Verified')).toBeTruthy();
    expect(getByText('1.5 time credits - 45 minutes')).toBeTruthy();
    expect(getByText('I can deliver after lunch.')).toBeTruthy();
    expect(getByText('Accept offer')).toBeTruthy();
    unmount();
  });

  it('lets sellers review delivery offers without showing buyer-only decisions', async () => {
    mockParams = { mode: 'sales' };
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [{
        id: 33,
        order_number: 'MKT-000033',
        quantity: 1,
        unit_price: 30,
        total_price: 30,
        currency: 'EUR',
        status: 'paid',
        created_at: '2026-05-21T10:00:00Z',
        listing: { id: 62, title: 'Community vase', image: null, delivery_method: 'community_delivery' },
        buyer: { id: 3, name: 'Bay Buyer', avatar_url: null },
      }],
      meta: { cursor: null, has_more: false },
    });
    (getMarketplaceDeliveryOffers as jest.Mock).mockResolvedValueOnce({
      data: [{
        id: 92,
        order_id: 33,
        deliverer_id: 77,
        time_credits: 1.5,
        estimated_minutes: 45,
        notes: null,
        status: 'pending',
        deliverer: { id: 77, name: 'Dana Deliverer', avatar_url: null, is_verified: true },
      }],
    });

    const ui = render(<MarketplaceOrdersRoute />);
    fireEvent.press(await ui.findByText('Delivery offers'));
    expect(await ui.findByText('The buyer chooses an offer and confirms the completed delivery.')).toBeTruthy();
    expect(ui.queryByText('Accept offer')).toBeNull();
  });

  it('accepts authoritative delivery-offer state after the action response is lost', async () => {
    const order = {
      id: 34,
      order_number: 'MKT-000034',
      quantity: 1,
      unit_price: 30,
      total_price: 30,
      currency: 'EUR',
      status: 'paid',
      created_at: '2026-05-21T10:00:00Z',
      listing: { id: 62, title: 'Community vase', image: null, delivery_method: 'community_delivery' },
      seller: { id: 3, name: 'Sam Seller', avatar_url: null },
    };
    const offer = {
      id: 94,
      order_id: 34,
      deliverer_id: 77,
      time_credits: 1.5,
      estimated_minutes: 45,
      notes: null,
      status: 'pending',
      deliverer: { id: 77, name: 'Dana Deliverer', avatar_url: null, is_verified: true },
    };
    (getMarketplaceOrders as jest.Mock).mockResolvedValue({ data: [order], meta: { cursor: null, has_more: false } });
    (getMarketplaceDeliveryOffers as jest.Mock)
      .mockResolvedValueOnce({ data: [offer] })
      .mockResolvedValue({ data: [{ ...offer, status: 'accepted' }] });
    jest.mocked(acceptMarketplaceDeliveryOffer).mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'));
    const ui = render(<MarketplaceOrdersRoute />);

    fireEvent.press(await ui.findByText('Delivery offers'));
    fireEvent.press(await ui.findByText('Accept offer'));
    fireEvent.press(ui.getByTestId('marketplace-helper-accept'));

    // Once to check whether the lost answer had arrived, once to show the new state.
    await waitFor(() => expect(getMarketplaceDeliveryOffers).toHaveBeenCalledTimes(3));
    expect(acceptMarketplaceDeliveryOffer).toHaveBeenCalledWith(34, 77);
    expect(showToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });

  it('uses a translated fallback for unknown order statuses', async () => {
    (getMarketplaceOrders as jest.Mock).mockResolvedValueOnce({
      data: [
        {
          id: 51,
          order_number: 'MKT-000051',
          quantity: 1,
          unit_price: 12,
          total_price: 12,
          currency: 'EUR',
          status: 'awaiting_seller_review',
          created_at: '2026-05-24T10:00:00Z',
          listing: {
            id: 81,
            title: 'Review state chair',
            image: null,
            delivery_method: 'pickup',
          },
          seller: { id: 2, name: 'Pat Seller', avatar_url: null },
        },
      ],
      meta: { cursor: null, has_more: false },
    });

    const { getAllByText, getByText, queryByText, unmount } = render(<MarketplaceOrdersRoute />);

    await waitFor(() => {
      expect(getByText('Review state chair')).toBeTruthy();
      expect(getAllByText('Unknown status').length).toBeGreaterThan(0);
    });

    expect(queryByText('orders.status.awaiting_seller_review')).toBeNull();
    expect(queryByText('awaiting_seller_review')).toBeNull();
    unmount();
  });

  // One order as the server sends it; each test says what is different about it.
  const anOrder = (over: Record<string, unknown> = {}) => ({
    id: 70,
    order_number: 'MKT-000070',
    quantity: 1,
    unit_price: 20,
    total_price: 20,
    currency: 'EUR',
    status: 'paid',
    payment_method: 'cash',
    given_away: false,
    pickup: null,
    can_report_problem: true,
    ratings: [],
    created_at: '2026-12-20T10:00:00Z',
    listing: { id: 170, title: 'Oak table', status: 'sold', image: null, delivery_method: 'shipping' },
    seller: { id: 2, name: 'Maureen', avatar_url: null },
    buyer: { id: 3, name: 'Bo', avatar_url: null },
    ...over,
  });
  const free = {
    unit_price: 0,
    total_price: 0,
    payment_method: 'free',
    given_away: true,
    listing: { id: 170, title: 'Free sofa', status: 'sold', image: null, delivery_method: 'pickup' },
  };
  const show = (...orders: Record<string, unknown>[]) => (getMarketplaceOrders as jest.Mock)
    .mockResolvedValue({ data: orders, meta: { cursor: null, has_more: false } });

  /** Finding 36: a claimed sofa read "Paid €0.00", "Waiting for shipment", "Cancel order". */
  it('speaks of claiming and collecting a free item, with a message to the giver', async () => {
    show(anOrder(free));
    const ui = render(<MarketplaceOrdersRoute />);

    expect(await ui.findByText('orders.collect.reserved.purchases Maureen')).toBeTruthy();
    expect(ui.getByText('Reserved')).toBeTruthy();
    expect(ui.getByText('Free')).toBeTruthy();
    expect(ui.getByText('Mark as collected')).toBeTruthy();
    expect(ui.getByText('Cancel claim')).toBeTruthy();
    for (const word of ['Paid', '€0.00', 'Waiting for shipment', 'Cancel order']) expect(ui.queryByText(word)).toBeNull();

    fireEvent.press(ui.getByTestId('marketplace-order-message-70'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/thread',
      params: { recipientId: '2', context_type: 'marketplace', context_id: '170' },
    });
  });

  it('gives the giver the same words, a message, and "Mark as collected" instead of "Mark shipped"', async () => {
    mockParams = { mode: 'sales' };
    show(anOrder(free));
    (shipMarketplaceOrder as jest.Mock).mockResolvedValue({ data: {} });
    const ui = render(<MarketplaceOrdersRoute />);

    expect(await ui.findByText('orders.collect.reserved.sales Bo')).toBeTruthy();
    expect(ui.queryByText('Mark shipped')).toBeNull();
    expect(ui.getByTestId('marketplace-order-message-70')).toBeTruthy();

    fireEvent.press(ui.getByText('Mark as collected'));
    fireEvent.press(ui.getByTestId('marketplace-confirm-handed-over'));
    await waitFor(() => expect(shipMarketplaceOrder).toHaveBeenCalledWith(70, { tracking_number: null, tracking_url: null }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith({ title: 'orders.collect.markedCollected', variant: 'success' }));
  });

  it('says to arrange it in person where messaging is off', async () => {
    mockMessagingOn = false;
    show(anOrder(free));
    const ui = render(<MarketplaceOrdersRoute />);

    expect(await ui.findByText('orders.collect.reservedOnly.purchases Maureen messaging.inPerson')).toBeTruthy();
    expect(ui.queryByTestId('marketplace-order-message-70')).toBeNull();
  });

  /** Finding 119: a booked collection had no time and no way to the code. */
  it('gives the booked collection time and leads the buyer to the code and the seller to the scanner', async () => {
    const booked = anOrder({
      shipping_method: 'pickup',
      pickup: { reservation_id: 5, status: 'reserved', slot_start: '2026-12-28T10:00:00Z', slot_end: '2026-12-28T11:00:00Z', picked_up_at: null },
    });
    show(booked);
    const ui = render(<MarketplaceOrdersRoute />);

    expect(await ui.findByText(/orders\.collect\.booked\.purchases Maureen .*2026/)).toBeTruthy();
    fireEvent.press(ui.getByText('Show pickup code'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/marketplace-pickups');

    fireEvent.press(ui.getByText('Sales'));
    fireEvent.press(await ui.findByText('Scan pickup code'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/marketplace-pickup-scan');
  });

  /** Finding 115: the server only cancels a paid order when nothing was paid. */
  it('does not offer to cancel an order that has been paid for', async () => {
    show(anOrder(), anOrder({ id: 71, status: 'pending_payment' }));
    const ui = render(<MarketplaceOrdersRoute />);

    const paid = within(await ui.findByTestId('marketplace-order-card-70'));
    expect(paid.queryByText('Cancel order')).toBeNull();
    expect(paid.getByText('Report a problem')).toBeTruthy();
    expect(within(ui.getByTestId('marketplace-order-card-71')).getByText('Cancel order')).toBeTruthy();
  });

  /** Finding 118. */
  it('hides "Report a problem" once the server says it cannot be used', async () => {
    show(anOrder({ can_report_problem: false }));
    const ui = render(<MarketplaceOrdersRoute />);

    await ui.findByText('Oak table');
    expect(ui.queryByText('Report a problem')).toBeNull();
  });

  it('confirms that a report has been sent', async () => {
    show(anOrder());
    (disputeMarketplaceOrder as jest.Mock).mockResolvedValue({ data: {} });
    const ui = render(<MarketplaceOrdersRoute />);

    fireEvent.press(await ui.findByText('Report a problem'));
    fireEvent.changeText(ui.getByPlaceholderText('orders.disputeDescriptionPlaceholder'), 'It never came');
    fireEvent.press(ui.getByText('orders.submitDispute'));
    await waitFor(() => expect(disputeMarketplaceOrder).toHaveBeenCalledWith(70, { reason: 'not_received', description: 'It never came' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith({ title: 'orders.done.reported', variant: 'success' }));
  });

  /** Finding 120. */
  it('shows the seller where to send the item, and never the buyer', async () => {
    const posted = anOrder({
      shipping_method: 'shipping',
      delivery_address: { name: 'Bo', line1: '1 Test Street', city: 'Testville', postcode: 'T1 1TT' },
      delivery_notes: 'Leave with a neighbour',
    });
    show(posted);
    const ui = render(<MarketplaceOrdersRoute />);
    await ui.findByText('Oak table');
    expect(ui.queryByTestId('marketplace-order-address-70')).toBeNull();

    fireEvent.press(ui.getByText('Sales'));
    expect(await ui.findByText('Bo\n1 Test Street\nTestville\nT1 1TT')).toBeTruthy();
    expect(ui.getByText('Leave with a neighbour')).toBeTruthy();
  });

  /** Finding 146. */
  it('offers Track whenever there is a link, also without a number', async () => {
    show(anOrder({ status: 'shipped', tracking_number: null, tracking_url: 'https://track.example/1' }));
    const ui = render(<MarketplaceOrdersRoute />);
    expect(await ui.findByText('Track')).toBeTruthy();
  });

  /** Finding 140. */
  it('lets go of the order a link opened when another list is chosen, and asks again after an action', async () => {
    mockParams = { order_id: '99' };
    const linked = anOrder({ id: 99, status: 'shipped', listing: { id: 199, title: 'Linked chair', status: 'sold', image: null, delivery_method: 'shipping' } });
    (getMarketplaceOrder as jest.Mock).mockResolvedValue({ data: linked });
    (confirmMarketplaceOrderDelivery as jest.Mock).mockResolvedValue({ data: {} });
    const ui = render(<MarketplaceOrdersRoute />);

    fireEvent.press(await ui.findByText('Confirm delivery'));
    fireEvent.press(ui.getByTestId('marketplace-confirm-delivery'));
    await waitFor(() => expect(getMarketplaceOrder).toHaveBeenCalledTimes(2));

    fireEvent.press(ui.getByText('Sales'));
    await waitFor(() => expect(ui.queryByText('Linked chair')).toBeNull());
  });

  it('says when the order a link asked for could not be opened', async () => {
    mockParams = { order_id: '99' };
    (getMarketplaceOrder as jest.Mock).mockRejectedValue(new ApiResponseError(404, 'Not found'));
    const ui = render(<MarketplaceOrdersRoute />);
    expect(await ui.findByTestId('marketplace-order-pinned-error')).toBeTruthy();
  });

  it('shows a failure to load as a failure, not as an empty list', async () => {
    (getMarketplaceOrders as jest.Mock).mockRejectedValue(new ApiResponseError(429, 'boom'));
    const ui = render(<MarketplaceOrdersRoute />);
    expect(await ui.findByTestId('marketplace-orders-error')).toBeTruthy();
    expect(ui.queryByText('orders.none.purchases')).toBeNull();
  });

  const helper = (id: number, status: string) => ({
    id, order_id: 70, deliverer_id: id, time_credits: 3, estimated_minutes: null, notes: null, status,
    deliverer: { id, name: `Helper ${id}`, avatar_url: null, is_verified: false },
  });
  const byMembers = { id: 70, listing: { id: 170, title: 'Oak table', status: 'sold', image: null, delivery_method: 'community_delivery' } };

  /** Finding M7: each accepted helper is paid. */
  it.each(['accepted', 'completed'])('offers no second helper once one is %s', async (status) => {
    show(anOrder(byMembers));
    (getMarketplaceDeliveryOffers as jest.Mock).mockResolvedValue({ data: [helper(1, status), helper(2, 'pending')] });
    const ui = render(<MarketplaceOrdersRoute />);
    fireEvent.press(await ui.findByText('Delivery offers'));
    expect(await ui.findByText('Helper 2')).toBeTruthy();
    expect(ui.queryByText('Accept offer')).toBeNull();
  });

  /** Finding M8: the credits went on one tap, on a button that had just taken the place of "Accept". */
  it('names the helper and the credits, and waits for a yes, before it accepts or pays', async () => {
    show(anOrder(byMembers));
    (getMarketplaceDeliveryOffers as jest.Mock)
      .mockResolvedValueOnce({ data: [helper(1, 'pending')] })
      .mockResolvedValue({ data: [helper(1, 'accepted')] });
    jest.mocked(acceptMarketplaceDeliveryOffer).mockResolvedValue({ data: {} } as never);
    jest.mocked(confirmMarketplaceDeliveryOffer).mockResolvedValue({ data: {} } as never);
    const ui = render(<MarketplaceOrdersRoute />);
    fireEvent.press(await ui.findByText('Delivery offers'));

    fireEvent.press(await ui.findByText('Accept offer'));
    expect(ui.getByText('orders.helper.acceptMessage Helper 1 3 time credits')).toBeTruthy();
    expect(acceptMarketplaceDeliveryOffer).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(ui.getByTestId('marketplace-helper-accept')); });
    expect(acceptMarketplaceDeliveryOffer).toHaveBeenCalledWith(70, 1);

    fireEvent.press(await ui.findByText('orders.confirmDeliveryOffer'));
    expect(ui.getByText('orders.helper.payMessage Helper 1 3 time credits')).toBeTruthy();
    expect(confirmMarketplaceDeliveryOffer).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(ui.getByTestId('marketplace-helper-confirm')); });
    expect(confirmMarketplaceDeliveryOffer).toHaveBeenCalledWith(70, 1);
  });

  /** A chosen helper who dropped out could not be replaced. */
  it('lets the buyer choose somebody else, after asking', async () => {
    show(anOrder(byMembers));
    (getMarketplaceDeliveryOffers as jest.Mock).mockResolvedValue({ data: [helper(1, 'accepted')] });
    jest.mocked(cancelMarketplaceDeliveryOffer).mockResolvedValue({ data: { status: 'cancelled' } } as never);
    const ui = render(<MarketplaceOrdersRoute />);
    fireEvent.press(await ui.findByText('Delivery offers'));

    fireEvent.press(await ui.findByTestId('marketplace-helper-change-1'));
    expect(ui.getByText('orders.helper.cancelMessage Helper 1 3 time credits')).toBeTruthy();
    expect(cancelMarketplaceDeliveryOffer).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(ui.getByTestId('marketplace-helper-cancel')); });
    expect(cancelMarketplaceDeliveryOffer).toHaveBeenCalledWith(70, 1);
  });

  it('leaves only the payment once the item has been delivered', async () => {
    show(anOrder({ ...byMembers, status: 'delivered' }));
    (getMarketplaceDeliveryOffers as jest.Mock).mockResolvedValue({ data: [helper(1, 'accepted')] });
    const ui = render(<MarketplaceOrdersRoute />);
    fireEvent.press(await ui.findByText('Delivery offers'));
    expect(await ui.findByText('orders.confirmDeliveryOffer')).toBeTruthy();
    expect(ui.queryByTestId('marketplace-helper-change-1')).toBeNull();
  });

  /** Finding M15: the server takes whole web addresses only. */
  it('completes a tracking link typed without https, and says so when it is no web address', async () => {
    mockParams = { mode: 'sales' };
    show(anOrder());
    jest.mocked(shipMarketplaceOrder).mockResolvedValue({ data: {} } as never);
    const ui = render(<MarketplaceOrdersRoute />);
    fireEvent.press(await ui.findByText('Mark shipped'));
    expect(ui.getByPlaceholderText('orders.trackingNumberPlaceholder').props.maxLength).toBe(255);
    const link = ui.getByPlaceholderText('orders.trackingUrlPlaceholder');
    expect(link.props.maxLength).toBe(500);

    for (const wrong of ['ask me for it', 'javascript:alert(1)', 'AB123']) {
      fireEvent.changeText(link, wrong);
      fireEvent.press(ui.getByText('orders.confirmShipped'));
      expect(ui.getByText('orders.trackingUrlInvalid')).toBeTruthy();
    }
    expect(shipMarketplaceOrder).not.toHaveBeenCalled();

    fireEvent.changeText(link, ' www.post.example/track/123 ');
    await act(async () => { fireEvent.press(ui.getByText('orders.confirmShipped')); });
    expect(shipMarketplaceOrder).toHaveBeenCalledWith(70, { tracking_number: null, tracking_url: 'https://www.post.example/track/123' });
  });

  /** Finding L5: every return went back to the first page and took the order away. */
  it('keeps the member’s place on return, brings the order they used up to date, and starts again only after a change', async () => {
    const second = anOrder({ id: 71, listing: { id: 171, title: 'Second page chair', status: 'sold', image: null, delivery_method: 'pickup' } });
    jest.mocked(marketplaceHasMore).mockReturnValueOnce(true);
    jest.mocked(marketplaceNextCursor).mockReturnValueOnce('b');
    (getMarketplaceOrders as jest.Mock).mockImplementation(async (_mode, cursor) => ({ data: [cursor ? second : anOrder()] }));
    const ui = render(<MarketplaceOrdersRoute />);
    // Every return runs what the page last asked for; the top bar and the sheets ask too.
    const comeBack = () => act(async () => {
      const effects = jest.mocked(useFocusEffect).mock.calls.map(([effect]) => effect);
      effects.filter((effect) => String(effect).includes('visited')).at(-1)!();
    });
    await comeBack();
    fireEvent.press(await ui.findByText('common:buttons.loadMore'));
    expect(await ui.findByText('Second page chair')).toBeTruthy();
    const asked = jest.mocked(getMarketplaceOrders).mock.calls.length;

    (getMarketplaceOrder as jest.Mock).mockResolvedValue({ data: { ...second, status: 'completed' } });
    fireEvent.press(ui.getByTestId('marketplace-order-message-71'));
    await comeBack();
    expect(getMarketplaceOrders).toHaveBeenCalledTimes(asked);
    expect(getMarketplaceOrder).toHaveBeenCalledWith(71);
    expect(within(ui.getByTestId('marketplace-order-card-71')).getByText('Rate order')).toBeTruthy();

    markMarketplaceStale();
    await comeBack();
    expect(getMarketplaceOrders).toHaveBeenCalledTimes(asked + 1);
    expect(getMarketplaceOrders).toHaveBeenLastCalledWith('purchases', null, null);
  });
});
