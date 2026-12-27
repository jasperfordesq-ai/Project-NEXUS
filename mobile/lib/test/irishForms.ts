// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const EXTRA_FORM = /_(?:one|two|few|many)$/;

/**
 * The keys of a translation, without the forms Irish needs and English does not have.
 *
 * Irish changes the word after 1, after 2 to 6 and after 7 to 10. Only a form of a phrase
 * English also has is set aside; anything else stays in the list, so it still fails a
 * comparison with the English keys. What the forms say is checked in lib/pluralRules.test.ts.
 */
export function keysWithoutIrishForms(translated: Iterable<string>, english: Iterable<string>): string[] {
  const known = new Set(english);
  return [...translated].filter((key) => {
    if (known.has(key) || !EXTRA_FORM.test(key)) return true;
    const phrase = key.replace(EXTRA_FORM, '');
    return !known.has(phrase) && !known.has(`${phrase}_other`);
  });
}
