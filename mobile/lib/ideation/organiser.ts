// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { User } from '@/lib/api/auth';

/**
 * May this member run challenges? `is_admin` is the server's answer; the role word alone misses
 * everyone who was made an administrator by a flag. Used only where the page has not been sent
 * `can_manage`, which the server works out for the challenge or idea itself.
 */
export function mayRunChallenges(user: Pick<User, 'is_admin' | 'role'> | null | undefined): boolean {
  return user?.is_admin === true || user?.role === 'admin';
}
