// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { createInstance } from 'i18next';

import en from '@/locales/en/jobs.json';
import type { JobVacancy } from '@/lib/api/jobs';
import { applicationStatusLabel, isActiveApplication, jobOwnerActions, jobState, jobStateLabel, myApplication, statusTone, type JobState } from './state';

const i18n = createInstance({ lng: 'en', resources: { en: { jobs: en } } });
void i18n.init();
const t = i18n.getFixedT('en');

const now = new Date('2027-01-10T12:00:00Z');
const later = '2027-01-15T00:00:00.000000Z';
const before = '2027-01-05T00:00:00.000000Z';
const can = (job: Partial<JobVacancy>) => Object.entries(jobOwnerActions(job, now)).filter(([, yes]) => yes).map(([name]) => name).sort();

it.each<[string, Partial<JobVacancy>, JobState, string, string[]]>([
  ['open', { status: 'open', deadline: later, moderation_status: null }, 'live', 'Live', ['close', 'fill', 'renew']],
  ['open and approved, with no closing date', { status: 'open', deadline: null, moderation_status: 'approved' }, 'live', 'Live', ['close', 'fill']],
  ['past its closing date', { status: 'open', deadline: before }, 'expired', 'Expired', ['close', 'fill', 'renew']],
  // The server keeps a job that waits for approval as a draft.
  ['waiting for approval', { status: 'draft', deadline: later, moderation_status: 'pending_review' }, 'waiting', 'Waiting for approval', ['close']],
  ['looked at again', { status: 'open', deadline: later, moderation_status: 'flagged' }, 'waiting', 'Waiting for approval', ['close']],
  ['not approved', { status: 'closed', deadline: later, moderation_status: 'rejected' }, 'refused', 'Not approved', []],
  ['a draft', { status: 'draft', deadline: later, moderation_status: null }, 'draft', 'Draft', ['publish']],
  ['closed', { status: 'closed', deadline: later, moderation_status: 'approved' }, 'closed', 'Closed', ['fill', 'reopen']],
  ['closed, and past its closing date', { status: 'closed', deadline: before }, 'closed', 'Closed', ['fill', 'renew']],
  ['filled', { status: 'filled', deadline: later }, 'filled', 'Filled', ['reopen']],
  ['filled, and past its closing date', { status: 'filled', deadline: before }, 'filled', 'Filled', []],
])('a job that is %s', (_what, job, state, label, actions) => {
  expect(jobState(job, now)).toBe(state);
  expect(jobStateLabel(state, t)).toBe(label);
  expect(can(job)).toEqual(actions);
});

it('never calls a withdrawn application an application', () => {
  // `has_applied` is what the server sends for a withdrawn one too.
  expect(myApplication({ has_applied: true, application_status: 'withdrawn' })).toBe('withdrawn');
  expect(myApplication({ has_applied: true, application_status: 'shortlisted' })).toBe('active');
  expect(myApplication({ has_applied: true, application_status: 'accepted' })).toBe('accepted');
  expect(myApplication({ has_applied: true })).toBe('active');
  expect(myApplication({ has_applied: false, application_status: null })).toBe('none');
});

it('lets every application still being considered be withdrawn', () => {
  expect(['applied', 'pending', 'screening', 'reviewed', 'shortlisted', 'interview', 'offer'].every(isActiveApplication)).toBe(true);
  expect(['accepted', 'rejected', 'withdrawn', '', null, undefined].some(isActiveApplication)).toBe(false);
});

it('has words and a colour for every status, known or not', () => {
  expect(applicationStatusLabel('shortlisted', t)).toBe('Shortlisted');
  expect(applicationStatusLabel('applied', t)).toBe('Applied');
  expect(applicationStatusLabel('on_hold', t)).toBe('Status unknown');
  expect(applicationStatusLabel(null, t)).toBe('Status unknown');
  expect(statusTone('shortlisted')).toBe('accent');
  expect(statusTone('proposed')).toBe('warning');
  expect(statusTone('on_hold')).toBe('default');
  expect(statusTone(null)).toBe('default');
});
