// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { endorsementsBySkill, externalTenantId, profileDate, profileTarget, ratingSummary } from './memberProfile';

describe('whose profile an address names', () => {
  it.each([
    [undefined, { kind: 'member', id: 5 }], ['me', { kind: 'member', id: 5 }], ['12', { kind: 'member', id: 12 }], [['12', '13'], { kind: 'member', id: 12 }],
    ['ext-3-55', { kind: 'external', id: 'ext-3-55' }], ['0', { kind: 'invalid' }], ['-4', { kind: 'invalid' }], ['1.5', { kind: 'invalid' }], ['9007199254740993', { kind: 'invalid' }],
  ])('%j', (id, expected) => expect(profileTarget(id, 5)).toEqual(expected));

  it('is nobody without an account', () => expect(profileTarget(undefined, undefined)).toEqual({ kind: 'signedOut' }));
  it('finds the partner in an external number', () => {
    expect(externalTenantId('ext-3-55')).toBe('ext-3');
    expect(externalTenantId('55')).toBeNull();
  });
});

describe('what is written about them', () => {
  it('gives no rating to someone nobody has reviewed', () => {
    expect(ratingSummary({ id: 1, stats: { average_rating: 0, reviews_count: 0 } }, false)).toBeNull();
    expect(ratingSummary({ id: 1, rating: null }, false)).toBeNull();
    expect(ratingSummary({ id: 1, stats: { average_rating: 4.5, reviews_count: 2 } }, false)).toEqual({ average: 4.5, count: 2 });
    expect(ratingSummary({ id: 1, reputation_score: 4, reputation_count: 3 }, true)).toEqual({ average: 4, count: 3 });
  });

  it('writes no date rather than a wrong one', () => {
    expect(profileDate('not a date', true)).toBeNull();
    expect(profileDate(null, true)).toBeNull();
  });

  it('counts endorsements whatever the capitals, and knows the reader’s own', () => {
    const map = endorsementsBySkill([
      { id: 1, skill: { name: 'Bikes' }, endorsed_by: { id: 5 } }, { id: 2, skill: { name: ' bikes ' }, endorsed_by: { id: 6 } }, { id: 3, skill: { name: '' }, endorsed_by: { id: 6 } },
    ] as never, 5);
    expect([...map]).toEqual([['bikes', { count: 2, mine: true }]]);
  });
});
