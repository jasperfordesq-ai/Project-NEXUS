// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import React from 'react';
import i18n from 'i18next';
import { fireEvent, render } from '@testing-library/react-native';

import enJobs from '@/locales/en/jobs.json';
import type { JobVacancy } from '@/lib/api/jobs';

jest.mock('@/lib/hooks/useTenant', () => ({
  useTenant: () => ({ tenant: { slug: 'hour-timebank', currency: 'GBP' }, hasFeature: () => true, hasModule: () => true }),
  usePrimaryColor: () => '#006FEE',
}));

import JobCard from './JobCard';
import { JobStatusChip } from './JobChips';

/** Copied from the server's list of jobs. */
const job = (extra: Partial<JobVacancy> = {}): JobVacancy => ({
  id: 36, user_id: 9, title: 'Gardener', description: 'Help in the garden.', location: 'Cork', is_remote: false, type: 'paid', commitment: 'part_time',
  category: null, skills_required: 'pruning, mowing', skills: ['pruning', 'mowing'], hours_per_week: 12, time_credits: null, salary_min: 12.5, salary_max: 15,
  salary_currency: null, salary_type: 'hourly', salary_negotiable: false, deadline: '2999-01-15T00:00:00.000000Z', accepting_applications: true,
  applications_close_at: '2999-01-16T00:00:00+00:00', status: 'open', moderation_status: null, moderation_notes: null, views_count: 7, applications_count: 3,
  is_featured: false, created_at: '2026-12-27T18:02:11.000000Z', creator: { id: 9, name: 'Ann', avatar_url: null }, organization: null,
  is_saved: false, has_applied: false, application_id: null, application_status: null, ...extra,
});
const show = (extra: Partial<JobVacancy> = {}, props: Partial<React.ComponentProps<typeof JobCard>> = {}) => (
  render(<JobCard job={job(extra)} onPress={jest.fn()} {...props} />)
);
const spoken = (ui: ReturnType<typeof render>) => ui.getByTestId('job-card-36').props.accessibilityLabel as string;

beforeAll(() => { i18n.addResourceBundle('en', 'jobs', enJobs, true, true); });

it('opens the job from anywhere on the card, and says all it shows', () => {
  const onPress = jest.fn();
  const ui = show({}, { onPress });
  fireEvent.press(ui.getByText('Gardener'));
  expect(onPress).toHaveBeenCalledTimes(1);
  expect(spoken(ui)).toBe('Gardener. Ann. Paid · Part time · Cork. £12.50 to £15 an hour. Closes 15 Jan 2999');
  expect(ui.getByText('£12.50 to £15 an hour')).toBeTruthy();
});

it('does not tell other members how many applied, nor list skills', () => {
  const ui = show();
  expect(ui.queryByText(/applica/i)).toBeNull();
  expect(ui.queryByText('pruning')).toBeNull();
  expect(ui.queryByTestId('job-state')).toBeNull();
});

it('names the organisation rather than the person, and says Remote rather than a place', () => {
  const ui = show({ organization: { id: 2, name: 'Green Fingers', logo_url: null }, is_remote: true });
  expect(ui.getByText('Green Fingers')).toBeTruthy();
  expect(ui.queryByText('Ann')).toBeNull();
  expect(ui.getByText('Paid · Part time · Remote')).toBeTruthy();
});

it('says the time credits of a timebank job', () => {
  const ui = show({ type: 'timebank', salary_min: null, salary_max: null, time_credits: 1 });
  expect(ui.getByText('1 time credit')).toBeTruthy();
});

it('marks what the member applied to, saved, or withdrew from', () => {
  expect(spoken(show({ is_saved: true, has_applied: true, application_status: 'shortlisted' }))).toMatch(/Applied\. Saved$/);
  // 🔴 The server still says `has_applied` after a withdrawal.
  const withdrawn = show({ has_applied: true, application_status: 'withdrawn' });
  expect(withdrawn.getByText('Withdrawn')).toBeTruthy();
  expect(withdrawn.queryByText('Applied')).toBeNull();
});

it('says that a saved job is no longer open, without a closing date', () => {
  const ui = show({ is_saved: true, status: 'filled' });
  expect(ui.getByText('Filled')).toBeTruthy();
  expect(ui.queryByText(/Closes/)).toBeNull();
});

it.each<[string, Partial<JobVacancy>]>([
  ['Live', {}],
  ['Draft', { status: 'draft' }],
  ['Waiting for approval', { status: 'draft', moderation_status: 'pending_review' }],
  ['Closed', { status: 'closed', moderation_status: 'approved' }],
  ['Expired', { deadline: '2026-01-15 00:00:00', applications_close_at: '2026-01-16T00:00:00+00:00', accepting_applications: false }],
])('shows the owner that a job is: %s', (label, extra) => {
  const ui = show(extra, { variant: 'own' });
  expect(ui.getByText(label)).toBeTruthy();
  expect(ui.getByText('3 applicants')).toBeTruthy();
  expect(ui.queryByText('Ann')).toBeNull();
  expect(spoken(ui)).toContain(`Gardener. ${label}. 3 applicants. Paid`);
});

it('tells the owner why a job was not approved, and nobody else', () => {
  const refused = { status: 'closed', moderation_status: 'rejected', moderation_notes: 'No pay is given.', applications_count: 0 } as const;
  const ui = show(refused, { variant: 'own' });
  expect(ui.getByText('Not approved')).toBeTruthy();
  expect(ui.getByText('Reason: No pay is given.')).toBeTruthy();
  expect(ui.getByText('No applicants yet')).toBeTruthy();
  expect(show(refused).queryByText(/No pay is given/)).toBeNull();
});

it('draws a changed job again', () => {
  const ui = show();
  ui.rerender(<JobCard job={job({ is_saved: true })} onPress={jest.fn()} />);
  expect(ui.getByText('Saved')).toBeTruthy();
});

it('has words for every status of an application, an interview and an offer', () => {
  expect(render(<JobStatusChip status="shortlisted" />).getByText('Shortlisted')).toBeTruthy();
  expect(render(<JobStatusChip status="on_hold" />).getByText('Status unknown')).toBeTruthy();
  expect(render(<JobStatusChip status="declined" label="Declined" />).getByText('Declined')).toBeTruthy();
});
