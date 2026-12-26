// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Two things a group exchange could not do (26 Dec 2026): somebody asked to take part had
 * no way to say no, and nobody was told that a person could not pay until Complete failed.
 *
 * - Decline is offered only when Laravel says so, asks first and works without JavaScript;
 * - afterwards the person can no longer open the exchange, so they land on the list;
 * - the organiser is shown who declined, and whoever Laravel warns about credits is warned,
 *   without any button being taken away;
 * - a server that sends none of the new fields changes nothing on the page.
 */

const path = require('path');
const express = require('express');
const session = require('express-session');
const nunjucks = require('nunjucks');
const request = require('supertest');
const { createChoiceTranslator, createTranslator } = require('../src/lib/localization');
const { registerTemplateFilters } = require('../src/lib/template-filters');

jest.mock('../src/lib/api', () => ({
  ApiError: class ApiError extends Error {
    constructor(status, message) {
      super(message);
      this.status = status;
      this.data = { errors: [{ code: 'REFUSED', message }] };
    }
  },
  ApiOfflineError: class ApiOfflineError extends Error {},
  callGroupExchangeApi: jest.fn(),
  previewGroupExchange: jest.fn(),
  searchUsers: jest.fn(),
  getProfile: jest.fn()
}));

const api = require('../src/lib/api');

const MOUNT = '/group-exchanges';
const VIEWS = path.join(__dirname, '..', 'src', 'views');
const GOVUK = path.join(__dirname, '..', 'node_modules', 'govuk-frontend', 'dist');
const LOCALES = ['en', 'ga', 'de', 'fr', 'it', 'pt', 'es', 'nl', 'pl', 'ja', 'ar'];
const DECLINED_NOTICE = 'No longer in this exchange because they declined: Rory. Check the people and the hours before it goes ahead.';
const CREDIT_WARNING = 'Not enough time credits yet to pay their share: Rory & Sam.';
const CREDITS_LINE = 'If someone does not have enough credits to pay, you will see it here once everyone has been asked to confirm.';
const HOW_DECLINE = 'If you cannot take part, you can decline instead.';
const DECLINE_FORM = 'method="post" action="/group-exchanges/7/decline"';

function createApp() {
  const app = express();
  const env = nunjucks.configure([VIEWS, GOVUK], { autoescape: true, express: app, watch: false });
  registerTemplateFilters(env);
  env.addFilter('formatDate', (value) => String(value || ''));
  env.addFilter('nl2br', (value) => String(value || ''));
  env.addFilter('string', String);
  app.set('view engine', 'njk');
  app.set('views', VIEWS);
  app.use(express.urlencoded({ extended: true }));
  app.use(session({ secret: 'group-exchange-decline-test', resave: false, saveUninitialized: false }));
  app.use(MOUNT, (req, res, next) => {
    req.signedCookies = { token: 'test-token' };
    req.token = 'test-token';
    Object.assign(res.locals, {
      urlFor: (value) => String(value || '/'),
      serviceName: 'Project NEXUS',
      tenantName: 'Acme Timebank',
      isAuthenticated: true,
      csrfToken: 'test-csrf-token',
      alphaNavItems: [],
      feedbackUrl: '/feedback',
      currentPath: MOUNT,
      alphaLocaleOptions: [],
      alphaLanguageQueryParams: [],
      htmlLang: 'en',
      htmlDirection: 'ltr',
      t: createTranslator('en'),
      tc: createChoiceTranslator('en'),
      formatLocaleNumber: (value) => String(value ?? ''),
      formatLocaleDate: (value) => String(value ?? '')
    });
    next();
  }, require('../src/routes/group-exchange-actions'), require('../src/routes/group-exchanges'));
  return app;
}

function exchange(overrides = {}) {
  return {
    id: 7,
    title: 'Garden day',
    description: 'Digging the beds.',
    status: 'pending_confirmation',
    split_type: 'equal',
    total_hours: 2,
    organizer_id: 101,
    participants: [
      { user_id: 101, name: 'Avery', role: 'provider', hours: 2, confirmed: false },
      { user_id: 55, name: 'Sam', role: 'receiver', hours: 2, confirmed: false }
    ],
    calculated_split: [],
    can_decline: false,
    declined_notice: null,
    credit_warning: null,
    ...overrides
  };
}

const app = createApp();

async function pageFor(viewerId, data, query = '') {
  api.getProfile.mockResolvedValue({ data: { id: viewerId } });
  api.callGroupExchangeApi.mockResolvedValue({ data });
  const response = await request(app).get(`${MOUNT}/7${query}`);
  expect(response.status).toBe(200);
  return response.text;
}

function warningsIn(html) {
  return html.split('<div class="govuk-warning-text">').slice(1).map((part) => part.slice(0, part.indexOf('</div>')));
}

const decline = (agent, body = { confirmed: '1' }) => agent.post(`${MOUNT}/7/decline`).type('form').send(body);

beforeEach(() => jest.resetAllMocks());

describe('the Decline button', () => {
  it.each(['draft', 'pending_broker', 'pending_confirmation'])('is offered as a secondary action while the exchange is %s', async (status) => {
    const html = await pageFor(55, exchange({ status, can_decline: true }));
    const form = html.slice(html.indexOf(DECLINE_FORM));
    expect(html).toContain(DECLINE_FORM);
    expect(form.slice(0, form.indexOf('</form>'))).toContain('class="govuk-button govuk-button--secondary"');
    expect(form.slice(0, form.indexOf('</form>'))).toContain('name="_csrf"');
  });

  it('comes after Confirm, and stays once the person has confirmed', async () => {
    const before = await pageFor(55, exchange({ can_decline: true }));
    expect(before.indexOf('/group-exchanges/7/confirm"')).toBeGreaterThan(-1);
    expect(before.indexOf(DECLINE_FORM)).toBeGreaterThan(before.indexOf('/group-exchanges/7/confirm"'));

    const participants = exchange().participants.map((person) => ({ ...person, confirmed: true }));
    const after = await pageFor(55, exchange({ can_decline: true, participants }));
    expect(after).not.toContain('/group-exchanges/7/confirm"');
    expect(after).toContain(DECLINE_FORM);
  });

  it.each([[false], [null], [1], ['true'], [undefined]])('is absent when can_decline is %p', async (value) => {
    const html = await pageFor(55, exchange({ can_decline: value }));
    expect(html).not.toContain('/decline');
    expect(html).not.toContain(HOW_DECLINE);
  });

  it('is mentioned in what happens next to the person who can use it', async () => {
    expect(await pageFor(55, exchange({ can_decline: true }))).toContain(HOW_DECLINE);
    expect(await pageFor(101, exchange())).not.toContain(HOW_DECLINE);
  });
});

describe('declining', () => {
  it('asks first, says what will happen, and tells Laravel nothing yet', async () => {
    const response = await decline(request(app), {});
    expect(response.status).toBe(200);
    expect(response.text).toContain('Are you sure you want to decline this group exchange?');
    expect(warningsIn(response.text)[0]).toContain('You will be taken out of this exchange and the organiser will be told. If you change your mind, the organiser has to add you again.');
    expect(response.text).toContain(DECLINE_FORM);
    expect(response.text).toContain('name="confirmed" value="1"');
    expect(response.text).toContain('data-prevent-double-click="true"');
    expect(response.text).toContain('href="/group-exchanges/7"');
    expect(api.callGroupExchangeApi).not.toHaveBeenCalled();
  });

  it('then goes to the list and says that it worked', async () => {
    api.callGroupExchangeApi.mockResolvedValue({ data: { declined: true } });
    const response = await decline(request(app));
    expect(api.callGroupExchangeApi.mock.calls).toEqual([['test-token', 'POST', '/7/decline']]);
    expect(response.status).toBe(302);
    expect(response.headers.location).toBe('/group-exchanges?status=declined');

    api.callGroupExchangeApi.mockResolvedValue({ data: [], meta: { has_more: false } });
    const list = await request(app).get(response.headers.location);
    expect(list.text).toContain('govuk-notification-banner--success');
    expect(list.text).toContain('You have declined. You are no longer in that exchange and the organiser has been told.');
    expect(list.text).not.toContain('govuk-error-summary');
  });

  it('says the same after a second press, which Laravel also accepts', async () => {
    api.callGroupExchangeApi.mockResolvedValue({ data: { declined: true } });
    const both = await Promise.all([decline(request(app)), decline(request(app))]);
    expect(both.map((response) => response.headers.location)).toEqual(['/group-exchanges?status=declined', '/group-exchanges?status=declined']);
  });

  it('asks once more when no answer came, because the first request may have worked', async () => {
    api.callGroupExchangeApi.mockRejectedValueOnce(new api.ApiOfflineError()).mockResolvedValueOnce({ data: { declined: true } });
    const response = await decline(request(app));
    expect(api.callGroupExchangeApi).toHaveBeenCalledTimes(2);
    expect(response.headers.location).toBe('/group-exchanges?status=declined');
  });

  it('gives up after two unanswered requests, and never repeats a refusal', async () => {
    api.callGroupExchangeApi.mockRejectedValue(new api.ApiOfflineError());
    expect((await decline(request(app))).headers.location).toBe('/group-exchanges/7?status=failed#group-exchange-top');
    expect(api.callGroupExchangeApi).toHaveBeenCalledTimes(2);

    api.callGroupExchangeApi.mockReset().mockRejectedValue(new api.ApiError(409, 'Closed.'));
    await decline(request(app));
    expect(api.callGroupExchangeApi).toHaveBeenCalledTimes(1);
  });

  it.each([400, 409])('shows the reason on the exchange, read again, after a %i', async (status) => {
    const agent = request.agent(app);
    api.callGroupExchangeApi.mockRejectedValueOnce(new api.ApiError(status, 'This exchange has already been completed or cancelled.'));
    const response = await decline(agent);
    expect(response.headers.location).toBe('/group-exchanges/7?status=failed#group-exchange-top');

    api.getProfile.mockResolvedValue({ data: { id: 55 } });
    api.callGroupExchangeApi.mockResolvedValue({ data: exchange({ status: 'cancelled' }) });
    const page = await agent.get('/group-exchanges/7?status=failed');
    expect(page.text).toContain('govuk-error-summary');
    expect(page.text).toContain('This exchange has already been completed or cancelled.');
    expect(page.text).not.toContain(DECLINE_FORM);
  });

  it.each([403, 404])('shows the reason on the list after a %i, because the exchange cannot be opened', async (status) => {
    const agent = request.agent(app);
    api.callGroupExchangeApi.mockRejectedValueOnce(new api.ApiError(status, 'You are not taking part in <this> exchange.'));
    const response = await decline(agent);
    expect(response.headers.location).toBe('/group-exchanges?status=failed');

    api.callGroupExchangeApi.mockResolvedValue({ data: [], meta: { has_more: false } });
    const list = await agent.get(response.headers.location);
    expect(list.text).toContain('govuk-error-summary');
    expect(list.text).toContain('You are not taking part in &lt;this&gt; exchange.');
    expect(list.text).not.toContain('govuk-notification-banner--success');
    // Shown once; a refresh falls back to the plain line.
    const again = await agent.get(response.headers.location);
    expect(again.text).not.toContain('You are not taking part');
    expect(again.text).toContain('Something went wrong. Please try again.');
  });

  it('gives the plain message when Laravel cannot be reached', async () => {
    const agent = request.agent(app);
    api.callGroupExchangeApi.mockRejectedValueOnce(new Error('socket hang up'));
    const response = await decline(agent);
    expect(response.headers.location).toBe('/group-exchanges/7?status=failed#group-exchange-top');
    api.getProfile.mockResolvedValue({ data: { id: 55 } });
    api.callGroupExchangeApi.mockResolvedValue({ data: exchange({ can_decline: true }) });
    const page = await agent.get('/group-exchanges/7?status=failed');
    expect(page.text).toContain('Something went wrong. Please try again.');
    expect(page.text).not.toContain('socket hang up');
    expect(page.text).toContain(DECLINE_FORM);
  });

  it('sends somebody whose session has ended to sign in', async () => {
    api.callGroupExchangeApi.mockRejectedValueOnce(new api.ApiError(401, 'Unauthenticated'));
    expect((await decline(request(app))).headers.location).toBe('/login?status=auth-required');
  });
});

describe('the two notices', () => {
  it('are warnings, not errors, above the description', async () => {
    const html = await pageFor(101, exchange({ status: 'draft', declined_notice: DECLINED_NOTICE, credit_warning: CREDIT_WARNING }));
    const warnings = warningsIn(html);
    expect(warnings[0]).toContain(DECLINED_NOTICE);
    expect(warnings[1]).toContain('Not enough time credits yet to pay their share: Rory &amp; Sam.');
    expect(html.indexOf(DECLINED_NOTICE)).toBeLessThan(html.indexOf('Digging the beds.'));
    expect(html).not.toContain('govuk-error-summary');
  });

  it('shows the credit warning on the page Start leads to, and takes no button away', async () => {
    const participants = exchange().participants.map((person) => ({ ...person, confirmed: true }));
    const started = exchange({ credit_warning: CREDIT_WARNING, participants });
    api.callGroupExchangeApi.mockResolvedValue({ data: started });
    const response = await request(app).post(`${MOUNT}/7/start`).type('form').send({});
    expect(response.headers.location).toBe('/group-exchanges/7?status=started#group-exchange-top');

    const html = await pageFor(101, started, '?status=started');
    expect(warningsIn(html)[0]).toContain('Not enough time credits yet');
    const complete = html.slice(html.indexOf('/group-exchanges/7/complete"'));
    expect(complete.slice(0, complete.indexOf('</form>'))).not.toContain('disabled');

    expect(await pageFor(101, exchange({ status: 'draft', credit_warning: CREDIT_WARNING }))).toContain('/group-exchanges/7/start"');
    expect(await pageFor(55, exchange({ credit_warning: CREDIT_WARNING }))).toContain('/group-exchanges/7/confirm"');
  });

  it.each([[null], [''], ['  '], [undefined], [true]])('show nothing for %p', async (value) => {
    const html = await pageFor(55, exchange({ declined_notice: value, credit_warning: value }));
    expect(html).not.toContain('govuk-warning-text');
  });
});

describe('where the organiser is about to start', () => {
  it('always says where a shortage of credits will be shown', async () => {
    expect(await pageFor(101, exchange({ status: 'draft' }))).toContain(CREDITS_LINE);
    expect(await pageFor(101, exchange({ status: 'draft', participants: [] }))).toContain(CREDITS_LINE);
    expect(await pageFor(55, exchange({ status: 'draft' }))).not.toContain(CREDITS_LINE);
  });
});

describe('an older server that sends none of the new fields', () => {
  it('shows nothing new to somebody taking part', async () => {
    const old = exchange();
    for (const field of ['can_decline', 'declined_notice', 'credit_warning']) delete old[field];
    const html = await pageFor(55, old);
    expect(html).not.toContain('/decline');
    expect(html).not.toContain(HOW_DECLINE);
    expect(html).not.toContain('govuk-warning-text');
    expect(html).toContain('/group-exchanges/7/confirm"');
  });
});

describe('the words', () => {
  const KEYS = ['group_exchanges.how_decline', 'group_exchanges.start_credits', 'group_exchanges.decline_title',
    'group_exchanges.decline_body', 'group_exchanges.decline_button', 'group_exchanges.states.declined',
    'govuk_alpha.confirm_action.decline_group_exchange', 'govuk_alpha.confirm_action.decline_group_exchange_warning'];

  it.each(LOCALES)('exist in %s', (locale) => {
    const t = createTranslator(locale);
    const english = createTranslator('en');
    for (const key of KEYS) {
      expect(t(key)).toBeTruthy();
      expect(t(key)).not.toContain('decline_');
      expect(t(key)).not.toContain(key);
      if (locale !== 'en') expect(t(key)).not.toBe(english(key));
    }
  });
});

describe('starting', () => {
  it('sends the people and hours the organiser was looking at, and shows why it was refused', async () => {
    const html = await pageFor(101, exchange({ status: 'draft', terms_token: 'seen-terms' }));
    const form = html.slice(html.indexOf('/group-exchanges/7/start"'));
    expect(form.slice(0, form.indexOf('</form>'))).toContain('name="terms_token" value="seen-terms"');

    const agent = request.agent(app);
    const changed = 'This exchange has changed since you opened it. Check the people and the hours, then start it.';
    api.callGroupExchangeApi.mockReset().mockRejectedValueOnce(new api.ApiError(409, changed));
    const response = await agent.post(`${MOUNT}/7/start`).type('form').send({ terms_token: 'seen-terms' });
    expect(api.callGroupExchangeApi.mock.calls).toEqual([['test-token', 'POST', '/7/start', { terms_token: 'seen-terms' }]]);

    api.callGroupExchangeApi.mockResolvedValue({ data: exchange({ status: 'draft', declined_notice: DECLINED_NOTICE }) });
    const page = await agent.get(response.headers.location.split('#')[0]);
    expect(page.text).toContain(changed);
    expect(page.text).toContain(DECLINED_NOTICE);
  });
});
