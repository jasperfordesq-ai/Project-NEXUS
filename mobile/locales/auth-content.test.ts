// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const english = require('./en/auth.json') as Record<string, unknown>;
const irish = require('./ga/auth.json') as Record<string, unknown>;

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

describe('mobile Irish authentication locale content', () => {
  it('does not fall back to English', () => {
    const englishFlat = flatten(english);
    const irishFlat = flatten(irish);

    for (const [path, englishValue] of englishFlat) {
      expect(irishFlat.get(path)).toBeDefined();
      expect(irishFlat.get(path)).not.toBe(englishValue);
    }
  });
});

describe.each(['de', 'es', 'fr', 'ga', 'it', 'pt'])('mobile authentication words in %s', (language) => {
  it('has every one that English has', () => {
    const translated = flatten(require(`./${language}/auth.json`));

    expect([...flatten(english).keys()].filter((path) => !translated.get(path)?.trim())).toEqual([]);
  });
});

// The sign-up screen tells people to look for this button in their invitation email, so it
// has to call it what the email calls it.
describe.each(['en', 'de', 'es', 'fr', 'ga', 'it', 'pt'])('the invitation email in %s', (language) => {
  it('is recognised by the words on its own button', () => {
    const { invitedBody, invitedBodyCode } = require(`./${language}/auth.json`).register;
    const button = require(`../../lang/${language}/emails.json`).account_invitation.cta;

    expect(invitedBody).toContain(button);
    expect(invitedBodyCode).toContain(button);
  });
});
