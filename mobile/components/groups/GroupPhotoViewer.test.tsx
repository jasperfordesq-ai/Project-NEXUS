// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { fireEvent, render, waitFor } from '@testing-library/react-native';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
jest.mock('react-native-zoom-toolkit', () => ({ ResumableZoom: 'View' }));
jest.mock('expo-image', () => ({ Image: 'View' }));
const mockIdentity = jest.fn();
const mockRenew = jest.fn();
jest.mock('@/lib/api/client', () => ({ authenticatedApiIdentity: () => mockIdentity(), attemptTokenRefresh: () => mockRenew() }));

import GroupPhotoViewer from './GroupPhotoViewer';

const photo = { url: '/api/v2/groups/7/media/3/file', label: 'Our plot in June', caption: 'Our plot in June' };
const layout = { nativeEvent: { layout: { width: 400, height: 700 } } };

beforeEach(() => mockIdentity.mockReset().mockResolvedValue({ token: 'first', tenantSlug: 'larkbridge' }));

it('shows a members-only photo inside the app, signed in and described', async () => {
  const onClose = jest.fn();
  const screen = render(<GroupPhotoViewer photo={photo} onClose={onClose} />);
  fireEvent(screen.getByTestId('group-photo-canvas'), 'layout', layout);

  const image = await screen.findByTestId('group-photo-image');
  expect(image.props.source.headers.Authorization).toBe('Bearer first');
  expect(image.props.accessibilityLabel).toBe('Our plot in June');
  fireEvent.press(screen.getByLabelText('messages:thread.photo.close'));
  expect(onClose).toHaveBeenCalled();
});

it('tries again with a fresh sign-in when the photo does not load', async () => {
  const screen = render(<GroupPhotoViewer photo={photo} onClose={jest.fn()} />);
  fireEvent(screen.getByTestId('group-photo-canvas'), 'layout', layout);
  fireEvent(await screen.findByTestId('group-photo-image'), 'error');
  // Only renewing the sign-in changes it: asking for it again returns the expired one.
  mockRenew.mockImplementation(async () => { mockIdentity.mockResolvedValue({ token: 'second', tenantSlug: 'larkbridge' }); });
  fireEvent.press(screen.getByText('messages:thread.photo.retry'));
  await waitFor(() => expect(screen.getByTestId('group-photo-image').props.source.headers.Authorization).toBe('Bearer second'));
});
