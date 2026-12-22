// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

// E-145 r3b-webuk-01: Laravel deliberately lets a member of a sub-community
// sign in at its parent's accessible page, but the token it issues belongs to
// the member's OWN community. web-uk stored the address's community instead, so
// the first refresh (about 15 minutes later) was refused and signed them out.

const express = require('express');
const cookieParser = require('cookie-parser');
const session = require('express-session');
const request = require('supertest');

jest.mock('../src/lib/api', () => ({
  ApiError: class ApiError extends Error {
    constructor(message, status, data) {
      super(message);
      this.status = status;
      this.data = data;
    }
  },
  ApiOfflineError: class ApiOfflineError extends Error {},
  getTenantBootstrap: jest.fn(),
  getTenants: jest.fn(),
  login: jest.fn(),
  refreshToken: jest.fn(),
  setupRequiredTwoFactor: jest.fn(),
  verify2fa: jest.fn(),
  invalidateUserCache: jest.fn()
}));

const api = require('../src/lib/api');
const { requireAuth } = require('../src/middleware/auth');
const { tenantRouting } = require('../src/middleware/tenant-routing');
const authRouter = require('../src/routes/auth');

// hub (2) > child (101) > grandchild (102); top (1) is above hub.
const COMMUNITIES = [
  { id: 1, slug: 'top', children: [2] },
  { id: 2, slug: 'hub', children: [101] },
  { id: 101, slug: 'child', children: [102] },
  { id: 102, slug: 'grandchild', children: [] }
];

function jwt(claims, secondsFromNow = 900) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'HS256' })}.${encode({ exp: Math.floor(Date.now() / 1000) + secondsFromNow, ...claims })}.signature`;
}

// The access token has already run out, so the next page must refresh.
function tokens(claims) {
  return {
    success: true,
    access_token: jwt({ role: 'member', ...claims }, -1),
    refresh_token: `refresh-of-${claims.tenant_id}`,
    expires_in: 900,
    refresh_expires_in: 3600
  };
}

function bootstrap(community) {
  return {
    data: {
      id: community.id,
      slug: community.slug,
      name: community.slug,
      tenant_switcher: {
        source: 'children',
        items: community.children.map((id) => {
          const child = COMMUNITIES.find((entry) => entry.id === id);
          return { id, slug: child.slug, name: child.slug };
        })
      }
    }
  };
}

function createApp() {
  const app = express();
  app.use(cookieParser('sub-community-test-secret'));
  app.use(express.urlencoded({ extended: false }));
  app.use(session({ secret: 'sub-community-session', resave: false, saveUninitialized: true }));
  app.use(tenantRouting);
  app.use((req, res, next) => {
    res.locals.urlFor = (pathname) => `${req.accessibleRouting?.prefix || ''}${pathname}`;
    res.render = (view, locals = {}) => res.json({ view, locals });
    next();
  });
  app.use(authRouter);
  app.get('/dashboard', requireAuth, (req, res) => res.json({ community: req.accessibleRouting.tenantSlug }));
  return app;
}

const SIGN_IN_PATHS = {
  password: async (agent, mount, claims) => {
    api.login.mockResolvedValueOnce(tokens(claims));
    return agent.post(`${mount}/login`).type('form').send({ email: 'member@example.test', password: 'password' });
  },
  'two-step': async (agent, mount, claims) => {
    api.login.mockResolvedValueOnce({ requires_2fa: true, two_factor_token: 'challenge' });
    api.verify2fa.mockResolvedValueOnce(tokens(claims));
    await agent.post(`${mount}/login`).type('form').send({ email: 'member@example.test', password: 'password' });
    return agent.post(`${mount}/login/two-factor`).type('form').send({ code: '123456' });
  },
  'forced two-step set-up': async (agent, mount, claims) => {
    api.login.mockResolvedValueOnce({ requires_2fa_setup: true, two_factor_token: 'setup' });
    api.setupRequiredTwoFactor.mockResolvedValueOnce({
      data: { login_complete: true, backup_codes: ['one'], ...tokens(claims) }
    });
    await agent.post(`${mount}/login`).type('form').send({ email: 'member@example.test', password: 'password' });
    await agent.post(`${mount}/login/two-factor/setup`).type('form').send({ code: '123456' });
    return agent.post(`${mount}/login/two-factor/setup/complete`).type('form').send({});
  }
};

describe('signing in at a parent community', () => {
  let agent;

  beforeEach(() => {
    jest.resetAllMocks();
    api.getTenants.mockResolvedValue({ data: COMMUNITIES.map(({ id, slug }) => ({ id, slug })) });
    api.getTenantBootstrap.mockImplementation(async ({ slug, host }) => {
      const community = host ? null : COMMUNITIES.find((entry) => entry.slug === slug);
      if (!community) throw new api.ApiError('not found', 404, {});
      return bootstrap(community);
    });
    // Laravel's rule: a refresh token works only in the community it was issued
    // for; a permitted manager may refresh in the community being visited.
    api.refreshToken.mockImplementation(async (token, slug) => {
      const home = COMMUNITIES.find((entry) => token === `refresh-of-${entry.id}`);
      const visiting = token === 'refresh-of-1' && slug === 'hub';
      if (home.slug !== slug && !visiting) {
        throw new api.ApiError('refused', 401, { errors: [{ code: 'AUTH_TOKEN_INVALID' }] });
      }
      return { access_token: jwt({ tenant_id: home.id }), refresh_token: token, expires_in: 900, refresh_expires_in: 3600 };
    });
    agent = request.agent(createApp());
  });

  it.each(Object.keys(SIGN_IN_PATHS))('takes a sub-community member home and keeps them signed in (%s)', async (path) => {
    const signedIn = await SIGN_IN_PATHS[path](agent, '/hub/accessible', { tenant_id: 101 });

    expect(signedIn.status).toBe(302);
    expect(signedIn.headers.location).toBe('/child/accessible/dashboard');

    const page = await agent.get(signedIn.headers.location);
    expect(api.refreshToken).toHaveBeenCalledWith('refresh-of-101', 'child');
    expect(page.status).toBe(200);
    expect(page.body.community).toBe('child');
  });

  it('takes a sub-community\'s own tenant super admin home, two levels down', async () => {
    const signedIn = await SIGN_IN_PATHS.password(agent, '/hub/accessible', {
      tenant_id: 102, role: 'admin', is_tenant_super_admin: true
    });
    expect(signedIn.headers.location).toBe('/grandchild/accessible/dashboard');
    expect((await agent.get(signedIn.headers.location)).status).toBe(200);
  });

  it('leaves a visiting manager from above where they signed in', async () => {
    const signedIn = await SIGN_IN_PATHS.password(agent, '/hub/accessible', {
      tenant_id: 1, role: 'admin', is_tenant_super_admin: true
    });
    expect(signedIn.headers.location).toBe('/hub/accessible/dashboard');
    expect((await agent.get(signedIn.headers.location)).body.community).toBe('hub');
    expect(api.refreshToken).toHaveBeenCalledWith('refresh-of-1', 'hub');
  });

  it.each([{ is_super_admin: true }, { is_god: true }, { role: 'super_admin' }, { role: 'god' }])(
    'leaves a platform administrator where they signed in (%j)', async (flags) => {
      const signedIn = await SIGN_IN_PATHS.password(agent, '/hub/accessible', { tenant_id: 101, ...flags });
      expect(signedIn.headers.location).toBe('/hub/accessible/dashboard');
      expect(api.getTenants).not.toHaveBeenCalled();
    }
  );

  it('does not look anything up for a member of the community itself', async () => {
    const signedIn = await SIGN_IN_PATHS.password(agent, '/hub/accessible', { tenant_id: 2 });
    expect(signedIn.headers.location).toBe('/hub/accessible/dashboard');
    expect(api.getTenants).not.toHaveBeenCalled();
  });

  it('still signs the member in when the community list cannot be read', async () => {
    api.getTenants.mockRejectedValueOnce(new api.ApiOfflineError('down'));
    const signedIn = await SIGN_IN_PATHS.password(agent, '/hub/accessible', { tenant_id: 101 });
    expect(signedIn.status).toBe(302);
    expect(signedIn.headers.location).toBe('/hub/accessible/dashboard');
  });
});
