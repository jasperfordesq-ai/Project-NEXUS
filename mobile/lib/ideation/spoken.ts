// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/** The parts of a card as sentences for a screen reader; one that already ends in ? or ! gets no full stop. */
export function spoken(parts: (string | null | undefined | false)[]): string {
  return parts
    .filter((part): part is string => Boolean(part))
    .reduce((said, part) => (said ? `${said}${/[.!?…]$/.test(said) ? '' : '.'} ${part}` : part), '');
}
