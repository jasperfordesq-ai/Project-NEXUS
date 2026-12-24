// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The two closing times of a community challenge, on the phone (24 Dec 2026).
 *
 * They were read and written on the phone's own clock, so the same challenge showed a
 * different time to an organiser abroad, and a day alone closed at the start of that day.
 * They are now the community's own clock everywhere: the server reads what was typed that
 * way and sends it back with the offset, so the phone never has to work out a time.
 */

import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

const mockCreate = jest.fn();
const mockGet = jest.fn();
const mockUpdate = jest.fn();
const mockShow = jest.fn();
let mockSearchParams: Record<string, string> = {};

jest.mock('@/lib/api/ideation', () => ({
  createIdeationChallenge: (...args: unknown[]) => mockCreate(...args),
  getIdeationChallenge: (...args: unknown[]) => mockGet(...args),
  updateIdeationChallenge: (...args: unknown[]) => mockUpdate(...args),
}));
jest.mock('expo-router', () => ({
  useFocusEffect: jest.fn(),
  useLocalSearchParams: () => mockSearchParams,
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn() },
  useNavigation: () => ({ addListener: () => () => undefined, dispatch: jest.fn() }),
}));
// The app's own English wording.
jest.mock('react-i18next', () => {
  const mockWords: Record<string, unknown> = {
    ideation: require('../../locales/en/ideation.json'),
    common: require('../../locales/en/common.json'),
  };
  const t = (key: string, values: Record<string, string> = {}) => {
    const [namespace, path] = key.split(':');
    const text = path.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], mockWords[namespace]);
    return String(text ?? key).replace(/{{(\w+)}}/g, (_match, name: string) => values[name] ?? '');
  };
  return { useTranslation: () => ({ t }) };
});
jest.mock('@/lib/hooks/useTenant', () => ({
  usePrimaryColor: () => '#6366f1',
  useTenant: () => ({ hasFeature: () => true, tenant: { settings: { timezone: 'Asia/Tokyo' } } }),
}));
jest.mock('@/lib/hooks/useTheme', () => ({ useTheme: () => ({ bg: '#fff', text: '#111', textSecondary: '#444' }) }));
jest.mock('@/lib/haptics', () => ({
  notificationAsync: jest.fn().mockResolvedValue(undefined),
  NotificationFeedbackType: { Success: 'success' },
}));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: (...args: unknown[]) => mockShow(...args) }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: jest.fn(), confirmDialog: null }) }));
jest.mock('@/components/ui/AppTopBar', () => 'View');
jest.mock('@/components/ui/AccentIcon', () => 'View');
jest.mock('@/components/ui/LoadingSpinner', () => 'View');
jest.mock('@/components/ModalErrorBoundary', () => ({ children }: { children: React.ReactNode }) => children);
jest.mock('@/components/ui/Input', () => {
  const { Text, TextInput, View } = require('react-native');
  return function MockInput({ label, helper, value, onChangeText }: { label: string; helper?: string; value: string; onChangeText: (value: string) => void }) {
    return <View><TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText} /><Text>{helper}</Text></View>;
  };
});
jest.mock('@/components/ui/FormActionFooter', () => {
  const { Pressable, Text } = require('react-native');
  return function MockFooter({ submitLabel, onSubmit }: { submitLabel: string; onSubmit: () => void }) {
    return <Pressable testID="save" onPress={onSubmit}><Text>{submitLabel}</Text></Pressable>;
  };
});
jest.mock('heroui-native', () => {
  const { Pressable, Text, View } = require('react-native');
  const Button = Object.assign(Pressable, { Label: Text });
  return { Button, Card: Object.assign(View, { Body: View }), Chip: Object.assign(View, { Label: Text }), Text };
});

import NewChallengeRoute from './new-challenge';

const LANGUAGES = ['en', 'de', 'es', 'fr', 'ga', 'it', 'pt'];
const HELPER = 'Your community’s time (Asia/Tokyo). Leave out the time to close at the end of that day.';

describe('the closing times of a challenge', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchParams = {};
    mockCreate.mockResolvedValue({ id: 14 });
    mockUpdate.mockResolvedValue({ id: 14 });
  });

  function newChallenge(deadline: string) {
    const screen = render(<NewChallengeRoute />);
    fireEvent.changeText(screen.getByLabelText('Challenge title'), 'Greener streets');
    fireEvent.changeText(screen.getByLabelText('Description'), 'More trees.');
    fireEvent.changeText(screen.getByLabelText('Submission deadline'), deadline);
    fireEvent.press(screen.getByTestId('save'));
    return screen;
  }

  async function existingChallenge(deadlines: { submission_deadline: string | null; voting_deadline: string | null }) {
    mockSearchParams = { id: '14', mode: 'edit' };
    mockGet.mockResolvedValue({ id: 14, title: 'Greener streets', description: 'More trees.', ...deadlines });
    const screen = render(<NewChallengeRoute />);
    await waitFor(() => expect(screen.getByLabelText('Challenge title').props.value).toBe('Greener streets'));
    return screen;
  }

  it.each([
    ['a day and a time', '2027-07-15 20:00', '2027-07-15T20:00'],
    ['a day alone', ' 2027-07-15 ', '2027-07-15'],
  ])('sends %s as it was typed', async (_what, typed, sent) => {
    newChallenge(typed);
    await waitFor(() => expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ submission_deadline: sent, voting_deadline: null })));
  });

  it('shows the community’s clock, whatever zone the phone is in, and saving again does not move it', async () => {
    const screen = await existingChallenge({ submission_deadline: '2027-07-15T20:00:00+09:00', voting_deadline: '2027-07-31T23:59:59+09:00' });
    expect(screen.getByLabelText('Submission deadline').props.value).toBe('2027-07-15 20:00');
    expect(screen.getByLabelText('Voting deadline').props.value).toBe('2027-07-31 23:59');

    fireEvent.press(screen.getByTestId('save'));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith(14, expect.objectContaining({
      submission_deadline: '2027-07-15T20:00', voting_deadline: '2027-07-31T23:59',
    })));
  });

  it('takes a closing time away when it is emptied', async () => {
    const screen = await existingChallenge({ submission_deadline: '2027-07-15T20:00:00+09:00', voting_deadline: null });
    fireEvent.changeText(screen.getByLabelText('Submission deadline'), '');
    fireEvent.press(screen.getByTestId('save'));
    await waitFor(() => expect(mockUpdate).toHaveBeenCalledWith(14, expect.objectContaining({ submission_deadline: null, voting_deadline: null })));
  });

  it.each(['2027-02-31 20:00', '2027-02-31', '2027-07-15 25:00', '15/07/2027', '20:00'])('refuses %s and says what works', (typed) => {
    newChallenge(typed);
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({
      description: 'Use a date such as 2026-06-30, or a date and time such as 2026-06-30 17:00.',
    }));
  });

  it('says whose clock it is on', () => {
    expect(render(<NewChallengeRoute />).getAllByText(HELPER)).toHaveLength(2);
  });

  it('explains itself, with an example the form accepts, in every language', () => {
    const words = LANGUAGES.map((language) => (require(`../../locales/${language}/ideation.json`) as { create: Record<string, string> }).create);
    for (const create of words) {
      expect(create.deadlinePlaceholder).toBe('2026-06-30 17:00');
      expect(create.validationDates).toContain('2026-06-30 17:00');
      expect(create.deadlineHelper).toContain('({{timezone}})');
    }
    expect(new Set(words.map((create) => create.deadlineHelper)).size).toBe(LANGUAGES.length);
  });
});
