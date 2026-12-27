// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { RefreshControl } from 'react-native';

let mockParams: Record<string, string> = {};
let mockFocus: (() => void)[] = [];
jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: (effect: () => void) => {
    const { useEffect } = require('react');
    useEffect(() => { mockFocus.push(effect); effect(); return () => { mockFocus = mockFocus.filter((item) => item !== effect); }; }, [effect]);
  },
  useLocalSearchParams: () => mockParams,
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => false) },
}));

// The real English words, so that a missing or misspelt key shows up here.
jest.mock('react-i18next', () => {
  const words: Record<string, unknown> = {
    endorsements: require('@/locales/en/endorsements.json'),
    members: require('@/locales/en/members.json'),
    common: require('@/locales/en/common.json'),
  };
  const find = (namespace: string, path: string) =>
    path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], words[namespace]);
  const useTranslation = (first: string | string[] = 'common') => {
    const own = Array.isArray(first) ? first[0] : first;
    const t = (key: string, options: Record<string, unknown> = {}) => {
      const [namespace, path] = key.includes(':') ? key.split(':') : [own, key];
      const found = (options.count !== undefined && find(namespace, `${path}_${options.count === 1 ? 'one' : 'other'}`)) || find(namespace, path);
      if (typeof found !== 'string') return key;
      return found.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => String(options[name] ?? ''));
    };
    return { t, i18n: { language: 'en' } };
  };
  return { useTranslation };
});

let mockOff: string[] = [];
const mockTenant = {
  tenant: { slug: 'hour-timebank' },
  hasFeature: (key: string) => !mockOff.includes(key),
  hasModule: (key: string) => !mockOff.includes(key),
};
jest.mock('@/lib/hooks/useTenant', () => ({ useTenant: () => mockTenant, usePrimaryColor: () => '#6366f1' }));
jest.mock('@/lib/context/TenantContext', () => ({
  ...jest.requireActual('@/lib/context/TenantContext'),
  useOptionalTenantCapabilities: () => {
    const switches = Object.fromEntries(['connections', 'members', 'profile'].map((key) => [key, !mockOff.includes(key)]));
    return { features: switches, modules: switches };
  },
}));
let mockUserId = 7;
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: mockUserId } }) }));
jest.mock('@/lib/hooks/useDebounce', () => ({ useDebounce: (value: unknown) => value }));
jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    bg: '#ffffff', surface: '#f8f9fa', text: '#000000', textSecondary: '#666666', textMuted: '#999999',
    border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', errorBg: '#ffeeee',
  }),
}));

type Question = { title: string; message: string; onConfirm: () => Promise<void> };
const mockConfirm = jest.fn();
jest.mock('@/components/ui/useConfirm', () => ({
  useConfirm: () => ({ confirm: (...args: unknown[]) => mockConfirm(...args), confirmDialog: null }),
}));

// The sheet itself is a native overlay; like the real one it keeps its contents while closed.
jest.mock('@/components/ui/BottomSheet', () => {
  const { Pressable, Text, View } = require('react-native');
  return function MockSheet({ visible, title, children, footer, onClose, dismissible }: Record<string, never> & { visible: boolean; title: string }) {
    if (!visible) return null;
    return <View testID="sheet" accessibilityHint={dismissible ? 'can be swiped away' : 'stays'}><Text>{title}</Text>{children}{footer}<Pressable testID="sheet-swipe" onPress={onClose} /></View>;
  };
});

jest.mock('@/lib/api/endorsements', () => ({
  ...jest.requireActual('@/lib/api/endorsements'),
  addSkill: jest.fn(), findSkills: jest.fn(), getMembersWithSkill: jest.fn(), getMySkills: jest.fn(),
  getSkillCategories: jest.fn(), getSkillCategory: jest.fn(), getUserEndorsements: jest.fn(), removeSkill: jest.fn(), updateSkill: jest.fn(),
}));
jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn().mockResolvedValue(undefined),
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  ImpactFeedbackStyle: { Light: 'light' },
  NotificationFeedbackType: { Success: 'success', Error: 'error' },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'View' }));
jest.mock('@/components/ui/Avatar', () => 'View');
jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  return { useAppToast: () => ({ show, hide: jest.fn(), isToastVisible: false }) };
});

import { router } from 'expo-router';
import { useAppToast } from '@/components/ui/AppToast';
import { ApiResponseError } from '@/lib/api/client';
import * as api from '@/lib/api/endorsements';
import EndorsementsPage from './endorsements';
import SkillsPage from './skills';

const mocked = jest.mocked(api);
// Not one of the failures that are tried again after a wait.
const refused = new ApiResponseError(403, 'Not now.');
const toast = useAppToast().show as jest.Mock;

const skill = (over: Partial<api.Skill> = {}): api.Skill => ({
  id: 1, name: 'Lifts', category: 'Transport', category_id: 5, level: 'expert', offering: true, requesting: false, endorsement_count: 0, ...over,
});
const lifts = skill();
const yoga = skill({ id: 2, name: 'Yoga', category: null, category_id: null, level: 'beginner', offering: false, requesting: true });

// The shape the server sends: no time zone, the most endorsed skill first.
const endorsement = (id: number, name: string, by: string, created_at: string, message: string | null = null): api.Endorsement => ({
  id, skill: { id, name, category: null }, endorsed_by: { id: id + 100, name: by, avatar: null }, message, created_at,
});
const endorsements = [
  endorsement(1, 'Lifts', 'Priya', '2026-12-06 10:00:00', 'Always early'),
  endorsement(2, 'lifts', 'Bern', '2026-12-09 10:00:00'),
  endorsement(3, 'Baking', 'Tom', '2026-12-08 10:00:00'),
];
const category = (id: number, name: string, skills_count: number, children: api.SkillCategory[] = []) =>
  ({ id, name, skills_count, children }) as api.SkillCategory;
const person = (id: number, first_name: string, over: Partial<api.SkillMember> = {}) =>
  ({ id, first_name, last_name: null, name: first_name, is_offering: true, is_requesting: false, ...over }) as api.SkillMember;

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = {}; mockOff = []; mockFocus = []; mockUserId = 7;
  mocked.getMySkills.mockResolvedValue({ data: [lifts, yoga] });
  mocked.getUserEndorsements.mockResolvedValue({ data: endorsements, meta: { total: 3, has_more: false, cursor: null } } as never);
  mocked.getSkillCategories.mockResolvedValue({ data: [category(5, 'Transport', 3), category(6, 'Home', 0, [category(8, 'Garden', 2)]), category(9, 'Empty', 0)] });
  mocked.findSkills.mockResolvedValue({ data: [], more: false });
});

const press = async (id: string) => { await act(async () => { fireEvent.press(screen.getByTestId(id)); }); };
const open = async (page = <SkillsPage />, id = 'my-skill-1') => {
  render(page);
  await waitFor(() => expect(screen.getByTestId(id)).toBeTruthy());
};
const order = (...texts: string[]) => {
  type Drawn = { children: (Drawn | string)[] | null } | string | null;
  const words = (node: Drawn | Drawn[]): string[] => {
    if (!node) return [];
    if (typeof node === 'string') return [node];
    return (Array.isArray(node) ? node : node.children ?? []).flatMap(words);
  };
  const all = words(screen.toJSON() as Drawn);
  const at = texts.map((text) => all.indexOf(text));
  expect(at.every((place) => place >= 0)).toBe(true);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
};

describe('my skills', () => {
  it('keeps what a member can do apart from what they want help with, each with its level', async () => {
    await open();
    order('I can help with', 'Lifts', 'Expert · Transport', 'I would like help with', 'Yoga');
    // A level says nothing about something the member wants help with.
    expect(screen.queryByText('Beginner')).toBeNull();
    expect(screen.getByLabelText('Change Lifts. Expert · Transport')).toBeTruthy();
    expect(screen.getByText('My skills (2)')).toBeTruthy();
    expect(screen.getByText('Endorsements (3)')).toBeTruthy();
  });

  it('opens the endorsements of one skill, however it was written, and all of them again', async () => {
    await open();
    expect(screen.getByLabelText('Lifts: Endorsed by 2 people')).toBeTruthy();
    expect(screen.queryByTestId('my-skill-endorsements-2')).toBeNull();
    await press('my-skill-endorsements-1');
    expect(screen.getByTestId('endorsement-1')).toBeTruthy();
    expect(screen.getByTestId('endorsement-2')).toBeTruthy();
    expect(screen.queryByTestId('endorsement-3')).toBeNull();
    await press('endorsed-skill-all');
    expect(screen.getByTestId('endorsement-3')).toBeTruthy();
  });

  it('leads to the profile the skills show on, unless the community has none', async () => {
    await open();
    await press('skills-see-profile');
    expect(router.push).toHaveBeenLastCalledWith('/(modals)/member-profile');
    screen.unmount();
    mockOff = ['profile'];
    await open();
    expect(screen.queryByTestId('skills-see-profile')).toBeNull();
  });

  it('claims no numbers while loading, and none after a failure', async () => {
    mocked.getMySkills.mockRejectedValue(refused);
    render(<SkillsPage />);
    expect(screen.getByTestId('skills-loading')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('my-skills-retry')).toBeTruthy());
    expect(screen.getByText('My skills')).toBeTruthy();
    expect(screen.queryByText('What can you help with?')).toBeNull();
    mocked.getMySkills.mockResolvedValue({ data: [] });
    await press('my-skills-retry');
    await waitFor(() => expect(screen.getByText('What can you help with?')).toBeTruthy());
  });

  it('keeps the list when a refresh fails, and reads it again on return to the page', async () => {
    await open();
    mocked.getMySkills.mockRejectedValueOnce(refused);
    await act(async () => { screen.UNSAFE_getByType(RefreshControl).props.onRefresh(); });
    expect(screen.getByTestId('my-skill-1')).toBeTruthy();
    expect(screen.getByText(/retry/i)).toBeTruthy();
    mocked.getMySkills.mockResolvedValue({ data: [lifts] });
    await act(async () => { mockFocus.forEach((effect) => effect()); });
    await waitFor(() => expect(screen.queryByTestId('my-skill-2')).toBeNull());
  });

  it('starts afresh for another member', async () => {
    await open();
    mocked.getMySkills.mockReturnValue(new Promise(() => undefined));
    mockUserId = 8;
    screen.rerender(<SkillsPage />);
    expect(screen.queryByTestId('my-skill-1')).toBeNull();
  });
});

describe('adding and changing a skill', () => {
  const type = async (text: string) => { await act(async () => { fireEvent.changeText(screen.getByTestId('skill-name'), text); }); };
  const choose = async (label: string) => { await act(async () => { fireEvent.press(within(screen.getByTestId('sheet')).getByText(label)); }); };

  it('sends everything the member said, once, and shows the answer at once', async () => {
    await open();
    await press('skills-add');
    await type('  Knitting ');
    await choose('I would like help with this');
    await choose('Advanced');
    await choose('Home › Garden');
    let finish!: (value: { data: api.Skill[] }) => void;
    mocked.addSkill.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const { onPress } = { onPress: () => fireEvent.press(screen.getByTestId('skill-save')) };
    await act(async () => { onPress(); onPress(); });
    expect(mocked.addSkill).toHaveBeenCalledTimes(1);
    expect(mocked.addSkill).toHaveBeenCalledWith('Knitting', { category_id: 8, level: 'advanced', offering: true, requesting: true });
    // A form that could be swiped away now would leave the answer to close the next one.
    expect(screen.getByTestId('sheet').props.accessibilityHint).toBe('stays');
    const withKnitting = { data: [lifts, yoga, skill({ id: 3, name: 'Knitting', requesting: true })] };
    mocked.getMySkills.mockResolvedValue(withKnitting);
    await act(async () => { finish(withKnitting); });
    expect(mocked.getSkillCategories).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('sheet')).toBeNull();
    expect(screen.getByText('You are also looking for help with this')).toBeTruthy();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Knitting added to your skills' }));
    // The next one starts from an empty form.
    await press('skills-add');
    expect(screen.getByTestId('skill-name').props.value).toBe('');
  });

  it('keeps the words after a refusal, and gives the server’s reason', async () => {
    await open();
    await press('skills-add');
    await type('Lifts');
    mocked.addSkill.mockRejectedValueOnce(new ApiResponseError(409, 'You already have this skill.'));
    await press('skill-save');
    expect(screen.getByTestId('skill-name').props.value).toBe('Lifts');
    expect(screen.getByText('You already have this skill.')).toBeTruthy();
    await press('sheet-swipe');
    await press('skills-add');
    expect(screen.getByTestId('skill-name').props.value).toBe('Lifts');
  });

  it('needs a name and at least one direction', async () => {
    await open();
    await press('skills-add');
    await press('skill-save');
    await type('Chess');
    await choose('I can help with this');
    expect(screen.getByText('Choose at least one.')).toBeTruthy();
    await press('skill-save');
    expect(mocked.addSkill).not.toHaveBeenCalled();
  });

  it('suggests what others call it, but not what the member lists already', async () => {
    await open();
    await press('skills-add');
    mocked.findSkills.mockResolvedValue({ data: [{ name: 'Yoga', category_id: null, members: 3 }, { name: 'Yoghurt making', category_id: 5, members: 1 }], more: false });
    await type('yog');
    await waitFor(() => expect(screen.getByText('Yoghurt making')).toBeTruthy());
    expect(within(screen.getByTestId('sheet')).queryByText('Yoga')).toBeNull();
    await choose('Yoghurt making');
    mocked.addSkill.mockResolvedValue({ data: [] });
    await press('skill-save');
    expect(mocked.addSkill).toHaveBeenCalledWith('Yoghurt making', expect.objectContaining({ category_id: 5 }));
  });

  it('changes a skill without offering to rename it', async () => {
    await open();
    await press('my-skill-1');
    expect(screen.queryByTestId('skill-name')).toBeNull();
    await choose('Transport');
    const changed = { data: [skill({ category: null, category_id: null }), yoga] };
    mocked.updateSkill.mockResolvedValue(changed);
    mocked.getMySkills.mockResolvedValue(changed);
    await press('skill-save');
    expect(mocked.updateSkill).toHaveBeenCalledWith(1, { category_id: null, level: 'expert', offering: true, requesting: false });
    expect(screen.getByLabelText('Change Lifts. Expert')).toBeTruthy();
  });

  it('starts from what the skill is now, not from what it was when it was last opened', async () => {
    await open();
    await press('my-skill-1');
    await press('sheet-swipe');
    mocked.getMySkills.mockResolvedValue({ data: [skill({ level: 'beginner' }), yoga] });
    await act(async () => { mockFocus.forEach((effect) => effect()); });
    await press('my-skill-1');
    mocked.updateSkill.mockResolvedValue({ data: [] });
    await press('skill-save');
    expect(mocked.updateSkill).toHaveBeenCalledWith(1, expect.objectContaining({ level: 'beginner' }));
  });

  it('keeps a removed skill away when an older list arrives late', async () => {
    await open();
    await press('my-skill-1');
    await press('skill-remove');
    const { onConfirm } = mockConfirm.mock.calls[0][0] as Question;
    // Read before the removal, answered after it.
    let late!: (value: { data: api.Skill[] }) => void;
    mocked.getMySkills.mockReturnValueOnce(new Promise((resolve) => { late = resolve; }));
    await act(async () => { mockFocus.forEach((effect) => effect()); });
    mocked.removeSkill.mockResolvedValueOnce(undefined as never);
    mocked.getMySkills.mockResolvedValue({ data: [yoga] });
    await act(async () => { await onConfirm(); });
    await act(async () => { late({ data: [lifts, yoga] }); });
    expect(screen.queryByTestId('my-skill-1')).toBeNull();
    expect(screen.getByText('My skills (1)')).toBeTruthy();
  });

  it('asks before removing, by name, and says what happens to its endorsements', async () => {
    await open();
    await press('my-skill-2');
    await press('skill-remove');
    expect(screen.queryByTestId('sheet')).toBeNull();
    // It was only wanted, so it was never on the profile.
    expect(mockConfirm.mock.calls[0][0]).toMatchObject({ title: 'Remove Yoga?', message: undefined });
    await press('my-skill-1');
    await press('skill-remove');
    const question = mockConfirm.mock.calls[1][0] as Question;
    expect(question.message).toContain('endorsements');
    expect(mocked.removeSkill).not.toHaveBeenCalled();

    mocked.removeSkill.mockRejectedValueOnce(new Error('offline'));
    await act(async () => { await question.onConfirm(); });
    expect(screen.getByTestId('my-skill-1')).toBeTruthy();
    mocked.removeSkill.mockResolvedValueOnce(undefined as never);
    mocked.getMySkills.mockResolvedValue({ data: [yoga] });
    await act(async () => { await question.onConfirm(); });
    expect(screen.queryByTestId('my-skill-1')).toBeNull();
    expect(screen.getByTestId('my-skill-2')).toBeTruthy();
  });
});

describe('endorsements', () => {
  it('opens first from a link about endorsements, newest first, each a way to the member', async () => {
    await open(<EndorsementsPage />, 'endorsement-1');
    order('Bern', 'Tom', 'Priya', 'Always early');
    expect(screen.getByText('Lifts · 6 Dec 2026')).toBeTruthy();
    await press('endorsement-1');
    expect(router.push).toHaveBeenCalledWith(expect.objectContaining({ params: expect.objectContaining({ id: '101' }) }));
  });

  it('says how endorsements come about when there are none', async () => {
    mockParams = { tab: 'endorsements' };
    mocked.getUserEndorsements.mockResolvedValue({ data: [], meta: { total: 0, has_more: false, cursor: null } } as never);
    render(<SkillsPage />);
    await waitFor(() => expect(screen.getByText('No endorsements yet')).toBeTruthy());
    await press('skills-see-profile');
    expect(router.push).toHaveBeenLastCalledWith('/(modals)/member-profile');
  });
});

describe('finding a skill', () => {
  beforeEach(() => { mockParams = { tab: 'find' }; });

  it('counts a category with what is under it, and leaves out one with nothing', async () => {
    await open(<SkillsPage />, 'skill-category-6');
    expect(screen.getByText('2 skills')).toBeTruthy();
    expect(screen.queryByText('Empty')).toBeNull();
    await press('skill-category-6');
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/skills', params: { category: '6' } });
  });

  it('searches from two letters and opens the members of a result', async () => {
    await open(<SkillsPage />, 'skill-category-6');
    const search = async (text: string) => { await act(async () => { fireEvent.changeText(screen.getByTestId('skills-search'), text); }); };
    await search('g');
    expect(mocked.findSkills).not.toHaveBeenCalled();
    mocked.findSkills.mockResolvedValue({ data: [{ name: 'Gardening', category_id: 8, members: 1 }], more: false });
    await search('ga');
    await waitFor(() => expect(screen.getByLabelText('Gardening. 1 member')).toBeTruthy());
    expect(screen.getByText('1 skill')).toBeTruthy();
    await press('found-skill-Gardening');
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/skills', params: { skill: 'Gardening' } });
    mocked.findSkills.mockResolvedValue({ data: [], more: false });
    await search('xx');
    await waitFor(() => expect(screen.getByText('Nobody lists “xx” yet')).toBeTruthy());
    // The number of rows is not the number of skills when the server stopped there.
    mocked.findSkills.mockResolvedValue({ data: [{ name: 'Cooking', category_id: 8, members: 1 }], more: true });
    await search('co');
    await waitFor(() => expect(screen.getByText(/most common matches/)).toBeTruthy());
    expect(screen.queryByText('1 skill')).toBeNull();
  });

  it('offers the members list only where the community has one', async () => {
    await open(<SkillsPage />, 'skills-browse-members');
    screen.unmount();
    mockOff = ['connections', 'members'];
    await open(<SkillsPage />, 'skill-category-6');
    expect(screen.queryByTestId('skills-browse-members')).toBeNull();
  });

  it('shows a category with its subcategories, even if those cannot be read', async () => {
    mockParams = { category: '6' };
    mocked.getSkillCategory.mockResolvedValue({ data: { id: 6, name: 'Home', skills: [{ skill_name: 'Cooking', user_count: 2 }] } } as never);
    await open(<SkillsPage />, 'category-skill-Cooking');
    order('Home', 'Subcategories', 'Garden', 'Skills', 'Cooking', '2 members');
    await press('category-skill-Cooking');
    expect(router.push).toHaveBeenLastCalledWith({ pathname: '/(modals)/skills', params: { skill: 'Cooking' } });
    screen.unmount();
    mocked.getSkillCategories.mockRejectedValue(new Error('offline'));
    await open(<SkillsPage />, 'category-skill-Cooking');
  });
});

describe('the members with a skill', () => {
  beforeEach(() => { mockParams = { skill: 'Lifts' }; });

  it('puts those who can help before those who want help', async () => {
    mocked.getMembersWithSkill.mockResolvedValue({ data: [
      person(7, 'Ros', { is_offering: false, is_requesting: true }),
      person(21, 'Des', { proficiency_level: 'expert', is_requesting: true }),
      person(22, 'Ada', { name: 'Ada', profile_type: 'organisation', organization_name: 'Mill Lane Hub', proficiency_level: 'guru' }),
    ] });
    await open(<SkillsPage />, 'skill-member-21');
    expect(mocked.getMembersWithSkill).toHaveBeenCalledWith('Lifts');
    order('Can help', 'Des', 'Expert · Also looking for help', 'Mill Lane Hub', 'Would like help', 'Ros', 'You');
    // The person who looks after an organisation's account is not named, nor is an unknown level.
    expect(screen.queryByText('Ada')).toBeNull();
    expect(screen.queryByText(/guru/)).toBeNull();
    expect(screen.queryByText(/Showing the first/)).toBeNull();
  });

  it('says when the list is only the first of more', async () => {
    mocked.getMembersWithSkill.mockResolvedValue({ data: Array.from({ length: api.SKILL_MEMBERS_MAX }, (_, i) => person(i + 20, `P${i}`)) });
    await open(<SkillsPage />, 'skill-member-20');
    expect(screen.getByTestId('skill-members').props.data.length).toBe(api.SKILL_MEMBERS_MAX + 1);
    expect(screen.getByText('Showing the first 50 members.')).toBeTruthy();
  });

  it('says so when there is nobody to show', async () => {
    mocked.getMembersWithSkill.mockResolvedValue({ data: [] });
    render(<SkillsPage />);
    await waitFor(() => expect(screen.getByText('No members to show')).toBeTruthy());
  });
});
