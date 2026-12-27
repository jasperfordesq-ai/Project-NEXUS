// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { FlatList } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

let mockAuthState: {
  isAuthenticated: boolean;
  isLoading: boolean;
} = {
  isAuthenticated: true,
  isLoading: false,
};

const mockHasFeature = jest.fn(() => true);
let mockTenantCurrency = 'EUR';

const mockT = (key: string) => {
  const map: Record<string, string> = {
    'common:back': 'Back',
    'auth:login.submit': 'Sign in',
    'shipping.title': 'Shipping options',
    'shipping.signInTitle': 'Sign in to manage shipping options',
    'shipping.signInHint': 'Seller shipping methods and delivery prices are available after you sign in.',
    'shipping.eyebrow': 'Seller fulfilment',
    'shipping.subtitle': 'Create shipping choices buyers can use at checkout.',
    'shipping.courierName': 'Courier name',
    'shipping.courierNamePlaceholder': 'Postal service or local courier',
    'shipping.price': 'Price',
    'shipping.pricePlaceholder': '6.50',
    'shipping.estimatedDays': 'Estimated days',
    'shipping.estimatedDaysPlaceholder': '3',
    'shipping.defaultToggle': 'Set as default option',
    'shipping.create': 'Create option',
    'shipping.empty': 'No shipping options yet',
    'shipping.emptyHint': 'Add at least one option if sellers can ship marketplace orders.',
    'featureGate.title': 'Marketplace is not available',
    'featureGate.description': 'This community has not enabled marketplace listings.',
  };
  return map[key] ?? key;
};

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn() },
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
jest.mock('@/components/ui/LoadingSpinner', () => {
  const { Text } = require('react-native');
  return () => <Text>Loading</Text>;
});
jest.mock('@/components/ui/EmptyState', () => ({
  __esModule: true,
  default: (props: { title: string; subtitle?: string; actionLabel?: string }) => {
    const { Text, View } = require('react-native');
    return (
      <View>
        <Text>{props.title}</Text>
        {props.subtitle ? <Text>{props.subtitle}</Text> : null}
        {props.actionLabel ? <Text>{props.actionLabel}</Text> : null}
      </View>
    );
  },
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({
    hasFeature: mockHasFeature,
    tenant: { currency: mockTenantCurrency },
  }),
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
    success: '#16a34a',
    warning: '#f59e0b',
  }),
}));

jest.mock('@/lib/api/marketplace', () => ({
  createMarketplaceShippingOption: jest.fn(),
  deleteMarketplaceShippingOption: jest.fn(),
  getMarketplaceShippingOptions: jest.fn(),
  updateMarketplaceShippingOption: jest.fn(),
}));

let mockShipping = true;
jest.mock('@/lib/marketplace/useMarketplaceSettings', () => ({
  useMarketplaceSettings: () => ({ settings: { shipping: mockShipping }, isKnown: true }),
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

import MarketplaceShippingOptionsRoute from './marketplace-shipping-options';
import { createMarketplaceShippingOption, getMarketplaceShippingOptions, updateMarketplaceShippingOption } from '@/lib/api/marketplace';
import { ApiResponseError } from '@/lib/api/client';

describe('MarketplaceShippingOptionsRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTenantCurrency = 'EUR';
    mockShipping = true;
    mockHasFeature.mockReturnValue(true);
    mockAuthState = {
      isAuthenticated: true,
      isLoading: false,
    };
    jest.mocked(getMarketplaceShippingOptions).mockResolvedValue({ data: [] } as never);
  });

  it('shows the sign-in state without calling protected shipping APIs when unauthenticated', () => {
    mockAuthState = { isAuthenticated: false, isLoading: false };

    const { getByText } = render(<MarketplaceShippingOptionsRoute />);

    expect(getByText('Sign in to manage shipping options')).toBeTruthy();
    expect(getMarketplaceShippingOptions).not.toHaveBeenCalled();
  });

  it('shows the list first, and the form only when the seller asks to add or change an option', async () => {
    const scroll = jest.spyOn(FlatList.prototype, 'scrollToOffset').mockImplementation(() => {});
    jest.mocked(getMarketplaceShippingOptions).mockResolvedValue({ data: [
      { id: 4, courier_name: 'An Post', price: 5, currency: 'EUR', estimated_days: 2, is_default: true },
      { id: 5, courier_name: 'Courier', price: 9, currency: 'EUR', estimated_days: 1, is_default: false },
    ] } as never);
    try {
      const ui = render(<MarketplaceShippingOptionsRoute />);
      const edit = await ui.findByLabelText('owner.edit: Courier');
      expect(ui.queryByPlaceholderText('6.50')).toBeNull();
      // The option that is the default already has nothing to be made into.
      expect(ui.queryByLabelText('shipping.makeDefault: An Post')).toBeNull();
      expect(ui.getByLabelText('shipping.makeDefault: Courier')).toBeTruthy();

      fireEvent.press(ui.getByTestId('shipping-add'));
      expect(ui.getByPlaceholderText('6.50')).toBeTruthy();
      fireEvent.press(ui.getByTestId('shipping-cancel'));
      expect(ui.queryByPlaceholderText('6.50')).toBeNull();

      fireEvent.press(edit);
      expect(ui.getByPlaceholderText('6.50').props.value).toBe('9');
      expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ offset: 0 }));
    } finally { scroll.mockRestore(); }
  });

  it('adds one option when the button is pressed twice', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(createMarketplaceShippingOption).mockImplementation(() => new Promise((resolve) => { finish = resolve; }) as never);
    const ui = render(<MarketplaceShippingOptionsRoute />);
    fireEvent.press(ui.getByTestId('shipping-add'));
    fireEvent.changeText(ui.getByPlaceholderText('Postal service or local courier'), 'An Post');
    fireEvent.changeText(ui.getByPlaceholderText('6.50'), '5');
    const save = ui.getByText('Create option');
    fireEvent.press(save);
    fireEvent.press(save);
    // Closed now, the form would be emptied again by the late answer.
    fireEvent.press(ui.getByTestId('shipping-cancel'));
    expect(ui.getByDisplayValue('An Post')).toBeTruthy();
    await act(async () => { finish({ data: { id: 7 } }); });
    expect(createMarketplaceShippingOption).toHaveBeenCalledTimes(1);
  });

  it('uses the tenant currency when creating a shipping option', async () => {
    mockTenantCurrency = 'JPY';
    jest.mocked(createMarketplaceShippingOption).mockResolvedValue({ data: { id: 7 } } as never);

    const { getByPlaceholderText, getByTestId, getByText } = render(<MarketplaceShippingOptionsRoute />);

    fireEvent.press(getByTestId('shipping-add'));
    fireEvent.changeText(getByPlaceholderText('Postal service or local courier'), 'Japan Post');
    fireEvent.changeText(getByPlaceholderText('6.50'), '500');
    fireEvent.press(getByText('Create option'));

    await waitFor(() => expect(createMarketplaceShippingOption).toHaveBeenCalledWith(
      expect.objectContaining({ currency: 'JPY' }),
    ));
  });

  it('formats zero-decimal shipping prices without forced decimals', async () => {
    jest.mocked(getMarketplaceShippingOptions).mockResolvedValue({
      data: [{
        id: 4,
        courier_name: 'Japan Post',
        price: 500,
        currency: 'JPY',
        estimated_days: 2,
        is_default: false,
        is_active: true,
      }],
    } as never);

    const { findByText, queryByText } = render(<MarketplaceShippingOptionsRoute />);

    expect(await findByText('Japan Post')).toBeTruthy();
    expect(await findByText(/500/)).toBeTruthy();
    expect(queryByText(/500\.00/)).toBeNull();
  });

  /** Finding 134: the form was offered, and only failed once it was filled in. */
  it('says that shipping is switched off instead of offering the form', () => {
    mockShipping = false;
    const ui = render(<MarketplaceShippingOptionsRoute />);

    expect(ui.getByText('shipping.offTitle')).toBeTruthy();
    expect(ui.queryByPlaceholderText('Postal service or local courier')).toBeNull();
    expect(getMarketplaceShippingOptions).not.toHaveBeenCalled();
  });

  /** Finding 135: the checkout refuses a price in another currency, so none can be chosen. */
  it('offers no choice of currency, and moves an old option to the community currency', async () => {
    jest.mocked(getMarketplaceShippingOptions).mockResolvedValue({
      data: [{ id: 4, courier_name: 'An Post', price: 5, currency: 'USD', estimated_days: 2, is_default: true }],
    } as never);
    jest.mocked(updateMarketplaceShippingOption).mockResolvedValue({ data: { id: 4 } } as never);
    const ui = render(<MarketplaceShippingOptionsRoute />);

    fireEvent.press(await ui.findByText('owner.edit'));
    expect(ui.queryByText('GBP')).toBeNull();
    fireEvent.press(ui.getByText('shipping.update'));
    await waitFor(() => expect(updateMarketplaceShippingOption).toHaveBeenCalledWith(4, expect.objectContaining({ currency: 'EUR' })));
  });

  it('asks for whole days', async () => {
    const ui = render(<MarketplaceShippingOptionsRoute />);
    fireEvent.press(ui.getByTestId('shipping-add'));
    fireEvent.changeText(ui.getByPlaceholderText('Postal service or local courier'), 'Courier');
    fireEvent.changeText(ui.getByPlaceholderText('6.50'), '4,50');
    fireEvent.changeText(ui.getByPlaceholderText('3'), '1.5');
    fireEvent.press(ui.getByText('Create option'));
    expect(createMarketplaceShippingOption).not.toHaveBeenCalled();

    fireEvent.changeText(ui.getByPlaceholderText('3'), '2');
    fireEvent.press(ui.getByText('Create option'));
    await waitFor(() => expect(createMarketplaceShippingOption).toHaveBeenCalledWith(expect.objectContaining({ price: 4.5, estimated_days: 2 })));
  });

  it('offers to try again when the options could not be loaded', async () => {
    jest.mocked(getMarketplaceShippingOptions).mockRejectedValue(new ApiResponseError(429, 'Slow down'));
    const ui = render(<MarketplaceShippingOptionsRoute />);
    expect(await ui.findByTestId('marketplace-shipping-error')).toBeTruthy();
  });
});
