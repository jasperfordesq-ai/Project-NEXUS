// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { StyleSheet } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockUseApi = jest.fn();
const mockBack = jest.fn();
const mockReplace = jest.fn();
const mockCreateExchange = jest.fn();
const mockSetExchangeTags = jest.fn();
const mockUploadExchangeImage = jest.fn();
const mockGenerateExchangeDescription = jest.fn();
const mockLaunchImageLibraryAsync = jest.fn();

// The unsaved-changes guard subscribes to `beforeRemove`; capture the handler so a
// test can fire it the way Back / a swipe would.
const mockNavListeners: Record<string, (e: unknown) => void> = {};
const mockNavDispatch = jest.fn();

jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  router: {
    back: (...args: unknown[]) => mockBack(...args),
    replace: (...args: unknown[]) => mockReplace(...args),
    canGoBack: jest.fn(() => false),
  },
  useNavigation: () => ({
    addListener: (event: string, handler: (e: unknown) => void) => {
      mockNavListeners[event] = handler;
      return () => { delete mockNavListeners[event]; };
    },
    dispatch: (...args: unknown[]) => mockNavDispatch(...args),
  }),
}));

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => ({
      newExchange: 'New Listing',
      'detail.goBack': 'Go Back',
      'detail.cancel': 'Cancel',
      'detail.actionFailedTitle': 'Action failed',
      'detail.aiGenerateFailed': 'AI failed',
      'detail.imageUploadFailedTitle': 'Listing saved',
      'detail.imageUploadFailedMessage': 'Image upload failed',
      titleLabel: 'Title',
      description: 'Description',
      category: 'Category',
      timeCredits: 'Time Credits',
      offer: 'Offer',
      request: 'Request',
      offerPlaceholder: 'What are you offering?',
      requestPlaceholder: 'What do you need?',
      descriptionPlaceholder: 'Add more details...',
      postOffer: 'Post Offer',
      'form.partialSaveTitle': 'Your listing is saved, but not everything with it',
      'form.partialSaveTags': 'The skills could not be saved.',
      'form.partialSaveImage': 'The photo could not be saved.',
      'form.partialSaveRetry': 'Try the rest again',
      'form.partialSaveContinue': 'Continue without them',
      postRequest: 'Post Request',
      categoryLabel: String(opts?.name ?? ''),
      createError: 'Failed to create exchange.',
      'form.createIntro': 'Create a clear offer or request.',
      'form.basicsTitle': 'Listing basics',
      'form.deliveryTitle': 'Where and how',
      'form.extraDetails': 'Optional service details',
      'form.organiseTitle': 'Category and credits',
      'form.mediaSection': 'Listing image',
      'form.mediaHint': 'Add or replace the image.',
      'form.summaryType': 'Type',
      'form.summaryCategory': 'Category',
      'form.summaryNotSet': 'Not set',
      'form.offerTitle': 'Offer',
      'form.requestTitle': 'Request',
      'form.serviceType': 'Service format',
      'form.location': 'Location',
      'form.locationPlaceholder': 'Where this can happen',
      'form.locationFromProfile': 'From your profile',
      'form.skills': 'Skills',
      'form.skillsPlaceholder': 'gardening, mentoring',
      'form.serviceDetailsToggle': 'Optional service details',
      'form.extraDetailsHint': 'Optional details.',
      'form.experienceLabel': 'Experience',
      'form.equipmentLabel': 'Equipment',
      'form.accessibilityLabel': 'Accessibility',
      'form.accessibilityPlaceholder': 'Accessibility notes',
      'form.experienceBeginner': 'Beginner-friendly',
      'form.experienceSome': 'Some experience helpful',
      'form.experienceExperienced': 'Experienced practitioner',
      'form.experienceProfessional': 'Professional / certified',
      'form.equipmentProvidedOption': "I'll provide everything needed",
      'form.equipmentPartial': 'Some things needed from you',
      'form.equipmentBringOwn': "You'll need to provide your own",
      'form.equipmentNa': 'Not applicable',
      'form.addImage': 'Add image',
      'form.replaceImage': 'Replace',
      'form.removeImage': 'Remove',
      'form.aiHelpWrite': 'Help write description',
      'form.aiGenerating': 'Writing...',
      'form.aiEnterTitleFirst': 'Enter a title first',
      'form.titleTooGenericHint': 'Use a more specific title.',
      'form.hoursPlaceholder': 'Enter hours',
      'form.hoursHint': 'Estimate the time involved.',
      'serviceType.hybrid': 'Hybrid',
      'serviceType.physical_only': 'In person',
      'serviceType.remote_only': 'Remote',
      'serviceType.location_dependent': 'Location dependent',
      'validation.titleRequired': 'Title is required.',
      'validation.titleMinLength': 'Use at least 5 characters for the title.',
      'validation.descriptionRequired': 'Description is required.',
      'validation.descriptionMinLength': 'Use at least 20 characters for the description.',
      'validation.categoryRequired': 'Please choose a category.',
      'validation.invalidCredits': 'Enter a valid number of credits.',
      'validation.creditsRange': 'Enter between 0.5 and 100 credits.',
    }[key] ?? key),
  }),
}));

jest.mock('@/lib/hooks/useApi', () => ({
  useApi: (...args: unknown[]) => mockUseApi(...args),
}));

// The server's per-community decision on the AI description buttons. Reset to "on" before
// each test so the generation tests can press the button; the hidden-by-default tests clear it.
let mockAiDescriptions: { listings?: boolean } | undefined = { listings: true };
let mockListingConfig: Record<string, unknown> = {};
let mockUser: { id: number; location?: string | null } = { id: 1, location: 'Dublin' };
const mockGetMe = jest.fn();
jest.mock('@/lib/api/auth', () => ({ getMe: () => mockGetMe() }));
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank', ai_descriptions: mockAiDescriptions, listing_config: mockListingConfig }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));

jest.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: mockUser }),
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#0A0A0F',
    text: '#000',
    textMuted: '#777',
    textSecondary: '#666',
    error: '#dc2626',
    warning: '#f59e0b',
    surface: '#fff',
    border: '#ddd',
  }),
}));

jest.mock('@/lib/api/exchanges', () => ({
  createExchange: (...args: unknown[]) => mockCreateExchange(...args),
  generateExchangeDescription: (...args: unknown[]) => mockGenerateExchangeDescription(...args),
  getExchangeCategories: jest.fn(),
  setExchangeTags: (...args: unknown[]) => mockSetExchangeTags(...args),
  uploadExchangeImage: (...args: unknown[]) => mockUploadExchangeImage(...args),
}));

jest.mock('@/lib/api/client', () => ({
  ApiResponseError: class ApiResponseError extends Error {},
}));

jest.mock('@/lib/listingOperation', () => ({
  reserveListingOperation: jest.fn().mockResolvedValue({ storageKey: 'listing-op', key: 'listing-op-1', createdAt: 1 }),
  completeListingOperation: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success', Error: 'error', Warning: 'warning' },
}));

// Stable AppToast mock — fns created inside the factory closure.
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

const { show: mockShowToast } = (jest.requireMock('@/components/ui/AppToast') as {
  useAppToast: () => { show: jest.Mock };
}).useAppToast();

jest.mock('expo-image-picker', () => ({
  MediaTypeOptions: { Images: 'Images' },
  launchImageLibraryAsync: (...args: unknown[]) => mockLaunchImageLibraryAsync(...args),
}));

jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('expo-image', () => ({ Image: 'View' }));
jest.mock('@/components/OfflineBanner', () => () => null);
jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

import NewExchangeModal from './new-exchange';
import { listingsVersion } from '@/lib/listings/listingChanges';
import { firePreventedRemoval, isGuardArmed } from '@/lib/test/unsavedGuardHarness';

beforeEach(() => {
  mockUser = { id: 1, location: 'Dublin' };
  mockGetMe.mockReset().mockRejectedValue(new Error('offline'));
  mockListingConfig = {};
  mockAiDescriptions = { listings: true };
  mockUseApi.mockReset().mockReturnValue({
    data: { data: [{ id: 1, name: 'Gardening' }, { id: 2, name: 'Teaching' }] },
    isLoading: false,
    error: null,
  });
  mockBack.mockReset();
  mockReplace.mockReset();
  mockCreateExchange.mockReset().mockResolvedValue({ data: { id: 9 } });
  mockSetExchangeTags.mockReset().mockResolvedValue({ data: {} });
  mockUploadExchangeImage.mockReset().mockResolvedValue({ data: { image_url: '/uploads/listing.jpg' } });
  mockGenerateExchangeDescription.mockReset().mockResolvedValue({ data: { description: 'Generated listing body' } });
  mockLaunchImageLibraryAsync.mockReset().mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///tmp/listing.jpg' }] });
  mockShowToast.mockClear();
});

describe('NewExchangeModal', () => {
  it('does not start auxiliary writes or navigate after leaving a pending creation', async () => {
    let finish!: (value: { data: { id: number } }) => void;
    mockCreateExchange.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const screen = render(<NewExchangeModal />);
    fireEvent.changeText(screen.getByPlaceholderText('What are you offering?'), 'Garden help');
    fireEvent.changeText(screen.getByPlaceholderText('Add more details...'), 'I can help with planting and garden maintenance.');
    fireEvent.changeText(screen.getByPlaceholderText('gardening, mentoring'), 'gardening');
    fireEvent.press(screen.getByText('Gardening'));
    fireEvent.press(screen.getByText('Post Offer'));
    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalledTimes(1));
    screen.unmount();
    await act(async () => { finish({ data: { id: 9 } }); });
    await new Promise(resolve => setTimeout(resolve, 10));
    expect(mockSetExchangeTags).not.toHaveBeenCalled();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('sends one creation when submit is pressed twice before rerender', async () => {
    mockCreateExchange.mockImplementation(() => new Promise(() => {}));
    const screen = render(<NewExchangeModal />);
    fireEvent.changeText(screen.getByPlaceholderText('What are you offering?'), 'Garden help');
    fireEvent.changeText(screen.getByPlaceholderText('Add more details...'), 'I can help with planting and garden maintenance.');
    fireEvent.press(screen.getByText('Gardening'));
    const submit = screen.getByTestId('new-exchange-submit');
    act(() => { fireEvent.press(submit); fireEvent.press(submit); });
    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalledTimes(1));
  });

  it('allows another creation attempt after the previous request fails', async () => {
    mockCreateExchange.mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { id: 9 } });
    const screen = render(<NewExchangeModal />);
    fireEvent.changeText(screen.getByPlaceholderText('What are you offering?'), 'Garden help');
    fireEvent.changeText(screen.getByPlaceholderText('Add more details...'), 'I can help with planting and garden maintenance.');
    fireEvent.press(screen.getByText('Gardening'));
    fireEvent.press(screen.getByText('Post Offer'));
    await waitFor(() => expect(screen.getByText('Failed to create exchange.')).toBeTruthy());
    fireEvent.press(screen.getByText('Post Offer'));
    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(mockReplace).toHaveBeenCalled());
  });

  it('renders the polished create form', () => {
    const { getAllByText, getByPlaceholderText } = render(<NewExchangeModal />);
    expect(getAllByText('New Listing').length).toBeGreaterThan(0);
    expect(getByPlaceholderText('What are you offering?')).toBeTruthy();
    expect(getByPlaceholderText('Add more details...')).toBeTruthy();
    expect(getByPlaceholderText('Enter hours')).toBeTruthy();
    expect(getAllByText('Category').length).toBeGreaterThan(0);
  });

  it('keeps the Android release layout full-height so form content renders below the header', () => {
    const { getByTestId } = render(<NewExchangeModal />);

    expect(StyleSheet.flatten(getByTestId('new-exchange-screen').props.style)).toEqual(
      expect.objectContaining({ flex: 1, backgroundColor: '#0A0A0F' }),
    );
    expect(StyleSheet.flatten(getByTestId('new-exchange-scroll').props.style)).toEqual(
      expect.objectContaining({ flex: 1, backgroundColor: '#0A0A0F' }),
    );
    expect(getByTestId('new-exchange-footer')).toBeTruthy();
    expect(getByTestId('new-exchange-title')).toBeTruthy();
    expect(getByTestId('new-exchange-description')).toBeTruthy();
    expect(getByTestId('new-exchange-hours')).toBeTruthy();
    expect(getByTestId('new-exchange-submit')).toBeTruthy();
  });

  it('requires title, description, category, and valid credits', async () => {
    const { getByText } = render(<NewExchangeModal />);
    fireEvent.press(getByText('Post Offer'));

    await waitFor(() => expect(getByText('Title is required.')).toBeTruthy());
    expect(getByText('Description is required.')).toBeTruthy();
    expect(getByText('Please choose a category.')).toBeTruthy();
    expect(mockCreateExchange).not.toHaveBeenCalled();
  });

  it('requires title and description to meet listing length limits', async () => {
    const { getByPlaceholderText, getByText } = render(<NewExchangeModal />);

    fireEvent.changeText(getByPlaceholderText('What are you offering?'), 'Help');
    fireEvent.changeText(getByPlaceholderText('Add more details...'), 'Too short');
    fireEvent.press(getByText('Gardening'));
    fireEvent.press(getByText('Post Offer'));

    await waitFor(() => expect(getByText('Use at least 5 characters for the title.')).toBeTruthy());
    expect(getByText('Use at least 20 characters for the description.')).toBeTruthy();
    expect(mockCreateExchange).not.toHaveBeenCalled();
  });

  it('requires time credits to stay within the listing range', async () => {
    const { getByPlaceholderText, getByText } = render(<NewExchangeModal />);

    fireEvent.changeText(getByPlaceholderText('What are you offering?'), 'Gardening help');
    fireEvent.changeText(getByPlaceholderText('Add more details...'), 'I can help with weeding and pruning.');
    fireEvent.changeText(getByPlaceholderText('Enter hours'), '0.25');
    fireEvent.press(getByText('Gardening'));
    fireEvent.press(getByText('Post Offer'));

    await waitFor(() => expect(getByText('Enter between 0.5 and 100 credits.')).toBeTruthy());
    expect(mockCreateExchange).not.toHaveBeenCalled();
  });

  it('creates a listing, saves tags, uploads an image, and opens the detail page', async () => {
    const { getByPlaceholderText, getByText } = render(<NewExchangeModal />);
    fireEvent.changeText(getByPlaceholderText('What are you offering?'), 'Gardening help');
    fireEvent.changeText(getByPlaceholderText('Add more details...'), 'I can help with weeding and pruning.');
    fireEvent.changeText(getByPlaceholderText('gardening, mentoring'), 'gardening, pruning');
    fireEvent.press(getByText('Teaching'));
    fireEvent.press(getByText('Add image'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalled());
    fireEvent.press(getByText('Post Offer'));

    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Gardening help',
      description: 'I can help with weeding and pruning.',
      type: 'offer',
      hours_estimate: 1,
      category_id: 2,
      location: 'Dublin',
      service_type: 'hybrid',
    }), 'listing-op-1'));
    expect(mockSetExchangeTags).toHaveBeenCalledWith(9, ['gardening', 'pruning']);
    expect(mockUploadExchangeImage).toHaveBeenCalledWith(9, 'file:///tmp/listing.jpg', null);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({ pathname: '/(modals)/exchange-detail', params: { id: '9' } }));
  });

  /**
   * Audit 2026-09-06, F06. The photo is the harder half of a partial save: a member who
   * picked one from their library has to pick it again if the screen navigates away, and
   * the notice must say the PHOTO failed rather than blaming the skills.
   */
  it('holds the form and names the photo when only the image upload fails', async () => {
    mockUploadExchangeImage.mockRejectedValue(new Error('Upload failed'));
    const { getByPlaceholderText, getByText, getByTestId, queryByText } = render(<NewExchangeModal />);
    fireEvent.changeText(getByPlaceholderText('What are you offering?'), 'Gardening help');
    fireEvent.changeText(getByPlaceholderText('Add more details...'), 'I can help with weeding and pruning.');
    fireEvent.press(getByText('Teaching'));
    fireEvent.press(getByText('Add image'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalled());
    fireEvent.press(getByText('Post Offer'));

    await waitFor(() => expect(mockUploadExchangeImage).toHaveBeenCalledWith(9, 'file:///tmp/listing.jpg', null));
    await waitFor(() => expect(getByTestId('listing-partial-save')).toBeTruthy());
    expect(getByText('The photo could not be saved.')).toBeTruthy();
    expect(queryByText('The skills could not be saved.')).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('retries only the image, and opens the listing once it lands', async () => {
    mockUploadExchangeImage
      .mockRejectedValueOnce(new Error('Upload failed'))
      .mockResolvedValueOnce({ data: { image_url: '/uploads/listing.jpg' } });
    const { getByPlaceholderText, getByText, getByTestId } = render(<NewExchangeModal />);
    fireEvent.changeText(getByPlaceholderText('What are you offering?'), 'Gardening help');
    fireEvent.changeText(getByPlaceholderText('Add more details...'), 'I can help with weeding and pruning.');
    fireEvent.press(getByText('Teaching'));
    fireEvent.press(getByText('Add image'));
    await waitFor(() => expect(mockLaunchImageLibraryAsync).toHaveBeenCalled());
    fireEvent.press(getByText('Post Offer'));
    await waitFor(() => expect(getByTestId('listing-partial-save')).toBeTruthy());

    const tagCallsBeforeRetry = mockSetExchangeTags.mock.calls.length;
    const retry = getByTestId('listing-partial-save-retry');
    act(() => { fireEvent.press(retry); fireEvent.press(retry); });

    await waitFor(() => expect(mockUploadExchangeImage).toHaveBeenCalledTimes(2));
    // The tags already landed; re-sending them would apply the same write twice.
    expect(mockSetExchangeTags).toHaveBeenCalledTimes(tagCallsBeforeRetry);
    expect(mockCreateExchange).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/(modals)/exchange-detail', params: { id: '9' },
    }));
  });

  it.each([
    ['the server sends no ai_descriptions object', undefined],
    ['the listings flag is missing', {}],
    ['the listings flag is false', { listings: false }],
  ])('hides the AI description button and its hint when %s', (_label, flags) => {
    mockAiDescriptions = flags;
    const { getByPlaceholderText, queryByText } = render(<NewExchangeModal />);
    // No title yet: the "enter a title first" hint belongs to the button and must go with it.
    expect(queryByText('Help write description')).toBeNull();
    expect(queryByText('Enter a title first')).toBeNull();
    fireEvent.changeText(getByPlaceholderText('What are you offering?'), 'Gardening help');
    expect(queryByText('Help write description')).toBeNull();
    expect(mockGenerateExchangeDescription).not.toHaveBeenCalled();
  });

  it('shows the AI description button and its hint when the server allows it', () => {
    const { getByText } = render(<NewExchangeModal />);
    expect(getByText('Help write description')).toBeTruthy();
    expect(getByText('Enter a title first')).toBeTruthy();
  });

  it('generates a description from the listing context', async () => {
    const { getByPlaceholderText, getByText } = render(<NewExchangeModal />);
    fireEvent.changeText(getByPlaceholderText('What are you offering?'), 'Gardening help');
    fireEvent.press(getByText('Teaching'));
    fireEvent.press(getByText('Help write description'));

    await waitFor(() => expect(mockGenerateExchangeDescription).toHaveBeenCalledWith({
      title: 'Gardening help',
      category: 'Teaching',
      type: 'offer',
      notes: '',
    }));
    expect(getByPlaceholderText('Add more details...').props.value).toBe('Generated listing body');
  });

  it('preserves description edits made while generation is pending', async () => {
    let finish!: (value: unknown) => void;
    mockGenerateExchangeDescription.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const ui = render(<NewExchangeModal />);
    fireEvent.changeText(ui.getByPlaceholderText('What are you offering?'), 'Gardening help');
    fireEvent.press(ui.getByText('Help write description'));
    await waitFor(() => expect(mockGenerateExchangeDescription).toHaveBeenCalled());
    fireEvent.changeText(ui.getByPlaceholderText('Add more details...'), 'My newer description');
    await act(async () => { finish({ data: { description: 'Generated earlier' } }); });
    expect(ui.getByPlaceholderText('Add more details...').props.value).toBe('My newer description');
  });

  it('adds optional service details into the saved description', async () => {
    const { getByPlaceholderText, getByTestId, getByText } = render(<NewExchangeModal />);
    fireEvent.changeText(getByPlaceholderText('What are you offering?'), 'Music lesson');
    fireEvent.changeText(getByPlaceholderText('Add more details...'), 'I can help with beginner guitar.');
    fireEvent.press(getByText('Gardening'));
    fireEvent.press(getByTestId('new-exchange-details'));
    fireEvent.press(getByText('Beginner-friendly'));
    fireEvent.press(getByText("I'll provide everything needed"));
    fireEvent.changeText(getByPlaceholderText('Accessibility notes'), 'Ground floor room');
    fireEvent.press(getByText('Post Offer'));

    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalledWith(expect.objectContaining({
      description: [
        'I can help with beginner guitar.',
        '',
        '---',
        'Experience: Beginner-friendly',
        "Equipment: I'll provide everything needed",
        'Accessibility: Ground floor room',
      ].join('\n'),
    }), 'listing-op-1'));
  });
});

/*
  Regressions from the 2026-09-05 native-app audit. Each of these was a reproduced
  defect, not a hypothetical: the audit's own fixtures asserted the broken behaviour.
*/
describe('NewExchangeModal — what the community allows, and what the server refuses', () => {
  function fill(screen: ReturnType<typeof render>) {
    fireEvent.changeText(screen.getByTestId('new-exchange-title'), 'Gardening help');
    fireEvent.changeText(screen.getByTestId('new-exchange-description'), 'I can help with weeding and pruning.');
  }

  it('offers only requests where offers are switched off, and sends no part that is switched off', async () => {
    mockListingConfig = { 'listing.allow_offers': false, 'listing.enable_service_type': false, 'listing.enable_skill_tags': false };
    const screen = render(<NewExchangeModal />);
    expect(screen.queryByTestId('new-exchange-type')).toBeNull();
    expect(screen.queryByTestId('new-exchange-service')).toBeNull();
    expect(screen.queryByTestId('new-exchange-skills')).toBeNull();
    fill(screen);
    fireEvent.press(screen.getByText('Teaching'));
    fireEvent.press(screen.getByText('Post Request'));
    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalled());
    expect(mockCreateExchange.mock.calls[0]?.[0]).toMatchObject({ type: 'request' });
    expect(mockCreateExchange.mock.calls[0]?.[0]).not.toHaveProperty('service_type');
    expect(mockSetExchangeTags).not.toHaveBeenCalled();
  });

  it('posts without a category or hours where the community asks for neither', async () => {
    mockListingConfig = { 'listing.require_category': false };
    const screen = render(<NewExchangeModal />);
    fill(screen);
    fireEvent.changeText(screen.getByTestId('new-exchange-hours'), '');
    fireEvent.press(screen.getByTestId('new-exchange-submit'));
    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalledWith(
      expect.objectContaining({ category_id: null, hours_estimate: null }), 'listing-op-1',
    ));
  });

  it('puts the server\'s refusal beside the field it is about', async () => {
    const { ApiResponseError } = jest.requireMock('@/lib/api/client') as { ApiResponseError: new (message: string) => Error };
    mockCreateExchange.mockRejectedValue(Object.assign(new ApiResponseError('That title is not allowed.'), { status: 422, field: 'title' }));
    const screen = render(<NewExchangeModal />);
    fill(screen);
    fireEvent.press(screen.getByText('Teaching'));
    fireEvent.press(screen.getByTestId('new-exchange-submit'));
    await waitFor(() => expect(screen.getByText('That title is not allowed.')).toBeTruthy());
    expect(screen.queryByTestId('new-exchange-failure')).toBeNull();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('asks for the location when signing in did not bring it, and never calls that "none"', async () => {
    mockUser = { id: 1 };
    mockListingConfig = { 'listing.require_location': true };
    mockGetMe.mockResolvedValue({ data: { id: 1, location: 'Old Town' } });
    const screen = render(<NewExchangeModal />);
    expect(screen.queryByText('form.placeNone')).toBeNull();
    expect(await screen.findByText('Old Town')).toBeTruthy();
  });

  it('still posts when the location could not be asked for, and leaves it to the server', async () => {
    mockUser = { id: 1 };
    mockListingConfig = { 'listing.require_location': true };
    const screen = render(<NewExchangeModal />);
    fill(screen);
    fireEvent.press(screen.getByText('Teaching'));
    fireEvent.press(screen.getByTestId('new-exchange-submit'));
    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalled());
    expect(mockCreateExchange.mock.calls[0]?.[0]).not.toHaveProperty('location');
  });

  it('names what is still missing beside the button', () => {
    const screen = render(<NewExchangeModal />);
    expect(screen.getByText('form.missing.title, form.missing.description, form.missing.category')).toBeTruthy();
    fill(screen);
    expect(screen.getByText('form.missing.category')).toBeTruthy();
    fireEvent.press(screen.getByText('Teaching'));
    expect(screen.getByText('form.footerPostReady')).toBeTruthy();
  });
});

describe('NewExchangeModal — audit 2026-09-05 regressions', () => {
  function fillValidListing(screen: ReturnType<typeof render>) {
    fireEvent.changeText(screen.getByPlaceholderText('What are you offering?'), 'Gardening help');
    fireEvent.changeText(screen.getByPlaceholderText('Add more details...'), 'I can help with weeding and pruning.');
  }

  beforeEach(() => {
    for (const key of Object.keys(mockNavListeners)) delete mockNavListeners[key];
    mockNavDispatch.mockClear();
  });

  /**
   * 🔴 F01. A rejected save used to show its error for a frame and then run the same
   * navigation block as a success — back, or replace with the listings tab — taking
   * every typed field with it.
   */
  it('stays on the form with the input intact when the save is rejected', async () => {
    mockCreateExchange.mockRejectedValue(new Error('offline'));
    const screen = render(<NewExchangeModal />);
    fillValidListing(screen);
    fireEvent.press(screen.getByText('Teaching'));

    fireEvent.press(screen.getByText('Post Offer'));
    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalled());
    // The old navigation ran on a 0ms timer; give it every chance to fire.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('Gardening help')).toBeTruthy();
    expect(screen.getByDisplayValue('I can help with weeding and pruning.')).toBeTruthy();
    expect(screen.getByText(/createError|Failed to create/)).toBeTruthy();
  });

  /**
   * 🔴 F02. Reading only `data` from useApi made a failed category request look like
   * "no categories": the picker and even its required-field error disappeared, so the
   * form looked fillable but could never be submitted, with no explanation.
   */
  it('says categories failed to load, offers a retry, and explains why publishing is blocked', async () => {
    const refresh = jest.fn();
    mockUseApi.mockReturnValue({ data: null, isLoading: false, error: 'Network error', refresh });
    const screen = render(<NewExchangeModal />);

    expect(screen.getByTestId('new-exchange-categories-failed')).toBeTruthy();
    fireEvent.press(screen.getByText(/categoriesRetry|Try again/));
    expect(refresh).toHaveBeenCalled();

    fillValidListing(screen);
    fireEvent.press(screen.getByText('Post Offer'));
    await act(async () => {});

    expect(mockCreateExchange).not.toHaveBeenCalled();
    expect(screen.getByText(/categoriesUnavailable|none could be loaded/)).toBeTruthy();
    // Input survives the failed attempt so a retry costs nothing.
    expect(screen.getByDisplayValue('Gardening help')).toBeTruthy();
  });

  it('distinguishes categories still loading from a community that has none', () => {
    mockUseApi.mockReturnValue({ data: null, isLoading: true, error: null, refresh: jest.fn() });
    expect(render(<NewExchangeModal />).getByTestId('new-exchange-categories-loading')).toBeTruthy();

    mockUseApi.mockReturnValue({ data: { data: [] }, isLoading: false, error: null, refresh: jest.fn() });
    expect(render(<NewExchangeModal />).getByTestId('new-exchange-categories-empty')).toBeTruthy();
  });

  /**
   * F04, then audit 2026-09-06 F06. Tags used to fail silently; then they were reported
   * in a toast and the screen navigated to the listing anyway, taking the failed skills
   * with it. Now the screen holds its ground so the member can retry just the skills —
   * never the creation, which is how duplicate listings are made.
   */
  it('holds the form when the listing saved but its skills did not', async () => {
    mockSetExchangeTags.mockRejectedValue(new Error('tags down'));
    const screen = render(<NewExchangeModal />);
    fillValidListing(screen);
    fireEvent.changeText(screen.getByPlaceholderText('gardening, mentoring'), 'gardening, pruning');
    fireEvent.press(screen.getByText('Teaching'));

    fireEvent.press(screen.getByText('Post Offer'));

    await waitFor(() => expect(screen.getByTestId('listing-partial-save')).toBeTruthy());
    expect(screen.getByText('The skills could not be saved.')).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockCreateExchange).toHaveBeenCalledTimes(1);
    // The failed skills are still in the form to retry with.
    expect(screen.getByDisplayValue('gardening, pruning')).toBeTruthy();
  });

  /** "Post offer" stayed beside the notice, and pressing it posted the listing a second time. */
  it('cannot post the same listing again while the parts that failed are waiting', async () => {
    mockSetExchangeTags.mockRejectedValue(new Error('tags down'));
    const screen = render(<NewExchangeModal />);
    fillValidListing(screen);
    fireEvent.changeText(screen.getByPlaceholderText('gardening, mentoring'), 'gardening, pruning');
    fireEvent.press(screen.getByText('Teaching'));
    const before = listingsVersion();
    fireEvent.press(screen.getByText('Post Offer'));
    await waitFor(() => expect(screen.getByTestId('listing-partial-save')).toBeTruthy());

    expect(screen.queryByTestId('new-exchange-submit')).toBeNull();
    expect(mockCreateExchange).toHaveBeenCalledTimes(1);
    expect(listingsVersion()).not.toBe(before);
  });

  it('retries only the skills against the listing it already created', async () => {
    mockSetExchangeTags
      .mockRejectedValueOnce(new Error('tags down'))
      .mockResolvedValueOnce({ data: {} });
    const screen = render(<NewExchangeModal />);
    fillValidListing(screen);
    fireEvent.changeText(screen.getByPlaceholderText('gardening, mentoring'), 'gardening, pruning');
    fireEvent.press(screen.getByText('Teaching'));
    fireEvent.press(screen.getByText('Post Offer'));
    await waitFor(() => expect(screen.getByTestId('listing-partial-save')).toBeTruthy());

    fireEvent.press(screen.getByTestId('listing-partial-save-retry'));

    await waitFor(() => expect(mockSetExchangeTags).toHaveBeenCalledTimes(2));
    // 🔴 The listing exists. A retry that posted it again would create a second one.
    expect(mockCreateExchange).toHaveBeenCalledTimes(1);
    expect(mockSetExchangeTags).toHaveBeenLastCalledWith(9, ['gardening', 'pruning']);
    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/(modals)/exchange-detail', params: { id: '9' },
    }));
  });

  it('lets the member open the new listing without the parts that failed', async () => {
    mockSetExchangeTags.mockRejectedValue(new Error('tags down'));
    const screen = render(<NewExchangeModal />);
    fillValidListing(screen);
    fireEvent.changeText(screen.getByPlaceholderText('gardening, mentoring'), 'gardening, pruning');
    fireEvent.press(screen.getByText('Teaching'));
    fireEvent.press(screen.getByText('Post Offer'));
    await waitFor(() => expect(screen.getByTestId('listing-partial-save')).toBeTruthy());

    fireEvent.press(screen.getByTestId('listing-partial-save-continue'));

    await waitFor(() => expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/(modals)/exchange-detail', params: { id: '9' },
    }));
    expect(mockCreateExchange).toHaveBeenCalledTimes(1);
  });

  /**
   * F05. Back, Cancel, the Android back button and an iOS swipe all pop the screen via
   * `beforeRemove`; with unsaved input the guard holds the screen and asks first.
   */
  it('asks before discarding unsaved input, and lets a clean form leave freely', () => {
    const screen = render(<NewExchangeModal />);
    expect(isGuardArmed()).toBe(false);

    fireEvent.changeText(screen.getByPlaceholderText('What are you offering?'), 'Half-typed title');
    expect(isGuardArmed()).toBe(true);

    act(() => { firePreventedRemoval(); });
    expect(mockNavDispatch).not.toHaveBeenCalled();
  });

  /** F06. Half the app's locales type decimals with a comma. */
  it('accepts a comma decimal for time credits', async () => {
    const screen = render(<NewExchangeModal />);
    fillValidListing(screen);
    fireEvent.press(screen.getByText('Teaching'));
    fireEvent.changeText(screen.getByDisplayValue('1'), '1,5');

    fireEvent.press(screen.getByText('Post Offer'));

    await waitFor(() => expect(mockCreateExchange).toHaveBeenCalledWith(expect.objectContaining({ hours_estimate: 1.5 }), 'listing-op-1'));
  });
});
