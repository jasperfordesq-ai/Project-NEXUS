// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { ApiResponse } from '@/lib/api';

/** The server answered and said no; `message` is its own reason, when it gave one. */
export class ServerRefusal extends Error {}

/**
 * `api.*` resolves with `{ success: false }` when the server refuses, without
 * throwing. Awaiting a call through this makes a refusal reach the `catch`, so
 * a page cannot announce success for something that did not happen.
 */
export async function accepted<T>(request: Promise<ApiResponse<T>>): Promise<ApiResponse<T>> {
  const response = await request;
  if (!response.success) throw new ServerRefusal(response.error ?? '');
  return response;
}

/** The server's reason when it gave one, otherwise the page's general message. */
export function refusalReason(err: unknown, fallback: string): string {
  return err instanceof ServerRefusal && err.message ? err.message : fallback;
}
