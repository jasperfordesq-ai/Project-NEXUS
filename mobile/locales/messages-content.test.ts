// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * The Messages wording in the phone's seven languages: the same keys everywhere, no English left
 * in another language, and the mistakes put right on 25 December 2026 not coming back.
 */

import fs from 'fs';
import path from 'path';

import { createInstance } from 'i18next';

const LANGUAGES = ['de', 'es', 'fr', 'ga', 'it', 'pt'];

function load(language: string, namespace = 'messages'): Record<string, string> {
  const tree = JSON.parse(fs.readFileSync(path.join(__dirname, language, `${namespace}.json`), 'utf8')) as Record<string, unknown>;
  const flat: Record<string, string> = {};
  const walk = (node: Record<string, unknown>, prefix: string) => {
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string') flat[prefix + key] = value;
      else walk(value as Record<string, unknown>, `${prefix}${key}.`);
    }
  };
  walk(tree, '');
  return flat;
}

const placeholders = (value: string) => (value.match(/{{\w+}}/g) ?? []).sort();
const en = load('en');

/** Irish counts in five ways; the words after 2 to 6 and after 7 to 10 change. */
const IRISH_ONLY = /_(two|few|many)$/;

describe.each(LANGUAGES)('messages wording in %s', (language) => {
  const words = load(language);

  it('has every key, with the same placeholders', () => {
    expect(Object.keys(words).filter((key) => language !== 'ga' || !IRISH_ONLY.test(key))).toEqual(Object.keys(en));
    for (const key of Object.keys(en)) expect([key, placeholders(words[key]!)]).toEqual([key, placeholders(en[key]!)]);
  });

  it('is not English', () => {
    // Words that are the same in both languages, and strings with nothing to translate.
    const same = ['context.title', 'title', 'online', 'voice.pause', 'preview.', 'thread.photo.title', 'thread.bubbleLabel.', 'threadTitle', 'conversationCount', 'messageCount'];
    const copied = Object.keys(en).filter((key) => words[key] === en[key] && !same.some((part) => key.includes(part)));
    expect(copied).toEqual([]);
  });
});

it('does not tell a member to tap a message that cannot be tapped', () => {
  for (const language of ['en', ...LANGUAGES]) {
    expect(load(language)['errors.sendFailed']).not.toMatch(/tap|tippe|toca|toque|appuyez|tocca|tapáil/i);
  }
});

it('keeps the wording that was wrong corrected', () => {
  const wording = (key: string) => Object.fromEntries(LANGUAGES.map((language) => [language, load(language)[key]]));
  expect(wording('thread.attachments.removeLabel')).toEqual({ de: 'Entfernen', es: 'Quitar', fr: 'Retirer', ga: 'Bain', it: 'Rimuovi', pt: 'Remover' });
  expect(wording('thread.attachments.file')).toEqual({ de: 'Anhang', es: 'Archivo adjunto', fr: 'Pièce jointe', ga: 'Ceangaltán', it: 'Allegato', pt: 'Anexo' });
  const { fr, it: italian } = { fr: load('fr'), it: load('it') };
  expect(fr['empty.searchSubtitle']).toBe('Essayez un autre nom ou un autre mot du message.');
  expect(Object.values(italian).filter((value) => /coordinazione/i.test(value))).toEqual([]);
  expect(wording('archive')).toEqual({ de: 'Archivieren', es: 'Archivar', fr: 'Archiver', ga: 'Cuir sa chartlann', it: 'Archivia', pt: 'Arquivar' });
});

it('counts in Irish the way Irish counts', async () => {
  const i18n = createInstance();
  await i18n.init({ lng: 'ga', compatibilityJSON: 'v4', resources: { ga: { translation: JSON.parse(fs.readFileSync(path.join(__dirname, 'ga', 'messages.json'), 'utf8')) } } });
  const count = (key: string, number: number) => i18n.t(key, { count: number, emoji: '👍' });
  expect([1, 2, 5, 8, 11].map((number) => count('conversationCount', number)))
    .toEqual(['1 chomhrá', '2 chomhrá', '5 chomhrá', '8 gcomhrá', '11 comhrá']);
  expect([2, 7, 20].map((number) => count('list.rowLabel.unread', number)))
    .toEqual(['2 theachtaireacht gan léamh', '7 dteachtaireacht gan léamh', '20 teachtaireacht gan léamh']);
  expect(count('thread.newMessages', 3)).toBe('3 theachtaireacht nua');
  expect(count('thread.bubbleLabel.photos', 4)).toBe('4 ghrianghraf');
  expect(count('preview.photos', 9)).toBe('9 ngrianghraf');
  expect(count('thread.reactionCount', 10)).toBe('👍, 10 bhfreagra');
  expect(count('thread.charactersLeft', 7)).toBe('7 gcarachtar fágtha');
});
