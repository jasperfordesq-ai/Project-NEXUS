// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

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
jest.mock('@/lib/api/ideation', () => ({ getIdeationCampaign: jest.fn() }));

import { router } from 'expo-router';

import { ApiResponseError } from '@/lib/api/client';
import { getIdeationCampaign, type IdeationCampaign } from '@/lib/api/ideation';
import { announceIdeationChange } from '@/lib/ideation/ideationChanges';
import IdeationCampaignDetailScreen from './ideation-campaign-detail';

const campaign = jest.mocked(getIdeationCampaign);
const streets: IdeationCampaign = {
  id: 5, title: 'Greener streets', description: 'For the high street.', status: 'completed', challenges_count: 1,
  challenges: [{ id: 21, title: 'Plant more trees', status: 'open', ideas_count: 4 }],
};

describe('a campaign', () => {
  beforeEach(() => { jest.clearAllMocks(); mockParams = { id: '5' }; campaign.mockResolvedValue(streets); });

  it('shows its stage in words and opens its challenges', async () => {
    render(<IdeationCampaignDetailScreen />);
    expect(await screen.findByText('Completed')).toBeTruthy();
    expect(screen.getByText('For the high street.')).toBeTruthy();
    // An older server sends no description with these, and the card must not mind.
    fireEvent.press(screen.getByLabelText('Plant more trees. Open. 4 ideas'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/ideation-detail', params: { id: '21' } });
  });

  it('reads itself again when one of its challenges was deleted or moved on, and only then', async () => {
    render(<IdeationCampaignDetailScreen />);
    await screen.findByText('Completed');
    act(() => {
      announceIdeationChange({ type: 'challenge-deleted', id: 99 });
      announceIdeationChange({ type: 'challenge', id: 21, fields: { status: 'open', ideas_count: 4 } });
    });
    expect(campaign).toHaveBeenCalledTimes(1);
    campaign.mockResolvedValue({ ...streets, challenges: [], challenges_count: 0 });
    act(() => announceIdeationChange({ type: 'challenge-deleted', id: 21 }));
    await waitFor(() => expect(screen.queryByText('Plant more trees')).toBeNull());
  });

  it('says so when it has no challenges', async () => {
    campaign.mockResolvedValue({ ...streets, challenges: [], challenges_count: 0 });
    render(<IdeationCampaignDetailScreen />);
    expect(await screen.findByText('No challenges yet')).toBeTruthy();
  });

  it('asks nothing for a link without a number', () => {
    mockParams = {};
    render(<IdeationCampaignDetailScreen />);
    expect(screen.getByTestId('ideation-campaign-refused')).toBeTruthy();
    expect(campaign).not.toHaveBeenCalled();
  });

  // A campaign that is gone answers 404 every time: a Retry there could never work.
  it('🔴 offers no dead Retry for one that is gone, and a live one for a failure', async () => {
    campaign.mockRejectedValueOnce(new ApiResponseError(404, 'Gone'));
    const { unmount } = render(<IdeationCampaignDetailScreen />);
    expect(await screen.findByTestId('ideation-campaign-refused')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
    unmount();
    campaign.mockRejectedValueOnce(new ApiResponseError(422, 'Broken'));
    render(<IdeationCampaignDetailScreen />);
    fireEvent.press(await screen.findByText('Retry'));
    expect(await screen.findByText('Greener streets')).toBeTruthy();
  });
});
