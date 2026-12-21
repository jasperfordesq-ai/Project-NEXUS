// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * 🔴 Regression cover for how scripts/predeploy-ci-verify.mjs reads ONE commit's
 * CI runs into a per-check verdict.
 *
 * On 2026-09-30 run 36777243634 on 3a1cd1164 had "PHP Tests (shard 5)" and
 * "(shard 9)" cancelled by a later push, and the other eight shards green. The
 * verifier then reported "PHP Tests — passed on 3a1cd1164" for a later deploy
 * commit: cancelled shards were skipped before the matrix rule ran, so any
 * green sibling made the whole check green. Two tenths of the PHP suite had
 * never run, and the deploy gate inherited a pass nobody produced.
 *
 * commitVerdicts() is pure — it takes runs already fetched from GitHub — so
 * every branch here runs without `gh`, a network or a particular git history.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

const { commitVerdicts, WORKFLOWS } = await import('../predeploy-ci-verify.mjs');

const CI = WORKFLOWS.find((w) => w.file === 'ci.yml');

const phpShards = (overrides = {}) =>
  Array.from({ length: 10 }, (_, i) => ({
    name: `PHP Tests (shard ${i + 1})`,
    conclusion: overrides[i + 1] === undefined ? 'success' : overrides[i + 1],
  }));

test('a run whose shards all passed is success evidence', () => {
  const { verdicts } = commitVerdicts([{ runId: 1, wf: CI, jobs: phpShards() }]);
  assert.deepEqual(verdicts.get('PHP Tests'), { conclusion: 'success', runId: 1 });
});

test('cancelled shards beside green ones are NOT success evidence (run 36777243634)', () => {
  const { verdicts } = commitVerdicts([
    { runId: 36777243634, wf: CI, jobs: phpShards({ 5: 'cancelled', 9: 'cancelled' }) },
  ]);
  assert.equal(verdicts.has('PHP Tests'), false,
    'a partly-cancelled matrix run must leave the check unresolved so the walk continues');
});

test('a shard with no conclusion beside green ones is NOT success evidence', () => {
  const { verdicts } = commitVerdicts([{ runId: 2, wf: CI, jobs: phpShards({ 3: null }) }]);
  assert.equal(verdicts.has('PHP Tests'), false);
});

test('a partly-cancelled newer run yields to a complete older run of the same commit', () => {
  const { verdicts } = commitVerdicts([
    { runId: 20, wf: CI, jobs: phpShards({ 5: 'cancelled' }) }, // newest first
    { runId: 10, wf: CI, jobs: phpShards() },
  ]);
  assert.deepEqual(verdicts.get('PHP Tests'), { conclusion: 'success', runId: 10 });
});

test('a failed shard still refuses even when fail-fast cancelled its siblings', () => {
  const { verdicts } = commitVerdicts([
    { runId: 3, wf: CI, jobs: phpShards({ 2: 'failure', 5: 'cancelled', 9: 'cancelled' }) },
  ]);
  assert.deepEqual(verdicts.get('PHP Tests'), { conclusion: 'failure', runId: 3 });
});

test('the newest run that decides still stands over an older one', () => {
  const { verdicts } = commitVerdicts([
    { runId: 20, wf: CI, jobs: phpShards() },
    { runId: 10, wf: CI, jobs: phpShards({ 4: 'failure' }) },
  ]);
  assert.deepEqual(verdicts.get('PHP Tests'), { conclusion: 'success', runId: 20 });
});

test('a wholly cancelled or skipped job is not evidence either way', () => {
  const { verdicts } = commitVerdicts([
    { runId: 4, wf: CI, jobs: [
      { name: 'Migration Safety Gate', conclusion: 'cancelled' },
      { name: 'PHP Tests (shard ${{ matrix.shard }})', conclusion: 'skipped' },
    ] },
  ]);
  assert.equal(verdicts.has('Migration Safety Gate'), false);
  assert.equal(verdicts.has('PHP Tests'), false);
});

test('one partly-cancelled matrix does not taint a different check in the same run', () => {
  const { verdicts } = commitVerdicts([
    { runId: 5, wf: CI, jobs: [
      ...phpShards({ 5: 'cancelled' }),
      { name: 'Migration Safety Gate', conclusion: 'success' },
    ] },
  ]);
  assert.equal(verdicts.has('PHP Tests'), false);
  assert.deepEqual(verdicts.get('Migration Safety Gate'), { conclusion: 'success', runId: 5 });
});

test('a job the verifier does not know is reported, not treated as evidence', () => {
  const { verdicts, unknown } = commitVerdicts([
    { runId: 6, wf: CI, jobs: [{ name: 'Brand New Gate', conclusion: 'success' }] },
  ]);
  assert.equal(verdicts.size, 0);
  assert.deepEqual(unknown, ['Brand New Gate  (ci.yml)']);
});

// ---------------------------------------------------------------------------
// 🔴 E-145 ci-gates-04: the verifier said "fully checked — safe to deploy" on
// f68727da2d while Security Scan run 50761439820 on that same commit was red.
// It must now print a loud WARNING when the newest finished Security Scan on
// the deploy commit or on main failed. It must NOT refuse: whether a red scan
// should block a deploy is an open owner decision, so the exit code is
// untouched and only the pure helpers below decide what is printed.
// ---------------------------------------------------------------------------

const { securityScanRedRuns, formatSecurityScanWarning } = await import('../predeploy-ci-verify.mjs');

const scanRun = (databaseId, conclusion, status = 'completed') => ({ databaseId, status, conclusion });

test('a red Security Scan on the deploy commit is reported (run 50761439820)', () => {
  const reds = securityScanRedRuns({
    onCommit: [scanRun(50761439820, 'failure')],
    onMain: [scanRun(50761439820, 'failure')],
  });
  assert.deepEqual(reds, [{ where: 'the deploy commit', runId: 50761439820, conclusion: 'failure' }],
    'the same run seen on the commit and on main is reported once');
});

test('a red Security Scan on main is reported even when the deploy commit has no scan', () => {
  const reds = securityScanRedRuns({ onCommit: [], onMain: [scanRun(77, 'failure')] });
  assert.deepEqual(reds, [{ where: 'main', runId: 77, conclusion: 'failure' }]);
});

test('green on the commit but red on main reports main only', () => {
  const reds = securityScanRedRuns({ onCommit: [scanRun(10, 'success')], onMain: [scanRun(11, 'timed_out')] });
  assert.deepEqual(reds, [{ where: 'main', runId: 11, conclusion: 'timed_out' }]);
});

test('green Security Scans produce no warning', () => {
  assert.deepEqual(securityScanRedRuns({ onCommit: [scanRun(1, 'success')], onMain: [scanRun(1, 'success')] }), []);
});

test('the newest FINISHED, non-cancelled scan decides; in-progress and cancelled runs are not evidence', () => {
  // newest first, as gh run list returns them
  const reds = securityScanRedRuns({
    onCommit: [scanRun(30, null, 'in_progress'), scanRun(20, 'cancelled'), scanRun(10, 'failure')],
    onMain: [scanRun(40, 'success'), scanRun(10, 'failure')],
  });
  assert.deepEqual(reds, [{ where: 'the deploy commit', runId: 10, conclusion: 'failure' }]);
});

test('a newer green scan on main clears an older red one', () => {
  assert.deepEqual(securityScanRedRuns({ onCommit: [], onMain: [scanRun(9, 'success'), scanRun(8, 'failure')] }), []);
});

test('the warning is loud, names the failed step and says it does not block', () => {
  const lines = formatSecurityScanWarning(
    [{ where: 'the deploy commit', runId: 50761439820, conclusion: 'failure' }],
    new Map([[50761439820, ['Security Vulnerability Scan › Composer Audit']]]),
  );
  const text = lines.join('\n');
  assert.match(text, /WARNING: Security Scan is RED on the deploy commit/);
  assert.match(text, /Composer Audit/);
  assert.match(text, /actions\/runs\/50761439820/);
  assert.match(text, /does NOT block/);
  assert.match(text, /SECURITY_SCAN_RED=50761439820/, 'the wrapper keys its closing reminder on this marker');
});

test('no red scans means no warning lines at all', () => {
  assert.deepEqual(formatSecurityScanWarning([], new Map()), []);
});
