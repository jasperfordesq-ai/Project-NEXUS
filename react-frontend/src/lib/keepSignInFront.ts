// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** Unicode's invisible left-to-right mark; Intl puts it before a sign in Arabic too. */
const LEFT_TO_RIGHT_MARK = '\u200E';

/**
 * A signed amount ("+3", "-2.5h") with its sign in front of the number.
 *
 * A plus or minus has no direction of its own, so on a right-to-left page "-2" is
 * drawn as "2-". The mark holds it in place. Left-to-right pages, and amounts
 * without a sign, get exactly the text they were given.
 */
export function keepSignInFront(amount: string | number): string {
  const text = String(amount);
  return document.documentElement.dir === 'rtl' && /^[+-]/.test(text) ? LEFT_TO_RIGHT_MARK + text : text;
}
