// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { TFunction } from 'i18next';

import { ApiResponseError } from '@/lib/api/client';
import { describeApiError } from '@/lib/api/describeApiError';

/**
 * Why a connection could not be made or changed, in the member's language.
 *
 * The server words these refusals for whoever is WRITING TO somebody ("Nothing has been sent",
 * "the recipient's policy"), and some are too long for `describeApiError` to pass on. Here
 * the member may be the one who was asked, so the sentence names neither side. It must
 * never hint that anybody has blocked anybody.
 */
export function describeConnectionError(error: unknown, t: TFunction, fallback: string): string {
  if (error instanceof ApiResponseError) {
    if (error.code === 'SAFEGUARDING_POLICY_UNAVAILABLE') return t('members:connections.errors.checkUnavailable');
    if (error.code === 'VETTING_REQUIRED' || error.code === 'SAFEGUARDING_CONTACT_RESTRICTED') {
      return t('members:connections.errors.needsCoordinator');
    }
    if (error.code === 'BLOCKED') return t('members:connections.errors.notPossible');
  }
  return describeApiError(error, fallback);
}
