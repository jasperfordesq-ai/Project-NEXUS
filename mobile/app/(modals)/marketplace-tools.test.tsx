// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { AccessibilityInfo, AppState, FlatList, Linking, type AppStateStatus } from 'react-native';
import { useCameraPermissions } from 'expo-camera';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

let mockParams: Record<string, string> = {};

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return (props: object) => <View {...props} />;
});

// Stable references so panels that put `show` in a useCallback/useEffect
// dependency array don't re-run their effects on every render.
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// Auto-confirm: invoking confirm() runs the action immediately, mirroring the
// old Alert.alert destructive button-press simulation.
/*
  🔴 RECORDS the question; does not answer it. It used to run `onConfirm` itself, which
  makes every confirmation on this screen unobservable — a case would pass just as
  happily with the dialog deleted. Same shape that hid a one-tap cross-community
  transfer on member-profile. Each case answers by hand below.
*/
const mockConfirm = jest.fn<void, [{ title: string; message?: string; variant?: string; onConfirm: () => void | Promise<void> }]>();
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (...args: unknown[]) => mockConfirm(...(args as [never])),
    confirmDialog: null,
  }),
}));
const mockHasFeature = jest.fn(() => true);
let mockAuthState: {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: { id: number } | null;
} = {
  isAuthenticated: true,
  isLoading: false,
  user: { id: 9 },
};
const mockT = (key: string, opts?: Record<string, unknown>) => {
  const map: Record<string, string> = {
    'common:back': 'Back',
    'common:cancel': 'Cancel',
    'common:errors.alertTitle': 'Error',
    'tools.eyebrow': 'For sellers',
    'tools.title': 'Marketplace tools',
    'tools.subtitle': 'Manage collection times, promotions and coupons.',
    'tools.onboarding': 'Seller setup',
    'tools.payments': 'Payments',
    'tools.shipping': 'Shipping options',
    'tools.delete': 'Delete',
    'tools.signInTitle': 'Sign in to use marketplace tools',
    'tools.signInHint': 'Available after you sign in.',
    'tools.tabs.promotions': 'Promotions',
    'tools.tabs.pickups': 'Pickups',
    'tools.tabs.coupons': 'Coupons',
    'tools.pickups.title': 'Pickups',
    'tools.pickups.subtitle': 'Create click-and-collect slots, scan pickup QR codes, and review reservations.',
    'tools.pickups.start': 'Slot start',
    'tools.pickups.startPlaceholder': '2026-06-01 10:00',
    'tools.pickups.end': 'Slot end',
    'tools.pickups.endPlaceholder': '2026-06-01 12:00',
    'tools.pickups.capacityLabel': 'Capacity',
    'tools.pickups.capacityPlaceholder': '4',
    'tools.pickups.recurringWeekly': 'Repeat weekly for 12 weeks',
    'tools.pickups.createSlot': 'Create pickup slot',
    'tools.pickups.updateSlot': 'Update pickup slot',
    'tools.pickups.editingTitle': 'Editing pickup slot',
    'tools.pickups.cancelEdit': 'Cancel editing',
    'tools.pickups.edit': 'Edit',
    'tools.pickups.active': 'Active',
    'tools.pickups.inactive': 'Paused',
    'tools.pickups.pause': 'Pause',
    'tools.pickups.activate': 'Activate',
    'tools.pickups.qr': 'QR code',
    'tools.pickups.qrPlaceholder': 'Paste or scan pickup code',
    'tools.pickups.scanCamera': 'Scan with camera',
    'tools.pickups.scan': 'Mark pickup complete',
    'tools.pickups.emptySlots': 'No pickup slots yet',
    'tools.pickups.emptyReservations': 'No pickup reservations yet',
    'tools.promotions.title': 'Promotions',
    'tools.promotions.subtitle': 'Promote your listings and review active promotion metrics.',
    'tools.promotions.promote': 'Promote listing',
    'tools.promotions.empty': 'No active promotions',
    'tools.promotions.noListings': 'No active listings to promote',
    'tools.promotions.noListingsHint': 'Publish a marketplace listing before creating a promotion.',
    'tools.promotions.noProducts': 'Promotions unavailable',
    'tools.promotions.noProductsHint': 'Promotion products will appear here when this marketplace enables them.',
    'tools.promotions.free': 'Free',
    'tools.promotions.durationHours': `${String(opts?.count ?? '')} hours`,
    'tools.promotions.durationDays': `${String(opts?.count ?? '')} days`,
    'tools.promotions.productMeta': `${String(opts?.price ?? '')} - ${String(opts?.duration ?? '')}`,
    'tools.promotions.failed': 'Could not promote this listing.',
    'tools.promotions.successTitle': 'Promotion created',
    'tools.promotions.successHint': 'Your listing promotion is now active.',
    'tools.promotions.metrics': `${String(opts?.impressions ?? '')} impressions - ${String(opts?.clicks ?? '')} clicks`,
    'tools.coupons.title': 'Seller coupons',
    'tools.coupons.subtitle': 'Create and manage merchant coupons for marketplace checkout.',
    'tools.coupons.code': 'Coupon code',
    'tools.coupons.codePlaceholder': 'COMMUNITY10',
    'tools.coupons.name': 'Coupon title',
    'tools.coupons.namePlaceholder': 'June community discount',
    'tools.coupons.description': 'Description',
    'tools.coupons.descriptionPlaceholder': 'Optional customer-facing note',
    'tools.coupons.discountType': 'Discount type',
    'tools.coupons.value': 'Discount percent',
    'tools.coupons.valuePlaceholder': '10',
    'tools.coupons.valueFixed': 'Discount amount',
    'tools.coupons.valueFixedPlaceholder': '5',
    'tools.coupons.minOrder': 'Minimum order',
    'tools.coupons.minOrderPlaceholder': '25',
    'tools.coupons.maxUses': 'Max uses',
    'tools.coupons.maxUsesPlaceholder': '100',
    'tools.coupons.perMember': 'Per member',
    'tools.coupons.perMemberPlaceholder': '1',
    'tools.coupons.validFrom': 'Valid from',
    'tools.coupons.validUntil': 'Valid until',
    'tools.coupons.datePlaceholder': '2026-06-01 10:00',
    'tools.coupons.status': 'Status',
    'tools.coupons.appliesTo': 'Applies to',
    'tools.coupons.create': 'Create coupon',
    'tools.coupons.update': 'Update coupon',
    'tools.coupons.edit': 'Edit',
    'tools.coupons.editingTitle': 'Editing coupon',
    'tools.coupons.cancelEdit': 'Cancel editing',
    'tools.coupons.redemptions': 'Redemptions',
    'tools.coupons.redemptionsTitle': 'Coupon redemptions',
    'tools.coupons.noRedemptions': 'No redemptions yet',
    'tools.coupons.qrRedeemTitle': 'Redeem customer QR',
    'tools.coupons.qrRedeemHint': 'Paste the token shown on a member coupon QR to mark it redeemed.',
    'tools.coupons.qrToken': 'QR token',
    'tools.coupons.qrTokenPlaceholder': 'Paste coupon token',
    'tools.coupons.scanCamera': 'Scan with camera',
    'tools.coupons.redeemQr': 'Redeem coupon QR',
    'tools.coupons.redeemingQr': 'Redeeming QR',
    'tools.coupons.qrRedeemed': 'Coupon QR redeemed',
    'tools.coupons.qrRedeemedDetail': `Used at ${String(opts?.date ?? '')}`,
    'tools.coupons.empty': 'No seller coupons yet',
    'tools.coupons.usageCount': `${String(opts?.count ?? 0)} uses`,
    'tools.coupons.validUntilShort': `Until ${String(opts?.date ?? '')}`,
    'tools.coupons.noExpiry': 'No expiry',
    'tools.coupons.appliesLabel': `Applies: ${String(opts?.scope ?? '')}`,
    'tools.coupons.redemptionOrder': `Order ${String(opts?.order ?? '')}`,
    'tools.coupons.redemptionValue': `Discount ${String(opts?.value ?? '')} - ${String(opts?.date ?? '')}`,
    'tools.coupons.dateUnknown': 'Date unavailable',
    'publicCoupons.fixedValue': `${String(opts?.value ?? '')} off`,
    'publicCoupons.bogo': 'BOGO',
    'tools.coupons.discountTypes.percent': 'Percent',
    'tools.coupons.discountTypes.fixed': 'Fixed',
    'tools.coupons.discountTypes.bogo': 'BOGO',
    'tools.coupons.statuses.draft': 'Draft',
    'tools.coupons.statuses.active': 'Active',
    'tools.coupons.statuses.paused': 'Paused',
    'tools.coupons.statuses.expired': 'Expired',
    'tools.coupons.applies.all_listings': 'All listings',
    'tools.coupons.applies.listing_ids': 'Specific listings',
    'tools.coupons.applies.category_ids': 'Specific categories',
    'auth:login.submit': 'Sign in',
  };
  return map[key] ?? key;
};

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: mockT,
  }),
}));

jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/AppTopBar', () => {
  const { Text } = require('react-native');
  return ({ title }: { title: string }) => <Text>{title}</Text>;
});
jest.mock('@/components/ui/EmptyState', () => {
  const { Text } = require('react-native');
  return ({ title, subtitle }: { title: string; subtitle?: string }) => (
    <>
      <Text>{title}</Text>
      {subtitle ? <Text>{subtitle}</Text> : null}
    </>
  );
});
jest.mock('@/components/ui/LoadingSpinner', () => {
  const { Text } = require('react-native');
  return () => <Text>Loading</Text>;
});
jest.mock('@/components/ui/BottomSheet', () => ({
  __esModule: true,
  default: ({ visible, children }: { visible: boolean; children: React.ReactNode }) => {
    const { View } = require('react-native');
    return visible ? <View>{children}</View> : null;
  },
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => mockAuthState,
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({ tenant: { currency: 'GBP' }, hasFeature: mockHasFeature }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff',
    surface: '#f8f9fa',
    text: '#000000',
    textSecondary: '#666666',
    textMuted: '#999999',
    border: '#dddddd',
    error: '#dc2626',
    success: '#16a34a',
    warning: '#f59e0b',
  }),
}));

jest.mock('@/lib/api/marketplace', () => ({
  createMarketplacePickupSlot: jest.fn(),
  createMerchantCoupon: jest.fn(),
  deleteMarketplacePickupSlot: jest.fn(),
  deleteMerchantCoupon: jest.fn(),
  getMarketplaceCategories: jest.fn(),
  getMarketplacePickupBookings: jest.fn(),
  getMarketplacePickupSlots: jest.fn(),
  getMarketplacePromotionProducts: jest.fn(),
  getMerchantCoupons: jest.fn(),
  getMerchantCouponRedemptions: jest.fn(),
  getMyMarketplaceListings: jest.fn(),
  getMyMarketplacePromotions: jest.fn(),
  marketplaceHasMore: jest.fn(() => false),
  marketplaceNextCursor: jest.fn(() => null),
  promoteMarketplaceListing: jest.fn(),
  redeemPublicMerchantCouponQr: jest.fn(),
  scanMarketplacePickup: jest.fn(),
  updateMerchantCoupon: jest.fn(),
  updateMarketplacePickupSlot: jest.fn(),
}));

jest.mock('expo-camera', () => ({
  CameraView: ({ onBarcodeScanned }: { onBarcodeScanned?: (event: { data: string }) => void }) => {
    const { Pressable, Text } = require('react-native');
    return (
      <Pressable onPress={() => onBarcodeScanned?.({ data: 'camera-token-123' })}>
        <Text>Mock camera scanner</Text>
      </Pressable>
    );
  },
  useCameraPermissions: jest.fn(() => [{ granted: true }, jest.fn().mockResolvedValue({ granted: true })]),
}));

let mockSettings = { card_payments: true, shipping: true, promotions: true };
jest.mock('@/lib/marketplace/useMarketplaceSettings', () => ({
  useMarketplaceSettings: () => ({ settings: mockSettings, isKnown: true }),
}));

import { router } from 'expo-router';
import QrScannerSheet from '@/components/marketplace/tools/QrScannerSheet';
import { ApiResponseError } from '@/lib/api/client';
import MarketplaceToolsRoute from './marketplace-tools';
import { useAppToast } from '@/components/ui/AppToast';
import {
  createMarketplacePickupSlot,
  createMerchantCoupon,
  deleteMarketplacePickupSlot,
  deleteMerchantCoupon,
  getMarketplaceCategories,
  getMarketplacePickupBookings,
  getMarketplacePickupSlots,
  getMarketplacePromotionProducts,
  getMerchantCoupons,
  getMerchantCouponRedemptions,
  getMyMarketplaceListings,
  getMyMarketplacePromotions,
  marketplaceHasMore,
  marketplaceNextCursor,
  promoteMarketplaceListing,
  redeemPublicMerchantCouponQr,
  scanMarketplacePickup,
  updateMarketplacePickupSlot,
  updateMerchantCoupon,
} from '@/lib/api/marketplace';

const mockShowToast = useAppToast().show as jest.Mock;

const coupon = {
  id: 7,
  code: 'SAVE10',
  title: 'June seller discount',
  description: 'Ten percent for community members',
  discount_type: 'percent',
  discount_value: 10,
  min_order_cents: 2500,
  max_uses: 100,
  max_uses_per_member: 1,
  used_count: 3,
  usage_count: 3,
  valid_from: '2026-06-01T10:00:00Z',
  valid_until: '2026-06-30T22:00:00Z',
  status: 'active',
  applies_to: 'all_listings',
};

/** Chooses a day and then a time with the phone's pickers. */
function choose(ui: ReturnType<typeof render>, field: string, when: string) {
  for (const part of ['date', 'time']) {
    fireEvent.press(ui.getByTestId(`${field}-${part}`));
    act(() => { ui.getByTestId(`${field}-picker`).props.onChange({ type: 'set' }, new Date(`${when}:00Z`)); });
  }
}

describe('MarketplaceToolsRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
    jest.mocked(useCameraPermissions).mockReturnValue([{ granted: true }, jest.fn(), jest.fn()] as never);
    mockParams = {};
    mockHasFeature.mockReturnValue(true);
    mockAuthState = {
      isAuthenticated: true,
      isLoading: false,
      user: { id: 9 },
    };
    mockSettings = { card_payments: true, shipping: true, promotions: true };
    jest.mocked(getMarketplacePickupSlots).mockResolvedValue({ data: [] } as never);
    jest.mocked(getMarketplacePickupBookings).mockResolvedValue({ data: [] } as never);
    jest.mocked(createMarketplacePickupSlot).mockResolvedValue({ data: { id: 32 } } as never);
    jest.mocked(updateMarketplacePickupSlot).mockResolvedValue({ data: { id: 32 } } as never);
    jest.mocked(getMarketplaceCategories).mockResolvedValue({ data: [{ id: 5, name: 'Books' }, { id: 6, name: 'Garden' }] } as never);
    jest.mocked(createMerchantCoupon).mockResolvedValue({ data: coupon } as never);
    jest.mocked(updateMerchantCoupon).mockResolvedValue({ data: coupon } as never);
    jest.mocked(getMarketplacePromotionProducts).mockResolvedValue({ data: [] } as never);
    jest.mocked(getMyMarketplaceListings).mockResolvedValue({ data: [], meta: { cursor: null, has_more: false } } as never);
    jest.mocked(getMyMarketplacePromotions).mockResolvedValue({ data: [] } as never);
    jest.mocked(promoteMarketplaceListing).mockResolvedValue({ data: { id: 99 } } as never);
    jest.mocked(getMerchantCoupons).mockResolvedValue({ data: { items: [coupon] } } as never);
    jest.mocked(getMerchantCouponRedemptions).mockResolvedValue({
      data: {
        items: [
          {
            id: 31,
            coupon_id: 7,
            user_id: 42,
            order_id: 44,
            discount_applied_cents: 500,
            redeemed_at: '2026-06-05T12:30:00Z',
            redemption_method: 'qr_scan',
          },
        ],
      },
    } as never);
    jest.mocked(redeemPublicMerchantCouponQr).mockResolvedValue({
      data: {
        redemption_id: 91,
        coupon_id: 7,
        redeemed_at: '2026-06-05T13:00:00Z',
        coupon: { ...coupon, discount_type: 'fixed', discount_value: 500, applies_to: 'listing_ids', applies_to_ids: [42] },
      },
    } as never);
  });

  it('opens a seller coupon in edit mode from route params', async () => {
    mockParams = { tab: 'coupons', couponId: '7', couponMode: 'edit' };

    const { findByText } = render(<MarketplaceToolsRoute />);

    expect(await findByText('Editing coupon')).toBeTruthy();
    expect(await findByText('Update coupon')).toBeTruthy();
  });

  it('shows the sign-in state without calling protected seller tool APIs when unauthenticated', () => {
    mockAuthState = { isAuthenticated: false, isLoading: false, user: null };

    const { getByText } = render(<MarketplaceToolsRoute />);

    expect(getByText('Sign in to use marketplace tools')).toBeTruthy();
    expect(getMarketplacePickupBookings).not.toHaveBeenCalled();
    expect(getMarketplacePickupSlots).not.toHaveBeenCalled();
    expect(getMerchantCoupons).not.toHaveBeenCalled();
  });

  /** Finding 52: the same two lists were here and on the Collections page. */
  it('is for selling only: collections and saved searches have their own page', () => {
    const { getAllByRole } = render(<MarketplaceToolsRoute />);
    expect(getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(['Pickups', 'Promotions', 'Coupons']);
  });

  /** Findings 133, 134 and 149. */
  it('offers no payments, shipping or promotions where the community has them off', () => {
    mockParams = { tab: 'promotions' };
    mockSettings = { card_payments: false, shipping: false, promotions: false };
    const ui = render(<MarketplaceToolsRoute />);

    expect(ui.getByText('Seller setup')).toBeTruthy();
    for (const label of ['Payments', 'Shipping options', 'Promotions']) expect(ui.queryByText(label)).toBeNull();
    expect(getMarketplacePromotionProducts).not.toHaveBeenCalled();
  });

  it('opens payments and shipping where they are on', () => {
    const ui = render(<MarketplaceToolsRoute />);
    fireEvent.press(ui.getByText('Payments'));
    fireEvent.press(ui.getByText('Shipping options'));
    expect(jest.mocked(router.push).mock.calls.map(([href]) => href)).toEqual([
      '/(modals)/marketplace-stripe-onboarding', '/(modals)/marketplace-shipping-options',
    ]);
  });

  it('shows a clear promotions empty state when there are no active listings', async () => {
    mockParams = { tab: 'promotions' };
    jest.mocked(getMarketplacePromotionProducts).mockResolvedValue({
      data: [{ type: 'bump', label: 'Bump', description: 'Move up search results', price: 5, currency: 'EUR', duration_hours: 24 }],
    } as never);

    const { findByText } = render(<MarketplaceToolsRoute />);

    expect(await findByText('No active listings to promote')).toBeTruthy();
    expect(await findByText('Publish a marketplace listing before creating a promotion.')).toBeTruthy();
  });

  it('creates promotions for the selected active listing and product', async () => {
    mockParams = { tab: 'promotions' };
    jest.mocked(getMyMarketplaceListings).mockResolvedValue({
      data: [{ id: 42, title: 'Promotable lamp', price: 12, price_currency: 'EUR', price_type: 'fixed', image: null }],
      meta: { cursor: null, has_more: false },
    } as never);
    jest.mocked(getMarketplacePromotionProducts).mockResolvedValue({
      data: [{ type: 'featured', label: 'Featured', description: 'Highlight this listing', price: 10, currency: 'EUR', duration_hours: 168 }],
    } as never);

    const { findByText, getByText } = render(<MarketplaceToolsRoute />);

    expect(await findByText('Promotable lamp')).toBeTruthy();
    expect(await findByText('Featured')).toBeTruthy();
    fireEvent.press(getByText('Promote listing'));

    await waitFor(() => {
      expect(promoteMarketplaceListing).toHaveBeenCalledWith(42, 'featured');
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Promotion created',
        description: 'Your listing promotion is now active.',
        variant: 'success',
      }));
      expect(getMyMarketplacePromotions).toHaveBeenCalledTimes(2);
    });
  });

  it('does not force decimals for zero-decimal promotion currencies', async () => {
    mockParams = { tab: 'promotions' };
    jest.mocked(getMyMarketplaceListings).mockResolvedValue({
      data: [{ id: 42, title: 'Promotable lamp', price: 2500, price_currency: 'JPY', price_type: 'fixed', image: null }],
      meta: { cursor: null, has_more: false },
    } as never);
    jest.mocked(getMarketplacePromotionProducts).mockResolvedValue({
      data: [{ type: 'featured', label: 'Featured', description: 'Highlight this listing', price: 500, currency: 'JPY', duration_hours: 168 }],
    } as never);

    const { findByText, queryByText } = render(<MarketplaceToolsRoute />);

    expect(await findByText(/JPY\s*500/)).toBeTruthy();
    expect(queryByText(/500\.00/)).toBeNull();
  });

  it('creates pickup slots with selected capacity and recurrence', async () => {
    mockParams = { tab: 'pickups' };

    const ui = render(<MarketplaceToolsRoute />);
    const { getByPlaceholderText, getByText } = ui;
    fireEvent.press(ui.getByTestId('pickup-slot-add'));
    choose(ui, 'pickup-slot-start', '2026-06-01T10:00');
    choose(ui, 'pickup-slot-end', '2026-06-01T12:00');
    fireEvent.changeText(getByPlaceholderText('4'), '8');
    fireEvent.press(getByText('Repeat weekly for 12 weeks'));
    fireEvent.press(getByText('Create pickup slot'));

    // The weeks that follow are made by the server, so the list is read again.
    await waitFor(() => expect(getMarketplacePickupSlots).toHaveBeenCalledTimes(2));
    expect(mockShowToast).toHaveBeenCalledWith({ title: 'tools.pickups.savedWeekly', variant: 'success' });
    await waitFor(() => {
      // Typed locally, sent as an instant: a bare "2026-06-01 10:00" is read in the
      // SERVER's time zone, which is how a slot ends up an hour out.
      expect(createMarketplacePickupSlot).toHaveBeenCalledWith({
        slot_start: new Date('2026-06-01T10:00').toISOString(),
        slot_end: new Date('2026-06-01T12:00').toISOString(),
        capacity: 8,
        is_recurring: true,
        recurring_pattern: 'weekly',
        is_active: true,
      });
    });
  });

  it('keeps the list on show until the seller asks to add a time, and puts the form away again', async () => {
    const ui = render(<MarketplaceToolsRoute />);
    expect(ui.queryByTestId('pickup-slot-start-date')).toBeNull();
    fireEvent.press(ui.getByTestId('pickup-slot-add'));
    expect(ui.getByTestId('pickup-slot-start-date')).toBeTruthy();
    fireEvent.press(ui.getByTestId('pickup-slot-cancel'));
    expect(ui.queryByTestId('pickup-slot-start-date')).toBeNull();
  });

  it('refuses a collection time that ends before it starts', async () => {
    const ui = render(<MarketplaceToolsRoute />);
    fireEvent.press(ui.getByTestId('pickup-slot-add'));
    choose(ui, 'pickup-slot-start', '2026-06-01T12:00');
    choose(ui, 'pickup-slot-end', '2026-06-01T10:00');
    fireEvent.press(ui.getByText('Create pickup slot'));

    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'warning' })));
    expect(createMarketplacePickupSlot).not.toHaveBeenCalled();
  });

  it('makes a time an hour long when only the start is chosen, and from the quick buttons', async () => {
    const ui = render(<MarketplaceToolsRoute />);
    const hourLong = () => {
      const [payload] = jest.mocked(createMarketplacePickupSlot).mock.lastCall as [{ slot_start: string; slot_end: string }];
      return new Date(payload.slot_end).getTime() - new Date(payload.slot_start).getTime();
    };
    fireEvent.press(ui.getByTestId('pickup-slot-add'));
    choose(ui, 'pickup-slot-start', '2026-06-01T10:00');
    fireEvent.press(ui.getByText('Create pickup slot'));
    await waitFor(() => expect(createMarketplacePickupSlot).toHaveBeenCalledTimes(1));
    expect(hourLong()).toBe(3_600_000);

    fireEvent.press(await ui.findByTestId('pickup-slot-add'));
    fireEvent.press(ui.getByTestId('pickup-slot-quick-tomorrow'));
    fireEvent.press(ui.getByText('Create pickup slot'));
    await waitFor(() => expect(createMarketplacePickupSlot).toHaveBeenCalledTimes(2));
    expect(hourLong()).toBe(3_600_000);
  });

  it('updates and pauses existing pickup slots from seller tools', async () => {
    mockParams = { tab: 'pickups' };
    jest.mocked(getMarketplacePickupSlots).mockResolvedValue({
      data: [
        {
          id: 32,
          slot_start: '2026-06-01T10:00:00Z',
          slot_end: '2026-06-01T12:00:00Z',
          capacity: 4,
          booked_count: 1,
          is_recurring: false,
          recurring_pattern: null,
          is_active: true,
        },
      ],
    } as never);

    const { findByText, getByPlaceholderText, getByText } = render(<MarketplaceToolsRoute />);

    fireEvent.press(await findByText('Edit'));
    expect(getByText('Editing pickup slot')).toBeTruthy();

    fireEvent.changeText(getByPlaceholderText('4'), '6');
    fireEvent.press(getByText('Update pickup slot'));

    await waitFor(() => {
      // The instant is preserved exactly through the local editor field and back — see
      // the comment on the payload: a bare local string is read in the SERVER's zone.
      expect(updateMarketplacePickupSlot).toHaveBeenCalledWith(32, {
        slot_start: '2026-06-01T10:00:00.000Z',
        slot_end: '2026-06-01T12:00:00.000Z',
        capacity: 6,
        is_recurring: false,
        recurring_pattern: null,
        is_active: true,
      });
    });

    // One request at a time: the list is on show again once this one has ended.
    await waitFor(() => expect(getMarketplacePickupSlots).toHaveBeenCalledTimes(2));
    fireEvent.press(getByText('Pause'));

    await waitFor(() => {
      expect(updateMarketplacePickupSlot).toHaveBeenCalledWith(32, { is_active: false });
    });
  });

  it('opens a seller coupon redemptions sheet from route params', async () => {
    mockParams = { tab: 'coupons', couponId: '7', couponMode: 'redemptions' };

    const { findByText, queryByText } = render(<MarketplaceToolsRoute />);

    expect(await findByText('Coupon redemptions')).toBeTruthy();
    await waitFor(() => {
      expect(getMerchantCouponRedemptions).toHaveBeenCalledWith(7);
    });
    expect(await findByText('Order 44')).toBeTruthy();
    // Finding 145: a member number and "qr_scan" mean nothing to a seller.
    expect(await findByText('tools.coupons.methods.inShop')).toBeTruthy();
    expect(queryByText(/42/)).toBeNull();
  });

  it('redeems a customer coupon QR token from seller tools', async () => {
    mockParams = { tab: 'coupons' };

    const { getByPlaceholderText, getByText, findByText } = render(<MarketplaceToolsRoute />);

    fireEvent.changeText(getByPlaceholderText('Paste coupon token'), 'qr-token-123');
    fireEvent.press(getByText('Redeem coupon QR'));

    await waitFor(() => {
      expect(redeemPublicMerchantCouponQr).toHaveBeenCalledWith('qr-token-123');
    });
    expect(await findByText('Coupon QR redeemed')).toBeTruthy();
    // Finding 112: the till has to know what to take off, and what for.
    expect(await findByText(/June seller discount: .*5\.00 off[\s\S]*publicCoupons\.minOrder[\s\S]*publicCoupons\.appliesTo\.listing_ids/)).toBeTruthy();
    expect(getMerchantCoupons).toHaveBeenCalledTimes(2);
  });

  it('opens settings instead of re-requesting permanently denied camera access', async () => {
    const request = jest.fn().mockResolvedValue({ granted: false, canAskAgain: false });
    jest.mocked(useCameraPermissions).mockReturnValue([{ granted: false, canAskAgain: false }, request, jest.fn()] as never);
    const settings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    try {
      const screen = render(<QrScannerSheet visible title="Scan" onClose={jest.fn()} onScanned={jest.fn()} />);
      expect(request).not.toHaveBeenCalled();
      fireEvent.press(screen.getByText('notifications:permissionCard.openSettings'));
      await waitFor(() => expect(settings).toHaveBeenCalledTimes(1));
    } finally { settings.mockRestore(); }
  });

  it('refreshes camera permission on return from settings and removes the listener on close', async () => {
    const getPermission = jest.fn().mockResolvedValue({ granted: true });
    jest.mocked(useCameraPermissions).mockReturnValue([{ granted: false, canAskAgain: false }, jest.fn(), getPermission] as never);
    let onChange: ((state: AppStateStatus) => void) | undefined;
    const remove = jest.fn();
    const listener = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => {
      onChange = callback;
      return { remove };
    });
    try {
      const screen = render(<QrScannerSheet visible title="Scan" onClose={jest.fn()} onScanned={jest.fn()} />);
      await act(async () => onChange?.('active'));
      expect(getPermission).toHaveBeenCalledTimes(1);
      jest.mocked(useCameraPermissions).mockReturnValue([{ granted: true }, jest.fn(), getPermission] as never);
      screen.rerender(<QrScannerSheet visible title="Scan" onClose={jest.fn()} onScanned={jest.fn()} />);
      expect(screen.getByText('Mock camera scanner')).toBeTruthy();
      screen.rerender(<QrScannerSheet visible={false} title="Scan" onClose={jest.fn()} onScanned={jest.fn()} />);
      expect(remove).toHaveBeenCalled();
    } finally { listener.mockRestore(); }
  });

  it('handles a failed permission request and allows an explicit retry', async () => {
    const request = jest.fn().mockRejectedValueOnce(new Error('camera unavailable')).mockResolvedValue({ granted: false });
    jest.mocked(useCameraPermissions).mockReturnValue([{ granted: false, canAskAgain: true }, request, jest.fn()] as never);
    const screen = render(<QrScannerSheet visible title="Scan" onClose={jest.fn()} onScanned={jest.fn()} />);
    await waitFor(() => expect(useAppToast().show).toHaveBeenCalledWith({ title: 'common:errors.generic', variant: 'warning' }));
    fireEvent.press(screen.getByText('tools.scanner.permissionAction'));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(2));
  });

  it('handles settings failure without requesting a permanently refused permission', async () => {
    const request = jest.fn();
    jest.mocked(useCameraPermissions).mockReturnValue([{ granted: false, canAskAgain: false }, request, jest.fn()] as never);
    const settings = jest.spyOn(Linking, 'openSettings').mockRejectedValue(new Error('unavailable'));
    try {
      const screen = render(<QrScannerSheet visible title="Scan" onClose={jest.fn()} onScanned={jest.fn()} />);
      fireEvent.press(screen.getByText('notifications:permissionCard.openSettings'));
      await waitFor(() => expect(useAppToast().show).toHaveBeenCalledWith({ title: 'common:errors.generic', variant: 'warning' }));
      expect(request).not.toHaveBeenCalled();
    } finally { settings.mockRestore(); }
  });

  it('accepts only one camera event per scanner opening', () => {
    const onScanned = jest.fn();
    const screen = render(<QrScannerSheet visible title="Scan" onClose={jest.fn()} onScanned={onScanned} />);
    let camera = screen.getByText('Mock camera scanner');
    while (!camera.props.onPress) camera = camera.parent!;
    act(() => {
      camera.props.onPress();
      camera.props.onPress();
    });
    expect(onScanned).toHaveBeenCalledTimes(1);
    screen.rerender(<QrScannerSheet visible={false} title="Scan" onClose={jest.fn()} onScanned={onScanned} />);
    screen.rerender(<QrScannerSheet visible title="Scan" onClose={jest.fn()} onScanned={onScanned} />);
    fireEvent.press(screen.getByText('Mock camera scanner'));
    expect(onScanned).toHaveBeenCalledTimes(2);
  });

  it('reads QR tokens from the device camera scanner sheet', async () => {
    const onScanned = jest.fn();

    const { getByText } = render(
      <QrScannerSheet
        visible
        title="Scan with camera"
        onClose={jest.fn()}
        onScanned={onScanned}
      />,
    );

    fireEvent.press(getByText('Mock camera scanner'));

    expect(onScanned).toHaveBeenCalledWith('camera-token-123');
  });

  const slot = { id: 32, slot_start: '2026-06-01T10:00:00Z', slot_end: '2026-06-01T12:00:00Z', capacity: 4, booked_count: 0, is_active: true };

  /** The server keeps a time that somebody has booked, so the button must not promise otherwise (144). */
  it('asks before deleting a free collection time, and will not offer a booked one', async () => {
    jest.mocked(getMarketplacePickupSlots).mockResolvedValue({ data: [slot, { ...slot, id: 33, booked_count: 1 }] } as never);
    const ui = render(<MarketplaceToolsRoute />);

    expect(await ui.findByText('tools.pickups.deleteBooked')).toBeTruthy();
    const [free, booked] = ui.getAllByLabelText(/^common:buttons\.delete: /);
    expect(booked.props.accessibilityState?.disabled).toBe(true);
    fireEvent.press(free);
    expect(deleteMarketplacePickupSlot).not.toHaveBeenCalled();
    // The question names the time that would go.
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger', message: expect.stringMatching(/\d.*\ntools\.pickups\.deleteMessage$/s) }));
    await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(deleteMarketplacePickupSlot).toHaveBeenCalledWith(32);
  });

  it('makes one collection time, and marks one pickup, however often the button is pressed', async () => {
    let finish!: (value: unknown) => void;
    const held = () => new Promise((resolve) => { finish = resolve; }) as never;
    jest.mocked(createMarketplacePickupSlot).mockImplementation(held);
    jest.mocked(scanMarketplacePickup).mockImplementation(held);
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(ui.getByTestId('pickup-slot-add'));
    fireEvent.press(ui.getByTestId('pickup-slot-quick-tomorrow'));
    const save = ui.getByText('Create pickup slot');
    fireEvent.press(save);
    fireEvent.press(save);
    await act(async () => { finish({ data: { id: 32 } }); });
    expect(createMarketplacePickupSlot).toHaveBeenCalledTimes(1);

    fireEvent.changeText(ui.getByPlaceholderText('Paste or scan pickup code'), 'ABC');
    const mark = ui.getByText('Mark pickup complete');
    fireEvent.press(mark);
    fireEvent.press(mark);
    await act(async () => { finish({ data: null }); });
    expect(scanMarketplacePickup).toHaveBeenCalledTimes(1);
    expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
  });

  it('takes a customer code while a time is being saved, and keeps that form until the answer', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(getMarketplacePickupSlots).mockResolvedValue({ data: [slot] } as never);
    jest.mocked(updateMarketplacePickupSlot).mockImplementation(() => new Promise((resolve) => { finish = resolve; }) as never);
    jest.mocked(scanMarketplacePickup).mockResolvedValue({ data: null } as never);
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(await ui.findByLabelText(/^Edit: /));
    fireEvent.press(ui.getByText('Update pickup slot'));
    fireEvent.press(ui.getByTestId('pickup-slot-cancel'));
    expect(ui.getByText('Editing pickup slot')).toBeTruthy();
    expect(ui.getByLabelText(/^Edit: /).props.accessibilityState?.disabled).toBe(true);
    expect(ui.getByLabelText(/^common:buttons\.delete: /).props.accessibilityState?.disabled).toBe(true);
    fireEvent.changeText(ui.getByPlaceholderText('Paste or scan pickup code'), 'ABC');
    fireEvent.press(ui.getByText('Mark pickup complete'));
    await waitFor(() => expect(scanMarketplacePickup).toHaveBeenCalledWith('ABC'));
    await act(async () => { finish({ data: { id: 32 } }); });
    expect(ui.queryByText('Editing pickup slot')).toBeNull();
  });

  it('closes the form of a coupon that was deleted', async () => {
    mockParams = { tab: 'coupons', couponId: '7', couponMode: 'edit' };
    const ui = render(<MarketplaceToolsRoute />);
    expect(await ui.findByText('Editing coupon')).toBeTruthy();
    fireEvent.press(ui.getByLabelText('common:buttons.delete: June seller discount'));
    await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(deleteMerchantCoupon).toHaveBeenCalledWith(7);
    expect(ui.queryByText('Editing coupon')).toBeNull();
  });

  it('never shows the uses of one coupon under the name of another', async () => {
    mockParams = { tab: 'coupons' };
    jest.mocked(getMerchantCoupons).mockResolvedValue({ data: { items: [coupon, { ...coupon, id: 8, title: 'Second' }] } } as never);
    let finishFirst!: (value: unknown) => void;
    const use = (order: number) => ({ data: { items: [{ id: order, coupon_id: 7, user_id: 1, order_id: order, discount_applied_cents: 1, redeemed_at: null, redemption_method: 'online' }] } });
    jest.mocked(getMerchantCouponRedemptions)
      .mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }) as never)
      .mockResolvedValueOnce(use(88) as never);
    const ui = render(<MarketplaceToolsRoute />);
    fireEvent.press(await ui.findByLabelText('Redemptions: June seller discount'));
    fireEvent.press(ui.getByLabelText('Redemptions: Second'));
    expect(await ui.findByText('Order 88')).toBeTruthy();
    await act(async () => { finishFirst(use(77)); });
    expect(ui.queryByText('Order 77')).toBeNull();
    expect(ui.getByText('Order 88')).toBeTruthy();
  });

  it('names the row in its buttons, brings the form into view, and asks before it replaces what was typed', async () => {
    const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
    jest.mocked(getMarketplacePickupSlots).mockResolvedValue({ data: [slot, { ...slot, id: 33, slot_start: '2026-06-02T10:00:00Z', slot_end: '2026-06-02T12:00:00Z' }] } as never);
    try {
      const ui = render(<MarketplaceToolsRoute />);
      const [first, second] = await ui.findAllByLabelText(/^Edit: /);
      expect(first.props.accessibilityLabel).not.toBe(second.props.accessibilityLabel);
      expect(ui.getAllByLabelText(/^Pause: /)).toHaveLength(2);

      fireEvent.press(first);
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(expect.stringMatching(/^Editing pickup slot: /));
      fireEvent.changeText(ui.getByPlaceholderText('4'), '9');
      fireEvent.press(second);
      expect(ui.getByPlaceholderText('4').props.value).toBe('9');
      act(() => { void mockConfirm.mock.calls[0][0].onConfirm(); });
      expect(ui.getByPlaceholderText('4').props.value).toBe('4');
      expect(scroll).toHaveBeenCalledTimes(2);
    } finally { scroll.mockRestore(); announce.mockRestore(); }
  });

  it('shows every item to promote as a choice, and fetches the rest', async () => {
    mockParams = { tab: 'promotions' };
    jest.mocked(marketplaceHasMore).mockReturnValueOnce(true);
    jest.mocked(marketplaceNextCursor).mockReturnValueOnce('c2');
    jest.mocked(getMyMarketplaceListings)
      .mockResolvedValueOnce({ data: [{ id: 42, title: 'Lamp' }, { id: 43, title: 'Chair' }] } as never)
      .mockResolvedValueOnce({ data: [{ id: 44, title: 'Table' }] } as never);
    jest.mocked(getMarketplacePromotionProducts).mockResolvedValue({ data: [
      { type: 'bump', label: 'Bump', description: 'Up', price: 5, currency: 'EUR', duration_hours: 24 },
      { type: 'featured', label: 'Featured', description: 'Seen', price: 10, currency: 'EUR', duration_hours: 168 },
    ] } as never);
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(await ui.findByText('common:buttons.loadMore'));
    fireEvent.press(await ui.findByText('Table'));
    await waitFor(() => expect(ui.getAllByRole('radio')).toHaveLength(2));
    fireEvent.press(ui.getByText('Featured'));
    expect(ui.getAllByRole('radio').map((row) => row.props.accessibilityState?.checked)).toEqual([false, true]);
    const promote = ui.getByText('Promote listing');
    act(() => { fireEvent.press(promote); fireEvent.press(promote); });
    await waitFor(() => expect(promoteMarketplaceListing).toHaveBeenCalledWith(44, 'featured'));
    expect(promoteMarketplaceListing).toHaveBeenCalledTimes(1);
  });

  /** The server takes off 100 percent at most, whatever the coupon says. */
  it('refuses a coupon of more than 100 percent, but not one of more than 100 in money', async () => {
    mockParams = { tab: 'coupons' };
    const ui = render(<MarketplaceToolsRoute />);
    expect(await ui.findByLabelText('Edit: June seller discount')).toBeTruthy();

    fireEvent.press(ui.getByTestId('coupon-add'));
    fireEvent.changeText(ui.getByPlaceholderText('June community discount'), 'Typo');
    fireEvent.changeText(ui.getByPlaceholderText('10'), '150');
    fireEvent.press(ui.getByText('Create coupon'));
    expect(createMerchantCoupon).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'tools.coupons.percentTooHigh' }));

    fireEvent.press(ui.getByText('Fixed'));
    fireEvent.changeText(ui.getByPlaceholderText('5'), '150');
    const save = ui.getByText('Create coupon');
    fireEvent.press(save);
    fireEvent.press(save);
    await waitFor(() => expect(createMerchantCoupon).toHaveBeenCalledTimes(1));
  });

  /** Finding 125: this list showed what the seller was collecting, not who was coming. */
  it('shows who has booked, for what and when', async () => {
    jest.mocked(getMarketplacePickupBookings).mockResolvedValue({
      data: [{ id: 1, order_id: 44, order_number: 'MKT-44', listing_title: 'Lamp', status: 'reserved', buyer: { id: 3, name: 'Aoife', avatar_url: null }, slot: { slot_start: slot.slot_start } }],
    } as never);
    const ui = render(<MarketplaceToolsRoute />);

    expect(await ui.findByText('Lamp')).toBeTruthy();
    expect(ui.getByText(/^Aoife · .* · pickup\.status\.reserved$/)).toBeTruthy();
  });

  it('keeps a typed pickup code when the server refuses it', async () => {
    jest.mocked(scanMarketplacePickup).mockRejectedValue(new ApiResponseError(422, 'Not your order'));
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.changeText(ui.getByPlaceholderText('Paste or scan pickup code'), 'ABC');
    fireEvent.press(ui.getByText('Mark pickup complete'));
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Not your order' })));
    expect(ui.getByPlaceholderText('Paste or scan pickup code').props.value).toBe('ABC');
  });

  /** Finding 147: "TypeError: Network request failed" is not an answer. */
  it('gives a failure in plain words, not the words of the program', async () => {
    jest.mocked(createMarketplacePickupSlot).mockRejectedValue(new TypeError('Network request failed'));
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(ui.getByTestId('pickup-slot-add'));
    fireEvent.press(ui.getByTestId('pickup-slot-quick-tomorrow'));
    fireEvent.press(ui.getByText('Create pickup slot'));
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'tools.pickups.slotFailed' })));
  });

  it('offers to try again when a list could not be loaded', async () => {
    jest.mocked(getMarketplacePickupSlots).mockRejectedValue(new ApiResponseError(429, 'Slow down'));
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(await ui.findByText('common:buttons.retry'));
    await waitFor(() => expect(getMarketplacePickupSlots).toHaveBeenCalledTimes(2));
    expect(ui.queryByText('No pickup slots yet')).toBeNull();
  });

  /** Finding 109: the typed time was sent bare, read as UTC, and moved again at every edit. */
  it('keeps the dates of a coupon through opening and saving', async () => {
    mockParams = { tab: 'coupons', couponId: '7', couponMode: 'edit' };
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(await ui.findByText('Update coupon'));
    await waitFor(() => expect(updateMerchantCoupon).toHaveBeenCalledWith(7, expect.objectContaining({
      valid_from: '2026-06-01T10:00:00.000Z', valid_until: '2026-06-30T22:00:00.000Z', min_order_cents: 2500, discount_value: 10,
    })));
  });

  it('lets the seller take a date off a coupon again', async () => {
    mockParams = { tab: 'coupons', couponId: '7', couponMode: 'edit' };
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(await ui.findByTestId('coupon-valid-until-clear'));
    fireEvent.press(ui.getByText('Update coupon'));
    await waitFor(() => expect(updateMerchantCoupon).toHaveBeenCalledWith(7, expect.objectContaining({
      valid_from: '2026-06-01T10:00:00.000Z', valid_until: null,
    })));
  });

  /** Findings 110 and 145. */
  it('takes money as money, and lets the seller choose the items', async () => {
    mockParams = { tab: 'coupons' };
    jest.mocked(getMyMarketplaceListings).mockResolvedValue({ data: [{ id: 42, title: 'Lamp' }, { id: 43, title: 'Chair' }] } as never);
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(ui.getByTestId('coupon-add'));
    fireEvent.changeText(ui.getByPlaceholderText('June community discount'), 'Lamps');
    fireEvent.press(ui.getByText('Fixed'));
    fireEvent.changeText(ui.getByPlaceholderText('5'), '2,50');
    fireEvent.changeText(ui.getByPlaceholderText('25'), '20');
    fireEvent.press(ui.getByText('Specific listings'));
    fireEvent.press(ui.getByText('Create coupon'));
    expect(createMerchantCoupon).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'tools.coupons.chooseItems' }));

    fireEvent.press(await ui.findByText('Lamp'));
    fireEvent.press(ui.getByText('Create coupon'));
    await waitFor(() => expect(createMerchantCoupon).toHaveBeenCalledWith(expect.objectContaining({
      discount_value: 250, min_order_cents: 2000, applies_to: 'listing_ids', applies_to_ids: [42],
    })));
  });

  it('lets the seller choose categories, and forgets items when the choice changes', async () => {
    mockParams = { tab: 'coupons' };
    jest.mocked(getMyMarketplaceListings).mockResolvedValue({ data: [{ id: 42, title: 'Lamp' }] } as never);
    const ui = render(<MarketplaceToolsRoute />);

    fireEvent.press(ui.getByTestId('coupon-add'));
    fireEvent.changeText(ui.getByPlaceholderText('June community discount'), 'Books');
    fireEvent.press(ui.getByText('Specific listings'));
    fireEvent.press(await ui.findByText('Lamp'));
    fireEvent.press(ui.getByText('Specific categories'));
    fireEvent.press(await ui.findByText('Books'));
    fireEvent.press(ui.getByText('Create coupon'));
    await waitFor(() => expect(createMerchantCoupon).toHaveBeenCalledWith(expect.objectContaining({
      applies_to: 'category_ids', applies_to_ids: [5],
    })));
  });
});
