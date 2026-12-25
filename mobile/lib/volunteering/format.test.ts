// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { formatDay, formatMoneyTotal, formatShiftTime, hasEnded, hasStarted, parseDay } from './format';

jest.mock('@/lib/utils/dateLocale', () => ({ dateLocale: () => 'en-GB' }));

describe('volunteering dates', () => {
  it('reads a stored day as that day, wherever the phone is', () => {
    // Midnight UTC is still the day before in New York, and the role was shown a day early.
    expect(parseDay('2031-01-04T00:00:00Z')?.getDate()).toBe(4);
    expect(formatDay('2031-01-04')).toBe('4 Jan 2031');
    expect(formatDay('nonsense')).toBeNull();
    expect(formatDay(null)).toBeNull();
  });

  it('keeps a role open for the whole of its last day', () => {
    const day = (hour: number, date = 4) => new Date(2027, 0, date, hour).getTime();
    expect(hasEnded({ end_date: '2027-01-04' }, day(23))).toBe(false);
    expect(hasEnded({ end_date: '2027-01-04' }, day(0, 5))).toBe(true);
    expect(hasEnded({ end_date: null }, day(0))).toBe(false);
  });

  it('counts a shift as started from its first minute, and never without a start', () => {
    const start = new Date('2027-01-04T10:00:00Z').getTime();
    expect(hasStarted({ start_time: '2027-01-04T10:00:00Z' }, start - 1)).toBe(false);
    expect(hasStarted({ start_time: '2027-01-04T10:00:00Z' }, start)).toBe(true);
    expect(hasStarted({ start_time: null }, start)).toBe(false);
  });

  it('names the day of the week on a shift', () => {
    const shift = { start_time: new Date(2031, 0, 8, 10).toISOString(), end_time: new Date(2031, 0, 8, 15).toISOString() };
    expect(formatShiftTime(shift)).toMatch(/^Wed,? 8 Jan 2031 · 10:00–15:00$/);
    expect(formatShiftTime(null)).toBeNull();
  });
});

describe('volunteering money', () => {
  it('🔴 adds up each currency on its own', () => {
    expect(formatMoneyTotal([{ amount: '12.35', currency: 'GBP' }, { amount: 2, currency: 'gbp' }], 'EUR')).toBe('£14.35');
    expect(formatMoneyTotal([{ amount: 1, currency: 'GBP' }, { amount: 2, currency: 'EUR' }])).toBe('£1.00 + €2.00');
    expect(formatMoneyTotal([], 'GBP')).toBe('£0.00');
    // Not known: a plain number, never a guessed currency.
    expect(formatMoneyTotal([{ amount: 3 }])).toBe('3.00');
  });
});
