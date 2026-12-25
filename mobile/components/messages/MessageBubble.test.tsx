// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';

import MessageBubble, { type MessageBubbleProps } from '@/components/messages/MessageBubble';
import type { Message } from '@/lib/api/messages';
import { contrastRatio } from '@/lib/utils/color';

let mockPrimary = '#6366f1';
const mockTheme = {
  bg: '#ffffff', surface: '#f8f9fa', text: '#111111', textSecondary: '#555555', textMuted: '#999999',
  border: '#dddddd', borderSubtle: '#eeeeee', error: '#e53e3e', warning: '#b7791f',
};
const mockMedia = jest.fn();
const mockPlay = jest.fn();
let mockReport: ((playback: string) => void) | undefined;

jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => mockPrimary }));
jest.mock('@/lib/hooks/useTheme', () => ({ useTheme: () => mockTheme }));
jest.mock('@/components/ContentTranslation', () => () => null);
jest.mock('@/components/ui/Avatar', () => () => null);
jest.mock('@/lib/api/client', () => ({ authenticatedMediaRequest: (...args: unknown[]) => mockMedia(...args) }));
jest.mock('@/components/VoiceMessageBubble', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  return ({ controlRef, onPlaybackChange }: { controlRef?: React.Ref<() => void>; onPlaybackChange?: (playback: string) => void }) => {
    React.useImperativeHandle(controlRef, () => mockPlay, []);
    mockReport = onPlaybackChange;
    return null;
  };
});

const base: Message = {
  id: 4, body: 'Hello', sender: { id: 5, name: 'Alice', avatar_url: null }, created_at: '2026-03-10T10:00:00Z',
  is_own: false, is_voice: false, audio_url: null, reactions: {}, is_read: true,
};

function show(item: Partial<Message>, props: Partial<MessageBubbleProps> = {}) {
  const handlers = {
    onToggleQuickReactions: jest.fn(), onReact: jest.fn(), onOptions: jest.fn(),
    onOpenPhoto: jest.fn(), onOpenFile: jest.fn(), onOpenLink: jest.fn(),
  } satisfies Partial<MessageBubbleProps>;
  const screen = render(<MessageBubble item={{ ...base, ...item }} groupPosition="single" showQuickReactions={false} {...handlers} {...props} />);
  const bubble = () => screen.getByTestId('message-bubble-4');
  const act_ = (actionName: string) => fireEvent(bubble(), 'accessibilityAction', { nativeEvent: { actionName } });
  return { ...screen, ...handlers, bubble, runAction: act_ };
}

beforeEach(() => {
  mockPrimary = '#6366f1';
  mockMedia.mockReset().mockResolvedValue({ uri: 'https://api.test/photo', headers: {} });
  mockPlay.mockClear();
});

describe('what a screen reader is told', () => {
  it('says who, what, when, edited and read, in one label', () => {
    const { bubble } = show({ is_own: true, is_edited: true });
    expect(bubble().props.accessibilityLabel).toMatch(/^You, Hello, Sent at .+, Edited, Read$/);
    expect(bubble().props.accessibilityHint).toBe('Press and hold for message options');
  });

  it('says a voice message and its length, a photo and its description, and a deletion', async () => {
    expect(show({ is_voice: true, body: '', audio_url: '/v', audio_duration: 65 }).bubble().props.accessibilityLabel)
      .toMatch(/^Alice, Voice message, 1:05, /);
    const photo = show({ body: '', attachments: [{ id: 1, name: 'IMG_9.jpg', url: '/p', type: 'image', alt_text: 'My garden' }] });
    await act(async () => {});
    expect(photo.bubble().props.accessibilityLabel).toMatch(/^Alice, Photo: My garden, /);
    expect(photo.bubble().props.accessibilityLabel).not.toContain('IMG_9');
    expect(show({ is_deleted: true, body: '' }).bubble().props.accessibilityLabel).toMatch(/^Alice, This message was deleted\., /);
  });

  it.each([[411, 200], [320, 149]])('on a phone %s wide gives a voice message %s of its own, so its bars stay inside', (width, expected) => {
    const dimensions = jest.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 800, scale: 2, fontScale: 1 });
    const screen = show({ is_voice: true, body: '', audio_url: '/v', audio_duration: 5 });
    expect(StyleSheet.flatten(screen.getByTestId('voice-box-4').props.style).width).toBe(expected);
    dimensions.mockRestore();
  });

  it('offers options, the recording, the photos and the links as actions', async () => {
    const voice = show({ is_voice: true, body: '', audio_url: '/v', audio_duration: 5 });
    voice.runAction('voice');
    expect(mockPlay).toHaveBeenCalledTimes(1);
    voice.runAction('options');
    expect(voice.onOptions).toHaveBeenCalledTimes(1);

    const attachment = { id: 1, name: 'a.jpg', url: '/p', type: 'image' };
    const rich = show({ body: 'See https://example.org/x', attachments: [attachment] });
    await act(async () => {});
    rich.runAction('photo-0');
    expect(rich.onOpenPhoto).toHaveBeenCalledWith(attachment);
    rich.runAction('link-0');
    expect(rich.onOpenLink).toHaveBeenCalledWith('https://example.org/x');
  });

  it('offers Pause while a voice message plays, says when it failed, and offers neither during a recording', () => {
    const voice = { is_voice: true, body: '', audio_url: '/v', audio_duration: 65 };
    const { bubble } = show(voice);
    const label = () => bubble().props.accessibilityActions.find((action: { name: string }) => action.name === 'voice')?.label;
    expect(label()).toBe('Play voice message, 1:05');
    act(() => mockReport?.('playing'));
    expect(label()).toBe('Pause voice message, 1:05');
    act(() => mockReport?.('failed'));
    expect(label()).toBe('Play voice message, 1:05');
    expect(bubble().props.accessibilityLabel).toMatch(/, Could not be played\. Try again\.$/);

    const recording = show(voice, { isRecording: true });
    expect(recording.bubble().props.accessibilityActions.map((action: { name: string }) => action.name)).toEqual(['options']);
  });

  it('says how many people reacted', () => {
    expect(show({ reactions: { '👍': 3 } }).getByLabelText('👍, 3 reactions')).toBeTruthy();
  });
});

it('opens a tapped link, and still opens the options when the link is held', () => {
  const screen = show({ body: 'See https://example.org/x' });
  const link = screen.getByText('https://example.org/x');
  fireEvent.press(link);
  expect(screen.onOpenLink).toHaveBeenCalledWith('https://example.org/x');
  fireEvent(link, 'longPress');
  expect(screen.onOptions).toHaveBeenCalledTimes(1);
});

it('says when a photo did not load, and tries again', async () => {
  mockMedia.mockRejectedValueOnce(new Error('expired'));
  const screen = show({ body: '', attachments: [{ id: 1, name: 'a.jpg', url: '/p', type: 'image' }] });
  await act(async () => {});
  expect(screen.getByText('This photo could not be loaded.')).toBeTruthy();
  // It must grow with large text, or the words and the button spill out.
  const box = StyleSheet.flatten(screen.getByTestId('message-photo-failed').props.style);
  expect(box).toMatchObject({ width: 180, minHeight: 132 });
  expect(box.height).toBeUndefined();
  await act(async () => { fireEvent.press(screen.getByLabelText('Try again')); });
  expect(screen.queryByText('This photo could not be loaded.')).toBeNull();
  expect(mockMedia).toHaveBeenCalledTimes(2);
});

it.each(['#6366f1', '#fde047', '#15803d', '#0ea5e9', '#f97316', '#111827'])('keeps the small print readable on %s', (primary) => {
  mockPrimary = primary;
  const screen = show({ is_own: true, is_edited: true });
  const small = StyleSheet.flatten(screen.getByText('Edited').props.style) as { color: string };
  expect(contrastRatio(small.color, primary)).toBeGreaterThanOrEqual(4.5);
});
