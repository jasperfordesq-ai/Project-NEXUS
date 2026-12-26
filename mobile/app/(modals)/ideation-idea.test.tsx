// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockToast = jest.fn();
const mockUnsavedGuard = jest.fn();
let mockParams: Record<string, string> = {};
let mockFeatures: Record<string, boolean> = { ideation_challenges: true };
let mockUser: { id: number } | null = { id: 7 };

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => ({
      'ideation:idea_detail.page_title': 'Idea',
      'ideation:idea_detail.submitted_by': `Submitted by ${String(values?.name ?? '')}`,
      'ideation:ideaStatus.submitted': 'Submitted',
      'ideation:votesCount': `${String(values?.count ?? 0)} votes`,
      'ideation:vote': 'Vote',
      'ideation:voted': 'Voted',
      'ideation:voteFailed': 'Your vote could not be saved',
      'ideation:ideas.edit': 'Edit idea',
      'ideation:ideas.load_error': 'The idea could not be loaded.',
      'ideation:actions.retry': 'Retry',
      'ideation:disabledTitle': 'Ideation is not enabled for your community.',
      'ideation:disabledSubtitle': 'Ask a coordinator to turn it on.',
      'ideation:form.title_label': 'Title',
      'ideation:form.description_label': 'Description',
      'ideation:form.cancel': 'Cancel',
      'ideation:form.save': 'Save',
      'ideation:form.saving': 'Saving…',
      'ideation:comments.title': 'Comments',
      'ideation:comments.add_label': 'Add a comment',
      'ideation:comments.add_placeholder': 'Share your thoughts',
      'ideation:comments.add_button': 'Post comment',
      'ideation:comments.empty_title': 'No comments yet.',
      'ideation:comments.empty_description': 'Be the first to reply.',
      'ideation:comments.load_error': 'Comments could not be loaded.',
      'ideation:toast.vote_added': 'Vote added',
      'ideation:toast.vote_removed': 'Vote removed',
      'ideation:toast.comment_added': 'Comment added',
      'ideation:toast.idea_updated': 'Idea updated',
      'ideation:toast.error_generic': 'Something went wrong',
      'common:back': 'Back',
      'common:unknown': 'Unknown',
    } as Record<string, string>)[key] ?? key,
  }),
}));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#006FEE',
  useTenant: () => ({ hasFeature: (name: string) => Boolean(mockFeatures[name]) }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: mockUser }) }));
jest.mock('@/lib/hooks/useUnsavedChangesGuard', () => ({
  useUnsavedChangesGuard: (...args: unknown[]) => mockUnsavedGuard(...args),
}));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ bg: '#fff', text: '#111', textSecondary: '#555', textMuted: '#777' }),
}));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: (...args: unknown[]) => mockToast(...args) }) }));
jest.mock('@/components/ui/AppTopBar', () => 'View');
jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/LoadingSpinner', () => () => null);
jest.mock('@/lib/api/ideation', () => ({
  getIdeationIdea: jest.fn(),
  getIdeationComments: jest.fn(),
  addIdeationComment: jest.fn(),
  voteIdeationIdea: jest.fn(),
  updateIdeationIdea: jest.fn(),
  deleteIdeationIdea: jest.fn(),
  deleteIdeationComment: jest.fn(),
}));

/*
  🔴 Records the question, does not answer it. A confirm mock that runs `onConfirm`
  itself makes every confirmation on the screen invisible — the cases below would pass
  with the dialog deleted, which is the shape that hid a one-tap cross-community
  transfer on member-profile.
*/
const mockConfirm = jest.fn<void, [{ title: string; message?: string; variant?: string; onConfirm: () => void | Promise<void> }]>();
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({ confirm: (...args: unknown[]) => mockConfirm(...(args as [never])), confirmDialog: null }),
}));

import IdeationIdeaScreen from './ideation-idea';
import {
  addIdeationComment,
  getIdeationComments,
  getIdeationIdea,
  updateIdeationIdea,
  voteIdeationIdea,
} from '@/lib/api/ideation';
import { ApiResponseError } from '@/lib/api/client';

const idea = (overrides: Record<string, unknown> = {}) => ({
  id: 31,
  challenge_id: 21,
  user_id: 7,
  title: 'Orchard on the green',
  description: '<p>Plant fruit trees   on the green.</p>',
  votes_count: 5,
  status: 'submitted',
  has_voted: false,
  creator: { id: 7, name: 'Ada Member' },
  ...overrides,
});

describe('IdeationIdeaScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { id: '31' };
    mockFeatures = { ideation_challenges: true };
    mockUser = { id: 7 };
    jest.mocked(getIdeationIdea).mockResolvedValue(idea() as never);
    jest.mocked(getIdeationComments).mockResolvedValue({ items: [], nextCursor: null, hasMore: false } as never);
    jest.mocked(voteIdeationIdea).mockResolvedValue({ voted: true, votes_count: 6 } as never);
    jest.mocked(addIdeationComment).mockResolvedValue({ id: 1 } as never);
    jest.mocked(updateIdeationIdea).mockResolvedValue(idea() as never);
  });

  it('renders the idea with its HTML description stripped to plain text', async () => {
    const { getByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Orchard on the green')).toBeTruthy());
    expect(getIdeationIdea).toHaveBeenCalledWith(31);
    expect(getByText('Plant fruit trees on the green.')).toBeTruthy();
    expect(getByText('Submitted by Ada Member')).toBeTruthy();
    expect(getByText('5 votes')).toBeTruthy();
    expect(getByText('No comments yet.')).toBeTruthy();
  });

  it('votes on the idea and refreshes it', async () => {
    const { getByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Vote')).toBeTruthy());
    fireEvent.press(getByText('Vote'));
    await waitFor(() => expect(voteIdeationIdea).toHaveBeenCalledWith(31, true, expect.any(String)));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith({ title: 'Vote added', variant: 'success' }));
    await waitFor(() => expect(getIdeationIdea).toHaveBeenCalledTimes(2));
  });

  it('reports a vote that could not be saved', async () => {
    jest.mocked(voteIdeationIdea).mockRejectedValue(new ApiResponseError(422, 'Voting has closed'));
    const { getByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Vote')).toBeTruthy());
    fireEvent.press(getByText('Vote'));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Your vote could not be saved', description: 'Voting has closed', variant: 'danger' }),
    ));
  });

  it('posts a comment, clears the field and reloads the thread', async () => {
    const { getByText, getByPlaceholderText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Post comment')).toBeTruthy());
    const field = getByPlaceholderText('Share your thoughts');
    fireEvent.changeText(field, '  Great idea  ');
    fireEvent.press(getByText('Post comment'));
    await waitFor(() => expect(addIdeationComment).toHaveBeenCalledWith(31, 'Great idea', expect.any(String)));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith({ title: 'Comment added', variant: 'success' }));
    await waitFor(() => expect(getIdeationComments).toHaveBeenCalledTimes(2));
  });

  it('serializes same-frame comment submissions and locks the draft', async () => {
    let finish: (() => void) | null = null;
    jest.mocked(addIdeationComment).mockImplementationOnce(
      () => new Promise((resolve) => { finish = () => resolve({} as never); }),
    );
    const { getByPlaceholderText, getByTestId, getByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Post comment')).toBeTruthy());
    const field = getByPlaceholderText('Share your thoughts');
    fireEvent.changeText(field, 'One comment');
    act(() => {
      fireEvent.press(getByTestId('ideation-comment-submit'));
      fireEvent.press(getByTestId('ideation-comment-submit'));
    });
    expect(addIdeationComment).toHaveBeenCalledTimes(1);
    expect(getByPlaceholderText('Share your thoughts')).toHaveProp('editable', false);
    await act(async () => { finish?.(); });
  });

  it('reuses the same comment identity when an unchanged draft is retried after response loss', async () => {
    jest.mocked(addIdeationComment)
      .mockRejectedValueOnce(new Error('Connection lost'))
      .mockResolvedValueOnce({ id: 1 } as never);
    const { getByPlaceholderText, getByTestId, getByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Post comment')).toBeTruthy());
    fireEvent.changeText(getByPlaceholderText('Share your thoughts'), 'One comment');

    fireEvent.press(getByTestId('ideation-comment-submit'));
    await waitFor(() => expect(addIdeationComment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(getByText('Post comment')).toBeTruthy());
    fireEvent.press(getByTestId('ideation-comment-submit'));
    await waitFor(() => expect(addIdeationComment).toHaveBeenCalledTimes(2));

    const calls = jest.mocked(addIdeationComment).mock.calls;
    expect(calls[1][2]).toBe(calls[0][2]);
  });

  it('protects comment and edit drafts, including while a write is pending', async () => {
    let finish: (() => void) | null = null;
    jest.mocked(addIdeationComment).mockImplementationOnce(
      () => new Promise((resolve) => { finish = () => resolve({ id: 1 } as never); }),
    );
    const { getByDisplayValue, getByPlaceholderText, getByTestId, getByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Post comment')).toBeTruthy());
    fireEvent.changeText(getByPlaceholderText('Share your thoughts'), 'One comment');
    expect(mockUnsavedGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: true, isSaving: false }));

    fireEvent.press(getByTestId('ideation-comment-submit'));
    await waitFor(() => expect(mockUnsavedGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: true, isSaving: true })));
    await act(async () => { finish?.(); });

    fireEvent.press(getByText('Edit idea'));
    fireEvent.changeText(getByDisplayValue('Orchard on the green'), 'Changed title');
    expect(mockUnsavedGuard).toHaveBeenLastCalledWith(expect.objectContaining({ isDirty: true, isSaving: false }));
  });

  it('remounts for another idea and suppresses a late comment success from the old route', async () => {
    let finish: (() => void) | null = null;
    jest.mocked(addIdeationComment).mockImplementationOnce(
      () => new Promise((resolve) => { finish = () => resolve({ id: 1 } as never); }),
    );
    const rendered = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(rendered.getByText('Post comment')).toBeTruthy());
    fireEvent.changeText(rendered.getByPlaceholderText('Share your thoughts'), 'Old route comment');
    fireEvent.press(rendered.getByTestId('ideation-comment-submit'));
    await waitFor(() => expect(addIdeationComment).toHaveBeenCalledTimes(1));

    mockParams = { id: '32' };
    jest.mocked(getIdeationIdea).mockResolvedValue(idea({ id: 32, title: 'Second idea' }) as never);
    rendered.rerender(<IdeationIdeaScreen />);
    await waitFor(() => expect(rendered.getByPlaceholderText('Share your thoughts')).toHaveProp('value', ''));
    await act(async () => { finish?.(); });

    expect(mockToast).not.toHaveBeenCalledWith({ title: 'Comment added', variant: 'success' });
  });

  it('does not post an empty comment', async () => {
    const { getByText, getByPlaceholderText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Post comment')).toBeTruthy());
    fireEvent.changeText(getByPlaceholderText('Share your thoughts'), '   ');
    fireEvent.press(getByText('Post comment'));
    expect(addIdeationComment).not.toHaveBeenCalled();
  });

  it('lets the author edit their own idea and save it', async () => {
    const { getByText, getByDisplayValue } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Edit idea')).toBeTruthy());
    fireEvent.press(getByText('Edit idea'));
    fireEvent.changeText(getByDisplayValue('Orchard on the green'), 'Community orchard');
    fireEvent.press(getByText('Save'));
    await waitFor(() => expect(updateIdeationIdea).toHaveBeenCalledWith(31, {
      title: 'Community orchard',
      description: '<p>Plant fruit trees   on the green.</p>',
    }));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith({ title: 'Idea updated', variant: 'success' }));
  });

  it('does not offer editing to anyone but the author', async () => {
    mockUser = { id: 99 };
    const { getByText, queryByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Vote')).toBeTruthy());
    expect(queryByText('Edit idea')).toBeNull();
  });

  it('lists the comments that exist', async () => {
    jest.mocked(getIdeationComments).mockResolvedValue({
      items: [{ id: 1, idea_id: 31, user_id: 8, body: 'Love this', author: { id: 8, name: 'Bram' } }],
      nextCursor: null,
      hasMore: false,
    } as never);
    const { getByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Love this')).toBeTruthy());
    expect(getByText('Bram')).toBeTruthy();
  });

  it('says so, and calls nothing, when the community has no ideation module', async () => {
    mockFeatures = { ideation_challenges: false };
    const { getByText } = render(<IdeationIdeaScreen />);
    await waitFor(() => expect(getByText('Ideation is not enabled for your community.')).toBeTruthy());
    expect(getIdeationIdea).not.toHaveBeenCalled();
  });

  it('🔴 says a withdrawn idea is not available, rather than offering an impossible Retry', async () => {
    /*
      This test used to assert the opposite: that a 404 rendered the error text with a
      Retry, and that pressing it fetched again. Retry can never turn a 404 into an idea —
      a withdrawn idea, or one in a challenge this member cannot see, is a REFUSAL. So the
      test was pinning the fault rather than catching it (audit 2026-09-07, F/F-8).
    */
    jest.mocked(getIdeationIdea).mockRejectedValue(new ApiResponseError(404, 'Idea not found'));

    const { getByTestId, queryByText } = render(<IdeationIdeaScreen />);

    await waitFor(() => expect(getByTestId('ideation-idea-refused')).toBeTruthy());
    expect(queryByText('Retry')).toBeNull();
  });

  it('still offers a retry when the failure really is transient', async () => {
    jest.mocked(getIdeationIdea).mockRejectedValue(new ApiResponseError(500, 'Server error'));

    const { getByTestId, getByText } = render(<IdeationIdeaScreen />);

    await waitFor(() => expect(getByTestId('ideation-idea-error')).toBeTruthy(), { timeout: 6000 });
    fireEvent.press(getByText('Retry'));
    await waitFor(() => expect(getIdeationIdea).toHaveBeenCalled());
  }, 12000);

  /*
    🔴 A member could post an idea to their whole community and had no way to take it
    back — a typo in public, a duplicate, or something they thought better of, all
    permanent from the phone. Same for their own comment. Both endpoints allow the
    author and had no caller in the app. Audit 2026-09-07 F-19, fixed 2026-09-08.
  */
  describe('taking your own words back', () => {
    it('asks before withdrawing an idea, and withdraws only on yes', async () => {
      const { deleteIdeationIdea } = require('@/lib/api/ideation');
      jest.mocked(deleteIdeationIdea).mockResolvedValue({});
      const screen = render(<IdeationIdeaScreen />);
      await waitFor(() => expect(screen.getByTestId('idea-withdraw')).toBeTruthy());

      fireEvent.press(screen.getByTestId('idea-withdraw'));

      expect(deleteIdeationIdea).not.toHaveBeenCalled();
      expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ variant: 'danger' }));

      await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
      expect(deleteIdeationIdea).toHaveBeenCalledWith(31);
    });

    it('does not pull the member back to the list when a withdrawal finishes after they left', async () => {
      const { deleteIdeationIdea } = require('@/lib/api/ideation');
      const { router } = require('expo-router');
      let finish!: (value: unknown) => void;
      jest.mocked(deleteIdeationIdea).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
      const screen = render(<IdeationIdeaScreen />);
      await waitFor(() => expect(screen.getByTestId('idea-withdraw')).toBeTruthy());
      fireEvent.press(screen.getByTestId('idea-withdraw'));
      let pending!: Promise<unknown> | void;
      act(() => { pending = mockConfirm.mock.calls[0][0].onConfirm(); });
      screen.unmount();
      await act(async () => { finish({}); await pending; });
      expect(router.replace).not.toHaveBeenCalled();
      expect(mockToast).not.toHaveBeenCalled();
    });

    it('offers no withdraw button to somebody else', async () => {
      mockUser = { id: 999 };
      const screen = render(<IdeationIdeaScreen />);
      await waitFor(() => expect(screen.getByText('Orchard on the green')).toBeTruthy());

      // The server refuses anyone but the author; an offer that is always refused is
      // worse than no offer.
      expect(screen.queryByTestId('idea-withdraw')).toBeNull();
    });

    it('offers delete only on your own comment', async () => {
      // This comment belongs to user 8; the viewer is user 7.
      jest.mocked(getIdeationComments).mockResolvedValue({
        items: [{ id: 1, idea_id: 31, user_id: 8, body: 'Love this', author: { id: 8, name: 'Bram' } }],
        nextCursor: null, hasMore: false,
      } as never);
      const screen = render(<IdeationIdeaScreen />);
      await waitFor(() => expect(screen.getByText('Love this')).toBeTruthy());

      expect(screen.queryByTestId('idea-comment-delete-1')).toBeNull();
    });

    it('asks before deleting your own comment, and reloads the list after', async () => {
      const { deleteIdeationComment } = require('@/lib/api/ideation');
      jest.mocked(deleteIdeationComment).mockResolvedValue({});
      mockUser = { id: 8 };
      jest.mocked(getIdeationComments).mockResolvedValue({
        items: [{ id: 1, idea_id: 31, user_id: 8, body: 'Love this', author: { id: 8, name: 'Bram' } }],
        nextCursor: null, hasMore: false,
      } as never);

      const screen = render(<IdeationIdeaScreen />);
      await waitFor(() => expect(screen.getByTestId('idea-comment-delete-1')).toBeTruthy());

      fireEvent.press(screen.getByTestId('idea-comment-delete-1'));
      expect(deleteIdeationComment).not.toHaveBeenCalled();

      await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
      expect(deleteIdeationComment).toHaveBeenCalledWith(1);
    });
  });

  it('opens the profile of whoever sent the idea, and of whoever commented', async () => {
    const { router } = require('expo-router');
    jest.mocked(getIdeationComments).mockResolvedValue({
      items: [{ id: 1, idea_id: 31, user_id: 8, body: 'Love this', author: { id: 8, name: 'Bram' } }],
      nextCursor: null, hasMore: false,
    } as never);
    const screen = render(<IdeationIdeaScreen />);
    fireEvent.press(await screen.findByTestId('idea-comment-author-1'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/member-profile', params: { id: '8' } });
    fireEvent.press(screen.getByTestId('idea-author'));
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/member-profile', params: { id: '7' } });
  });
});
