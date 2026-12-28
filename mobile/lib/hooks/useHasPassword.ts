// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';

import { api } from '@/lib/api/client';

interface SecurityStatus {
  confirmation_methods?: { password?: boolean };
}

/**
 * Whether this account has a password at all; a member who joined with Google may not.
 * `null` until the server says, and after a failed read: screens then show the usual
 * password box, because most members have one.
 */
export function useHasPassword(): boolean | null {
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await api.get<{ data?: SecurityStatus } & SecurityStatus>('/api/webauthn/status');
        const known = (response?.data ?? response)?.confirmation_methods?.password;
        if (!cancelled && typeof known === 'boolean') setHasPassword(known);
      } catch {
        // Not known: the password box stays, and the server still decides.
      }
    })();
    return () => { cancelled = true; };
  }, []);
  return hasPassword;
}
