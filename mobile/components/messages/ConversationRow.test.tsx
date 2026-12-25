// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import { Dimensions } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';

import type { Conversation } from '@/lib/api/messages';
import common from '@/locales/en/common.json';
import messages from '@/locales/en/messages.json';

import ConversationRow from './ConversationRow';

jest.mock('@sentry/react-native', () => ({ captureException: jest.fn(), captureMessage: jest.fn() }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006FEE' }));
jest.mock('@/lib/hooks/useTheme', () => {
  const colours = { text: '#000000', textSecondary: '#555555', textMuted: '#999999', borderSubtle: '#eeeeee', info: '#0000ff' };
  return { useTheme: () => colours };
});
jest.mock('@/lib/api/messages', () => ({
  displayName: (user: { name?: string | null } | null, fallback: string) => user?.name ?? fallback,
}));
jest.mock('@/lib/utils/formatRelativeTime', () => ({
  formatRelativeTime: (_iso: string, short?: boolean) => (short ? '2h' : '2h ago'),
}));
jest.mock('@/components/ui/Avatar', () => () => null);
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  return { Swipeable: ({ children }: { children: React.ReactNode }) => <View>{children}</View> };
});

beforeAll(async () => {
  await i18next.use(initReactI18next).init({
    lng: 'en',
    resources: { en: { messages, common } },
    defaultNS: 'messages',
    interpolation: { escapeValue: false },
    compatibilityJSON: 'v4',
  });
});

const handlers = { onOpen: jest.fn(), onOptions: jest.fn(), onMove: jest.fn() };
beforeEach(() => jest.clearAllMocks());

type Last = NonNullable<Conversation['last_message']>;

function show(last: Partial<Last> | null, extra: Partial<Conversation> = {}, archived = false) {
  const conversation: Conversation = {
    id: 7,
    other_user: { id: 2, name: 'Bob', avatar_url: null },
    last_message: last && { id: 40, body: '', sender_id: 2, created_at: '2026-03-20T14:30:00Z', is_read: false, ...last },
    unread_count: 0,
    ...extra,
  };
  const screen = render(
    <I18nextProvider i18n={i18next}><ConversationRow conversation={conversation} archived={archived} {...handlers} /></I18nextProvider>,
  );
  const row = screen.getByTestId('conversation-7');
  return { ...screen, conversation, row, label: row.props.accessibilityLabel as string };
}

describe('ConversationRow', () => {
  it.each([
    ['a voice note', { type: 'voice' as const }, {}, 'Voice message'],
    ['three photos', { type: 'photo' as const, attachment_count: 3 }, {}, '3 photos'],
    ['a file', { type: 'file' as const, attachment_count: 1 }, {}, 'File'],
    ['a deleted message', { type: 'deleted' as const, body: '[Message deleted]' }, {}, 'Message deleted'],
    ['a voice note from an older server', {}, { is_voice: true }, 'Voice message'],
    ['a photo from an older server', {}, {}, 'Photo or file'],
  ])('🔴 says what %s is, not "No messages yet"', (_what, last, extra, wording) => {
    const { getByText, queryByText, label } = show(last, extra);
    expect(getByText(wording)).toBeTruthy();
    expect(queryByText(/No messages yet/)).toBeNull();
    expect(label).toBe(`Bob. Last message: ${wording}. Sent 2h ago`);
  });

  it('says there are no messages only when there are none', () => {
    expect(show(null).label).toBe('Bob. No messages yet. Say hello!');
  });

  it('🔴 tells a screen reader who, how many are unread, whose words, when, and that it was read', () => {
    expect(show({ body: 'See you there' }, { unread_count: 3, other_user: { id: 2, name: 'Bob', avatar_url: null, is_online: true } }).label)
      .toBe('Bob. 3 unread messages. Last message: See you there. Sent 2h ago. Online now');
    expect(show({ body: 'On my way', sender_id: 1, is_read: true }).label)
      .toBe('Bob. Last message: You: On my way. Sent 2h ago. Read');
  });

  it('ticks a voice note of our own, but not a deleted message', () => {
    expect(show({ type: 'voice', sender_id: 1 }).getByTestId('inbox-receipt-sent')).toBeTruthy();
    const deleted = show({ type: 'deleted', sender_id: 1, is_read: true });
    expect(deleted.queryByTestId('inbox-receipt-read')).toBeNull();
    expect(deleted.queryByText(/You:/)).toBeNull();
  });

  it('shows unread as a number and heavier words, not colour alone', () => {
    const unread = show({ body: 'Hello' }, { unread_count: 120 });
    expect(unread.getByText('99+')).toBeTruthy();
    expect(unread.getByText('Bob').props.className).toContain('font-bold');
    const read = show({ body: 'Hello' });
    expect(read.queryByTestId('conversation-unread')).toBeNull();
    expect(read.getByText('Bob').props.className).not.toContain('font-bold');
  });

  it('🔴 never writes in the faint grey, which is too pale on a card in light mode', () => {
    const { getByText } = show({ body: 'Hello' });
    expect(getByText('Hello').props.style).toEqual({ color: '#555555' });
    expect(getByText('2h').props.style).toEqual({ color: '#555555' });
  });

  it('opens on a tap and offers its options on a press and hold', () => {
    const { row, conversation } = show({ body: 'Hello' });
    fireEvent.press(row);
    expect(handlers.onOpen).toHaveBeenCalledWith(conversation);
    fireEvent(row, 'longPress');
    expect(handlers.onOptions).toHaveBeenCalledWith(conversation);
    expect(row.props.accessibilityHint).toBe('Press and hold for more options');
  });

  it.each([[false, 'Archive conversation'], [true, 'Restore']])('🔴 a screen reader can move it without a swipe (archived: %s)', (archived, label) => {
    const { row, conversation } = show({ body: 'Hello' }, {}, archived);
    expect(row.props.accessibilityActions).toEqual([{ name: 'move', label }]);
    fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'move' } });
    expect(handlers.onMove).toHaveBeenCalledWith(conversation);
  });

  it('puts Restore in plain sight on an archived row, and opens the row as well', () => {
    const { getByLabelText, row } = show({ body: 'Hello' }, {}, true);
    fireEvent.press(getByLabelText('Restore conversation with Bob'));
    expect(handlers.onMove).toHaveBeenCalledTimes(1);
    expect(handlers.onOpen).not.toHaveBeenCalled();
    fireEvent.press(row);
    expect(handlers.onOpen).toHaveBeenCalledTimes(1);
  });

  it.each([[1, true], [2, false]])('at %s times the text size, the time is beside the name: %s', (fontScale, isBeside) => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
    const { getByTestId } = show({ body: 'Hello' }, {}, true);
    const nameLine = within(getByTestId('conversation-name-line'));
    expect(nameLine.getByText('Bob')).toBeTruthy();
    expect(nameLine.queryByTestId('conversation-time') !== null).toBe(isBeside);
    expect(getByTestId('conversation-time')).toBeTruthy();
    dimensions.mockRestore();
  });
});
