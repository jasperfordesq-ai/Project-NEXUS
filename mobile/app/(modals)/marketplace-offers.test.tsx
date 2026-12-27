// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { ApiResponseError } from '@/lib/api/client';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { FlatList } from 'react-native';

let mockOfferMode = 'sent';
let mockOfferParams: Record<string, string> | null = null;

let mockAuthState: {
  isAuthenticated: boolean;
  isLoading: boolean;
} = {
  isAuthenticated: true,
  isLoading: false,
};

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockOfferParams ?? { mode: mockOfferMode },
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'common:back': 'Back',
        'common:errors.alertTitle': 'Error',
        'offers.title': 'Marketplace offers',
        'offers.received': 'Received',
        'offers.sentTab': 'Sent',
        'offers.acceptedTitle': 'Your offer was accepted',
        'offers.acceptedHint': 'Nothing has been paid yet. Complete the purchase at your offer price to secure it.',
        'offers.payNow': 'Pay now',
        'offers.signInTitle': 'Sign in to view marketplace offers',
        'offers.signInHint': 'Offers you send or receive are available after you sign in.',
        'offers.listing': 'Listing',
        'offers.sellerLabel': 'Seller',
        'offers.buyerLabel': 'Buyer',
        'offers.acceptCounter': 'Accept counter',
        'offers.accept': 'Accept',
        'offers.withdraw': 'Withdraw',
        'offers.decline': 'Decline',
        'offers.countered': 'Countered',
        'offers.emptySent': 'No sent offers',
        'offers.emptySentHint': 'Offers you make on marketplace listings will appear here.',
        'offers.status.countered': 'Counter-offer sent',
        'actions.view': 'View',
        'auth:login.submit': 'Sign in',
      };
      if (key === 'offers.date') return `Sent ${String(opts?.date ?? '')}`;
      if (opts?.date) return `${key} ${String(opts.date)}`;
      return map[key] ?? key;
    },
    i18n: { language: 'en' },
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { currency: 'EUR' }, hasFeature: () => true, hasModule: () => true }),
}));

let mockCards = true;
jest.mock('@/lib/marketplace/useMarketplaceSettings', () => ({
  useMarketplaceSettings: () => ({ settings: { card_payments: mockCards }, isKnown: true }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ ...mockAuthState, user: { id: 41 } }),
}));

const mockAsked = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (options: { message: string; onConfirm: () => void }) => { mockAsked(options.message); options.onConfirm(); },
    confirmDialog: null,
  }),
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
  }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/lib/utils/resolveImageUrl', () => ({
  resolveImageUrl: (value?: string | null) => value ?? null,
}));

jest.mock('@/lib/api/marketplace', () => ({
  acceptMarketplaceOffer: jest.fn(),
  acceptMarketplaceCounterOffer: jest.fn(),
  counterMarketplaceOffer: jest.fn(),
  declineMarketplaceOffer: jest.fn(),
  getMarketplaceOffers: jest.fn(),
  marketplaceHasMore: jest.fn(() => false),
  marketplaceNextCursor: jest.fn(() => null),
  withdrawMarketplaceOffer: jest.fn(),
}));

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

import { useFocusEffect } from 'expo-router';
import MarketplaceOffersRoute from './marketplace-offers';
import { useAppToast } from '@/components/ui/AppToast';
import { acceptMarketplaceOffer, counterMarketplaceOffer, getMarketplaceOffers, marketplaceHasMore, marketplaceNextCursor } from '@/lib/api/marketplace';
import { markMarketplaceStale } from '@/lib/marketplace/marketplaceChanges';

describe('MarketplaceOffersRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState = {
      isAuthenticated: true,
      isLoading: false,
    };
    mockOfferMode = 'sent';
    mockOfferParams = null;
    (getMarketplaceOffers as jest.Mock).mockResolvedValue({
      data: [
        {
          id: 8,
          amount: 40,
          currency: 'EUR',
          message: 'Can collect today',
          status: 'countered',
          counter_amount: 45,
          counter_message: 'I can include delivery',
          created_at: '2026-05-15T10:30:00Z',
          listing: {
            id: 12,
            title: 'Cordless drill',
            image: { url: '/uploads/marketplace/drill.jpg', thumbnail_url: '/uploads/marketplace/drill-thumb.jpg' },
          },
          seller: { id: 4, name: 'Jordan Seller', avatar_url: '/uploads/avatars/jordan.jpg' },
        },
      ],
      meta: { cursor: null, has_more: false },
    });
  });

  it('shows seller context and buyer-safe actions for sent counter-offers', async () => {
    const { getByText, queryByText, unmount } = render(<MarketplaceOffersRoute />);

    await waitFor(() => {
      expect(getByText('Jordan Seller')).toBeTruthy();
      expect(getByText('Seller')).toBeTruthy();
    });

    expect(getByText('Withdraw')).toBeTruthy();
    expect(queryByText('Decline')).toBeNull();
    unmount();
  });

  it('shows the sign-in state without calling protected offer APIs when unauthenticated', async () => {
    mockAuthState = { isAuthenticated: false, isLoading: false };

    const { getByText, unmount } = render(<MarketplaceOffersRoute />);

    expect(getByText('Sign in to view marketplace offers')).toBeTruthy();
    expect(getMarketplaceOffers).not.toHaveBeenCalled();
    unmount();
  });

  it('opens accepted sent offers with the authoritative offer checkout context', async () => {
    (getMarketplaceOffers as jest.Mock).mockResolvedValueOnce({
      data: [{
        id: 31,
        amount: 37,
        currency: 'EUR',
        status: 'accepted',
        created_at: '2026-05-15T10:30:00Z',
        listing: { id: 12, title: 'Cordless drill', status: 'reserved' },
        seller: { id: 4, name: 'Jordan Seller' },
      }],
      meta: { cursor: null, has_more: false },
    });

    const { getByText } = render(<MarketplaceOffersRoute />);
    fireEvent.press(await waitFor(() => getByText('View')));

    expect(require('expo-router').router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/marketplace-detail',
      params: { id: '12', offer_id: '31', offer_amount: '37' },
    });
  });

  /**
   * 🔴 An accepted offer said "accepted" and stopped there. The only button was View, and
   * nothing on the screen told the buyer that no money had moved or that the purchase was
   * still theirs to complete. A seller waiting to be paid, and a buyer who believed they
   * had bought the thing, is the worst kind of quiet failure on a marketplace.
   */
  it('tells the buyer an accepted offer still has to be paid, and takes them there', async () => {
    (getMarketplaceOffers as jest.Mock).mockResolvedValueOnce({
      data: [{
        id: 31,
        amount: 37,
        currency: 'EUR',
        status: 'accepted',
        created_at: '2026-05-15T10:30:00Z',
        listing: { id: 12, title: 'Cordless drill', status: 'reserved' },
        seller: { id: 4, name: 'Jordan Seller' },
      }],
      meta: { cursor: null, has_more: false },
    });

    const { getByText, getByTestId } = render(<MarketplaceOffersRoute />);

    expect(await waitFor(() => getByTestId('offer-accepted-pay-31'))).toBeTruthy();
    expect(getByText('Nothing has been paid yet. Complete the purchase at your offer price to secure it.')).toBeTruthy();

    fireEvent.press(getByText('Pay now'));
    expect(require('expo-router').router.push).toHaveBeenCalledWith({
      pathname: '/(modals)/marketplace-detail',
      params: { id: '12', offer_id: '31', offer_amount: '37' },
    });
  });

  it('shows no pay prompt while an offer is still pending', async () => {
    (getMarketplaceOffers as jest.Mock).mockResolvedValueOnce({
      data: [{
        id: 32,
        amount: 37,
        currency: 'EUR',
        status: 'pending',
        created_at: '2026-05-15T10:30:00Z',
        listing: { id: 12, title: 'Cordless drill', status: 'active' },
        seller: { id: 4, name: 'Jordan Seller' },
      }],
      meta: { cursor: null, has_more: false },
    });

    const { queryByTestId, findByText } = render(<MarketplaceOffersRoute />);
    await findByText('Cordless drill');
    expect(queryByTestId('offer-accepted-pay-32')).toBeNull();
  });

  it('serializes same-frame offer decisions before busy state renders', async () => {
    mockOfferMode = 'received';
    let finish!: () => void;
    (getMarketplaceOffers as jest.Mock).mockResolvedValueOnce({
      data: [{
        id: 51,
        amount: 40,
        currency: 'EUR',
        status: 'pending',
        created_at: '2026-05-15T10:30:00Z',
        listing: { id: 12, title: 'Cordless drill', status: 'active' },
        buyer: { id: 9, name: 'Alex Buyer' },
      }],
      meta: { cursor: null, has_more: false },
    });
    jest.mocked(acceptMarketplaceOffer).mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ data: { id: 51, status: 'accepted' } } as never);
    }));
    const ui = render(<MarketplaceOffersRoute />);
    const accept = await ui.findByText('Accept');

    fireEvent.press(accept);
    fireEvent.press(accept);
    expect(acceptMarketplaceOffer).toHaveBeenCalledTimes(1);
    finish();
  });

  it('accepts authoritative offer state after an action response is lost', async () => {
    mockOfferMode = 'received';
    const pending = {
      id: 52,
      amount: 40,
      currency: 'EUR',
      status: 'pending',
      created_at: '2026-05-15T10:30:00Z',
      listing: { id: 12, title: 'Cordless drill', status: 'active' },
      buyer: { id: 9, name: 'Alex Buyer' },
    };
    (getMarketplaceOffers as jest.Mock)
      .mockResolvedValueOnce({ data: [pending], meta: { cursor: null, has_more: false } })
      .mockResolvedValue({ data: [{ ...pending, status: 'accepted' }], meta: { cursor: null, has_more: false } });
    jest.mocked(acceptMarketplaceOffer).mockRejectedValueOnce(new ApiResponseError(0, 'Network request failed'));
    const ui = render(<MarketplaceOffersRoute />);

    fireEvent.press(await ui.findByText('Accept'));
    await waitFor(() => expect(getMarketplaceOffers).toHaveBeenCalledTimes(3));
    // It did arrive, so it is a success and not a failure.
    expect(useAppToast().show).toHaveBeenCalledTimes(1);
    expect(useAppToast().show).toHaveBeenCalledWith({ title: 'offers.done.accept', variant: 'success' });
  });

  const DAY = 86_400_000;
  const anOffer = (over: Record<string, unknown> = {}) => ({
    id: 60,
    amount: 40,
    currency: 'EUR',
    status: 'pending',
    expires_at: new Date(Date.now() + DAY).toISOString(),
    created_at: '2026-12-24T10:30:00Z',
    listing: { id: 12, title: 'Cordless drill', status: 'active' },
    buyer: { id: 9, name: 'Alex' },
    seller: { id: 4, name: 'Jo' },
    ...over,
  });
  const show = (...offers: Record<string, unknown>[]) => (getMarketplaceOffers as jest.Mock)
    .mockResolvedValue({ data: offers, meta: { cursor: null, has_more: false } });
  const reserved = { id: 12, title: 'Cordless drill', status: 'reserved' };

  /** Findings 106 and 108: the notices write both names for it. */
  it.each([
    [{ mode: 'received' }, 'received'],
    [{ tab: 'received' }, 'received'],
    [{ tab: 'sent' }, 'sent'],
    [{}, 'sent'],
  ])('opens the list the link %p asks for', async (params, mode) => {
    mockOfferParams = params as Record<string, string>;
    show();
    render(<MarketplaceOffersRoute />);
    await waitFor(() => expect(getMarketplaceOffers).toHaveBeenCalledWith(mode, null));
  });

  /** Finding 121: "Nothing has been paid yet" stayed for good after the buyer had paid. */
  it('stops asking for payment once the buyer has checked out', async () => {
    show(anOffer({ status: 'accepted', listing: { ...reserved, status: 'sold' } }));
    const ui = render(<MarketplaceOffersRoute />);

    expect(await ui.findByTestId('offer-ordered-60')).toBeTruthy();
    expect(ui.queryByText('Pay now')).toBeNull();
    expect(ui.queryByText('View')).toBeNull();
    expect(ui.queryByTestId('marketplace-offer-deadline-60')).toBeNull();
    fireEvent.press(ui.getByText('offers.viewOrders'));
    expect(require('expo-router').router.push).toHaveBeenCalledWith('/(modals)/marketplace-orders');
  });

  /** Finding 122. */
  it.each([
    ['sent', { status: 'accepted', listing: reserved }, 'offers.payBy'],
    ['received', { status: 'accepted', listing: reserved }, 'offers.buyerPaysBy'],
    ['received', {}, 'offers.replyBy'],
    ['sent', {}, 'offers.openUntil'],
    ['sent', { status: 'countered', counter_amount: 45 }, 'offers.replyBy'],
  ])('says when the offer runs out (%s, %p)', async (mode, over, words) => {
    mockOfferMode = mode;
    show(anOffer(over));
    const ui = render(<MarketplaceOffersRoute />);
    expect(await ui.findByText(new RegExp(`^${words} \\S`))).toBeTruthy();
  });

  it('treats an offer that has run out as run out, with nothing left to press', async () => {
    mockOfferMode = 'received';
    show(anOffer({ expires_at: new Date(Date.now() - DAY).toISOString() }));
    const ui = render(<MarketplaceOffersRoute />);

    expect(await ui.findByText('offers.status.expired')).toBeTruthy();
    expect(ui.queryByText('Accept')).toBeNull();
    expect(ui.queryByText('offers.counter')).toBeNull();
  });

  /** Finding 123: the form closed and emptied before the server had answered. */
  it('keeps what was typed when a counter-offer is refused, and closes when it is taken', async () => {
    mockOfferMode = 'received';
    show(anOffer());
    jest.mocked(counterMarketplaceOffer)
      .mockRejectedValueOnce(new ApiResponseError(422, 'Too low'))
      .mockResolvedValueOnce({ data: anOffer({ status: 'countered' }) } as never);
    const ui = render(<MarketplaceOffersRoute />);

    fireEvent.press(await ui.findByText('offers.counter'));
    const message = ui.getByPlaceholderText('offers.counterMessagePlaceholder');
    expect(message.props.maxLength).toBe(500);
    fireEvent.changeText(ui.getByPlaceholderText('offers.amountPlaceholder'), '45,50');
    fireEvent.changeText(message, 'With the case');
    fireEvent.press(ui.getByText('offers.sendCounter'));

    await waitFor(() => expect(useAppToast().show).toHaveBeenCalledWith(expect.objectContaining({ description: 'Too low', variant: 'danger' })));
    expect(counterMarketplaceOffer).toHaveBeenCalledWith(60, { amount: 45.5, message: 'With the case' });
    expect(ui.getByDisplayValue('45,50')).toBeTruthy();
    expect(ui.getByDisplayValue('With the case')).toBeTruthy();

    // The button is free again a moment after the message, later on a slow machine.
    await waitFor(() => {
      fireEvent.press(ui.getByText('offers.sendCounter'));
      expect(counterMarketplaceOffer).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => expect(ui.queryByText('offers.sendCounter')).toBeNull());
    expect(useAppToast().show).toHaveBeenLastCalledWith({ title: 'offers.done.counter', variant: 'success' });
  });

  it('shows a failure to load as a failure, not as an empty list', async () => {
    (getMarketplaceOffers as jest.Mock).mockRejectedValue(new ApiResponseError(429, 'Slow down'));
    const ui = render(<MarketplaceOffersRoute />);
    expect(await ui.findByTestId('marketplace-offers-error')).toBeTruthy();
    expect(ui.queryByText('No sent offers')).toBeNull();
  });

  /** Finding M3: after a cancelled checkout the item is back on show, and the agreed price was lost. */
  it('goes by the server for whether an accepted offer can be paid, not by the item', async () => {
    show(
      anOffer({ status: 'accepted', can_pay: true, order_id: null }),
      anOffer({ id: 61, status: 'accepted', listing: reserved, can_pay: false, order_id: 900 }),
      anOffer({ id: 62, status: 'accepted', can_pay: false, order_id: null }),
    );
    const ui = render(<MarketplaceOffersRoute />);
    const { push } = require('expo-router').router;

    expect(await ui.findByTestId('offer-accepted-pay-60')).toBeTruthy();
    fireEvent.press(ui.getByText('Pay now'));
    expect(push).toHaveBeenLastCalledWith({ pathname: '/(modals)/marketplace-detail', params: { id: '12', offer_id: '60', offer_amount: '40' } });
    fireEvent.press(ui.getByText('offers.viewOrders'));
    expect(push).toHaveBeenLastCalledWith({ pathname: '/(modals)/marketplace-orders', params: { order_id: '900' } });
    expect(ui.queryByTestId('offer-ordered-62')).toBeNull();
    expect(ui.getAllByText('offers.status.expired')).toHaveLength(1);
  });

  /** Where cards are off, Pay now opened a page that said it could not be paid. */
  it('sends the buyer to the seller where cards are switched off', async () => {
    mockCards = false;
    try {
      show(anOffer({ status: 'accepted', can_pay: true, order_id: null }));
      const ui = render(<MarketplaceOffersRoute />);
      const { push } = require('expo-router').router;

      expect(await ui.findByText('offers.acceptedNoCardHint')).toBeTruthy();
      expect(ui.queryByText('Pay now')).toBeNull();
      expect(ui.getByTestId('marketplace-offer-deadline-60').props.children).toContain('offers.keptForYou');
      fireEvent.press(ui.getByText('seller.message'));
      expect(push).toHaveBeenLastCalledWith({ pathname: '/(modals)/thread', params: { recipientId: '4', context_type: 'marketplace', context_id: '12' } });
    } finally {
      mockCards = true;
    }
  });

  it('goes by the seller too: cards on, but this seller takes none', async () => {
    show(anOffer({ status: 'accepted', can_pay: true, order_id: null, seller_accepts_cards: false }));
    const ui = render(<MarketplaceOffersRoute />);
    expect(await ui.findByText('offers.acceptedNoCardHint')).toBeTruthy();
    expect(ui.queryByText('Pay now')).toBeNull();
  });

  it('does not promise a payment request before accepting where none can be made', async () => {
    show(anOffer({ status: 'countered', counter_amount: 40, seller_accepts_cards: false }));
    const ui = render(<MarketplaceOffersRoute />);
    fireEvent.press(await ui.findByText('Accept counter'));
    expect(mockAsked).toHaveBeenLastCalledWith('offers.confirm.acceptCounterMessageInPerson');
  });

  /** Marked as gone by its owner: handed over and paid in person. */
  it('shows an offer settled in person as accepted, with a way to reach the seller', async () => {
    show(anOffer({ status: 'accepted', can_pay: false, order_id: null, listing: { id: 12, title: 'Cordless drill', status: 'sold' } }));
    const ui = render(<MarketplaceOffersRoute />);
    expect(await ui.findByText('seller.message')).toBeTruthy();
    expect(ui.queryByText('offers.status.expired')).toBeNull();
    expect(ui.queryByTestId('offer-ordered-60')).toBeNull();
    expect(ui.queryByText('Pay now')).toBeNull();
  });

  it('does not tell the buyer that a counter-offer they received was sent', async () => {
    show(anOffer({ status: 'countered', counter_amount: 45 }));
    const ui = render(<MarketplaceOffersRoute />);
    expect((await ui.findAllByText('Countered')).length).toBeGreaterThan(0);
    expect(ui.queryByText('Counter-offer sent')).toBeNull();
  });

  /** Finding L5. */
  it('keeps further pages on return, until something changed', async () => {
    jest.mocked(marketplaceHasMore).mockReturnValueOnce(true);
    jest.mocked(marketplaceNextCursor).mockReturnValueOnce('b');
    (getMarketplaceOffers as jest.Mock).mockImplementation(async (_mode, cursor) => ({ data: [anOffer({ id: cursor ? 61 : 60 })] }));
    const ui = render(<MarketplaceOffersRoute />);
    // Every return runs what the page last asked for; the top bar and the sheets ask too.
    const comeBack = () => act(async () => {
      const effects = jest.mocked(useFocusEffect).mock.calls.map(([effect]) => effect);
      effects.filter((effect) => String(effect).includes('visited')).at(-1)!();
    });
    await comeBack();
    const more = () => ui.findByText('common:buttons.loadMore');
    fireEvent.press(await more());
    expect(await ui.findByTestId('marketplace-offer-61')).toBeTruthy();
    await comeBack();
    expect(getMarketplaceOffers).toHaveBeenCalledTimes(2);
    markMarketplaceStale();
    await comeBack();
    expect(getMarketplaceOffers).toHaveBeenCalledTimes(3);

    // A pull down has shown the change already, so the next return keeps the place again.
    markMarketplaceStale();
    jest.mocked(marketplaceHasMore).mockReturnValueOnce(true);
    jest.mocked(marketplaceNextCursor).mockReturnValueOnce('b');
    await act(async () => { ui.UNSAFE_getByType(FlatList).props.refreshControl.props.onRefresh(); });
    fireEvent.press(await more());
    expect(await ui.findByTestId('marketplace-offer-61')).toBeTruthy();
    await comeBack();
    expect(getMarketplaceOffers).toHaveBeenCalledTimes(5);
  });

  /** The button only came back, as if nothing had been asked. */
  it('says so at the end of the list when more could not be loaded', async () => {
    jest.mocked(marketplaceHasMore).mockReturnValueOnce(true);
    jest.mocked(marketplaceNextCursor).mockReturnValueOnce('b');
    (getMarketplaceOffers as jest.Mock)
      .mockResolvedValueOnce({ data: [anOffer()] })
      .mockRejectedValueOnce(new ApiResponseError(429, 'Slow down'))
      .mockResolvedValueOnce({ data: [anOffer({ id: 61 })] });
    const ui = render(<MarketplaceOffersRoute />);
    fireEvent.press(await ui.findByText('common:buttons.loadMore'));
    expect(await ui.findByText('Slow down')).toBeTruthy();
    fireEvent.press(ui.getByTestId('marketplace-offers-more'));
    expect(await ui.findByTestId('marketplace-offer-61')).toBeTruthy();
    expect(getMarketplaceOffers).toHaveBeenLastCalledWith('sent', 'b');
    expect(ui.queryByText('Slow down')).toBeNull();
  });
});
