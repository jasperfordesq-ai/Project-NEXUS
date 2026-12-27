// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import {
  challengeStep, daysLeft, formatDeadline, ideaStep, isWebAddress, NEXT_STATUSES, parseCriteria, timeLeft,
} from './challengeStage';

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

describe('where a challenge is', () => {
  it('counts whole days, today included, and never below none', () => {
    const now = Date.parse('2027-07-10T12:00:00Z');
    expect(daysLeft('2027-07-10T20:00:00Z', now)).toBe(1);
    expect(daysLeft('2027-07-12T11:00:00Z', now)).toBe(2);
    expect(daysLeft('2027-07-01T00:00:00Z', now)).toBe(0);
    expect([daysLeft(null, now), daysLeft('soon', now)]).toEqual([null, null]);
  });

  it('says how long there is to share an idea, then to vote, then nothing', () => {
    const dates = { submission_deadline: inDays(1.5), voting_deadline: inDays(5.5) };
    expect(timeLeft({ status: 'open', ...dates })).toEqual({ key: 'challenge.days_left_ideas', count: 2 });
    expect(timeLeft({ status: 'open', ...dates, submission_deadline: inDays(-1) })).toEqual({ key: 'support.days_left_short', count: 6 });
    expect(timeLeft({ status: 'voting', ...dates })).toEqual({ key: 'support.days_left_short', count: 6 });
    expect(timeLeft({ status: 'closed', ...dates })).toBeNull();
  });

  it('puts the challenge at the right step', () => {
    expect(challengeStep({ status: 'draft' }, false)).toBeNull();
    expect(challengeStep({ status: 'open' }, false)).toBe(0);
    expect(challengeStep({ status: 'open', submission_deadline: inDays(-1) }, false)).toBe(1);
    expect(challengeStep({ status: 'voting' }, false)).toBe(1);
    expect(challengeStep({ status: 'voting', voting_deadline: inDays(-1) }, false)).toBe(2);
    expect(challengeStep({ status: 'evaluating' }, false)).toBe(2);
    expect([challengeStep({ status: 'closed' }, false), challengeStep({ status: 'closed' }, true)]).toEqual([3, 4]);
  });

  it('puts the idea at the right step, with the sentence that goes with it', () => {
    expect(ideaStep('submitted', { status: 'open', voting_deadline: inDays(3) })).toEqual({ step: 1, note: 'note_voting_until' });
    expect(ideaStep('submitted', { status: 'open' })).toEqual({ step: 1, note: 'note_voting' });
    expect(ideaStep('shortlisted', { status: 'evaluating' })).toEqual({ step: 2, note: 'note_review' });
    expect(ideaStep('submitted', { status: 'closed' })).toEqual({ step: 3, note: 'note_closed' });
    expect(ideaStep('winner', { status: 'closed' })).toEqual({ step: 4, note: 'note_chosen' });
  });

  it('offers no stage twice and never the one it is at', () => {
    for (const [from, next] of Object.entries(NEXT_STATUSES)) {
      const targets = next.map(({ to }) => to);
      expect(targets).not.toContain(from);
      expect(new Set(targets).size).toBe(targets.length);
    }
  });
});

describe('reading what is stored', () => {
  it('reads the ways ideas are chosen however they were saved', () => {
    expect(parseCriteria('["Cheap", " ", "Quick"]')).toEqual(['Cheap', 'Quick']);
    expect(parseCriteria(['Cheap'])).toEqual(['Cheap']);
    expect(parseCriteria('Cheap and quick')).toEqual(['Cheap and quick']);
    expect([parseCriteria(null), parseCriteria(''), parseCriteria('{}')]).toEqual([[], [], []]);
  });

  it('shows a deadline on the community’s clock, not the phone’s', () => {
    // Late evening in Tokyo is still the 15th there, whatever day it is here.
    expect(formatDeadline('2027-07-15T23:30:00+09:00')).toMatch(/15/);
    expect(formatDeadline('2027-07-15T00:30:00+09:00')).toMatch(/15/);
    expect(formatDeadline('2027-07-15T20:00:00-10:00')).toMatch(/15/);
    expect(formatDeadline('2027-07-15T23:59:59+09:00')).not.toMatch(/59/);
    expect([formatDeadline(null), formatDeadline('soon')]).toEqual([null, null]);
  });

  it('opens web addresses only', () => {
    expect(['https://a.org', 'HTTP://a.org', 'javascript:alert(1)', 'a.org', '', null].map(isWebAddress)).toEqual([true, true, false, false, false, false]);
  });
});
