// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

'use strict';

/**
 * What a visitor is told when they cannot sign up by themselves.
 *
 * In November 2026 members of an invite only community, who had each been
 * added by an administrator and emailed a "Set your password" button, pressed
 * "Register" instead, were asked for a code nobody had given them, and gave
 * up. In December a second community had the same dead end. The site offered
 * everybody the sign-up form, whoever could use it, and the sign-in page said
 * nothing to a person who has never had a password.
 *
 * `joining` on the community (TenantBootstrapController::whoCanJoin) is
 * open, invite_only or closed; `closed` includes a community with no room left.
 */

const fs = require('fs');
const nunjucks = require('nunjucks');
const path = require('path');
const request = require('supertest');

jest.mock('../src/lib/api', () => ({
  ApiError: class ApiError extends Error {
    constructor(message, status, data) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.data = data;
    }
  },
  ApiOfflineError: class ApiOfflineError extends Error {
    constructor(message = 'Unable to connect') {
      super(message);
      this.name = 'ApiOfflineError';
      this.status = 503;
    }
  },
  login: jest.fn(),
  logout: jest.fn(),
  invalidateUserCache: jest.fn(),
  register: jest.fn(),
  forgotPassword: jest.fn(),
  validateToken: jest.fn(),
  getProfile: jest.fn(),
  getUnreadCount: jest.fn().mockResolvedValue({ count: 0 }),
  getNotificationUnreadCount: jest.fn().mockResolvedValue({ unread: 0 }),
  getTenants: jest.fn(),
  getTenantBootstrap: jest.fn(),
  getPlatformStats: jest.fn().mockResolvedValue({ data: { members: 31 } }),
  getRegistrationInfo: jest.fn(),
  getPublicEvents: jest.fn().mockResolvedValue({ data: [], meta: { has_more: false } }),
  getLegalVersions: jest.fn().mockResolvedValue({ data: { versions: [] } }),
  getBlogPosts: jest.fn().mockResolvedValue({ data: { items: [] } })
}));

process.env.COOKIE_SECRET = 'test-secret-at-least-32-characters';
process.env.SESSION_SECRET = 'test-session-secret-32-chars!!';
process.env.NODE_ENV = 'test';
delete process.env.MAIN_FRONTEND_URL;

const { buildShellLocals } = require('../src/lib/accessible-shell');
const { createChoiceTranslator, createTranslator, SUPPORTED_LOCALES } = require('../src/lib/localization');

const t = createTranslator('en');
const viewsDirectory = path.join(__dirname, '..', 'src', 'views');

/** One made-up community for each answer. `older` is a server that does not say. */
const COMMUNITIES = {
  open: 'open',
  invite: 'invite_only',
  closed: 'closed',
  older: undefined
};

function community(slug) {
  return {
    id: 3,
    name: 'Riverside Timebank',
    slug,
    modules: { feed: true, listings: true },
    features: { connections: true, events: true, volunteering: true },
    settings: {},
    seo: {},
    ...(COMMUNITIES[slug] ? { joining: COMMUNITIES[slug] } : {})
  };
}

const registrationInfo = (slug) => ({
  data: {
    registration_mode: COMMUNITIES[slug] || 'open',
    requires_invite_code: slug === 'invite',
    is_closed: slug === 'closed'
  }
});

const escapeHtml = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const words = (key, replacements) => escapeHtml(t(key, replacements));
const mainOf = (html) => html.slice(html.indexOf('<main'), html.indexOf('</main>'));
const menuOf = (html) => html.slice(html.indexOf('id="alpha-navigation"'), html.indexOf('</ul>', html.indexOf('id="alpha-navigation"')));
const registerLink = (slug) => `href="/${slug}/accessible/register"`;
const chooseLink = (slug) => `href="/${slug}/accessible/login/forgot-password?first=1"`;

/** The page's words with the tags taken out, so a sentence can span a link. */
const textOf = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

/** The words of the link to this address. */
const linkText = (html, href) => (html.match(new RegExp(`<a [^>]*${href.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^>]*>([\\s\\S]*?)</a>`)) || [])[1]?.replace(/\s+/g, ' ').trim();

let app;
let api;
let landing;

beforeAll(() => {
  app = require('../src/server');
  api = require('../src/lib/api');
});

beforeEach(() => {
  landing = null;
  api.forgotPassword.mockReset();
  api.getTenants.mockResolvedValue({ data: Object.keys(COMMUNITIES).map((slug, i) => ({ id: i + 3, name: slug, slug })) });
  api.getTenantBootstrap.mockImplementation(async ({ slug }) => ({ data: { ...community(slug), landing_page_config: landing } }));
  api.getRegistrationInfo.mockImplementation(async (slug) => registrationInfo(slug));
});

const page = async (slug, pathname = '') => {
  const response = await request(app).get(`/${slug}/accessible${pathname}`);
  expect(response.status).toBe(200);
  return response.text;
};

describe('the menu and the home page', () => {
  it.each(['open', 'older'])('offers "Register" where anyone can (%s)', async (slug) => {
    const html = await page(slug);
    expect(menuOf(html)).toContain(registerLink(slug));
    expect(mainOf(html)).toContain(registerLink(slug));
    expect(mainOf(html)).not.toContain(words('home.invite_only_note'));
    expect(mainOf(html)).not.toContain(words('auth.register_not_taking_members'));
  });

  it('says a community is invite only, with a way in for someone who has a code', async () => {
    const html = await page('invite');
    expect(menuOf(html)).toContain('href="/invite/accessible/login"');
    expect(menuOf(html)).not.toContain(registerLink('invite'));
    expect(mainOf(html)).not.toContain(words('home.secondary_guest'));
    expect(mainOf(html)).toContain(words('home.invite_only_note'));
    expect(mainOf(html)).toMatch(new RegExp(`<a[^>]*${registerLink('invite')}[^>]*>\\s*${words('home.have_invite_code')}\\s*</a>`));
  });

  it('says a closed community is not taking new members, and offers no sign-up', async () => {
    const html = await page('closed');
    expect(html).not.toContain(registerLink('closed'));
    expect(mainOf(html)).toContain('href="/closed/accessible/login"');
    expect(mainOf(html)).toContain(words('auth.register_not_taking_members'));
    expect(mainOf(html)).not.toContain(words('home.invite_only_note'));
  });

  describe('with the community\'s own closing words', () => {
    beforeEach(() => {
      landing = { sections: [{ id: 'cta', type: 'cta', enabled: true, order: 1, content: { title: 'Come and meet us', description: 'We share a pot of tea on Fridays.' } }] };
    });

    // The bootstrap is asked for afresh on every request here (the mock is not cached).
    it('keeps the words where a code is needed, and the button says so', async () => {
      const main = mainOf(await page('invite'));
      const closing = main.slice(main.indexOf('Come and meet us'));
      expect(closing).toContain('We share a pot of tea on Fridays.');
      expect(closing).toMatch(new RegExp(`${registerLink('invite')}[\\s\\S]*?${words('home.have_invite_code')}`));
      expect(closing).not.toContain(words('home.secondary_guest'));
    });

    it('leaves them out where nobody can join', async () => {
      expect(await page('closed')).not.toContain('Come and meet us');
    });

    it('leaves them alone where anyone can join', async () => {
      const main = mainOf(await page('open'));
      expect(main.slice(main.indexOf('Come and meet us'))).toContain(words('home.secondary_guest'));
    });
  });
});

describe('other pages that ask a visitor to join', () => {
  it.each(['/about', '/guide'])('%s asks only where anyone can sign up', async (pathname) => {
    expect(mainOf(await page('open', pathname))).toContain(registerLink('open'));
    expect(await page('invite', pathname)).not.toContain(registerLink('invite'));
    expect(await page('closed', pathname)).not.toContain(registerLink('closed'));
  });

  const environment = nunjucks.configure([viewsDirectory, path.join(__dirname, '..', 'node_modules', 'govuk-frontend', 'dist')], {
    autoescape: true,
    noCache: true
  });
  require('../src/lib/template-filters').registerTemplateFilters(environment);

  const visitorPage = (template, joining, extra) => mainOf(environment.render(template, {
    ...buildShellLocals({
      query: {},
      path: '/',
      originalUrl: '/acme/accessible',
      accessibleRouting: { tenant: { ...community('acme'), joining }, tenantSlug: 'acme', prefix: '/acme/accessible' }
    }, false),
    t,
    tc: createChoiceTranslator('en'),
    csrfToken: 'test-csrf',
    requiresAuth: true,
    ...extra
  }));

  it.each([
    ['feed/index.njk', { posts: [], items: [], filters: {}, pagination: {} }, 'feed.auth_required_detail'],
    ['listings/index.njk', { listings: [], categories: [], pagination: { total: 0 }, filters: {}, currentUser: {} }, null],
    ['members/index.njk', { members: [], filters: {}, pagination: {} }, null]
  ])('%s offers a visitor "Sign in", and "Register" only where they can', (template, extra, signInOrRegister) => {
    const open = visitorPage(template, 'open', extra);
    expect(open).toContain('href="/acme/accessible/login"');
    expect(open).toContain('href="/acme/accessible/register"');

    for (const joining of ['invite_only', 'closed']) {
      const main = visitorPage(template, joining, extra);
      expect(main).toContain('href="/acme/accessible/login"');
      expect(main).toContain(words('states.auth_required'));
      expect(main).not.toContain('href="/acme/accessible/register"');
      // "Sign in or register to …" is wrong where they cannot register.
      if (signInOrRegister) {
        const sentence = words(signInOrRegister, { community: 'Riverside Timebank' });
        expect(open).toContain(sentence);
        expect(main).not.toContain(sentence);
      }
    }
  });

  // A new page with a sign-up link has to ask who can use it.
  it('no template links to sign-up without asking who can join', () => {
    const templates = fs.readdirSync(viewsDirectory, { recursive: true }).map(String).filter((file) => file.endsWith('.njk'));
    const linking = templates.filter((file) => /urlFor\(\s*['"]\/register/.test(fs.readFileSync(path.join(viewsDirectory, file), 'utf8')));
    const careless = linking.filter((file) => !/\bjoining\b/.test(fs.readFileSync(path.join(viewsDirectory, file), 'utf8')));
    expect(linking.length).toBeGreaterThan(5);
    // The sign-up page itself only posts to its own address.
    expect(careless.map((file) => file.replace(/\\/g, '/'))).toEqual(['register.njk']);
  });
});

describe('the sign-in page', () => {
  it.each(['open', 'invite', 'closed'])('has a way in for someone who has never had a password (%s)', async (slug) => {
    const main = mainOf(await page(slug, '/login'));
    // One link with the whole sentence in it, like "Forgot your password?"
    // above it: it says where it goes when it is read out on its own.
    expect(linkText(main, chooseLink(slug))).toBe(`${words('auth.first_time_question')} ${words('auth.first_title')}`);
  });

  it('offers to register, to use a code, or neither', async () => {
    expect(mainOf(await page('open', '/login'))).toContain(words('auth.need_account'));

    const invite = mainOf(await page('invite', '/login'));
    expect(invite).not.toContain(words('auth.need_account'));
    expect(linkText(invite, registerLink('invite'))).toBe(`${words('auth.invite_code_question')} ${words('auth.invite_code_link')}`);

    const closed = await page('closed', '/login');
    expect(closed).not.toContain(registerLink('closed'));
    expect(mainOf(closed)).toContain(words('auth.register_not_taking_members'));
  });

  it('keeps the page they were going to when they go on to use a code', async () => {
    const groupInvitation = encodeURIComponent(`/groups/invite/${'a'.repeat(40)}`);
    const main = mainOf(await page('invite', `/login?return_to=${groupInvitation}`));
    expect(main).toContain(`href="/invite/accessible/register?return_to=${groupInvitation}"`);
  });
});

describe('choosing a first password', () => {
  const FORGOT = '/login/forgot-password';

  it('speaks of choosing a password, not of having forgotten one', async () => {
    const html = await page('invite', `${FORGOT}?first=1`);
    const main = mainOf(html);
    expect(html).toMatch(new RegExp(`<title>${words('auth.first_title')} - `));
    expect(main).toMatch(new RegExp(`<h1[^>]*>${words('auth.first_title')}</h1>`));
    expect(main).toContain(words('auth.first_description'));
    expect(main).toContain(words('auth.first_submit'));
    expect(main).not.toContain(words('auth.forgot_title'));
    // They never registered.
    expect(main).not.toContain(words('auth.forgot_email_hint'));
    // Someone new can end up here too.
    expect(main).toContain(registerLink('invite'));
  });

  it('leaves the ordinary page as it was', async () => {
    const main = mainOf(await page('invite', FORGOT));
    expect(main).toMatch(new RegExp(`<h1[^>]*>${words('auth.forgot_title')}</h1>`));
    expect(main).toContain(words('auth.forgot_email_hint'));
    expect(main).not.toContain(words('auth.first_description'));
    expect(main).not.toContain('name="first"');
  });

  async function send(body) {
    const agent = request.agent(app);
    const form = await agent.get(`/invite/accessible${FORGOT}?first=1`);
    const csrf = form.text.match(/name="_csrf" value="([^"]+)"/)[1];
    expect(form.text).toContain('<input type="hidden" name="first" value="1">');
    const response = await agent.post(`/invite/accessible${FORGOT}`).type('form').send({ _csrf: csrf, first: '1', ...body });
    return { agent, response };
  }

  it('is still the first-password page when the address needs correcting', async () => {
    const { response } = await send({ email: 'not-an-address' });
    expect(response.status).toBe(200);
    expect(mainOf(response.text)).toMatch(new RegExp(`<h1[^>]*>${words('auth.first_title')}</h1>`));
    expect(response.text).toContain('<input type="hidden" name="first" value="1">');
    expect(mainOf(response.text)).toContain(words('auth.forgot_invalid'));
  });

  it('gives the same answer whether or not the address has an account', async () => {
    api.forgotPassword.mockResolvedValueOnce({ success: true });
    const known = await send({ email: 'member@example.org' });
    api.forgotPassword.mockRejectedValueOnce(new api.ApiError('Not found', 404, {}));
    const unknown = await send({ email: 'nobody@example.org' });

    expect(known.response.headers.location).toBe(`/invite/accessible${FORGOT}?status=forgot-sent&first=1`);
    expect(unknown.response.headers.location).toBe(known.response.headers.location);

    const sent = mainOf((await known.agent.get(known.response.headers.location)).text);
    expect(sent).toContain(words('auth.first_sent_detail'));
    // An invitation works for 7 days, a reset link for an hour: promise neither.
    expect(sent).not.toContain(words('auth.forgot_sent_detail'));
    expect(sent).toContain(chooseLink('invite'));
  });

  it('is still the first-password page after too many tries', async () => {
    api.forgotPassword.mockRejectedValueOnce(new api.ApiError('Too many', 429, {}));
    const { agent, response } = await send({ email: 'member@example.org' });
    expect(response.headers.location).toBe(`/invite/accessible${FORGOT}?status=forgot-rate-limited&first=1`);
    const main = mainOf((await agent.get(response.headers.location)).text);
    expect(main).toMatch(new RegExp(`<h1[^>]*>${words('auth.first_title')}</h1>`));
    expect(main).toContain(words('auth.forgot_rate_limited'));
  });
});

describe('the sign-up page', () => {
  it('tells an invited person they need neither the form nor a code, before asking for one', async () => {
    const main = mainOf(await page('invite', '/register'));
    const notice = main.indexOf(words('auth.invited_title'));
    expect(notice).toBeGreaterThan(-1);
    expect(notice).toBeLessThan(main.indexOf('<form'));
    expect(main).toContain(words('auth.invited_body_code'));
    expect(main).toContain(chooseLink('invite'));
  });

  it('asks for the code first, and says where a code comes from', async () => {
    const main = mainOf(await page('invite', '/register'));
    expect(main).toContain(words('auth.invite_code_hint'));
    expect(t('auth.invite_code_hint')).toMatch(/ask a coordinator/i);
    expect(main.indexOf('id="invite_code"')).toBeGreaterThan(-1);
    expect(main.indexOf('id="invite_code"')).toBeLessThan(main.indexOf('id="profile_type"'));
  });

  it('lists a missing code first when the form comes back', async () => {
    const agent = request.agent(app);
    const form = await agent.get('/invite/accessible/register');
    const csrf = form.text.match(/name="_csrf" value="([^"]+)"/)[1];
    const response = await agent.post('/invite/accessible/register').type('form')
      .send({ _csrf: csrf, form_started_at: String(Date.now() - 60000), tenant_slug: 'invite' });
    const back = mainOf((await agent.get(response.headers.location)).text);
    const summary = back.slice(back.indexOf('govuk-error-summary'), back.indexOf('<h1'));
    expect([...summary.matchAll(/href="#([a-z_]+)"/g)].map((match) => match[1])[0]).toBe('invite_code');
  });

  it.each(['open', 'closed'])('has a line for an invited person where no code is asked for (%s)', async (slug) => {
    const main = mainOf(await page(slug, '/register'));
    expect(textOf(main)).toContain(`${words('auth.invited_title')} ${words('auth.invited_body')} ${words('auth.first_title')}`);
    expect(main).toContain(chooseLink(slug));
    expect(main).not.toContain(words('auth.invited_body_code'));
  });

  it('says there is no room before anyone fills in the form, and says it once', async () => {
    const info = registrationInfo('open').data;
    api.getRegistrationInfo.mockResolvedValue({ data: { ...info, can_register: true, joining: 'closed' } });
    for (const pathname of ['/register', '/register?status=register-not-taking-members']) {
      const main = mainOf(await page('open', pathname));
      expect(main.split(words('auth.register_not_taking_members')).length - 1).toBe(1);
      expect(main).toContain(words('auth.register_not_taking_members_next'));
      expect(main).not.toContain('name="first_name"');
      expect(main).toContain('href="/open/accessible/login"');
    }
  });

  it('has it too where the community has no room for new members', async () => {
    const main = mainOf(await page('open', '/register?status=register-not-taking-members'));
    expect(main).toContain(words('auth.invited_body'));
    expect(main).toContain(chooseLink('open'));
  });
});

describe('the wording', () => {
  const KEYS = [
    'home.invite_only_note', 'home.have_invite_code',
    'auth.first_time_question', 'auth.first_title', 'auth.first_description', 'auth.first_submit', 'auth.first_sent_detail',
    'auth.invite_code_question', 'auth.invite_code_link',
    'auth.invited_title', 'auth.invited_body', 'auth.invited_body_code'
  ];

  it.each(SUPPORTED_LOCALES.filter((locale) => locale !== 'en'))('is translated into %s', (locale) => {
    const translate = createTranslator(locale);
    for (const key of KEYS) {
      expect(translate(key)).not.toBe(key);
      expect(translate(key)).not.toBe(t(key));
    }
  });

  // The help guides are shared by both sites and tell people to press this.
  it.each(SUPPORTED_LOCALES)('calls the way in the same as the main site does (%s)', (locale) => {
    const main = JSON.parse(fs.readFileSync(path.join(__dirname, `../../react-frontend/public/locales/${locale}/auth.json`), 'utf8').replace(/^\uFEFF/, ''));
    expect(createTranslator(locale)('auth.first_title')).toBe(main.forgot_password.first_title);
  });
});
