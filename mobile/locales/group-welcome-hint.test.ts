// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import fs from 'node:fs';
import path from 'node:path';

const LANGUAGES = ['en', 'de', 'es', 'fr', 'ga', 'it', 'pt'];

/** Read from the server, so the hint can never promise a word that the welcome message leaves in place. */
const service = fs.readFileSync(path.join(__dirname, '../../app/Services/GroupWelcomeService.php'), 'utf8');

it.each(LANGUAGES)('the %s hint names only placeholders that the server fills in, the member first', (language) => {
  const groups = JSON.parse(fs.readFileSync(path.join(__dirname, language, 'groups.json'), 'utf8'));
  const named: string[] = groups.detail.automation.welcomeHint.match(/\{\w+\}/g);
  expect(named[0]).toBe('{member_name}');
  for (const placeholder of named) expect(service).toContain(`'${placeholder}'`);
});
