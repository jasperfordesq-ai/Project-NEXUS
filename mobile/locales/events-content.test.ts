// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const english = require('./en/events.json') as Record<string, unknown>;
const locales = {
  de: require('./de/events.json'),
  es: require('./es/events.json'),
  fr: require('./fr/events.json'),
  ga: require('./ga/events.json'),
  it: require('./it/events.json'),
  pt: require('./pt/events.json'),
} as const;

const previouslyCopiedPaths = [
  'detail.moreAttendees',
  'detail.waitlistCount',
  'detail.onWaitlistPosition',
  'detail.joinWaitlist',
  'detail.leaveWaitlist',
  'detail.joinWaitlistError',
  'detail.leaveWaitlistError',
  'detail.eventPolls',
  'detail.pollsLoadError',
  'detail.communityMember',
  'reminders.title',
  'reminders.subtitle',
  'reminders.loadError',
  'reminders.saved',
  'reminders.error',
  'reminders.option.60',
  'reminders.option.1440',
  'reminders.option.10080',
] as const;

function flatten(value: Record<string, unknown>, prefix = ''): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, item] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      for (const [nestedPath, nestedValue] of flatten(item as Record<string, unknown>, path)) {
        result.set(nestedPath, nestedValue);
      }
    } else if (typeof item === 'string') {
      result.set(path, item);
    }
  }
  return result;
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/\{\{([^}]+)\}\}/g)].map((match) => match[1]).sort();
}

describe('mobile Events locale content', () => {
  const englishFlat = flatten(english);
  const attendancePaths = [...englishFlat.keys()].filter((path) => path === 'allDay' || path.startsWith('attendance.'));
  // Names and formats that rightly read the same in some languages.
  const mayMatchEnglish = new Set(['page.calendarGoogle', 'page.factValue']);
  const eventPagePaths = [...englishFlat.keys()].filter((path) => (
    /^(page|create\.(error|section|saved)|manage\.(group|cancelEvent|archiveEvent))/.test(path) && !mayMatchEnglish.has(path)
  ));
  const guardedPaths = [...previouslyCopiedPaths, ...attendancePaths];
  const agendaPaths = [...englishFlat.keys()].filter((path) => path.startsWith('agenda.'));
  const recurrencePaths = [...englishFlat.keys()].filter((path) => (
    path.startsWith('create.recurrence') || path.startsWith('create.revision')
  ));
  const venueAccessibilityPaths = [...englishFlat.keys()].filter((path) => (
    path.startsWith('create.venueAccessibility')
  ));
  const translatedAgendaCopy = [
    'agenda.title',
    'agenda.loading',
    'agenda.loadError',
    'agenda.retry',
    'agenda.starts',
    'agenda.ends',
    'agenda.track',
    'agenda.room',
    'agenda.speakers',
    'agenda.speakerFallback',
    'agenda.type.session',
    'agenda.type.keynote',
    'agenda.visibility.public',
    'agenda.visibility.registered',
    'agenda.visibility.staff',
    'agenda.status.cancelled',
  ] as const;

  it.each(Object.entries(locales))('%s has genuine event operations translations', (_locale, resource) => {
    const translated = flatten(resource as Record<string, unknown>);
    for (const path of guardedPaths) {
      const source = englishFlat.get(path);
      const value = translated.get(path);
      expect(source).toBeDefined();
      expect(value).toBeDefined();
      expect(value).not.toBe(source);
      expect(placeholders(value ?? '')).toEqual(placeholders(source ?? ''));
    }
  });

  it.each(Object.entries(locales))('%s has its own words for the event page and the organiser pages', (_locale, resource) => {
    const translated = flatten(resource as Record<string, unknown>);
    for (const path of eventPagePaths) {
      expect({ path, value: translated.get(path) }).not.toEqual({ path, value: undefined });
      expect({ path, value: translated.get(path) }).not.toEqual({ path, value: englishFlat.get(path) });
      expect({ path, holes: placeholders(translated.get(path) ?? '') }).toEqual({ path, holes: placeholders(englishFlat.get(path) ?? '') });
    }
  });

  it.each(Object.entries(locales))('%s preserves the complete agenda key and placeholder contract', (_locale, resource) => {
    const translated = flatten(resource as Record<string, unknown>);
    for (const path of agendaPaths) {
      const source = englishFlat.get(path);
      const value = translated.get(path);
      expect(source).toBeDefined();
      expect(value).toBeDefined();
      expect(placeholders(value ?? '')).toEqual(placeholders(source ?? ''));
    }
    for (const path of translatedAgendaCopy) {
      expect(translated.get(path)).not.toBe(englishFlat.get(path));
    }
  });

  it.each(Object.entries(locales))('%s preserves translated recurrence create and revision copy', (_locale, resource) => {
    const translated = flatten(resource as Record<string, unknown>);
    for (const path of recurrencePaths) {
      const source = englishFlat.get(path);
      const value = translated.get(path);
      expect(value).toBeDefined();
      expect(value).not.toBe(source);
      expect(placeholders(value ?? '')).toEqual(placeholders(source ?? ''));
    }
  });

  it.each(Object.entries(locales))('%s preserves translated venue-accessibility copy', (_locale, resource) => {
    const translated = flatten(resource as Record<string, unknown>);
    for (const path of venueAccessibilityPaths) {
      expect(translated.get(path)).toBeDefined();
      const naturallyIdentical = path === 'create.venueAccessibilityStatus.no'
        && (_locale === 'es' || _locale === 'it');
      if (!naturallyIdentical) expect(translated.get(path)).not.toBe(englishFlat.get(path));
    }
  });
});
