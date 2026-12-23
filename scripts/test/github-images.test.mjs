// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * scripts/deploy/github-images.mjs: ask GitHub to build one deploy's images,
 * wait for them, and hand their fingerprints to scripts/deploy.sh.
 *
 * What must never happen: another commit's images being deployed, a failed
 * build being read as finished, or an answer that is not exactly one line.
 *
 * GitHub is a small in-memory stand-in that answers the same `gh` commands.
 */

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { REPOSITORY, imagesLine, startBuild, waitForBuild } from '../deploy/github-images.mjs';

const COMMIT = '0123456789abcdef0123456789abcdef01234567';
const OTHER = 'f'.repeat(40);
const DIGEST = { app: `sha256:${'a'.repeat(64)}`, frontend: `sha256:${'b'.repeat(64)}`, webuk: `sha256:${'c'.repeat(64)}` };
const LINE = `app@${DIGEST.app},frontend@${DIGEST.frontend},webuk@${DIGEST.webuk}`;
const manifest = (over = {}) => ({ commit: COMMIT, repository: REPOSITORY, images: { ...DIGEST }, ...over });

/**
 * GitHub, as far as this tool can see it. `runs` is newest first, as gh lists
 * them. It answers only the fields that were asked for, like the real one.
 */
function fakeGitHub({ runs = [], result = manifest(), onDispatch = () => {}, failDispatch = 0, failView = 0, failList = 0 } = {}) {
  const state = { runs: [...runs], dispatched: [], downloads: 0, slow: null };
  const gh = (args) => {
    const at = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
    const asked = (one) => Object.fromEntries(at('--json').split(',').map((field) => [field, one[field]]));
    if (args[0] === 'run' && args[1] === 'list') {
      if (failList-- > 0) throw new Error('error connecting to api.github.com');
      // A run that was just started can be missing from the list for a while.
      if (state.slow && state.slow.after-- <= 0) { state.runs.unshift(state.slow.run); state.slow = null; }
      return JSON.stringify(state.runs.filter((r) => !at('--event') || r.event === at('--event')).map(asked));
    }
    if (args[0] === 'workflow' && args[1] === 'run') {
      if (failDispatch-- > 0) throw new Error('HTTP 404: workflow deploy-images.yml not found on the default branch');
      state.dispatched.push(at('-f'));
      onDispatch(state);
      return '';
    }
    if (args[0] === 'run' && args[1] === 'view') {
      if (failView-- > 0) throw new Error('error connecting to api.github.com');
      const run = state.runs.find((r) => String(r.databaseId) === String(args[2]));
      const now = Array.isArray(run.later) && run.later.length ? Object.assign(run, run.later.shift()) : run;
      return JSON.stringify(asked(now));
    }
    if (args[0] === 'run' && args[1] === 'download') {
      state.downloads += 1;
      if (result === null) throw new Error('no artifact matches any of the names or patterns provided');
      mkdirSync(at('--dir'), { recursive: true });
      writeFileSync(path.join(at('--dir'), 'deploy-images.json'), typeof result === 'string' ? result : JSON.stringify(result));
      return '';
    }
    throw new Error(`unexpected gh call: ${args.join(' ')}`);
  };
  return { gh, state };
}
const NOW = Date.parse('2026-12-22T12:00:00Z');
const daysAgo = (days) => new Date(NOW - days * 86_400_000).toISOString();
const run = (id, status, conclusion = '', commit = COMMIT) => ({
  databaseId: id, displayTitle: `Deploy images for ${commit}`, status, conclusion, url: `https://github.test/runs/${id}`,
  event: 'workflow_dispatch', createdAt: daysAgo(0),
});
/** The image store: answers 200 for every image unless told otherwise. */
const store = (status = 200, tokenStatus = 200) => async (url) => (String(url).includes('/token')
  ? { ok: tokenStatus === 200, status: tokenStatus, json: async () => ({ token: 't' }) }
  : { ok: status === 200, status });
const quiet = { log: () => {}, sleep: async () => {}, now: () => NOW };

// ── starting ────────────────────────────────────────────────────────────────

test('starts a build for exactly this commit and returns the run it created', async () => {
  const { gh, state } = fakeGitHub({
    runs: [run(9, 'completed', 'success', OTHER)],
    onDispatch: (s) => s.runs.unshift(run(10, 'queued')),
  });
  assert.equal(await startBuild({ gh, commit: COMMIT, ...quiet }), '10');
  assert.deepEqual(state.dispatched, [`commit=${COMMIT}`]);
});

test('uses a finished build of the same commit instead of starting another', async () => {
  const { gh, state } = fakeGitHub({ runs: [run(12, 'completed', 'success'), run(11, 'completed', 'success')] });
  assert.equal(await startBuild({ gh, commit: COMMIT, ...quiet }), '12');
  assert.deepEqual(state.dispatched, []);
});

test('joins a build of the same commit that is still going', async () => {
  const { gh, state } = fakeGitHub({ runs: [run(13, 'in_progress')] });
  assert.equal(await startBuild({ gh, commit: COMMIT, ...quiet }), '13');
  assert.deepEqual(state.dispatched, []);
});

test('starts again after a failed build, and never returns the failed one', async () => {
  const { gh } = fakeGitHub({
    runs: [run(20, 'completed', 'failure')],
    onDispatch: (s) => s.runs.unshift(run(21, 'queued')),
  });
  assert.equal(await startBuild({ gh, commit: COMMIT, ...quiet }), '21');
});

test('keeps trying while GitHub is still picking up a workflow that was only just pushed', async () => {
  const { gh } = fakeGitHub({ failDispatch: 3, onDispatch: (s) => s.runs.unshift(run(30, 'queued')) });
  assert.equal(await startBuild({ gh, commit: COMMIT, ...quiet }), '30');
});

test('gives up with GitHub\'s own reason when the build cannot be started', async () => {
  const { gh } = fakeGitHub({ failDispatch: 1000 });
  await assert.rejects(startBuild({ gh, commit: COMMIT, ...quiet }), /could not start.*not found on the default branch/is);
});

test('gives up when the build it started never appears', async () => {
  const { gh } = fakeGitHub();
  await assert.rejects(startBuild({ gh, commit: COMMIT, ...quiet }), /did not appear/i);
});

// Anyone can open a pull request whose own copy of the workflow uses our title.
test('ignores a run that a pull request started, whatever it calls itself', async () => {
  for (const look of [['in_progress', ''], ['completed', 'success']]) {
    const { gh, state } = fakeGitHub({
      runs: [{ ...run(50, ...look), event: 'pull_request' }],
      onDispatch: (s) => s.runs.unshift({ ...run(52, 'queued'), event: 'pull_request' }, run(51, 'queued')),
    });
    assert.equal(await startBuild({ gh, commit: COMMIT, ...quiet }), '51');
    assert.equal(state.dispatched.length, 1);
  }
});

test('builds again when the finished result is too old to still be kept', async () => {
  const old = fakeGitHub({
    runs: [{ ...run(60, 'completed', 'success'), createdAt: daysAgo(86) }],
    onDispatch: (s) => s.runs.unshift(run(61, 'queued')),
  });
  assert.equal(await startBuild({ gh: old.gh, commit: COMMIT, ...quiet }), '61');
  const kept = fakeGitHub({ runs: [{ ...run(62, 'completed', 'success'), createdAt: daysAgo(80) }] });
  assert.equal(await startBuild({ gh: kept.gh, commit: COMMIT, ...quiet }), '62');
});

test('never picks an old failed build because GitHub was slow to answer', async () => {
  const { gh } = fakeGitHub({
    runs: [run(70, 'completed', 'failure')], failList: 1,
    onDispatch: (s) => { s.slow = { after: 2, run: run(71, 'queued') }; },
  });
  assert.equal(await startBuild({ gh, commit: COMMIT, ...quiet }), '71');
});

test('refuses anything that is not a full commit id', async () => {
  for (const commit of ['', 'main', '0123456', `${COMMIT}; rm -rf /`, COMMIT.toUpperCase()]) {
    const { gh, state } = fakeGitHub();
    await assert.rejects(startBuild({ gh, commit, ...quiet }), /full commit id/i);
    assert.deepEqual(state.dispatched, []);
  }
});

// ── waiting ─────────────────────────────────────────────────────────────────

test('waits until the build finishes, then gives the three fingerprints on one line', async () => {
  const { gh } = fakeGitHub({ runs: [{ ...run(40, 'queued'), later: [{ status: 'queued' }, { status: 'in_progress' }, { status: 'completed', conclusion: 'success' }] }] });
  assert.equal(await waitForBuild({ gh, fetchImpl: store(), commit: COMMIT, runId: '40', ...quiet }), LINE);
});

test('a failed or cancelled build is an error that links to it', async () => {
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped']) {
    const { gh, state } = fakeGitHub({ runs: [run(41, 'completed', conclusion)] });
    await assert.rejects(waitForBuild({ gh, fetchImpl: store(), commit: COMMIT, runId: '41', ...quiet }), /https:\/\/github\.test\/runs\/41/);
    assert.equal(state.downloads, 0);
  }
});

test('refuses a run that was for another commit', async () => {
  const { gh } = fakeGitHub({ runs: [run(42, 'completed', 'success', OTHER)] });
  await assert.rejects(waitForBuild({ gh, fetchImpl: store(), commit: COMMIT, runId: '42', ...quiet }), /another commit|not for/i);
});

test('refuses a run that a pull request started', async () => {
  const { gh, state } = fakeGitHub({ runs: [{ ...run(49, 'completed', 'success'), event: 'pull_request' }] });
  await assert.rejects(waitForBuild({ gh, fetchImpl: store(), commit: COMMIT, runId: '49', ...quiet }), /pull_request/);
  assert.equal(state.downloads, 0);
});

test('refuses a result that is not exactly this commit\'s three images', async () => {
  const bad = {
    'another commit': manifest({ commit: OTHER }),
    'another place': manifest({ repository: 'ghcr.io/someone-else/project-nexus' }),
    'a missing image': manifest({ images: { app: DIGEST.app, webuk: DIGEST.webuk } }),
    'an extra image': manifest({ images: { ...DIGEST, sales: DIGEST.app } }),
    'a name instead of a fingerprint': manifest({ images: { ...DIGEST, app: 'latest' } }),
    'not JSON': 'oops',
  };
  for (const [label, result] of Object.entries(bad)) {
    const { gh } = fakeGitHub({ runs: [run(43, 'completed', 'success')], result });
    await assert.rejects(waitForBuild({ gh, fetchImpl: store(), commit: COMMIT, runId: '43', ...quiet }), undefined, label);
  }
});

test('says what to do when the images are still private', async () => {
  for (const fetchImpl of [store(200, 403), store(401), store(403)]) {
    const { gh } = fakeGitHub({ runs: [run(44, 'completed', 'success')] });
    await assert.rejects(waitForBuild({ gh, fetchImpl, commit: COMMIT, runId: '44', ...quiet }), /public/i);
  }
});

// Running the deploy again would find the same finished build and stop again.
test('says how to have it built again when the result or an image is gone', async () => {
  const gone = [
    { result: null, fetchImpl: store() },        // the result was deleted
    { result: manifest(), fetchImpl: store(404) }, // the store answers, without that image
  ];
  for (const { result, fetchImpl } of gone) {
    const { gh } = fakeGitHub({ runs: [run(63, 'completed', 'success')], result });
    await assert.rejects(waitForBuild({ gh, fetchImpl, commit: COMMIT, runId: '63', ...quiet }), (error) => {
      assert.match(error.message, /gh run delete 63 --repo jasperfordesq-ai\/Project-NEXUS/);
      assert.doesNotMatch(error.message, /public/i);
      return true;
    });
  }
});

test('does not call the images private when the internet is the problem', async () => {
  const { gh } = fakeGitHub({ runs: [run(45, 'completed', 'success')] });
  const offline = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(waitForBuild({ gh, fetchImpl: offline, commit: COMMIT, runId: '45', ...quiet }), (error) => {
    assert.match(error.message, /could not check/i);
    assert.doesNotMatch(error.message, /private/i);
    return true;
  });
});

test('rides out a short loss of contact with GitHub, but not a long one', async () => {
  const short = fakeGitHub({ runs: [run(46, 'completed', 'success')], failView: 3 });
  const said = [];
  assert.equal(await waitForBuild({ gh: short.gh, fetchImpl: store(), commit: COMMIT, runId: '46', ...quiet, log: (line) => said.push(line) }), LINE);
  // While there is no answer it says so and why, not that the build is going well.
  assert.equal(said.filter((line) => /no answer.*error connecting to api\.github\.com/i.test(line)).length, 3);
  assert.equal(said.filter((line) => /still building/i.test(line)).length, 0);
  const long = fakeGitHub({ runs: [run(47, 'completed', 'success')], failView: 1000 });
  await assert.rejects(waitForBuild({ gh: long.gh, fetchImpl: store(), commit: COMMIT, runId: '47', ...quiet }), /lost contact/i);
});

test('stops waiting for a build that never ends', async () => {
  let clock = 0;
  const { gh } = fakeGitHub({ runs: [run(48, 'in_progress')] });
  await assert.rejects(waitForBuild({
    gh, fetchImpl: store(), commit: COMMIT, runId: '48', log: () => {},
    now: () => clock, sleep: async (ms) => { clock += ms; },
  }), /still not finished/i);
});

test('the line is made of the three images in a fixed order', () => {
  assert.equal(imagesLine(manifest(), COMMIT), LINE);
});
