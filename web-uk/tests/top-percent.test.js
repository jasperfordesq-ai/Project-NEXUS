// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const { topPercent, memberTopPercent } = require('../src/lib/top-percent');

describe('the "Top N%" figure', () => {
  it.each([[90, 10], [75, 25], [10, 90], [0, 100], [100, 1], [99.7, 1]])('turns %s below into top %s', (percentile, top) => {
    expect(topPercent(percentile)).toBe(top);
  });

  it('says it for a member only in the top half', () => {
    expect(memberTopPercent(88)).toBe(12);
    expect(memberTopPercent(51)).toBe(49);
    for (const value of [50, 10, 0, null, undefined, '', 'x']) expect(memberTopPercent(value)).toBeNull();
  });
});
