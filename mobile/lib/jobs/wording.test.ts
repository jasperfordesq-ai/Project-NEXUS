// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import fs from 'fs';
import path from 'path';

const LANGUAGES = ['en', 'de', 'es', 'fr', 'ga', 'it', 'pt'];
const read = (language: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../locales', language, 'jobs.json'), 'utf8'));

function texts(value: object, prefix = ''): [string, string][] {
  return Object.entries(value).flatMap(([key, child]): [string, string][] => (
    typeof child === 'string' ? [[prefix + key, child]] : texts(child, `${prefix}${key}.`)
  ));
}

it.each(LANGUAGES)('has no hidden characters and no stray spaces: %s', (language) => {
  expect(texts(read(language)).filter(([, text]) => /[\u200b-\u200d\ufeff]/.test(text) || text !== text.trim())).toEqual([]);
});

it('does not tell a shortlisted applicant that they were chosen', () => {
  // The French refusal says the application was not "retenue"; Italian "selezionata" is the winner.
  expect(read('fr').applications.status.shortlisted).toBe('Présélectionnée');
  expect(read('it').applications.status.shortlisted).toBe('Preselezionata');
  for (const language of LANGUAGES) {
    const { screening, shortlisted } = read(language).applications.status;
    expect(shortlisted.slice(0, 8)).not.toBe(screening.slice(0, 8));
  }
});

it('does not ask an Italian member who leaves the form whether to delete the job', () => {
  expect(`${read('it').create.unsavedTitle} ${read('it').create.discard}`).not.toMatch(/elimin/i);
});
