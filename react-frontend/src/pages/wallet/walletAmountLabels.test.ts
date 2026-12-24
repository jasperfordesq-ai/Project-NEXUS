// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const LOCALES = ['en', 'ga', 'de', 'fr', 'it', 'pt', 'es', 'nl', 'pl', 'ja', 'ar'];

/**
 * Spanish had "{{sign}}>{{count}}h", so a member who earned 3 hours read "+>3h",
 * which looks like "more than 3 hours". Nothing belongs between sign and number.
 */
describe('signed wallet amounts', () => {
  it.each(LOCALES)('puts the sign directly before the hours (%s)', (locale) => {
    const wallet = JSON.parse(
      readFileSync(resolve(process.cwd(), `public/locales/${locale}/wallet.json`), 'utf8'),
    ) as Record<string, unknown>;
    const amounts = Object.entries(wallet).filter(([key]) => key.startsWith('signed_hours_value'));

    expect(amounts.length).toBeGreaterThanOrEqual(3);
    for (const [key, text] of amounts) {
      expect(text, `${locale} ${key}`).toMatch(/^\{\{sign\}\}\{\{count\}\}[^{}<>]*$/);
    }
  });
});
