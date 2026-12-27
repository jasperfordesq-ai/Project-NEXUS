// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('@react-native-community/datetimepicker', () => {
  const { View } = require('react-native');
  return (props: object) => <View {...props} />;
});

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
}));

jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'Images' },
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'common:back': 'Back',
        'common:errors.alertTitle': 'Error',
        'forms.validation': 'Validation',
        'merchantOnboarding.eyebrow': 'Seller setup',
        'merchantOnboarding.title': 'Seller setup',
        'merchantOnboarding.subtitle': 'Create your seller profile.',
        'merchantOnboarding.completeTitle': 'Seller setup complete',
        'merchantOnboarding.completeSubtitle': 'Your seller profile is ready.',
        'merchantOnboarding.stepLabel': `Step ${String(opts?.step ?? '')}`,
        'merchantOnboarding.sellerType.business': 'Business',
        'merchantOnboarding.sellerType.private': 'Private',
        'merchantOnboarding.businessName': 'Business name',
        'merchantOnboarding.businessNamePlaceholder': 'Your shop or organisation',
        'merchantOnboarding.displayName': 'Display name',
        'merchantOnboarding.displayNamePlaceholder': 'How buyers see you',
        'merchantOnboarding.bio': 'Seller bio',
        'merchantOnboarding.bioPlaceholder': 'What you sell and how you help.',
        'merchantOnboarding.registration': 'Business registration',
        'merchantOnboarding.registrationPlaceholder': 'Optional registration or charity number',
        'merchantOnboarding.street': 'Street',
        'merchantOnboarding.streetPlaceholder': 'Street and number',
        'merchantOnboarding.city': 'Town or city',
        'merchantOnboarding.cityPlaceholder': 'City',
        'merchantOnboarding.postalCode': 'Postal code',
        'merchantOnboarding.postalCodePlaceholder': 'Postal code',
        'merchantOnboarding.country': 'Country',
        'merchantOnboarding.countryPlaceholder': 'Country',
        'merchantOnboarding.openingHours': 'Opening hours',
        'merchantOnboarding.days.tue': 'Tuesday',
        'merchantOnboarding.days.wed': 'Wednesday',
        'merchantOnboarding.days.thu': 'Thursday',
        'merchantOnboarding.days.fri': 'Friday',
        'merchantOnboarding.days.sat': 'Saturday',
        'merchantOnboarding.days.sun': 'Sunday',
        'merchantOnboarding.open': 'Open',
        'merchantOnboarding.closed': 'Closed',
        'merchantOnboarding.openTime': 'Open time',
        'merchantOnboarding.closeTime': 'Close time',
        'merchantOnboarding.hoursOrder': `Same times: ${String(opts?.day ?? '')}`,
        'merchantOnboarding.days.mon': 'Monday',
        'merchantOnboarding.next': 'Next',
        'merchantOnboarding.complete': 'Complete setup',
      };
      return map[key] ?? key;
    },
  }),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/AppTopBar', () => {
  const { Text } = require('react-native');
  return ({ title }: { title: string }) => <Text>{title}</Text>;
});
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ hasFeature: () => true }),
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
let mockAvatar: string | null = '/uploads/avatar.jpg';
jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 9, first_name: 'Jane', last_name: 'Seller', avatar_url: mockAvatar, bio: 'Community seller' },
    displayName: 'Jane Seller',
  }),
}));
jest.mock('@/lib/utils/resolveImageUrl', () => ({
  resolveImageUrl: (value?: string | null) => value ?? null,
}));
let mockSettings = { card_payments: true, business_sellers: true };
jest.mock('@/lib/marketplace/useMarketplaceSettings', () => ({
  useMarketplaceSettings: () => ({ settings: mockSettings, isKnown: true }),
}));
jest.mock('@/lib/media/prepareImageForUpload', () => ({ prepareImageForUpload: jest.fn(async (asset: { uri: string }) => asset) }));
jest.mock('@/lib/api/marketplace', () => ({
  completeMerchantOnboarding: jest.fn(),
  getMerchantOnboardingStatus: jest.fn(),
  saveMerchantOnboardingStep1: jest.fn(),
  saveMerchantOnboardingStep2: jest.fn(),
  saveMerchantOnboardingStep3: jest.fn(),
  uploadMerchantOnboardingImage: jest.fn(),
}));

jest.mock('@/components/ui/AppToast', () => {
  // Stable references so screens that put `show` in a useCallback/useEffect
  // dependency array don't re-run their effects on every render.
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

import MarketplaceMerchantOnboardingRoute from './marketplace-merchant-onboarding';
import * as ImagePicker from 'expo-image-picker';
import { useAppToast } from '@/components/ui/AppToast';
import {
  completeMerchantOnboarding,
  getMerchantOnboardingStatus,
  saveMerchantOnboardingStep1,
  saveMerchantOnboardingStep2,
  saveMerchantOnboardingStep3,
  uploadMerchantOnboardingImage,
} from '@/lib/api/marketplace';

/** Chooses a time with the phone's own picker. */
function chooseTime(ui: ReturnType<typeof render>, field: string, time: string) {
  // An iPhone keeps the picker open until Done.
  if (!ui.queryByTestId(`hours-${field}-picker`)) fireEvent.press(ui.getByTestId(`hours-${field}-time`));
  act(() => { ui.getByTestId(`hours-${field}-picker`).props.onChange({ type: 'set' }, new Date(`2026-01-01T${time}:00Z`)); });
}

describe('MarketplaceMerchantOnboardingRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAvatar = '/uploads/avatar.jpg';
    mockSettings = { card_payments: true, business_sellers: true };
    jest.mocked(getMerchantOnboardingStatus).mockResolvedValue({
      data: { has_profile: false, onboarding_completed: false, profile: null },
    } as never);
    jest.mocked(saveMerchantOnboardingStep1).mockResolvedValue({ data: { profile: {} } } as never);
    jest.mocked(saveMerchantOnboardingStep2).mockResolvedValue({ data: { profile: {} } } as never);
  });

  it('saves editable opening hours from the location step', async () => {
    const ui = render(<MarketplaceMerchantOnboardingRoute />);
    const { getAllByText, getByPlaceholderText, getByText } = ui;

    await waitFor(() => {
      expect(getByText('Seller setup')).toBeTruthy();
    });

    fireEvent.changeText(getByPlaceholderText('Your shop or organisation'), 'Nexus Shop');
    fireEvent.press(getByText('Next'));

    await waitFor(() => {
      expect(saveMerchantOnboardingStep1).toHaveBeenCalled();
      expect(getByText('Opening hours')).toBeTruthy();
    });

    fireEvent.changeText(getByPlaceholderText('Street and number'), '1 Community Lane');
    fireEvent.changeText(getByPlaceholderText('City'), 'Cork');
    fireEvent.changeText(getByPlaceholderText('Country'), 'Ireland');
    chooseTime(ui, 'mon-open', '08:30');
    chooseTime(ui, 'mon-close', '08:30');
    fireEvent.press(getByText('Next'));
    expect(saveMerchantOnboardingStep2).not.toHaveBeenCalled();
    expect(useAppToast().show).toHaveBeenCalledWith(expect.objectContaining({ description: 'Same times: Monday' }));
    // A shop may close after midnight.
    chooseTime(ui, 'mon-close', '02:00');
    fireEvent.press(getAllByText('Closed')[0]);
    fireEvent.press(getByText('Next'));

    await waitFor(() => {
      expect(saveMerchantOnboardingStep2).toHaveBeenCalledWith({
        business_address: {
          street: '1 Community Lane',
          city: 'Cork',
          postal_code: '',
          country: 'Ireland',
        },
        opening_hours: expect.objectContaining({
          mon: { open: '08:30', close: '02:00' },
          sat: { open: '09:00', close: '18:00' },
          sun: null,
        }),
      });
    });
  });

  const savedShop = {
    seller_type: 'business',
    business_name: 'Nexus Shop',
    display_name: 'The Shop',
    bio: 'Tools',
    business_registration: '123',
    business_address: { street: '1 Lane', city: 'Cork', postal_code: '', country: 'Ireland' },
    opening_hours: { mon: null },
    avatar_url: '/shop.jpg',
    cover_image_url: null,
  };

  it('lets nothing be typed that is longer than the server keeps', async () => {
    const ui = render(<MarketplaceMerchantOnboardingRoute />);
    await ui.findByPlaceholderText('Your shop or organisation');
    const limit = (placeholder: string) => ui.getByPlaceholderText(placeholder).props.maxLength;
    expect([limit('Your shop or organisation'), limit('How buyers see you'), limit('Optional registration or charity number')]).toEqual([200, 100, 100]);
  });

  /** Older versions of the app let any text through as a time. */
  it('starts from the usual hours where the saved ones are not times', async () => {
    jest.mocked(getMerchantOnboardingStatus).mockResolvedValue({
      data: { has_profile: true, onboarding_completed: false, profile: { ...savedShop, opening_hours: { mon: { open: '9', close: '18:30' }, tue: { open: '10:00', close: '16:00' } } } },
    } as never);
    const ui = render(<MarketplaceMerchantOnboardingRoute />);
    fireEvent.press(await ui.findByText('Next'));
    await ui.findByPlaceholderText('Street and number');
    fireEvent.press(ui.getByText('Next'));
    await waitFor(() => expect(saveMerchantOnboardingStep2).toHaveBeenCalledWith(expect.objectContaining({
      opening_hours: expect.objectContaining({ mon: { open: '09:00', close: '18:00' }, tue: { open: '10:00', close: '16:00' } }),
    })));
  });

  /** Findings 32 and 103: every member can read this name. */
  it('starts the public name without the surname, and says that it is public', async () => {
    const ui = render(<MarketplaceMerchantOnboardingRoute />);

    expect((await ui.findByPlaceholderText('How buyers see you')).props.value).toBe('Jane');
    expect(ui.getByText('merchantOnboarding.displayNamePublic')).toBeTruthy();
  });

  /** Finding 57. */
  it('asks a private seller for no shop details and no picture', async () => {
    mockAvatar = null;
    const ui = render(<MarketplaceMerchantOnboardingRoute />);

    fireEvent.press(await ui.findByText('Private'));
    expect(ui.queryByPlaceholderText('Optional registration or charity number')).toBeNull();
    fireEvent.press(ui.getByText('Next'));
    await ui.findByPlaceholderText('Street and number');
    expect(ui.queryByText('Opening hours')).toBeNull();
    fireEvent.press(ui.getByText('Next'));
    await ui.findByText('merchantOnboarding.pickAvatar');
    expect(jest.mocked(saveMerchantOnboardingStep2).mock.calls[0]?.[0]).not.toHaveProperty('opening_hours');
    expect(ui.queryByText('merchantOnboarding.pickCover')).toBeNull();
    fireEvent.press(ui.getByText('Next'));
    expect(await ui.findByText('Complete setup')).toBeTruthy();
    expect(saveMerchantOnboardingStep3).not.toHaveBeenCalled();
  });

  it('offers no business choice where businesses may not sell', async () => {
    mockSettings = { card_payments: false, business_sellers: false };
    const ui = render(<MarketplaceMerchantOnboardingRoute />);

    fireEvent.press(await ui.findByText('Next'));
    expect(ui.queryByText('Business')).toBeNull();
    await waitFor(() => expect(saveMerchantOnboardingStep1).toHaveBeenCalledWith(expect.objectContaining({ seller_type: 'private' })));
  });

  /** Finding 138: the empty form could be saved over the real address and hours. */
  it('shows no form when the saved details could not be loaded', async () => {
    jest.mocked(getMerchantOnboardingStatus).mockRejectedValueOnce(new Error('offline'));
    const ui = render(<MarketplaceMerchantOnboardingRoute />);

    expect(await ui.findByTestId('marketplace-seller-setup-error')).toBeTruthy();
    expect(ui.queryByText('Next')).toBeNull();
    fireEvent.press(ui.getByText('common:buttons.retry'));
    expect(await ui.findByText('Next')).toBeTruthy();
  });

  /** Findings 136 and 137. */
  it('lets a finished seller change the details and pick pictures', async () => {
    jest.mocked(getMerchantOnboardingStatus).mockResolvedValue({
      data: { has_profile: true, onboarding_completed: true, profile: savedShop },
    } as never);
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///cover.jpg' }] } as never);
    jest.mocked(uploadMerchantOnboardingImage).mockResolvedValue({ data: { url: '/cover.jpg' } });
    const ui = render(<MarketplaceMerchantOnboardingRoute />);

    fireEvent.press(await ui.findByText('merchantOnboarding.editDetails'));
    expect(ui.getByPlaceholderText('How buyers see you').props.value).toBe('The Shop');
    fireEvent.press(ui.getByText('Next'));
    expect((await ui.findByPlaceholderText('Street and number')).props.value).toBe('1 Lane');
    fireEvent.press(ui.getByText('Next'));
    fireEvent.press(await ui.findByText('merchantOnboarding.pickCover'));
    expect(await ui.findByTestId('seller-cover-preview')).toBeTruthy();
    expect(uploadMerchantOnboardingImage).toHaveBeenCalledWith('cover_image', 'file:///cover.jpg');
    fireEvent.press(ui.getByText('Next'));
    fireEvent.press(await ui.findByText('merchantOnboarding.finishEditing'));

    expect(await ui.findByText('merchantOnboarding.editDetails')).toBeTruthy();
    expect(saveMerchantOnboardingStep3).toHaveBeenCalledWith({ avatar_url: '/shop.jpg', cover_image_url: '/cover.jpg' });
    // Finishing a second time would grant the badge and the "completed" date again.
    expect(completeMerchantOnboarding).not.toHaveBeenCalled();
  });

  /** Finding 133. */
  it.each([[true, 1], [false, 0]])('offers payment setup only where cards are taken (%s)', async (card_payments, doors) => {
    mockSettings = { card_payments, business_sellers: true };
    jest.mocked(getMerchantOnboardingStatus).mockResolvedValue({
      data: { has_profile: true, onboarding_completed: true, profile: savedShop },
    } as never);
    const ui = render(<MarketplaceMerchantOnboardingRoute />);

    await ui.findByText('merchantOnboarding.editDetails');
    expect(ui.queryAllByText('merchantOnboarding.stripeCta')).toHaveLength(doors);
  });
});
