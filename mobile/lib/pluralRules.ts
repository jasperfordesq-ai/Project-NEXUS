// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Which form of a phrase goes with a number, for an engine that cannot say.
 *
 * Hermes has no `Intl.PluralRules`. i18next asks it for the form, gets nothing, and quietly
 * uses one form for 1 and another for everything else. That is right for English and wrong
 * for Irish, which has five ("1 ball", "2 bhall", "3 bhall", "7 mball", "11 ball").
 *
 * Only Irish gets a rule here. The other languages keep exactly what phones have always
 * shown; a full polyfill would also change French and Portuguese ("0 publicação", which is
 * Brazilian usage), and that is a separate decision.
 *
 * 🔴 Node has the real rules, so an ordinary test cannot see a phone's behaviour. Remove
 * `Intl.PluralRules` first, as pluralRules.test.ts does.
 */

type Category = 'one' | 'two' | 'few' | 'many' | 'other';

export class PhonePluralRules {
  private readonly irish: boolean;
  private readonly ordinal: boolean;

  constructor(locale?: string, options: { type?: 'cardinal' | 'ordinal' } = {}) {
    this.irish = /^ga(?:-|$)/i.test(locale ?? '');
    this.ordinal = options.type === 'ordinal';
  }

  select(count: number): Category {
    if (count === 1) return 'one';
    if (!this.irish) return 'other';
    const size = Math.abs(count);
    if (size === 1) return 'one';
    // Five forms for "how many", but only two for "which one" (1st, 2nd).
    if (this.ordinal) return 'other';
    if (size === 2) return 'two';
    if (!Number.isInteger(size)) return 'other';
    if (size >= 3 && size <= 6) return 'few';
    if (size >= 7 && size <= 10) return 'many';
    return 'other';
  }

  resolvedOptions(): { pluralCategories: Category[] } {
    return { pluralCategories: this.irish && !this.ordinal ? ['one', 'two', 'few', 'many', 'other'] : ['one', 'other'] };
  }
}

/** Call before i18next starts. Does nothing on an engine that has its own rules. */
export function installPluralRules(): void {
  if (typeof Intl === 'undefined') return;
  const intl = Intl as unknown as { PluralRules?: unknown };
  if (typeof intl.PluralRules !== 'function') intl.PluralRules = PhonePluralRules;
}
