// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Asks GitHub to build the images for one deploy, waits for them, and gives
 * their fingerprints to scripts/deploy.sh, which passes them to the server.
 *
 *   node scripts/deploy/github-images.mjs start --commit <sha>
 *       prints the id of the GitHub run that is building them
 *   node scripts/deploy/github-images.mjs wait --commit <sha> --run <id>
 *       prints the list for bluegreen-deploy.sh --prebuilt-images
 *
 * Only the answer goes to stdout, because deploy.sh reads it. Everything meant
 * for a person goes to stderr.
 *
 * 🔴 The fingerprints come from the finished run for this exact commit, never
 * from an image name: a name can be moved to another image, a fingerprint
 * cannot. The server checks the commit again on the image itself.
 *
 * Tests: scripts/test/github-images.test.mjs.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPOSITORY = 'ghcr.io/jasperfordesq-ai/project-nexus';
const GITHUB_REPO = 'jasperfordesq-ai/Project-NEXUS';
const WORKFLOW = 'deploy-images.yml';
// Only someone who can write to this repository can start it this way. A pull
// request from anyone can carry its own copy of the workflow, with our title.
const STARTED_BY = 'workflow_dispatch';
const PIECES = ['app', 'frontend', 'webuk'];
const PACKAGE_SETTINGS = 'https://github.com/users/jasperfordesq-ai/packages/container/project-nexus/settings';

const POLL_MS = 20_000;
const MAX_WAIT_MS = 60 * 60_000;
const MAX_LOST_CONTACTS = 15;
// GitHub keeps a result for 90 days (retention-days in the workflow).
const RESULT_USABLE_MS = 85 * 24 * 60 * 60_000;

/** The title .github/workflows/deploy-images.yml gives a run (`run-name`). */
const titleFor = (commit) => `Deploy images for ${commit}`;

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function requireCommit(commit) {
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) throw new Error(`'${commit ?? ''}' is not a full commit id.`);
}

function runsFor(gh, commit) {
  const fields = 'databaseId,displayTitle,status,conclusion,url,createdAt';
  const runs = JSON.parse(gh(['run', 'list', '--workflow', WORKFLOW, '--event', STARTED_BY, '--limit', '100', '--json', fields]) || '[]');
  return runs.filter((run) => run.displayTitle === titleFor(commit));
}

/** Starts a build unless this commit already has a finished or running one. */
export async function startBuild({ gh, commit, log, sleep = pause, now = Date.now }) {
  requireCommit(commit);
  const short = commit.slice(0, 12);

  let known = [];
  // Before its first push GitHub does not know the workflow; starting it below
  // reports that properly.
  try { known = runsFor(gh, commit); } catch { /* handled by the start below */ }
  const usable = (run) => run.status !== 'completed'
    || (run.conclusion === 'success' && now() - Date.parse(run.createdAt) < RESULT_USABLE_MS);
  const ready = known.find(usable);
  if (ready) {
    log(`GitHub ${ready.status === 'completed' ? 'has already built' : 'is already building'} the images for ${short}: ${ready.url}`);
    return String(ready.databaseId);
  }

  const seen = new Set(known.map((run) => String(run.databaseId)));
  for (let attempt = 1; ; attempt += 1) {
    try {
      gh(['workflow', 'run', WORKFLOW, '--ref', 'main', '-f', `commit=${commit}`]);
      break;
    } catch (error) {
      // GitHub can take a few seconds to notice a workflow that was just pushed.
      if (attempt === 10) throw new Error(`GitHub could not start building the images: ${error.message}`);
      await sleep(5_000);
    }
  }
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    await sleep(4_000);
    let run;
    try { run = runsFor(gh, commit).find((candidate) => usable(candidate) && !seen.has(String(candidate.databaseId))); } catch { /* ask again */ }
    if (run) {
      log(`GitHub is building the images for ${short}. This usually takes 10 to 15 minutes: ${run.url}`);
      return String(run.databaseId);
    }
  }
  throw new Error('GitHub accepted the build of the images, but it did not appear in its list within two minutes.');
}

/** Turns the build's result file into the server's list, or throws. */
export function imagesLine(manifest, commit) {
  const images = manifest?.images ?? {};
  if (manifest?.commit !== commit) throw new Error(`The images GitHub built are for commit '${manifest?.commit}', not ${commit}.`);
  if (manifest.repository !== REPOSITORY) throw new Error(`The images are in '${manifest.repository}', not ${REPOSITORY}.`);
  if (Object.keys(images).sort().join() !== [...PIECES].sort().join()) {
    throw new Error(`Expected the images ${PIECES.join(', ')}; GitHub's result lists '${Object.keys(images).join(', ')}'.`);
  }
  return PIECES.map((piece) => {
    if (!/^sha256:[0-9a-f]{64}$/.test(images[piece])) throw new Error(`GitHub's result has no fingerprint for '${piece}'.`);
    return `${piece}@${images[piece]}`;
  }).join(',');
}

/** For a finished build that is no use any more: it would be found every time. */
const howToBuildAgain = (runId) => [
  'Delete that build, then run the deploy again, and the images will be built afresh:',
  `  gh run delete ${runId} --repo ${GITHUB_REPO}`,
].join('\n');

/**
 * The server downloads without signing in, so no password has to be kept there.
 * Ask the same way now, rather than find out half-way through a deploy.
 */
async function requireDownloadable(manifest, runId, fetchImpl) {
  const [host, ...rest] = REPOSITORY.split('/');
  const name = rest.join('/');
  const accept = ['application/vnd.oci.image.index.v1+json', 'application/vnd.oci.image.manifest.v1+json',
    'application/vnd.docker.distribution.manifest.list.v2+json', 'application/vnd.docker.distribution.manifest.v2+json'].join(', ');
  let refused = null;
  let missing = null;
  try {
    const pass = await fetchImpl(`https://${host}/token?service=${host}&scope=repository:${name}:pull`);
    if (!pass.ok) {
      refused = pass.status;
    } else {
      const { token } = await pass.json();
      for (const piece of PIECES) {
        const answer = await fetchImpl(`https://${host}/v2/${name}/manifests/${manifest.images[piece]}`, {
          method: 'HEAD', headers: { Authorization: `Bearer ${token}`, Accept: accept },
        });
        if (answer.status === 404) { missing = piece; break; }
        if (!answer.ok) { refused = answer.status; break; }
      }
    }
  } catch (error) {
    throw new Error(`Could not check whether the images can be downloaded: ${error.message}. Check the internet connection and try again.`);
  }
  if (missing !== null) throw new Error(`The '${missing}' image is no longer in the store.\n${howToBuildAgain(runId)}`);
  if (refused !== null) {
    throw new Error([
      `GitHub built the images, but it will not let the server download them (HTTP ${refused}).`,
      'They have to be public, and that is set once, by hand:',
      `  ${PACKAGE_SETTINGS}`,
      '  → Danger Zone → Change visibility → Public',
      'They hold only the code that is already public. Then run the deploy again; the finished images are kept.',
    ].join('\n'));
  }
}

/** Waits for one run and returns the list for --prebuilt-images. */
export async function waitForBuild({ gh, fetchImpl, commit, runId, log, sleep = pause, now = Date.now }) {
  requireCommit(commit);
  if (!/^[0-9]+$/.test(runId ?? '')) throw new Error(`'${runId ?? ''}' is not a GitHub run id.`);

  const deadline = now() + MAX_WAIT_MS;
  let run;
  let lost = 0;
  for (;;) {
    let news;
    try {
      run = JSON.parse(gh(['run', 'view', runId, '--json', 'displayTitle,status,conclusion,url,event']));
      lost = 0;
      news = `GitHub is still building the images (${run.status})`;
    } catch (error) {
      lost += 1;
      if (lost > MAX_LOST_CONTACTS) throw new Error(`Lost contact with GitHub while waiting for the images: ${error.message}`);
      run = null;
      news = `No answer from GitHub (${error.message.trim().split('\n').pop()})`;
    }
    if (run && (run.displayTitle !== titleFor(commit) || run.event !== STARTED_BY)) {
      throw new Error(`GitHub run ${runId} is not for ${commit}: '${run.displayTitle}', started by ${run.event}.`);
    }
    if (run?.status === 'completed') break;
    if (now() >= deadline) throw new Error(`The images are still not finished after an hour: ${run?.url ?? `run ${runId}`}`);
    log(`  ...${news}. Checking again in ${POLL_MS / 1000}s.`);
    await sleep(POLL_MS);
  }
  if (run.conclusion !== 'success') throw new Error(`GitHub could not build the images (${run.conclusion}). What went wrong is here: ${run.url}`);

  const dir = mkdtempSync(path.join(tmpdir(), 'nexus-deploy-images-'));
  try {
    try {
      gh(['run', 'download', runId, '--name', 'deploy-images', '--dir', dir]);
    } catch (error) {
      throw new Error(`Could not fetch the result of the build from GitHub: ${error.message}\nTry again. If it keeps failing, the result is gone. ${howToBuildAgain(runId)}`);
    }
    const manifest = JSON.parse(readFileSync(path.join(dir, 'deploy-images.json'), 'utf8'));
    const line = imagesLine(manifest, commit);
    await requireDownloadable(manifest, runId, fetchImpl);
    log('GitHub has built all three images and the server can download them.');
    return line;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── command line ─────────────────────────────────────────────────────────────

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  // The image store belongs to this repository, so never ask about another one.
  const env = { ...process.env, GH_REPO: GITHUB_REPO };
  const gh = (args) => execFileSync('gh', args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const log = (line) => process.stderr.write(`[images] ${line}\n`);
  const [command, ...rest] = process.argv.slice(2);
  const option = (name) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : undefined);
  try {
    let answer;
    if (command === 'start') answer = await startBuild({ gh, commit: option('--commit'), log });
    else if (command === 'wait') answer = await waitForBuild({ gh, fetchImpl: fetch, commit: option('--commit'), runId: option('--run'), log });
    else throw new Error('usage: github-images.mjs start --commit <sha> | wait --commit <sha> --run <id>');
    process.stdout.write(`${answer}\n`);
  } catch (error) {
    log(String(error.message).split('\n').join('\n[images] '));
    process.exitCode = 1;
  }
}
