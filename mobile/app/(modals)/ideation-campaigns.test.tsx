// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';

let mockParams: Record<string, string> = {};
let mockCanGoBack = true;
jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  useLocalSearchParams: () => mockParams,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => mockCanGoBack },
}));
jest.mock('react-i18next', () => require('@/lib/ideation/testMocks').englishWords());
let mockUser: Record<string, unknown> = { id: 7 };
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank', settings: { timezone: 'Asia/Tokyo' } }, hasFeature: () => true }),
}));
jest.mock('@/lib/hooks/useTheme', () => require('@/lib/ideation/testMocks').theme());
jest.mock('@/lib/hooks/useDebounce', () => ({ useDebounce: (value: string) => value }));
const mockGuard = jest.fn();
jest.mock('@/lib/hooks/useUnsavedChangesGuard', () => ({ useUnsavedChangesGuard: (...args: unknown[]) => mockGuard(...args) }));
/*
  🔴 Records the question, does not answer it. A confirm mock that runs `onConfirm` itself makes
  every confirmation on the page invisible: these cases would pass with the question deleted.
*/
const mockConfirm = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: (...args: unknown[]) => mockConfirm(...args), confirmDialog: null }) }));
const mockToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast, hide: jest.fn(), isToastVisible: false }) }));
jest.mock('@/components/ui/AppTopBar', () => require('@/lib/ideation/testMocks').topBar());
jest.mock('@/components/ui/ActionSheet', () => require('@/lib/ideation/testMocks').actionSheet());
jest.mock('@/components/ui/BottomSheet', () => require('@/lib/ideation/testMocks').bottomSheet());
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ContentTranslation', () => () => null);
jest.mock('@/lib/haptics', () => ({
  impactAsync: jest.fn(), notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Light: 'light' }, NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/lib/api/ideation', () => ({ getIdeationCampaigns: jest.fn() }));

import { FlatList } from 'react-native';
import { router } from 'expo-router';

import { ApiResponseError } from '@/lib/api/client';
import { getIdeationCampaigns } from '@/lib/api/ideation';
import { page } from '@/lib/ideation/testMocks';
import IdeationCampaignsScreen from './ideation-campaigns';

const campaigns = jest.mocked(getIdeationCampaigns);
const streets = { id: 5, title: 'Greener streets', description: 'For the high street.', challenges_count: 3, status: 'active' as const };

describe('the campaigns', () => {
  beforeEach(() => { jest.clearAllMocks(); campaigns.mockResolvedValue(page([streets])); });

  it('says what each one is, with its stage in words, and opens it', async () => {
    render(<IdeationCampaignsScreen />);
    fireEvent.press(await screen.findByLabelText('Greener streets. Active. 3 challenges. For the high street.'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/ideation-campaign-detail', params: { id: '5' } });
  });

  it('loads the next page at the end', async () => {
    campaigns.mockImplementation(async (cursor) => (cursor ? page([{ ...streets, id: 6 }]) : page([streets], true)));
    render(<IdeationCampaignsScreen />);
    await screen.findByTestId('campaign-card-5');
    act(() => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
    expect(await screen.findByTestId('campaign-card-6')).toBeTruthy();
  });

  it('tells an empty list from a failed one', async () => {
    campaigns.mockRejectedValueOnce(new ApiResponseError(422, 'Broken')).mockResolvedValue(page([]));
    render(<IdeationCampaignsScreen />);
    expect(await screen.findByText('We couldn’t load the campaigns.')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('No Campaigns Yet')).toBeTruthy();
  });
});
