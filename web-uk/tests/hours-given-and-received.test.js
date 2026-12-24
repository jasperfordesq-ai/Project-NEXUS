// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * A member's hours on the accessible site (owner's decision, 24 December 2026):
 * hours given are the help a member gave, hours received the help they had.
 *
 * The API does the counting. Three things were wrong on this side of it:
 * - the lists of members cut the halves off, so 16.5 hours read as 16;
 * - so did the leaderboard: 17.5 hours read as 17 on one page and 18 on the other;
 * - the activity page explained the net balance the wrong way round. It is hours
 *   given less hours received, so above nought means more help given than had.
 *   Only people using a screen reader are told, which is how it went unnoticed.
 */

const express = require('express');
const request = require('supertest');

jest.mock('../src/lib/api', () => {
  class ApiError extends Error {
    constructor(message, status, data = {}) {
      super(message);
      this.name = 'ApiError';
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

const api = require('../src/lib/api');
const { createTranslator, createChoiceTranslator } = require('../src/lib/localization');

function createApp(locale = 'en') {
  const app = express();
  app.use((req, res, next) => {
    req.signedCookies = { token: 'test-token' };
    req.token = 'test-token';
    req.flash = () => [];
    res.locals.t = createTranslator(locale);
    res.locals.tc = createChoiceTranslator(locale);
    res.locals.urlFor = (value) => value;
    res.render = (view, locals = {}) => res.json({ view, locals });
    next();
  });
  app.use('/members', require('../src/routes/members'));
  app.use('/activity', require('../src/routes/activity'));
  app.use('/leaderboard', require('../src/routes/leaderboard'));
  return app;
}

describe('hours given and received', () => {
  it('shows halves in the list of members', async () => {
    api.getAlgorithmInfo.mockResolvedValue({ data: { members: { key: 'alphabetical', name: 'x' } } });
    api.getMemberConnectionStatus.mockResolvedValue({ data: { status: 'none' } });
    api.getUsers.mockResolvedValue({
      data: [
        { id: 7, name: 'Arthur', total_hours_given: 14, total_hours_received: 16.5 },
        { id: 8, name: 'Bea', total_hours_given: 1250.5, total_hours_received: 0 },
        { id: 9, name: 'Cyril' }
      ],
      meta: { total_items: 3, per_page: 20, offset: 0, has_more: false }
    });

    const response = await request(createApp()).get('/members');

    expect(response.body.locals.users.map((user) => [user.hoursGivenLabel, user.hoursReceivedLabel]))
      .toEqual([['14', '16.5'], ['1,250.5', '0'], ['0', '0']]);
  });

  it.each([
    ['/leaderboard?type=credits_earned', ['17.5', '14.0', '1,250.5']],
    ['/leaderboard?type=vol_hours', ['17.5', '14.0', '1,250.5']],
    ['/leaderboard/competitive?type=credits_earned', ['17.5', '14.0', '1,250.5']],
    ['/leaderboard/competitive?type=volunteer_hours', ['17.5', '14.0', '1,250.5']],
    // Points are whole numbers and stay that way.
    ['/leaderboard?type=xp', ['18', '14', '1,251']],
    ['/leaderboard/competitive?type=xp', ['18', '14', '1,251']]
  ])('shows halves in a leaderboard of hours (%s)', async (path, scores) => {
    api.callGamificationApi.mockImplementation(async (token, method, apiPath) => (apiPath.startsWith('/leaderboard')
      ? {
        // The database adds hours up as text ("17.50"), so that is what arrives.
        data: [
          { rank: 1, user_id: 7, name: 'Desmond', score: '17.50' },
          { rank: 2, user_id: 8, name: 'Arthur', score: 14 },
          { rank: 3, user_id: 9, name: 'Linda', score: 1250.5 }
        ],
        meta: {}
      }
      : { data: {} }));

    const { locals } = (await request(createApp()).get(path)).body;

    expect((locals.leaderboard || locals.competitive).rows.map((row) => row.scoreLabel)).toEqual(scores);
  });

  it.each([
    ['en', 6.5, 'You have given more help than you have received.'],
    ['en', -2.5, 'You have received more help than you have given.'],
    ['en', 0, 'Your hours given and received are balanced.'],
    ['de', 6.5, 'Sie haben mehr Hilfe gegeben, als Sie erhalten haben.'],
    ['de', -2.5, 'Sie haben mehr Hilfe erhalten, als Sie gegeben haben.']
  ])('explains the net balance the right way round (%s, %s)', async (locale, balance, meaning) => {
    api.callProfileApi.mockResolvedValue({ data: { hours_summary: { hours_given: 16.5, hours_received: 10, net_balance: balance } } });

    const response = await request(createApp(locale)).get('/activity/insights');

    expect(response.body.locals.activity.netBalanceInsight.meaning).toBe(meaning);
  });
});
