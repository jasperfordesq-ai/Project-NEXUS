// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { getJobs, JobCommitment, JobSort, JobType } from '@/lib/api/jobs';

/** What the member has chosen behind the Filters button, apart from the words they typed. */
export interface JobFilters {
  type: JobType | '';
  commitment: JobCommitment | '';
  remoteOnly: boolean;
  /** Not chosen (''): newest first. */
  sort: JobSort | '';
}

export const NO_JOB_FILTERS: JobFilters = { type: '', commitment: '', remoteOnly: false, sort: '' };

export function countJobFilters(filters: JobFilters): number {
  return Object.values(filters).filter(Boolean).length;
}

/** The choices as the server wants them. */
export function jobFiltersToQuery(filters: JobFilters): Pick<Parameters<typeof getJobs>[0], 'type' | 'commitment' | 'is_remote' | 'sort'> {
  return {
    type: filters.type || undefined,
    commitment: filters.commitment || undefined,
    is_remote: filters.remoteOnly || undefined,
    sort: filters.sort || undefined,
  };
}
