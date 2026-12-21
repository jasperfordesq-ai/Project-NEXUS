// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.
//
// predeploy-ci-verify.mjs — decide whether a commit is fully checked, using
// result inheritance instead of demanding every job re-run on the exact SHA.
//
// A required check counts as passed for the deploy commit if EITHER:
//   (a) it ran and passed on the deploy commit itself, OR
//   (b) it ran and passed on an ANCESTOR commit, and none of the paths that
//       check watches (per .github/ci-paths.yml — the same file CI's own
//       paths-filter steps read) changed between that ancestor and the deploy
//       commit.
//
// This is CI's own skip logic applied transitively. It keeps the deploy
// guarantee literally true — everything that ships was checked on code
// identical, for that check's scope, to what ships — without forcing a
// ~40-minute full re-run when nothing relevant changed. The nightly scheduled
// run refreshes full evidence daily, so the walk is normally 1–2 commits deep.
//
// Correctness rules that must not be weakened:
//   - Walk ancestors NEWEST first; the first commit where a job actually ran
//     decides. A failure there is a refusal — never walk past a failure to
//     find an older green.
//   - "Skipped" is not evidence. Only a job that ran counts, either way.
//   - Jobs marked `always` run on every push, so they must have evidence on
//     the deploy commit itself (a cancelled run there fails closed).
//   - Unknown job names on the deploy commit's own runs are a refusal: it
//     means a watched workflow gained a job this file does not know how to
//     verify. ci.yml is watched in full; platform-contracts.yml is watched only
//     for its 'Web UK …' jobs, because it also carries the paused,
//     development-only ASP.NET track, which must never gate production.
//
// Called by scripts/predeploy-ci-check.sh (the deploy entrypoint keeps the
// gh/auth/origin checks and the --wait/--trigger orchestration).
//
// Exit codes: 0 fully covered · 1 not covered (reasons printed) ·
//             2 could not determine (fail closed) · 3 a run for the deploy
//             commit is still in progress (line "IN_PROGRESS_RUN_ID=<id>").

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');
const mmMod = require('minimatch');
const minimatch = mmMod.minimatch || mmMod; // v9 exports an object, v5 a function

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PATHS_FILE = path.join(ROOT, '.github', 'ci-paths.yml');

// 🔴 TWO workflows are inspected, because the checks covering one production
// component are split across them.
//
// `web-uk` is the ONLY accessible frontend and serves three live hostnames, but
// its jest suite, lint, brand check, artefact-currency and accessibility jobs
// live in platform-contracts.yml — NOT ci.yml. This verifier read ci.yml alone
// until 2026-08-17, and the ci.yml job that used to cover the accessible
// frontend ('Accessible Frontend Release Gate') was removed with Blade on
// 2026-08-14 and never replaced. So between those dates a deploy could ship the
// accessible frontend with no evidence any of its tests had passed.
//
// `inScope` stops that fix becoming a NEW way to block every deploy.
// platform-contracts.yml also builds and tests the PAUSED, development-only
// ASP.NET backend. Those jobs must never gate a Laravel production deploy, and
// they change under a separate workstream, so only `Web UK …` jobs are in scope
// there — everything else in that workflow is ignored entirely. A new `Web UK …`
// job that this file does not know still refuses (see the unknown-job rule), so
// fresh accessible-frontend coverage cannot go silently unverified.
// 🔴 `mobile-device-tests.yml` is DELIBERATELY ABSENT, and that is not an
// oversight. Three reasons, all of which still hold:
//
//   1. It is nightly-only and takes ~35 minutes. Required-job evidence would
//      routinely be absent for a deploy commit, so every deploy would either
//      block or force a 35-minute dispatch run before it could proceed.
//   2. `scripts/deploy.sh` deploys the LARAVEL/REACT web platform. The mobile app
//      ships separately through EAS, so whether an Android emulator ran the
//      Maestro flows is not a precondition for a web release.
//   3. Mobile IS still gated here — by `Android Native Release Gate` below, the
//      fast ci.yml job (typecheck, Jest, drift, coverage floors, native policy).
//      What is excluded is only the slow device half.
//
// Adding it would block every deploy on a workflow that has never had a green run.
// If that ever becomes desirable, it needs a `workflow:` entry AND its own
// freshness bound — not just a line in REQUIRED_JOBS.
const WORKFLOWS = [
  { file: 'ci.yml', inScope: () => true },
  { file: 'platform-contracts.yml', inScope: (name) => name.startsWith('Web UK') },
];

// Walk bounds. The nightly ci.yml run means evidence is normally <24h old, so
// these are generous. Exhausting them without resolving every job is a
// refusal, not a pass.
//
// 🔴 MAX_RUN_LOOKUPS was 40 when one workflow was inspected. Two workflows means
// up to twice the run-views per commit, which would have halved the effective
// walk depth and turned a resolvable history into a refusal.
const MAX_COMMITS = 100;
const MAX_RUN_LOOKUPS = 80;

// ---------------------------------------------------------------------------
// Required jobs (prefix-matched: matrix jobs expand to "PHP Tests (shard 3)"
// when they run but keep the raw template string when skipped) and which
// ci-paths.yml filter governs each. 'always' = runs on every push, so evidence
// must exist on the deploy commit itself.
//
// 🔴 ci.yml gains a job ⇒ add it here, or the verifier refuses to deploy
// (unknown-job rule) — deliberately loud rather than silently unverified. The
// same applies to a new `Web UK …` job in platform-contracts.yml.
//
// `workflow` defaults to 'ci.yml' when omitted. A required job only counts as
// evidence when it comes from the workflow that actually defines it.
// ---------------------------------------------------------------------------
const REQUIRED_JOBS = [
  { prefix: 'PHP Tests',                                    filters: ['php'] },
  { prefix: 'PHP Static Analysis',                          filters: ['php'] },
  { prefix: 'PHP Checks',                                   filters: ['php'] },
  { prefix: 'React Build & Tests',                          filters: ['frontend'] },
  { prefix: 'BLOCKING: API Contract Validation',            filters: ['frontend'] },
  { prefix: 'React Full Suite',                             filters: ['frontend'] },
  { prefix: 'E2E Smoke Tests',                              filters: ['frontend'] },
  { prefix: 'Accessibility Audit',                          filters: ['frontend'] },
  { prefix: 'Docker Build Verify',                          filters: ['php', 'frontend'] },
  { prefix: 'Android Native Release Gate',                  filters: ['mobile'] },
  // 'Accessible Frontend Release Gate' REMOVED 2026-08-14 with the Blade accessible
  // frontend. 🔴 A required job that no longer exists is not harmless here: this
  // verifier refuses to deploy when it cannot find evidence for a required job, so
  // leaving it listed would have blocked every deploy from now on.
  // 🔴 platform-contracts.yml, not ci.yml — see the WORKFLOWS note above. These
  // two jobs are the WHOLE of the accessible frontend's automated cover: the full
  // jest suite (--runInBand), lint, brand:check (the GOV.UK branding prohibitions
  // are a legal constraint), the CSS build, "generated artefacts are current",
  // the isolated accessibility gate, and the production image build. web-uk is
  // live on three hostnames, so a deploy must not proceed without them.
  { prefix: 'Web UK checks',                                filters: ['webuk'], workflow: 'platform-contracts.yml' },
  { prefix: 'Web UK image builds',                          filters: ['webuk'], workflow: 'platform-contracts.yml' },
  // The authenticated, Irish and Arabic RTL accessibility gates. They cover the
  // signed-in pages and had never executed anywhere until 2026-08-19; a deploy of
  // an accessibility-first frontend must not proceed without them.
  { prefix: 'Web UK authenticated accessibility',           filters: ['webuk'], workflow: 'platform-contracts.yml' },
  { prefix: 'Translation Drift Detection',                  filters: ['i18n'] },
  { prefix: 'Dockerfile Drift Detection',                   filters: 'always' },
  { prefix: 'Migration Safety Gate',                        filters: 'always' },
  { prefix: 'Documentation, Version, and Changelog Hygiene', filters: 'always' },
  { prefix: 'SPDX License Compliance',                      filters: 'always' },
  { prefix: 'Regression Pattern Detection',                 filters: 'always' },
  { prefix: 'Release Gate',                                 filters: 'always' },
];

// Plumbing jobs, not verification — any conclusion is fine.
const INFORMATIONAL_PREFIXES = ['Detect changed areas', 'i18n changed-files filter'];

// 🔴 The Security Scan is READ, never required (E-145 ci-gates-04). On
// 2026-12-21 this verifier said "fully checked — safe to deploy" on f68727da2d
// while Security Scan run 50761439820 on that same commit was red, because no
// job of security-scan.yml is in WORKFLOWS. Its result is now printed as a
// loud WARNING. It deliberately does NOT refuse: a new upstream advisory can
// turn the scan red overnight with no code change, and whether that should
// block a deploy is an open owner decision (register O-318). Making it a
// refusal means adding it to REQUIRED_JOBS/WORKFLOWS — do not do that here
// without that decision. Nothing in the Security Scan path may change the exit
// code; if its state cannot be read, the verifier says so and carries on.
const SECURITY_SCAN_WORKFLOW = 'security-scan.yml';
const RUN_URL = 'https://github.com/jasperfordesq-ai/Project-NEXUS/actions/runs/';

// ---------------------------------------------------------------------------

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: 'utf8', cwd: ROOT, ...opts }).trim();
}

function gh(args) {
  return run('gh', args);
}

function say(msg) { console.log(`[ci-verify] ${msg}`); }
function bad(msg) { console.error(`[ci-verify] ✗ ${msg}`); }

function loadFilters() {
  const doc = yaml.load(readFileSync(PATHS_FILE, 'utf8'));
  if (!doc || typeof doc !== 'object') throw new Error(`${PATHS_FILE} did not parse to a map`);
  for (const job of REQUIRED_JOBS) {
    if (job.filters === 'always') continue;
    for (const f of job.filters) {
      if (!Array.isArray(doc[f])) throw new Error(`filter '${f}' missing from ${PATHS_FILE}`);
    }
  }
  return doc;
}

// dot:true is deliberate: dotfiles inside watched dirs count as watched.
// Being MORE willing to call evidence stale is the safe direction.
function fileMatchesAny(file, globs) {
  return globs.some((g) => minimatch(file, g, { dot: true }));
}

// null = ignore this job · undefined = in scope but UNRECOGNISED (a refusal on
// the deploy commit) · otherwise the required-job definition.
function jobFor(name, wf) {
  if (!wf.inScope(name)) return null;
  if (INFORMATIONAL_PREFIXES.some((p) => name.startsWith(p))) return null;
  const def = REQUIRED_JOBS.find((j) => name.startsWith(j.prefix));
  if (!def) return undefined;
  // A required job counts only from the workflow that defines it, so a job of
  // the same name appearing elsewhere can never stand in as evidence.
  return (def.workflow ?? 'ci.yml') === wf.file ? def : null;
}

// Per-commit verdicts from that commit's completed runs, NEWEST RUN FIRST.
// Pure (no gh, no git) so scripts/test/predeploy-ci-verify.test.mjs can drive it.
// Returns { verdicts: Map(prefix -> {conclusion, runId}), unknown: [names] }.
//
// The NEWEST run in which a job actually ran decides for this commit (a rerun
// updates the same run in place, so newest = latest attempt). 'skipped' and
// 'cancelled' are NOT evidence either way: skipped means CI chose not to run
// it, cancelled means it never finished — neither proves nor disproves
// anything, so older runs (and older commits) are consulted and the
// path-staleness check still guards correctness. Anything else that is not
// 'success' (failure, timed_out, …) is a hard verdict and refuses.
//
// 🔴 Matrix shards share one prefix and one run, and the check passed in that
// run only if EVERY shard passed. So within one run: any failed shard is a
// failure (fail-fast routinely cancels the siblings of a failed shard, and that
// must still refuse); otherwise a cancelled or conclusion-less shard beside
// green ones means the run never produced a full pass, and it is not evidence
// for that prefix AT ALL. Until 2026-10-01 cancelled shards were dropped before
// this rule ran, so on run 36777243634 eight green PHP shards out of ten
// counted as "PHP Tests passed" and a later deploy inherited it.
function commitVerdicts(runs) {
  const verdicts = new Map();
  const unknown = [];
  for (const { runId, wf, jobs } of runs) {
    const inRun = new Map(); // prefix -> { failed, incomplete, passed }
    for (const j of jobs) {
      const def = jobFor(j.name, wf);
      if (def === null) continue;
      if (def === undefined) {
        unknown.push(`${j.name}  (${wf.file})`);
        continue;
      }
      const st = inRun.get(def.prefix) ?? { failed: null, incomplete: false, passed: false };
      if (j.conclusion === 'success') st.passed = true;
      else if (j.conclusion === 'cancelled' || j.conclusion === null) st.incomplete = true;
      else if (j.conclusion !== 'skipped') st.failed ??= j.conclusion;
      inRun.set(def.prefix, st);
    }
    for (const [prefix, st] of inRun) {
      if (verdicts.has(prefix)) continue; // a newer run already decided
      if (st.failed) verdicts.set(prefix, { conclusion: st.failed, runId });
      else if (st.passed && !st.incomplete) verdicts.set(prefix, { conclusion: 'success', runId });
      // otherwise nothing ran to completion here: not evidence, keep looking
    }
  }
  return { verdicts, unknown };
}

// The newest Security Scan run that FINISHED with a real verdict, from a list
// newest-first (as `gh run list` returns it). In-progress runs have no verdict
// yet; cancelled ones were superseded (the workflow cancels in progress on the
// same ref) and skipped ones did nothing — none of them say the scan is green
// or red, so the next older run decides.
function newestDecidingScan(runs) {
  return (runs ?? []).find((r) => r.status === 'completed'
    && r.conclusion !== null && r.conclusion !== 'cancelled' && r.conclusion !== 'skipped');
}

// Pure. Which Security Scan runs to warn about: the newest deciding run on the
// deploy commit, and the newest deciding run on main, when either is anything
// but 'success'. The same run seen in both places is reported once, under the
// deploy commit. See SECURITY_SCAN_WORKFLOW for why this only warns.
function securityScanRedRuns({ onCommit, onMain }) {
  const reds = [];
  for (const [where, runs] of [['the deploy commit', onCommit], ['main', onMain]]) {
    const run = newestDecidingScan(runs);
    if (!run || run.conclusion === 'success') continue;
    if (reds.some((r) => r.runId === run.databaseId)) continue;
    reds.push({ where, runId: run.databaseId, conclusion: run.conclusion });
  }
  return reds;
}

// Pure. The lines to print for securityScanRedRuns(); `failedSteps` maps a run
// id to "job › step" names (best effort — may be empty). The last line is a
// marker scripts/predeploy-ci-check.sh keys its closing reminder on.
function formatSecurityScanWarning(reds, failedSteps) {
  if (reds.length === 0) return [];
  const rule = '⚠ ' + '='.repeat(72);
  const lines = [rule];
  for (const r of reds) {
    lines.push(`⚠ WARNING: Security Scan is RED on ${r.where} (${r.conclusion}, run ${r.runId}).`);
    const steps = failedSteps.get(r.runId) ?? [];
    for (const s of steps) lines.push(`⚠   failed: ${s}`);
    if (steps.length === 0) lines.push('⚠   (could not read which step failed — open the run)');
    lines.push(`⚠   ${RUN_URL}${r.runId}`);
  }
  lines.push('⚠ This does NOT block the deploy: whether a red scan should is an open owner');
  lines.push('⚠ decision. Read the failed step before deploying.');
  lines.push(rule);
  lines.push(`SECURITY_SCAN_RED=${reds.map((r) => r.runId).join(',')}`);
  return lines;
}

// Reads the Security Scan state with gh and prints the warning. Never throws
// and never exits: a failure to read is reported as "not checked", which is
// honest and does not change the verdict.
function reportSecurityScan(deploySha) {
  const listArgs = ['--workflow', SECURITY_SCAN_WORKFLOW, '--limit', '10',
    '--json', 'databaseId,status,conclusion'];
  try {
    const onCommit = JSON.parse(gh(['run', 'list', ...listArgs, '--commit', deploySha]));
    const onMain = JSON.parse(gh(['run', 'list', ...listArgs, '--branch', 'main']));
    const reds = securityScanRedRuns({ onCommit, onMain });
    const failedSteps = new Map();
    for (const r of reds) {
      try {
        const { jobs } = JSON.parse(gh(['run', 'view', String(r.runId), '--json', 'jobs']));
        const names = [];
        for (const j of jobs ?? []) {
          const steps = (j.steps ?? []).filter((s) => s.conclusion === 'failure').map((s) => `${j.name} › ${s.name}`);
          if (steps.length) names.push(...steps);
          else if (j.conclusion === 'failure') names.push(j.name);
        }
        failedSteps.set(r.runId, names);
      } catch {
        // the step names are a courtesy; the warning still prints without them
      }
    }
    const lines = formatSecurityScanWarning(reds, failedSteps);
    if (lines.length === 0) {
      say('Security Scan: not red (newest finished run on this commit and on main).');
    }
    for (const l of lines) console.log(l.startsWith('SECURITY_SCAN_RED=') ? l : `[ci-verify] ${l}`);
  } catch (e) {
    say(`⚠ Security Scan state NOT checked (${e.message.split('\n')[0]}). This does not block; check it by hand.`);
  }
}

function main() {
  const shaArg = process.argv.indexOf('--sha');
  if (shaArg === -1 || !process.argv[shaArg + 1]) {
    bad('usage: node scripts/predeploy-ci-verify.mjs --sha <full-sha>');
    process.exit(2);
  }
  const deploySha = process.argv[shaArg + 1];
  const short = deploySha.slice(0, 9);
  const filters = loadFilters();

  // First-parent history, newest first, deploy commit included.
  const commits = run('git', ['rev-list', '--first-parent', `-n${MAX_COMMITS}`, deploySha]).split('\n');

  // unresolved: prefix -> job def. Resolved entries collect evidence rows.
  const unresolved = new Map(REQUIRED_JOBS.map((j) => [j.prefix, j]));
  const evidence = [];   // { prefix, sha, runId, inherited }
  const failures = [];   // { prefix, sha, runId, conclusion }
  const staleness = []; // { prefix, sha, changed }  — evidence found but invalidated
  const unknownOnDeploy = new Set();
  let runLookups = 0;

  const diffCache = new Map();
  const changedSince = (ancestor) => {
    if (!diffCache.has(ancestor)) {
      const out = run('git', ['diff', '--name-only', ancestor, deploySha]);
      diffCache.set(ancestor, out ? out.split('\n') : []);
    }
    return diffCache.get(ancestor);
  };

  for (const commit of commits) {
    if (unresolved.size === 0) break;
    if (runLookups >= MAX_RUN_LOOKUPS) break;

    // Per-commit verdicts across its completed runs — see commitVerdicts() for
    // the newest-run-decides, not-evidence and matrix-shard rules.
    // Both watched workflows contribute verdicts for the same commit. Run ids are
    // globally unique, so the newest-run-decides and matrix-shard rules below hold
    // across workflows exactly as they did within one.
    const runsForCommit = [];
    for (const wf of WORKFLOWS) {
      let list;
      try {
        list = JSON.parse(gh(['run', 'list', '--workflow', wf.file, '--commit', commit,
          '--limit', '10', '--json', 'databaseId,status,conclusion']));
      } catch (e) {
        bad(`could not list ${wf.file} runs for ${commit.slice(0, 9)}: ${e.message}`);
        process.exit(2);
      }

      // An in-flight run on the DEPLOY commit itself may be about to provide
      // first-hand evidence — tell the wrapper so it can wait instead of
      // walking past it to older commits.
      if (commit === deploySha) {
        const inflight = list.find((r) => r.status !== 'completed');
        if (inflight) {
          say(`a ${wf.file} run for ${short} is still in progress`);
          console.log(`IN_PROGRESS_RUN_ID=${inflight.databaseId}`);
          process.exit(3);
        }
      }

      for (const r of list.filter((r) => r.status === 'completed')) runsForCommit.push({ r, wf });
    }

    const fetched = []; // { runId, wf, jobs }, newest first
    for (const { r, wf } of runsForCommit) {
      if (runLookups >= MAX_RUN_LOOKUPS) break;
      runLookups += 1;
      try {
        const jobs = JSON.parse(gh(['run', 'view', String(r.databaseId), '--json', 'jobs']))
          .jobs.map((j) => ({ name: j.name, conclusion: j.conclusion }));
        fetched.push({ runId: r.databaseId, wf, jobs });
      } catch {
        // unreadable run: not evidence, keep looking
      }
    }
    const { verdicts, unknown } = commitVerdicts(fetched);
    if (commit === deploySha) for (const n of unknown) unknownOnDeploy.add(n);

    // First commit where a job ran DECIDES for that job.
    for (const [prefix, v] of verdicts) {
      if (!unresolved.has(prefix)) continue;
      const def = unresolved.get(prefix);
      unresolved.delete(prefix);

      if (v.conclusion !== 'success') {
        failures.push({ prefix, sha: commit, runId: v.runId, conclusion: v.conclusion });
        continue;
      }
      if (commit === deploySha) {
        evidence.push({ prefix, sha: commit, runId: v.runId, inherited: false });
        continue;
      }
      if (def.filters === 'always') {
        // Runs on every push, yet its newest evidence is an older commit —
        // the deploy commit's own run never produced it. Fail closed.
        staleness.push({ prefix, sha: commit, changed: ['(must run on the deploy commit itself)'] });
        continue;
      }
      const globs = def.filters.flatMap((f) => filters[f]);
      const touched = changedSince(commit).filter((f) => fileMatchesAny(f, globs));
      if (touched.length === 0) {
        evidence.push({ prefix, sha: commit, runId: v.runId, inherited: true });
      } else {
        staleness.push({ prefix, sha: commit, changed: touched.slice(0, 5) });
      }
    }
  }

  // ---- report ------------------------------------------------------------
  let ok = true;

  if (unknownOnDeploy.size) {
    ok = false;
    bad('this commit\'s CI run contains jobs this verifier does not know:');
    for (const n of unknownOnDeploy) console.error(`        - ${n}`);
    bad('  A watched workflow gained a job. Add it to REQUIRED_JOBS in scripts/predeploy-ci-verify.mjs.');
    bad('  (ci.yml is watched in full; platform-contracts.yml only for its "Web UK …" jobs.)');
  }
  if (failures.length) {
    ok = false;
    bad('these checks FAILED on the most recent code they ran against:');
    for (const f of failures) console.error(`        - ${f.prefix} (${f.conclusion} on ${f.sha.slice(0, 9)}, run ${f.runId})`);
  }
  if (staleness.length) {
    ok = false;
    bad('these checks last passed on OLDER code — files they watch changed since:');
    for (const s of staleness) console.error(`        - ${s.prefix} (passed on ${s.sha.slice(0, 9)}; since changed: ${s.changed.join(', ')})`);
  }
  if (unresolved.size) {
    ok = false;
    bad(`no run of these checks was found in the last ${MAX_COMMITS} commits:`);
    for (const prefix of unresolved.keys()) console.error(`        - ${prefix}`);
  }

  if (!ok) {
    reportSecurityScan(deploySha);
    bad(`commit ${short} is NOT fully checked.`);
    process.exit(1);
  }

  say(`commit ${short} is fully checked. Evidence:`);
  const direct = evidence.filter((e) => !e.inherited).length;
  for (const e of evidence.sort((a, b) => a.prefix.localeCompare(b.prefix))) {
    say(`  ✓ ${e.prefix} — passed on ${e.sha.slice(0, 9)}${e.inherited ? ', and nothing it watches changed since' : ' (this commit)'}`);
  }
  say(`${direct} checked on this commit, ${evidence.length - direct} inherited from identical code.`);
  reportSecurityScan(deploySha);
  process.exit(0);
}

export { commitVerdicts, WORKFLOWS, securityScanRedRuns, formatSecurityScanWarning };

// Only verify when run as a command. Importing this file for commitVerdicts()
// must not call gh or process.exit().
const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    main();
  } catch (e) {
    bad(`internal error: ${e.message}`);
    process.exit(2);
  }
}
