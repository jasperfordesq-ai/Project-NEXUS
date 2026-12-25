// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render } from '@testing-library/react-native';

import PhotoViewer from '@/components/messages/PhotoViewer';

const mockMedia = jest.fn();
const mockShare = jest.fn();
jest.mock('@/lib/api/client', () => ({
  ...jest.requireActual<Record<string, unknown>>('@/lib/api/client'),
  authenticatedMediaRequest: (...args: unknown[]) => mockMedia(...args),
}));
jest.mock('@/lib/messageMedia', () => ({ openAuthenticatedMessageMedia: (...args: unknown[]) => mockShare(...args) }));
jest.mock('react-native-zoom-toolkit', () => ({ ResumableZoom: 'View' }));
jest.mock('expo-image', () => ({ Image: 'View' }));

const photo = { id: 1, name: 'IMG_9.jpg', url: '/api/v2/messages/3/attachments/1', type: 'image', alt_text: 'My garden' };

async function open(onClose = jest.fn()) {
  const screen = render(<PhotoViewer photo={photo} onClose={onClose} />);
  await act(async () => {});
  fireEvent(screen.getByTestId('photo-viewer-canvas'), 'layout', { nativeEvent: { layout: { width: 400, height: 700 } } });
  return { ...screen, onClose };
}

beforeEach(() => {
  mockMedia.mockReset().mockResolvedValue({ uri: 'https://api.test/photo', headers: { Authorization: 'x' } });
  mockShare.mockReset().mockResolvedValue(undefined);
});

it('shows the whole photo with the sign-in it needs, and says its description', async () => {
  const screen = await open();
  const image = screen.getByTestId('photo-viewer-image');
  expect(image.props.source).toEqual({ uri: 'https://api.test/photo', headers: { Authorization: 'x' } });
  expect(image.props.contentFit).toBe('contain');
  expect(image.props.accessibilityLabel).toBe('My garden');
  expect(screen.getByText('My garden', { includeHiddenElements: true })).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Close photo'));
  expect(screen.onClose).toHaveBeenCalledTimes(1);
});

it('shares through the existing share path, and says so here when that fails', async () => {
  const screen = await open();
  mockShare.mockRejectedValueOnce(new Error('no share sheet'));
  await act(async () => { fireEvent.press(screen.getByLabelText('Share photo')); });
  expect(mockShare).toHaveBeenCalledWith(photo.url, 'IMG_9.jpg');
  expect(screen.getByText('This attachment could not be opened. Please try again.')).toBeTruthy();
});

it('offers another try when the photo does not load', async () => {
  const screen = await open();
  act(() => screen.getByTestId('photo-viewer-image').props.onError());
  expect(screen.getByText('This photo could not be loaded.')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByText('Try again')); });
  expect(screen.getByTestId('photo-viewer-image')).toBeTruthy();
});
