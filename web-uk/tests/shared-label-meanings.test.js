// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

/**
 * "Post" and "Apply" each mean two things in English and need two words in most other
 * languages. Until 24 December 2026 one text served both: German members pressed a button
 * called "Beitrag" (a post) to publish, and Irish members pressed "Submit an application"
 * to filter their saved items.
 */

const { SUPPORTED_LOCALES, createTranslator } = require('../src/lib/localization');

const PAIRS = [
  ['the button that publishes', 'actions.post', "the title of a post's own page", 'feed_t1.permalink_title'],
  ['the button that uses a filter or code', 'actions.apply', 'the button that applies to volunteer', 'volunteering.apply_button']
];

describe('English labels that mean two things', () => {
  it.each(SUPPORTED_LOCALES.filter((locale) => locale !== 'en'))('have two different words in %s', (locale) => {
    const t = createTranslator(locale);
    for (const [, first, , second] of PAIRS) {
      for (const key of [first, second]) {
        expect(t(key)).toBeTruthy();
        expect(t(key)).not.toContain(key);
      }
      expect(t(first)).not.toBe(t(second));
    }
  });

  it.each(PAIRS)('%s (%s) and %s (%s) read the same in English', (_one, first, _two, second) => {
    const t = createTranslator('en');
    expect(t(first)).toBe(t(second));
  });
});
