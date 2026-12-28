// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { describe, expect, it } from 'vitest';
import { jobPayLabel, offerPayLabel } from './jobPay';

const words: Record<string, string> = {
  salary_display: '{min} – {max}', 'salary.min_only': 'From {min}', 'salary.max_only': 'Up to {max}',
  'salary.hourly': 'per hour', 'salary.annual': 'per year',
};
const t = (key: string, options: Record<string, unknown> = {}) =>
  (words[key] ?? key).replace(/\{(\w+)\}/g, (_, name: string) => String(options[name]));

describe('jobPayLabel', () => {
  it.each([
    [{ salary_min: 12.5, salary_max: 14, salary_type: 'hourly', salary_currency: 'EUR' }, '€12.50 – €14 per hour'],
    [{ salary_min: '12.50', salary_max: '12.50', salary_type: 'hourly', salary_currency: 'gbp' }, '£12.50 per hour'],
    [{ salary_min: 30000, salary_max: null, salary_type: 'annual', salary_currency: 'GBP' }, 'From £30,000 per year'],
    [{ salary_min: 0, salary_max: 20, salary_type: 'daily', salary_currency: 'GBP' }, 'Up to £20'],
    // No currency was chosen, so none is invented.
    [{ salary_min: 20, salary_max: null, salary_type: null, salary_currency: null }, 'From 20'],
    [{ salary_min: null, salary_max: 0, salary_type: 'hourly', salary_currency: 'EUR' }, null],
  ])('%j reads %s', (job, label) => {
    expect(jobPayLabel(job, t)).toBe(label);
  });
});

describe('offerPayLabel', () => {
  it('never rounds, and says nothing without an amount', () => {
    expect(offerPayLabel({ salary_offered: '14.50', salary_type: 'hourly', salary_currency: 'GBP' }, t)).toBe('£14.50 per hour');
    expect(offerPayLabel({ salary_offered: null, salary_type: 'hourly', salary_currency: 'GBP' }, t)).toBeNull();
  });
});
