// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { DARK } from '@/lib/hooks/useTheme';
import { contrastRatio } from '@/lib/utils/color';
import { readableAccentFor } from './accentForeground';

/** HeroUI's `bg-default` in dark mode: grey buttons and the chip behind a chosen reaction. */
const DARK_BUTTON = '#27272A';

describe('the community colour used for text and icons on the page', () => {
  it.each(['#006fee', '#be123c', '#a3195b', '#15803d', '#0f766e', '#111111', '#fde047'])(
    'can be read on a dark card, and on a grey button on it, for %s', (accent) => {
      expect(contrastRatio(readableAccentFor(accent, 'dark'), DARK.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(readableAccentFor(accent, 'dark'), DARK_BUTTON)).toBeGreaterThanOrEqual(4.5);
    });

  it('is the brand colour itself in light mode, and for a value that is not a colour', () => {
    expect(readableAccentFor('#be123c', 'light')).toBe('#be123c');
    expect(readableAccentFor('teal', 'dark')).toBe('teal');
  });

  it('leaves a colour that can already be read alone, so a status word matches its icon', () => {
    for (const colour of ['#22C55E', '#F59E0B', '#51a2ff']) expect(readableAccentFor(colour, 'dark')).toBe(colour);
  });
});
