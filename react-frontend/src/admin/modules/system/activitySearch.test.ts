// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import fs from 'node:fs';
import path from 'node:path';
import i18next, { type i18n } from 'i18next';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Translate } from './activityDescription';
import { activitySearch } from './activitySearch';

const LANGUAGES = ['en', 'ga', 'de', 'fr', 'it', 'pt', 'es', 'nl', 'pl', 'ja', 'ar'];
const localesDir = path.resolve(process.cwd(), 'public/locales');

let words: i18n;
/** The committed wording of one language, as the page reads it. */
const inLanguage = (language: string) => words.getFixedT(language, 'admin_system') as unknown as Translate;

/** Approve User, Delete Listing, Plan Assigned, Close Poll. */
const LOG = ['admin_approve_user', 'admin_delete_listing', 'billing.plan_assigned', 'close_poll'];

beforeAll(async () => {
  words = i18next.createInstance();
  await words.init({
    lng: 'en',
    fallbackLng: false,
    resources: Object.fromEntries(LANGUAGES.map((language) => [language, {
      admin_system: JSON.parse(fs.readFileSync(path.join(localesDir, language, 'admin_system.json'), 'utf-8')),
    }])),
  });
});

describe('activitySearch', () => {
  it('asks for nothing when the box is empty', () => {
    expect(activitySearch('', LOG, inLanguage('en'))).toEqual({});
    expect(activitySearch('   ', LOG, inLanguage('en'))).toEqual({});
  });

  it.each([
    ['en', 'Close Poll', 'close_poll'],
    ['de', 'Umfrage', 'close_poll'],
    ['ga', 'phobalbhreith', 'close_poll'],
    ['ja', '投票', 'close_poll'],
    // Stored with a dot, and named to the server as it is stored.
    ['en', 'plan assigned', 'billing.plan_assigned'],
  ])('names the action behind the words on screen (%s: %s)', (language, typed, action) => {
    expect(activitySearch(typed, LOG, inLanguage(language))).toMatchObject({ search: typed, actions: action });
  });

  it('ignores capitals, accents and spaces around the text', () => {
    const inIrish = inLanguage('ga');
    const label = inIrish('system.action.admin_approve_user');
    const plain = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    expect(plain).not.toBe(label);

    expect(activitySearch(`  ${plain.toUpperCase()} `, LOG, inIrish)).toMatchObject({ search: plain.toUpperCase(), actions: 'admin_approve_user' });
  });

  it('still sends the text when no action has it in its words, for a name or a description', () => {
    expect(activitySearch('Ada Quill', LOG, inLanguage('en'))).toMatchObject({ search: 'Ada Quill', actions: '' });
  });

  it('finds the entries shown as "Unknown action" by those words', () => {
    expect(activitySearch('unknown', [...LOG, 'never_heard_of'], inLanguage('en'))).toMatchObject({ actions: 'never_heard_of' });
  });

  it('names the actions to leave out when those are fewer', () => {
    // "l" is in all of them but Approve User.
    const asked = activitySearch('l', LOG, inLanguage('en'));
    expect(asked).toMatchObject({ search: 'l', except_actions: 'admin_approve_user' });
    expect(asked).not.toHaveProperty('actions');
  });

  it('asks for the whole log when every action has the text in its words', () => {
    expect(activitySearch('l', ['admin_delete_listing', 'close_poll'], inLanguage('en'))).toEqual({});
  });

  it.each([
    ['en', 'Created blog post', 'blog_post_created'],
    ['en', 'invite only', 'invite_only'],
    ['de', 'Entwurf', 'draft'],
  ])('names the stored codes and values behind the words of a description (%s: %s)', (language, typed, code) => {
    expect(activitySearch(typed, LOG, inLanguage(language)).codes?.split(',')).toContain(code);
  });

  it('does not take the gaps in a sentence for words', () => {
    // "Created blog post #{{id}}: {{title}}"
    expect(activitySearch('title', LOG, inLanguage('en')).codes).toBe('');
    expect(activitySearch('{{', LOG, inLanguage('en')).codes).toBe('');
  });

  // The web server refuses an address over about 8,000 characters. One letter is in most of the words.
  it.each(LANGUAGES)('keeps the web address short, whatever is typed (%s)', (language) => {
    const t = inLanguage(language);
    const labels = words.getResource(language, 'admin_system', 'system.action') as Record<string, string>;
    const everyAction = Object.keys(labels);
    const everyLetter = new Set(Object.values(labels).join('').toLowerCase());

    const longest = Math.max(...[...everyLetter].map((letter) =>
      encodeURIComponent(Object.values(activitySearch(letter, everyAction, t)).join('')).length));

    expect(everyAction.length).toBeGreaterThan(150);
    expect(longest).toBeLessThan(4000);
  });
});
