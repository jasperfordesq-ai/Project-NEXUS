// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Every answer on the accessible form for a challenge reaches the server (24 Dec 2026).
 *
 * The form asked for a prize, a category in words, a number of ideas, a cover picture and a
 * status, and threw all five away: a challenge saved as a draft was published at once. The
 * status box on the manage page was lost the same way. Real pages; only the API is made up.
 */

const request = require('supertest');
const signature = require('cookie-signature');
const { createTranslator, SUPPORTED_LOCALES } = require('../src/lib/localization');

jest.mock('../src/lib/api', () => require('./support/api-mock').apiMockFactory([
  'validateToken', 'getUnreadCount', 'getTenants', 'getTenantBootstrap', 'getProfile', 'callIdeationApi'
]));

const COOKIE_SECRET = 'test-secret-at-least-32-characters';
process.env.COOKIE_SECRET = COOKIE_SECRET;
process.env.SESSION_SECRET = 'test-session-secret-32-chars!!';
process.env.NODE_ENV = 'test';

const COMMUNITY = { id: 2, name: 'Acme Timebank', slug: 'acme', features: { ideation_challenges: true }, settings: {} };
const NUMBER_ERROR = 'govuk_alpha_ideation.form.max_ideas_invalid';
const EDIT = '/ideation/7/edit';

describe('the accessible form for a challenge', () => {
  let app;
  let api;
  let agent;
  let stored;
  let refusedPath;

  beforeAll(() => {
    app = require('../src/server');
    api = require('../src/lib/api');
  });

  beforeEach(() => {
    agent = request.agent(app);
    refusedPath = null;
    stored = {
      id: 7, title: 'Greener streets', description: 'More trees.', status: 'open', category_id: 3, category: 'Outdoors',
      prize_description: 'A bench', max_ideas_per_user: 2, cover_image: '/uploads/tenants/acme/tree.webp', tags: ['trees', 'streets']
    };
    api.getTenants.mockResolvedValue({ data: [{ id: 2, name: COMMUNITY.name, slug: COMMUNITY.slug }] });
    api.getTenantBootstrap.mockResolvedValue({ data: COMMUNITY });
    api.getUnreadCount.mockResolvedValue({ data: { count: 0 } });
    api.getProfile.mockResolvedValue({ data: { id: 5, role: 'tenant_admin' } });
    api.callIdeationApi.mockReset();
    api.callIdeationApi.mockImplementation(async (_token, method, path) => {
      if (method !== 'GET' && path === refusedPath) throw new api.ApiError('Refused', 422);
      if (path === '/ideation-challenges/7') return { data: stored };
      if (path === '/ideation-categories') return { data: [{ id: 3, name: 'Environment' }] };
      return { data: [] };
    });
  });

  const signedIn = (call) => call.set('Cookie', 'token=' + encodeURIComponent('s:' + signature.sign('token:test', COOKIE_SECRET)));
  const open = async (path) => {
    const response = await signedIn(agent.get(`/acme/accessible${path}`));
    expect(response.status).toBe(200);
    return response.text;
  };
  const save = async (path, fields, page = path) => {
    const csrf = (await open(page)).match(/name="_csrf" value="([^"]+)"/)[1];
    return signedIn(agent.post(`/acme/accessible${path}`)).type('form').send({ _csrf: csrf, ...fields });
  };
  const box = (html, name) => html.match(new RegExp(`<input[^>]*name="${name}"[^>]*>`))?.[0].match(/ value="([^"]*)"/)?.[1];
  const area = (html, name) => html.match(new RegExp(`<textarea[^>]*name="${name}"[^>]*>([^<]*)<`))?.[1];
  const choices = (html) => [...html.matchAll(/name="challenge_status" type="radio" value="(\w+)"( checked)?/g)]
    .map(([, value, checked]) => (checked ? `${value}*` : value));
  const answers = (html) => ({
    title: box(html, 'title'),
    description: area(html, 'description'),
    category_id: html.match(/<option value="(\d+)" selected/)?.[1] ?? '',
    category: box(html, 'category'),
    prize_description: area(html, 'prize_description'),
    max_ideas_per_user: box(html, 'max_ideas_per_user'),
    cover_image: box(html, 'cover_image'),
    tags: box(html, 'tags'),
    current_status: box(html, 'current_status'),
    challenge_status: choices(html).find((choice) => choice.endsWith('*'))?.slice(0, -1)
  });
  const sent = () => api.callIdeationApi.mock.calls.filter(([, method]) => method !== 'GET')
    .map(([, method, path, data]) => [method, path, data]);

  const TYPED = {
    title: 'T'.repeat(255), description: 'Fewer cars.', category_id: '3', category: 'Outdoors', prize_description: 'A bench',
    max_ideas_per_user: '3', cover_image: 'https://example.test/a.jpg', tags: 'cars, streets', challenge_status: 'draft'
  };

  it('sends every answer for a new challenge, and a draft stays a draft', async () => {
    await save('/ideation/new', TYPED);
    expect(sent()).toEqual([['POST', '/ideation-challenges', {
      title: TYPED.title, description: 'Fewer cars.', category_id: 3, category: 'Outdoors', prize_description: 'A bench',
      max_ideas_per_user: 3, cover_image: 'https://example.test/a.jpg', tags: ['cars', 'streets'], status: 'draft'
    }]]);
  });

  it('changes nothing when it is opened and saved again', async () => {
    const response = await save(EDIT, answers(await open(EDIT)));
    const { id, status, ...details } = stored;
    expect(sent()).toEqual([['PUT', `/ideation-challenges/${id}`, details]]);
    expect(response.headers.location).toMatch(/\/7\/manage\?status=challenge-updated$/);
    expect(status).toBe('open');
  });

  it('clears what was emptied', async () => {
    await save(EDIT, {
      ...answers(await open(EDIT)), category_id: '', category: ' ', prize_description: '', max_ideas_per_user: '', cover_image: '', tags: ''
    });
    expect(sent()[0][2]).toEqual({
      title: 'Greener streets', description: 'More trees.', category_id: null, category: null, prize_description: null,
      max_ideas_per_user: null, cover_image: null, tags: []
    });
  });

  it('leaves alone what the form did not ask for', async () => {
    await save(EDIT, { title: 'A', description: 'B' });
    expect(sent()).toEqual([['PUT', '/ideation-challenges/7', { title: 'A', description: 'B' }]]);
  });

  it('offers the status it has and the steps the server allows from there', async () => {
    expect(choices(await open(EDIT))).toEqual(['open*', 'voting', 'evaluating', 'closed']);
    stored.status = 'draft';
    expect(choices(await open(EDIT))).toEqual(['draft*', 'open']);
  });

  it('sends a changed status to its own address, after the rest is saved', async () => {
    const response = await save(EDIT, { ...answers(await open(EDIT)), challenge_status: 'voting' });
    expect(sent().map(([, path]) => path)).toEqual(['/ideation-challenges/7', '/ideation-challenges/7/status']);
    expect(sent()[1][2]).toEqual({ status: 'voting' });
    expect(response.headers.location).toMatch(/\/7\/manage\?status=challenge-updated$/);
  });

  it('says so when only the status was refused', async () => {
    refusedPath = '/ideation-challenges/7/status';
    const response = await save(EDIT, { ...answers(await open(EDIT)), challenge_status: 'closed' });
    expect(response.headers.location).toMatch(/\/7\/manage\?status=challenge-status-failed$/);
  });

  it('does not change the status when the rest was refused, and keeps what was chosen', async () => {
    refusedPath = '/ideation-challenges/7';
    await save(EDIT, { ...answers(await open(EDIT)), title: 'Changed', challenge_status: 'closed' });
    expect(sent()).toHaveLength(1);
    const html = await open(`${EDIT}?status=challenge-failed`);
    expect(box(html, 'title')).toBe('Changed');
    expect(choices(html)).toEqual(['open', 'voting', 'evaluating', 'closed*']);
    expect(box(html, 'current_status')).toBe('open');
  });

  it('changes the status from the manage page', async () => {
    await save('/ideation/7/status', { challenge_status: 'closed' }, '/ideation/7/manage');
    expect(sent()).toEqual([['PUT', '/ideation-challenges/7/status', { status: 'closed' }]]);
  });

  it.each(['none', '0', '-1', '1.5', '99999999999'])('refuses "%s" as a number of ideas and keeps the rest', async (typed) => {
    for (const path of ['/ideation/new', EDIT]) {
      await save(path, { ...TYPED, title: 'Kept', max_ideas_per_user: typed });
      const html = await open(path);
      expect(html).toContain(`<a href="#max_ideas_per_user">${createTranslator('en')(NUMBER_ERROR)}</a>`);
      expect(html).toMatch(/<input[^>]*govuk-input--error[^>]*id="max_ideas_per_user"[^>]*aria-describedby="max_ideas_per_user-hint max_ideas_per_user-error"/);
      expect(html).toMatch(/<title>\s*Error:/);
      expect([box(html, 'title'), box(html, 'max_ideas_per_user')]).toEqual(['Kept', typed]);
    }
    expect(sent()).toEqual([]);
  });

  it('has the sentence for a wrong number in every language', () => {
    const texts = SUPPORTED_LOCALES.map((locale) => createTranslator(typeof locale === 'string' ? locale : locale.code)(NUMBER_ERROR));
    expect(texts).not.toContain(NUMBER_ERROR);
    expect(new Set(texts).size).toBe(11);
  });
});
