// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { changeLanguage } from '@/lib/i18n';
import { formatRelativeTime } from './formatRelativeTime';

const hoursAgo = (hours: number) => formatRelativeTime(new Date(Date.now() - hours * 3_600_000 - 1000).toISOString());

afterEach(() => changeLanguage('en'));

it('counts hours the Irish way', async () => {
  await changeLanguage('ga');
  expect([1, 2, 3, 7, 12].map(hoursAgo))
    .toEqual(['1 uair ó shin', '2 uair ó shin', '3 huaire ó shin', '7 n-uaire ó shin', '12 uair ó shin']);
});

it('still reads the same in English and German', async () => {
  expect([1, 3].map(hoursAgo)).toEqual(['1h ago', '3h ago']);
  await changeLanguage('de');
  expect([1, 3].map(hoursAgo)).toEqual(['vor 1 Std.', 'vor 3 Std.']);
});
