// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

import SettingsTranslationScreen from './settings-translation';
import { getUserPreferences, saveUserPreferences } from '@/lib/api/settings';

jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

jest.mock('expo-router', () => ({
  useNavigation: () => ({ addListener: jest.fn(() => jest.fn()), dispatch: jest.fn(), setOptions: jest.fn() }),
  useFocusEffect: jest.fn(),
  router: { back: jest.fn(), canGoBack: jest.fn(() => false), replace: jest.fn(), push: jest.fn() },
}));

const mockSettingsTranslationT = (key: string) => {
  const map: Record<string, string> = {
    'translation.title': 'Translation preferences',
    'translation.autoTranslate': 'Auto-translate posts and listings',
    'translation.autoTranslateHint': 'Translated content is shown automatically.',
    'translation.targetLocale': 'Translate into',
    'translation.loadError': 'Could not load translation preferences.',
    'translation.saveError': 'Could not save translation preferences.',
    'translation.locales.en': 'English',
    'translation.locales.ga': 'Irish',
    'translation.locales.de': 'German',
    'translation.locales.fr': 'French',
    'translation.locales.it': 'Italian',
    'translation.locales.pt': 'Portuguese',
    'translation.locales.es': 'Spanish',
    'common:buttons.back': 'Back',
    // Read by <SourceRepositoryLink /> from the 'common' namespace.
    attribution: 'AGPL attribution',
    'sourceRepo.builtOn': 'Built on Project NEXUS by Jasper Ford',
    'sourceRepo.accessibilityLabel': 'Opens the source code repository on GitHub.',
    'common:errors.generic': 'Error',
  };
  return map[key] ?? key;
};

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: mockSettingsTranslationT,
    i18n: { language: 'en', resolvedLanguage: 'en' },
  }),
}));

jest.mock('@expo/vector-icons', () => ({
  Ionicons: 'View',
}));

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({
    text: '#111827',
    textSecondary: '#4b5563',
    textMuted: '#6b7280',
  }),
}));

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#6366f1',
}));
jest.mock('@/lib/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 1 } }) }));

jest.mock('@/lib/api/settings', () => ({
  getUserPreferences: jest.fn(),
  saveUserPreferences: jest.fn(),
}));

jest.mock('@/lib/i18n', () => ({
  SUPPORTED_LANGUAGES: ['en', 'ga', 'de', 'fr', 'it', 'pt', 'es'],
}));

jest.mock('@/components/ui/AppToast', () => {
  const show = jest.fn();
  const hide = jest.fn();
  return { useAppToast: () => ({ show, hide, isToastVisible: false }) };
});

const mockGetUserPreferences = getUserPreferences as jest.MockedFunction<typeof getUserPreferences>;
const mockSaveUserPreferences = saveUserPreferences as jest.MockedFunction<typeof saveUserPreferences>;

beforeEach(() => {
  jest.clearAllMocks();
  mockSaveUserPreferences.mockReset().mockResolvedValue({});
});

const on = (target: string) => ({ translation: { auto_translate_ugc: true, auto_translate_target_locale: target } });

describe('SettingsTranslationScreen', () => {
  it('does not replace a newer recovered preference with an older retry response', async () => {
    mockGetUserPreferences.mockRejectedValueOnce(new Error('Unavailable'));
    const screen = render(<SettingsTranslationScreen />);
    await screen.findByTestId('translation-settings-error');
    let resolveOlder!: (value: Awaited<ReturnType<typeof getUserPreferences>>) => void;
    mockGetUserPreferences.mockImplementationOnce(() => new Promise(resolve => { resolveOlder = resolve; }))
      .mockResolvedValueOnce(on('ga'));
    const retry = screen.getByText('common:buttons.retry');
    act(() => { fireEvent.press(retry); fireEvent.press(retry); });
    await screen.findByText('Irish');
    await act(async () => resolveOlder({ translation: { auto_translate_ugc: false, auto_translate_target_locale: 'en' } }));
    expect(screen.getByTestId('translation-target-ga').props.accessibilityState).toMatchObject({ selected: true });
  });

  it('draws no choices after a failed load, so none can be saved over the real ones', async () => {
    mockGetUserPreferences.mockRejectedValueOnce(new Error('Unavailable'));
    const screen = render(<SettingsTranslationScreen />);
    await screen.findByTestId('translation-settings-error');
    expect(screen.queryByLabelText('Auto-translate posts and listings')).toBeNull();
    mockGetUserPreferences.mockResolvedValueOnce(on('ga'));
    fireEvent.press(screen.getByText('common:buttons.retry'));
    await screen.findByText('Irish');
    expect(screen.queryByTestId('translation-settings-error')).toBeNull();
    expect(mockSaveUserPreferences).not.toHaveBeenCalled();
  });

  it('saves a language as it is tapped, and only that', async () => {
    mockGetUserPreferences.mockResolvedValue(on('en'));
    const screen = render(<SettingsTranslationScreen />);
    fireEvent.press(await screen.findByText('Irish'));
    await waitFor(() => expect(mockSaveUserPreferences).toHaveBeenCalledWith({ translation: { auto_translate_target_locale: 'ga' } }));
  });

  it('asks for a language only while translation is on', async () => {
    mockGetUserPreferences.mockResolvedValue({ translation: { auto_translate_ugc: false, auto_translate_target_locale: 'ga' } });
    const screen = render(<SettingsTranslationScreen />);
    const toggle = await screen.findByLabelText('Auto-translate posts and listings');
    expect(screen.queryByText('Irish')).toBeNull();
    fireEvent(toggle, 'valueChange', true);
    await waitFor(() => expect(mockSaveUserPreferences).toHaveBeenCalledWith(on('ga')));
    expect(screen.getByText('Irish')).toBeTruthy();
  });

  it('goes back to the saved choice when a save fails', async () => {
    mockGetUserPreferences.mockResolvedValue(on('en'));
    mockSaveUserPreferences.mockRejectedValueOnce(new Error('Unavailable'));
    const screen = render(<SettingsTranslationScreen />);
    fireEvent.press(await screen.findByText('Irish'));
    await waitFor(() => expect(screen.getByTestId('translation-target-en').props.accessibilityState).toMatchObject({ selected: true, disabled: false }));
  });

  it('starts only one save for rapid taps', async () => {
    let release!: () => void;
    mockGetUserPreferences.mockResolvedValue(on('en'));
    mockSaveUserPreferences.mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve({}); }));
    const screen = render(<SettingsTranslationScreen />);
    const irish = await screen.findByText('Irish');
    act(() => { fireEvent.press(irish); fireEvent.press(screen.getByText('German')); });
    expect(mockSaveUserPreferences).toHaveBeenCalledTimes(1);
    await act(async () => release());
    expect(mockSaveUserPreferences).toHaveBeenCalledTimes(1);
  });
});
