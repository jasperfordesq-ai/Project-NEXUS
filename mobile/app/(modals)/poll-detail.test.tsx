// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.
import React from 'react';
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native';

let mockParams: Record<string, string> = { id: '12' };
const mockConfirm = jest.fn((options: { onConfirm: () => void | Promise<void> }) => { void options.onConfirm(); });

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), canGoBack: jest.fn(() => true), push: jest.fn(), replace: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('react-i18next', () => {
  const t = (key: string, opts?: Record<string, unknown>) => (opts?.date ? `${key} ${String(opts.date)}` : key);
  return { useTranslation: () => ({ t }) };
});
jest.mock('@react-native-community/datetimepicker', () => 'DateTimePicker');
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ bg: '#fff', surface: '#fff', text: '#111', textSecondary: '#555', onPrimary: '#fff', border: '#ddd', borderSubtle: '#eee', error: '#d00' }),
}));
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  return { useAppToast: () => ({ show, hide: jest.fn(), isToastVisible: false }) };
});
jest.mock('@/components/ui/AppTopBar', () => 'AppTopBar');
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/components/ui/BottomSheet', () => ({ visible, children }: { visible: boolean; children: React.ReactNode }) => (visible ? children : null));
jest.mock('@/components/comments/CommentSheet', () => 'CommentSheet');
jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/lib/api/feed', () => ({ toggleLike: jest.fn(), voteFeedPoll: jest.fn() }));
jest.mock('@/lib/api/feedModeration', () => ({ reportFeedItem: jest.fn() }));
jest.mock('@/lib/api/polls', () => ({
  getPoll: jest.fn(), updatePoll: jest.fn(), closePoll: jest.fn(), deletePoll: jest.fn(),
  rankPoll: jest.fn(), getRankedPollResults: jest.fn(),
}));

import { router } from 'expo-router';
import { useAppToast } from '@/components/ui/AppToast';
import { ApiResponseError } from '@/lib/api/client';
import { reportFeedItem } from '@/lib/api/feedModeration';
import { closePoll, deletePoll, getPoll, updatePoll, type Poll } from '@/lib/api/polls';
import { dateToDay, dayFromToday, dayToDate } from '@/lib/polls/pollForm';
import { onPollChange } from '@/lib/polls/pollChanges';
import { useFeedListEdits } from '@/lib/feed/feedListEdits';
import { toggleLike } from '@/lib/api/feed';
import PollDetailScreen from './poll-detail';

const showToast = useAppToast().show as jest.Mock;
const endDay = dayFromToday(5);

const poll: Poll = {
  id: 12, question: 'Which day suits?', description: 'For the repair cafe.', category: 'Events', status: 'open',
  total_votes: 0, has_voted: false, results_visible: false, expires_at: `${endDay}T23:59:59+00:00`,
  options: [{ id: 1, text: 'Saturday' }, { id: 2, text: 'Thursday' }],
  creator: { id: 7, name: 'Aoife' },
};
const mine: Poll = { ...poll, is_creator: true, results_visible: true, can_edit: true, can_edit_options: true, can_close: true };

describe('PollDetailScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = { id: '12' };
    jest.mocked(getPoll).mockResolvedValue({ data: poll });
  });

  it('shows the poll once, and offers another member only a report', async () => {
    const screen = render(<PollDetailScreen />);
    // findByText fails when the question is on screen twice.
    expect(await screen.findByText('Which day suits?')).toBeTruthy();
    expect(screen.getByText('For the repair cafe.')).toBeTruthy();
    expect(screen.getByText('Events')).toBeTruthy();
    expect(screen.queryByText('pollsScreen.editPoll')).toBeNull();
    expect(screen.queryByText('pollsScreen.deletePoll')).toBeNull();

    fireEvent.press(screen.getByText('pollsScreen.reportPoll'));
    fireEvent.press(screen.getByText('reportReason.spam'));
    fireEvent.press(screen.getByTestId('poll-report-submit'));
    await waitFor(() => expect(reportFeedItem).toHaveBeenCalledWith(12, 'spam', 'poll'));
  });

  it('says when a poll is gone, and never asks for an id that is not one', async () => {
    jest.mocked(getPoll).mockRejectedValue(new ApiResponseError(404, 'Not found'));
    const screen = render(<PollDetailScreen />);
    expect(await screen.findByText('pollsScreen.notFoundTitle')).toBeTruthy();
    screen.unmount();

    jest.mocked(getPoll).mockClear();
    mockParams = { id: 'abc' };
    expect(render(<PollDetailScreen />).getByText('pollsScreen.notFoundTitle')).toBeTruthy();
    expect(getPoll).not.toHaveBeenCalled();
  });

  it('a like given here fills the heart in the feed behind it', async () => {
    const mutate = jest.fn();
    renderHook(() => useFeedListEdits(mutate));
    jest.mocked(toggleLike).mockResolvedValue({ data: { action: 'liked', likes_count: 1 } } as never);
    const screen = render(<PollDetailScreen />);
    await screen.findByText('Which day suits?');
    fireEvent.press(screen.getByLabelText('likePost, 0'));
    await waitFor(() => expect(mutate).toHaveBeenCalled());

    const edit = mutate.mock.lastCall![0] as (items: object[]) => object[];
    expect(edit([{ type: 'poll', id: 12 }])[0]).toMatchObject({ is_liked: true, reactions: { user_reaction: 'like' } });
  });

  it('closes the poll after a confirmation and tells the list', async () => {
    jest.mocked(getPoll).mockResolvedValue({ data: mine });
    jest.mocked(closePoll).mockResolvedValue({ data: { ...mine, status: 'closed', can_edit: false, can_close: false } });
    const changes = jest.fn();
    const stop = onPollChange(changes);
    const screen = render(<PollDetailScreen />);
    fireEvent.press(await screen.findByText('pollsScreen.closeNow'));
    await waitFor(() => expect(screen.getByText('poll.closed')).toBeTruthy());
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ message: 'pollsScreen.confirmCloseMessage' }));
    expect(changes).toHaveBeenCalledWith({ type: 'updated', poll: expect.objectContaining({ id: 12, status: 'closed' }) });
    expect(screen.queryByText('pollsScreen.closeNow')).toBeNull();
    stop();
  });

  it('deletes the poll and goes back; a refusal shows the reason the server gave', async () => {
    jest.mocked(getPoll).mockResolvedValue({ data: mine });
    jest.mocked(deletePoll).mockRejectedValueOnce(new ApiResponseError(403, 'You cannot delete this poll.')).mockResolvedValueOnce(undefined);
    const screen = render(<PollDetailScreen />);
    fireEvent.press(await screen.findByText('pollsScreen.deletePoll'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.objectContaining({ description: 'You cannot delete this poll.', variant: 'danger' })));
    expect(router.back).not.toHaveBeenCalled();
    fireEvent.press(screen.getByText('pollsScreen.deletePoll'));
    await waitFor(() => expect(router.back).toHaveBeenCalled());
  });

  it('edits the words without re-sending an end date that did not change', async () => {
    jest.mocked(getPoll).mockResolvedValue({ data: mine });
    jest.mocked(updatePoll).mockResolvedValue({ data: { ...mine, question: 'Which day is best?' } });
    const screen = render(<PollDetailScreen />);
    fireEvent.press(await screen.findByText('pollsScreen.editPoll'));
    fireEvent.changeText(screen.getByDisplayValue('Which day suits?'), 'Which day is best?');
    fireEvent.press(screen.getByText('pollsScreen.saveChanges'));
    await waitFor(() => expect(updatePoll).toHaveBeenCalledWith(12, {
      question: 'Which day is best?', description: 'For the repair cafe.', category: 'Events', options: ['Saturday', 'Thursday'],
    }));
    expect(await screen.findByText('Which day is best?')).toBeTruthy();
  });

  it('edits the closing day of the community, not of UTC', async () => {
    // The server sends the community's own offset; in UTC this is already the next day.
    jest.mocked(getPoll).mockResolvedValue({ data: { ...mine, expires_at: '2030-01-05T23:59:59-05:00' } });
    const screen = render(<PollDetailScreen />);
    fireEvent.press(await screen.findByText('pollsScreen.editPoll'));
    fireEvent.press(screen.getByTestId('poll-end-date'));
    const picker = screen.UNSAFE_getByType('DateTimePicker' as never) as unknown as { props: { value: Date } };
    expect(dateToDay(picker.props.value)).toBe('2030-01-05');
  });

  it('once people have voted, offers only a later end date and shows a refusal beside the form', async () => {
    jest.mocked(getPoll).mockResolvedValue({ data: { ...mine, can_edit_options: false, total_votes: 2 } });
    jest.mocked(updatePoll).mockRejectedValue(new ApiResponseError(409, 'People have already voted.'));
    const screen = render(<PollDetailScreen />);
    fireEvent.press(await screen.findByText('pollsScreen.editPoll'));
    expect(screen.queryByDisplayValue('Which day suits?')).toBeNull();
    expect(screen.queryByText('pollsScreen.clearEndDate')).toBeNull();
    fireEvent.press(screen.getByTestId('poll-end-date'));
    const later = dayFromToday(9);
    const picker = screen.UNSAFE_getByType('DateTimePicker' as never) as unknown as { props: { onChange: (event: { type: string }, date: Date) => void } };
    act(() => picker.props.onChange({ type: 'set' }, dayToDate(later)));
    fireEvent.press(screen.getByText('pollsScreen.saveChanges'));
    await waitFor(() => expect(updatePoll).toHaveBeenCalledWith(12, { expires_at: later }));
    expect(await screen.findByText('People have already voted.')).toBeTruthy();
  });
});
