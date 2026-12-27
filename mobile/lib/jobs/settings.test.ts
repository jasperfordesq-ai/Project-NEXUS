// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/hooks/useTenant', () => ({ useTenant: () => ({ tenant: { job_config: { 'jobs.tab_saved': false } } }) }));

import { countJobFilters, jobFiltersToQuery, NO_JOB_FILTERS } from './filters';
import { defaultClosingDays, jobSettings, jobTypesOffered, useJobSettings } from './settings';

it('takes the server’s own defaults for whatever the community did not say', () => {
  const standard = jobSettings(null);
  expect(Object.entries(standard).filter(([, on]) => !on).map(([name]) => name).sort())
    .toEqual(['blindHiring', 'coverMessageRequired', 'needsApproval', 'payRequired']);
  expect(jobSettings({ job_config: {} })).toEqual(standard);
});

it('follows the community’s switches', () => {
  const settings = jobSettings({ job_config: { 'jobs.allow_paid': false, 'jobs.enable_blind_hiring': true, 'jobs.require_cover_message': true, 'jobs.enable_cv_upload': false } });
  expect(settings).toMatchObject({ paid: false, blindHiring: true, coverMessageRequired: true, cvUpload: false, offers: true });
  expect(jobTypesOffered(settings)).toEqual(['volunteer', 'timebank']);
  expect(useJobSettings().savedTab).toBe(false);
});

it('says when a job without a closing date closes', () => {
  expect(defaultClosingDays(null)).toBe(30);
  expect(defaultClosingDays({ job_config: { 'jobs.default_deadline_days': 0 } })).toBe(0);
  expect(defaultClosingDays({ job_config: { 'jobs.default_deadline_days': 14 } })).toBe(14);
});

it('counts and sends only the filters that were chosen', () => {
  expect(countJobFilters(NO_JOB_FILTERS)).toBe(0);
  expect(jobFiltersToQuery(NO_JOB_FILTERS)).toEqual({});
  const chosen = { type: 'paid', commitment: 'part_time', remoteOnly: true, sort: 'deadline' } as const;
  expect(countJobFilters(chosen)).toBe(4);
  expect(jobFiltersToQuery(chosen)).toEqual({ type: 'paid', commitment: 'part_time', is_remote: true, sort: 'deadline' });
});
