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
jest.mock('@/lib/api/ideation', () => ({ getIdeationOutcomes: jest.fn() }));

import { router } from 'expo-router';

import { ApiResponseError } from '@/lib/api/client';
import { getIdeationOutcomes } from '@/lib/api/ideation';
import { announceIdeationChange } from '@/lib/ideation/ideationChanges';
import IdeationOutcomesScreen from './ideation-outcomes';

const outcomes = jest.mocked(getIdeationOutcomes);

describe('the results', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    outcomes.mockResolvedValue({
      total: 10, implemented: 4, in_progress: 3, not_started: 2, abandoned: 1,
      outcomes: [
        { challenge_id: 21, challenge_title: 'Plant more trees', winning_idea_id: 31, winning_idea_title: 'Orchard', status: 'implemented', impact_description: 'Twelve trees.', updated_at: null },
        { challenge_id: 22, challenge_title: 'Quieter roads', winning_idea_id: null, winning_idea_title: null, status: 'not_started', impact_description: null, updated_at: null },
      ],
    });
  });

  it('reads itself again when a result was recorded further on', async () => {
    render(<IdeationOutcomesScreen />);
    await screen.findByTestId('outcome-21');
    act(() => announceIdeationChange({ type: 'outcome', challengeId: 21 }));
    await waitFor(() => expect(outcomes).toHaveBeenCalledTimes(2));
  });

  it('counts every stage, the abandoned ones too', async () => {
    render(<IdeationOutcomesScreen />);
    for (const words of ['Implemented: 4', 'In Progress: 3', 'Not Started: 2', 'Abandoned: 1']) expect(await screen.findByLabelText(words)).toBeTruthy();
    expect(screen.getByText('Twelve trees.')).toBeTruthy();
  });

  it('opens the challenge, and the winning idea where there is one', async () => {
    render(<IdeationOutcomesScreen />);
    fireEvent.press(await screen.findByTestId('outcome-challenge-21'));
    fireEvent.press(screen.getByLabelText('Open the winning idea: Orchard'));
    expect(jest.mocked(router.push).mock.calls.map(([href]) => href)).toEqual([
      { pathname: '/(modals)/ideation-detail', params: { id: '21' } },
      { pathname: '/(modals)/ideation-idea', params: { id: '31', challengeId: '21' } },
    ]);
    expect(screen.queryByTestId('outcome-winner-22')).toBeNull();
  });

  it('tells "nothing yet" from a failure', async () => {
    outcomes.mockRejectedValueOnce(new ApiResponseError(422, 'Broken'))
      .mockResolvedValue({ total: 0, implemented: 0, in_progress: 0, not_started: 0, abandoned: 0, outcomes: [] });
    render(<IdeationOutcomesScreen />);
    expect(await screen.findByText('We couldn’t load the results.')).toBeTruthy();
    fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('No outcomes yet')).toBeTruthy();
  });
});
