// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { createInstance } from 'i18next';

import en from '@/locales/en/jobs.json';
import { jobPayLabel, offerPayLabel, timeCreditsLabel } from './pay';

const i18n = createInstance({ lng: 'en', resources: { en: { jobs: en } }, interpolation: { escapeValue: false } });
void i18n.init();
const t = i18n.getFixedT('en');
/** The server sends amounts as numbers in one answer and as text in another. */
const paid = (extra: object = {}) => ({
  type: 'paid' as const, salary_min: null, salary_max: null, salary_type: null, salary_currency: 'GBP', salary_negotiable: false, time_credits: null, ...extra,
});

it.each([
  ['a range, never rounded', { salary_min: 12.5, salary_max: 15.75, salary_type: 'hourly' }, '£12.50 to £15.75 an hour'],
  ['thousands in full', { salary_min: 30500, salary_max: 34999, salary_type: 'annual' }, '£30,500 to £34,999 a year'],
  ['the lowest pay only', { salary_min: 2000, salary_type: 'monthly' }, 'From £2,000 a month'],
  ['the highest pay only', { salary_max: 40000, salary_type: 'annual' }, 'Up to £40,000 a year'],
  ['one amount once', { salary_min: 15, salary_max: 15, salary_type: 'hourly' }, '£15 an hour'],
  ['no period when none was given', { salary_min: 200, salary_max: 200 }, '£200'],
  ['open to talk about', { salary_min: 12, salary_max: 15, salary_type: 'hourly', salary_negotiable: true }, '£12 to £15 an hour, negotiable'],
  ['nothing but open to talk about', { salary_negotiable: true }, 'Pay is negotiable'],
  ['amounts sent as text', { salary_min: '12.00', salary_max: '15.50', salary_type: 'hourly' }, '£12 to £15.50 an hour'],
  ['pay that was not stated', {}, null],
  ['a period this app does not know', { salary_min: 90, salary_max: 90, salary_type: 'daily' }, '£90'],
])('says %s', (_what, job, expected) => {
  expect(jobPayLabel(paid(job as object), t)).toBe(expected);
});

it('uses the job’s own money, then the community’s, and never assumes euro', () => {
  expect(jobPayLabel(paid({ salary_min: 10, salary_currency: 'USD' }), t, 'GBP')).toBe('From US$10');
  expect(jobPayLabel(paid({ salary_min: 10, salary_currency: null }), t, 'GBP')).toBe('From £10');
  expect(jobPayLabel(paid({ salary_min: 10, salary_currency: ' ' }), t, 'GBP')).toBe('From £10');
  expect(jobPayLabel(paid({ salary_min: 10, salary_currency: null }), t)).toBe('From 10');
  expect(jobPayLabel(paid({ salary_min: 10, salary_currency: 'POUNDS' }), t)).toBe('From POUNDS 10');
});

it('says time credits for a timebank job, and nothing for a voluntary one', () => {
  expect(jobPayLabel(paid({ type: 'timebank', time_credits: 3, salary_min: 10 }), t)).toBe('3 time credits');
  expect(timeCreditsLabel('1.00', t)).toBe('1 time credit');
  expect(timeCreditsLabel(2.5, t)).toBe('2.5 time credits');
  expect(timeCreditsLabel(0, t)).toBeNull();
  expect(jobPayLabel(paid({ type: 'volunteer', salary_min: 10, salary_negotiable: true }), t)).toBeNull();
});

it('says what an offer pays, or nothing when it names no amount', () => {
  expect(offerPayLabel({ salary_offered: '30000.00', salary_type: 'annual', salary_currency: 'EUR' }, t, 'GBP')).toBe('€30,000 a year');
  expect(offerPayLabel({ salary_offered: '12.50', salary_type: 'hourly', salary_currency: null }, t, 'GBP')).toBe('£12.50 an hour');
  expect(offerPayLabel({ salary_offered: null, salary_type: 'hourly', salary_currency: 'EUR' }, t)).toBeNull();
});
