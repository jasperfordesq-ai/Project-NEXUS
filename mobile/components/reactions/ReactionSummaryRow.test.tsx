// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The "👍 Anna and 4 others" line above a feed card's Like button.
 *
 * 🔴 Owner report, 21 Dec 2026, with a phone screenshot: the line read "Jy…", the
 * first name cut to two letters. The wording was already right; the LAYOUT starved it.
 *
 * The label was `flex-1`, which in React Native means "start from zero width and take
 * whatever is left over". Nothing above it gave the row a width (it sits in a
 * content-sized group in the card's stats row), so the only width left over was what
 * the 48dp minimum tap target forced on the row:
 *
 *     48dp tap-target minimum − 20dp emoji bubble − 6dp gap = 22dp  →  "Jy…"
 *
 * Every name on every card was cut, at every screen width — this was not a
 * narrow-phone bug. The label must start from its natural width and only shrink
 * (with an ellipsis) when the card genuinely runs out of room.
 *
 * jsdom has no layout engine, so the layout case below can only pin the classes that
 * produce the right layout; the real check was a screenshot on the emulator.
 */

import React from 'react';
import { render } from '@testing-library/react-native';

import type { ReactionsSummary } from '@/lib/api/feed';
import ReactionSummaryRow from './ReactionSummaryRow';

jest.mock('@/lib/hooks/useTheme', () => ({
  useTheme: () => ({ surface: '#fff', borderSubtle: '#ddd', textSecondary: '#555' }),
}));

function summary(total: number, names: (string | null)[]): ReactionsSummary {
  return {
    counts: { like: total },
    total,
    user_reaction: null,
    top_reactors: names.map((name, index) => ({ id: index + 1, name })),
  };
}

function renderRow(reactions: ReactionsSummary) {
  return render(<ReactionSummaryRow reactions={reactions} primary="#e11d48" onPress={jest.fn()} />);
}

function classesOf(node: { props: { className?: unknown } }): string[] {
  return String(node.props.className ?? '').split(/\s+/).filter(Boolean);
}

describe('ReactionSummaryRow wording (matches Facebook)', () => {
  it('shows the one person who reacted', () => {
    expect(renderRow(summary(1, ['Anna'])).getByText('Anna')).toBeTruthy();
  });

  it('names both people when exactly two reacted', () => {
    expect(renderRow(summary(2, ['Anna', 'Bob'])).getByText('Anna and Bob')).toBeTruthy();
  });

  it('shows one name and how many more for three or more', () => {
    expect(renderRow(summary(5, ['Anna', 'Bob', 'Cara'])).getByText('Anna and 4 others')).toBeTruthy();
  });

  it('says "1 other", singular, when only one name came back for two reactions', () => {
    expect(renderRow(summary(2, ['Anna'])).getByText('Anna and 1 other')).toBeTruthy();
  });

  it('falls back to a count when no names came back', () => {
    expect(renderRow(summary(3, [null])).getByText('3 reactions')).toBeTruthy();
  });

  it('draws nothing when nobody has reacted', () => {
    expect(renderRow(summary(0, [])).toJSON()).toBeNull();
  });
});

describe('ReactionSummaryRow layout', () => {
  it('gives the names their natural width instead of only the space left over', () => {
    const { getByText, getByLabelText } = renderRow(summary(5, ['Anna', 'Bob', 'Cara']));

    const label = classesOf(getByText('Anna and 4 others'));
    // `flex-1` is a zero starting width; it is exactly what cut a name to "Jy…".
    expect(label).not.toContain('flex-1');
    expect(label).not.toContain('basis-0');
    // It may still shrink and show an ellipsis when the card is genuinely full.
    expect(label).toContain('shrink');

    // The tappable row around it must be allowed to shrink too, or a long name pushes
    // the comment count off the edge of the card instead of being shortened.
    expect(classesOf(getByLabelText('See who reacted'))).toContain('shrink');
  });
});
