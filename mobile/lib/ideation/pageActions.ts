// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { router, type Href } from 'expo-router';
import { Share } from 'react-native';

import { buildWebUrl } from '@/lib/utils/webUrl';

/** Hand a page of the website to the phone's own share sheet. */
export async function sharePage(title: string, tenantSlug: string | null | undefined, path: string): Promise<void> {
  try {
    await Share.share({ message: `${title} — ${buildWebUrl(tenantSlug, path)}` });
  } catch {
    // The member closed the share sheet.
  }
}

/** Leave a page that no longer exists: back to where the member came from, or to `fallback` after a link. */
export function leavePage(fallback: Href): void {
  if (typeof router.canGoBack === 'function' && router.canGoBack()) router.back();
  else router.replace(fallback);
}
