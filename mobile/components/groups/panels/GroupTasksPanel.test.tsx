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
jest.mock('@/lib/groupTaskCreationOperation', () => ({
  loadGroupTaskCreationOperation: jest.fn().mockResolvedValue(null), reserveGroupTaskCreationOperation: jest.fn(),
  completeGroupTaskCreationOperation: jest.fn(), discardGroupTaskCreationOperation: jest.fn(),
}));
jest.mock('@/lib/api/groups', () => ({
  getGroupTasks: jest.fn(), getGroupTaskStats: jest.fn(), getGroupTask: jest.fn(), getGroupMembers: jest.fn(),
  createGroupTask: jest.fn(), updateGroupTask: jest.fn(), deleteGroupTask: jest.fn().mockResolvedValue(undefined),
}));

import { deleteGroupTask, getGroupTasks, getGroupTaskStats, updateGroupTask, type GroupTask } from '@/lib/api/groups';

import { GroupTasksPanel } from './GroupTasksPanel';

const task = (id: number, over: Partial<GroupTask> = {}): GroupTask => ({
  id, group_id: 7, title: `Task ${id}`, description: null, status: 'todo', priority: 'medium', assigned_to: null, due_date: null,
  created_at: '2026-06-01T00:00:00Z', can_update_status: true, can_edit: true, can_delete: true, ...over,
});

async function show(tasks: GroupTask[], cursor: string | null = null) {
  jest.mocked(getGroupTasks).mockResolvedValueOnce({ data: tasks, meta: { cursor, has_more: cursor !== null } });
  jest.mocked(getGroupTaskStats).mockResolvedValue({ data: { total: 1, todo: 1, in_progress: 0, done: 0, overdue: 0 } });
  const screen = render(<GroupTasksPanel groupId={7} canView members={[]} />);
  await act(async () => {});
  return screen;
}

beforeEach(() => { jest.clearAllMocks(); jest.mocked(getGroupTasks).mockReset(); });

it('never blanks the tasks while a change is saved and the list is read again', async () => {
  const screen = await show([task(1), task(2)]);
  jest.mocked(updateGroupTask).mockResolvedValue({ data: task(1, { status: 'in_progress' }) });
  jest.mocked(getGroupTasks).mockReturnValueOnce(new Promise(() => undefined));
  await act(async () => { fireEvent.press(screen.getByTestId('group-task-status-1')); });
  expect(screen.getByLabelText('Task 1. detail.tasks.status.in_progress')).toBeTruthy();
  expect(screen.getByText('Task 2')).toBeTruthy();
});

it('keeps later pages on screen after a change', async () => {
  const screen = await show([task(1)], 'page-two');
  jest.mocked(getGroupTasks).mockResolvedValueOnce({ data: [task(2)], meta: { cursor: null, has_more: false } });
  await act(async () => { fireEvent.press(screen.getByTestId('group-tasks-load-more')); });
  jest.mocked(updateGroupTask).mockResolvedValue({ data: task(2, { status: 'in_progress' }) });
  await act(async () => { fireEvent.press(screen.getByTestId('group-task-status-2')); });
  expect(getGroupTasks).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText('Task 2. detail.tasks.status.in_progress')).toBeTruthy();
  expect(getGroupTaskStats).toHaveBeenCalledTimes(3);
});

it('names the task in each button, and says when one is gone', async () => {
  const screen = await show([task(1)]);
  jest.mocked(getGroupTasks).mockResolvedValueOnce({ data: [], meta: { cursor: null, has_more: false } });
  fireEvent.press(screen.getByLabelText('detail.tasks.deleteNamed Task 1'));
  await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
  expect(deleteGroupTask).toHaveBeenCalledWith(1);
  expect(mockToast).toHaveBeenCalledWith({ title: 'detail.tasks.deleted', variant: 'success' });
});

it('shows a long description in full on request, with its line breaks', async () => {
  const long = `Bring:\n${'gloves and a spade, '.repeat(20)}`;
  const screen = await show([task(1, { description: long })]);
  const text = () => screen.getByText(/^Bring:/);
  expect(text().props.numberOfLines).toBe(4);
  expect(text().props.children).toContain('Bring:\n');
  fireEvent.press(screen.getByText('detail.readMore'));
  expect(text().props.numberOfLines).toBeUndefined();
});

it('changes the due date of a task with the date picker', async () => {
  const screen = await show([task(1, { due_date: '2027-03-04' })]);
  fireEvent.press(screen.getByTestId('group-task-edit-1'));
  jest.mocked(updateGroupTask).mockResolvedValue({ data: task(1) });
  jest.mocked(getGroupTasks).mockResolvedValueOnce({ data: [task(1)], meta: { cursor: null, has_more: false } });
  await act(async () => { fireEvent.press(screen.getByText('detail.tasks.clearDueDate')); });
  expect(updateGroupTask).toHaveBeenCalledWith(1, { due_date: null });
});

it('reads the tasks again on a pull, and shows a new one', async () => {
  const screen = await show([task(1)]);
  jest.mocked(getGroupTasks).mockResolvedValueOnce({ data: [task(1), task(2)], meta: { cursor: null, has_more: false } });
  await act(async () => { screen.rerender(<GroupTasksPanel groupId={7} canView members={[]} refreshToken={1} />); });
  expect(getGroupTasks).toHaveBeenCalledTimes(2);
  expect(screen.getByText('Task 1')).toBeTruthy();
  expect(screen.getByText('Task 2')).toBeTruthy();
});
