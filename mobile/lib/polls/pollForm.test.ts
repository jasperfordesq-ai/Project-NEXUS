// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.
import { dayFromToday, emptyPollForm, endDateProblem, shiftDay, wordsProblem } from './pollForm';

describe('poll form', () => {
  it('starts with an end date 14 days ahead', () => {
    expect(emptyPollForm().endDate).toBe(dayFromToday(14));
    expect(dayFromToday(14, new Date(2026, 11, 22, 23, 30))).toBe('2027-01-05');
  });

  it('counts days across a clock change', () => {
    expect(shiftDay('2027-03-27', 2)).toBe('2027-03-29');
    expect(shiftDay('2026-10-24', 2)).toBe('2026-10-26');
  });

  it('allows today and no end date, but not yesterday or more than a year', () => {
    expect(endDateProblem(null)).toBeNull();
    expect(endDateProblem(dayFromToday(0))).toBeNull();
    expect(endDateProblem(dayFromToday(-1))).toEqual({ key: 'pollsScreen.endDatePast' });
    expect(endDateProblem(dayFromToday(400))).toEqual({ key: 'pollsScreen.endDateTooFar' });
  });

  it('needs a question and two different options', () => {
    const form = { ...emptyPollForm(), question: 'Which?', options: ['A', 'B', ''] };
    expect(wordsProblem(form)).toBeNull();
    expect(wordsProblem({ ...form, question: ' ' })).toEqual({ key: 'pollsScreen.createQuestionRequired' });
    expect(wordsProblem({ ...form, options: ['A', ' '] })).toEqual({ key: 'pollsScreen.createOptionsRequired' });
    expect(wordsProblem({ ...form, options: ['A', 'a '] })).toEqual({ key: 'pollsScreen.duplicateOptions' });
  });
});
