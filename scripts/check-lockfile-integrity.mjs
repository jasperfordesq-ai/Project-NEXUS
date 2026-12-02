#!/usr/bin/env node
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

/**
 * check-lockfile-integrity — every locked npm package must carry the address
 * it is downloaded from (`resolved`) and a checksum of that file (`integrity`).
 *
 * Why: `npm ci` verifies each download against the checksum in the lock file.
 * An entry without one still pins the version, but the install then trusts
 * whatever file the registry serves for that version on the day, so a file
 * swapped at the registry or in transit is not caught. On 2 Dec 2026, 970 of
 * 1,425 entries in react-frontend/package-lock.json and 430 of 618 in
 * web-uk/package-lock.json had neither field (security register F-641). npm
 * does not put the fields back by itself: `npm install --package-lock-only`
 * and `npm update <pkg>` leave an incomplete entry incomplete.
 *
 * Usage:
 *   node scripts/check-lockfile-integrity.mjs                 check all trees (offline, BLOCKING in CI)
 *   node scripts/check-lockfile-integrity.mjs --prefix web-uk check one tree
 *   node scripts/check-lockfile-integrity.mjs --write         fill missing fields from the npm
 *                                                             registry; never changes a version
 *
 * Exempt, because npm itself never records the fields for them:
 *   - the root entry and workspace folders (not under node_modules/)
 *   - `link: true` entries (symlinks to a workspace folder)
 *   - `inBundle: true` entries (shipped inside their parent's file)
 * An entry resolved from git or a local file needs `resolved` but no checksum.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const LOCKFILE_TREES = ['.', 'react-frontend', 'web-uk', 'mobile', 'e2e'];

const REGISTRY = 'https://registry.npmjs.org';
const NON_REGISTRY_RESOLVED = /^(git\+|git:|github:|file:)/;

/** Package name for a lock entry: an alias records its real name in `name`. */
export function packageNameFor(key, entry) {
  if (typeof entry.name === 'string' && entry.name) return entry.name;
  return key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
}

/**
 * @param {{packages?: Record<string, Record<string, unknown>>}} lock parsed package-lock.json
 * @returns {{key: string, name: string, version: string, missing: string[]}[]}
 */
export function findIncompleteEntries(lock) {
  const incomplete = [];
  for (const [key, entry] of Object.entries(lock.packages ?? {})) {
    if (!key.includes('node_modules/')) continue; // root or a workspace folder
    if (entry.link === true || entry.inBundle === true) continue;
    const missing = [];
    if (!entry.resolved) missing.push('resolved');
    const fromRegistry = !entry.resolved || !NON_REGISTRY_RESOLVED.test(String(entry.resolved));
    if (fromRegistry && !entry.integrity) missing.push('integrity');
    if (missing.length > 0) {
      incomplete.push({ key, name: packageNameFor(key, entry), version: String(entry.version ?? ''), missing });
    }
  }
  return incomplete;
}

/** Put `resolved` and `integrity` where npm writes them: straight after `version`. */
export function withResolvedAndIntegrity(entry, resolved, integrity) {
  const filled = {};
  for (const [field, value] of Object.entries(entry)) {
    if (field === 'resolved' || field === 'integrity') continue;
    filled[field] = value; // an alias keeps its `name` ahead of `version`
    if (field === 'version') {
      filled.resolved = resolved;
      filled.integrity = integrity;
    }
  }
  return filled;
}

async function fetchDist(name, version, attempt = 1) {
  const url = `${REGISTRY}/${name.replace('/', '%2f')}/${encodeURIComponent(version)}`;
  try {
    const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'lockfile-integrity-check' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const dist = body.dist ?? {};
    if (body.name !== name || body.version !== version) throw new Error(`registry answered ${body.name}@${body.version}`);
    if (!dist.tarball) throw new Error('no tarball address');
    // Very old packages have only a SHA-1 `shasum`; npm records that as `sha1-<base64>`.
    const integrity = dist.integrity ?? (dist.shasum ? `sha1-${Buffer.from(dist.shasum, 'hex').toString('base64')}` : null);
    if (!integrity) throw new Error('no checksum published');
    return { resolved: dist.tarball, integrity };
  } catch (error) {
    if (attempt < 4) {
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      return fetchDist(name, version, attempt + 1);
    }
    throw new Error(`${name}@${version}: ${error.message}`);
  }
}

async function fillFromRegistry(lockPath) {
  const original = readFileSync(lockPath, 'utf8');
  const lock = JSON.parse(original);
  const incomplete = findIncompleteEntries(lock);
  if (incomplete.length === 0) return 0;
  // Refuse to rewrite a file this script cannot reproduce byte for byte: the
  // diff must be the added fields and nothing else. A Windows checkout may
  // hold the file with CRLF line endings; keep whichever it has.
  const eol = original.includes('\r\n') ? '\r\n' : '\n';
  const serialise = (value) => `${JSON.stringify(value, null, 2)}\n`.replaceAll('\n', eol);
  if (serialise(lock) !== original) {
    throw new Error(`${lockPath} is not plain 2-space JSON with a final newline; not rewriting it`);
  }
  const queue = [...incomplete];
  const failures = [];
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const entry = lock.packages[item.key];
      if (!/^\d+\.\d+\.\d+/.test(item.version)) {
        failures.push(`${item.key}: version "${item.version}" is not a registry version`);
        continue;
      }
      try {
        const dist = await fetchDist(item.name, item.version);
        // Keep anything already recorded; only add what is absent.
        lock.packages[item.key] = withResolvedAndIntegrity(entry, entry.resolved ?? dist.resolved, entry.integrity ?? dist.integrity);
      } catch (error) {
        failures.push(error.message);
      }
    }
  };
  await Promise.all(Array.from({ length: 12 }, worker));
  if (failures.length > 0) {
    throw new Error(`could not complete ${failures.length} entr${failures.length === 1 ? 'y' : 'ies'}; file left unchanged:\n  ${failures.join('\n  ')}`);
  }
  writeFileSync(lockPath, serialise(lock));
  return incomplete.length;
}

async function main() {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const prefixIndex = args.indexOf('--prefix');
  const trees = prefixIndex >= 0 ? [args[prefixIndex + 1]] : LOCKFILE_TREES;
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

  let failed = false;
  for (const tree of trees) {
    const lockPath = path.join(repoRoot, tree, 'package-lock.json');
    const label = tree === '.' ? 'package-lock.json' : `${tree}/package-lock.json`;
    if (write) {
      const filled = await fillFromRegistry(lockPath);
      console.log(`check-lockfile-integrity [${label}]: ${filled === 0 ? 'nothing to fill' : `filled ${filled} entr${filled === 1 ? 'y' : 'ies'} from the registry`}`);
    }
    const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
    const incomplete = findIncompleteEntries(lock);
    if (incomplete.length === 0) {
      console.log(`check-lockfile-integrity [${label}]: OK (every registry package has a download address and a checksum)`);
      continue;
    }
    failed = true;
    console.error(`check-lockfile-integrity [${label}]: ${incomplete.length} locked package(s) have no download address or checksum:`);
    for (const item of incomplete.slice(0, 20)) {
      console.error(`  ${item.key}@${item.version} — missing ${item.missing.join(' and ')}`);
    }
    if (incomplete.length > 20) console.error(`  … and ${incomplete.length - 20} more`);
  }
  if (failed) {
    console.error('\nnpm ci cannot verify a download it has no checksum for. Fill the fields without changing any version:');
    console.error('  node scripts/check-lockfile-integrity.mjs --write');
    console.error('then confirm the tree still installs: npx -y npm@10.9.3 ci --dry-run (in that folder).');
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(`check-lockfile-integrity: ${error.message}`);
    process.exit(2);
  });
}
