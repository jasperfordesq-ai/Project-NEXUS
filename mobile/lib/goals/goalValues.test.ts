// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import type { Goal } from '@/lib/api/goals';
import { dayFromToday } from '@/lib/polls/pollForm';
import { goalPercent, goalStatus, isOverdue, progressText } from './goalValues';

const goal = (over: Record<string, unknown>) => ({ id: 1, title: 'A', status: 'active', target_value: '9.00', current_value: '5.00', ...over }) as unknown as Goal;
const t = (key: string, options?: Record<string, unknown>) => (key === 'percent' ? `${options?.percent}%` : `${options?.current} of ${options?.target}`);

describe('goal values', () => {
  it('shows the numbers without a unit, because the member chose what to count', () => {
    expect(progressText(goal({}), t)).toBe('5 of 9 · 55%');
  });

  it('shows only the percentage for a goal with no target of its own', () => {
    expect(progressText(goal({ target_value: '100.00', current_value: '40.00' }), t)).toBe('40%');
  });

  it('never rounds an unfinished goal up to 100%', () => {
    expect(goalPercent(goal({ target_value: 1000, current_value: 999.9, progress_percentage: 99.99 }))).toBe(99);
    expect(goalPercent(goal({ progress_percentage: 140 }))).toBe(100);
  });

  it('treats the older word "achieved" as completed', () => {
    expect(goalStatus(goal({ status: 'achieved' }))).toBe('completed');
  });

  it('is overdue from the day after, and only while active', () => {
    expect(isOverdue(goal({ deadline: dayFromToday(0) }))).toBe(false);
    expect(isOverdue(goal({ deadline: `${dayFromToday(-1)}T00:00:00.000000Z` }))).toBe(true);
    expect(isOverdue(goal({ deadline: dayFromToday(-1), status: 'completed' }))).toBe(false);
  });
});
