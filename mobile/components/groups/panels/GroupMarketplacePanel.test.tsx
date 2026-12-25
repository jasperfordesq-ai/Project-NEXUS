// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render } from '@testing-library/react-native';

const mockToast = jest.fn();
const mockConfirm = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' ') }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/haptics', () => ({ notificationAsync: jest.fn(), impactAsync: jest.fn(), NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('@/components/marketplace/MarketplaceListingCard', () => {
  const { Text } = require('react-native');
  return ({ item }: { item: { title: string } }) => <Text>{item.title}</Text>;
});
jest.mock('@/lib/hooks/useApi', () => ({ useApi: () => ({ data: { data: { active_listings: 1, total_listed: 1, total_sellers: 1, categories: [{ id: 3, name: 'Tools' }] } } }) }));
jest.mock('@/lib/api/marketplace', () => ({
  getGroupMarketplaceListings: jest.fn(), getGroupMarketplaceStats: jest.fn(), marketplaceHasMore: () => false, marketplaceNextCursor: () => null,
  saveMarketplaceListing: jest.fn(), unsaveMarketplaceListing: jest.fn(),
}));

import { getGroupMarketplaceListings } from '@/lib/api/marketplace';

import { GroupMarketplacePanel } from './GroupMarketplacePanel';

it('says the items could not be loaded in plain words, and tries again', async () => {
  jest.mocked(getGroupMarketplaceListings).mockRejectedValueOnce(new Error('Network request failed: ECONNRESET')).mockResolvedValue({ data: [{ id: 1, title: 'Spade' }] } as never);
  const screen = render(<GroupMarketplacePanel groupId={7} canView />);
  expect(await screen.findByTestId('group-marketplace-load-error')).toBeTruthy();
  expect(screen.queryByText(/ECONNRESET/)).toBeNull();
  expect(screen.queryByText('detail.marketplace.empty')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByText('common:buttons.retry')); });
  expect(screen.getByText('Spade')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Tools')); });
  expect(screen.getByLabelText('Tools').props.accessibilityState).toMatchObject({ selected: true });
});
