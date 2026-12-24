// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

/**
 * The buttons that open and close the sections of the questions and help pages are made in the
 * browser by GOV.UK Frontend. It has English words of its own and uses them unless the page
 * gives it others, so "Show all sections", "Show" and "Hide" were in English in all ten other
 * languages (24 December 2026). No template holds those words, so the checks for text that is
 * not translated could not see them.
 */

const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { createTranslator } = require('../src/lib/localization');

const ROOT = path.join(__dirname, '..');
const VIEWS = path.join(ROOT, 'src', 'views');
const COMPONENT = path.join(ROOT, 'node_modules', 'govuk-frontend', 'dist', 'govuk', 'components', 'accordion', 'accordion.mjs');
const PARTIAL = 'partials/accordion-wording.njk';
const OTHER_LANGUAGES = ['ga', 'de', 'fr', 'it', 'pt', 'es', 'nl', 'pl', 'ja', 'ar'];

/** The component's own English words, by the name of the attribute that replaces them. */
function componentWords() {
  const [, block] = fs.readFileSync(COMPONENT, 'utf8').match(/Accordion\.defaults = Object\.freeze\(\{\s*i18n: \{([^}]*)\}/);
  return Object.fromEntries([...block.matchAll(/(\w+): '([^']*)'/g)]
    .map(([, name, words]) => [`data-i18n.${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`, words]));
}

function pageWords(locale) {
  const env = new nunjucks.Environment(new nunjucks.FileSystemLoader(VIEWS), { autoescape: true });
  const html = env.render(PARTIAL, { t: createTranslator(locale) });
  return Object.fromEntries([...html.matchAll(/(data-i18n\.[a-z-]+)="([^"]*)"/g)].map(([, name, words]) => [name, words]));
}

function templates(folder = VIEWS) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return templates(file);
    return entry.name.endsWith('.njk') ? [file] : [];
  });
}

describe('the buttons that open and close sections', () => {
  const english = componentWords();

  it('knows the six texts the component shows or reads out', () => {
    expect(Object.keys(english)).toHaveLength(6);
    expect(english['data-i18n.show-all-sections']).toBe('Show all sections');
  });

  it('keeps the English words as they were', () => {
    expect(pageWords('en')).toEqual(english);
  });

  it.each(OTHER_LANGUAGES)('gives the component its own words in %s', (locale) => {
    const words = pageWords(locale);
    expect(Object.keys(words).sort()).toEqual(Object.keys(english).sort());
    for (const [name, text] of Object.entries(words)) {
      expect(text).toMatch(/\S/);
      expect(text).not.toBe(english[name]);
      expect(text).not.toContain('accordion.');
    }
    // Showing and hiding must not read the same.
    expect(new Set(Object.values(words)).size).toBe(6);
  });

  // WCAG 2.5.3: someone who uses voice control says the word they can see, so the name that
  // is read out has to contain it.
  it.each(['en', ...OTHER_LANGUAGES])('reads out the word on the button in %s', (locale) => {
    const words = pageWords(locale);
    for (const action of ['show', 'hide']) {
      expect(words[`data-i18n.${action}-section-aria-label`].toLowerCase()).toContain(words[`data-i18n.${action}-section`].toLowerCase());
    }
  });

  it('gives the words to every group of sections on every page', () => {
    const tags = templates().flatMap((file) => (fs.readFileSync(file, 'utf8').match(/<[a-z]+ [^\n]*data-module="govuk-accordion"[^\n]*/g) || [])
      .map((tag) => [path.relative(VIEWS, file).replace(/\\/g, '/'), tag]));
    expect(new Set(tags.map(([file]) => file))).toEqual(new Set(['public-info/faq.njk', 'support/help.njk']));
    expect(tags.filter(([, tag]) => !tag.includes(PARTIAL))).toEqual([]);
  });
});
