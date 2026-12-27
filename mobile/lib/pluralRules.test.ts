// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * 🔴 The engine on a phone (Hermes) has no `Intl.PluralRules`; Node, which runs these
 * tests, does. Until 27 December 2026 every other test therefore passed for Irish wording
 * a phone never showed: "3 uair" and "7 ball" for "3 huaire" and "7 mball". These tests
 * take the engine's own rules away first, so they see what a member sees.
 */

import fs from 'fs';
import path from 'path';
import type { i18n as I18n } from 'i18next';

import { PhonePluralRules, installPluralRules } from './pluralRules';

const LOCALES_DIR = path.resolve(__dirname, '..', 'locales');
const engineRules = Intl.PluralRules;
const intl = Intl as unknown as { PluralRules?: unknown };

function removeEngineRules() { intl.PluralRules = undefined; }
afterEach(() => { intl.PluralRules = engineRules; });

type Catalogue = Record<string, string>;
function flatten(value: object, prefix = '', out: Catalogue = {}): Catalogue {
  for (const [key, child] of Object.entries(value)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (typeof child === 'string') out[name] = child;
    else if (child && typeof child === 'object' && !Array.isArray(child)) flatten(child as object, name, out);
  }
  return out;
}

const irish: Record<string, Catalogue> = Object.fromEntries(
  fs.readdirSync(path.join(LOCALES_DIR, 'ga')).filter((name) => name.endsWith('.json'))
    .map((name) => [name.slice(0, -5), flatten(JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'ga', name), 'utf8')))]),
);
/** Every phrase that has a form of its own for some number: `namespace`, `key`. */
const counted = Object.entries(irish).flatMap(([ns, catalogue]) =>
  [...new Set(Object.keys(catalogue)
    .map((key) => /^(.*)_(?:one|two|few|many|other)$/.exec(key)?.[1])
    .filter((key): key is string => key !== undefined))].map((key) => ({ ns, key })));

/** The app's own set-up, started the way a phone starts it. */
function startLikeAPhone(): I18n {
  removeEngineRules();
  let started!: I18n;
  jest.isolateModules(() => {
    const app = require('./i18n') as typeof import('./i18n');
    app.loadLanguage('ga');
    started = app.default;
  });
  return started;
}

describe('number wording on a phone', () => {
  it('uses the Irish form for each number', () => {
    const t = startLikeAPhone().getFixedT('ga');
    const say = (key: string) => [1, 2, 3, 6, 7, 10, 11, 20].map((count) => t(key, { count }));
    expect(say('wallet:hoursAmount')).toEqual([
      '1 uair', '2 uair', '3 huaire', '6 huaire', '7 n-uaire', '10 n-uaire', '11 uair', '20 uair']);
    expect(say('groups:members')).toEqual([
      '1 ball', '2 bhall', '3 bhall', '6 bhall', '7 mball', '10 mball', '11 ball', '20 ball']);
    // The screens that show the hours under another name pass the number as well.
    expect([2, 3, 7, 12].map((n) => t('profile:balanceLabel', { count: n, balance: n }).split(' · ')[0]))
      .toEqual(['2 uair', '3 huaire', '7 n-uaire', '12 uair']);
    expect(say('exchanges:groupExchanges.hours')).toEqual(say('wallet:hoursAmount'));
  });

  it('never falls back to English for a counted Irish phrase', () => {
    const t = startLikeAPhone().getFixedT('ga');
    const strays = counted.flatMap(({ ns, key }) => [0, 1, 1.5, 2, 3, 7, 11]
      .filter((count) => t(`${ns}:${key}`, { count, returnDetails: true }).usedLng !== 'ga')
      .map((count) => `${ns}:${key} (${count})`));
    expect(counted.length).toBeGreaterThan(200);
    expect(strays).toEqual([]);
  });

  it('leaves every other language with one form for 1 and one for the rest', () => {
    for (const language of ['en', 'de', 'fr', 'it', 'pt', 'es']) {
      const rules = new PhonePluralRules(language);
      expect([0, 1, 1.5, 2, 3, 7, 11, 1_000_000].map((n) => rules.select(n)))
        .toEqual(['other', 'one', 'other', 'other', 'other', 'other', 'other', 'other']);
      expect(rules.resolvedOptions().pluralCategories).toEqual(['one', 'other']);
    }
  });
});

describe('the Irish rule', () => {
  it('agrees with the standard one', () => {
    const numbers = [...Array(121).keys(), 0.5, 1.5, 2.5, 7.25, 1000, 1_000_000, -1, -2, -3, -7, -11, -1.5];
    for (const locale of ['ga', 'ga-IE']) {
      for (const type of ['cardinal', 'ordinal'] as const) {
        const ours = new PhonePluralRules(locale, { type });
        const standard = new engineRules(locale, { type });
        expect(numbers.map((n) => ours.select(n))).toEqual(numbers.map((n) => standard.select(n)));
        expect([...ours.resolvedOptions().pluralCategories].sort())
          .toEqual([...standard.resolvedOptions().pluralCategories].sort());
      }
    }
  });

  it('steps aside for an engine that has rules of its own', () => {
    installPluralRules();
    expect(Intl.PluralRules).toBe(engineRules);
    removeEngineRules();
    installPluralRules();
    expect(Intl.PluralRules).toBe(PhonePluralRules);
  });
});

describe('Irish counted phrases', () => {
  const SOFTENED = /^(?:[bcdfgmpt](?!h)|s(?=[aeiouáéíóúlnr]))/;
  const ECLIPSED: Record<string, string> = { b: 'mb', c: 'gc', d: 'nd', f: 'bhf', g: 'ng', p: 'bp', t: 'dt' };
  /** Words after a number that are not the thing being counted ("5 ag freastal"). */
  const NOT_COUNTED = /^(?:ag|a|as|do|cláraithe|roghnaithe|déanta|gníomhach|liostaithe|thar|fágtha|le|de|is|agus|san)$/;
  /** The first thing counted: `{{count}}` when there is one, else whichever value has a word after it. */
  const wordAfterNumber = (text: string) =>
    (/\{\{count\}\} ([^\s.,;:()?{}]+)/.exec(text) ?? /\{\{\w+\}\} ([^\s.,;:()?{}]+)/.exec(text))?.[1];
  const standard: Record<string, [string, string, string]> = {
    uair: ['uair', 'huaire', 'n-uaire'], bliain: ['bhliain', 'bliana', 'mbliana'],
  };
  const formsOf = (word: string): [string, string, string] => {
    if (standard[word]) return standard[word];
    const soft = SOFTENED.test(word) ? `${word[0]}h${word.slice(1)}` : word;
    const eclipsed = /^[aeiouáéíóú]/.test(word) ? `n-${word}` : ECLIPSED[word[0]] ? ECLIPSED[word[0]] + word.slice(1) : word;
    return [soft, soft, eclipsed];
  };

  it('soften the noun after 2 to 6 and eclipse it after 7 to 10', () => {
    let checked = 0;
    const wrong: string[] = [];
    for (const { ns, key } of counted) {
      const catalogue = irish[ns];
      const rest = catalogue[`${key}_other`] ?? catalogue[key];
      const noun = wordAfterNumber(rest);
      if (!noun || NOT_COUNTED.test(noun)) continue;
      checked += 1;
      const expected = formsOf(noun);
      ['_two', '_few', '_many'].forEach((suffix, index) => {
        const shown = wordAfterNumber(catalogue[key + suffix] ?? catalogue[key]);
        if (shown !== expected[index]) wrong.push(`${ns}:${key}${suffix} says "${shown}", not "${expected[index]}"`);
      });
    }
    expect(checked).toBeGreaterThan(150);
    expect(wrong).toEqual([]);
  });

  it('are never a number and a changing noun with only one form', () => {
    // Limits far above ten, where the general form is always the right one.
    const alwaysAboveTen = ['common:memberReport.detailsCount', 'common:memberReport.detailsTooLong',
      'groups:create.nameLengthMax', 'groups:create.descriptionLengthMax', 'groups:create.locationLengthMax',
      'home:pollsScreen.charCount', 'members:profile.thanksTooLong', 'events:create.recurrenceValidation'];
    const CHANGING = /\{\{\w+\}\} (?:uair|creidmheas|carachtar|ball|ceist|grianghraf|iarracht|suaitheantas|imeacht|duine|postáil|cuireadh|toradh|áit|pictiúr|pointe|comhad)(?![a-záéíóú])/;
    const PLURAL = /\{\{\w+\}\} (?:creidmheasanna|carachtair|baill|ceisteanna|grianghraif|imeachtaí|daoine|cuirí|cuairteanna|áiteanna)(?![a-záéíóú])/;
    const found = Object.entries(irish).flatMap(([ns, catalogue]) => Object.entries(catalogue)
      .filter(([key, text]) => PLURAL.test(text)
        || (CHANGING.test(text) && !/_(?:one|two|few|many|other)$/.test(key) && !(`${key}_many` in catalogue)))
      .map(([key]) => `${ns}:${key}`));
    expect(found.sort()).toEqual(alwaysAboveTen.sort());
  });

  it('keep every value the general form shows', () => {
    const values = (text: string) => (text.match(/\{\{\s*\w+\s*\}\}/g) ?? []).sort();
    const broken = counted.flatMap(({ ns, key }) => {
      const general = irish[ns][`${key}_other`] ?? irish[ns][key];
      return ['_one', '_two', '_few', '_many'].map((suffix) => key + suffix)
        .filter((form) => form in irish[ns] && values(irish[ns][form]).join() !== values(general).join())
        .map((form) => `${ns}:${form}`);
    });
    expect(broken).toEqual([]);
  });

  it('say the same whichever name the general form is stored under', () => {
    // A phone used `_other`; with the rules in place a missing form uses the bare name.
    const differing = counted.filter(({ ns, key }) => key in irish[ns] && `${key}_other` in irish[ns]
      && irish[ns][key] !== irish[ns][`${key}_other`]).map(({ ns, key }) => `${ns}:${key}`);
    expect(differing).toEqual([]);
  });
});
