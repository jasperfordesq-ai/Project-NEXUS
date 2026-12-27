// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { createInstance } from 'i18next';

import en from '@/locales/en/jobs.json';
import { interviewFacts, interviewHasPassed, interviewWhen, jobClosingLabel, jobDay, jobHasClosed } from './dates';

const i18n = createInstance({ lng: 'en', resources: { en: { jobs: en } }, interpolation: { escapeValue: false } });
void i18n.init();
const t = i18n.getFixedT('en');

describe('a closing date', () => {
  it('is the same day in every time zone', () => {
    // 🔴 A test runs in one zone, so it also checks how the day is asked for. West of London,
    // midnight UTC is still the evening before.
    const format = jest.spyOn(Intl, 'DateTimeFormat');
    expect(jobDay('2027-01-15T00:00:00.000000Z')).toBe('15 Jan 2027');
    expect(format).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ timeZone: 'UTC' }));
    format.mockRestore();
    // As the lists that read the database directly send it, and as a renewed job has it.
    expect(jobDay('2027-01-15 00:00:00')).toBe('15 Jan 2027');
    expect(jobDay('2027-01-15T23:40:00Z')).toBe('15 Jan 2027');
    expect(jobDay('2027-01-15')).toBe('15 Jan 2027');
  });

  it.each([null, undefined, '', 'soon', '0000-00-00 00:00:00'])('is left out when it is %p', (value) => {
    expect(jobDay(value)).toBeNull();
    expect(jobClosingLabel({ deadline: value }, t)).toBeNull();
  });

  it('counts the whole last day', () => {
    const job = { deadline: '2027-01-15T00:00:00.000000Z' };
    expect(jobClosingLabel(job, t, new Date('2027-01-14T12:00:00Z'))).toBe('Closes 15 Jan 2027');
    expect(jobClosingLabel(job, t, new Date('2027-01-15T23:59:00Z'))).toBe('Closes today');
    expect(jobClosingLabel(job, t, new Date('2027-01-16T00:00:00Z'))).toBe('Closed on 15 Jan 2027');
  });

  it('follows the server’s own closing moment when it sends one', () => {
    const job = { deadline: '2027-01-15T00:00:00Z', applications_close_at: '2027-01-16T00:00:00+00:00' };
    expect(jobHasClosed(job, new Date('2027-01-15T23:59:59Z'))).toBe(false);
    expect(jobHasClosed(job, new Date('2027-01-16T00:00:00Z'))).toBe(true);
    expect(jobHasClosed({ deadline: null })).toBe(false);
  });
});

describe('an interview', () => {
  const interview = { scheduled_at: '2027-01-14T10:00:00+00:00', duration_mins: 60, interview_type: 'video' as const };
  const here = new Date('2027-01-14T10:00:00Z').toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' });

  it('is said in the phone’s own time, whichever way the server wrote it', () => {
    expect(interviewWhen(interview)).toContain(here);
    expect(interviewWhen(interview)).toMatch(/^\w{3},? 1[345] Jan 2027, /);
    // 🔴 Without a zone the text is UTC, not the phone's time.
    expect(interviewWhen({ scheduled_at: '2027-01-14 10:00:00' })).toBe(interviewWhen(interview));
    expect(interviewWhen({ scheduled_at: '2027-01-14T12:00:00+02:00' })).toBe(interviewWhen(interview));
    expect(interviewWhen({ scheduled_at: '' })).toBeNull();
  });

  it('says how long and what kind, and leaves out what is not known', () => {
    expect(interviewFacts(interview, t)).toBe(`${interviewWhen(interview)} · 60 minutes · Video call`);
    expect(interviewFacts({ ...interview, duration_mins: 0, interview_type: 'panel' as never }, t)).toBe(interviewWhen(interview));
  });

  it('is over when it has ended, not when it starts', () => {
    expect(interviewHasPassed(interview, new Date('2027-01-14T10:59:00Z'))).toBe(false);
    expect(interviewHasPassed(interview, new Date('2027-01-14T11:00:00Z'))).toBe(true);
  });
});
