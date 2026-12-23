// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { isWellbeingStaffAlertLink, KNOWN_SECTIONS } from '@/app/+native-intent';
import { isNativeWebHost } from '@/lib/utils/safeExternalLink';

/**
 * 🔴 The .net address on purpose. Android gives a link the app claims straight back to
 * the app. Store builds up to 1.14.0 claim only app.project-nexus.ie, so .net reaches a
 * browser. app.json also claims .net from the next store build: check this on a phone
 * then (iPhones are safe, the Apple association file excludes the staff pages).
 */
const STAFF_WEB_ORIGIN = 'https://app.project-nexus.net';

/** The staff panels. They exist only on the website. */
const STAFF_SECTIONS = new Set(['admin', 'broker', 'super-admin', 'platform-team', 'partner-timebanks']);

const COMMUNITY_SLUG = /^[a-z0-9][a-z0-9-]*$/i;

/**
 * The website address of a staff page a notification leads to, or null for any other link.
 *
 * Only for notifications the member taps inside the app. Links arriving from outside keep
 * going through `navigateToLink`, so a web page cannot use the app to open a staff page.
 * It must be asked first: the native mapper reads `/broker/messages` as a community called
 * "broker" and opens the member's own messages.
 */
export function staffWebUrl(link: string | null | undefined, tenantSlug: string | null | undefined): string | null {
  const trimmed = link?.trim();
  if (!trimmed || isWellbeingStaffAlertLink(trimmed)) return null;

  let url: URL;
  try {
    url = new URL(trimmed, STAFF_WEB_ORIGIN);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !isNativeWebHost(url.hostname)) return null;
  if (url.username || url.password || url.port) return null;

  const [first = '', second = ''] = url.pathname.split('/').filter(Boolean);
  const target = `${url.pathname}${url.search}`;
  if (STAFF_SECTIONS.has(first)) {
    const slug = tenantSlug?.trim();
    return `${STAFF_WEB_ORIGIN}${slug ? `/${encodeURIComponent(slug)}` : ''}${target}`;
  }
  // `/groups/admin/3` is a member page, not a community called "groups".
  if (STAFF_SECTIONS.has(second) && COMMUNITY_SLUG.test(first) && !KNOWN_SECTIONS.has(first)) {
    return `${STAFF_WEB_ORIGIN}${target}`;
  }
  return null;
}
