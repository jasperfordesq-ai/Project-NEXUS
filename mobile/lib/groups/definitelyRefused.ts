// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { ApiResponseError } from '@/lib/api/client';

/** Answers that can mean "it may have been saved after all": trying the same request again is safe. */
const MAYBE_SAVED = [408, 409, 425, 429];

/**
 * Whether the server certainly did not save what was sent. Only then may the saved copy be
 * thrown away, so a corrected version can be sent. Keeping it after a certain "no" blocks the
 * member; dropping it when the answer is unknown can post the same thing twice.
 */
export function definitelyRefused(error: unknown): boolean {
  return error instanceof ApiResponseError
    && (error.operationOutcome === 'not_applied'
      || (error.status >= 400 && error.status < 500 && !MAYBE_SAVED.includes(error.status)));
}
