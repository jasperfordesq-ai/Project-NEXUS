// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { dateLocale } from './dateLocale';

export interface EventScheduleIdentity {
  start_at: string | null;
  end_at: string | null;
  timezone: string;
  all_day: boolean;
}

export interface FormattedEventSchedule {
  allDay: boolean;
  dateLabel: string | null;
  startDateLabel: string | null;
  endDateLabel: string | null;
  timeLabel: string | null;
  /**
   * The end time in the event's zone, or null for an all-day event or one with no end.
   * Detail screens showed only the start until 2026-09-07 (audit C/F-6): a 10:00–16:00
   * workshop read "10:00 GMT+1".
   */
  endTimeLabel: string | null;
  monthLabel: string | null;
  dayLabel: string | null;
  weekdayLabel: string | null;
}

interface ZonedDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function zonedParts(date: Date, timeZone: string): ZonedDateTimeParts {
  // locale-exempt: machine format, never displayed. 'en-CA' is chosen because
  // it yields zero-padded YYYY-MM-DD parts, which are read structurally below
  // for timezone arithmetic. A member-facing locale here would break
  // eventIsoToLocalInput / eventLocalInputToIso.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts
    .filter((part) => part.type !== 'literal')
    .map((part) => [part.type, Number(part.value)])) as Partial<ZonedDateTimeParts>;

  return {
    year: values.year ?? 0,
    month: values.month ?? 0,
    day: values.day ?? 0,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}

export function localEventTimeZone(): string {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return safeTimeZone(timeZone || 'UTC');
}

export function eventIsoToLocalInput(value: string | null | undefined, timeZone: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = zonedParts(date, timeZone);
    return `${String(parts.year).padStart(4, '0')}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  } catch {
    return '';
  }
}

export function eventLocalInputToIso(value: string, timeZone: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const desired = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
  };
  const wallClockAsUtc = Date.UTC(
    desired.year,
    desired.month - 1,
    desired.day,
    desired.hour,
    desired.minute,
  );
  let candidate = wallClockAsUtc;
  try {
    for (let iteration = 0; iteration < 3; iteration += 1) {
      const rendered = zonedParts(new Date(candidate), timeZone);
      candidate -= Date.UTC(
        rendered.year,
        rendered.month - 1,
        rendered.day,
        rendered.hour,
        rendered.minute,
      ) - wallClockAsUtc;
    }
    const roundTrip = zonedParts(new Date(candidate), timeZone);
    if (roundTrip.year !== desired.year
      || roundTrip.month !== desired.month
      || roundTrip.day !== desired.day
      || roundTrip.hour !== desired.hour
      || roundTrip.minute !== desired.minute) {
      return null;
    }

    const offsets = new Set<number>();
    for (const probe of [candidate - 36 * 60 * 60 * 1000, candidate, candidate + 36 * 60 * 60 * 1000]) {
      const rendered = zonedParts(new Date(probe), timeZone);
      offsets.add(Date.UTC(
        rendered.year,
        rendered.month - 1,
        rendered.day,
        rendered.hour,
        rendered.minute,
        rendered.second,
      ) - probe);
    }
    const candidates = new Set<number>();
    for (const offset of offsets) {
      const instant = wallClockAsUtc - offset;
      const rendered = zonedParts(new Date(instant), timeZone);
      if (rendered.year === desired.year
        && rendered.month === desired.month
        && rendered.day === desired.day
        && rendered.hour === desired.hour
        && rendered.minute === desired.minute) {
        candidates.add(instant);
      }
    }
    return candidates.size === 1 ? new Date(candidate).toISOString() : null;
  } catch {
    return null;
  }
}

export function shiftEventLocalDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function validDate(value: string | null): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Whether the runtime recognises this IANA zone name.
 *
 * Exported because `new-event.tsx` carried its own copy of this, which is how it ended up
 * with an unexempted `Intl.DateTimeFormat(undefined, …)` and failed the date-locale gate
 * (2026-09-06). One probe, one exemption, one place to correct.
 */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    // locale-exempt: validity probe for the IANA zone; output is discarded.
    new Intl.DateTimeFormat('en', { timeZone }).format(0);
    return true;
  } catch {
    return false;
  }
}

function safeTimeZone(timeZone: string): string {
  return isValidTimeZone(timeZone) ? timeZone : 'UTC';
}

export function formatEventSchedule(
  schedule: EventScheduleIdentity,
  // Defaults to the app's own locale so a caller cannot accidentally supply a
  // bare language code, which would format as US English. Production callers
  // pass nothing; tests pass an explicit tag to keep timezone assertions
  // deterministic.
  locale: string = dateLocale(),
): FormattedEventSchedule {
  const start = validDate(schedule.start_at);
  const end = validDate(schedule.end_at);
  const timeZone = safeTimeZone(schedule.timezone);
  if (!start) {
    return {
      allDay: schedule.all_day,
      dateLabel: null,
      startDateLabel: null,
      endDateLabel: null,
      timeLabel: null,
      endTimeLabel: null,
      monthLabel: null,
      dayLabel: null,
      weekdayLabel: null,
    };
  }

  // locale-exempt: `locale` is the parameter above, which defaults to
  // dateLocale(). The three formatters in this function all read it.
  const dateFormatter = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone,
  });
  const startDateLabel = dateFormatter.format(start);
  // locale-exempt: see the dateFormatter above.
  const calendarParts = new Intl.DateTimeFormat(locale, {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
    timeZone,
  }).formatToParts(start);
  const part = (type: 'month' | 'day' | 'weekday'): string | null => (
    calendarParts.find((item) => item.type === type)?.value ?? null
  );

  if (schedule.all_day) {
    // All-day end_at is exclusive. One millisecond before the boundary lands
    // on the final local calendar day even when a DST transition changes its
    // UTC offset, unlike subtracting a fixed 24 hours.
    const inclusiveEnd = end && end.getTime() > start.getTime()
      ? new Date(end.getTime() - 1)
      : null;
    const endDateLabel = inclusiveEnd ? dateFormatter.format(inclusiveEnd) : null;
    const visibleEnd = endDateLabel && endDateLabel !== startDateLabel ? endDateLabel : null;

    return {
      allDay: true,
      dateLabel: visibleEnd ? `${startDateLabel} – ${visibleEnd}` : startDateLabel,
      startDateLabel,
      endDateLabel: visibleEnd,
      timeLabel: null,
      endTimeLabel: null,
      monthLabel: part('month'),
      dayLabel: part('day'),
      weekdayLabel: part('weekday'),
    };
  }

  // locale-exempt: see the dateFormatter above.
  const timeFormatter = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
    timeZone,
  });
  const timeLabel = timeFormatter.format(start);
  const endTimeLabel = end && end.getTime() > start.getTime() ? timeFormatter.format(end) : null;

  return {
    allDay: false,
    dateLabel: startDateLabel,
    startDateLabel,
    endDateLabel: end ? dateFormatter.format(end) : null,
    timeLabel,
    endTimeLabel,
    monthLabel: part('month'),
    dayLabel: part('day'),
    weekdayLabel: part('weekday'),
  };
}

/** An event that ends the next morning is still one evening, not two days. */
const OVERNIGHT_MS = 12 * 60 * 60 * 1000;

export interface EventWhen {
  /** The day or days, in full, with the year. */
  dates: string;
  /** Start and end, or null for an all-day event and for one that runs over several days. */
  times: string | null;
  /** One short line for a card that already shows the start day on its date tile. */
  short: string | null;
}

/**
 * When an event is, as a member reads it. The time zone is named only when the event's clock
 * and the phone's differ: "10:00 GMT – 12:00 GMT" is noise to somebody in the same place.
 */
export function formatEventWhen(
  schedule: EventScheduleIdentity,
  now: Date = new Date(),
  locale: string = dateLocale(),
  phoneTimeZone: string = localEventTimeZone(),
): EventWhen | null {
  const start = validDate(schedule.start_at);
  if (!start) return null;
  const timeZone = safeTimeZone(schedule.timezone);
  const rawEnd = validDate(schedule.end_at);
  const hasEnd = rawEnd !== null && rawEnd.getTime() > start.getTime();
  // The end of an all-day event is the start of the day after.
  const end = hasEnd ? new Date(rawEnd.getTime() - (schedule.all_day ? 1 : 0)) : null;

  const day = (date: Date): string => {
    const parts = zonedParts(date, timeZone);
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const otherYear = zonedParts(start, timeZone).year !== zonedParts(now, timeZone).year;
  const differs = (['hour', 'minute', 'day'] as const)
    .some((unit) => zonedParts(start, timeZone)[unit] !== zonedParts(start, phoneTimeZone)[unit]);

  // locale-exempt: `locale` defaults to dateLocale(), here and in the two below.
  const long = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone });
  // locale-exempt: see above.
  const brief = new Intl.DateTimeFormat(locale, {
    weekday: 'short', day: 'numeric', month: 'short', timeZone, ...(otherYear ? { year: 'numeric' as const } : {}),
  });
  // locale-exempt: see above.
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone });
  // locale-exempt: see above.
  const zonedClock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', timeZone, timeZoneName: 'short' });
  const lastClock = !schedule.all_day && differs ? zonedClock : clock;

  const severalDays = end !== null && day(end) !== day(start)
    && (schedule.all_day || end.getTime() - start.getTime() > OVERNIGHT_MS);
  if (severalDays) {
    if (schedule.all_day) {
      return { dates: `${long.format(start)} – ${long.format(end)}`, times: null, short: `${brief.format(start)} – ${brief.format(end)}` };
    }
    return {
      dates: `${long.format(start)}, ${clock.format(start)} – ${long.format(end)}, ${lastClock.format(end)}`,
      times: null,
      short: `${brief.format(start)}, ${clock.format(start)} – ${brief.format(end)}, ${lastClock.format(end)}`,
    };
  }

  const times = schedule.all_day ? null
    : end ? `${clock.format(start)} – ${lastClock.format(end)}` : lastClock.format(start);
  // The tile has the day and month, but nobody would guess that it is next year.
  const short = [otherYear ? brief.format(start) : null, times].filter(Boolean).join(', ');
  return { dates: long.format(start), times, short: short || null };
}
