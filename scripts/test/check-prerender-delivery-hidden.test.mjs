// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * 🔴 Regression cover for how scripts/check-prerender-delivery.mjs treats a
 * community that is hidden from search engines on purpose
 * (`tenants.robots_directive` contains "noindex").
 *
 * No page is made for such a community, so a crawler gets the empty shell with
 * `X-Robots-Tag: noindex`: "do not list this". The probe counted that as BLANK,
 * the platform-wide "crawlers get nothing" fault, on every deploy after the
 * demonstration community went live (24-26 Dec 2026).
 *
 * It is excused only when the plan says the community is hidden AND the answer
 * itself says noindex. A hidden community whose page does NOT say so is worse
 * than blank: search engines may list it. That is its own failure.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const { hiddenOriginsFromPlan, saysNoindex, verdictFor, originsFromArgs } = await import(
  '../check-prerender-delivery.mjs'
);

const PLAN = {
  tenants: [
    { tenant_id: 1, slug: 'master', host: 'app.example.net', prefix: '', hidden: false, routes: ['/'] },
    { tenant_id: 18, slug: 'demo', host: 'app.example.net', prefix: '/demo', hidden: true, routes: [] },
  ],
};
const DEMO = 'https://app.example.net/demo';

function result(over = {}) {
  return {
    status: 200, bytes: 60000, hasH1: true, hasDescription: true, emptyRoot: false,
    isShell: false, real: true, pausedNotice: false, noindex: false, error: null, ...over,
  };
}
const shell = (over = {}) => result({
  bytes: 4146, hasH1: false, hasDescription: false, emptyRoot: true, isShell: true, real: false, ...over,
});

test('the plan names the hidden communities; only a real `true` counts', () => {
  assert.deepEqual(hiddenOriginsFromPlan(PLAN), [DEMO]);
  assert.deepEqual(hiddenOriginsFromPlan({
    tenants: [
      { host: 'a.example.org', prefix: '', hidden: 'true' },
      { host: 'b.example.org', prefix: '', hidden: 1 },
      { host: 'c.example.org', prefix: '' },
    ],
  }), []);
  assert.deepEqual(hiddenOriginsFromPlan(null), []);
});

test('noindex is read from the response header or the robots tag', () => {
  assert.equal(saysNoindex('noindex', ''), true);
  assert.equal(saysNoindex('NOINDEX, nofollow', ''), true);
  assert.equal(saysNoindex(null, '<meta name="robots" content="noindex, nofollow">'), true);
  assert.equal(saysNoindex(null, "<meta content='noindex' name='robots'>"), true);
  assert.equal(saysNoindex(null, '<meta name="robots" content="index, follow">'), false);
  assert.equal(saysNoindex(null, '<meta name="description" content="what noindex means">'), false);
  assert.equal(saysNoindex(null, '<p>noindex</p>'), false);
  assert.equal(saysNoindex(null, null), false);
});

test('a hidden community that says noindex is expected, shell or not', () => {
  assert.equal(verdictFor(shell({ noindex: true }), { hidden: true }), 'hidden');
  assert.equal(verdictFor(result({ noindex: true }), { hidden: true }), 'hidden');
});

test('a hidden community that does NOT say noindex is exposed', () => {
  assert.equal(verdictFor(result(), { hidden: true }), 'exposed');
  assert.equal(verdictFor(shell(), { hidden: true }), 'exposed');
  // Production, 26 Dec 2026: an old copy of the demo home page, no heading.
  assert.equal(verdictFor(result({ bytes: 13511, hasH1: false, real: false }), { hidden: true }), 'exposed');
});

test('an error from a hidden community is still a fault', () => {
  assert.equal(verdictFor(shell({ status: 502, noindex: true }), { hidden: true }), 'blank');
  assert.equal(verdictFor(shell({ status: 502 }), { hidden: true }), 'blank');
  assert.equal(verdictFor(result({ error: 'timeout', real: false }), { hidden: true }), 'unavailable');
});

test('the same noindex shell from any other community is still blank', () => {
  assert.equal(verdictFor(shell({ noindex: true }), { hidden: false }), 'blank');
  assert.equal(verdictFor(shell({ noindex: true })), 'blank');
});

test('--from-plan carries the hidden addresses; addresses given by hand carry none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-plan-hidden-'));
  const file = path.join(dir, 'plan.json');
  fs.writeFileSync(file, JSON.stringify(PLAN));
  try {
    const chosen = originsFromArgs([`--from-plan=${file}`]);
    assert.deepEqual(chosen.origins, ['https://app.example.net', DEMO]);
    assert.deepEqual(chosen.hidden, [DEMO]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.deepEqual(originsFromArgs(['app.example.net/demo']).hidden, []);
});
