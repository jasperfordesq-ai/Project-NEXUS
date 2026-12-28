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
jest.mock('@/lib/ideation/pageActions', () => ({ sharePage: jest.fn(), leavePage: jest.fn() }));
jest.mock('@/lib/groups/listVersion', () => ({ markGroupsChanged: jest.fn() }));
const mockOpenUrl = jest.fn();
jest.mock('@/components/ui/useOpenExternalUrl', () => ({ useOpenExternalUrl: () => mockOpenUrl }));
jest.mock('@/lib/api/memberReports', () => ({
  ...jest.requireActual('@/lib/api/memberReports'), reportIdea: jest.fn(), reportIdeaComment: jest.fn(),
}));
jest.mock('@/lib/api/ideation', () => Object.fromEntries([
  'getIdeationIdea', 'getIdeationIdeas', 'getIdeationTeams', 'getIdeationComments', 'addIdeationComment', 'deleteIdeationComment',
  'voteIdeationIdea', 'updateIdeationIdea', 'deleteIdeationIdea', 'setIdeationIdeaStatus', 'createIdeationTeam', 'saveIdeationDraft',
  'submitIdeationIdea', 'uploadIdeationIdeaImage', 'removeIdeationIdeaImage', 'addIdeationLink', 'deleteIdeationMedia',
].map((name) => [name, jest.fn()])));

import { router } from 'expo-router';

import { ApiResponseError } from '@/lib/api/client';
import * as api from '@/lib/api/ideation';
import { reportIdea, reportIdeaComment } from '@/lib/api/memberReports';
import { announceIdeationChange, onIdeationChange } from '@/lib/ideation/ideationChanges';
import { leavePage } from '@/lib/ideation/pageActions';
import { page } from '@/lib/ideation/testMocks';
import IdeationIdeaScreen from './ideation-idea';

const mocked = jest.mocked(api);
const idea = (over: Partial<api.IdeationIdea> = {}) => ({
  id: 31, challenge_id: 21, user_id: 9, title: 'Orchard on the green', description: '<p>Plant fruit trees.</p>', votes_count: 5, comments_count: 1,
  status: 'submitted', has_voted: false, can_vote: true, can_edit: false, can_manage: false, creator: { id: 9, name: 'Ada' },
  challenge: { id: 21, title: 'Greener town', status: 'open', voting_deadline: null }, ...over,
}) as api.IdeationIdea;
const mine = (over: Partial<api.IdeationIdea> = {}) => idea({ user_id: 7, can_vote: false, can_edit: true, ...over });
const comment = { id: 1, idea_id: 31, user_id: 8, body: 'Love this', author: { id: 8, name: 'Bram' } };

const open = async () => {
  const view = render(<IdeationIdeaScreen />);
  await screen.findByTestId('idea-about');
  await act(async () => {});
  return view;
};
const answer = async () => { await act(async () => { await mockConfirm.mock.calls.at(-1)?.[0].onConfirm(); }); };
const menu = (label: string) => { fireEvent.press(screen.getByTestId('top-bar-action')); fireEvent.press(within(screen.getByTestId('menu')).getByText(label)); };
const pushed = () => jest.mocked(router.push).mock.calls.map(([href]) => href);

describe('an idea', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { id: '31' };
    mockUser = { id: 7 };
    mocked.getIdeationIdea.mockResolvedValue(idea());
    mocked.getIdeationIdeas.mockResolvedValue(page([idea(), idea({ id: 32, title: 'A pond' })]));
    mocked.getIdeationTeams.mockResolvedValue([]);
    mocked.getIdeationComments.mockResolvedValue(page([comment]));
    mocked.voteIdeationIdea.mockResolvedValue({ voted: true, votes_count: 6 });
    mocked.addIdeationComment.mockResolvedValue({ id: 2, idea_id: 31, user_id: 7, body: 'Me too', author: { id: 7, name: 'Me' } });
  });

  it('links to its challenge, its author, whoever commented and other ideas', async () => {
    await open();
    expect(screen.getByText('Plant fruit trees.')).toBeTruthy();
    fireEvent.press(screen.getByTestId('idea-challenge'));
    fireEvent.press(screen.getByTestId('idea-author'));
    fireEvent.press(await screen.findByTestId('idea-comment-author-1'));
    fireEvent.press(screen.getByTestId('idea-more-32'));
    fireEvent.press(screen.getByTestId('idea-more-all'));
    const challenge = { pathname: '/(modals)/ideation-detail', params: { id: '21' } };
    expect(pushed()).toEqual([
      challenge,
      { pathname: '/(modals)/member-profile', params: { id: '9' } },
      { pathname: '/(modals)/member-profile', params: { id: '8' } },
      { pathname: '/(modals)/ideation-idea', params: { id: '32', challengeId: '21' } },
      challenge,
    ]);
  });

  it('opens what was attached, and never an address that is not a web page', async () => {
    mocked.getIdeationIdea.mockResolvedValue(idea({ media: [
      { id: 1, media_type: 'link', url: 'https://example.org/plan', caption: 'The plan' },
      { id: 2, media_type: 'link', url: 'javascript:alert(1)', caption: 'Bad' },
    ] }));
    await open();
    fireEvent.press(screen.getByTestId('idea-media-1'));
    expect(mockOpenUrl).toHaveBeenCalledWith('https://example.org/plan');
    expect(screen.queryByText('Bad')).toBeNull();
  });

  it('counts the member’s support without reading the page again', async () => {
    await open();
    fireEvent.press(screen.getByTestId('ideation-vote-31'));
    expect(await screen.findByText('Supported · 6')).toBeTruthy();
    expect(mocked.getIdeationIdea).toHaveBeenCalledTimes(1);
  });

  it('catches up when its challenge moves on, or another idea it lists goes', async () => {
    await open();
    mocked.getIdeationIdea.mockResolvedValue(idea({ can_vote: false, challenge: { id: 21, title: 'Greener town', status: 'closed', voting_deadline: null } }));
    mocked.getIdeationIdeas.mockResolvedValue(page([idea()]));
    act(() => announceIdeationChange({ type: 'challenge', id: 21, fields: { status: 'open' } }));
    expect(mocked.getIdeationIdea).toHaveBeenCalledTimes(1);
    act(() => announceIdeationChange({ type: 'challenge', id: 21, fields: { status: 'closed' } }));
    expect(await screen.findByText('Voting has finished.')).toBeTruthy();
    expect(screen.getByTestId('idea-more-32')).toBeTruthy();
    await act(async () => announceIdeationChange({ type: 'idea-deleted', id: 32, challengeId: 21 }));
    expect(screen.queryAllByTestId('idea-more-32')).toHaveLength(0);
  });

  it('says why there is nothing to press: your own idea, or voting is over', async () => {
    mocked.getIdeationIdea.mockResolvedValue(mine());
    const { unmount } = await open();
    expect(screen.queryByTestId('ideation-vote-31')).toBeNull();
    expect(screen.getByText("This is your idea, so you can't support it yourself.")).toBeTruthy();
    unmount();
    mocked.getIdeationIdea.mockResolvedValue(idea({ can_vote: false }));
    await open();
    expect(screen.getByText('Voting has finished.')).toBeTruthy();
  });

  describe('comments', () => {
    it('adds the new one on top, empties the box and counts it', async () => {
      await open();
      fireEvent.changeText(screen.getByTestId('ideation-comment-text'), ' Me too ');
      expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: true, isSaving: false }));
      fireEvent.press(screen.getByTestId('ideation-comment-submit'));
      expect(await screen.findByText('Me too')).toBeTruthy();
      expect(mocked.addIdeationComment).toHaveBeenCalledWith(31, 'Me too', expect.any(String));
      expect(screen.getByText('2 comments')).toBeTruthy();
      expect(screen.getByTestId('ideation-comment-text').props.value).toBe('');
      expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: false, isSaving: false }));
    });

    it('sends one comment for two quick taps, and locks the box meanwhile', async () => {
      let finish: (value: api.IdeationComment) => void = () => undefined;
      mocked.addIdeationComment.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      await open();
      fireEvent.changeText(screen.getByTestId('ideation-comment-text'), 'Once');
      act(() => { fireEvent.press(screen.getByTestId('ideation-comment-submit')); fireEvent.press(screen.getByTestId('ideation-comment-submit')); });
      expect(mocked.addIdeationComment).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('ideation-comment-text')).toHaveProp('editable', false);
      expect(mockGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isSaving: true }));
      await act(async () => { finish(comment); });
    });

    it('keeps the words after a lost answer, and sends them with the same key', async () => {
      mocked.addIdeationComment.mockRejectedValueOnce(new Error('Connection lost'));
      await open();
      fireEvent.changeText(screen.getByTestId('ideation-comment-text'), 'Me too');
      fireEvent.press(screen.getByTestId('ideation-comment-submit'));
      await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' })));
      fireEvent.press(screen.getByTestId('ideation-comment-submit'));
      await waitFor(() => expect(mocked.addIdeationComment).toHaveBeenCalledTimes(2));
      expect(mocked.addIdeationComment.mock.calls[1]).toEqual(mocked.addIdeationComment.mock.calls[0]);
    });

    it('starts afresh for another idea, and says nothing about the old one', async () => {
      let finish: (value: api.IdeationComment) => void = () => undefined;
      mocked.addIdeationComment.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      const { rerender } = await open();
      fireEvent.changeText(screen.getByTestId('ideation-comment-text'), 'For the old idea');
      fireEvent.press(screen.getByTestId('ideation-comment-submit'));
      mockParams = { id: '32' };
      mocked.getIdeationIdea.mockResolvedValue(idea({ id: 32, title: 'A pond' }));
      rerender(<IdeationIdeaScreen />);
      await screen.findByText('A pond');
      expect((await screen.findByTestId('ideation-comment-text')).props.value).toBe('');
      await act(async () => { finish(comment); });
      expect(mockToast).not.toHaveBeenCalled();
    });

    it('offers delete on your own only, and asks first', async () => {
      const { unmount } = await open();
      expect(screen.queryByTestId('idea-comment-delete-1')).toBeNull();
      unmount();
      mockUser = { id: 8 };
      await open();
      fireEvent.press(await screen.findByLabelText('Delete the comment by Bram'));
      expect(mocked.deleteIdeationComment).not.toHaveBeenCalled();
      await answer();
      expect(mocked.deleteIdeationComment).toHaveBeenCalledWith(1);
      expect(screen.queryByText('Love this')).toBeNull();
    });

    it.each(['Ages <12 or >70, option <b or c>', 'Ask <me at home>\n\nTea &amp; <b>cake</b>'])('shows a comment exactly as it was typed: %s', async (body) => {
      mocked.getIdeationComments.mockResolvedValue(page([{ ...comment, body }]));
      await open();
      expect(await screen.findByText(body, { normalizer: (text) => text })).toBeTruthy();
    });

    it('loads older ones when asked', async () => {
      mocked.getIdeationComments.mockImplementation(async (_id, cursor) => (cursor ? page([{ ...comment, id: 3, body: 'The first ever' }]) : page([comment], true)));
      await open();
      fireEvent.press(await screen.findByTestId('idea-comments-more'));
      expect(await screen.findByText('The first ever')).toBeTruthy();
      expect(screen.getByText('Love this')).toBeTruthy();
    });
  });

  describe('for its author', () => {
    it('saves a change, keeping words that look like code as they were typed', async () => {
      mocked.getIdeationIdea.mockResolvedValue(mine({ description: 'Trees <3 people' }));
      await open();
      menu('Edit Idea');
      fireEvent.changeText(screen.getByTestId('idea-form-title'), 'Community orchard');
      fireEvent.press(screen.getByTestId('idea-form-share'));
      await waitFor(() => expect(mocked.updateIdeationIdea).toHaveBeenCalledWith(31, { title: 'Community orchard', description: 'Trees <3 people' }));
      await waitFor(() => expect(screen.queryAllByTestId('idea-form')).toHaveLength(0));
    });

    it('offers no edit once the challenge has closed, as the server would refuse it', async () => {
      mocked.getIdeationIdea.mockResolvedValue(mine({ can_edit: false }));
      await open();
      fireEvent.press(screen.getByTestId('top-bar-action'));
      expect(within(screen.getByTestId('menu')).queryByText('Edit Idea')).toBeNull();
      expect(within(screen.getByTestId('menu')).getByText('Withdraw this idea')).toBeTruthy();
    });

    // A member had no way to take back a typo in public. Audit 2026-09-07 F-19.
    it('withdraws only after a yes, tells the lists, and goes back where the member came from', async () => {
      const heard: unknown[] = [];
      const stop = onIdeationChange((change) => heard.push(change));
      mocked.getIdeationIdea.mockResolvedValue(mine());
      await open();
      menu('Withdraw this idea');
      expect(mocked.deleteIdeationIdea).not.toHaveBeenCalled();
      expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));
      await answer();
      stop();
      expect(mocked.deleteIdeationIdea).toHaveBeenCalledWith(31);
      expect(heard).toContainEqual({ type: 'idea-deleted', id: 31, challengeId: 21 });
      await waitFor(() => expect(leavePage).toHaveBeenCalled());
    });

    it('does not pull the member back when the withdrawal finishes after they left', async () => {
      let finish: (value: unknown) => void = () => undefined;
      mocked.deleteIdeationIdea.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
      mocked.getIdeationIdea.mockResolvedValue(mine());
      const { unmount } = await open();
      menu('Withdraw this idea');
      let pending: Promise<void> | undefined;
      act(() => { pending = mockConfirm.mock.calls[0][0].onConfirm(); });
      unmount();
      await act(async () => { finish({}); await pending; });
      expect(leavePage).not.toHaveBeenCalled();
      expect(mockToast).not.toHaveBeenCalled();
    });

    it('opens a draft in its form, and shares it from there', async () => {
      mockParams = { id: '31', edit: '1' };
      mocked.getIdeationIdea.mockResolvedValue(mine({ status: 'draft' }));
      render(<IdeationIdeaScreen />);
      fireEvent.press(await screen.findByTestId('idea-form-share'));
      await waitFor(() => expect(mocked.saveIdeationDraft).toHaveBeenCalledWith(31, { title: 'Orchard on the green', description: 'Plant fruit trees.', publish: true }));
    });

    it('shows a draft with no comments and no support, and says who sees it', async () => {
      mocked.getIdeationIdea.mockResolvedValue(mine({ status: 'draft' }));
      await open();
      expect(screen.getByText('This is a draft. Other members don’t see it until you share it.')).toBeTruthy();
      expect(screen.queryByTestId('idea-comments')).toBeNull();
      expect(mocked.getIdeationComments).not.toHaveBeenCalled();
    });

    it('says of a draft that can no longer be shared why that is', async () => {
      mocked.getIdeationIdea.mockResolvedValue(mine({ status: 'draft', can_edit: false }));
      await open();
      expect(screen.getByText('This challenge is not accepting new ideas.')).toBeTruthy();
    });

    it('🔴 guards a half-typed comment while the form is open and nothing in it was changed', async () => {
      mocked.getIdeationIdea.mockResolvedValue(mine());
      await open();
      fireEvent.changeText(screen.getByTestId('ideation-comment-text'), 'Half a thou');
      menu('Edit Idea');
      const asking = () => mockGuard.mock.calls.slice(-2).filter(([options]) => options.isDirty).length;
      expect(asking()).toBe(1);
      // Both changed: one question, not two on top of each other.
      fireEvent.changeText(screen.getByTestId('idea-form-title'), 'Orchard');
      expect(asking()).toBe(1);
    });

    it('turns a chosen idea into a team, and opens the GROUP that was made', async () => {
      mocked.getIdeationIdea.mockResolvedValue(mine({ status: 'winner' }));
      mocked.createIdeationTeam.mockResolvedValue({ group_id: 80 });
      await open();
      fireEvent.press(await screen.findByTestId('idea-team-create'));
      fireEvent.press(screen.getByTestId('team-create'));
      await waitFor(() => expect(mocked.createIdeationTeam).toHaveBeenCalledWith(31, { name: 'Orchard on the green', description: 'Plant fruit trees.', visibility: 'public' }));
      await waitFor(() => expect(pushed()).toContainEqual({ pathname: '/(modals)/group-detail', params: { id: '80' } }));
    });
  });

  it('opens the team that already carries it out, and offers no second one', async () => {
    mocked.getIdeationIdea.mockResolvedValue(mine({ status: 'winner' }));
    mocked.getIdeationTeams.mockResolvedValue([{ idea_id: 31, idea_title: 'Orchard', group_id: 80, group_name: 'Orchard crew' }]);
    await open();
    fireEvent.press(await screen.findByTestId('idea-team-open'));
    expect(pushed()).toEqual([{ pathname: '/(modals)/group-detail', params: { id: '80' } }]);
    expect(screen.queryByTestId('idea-team-create')).toBeNull();
  });

  it('lets an organiser choose an idea and remove a comment, and a member do neither', async () => {
    const { unmount } = await open();
    fireEvent.press(screen.getByTestId('top-bar-action'));
    expect(within(screen.getByTestId('menu')).getByText('Share this idea')).toBeTruthy();
    expect(within(screen.getByTestId('menu')).queryByText('Mark as Winner')).toBeNull();
    unmount();
    mocked.getIdeationIdea.mockResolvedValue(idea({ can_manage: true }));
    await open();
    menu('Mark as Winner');
    expect(mocked.setIdeationIdeaStatus).not.toHaveBeenCalled();
    await answer();
    expect(mocked.setIdeationIdeaStatus).toHaveBeenCalledWith(31, 'winner');
    expect(screen.getByTestId('idea-comment-delete-1')).toBeTruthy();
  });

  // Trying again can never turn a 404 into an idea (audit 2026-09-07, F/F-8).
  it('reports the idea, or somebody else’s comment, to the coordinators', async () => {
    await open();
    menu('Report this idea');
    fireEvent.press(screen.getByTestId('report-reason-spam'));
    await act(async () => { fireEvent.press(screen.getByTestId('report-member-submit')); });
    expect(reportIdea).toHaveBeenCalledWith(31, { category: 'spam', details: '' });
    fireEvent.press(screen.getByTestId('report-member-close'));

    fireEvent.press(screen.getByLabelText('Report this comment. Bram'));
    expect(screen.getByText('Report this comment')).toBeTruthy();
    fireEvent.press(screen.getByTestId('report-reason-harassment'));
    await act(async () => { fireEvent.press(screen.getByTestId('report-member-submit')); });
    expect(reportIdeaComment).toHaveBeenCalledWith(1, { category: 'harassment', details: '' });
  });

  it('never offers to report your own words', async () => {
    mocked.getIdeationIdea.mockResolvedValue(mine());
    mocked.getIdeationComments.mockResolvedValue(page([{ ...comment, user_id: 7 }]));
    await open();
    fireEvent.press(screen.getByTestId('top-bar-action'));
    expect(within(screen.getByTestId('menu')).queryByText('Report this idea')).toBeNull();
    expect(await screen.findByTestId('idea-comment-delete-1')).toBeTruthy();
    expect(screen.queryByTestId('idea-comment-report-1')).toBeNull();
  });

  it('🔴 offers no dead Retry for an idea that is gone, and a live one for a failure', async () => {
    mocked.getIdeationIdea.mockRejectedValueOnce(new ApiResponseError(404, 'Gone'));
    const { unmount } = render(<IdeationIdeaScreen />);
    expect(await screen.findByTestId('ideation-idea-refused')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
    unmount();
    mocked.getIdeationIdea.mockRejectedValueOnce(new ApiResponseError(422, 'Broken'));
    render(<IdeationIdeaScreen />);
    await screen.findByTestId('ideation-idea-error');
    fireEvent.press(screen.getByText('Retry'));
    expect(await screen.findByTestId('idea-about')).toBeTruthy();
  });
});
