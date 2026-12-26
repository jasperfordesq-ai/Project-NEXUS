// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import fs from 'fs';
import path from 'path';

/**
 * Most of the main menu was in English for German, Spanish, French, Italian and
 * Portuguese members until 26 December 2026. `check-untranslated.mjs` skipped
 * single words until then, and a menu is nearly all single words. It counts them now.
 */

const ROOT = path.resolve(__dirname, '..');

/** The same word in both languages. */
const SAME_WORD: Record<string, string[]> = {
  de: ['podcasts:title'],
  es: ['profile:ideation', 'podcasts:title'],
  fr: ['profile:messages', 'profile:notifications', 'profile:organisations', 'podcasts:title'],
  ga: [],
  it: ['profile:account'],
  pt: ['podcasts:title'],
};

function read(locale: string, fullKey: string): unknown {
  const [namespace, key] = fullKey.split(':');
  const file = path.join(ROOT, 'locales', locale, `${namespace}.json`);
  return key.split('.').reduce<unknown>(
    (value, part) => (value as Record<string, unknown> | undefined)?.[part],
    JSON.parse(fs.readFileSync(file, 'utf8')),
  );
}

const screen = fs.readFileSync(path.join(ROOT, 'app/(tabs)/profile.tsx'), 'utf8');
const words = [
  ...[...screen.matchAll(/labelKey: '([^']+)'/g)].map((match) => match[1]),
  'discover', 'mySpace', 'federation', 'account',
].map((key) => (key.includes(':') ? key : `profile:${key}`));

describe('the main menu', () => {
  it('is read from the screen itself', () => {
    expect(words.length).toBeGreaterThan(35);
    expect(words).toContain('profile:explore');
    expect(words.every((key) => typeof read('en', key) === 'string')).toBe(true);
  });

  it.each(Object.keys(SAME_WORD))('has no English word left in %s', (locale) => {
    const english = words.filter((key) => read(locale, key) === read('en', key));

    expect(english.sort()).toEqual([...SAME_WORD[locale]].sort());
  });
});
