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
    ['an address in brackets', 'الجسم: target_url (https://).', 'target_url (https://)'],
    ['an address that goes on', 'رابط، مثل https://example.org/watch?v=...', 'https://example.org/watch?v=...'],
    ['an address with a part left out', 'رابط (https://…/episode.mp3)، وليس', '(https://…/episode.mp3)'],
    ['a file type in brackets', 'تنزيل ملف التقويم (.ics)', '(.ics)']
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

/**
 * The other Arabic texts that hold code: an address to type, a name to mention, a colour, a
 * fill-in word. Each is given to the page through the same filter.
 */
const PLACES = {
  'event_agenda.resource_url_hint': 'views/events/agenda-fields.njk',
  'event_offline_checkin.code.intro': 'views/events/check-in.njk',
  'event_offline_checkin.code.hint': 'views/events/check-in.njk',
  'event_offline_checkin.attendee.code_hint': 'views/events/check-in-credential.njk',
  'govuk_alpha_commerce.podcast_studio.guide_link_body': 'views/podcasts/_studio-guide.njk',
  'govuk_alpha_feed.mentions.hint': 'views/feed/_mention-hint.njk',
  'govuk_alpha_group_media.webhooks.errors.url_invalid': 'routes/group-webhooks.js',
  'govuk_alpha_groups.form.colour_hint': 'views/groups/_form-fields.njk',
  'govuk_alpha_groups.welcome.message_hint': 'views/groups/welcome.njk',
  'govuk_alpha_jobs.posting.video_hint': 'views/jobs/form.njk',
  'govuk_alpha_jobs.responses.download_ics': 'views/jobs/responses.njk',
  'govuk_alpha_organisations.register.website_hint': 'views/organisations-register.njk',
  'govuk_alpha_organisations.register.errors.org-website-invalid': 'server.js'
};
// Lists of file types, which read in the wrong direction without it.
const LISTS = { 'jobs.cv_hint': 'views/jobs/detail.njk', 'govuk_alpha_groups.files.file_hint': 'views/groups/files.njk' };

const SRC = path.join(__dirname, '..', 'src');
const source = (file) => fs.readFileSync(path.join(SRC, file), 'utf8');

const decode = (html) => html.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

function arabicTexts(value = require('../src/lib/localization/generated/ar.json').namespaces, key = '') {
  if (typeof value === 'string') return [[key, value]];
  return Object.entries(value || {}).flatMap(([name, inner]) => arabicTexts(inner, key ? `${key}.${name}` : name));
}

describe('the other Arabic texts that hold code', () => {
  it('knows every text with a symbol at the edge of a code word', () => {
    // Fill-in words such as ":count" are replaced before a page shows the text.
    const written = (text) => text.replace(/\{\{\s*\w+\s*\}\}|%\{\w+\}/g, 'كلمة')
      .replace(/(^|[^\w/]):[a-z][a-z_]*/g, '$1كلمة').replace(/\|?\{\d+\} ?|\|?\[[\d,*]+\] ?/g, ' ');
    const symbolAtEdge = (code) => /^[^A-Za-z0-9"'(&]|[^A-Za-z0-9"')%-]$|^["'(][^A-Za-z0-9]/.test(code);
    const found = arabicTexts()
      .filter(([, text]) => kept(written(text)).map(decode).some(symbolAtEdge))
      .map(([key]) => key).filter((key) => !key.startsWith('govuk_alpha_developers.'));
    // A key that is new here needs `| codeInOrder` where a page shows it, and a line above.
    expect(found.sort()).toEqual(Object.keys(PLACES).sort());
  });

  it.each(Object.entries({ ...PLACES, ...LISTS }).filter(([, file]) => file.endsWith('.njk')))('shows %s through the filter', (key, file) => {
    const calls = source(file).split(`t("${key}"`).slice(1);
    expect(calls.length).toBeGreaterThan(0);
    for (const rest of calls) expect(rest).toMatch(/^(?:, \{[^}]*\})?\) \| codeInOrder\b/);
    // Nowhere else without it.
    const others = fs.readdirSync(path.join(SRC, 'views'), { recursive: true }).map((name) => `views/${String(name).replace(/\\/g, '/')}`)
      .filter((name) => name.endsWith('.njk') && name !== file && source(name).includes(`t("${key}"`));
    expect(others).toEqual([]);
  });

  it('shows the two error messages about a web address through the filter', () => {
    expect(source('routes/group-webhooks.js')).toContain('errors.url = codeInOrder(t(`${NS}.errors.url_invalid`))');
    const server = source('server.js');
    expect(server).toContain("activeErrorMessage: activeError ? codeInOrder(res.locals.t(activeError.key)) : ''");
    expect(server).toContain('const text = codeInOrder(t(mapped.key));');
  });

  it('keeps code together in the help guides', () => {
    const [macro] = source('views/support/help-article.njk').match(/\{% macro inline[\s\S]*?\{%- endmacro %\}/);
    const html = env.renderString(`${macro}{{ inline(tokens) }}`, {
      urlFor: (value) => value,
      tokens: [{ type: 'text', text: 'يجب أن يبدأ بـ http:// أو https://. ' }, { type: 'bold', text: 'تنزيل .ics' }, { type: 'link', text: 'صفحة /help', href: '/help' }]
    });
    expect([...html.matchAll(/<bdi dir="ltr">(.*?)<\/bdi>/g)].map(([, code]) => code)).toEqual(['http://', 'https://', '.ics', '/help']);
    expect(html).toContain('<strong>تنزيل <bdi dir="ltr">.ics</bdi></strong>');
  });
});
