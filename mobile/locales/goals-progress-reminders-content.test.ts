// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const english = require('./en/goals.json') as Record<string, unknown>;
const irish = require('./ga/goals.json') as Record<string, unknown>;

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

describe('mobile Irish goals', () => {
  it('does not fall back to English', () => {
    const englishFlat = flatten(english);
    const irishFlat = flatten(irish);
    for (const [path, words] of englishFlat) {
      // A number and a percent sign are the same in both.
      if (path === 'percent') continue;
      expect([path, irishFlat.get(path)]).toEqual([path, expect.any(String)]);
      expect([path, irishFlat.get(path)]).not.toEqual([path, words]);
    }
  });
});
