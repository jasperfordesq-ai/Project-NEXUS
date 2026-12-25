// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import i18n from 'i18next';

import de from '@/locales/de/common.json';
import es from '@/locales/es/common.json';
import fr from '@/locales/fr/common.json';
import ga from '@/locales/ga/common.json';
import it_ from '@/locales/it/common.json';
import pt from '@/locales/pt/common.json';
import { formatRelativeTime } from './formatRelativeTime';

const NOW = new Date('2026-12-25T12:00:00Z');
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const HOUR = 60;
const DAY = 24 * HOUR;
const RelativeTimeFormat = Intl.RelativeTimeFormat;

describe('formatRelativeTime', () => {
  beforeAll(() => {
    for (const [language, common] of Object.entries({ de, es, fr, ga, it: it_, pt })) {
      i18n.addResourceBundle(language, 'common', common);
    }
  });
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);
    // What an Android phone has: no Intl.RelativeTimeFormat at all.
    Object.defineProperty(Intl, 'RelativeTimeFormat', { value: undefined, configurable: true, writable: true });
  });
  afterEach(async () => {
    jest.useRealTimers();
    Object.defineProperty(Intl, 'RelativeTimeFormat', { value: RelativeTimeFormat, configurable: true, writable: true });
    await i18n.changeLanguage('en');
  });

  it('reads as it always has in English', () => {
    expect([0, 5, 3 * HOUR, 2 * DAY].map((minutes) => formatRelativeTime(ago(minutes), true))).toEqual(['now', '5m', '3h', '2d']);
    expect([0, 5, 3 * HOUR, 2 * DAY].map((minutes) => formatRelativeTime(ago(minutes)))).toEqual(['just now', '5m ago', '3h ago', '2d ago']);
  });

  it.each([
    ['de', 'vor 5 Min.', '3 Std.', 'jetzt'],
    ['es', 'hace 5 min', '3 h', 'ahora'],
    ['fr', 'il y a 5 min', '3 h', 'à l’instant'],
    ['ga', '5 nóim ó shin', '3 u', 'anois'],
    ['it', '5 min fa', '3 h', 'ora'],
    ['pt', 'há 5 min', '3 h', 'agora'],
  ])('speaks %s on a phone that cannot format relative times itself', async (language, minutes, hours, now) => {
    await i18n.changeLanguage(language);
    expect(formatRelativeTime(ago(5))).toBe(minutes);
    expect(formatRelativeTime(ago(3 * HOUR), true)).toBe(hours);
    expect(formatRelativeTime(ago(0), true)).toBe(now);
  });

  it('gives a date from a week on, with the year when it is not this one', () => {
    expect(formatRelativeTime(ago(6 * DAY), true)).toBe('6d');
    expect(formatRelativeTime(ago(22 * DAY), true)).toMatch(/^3 Dec$/);
    expect(formatRelativeTime(ago(400 * DAY), true)).toMatch(/2025/);
    expect(formatRelativeTime(ago(22 * DAY))).toMatch(/2026/);
  });

  it('says now for a missing or impossible time, and for a phone clock running slow', () => {
    expect(formatRelativeTime('', true)).toBe('now');
    expect(formatRelativeTime('not a date')).toBe('just now');
    expect(formatRelativeTime(ago(-10))).toBe('just now');
  });
});
