// Copyright (c) 2024-2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Reporting a problem with an order (O-353). Only the phone app offered it, so a buyer
 * here could not stop a held card payment from reaching the seller.
 */

const path = require('path');
const express = require('express');
const session = require('express-session');
const nunjucks = require('nunjucks');
const request = require('supertest');
const { createChoiceTranslator, createTranslator } = require('../src/lib/localization');
const { registerTemplateFilters } = require('../src/lib/template-filters');

jest.mock('../src/lib/api', () => {
  class ApiError extends Error {
    constructor(message, status, data = {}) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.data = data;
    }
  }
  return {
    ApiError,
    ApiOfflineError: class ApiOfflineError extends Error {},
    getProfile: jest.fn(),
    callMarketplaceApi: jest.fn(),
    callMerchantOnboardingApi: jest.fn(),
    uploadMarketplaceListingImages: jest.fn()
  };
});

const api = require('../src/lib/api');
const { parseMultipartForm } = require('../src/middleware/multipart');
const marketplaceRoutes = require('../src/routes/marketplace');
const marketplaceActionRoutes = require('../src/routes/marketplace-actions');
const marketplaceMemberToolRoutes = require('../src/routes/marketplace-member-tools');

const VIEWS = path.join(__dirname, '..', 'src', 'views');
const GOVUK = path.join(__dirname, '..', 'node_modules', 'govuk-frontend', 'dist');
const t = createTranslator('en');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function createApp() {
  const app = express();
  const env = nunjucks.configure([VIEWS, GOVUK], { autoescape: true, express: app, watch: false });
  registerTemplateFilters(env);
  env.addFilter('formatDate', (value) => String(value || ''));
  env.addFilter('nl2br', (value) => String(value || ''));
  app.set('view engine', 'njk');
  app.set('views', VIEWS);
  app.use(express.urlencoded({ extended: true }));
  app.use(session({ secret: 'marketplace-tools-test-secret', resave: false, saveUninitialized: false }));
  app.use(/^\/marketplace\/(create|\d+\/photos)$/, parseMultipartForm({ maxFileSize: 10 * 1024 * 1024, multiples: true }));
  app.use((req, res, next) => {
    req.signedCookies = { token: 'test-token' };
    req.accessibleRouting = { tenant: { id: 2, slug: 'acme', name: 'Acme', settings: { default_currency: 'EUR' } } };
    Object.assign(res.locals, {
      urlFor: (value) => value,
      serviceName: 'Project NEXUS',
      tenantName: 'Acme Timebank',
      isAuthenticated: true,
      csrfToken: 'test-csrf-token',
      alphaNavItems: [],
      feedbackUrl: '/feedback',
      currentPath: req.path,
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
  });
  app.use('/marketplace', marketplaceRoutes);
  app.use('/marketplace', marketplaceActionRoutes);
  app.use('/marketplace', marketplaceMemberToolRoutes);
  return app;
}

function routeApi(handlers) {
  api.callMarketplaceApi.mockImplementation((token, method, apiPath, body) => {
    for (const [pattern, handler] of handlers) {
      const [m, re] = pattern;
      if (m === method && re.test(apiPath)) return Promise.resolve(typeof handler === 'function' ? handler(apiPath, body) : handler);
    }
    return Promise.resolve({ data: [] });
  });
}

const order = (status) => ({
  id: 7, order_number: 'MKT-7', status, total_price: 12, currency: 'EUR',
  listing: { id: 5, title: 'Garden chair' }, seller: { name: 'Sam' }
});
const PAGE = '/marketplace/orders/7/problem';

beforeEach(() => {
  jest.clearAllMocks();
});

function show(status, dispute = { data: { id: 1 } }) {
  routeApi([
    [['GET', /^\/orders\/7$/], { data: order(status) }],
    [['GET', /^\/orders\/purchases/], { data: [order(status)] }],
    [['GET', /^\/orders\/sales/], { data: [order(status)] }],
    [['POST', /dispute$/], dispute]
  ]);
}

describe('reporting a problem with an order', () => {
  it.each([['paid', true], ['shipped', true], ['delivered', true], ['completed', false], ['pending_payment', false], ['disputed', false]])(
    'offers the link for a %s order: %s', async (status, offered) => {
      show(status);
      const res = await request(createApp()).get('/marketplace/orders');
      expect(res.text.includes(`href="${PAGE}"`)).toBe(offered);
    });

  it('does not offer it once a problem has been decided, or open the page', async () => {
    const decided = { ...order('shipped'), can_report_problem: false };
    routeApi([
      [['GET', /^\/orders\/7$/], { data: decided }],
      [['GET', /^\/orders\/purchases/], { data: [decided] }]
    ]);
    const app = createApp();
    expect((await request(app).get('/marketplace/orders')).text).not.toContain(PAGE);
    expect((await request(app).get(PAGE)).headers.location).toMatch(/\/marketplace\/orders$/);
  });

  it('does not open for the seller of the order', async () => {
    routeApi([[['GET', /^\/orders\/7$/], { data: { ...order('shipped'), viewer_role: 'seller' } }]]);
    const res = await request(createApp()).get(PAGE);
    expect(res.status).toBe(302);
  });

  it('does not offer it to the seller', async () => {
    show('shipped');
    const res = await request(createApp()).get('/marketplace/sales');
    expect(res.text).not.toContain(PAGE);
  });

  it('names a reported order in words, not the database value', async () => {
    show('disputed');
    const res = await request(createApp()).get('/marketplace/orders');
    expect(res.text).toContain(t('govuk_alpha_commerce.orders.status_disputed'));
    expect(res.text).not.toMatch(/>\s*disputed\s*</);
  });

  it('sends the reason and description, then says so', async () => {
    show('shipped');
    const agent = request.agent(createApp());
    const form = await agent.get(PAGE);
    expect(form.status).toBe(200);
    expect(form.text).toContain('Garden chair');
    const sent = await agent.post(PAGE).type('form').send({ reason: 'damaged', description: ' A leg is broken. ' });
    expect(api.callMarketplaceApi).toHaveBeenCalledWith('test-token', 'POST', '/orders/7/dispute', { reason: 'damaged', description: 'A leg is broken.' });
    expect(sent.headers.location).toBe('/marketplace/orders?status=problem-reported');
    const list = await agent.get(sent.headers.location);
    expect(list.text).toContain(t('govuk_alpha_commerce.orders.status_problem_reported'));
  });

  it('asks for what is missing, keeps what was written, and sends nothing', async () => {
    show('shipped');
    const agent = request.agent(createApp());
    await agent.post(PAGE).type('form').send({ reason: 'made-up', description: 'Still here' });
    const page = await agent.get(PAGE);
    expect(page.text).toContain(t('govuk_alpha_commerce.orders.problem_error_reason'));
    expect(page.text).toContain('href="#reason"');
    expect(page.text).toContain('Still here');
    await agent.post(PAGE).type('form').send({ reason: 'other', description: 'x'.repeat(2001) });
    expect((await agent.get(PAGE)).text).toContain(t('govuk_alpha_commerce.orders.problem_error_too_long'));
    expect(api.callMarketplaceApi).not.toHaveBeenCalledWith(expect.anything(), 'POST', expect.anything(), expect.anything());
  });

  it('shows why the server refused and keeps the text', async () => {
    show('shipped', () => { throw new api.ApiError('A problem is already open.', 422); });
    const agent = request.agent(createApp());
    const sent = await agent.post(PAGE).type('form').send({ reason: 'other', description: 'My words' });
    expect(sent.headers.location).toBe(PAGE);
    const page = await agent.get(PAGE);
    expect(page.text).toContain('A problem is already open.');
    expect(page.text).toContain('My words');
  });

  it('sends an order that cannot be reported back to the list', async () => {
    show('completed');
    const res = await request(createApp()).get(PAGE);
    expect(res.headers.location).toBe('/marketplace/orders');
  });
});

// Order, offer and collection notices use the main website's addresses.
describe('addresses in marketplace notices', () => {
  it.each([
    ['/marketplace/my-offers?tab=sent', '/marketplace/offers?tab=sent'],
    ['/marketplace/my-offers?mode=received', '/marketplace/offers'],
    ['/marketplace/me/pickups', '/marketplace/pickups'],
    ['/marketplace/orders/sales', '/marketplace/sales']
  ])('%s opens %s', async (from, to) => {
    expect((await request(createApp()).get(from)).headers.location).toBe(to);
  });

  it.each([
    ['seller', '/marketplace/sales'],
    ['buyer', '/marketplace/orders']
  ])('one order opens the list the %s keeps it in', async (role, to) => {
    routeApi([[['GET', /^\/orders\/7$/], { data: { ...order('paid'), viewer_role: role } }]]);
    expect((await request(createApp()).get('/marketplace/orders/7')).headers.location).toBe(to);
  });

  it('an order that is not theirs is not found', async () => {
    routeApi([[['GET', /^\/orders\/7$/], () => { throw new api.ApiError('Not found', 404); }]]);
    expect((await request(createApp()).get('/marketplace/orders/7')).status).toBe(404);
  });
});
