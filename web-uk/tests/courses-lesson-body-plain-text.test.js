// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// F-686 (E-145 r3-files-06): a lesson is written by a member. The main website
// prints its text as plain text; this site ran it through the cleaner meant for
// staff-written pages, which keeps links and their classes, so a lesson could
// show a real-looking "Sign in again" button leading to another website.

const express = require('express');
const request = require('supertest');
const nunjucks = require('nunjucks');
const path = require('node:path');
const { createChoiceTranslator, createTranslator } = require('../src/lib/localization');
const { nl2br } = require('../src/lib/nl2br');

jest.mock('../src/lib/api', () => {
  class ApiError extends Error {}
  return new Proxy({
    ApiError,
    ApiOfflineError: class ApiOfflineError extends Error {},
    callCourseApi: jest.fn()
  }, {
    get: (target, prop) => (prop in target ? target[prop] : jest.fn().mockResolvedValue({ data: [] }))
  });
});

const api = require('../src/lib/api');
const coursesRoutes = require('../src/routes/courses');

const BODY = 'First line\n<a class="govuk-button" href="https://e.test/login">Sign in again</a>\n1 < 2 & 3 > 2';

function mount() {
  const app = express();
  const environment = nunjucks.configure(
    [path.join(__dirname, '..', 'src', 'views'),
      path.join(__dirname, '..', 'node_modules', 'govuk-frontend', 'dist')],
    { autoescape: true, noCache: true, express: app }
  );
  require('../src/lib/template-filters').registerTemplateFilters(environment);
  environment.addFilter('nl2br', nl2br);
  app.set('view engine', 'njk');
  app.use((req, res, next) => {
    req.signedCookies = { token: 'token:test' };
    req.token = 'token:test';
    req.session = {};
    res.locals.urlFor = (value) => String(value || '/');
    Object.assign(res.locals, {
      serviceName: 'Project NEXUS', tenantName: 'Test', isAuthenticated: true, csrfToken: 'csrf',
      t: createTranslator('en'), tc: createChoiceTranslator('en'), htmlLang: 'en', htmlDirection: 'ltr'
    });
    next();
  });
  app.use('/courses', coursesRoutes);
  return app;
}

describe('the text of a course lesson', () => {
  it('is printed as plain text with its line breaks, never as a link or button', async () => {
    api.callCourseApi.mockResolvedValue({
      data: {
        id: 42,
        title: 'Intro to gardening',
        author_user_id: 7,
        is_enrolled: true,
        sections: [{ id: 5, title: 'Basics', lessons: [{ id: 10, title: 'Welcome', content_type: 'text', body: BODY }] }]
      }
    });

    const page = await request(mount()).get('/courses/42/learn?lesson=10');

    expect(page.status).toBe(200);
    expect(page.text).not.toContain('href="https://e.test/login"');
    expect(page.text).toContain(
      'First line<br>&lt;a class=&quot;govuk-button&quot; href=&quot;https://e.test/login&quot;&gt;Sign in again&lt;/a&gt;<br>1 &lt; 2 &amp; 3 &gt; 2'
    );
  });
});
