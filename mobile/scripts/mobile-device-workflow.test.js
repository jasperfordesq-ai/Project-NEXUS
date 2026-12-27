// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

const fs = require('node:fs');
const path = require('node:path');

const mobileRoot = path.resolve(__dirname, '..');
const workflow = fs.readFileSync(
  path.resolve(mobileRoot, '..', '.github', 'workflows', 'mobile-device-tests.yml'),
  'utf8',
);
const tour = fs.readFileSync(
  path.resolve(mobileRoot, '.maestro', 'screens', 'capture-screens.yaml'),
  'utf8',
);
const openLogin = fs.readFileSync(
  path.resolve(mobileRoot, '.maestro', 'subflows', 'open-login.yaml'),
  'utf8',
);
const launchSmoke = fs.readFileSync(path.resolve(mobileRoot, '.maestro', '00-launch-smoke.yaml'), 'utf8');
const registrationFlow = fs.readFileSync(
  path.resolve(mobileRoot, '.maestro', '09-registration-flow.yaml'),
  'utf8',
);
const savedCollectionFlowPath = path.resolve(
  mobileRoot,
  '.maestro',
  '13-effect-verifying-saved-collection.yaml',
);
const coreEffectFlow = fs.readFileSync(
  path.resolve(mobileRoot, '.maestro', '12-effect-verifying-core-modules.yaml'),
  'utf8',
);
const effectVerifier = fs.readFileSync(
  path.resolve(mobileRoot, 'scripts', 'mobile-device-effects.php'),
  'utf8',
);

describe('Android device screenshot evidence', () => {
  it('waits for the real fresh-install destination before choosing a tenant', () => {
    expect(tour).toContain('visible: "Select your timebank|Welcome back"');
    expect(tour).toContain('id: "tenant-option-hour-timebank"');
    expect(tour).toContain('visible: "Welcome back"');
  });

  it("dismisses the phone's own not-responding sheets, however often, and never ours", () => {
    for (const flow of [launchSmoke, openLogin, tour]) {
      const sheets = [...flow.matchAll(/\(([^()]*)\) isn\.t responding/g)].map((match) => match[1]);
      expect(sheets.length).toBeGreaterThan(0);
      expect(new Set(sheets)).toEqual(new Set(['System UI|Process system|Pixel Launcher']));
      expect(flow).toMatch(/- repeat:\s+times: 4\s+while:\s+notVisible: "Select your timebank\|Welcome back"/);
      expect(flow).toContain('- tapOn: "^Wait$"');
      expect(flow).toContain('visible: "Select your timebank|Welcome back"');
    }
  });

  it('builds the app code before the emulator starts competing for the machine', () => {
    const warmed = workflow.indexOf('.virtual-metro-entry.bundle?platform=android&dev=true');
    expect(warmed).toBeGreaterThan(workflow.indexOf('- name: Start Metro'));
    expect(warmed).toBeLessThan(workflow.indexOf('- name: Run the thirteen flows on an emulator'));
  });

  it('brings the Create account link into view before tapping it', () => {
    expect(registrationFlow).toMatch(/- scrollUntilVisible:\s+element: "Create account"[\s\S]*?- tapOn: "Create account"/);
  });

  it('cannot report green when the listing tour or artifact is missing', () => {
    expect(workflow).toContain('npm run screenshot:tour');
    expect(workflow).not.toContain('screenshot:tour ||');
    expect(workflow).toContain('if-no-files-found: error');
  });

  it('uses the maintained setup actions', () => {
    // Actions are pinned to a commit SHA with the release tag as a comment (F-008).
    for (const action of ['actions/checkout', 'actions/setup-node', 'actions/setup-java']) {
      expect(workflow).toMatch(new RegExp(`${action}@[0-9a-f]{40} # v5(?![0-9])`));
    }
  });

  it('enrols and verifies the disposable administrator without weakening MFA policy', () => {
    expect(workflow).toContain('E2E_ADMIN_TOTP_SECRET:');
    expect(workflow).toContain('npm run verify:live-member-contracts');
  });
});

describe('Names the journeys press', () => {
  // The redesigned Events, Volunteering and Marketplace pages dropped buttons these journeys
  // pressed, and nothing said so until a device run (27 December 2026).
  const read = (dir, ending) => fs.readdirSync(path.join(mobileRoot, dir), { recursive: true })
    .filter((file) => file.endsWith(ending) && !file.includes('.test.'))
    .map((file) => [file, fs.readFileSync(path.join(mobileRoot, dir, file), 'utf8')]);
  const source = ['app', 'components'].flatMap((dir) => read(dir, '.tsx')).map(([, text]) => text).join('\n');
  // `tenant-option-${slug}` in the app stands for every name that starts that way.
  const families = [...source.matchAll(/`([a-z][a-z0-9-]*-)\$\{/g)].map((match) => match[1]);

  it.each(read('.maestro', '.yaml'))('are all still in the app: %s', (_file, flow) => {
    const missing = [...flow.matchAll(/^\s*(?:- )?id: "([^"]+)"/gm)].map((match) => match[1])
      .filter((id) => !new RegExp(`["'\`]${id}["'\`]`).test(source) && !families.some((family) => id.startsWith(family)));
    expect(missing).toEqual([]);
  });
});

describe('Android persisted-effect journeys', () => {
  it('opens the message composer deterministically before asserting its contents', () => {
    // Messages tab, then the header compose button by its test id. Never the
    // ambiguous text tap, and never an internal `(modals)` route spelling: since
    // F-496 the app refuses those when they arrive from outside the app, by design.
    expect(coreEffectFlow).toContain('openLink: "nexus://messages"');
    expect(coreEffectFlow).toContain('id: "messages-new-message"');
    expect(coreEffectFlow).not.toContain('- tapOn: "New message"');
    expect(coreEffectFlow).not.toMatch(/openLink: "nexus:\/\/\/?\(modals\)/);
  });

  it('creates and independently verifies a saved collection', () => {
    expect(fs.existsSync(savedCollectionFlowPath)).toBe(true);
    const savedCollectionFlow = fs.readFileSync(savedCollectionFlowPath, 'utf8');
    expect(savedCollectionFlow).toContain('id: "saved-collection-name"');
    expect(savedCollectionFlow).toContain('id: "saved-collection-description"');
    expect(savedCollectionFlow).toContain('id: "create-saved-collection-submit"');
    expect(savedCollectionFlow).toContain('visible: "No saved items"');
    expect(effectVerifier).toContain("const SAVED_COLLECTION_NAME = 'E2E Device Journey Collection';");
    expect(effectVerifier).toContain("'saved collection persisted'");
    expect(effectVerifier).toContain("'assert-collection'");
    expect(workflow).toContain('thirteen Maestro end-to-end flows');
  });
});
