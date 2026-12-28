// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('react-i18next', () => {
  // The real English words, so a key that does not exist fails here.
  const files: Record<string, unknown> = { goals: require('@/locales/en/goals.json'), common: require('@/locales/en/common.json') };
  const t = (key: string, options?: Record<string, unknown>) => {
    const [ns, path] = key.includes(':') ? key.split(':') : ['goals', key];
    const value = path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], files[ns]);
    return typeof value === 'string' ? value.replace(/{{(\w+)}}/g, (_, name: string) => String(options?.[name])) : key;
  };
  return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ bg: '#fff', surface: '#fff', text: '#000', textSecondary: '#666', textMuted: '#999', border: '#ddd', borderSubtle: '#eee', error: '#e00', success: '#0a0' }),
}));
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ tenant: { id: 2, slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 7 } }) }));
const mockShowToast = jest.fn();
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockShowToast, hide: jest.fn(), isToastVisible: false }) }));

const mockBack = jest.fn();
const mockPush = jest.fn();
jest.mock('expo-router', () => ({
  router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn(), back: () => mockBack(), canGoBack: () => true },
  useFocusEffect: jest.fn(),
  useLocalSearchParams: () => ({ id: '1' }),
  useNavigation: () => ({ setOptions: jest.fn(), addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() }),
}));
jest.mock('@/components/ContentTranslation', () => () => null);
jest.mock('@/components/SourceRepositoryLink', () => () => null);
jest.mock('@/components/ui/AppTopBar', () => {
  const { Pressable } = require('react-native');
  return ({ rightAction }: { rightAction?: { onPress: () => void } }) => (rightAction ? <Pressable testID="menu" onPress={rightAction.onPress} /> : null);
});
jest.mock('@/components/ui/ActionSheet', () => {
  const { Pressable, Text } = require('react-native');
  return ({ visible, actions }: { visible: boolean; actions: { label: string; onPress: () => void }[] }) => (
    visible ? actions.map((action) => <Pressable key={action.label} onPress={action.onPress}><Text>{action.label}</Text></Pressable>) : null
  );
});
jest.mock('@/components/ui/BottomSheet', () => {
  const { View } = require('react-native');
  return ({ visible, children, footer, testID }: { visible: boolean; children: React.ReactNode; footer?: React.ReactNode; testID?: string }) => (visible ? <View testID={testID}>{children}{footer}</View> : null);
});
const mockConfirm = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/api/client', () => ({
  ApiResponseError: class ApiResponseError extends Error { status: number; constructor(status: number, message: string) { super(message); this.status = status; } },
}));
jest.mock('@/lib/api/describeApiError', () => ({ describeApiError: (_: unknown, fallback: string) => fallback }));
jest.mock('@/lib/api/goals', () => ({
  getGoal: jest.fn(), getGoalHistory: jest.fn(), getGoalInsights: jest.fn(), getGoalReminder: jest.fn(),
  setGoalReminder: jest.fn(), deleteGoalReminder: jest.fn(), completeGoal: jest.fn(), updateGoalStatus: jest.fn(), updateGoal: jest.fn(), deleteGoal: jest.fn(),
  createGoalCheckin: jest.fn(), offerGoalBuddy: jest.fn(), getGoalBuddyRequests: jest.fn(), answerGoalBuddyRequest: jest.fn(), sendGoalBuddySupport: jest.fn(),
}));

import GoalDetailScreen from './goal-detail';
import * as goalsApi from '@/lib/api/goals';
import { ApiResponseError } from '@/lib/api/client';

const api = goalsApi as unknown as Record<string, jest.Mock>;
const goal = (over: Record<string, unknown> = {}) => ({
  id: 1, title: 'Help five neighbours', status: 'active', target_value: 8, current_value: 2, progress_percentage: 25, is_owner: true, is_public: false, created_at: '2026-12-01', ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  api.getGoal.mockResolvedValue({ data: goal() });
  api.getGoalHistory.mockResolvedValue({ data: [], meta: { has_more: false, cursor: null } });
  api.getGoalInsights.mockResolvedValue({ data: { checkin_count: 3, milestones: [], buddy_notes: [] } });
  api.getGoalReminder.mockResolvedValue({ data: null });
});

async function open() {
  const view = render(<GoalDetailScreen />);
  await act(async () => {});
  return view;
}

describe('GoalDetailScreen', () => {
  it('shows where the goal stands and who can see it', async () => {
    const view = await open();
    expect(view.getByText('2 of 8 · 25%')).toBeTruthy();
    expect(view.getByText('Private: only you and your buddy can see this goal')).toBeTruthy();
  });

  it('records a check-in as the new total', async () => {
    api.createGoalCheckin.mockResolvedValue({ data: { id: 5 } });
    const view = await open();
    fireEvent.press(view.getByTestId('goal-checkin-open'));
    expect(view.getByTestId('goal-checkin-reached').props.value).toBe('2');
    fireEvent.changeText(view.getByTestId('goal-checkin-reached'), '3,5');
    fireEvent.press(view.getByText('Good'));
    fireEvent.changeText(view.getByTestId('goal-checkin-note'), ' Two more ');
    await act(async () => { fireEvent.press(view.getByTestId('goal-checkin-submit')); });
    expect(api.createGoalCheckin).toHaveBeenCalledWith(1, { progress_percent: 43.75, mood: 'good', note: 'Two more' });
    expect(mockShowToast).toHaveBeenCalledWith({ title: 'Check-in saved', variant: 'success' });
    expect(api.getGoal).toHaveBeenCalledTimes(2);
  });

  it('refuses a total outside the goal', async () => {
    const view = await open();
    fireEvent.press(view.getByTestId('goal-checkin-open'));
    fireEvent.changeText(view.getByTestId('goal-checkin-reached'), '9');
    fireEvent.press(view.getByTestId('goal-checkin-submit'));
    expect(view.getByText('Enter a number from 0 to 8.')).toBeTruthy();
    expect(api.createGoalCheckin).not.toHaveBeenCalled();
  });

  it.each([[4, 'Check-in saved'], [3, 'Error']])('after no answer, looks whether the check-in arrived (%i now)', async (count, title) => {
    api.createGoalCheckin.mockRejectedValue(new ApiResponseError(0, 'timeout'));
    const view = await open();
    fireEvent.press(view.getByTestId('goal-checkin-open'));
    api.getGoalInsights.mockResolvedValue({ data: { checkin_count: count } });
    await act(async () => { fireEvent.press(view.getByTestId('goal-checkin-submit')); });
    expect(mockShowToast).toHaveBeenCalledWith(expect.objectContaining({ title }));
    expect(api.createGoalCheckin).toHaveBeenCalledTimes(1);
  });

  it('asks before completing, giving up and deleting', async () => {
    const view = await open();
    fireEvent.press(view.getByTestId('goal-complete'));
    expect(api.completeGoal).not.toHaveBeenCalled();
    await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(api.completeGoal).toHaveBeenCalledWith(1);

    fireEvent.press(view.getByTestId('menu'));
    fireEvent.press(view.getByText('Give up'));
    expect(mockConfirm.mock.calls[1][0].message).toBe('You can start it again later.');
    await act(async () => { await mockConfirm.mock.calls[1][0].onConfirm(); });
    expect(api.updateGoalStatus).toHaveBeenCalledWith(1, 'abandoned');

    fireEvent.press(view.getByText('Delete goal'));
    await act(async () => { await mockConfirm.mock.calls[2][0].onConfirm(); });
    expect(api.deleteGoal).toHaveBeenCalledWith(1);
    expect(mockBack).toHaveBeenCalled();
  });

  it('can take up a goal again', async () => {
    api.getGoal.mockResolvedValue({ data: goal({ status: 'abandoned' }) });
    const view = await open();
    expect(view.queryByTestId('goal-checkin-open')).toBeNull();
    await act(async () => { fireEvent.press(view.getByTestId('goal-reopen')); });
    expect(api.updateGoalStatus).toHaveBeenCalledWith(1, 'active');
  });

  it('makes a public goal private', async () => {
    api.getGoal.mockResolvedValue({ data: goal({ is_public: true }) });
    api.updateGoal.mockResolvedValue({ data: goal() });
    const view = await open();
    fireEvent.press(view.getByTestId('menu'));
    fireEvent.press(view.getByText('Edit goal'));
    fireEvent(view.getByRole('switch'), 'press');
    await act(async () => { fireEvent.press(view.getByTestId('goal-edit-submit')); });
    expect(api.updateGoal).toHaveBeenCalledWith(1, expect.objectContaining({ is_public: false, target_value: 8 }));
  });

  it('saves the reminder as it is chosen', async () => {
    api.setGoalReminder.mockResolvedValue({ data: { frequency: 'monthly', enabled: true } });
    const view = await open();
    await act(async () => { fireEvent.press(view.getByText('Monthly')); });
    expect(api.setGoalReminder).toHaveBeenCalledWith(1, { frequency: 'monthly', enabled: true });
    await act(async () => { fireEvent.press(view.getByText('Off')); });
    expect(api.deleteGoalReminder).toHaveBeenCalledWith(1);
  });

  it('lets the owner answer a buddy offer', async () => {
    api.getGoal.mockResolvedValue({ data: goal({ pending_buddy_requests_count: 1 }) });
    api.getGoalBuddyRequests.mockResolvedValue({ data: [{ id: 6, created_at: '', requester: { id: 9, name: 'Brian' } }] });
    const view = await open();
    expect(view.getByText('Brian')).toBeTruthy();
    await act(async () => { fireEvent.press(view.getByTestId('goal-offer-accept-6')); });
    expect(api.answerGoalBuddyRequest).toHaveBeenCalledWith(1, 6, 'accept');
  });

  it('gives another member an offer and no controls over the goal', async () => {
    api.getGoal.mockResolvedValue({ data: goal({ is_owner: false, is_public: true, user_id: 9, user_name: 'Aoife' }) });
    const view = await open();
    expect(view.queryByTestId('menu')).toBeNull();
    expect(view.queryByTestId('goal-complete')).toBeNull();
    expect(view.queryByText('Off')).toBeNull();
    await act(async () => { fireEvent.press(view.getByTestId('goal-offer-buddy')); });
    expect(api.offerGoalBuddy).toHaveBeenCalledWith(1);
    fireEvent.press(view.getByText('Aoife'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/member-profile', params: { id: '9' } });
  });

  it('lets the buddy send support', async () => {
    api.getGoal.mockResolvedValue({ data: goal({ is_owner: false, is_buddy: true, is_public: true }) });
    const view = await open();
    expect(view.queryByTestId('goal-offer-buddy')).toBeNull();
    await act(async () => { fireEvent.press(view.getByTestId('goal-support-encouragement')); });
    expect(api.sendGoalBuddySupport).toHaveBeenCalledWith(1, 'encouragement');
  });

  it('loads older history on request', async () => {
    api.getGoalHistory.mockResolvedValueOnce({ data: [{ id: 2, goal_id: 1, event_type: 'x', description: 'Newest', created_at: '2026-12-02' }], meta: { has_more: true, cursor: 'c' } });
    const view = await open();
    api.getGoalHistory.mockResolvedValueOnce({ data: [{ id: 1, goal_id: 1, event_type: 'x', description: 'Oldest', created_at: '2026-12-01' }], meta: { has_more: false, cursor: null } });
    await act(async () => { fireEvent.press(view.getByTestId('goal-history-more')); });
    expect(api.getGoalHistory).toHaveBeenLastCalledWith(1, 'c');
    expect(view.getByText('Newest')).toBeTruthy();
    expect(view.getByText('Oldest')).toBeTruthy();
    expect(view.queryByTestId('goal-history-more')).toBeNull();
  });

  it('says loading failed, not that the goal is missing', async () => {
    api.getGoal.mockRejectedValue(new Error('timeout'));
    const view = await open();
    await waitFor(() => expect(view.getByText('Could not load this goal. Try again.')).toBeTruthy());
    expect(view.queryByText('Goal not found')).toBeNull();
  });
});
