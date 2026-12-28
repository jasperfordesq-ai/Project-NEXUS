// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import { readFileSync } from 'fs';
import { join } from 'path';

const LANGUAGES = ['en', 'de', 'es', 'fr', 'ga', 'it', 'pt'];
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as unknown;

describe('badge wording', () => {
  // The phone's copy is the website's file. After changing one: cp it over the other.
  it.each(LANGUAGES)('is the same on the phone as on the website, in %s', (language) => {
    expect(read(join(__dirname, language, 'badge_copy.json')))
      .toEqual(read(join(__dirname, '../../react-frontend/public/locales', language, 'badge_copy.json')));
  });
});
