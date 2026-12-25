// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ImagePickerAsset } from 'expo-image-picker';

const mockSaveAsync = jest.fn();
jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: () => {
    const context = { resize: () => context, renderAsync: async () => ({ saveAsync: mockSaveAsync }) };
    return context;
  } },
  SaveFormat: { JPEG: 'jpeg', PNG: 'png' },
}));
jest.mock('@/lib/observability/report', () => ({ reportException: jest.fn() }));

import { GALLERY_PICKER_QUALITY, prepareGalleryFile } from './galleryFile';

const asset = (fileName: string, mimeType: string, edge: number) => (
  { uri: `file:///picked/${fileName}`, fileName, mimeType, width: edge, height: edge } as ImagePickerAsset
);

beforeEach(() => {
  mockSaveAsync.mockImplementation(async ({ format }: { format: string }) => ({ uri: `file:///cache/ready.${format}`, width: 1600, height: 1600 }));
});

// The server compares the name with the content and refuses a mismatch.
it.each([
  ['large HEIC', asset('IMG_1.HEIC', 'image/heic', 4000), 'IMG_1.jpg', 'image/jpeg'],
  ['small HEIC', asset('IMG_1.HEIC', 'image/heic', 800), 'IMG_1.jpg', 'image/jpeg'],
  ['large WebP', asset('leaf.webp', 'image/webp', 4000), 'leaf.jpg', 'image/jpeg'],
  ['small WebP', asset('leaf.webp', 'image/webp', 800), 'leaf.webp', 'image/webp'],
  ['large PNG', asset('logo.png', 'image/png', 4000), 'logo.png', 'image/png'],
  ['large JPEG', asset('beds.jpeg', 'image/jpeg', 4000), 'beds.jpg', 'image/jpeg'],
])('names and types a %s for what is in the file', async (_case, picked, fileName, mimeType) => {
  await expect(prepareGalleryFile('image', picked)).resolves.toMatchObject({ fileName, mimeType });
});

it.each([
  ['image', asset('party.gif', 'image/gif', 4000)],
  ['video', asset('party.mp4', 'video/mp4', 4000)],
] as const)('leaves an animated picture or a film alone (%s)', async (type, picked) => {
  await expect(prepareGalleryFile(type, picked)).resolves.toEqual({ type, uri: picked.uri, fileName: picked.fileName, mimeType: picked.mimeType });
});

it('asks the picker for the file as it is', () => {
  expect(GALLERY_PICKER_QUALITY).toBe(1);
});
