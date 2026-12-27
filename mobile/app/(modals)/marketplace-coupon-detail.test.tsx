// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { fireEvent, render, waitFor } from '@testing-library/react-native';
import * as Clipboard from 'expo-clipboard';
import { ScrollView } from 'react-native';

const mockPush = jest.fn();
const mockShow = jest.fn();

jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => ({ id: '8' }),
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: Record<string, unknown>) => (opts?.name ? `${key} ${String(opts.name)}` : key) }),
}));
jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShow }) }));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({ tenant: { currency: 'GBP' }, hasFeature: () => true }),
}));
jest.mock('@/lib/api/marketplace', () => ({
  generatePublicMerchantCouponQr: jest.fn(),
  getMarketplaceSeller: jest.fn(),
  getPublicMerchantCoupon: jest.fn(),
}));

import MarketplaceCouponDetailRoute from './marketplace-coupon-detail';
import { getMarketplaceSeller, getPublicMerchantCoupon } from '@/lib/api/marketplace';
import { ApiResponseError } from '@/lib/api/client';

const coupon = {
  id: 8,
  seller_id: 31,
  code: 'TOOLS10',
  title: 'Ten off tools',
  discount_type: 'percent',
  discount_value: 10,
  status: 'active',
  applies_to: 'all_listings',
};

describe('MarketplaceCouponDetailRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(getPublicMerchantCoupon).mockResolvedValue({ data: coupon } as never);
    jest.mocked(getMarketplaceSeller).mockResolvedValue({ data: { id: 31, display_name: 'The Tool Shed' } } as never);
  });

  /** Finding 113: a coupon works in one shop only and never said which. */
  it('says whose shop it is for and opens it', async () => {
    const ui = render(<MarketplaceCouponDetailRoute />);

    fireEvent.press(await ui.findByText('publicCoupons.shop The Tool Shed'));
    expect(getMarketplaceSeller).toHaveBeenCalledWith(31);
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-seller', params: { id: '31' } });
  });

  it('copies the code and opens the shop for use online', async () => {
    const ui = render(<MarketplaceCouponDetailRoute />);

    fireEvent.press(await ui.findByText('publicCoupons.useOnline'));
    await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-seller', params: { id: '31' } }));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith('TOOLS10');
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ title: 'publicCoupons.copied', variant: 'success' }));
  });

  /** Finding 112. */
  it('offers "Redeem in store" only for a coupon that can be used', async () => {
    jest.mocked(getPublicMerchantCoupon).mockResolvedValue({ data: { ...coupon, status: 'expired' } } as never);
    const ui = render(<MarketplaceCouponDetailRoute />);

    await ui.findByText('Ten off tools');
    expect(ui.queryByText('publicCoupons.redeemInStore')).toBeNull();
  });

  /** Finding 141: the buttons could fall off the bottom with no way to reach them. */
  it('scrolls and can be pulled to refresh', async () => {
    const ui = render(<MarketplaceCouponDetailRoute />);
    await ui.findByText('Ten off tools');

    const scroll = ui.UNSAFE_getByType(ScrollView);
    scroll.props.refreshControl.props.onRefresh();
    await waitFor(() => expect(getPublicMerchantCoupon).toHaveBeenCalledTimes(2));
  });

  it('offers to try again when it could not be loaded, and does not call it missing', async () => {
    jest.mocked(getPublicMerchantCoupon).mockRejectedValue(new ApiResponseError(429, 'Slow down'));
    const ui = render(<MarketplaceCouponDetailRoute />);

    expect(await ui.findByTestId('marketplace-coupon-error')).toBeTruthy();
    expect(ui.queryByText('publicCoupons.notFound')).toBeNull();
  });

  /** Finding M19: it needs two of an item, and checkout in the app always buys one. */
  it('does not send anybody to checkout with a two-for-one coupon', async () => {
    jest.mocked(getPublicMerchantCoupon).mockResolvedValue({ data: { ...coupon, discount_type: 'bogo', discount_value: 0 } } as never);
    const ui = render(<MarketplaceCouponDetailRoute />);

    expect(await ui.findByText('publicCoupons.bogoInPerson')).toBeTruthy();
    expect(ui.queryByText('publicCoupons.useOnline')).toBeNull();
    expect(ui.getByText('publicCoupons.redeemInStore')).toBeTruthy();
  });
});
