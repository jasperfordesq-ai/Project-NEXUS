// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';

jest.mock('expo-crypto', () => {
  let sequence = 0;
  return { randomUUID: jest.fn(() => `photo-${++sequence}`) };
});

let mockParams: Record<string, string> = {};
let mockTenantCurrency = 'EUR';
// The server's per-community decision on the AI description buttons; see beforeEach.
let mockAiDescriptions: { marketplace?: boolean } | undefined = { marketplace: true };
let mockUserId = 41;

// Stable references so screens that put `show` in a useCallback/useEffect
// dependency array don't re-run their effects on every render.
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn(() => false) },
  useLocalSearchParams: () => mockParams,
}));

jest.mock('react-i18next', () => {
  const words = { marketplace: require('../../locales/en/marketplace.json'), common: require('../../locales/en/common.json') } as Record<string, unknown>;
  const t = (key: string, options: Record<string, unknown> = {}) => {
    const [namespace, path] = key.includes(':') ? key.split(':') : ['marketplace', key];
    const find = (catalogue: unknown) => path.split('.').reduce<unknown>((part, name) => (part as Record<string, unknown> | undefined)?.[name], catalogue);
    const text = find(words[namespace]) ?? find(words.common);
    return typeof text === 'string' ? text.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => String(options[name])) : key;
  };
  const i18n = { language: 'en' };
  return { useTranslation: () => ({ t, i18n }) };
});

jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { id: 7, slug: 'demo', currency: mockTenantCurrency, ai_descriptions: mockAiDescriptions }, hasFeature: () => true, hasModule: () => true }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: mockUserId } }) }));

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
jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
  MediaTypeOptions: { Images: 'Images', Videos: 'Videos' },
}));
jest.mock('@/lib/haptics', () => ({
  selectionAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success' },
  impactAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' },
}));
jest.mock('@/lib/marketplaceListingOperation', () => ({
  reserveMarketplaceListingOperation: jest.fn().mockResolvedValue({ storageKey: 'marketplace-op', key: 'marketplace-create-key', createdAt: 1 }),
  completeMarketplaceListingOperation: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/lib/creationDraftStore', () => ({
  saveCreationDraft: jest.fn().mockResolvedValue(true),
  loadCreationDraft: jest.fn().mockResolvedValue(null),
  clearCreationDraft: jest.fn().mockResolvedValue(true),
}));
const mockGuard = jest.fn();
jest.mock('@/lib/hooks/useUnsavedChangesGuard', () => ({ useUnsavedChangesGuard: (options: unknown) => mockGuard(options) }));

jest.mock('@/lib/api/marketplace', () => ({
  createMarketplaceListing: jest.fn(),
  generateMarketplaceDescription: jest.fn(),
  getMarketplaceCategories: jest.fn().mockResolvedValue({ data: [] }),
  getMarketplaceCategoryTemplate: jest.fn().mockResolvedValue({ data: { fields: [] } }),
  getMarketplaceListing: jest.fn(),
  getMarketplaceSettings: jest.fn(),
  reorderMarketplaceImages: jest.fn(),
  updateMarketplaceListing: jest.fn(),
  deleteMarketplaceListingImage: jest.fn(),
  deleteMarketplaceVideo: jest.fn(),
  uploadMarketplaceImages: jest.fn(),
  uploadMarketplaceVideo: jest.fn(),
}));

import NewMarketplaceListingRoute from './new-marketplace-listing';
import { useAppToast } from '@/components/ui/AppToast';
import {
  completeMarketplaceListingOperation,
  reserveMarketplaceListingOperation,
} from '@/lib/marketplaceListingOperation';
import {
  createMarketplaceListing,
  deleteMarketplaceListingImage,
  generateMarketplaceDescription,
  getMarketplaceCategories,
  getMarketplaceCategoryTemplate,
  getMarketplaceListing,
  getMarketplaceSettings,
  reorderMarketplaceImages,
  updateMarketplaceListing,
  uploadMarketplaceImages,
  uploadMarketplaceVideo,
} from '@/lib/api/marketplace';

import { ApiResponseError } from '@/lib/api/client';
import { clearCreationDraft, loadCreationDraft, saveCreationDraft } from '@/lib/creationDraftStore';
import { marketplaceVersion } from '@/lib/marketplace/marketplaceChanges';
import { forgetMarketplaceSettings } from '@/lib/marketplace/useMarketplaceSettings';

const mockShowToast = useAppToast().show as jest.Mock;

const ALL_ON = {
  card_payments: true, free_items: true, shipping: true, community_delivery: true, business_sellers: true,
  hybrid_pricing: true, promotions: true, moderation: false, max_images: 20,
};
const settle = () => act(async () => {});
const TITLE = 'For example: oak bookcase';
const DETAILS = 'Size, age, anything that is worn or missing';

/** An item as the server sends it to its owner. */
const savedItem = (over: Record<string, unknown> = {}) => ({
  data: {
    id: 42, title: 'Garden shears', tagline: null, description: 'Lightly used shears with clean blades.',
    price: 12.5, price_currency: 'EUR', price_type: 'fixed', time_credit_price: null, condition: 'good', quantity: 1,
    inventory_count: 1, low_stock_threshold: 5, is_oversold_protected: true, location: null, delivery_method: 'pickup',
    seller_type: 'private', status: 'active', moderation_status: 'approved', image: null, image_count: 0, images: [], video_url: null,
    category: null, user: null, is_saved: false, is_own: true, is_promoted: false, views_count: 0, saves_count: 0,
    created_at: '2026-05-01T00:00:00Z', latitude: null, longitude: null, shipping_available: false, local_pickup: true,
    template_data: null, ...over,
  },
}) as never;
const sentCreate = () => jest.mocked(createMarketplaceListing).mock.calls[0]?.[0];
const sentUpdate = () => jest.mocked(updateMarketplaceListing).mock.calls[0]?.[1];

/** Like the server: a new photo goes last, and the answer lists every photo of the item in order. */
function photosOnServer(...ids: number[]) {
  let next = 100;
  const all = () => ({ data: ids.map((id) => ({ id })) }) as never;
  jest.mocked(uploadMarketplaceImages).mockImplementation(async () => { ids.push(next++); return all(); });
  return all;
}

describe('NewMarketplaceListingRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockTenantCurrency = 'EUR';
    mockAiDescriptions = { marketplace: true };
    mockUserId = 41;
    forgetMarketplaceSettings();
    jest.mocked(getMarketplaceSettings).mockResolvedValue({ data: ALL_ON } as never);
    jest.mocked(loadCreationDraft).mockResolvedValue(null);
    jest.mocked(getMarketplaceCategories).mockResolvedValue({ data: [] } as never);
    jest.mocked(getMarketplaceCategoryTemplate).mockResolvedValue({ data: { fields: [] } } as never);
    jest.mocked(uploadMarketplaceImages).mockReset();
    jest.mocked(uploadMarketplaceVideo).mockReset();
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockReset();
    jest.mocked(updateMarketplaceListing).mockReset();
  });

  it('starts with the photos, and never asks for map coordinates', async () => {
    const ui = render(<NewMarketplaceListingRoute />);
    await settle();
    const page = JSON.stringify(ui.toJSON());
    expect(page.indexOf('Add photos')).toBeLessThan(page.indexOf(TITLE));
    fireEvent.press(ui.getByTestId('marketplace-form-more'));
    expect(ui.queryByText(/latitude|longitude|coordinates/i)).toBeNull();
  });

  it('shows category load failure and retries without losing the draft', async () => {
    jest.mocked(getMarketplaceCategories)
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({ data: [{ id: 4, name: 'Tools', slug: 'tools', listing_count: 2 }] } as never);

    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Garden shears');

    expect(await ui.findByText('Categories could not be loaded. Try again.')).toBeTruthy();
    fireEvent.press(ui.getByText('Retry'));

    expect(await ui.findByText('Tools')).toBeTruthy();
    expect(ui.getByPlaceholderText(TITLE).props.value).toBe('Garden shears');
    expect(getMarketplaceCategories).toHaveBeenCalledTimes(2);
  });

  it('retries category fields and requires fields marked by the server', async () => {
    jest.mocked(getMarketplaceCategories).mockResolvedValueOnce({
      data: [{ id: 4, name: 'Tools', slug: 'tools', listing_count: 2 }],
    } as never);
    jest.mocked(getMarketplaceCategoryTemplate)
      .mockRejectedValueOnce(new Error('Offline'))
      .mockResolvedValueOnce({
        data: { category_id: 4, fields: [{ key: 'material', label: 'Material', type: 'text', required: true }] },
      } as never);

    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Lightly used shears.');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(ui.getByText('Fixed price'));
    fireEvent.changeText(ui.getByPlaceholderText('0.00'), '12');
    fireEvent.press(await ui.findByText('Tools'));

    expect(await ui.findByText('The questions for this category could not be loaded. Try again.')).toBeTruthy();
    fireEvent.press(ui.getByText('Retry'));
    expect(await ui.findByText('Material *')).toBeTruthy();

    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
      description: 'Still needed: category questions.',
      variant: 'warning',
    })));
    expect(createMarketplaceListing).not.toHaveBeenCalled();
  });

  it.each([
    ['the server sends no ai_descriptions object', undefined],
    ['the marketplace flag is missing', {}],
    ['the marketplace flag is false', { marketplace: false }],
  ])('hides the AI description button when %s', async (_label, flags) => {
    mockAiDescriptions = flags;
    const ui = render(<NewMarketplaceListingRoute />);
    // Let the form finish loading before asserting what is absent from it.
    expect(await ui.findByText('Handing it over')).toBeTruthy();
    expect(ui.queryByText('Generate with AI')).toBeNull();
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Garden shears');
    expect(ui.queryByText('Generate with AI')).toBeNull();
    expect(generateMarketplaceDescription).not.toHaveBeenCalled();
  });

  it('generates a marketplace description from the backend AI endpoint', async () => {
    jest.mocked(generateMarketplaceDescription).mockResolvedValue({
      data: { description: 'Generated mobile marketplace description.' },
    } as never);

    const { findByDisplayValue, getByPlaceholderText, getByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.changeText(getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.press(getByText('Generate with AI'));

    await waitFor(() => {
      expect(generateMarketplaceDescription).toHaveBeenCalledWith({
        title: 'Garden shears',
        category: undefined,
        condition: 'good',
      });
    });
    expect(await findByDisplayValue('Generated mobile marketplace description.')).toBeTruthy();
  });

  it('preserves description edits made while generation is pending', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(generateMarketplaceDescription).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.press(ui.getByText('Generate with AI'));
    await waitFor(() => expect(generateMarketplaceDescription).toHaveBeenCalled());
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'My newer description');
    await act(async () => { finish({ data: { description: 'Generated earlier' } }); });
    expect(ui.getByPlaceholderText(DETAILS).props.value).toBe('My newer description');
  });

  it('sends the selected marketplace currency when creating a listing', async () => {
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 88 } } as never);

    const { getByPlaceholderText, getByTestId, getByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.changeText(getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.changeText(getByPlaceholderText(DETAILS), 'Lightly used shears with clean blades.');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(getByText('Fixed price'));
    fireEvent.changeText(getByPlaceholderText('0.00'), '12.50');
    fireEvent.press(getByTestId('marketplace-form-more'));
    fireEvent.press(getByText('USD'));
    fireEvent.press(getByText('Publish'));

    await waitFor(() => {
      expect(createMarketplaceListing).toHaveBeenCalledWith(expect.objectContaining({
        price: 12.5,
        price_currency: 'USD',
      }), 'marketplace-create-key');
    });
    expect(reserveMarketplaceListingOperation).toHaveBeenCalledWith(expect.stringContaining('Garden shears'));
    expect(completeMarketplaceListingOperation).toHaveBeenCalledWith(expect.objectContaining({ key: 'marketplace-create-key' }));
  });

  /**
   * 🔴 Marketplace moderation is ON by default, so a published listing is not live yet.
   * The server says so in `meta.notice`; this screen used to throw it away and take the
   * seller to the listing with no hint that nobody else could see it.
   */
  it('tells the seller when the listing still needs a moderator', async () => {
    jest.mocked(createMarketplaceListing).mockResolvedValue({
      data: { id: 90 },
      meta: { notice: 'Your listing is waiting for a moderator.' },
    } as never);

    const { getByPlaceholderText, getByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.changeText(getByPlaceholderText(TITLE), 'Drying rack');
    fireEvent.changeText(getByPlaceholderText(DETAILS), 'Solid beech, folds flat for storage.');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(getByText('Fixed price'));
    fireEvent.changeText(getByPlaceholderText('0.00'), '12');
    fireEvent.press(getByText('Publish'));

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        description: 'Your listing is waiting for a moderator.',
      }));
    });
  });

  it('stays quiet when the listing went live immediately', async () => {
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 91 }, meta: null } as never);

    const { getByPlaceholderText, getByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.changeText(getByPlaceholderText(TITLE), 'Drying rack');
    fireEvent.changeText(getByPlaceholderText(DETAILS), 'Solid beech, folds flat for storage.');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(getByText('Fixed price'));
    fireEvent.changeText(getByPlaceholderText('0.00'), '12');
    fireEvent.press(getByText('Publish'));

    await waitFor(() => expect(createMarketplaceListing).toHaveBeenCalled());
    expect(mockShowToast).not.toHaveBeenCalled();
  });

  it('uses the tenant payment currency for a new listing by default', async () => {
    mockTenantCurrency = 'JPY';
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 89 } } as never);

    const { getByPlaceholderText, getByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.changeText(getByPlaceholderText(TITLE), 'Vintage lamp');
    fireEvent.changeText(getByPlaceholderText(DETAILS), 'Working lamp in good condition.');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(getByText('Fixed price'));
    fireEvent.changeText(getByPlaceholderText('0.00'), '2500');
    fireEvent.press(getByText('Publish'));

    await waitFor(() => {
      expect(createMarketplaceListing).toHaveBeenCalledWith(expect.objectContaining({
        price: 2500,
        price_currency: 'JPY',
      }), 'marketplace-create-key');
    });
  });

  it('serializes same-frame publish presses into one create request', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(createMarketplaceListing).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Garden fork');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'A sturdy garden fork in good condition.');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(ui.getByText('Fixed price'));
    fireEvent.changeText(ui.getByPlaceholderText('0.00'), '15');

    fireEvent.press(ui.getByText('Publish'));
    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(createMarketplaceListing).toHaveBeenCalledTimes(1));
    await act(async () => { finish({ data: { id: 92 } }); });
  });

  it('does not navigate a replacement account when an earlier create finishes', async () => {
    let finish!: (value: unknown) => void;
    jest.mocked(createMarketplaceListing).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }) as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Old account item');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'This belongs only to the original account.');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(ui.getByText('Fixed price'));
    fireEvent.changeText(ui.getByPlaceholderText('0.00'), '5');
    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(createMarketplaceListing).toHaveBeenCalledTimes(1));

    mockUserId = 99;
    ui.rerender(<NewMarketplaceListingRoute />);
    await act(async () => { finish({ data: { id: 93 } }); });

    expect(completeMarketplaceListingOperation).toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('blocks paid listings without a positive price before calling the API', async () => {
    const { getByPlaceholderText, getByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.changeText(getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.changeText(getByPlaceholderText(DETAILS), 'Lightly used shears with clean blades.');
    // The form defaults to Free (Freecycle); a paid listing has to be chosen before the price rule applies.
    fireEvent.press(getByText('Fixed price'));
    fireEvent.press(getByText('Publish'));

    await waitFor(() => {
      expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({
        description: 'Still needed: price.',
        variant: 'warning',
      }));
    });
    expect(createMarketplaceListing).not.toHaveBeenCalled();
  });

  /**
   * A borrow & lend listing is never for sale. The API refuses a cash or time-credit
   * price on it and refuses posting, so the form must not ask for either and must send
   * `price: null`, no time credits, the loan terms, and a collection delivery method.
   */
  it('creates a lend listing from the borrow route with no price and collection-only delivery', async () => {
    mockParams = { price_type: 'lend' };
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 91 } } as never);

    const { getByPlaceholderText, getByText, getAllByText, queryByPlaceholderText, queryByText } = render(<NewMarketplaceListingRoute />);

    expect(getAllByText('Lend something').length).toBeGreaterThan(0);
    expect(queryByPlaceholderText('0.00')).toBeNull();
    expect(queryByText('Time credits')).toBeNull();
    expect(queryByText('Shipping')).toBeNull();
    expect(getByText(/they cannot be posted/)).toBeTruthy();

    fireEvent.changeText(getByPlaceholderText('What are you lending?'), 'Cordless drill');
    fireEvent.changeText(getByPlaceholderText(DETAILS), 'Two batteries and a charger included.');
    fireEvent.changeText(getByPlaceholderText('How long it can be borrowed, any deposit, and how to return it.'), 'Up to a week; please return it charged.');
    fireEvent.press(getByText('Publish'));

    await waitFor(() => {
      expect(createMarketplaceListing).toHaveBeenCalledWith(expect.objectContaining({
        price_type: 'lend',
        price: null,
        time_credit_price: null,
        loan_terms: 'Up to a week; please return it charged.',
        delivery_method: 'pickup',
        shipping_available: false,
        local_pickup: true,
      }), 'marketplace-create-key');
    });
    expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({ title: 'Validation' }));
  });

  it('snaps a postable delivery choice back to collection when the type changes to lend', async () => {
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 92 } } as never);

    const { getByPlaceholderText, getByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.press(getByText('Shipping'));
    fireEvent.press(getByText('Lend it (it comes back)'));
    fireEvent.changeText(getByPlaceholderText('What are you lending?'), 'Pressure washer');
    fireEvent.changeText(getByPlaceholderText(DETAILS), 'Works on mains water.');
    fireEvent.press(getByText('Publish'));

    await waitFor(() => {
      expect(createMarketplaceListing).toHaveBeenCalledWith(expect.objectContaining({
        price_type: 'lend',
        delivery_method: 'pickup',
        shipping_available: false,
        loan_terms: null,
      }), 'marketplace-create-key');
    });
    expect(createMarketplaceListing).not.toHaveBeenCalledWith(expect.objectContaining({ price: expect.any(Number) }), expect.anything());
  });

  it('does not tell a contact-seller draft that it is missing a price', () => {
    const { getByPlaceholderText, getByText, queryByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.changeText(getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.press(getByText('Ask me about the price'));

    expect(getByText('description')).toBeTruthy();
    expect(queryByText('price, description')).toBeNull();
  });

  it('uploads a selected listing video after creating the listing', async () => {
    jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync).mockResolvedValue({ granted: true } as never);
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///tmp/demo.mp4', fileName: 'demo.mp4', mimeType: 'video/mp4', fileSize: 1024 }],
    } as never);
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 77 } } as never);
    jest.mocked(uploadMarketplaceVideo).mockResolvedValue({ data: { video_url: '/uploads/marketplace/demo.mp4' } } as never);

    const { getByPlaceholderText, getByTestId, getByText } = render(<NewMarketplaceListingRoute />);

    fireEvent.changeText(getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.changeText(getByPlaceholderText(DETAILS), 'Lightly used shears with clean blades.');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(getByText('Fixed price'));
    fireEvent.changeText(getByPlaceholderText('0.00'), '12.50');
    fireEvent.press(getByTestId('marketplace-form-more'));
    fireEvent.press(getByText('Add video'));

    await waitFor(() => {
      expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({
        mediaTypes: ['videos'],
      }));
    });
    expect(getByText('Selected video: demo.mp4')).toBeTruthy();

    fireEvent.press(getByText('Publish'));

    await waitFor(() => {
      expect(uploadMarketplaceVideo).toHaveBeenCalledWith(77, expect.objectContaining({
        uri: 'file:///tmp/demo.mp4',
        fileName: 'demo.mp4',
        mimeType: 'video/mp4',
      }));
    });
  });

  it('retains failed media and retries it against the saved listing without creating another listing', async () => {
    jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync).mockResolvedValue({ granted: true } as never);
    jest.mocked(ImagePicker.launchImageLibraryAsync)
      .mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/photo.jpg' }] } as never)
      .mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/demo.mp4', fileName: 'demo.mp4', mimeType: 'video/mp4', fileSize: 1024 }] } as never);
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 77 } } as never);
    photosOnServer();
    jest.mocked(uploadMarketplaceVideo).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ data: {} } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Description');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(ui.getByText('Fixed price'));
    fireEvent.changeText(ui.getByPlaceholderText('0.00'), '12');
    fireEvent.press(ui.getByText('Add photos'));
    await ui.findByLabelText('Photo 1');
    fireEvent.press(ui.getByTestId('marketplace-form-more'));
    fireEvent.press(ui.getByText('Add video'));
    await ui.findByText('Selected video: demo.mp4');
    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(uploadMarketplaceVideo).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(router.replace).not.toHaveBeenCalled();
    fireEvent.press(await ui.findByText('Retry'));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(createMarketplaceListing).toHaveBeenCalledTimes(1);
    expect(uploadMarketplaceImages).toHaveBeenCalledTimes(1);
    expect(uploadMarketplaceVideo).toHaveBeenCalledTimes(2);
    expect(jest.mocked(uploadMarketplaceVideo).mock.calls.map(call => call[0])).toEqual([77, 77]);
  });

  it('tracks each photo independently and retries only the rejected photo', async () => {
    jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync).mockResolvedValue({ granted: true } as never);
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({ canceled: false, assets: [
      { uri: 'file:///tmp/one.jpg' }, { uri: 'file:///tmp/two.jpg' },
    ] } as never);
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 78 } } as never);
    jest.mocked(uploadMarketplaceImages)
      .mockResolvedValueOnce({ data: [{ id: 1 }] } as never)
      .mockRejectedValueOnce(new Error('Invalid image'))
      .mockResolvedValueOnce({ data: [{ id: 1 }, { id: 2 }] } as never);
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ id: 78, images: [{ id: 1 }, { id: 2 }] }));
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Description');
    // The form defaults to Free (Freecycle); the price field only shows for a priced listing.
    fireEvent.press(ui.getByText('Fixed price'));
    fireEvent.changeText(ui.getByPlaceholderText('0.00'), '12');
    fireEvent.press(ui.getByText('Add photos'));
    await waitFor(() => expect(ui.getAllByLabelText(/^Photo \d/)).toHaveLength(2));
    fireEvent.press(ui.getByText('Publish'));
    fireEvent.press(await ui.findByText('Retry'));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(createMarketplaceListing).toHaveBeenCalledTimes(1);
    expect(jest.mocked(uploadMarketplaceImages).mock.calls).toEqual([
      [78, ['file:///tmp/one.jpg'], expect.any(String)],
      [78, ['file:///tmp/two.jpg'], expect.any(String)],
      [78, ['file:///tmp/two.jpg'], expect.any(String)],
    ]);
    const calls = jest.mocked(uploadMarketplaceImages).mock.calls;
    expect(calls[1][2]).toBe(calls[2][2]);
    expect(calls[0][2]).not.toBe(calls[1][2]);
  });

  /*
    AWID accessibility report, Oct 2026, point 6: blind members could not be told what a
    marketplace photo shows. Each photo now has its own description box; a new photo's
    description travels with its upload, a saved photo's with the listing update.
  */
  it('sends each new photo with the description written for it', async () => {
    jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync).mockResolvedValue({ granted: true } as never);
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValueOnce({ canceled: false, assets: [
      { uri: 'file:///tmp/one.jpg' }, { uri: 'file:///tmp/two.jpg' },
    ] } as never);
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 78 } } as never);
    photosOnServer();
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Garden shears');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Description');
    fireEvent.press(ui.getByText('Fixed price'));
    fireEvent.changeText(ui.getByPlaceholderText('0.00'), '12');
    fireEvent.press(ui.getByText('Add photos'));
    await waitFor(() => expect(ui.getAllByLabelText(/^Describe photo/)).toHaveLength(2));
    fireEvent.changeText(ui.getAllByLabelText(/^Describe photo/)[0], '  Shears with red handles  ');
    // The preview is described by what the seller wrote.
    expect(ui.getByLabelText('Shears with red handles')).toBeTruthy();
    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(jest.mocked(uploadMarketplaceImages).mock.calls).toEqual([
      [78, ['file:///tmp/one.jpg'], expect.any(String), ['Shears with red handles']],
      [78, ['file:///tmp/two.jpg'], expect.any(String)],
    ]);
  });

  it('loads a saved photo description and sends the change with the update', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ id: 42, images: [ { id: 5, url: 'https://example.test/shears.jpg', thumbnail_url: null, alt_text: 'Old words' }, { id: 6, url: 'https://example.test/blades.jpg', thumbnail_url: null, alt_text: null }, ] }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);

    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(await ui.findByDisplayValue('Old words'), 'Shears with red handles');
    fireEvent.press(ui.getByText('Save changes'));

    await waitFor(() => {
      expect(updateMarketplaceListing).toHaveBeenCalledWith(42, expect.objectContaining({
        image_alt_texts: { 5: 'Shears with red handles' },
      }));
    });
  });

  it('keeps existing edit photos visible and deletes removed server images', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ id: 42, images: [{ id: 5, url: 'https://example.test/shears.jpg', thumbnail_url: null }] }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);

    const { getByDisplayValue, getByLabelText, getByText } = render(<NewMarketplaceListingRoute />);

    await waitFor(() => {
      expect(getByDisplayValue('Garden shears')).toBeTruthy();
      expect(getByText('Cover photo')).toBeTruthy();
    });

    fireEvent.press(getByLabelText('Remove photo'));
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => {
      expect(deleteMarketplaceListingImage).toHaveBeenCalledWith(42, 5);
    });
  });

  it('resolves relative existing image URLs in the edit preview', async () => {
    mockParams = { id: '44' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ id: 44, images: [{ id: 8, url: '/uploads/marketplace/shears.jpg', thumbnail_url: null }] }));

    const { getByLabelText } = render(<NewMarketplaceListingRoute />);

    await waitFor(() => {
      const image = getByLabelText(/^Photo \d/);
      expect(JSON.stringify(image.props)).toContain('https://api.project-nexus.ie/uploads/marketplace/shears.jpg');
    });
  });

  it('adds new photos to an edited listing without dropping existing media', async () => {
    mockParams = { id: '43' };
    jest.mocked(ImagePicker.requestMediaLibraryPermissionsAsync).mockResolvedValue({ granted: true } as never);
    jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({
      canceled: false,
      assets: [{ uri: 'file:///tmp/new-photo.jpg' }],
    } as never);
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ id: 43, images: [{ id: 7, url: 'https://example.test/current.jpg', thumbnail_url: null }] }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 43 } } as never);
    photosOnServer(7);

    const { getByText, getAllByLabelText } = render(<NewMarketplaceListingRoute />);

    await waitFor(() => expect(getByText('Cover photo')).toBeTruthy());
    fireEvent.press(getByText('Add photos'));

    await waitFor(() => {
      expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({
        mediaTypes: ['images'],
        selectionLimit: 19,
      }));
    });
    // Wait for the picked photo to join the form before saving.
    await waitFor(() => expect(getAllByLabelText('Remove photo')).toHaveLength(2));

    fireEvent.press(getByText('Save changes'));

    await waitFor(() => {
      expect(uploadMarketplaceImages).toHaveBeenCalledWith(43, ['file:///tmp/new-photo.jpg'], expect.any(String));
    });
    expect(deleteMarketplaceListingImage).not.toHaveBeenCalled();
  });

  /* ---- Rebuilt form, 26 Dec 2026 (findings 75-100) ---- */

  const pickPhotos = (...uris: string[]) => jest.mocked(ImagePicker.launchImageLibraryAsync)
    .mockResolvedValueOnce({ canceled: false, assets: uris.map((uri) => ({ uri })) } as never);

  it('gives away exactly one item unless told otherwise', async () => {
    mockParams = { price_type: 'free' };
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 5 } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    expect(ui.getAllByText('Give something away').length).toBeGreaterThan(0);
    // The door already said how it is offered, so the question is not asked again.
    expect(ui.queryByTestId('marketplace-form-price')).toBeNull();
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Bookcase');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Oak.');
    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(createMarketplaceListing).toHaveBeenCalled());
    expect(sentCreate()).toMatchObject({ price_type: 'free', price: 0, quantity: 1, inventory_count: 1, status: 'active' });
    expect(sentCreate()).not.toHaveProperty('latitude');
  });

  it('offers "I will not run out" only for something sold, under More options', async () => {
    const ui = render(<NewMarketplaceListingRoute />);
    await settle();
    fireEvent.press(ui.getByTestId('marketplace-form-more'));
    expect(ui.queryByText('I will not run out')).toBeNull();
    fireEvent.press(ui.getByTestId('marketplace-form-price-fixed'));
    expect(ui.getByText('I will not run out')).toBeTruthy();
  });

  it('sells for time credits alone', async () => {
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 6 } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Bookcase');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Oak.');
    fireEvent.press(ui.getByTestId('marketplace-form-price-time_credits'));
    fireEvent.changeText(ui.getByLabelText('Time credits'), '2,5');
    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(createMarketplaceListing).toHaveBeenCalled());
    expect(sentCreate()).toMatchObject({ price_type: 'fixed', price: null, time_credit_price: 2.5 });
  });

  it('offers only what the community has switched on', async () => {
    jest.mocked(getMarketplaceSettings).mockResolvedValue({ data: {
      ...ALL_ON, free_items: false, shipping: false, community_delivery: false, business_sellers: false, max_images: 3, moderation: true,
    } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    await settle();
    expect(ui.queryByTestId('marketplace-form-price-free')).toBeNull();
    expect(ui.queryByTestId('marketplace-form-delivery')).toBeNull();
    fireEvent.press(ui.getByTestId('marketplace-form-more'));
    expect(ui.queryByTestId('marketplace-form-seller-type')).toBeNull();
    pickPhotos('file:///tmp/one.jpg');
    fireEvent.press(ui.getByTestId('marketplace-add-photos'));
    await ui.findByText(/1\/3 photos/);
    expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({ selectionLimit: 3 }));
    // Opening the system photo picker needs no permission, so none is asked for.
    expect(ImagePicker.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Bookcase');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Oak.');
    fireEvent.changeText(ui.getByLabelText('Price'), '5');
    expect(ui.getByText('The community team looks at it before other members can see it.')).toBeTruthy();
  });

  it('names everything that is missing, by the footer and beside each field', async () => {
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.press(ui.getByTestId('marketplace-form-price-fixed'));
    expect(ui.getByText('title, description, price')).toBeTruthy();
    expect(ui.queryByText('This is needed.')).toBeNull();
    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(ui.getAllByText('This is needed.')).toHaveLength(2));
    expect(ui.getByText('Enter a price above zero.')).toBeTruthy();
    expect(createMarketplaceListing).not.toHaveBeenCalled();
  });

  it('saves a draft with only a title and a description', async () => {
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 7 } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Bookcase');
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Oak.');
    fireEvent.press(ui.getByTestId('marketplace-form-price-fixed'));
    fireEvent.press(ui.getByText('Save as draft'));
    await waitFor(() => expect(createMarketplaceListing).toHaveBeenCalled());
    expect(sentCreate()).toMatchObject({ status: 'draft', price: null });
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Draft saved' })));
  });

  it('publishes a saved draft from the edit page', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ status: 'draft' }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.press(await ui.findByText('Publish'));
    await waitFor(() => expect(updateMarketplaceListing).toHaveBeenCalled());
    expect(sentUpdate()).toMatchObject({ status: 'active' });
  });

  it('sends only what was changed, never the state, and shows what the server answers', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ location: 'Galway', time_credit_price: 2 }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 }, meta: { notice: 'It waits for approval again.' } } as never);
    const before = marketplaceVersion();
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(await ui.findByDisplayValue('Garden shears'), 'Hedge shears');
    fireEvent.press(ui.getByText('Save changes'));
    await waitFor(() => expect(updateMarketplaceListing).toHaveBeenCalled());
    expect(sentUpdate()).toEqual({ title: 'Hedge shears', description: 'Lightly used shears with clean blades.' });
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'It waits for approval again.' })));
    expect(marketplaceVersion()).toBeGreaterThan(before);
  });

  it('lets an item that has all been claimed be edited, without putting it back in stock', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ price: 0, price_type: 'free', inventory_count: 0 }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.changeText(await ui.findByDisplayValue('Garden shears'), 'Hedge shears');
    fireEvent.press(ui.getByText('Save changes'));
    await waitFor(() => expect(updateMarketplaceListing).toHaveBeenCalled());
    expect(sentUpdate()).not.toHaveProperty('inventory_count');
  });

  it('says so when the item cannot be loaded, and tries again', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(savedItem());
    const ui = render(<NewMarketplaceListingRoute />);
    expect(await ui.findByTestId('marketplace-form-error')).toBeTruthy();
    // An empty form here could be saved over the real item.
    expect(ui.queryByText('Save changes')).toBeNull();
    fireEvent.press(ui.getByText('Retry'));
    expect(await ui.findByDisplayValue('Garden shears')).toBeTruthy();
  });

  it('puts another photo first and sends the new order once every photo is there', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ images: [
      { id: 5, url: 'https://example.test/a.jpg', thumbnail_url: null, alt_text: null },
      { id: 6, url: 'https://example.test/b.jpg', thumbnail_url: null, alt_text: null },
    ] }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);
    photosOnServer(5, 6);
    const ui = render(<NewMarketplaceListingRoute />);
    await ui.findByDisplayValue('Garden shears');
    pickPhotos('file:///tmp/new.jpg', 'file:///tmp/newer.jpg');
    fireEvent.press(ui.getByTestId('marketplace-add-photos'));
    fireEvent.press(await ui.findByTestId('marketplace-photo-cover-3'));
    fireEvent.press(ui.getByLabelText('Move photo 2 down'));
    fireEvent.press(ui.getByText('Save changes'));
    // The two new photos are 100 and 101; the first of them was put in front.
    await waitFor(() => expect(reorderMarketplaceImages).toHaveBeenCalledWith(42, [100, 6, 5, 101]));
  });

  it('asks which photos the server holds before it tries the order again', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ images: [{ id: 5 }, { id: 6 }] }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);
    jest.mocked(reorderMarketplaceImages).mockRejectedValueOnce(new Error('Photos changed'));
    const ui = render(<NewMarketplaceListingRoute />);
    await ui.findByDisplayValue('Garden shears');
    fireEvent.press(ui.getByTestId('marketplace-photo-cover-2'));
    fireEvent.press(ui.getByText('Save changes'));
    await ui.findByText('Retry');
    // Meanwhile photo 5 was removed and photo 8 added on the website.
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ images: [{ id: 8 }, { id: 6 }] }));
    fireEvent.press(ui.getByText('Retry'));
    await waitFor(() => expect(reorderMarketplaceImages).toHaveBeenLastCalledWith(42, [6, 8]));
  });

  it('counts a photo that is already gone as removed, but not one that could not be removed', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ images: [{ id: 5, url: 'https://example.test/a.jpg' }] }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);
    jest.mocked(deleteMarketplaceListingImage)
      .mockRejectedValueOnce(new ApiResponseError(500, 'Broken'))
      .mockRejectedValueOnce(new ApiResponseError(404, 'Not found'));
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.press(await ui.findByLabelText('Remove photo'));
    fireEvent.press(ui.getByText('Save changes'));
    fireEvent.press(await ui.findByText('Retry'));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(deleteMarketplaceListingImage).toHaveBeenCalledTimes(2);
  });

  it('goes back to the page the edit was opened from, and says that it was saved', async () => {
    mockParams = { id: '42' };
    jest.mocked(router.canGoBack).mockReturnValueOnce(true);
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem());
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    await ui.findByDisplayValue('Garden shears');
    fireEvent.press(ui.getByText('Save changes'));
    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(router.replace).not.toHaveBeenCalled();
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });

  it('does not say an edit was saved when its photos were not', async () => {
    mockParams = { id: '42' };
    jest.mocked(router.canGoBack).mockReturnValueOnce(true);
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ images: [{ id: 5, url: 'https://example.test/a.jpg' }] }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);
    jest.mocked(deleteMarketplaceListingImage).mockRejectedValueOnce(new ApiResponseError(500, 'Broken'));
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.press(await ui.findByLabelText('Remove photo'));
    fireEvent.press(ui.getByText('Save changes'));
    // It goes back to where the edit was opened, not always to the item.
    fireEvent.press(await ui.findByText('Done'));
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(mockShowToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
  });

  it('warns that posting needs the currency of the community', async () => {
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.press(ui.getByText('Fixed price'));
    fireEvent.press(ui.getByText('Shipping'));
    expect(ui.queryByText(/^Sending is charged in EUR here/)).toBeNull();
    fireEvent.press(ui.getByTestId('marketplace-form-more'));
    fireEvent.press(ui.getByText('GBP'));
    expect(ui.getByText(/^Sending is charged in EUR here/)).toBeTruthy();
    fireEvent.press(ui.getByText('Local pickup'));
    expect(ui.queryByText(/^Sending is charged in EUR here/)).toBeNull();
  });

  it('leaves the photo order alone when nobody moved one', async () => {
    mockParams = { id: '42' };
    jest.mocked(getMarketplaceListing).mockResolvedValue(savedItem({ images: [{ id: 5, url: 'https://example.test/a.jpg', thumbnail_url: null }] }));
    jest.mocked(updateMarketplaceListing).mockResolvedValue({ data: { id: 42 } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    await ui.findByDisplayValue('Garden shears');
    fireEvent.press(ui.getByText('Save changes'));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(reorderMarketplaceImages).not.toHaveBeenCalled();
  });

  it('brings back unfinished text, and can start again', async () => {
    jest.mocked(loadCreationDraft).mockResolvedValue({ title: 'Half a bookcase', price: 'fixed' } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    expect(await ui.findByTestId('marketplace-form-restored')).toBeTruthy();
    expect(ui.getByPlaceholderText(TITLE).props.value).toBe('Half a bookcase');
    fireEvent.press(ui.getByText('Start again'));
    expect(ui.getByPlaceholderText(TITLE).props.value).toBe('');
    expect(ui.queryByTestId('marketplace-form-restored')).toBeNull();
  });

  it('keeps the text while typing, asks before leaving, and forgets it once published', async () => {
    jest.mocked(createMarketplaceListing).mockResolvedValue({ data: { id: 8 } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    await settle();
    expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: false }));
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Bookcase');
    expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: true, hasSaved: false }));
    await waitFor(() => expect(saveCreationDraft).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 7, userId: 41, contextId: 'marketplace-item-new' }), expect.objectContaining({ title: 'Bookcase' })));
    fireEvent.changeText(ui.getByPlaceholderText(DETAILS), 'Oak.');
    fireEvent.press(ui.getByText('Publish'));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect(clearCreationDraft).toHaveBeenCalled();
    expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ hasSaved: true }));
  });

  it('names the category for the AI description', async () => {
    jest.mocked(getMarketplaceCategories).mockResolvedValue({ data: [{ id: 4, name: 'Tools', slug: 'tools', listing_count: 2 }] } as never);
    jest.mocked(generateMarketplaceDescription).mockResolvedValue({ data: { description: 'Words.' } } as never);
    const ui = render(<NewMarketplaceListingRoute />);
    fireEvent.press(await ui.findByText('Tools'));
    expect(ui.getByTestId('marketplace-form-category-4').props.accessibilityState).toMatchObject({ selected: true });
    fireEvent.changeText(ui.getByPlaceholderText(TITLE), 'Shears');
    fireEvent.press(ui.getByText('Generate with AI'));
    await waitFor(() => expect(generateMarketplaceDescription).toHaveBeenCalledWith({ title: 'Shears', category: 'Tools', condition: 'good' }));
    await settle();
  });
});
