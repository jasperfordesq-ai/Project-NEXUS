// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import type { JobVacancy } from '@/lib/api/jobs';

type Closing = Pick<JobVacancy, 'id' | 'accepting_applications' | 'applications_close_at' | 'application_availability_checked_at'>;

/**
 * True once the closing moment passes while the page is open.
 *
 * The server works out a closing day on its own clock. The moment is counted from the time the
 * server sent with it, so a phone set to another time zone does not go on inviting applications.
 */
export function useApplicationsElapsed(job: Closing | null): boolean {
  const [elapsed, setElapsed] = useState(false);
  const { id, accepting_applications: accepting, applications_close_at: closesAt, application_availability_checked_at: checkedAt } = job ?? {};

  useEffect(() => {
    setElapsed(false);
    if (!closesAt || !checkedAt || accepting === false) return undefined;
    const left = Date.parse(closesAt) - Date.parse(checkedAt);
    if (!Number.isFinite(left)) return undefined;

    const localCloseAt = Date.now() + Math.max(0, left);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      clearTimeout(timer);
      const remaining = localCloseAt - Date.now();
      if (remaining <= 0) setElapsed(true);
      // A timer cannot be set for longer than about 24 days.
      else timer = setTimeout(update, Math.min(remaining, 2_147_000_000));
    };
    update();
    const subscription = AppState.addEventListener('change', (state) => { if (state === 'active') update(); });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [id, accepting, closesAt, checkedAt]);

  return elapsed;
}
