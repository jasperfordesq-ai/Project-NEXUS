// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';

import { attemptTokenRefresh, authenticatedApiIdentity } from '@/lib/api/client';
import { API_BASE_URL, APP_VERSION } from '@/lib/constants';

export interface GroupMediaSource {
  uri: string;
  headers?: Record<string, string>;
}

function resolveMedia(address: string): { url: URL; isOurs: boolean } {
  const base = new URL(API_BASE_URL);
  const url = new URL(address, `${base.origin}/`);
  return { url, isOurs: url.origin === base.origin && url.pathname.startsWith('/api/') };
}

/** Served by our own API, so it needs the member's sign-in. */
export function isGroupMediaOnOurApi(address: string): boolean {
  return resolveMedia(address).isOurs;
}

/**
 * A gallery picture's address, with the member's sign-in when it is served by our own API. The
 * sign-in must never leave with a request to any other site, so another address gets none.
 */
export async function groupMediaSource(address: string): Promise<GroupMediaSource> {
  const { url, isOurs } = resolveMedia(address);
  if (!isOurs) return { uri: url.toString() };
  const { token, tenantSlug } = await authenticatedApiIdentity();
  return {
    uri: url.toString(),
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Tenant-Slug': tenantSlug,
      'X-Nexus-Mobile': '1',
      'X-Nexus-Mobile-Version': APP_VERSION,
    },
  };
}

/** `attempt` asks for a fresh sign-in: an expired one is the usual reason a picture stops loading. */
export function useGroupMediaSource(address: string | null | undefined, attempt = 0) {
  const [state, setState] = useState<{ source: GroupMediaSource | null; failed: boolean }>({ source: null, failed: false });

  useEffect(() => {
    let active = true;
    setState({ source: null, failed: !address });
    if (address) {
      // The picture is fetched outside the API client, so nothing else renews the sign-in.
      const signIn = attempt > 0 && isGroupMediaOnOurApi(address) ? attemptTokenRefresh() : Promise.resolve();
      signIn
        .then(() => groupMediaSource(address))
        .then((source) => { if (active) setState({ source, failed: false }); })
        .catch(() => { if (active) setState({ source: null, failed: true }); });
    }
    return () => { active = false; };
  }, [address, attempt]);

  return state;
}
