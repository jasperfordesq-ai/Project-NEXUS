// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

/**
 * Code inside an Arabic sentence. A symbol at the edge of a code word belongs to neither
 * direction, so the browser put it on the Arabic side: "/api/partner/v1" lost its slash to the
 * other end, and "<token>", "event_types[]" and "note?" were taken apart (24 December 2026).
 */

const fs = require('node:fs');
const path = require('node:path');
const nunjucks = require('nunjucks');
const { createTranslator } = require('../src/lib/localization');
const { registerTemplateFilters } = require('../src/lib/template-filters');
const developersRoutes = require('../src/routes/developers');

const VIEWS = path.join(__dirname, '..', 'src', 'views', 'developers');
const env = registerTemplateFilters(new nunjucks.Environment(null, { autoescape: true }));
const show = (text) => env.renderString('{{ text | codeInOrder }}', { text });
const kept = (text) => [...show(text).matchAll(/<bdi dir="ltr">(.*?)<\/bdi>/g)].map(([, code]) => code);

describe('code inside a right-to-left sentence', () => {
  it.each([
    ['a path', 'تبدأ بـ /api/partner/v1. كل الاستجابات', '/api/partner/v1'],
    ['a header with its value', 'بصيغة Authorization: Bearer <token>.', 'Authorization: Bearer &lt;token&gt;'],
    ['square brackets', 'الجسم: event_types[] فقط', 'event_types[]'],
    ['a number in front', 'الخطأ 403 insufficient_scope إذا', '403 insufficient_scope'],
    ['an address in brackets', 'الجسم: target_url (https://).', 'target_url (https://)']
  ])('keeps %s together', (_name, sentence, code) => {
    expect(kept(sentence)).toEqual([code]);
  });

  // Without this the words between two Arabic commas join up and run left to right, so the
  // list reads backwards in the middle of the sentence.
  it('keeps the words of a list apart, so that the list reads from the right', () => {
    expect(kept('الجسم: user_id، hours، reference، note?')).toEqual(['user_id', 'hours', 'reference', 'note?']);
  });

  it('leaves the punctuation of the sentence to the sentence', () => {
    expect(show('أرسل إلى /oauth/token. ثم')).toBe('أرسل إلى <bdi dir="ltr">/oauth/token</bdi>. ثم');
    // The bracket holds Arabic words too, so it is the sentence's own.
    expect(show('مع target_url (https فقط).')).toBe('مع <bdi dir="ltr">target_url</bdi> (<bdi dir="ltr">https</bdi> فقط).');
    expect(show('1. احصل على 3600 ثانية.')).toBe('1. احصل على 3600 ثانية.');
  });

  it('does nothing to a sentence that has no right-to-left letters', () => {
    const sentence = 'POST to /api/partner/v1/oauth/token as Authorization: Bearer <token>.';
    expect(show(sentence)).toBe('POST to /api/partner/v1/oauth/token as Authorization: Bearer &lt;token&gt;.');
    expect(show('')).toBe('');
    expect(show(undefined)).toBe('');
  });

  it('still makes the text safe to put on a page', () => {
    expect(show('نص <script>alert(1)</script> نص')).not.toContain('<script>');
    expect(show('نص " & \' نص')).toBe('نص &quot; &amp; &#39; نص');
  });

  it('is used for every translated sentence on the developers pages', () => {
    const missing = fs.readdirSync(VIEWS).filter((file) => file.endsWith('.njk')).flatMap((file) => (
      [...fs.readFileSync(path.join(VIEWS, file), 'utf8').matchAll(/<(p|li|td|h[1-6])\b[^>]*>\{\{ (t\([^}]*)\}\}/g)]
        .filter(([, , call]) => !call.includes('| codeInOrder')).map(([all]) => `${file}: ${all}`)));
    expect(missing).toEqual([]);
  });

  it('keeps the seven pieces of code on those pages together in Arabic', () => {
    const t = createTranslator('ar');
    const page = (file, data) => {
      const html = fs.readFileSync(path.join(VIEWS, file), 'utf8').match(/\{% block content %\}([\s\S]*)\{% endblock %\}/)[1];
      const tag = '{% macro govukTag(p) %}{{ p.text }}{% endmacro %}';
      return env.renderString(tag + html, { t, urlFor: (value) => value, ...data });
    };
    const html = page('auth.njk', { steps: [1, 2, 3] }) + page('endpoints.njk', { endpoints: developersRoutes.ENDPOINTS }) + page('webhooks.njk');
    const codes = [...html.matchAll(/<bdi dir="ltr">(.*?)<\/bdi>/g)].map(([, code]) => code);
    expect(codes).toEqual(expect.arrayContaining(['Authorization: Bearer &lt;token&gt;', '/api/partner/v1/oauth/token',
      '/api/partner/v1', 'note?', 'event_types[]', '/wallet/credit', '/api/partner/v1/webhooks/subscriptions']));
  });
});
