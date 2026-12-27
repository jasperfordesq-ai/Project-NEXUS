// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { JobApplication } from '@/lib/api/jobs';
import { parseServerInstant } from '@/lib/feed/feedCard';
import { dateLocale } from '@/lib/utils/dateLocale';

/** One answer of the applicant: the request, and what it makes of the application. */
export interface ApplicationAnswer {
  name: string;
  send: () => Promise<unknown>;
  /** Asks whether the answer arrived, when the connection was lost before the server replied. */
  arrived?: () => Promise<boolean>;
  change: (application: JobApplication) => JobApplication;
  /** Said when it is done. */
  done: string;
  /** Said when the server gave no reason. */
  failed?: string;
}

export type SendAnswer = (answer: ApplicationAnswer) => Promise<void>;

export function dayOfInstant(value: string): string | null {
  return parseServerInstant(value)?.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: 'numeric' }) ?? null;
}
