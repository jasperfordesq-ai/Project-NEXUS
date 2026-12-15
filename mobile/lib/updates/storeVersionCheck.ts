// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// ---------------------------------------------------------------------------
// STORE VERSION CHECK
//
// The decision half of the gentle "new version available" prompt. The prompt
// itself is `components/ui/StoreUpdateHost.tsx`.
//
// The three update paths, so they are never confused:
//
//   UpdateReadyHost       an over-the-air fix is downloaded and waiting. Restart toast.
//   StoreUpdateHost       a newer STORE build is live. Gentle, skippable toast.  ← this
//   UpdateRequiredScreen  the server has refused this build (426). Blocking.
//
// 🔴 Every failure here means "stay silent". A server that cannot be reached, a
// reply of the wrong shape or a version the server got wrong must never turn
// into a prompt: nagging members about an update that does not exist is how a
// prompt gets ignored for good.
//
// 🔴 The latest version comes from the server PER PLATFORM
// (`GET /api/app/store-version?platform=…`), because iPhone and Android builds go live
// on different dates. The store link comes from the server too, so it can change
// without shipping a new binary.
// ---------------------------------------------------------------------------

import { api } from '@/lib/api/client';

export type StorePlatform = 'android' | 'ios';

export interface StoreVersionInfo {
  /** The newest build live in this platform's store, or '' when unknown. */
  latestVersion: string;
  /** Where to get it. Always https, or '' when the server sent nothing usable. */
  storeUrl: string;
}

export interface StoreUpdateDismissal {
  /** The latest version the member was offered. */
  version: string;
  /** When it was offered, in ms since the epoch. */
  at: number;
}

/** How long a "not now" holds for the same version. */
export const DISMISS_FOR_MS = 7 * 24 * 60 * 60 * 1000;

const VERSION_PATTERN = /^\d+(\.\d+){0,3}$/;

/** True only when both are plain dotted versions and `installed` is strictly lower. */
export function isOlderVersion(installed: string, latest: string): boolean {
  if (!VERSION_PATTERN.test(installed) || !VERSION_PATTERN.test(latest)) return false;

  const a = installed.split('.').map(Number);
  const b = latest.split('.').map(Number);
  const length = Math.max(a.length, b.length);

  for (let i = 0; i < length; i++) {
    const left = a[i] ?? 0;
    const right = b[i] ?? 0;
    if (left !== right) return left < right;
  }

  return false;
}

interface VersionResponse {
  data?: { latest_version?: unknown; store_url?: unknown };
}

/** Asks the server what is live in this platform's store. Never throws. */
export async function fetchStoreVersion(platform: StorePlatform): Promise<StoreVersionInfo | null> {
  try {
    const response = await api.get<VersionResponse>('/api/app/store-version', { platform });
    const data = response?.data;
    if (!data || typeof data !== 'object') return null;

    const latestVersion = typeof data.latest_version === 'string' ? data.latest_version.trim() : '';
    const rawUrl = typeof data.store_url === 'string' ? data.store_url.trim() : '';

    return {
      latestVersion,
      // The OS opens this link, so only an ordinary web address gets through.
      storeUrl: rawUrl.startsWith('https://') ? rawUrl : '',
    };
  } catch {
    return null;
  }
}

export function shouldOfferStoreUpdate(args: {
  installed: string;
  info: StoreVersionInfo | null;
  dismissal: StoreUpdateDismissal | null;
  now: number;
}): boolean {
  const { installed, info, dismissal, now } = args;

  if (!info || info.storeUrl === '') return false;
  if (!isOlderVersion(installed, info.latestVersion)) return false;

  if (dismissal && dismissal.version === info.latestVersion && now - dismissal.at < DISMISS_FOR_MS) {
    return false;
  }

  return true;
}
