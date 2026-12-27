// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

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
jest.mock('@/lib/api/comments', () => ({ getComments: jest.fn().mockResolvedValue({ count: 2, comments: [] }) }));
jest.mock('@/components/comments/CommentSheet', () => {
  const { View } = require('react-native');
  return ({ visible, targetType, targetId }: { visible: boolean; targetType: string; targetId: number }) => (visible ? <View testID={`talk-${targetType}-${targetId}`} /> : null);
});
jest.mock('@/lib/ideation/pageActions', () => ({ sharePage: jest.fn(), leavePage: jest.fn() }));
jest.mock('@/lib/api/ideation', () => Object.fromEntries([
  'getIdeationChallenge', 'getIdeationIdeas', 'getIdeationDrafts', 'getIdeationTeams', 'getIdeationOutcome', 'getIdeationCampaigns',
  'toggleIdeationSaved', 'setIdeationChallengeStatus', 'duplicateIdeationChallenge', 'deleteIdeationChallenge', 'linkIdeationCampaign',
  'saveIdeationOutcome', 'voteIdeationIdea', 'submitIdeationIdea', 'saveIdeationDraft', 'updateIdeationIdea', 'uploadIdeationIdeaImage',
  'removeIdeationIdeaImage', 'addIdeationLink', 'deleteIdeationMedia',
].map((name) => [name, jest.fn()])));

import { FlatList } from 'react-native';
import { router } from 'expo-router';

import { ApiResponseError } from '@/lib/api/client';
import * as api from '@/lib/api/ideation';
import { onIdeationChange } from '@/lib/ideation/ideationChanges';
import { leavePage, sharePage } from '@/lib/ideation/pageActions';
import { page } from '@/lib/ideation/testMocks';
import IdeationDetailScreen from './ideation-detail';

const mocked = jest.mocked(api);
const challenge = (over: Partial<api.IdeationChallenge> = {}) => ({
  id: 12, title: 'Improve the park', description: '<p>Safer paths.</p>', status: 'open', ideas_count: 1,
  accepting_submissions: true, can_manage: false, creator: { id: 3, name: 'Ada' }, ...over,
}) as api.IdeationChallenge;
const idea = (over: Partial<api.IdeationIdea> = {}) => ({
  id: 44, challenge_id: 12, user_id: 9, title: 'Better lighting', description: 'By the west gate.', status: 'submitted',
  votes_count: 4, has_voted: false, can_vote: true, creator: { id: 9, name: 'Sam' }, ...over,
}) as api.IdeationIdea;

const open = async () => {
  render(<IdeationDetailScreen />);
  await screen.findByTestId('challenge-about');
  await waitFor(() => expect(mocked.getIdeationIdeas).toHaveBeenCalled());
  await act(async () => {});
};
const answer = async () => { await act(async () => { await mockConfirm.mock.calls.at(-1)?.[0].onConfirm(); }); };
const menu = (label: string) => { fireEvent.press(screen.getByTestId('top-bar-action')); fireEvent.press(within(screen.getByTestId('menu')).getByText(label)); };

describe('a challenge', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { id: '12' };
    mockUser = { id: 7 };
    mocked.getIdeationChallenge.mockResolvedValue(challenge());
    mocked.getIdeationIdeas.mockResolvedValue(page([idea()]));
    mocked.getIdeationDrafts.mockResolvedValue([]);
    mocked.getIdeationTeams.mockResolvedValue([]);
    mocked.getIdeationOutcome.mockResolvedValue(null);
    mocked.voteIdeationIdea.mockResolvedValue({ voted: true, votes_count: 5 });
    mocked.submitIdeationIdea.mockResolvedValue({ id: 99 });
  });

  it('shows what is asked, by whom, until when and how an idea is chosen', async () => {
    mocked.getIdeationChallenge.mockResolvedValue(challenge({
      submission_deadline: '2099-07-15T20:00:00+09:00', prize_description: 'A tree', evaluation_criteria: '["Cheap","Quick"]', tags: ['parks'], max_ideas_per_user: 3, user_idea_count: 1,
    }));
    await open();
    for (const words of ['Improve the park', 'Safer paths.', 'Created by Ada', 'A tree', 'Cheap', 'Quick', 'Your ideas: 1/3', 'Better lighting']) expect(screen.getByText(words)).toBeTruthy();
    // The community's own clock, whatever zone this phone is in.
    expect(screen.getByText(/15 July 2099, 20:00|July 15, 2099, 0?8:00/)).toBeTruthy();
    fireEvent.press(screen.getByTestId('challenge-tag-parks'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/ideation', params: { tag: 'parks' } });
  });

  it('opens an idea, the talk about the challenge, a team and the winning idea', async () => {
    mocked.getIdeationChallenge.mockResolvedValue(challenge({ status: 'closed', accepting_submissions: false }));
    mocked.getIdeationTeams.mockResolvedValue([{ idea_id: 44, idea_title: 'Better lighting', group_id: 80, group_name: 'Light crew' }]);
    mocked.getIdeationOutcome.mockResolvedValue({ challenge_id: 12, status: 'implemented', winning_idea_id: 44, winning_idea: { id: 44, title: 'Better lighting' }, impact_description: 'Ten new lamps.' });
    await open();
    expect(await screen.findByText('Ten new lamps.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('challenge-winner'));
    fireEvent.press(await screen.findByTestId('challenge-team-80'));
    fireEvent.press(await screen.findByTestId('idea-card-44'));
    const idea44 = { pathname: '/(modals)/ideation-idea', params: { id: '44', challengeId: '12' } };
    expect(jest.mocked(router.push).mock.calls.map(([href]) => href)).toEqual([idea44, { pathname: '/(modals)/group-detail', params: { id: '80' } }, idea44]);
    fireEvent.press(screen.getByTestId('challenge-comments-open'));
    expect(screen.getByTestId('talk-challenge-12')).toBeTruthy();
  });

  it('lists the member’s own drafts apart, and never anybody else’s', async () => {
    mocked.getIdeationIdeas.mockResolvedValue(page([idea(), idea({ id: 45, title: 'Not yet shared', status: 'draft' })]));
    mocked.getIdeationDrafts.mockResolvedValue([idea({ id: 46, title: 'My half idea', status: 'draft' })]);
    await open();
    expect(screen.queryByText('Not yet shared')).toBeNull();
    fireEvent.press(await screen.findByTestId('challenge-draft-46'));
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/ideation-idea', params: { id: '46', challengeId: '12', edit: '1' } });
  });

  it('never says "no ideas" while the ideas are still coming, or when they failed', async () => {
    let fail: (error: Error) => void = () => undefined;
    mocked.getIdeationIdeas.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
    await open();
    expect(screen.queryByText('No ideas yet')).toBeNull();
    await act(async () => { fail(new ApiResponseError(422, 'Broken')); });
    expect(screen.getByText("We couldn't load the ideas.")).toBeTruthy();
    expect(screen.queryByText('No ideas yet')).toBeNull();
  });

  it('sorts, and loads more ideas at the end of the list', async () => {
    mocked.getIdeationIdeas.mockImplementation(async (_id, _sort, cursor) => (cursor ? page([idea({ id: 47, title: 'Third' })]) : page([idea(), idea({ id: 45, title: 'Second' })], true)));
    await open();
    act(() => { screen.UNSAFE_getByType(FlatList).props.onEndReached(); });
    expect(await screen.findByText('Third')).toBeTruthy();
    expect(mocked.getIdeationIdeas).toHaveBeenLastCalledWith(12, 'votes', 'next');
    fireEvent.press(screen.getByTestId('ideas-sort-newest'));
    await waitFor(() => expect(mocked.getIdeationIdeas).toHaveBeenLastCalledWith(12, 'newest', null));
  });

  describe('supporting an idea', () => {
    it('shows the new number without loading the list again', async () => {
      await open();
      const asked = mocked.getIdeationIdeas.mock.calls.length;
      fireEvent.press(await screen.findByTestId('ideation-vote-44'));
      expect(await screen.findByText('Supported · 5')).toBeTruthy();
      expect(mocked.voteIdeationIdea).toHaveBeenCalledWith(44, true, expect.any(String));
      expect(mocked.getIdeationIdeas).toHaveBeenCalledTimes(asked);
    });

    // The server TURNS a vote over: a second tap cast the vote and then took it away (F/F-12).
    it('🔴 takes one tap at a time, and says when it was refused', async () => {
      let refuse: (error: Error) => void = () => undefined;
      mocked.voteIdeationIdea.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
      await open();
      const button = await screen.findByTestId('ideation-vote-44');
      act(() => { fireEvent.press(button); fireEvent.press(button); });
      expect(mocked.voteIdeationIdea).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('ideation-vote-44').props.accessibilityState).toMatchObject({ disabled: true });
      await act(async () => { refuse(new ApiResponseError(422, 'Voting has closed')); });
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Voting has closed', variant: 'danger' }));
    });

    it('sends the same wish and key when a lost answer is tried again', async () => {
      mocked.voteIdeationIdea.mockRejectedValueOnce(new Error('Connection lost'));
      await open();
      fireEvent.press(await screen.findByTestId('ideation-vote-44'));
      await waitFor(() => expect(mockToast).toHaveBeenCalled());
      fireEvent.press(screen.getByTestId('ideation-vote-44'));
      await waitFor(() => expect(mocked.voteIdeationIdea).toHaveBeenCalledTimes(2));
      expect(mocked.voteIdeationIdea.mock.calls[1]).toEqual(mocked.voteIdeationIdea.mock.calls[0]);
    });

    it('offers no button the server would refuse', async () => {
      mocked.getIdeationIdeas.mockResolvedValue(page([idea({ can_vote: false })]));
      await open();
      expect(await screen.findByText('4 supporters')).toBeTruthy();
      expect(screen.queryByTestId('ideation-vote-44')).toBeNull();
    });
  });

  describe('sharing an idea', () => {
    const write = async (title = 'More benches', description = 'By the pond.') => {
      await open();
      fireEvent.press(screen.getByTestId('ideation-share-idea'));
      fireEvent.changeText(screen.getByTestId('idea-form-title'), title);
      fireEvent.changeText(screen.getByTestId('idea-form-description'), description);
    };

    it('sends it, closes the form and brings the list up to date', async () => {
      await write();
      expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: true }));
      const asked = mocked.getIdeationIdeas.mock.calls.length;
      fireEvent.press(screen.getByTestId('idea-form-share'));
      await waitFor(() => expect(screen.queryAllByTestId('idea-form')).toHaveLength(0));
      expect(mocked.submitIdeationIdea).toHaveBeenCalledWith(12, { title: 'More benches', description: 'By the pond.' }, expect.any(String));
      await waitFor(() => expect(mocked.getIdeationIdeas.mock.calls.length).toBeGreaterThan(asked));
      expect(mocked.getIdeationDrafts).toHaveBeenCalledTimes(2);
    });

    it('keeps it as a draft when asked', async () => {
      await write('Half an idea', '');
      fireEvent.press(screen.getByTestId('idea-form-draft'));
      await waitFor(() => expect(mocked.submitIdeationIdea).toHaveBeenCalledWith(12, { title: 'Half an idea', description: '', is_draft: true }, expect.any(String)));
    });

    it('keeps the words when sending fails, and uses the same key the next time', async () => {
      mocked.submitIdeationIdea.mockRejectedValueOnce(new Error('Connection lost'));
      await write();
      fireEvent.press(screen.getByTestId('idea-form-share'));
      await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' })));
      expect(screen.getByTestId('idea-form-title').props.value).toBe('More benches');
      fireEvent.press(screen.getByTestId('idea-form-share'));
      await waitFor(() => expect(mocked.submitIdeationIdea).toHaveBeenCalledTimes(2));
      expect(mocked.submitIdeationIdea.mock.calls[1]).toEqual(mocked.submitIdeationIdea.mock.calls[0]);
    });

    it('shows the newest first afterwards, where its author will find it', async () => {
      await write();
      fireEvent.press(screen.getByTestId('idea-form-share'));
      await waitFor(() => expect(mocked.getIdeationIdeas).toHaveBeenLastCalledWith(12, 'newest', null));
    });

    // The server keeps no draft without a title: it was refused with a general message.
    it('asks a draft for a title too', async () => {
      await write('', 'By the gate.');
      fireEvent.press(screen.getByTestId('idea-form-draft'));
      expect(screen.getByText('Give it a title')).toBeTruthy();
      expect(mocked.submitIdeationIdea).not.toHaveBeenCalled();
    });

    it('says beside each box what is missing, and sends nothing', async () => {
      await write('', '');
      fireEvent.press(screen.getByTestId('idea-form-share'));
      expect(screen.getByText('Give it a title')).toBeTruthy();
      expect(screen.getByText('Add a description')).toBeTruthy();
      expect(mocked.submitIdeationIdea).not.toHaveBeenCalled();
    });

    it('adds the web link, and says so when only that part failed', async () => {
      mocked.addIdeationLink.mockRejectedValueOnce(new ApiResponseError(422, 'No'));
      await write();
      fireEvent.changeText(screen.getByTestId('idea-form-link'), 'example.org/benches');
      fireEvent.press(screen.getByTestId('idea-form-share'));
      await waitFor(() => expect(mocked.addIdeationLink).toHaveBeenCalledWith(99, 'https://example.org/benches', null));
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Idea submitted.', variant: 'warning' }));
    });

    it('asks before throwing away what was typed', async () => {
      await write();
      fireEvent.press(screen.getByTestId('top-bar-back'));
      expect(screen.getByTestId('idea-form')).toBeTruthy();
      await answer();
      expect(screen.queryByTestId('idea-form')).toBeNull();
    });

    it('offers no form where the server takes no ideas, and says why', async () => {
      mocked.getIdeationChallenge.mockResolvedValue(challenge({ accepting_submissions: false, submission_unavailable_reason: 'limit' }));
      await open();
      expect(screen.queryByTestId('ideation-share-idea')).toBeNull();
      expect(screen.getByText('You have reached the idea limit for this challenge.')).toBeTruthy();
    });
  });

  it('saves the challenge for later', async () => {
    mocked.toggleIdeationSaved.mockResolvedValue({ favorited: true });
    await open();
    fireEvent.press(screen.getByTestId('challenge-save'));
    expect(await screen.findByLabelText('Remove from saved')).toBeTruthy();
  });

  it('gives a member only the share button', async () => {
    await open();
    fireEvent.press(screen.getByTestId('top-bar-action'));
    expect(screen.queryByTestId('menu')).toBeNull();
    expect(sharePage).toHaveBeenCalledWith('Improve the park', 'hour-timebank', '/ideation/12');
  });

  describe('for organisers', () => {
    beforeEach(() => { mocked.getIdeationChallenge.mockResolvedValue(challenge({ can_manage: true })); });

    it('moves the challenge on only after a yes', async () => {
      await open();
      menu('Change Status');
      fireEvent.press(within(screen.getByTestId('menu')).getByText('Move to Voting'));
      expect(mocked.setIdeationChallengeStatus).not.toHaveBeenCalled();
      await answer();
      expect(mocked.setIdeationChallengeStatus).toHaveBeenCalledWith(12, 'voting');
    });

    it('deletes only after a yes, tells the lists and leaves', async () => {
      const heard: string[] = [];
      const stop = onIdeationChange((change) => heard.push(change.type));
      await open();
      menu('Delete Challenge');
      expect(mocked.deleteIdeationChallenge).not.toHaveBeenCalled();
      await answer();
      stop();
      expect(mocked.deleteIdeationChallenge).toHaveBeenCalledWith(12);
      expect(heard).toContain('challenge-deleted');
      expect(leavePage).toHaveBeenCalledWith('/(modals)/ideation');
    });

    it('copies, edits and adds to a campaign', async () => {
      mocked.duplicateIdeationChallenge.mockResolvedValue({ id: 77 });
      mocked.getIdeationCampaigns.mockResolvedValue(page([{ id: 4, title: 'Greener town', description: null, challenges_count: 0 }]));
      await open();
      menu('Duplicate Challenge');
      await waitFor(() => expect(router.push).toHaveBeenCalledWith({ pathname: '/(modals)/ideation-detail', params: { id: '77' } }));
      menu('Edit Challenge');
      expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/new-challenge', params: { id: '12', mode: 'edit' } });
      await act(async () => {});
      menu('Add to a campaign');
      fireEvent.press(await screen.findByText('Greener town'));
      await waitFor(() => expect(mocked.linkIdeationCampaign).toHaveBeenCalledWith(4, 12));
    });

    it('records what came of it', async () => {
      await open();
      await screen.findByTestId('idea-card-44');
      menu('Record the result');
      const sheet = within(screen.getByTestId('sheet'));
      fireEvent.press(sheet.getByText('Implemented'));
      fireEvent.press(sheet.getByText('Better lighting'));
      fireEvent.changeText(sheet.getByTestId('outcome-impact'), 'Ten lamps.');
      fireEvent.press(sheet.getByTestId('outcome-save'));
      await waitFor(() => expect(mocked.saveIdeationOutcome).toHaveBeenCalledWith(12, { status: 'implemented', winning_idea_id: 44, impact_description: 'Ten lamps.' }));
    });

    // An empty form over a recorded result, once saved, wiped the winner and the words.
    it('🔴 shows no result form until what is recorded is known, and starts from it', async () => {
      const recorded = { id: 1, challenge_id: 12, status: 'implemented', winning_idea_id: 44, winning_idea: { id: 44, title: 'Better lighting' }, impact_description: 'Ten lamps.' } as api.IdeationOutcome;
      mocked.getIdeationOutcome.mockRejectedValueOnce(new ApiResponseError(422, 'Broken')).mockResolvedValue(recorded);
      await open();
      menu('Record the result');
      const sheet = within(screen.getByTestId('sheet'));
      expect(await sheet.findByText('We couldn’t load the results.')).toBeTruthy();
      expect(sheet.queryByTestId('outcome-save')).toBeNull();
      fireEvent.press(sheet.getByText('Retry'));
      expect((await sheet.findByTestId('outcome-impact')).props.value).toBe('Ten lamps.');
      fireEvent.press(sheet.getByText('Abandoned'));
      fireEvent.press(sheet.getByTestId('outcome-save'));
      await waitFor(() => expect(mocked.saveIdeationOutcome).toHaveBeenCalledWith(12, { status: 'abandoned', winning_idea_id: 44, impact_description: 'Ten lamps.' }));
    });

    it('reaches a winner further down than the ideas loaded so far', async () => {
      mocked.getIdeationIdeas.mockResolvedValueOnce(page([idea()], true)).mockResolvedValue(page([idea({ id: 45, title: 'A pond' })]));
      await open();
      menu('Record the result');
      const sheet = within(screen.getByTestId('sheet'));
      fireEvent.press(await sheet.findByTestId('outcome-more-ideas'));
      expect(await sheet.findByText('A pond')).toBeTruthy();
      expect(sheet.queryByTestId('outcome-more-ideas')).toBeNull();
    });

    it('asks before a changed result is closed, and just closes an untouched one', async () => {
      await open();
      menu('Record the result');
      fireEvent.press(within(screen.getByTestId('sheet')).getByText('Cancel'));
      expect(screen.queryAllByTestId('sheet')).toHaveLength(0);
      menu('Record the result');
      fireEvent.changeText(within(screen.getByTestId('sheet')).getByTestId('outcome-impact'), 'Ten lamps.');
      fireEvent.press(within(screen.getByTestId('sheet')).getByText('Cancel'));
      expect(screen.getByTestId('sheet')).toBeTruthy();
      await answer();
      expect(screen.queryAllByTestId('sheet')).toHaveLength(0);
    });
  });

  it('offers no dead Retry for a challenge that is gone, and a live one for a failure', async () => {
    mocked.getIdeationChallenge.mockRejectedValueOnce(new ApiResponseError(404, 'Gone'));
    const { unmount } = render(<IdeationDetailScreen />);
    expect(await screen.findByTestId('ideation-challenge-refused')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
    unmount();
    mocked.getIdeationChallenge.mockRejectedValueOnce(new ApiResponseError(422, 'Broken'));
    render(<IdeationDetailScreen />);
    fireEvent.press(await screen.findByText('Retry'));
    expect(await screen.findByTestId('challenge-about')).toBeTruthy();
  });

  // Measured on a device 2026-08-22: one tap on Vote replaced the whole page with a spinner.
  it('keeps the page on screen while it is read again', async () => {
    await open();
    mocked.getIdeationChallenge.mockImplementation(() => new Promise(() => undefined));
    act(() => { screen.UNSAFE_getByType(FlatList).props.refreshControl.props.onRefresh(); });
    expect(screen.getByText('Improve the park')).toBeTruthy();
    expect(screen.getByText('Better lighting')).toBeTruthy();
  });
});
