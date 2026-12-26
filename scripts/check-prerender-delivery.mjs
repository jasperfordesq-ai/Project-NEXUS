#!/usr/bin/env node
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * Prerender DELIVERY check — does a search engine actually receive a real page?
 *
 * Every other prerender check in this repo measures snapshot PRODUCTION: is the
 * cache writable, is the queue moving, did renders fail, what is the coverage.
 * All of them were green from 2026-07-11 to 2026-09-13 while every crawler on
 * earth received a 1,950-byte empty SPA shell, because the thing that was broken
 * sat between "snapshot exists" and "snapshot is served".
 *
 * This check is deliberately outside-in and cause-agnostic. It asks the only
 * question that matters — "if I were Googlebot, would I get words?" — over real
 * HTTP, through whatever CDN, proxy and container stack is in front. It does not
 * know or care WHY a page is blank. That is the point: it would have caught the
 * missing newline, the absent marker, the stuck lock and the superseded rebuild
 * equally, on day one.
 *
 * 🔴 It also asks a second question, added 2026-09-19: "is the page a crawler
 * receives the CURRENT one?" Real content is not the same as current content.
 * On 2026-09-17 this check passed all sixteen pages while app.project-nexus.ie
 * had been serving a snapshot frozen at one commit through three deploys — it
 * was a genuine 58 KB page with an h1 and a description, so every signal above
 * was satisfied. A freeze is invisible to a check that only asks whether words
 * arrived. See the freshness section below for how staleness is judged.
 *
 * 🔴 One answer that is not words is still correct (added 2026-11-23): a
 * community paused for billing deliberately answers a crawler 503 with its
 * "paused" page, so a search engine comes back later instead of replacing what
 * it holds. The 22 Nov 2026 deploy reported that as "FAIL — 1 of 30 … empty
 * shell", the platform-wide fault, for the one community paused the day
 * before — and would have on every deploy while any community stayed paused,
 * which is how a check stops being read. The plan now says which communities
 * are paused, and a 503 is excused only when BOTH hold: the plan marks the
 * community paused, and the response is the paused page itself. A bare 503,
 * or the paused page from a community nobody paused, is still reported.
 *
 * 🔴 So is "do not list this" (added 2026-12-26). A community hidden from search
 * on purpose (robots directive "noindex", as the demonstration community is: its
 * people are invented) has no page made for it, so a crawler gets the empty
 * shell with `X-Robots-Tag: noindex`. Three deploys reported that as the
 * platform-wide fault. It is excused only when the plan marks the community
 * hidden AND the answer says noindex. A hidden community that answers WITHOUT
 * noindex is a failure of its own: a search engine may list it.
 *
 * Usage:
 *   node scripts/check-prerender-delivery.mjs                 # hosts from config
 *   node scripts/check-prerender-delivery.mjs https://a.tld   # explicit origins
 *   node scripts/check-prerender-delivery.mjs --from-plan=plan.json
 *        # origins from `php artisan prerender:plan-routes` output — what deploy.sh uses
 *   NEXUS_DELIVERY_PATHS=/,/about node scripts/...            # override paths
 *   NEXUS_DELIVERY_EXPECT_COMMIT=<sha> node scripts/...       # commit being deployed
 *
 * Exit codes:  0 = every probed page is real and current (or belongs to a
 *                  paused community and answered with its paused page, or to
 *                  a hidden one and said noindex)
 *              1 = at least one is blank, stale, missing an SEO tag, or belongs
 *                  to a hidden community and does not say noindex
 *              2 = could not complete the check (never reported as a pass)
 */

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';

const BOT_UA =
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

// A shell is ~1,950 bytes. A real prerendered page is 40–150 KB. 10,000 is far
// enough from both that neither a fat shell nor a genuinely short page trips it.
const MIN_BYTES = Number(process.env.NEXUS_DELIVERY_MIN_BYTES || 10000);
const TIMEOUT_MS = Number(process.env.NEXUS_DELIVERY_TIMEOUT_MS || 25000);
const PATHS = (process.env.NEXUS_DELIVERY_PATHS || '/,/about').split(',');

// How far behind the deployed build a snapshot may be before it counts as
// frozen rather than merely not-yet-re-rendered. This is a real distinction,
// not hedging: the prerender pipeline is deliberately incremental, so a page
// that nothing has invalidated is SUPPOSED to keep its existing snapshot
// across a deploy. Failing on "not the newest commit" would fire on every
// deploy for every unchanged page, and a check that cries wolf is a check
// people stop reading — which is precisely how the two-month blank-shell
// outage above survived. Age is the signal that separates the two cases.
//
// 🔴 WHICH age matters (corrected 2026-09-29). This used to be the age of the
// snapshot's build COMMIT, on the stated premise that "the refresh loops cycle
// every tenant in wall-clock minutes". That premise was only ever true by
// accident: until #237 (25 Sep) the scheduler could not see the snapshot volume
// and re-rendered every page roughly every 40 minutes. With a real inventory the
// loops re-render on their designed cadence instead — every sitemap page once a
// day just after midnight (static pages carry today's date as <lastmod>), and
// the home page on its 6-hour TTL. A page re-rendered four hours ago is still
// built from whatever was live four hours ago, so its commit can easily be more
// than a day old. The 29 Sep 10:47 deploy reported 15 of 18 pages "FROZEN" that
// had all been re-rendered between 4 and 11 hours earlier.
//
// The question the check exists to ask is "has anything re-rendered this page
// recently?", so it now measures WHEN THE SNAPSHOT WAS RENDERED: the response's
// Last-Modified header, which nginx takes from the snapshot file's mtime (the
// same mtime the drift detector compares against). Commit age is only a
// fallback when that header is absent; it can over-state staleness, never
// under-state it, because a snapshot is always rendered after its commit.
//
// The limit is 30 hours, not 24: the daily refresh takes ~45 minutes to drain
// across every tenant, so a healthy page can legitimately be a few minutes over
// 24 hours old just before its next turn. The real freezes this check was built
// for were 39 and 68 hours.
const MAX_SNAPSHOT_AGE_HOURS = Number(process.env.NEXUS_DELIVERY_MAX_SNAPSHOT_AGE_HOURS || 30);

// A Last-Modified this far in the future is not a render time we can trust
// (clock skew beyond this is a fault of its own); treat it as unknown.
const MAX_CLOCK_SKEW_MS = 10 * 60 * 1000;

// A git object name and nothing else. This value is read out of a remote page,
// so it is untrusted input and must never reach a subprocess unvalidated.
const SHA_RE = /^[0-9a-f]{7,40}$/i;

const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 🔴 Not every page is re-rendered daily (corrected 2026-10-25). Since
// 2026-10-23 the sitemap gives fixed pages (/about, /help, legal pages) no
// <lastmod> — a date that always says "today" teaches Google to ignore every
// date in the sitemap (SitemapService::getStaticPageUrls). The drift detector
// therefore leaves them to their TTL in config/prerender.php: 30 days for
// /about. Judging those pages against the daily limit reported 12 of 30 pages
// "STALE" on the 25 Oct deploy while both refresh sweeps were healthy.
//
// So each page is judged against its own refresh interval from that table, plus
// TTL_SLACK_HOURS for the recache queue, and never less than the daily limit.
// The table is read from config/prerender.php so the two cannot drift apart;
// if it cannot be read, every page falls back to the daily limit (strict).
const TTL_SLACK_HOURS = 6;

function loadTtlTable(file = path.join(REPO_DIR, 'config', 'prerender.php')) {
  let src;
  try {
    src = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const start = src.indexOf("'ttl'");
  if (start === -1) return null;
  const end = src.indexOf('],', start);
  const block = src.slice(start, end === -1 ? undefined : end);
  const table = {};
  const re = /'([^']+)'\s*=>\s*([0-9*\s]+?)\s*,/g;
  let m;
  while ((m = re.exec(block)) !== null) {
    const seconds = m[2].split('*').map((x) => Number(x.trim())).reduce((a, b) => a * b, 1);
    if (Number.isFinite(seconds) && seconds > 0) table[m[1]] = seconds;
  }
  return Object.keys(table).length > 0 ? table : null;
}

const TTL_TABLE = loadTtlTable();

/**
 * Refresh interval in hours for a path, matched the way config/prerender.php
 * reads: exact path, then "/x/*" (one segment) and "/x/**" (any depth), then
 * 'default'. Null when the table is unavailable.
 */
function refreshIntervalHoursFor(pagePath, table = TTL_TABLE) {
  if (!table) return null;
  const clean = (String(pagePath || '/').split('?')[0].replace(/\/+$/, '')) || '/';
  if (table[clean] !== undefined) return table[clean] / 3600;
  for (const [pattern, seconds] of Object.entries(table)) {
    if (pattern.endsWith('/**') && clean.startsWith(pattern.slice(0, -2))) return seconds / 3600;
    if (pattern.endsWith('/*')) {
      const prefix = pattern.slice(0, -1);
      if (clean.startsWith(prefix) && !clean.slice(prefix.length).includes('/')) return seconds / 3600;
    }
  }
  return table.default !== undefined ? table.default / 3600 : null;
}

/** How old a snapshot of this page may be before it counts as frozen. */
function ageLimitHoursFor(pagePath, table = TTL_TABLE) {
  const interval = refreshIntervalHoursFor(pagePath, table);
  if (interval === null) return MAX_SNAPSHOT_AGE_HOURS;
  return Math.max(MAX_SNAPSHOT_AGE_HOURS, interval + TTL_SLACK_HOURS);
}

function git(args) {
  try {
    return execFileSync('git', args, {
      cwd: REPO_DIR,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 10000,
    }).trim();
  } catch {
    return null;
  }
}

/** The commit this check should expect to see in a fresh snapshot. */
function expectedCommit() {
  const fromEnv = (process.env.NEXUS_DELIVERY_EXPECT_COMMIT || '').trim();
  if (fromEnv) return SHA_RE.test(fromEnv) ? fromEnv.toLowerCase() : null;
  const head = git(['rev-parse', 'HEAD']);
  return head && SHA_RE.test(head) ? head.toLowerCase() : null;
}

/**
 * Commit ids reach us in two lengths: the footer carries the 12-character
 * short sha Vite injects, while a deploy knows the full 40. Compare on the
 * shorter of the two so neither form is wrongly reported as a mismatch.
 */
function sameCommit(a, b) {
  if (!a || !b) return false;
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const n = Math.min(x.length, y.length);
  return n >= 7 && x.slice(0, n) === y.slice(0, n);
}

/**
 * Age of a commit in hours, or null when this repository cannot resolve it
 * (a shallow clone, a commit never fetched, or git unavailable). Unknown is
 * reported as unknown and never silently treated as fresh.
 */
function commitAgeHours(sha) {
  if (!SHA_RE.test(sha)) return null;
  const ts = git(['log', '-1', '--format=%ct', sha, '--']);
  const seconds = Number(ts);
  if (!ts || !Number.isFinite(seconds) || seconds <= 0) return null;
  return (Date.now() / 1000 - seconds) / 3600;
}

/**
 * Hours since the snapshot was rendered, from the response's Last-Modified
 * header, or null when it is absent or unusable. nginx serves each snapshot as
 * a static file, so this is the file's mtime — the moment the render was
 * published. Never guessed: an unparseable or future date is "unknown".
 */
function renderAgeHoursFrom(lastModified, nowMs = Date.now()) {
  if (typeof lastModified !== 'string' || lastModified.trim() === '') return null;
  const renderedMs = Date.parse(lastModified);
  if (!Number.isFinite(renderedMs)) return null;
  const ageMs = nowMs - renderedMs;
  if (ageMs < -MAX_CLOCK_SKEW_MS) return null;
  return Math.max(0, ageMs) / 3600000;
}

/**
 * The build the snapshot was rendered from. The React footer emits this as a
 * hidden data attribute on every page, so it is baked into the snapshot HTML
 * at render time — which makes it an accurate record of WHEN that snapshot was
 * produced, not of what the live site is running.
 */
function buildCommitOf(body) {
  const m = body.match(/data-build-commit\s*=\s*(["'])([0-9a-fA-F]{7,40})\1/);
  return m ? m[2].toLowerCase() : null;
}

function handKeptOrigins() {
  const env = process.env.NEXUS_DELIVERY_ORIGINS;
  if (!env) return null;
  return env.split(',').map((s) => s.trim()).filter(Boolean)
    .map((a) => (a.startsWith('http') ? a : `https://${a}`));
}

/**
 * The origins to probe, read from the prerender engine's own plan
 * (`php artisan prerender:plan-routes` JSON): every active community, at the
 * host AND path the engine renders it under — `https://hour-timebank.ie`, but
 * also `https://uk.timebank.global/west-somerset` for a community with no
 * domain of its own.
 *
 * 🔴 Why this exists: until 2026-10-22 deploy.sh probed only a hand-kept list
 * (NEXUS_DELIVERY_ORIGINS in deploy.env). When the owner removed Minehead's
 * custom domain the community moved to a path under Timebanking UK, but the
 * list still named minehead-and-coast.timebank.global, so every deploy reported
 * it BLANK — and the same list had never contained bridgwater.timebank.global,
 * a live domain nobody checked. The engine reads the tenants table; now the
 * probe reads the engine, so a domain change needs no second edit.
 *
 * Tolerant of noise around the JSON (an artisan warning, a TTY's carriage
 * returns) and strict about what it accepts as a host or path, because the
 * result becomes request URLs.
 */
function originsFromPlan(plan) {
  const tenants = Array.isArray(plan?.tenants) ? plan.tenants : [];
  const origins = [];
  for (const tenant of tenants) {
    const origin = originOfPlanTenant(tenant);
    if (origin && !origins.includes(origin)) origins.push(origin);
  }
  return origins;
}

/** One plan row as an origin, or null when its host or path is not acceptable. */
function originOfPlanTenant(tenant) {
  const host = String(tenant?.host || '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host)) return null;
  const prefix = String(tenant?.prefix || '').trim().replace(/\/+$/, '');
  if (prefix && (!/^(?:\/[A-Za-z0-9._~-]+)+$/.test(prefix) || prefix.split('/').some((s) => s === '.' || s === '..'))) return null;
  return `https://${host}${prefix}`;
}

/**
 * The origins of the communities the plan marks as paused for billing
 * (`paused: true` on the row — `prerender:plan-routes` reads BillingLock, so a
 * community paused through one above it is marked too).
 *
 * Only the boolean `true` counts. A plan written before the flag existed, or a
 * value of any other type, pauses nobody: the probe then excuses nothing,
 * which is the behaviour it had before it knew about pausing.
 */
function pausedOriginsFromPlan(plan) {
  return originsMarkedInPlan(plan, 'paused');
}

/** The same, for communities hidden from search on purpose (`hidden: true`). */
function hiddenOriginsFromPlan(plan) {
  return originsMarkedInPlan(plan, 'hidden');
}

function originsMarkedInPlan(plan, mark) {
  const tenants = Array.isArray(plan?.tenants) ? plan.tenants : [];
  const marked = [];
  for (const tenant of tenants) {
    if (tenant?.[mark] !== true) continue;
    const origin = originOfPlanTenant(tenant);
    if (origin && !marked.includes(origin)) marked.push(origin);
  }
  return marked;
}

/**
 * Does this answer tell a search engine not to list the page? Either the
 * `X-Robots-Tag` response header or a robots meta tag in the document counts.
 */
function saysNoindex(robotsHeader, body) {
  if (typeof robotsHeader === 'string' && /\bnoindex\b/i.test(robotsHeader)) return true;
  const tags = (typeof body === 'string' && body.match(/<meta\b[^>]*>/gi)) || [];
  return tags.some((tag) => /\bname\s*=\s*(["'])\s*robots\s*\1/i.test(tag)
    && /\bcontent\s*=\s*(["'])[^"']*\bnoindex\b[^"']*\1/i.test(tag));
}

/**
 * Is this response the community-paused page, served as "come back later"?
 *
 * Two things must both be true. The status is 503, and the document carries
 * the marker the paused page itself emits (`<meta name="prerender-status-code"
 * content="503">`, CommunityPausedPage.tsx). A 503 from the web server or a
 * proxy has no such marker: that is an outage, and it must stay a failure. The
 * marker on a page served 200 means the status was never applied, which is a
 * fault of its own.
 *
 * 🔴 The maintenance page emits the same marker, so this alone does not prove
 * "paused". It is never used alone: see verdictFor, which also requires the
 * plan to say the community is paused.
 */
function isPausedNotice(status, body) {
  if (status !== 503 || typeof body !== 'string') return false;
  const tags = body.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!/\bname\s*=\s*(["'])\s*prerender-status-code\s*\1/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*(["'])\s*(\d{3})\s*\1/i);
    if (content && content[2] === '503') return true;
  }
  return false;
}

/**
 * What one probe result means. `paused` and `hidden` are whether the plan marks
 * the community this page belongs to as paused for billing, or as hidden from
 * search on purpose.
 *
 *   unavailable — the probe could not complete; never a pass
 *   paused      — a paused community answered with its paused page: expected
 *   hidden      — a hidden community said noindex: expected
 *   exposed     — a hidden community did NOT say noindex: a search engine may list it
 *   real        — a real page; goes on to the freshness check
 *   blank       — the empty shell, an error status, or too few bytes
 *   seo         — a real page missing a tag a crawler uses
 *
 * A paused community is excused ONLY for the paused page. Anything else it
 * serves is judged exactly as for any other community: an earlier real page
 * is still a real page, and an empty shell is still an empty shell.
 */
function verdictFor(r, { paused = false, hidden = false } = {}) {
  if (r.error) return 'unavailable';
  if (paused === true && r.pausedNotice === true) return 'paused';
  // Only a page that was actually served: an error status is an error status.
  if (hidden === true && r.status >= 200 && r.status < 300) {
    return r.noindex === true ? 'hidden' : 'exposed';
  }
  if (r.real) return 'real';
  if (r.isShell) return 'blank';
  return 'seo';
}

function readPlanFile(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error(`no JSON object in ${file}`);
  return JSON.parse(raw.slice(start, end + 1));
}

/**
 * What the hand-kept list gets wrong against the live plan, so a stale
 * deploy.env says so instead of quietly lingering as the fallback.
 */
function compareOriginLists(handKept, live) {
  const norm = (o) => o.replace(/\/+$/, '').toLowerCase();
  const liveSet = new Set(live.map(norm));
  const handSet = new Set(handKept.map(norm));
  return {
    noLongerLive: handKept.filter((o) => !liveSet.has(norm(o))),
    missingFromList: live.filter((o) => !handSet.has(norm(o))),
  };
}

function originsFromArgs(argv = process.argv.slice(2)) {
  const planArg = argv.find((a) => a.startsWith('--from-plan='));
  if (planArg) {
    const plan = readPlanFile(planArg.slice('--from-plan='.length));
    return { origins: originsFromPlan(plan), paused: pausedOriginsFromPlan(plan), hidden: hiddenOriginsFromPlan(plan), source: 'plan' };
  }
  // Only the plan knows which communities are paused or hidden. Addresses given by hand
  // carry no such knowledge, so nothing is excused for them.
  const args = argv.filter((a) => !a.startsWith('-'));
  if (args.length) return { origins: args.map((a) => (a.startsWith('http') ? a : `https://${a}`)), paused: [], hidden: [], source: 'args' };
  const hand = handKeptOrigins();
  return hand ? { origins: hand, paused: [], hidden: [], source: 'deploy.env' } : null;
}

/**
 * Does the document carry a usable <meta name="description">?
 *
 * 🔴 Deliberately NOT a single regex over the whole tag. The first version used
 *   content=["'][^"']{10,}
 * which stops at the first quote character of EITHER kind — so a description
 * beginning "You've reached..." matched only three characters and was reported
 * as missing. That false negative sent a real, correct page to the top of a
 * FAIL list. An apostrophe must never break a safety check.
 *
 * This finds each description meta tag, then reads its content attribute with
 * the opening quote captured and back-referenced, so quotes of the other kind
 * inside the value are just text. Attribute order does not matter either.
 */
function hasMetaDescription(body) {
  const tags = body.match(/<meta\b[^>]*>/gi) || [];
  for (const tag of tags) {
    if (!/\bname\s*=\s*(["'])\s*description\s*\1/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*(["'])([\s\S]*?)\1/i);
    if (content && content[2].trim().length >= 10) return true;
  }
  return false;
}

/**
 * Decide whether a real page is CURRENT, and say why in words.
 *
 * Three outcomes, and the middle one is the reason this is a function rather
 * than an equality test:
 *
 *   match    — the snapshot carries the commit being deployed. Fresh.
 *   behind   — it carries an older commit. Normal and expected: the pipeline
 *              re-renders a page when its content changes or its TTL expires,
 *              not because a build happened. Only reported.
 *   stale    — nothing has re-rendered it for more than MAX_SNAPSHOT_AGE_HOURS.
 *              Every page is re-rendered at least daily, so that is a freeze.
 *
 * `renderAgeHours` (from Last-Modified) decides between the last two whenever
 * it is known. Only when it is not does the age of the build commit stand in
 * for it — see the note on MAX_SNAPSHOT_AGE_HOURS for why that proxy fails.
 *
 * When neither age can be resolved, this reports "unknown" and does not fail.
 * An unresolvable comparison is not evidence of a fault, and inventing one here
 * would be the false alarm this whole file exists to avoid.
 */
function judgeFreshness(built, expected, ageCache, renderAgeHours = null, limitHours = MAX_SNAPSHOT_AGE_HOURS) {
  if (!built) {
    return { stale: false, built: null, note: ' (no build marker)' };
  }
  if (expected && sameCommit(built, expected)) {
    return { stale: false, built, note: ' — current build' };
  }

  if (typeof renderAgeHours === 'number' && Number.isFinite(renderAgeHours) && renderAgeHours >= 0) {
    const rendered = Math.round(renderAgeHours * 10) / 10;
    if (renderAgeHours > limitHours) {
      return {
        stale: true,
        built,
        ageHours: rendered,
        ageNote: `last re-rendered ${rendered}h ago (limit ${limitHours}h)`,
      };
    }
    return {
      stale: false,
      built,
      note: ` (built from ${built.slice(0, 12)}, re-rendered ${rendered}h ago — waiting for its next scheduled refresh)`,
    };
  }

  if (!ageCache.has(built)) ageCache.set(built, commitAgeHours(built));
  const ageHours = ageCache.get(built);

  if (ageHours === null) {
    return {
      stale: false,
      built,
      note: ` (built from ${built.slice(0, 12)}; age unknown in this checkout)`,
    };
  }
  const rounded = Math.round(ageHours * 10) / 10;
  if (ageHours > limitHours) {
    return {
      stale: true,
      built,
      ageHours: rounded,
      ageNote: `that commit is ${rounded}h old (limit ${limitHours}h) — the response had no usable Last-Modified, so this is judged by commit age, which can over-state staleness`,
    };
  }
  return { stale: false, built, note: ` (built from ${built.slice(0, 12)}, ${rounded}h old)` };
}

async function probe(origin, path) {
  const url = `${origin}${path}${path.includes('?') ? '&' : '?'}nexus_delivery_check=${Date.now()}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': BOT_UA, Accept: 'text/html' },
      redirect: 'follow',
      signal: ctrl.signal,
    });
    const body = await res.text();
    const bytes = Buffer.byteLength(body, 'utf-8');

    // Signals a crawler actually uses. An empty SPA shell has none of them.
    const hasH1 = /<h1[\s>]/i.test(body);
    const emptyRoot = /<div id="root"><\/div>/i.test(body);
    const hasDescription = hasMetaDescription(body);

    // Two distinct failures, not one. A blank shell means prerendering is not
    // being served at all — a platform-wide fault. A real page missing a tag is
    // one page's SEO defect. Reporting them identically sends whoever reads this
    // hunting the wrong thing; the first version of this script did exactly that.
    const isShell = !res.ok || bytes < MIN_BYTES || emptyRoot;
    const real = !isShell && hasH1 && hasDescription;
    const buildCommit = isShell ? null : buildCommitOf(body);
    const renderAgeHours = isShell ? null : renderAgeHoursFrom(res.headers.get('last-modified'));
    const pausedNotice = isPausedNotice(res.status, body);
    const noindex = saysNoindex(res.headers.get('x-robots-tag'), body);
    return { url, status: res.status, bytes, hasH1, hasDescription, emptyRoot, isShell, real,
             pausedNotice, noindex, buildCommit, renderAgeHours, error: null };
  } catch (err) {
    return { url, status: 0, bytes: 0, hasH1: false, hasDescription: false,
             emptyRoot: false, isShell: false, real: false, pausedNotice: false, noindex: false,
             buildCommit: null, renderAgeHours: null,
             error: String(err && err.message || err) };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  let chosen;
  try {
    chosen = originsFromArgs();
  } catch (err) {
    console.error(`check-prerender-delivery: could not read the prerender plan (${err && err.message || err}).`);
    console.error('  UNAVAILABLE is not a pass — exiting 2.');
    process.exit(2);
  }
  const origins = chosen ? chosen.origins : null;
  if (!origins || !origins.length) {
    console.error('check-prerender-delivery: no origins given.');
    console.error('  Pass --from-plan=<prerender:plan-routes JSON>, origins as arguments, or set NEXUS_DELIVERY_ORIGINS=host1,host2');
    console.error('  UNAVAILABLE is not a pass — exiting 2.');
    process.exit(2);
  }
  if (chosen.source === 'plan') {
    console.log("check-prerender-delivery: addresses taken from the prerender engine's plan (the tenants table).");
    const hand = handKeptOrigins();
    if (hand) {
      const { noLongerLive, missingFromList } = compareOriginLists(hand, origins);
      if (noLongerLive.length) console.log(`  note: deploy.env NEXUS_DELIVERY_ORIGINS still lists address(es) no community uses: ${noLongerLive.join(', ')}`);
      if (missingFromList.length) console.log(`  note: deploy.env NEXUS_DELIVERY_ORIGINS does not list: ${missingFromList.join(', ')} (it is only the fallback now)`);
    }
  } else if (chosen.source === 'deploy.env') {
    console.log('check-prerender-delivery: ⚠ using the hand-kept NEXUS_DELIVERY_ORIGINS list — it does not follow domain changes.');
  }

  const expected = expectedCommit();

  console.log(`check-prerender-delivery: probing ${origins.length} origin(s) as Googlebot`);
  console.log(`  paths: ${PATHS.join(', ')}   minimum real-page size: ${MIN_BYTES} bytes`);
  console.log(expected
    ? `  expected build: ${expected.slice(0, 12)}   stale after: ${MAX_SNAPSHOT_AGE_HOURS}h without a re-render, or a page's own refresh interval + ${TTL_SLACK_HOURS}h if longer\n`
    : `  expected build: UNKNOWN — freshness will be reported but cannot be judged\n`);

  let shells = 0;      // served the empty SPA shell — platform-wide fault
  let seoGaps = 0;     // real page, but missing a tag a crawler uses
  let stale = 0;       // real, current-looking page built from an old commit
  let pausedPages = 0; // a paused community answering with its paused page — expected
  let hiddenPages = 0; // a community hidden on purpose, answering "do not list this" — expected
  let exposed = 0;     // a community hidden on purpose, but the page does not say so
  let unexcusedNotices = 0; // blank pages that are a paused/maintenance page nobody excused
  let probed = 0;
  let unavailable = 0;
  const staleDetail = [];
  const ageCache = new Map();
  const pausedOrigins = new Set(chosen.paused || []);
  if (pausedOrigins.size > 0) {
    console.log(`  paused for billing, per the plan: ${[...pausedOrigins].join(', ')}`);
    console.log('  (their paused page, answered 503, is expected; anything else they serve is judged as usual)\n');
  }

  const hiddenOrigins = new Set(chosen.hidden || []);
  if (hiddenOrigins.size > 0) {
    console.log(`  hidden from search on purpose, per the plan: ${[...hiddenOrigins].join(', ')}`);
    console.log('  (no page is made for them; each address must tell a search engine "noindex")\n');
  }

  for (const origin of origins) {
    for (const path of PATHS) {
      const r = await probe(origin, path);
      probed += 1;
      const verdict = verdictFor(r, { paused: pausedOrigins.has(origin), hidden: hiddenOrigins.has(origin) });
      if (verdict === 'unavailable') {
        unavailable += 1;
        console.log(`  ?  ${origin}${path} — UNAVAILABLE (${r.error})`);
        continue;
      }
      if (verdict === 'paused') {
        pausedPages += 1;
        console.log(`  paused ${origin}${path} — this community is paused; a crawler is told "temporarily unavailable" (http 503), as intended`);
        continue;
      }
      if (verdict === 'hidden') {
        hiddenPages += 1;
        console.log(`  hidden ${origin}${path} — this community is hidden from search; a crawler is told "noindex", as intended`);
        continue;
      }
      if (verdict === 'exposed') {
        exposed += 1;
        console.log(`  EXPOSED ${origin}${path} — this community is hidden from search, but this page (${r.bytes} bytes) does not say "noindex"`);
        continue;
      }
      if (verdict === 'real') {
        // Freshness is judged only on a page that is otherwise fine. A blank
        // page is already the louder fault and does not need a second label.
        const freshness = judgeFreshness(r.buildCommit, expected, ageCache, r.renderAgeHours, ageLimitHoursFor(path));
        if (freshness.stale) {
          stale += 1;
          staleDetail.push({ page: `${origin}${path}`, ...freshness });
          console.log(`  STALE ${origin}${path} — real page (${r.bytes} bytes) but built from ${freshness.built}, ${freshness.ageNote}`);
        } else {
          console.log(`  ok ${origin}${path} — ${r.bytes} bytes, h1 + description present${freshness.note}`);
        }
      } else if (verdict === 'blank') {
        shells += 1;
        const why = [
          !r.status || r.status >= 400 ? `http ${r.status}` : null,
          r.bytes < MIN_BYTES ? `only ${r.bytes} bytes` : null,
          r.emptyRoot ? 'empty <div id="root">' : null,
        ].filter(Boolean).join(', ');
        // The paused (or maintenance) page from a community the plan does not
        // mark as paused is still a failure, but say what it is: it sends the
        // reader to Billing control or the maintenance switch, not the marker.
        if (r.pausedNotice) unexcusedNotices += 1;
        const hint = !r.pausedNotice ? ''
          : (chosen.source === 'plan'
            ? ' — this is a "temporarily unavailable" page (paused or maintenance), but the plan does not mark this community as paused'
            : ' — this is a "temporarily unavailable" page (paused or maintenance); only --from-plan knows which communities are paused');
        console.log(`  BLANK ${origin}${path} — ${why}${hint}`);
      } else {
        seoGaps += 1;
        const why = [
          !r.hasH1 ? 'no <h1>' : null,
          !r.hasDescription ? 'no meta description' : null,
        ].filter(Boolean).join(', ');
        console.log(`  SEO  ${origin}${path} — real page (${r.bytes} bytes) but ${why}`);
      }
    }
  }

  console.log('');
  if (unavailable === probed) {
    console.error(`check-prerender-delivery: UNAVAILABLE — all ${probed} probe(s) failed to complete.`);
    console.error('  Not reporting this as a pass. Exit 2.');
    process.exit(2);
  }
  if (exposed > 0) {
    // Said here, before the other faults, so it is never lost behind them.
    console.error(`check-prerender-delivery: FAIL — ${exposed} of ${probed} probed page(s) belong to a community hidden from search but do not say "noindex".`);
    console.error('  A search engine may list them. Usual cause: a copy made before the community was hidden.');
    console.error('  The drift sweep removes those every few minutes. To see what it finds:');
    console.error('    sudo docker exec <php-app> php artisan prerender:detect-drift --dry-run   # look for hidden_from_search');
  }
  if (shells > 0 && shells === unexcusedNotices) {
    // Every blank page is a deliberate "temporarily unavailable" page. That is
    // not the empty-shell fault, and sending the reader after the serving
    // marker would be wrong: prerendering is plainly being served.
    console.error(`check-prerender-delivery: FAIL — ${shells} of ${probed} probed page(s) told a crawler "temporarily unavailable" (http 503) and nothing excused it.`);
    console.error('  Prerendering IS being served. Do not go looking for the serving marker.');
    console.error('  Each is a paused-community or maintenance page (see the BLANK lines above). Either:');
    console.error('    - maintenance mode is on:            sudo bash scripts/maintenance.sh status');
    console.error('    - the community is paused for billing but this run had no list of paused communities');
    console.error('      (addresses given by hand, or a plan from before `paused` existed): use --from-plan');
    console.error('    - a community is showing the paused page while its standing says it is open:');
    console.error('      check it in Billing control, then re-render it:  sudo bash scripts/prerender-tenants.sh --tenant <slug>');
    if (seoGaps > 0) console.error(`  Separately, ${seoGaps} real page(s) are missing an SEO tag — see the SEO lines above.`);
    if (stale > 0) console.error(`  Separately, ${stale} real page(s) are frozen at an old build — see the STALE lines above.`);
    process.exit(1);
  }
  if (shells > 0) {
    console.error(`check-prerender-delivery: FAIL — ${shells} of ${probed} probed page(s) reached a crawler as an empty shell.`);
    console.error('  Crawlers are being served pages with no content. Search engines will index nothing.');
    console.error('  This is a PLATFORM-WIDE serving fault, not a per-page problem.');
    console.error('  First thing to check: does the serving marker exist?');
    console.error('    docker exec <react-container> test -f /usr/share/nginx/html/prerendered/.tenant-identity-v1');
    console.error('  If absent, prerendering is switched off platform-wide. Remedy:');
    console.error('    sudo bash scripts/prerender-tenants.sh --force');
    console.error('  (only a full authoritative rebuild writes that marker; targeted refreshes never do)');
    if (seoGaps > 0) console.error(`  Separately, ${seoGaps} real page(s) are missing an SEO tag — see the SEO lines above.`);
    if (stale > 0) console.error(`  Separately, ${stale} real page(s) are frozen at an old build — see the STALE lines above.`);
    process.exit(1);
  }
  if (stale > 0) {
    const hosts = [...new Set(staleDetail.map((s) => new URL(s.page.startsWith('http') ? s.page : `https://${s.page}`).host))];
    console.error(`check-prerender-delivery: FAIL — ${stale} of ${probed} probed page(s) are real but FROZEN at an old build.`);
    console.error('  Crawlers are receiving content, so nothing looks broken — but it is not the current content,');
    console.error(`  and nothing has re-rendered these pages for over ${MAX_SNAPSHOT_AGE_HOURS} hours. Search engines are indexing a stale site.`);
    console.error(`  Affected host(s): ${hosts.join(', ')}`);
    console.error('  This is a REFRESH fault, not a serving fault. Do not go looking for the serving marker.');
    console.error('  Most likely cause: those tenants are being skipped by both freshness sweeps because a');
    console.error('  prerender job of theirs is stuck queued — which also suppresses the sweep that would clear it.');
    console.error('  Check, in this order:');
    console.error('    sudo docker exec <php-app> php artisan prerender:detect-drift --dry-run   # look for active_job_stuck');
    console.error('    sudo docker exec <php-app> php artisan prerender:auto-recache --dry-run   # same');
    console.error('  A stuck job names its tenant in stuck_tenant_blocks. To force one host now:');
    console.error('    sudo bash scripts/prerender-tenants.sh --tenant <slug>');
    if (seoGaps > 0) console.error(`  Separately, ${seoGaps} real page(s) are missing an SEO tag — see the SEO lines above.`);
    process.exit(1);
  }
  if (seoGaps > 0) {
    console.error(`check-prerender-delivery: FAIL — ${seoGaps} of ${probed} probed page(s) are real but missing an SEO tag.`);
    console.error('  Prerendering IS working — crawlers are receiving content. Do not go looking for the marker.');
    console.error('  These are per-page defects: the page renders, but a tag a crawler uses is absent.');
    console.error('  Fix the page component that omits it, then re-render just those routes:');
    console.error('    sudo bash scripts/prerender-tenants.sh --routes <comma,separated,routes>');
    process.exit(1);
  }
  if (exposed > 0) process.exit(1);
  console.log(`check-prerender-delivery: OK — ${probed - unavailable - pausedPages - hiddenPages} page(s) served real content to a crawler.`);
  if (pausedPages) {
    console.log(`  ${pausedPages} page(s) belong to a community that is paused for billing and answered "temporarily unavailable", as intended.`);
    console.log('  They are not counted as real content and not counted as a fault.');
  }
  if (hiddenPages) {
    console.log(`  ${hiddenPages} page(s) belong to a community hidden from search on purpose and said "noindex", as intended.`);
  }
  if (!expected) {
    console.log('  Freshness was NOT checked: no expected commit was available, so a frozen snapshot');
    console.log('  would have passed here. Set NEXUS_DELIVERY_EXPECT_COMMIT, or run inside the repo.');
  }
  if (unavailable) console.log(`  (${unavailable} probe(s) could not complete and were not counted as passes)`);
  process.exit(0);
}

// Exported so the freshness decision can be tested without a network or a
// particular git history: judgeFreshness takes the age cache as an argument,
// so a test seeds it and drives every branch directly.
export {
  judgeFreshness, sameCommit, buildCommitOf, expectedCommit, renderAgeHoursFrom,
  loadTtlTable, refreshIntervalHoursFor, ageLimitHoursFor,
  originsFromPlan, compareOriginLists, originsFromArgs,
  pausedOriginsFromPlan, isPausedNotice, verdictFor,
  hiddenOriginsFromPlan, saysNoindex,
};

// Only probe when run as a command. Importing this file for its helpers must
// not fire sixteen HTTP requests and call process.exit().
const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  main().catch((err) => {
    console.error('check-prerender-delivery: unexpected failure:', err);
    process.exit(2);
  });
}
