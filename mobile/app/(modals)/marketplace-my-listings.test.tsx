// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

let mockAuthState: {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: { id: number; name: string } | null;
} = {
  isAuthenticated: true,
  isLoading: false,
  user: { id: 7, name: 'Seller' },
};

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn() },
  useLocalSearchParams: jest.fn(() => ({})),
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('react-i18next', () => {
  const words = { marketplace: require('../../locales/en/marketplace.json'), common: require('../../locales/en/common.json'), auth: require('../../locales/en/auth.json') } as Record<string, unknown>;
  const t = (key: string, options: Record<string, unknown> = {}) => {
    const [namespace, path] = key.includes(':') ? key.split(':') : ['marketplace', key];
    const find = (name: string) => name.split('.').reduce<unknown>((part, step) => (part as Record<string, unknown> | undefined)?.[step], words[namespace]);
    const text = (options.count === 1 ? find(`${path}_one`) : undefined) ?? find(path);
    return typeof text === 'string' ? text.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => String(options[name])) : key;
  };
  const i18n = { language: 'en' };
  return { useTranslation: () => ({ t, i18n }) };
});

jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/AppTopBar', () => {
  const { Text } = require('react-native');
  return ({ title }: { title: string }) => <Text>{title}</Text>;
});
jest.mock('@/components/ui/LoadingSpinner', () => {
  const { Text } = require('react-native');
  return () => <Text>Loading</Text>;
});
jest.mock('@/components/marketplace/MarketplaceListingCard', () => {
  const { Text } = require('react-native');
  return ({ item, onPress }: { item: { title: string }; onPress: () => void }) => <Text onPress={onPress}>{item.title}</Text>;
});
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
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
  }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => mockAuthState,
}));

jest.mock('@/lib/storage', () => ({
  storage: {
    get: jest.fn().mockResolvedValue('1'),
    set: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('@/lib/api/marketplace', () => ({
  deleteMarketplaceListing: jest.fn(),
  getMarketplaceDashboard: jest.fn(),
  getMerchantOnboardingStatus: jest.fn(),
  getMyMarketplaceListings: jest.fn(),
  markMarketplaceListingGone: jest.fn(),
  marketplaceHasMore: jest.fn(() => false),
  marketplaceNextCursor: jest.fn(() => null),
  renewMarketplaceListing: jest.fn(),
}));

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

// Auto-confirm: opening the dialog runs the destructive action immediately,
// mirroring the old Alert.alert button-press simulation.
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({
    confirm: (opts: { onConfirm: () => void | Promise<void> }) => {
      void opts.onConfirm();
    },
    confirmDialog: null,
  }),
}));

import MarketplaceMyListingsRoute from './marketplace-my-listings';
import { router, useLocalSearchParams } from 'expo-router';
import { useAppToast } from '@/components/ui/AppToast';
import { ApiResponseError } from '@/lib/api/client';
import { storage } from '@/lib/storage';
import {
  deleteMarketplaceListing,
  getMarketplaceDashboard,
  getMerchantOnboardingStatus,
  getMyMarketplaceListings,
  markMarketplaceListingGone,
  renewMarketplaceListing,
} from '@/lib/api/marketplace';

const item = (over: Record<string, unknown> = {}) => ({
  id: 9, title: 'Oak table', status: 'active', moderation_status: 'approved', expires_at: null, ...over,
});
const mine = (...items: unknown[]) => jest.mocked(getMyMarketplaceListings).mockResolvedValue({ data: items, meta: { cursor: null, has_more: false } } as never);
const totals = (over: Record<string, number>) => jest.mocked(getMarketplaceDashboard).mockResolvedValue({
  data: { active_listings: 1, draft_listings: 0, sold_listings: 0, expired_listings: 0, total_views: 5, pending_offers: 0, ...over },
} as never);

describe('MarketplaceMyListingsRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAuthState = {
      isAuthenticated: true,
      isLoading: false,
      user: { id: 7, name: 'Seller' },
    };
    jest.mocked(getMarketplaceDashboard).mockResolvedValue({
      data: {
        active_listings: 1,
        draft_listings: 0,
        sold_listings: 0,
        expired_listings: 0,
        total_views: 5,
        pending_offers: 0,
      },
    } as never);
    jest.mocked(getMerchantOnboardingStatus).mockResolvedValue({
      data: { onboarding_completed: true },
    } as never);
    jest.mocked(getMyMarketplaceListings).mockResolvedValue({
      data: [],
      meta: { cursor: null, has_more: false },
    } as never);
  });

  it('shows the sign-in state without calling protected seller APIs when unauthenticated', async () => {
    mockAuthState = { isAuthenticated: false, isLoading: false, user: null };

    const { findByText } = render(<MarketplaceMyListingsRoute />);

    expect(await findByText('Sign in to see your items')).toBeTruthy();
    expect(getMarketplaceDashboard).not.toHaveBeenCalled();
    expect(getMerchantOnboardingStatus).not.toHaveBeenCalled();
    expect(getMyMarketplaceListings).not.toHaveBeenCalled();
  });

  it('counts an item reserved by an accepted offer with those on show, and asks for both', async () => {
    totals({ active_listings: 2, reserved_listings: 1 });
    mine(item({ status: 'reserved' }));
    const ui = render(<MarketplaceMyListingsRoute />);
    expect(await ui.findByText('On show (3)')).toBeTruthy();
    expect(await ui.findByText('Reserved')).toBeTruthy();
    expect(getMyMarketplaceListings).toHaveBeenCalledWith(null, 7, 'active,reserved', 'approved');
  });

  it('shows the waiting and refused tabs only when there is something in them', async () => {
    const none = render(<MarketplaceMyListingsRoute />);
    await none.findByText('On show (1)');
    expect(none.queryByTestId('marketplace-my-tab-pending')).toBeNull();
    expect(none.queryByTestId('marketplace-my-tab-rejected')).toBeNull();
    none.unmount();

    totals({ pending_listings: 1, rejected_listings: 1 });
    const ui = render(<MarketplaceMyListingsRoute />);
    mine(item({ status: 'draft', moderation_status: 'rejected', moderation_reason: 'No photo of the item.' }));
    fireEvent.press(await ui.findByTestId('marketplace-my-tab-rejected'));
    // The reason is the whole point: without it the member cannot put it right.
    expect(await ui.findByText(/Reason: No photo of the item\./)).toBeTruthy();
    expect(getMyMarketplaceListings).toHaveBeenLastCalledWith(null, 7, 'draft', 'rejected');
  });

  it('says so when the items could not be loaded, and tries again', async () => {
    jest.mocked(getMyMarketplaceListings).mockRejectedValueOnce(new ApiResponseError(403, 'Not now'));
    const ui = render(<MarketplaceMyListingsRoute />);
    expect(await ui.findByTestId('marketplace-my-items-error')).toBeTruthy();
    expect(ui.queryByText('Nothing on show')).toBeNull();
    mine(item());
    fireEvent.press(ui.getByText('Retry'));
    expect(await ui.findByText('Oak table')).toBeTruthy();
  });

  it('marks an item as gone and reads the list and its totals again', async () => {
    mine(item());
    jest.mocked(markMarketplaceListingGone).mockResolvedValue({ data: {} } as never);
    const ui = render(<MarketplaceMyListingsRoute />);
    fireEvent.press(await ui.findByTestId('own-item-gone-9'));
    await waitFor(() => expect(markMarketplaceListingGone).toHaveBeenCalledWith(9));
    await waitFor(() => expect(getMarketplaceDashboard).toHaveBeenCalledTimes(2));
    expect(jest.mocked(getMyMarketplaceListings).mock.calls.length).toBeGreaterThan(1);
  });

  it('renews an item, and passes on that it has to wait for approval', async () => {
    mine(item({ status: 'expired' }));
    jest.mocked(renewMarketplaceListing).mockResolvedValue({ data: {}, meta: { notice: 'It waits for approval.' } } as never);
    const ui = render(<MarketplaceMyListingsRoute />);
    expect(await ui.findByText('No longer on show')).toBeTruthy();
    fireEvent.press(ui.getByTestId('own-item-renew-9'));
    await waitFor(() => expect(useAppToast().show).toHaveBeenCalledWith(expect.objectContaining({ description: 'It waits for approval.' })));
  });

  it('deletes an item, and says why when it could not', async () => {
    mine(item());
    jest.mocked(deleteMarketplaceListing).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined as never);
    const ui = render(<MarketplaceMyListingsRoute />);
    fireEvent.press(await ui.findByTestId('own-item-delete-9'));
    await waitFor(() => expect(useAppToast().show).toHaveBeenCalledWith(expect.objectContaining({ description: 'This item could not be deleted.', variant: 'danger' })));
    expect(ui.getByText('Oak table')).toBeTruthy();
    fireEvent.press(ui.getByTestId('own-item-delete-9'));
    await waitFor(() => expect(useAppToast().show).toHaveBeenCalledWith(expect.objectContaining({ title: 'Item deleted' })));
  });

  it('has no Edit on an item that has gone', async () => {
    mine(item({ status: 'sold' }));
    const ui = render(<MarketplaceMyListingsRoute />);
    expect(await ui.findByTestId('own-item-delete-9')).toBeTruthy();
    for (const action of ['edit', 'gone', 'renew']) expect(ui.queryByTestId(`own-item-${action}-9`)).toBeNull();
  });

  it('opens the item, sales, offers and tools', async () => {
    totals({ pending_offers: 2 });
    mine(item());
    const ui = render(<MarketplaceMyListingsRoute />);
    fireEvent.press(await ui.findByText('Oak table'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-detail', params: { id: '9' } });
    fireEvent.press(ui.getByTestId('marketplace-my-sales'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-orders', params: { mode: 'sales' } });
    fireEvent.press(ui.getByText('2 offers'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/marketplace-offers', params: { mode: 'received' } });
    fireEvent.press(ui.getByTestId('marketplace-my-tools'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/marketplace-tools');
  });

  it('mentions the seller setup once, and never again when it is put away', async () => {
    jest.mocked(storage.get).mockResolvedValue(null as never);
    jest.mocked(getMerchantOnboardingStatus).mockResolvedValue({ data: { onboarding_completed: false } } as never);
    const ui = render(<MarketplaceMyListingsRoute />);
    expect(await ui.findByTestId('marketplace-my-setup')).toBeTruthy();
    fireEvent.press(ui.getByText(require('../../locales/en/marketplace.json').myListings.onboardingNudge.dismiss));
    expect(ui.queryByTestId('marketplace-my-setup')).toBeNull();
    expect(storage.set).toHaveBeenCalledWith('nx_merchant_onboarding_dismissed', '1');
    await act(async () => {});
  });

  it('opens the ended items from a notice, and says until when an item is on show', async () => {
    mine(item({ expires_at: '2027-02-13T18:00:00Z' }));
    const { unmount, findByText } = render(<MarketplaceMyListingsRoute />);
    await findByText(/On show until/);
    expect(getMyMarketplaceListings).toHaveBeenLastCalledWith(null, 7, 'active,reserved', 'approved');
    unmount();

    jest.mocked(useLocalSearchParams).mockReturnValue({ tab: 'expired' });
    mine(item({ status: 'expired' }));
    render(<MarketplaceMyListingsRoute />);
    await waitFor(() => expect(getMyMarketplaceListings).toHaveBeenLastCalledWith(null, 7, 'expired', undefined));
    jest.mocked(useLocalSearchParams).mockReturnValue({});
  });
});
