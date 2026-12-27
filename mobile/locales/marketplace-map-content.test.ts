// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const english = require('./en/marketplace.json') as Record<string, unknown>;
const irish = require('./ga/marketplace.json') as Record<string, unknown>;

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

describe('mobile Irish marketplace map', () => {
  it('is in Irish throughout', () => {
    const englishFlat = flatten(english);
    const irishFlat = flatten(irish);
    const reviewedPaths = [...englishFlat.keys()].filter((path) => path.startsWith('map.'));

    for (const path of reviewedPaths) {
      expect(irishFlat.get(path)).toBeDefined();
      expect(irishFlat.get(path)).not.toBe(englishFlat.get(path));
    }
    expect(irishFlat.get('map.useCurrentLocation')).not.toContain('Sexusitem');
  });
});

it.each(['de', 'es', 'fr', 'ga', 'it', 'pt'])('Near me opens with real words in %s, not a stand-in', (locale) => {
  const { startTitle } = require(`./${locale}/marketplace.json`).map as { startTitle: string };
  expect(startTitle).toBeTruthy();
  expect(startTitle).not.toMatch(/placeholder/i);
  expect(startTitle).not.toBe(flatten(english).get('map.startTitle'));
});
