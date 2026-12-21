// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * F-615 (E-145 journeys-02): the ratings under an exchange named the rater by
 * joining `rater_first_name` and `rater_last_name`, so the accessible site
 * printed a member's surname to the other party. The API now sends the
 * viewer-aware `rater_name` (first name unless the viewer is staff; an
 * organisation's trading name for an organisation), and the page prints what
 * it receives rather than building a full name itself.
 */

const express = require('express');
const path = require('path');
const nunjucks = require('nunjucks');
const request = require('supertest');

jest.mock('../src/lib/api', () => {
  class ApiError extends Error {
    constructor(message, status, data = {}) {
      super(message);
      this.status = status;
      this.data = data;
    }
  }
  return new Proxy({ ApiError, ApiOfflineError: class ApiOfflineError extends Error {} }, {
    get(target, prop) {
      if (!(prop in target)) target[prop] = jest.fn();
      return target[prop];
    }
  });
});
jest.mock('../src/middleware/auth', () => ({
  requireAuth: (req, res, next) => next(),
  withTokenRefresh: (handler) => handler
}));
jest.mock('../src/lib/request-profile', () => ({ getRequestProfile: jest.fn(async () => ({ data: { id: 12 } })) }));

const api = require('../src/lib/api');
const { createTranslator, createChoiceTranslator } = require('../src/lib/localization');
const exchangesRouter = require('../src/routes/exchanges');

const viewsDir = path.join(__dirname, '..', 'src', 'views');
const env = new nunjucks.Environment(new nunjucks.FileSystemLoader([
  viewsDir, path.join(__dirname, '..', 'node_modules', 'govuk-frontend', 'dist')
]), { autoescape: true });
require('../src/lib/template-filters').registerTemplateFilters(env);
env.addFilter('nl2br', (value) => value);

function createApp() {
  const app = express();
  app.use((req, res, next) => {
    req.token = 'test-token';
    req.session = {};
    req.flash = jest.fn(() => []);
    req.accessibleRouting = { tenant: { modules: {}, features: {} } };
    res.locals.t = createTranslator('en');
    res.locals.tc = createChoiceTranslator('en');
    res.locals.urlFor = (value) => value;
    res.render = (view, locals = {}) => res.send(env.render(`${view}.njk`, { ...res.locals, ...locals }));
    next();
  });
  app.use('/exchanges', exchangesRouter);
  app.use((error, req, res, next) => res.status(500).send(`RENDER-ERROR ${error.message}`)); // eslint-disable-line no-unused-vars
  return app;
}

const completed = {
  id: 4, status: 'completed', listing_id: 3, listing_title: 'Garden help', requester_id: 11, provider_id: 12,
  requester_name: 'Aoife', provider_name: 'Brian', proposed_hours: 2, final_hours: 2
};

beforeEach(() => {
  jest.clearAllMocks();
  api.getExchange.mockResolvedValue({ data: completed });
});

describe('exchange rating names', () => {
  it('prints the rater name the API sends, never a surname it did not choose to show', async () => {
    api.getExchangeRatings.mockResolvedValue({
      data: {
        has_rated: true,
        ratings: [
          // A surname still present in another field must not be joined back on.
          { id: 1, rating: 5, comment: 'Lovely help', rater_name: 'Aoife', rater_first_name: 'Aoife', rater_last_name: 'Zqwsurname' }
        ]
      }
    });

    const page = await request(createApp()).get('/exchanges/4');

    expect(page.status).toBe(200);
    expect(page.text).toContain('<strong>Aoife</strong>');
    expect(page.text).not.toContain('Zqwsurname');
  });

  it('shows an organisation by its trading name, not its contact person', async () => {
    api.getExchangeRatings.mockResolvedValue({
      data: {
        has_rated: true,
        ratings: [
          { id: 2, rating: 4, comment: 'Thanks', rater_name: 'Garden Club', rater_first_name: 'Contact', rater_last_name: null, rater_organization_name: 'Garden Club', rater_profile_type: 'organisation' }
        ]
      }
    });

    const page = await request(createApp()).get('/exchanges/4');

    expect(page.status).toBe(200);
    expect(page.text).toContain('<strong>Garden Club</strong>');
  });
});
