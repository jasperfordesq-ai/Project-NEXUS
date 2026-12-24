// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.
//
// check-i18n-question-mark-damage.test.mjs — pins which values the gate
// treats as characters-replaced-by-"?" and which it must leave alone. Every
// "damaged" sample below is a real value found in this repository on
// 2026-09-26; every "intact" sample is a real, correct translation that an
// over-eager rule would have flagged.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findDamage, scanGeneratedCopies } from '../check-i18n-question-mark-damage.mjs';

const damaged = [
  ['ar', '????? ?????? ??????????', 'Email activation'],
  ['ja', '??????', 'Email activation'],
  ['ja', 'JPEG?PNG?GIF?WebP???10 MB', 'JPEG, PNG, GIF, or WebP up to 10 MB'],
  ['de', 'Verlauf f?r {{name}}', 'History for {{name}}'],
  ['fr', "Renvoyer l?e-mail de v?rification", 'Resend verification email'],
  ['pl', 'Obraz wyr??niony', 'Featured image'],
  ['de', 'Seitenhilfe ?ffnen', 'Open page help'],
  ['pl', 'E-mail jest ju? aktywowany', 'Email is already activated'],
  ['fr', 'Activ?', 'Activated'],
  ['es', 'S?', 'Yes'],
  ['it', 'Pubblicit?', 'Advertising'],
  ['de', '{{start}}?{{end}} von {{total}}', '{{start}}–{{end}} of {{total}}'],
  ['de', 'Zertifizierungsdetails ? {{name}}', 'Certification details — {{name}}'],
  ['de', 'Ist Google Places der größte Kostentreiber? Sitzungen werden abgerechnet.',
    'Google Places is the largest cost driver — sessions are billed.'],
  ['ar', 'يمسح ؟{{title}}؟؟ لا يمكن التراجع عن هذا.', 'Delete “{{title}}”? This cannot be undone.'],
];

const intact = [
  // Japanese writes an ASCII "?" in real questions, with no space after it.
  ['ja', '「{{title}}」を削除しますか?これを元に戻すことはできません。', 'Delete “{{title}}”? This cannot be undone.'],
  // …and splits some confirmations so the suffix starts with the "?".
  ['ja', '?これにより、認証済みステータスが付与されます。', ' This will grant verified status.'],
  // Genuine questions where the English is a label, not a question.
  ['de', 'Wer hat geklickt?', 'Who clicked'],
  ['it', 'Cosa succede?', "What's on"],
  ['es', '¿Quién hizo clic?', 'Who clicked'],
  ['fr', 'Et ensuite ?  Votre demande est envoyée.', 'What happens next  Your request is sent.'],
  // URLs, query parameters and code tokens carry "?" legitimately.
  ['ar', 'https://www.youtube.com/watch?v=...', 'https://www.youtube.com/watch?v=...'],
  ['fr', 'Veuillez fournir un code de commune via ?code= ou en définir un.', 'Provide a municipality code via ?code= or set one.'],
  ['ar', 'إضافة ساعات. الجسم: user_id، hours، note?', 'Add hours. Body: user_id, hours, note?'],
  // An untranslated English question in the Arabic file is not "?" damage.
  ['ar', "We've missed you lately — would you like a warmth pass?", "We've missed you lately — would you like a warmth pass?"],
  // Arabic's own question mark.
  ['ar', 'هل تريد حذف «{{title}}»؟ لا يمكن التراجع عن هذا.', 'Delete “{{title}}”? This cannot be undone.'],
  // A dash in the English with a question mark the English also has.
  ['fr', 'Supprimer « {{title}} » ? Cette action est irréversible.', 'Delete “{{title}}”? This cannot be undone.'],
];

// The other way round: a question mark that became "%". All but the last were
// found on 2026-12-24 in lang/<locale>/govuk_alpha.php, where a bulk
// translation had put them on 2026-06-13.
const percentForQuestionMark = [
  ['de', 'Passwort vergessen%', 'Forgot your password?'],
  ['fr', 'Comment est-ce livré%', 'How is this delivered?'],
  ['es', '¿Qué hiciste%', 'What did you do?'],
  ['it', 'Sei sicuro di voler eliminare questo post% Questa operazione non può essere annullata.',
    'Are you sure you want to delete this post? This cannot be undone.'],
  ['ja', 'この投稿を削除してもよろしいですか%これを元に戻すことはできません。',
    'Are you sure you want to delete this post? This cannot be undone.'],
  // The English is a heading, so counting question marks shows nothing missing.
  ['de', 'Wer kann Ihr vollständiges Profil sehen%', 'Who can see your full profile'],
  // After a placeholder it looks just like ":percent%".
  ['pl', 'Masz pytanie dotyczące :name% Chcielibyśmy usłyszeć od ciebie.',
    "Have a question about :name? We'd love to hear from you."],
  // Made up: French puts a space before the mark, so no letter touches it.
  ['fr', 'Supprimer « :title » %', 'Delete “:title”?'],
];

const realPercentages = [
  ['de', ':percent% Übereinstimmung', ':percent% match'],
  ['it', 'Classificato tra i migliori :percentile% dei membri', 'Ranked in the top :percentile per cent of members'],
  // A plural form that English does not have.
  ['ar', '{{count}}% تطابق', undefined],
  ['de', 'Bindung %', 'Retention %'],
  ['de', '%', '%'],
  // Japanese writes no space, so here a letter does touch a real one.
  ['ja', '全体の%', '% of total'],
  ['ja', '最大時間差（%）', 'Max Hour Variance Percent'],
  // Made up: a number, in a statement where the English asks a question…
  ['ja', '合格するには80%以上が必要です。', 'What score do I need to pass?'],
  // …a question that still has its mark, the full-width one…
  ['ja', '割引（%）を設定しますか？', 'Do you want to set a discount?'],
  // …and a link whose translated subject is a word longer.
  ['fr', 'mailto:feedback@project-nexus.ie?subject=Avis%20sur%20NEXUS%20Beta',
    'mailto:feedback@project-nexus.ie?subject=NEXUS%20Beta%20feedback'],
];

for (const [locale, value, english] of damaged) {
  test(`flags damaged ${locale}: ${value}`, () => {
    assert.notDeepEqual(findDamage(value, english, locale), [], `expected damage in ${JSON.stringify(value)}`);
  });
}

for (const [locale, value, english] of percentForQuestionMark) {
  test(`flags a question mark that became "%" in ${locale}: ${value}`, () => {
    assert.notDeepEqual(findDamage(value, english, locale), [], `expected damage in ${JSON.stringify(value)}`);
  });
}

for (const [locale, value, english] of realPercentages) {
  test(`leaves a real percentage in ${locale}: ${value}`, () => {
    assert.deepEqual(findDamage(value, english, locale), []);
  });
}

for (const [locale, value, english] of intact) {
  test(`leaves intact ${locale}: ${value}`, () => {
    assert.deepEqual(findDamage(value, english, locale), []);
  });
}

// A corrected lang/ file whose copy was never refreshed still shows members the
// damage, because the accessible site reads the copy.
test('finds damage left in the accessible site\'s generated copies', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-question-marks-'));
  const write = (locale, auth) => fs.writeFileSync(
    path.join(dir, `${locale}.json`),
    JSON.stringify({ _meta: { schema: 1, locale }, namespaces: { govuk_alpha: { auth } } }),
  );
  try {
    write('en', { forgot_link: 'Forgot your password?', invited_title: 'Did you get an invitation email?' });
    write('de', { forgot_link: 'Passwort vergessen%', invited_title: 'Haben Sie eine Einladungs-E-Mail erhalten?' });
    const found = scanGeneratedCopies(dir).map(({ file, key }) => `${path.basename(file)} ${key}`);
    assert.deepEqual(found, ['de.json namespaces.govuk_alpha.auth.forgot_link']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('values without a question mark are never inspected', () => {
  assert.deepEqual(findDamage('Vereinigtes Königreich', 'United Kingdom', 'de'), []);
  assert.deepEqual(findDamage(42, 'x', 'de'), []);
});
