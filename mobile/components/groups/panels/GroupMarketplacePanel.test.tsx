// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render } from '@testing-library/react-native';

const mockToast = jest.fn();
const mockConfirm = jest.fn();
jest.mock('react-i18next', () => {
  // One function, as the real one is: the list loads again when it changes.
  const t = (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' ');
  return { useTranslation: () => ({ t }) };
});
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/haptics', () => ({ selectionAsync: jest.fn(), notificationAsync: jest.fn(), impactAsync: jest.fn(), NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
jest.mock('expo-router', () => {
  const { useEffect } = require('react');
  return { router: { push: jest.fn() }, useFocusEffect: (effect: () => void | (() => void)) => { useEffect(() => effect(), [effect]); } };
});
jest.mock('@/components/marketplace/MarketplaceListingCard', () => {
  const { Text } = require('react-native');
  return ({ item, onSavePress }: { item: { title: string; is_saved?: boolean }; onSavePress: () => void }) => (
    <Text onPress={onSavePress} accessibilityState={{ selected: Boolean(item.is_saved) }}>{item.title}</Text>
  );
});
jest.mock('@/lib/hooks/useApi', () => ({ useApi: () => ({ data: { data: { active_listings: 1, total_listed: 1, total_sellers: 1, categories: [{ id: 3, name: 'Tools' }, { id: 4, name: 'Books' }] } } }) }));
jest.mock('@/lib/api/marketplace', () => ({
  getGroupMarketplaceListings: jest.fn(), getGroupMarketplaceStats: jest.fn(), marketplaceHasMore: () => false, marketplaceNextCursor: () => null,
  saveMarketplaceListing: jest.fn(), unsaveMarketplaceListing: jest.fn(),
}));

import { router } from 'expo-router';

import { ApiResponseError } from '@/lib/api/client';
import { getGroupMarketplaceListings, saveMarketplaceListing } from '@/lib/api/marketplace';
import { announceItemSaved } from '@/lib/marketplace/marketplaceChanges';

import { GroupMarketplacePanel } from './GroupMarketplacePanel';

it('says the items could not be loaded in plain words, and tries again', async () => {
  const lost = new Error('Network request failed: ECONNRESET');
  // The list tries a lost connection once more by itself, after two seconds.
  jest.mocked(getGroupMarketplaceListings).mockRejectedValueOnce(lost).mockRejectedValueOnce(lost).mockResolvedValue({ data: [{ id: 1, title: 'Spade' }] } as never);
  const screen = render(<GroupMarketplacePanel groupId={7} canView />);
  expect(await screen.findByTestId('group-marketplace-load-error', {}, { timeout: 4000 })).toBeTruthy();
  expect(screen.queryByText(/ECONNRESET/)).toBeNull();
  expect(screen.queryByText('detail.marketplace.empty')).toBeNull();
  await act(async () => { fireEvent.press(screen.getByText('common:buttons.retry')); });
  expect(screen.getByText('Spade')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByLabelText('Tools')); });
  expect(screen.getByLabelText('Tools').props.accessibilityState).toMatchObject({ selected: true });
});

it('opens the ordinary item form, and says that the whole community will see the item', async () => {
  jest.mocked(getGroupMarketplaceListings).mockResolvedValue({ data: [] } as never);
  const screen = render(<GroupMarketplacePanel groupId={7} canView />);
  await act(async () => {});
  // The server does not tie an item to a group, so nothing here may promise that it does.
  expect(screen.getByText('detail.marketplace.everyoneSees')).toBeTruthy();
  fireEvent.press(screen.getByTestId('group-marketplace-add'));
  expect(router.push).toHaveBeenCalledWith('/(modals)/new-marketplace-listing');
});

it('saves an item, and follows a save made on another page', async () => {
  jest.mocked(getGroupMarketplaceListings).mockResolvedValue({ data: [{ id: 1, title: 'Spade', is_saved: false }] } as never);
  jest.mocked(saveMarketplaceListing).mockResolvedValue(undefined as never);
  const screen = render(<GroupMarketplacePanel groupId={7} canView />);
  await act(async () => {});
  await act(async () => { fireEvent.press(screen.getByText('Spade')); });
  expect(saveMarketplaceListing).toHaveBeenCalledWith(1);
  expect(screen.getByText('Spade').props.accessibilityState).toMatchObject({ selected: true });
  act(() => announceItemSaved(1, false));
  expect(screen.getByText('Spade').props.accessibilityState).toMatchObject({ selected: false });
});

/** Finding L7: the slower of two answers won, whichever category was chosen. */
it('shows the category that is chosen, however late the answer to another one comes', async () => {
  const answers: Record<string, (value: unknown) => void> = {};
  jest.mocked(getGroupMarketplaceListings).mockImplementation((_group, query) => new Promise((resolve) => {
    answers[String(query?.category_id ?? 'all')] = resolve as (value: unknown) => void;
  }) as never);
  const screen = render(<GroupMarketplacePanel groupId={7} canView />);
  await act(async () => { fireEvent.press(screen.getByLabelText('Tools')); });
  await act(async () => { fireEvent.press(screen.getByLabelText('Books')); });
  await act(async () => { answers['3']({ data: [{ id: 1, title: 'Spade' }] }); });
  expect(screen.queryByText('Spade')).toBeNull();
  expect(screen.queryByText('detail.marketplace.empty')).toBeNull();
  await act(async () => { answers['4']({ data: [{ id: 2, title: 'Atlas' }] }); });
  await act(async () => { answers.all({ data: [{ id: 3, title: 'Lamp' }] }); });
  expect(screen.getByText('Atlas')).toBeTruthy();
  expect(screen.queryByText(/Spade|Lamp/)).toBeNull();
});

it('says who may look when the server refuses, without a Retry that cannot help', async () => {
  jest.mocked(getGroupMarketplaceListings).mockRejectedValue(new ApiResponseError(403, 'No'));
  const screen = render(<GroupMarketplacePanel groupId={7} canView />);
  expect(await screen.findByText('detail.marketplace.joinToView')).toBeTruthy();
  expect(screen.queryByText('common:buttons.retry')).toBeNull();
});
