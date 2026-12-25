// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { act, fireEvent, render, waitFor } from '@testing-library/react-native';

const mockToast = jest.fn();
const mockConfirm = jest.fn();
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, values?: Record<string, unknown>) => [key, ...Object.values(values ?? {})].join(' ') }) }));
jest.mock('@/lib/hooks/useTenant', () => ({ usePrimaryColor: () => '#006fee', useTenant: () => ({ tenant: { id: 2 } }) }));
jest.mock('@/components/ui/AppToast', () => ({ useAppToast: () => ({ show: mockToast }) }));
jest.mock('@/components/ui/useConfirm', () => ({ useConfirm: () => ({ confirm: mockConfirm, confirmDialog: null }) }));
jest.mock('@/lib/haptics', () => ({ notificationAsync: jest.fn(), impactAsync: jest.fn(), NotificationFeedbackType: {}, ImpactFeedbackStyle: {} }));
jest.mock('@/lib/groupContentCreationOperation', () => ({
  loadGroupContentCreationOperation: jest.fn().mockResolvedValue(null),
  reserveGroupContentCreationOperation: jest.fn(),
  completeGroupContentCreationOperation: jest.fn(),
  discardGroupContentCreationOperation: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('expo-image', () => ({ Image: 'View' }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn() }));
jest.mock('@/components/groups/GroupPhotoViewer', () => {
  const { Text } = require('react-native');
  return ({ photo }: { photo: { url: string; label: string } | null }) => (photo ? <Text testID="viewer">{`${photo.url} ${photo.label}`}</Text> : null);
});
jest.mock('@/lib/groups/groupMediaSource', () => ({
  isGroupMediaOnOurApi: (address: string) => address.startsWith('/api/'),
  useGroupMediaSource: (address: string | null) => ({ source: address ? { uri: address, headers: { Authorization: 'Bearer t' } } : null, failed: false }),
}));
const mockOpenExternal = jest.fn();
jest.mock('@/components/ui/useOpenExternalUrl', () => ({ useOpenExternalUrl: () => mockOpenExternal }));
jest.mock('@/lib/groupMediaDraftAsset', () => ({
  retainGroupMediaDraftAsset: jest.fn(), verifyGroupMediaDraftAsset: jest.fn().mockResolvedValue(undefined), removeGroupMediaDraftAsset: jest.fn().mockResolvedValue(undefined),
}));
const mockDownload = jest.fn();
jest.mock('@/lib/volunteering/authenticatedFileDownload', () => ({ downloadAuthenticatedFile: (...args: unknown[]) => mockDownload(...args), SHARING_UNAVAILABLE: 'x' }));
jest.mock('@/lib/api/groups', () => ({ getGroupMedia: jest.fn(), deleteGroupMedia: jest.fn().mockResolvedValue({}), uploadGroupMedia: jest.fn(), GROUP_MEDIA_CAPTION_MAX_LENGTH: 500 }));

import { deleteGroupMedia, getGroupMedia, uploadGroupMedia } from '@/lib/api/groups';
import { discardGroupContentCreationOperation, loadGroupContentCreationOperation } from '@/lib/groupContentCreationOperation';
import { ApiResponseError } from '@/lib/api/client';

import { GroupMediaPanel } from './GroupMediaPanel';

const item = (id: number, over = {}) => ({
  id, type: 'image', url: `/api/v2/groups/7/media/${id}/file`, thumbnail_url: null, caption: null, original_name: `IMG_${id}.jpg`,
  uploader_name: 'Alex', created_at: '2026-06-01T00:00:00Z', ...over,
});
const show = async (items: unknown[], canManage = false) => {
  jest.mocked(getGroupMedia).mockResolvedValue({ data: { items, cursor: null, has_more: false } } as never);
  const screen = render(<GroupMediaPanel groupId={7} canView canManage={canManage} onAuthorityLost={jest.fn()} />);
  await act(async () => {});
  return screen;
};
const pending = { key: 'k', groupId: 7, payload: { type: 'image', uri: 'file:///draft.jpg', fileName: 'draft.jpg', mimeType: 'image/jpeg' } } as never;

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(loadGroupContentCreationOperation).mockResolvedValue(null);
});

it('opens a photo inside the app and never in a browser', async () => {
  const screen = await show([item(3, { caption: 'Our plot' })]);
  expect(screen.getByTestId('group-media-image-3').props.source.headers.Authorization).toBe('Bearer t');
  fireEvent.press(screen.getByLabelText('detail.media.openPhoto Our plot'));
  expect(screen.getByTestId('viewer').props.children).toBe('/api/v2/groups/7/media/3/file Our plot');
  expect(mockOpenExternal).not.toHaveBeenCalled();
});

it('fetches a members-only video signed in, and leaves any other site to the browser', async () => {
  const screen = await show([item(4, { type: 'video', original_name: 'dig.mp4' }), item(5, { type: 'video', url: 'https://videos.example.test/5' })]);
  fireEvent.press(screen.getByTestId('group-media-open-4'));
  await waitFor(() => expect(mockDownload).toHaveBeenCalledWith('/api/v2/groups/7/media/4/file', 'dig.mp4', {}, expect.anything()));
  expect(mockOpenExternal).not.toHaveBeenCalled();
  fireEvent.press(screen.getByTestId('group-media-open-5'));
  expect(mockOpenExternal).toHaveBeenCalled();
});

it('offers Delete where the server allows it, and by role where the server does not say', async () => {
  const items = [item(1, { capabilities: { can_delete: true } }), item(2, { capabilities: { can_delete: false } }), item(3)];
  const screen = await show(items);
  expect(screen.getByTestId('group-media-delete-1')).toBeTruthy();
  expect(screen.queryByTestId('group-media-delete-2')).toBeNull();
  expect(screen.queryByTestId('group-media-delete-3')).toBeNull();
  screen.unmount();
  expect((await show(items, true)).getByTestId('group-media-delete-3')).toBeTruthy();
});

it('takes a deleted photo away without reading the gallery again', async () => {
  const screen = await show([item(1, { caption: 'One', capabilities: { can_delete: true } }), item(2, { caption: 'Two' })]);
  fireEvent.press(screen.getByLabelText('detail.media.deleteNamed One'));
  await act(async () => { await mockConfirm.mock.calls[0][0].onConfirm(); });
  expect(deleteGroupMedia).toHaveBeenCalledWith(7, 1);
  expect(screen.queryByText('One')).toBeNull();
  expect(screen.getByText('Two')).toBeTruthy();
  expect(getGroupMedia).toHaveBeenCalledTimes(1);
  expect(mockToast).toHaveBeenCalledWith({ title: 'detail.media.deleted', variant: 'success' });
});

it('lets the member drop an upload that keeps failing', async () => {
  jest.mocked(loadGroupContentCreationOperation).mockResolvedValue(pending);
  // The answer an older server gives when the group's storage is full.
  jest.mocked(uploadGroupMedia).mockRejectedValue(new ApiResponseError(409, 'Storage is full'));
  const screen = await show([]);
  await act(async () => { fireEvent.press(screen.getByText('detail.media.retryUpload')); });
  expect(screen.getByTestId('group-media-recovery-card')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('group-media-discard')); });
  expect(discardGroupContentCreationOperation).toHaveBeenCalledWith(pending);
  expect(screen.queryByTestId('group-media-recovery-card')).toBeNull();
});

it('reads the gallery again on a pull, and keeps the photos up meanwhile', async () => {
  const screen = await show([item(1, { caption: 'One' })]);
  jest.mocked(getGroupMedia).mockReturnValueOnce(new Promise(() => undefined));
  await act(async () => { screen.rerender(<GroupMediaPanel groupId={7} canView canManage={false} onAuthorityLost={jest.fn()} refreshToken={1} />); });
  expect(getGroupMedia).toHaveBeenCalledTimes(2);
  expect(screen.getByText('One')).toBeTruthy();
});
