// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Four small faults seen on screen on 23 Dec 2026 while walking round the made-up
 * demo community. Any community would have shown them. Each page is rendered by the
 * real server; only the API's answers are made up.
 */

const request = require('supertest');
const signature = require('cookie-signature');
const { createTranslator, SUPPORTED_LOCALES } = require('../src/lib/localization');

jest.mock('../src/lib/api', () => require('./support/api-mock').apiMockFactory([
  'validateToken', 'getUnreadCount', 'getTenants', 'getTenantBootstrap', 'getProfile',
  'getListings', 'getListingCategories', 'getListing', 'getMyListings', 'callIdeationApi', 'getEvent'
]));

const COOKIE_SECRET = 'test-secret-at-least-32-characters';
process.env.COOKIE_SECRET = COOKIE_SECRET;
process.env.SESSION_SECRET = 'test-session-secret-32-chars!!';
process.env.NODE_ENV = 'test';

const COMMUNITY = {
  id: 2,
  name: 'Acme Timebank',
  slug: 'acme',
  modules: { listings: true },
  features: { events: true, ideation_challenges: true },
  settings: { timezone: 'Europe/London' }
};

describe('small display faults, 23 Dec 2026', () => {
  let app;
  let api;

  beforeAll(() => {
    app = require('../src/server');
    api = require('../src/lib/api');
  });

  beforeEach(() => {
    api.getTenants.mockResolvedValue({ data: [{ id: 2, name: COMMUNITY.name, slug: COMMUNITY.slug }] });
    api.getTenantBootstrap.mockResolvedValue({ data: COMMUNITY });
    api.getUnreadCount.mockResolvedValue({ data: { count: 0 } });
    api.getProfile.mockResolvedValue({ data: { id: 5 } });
    api.getListingCategories.mockResolvedValue({ data: [] });
  });

  const open = async (path) => {
    const cookie = 'token=' + encodeURIComponent('s:' + signature.sign('token:test', COOKIE_SECRET));
    const response = await request(app).get(`/acme/accessible${path}`).set('Cookie', cookie);
    expect(response.status).toBe(200);
    return response.text;
  };
  const caption = (html) => html.match(/<span class="govuk-caption-xl">([^<]*)<\/span>/)?.[1];

  it.each([
    ['offers and requests', '/listings', 'getListings'],
    ['my offers and requests', '/listings/mine', 'getMyListings']
  ])('puts the name of the community, not its web name, above the heading of %s', async (_page, path, helper) => {
    api[helper].mockResolvedValue({ data: [], meta: {} });
    expect(caption(await open(path))).toBe('Acme Timebank');
  });

  it.each([
    ['offer', 'This is an offer from a member of this community.'],
    ['request', 'This is a request from a member of this community.']
  ])('introduces an %s in a proper sentence', async (type, sentence) => {
    api.getListing.mockResolvedValue({ data: { id: 9, title: 'Garden help', type, status: 'active', user_id: 3 } });
    const html = await open('/listings/9');
    expect(html.match(/<div class="govuk-inset-text">([^<]*)<\/div>/)?.[1]).toBe(sentence);
  });

  it('has its own whole sentence for an offer and for a request in every language', () => {
    const wording = SUPPORTED_LOCALES.map((locale) => {
      const t = createTranslator(locale);
      return [locale, t('listings.detail_inset_offer'), t('listings.detail_inset_request')];
    });
    expect(wording).toHaveLength(11);
    for (const [locale, offer, wanted] of wording) {
      expect([locale, offer]).not.toEqual([locale, wanted]);
      expect(offer + wanted).not.toMatch(/detail_inset|:type/);
    }
    // Nobody is shown another language's sentence.
    expect(new Set(wording.map(([, offer]) => offer)).size).toBe(11);
    expect(new Set(wording.map(([, , wanted]) => wanted)).size).toBe(11);
  });

  describe('the closing dates of a community idea', () => {
    const summary = async (fields) => {
      api.callIdeationApi.mockImplementation(async (token, method, path) => (
        path === '/ideation-challenges/7' ? { data: { id: 7, title: 'Greener streets', status: 'open', ...fields } } : { data: [] }
      ));
      const html = await open('/ideation/7');
      return Object.fromEntries([...html.matchAll(/<dt class="govuk-summary-list__key">([^<]*)<\/dt>\s*<dd class="govuk-summary-list__value">([^<]*)<\/dd>/g)]
        .map(([, key, value]) => [key, value]));
    };

    // The database keeps UTC; ideas close at a time of day in the community's own zone.
    it('are written as a date and time in the community’s own time zone', async () => {
      const rows = await summary({ submission_deadline: '2027-01-06 20:00:00', voting_deadline: '2027-07-06 19:00:00' });
      expect(rows['Submission deadline']).toBe('6 January 2027 at 20:00');
      expect(rows['Voting deadline']).toBe('6 July 2027 at 20:00');
    });

    it('stay a plain date when there is no time of day', async () => {
      const rows = await summary({ submission_deadline: '2026-10-01', voting_deadline: null });
      expect(rows['Submission deadline']).toBe('1 October 2026');
      expect(rows).not.toHaveProperty('Voting deadline');
    });
  });

  it('starts an event description at the edge and keeps its line breaks once', async () => {
    api.getEvent.mockResolvedValue({
      data: { id: 42, title: 'Repair cafe', description: 'Bring <one> thing.\nWe will mend it.', start_time: '2099-01-01T10:00:00Z', timezone: 'UTC' }
    });
    const html = await open('/events/42');
    // The box keeps every space and line break it is given (`white-space: pre-wrap`).
    expect(html.match(/<div class="govuk-body app-formatted-text" dir="auto">([\s\S]*?)<\/div>/)?.[1])
      .toBe('Bring &lt;one&gt; thing.\nWe will mend it.');
  });
});
