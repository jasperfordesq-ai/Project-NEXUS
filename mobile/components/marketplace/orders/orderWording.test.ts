// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { createInstance } from 'i18next';

import de from '@/locales/de/marketplace.json';
import { timeCreditsText } from './orderWording';

jest.mock('@/lib/utils/dateLocale', () => ({ dateLocale: () => 'de-DE' }));

it('writes what a helper is paid with the decimal mark of the language', async () => {
  const i18n = createInstance();
  await i18n.init({ lng: 'de', defaultNS: 'marketplace', resources: { de: { marketplace: de } } });
  expect(timeCreditsText(1.5, i18n.t)).toBe('1,5 Zeitguthaben');
});
