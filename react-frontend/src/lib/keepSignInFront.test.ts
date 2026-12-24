// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { afterEach, describe, expect, it } from 'vitest';
import { keepSignInFront } from './keepSignInFront';

const LEFT_TO_RIGHT_MARK = '\u200E';

describe('keepSignInFront', () => {
  const pageDirection = document.documentElement.dir;
  afterEach(() => { document.documentElement.dir = pageDirection; });

  it('marks a signed amount on a right-to-left page, so "+3" is not drawn as "3+"', () => {
    document.documentElement.dir = 'rtl';
    expect(keepSignInFront('+3س')).toBe(`${LEFT_TO_RIGHT_MARK}+3س`);
    expect(keepSignInFront(-9.5)).toBe(`${LEFT_TO_RIGHT_MARK}-9.5`);
  });

  it('adds nothing to an amount without a sign', () => {
    document.documentElement.dir = 'rtl';
    expect(keepSignInFront(12.5)).toBe('12.5');
    expect(keepSignInFront('لا شيء')).toBe('لا شيء');
  });

  it.each(['ltr', ''])('leaves every amount as it was when the page direction is "%s"', (dir) => {
    document.documentElement.dir = dir;
    expect(keepSignInFront('+3h')).toBe('+3h');
    expect(keepSignInFront(-9.5)).toBe('-9.5');
  });
});
