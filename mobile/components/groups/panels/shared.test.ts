// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

jest.mock('@/lib/utils/dateLocale', () => ({ dateLocale: () => 'de-DE' }));

import { formatMonth } from './shared';

it('writes a month in words in the member’s language, and leaves anything else alone', () => {
  expect(formatMonth('2026-06')).toBe('Juni 2026');
  expect(formatMonth('2026-01')).toBe('Januar 2026');
  expect(formatMonth('2026-13')).toBe('2026-13');
});
