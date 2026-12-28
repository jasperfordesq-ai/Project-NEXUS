// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * A message over the limit was cut to 10,000 characters, sent, and reported as
 * sent, so its end was lost without a word. It is refused now, as in a group.
 */
const express = require('express');
const request = require('supertest');

jest.mock('../src/lib/api', () => {
  class ApiError extends Error {}
  const target = {
    ApiError,
    ApiOfflineError: class ApiOfflineError extends Error {},
    callMessageApi: jest.fn().mockResolvedValue({ data: {} }),
    callConversationApi: jest.fn().mockResolvedValue({ data: {} }),
    callFederationApi: jest.fn().mockResolvedValue({ data: {} }),
  };
  return new Proxy(target, { get: (t, prop) => (prop in t ? t[prop] : jest.fn().mockResolvedValue({ data: [] })) });
});
jest.mock('../src/lib/auditLogger', () => ({
  audit: new Proxy({}, { get: () => () => (req, res, next) => next() }),
}));

const api = require('../src/lib/api');

function mount(prefix, router) {
  const app = express();
  app.use(express.urlencoded({ extended: true, limit: '256kb' }));
  app.use(prefix, (req, res, next) => {
    req.signedCookies = { token: 'token:test' };
    req.token = 'token:test';
    res.locals.urlFor = (value) => String(value);
    next();
  }, router);
  return app;
}

const messages = mount('/messages', require('../src/routes/messages'));
const federation = mount('/federation', require('../src/routes/federation-actions'));
const LONG = `${'a'.repeat(9995)} meet at noon`;
const FULL = '\u{1F600}'.repeat(10000); // 10,000 characters, as the API counts them

const FORMS = [
  ['a private message', messages, '/messages/22', {}, () => api.callMessageApi, 'message-too-long'],
  ['an edited message', messages, '/messages/22/m/5/edit', {}, () => api.callMessageApi, 'message-too-long'],
  ['a group message', messages, '/messages/groups/7', {}, () => api.callConversationApi, 'group-message-too-long'],
  ['a message to another community', federation, '/federation/messages', { receiver_id: 9, receiver_tenant_id: 3 }, () => api.callFederationApi, 'message-too-long'],
];

beforeEach(() => jest.clearAllMocks());

it.each(FORMS)('%s over the limit is refused, not cut', async (name, app, url, extra, call, status) => {
  const response = await request(app).post(url).type('form').send({ ...extra, body: LONG });
  expect(response.headers.location).toContain(`status=${status}`);
  expect(call()).not.toHaveBeenCalled();
});

it.each(FORMS)('%s at the limit goes out whole', async (name, app, url, extra, call) => {
  const response = await request(app).post(url).type('form').send({ ...extra, body: FULL });
  expect(response.headers.location).not.toContain('too-long');
  expect(JSON.stringify(call().mock.calls)).toContain(FULL);
});
