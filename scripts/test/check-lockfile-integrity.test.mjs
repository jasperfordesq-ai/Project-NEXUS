// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  LOCKFILE_TREES,
  findIncompleteEntries,
  packageNameFor,
  withResolvedAndIntegrity,
} from '../check-lockfile-integrity.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const complete = {
  version: '7.1.2',
  resolved: 'https://registry.npmjs.org/cross-spawn/-/cross-spawn-7.1.2.tgz',
  integrity: 'sha512-8BPK2r+sKWC8sDinRwLwrFMq2lXTBBwzYYEB9LiCznfMurOi4FOvQflq3XOLGG+HPdMSVpe+k/s96+AtDEOgPg==',
  dev: true,
};

test('a complete registry entry passes', () => {
  assert.deepEqual(findIncompleteEntries({ packages: { '': { name: 'app' }, 'node_modules/cross-spawn': complete } }), []);
});

test('an entry with a version but no address or checksum is reported (the F-641 shape)', () => {
  const found = findIncompleteEntries({
    packages: { 'node_modules/cross-spawn': { version: '7.0.6', dev: true, license: 'MIT' } },
  });
  assert.deepEqual(found, [
    { key: 'node_modules/cross-spawn', name: 'cross-spawn', version: '7.0.6', missing: ['resolved', 'integrity'] },
  ]);
});

test('an address without a checksum is still reported', () => {
  const { integrity: _dropped, ...noChecksum } = complete;
  const found = findIncompleteEntries({ packages: { 'node_modules/cross-spawn': noChecksum } });
  assert.deepEqual(found.map((item) => item.missing), [['integrity']]);
});

test('bundled packages, links, the root and workspace folders are exempt', () => {
  const found = findIncompleteEntries({
    packages: {
      '': { name: 'app', version: '1.0.0' },
      'packages/local': { version: '1.0.0' },
      'node_modules/local': { resolved: 'packages/local', link: true },
      'node_modules/npm/node_modules/abbrev': { version: '3.0.1', inBundle: true },
    },
  });
  assert.deepEqual(found, []);
});

test('a git dependency needs its address but no checksum', () => {
  const lock = {
    packages: {
      'node_modules/from-git': { version: '1.0.0', resolved: 'git+ssh://git@example.test/a/b.git#abc123' },
      'node_modules/nowhere': { version: '1.0.0' },
    },
  };
  assert.deepEqual(findIncompleteEntries(lock).map((item) => item.key), ['node_modules/nowhere']);
});

test('nested and aliased entries resolve to the real package name', () => {
  assert.equal(packageNameFor('node_modules/a/node_modules/@scope/b', {}), '@scope/b');
  assert.equal(packageNameFor('node_modules/string-width-cjs', { name: 'string-width' }), 'string-width');
});

test('the filled fields go straight after version, as npm writes them, and nothing else moves', () => {
  const filled = withResolvedAndIntegrity({ version: '1.0.0', dev: true, license: 'MIT', engines: { node: '>=8' } }, 'https://r/x.tgz', 'sha512-x');
  assert.deepEqual(Object.keys(filled), ['version', 'resolved', 'integrity', 'dev', 'license', 'engines']);
  assert.deepEqual(filled.engines, { node: '>=8' });
});

test('an alias keeps its name ahead of version when filled', () => {
  const filled = withResolvedAndIntegrity({ name: 'string-width', version: '4.2.3', dev: true }, 'https://r/x.tgz', 'sha512-x');
  assert.deepEqual(Object.keys(filled), ['name', 'version', 'resolved', 'integrity', 'dev']);
});

// The gate itself, against the committed lock files: this is the assertion
// that was red for react-frontend and web-uk before F-641 was fixed.
for (const tree of LOCKFILE_TREES) {
  test(`${tree === '.' ? 'root' : tree}/package-lock.json has no incomplete entry`, () => {
    const lock = JSON.parse(readFileSync(path.join(repoRoot, tree, 'package-lock.json'), 'utf8'));
    const incomplete = findIncompleteEntries(lock);
    assert.equal(incomplete.length, 0, `${incomplete.length} incomplete, first: ${incomplete[0]?.key}@${incomplete[0]?.version}`);
  });
}
