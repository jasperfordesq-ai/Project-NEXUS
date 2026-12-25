// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { BackHandler, Platform } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import ThreadHeader from '@/components/messages/ThreadHeader';

const mockRouter = { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() };
let mockFocus: (() => (() => void) | undefined) | null = null;
jest.mock('expo-router', () => ({
  get router() { return mockRouter; },
  useFocusEffect: (callback: () => (() => void) | undefined) => { mockFocus = callback; },
}));

const header = (props = {}) => render(
  <ThreadHeader name="Alice" avatarUrl={null} isOnline={false} isTyping={false} onOpenProfile={jest.fn()} {...props} />,
);

beforeEach(() => jest.clearAllMocks());

it('goes back, or to the inbox when an alert opened the conversation with nothing behind it', () => {
  const screen = header();
  mockRouter.canGoBack.mockReturnValue(true);
  fireEvent.press(screen.getByLabelText('Back'));
  expect(mockRouter.back).toHaveBeenCalledTimes(1);

  mockRouter.canGoBack.mockReturnValue(false);
  fireEvent.press(screen.getByLabelText('Back'));
  expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)/messages');
});

it('answers Android\'s own Back only while focused', () => {
  const original = Platform.OS;
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  const remove = jest.fn();
  const listen = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove } as never);
  header();
  expect(listen).not.toHaveBeenCalled();
  const blur = mockFocus?.();
  expect(listen).toHaveBeenCalledWith('hardwareBackPress', expect.any(Function));
  blur?.();
  expect(remove).toHaveBeenCalled();
  listen.mockRestore();
  Object.defineProperty(Platform, 'OS', { configurable: true, value: original });
});

it('shows typing before Online, and nothing when neither applies', () => {
  expect(header({ isOnline: true, isTyping: true }).getByTestId('thread-header-status').props.children).toBe('Alice is typing…');
  expect(header().queryByTestId('thread-header-status')).toBeNull();
});

it('is plain text, not a button, until the server has named the member', () => {
  expect(header({ onOpenProfile: undefined }).queryByLabelText(/profile/)).toBeNull();
});
