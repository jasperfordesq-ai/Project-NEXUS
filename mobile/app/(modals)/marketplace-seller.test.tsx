// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockRouterPush = jest.fn();
const mockResolveImageUrl = jest.fn((value?: string | null) => value ? `resolved:${value}` : null);
const listing = { id: 91, title: 'Repaired table', price: 25, price_currency: 'EUR', price_type: 'fixed', image: null };
// A rating a buyer left here, as the marketplace keeps it: `rater`, not a community review's `reviewer`.
const rating = {
  id: 201, rating: 5, comment: 'Great seller and fast pickup.', is_anonymous: false,
  rater: { id: 3, name: 'Alex', avatar_url: null }, created_at: '2026-05-01T00:00:00Z',
};
let mockMessagingOn = true;
let mockParams: Record<string, string> = { id: '5' };
let mockAuthState = {
  isAuthenticated: true,
  user: { id: 42 } as { id: number } | null,
};
let mockSellerProfile = {
  id: 5,
  user_id: 8,
  display_name: 'Nexus Goods',
  bio: 'Reuse and repair seller',
  avatar_url: null,
  cover_image_url: null as string | null,
  location: 'Dublin',
  marketplace_partner_badge_at: '2026-04-29T10:00:00Z',
  seller_type: 'business',
  business_verified: true,
  is_community_endorsed: false,
  community_trust_score: 80,
  avg_rating: 4.5,
  total_ratings: 3,
  total_sales: 12,
  response_time_avg: '2 hours',
  active_listings: 4,
  member_since: '2024-05-01T00:00:00Z',
  joined_marketplace_at: '2026-04-01T00:00:00Z',
};

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: (...args: unknown[]) => mockRouterPush(...args), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockParams,
}));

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

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ui/AppTopBar', () => {
  const { Text } = require('react-native');
  return ({ title }: { title: string }) => <Text>{title}</Text>;
});
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  return { useAppToast: () => ({ show }) };
});
jest.mock('@/components/marketplace/MarketplaceListingCard', () => {
  const { Text } = require('react-native');
  return ({ item }: { item: { title: string } }) => <Text>{item.title}</Text>;
});
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: (feature: string) => feature !== 'direct_messaging' || mockMessagingOn, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => mockAuthState,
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
jest.mock('@/lib/api/marketplace', () => ({
  getMarketplaceSeller: jest.fn(),
  getMarketplaceSellerListings: jest.fn(),
  getMarketplaceSellerRatings: jest.fn(),
  marketplaceHasMore: jest.fn(() => false),
  marketplaceNextCursor: jest.fn(() => null),
}));
jest.mock('@/lib/utils/resolveImageUrl', () => ({
  resolveImageUrl: (value?: string | null) => mockResolveImageUrl(value),
}));
import MarketplaceSellerRoute from './marketplace-seller';
import { ApiResponseError } from '@/lib/api/client';
import { getMarketplaceSeller, getMarketplaceSellerListings, getMarketplaceSellerRatings } from '@/lib/api/marketplace';

describe('MarketplaceSellerRoute', () => {
  beforeEach(() => {
    mockRouterPush.mockClear();
    mockMessagingOn = true;
    jest.mocked(getMarketplaceSeller).mockReset().mockImplementation(async () => ({ data: mockSellerProfile }) as never);
    jest.mocked(getMarketplaceSellerListings).mockReset().mockResolvedValue({ data: [listing] } as never);
    jest.mocked(getMarketplaceSellerRatings).mockReset().mockResolvedValue({ data: [rating] } as never);
    mockParams = { id: '5' };
    mockAuthState = {
      isAuthenticated: true,
      user: { id: 42 },
    };
    mockSellerProfile = { ...mockSellerProfile, cover_image_url: null };
    mockResolveImageUrl.mockClear();
  });

  it('shows the items, and the ratings people left on the marketplace', async () => {
    const ui = render(<MarketplaceSellerRoute />);
    expect(await ui.findByText('Nexus Goods')).toBeTruthy();
    expect(await ui.findByText('Repaired table')).toBeTruthy();
    expect(ui.getByText('Marketplace profile')).toBeTruthy();
    // Nobody waits for ratings they did not ask to see.
    expect(getMarketplaceSellerRatings).not.toHaveBeenCalled();
    fireEvent.press(ui.getByText('Reviews (3)'));
    expect(await ui.findByText('Alex')).toBeTruthy();
    expect(ui.getByText('Great seller and fast pickup.')).toBeTruthy();
    expect(getMarketplaceSellerRatings).toHaveBeenCalledWith(5, null);
    expect(ui.queryByText('Repaired table')).toBeNull();
  });

  it('never names somebody who rated without giving their name', async () => {
    jest.mocked(getMarketplaceSellerRatings).mockResolvedValue({ data: [{ ...rating, is_anonymous: true }] } as never);
    const ui = render(<MarketplaceSellerRoute />);
    fireEvent.press(await ui.findByText('Reviews (3)'));
    expect(await ui.findByText('Great seller and fast pickup.')).toBeTruthy();
    expect(ui.queryByText('Alex')).toBeNull();
  });

  it('opens a message to them', async () => {
    const ui = render(<MarketplaceSellerRoute />);
    fireEvent.press(await ui.findByTestId('marketplace-seller-message'));
    expect(mockRouterPush).toHaveBeenCalledWith({
      pathname: '/(modals)/thread',
      params: { recipientId: '8', name: 'Nexus Goods' },
    });
  });

  it.each([
    ['a guest', { isAuthenticated: false, user: null }],
    ['the seller', { isAuthenticated: true, user: { id: 8 } }],
  ])('offers no message to %s', async (_name, state) => {
    mockAuthState = state;
    const ui = render(<MarketplaceSellerRoute />);
    await ui.findByText('Nexus Goods');
    expect(ui.queryByTestId('marketplace-seller-message')).toBeNull();
  });

  it('says to ask in person where messages are switched off', async () => {
    mockMessagingOn = false;
    const ui = render(<MarketplaceSellerRoute />);
    expect(await ui.findByText(/Messages are switched off in this community/)).toBeTruthy();
    expect(ui.queryByTestId('marketplace-seller-message')).toBeNull();
  });

  it('asks the server for nothing when the link has no number in it', async () => {
    mockParams = { id: 'not-a-number' };
    const ui = render(<MarketplaceSellerRoute />);
    await act(async () => {});
    expect(ui.getByText('This profile is no longer here')).toBeTruthy();
    expect(getMarketplaceSeller).not.toHaveBeenCalled();
    expect(getMarketplaceSellerListings).not.toHaveBeenCalled();
  });

  it('tells a profile that is gone from one that could not be loaded', async () => {
    jest.mocked(getMarketplaceSeller).mockRejectedValue(new ApiResponseError(404, 'Not found'));
    const gone = render(<MarketplaceSellerRoute />);
    expect(await gone.findByText('This profile is no longer here')).toBeTruthy();
    gone.unmount();

    jest.mocked(getMarketplaceSeller).mockReset().mockRejectedValueOnce(new ApiResponseError(403, 'Not now'))
      .mockImplementation(async () => ({ data: mockSellerProfile }) as never);
    const failed = render(<MarketplaceSellerRoute />);
    expect(await failed.findByTestId('marketplace-seller-error')).toBeTruthy();
    fireEvent.press(failed.getByText('Retry'));
    expect(await failed.findByText('Nexus Goods')).toBeTruthy();
  });

  it('says when the items could not be loaded, instead of that there are none', async () => {
    jest.mocked(getMarketplaceSellerListings).mockRejectedValue(new ApiResponseError(403, 'Not now'));
    const ui = render(<MarketplaceSellerRoute />);
    await ui.findByText('Nexus Goods');
    await waitFor(() => expect(ui.getByText('Retry')).toBeTruthy());
    expect(ui.queryByText('Nothing on show')).toBeNull();
  });

  it('resolves relative seller cover image URLs before rendering', async () => {
    mockSellerProfile = { ...mockSellerProfile, cover_image_url: '/uploads/sellers/cover.jpg' };
    const ui = render(<MarketplaceSellerRoute />);
    const cover = await ui.findByLabelText(/Nexus Goods seller cover image/);
    // expo-image turns `source` into an array on the way through; the resolved address is the point.
    expect([].concat(cover.props.source)).toEqual([{ uri: 'resolved:/uploads/sellers/cover.jpg' }]);
  });

  /** Findings L13 and L15. */
  it('shows all of a long description and place, and reads a review’s rating once', async () => {
    const bio = 'Collect from the blue door. '.repeat(12).trim();
    jest.mocked(getMarketplaceSeller).mockResolvedValue({ data: { ...mockSellerProfile, bio } } as never);
    const ui = render(<MarketplaceSellerRoute />);
    expect((await ui.findByText(bio)).props.numberOfLines).toBe(4);
    fireEvent.press(ui.getByText('detail.readMore'));
    expect(ui.getByText(bio).props.numberOfLines).toBeUndefined();
    expect(ui.getByText(/Dublin/).props.numberOfLines).toBeUndefined();

    fireEvent.press(ui.getByText('Reviews (3)'));
    await ui.findByText('Alex');
    expect(ui.queryByTestId('seller-review-stars')).toBeNull();
    expect(ui.getByTestId('seller-review-stars', { includeHiddenElements: true })).toBeTruthy();
  });
});
