// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import i18next from 'i18next';

import en from '@/locales/en/exchanges.json';
import { listingHoursLabel } from './listingHours';

jest.mock('@/lib/utils/dateLocale', () => ({ dateLocale: () => 'en-GB' }));

const i18n = i18next.createInstance();
beforeAll(() => i18n.init({ lng: 'en', defaultNS: 'exchanges', resources: { en: { exchanges: en } }, interpolation: { escapeValue: false } }));

// The server sends hours as text ("1.00"); a card read "1.00 hr" and "2.00 hr" until 25 Dec 2026.
it.each([
  ['1.00', '1 hr'],
  ['2.00', '2 hrs'],
  ['1.50', '1.5 hrs'],
  [0.5, '0.5 hrs'],
  [2.25, '2.25 hrs'],
])('writes %p hours as "%s"', (value, expected) => {
  expect(listingHoursLabel(value, i18n.t)).toBe(expected);
});

it.each([null, undefined, 0, '0.00', ''])('has nothing to say for %p', (value) => {
  expect(listingHoursLabel(value, i18n.t)).toBeNull();
});
