// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { ApiResponseError } from '@/lib/api/client';

/**
 * 🔴 May a purchase that failed this way be forgotten, so the next press is a new purchase?
 *
 * Only when the server read the request and said no: every one of these answers is given
 * before an order is kept. Forgetting the retry key after any other failure could buy the
 * item twice, so everything else keeps it:
 * - 0: no connection, or the answer never came back; 408 and 5xx: the same, seen by a server
 *   in between.
 * - 401: the phone also gives this when the sign-in changed while the order was on its way.
 * - 409 and 425: another try with this key is still being handled.
 * - anything that is not an answer from the server.
 *
 * It says nothing about an EARLIER try with the same key: the caller must know this was the first.
 */
const FINAL_REFUSALS: ReadonlySet<number> = new Set([400, 403, 404, 410, 422, 429]);

export function isFinalCheckoutRefusal(error: unknown): boolean {
  return error instanceof ApiResponseError && FINAL_REFUSALS.has(error.status);
}
