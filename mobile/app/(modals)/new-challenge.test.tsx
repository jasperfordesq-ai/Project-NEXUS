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
jest.mock('@/lib/ideation/pageActions', () => ({ leavePage: jest.fn() }));
jest.mock('@/components/events/EventDateTimeField', () => {
  const { Text, TextInput, View } = require('react-native');
  return ({ value, onChange, error, testID }: { value: string; onChange: (value: string) => void; error?: string; testID: string }) => (
    <View><TextInput testID={testID} value={value} onChangeText={onChange} /><Text>{error}</Text></View>
  );
});
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn().mockResolvedValue({ canceled: false, assets: [{ uri: 'file:///big.jpg' }] }) }));
jest.mock('@/lib/media/prepareImageForUpload', () => ({ prepareImageForUpload: jest.fn().mockResolvedValue({ uri: 'file:///small.jpg' }) }));
jest.mock('@/lib/api/ideation', () => Object.fromEntries([
  'createIdeationChallenge', 'getIdeationChallenge', 'updateIdeationChallenge', 'getIdeationCategories', 'getIdeationTemplates', 'uploadIdeationChallengeImage',
].map((name) => [name, jest.fn()])));

import { router } from 'expo-router';

import { ApiResponseError } from '@/lib/api/client';
import * as api from '@/lib/api/ideation';
import { leavePage } from '@/lib/ideation/pageActions';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';
import NewChallengeRoute from './new-challenge';

const mocked = jest.mocked(api);
const saved = (over: Partial<api.IdeationChallenge> = {}) => ({
  id: 14, title: 'Greener streets', description: 'More trees.', status: 'voting', category: 'Environment', category_id: 5, tags: ['trees', 'parks'],
  evaluation_criteria: '["Cheap","Quick"]', max_ideas_per_user: 2, ...over,
}) as api.IdeationChallenge;
const send = () => fireEvent.press(screen.getByTestId('challenge-submit'));
const fill = async (title = 'Greener streets', description = 'More trees.') => {
  const view = render(<NewChallengeRoute />);
  await act(async () => {});
  fireEvent.changeText(screen.getByTestId('challenge-title'), title);
  fireEvent.changeText(screen.getByTestId('challenge-description'), description);
  return view;
};
const edit = async (challenge = saved()) => {
  mockParams = { id: '14', mode: 'edit' };
  mocked.getIdeationChallenge.mockResolvedValue(challenge);
  render(<NewChallengeRoute />);
  await screen.findByDisplayValue(challenge.title);
  await act(async () => {});
};

describe('setting a challenge', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockUser = { id: 7, is_admin: true };
    mocked.createIdeationChallenge.mockResolvedValue(saved());
    mocked.updateIdeationChallenge.mockResolvedValue(saved());
    mocked.getIdeationCategories.mockResolvedValue([{ id: 5, name: 'Environment' }]);
    mocked.getIdeationTemplates.mockResolvedValue([]);
  });

  it('is for organisers: a member is told so and sent to the challenges', () => {
    mockUser = { id: 7, role: 'member' };
    render(<NewChallengeRoute />);
    expect(screen.queryByTestId('challenge-title')).toBeNull();
    fireEvent.press(screen.getByText('Show all challenges'));
    expect(router.replace).toHaveBeenCalledWith('/(modals)/ideation');
  });

  it('sends everything, then takes the place of the form with the new page', async () => {
    await fill();
    fireEvent.press(screen.getByText('Environment'));
    fireEvent.changeText(screen.getByTestId('challenge-criteria'), 'Cheap\n\n Quick ');
    fireEvent.changeText(screen.getByTestId('challenge-tags'), 'trees, parks,trees');
    fireEvent.changeText(screen.getByTestId('challenge-max-ideas'), '3');
    fireEvent.press(screen.getByText('Save draft'));
    expect(screen.getByText('Only organisers see a draft. Publish it from its own page.')).toBeTruthy();
    send();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith({ pathname: '/(modals)/ideation-detail', params: { id: '14' } }));
    expect(mocked.createIdeationChallenge).toHaveBeenCalledWith({
      title: 'Greener streets', description: 'More trees.', category: 'Environment', category_id: 5, evaluation_criteria: ['Cheap', 'Quick'],
      tags: ['trees', 'parks'], prize_description: null, submission_deadline: null, voting_deadline: null, max_ideas_per_user: 3, status: 'draft',
    }, expect.any(String));
    // Going back must never lead to a form that has been sent (S4-14).
    expect(router.push).not.toHaveBeenCalled();
  });

  it('says beside each box what is wrong, and sends nothing', async () => {
    await fill('', '');
    fireEvent.changeText(screen.getByTestId('challenge-max-ideas'), '51');
    send();
    for (const words of ['Give it a title', 'Add a description', 'Use a whole number between 1 and 50.']) expect(screen.getByText(words)).toBeTruthy();
    expect(mocked.createIdeationChallenge).not.toHaveBeenCalled();
  });

  it('sends one challenge for two quick taps, and the same key after a lost answer', async () => {
    mocked.createIdeationChallenge.mockRejectedValueOnce(new Error('Connection lost'));
    await fill();
    act(() => { send(); send(); });
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not create challenge', variant: 'danger' })));
    expect(mocked.createIdeationChallenge).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('challenge-title').props.value).toBe('Greener streets');
    send();
    await waitFor(() => expect(mocked.createIdeationChallenge).toHaveBeenCalledTimes(2));
    expect(mocked.createIdeationChallenge.mock.calls[1]).toEqual(mocked.createIdeationChallenge.mock.calls[0]);
  });

  it('adds the photo after the challenge, and says so when only the photo failed', async () => {
    mocked.uploadIdeationChallengeImage.mockRejectedValueOnce(new Error('Too slow'));
    await fill();
    fireEvent.press(screen.getByTestId('ideation-photo-pick'));
    await screen.findByTestId('ideation-photo-remove');
    send();
    await waitFor(() => expect(mocked.uploadIdeationChallengeImage).toHaveBeenCalledWith(14, 'file:///small.jpg'));
    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'warning' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
  });

  it('sends nothing while a large photo is still being made ready', async () => {
    let ready: (value: { uri: string }) => void = () => undefined;
    jest.mocked(prepareImageForUpload).mockImplementationOnce(() => new Promise((resolve) => { ready = resolve as typeof ready; }));
    await fill();
    fireEvent.press(screen.getByTestId('ideation-photo-pick'));
    await act(async () => {});
    send();
    expect(mocked.createIdeationChallenge).not.toHaveBeenCalled();
    await act(async () => { ready({ uri: 'file:///small.jpg' }); });
    send();
    await waitFor(() => expect(mocked.uploadIdeationChallengeImage).toHaveBeenCalledWith(14, 'file:///small.jpg'));
  });

  it('warns before typed words are lost, and stands down once they are saved', async () => {
    await fill();
    expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: true, hasSaved: false }));
    send();
    await waitFor(() => expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ hasSaved: true, isSaving: false })));
  });

  it('leaves a member who walked away where they are', async () => {
    let finish: (value: api.IdeationChallenge) => void = () => undefined;
    mocked.createIdeationChallenge.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const { unmount } = await fill();
    send();
    unmount();
    await act(async () => { finish(saved()); });
    expect(router.replace).not.toHaveBeenCalled();
    expect(mockToast).not.toHaveBeenCalled();
  });

  it('fills only the empty boxes from a template', async () => {
    mocked.getIdeationTemplates.mockResolvedValue([{ id: 2, title: 'Clean-up day', description: 'What needs cleaning?', evaluation_criteria: ['Safe'], default_category_id: 5 }]);
    render(<NewChallengeRoute />);
    await screen.findByText('Clean-up day');
    fireEvent.changeText(screen.getByTestId('challenge-title'), 'My own title');
    fireEvent.press(screen.getByText('Clean-up day'));
    expect(screen.getByTestId('challenge-title').props.value).toBe('My own title');
    expect(screen.getByTestId('challenge-description').props.value).toBe('What needs cleaning?');
    expect(screen.getByTestId('challenge-criteria').props.value).toBe('Safe');
  });

  it('takes a first template’s words out again when another is chosen, and keeps what was typed', async () => {
    mocked.getIdeationTemplates.mockResolvedValue([
      { id: 2, title: 'Clean-up day', description: 'What needs cleaning?', prize_description: 'Cake', max_ideas_per_user: 2, default_category_id: 5 },
      { id: 3, title: 'Street party', description: 'Who brings what?' },
    ]);
    render(<NewChallengeRoute />);
    fireEvent.press(await screen.findByText('Clean-up day'));
    fireEvent.changeText(screen.getByTestId('challenge-title'), 'My own title');
    fireEvent.press(screen.getByText('Street party'));
    send();
    await waitFor(() => expect(mocked.createIdeationChallenge).toHaveBeenCalledWith(expect.objectContaining({
      title: 'My own title', description: 'Who brings what?', prize_description: null, max_ideas_per_user: null, category_id: null,
    }), expect.any(String)));
  });

  describe('changing one', () => {
    it('goes by the server’s answer for this challenge, not by the role word', async () => {
      mockUser = { id: 7, role: 'member' };
      await edit(saved({ can_manage: true }));
      expect(screen.getByTestId('challenge-submit')).toBeTruthy();
      screen.unmount();
      mocked.getIdeationChallenge.mockResolvedValue(saved({ can_manage: false }));
      render(<NewChallengeRoute />);
      expect(await screen.findByTestId('new-challenge-organisers-only')).toBeTruthy();
    });

    it('fills the form once, sends every part back, and returns to the challenge', async () => {
      await edit();
      expect(screen.getByTestId('challenge-tags').props.value).toBe('trees, parks');
      expect(screen.queryByTestId('challenge-status')).toBeNull();
      fireEvent.changeText(screen.getByTestId('challenge-title'), 'Greener roads');
      send();
      await waitFor(() => expect(leavePage).toHaveBeenCalledWith({ pathname: '/(modals)/ideation-detail', params: { id: '14' } }));
      const [id, payload] = mocked.updateIdeationChallenge.mock.calls[0];
      expect(id).toBe(14);
      expect(payload).toMatchObject({ title: 'Greener roads', category: 'Environment', category_id: 5, tags: ['trees', 'parks'], evaluation_criteria: ['Cheap', 'Quick'], max_ideas_per_user: 2 });
      // Its stage is changed on its own page; sending one from here would reopen a closed challenge.
      expect(payload).not.toHaveProperty('status');
    });

    it('keeps a category an older challenge has only in words', async () => {
      await edit(saved({ category: 'Town square', category_id: null }));
      send();
      await waitFor(() => expect(mocked.updateIdeationChallenge).toHaveBeenCalledWith(14, expect.objectContaining({ category: 'Town square', category_id: null })));
    });

    // An empty form over a saved challenge, once saved, would wipe it (S4-03).
    it('🔴 shows no form when the challenge could not be read, and tries again', async () => {
      mockParams = { id: '14', mode: 'edit' };
      mocked.getIdeationChallenge.mockRejectedValueOnce(new ApiResponseError(422, 'Broken')).mockResolvedValue(saved());
      render(<NewChallengeRoute />);
      await screen.findByTestId('new-challenge-load-failed');
      expect(screen.queryByTestId('challenge-submit')).toBeNull();
      fireEvent.press(screen.getByText('Retry'));
      expect(await screen.findByDisplayValue('Greener streets')).toBeTruthy();
    });
  });

  /*
    🔴 Closing times are the community's own clock everywhere (24 Dec 2026). They were read and
    written on the phone's clock, so an organiser abroad saw and saved another time.
  */
  describe('the closing times', () => {
    it.each([['a day and a time', '2099-07-15T20:00'], ['a day alone', '2099-07-15']])('sends %s as it was chosen', async (_what, chosen) => {
      await fill();
      fireEvent.changeText(screen.getByTestId('challenge-submission-deadline'), chosen);
      send();
      await waitFor(() => expect(mocked.createIdeationChallenge).toHaveBeenCalledWith(expect.objectContaining({ submission_deadline: chosen, voting_deadline: null }), expect.any(String)));
    });

    it('shows the community’s clock whatever zone the phone is in, and saving again moves nothing', async () => {
      await edit(saved({ submission_deadline: '2099-07-15T20:00:00+09:00', voting_deadline: '2099-07-31T23:59:59+09:00' }));
      expect(screen.getByTestId('challenge-submission-deadline').props.value).toBe('2099-07-15T20:00');
      expect(screen.getByTestId('challenge-voting-deadline').props.value).toBe('2099-07-31');
      expect(screen.getByText('Your community’s time (Asia/Tokyo).')).toBeTruthy();
      expect(screen.getByText('Closes at the end of that day.')).toBeTruthy();
      send();
      await waitFor(() => expect(mocked.updateIdeationChallenge).toHaveBeenCalledWith(14, expect.objectContaining({ submission_deadline: '2099-07-15T20:00', voting_deadline: '2099-07-31' })));
    });

    it('takes one away', async () => {
      await edit(saved({ submission_deadline: '2099-07-15T20:00:00+09:00' }));
      fireEvent.press(screen.getByTestId('challenge-submission-deadline-clear'));
      send();
      await waitFor(() => expect(mocked.updateIdeationChallenge).toHaveBeenCalledWith(14, expect.objectContaining({ submission_deadline: null })));
    });

    // The time field starts at 17:00, so "today" in the evening made a challenge that was already over.
    it('refuses a time that has passed, but leaves an old challenge the dates it had', async () => {
      await fill();
      fireEvent.changeText(screen.getByTestId('challenge-submission-deadline'), '2020-07-15T17:00');
      send();
      expect(screen.getByText('That time has already passed. Choose a later one.')).toBeTruthy();
      expect(mocked.createIdeationChallenge).not.toHaveBeenCalled();
      screen.unmount();
      await edit(saved({ submission_deadline: '2020-07-15T17:00:00+09:00' }));
      send();
      await waitFor(() => expect(mocked.updateIdeationChallenge).toHaveBeenCalledWith(14, expect.objectContaining({ submission_deadline: '2020-07-15T17:00' })));
    });

    it('refuses votes that close before ideas do; the same day is fine when it lasts longer', async () => {
      await fill();
      fireEvent.changeText(screen.getByTestId('challenge-submission-deadline'), '2099-07-15');
      fireEvent.changeText(screen.getByTestId('challenge-voting-deadline'), '2099-07-15T20:00');
      send();
      expect(screen.getByText('Voting can’t close before ideas do.')).toBeTruthy();
      expect(mocked.createIdeationChallenge).not.toHaveBeenCalled();
      fireEvent.changeText(screen.getByTestId('challenge-submission-deadline'), '2099-07-15T19:00');
      send();
      await waitFor(() => expect(mocked.createIdeationChallenge).toHaveBeenCalled());
    });
  });
});
