// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const DAY_MS = 86_400_000;

/** Days since that week's Monday. */
const sinceMonday = (date: Date) => (date.getUTCDay() + 6) % 7;
const toDay = (time: number) => new Date(time).toISOString().slice(0, 10);

/** The Monday of a year and ISO week run together: 202652 is "2026-12-21". */
export function mondayOfWeek(week: number | string): string {
  const year = Math.floor(Number(week) / 100);
  // 4 January is always in the first week.
  const first = new Date(Date.UTC(year, 0, 4));
  return toDay(first.getTime() + ((Number(week) % 100 - 1) * 7 - sinceMonday(first)) * DAY_MS);
}

/** Adds up a count for each day into one for each week, named by its Monday. */
export function countByWeek(days: { date: string; count: number }[]): { monday: string; count: number }[] {
  const weeks = new Map<string, number>();
  for (const { date, count } of days) {
    const day = new Date(`${date.slice(0, 10)}T00:00:00Z`);
    const monday = toDay(day.getTime() - sinceMonday(day) * DAY_MS);
    weeks.set(monday, (weeks.get(monday) ?? 0) + Number(count));
  }
  return [...weeks].map(([monday, count]) => ({ monday, count }));
}
