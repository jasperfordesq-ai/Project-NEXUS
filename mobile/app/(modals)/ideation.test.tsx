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
jest.mock('@/lib/api/ideation', () => ({ getIdeationChallenges: jest.fn(), getIdeationCategories: jest.fn(), getIdeationTags: jest.fn() }));

import { FlatList, RefreshControl } from 'react-native';
import { router } from 'expo-router';

import { ApiResponseError } from '@/lib/api/client';
import * as api from '@/lib/api/ideation';
import { announceIdeationChange } from '@/lib/ideation/ideationChanges';
import { page } from '@/lib/ideation/testMocks';
import IdeationScreen from './ideation';

const challenges = jest.mocked(api.getIdeationChallenges);
const park = { id: 12, title: 'Improve the park', description: '<p>Safer   paths.</p>', status: 'open', category: 'Environment', ideas_count: 3 } as api.IdeationChallenge;
const hall = { id: 13, title: 'A warmer hall', description: '', status: 'closed', ideas_count: 1 } as api.IdeationChallenge;

describe('the list of challenges', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockUser = { id: 7 };
    challenges.mockResolvedValue(page([park, hall]));
    jest.mocked(api.getIdeationCategories).mockResolvedValue([{ id: 5, name: 'Environment' }]);
    jest.mocked(api.getIdeationTags).mockResolvedValue([{ tag: 'parks', count: 2 }]);
  });

  it('says what each challenge is in one breath, and opens it', async () => {
    render(<IdeationScreen />);
    fireEvent.press(await screen.findByLabelText('Improve the park. Open. 3 ideas. Environment. Safer paths.'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/ideation-detail', params: { id: '12' } });
    expect(screen.getByLabelText('A warmer hall. Closed. 1 idea')).toBeTruthy();
  });

  it('asks the server for the stage, the saved ones, the category, the tag and the words chosen', async () => {
    render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    fireEvent.press(screen.getByTestId('ideation-stage-voting'));
    await waitFor(() => expect(challenges).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'voting', saved: false, cursor: null })));
    fireEvent.press(screen.getByTestId('ideation-stage-saved'));
    await waitFor(() => expect(challenges).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'all', saved: true })));
    fireEvent.press(await screen.findByTestId('ideation-category-5'));
    await waitFor(() => expect(challenges).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: 5, tag: null })));
    fireEvent.press(screen.getByTestId('ideation-tag-parks'));
    await waitFor(() => expect(challenges).toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: null, tag: 'parks' })));
    fireEvent.changeText(screen.getByTestId('ideation-search'), ' paths ');
    await waitFor(() => expect(challenges).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'paths' })));
  });

  it('starts from what the link asked for', async () => {
    mockParams = { tag: 'benches', status: 'closed' };
    render(<IdeationScreen />);
    await waitFor(() => expect(challenges).toHaveBeenCalledWith(expect.objectContaining({ status: 'closed', tag: 'benches' })));
    expect((await screen.findByTestId('ideation-tag-benches')).props.accessibilityState).toMatchObject({ selected: true });
  });

  it('opens campaigns and results', async () => {
    render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    fireEvent.press(screen.getByTestId('ideation-campaigns'));
    fireEvent.press(screen.getByTestId('ideation-results'));
    expect(jest.mocked(router.push).mock.calls.map(([href]) => href)).toEqual(['/(modals)/ideation-campaigns', '/(modals)/ideation-outcomes']);
  });

  /*
    🔴 The list asked for one page and stopped: a community with more challenges than fit a page
    had the rest invisible, with no hint. Audit F-6, 2026-09-09.
  */
  it('loads the next page as the member reaches the end, and says when there is no more', async () => {
    challenges.mockImplementation(async ({ cursor } = {}) => (cursor ? page([hall]) : page([park], true)));
    render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    expect(screen.queryByText("You've reached the end")).toBeNull();
    act(() => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
    expect(await screen.findByTestId('challenge-card-13')).toBeTruthy();
    expect(challenges).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: 'next' }));
  });

  it('keeps the rows when only the next page fails, and lets the member ask for it again', async () => {
    let fails = true;
    challenges.mockImplementation(async ({ cursor } = {}) => {
      if (!cursor) return page([park], true);
      if (fails) throw new ApiResponseError(422, 'Out of order');
      return page([hall]);
    });
    render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    act(() => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
    expect(await screen.findByText('Out of order')).toBeTruthy();
    expect(screen.getByTestId('challenge-card-12')).toBeTruthy();
    fails = false;
    fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByTestId('challenge-card-13')).toBeTruthy();
  });

  it('offers a way out when nothing matches', async () => {
    challenges.mockImplementation(async ({ status } = {}) => page(status === 'voting' ? [] : [park]));
    render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    fireEvent.press(screen.getByTestId('ideation-stage-voting'));
    fireEvent.press(await screen.findByTestId('ideation-show-all'));
    expect(await screen.findByTestId('challenge-card-12')).toBeTruthy();
  });

  it('tells a failure from an empty community, and tries again', async () => {
    challenges.mockRejectedValueOnce(new ApiResponseError(422, 'Broken')).mockResolvedValue(page([]));
    render(<IdeationScreen />);
    expect(await screen.findByText("We couldn't load the challenges.")).toBeTruthy();
    expect(screen.queryByText('No challenges yet')).toBeNull();
    fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByText('No challenges yet')).toBeTruthy();
  });

  it('gives organisers the way to a new challenge, and the stages only they are sent', async () => {
    const { unmount } = render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    expect(screen.queryByTestId('top-bar-action')).toBeNull();
    expect(screen.queryByTestId('ideation-stage-draft')).toBeNull();
    unmount();
    mockUser = { id: 7, is_admin: true };
    render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    expect(screen.getByTestId('ideation-stage-draft')).toBeTruthy();
    fireEvent.press(screen.getByTestId('top-bar-action'));
    expect(router.push).toHaveBeenCalledWith('/(modals)/new-challenge');
  });

  it('shows what was done on another page without loading the list again', async () => {
    render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    const asked = challenges.mock.calls.length;
    act(() => {
      announceIdeationChange({ type: 'challenge', id: 12, fields: { ideas_count: 4 } });
      announceIdeationChange({ type: 'challenge-deleted', id: 13 });
    });
    expect(screen.getByText('4 ideas')).toBeTruthy();
    expect(screen.queryByTestId('challenge-card-13')).toBeNull();
    expect(challenges).toHaveBeenCalledTimes(asked);
  });

  it('turns the pull wheel only for a pull', async () => {
    render(<IdeationScreen />);
    await screen.findByTestId('challenge-card-12');
    const wheel = () => screen.UNSAFE_getByType(FlatList).props.refreshControl as React.ReactElement<React.ComponentProps<typeof RefreshControl>>;
    expect(wheel().props.refreshing).toBe(false);
    act(() => { wheel().props.onRefresh?.(); });
    expect(wheel().props.refreshing).toBe(true);
    await waitFor(() => expect(wheel().props.refreshing).toBe(false));
  });
});
