// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * E-145 prod-health-03: the uptime check must treat a stopped scheduler as DOWN.
 *
 * /api/v2/health now answers `{"status":"ok","scheduler":"ok|stale"}`, still
 * with HTTP 200 (it means "Laravel routing works"). A status check alone
 * therefore cannot see a stale scheduler, so a target can name text whose
 * presence makes it down: `expectBodyNotContains`. The scheduler target in
 * scripts/uptime-targets.json uses it with `"scheduler":"stale"`.
 *
 * Runs scripts/uptime-check.mjs as the workflow does, against a throwaway HTTP
 * server on 127.0.0.1. No network.
 */

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = path.join(ROOT, 'scripts', 'uptime-check.mjs');

/** Serves `body` with HTTP 200 for every path; returns { url, close }. */
async function serve(body) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { url: `http://127.0.0.1:${port}/api/v2/health`, close: () => new Promise((r) => server.close(r)) };
}

/** Runs the real checker with one target; returns its --json report. */
async function probe(target) {
  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-uptime-test-'));
  try {
    const config = path.join(dir, 'targets.json');
    writeFileSync(config, JSON.stringify({ timeoutMs: 5000, attempts: 1, retryDelayMs: 0, targets: [target] }));
    const env = { ...process.env };
    delete env.GITHUB_OUTPUT; // never append to a real workflow's outputs
    const { stdout } = await run(process.execPath, [SCRIPT, '--config', config, '--json'], { env });
    return JSON.parse(stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const schedulerTarget = (url) => ({
  name: 'Laravel scheduler is running',
  url,
  expectStatus: [200],
  expectBodyNotContains: '"scheduler":"stale"',
});

test('a stale scheduler is reported DOWN although the API answers 200', async () => {
  const srv = await serve('{"status":"ok","scheduler":"stale"}');
  try {
    const report = await probe(schedulerTarget(srv.url));
    assert.equal(report.healthy, false);
    assert.equal(report.results[0].ok, false);
    assert.match(report.results[0].reason, /scheduler.*stale/);
  } finally {
    await srv.close();
  }
});

test('a running scheduler is UP', async () => {
  const srv = await serve('{"status":"ok","scheduler":"ok"}');
  try {
    const report = await probe(schedulerTarget(srv.url));
    assert.equal(report.healthy, true);
  } finally {
    await srv.close();
  }
});

test('an API that does not report the scheduler yet is not called down by this target', async () => {
  // Between merging this and deploying the API, production answers the old
  // body. The API's own target covers whether it is up; this one must not
  // raise a false scheduler alarm in that window.
  const srv = await serve('{"status":"ok"}');
  try {
    const report = await probe(schedulerTarget(srv.url));
    assert.equal(report.healthy, true);
  } finally {
    await srv.close();
  }
});

test('the committed targets watch the scheduler on the production API health route', () => {
  const config = JSON.parse(readFileSync(path.join(ROOT, 'scripts', 'uptime-targets.json'), 'utf8'));
  const t = config.targets.find((x) => x.expectBodyNotContains === '"scheduler":"stale"');
  assert.ok(t, 'a target must treat "scheduler":"stale" as down');
  assert.equal(t.url, 'https://api.project-nexus.ie/api/v2/health');
});
