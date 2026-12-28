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

const mockPush = jest.fn();
let mockParams: Record<string, string | undefined> = {};
jest.mock('expo-router', () => ({
  useFocusEffect: (cb: () => void | (() => void)) => { const R = require('react'); R.useEffect(() => cb(), [cb]); },
  router: { push: (...args: unknown[]) => mockPush(...args), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ setOptions: jest.fn(), addListener: jest.fn(() => jest.fn()), dispatch: jest.fn() }),
}));
const mockUsePaginatedApi = jest.fn();
jest.mock('@/lib/hooks/usePaginatedApi', () => ({ usePaginatedApi: (...args: unknown[]) => mockUsePaginatedApi(...args) }));
const mockGuard = jest.fn();
jest.mock('@/lib/hooks/useUnsavedChangesGuard', () => ({ useUnsavedChangesGuard: (options: unknown) => mockGuard(options) }));
const mockConfirm = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
const mockLoadDraft = jest.fn();
const mockSaveDraft = jest.fn();
const mockClearDraft = jest.fn();
jest.mock('@/lib/creationDraftStore', () => ({
  loadCreationDraft: (...args: unknown[]) => mockLoadDraft(...args),
  saveCreationDraft: (...args: unknown[]) => mockSaveDraft(...args),
  clearCreationDraft: (...args: unknown[]) => mockClearDraft(...args),
}));
const mockCompleteOperation = jest.fn();
jest.mock('@/lib/goalCreationOperation', () => ({
  reserveGoalCreationOperation: jest.fn().mockResolvedValue({ storageKey: 's', key: 'goal-key', createdAt: 1 }),
  completeGoalCreationOperation: (...args: unknown[]) => mockCompleteOperation(...args),
}));
jest.mock('@/lib/api/goals', () => ({
  getGoals: jest.fn(), getDiscoverGoals: jest.fn(), getBuddyGoals: jest.fn(), getGoalTemplates: jest.fn(),
  createGoal: jest.fn(), createGoalFromTemplate: jest.fn(),
}));
jest.mock('@/components/ui/BottomSheet', () => {
  const { Text, View } = require('react-native');
  return ({ visible, title, children, footer, testID, dismissible }: { visible: boolean; title: string; children: React.ReactNode; footer?: React.ReactNode; testID?: string; dismissible?: boolean }) => (
    visible ? <View testID={testID} accessibilityState={{ disabled: dismissible === false }}><Text>{title}</Text>{children}{footer}</View> : null
  );
});

import GoalsScreen from './goals';
import { createGoal, createGoalFromTemplate, getBuddyGoals, getDiscoverGoals, getGoals, getGoalTemplates } from '@/lib/api/goals';

const goal = (over: Record<string, unknown> = {}) => ({
  id: 1, title: 'Help five neighbours', status: 'active', target_value: 5, current_value: 2, progress_percentage: 40, is_owner: true, is_public: false, created_at: '2026-12-01', ...over,
});
const list = (over: Record<string, unknown> = {}) => ({ items: [], isLoading: false, isLoadingMore: false, error: null, hasMore: false, loadMore: jest.fn(), refresh: jest.fn(), ...over });

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {};
  mockUsePaginatedApi.mockReturnValue(list());
  mockLoadDraft.mockResolvedValue(null);
  mockSaveDraft.mockResolvedValue(true);
  mockClearDraft.mockResolvedValue(true);
});

async function openForm() {
  const view = render(<GoalsScreen />);
  await act(async () => {});
  fireEvent.press(view.getByTestId('goals-add'));
  return view;
}

describe('GoalsScreen', () => {
  it('shows a card once, with active goals first, and opens it', () => {
    mockUsePaginatedApi.mockReturnValue(list({ items: [goal({ id: 2, title: 'Finished', status: 'completed' }), goal()] }));
    const view = render(<GoalsScreen />);
    expect(view.getAllByTestId(/^goal-card-/).map((card) => card.props.testID)).toEqual(['goal-card-1', 'goal-card-2']);
    expect(view.getAllByText('2 of 5 · 40%').length).toBe(2);
    expect(view.getAllByText('Private').length).toBe(2);
    fireEvent.press(view.getByTestId('goal-card-1'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/goal-detail', params: { id: '1' } });
  });

  it('says when buddy offers are waiting', () => {
    mockUsePaginatedApi.mockReturnValue(list({ items: [goal({ pending_buddy_requests_count: 2 })] }));
    expect(render(<GoalsScreen />).getByText('Buddy offers (2)')).toBeTruthy();
  });

  it('reads each list from its own address', () => {
    const view = render(<GoalsScreen />);
    expect(mockUsePaginatedApi.mock.calls.at(-1)?.[0]).toBe(getGoals);
    fireEvent.press(view.getByTestId('goals-tab-discover'));
    expect(mockUsePaginatedApi.mock.calls.at(-1)?.[0]).toBe(getDiscoverGoals);
    expect(view.getByText('No goals to discover')).toBeTruthy();
    fireEvent.press(view.getByTestId('goals-tab-buddying'));
    expect(mockUsePaginatedApi.mock.calls.at(-1)?.[0]).toBe(getBuddyGoals);
  });

  it('names the owner of another member’s goal and not its audience', () => {
    mockParams = { tab: 'discover' };
    mockUsePaginatedApi.mockReturnValue(list({ items: [goal({ is_owner: false, is_public: true, user_name: 'Aoife' })] }));
    const view = render(<GoalsScreen />);
    expect(view.getByText('Aoife')).toBeTruthy();
    expect(view.queryByText('Public')).toBeNull();
  });

  it('creates a private goal unless the member makes it public, then opens it', async () => {
    (createGoal as jest.Mock).mockResolvedValue({ data: goal({ id: 9 }) });
    const view = await openForm();
    expect(view.getByTestId('goal-composer-submit').props.accessibilityState?.disabled).toBe(true);
    fireEvent.changeText(view.getByTestId('goal-title'), 'Walk more');
    await act(async () => { fireEvent.press(view.getByTestId('goal-composer-submit')); });
    expect(createGoal).toHaveBeenCalledWith(expect.objectContaining({ title: 'Walk more', is_public: false, target_value: 100 }), 'goal-key');
    expect(mockClearDraft).toHaveBeenCalled();
    expect(mockCompleteOperation).toHaveBeenCalled();
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/(modals)/goal-detail', params: { id: '9' } });
  });

  it('sends one goal for two quick taps', async () => {
    (createGoal as jest.Mock).mockReturnValue(new Promise(() => {}));
    const view = await openForm();
    fireEvent.changeText(view.getByTestId('goal-title'), 'Walk more');
    await act(async () => {
      const submit = view.getByTestId('goal-composer-submit');
      fireEvent.press(submit);
      fireEvent.press(submit);
    });
    expect(createGoal).toHaveBeenCalledTimes(1);
  });

  it('keeps the form and its key when the saved draft cannot be cleared', async () => {
    (createGoal as jest.Mock).mockResolvedValue({ data: goal() });
    const view = await openForm();
    fireEvent.changeText(view.getByTestId('goal-title'), 'Walk more');
    mockClearDraft.mockResolvedValue(false);
    await act(async () => { fireEvent.press(view.getByTestId('goal-composer-submit')); });
    expect(mockCompleteOperation).not.toHaveBeenCalled();
    expect(view.getByTestId('goal-title').props.value).toBe('Walk more');
  });

  it('asks before throwing a draft away, and stays open when it cannot be cleared', async () => {
    const view = await openForm();
    fireEvent.changeText(view.getByTestId('goal-title'), 'Walk more');
    expect(view.getByTestId('goal-composer').props.accessibilityState.disabled).toBe(true);
    fireEvent.press(view.getByTestId('goal-composer-cancel'));
    expect(mockConfirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Leave without saving?' }));
    mockClearDraft.mockResolvedValue(false);
    await act(async () => { mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(view.getByTestId('goal-title').props.value).toBe('Walk more');
    mockClearDraft.mockResolvedValue(true);
    await act(async () => { mockConfirm.mock.calls[0][0].onConfirm(); });
    expect(view.queryByTestId('goal-composer')).toBeNull();
  });

  it('brings back a draft kept by an older version', async () => {
    mockLoadDraft.mockResolvedValue({ title: 'Kept', description: '', targetValue: '' });
    const view = render(<GoalsScreen />);
    await waitFor(() => expect(view.getByTestId('goal-title').props.value).toBe('Kept'));
    expect(mockLoadDraft).toHaveBeenCalledWith({ kind: 'goal', tenantId: 2, userId: 7 });
  });

  it('fills in the form from a template, which can be changed before it is created', async () => {
    (getGoalTemplates as jest.Mock).mockResolvedValue({ data: [{ id: 4, title: 'Volunteer', default_target_value: 10 }], meta: {} });
    (createGoalFromTemplate as jest.Mock).mockResolvedValue({ data: goal({ id: 9 }) });
    const view = await openForm();
    fireEvent.press(view.getByTestId('goal-use-template'));
    fireEvent.press(await view.findByTestId('goal-template-4'));
    fireEvent.changeText(view.getByTestId('goal-title'), 'Volunteer at the hall');
    await act(async () => { fireEvent.press(view.getByTestId('goal-composer-submit')); });
    expect(createGoalFromTemplate).toHaveBeenCalledWith(4, expect.objectContaining({ title: 'Volunteer at the hall', target_value: 10, is_public: false }), 'goal-key');
    expect(createGoal).not.toHaveBeenCalled();
  });
});
