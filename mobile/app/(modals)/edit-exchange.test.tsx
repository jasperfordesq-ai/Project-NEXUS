// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import ListingPartialSaveNotice from '@/components/exchanges/ListingPartialSaveNotice';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

const mockUseApi = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockUpdateExchange = jest.fn();
const mockGetExchange = jest.fn();
const mockSetExchangeTags = jest.fn();
const mockUploadExchangeImage = jest.fn();
const mockDeleteExchangeImage = jest.fn();
const mockGenerateExchangeDescription = jest.fn();
let mockListingCategoryId: number | null = 2;
let mockListingOwner = 1;
let mockListingHours: string | number | null = 2;
let mockListingPlace: string | null = 'Skibbereen';
let mockListingImage: string | null = null;
let mockCanGoBack = false;
let mockRouteId = '5';
let mockUserId = 1;
let mockTenantSlug = 'hour-timebank';
// The server's per-community decision on the AI description buttons; see beforeEach.
let mockAiDescriptions: { listings?: boolean } | undefined = { listings: true };
let mockListingDescription = 'Listing body with enough detail.';
let mockExperienceLabel = 'Experience';
let mockEquipmentLabel = 'Equipment';
let mockAccessibilityLabel = 'Accessibility';

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: { back: (...args: unknown[]) => mockBack(...args), replace: (...args: unknown[]) => mockReplace(...args), canGoBack: () => mockCanGoBack },
  useLocalSearchParams: () => ({ id: mockRouteId }),
  // The unsaved-changes guard replays the prevented action through `dispatch`.
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => ({
      editTitle: 'Edit Listing',
      'detail.goBack': 'Go Back',
      titleLabel: 'Title',
      description: 'Description',
      'form.serviceType': 'Service format',
      'form.location': 'Location',
      'form.locationFromProfile': 'From your profile',
      'form.skills': 'Skills',
      'form.serviceDetailsToggle': 'Optional service details',
      'form.experienceLabel': mockExperienceLabel,
      'form.equipmentLabel': mockEquipmentLabel,
      'form.accessibilityLabel': mockAccessibilityLabel,
      'form.experienceBeginner': 'Beginner-friendly',
      'form.equipmentProvidedOption': "I'll provide everything needed",
      'form.aiHelpWrite': 'Help write description',
      'form.aiGenerating': 'Writing...',
      'form.aiEnterTitleFirst': 'Enter a title first',
      'form.hoursPlaceholder': 'Enter hours',
      'validation.titleMinLength': 'Use at least 5 characters for the title.',
      'validation.descriptionMinLength': 'Use at least 20 characters for the description.',
      'validation.categoryRequired': 'Please choose a category.',
      'validation.creditsRange': 'Enter between 0.5 and 100 credits.',
      category: 'Category',
      timeCredits: 'Time Credits',
      offer: 'Offer',
      request: 'Request',
      'detail.cancel': 'Cancel',
      'detail.saveChanges': 'Save changes',
      'form.partialSaveTitle': 'Your listing is saved, but not everything with it',
      'form.partialSaveTags': 'The skills could not be saved.',
      'form.partialSaveImage': 'The photo could not be saved.',
      'form.partialSaveRetry': 'Try the rest again',
      'form.partialSaveContinue': 'Continue without them',
    }[key] ?? key),
  }),
}));

jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: mockTenantSlug, ai_descriptions: mockAiDescriptions }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: mockUserId, location: 'Dublin' } }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    text: '#000',
    textMuted: '#777',
    error: '#dc2626',
    warning: '#f59e0b',
    background: '#f8fafc',
    surface: '#fff',
    border: '#ddd',
  }),
}));

jest.mock('@/lib/api/exchanges', () => ({
  getExchange: (...args: unknown[]) => mockGetExchange(...args),
  getExchangeCategories: jest.fn(),
  setExchangeTags: (...args: unknown[]) => mockSetExchangeTags(...args),
  updateExchange: (...args: unknown[]) => mockUpdateExchange(...args),
  uploadExchangeImage: (...args: unknown[]) => mockUploadExchangeImage(...args),
  deleteExchangeImage: (...args: unknown[]) => mockDeleteExchangeImage(...args),
  generateExchangeDescription: (...args: unknown[]) => mockGenerateExchangeDescription(...args),
}));

jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success', Error: 'error', Warning: 'warning' },
}));

jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('expo-image', () => ({ Image: 'View' }));
jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'Images' },
  launchImageLibraryAsync: jest.fn(),
}));
jest.mock('@/components/ui/LoadingSpinner', () => () => null);

import { firePreventedRemoval, isGuardArmed } from '@/lib/test/unsavedGuardHarness';

import EditExchangeModal from './edit-exchange';

beforeEach(() => {
  mockUseApi.mockReset();
  mockBack.mockReset();
  mockReplace.mockReset();
  mockUpdateExchange.mockReset().mockResolvedValue({ data: { id: 5 } });
  mockGetExchange.mockReset();
  mockSetExchangeTags.mockReset().mockResolvedValue({ data: {} });
  mockUploadExchangeImage.mockReset().mockResolvedValue({ data: { image_url: '/uploads/listing.jpg' } });
  mockDeleteExchangeImage.mockReset().mockResolvedValue(undefined);
  mockGenerateExchangeDescription.mockReset().mockResolvedValue({ data: { description: 'Generated listing body' } });
  mockListingCategoryId = 2;
  mockListingOwner = 1;
  mockListingHours = 2;
  mockListingPlace = 'Skibbereen';
  mockListingImage = null;
  mockCanGoBack = false;
  mockRouteId = '5';
  mockUserId = 1;
  mockTenantSlug = 'hour-timebank';
  mockAiDescriptions = { listings: true };
  mockListingDescription = 'Listing body with enough detail.';
  mockExperienceLabel = 'Experience';
  mockEquipmentLabel = 'Equipment';
  mockAccessibilityLabel = 'Accessibility';
  const listingData = {
    get id() { return Number(mockRouteId); },
    title: 'Edit me',
    get description() { return mockListingDescription; },
    type: 'offer',
    get user_id() { return mockListingOwner; },
    get hours_estimate() { return mockListingHours; },
    get image_url() { return mockListingImage; },
    image_alt: 'Tidy beds',
    get category_id() { return mockListingCategoryId; },
    get location() { return mockListingPlace; },
    service_type: 'hybrid',
    skill_tags: ['gardening'],
    status: 'active',
  };
  const listingState = {
      data: {
        data: listingData,
      },
      isLoading: false,
      error: null,
    };
  const categoriesState = {
    data: { data: [{ id: 1, name: 'Gardening' }, { id: 2, name: 'Teaching' }] },
    isLoading: false,
    error: null,
  };

  mockUseApi.mockImplementation((...args: unknown[]) => (
    args.length > 1 ? listingState : categoriesState
  ));
});

describe('EditExchangeModal', () => {
  it.each(['listing', 'account', 'community'])('does not continue the previous listing save when the mounted route changes %s', async (change) => {
    let finishSave!: (value: unknown) => void;
    mockUpdateExchange.mockImplementationOnce(() => new Promise((resolve) => { finishSave = resolve; }));
    const screen = render(<EditExchangeModal />);
    fireEvent.changeText(screen.getByDisplayValue('Edit me'), 'First listing draft');
    fireEvent.press(screen.getByText('Save changes'));
    expect(mockUpdateExchange).toHaveBeenCalledWith(5, expect.anything());
    if (change === 'listing') mockRouteId = '6';
    else if (change === 'account') mockUserId = 2;
    else mockTenantSlug = 'another-community';
    screen.rerender(<EditExchangeModal />);
    await act(async () => finishSave({ data: { id: 5 } }));
    expect(mockSetExchangeTags).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
    fireEvent.changeText(screen.getByDisplayValue('Edit me'), 'Second listing draft');
    fireEvent.press(screen.getByText('Save changes'));
    await waitFor(() => expect(mockUpdateExchange).toHaveBeenLastCalledWith(Number(mockRouteId), expect.objectContaining({ title: 'Second listing draft' })));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/exchange-detail', params: { id: mockRouteId } }));
  });

  it('sends an empty tag list when the member removes all existing skills', async () => {
    const screen = render(<EditExchangeModal />);
    fireEvent.changeText(screen.getByDisplayValue('gardening'), '');
    fireEvent.press(screen.getByText('Save changes'));
    await waitFor(() => expect(mockSetExchangeTags).toHaveBeenCalledWith(5, []));
  });

  it('sends one update when save is pressed twice before rerender', async () => {
    mockUpdateExchange.mockImplementation(() => new Promise(() => {}));
    const screen = render(<EditExchangeModal />);
    const submit = screen.getByText('Save changes');
    act(() => { fireEvent.press(submit); fireEvent.press(submit); });
    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalledTimes(1));
  });

  it('renders the editable listing fields', () => {
    const { getAllByText, getByDisplayValue, getByPlaceholderText, getByText } = render(<EditExchangeModal />);
    expect(getAllByText('Edit Listing').length).toBeGreaterThan(0);
    expect(getByDisplayValue('Edit me')).toBeTruthy();
    expect(getByDisplayValue('Listing body with enough detail.')).toBeTruthy();
    expect(getByText('Skibbereen')).toBeTruthy();
    expect(getByDisplayValue('gardening')).toBeTruthy();
    expect(getByPlaceholderText('Enter hours')).toBeTruthy();
    expect(getAllByText('Teaching').length).toBeGreaterThan(0);
    expect(getAllByText('Optional service details').length).toBeGreaterThan(0);
  });

  it('saves listing changes and tags', async () => {
    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);
    fireEvent.changeText(getByDisplayValue('Edit me'), 'Updated title');
    fireEvent.changeText(getByDisplayValue('gardening'), 'gardening, mentoring');
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalledWith(5, expect.objectContaining({
      title: 'Updated title',
      description: 'Listing body with enough detail.',
      type: 'offer',
      hours_estimate: 2,
      category_id: 2,
      location: 'Skibbereen',
      service_type: 'hybrid',
    })));
    expect(mockSetExchangeTags).toHaveBeenCalledWith(5, ['gardening', 'mentoring']);
  });

  it('requires title and description to meet listing length limits', async () => {
    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);

    fireEvent.changeText(getByDisplayValue('Edit me'), 'Help');
    fireEvent.changeText(getByDisplayValue('Listing body with enough detail.'), 'Too short');
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(getByText('Use at least 5 characters for the title.')).toBeTruthy());
    expect(getByText('Use at least 20 characters for the description.')).toBeTruthy();
    expect(mockUpdateExchange).not.toHaveBeenCalled();
  });

  it('requires time credits to stay within the listing range', async () => {
    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);

    fireEvent.changeText(getByDisplayValue('2'), '101');
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(getByText('Enter between 0.5 and 100 credits.')).toBeTruthy());
    expect(mockUpdateExchange).not.toHaveBeenCalled();
  });

  it.each([
    ['the server sends no ai_descriptions object', undefined],
    ['the listings flag is missing', {}],
    ['the listings flag is false', { listings: false }],
  ])('hides the AI description button and its hint when %s', (_label, flags) => {
    mockAiDescriptions = flags;
    const { getByDisplayValue, queryByText } = render(<EditExchangeModal />);
    expect(getByDisplayValue('Edit me')).toBeTruthy();
    expect(queryByText('Help write description')).toBeNull();
    // Clearing the title is when the "enter a title first" hint would appear next to the button.
    fireEvent.changeText(getByDisplayValue('Edit me'), '');
    expect(queryByText('Enter a title first')).toBeNull();
    expect(mockGenerateExchangeDescription).not.toHaveBeenCalled();
  });

  it('shows the AI description button when the server allows it', () => {
    const { getByText } = render(<EditExchangeModal />);
    expect(getByText('Help write description')).toBeTruthy();
  });

  it('generates a replacement description from the listing context', async () => {
    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);
    fireEvent.press(getByText('Help write description'));

    await waitFor(() => expect(mockGenerateExchangeDescription).toHaveBeenCalledWith({
      title: 'Edit me',
      category: 'Teaching',
      type: 'offer',
      notes: 'Listing body with enough detail.',
    }));
    expect(getByDisplayValue('Generated listing body')).toBeTruthy();
  });

  it('preserves description edits made while a generated suggestion is pending', async () => {
    let finishGeneration!: (value: unknown) => void;
    mockGenerateExchangeDescription.mockImplementationOnce(() => new Promise((resolve) => { finishGeneration = resolve; }));
    const screen = render(<EditExchangeModal />);
    fireEvent.press(screen.getByText('Help write description'));
    fireEvent.changeText(screen.getByDisplayValue('Listing body with enough detail.'), 'My newer description with additional important details.');
    await act(async () => finishGeneration({ data: { description: 'Older generated suggestion' } }));
    expect(screen.getByDisplayValue('My newer description with additional important details.')).toBeTruthy();
    expect(screen.queryByDisplayValue('Older generated suggestion')).toBeNull();
  });

  it('preserves localized service details when saving an edited listing', async () => {
    mockExperienceLabel = 'Taith';
    mockEquipmentLabel = 'Offer';
    mockAccessibilityLabel = 'Mynediad';
    mockListingDescription = [
      'Listing body with enough detail.',
      '',
      '---',
      'Taith: Beginner-friendly',
      "Offer: I'll provide everything needed",
      'Mynediad: Ground floor room',
    ].join('\n');

    const { getByText } = render(<EditExchangeModal />);
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalledWith(5, expect.objectContaining({
      description: [
        'Listing body with enough detail.',
        '',
        '---',
        'Taith: Beginner-friendly',
        "Offer: I'll provide everything needed",
        'Mynediad: Ground floor room',
      ].join('\n'),
    })));
  });

  // 🔴 Audit 2026-09-06, F01. A listing written in French, edited in English: the labels
  // are the member's translated words, so an English editor used to match none of them,
  // find no details, and save the listing without them — erasing the step-free-entry note
  // a disabled member relies on. Changing only the title must not touch the rest.
  it('keeps service details written in another language through a title-only edit', async () => {
    mockListingDescription = [
      'Je propose des cours de guitare pour tous les niveaux.',
      '',
      '---',
      'Expérience: Accessible aux débutants',
      'Équipement: Je fournirai tout le nécessaire',
      'Accessibilité: Entrée sans marche',
    ].join('\n');

    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);
    fireEvent.changeText(getByDisplayValue('Edit me'), 'Cours de guitare');
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalledWith(5, expect.objectContaining({
      title: 'Cours de guitare',
      description: [
        'Je propose des cours de guitare pour tous les niveaux.',
        '',
        '---',
        'Experience: Beginner-friendly',
        "Equipment: I'll provide everything needed",
        'Accessibility: Entrée sans marche',
      ].join('\n'),
    })));
  });

  // 🔴 Audit 2026-09-06, F02. `---` is an ordinary horizontal rule in a member's own
  // prose. Everything after the first one used to be discarded on save, and any detail
  // line this build does not know about went with it.
  it('keeps prose after a separator and unknown detail lines through a title-only edit', async () => {
    mockListingDescription = [
      'What I offer, in enough detail to pass validation.',
      '',
      '---',
      'How it usually works on the day.',
      '',
      '---',
      'Experience: Beginner-friendly',
      'Deposit: 20 credits',
    ].join('\n');

    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);
    fireEvent.changeText(getByDisplayValue('Edit me'), 'Updated title');
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalledWith(5, expect.objectContaining({
      title: 'Updated title',
      description: [
        'What I offer, in enough detail to pass validation.',
        '',
        '---',
        'How it usually works on the day.',
        '',
        '---',
        'Experience: Beginner-friendly',
        'Deposit: 20 credits',
      ].join('\n'),
    })));
  });

  /**
   * 🔴 Audit 2026-09-06, F03. Pressing Save used to disarm the guard immediately, so the
   * member could walk out while the request was still running. A started save is not a
   * kept save: the screen stays protected until the write is confirmed.
   */
  it('keeps the form protected until a save is confirmed, then lets it leave', async () => {
    let confirmSave: (value: unknown) => void = () => {};
    mockUpdateExchange.mockImplementation(() => new Promise((resolve) => { confirmSave = resolve; }));

    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);
    fireEvent.changeText(getByDisplayValue('Edit me'), 'Updated title');
    expect(isGuardArmed()).toBe(true);

    fireEvent.press(getByText('Save changes'));
    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalled());

    // The write is in flight. Leaving now is still challenged, and nothing navigates.
    expect(isGuardArmed()).toBe(true);
    act(() => { firePreventedRemoval(); });
    expect(mockReplace).not.toHaveBeenCalled();

    await act(async () => { confirmSave({ data: { id: 5 } }); });

    // Confirmed: the screen's own navigation to the listing is no longer challenged.
    await waitFor(() => expect(isGuardArmed()).toBe(false));
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/exchange-detail', params: { id: '5' } }));
  });

  it('keeps the form protected when a save is rejected', async () => {
    mockUpdateExchange.mockRejectedValue(new Error('network unreachable'));

    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);
    fireEvent.changeText(getByDisplayValue('Edit me'), 'Updated title');
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalled());
    await waitFor(() => expect(isGuardArmed()).toBe(true));
    expect(mockReplace).not.toHaveBeenCalled();
    mockUpdateExchange.mockResolvedValueOnce({ data: { id: 5 } });
    fireEvent.press(getByText('Save changes'));
    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
  });

  it('continues with extras when readback proves an uncertain edit was committed', async () => {
    const { ApiResponseError } = require('@/lib/api/client');
    mockUpdateExchange.mockRejectedValue(new ApiResponseError(0, 'Connection lost'));
    mockGetExchange.mockResolvedValue({
      data: {
        id: 5,
        title: 'Updated title',
        description: 'Listing body with enough detail.',
        type: 'offer',
        hours_estimate: 2,
        category_id: 2,
        location: 'Skibbereen',
        service_type: 'hybrid',
      },
    });

    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);
    fireEvent.changeText(getByDisplayValue('Edit me'), 'Updated title');
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(mockGetExchange).toHaveBeenCalledWith(5));
    expect(mockSetExchangeTags).toHaveBeenCalledWith(5, ['gardening']);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/(modals)/exchange-detail', params: { id: '5' },
    }));
  });

  it('keeps the edit form when uncertain readback does not match the submitted values', async () => {
    const { ApiResponseError } = require('@/lib/api/client');
    mockUpdateExchange.mockRejectedValue(new ApiResponseError(0, 'Connection lost'));
    mockGetExchange.mockResolvedValue({
      data: {
        id: 5,
        title: 'Edit me',
        description: 'Listing body with enough detail.',
        type: 'offer',
        hours_estimate: 2,
        category_id: 2,
        location: 'Skibbereen',
        service_type: 'hybrid',
      },
    });

    const { getByDisplayValue, getByText } = render(<EditExchangeModal />);
    fireEvent.changeText(getByDisplayValue('Edit me'), 'Updated title');
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(mockGetExchange).toHaveBeenCalledWith(5));
    expect(isGuardArmed()).toBe(true);
    expect(mockSetExchangeTags).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('does not save extras or navigate when an edit completes after the route is replaced', async () => {
    let resolveSave!: (value: unknown) => void;
    mockUpdateExchange.mockReturnValue(new Promise((resolve) => { resolveSave = resolve; }));
    const { getByDisplayValue, getByText, unmount } = render(<EditExchangeModal />);
    fireEvent.changeText(getByDisplayValue('Edit me'), 'Updated title');
    fireEvent.press(getByText('Save changes'));
    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalled());

    unmount();
    await act(async () => { resolveSave({ data: { id: 5 } }); });

    expect(mockSetExchangeTags).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  /**
   * 🔴 Audit 2026-09-06, F06. The listing saves in one request and its skills and photo
   * in others. When one of those fails, the screen used to warn and then navigate to the
   * listing anyway — taking the failed input with it. The member's only route back to
   * their own skills was to type them again.
   */
  describe('partial save', () => {
    it.each(['onRetry', 'onContinue'] as const)('ignores retained %s after leaving the form', async (action) => {
      mockSetExchangeTags.mockReset().mockRejectedValueOnce(new Error('offline'));
      const screen = render(<EditExchangeModal />);
      fireEvent.press(screen.getByText('Save changes'));
      await screen.findByTestId('listing-partial-save');
      const callback = screen.UNSAFE_getByType(ListingPartialSaveNotice).props[action];
      screen.unmount();
      await act(async () => { await callback(); });
      expect(mockSetExchangeTags).toHaveBeenCalledTimes(1);
      expect(mockReplace).not.toHaveBeenCalled();
    });
    it('stays on the form with the failed skills when only the skills fail', async () => {
      mockSetExchangeTags.mockReset().mockRejectedValueOnce(new Error('network unreachable'));

      const { getByDisplayValue, getByText, getByTestId } = render(<EditExchangeModal />);
      fireEvent.changeText(getByDisplayValue('gardening'), 'gardening, mentoring');
      fireEvent.press(getByText('Save changes'));

      await waitFor(() => expect(getByTestId('listing-partial-save')).toBeTruthy());
      expect(mockReplace).not.toHaveBeenCalled();
      expect(getByText('The skills could not be saved.')).toBeTruthy();
      // The photo saved — do not claim otherwise.
      expect(() => getByText('The photo could not be saved.')).toThrow();
      // And the input that failed is still there to retry with.
      expect(getByDisplayValue('gardening, mentoring')).toBeTruthy();
    });

    it('retries only the skills, never the listing, and leaves once they land', async () => {
      mockSetExchangeTags.mockReset()
        .mockRejectedValueOnce(new Error('network unreachable'))
        .mockResolvedValueOnce({ data: {} });

      const { getByDisplayValue, getByText, getByTestId } = render(<EditExchangeModal />);
      fireEvent.changeText(getByDisplayValue('gardening'), 'gardening, mentoring');
      fireEvent.press(getByText('Save changes'));
      await waitFor(() => expect(getByTestId('listing-partial-save')).toBeTruthy());

      const retry = getByTestId('listing-partial-save-retry');
      act(() => { fireEvent.press(retry); fireEvent.press(retry); });

      await waitFor(() => expect(mockSetExchangeTags).toHaveBeenCalledTimes(2));
      // 🔴 The listing was already saved. Sending it again is how a listing gets edited twice.
      expect(mockUpdateExchange).toHaveBeenCalledTimes(1);
      expect(mockSetExchangeTags).toHaveBeenLastCalledWith(5, ['gardening', 'mentoring']);
      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
        pathname: '/(modals)/exchange-detail', params: { id: '5' },
      }));
    });

    it('lets the member move on without the parts that failed', async () => {
      mockSetExchangeTags.mockReset().mockRejectedValue(new Error('network unreachable'));

      const { getByDisplayValue, getByText, getByTestId } = render(<EditExchangeModal />);
      fireEvent.changeText(getByDisplayValue('gardening'), 'gardening, mentoring');
      fireEvent.press(getByText('Save changes'));
      await waitFor(() => expect(getByTestId('listing-partial-save')).toBeTruthy());

      fireEvent.press(getByTestId('listing-partial-save-continue'));

      await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
        pathname: '/(modals)/exchange-detail', params: { id: '5' },
      }));
      expect(mockSetExchangeTags).toHaveBeenCalledTimes(1);
    });
  });

  it('returns to the listing it was opened from, not to a second copy of it', async () => {
    mockCanGoBack = true;
    const { getByText } = render(<EditExchangeModal />);
    fireEvent.press(getByText('Save changes'));
    await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1));
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('does not give a listing without hours one hour', async () => {
    mockListingHours = null;
    const { getByTestId, getByText } = render(<EditExchangeModal />);
    expect(getByTestId('edit-exchange-hours').props.value).toBe('');
    fireEvent.press(getByText('Save changes'));
    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalledWith(5, expect.objectContaining({ hours_estimate: null })));
  });

  it('neither shows nor sends the place of the person correcting somebody else\'s listing', async () => {
    mockListingOwner = 2;
    mockListingPlace = null;
    const { getByText, queryByText } = render(<EditExchangeModal />);
    expect(queryByText('Dublin')).toBeNull();
    fireEvent.press(getByText('Save changes'));
    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalled());
    expect(mockUpdateExchange.mock.calls[0]?.[1]).not.toHaveProperty('location');
  });

  it('gives the saved photo back when the one picked instead of it is removed', async () => {
    mockListingImage = '/uploads/old.jpg';
    const picker = jest.requireMock('expo-image-picker') as { launchImageLibraryAsync: jest.Mock };
    picker.launchImageLibraryAsync.mockResolvedValueOnce({ canceled: false, assets: [{ uri: 'file:///tmp/new.jpg' }] });
    const screen = render(<EditExchangeModal />);
    await act(async () => { fireEvent.press(screen.getByText('form.replaceImage')); });
    await waitFor(() => expect(screen.queryByDisplayValue('Tidy beds')).toBeNull());
    fireEvent.press(screen.getByTestId('edit-exchange-remove-photo'));
    expect(screen.getByDisplayValue('Tidy beds')).toBeTruthy();
    fireEvent.press(screen.getByText('Save changes'));
    await waitFor(() => expect(mockUpdateExchange).toHaveBeenCalledWith(5, expect.objectContaining({ image_alt: 'Tidy beds' })));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
    expect(mockDeleteExchangeImage).not.toHaveBeenCalled();
    expect(mockUploadExchangeImage).not.toHaveBeenCalled();
  });

  it('cannot save the whole form again while only the skills are waiting', async () => {
    mockSetExchangeTags.mockReset().mockRejectedValue(new Error('offline'));
    const screen = render(<EditExchangeModal />);
    fireEvent.press(screen.getByText('Save changes'));
    await screen.findByTestId('listing-partial-save');
    expect(screen.queryByText('Save changes')).toBeNull();
    expect(screen.queryByTestId('edit-exchange-title')).toBeNull();
  });

  it('requires an explicit category when the listing has none', async () => {
    mockListingCategoryId = null;
    const { getByText } = render(<EditExchangeModal />);
    fireEvent.press(getByText('Save changes'));

    await waitFor(() => expect(getByText('Please choose a category.')).toBeTruthy());
    expect(mockUpdateExchange).not.toHaveBeenCalled();
  });
});
