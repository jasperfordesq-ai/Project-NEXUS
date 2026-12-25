// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render } from '@testing-library/react-native';

const mockToast = jest.fn();
const mockConfirm = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' ') }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/haptics', () => ({ notificationAsync: jest.fn(), impactAsync: jest.fn(), NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
jest.mock('@/lib/groupContentCreationOperation', () => ({
  loadGroupContentCreationOperation: jest.fn().mockResolvedValue(null),
  reserveGroupContentCreationOperation: jest.fn(),
  completeGroupContentCreationOperation: jest.fn(),
  discardGroupContentCreationOperation: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('@/lib/api/groups', () => ({ getGroupQuestion: jest.fn(), voteGroupQA: jest.fn().mockResolvedValue({}), acceptGroupAnswer: jest.fn(), answerGroupQuestion: jest.fn() }));

import { getGroupQuestion } from '@/lib/api/groups';

import { GroupQAPanel } from './GroupQAPanel';

const question = {
  id: 41, title: 'Where do we meet?', body: '<p>First part.</p><p>Bring gloves &amp; water.</p>', vote_count: 2, user_vote: 0 as const, answer_count: 1,
  has_accepted_answer: true, is_closed: false, author: { id: 10, name: 'Alice' }, created_at: null,
};
const answer = { id: 50, question_id: 41, body: '<p>At the gate.</p><p>Ring the bell.</p>', vote_count: 0, user_vote: 1 as const, is_accepted: false, author: { id: 11, name: 'Bob' }, created_at: null };
const props = {
  groupId: 7, questions: [question], isLoading: false, hasMore: true, isLoadingMore: false, onLoadMore: jest.fn(), canView: true, canManage: true, currentUserId: 4,
  onRefresh: jest.fn(), title: '', setTitle: jest.fn(), body: '', setBody: jest.fn(), creating: false, onCreate: jest.fn(), showComposer: false, setShowComposer: jest.fn(),
  isRestoring: false, recoveryError: null, onRetryRecovery: jest.fn(), pendingOperation: null, onAuthorityLost: jest.fn(),
} as unknown as Parameters<typeof GroupQAPanel>[0];

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(getGroupQuestion).mockResolvedValue({ data: { ...question, answers: [answer] } } as never);
});

it('shows the whole question and its answers, paragraph by paragraph, once it is opened', async () => {
  const screen = render(<GroupQAPanel {...props} />);
  const text = () => screen.getByText(/First part\./);
  expect(text().props.numberOfLines).toBe(3);
  await act(async () => { fireEvent.press(screen.getByTestId('group-question-41')); });
  expect(text().props.numberOfLines).toBeUndefined();
  expect(text().props.children).toMatch(/First part\.\n+Bring gloves & water\./);
  expect(screen.getByText(/At the gate\./).props.children).toMatch(/At the gate\.\n+Ring the bell\./);
});

it('tells a screen reader the question, its state and whether it is open', async () => {
  const screen = render(<GroupQAPanel {...props} />);
  const card = screen.getByTestId('group-question-41');
  for (const part of ['Where do we meet?', 'detail.qa.answered', 'Bring gloves', 'detail.qa.answers 1', 'Alice']) {
    expect(card.props.accessibilityLabel).toContain(part);
  }
  expect(card.props.accessibilityState).toMatchObject({ expanded: false });
  await act(async () => { fireEvent.press(card); });
  expect(screen.getByTestId('group-question-41').props.accessibilityState).toMatchObject({ expanded: true });
  expect(screen.getByLabelText('detail.qa.upvoteAnswer').props.accessibilityState).toMatchObject({ selected: true });
  expect(screen.getByLabelText('detail.qa.acceptNamed Bob')).toBeTruthy();
});

it('updates one question after a vote and leaves the list, and the reader, where they are', async () => {
  const screen = render(<GroupQAPanel {...props} />);
  jest.mocked(getGroupQuestion).mockResolvedValue({ data: { ...question, vote_count: 3, user_vote: 1, answers: [] } } as never);
  await act(async () => { fireEvent.press(screen.getByLabelText('detail.qa.upvoteQuestion')); });
  expect(screen.getByText(/detail\.qa\.votes 3/)).toBeTruthy();
  expect(screen.getByLabelText('detail.qa.upvoteQuestion').props.accessibilityState).toMatchObject({ selected: true });
  expect(props.onRefresh).not.toHaveBeenCalled();
});

it('does not call a failed list empty', () => {
  const screen = render(<GroupQAPanel {...props} questions={[]} error="No connection" />);
  expect(screen.queryByText('detail.qa.empty')).toBeNull();
  fireEvent.press(screen.getByText('common:buttons.retry'));
  expect(props.onRefresh).toHaveBeenCalled();
});
