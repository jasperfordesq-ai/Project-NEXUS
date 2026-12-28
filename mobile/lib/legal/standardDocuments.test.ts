// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import fs from 'node:fs';
import path from 'node:path';

import { STANDARD_DOCUMENTS, standardDocumentKeys, standardLegalDocument } from './standardDocuments';

const LANGUAGES = ['en', 'ga', 'de', 'fr', 'it', 'pt', 'es'];
const ROOT = path.resolve(__dirname, '../../..');

type Tree = { [key: string]: string | Tree };

function read(file: string): Tree {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')) as Tree;
}

function flatten(tree: Tree, prefix = ''): Record<string, string> {
  return Object.entries(tree).reduce<Record<string, string>>((all, [key, value]) => {
    const full = prefix ? `${prefix}.${key}` : key;
    return typeof value === 'string' ? { ...all, [full]: value } : { ...all, ...flatten(value, full) };
  }, {});
}

const usedKeys = [...new Set(Object.values(STANDARD_DOCUMENTS).flatMap(standardDocumentKeys))].sort();

describe('standard legal documents', () => {
  it('covers every document type a community can publish', () => {
    expect(Object.keys(STANDARD_DOCUMENTS).sort()).toEqual(
      ['acceptable_use', 'accessibility', 'community_guidelines', 'cookies', 'privacy', 'terms'],
    );
  });

  // The app must never show a member different legal words from the website.
  it.each(LANGUAGES)('says exactly what the website says (%s)', (language) => {
    const app = flatten(read(`mobile/locales/${language}/legalStandard.json`));
    const website = flatten(read(`react-frontend/public/locales/${language}/legal.json`));

    expect(Object.keys(app).sort()).toEqual(usedKeys);
    expect(app).toEqual(Object.fromEntries(usedKeys.map((key) => [key, website[key]])));
  });

  it.each(LANGUAGES)('leaves no blank, key or placeholder on screen (%s)', (language) => {
    const words = flatten(read(`mobile/locales/${language}/legalStandard.json`));
    const translate = (key: string, params: Record<string, string>) =>
      words[key.replace('legalStandard:', '')].replace(/\{\{(\w+)\}\}/g, (_match, name: string) => params[name]);

    for (const type of Object.keys(STANDARD_DOCUMENTS)) {
      const document = standardLegalDocument(type, 'Test Timebank', translate);
      const texts = [document!.title, document!.subtitle, document!.updated, ...document!.blocks.map((b) => b.text)];
      expect(texts.length).toBeGreaterThan(15);
      for (const text of texts) {
        expect(text.trim()).not.toBe('');
        expect(text).not.toMatch(/[{}]|undefined|legalStandard|\.\.(?:\s|$)/);
      }
    }
  });

  it('has nothing for a type the platform does not know', () => {
    expect(standardLegalDocument('constructor', 'Test Timebank', (key) => key)).toBeNull();
  });
});
