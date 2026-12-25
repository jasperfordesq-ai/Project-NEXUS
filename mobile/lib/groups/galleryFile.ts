// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ImagePickerAsset } from 'expo-image-picker';

import type { GroupMediaType } from '@/lib/api/groups';
import { prepareImageForUpload } from '@/lib/media/prepareImageForUpload';

const EXTENSION_FOR_TYPE: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * Full quality: below it the Android picker re-saves every picture except a PNG as a JPEG while
 * still reporting its old name and type, and an animated GIF loses its movement. The resize
 * below does the shrinking.
 */
export const GALLERY_PICKER_QUALITY = 1;

/**
 * The file to upload, named and typed for what is really in it. The server compares the two and
 * refuses a mismatch, which is what a resized HEIC or WebP photo used to be.
 */
export async function prepareGalleryFile(type: GroupMediaType, asset: ImagePickerAsset): Promise<{
  type: GroupMediaType;
  uri: string;
  fileName?: string | null;
  mimeType?: string | null;
}> {
  const { uri, fileName, mimeType } = asset;
  // A resize would keep only the first picture of an animated GIF.
  if (type === 'video' || mimeType?.toLowerCase() === 'image/gif') return { type, uri, fileName, mimeType };

  const prepared = await prepareImageForUpload(asset, { convertUnsupportedFormats: true });
  const extension = prepared.mimeType ? EXTENSION_FOR_TYPE[prepared.mimeType.toLowerCase()] : undefined;
  const name = (fileName ?? 'group-media').replace(/\.[A-Za-z0-9]{1,5}$/, '');
  return {
    type,
    uri: prepared.uri,
    fileName: extension ? `${name}.${extension}` : fileName,
    mimeType: prepared.mimeType,
  };
}
