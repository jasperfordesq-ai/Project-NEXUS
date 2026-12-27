// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

let mockParams: Record<string, string> = {};
let mockFocus: (() => void) | undefined;
let mockEmptyStateAction: (() => void) | undefined;
const mockHasFeature = jest.fn(() => true);
let mockAuthState = { isAuthenticated: true, isLoading: false };
const mockT = (key: string, opts?: Record<string, unknown>) => {
  const map: Record<string, string> = {
    'common:back': 'Back',
    'common:buttons.cancel': 'Cancel',
    'common:buttons.loadMore': 'Load more',
    'common:buttons.retry': 'Retry',
    'common:errors.alertTitle': 'Error',
    'collections.title': 'Collections',
    'collections.eyebrow': 'Saved marketplace',
    'collections.subtitle': 'Review saved marketplace collections and run saved searches.',
    'collections.collectionsTab': 'Collections',
    'collections.savedTab': 'Saved searches',
    'collections.create': 'Create collection',
    'collections.createTitle': 'Create collection',
    'collections.createSubtitle': 'Group saved listings into a reusable set.',
    'collections.name': 'Name',
    'collections.namePlaceholder': 'Weekend projects',
    'collections.description': 'Description',
    'collections.descriptionPlaceholder': 'Optional note',
    'collections.signInTitle': 'Sign in to view saved marketplace',
    'collections.signInHint': 'Collections and saved searches are available after you sign in.',
    'collections.empty': 'No collections yet',
    'collections.emptyHint': 'Make a collection, then add items to it as you browse.',
    'collections.count': `${String(opts?.count ?? 0)} listings`,
    'collections.public': 'Public',
    'collections.private': 'Private',
    'savedSearches.empty': 'No saved searches yet',
    'savedSearches.emptyHint': 'Search the marketplace, then choose Save this search.',
    'savedSearches.anything': 'Any marketplace listing',
    'savedSearches.run': 'Run search',
    'tools.delete': 'Delete',
    'auth:login.submit': 'Sign in',
    'featureGate.title': 'Marketplace is not available',
    'featureGate.description': 'This community has not enabled marketplace listings.',
  };
  return map[key] ?? key;
};

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: (effect: () => void) => { mockFocus = effect; },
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
  return ({ title, onBack }: { title: string; onBack?: () => void }) => <><Text>{title}</Text>{onBack ? <Text accessibilityLabel="Back" onPress={onBack}>Back</Text> : null}</>;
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
jest.mock('@/components/marketplace/MarketplaceListingCard', () => {
  const { Text } = require('react-native');
  return ({ item }: { item?: { title?: string } }) => <Text>{item?.title ?? 'Listing card'}</Text>;
});
jest.mock('@/components/ui/EmptyState', () => ({
  __esModule: true,
  default: (props: {
    title: string;
    subtitle?: string;
    actionLabel?: string;
    onAction?: () => void;
  }) => {
    const { Pressable, Text, View } = require('react-native');
    mockEmptyStateAction = props.onAction;
    return (
      <View>
        <Text>{props.title}</Text>
        {props.subtitle ? <Text>{props.subtitle}</Text> : null}
        {props.actionLabel ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`${props.actionLabel} empty state`} onPress={props.onAction}>
            <Text>{props.actionLabel}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  },
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({ hasFeature: mockHasFeature }),
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => mockAuthState,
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

jest.mock('@/lib/api/marketplace', () => ({
  createMarketplaceCollection: jest.fn(),
  deleteMarketplaceCollection: jest.fn(),
  deleteMarketplaceSavedSearch: jest.fn(),
  getMarketplaceCollectionItems: jest.fn(),
  getMarketplaceCollections: jest.fn(),
  getMarketplaceSavedSearches: jest.fn(),
  marketplaceHasMore: jest.requireActual('@/lib/api/marketplace').marketplaceHasMore,
  marketplaceNextCursor: jest.requireActual('@/lib/api/marketplace').marketplaceNextCursor,
  removeMarketplaceCollectionItem: jest.fn(),
}));

import MarketplaceCollectionsRoute from './marketplace-collections';
import { router } from 'expo-router';
import { ApiResponseError } from '@/lib/api/client';
import {
  createMarketplaceCollection,
  deleteMarketplaceCollection,
  getMarketplaceCollectionItems,
  getMarketplaceCollections,
  getMarketplaceSavedSearches,
} from '@/lib/api/marketplace';

describe('MarketplaceCollectionsRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockEmptyStateAction = undefined;
    mockHasFeature.mockReturnValue(true);
    mockAuthState = { isAuthenticated: true, isLoading: false };
    jest.mocked(getMarketplaceCollections).mockResolvedValue({
      data: [
        {
          id: 1,
          name: 'Garden kit',
          description: 'Weekend projects',
          item_count: 2,
          is_public: false,
        },
      ],
    } as never);
    jest.mocked(getMarketplaceSavedSearches).mockResolvedValue({
      data: [
        {
          id: 2,
          name: 'Drills under 50',
          search_query: 'drill',
          filters: null,
          alert_frequency: 'daily',
        },
      ],
    } as never);
    jest.mocked(getMarketplaceCollectionItems).mockResolvedValue({ data: [] } as never);
  });

  it('opens the saved searches tab from the web-compatible searches route param', async () => {
    mockParams = { tab: 'searches' };

    const { findByText, queryByText } = render(<MarketplaceCollectionsRoute />);

    expect(await findByText('Drills under 50')).toBeTruthy();
    expect(queryByText('Garden kit')).toBeNull();
  });

  it('opens the search from the saved-search empty state, where a search is saved', async () => {
    mockParams = { tab: 'saved' };
    jest.mocked(getMarketplaceSavedSearches).mockResolvedValue({ data: [] } as never);

    const { findByLabelText } = render(<MarketplaceCollectionsRoute />);

    const action = await findByLabelText('savedSearches.search empty state');
    expect(action).toBeTruthy();
    expect(mockEmptyStateAction).toEqual(expect.any(Function));
    mockEmptyStateAction?.();

    expect(router.push).toHaveBeenCalledWith('/(modals)/marketplace-search');
  });

  it('shows the sign-in state without calling protected collection APIs when unauthenticated', async () => {
    mockAuthState = { isAuthenticated: false, isLoading: false };

    const { findByText } = render(<MarketplaceCollectionsRoute />);

    expect(await findByText('Sign in to view saved marketplace')).toBeTruthy();
    expect(getMarketplaceCollections).not.toHaveBeenCalled();
    expect(getMarketplaceSavedSearches).not.toHaveBeenCalled();
  });

  it('opens shared input-backed collection creation fields', async () => {
    const { findByText, getByPlaceholderText } = render(<MarketplaceCollectionsRoute />);

    fireEvent.press(await findByText('Create collection'));

    expect(getByPlaceholderText('Weekend projects')).toBeTruthy();
    expect(getByPlaceholderText('Optional note')).toBeTruthy();
  });

  it('opens collection rows from HeroUI Native-backed collection cards', async () => {
    const { findByText } = render(<MarketplaceCollectionsRoute />);

    fireEvent.press(await findByText('Garden kit'));

    expect(getMarketplaceCollectionItems).toHaveBeenCalledWith(1, null, 50);
  });

  const item = (id: number) => ({ listing: { id, title: `Item ${id}` } });

  it('keeps loading a collection beyond its first page instead of stopping at 50 items', async () => {
    jest.mocked(getMarketplaceCollectionItems)
      .mockResolvedValueOnce({ data: [item(1), item(2)], meta: { has_more: true, cursor: 'c2' } } as never)
      .mockResolvedValueOnce({ data: [item(51)], meta: { has_more: false, cursor: null } } as never);
    const view = render(<MarketplaceCollectionsRoute />);
    fireEvent.press(await view.findByText('Garden kit'));
    fireEvent.press(await view.findByText('Load more'));
    await waitFor(() => expect(getMarketplaceCollectionItems).toHaveBeenLastCalledWith(1, 'c2', 50));
    expect(await view.findByText('Item 51')).toBeTruthy();
    expect(view.getByText('Item 1')).toBeTruthy();
    expect(view.queryByText('Load more')).toBeNull();
  });

  it('shows only the collection the member opened last when an earlier one answers late', async () => {
    jest.mocked(getMarketplaceCollections).mockResolvedValue({ data: [
      { id: 1, name: 'Garden kit', description: null, item_count: 1, is_public: false },
      { id: 2, name: 'Bike parts', description: null, item_count: 1, is_public: false },
    ] } as never);
    const answers: Record<number, (value: unknown) => void> = {};
    jest.mocked(getMarketplaceCollectionItems).mockImplementation(((id: number) => new Promise(resolve => { answers[id] = resolve; })) as never);
    const view = render(<MarketplaceCollectionsRoute />);
    fireEvent.press(await view.findByText('Garden kit'));
    fireEvent.press(view.getByLabelText('Back'));
    fireEvent.press(await view.findByText('Bike parts'));
    await act(async () => { answers[2]({ data: [item(2)] }); });
    await act(async () => { answers[1]({ data: [item(1)] }); });
    expect(view.getByText('Item 2')).toBeTruthy();
    expect(view.queryByText('Item 1')).toBeNull();
  });

  /** Finding 52: "Create" sent a member away to the tools for sellers. */
  it('makes a collection here', async () => {
    jest.mocked(createMarketplaceCollection).mockResolvedValue({ data: { id: 9 } } as never);
    const ui = render(<MarketplaceCollectionsRoute />);

    await ui.findByText('Garden kit');
    expect(ui.queryByText('collections.manage')).toBeNull();
    fireEvent.press(ui.getByText('Create collection'));
    fireEvent.changeText(ui.getByPlaceholderText('Weekend projects'), 'Winter');
    // A switch says what it decides; a button reading "Private" did not say whether it was so.
    const share = ui.getByRole('switch');
    expect(share.props.accessibilityLabel).toBe('collections.publicToggle');
    fireEvent.press(share);
    fireEvent.press(ui.getAllByText('Create collection').at(-1)!);
    await waitFor(() => expect(createMarketplaceCollection).toHaveBeenCalledWith({ name: 'Winter', description: null, is_public: true }));
    await waitFor(() => expect(getMarketplaceCollections).toHaveBeenCalledTimes(2));
  });

  it('deletes a collection from its own page', async () => {
    const ui = render(<MarketplaceCollectionsRoute />);
    fireEvent.press(await ui.findByText('Garden kit'));
    fireEvent.press(await ui.findByText('collections.delete'));

    await waitFor(() => expect(deleteMarketplaceCollection).toHaveBeenCalledWith(1));
    expect(await ui.findByText('Saved searches')).toBeTruthy();
  });

  it('names the row in the buttons under it', async () => {
    jest.mocked(getMarketplaceCollectionItems).mockResolvedValue({ data: [item(1)] } as never);
    const ui = render(<MarketplaceCollectionsRoute />);
    fireEvent.press(await ui.findByText('Garden kit'));
    expect(await ui.findByLabelText('collections.removeItem: Item 1')).toBeTruthy();
    fireEvent.press(ui.getByLabelText('Back'));
    fireEvent.press(await ui.findByText('Saved searches'));
    expect(await ui.findByLabelText('Run search: Drills under 50')).toBeTruthy();
    expect(ui.getByLabelText('Delete: Drills under 50')).toBeTruthy();
  });

  /** Finding 129: one failure emptied both lists. */
  it('keeps the collections when the saved searches fail, and says so on their own tab', async () => {
    jest.mocked(getMarketplaceSavedSearches).mockRejectedValue(new ApiResponseError(429, 'Slow down'));
    const ui = render(<MarketplaceCollectionsRoute />);

    expect(await ui.findByText('Garden kit')).toBeTruthy();
    fireEvent.press(ui.getByText('Saved searches'));
    expect(await ui.findByTestId('marketplace-collections-error')).toBeTruthy();
    expect(ui.queryByText('No saved searches yet')).toBeNull();
    fireEvent.press(ui.getByText('Retry'));
    await waitFor(() => expect(getMarketplaceSavedSearches).toHaveBeenCalledTimes(2));
  });

  it('does not call a collection empty when its items could not be loaded', async () => {
    jest.mocked(getMarketplaceCollectionItems).mockRejectedValueOnce(new Error('offline'));
    const ui = render(<MarketplaceCollectionsRoute />);
    fireEvent.press(await ui.findByText('Garden kit'));

    expect(await ui.findByTestId('marketplace-collection-error')).toBeTruthy();
    expect(ui.queryByText('collections.emptyItems')).toBeNull();
    fireEvent.press(ui.getByText('Retry'));
    expect(await ui.findByText('collections.emptyItems')).toBeTruthy();
  });

  /** Finding 130: a collection made while looking at an item was missing on the way back. */
  it('asks again when the member comes back', async () => {
    const ui = render(<MarketplaceCollectionsRoute />);
    await ui.findByText('Garden kit');
    act(() => mockFocus?.());
    act(() => mockFocus?.());
    await waitFor(() => expect(getMarketplaceCollections).toHaveBeenCalledTimes(2));
  });
});
