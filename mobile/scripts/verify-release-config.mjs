// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

import fs from 'node:fs';

const app = JSON.parse(fs.readFileSync(new URL('../app.json', import.meta.url), 'utf8')).expo;
const eas = JSON.parse(fs.readFileSync(new URL('../eas.json', import.meta.url), 'utf8'));
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const network = fs.readFileSync(new URL('../android-network-security-config.xml', import.meta.url), 'utf8');

const failures = [];
const assert = (condition, message) => { if (!condition) failures.push(message); };
assert(app.version === pkg.version, 'app.json and package.json versions must match');
// The committed record of the last shipped code is `live-store-build.json` (since
// 2026-09-12). Equal is allowed — the tree is at the live build between releases;
// below is the downgrade Play rejects. It still cannot know whether Play has moved on
// without the record being updated, so read the Console before every release.
const liveBuild = JSON.parse(fs.readFileSync(new URL('../live-store-build.json', import.meta.url), 'utf8'));
assert(Number.isInteger(app.android?.versionCode) && app.android.versionCode > 1, 'Android versionCode must be incremented');
assert(
  app.android?.versionCode >= liveBuild.android.versionCode,
  `Android versionCode ${app.android?.versionCode} is below the live store build ${liveBuild.android.versionCode} (live-store-build.json) — Play would reject it as a downgrade`,
);
assert(app.runtimeVersion?.policy === 'appVersion', 'runtimeVersion must use appVersion policy');
// E-035 F-201: over-the-air updates are ON, unsigned — risk accepted permanently by the
// owner on 17 October 2026, reversing the 25 September switch-off. Signing needs the
// EAS Production plan; the compensating control is locking down the Expo account.
// If a codeSigningCertificate is ever added, it must come with its metadata.
assert(
  app.updates?.enabled === true && app.updates?.checkAutomatically === 'ON_LOAD',
  'over-the-air updates must be enabled and checked on load (owner decision, 17 October 2026)',
);
assert(
  !app.updates?.codeSigningCertificate || !!app.updates?.codeSigningMetadata?.keyid,
  'a codeSigningCertificate needs codeSigningMetadata (keyid, alg) alongside it',
);
assert(eas.build?.production?.channel === 'production', 'production build must be pinned to production OTA channel');

// 🔴 Crash reports are unreadable without source maps, and the release build FAILS without
// the credentials to upload them. Both halves were once true at the same time: every profile
// set SENTRY_DISABLE_AUTO_UPLOAD, production included, so a shipped app would have reported
// minified stack traces — and nobody would have noticed until the first real crash.
//
// Proven on 2026-08-25, on this machine: with the `nexus-mobile` project created and a token
// present, `:app:bundleRelease` uploads ("Upload type: artifact bundle") and the bundle
// appears in Sentry against release `ie.project.nexus@1.2.0+2`. Without a token it fails at
// `createBundleReleaseJsAndAssets_SentryUpload`.
//
// So: production uploads, and every other profile must NOT — they have no token and would
// fail. If a production build ever fails at that step, the EAS secret SENTRY_AUTH_TOKEN is
// missing; create it rather than re-adding the flag, or crash reports go back to gibberish.
//
// 🔴 `website` is on this list for a reason that is easy to miss: it is the APK on the
// download page, so it reaches real people BEFORE anything on Play does. It resolves the
// `preview` EAS environment, which now holds SENTRY_AUTH_TOKEN, so it can upload like
// production. The genuinely internal profiles stay off — throwaway builds uploading source
// maps is quota spent on nothing.
const UPLOADS_SOURCE_MAPS = new Set(['production', 'website']);
for (const [name, profile] of Object.entries(eas.build ?? {})) {
  const disabled = profile?.env?.SENTRY_DISABLE_AUTO_UPLOAD === 'true';
  if (UPLOADS_SOURCE_MAPS.has(name)) {
    assert(
      !disabled,
      `build profile "${name}" reaches real people — it must upload Sentry source maps, or its crash reports arrive minified and useless`,
    );
  } else {
    assert(
      disabled,
      `build profile "${name}" must disable Sentry source-map upload — it is an internal build and the upload is quota spent on nothing`,
    );
  }
}
assert(eas.build?.staging?.channel === 'staging', 'staging build must be pinned to staging OTA channel');
assert(eas.build?.website?.channel === 'website', 'website build must be pinned to website OTA channel');

// 🔴 Every channel a build can be pinned to must have a way to receive an update.
//
// `website` had one and not the other: the APK that docs/DISTRIBUTION.md designates for
// public download was pinned to a channel `scripts/publish-update.mjs` refused to publish
// to, so the intended first public artefact could never be sent a fix. This assertion is the
// thing that would have caught it — a channel with no publisher is a build with no recall.
//
// `preview` is deliberately excluded: it is for internal testers who reinstall, so it is
// exempt by intent rather than by omission.
//
// 🔴 That exemption must key on the CHANNEL, not the profile name. It filtered on the
// profile name until the App Store release candidate added a second profile —
// `ios-simulator` — pinned to the same `preview` channel: the name no longer matched, the
// exempt channel was demanded to have a publisher, and this gate failed on a build config
// that was correct. Any number of profiles may share one channel; only the channel decides.
const publisher = fs.readFileSync(new URL('./publish-update.mjs', import.meta.url), 'utf8');
const publishableChannels = new Set(
  [...publisher.matchAll(/^\s{2}(\w+):\s*'(?:staging|production)',$/gm)].map((m) => m[1])
);
const pinnedChannels = Object.entries(eas.build ?? {})
  .filter(([, profile]) => profile?.channel && profile.channel !== 'preview')
  .map(([, profile]) => profile.channel);
for (const channel of pinnedChannels) {
  assert(
    publishableChannels.has(channel),
    `build channel "${channel}" has no publish path in scripts/publish-update.mjs — a channel ` +
      'that cannot receive an update is a build that cannot be fixed after release'
  );
}

// 🔴 …and a way to TAKE IT BACK. Publishing had guards; undoing a publish had none, so the
// one control you reach for while something is actively broken was the only one that could
// be aimed at the wrong channel unchecked. A channel you can break and cannot unbreak is
// worse than one you cannot publish to at all, because the damage is already live.
//
// The rollback list is DUPLICATED rather than shared: `publish-update.mjs` is a script with
// top-level side effects (importing it would publish), and this file reads its source with
// the regex above, so moving the map into a shared module would silently defeat the check
// immediately preceding this one. Duplication that is asserted beats sharing that breaks a
// gate — so the assertion is that the two lists agree.
const rollbacker = fs.readFileSync(new URL('./rollback-update.mjs', import.meta.url), 'utf8');
const rollbackableChannels = new Set(
  (rollbacker.match(/const ROLLBACKABLE_CHANNELS = \[([^\]]*)\]/)?.[1] ?? '')
    .split(',')
    .map((entry) => entry.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean)
);
for (const channel of pinnedChannels) {
  assert(
    rollbackableChannels.has(channel),
    `build channel "${channel}" has no rollback path in scripts/rollback-update.mjs — a bad ` +
      'update on that channel could not be taken back'
  );
}
for (const channel of publishableChannels) {
  assert(
    rollbackableChannels.has(channel),
    `channel "${channel}" can be published to but not rolled back — the two scripts have ` +
      'drifted apart'
  );
}
assert(app.plugins?.includes('./plugins/with-android-network-security'), 'Android network security config plugin is required');

/**
 * Android minification.
 *
 * 🔴 Play warns below 25% "DEX code optimization"; this app measured 2% on
 * 2026-09-12 because nothing ever set these. The three pieces only work
 * together, and removing any one of them is silent:
 *
 *   enableMinifyInReleaseBuilds          R8 runs at all
 *   enableShrinkResourcesInReleaseBuilds unused resources dropped (R8 required)
 *   with-android-proguard-rules          the keep rules no dependency ships for
 *                                        us — without them R8 renames things the
 *                                        app looks up by string at RUNTIME, and
 *                                        almost every such call site upstream is
 *                                        inside a try/catch, so the feature just
 *                                        stops working with nothing logged.
 *
 * scripts/build-aab-play.sh checks the finished bundle actually carries a
 * mapping file; this checks the configuration that should produce one.
 */
const buildProperties = app.plugins?.find(
  (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties'
)?.[1]?.android;
assert(buildProperties?.enableMinifyInReleaseBuilds === true, 'expo-build-properties must set android.enableMinifyInReleaseBuilds — without it the release DEX is unobfuscated and Play gets no deobfuscation file');
assert(buildProperties?.enableShrinkResourcesInReleaseBuilds === true, 'expo-build-properties must set android.enableShrinkResourcesInReleaseBuilds');
assert(app.plugins?.includes('./plugins/with-android-proguard-rules'), 'the R8 keep-rules plugin is required whenever minification is on — android/ is gitignored, so mobile/android-proguard-rules.pro is the only place those rules survive a prebuild');
assert(!network.includes('trustkit-config'), 'Android config contains an unsupported TrustKit element');
assert((network.match(/<pin digest="SHA-256">/g) ?? []).length >= 2, 'certificate pin set needs primary and backup pins');
const expiry = network.match(/<pin-set expiration="([0-9-]+)"/)?.[1];
assert(Boolean(expiry) && Date.parse(expiry) > Date.now() + 90 * 86400_000, 'certificate pins must remain valid for at least 90 days');

// iOS pins the same host with the same CA identities, through ATS NSPinnedDomains
// (no native module). Unlike Android's pin-set there is NO fail-open expiry on iOS,
// so the two lists must never drift: a pin Android has dropped would still be the
// only thing iOS accepts. Keep them identical, and pins on CAs (never the leaf).
const androidPins = [...network.matchAll(/<pin digest="SHA-256">([^<]+)<\/pin>/g)].map((m) => m[1].trim()).sort();
const androidHosts = [...network.matchAll(/<domain[^>]*>([^<]+)<\/domain>/g)].map((m) => m[1].trim()).sort();
const iosPinned = app.ios?.infoPlist?.NSAppTransportSecurity?.NSPinnedDomains ?? {};
assert(JSON.stringify(Object.keys(iosPinned).sort()) === JSON.stringify(androidHosts), 'iOS NSPinnedDomains must pin exactly the hosts Android pins');
for (const [host, rule] of Object.entries(iosPinned)) {
  const iosPins = (rule?.NSPinnedCAIdentities ?? []).map((entry) => String(entry?.['SPKI-SHA256-BASE64'] ?? '').trim()).sort();
  assert(JSON.stringify(iosPins) === JSON.stringify(androidPins), `iOS pins for ${host} must equal the Android pin set`);
  assert(rule?.NSIncludesSubdomains === false, `iOS pinning for ${host} must not extend to subdomains (Android does not)`);
  assert(!('NSPinnedLeafIdentities' in (rule ?? {})), `iOS must not pin the 90-day leaf certificate for ${host}`);
}
// The app's own web addresses: .net since 11 Nov 2026, .ie still in links already sent
// (E-145 webuk-mobile-03). Both serve the same assetlinks.json checked below.
const TRUSTED_APP_HOSTS = ['app.project-nexus.ie', 'app.project-nexus.net'];
assert(app.android?.intentFilters?.every((filter) => filter.data?.every((entry) => entry.scheme === 'nexus' || (entry.scheme === 'https' && TRUSTED_APP_HOSTS.includes(entry.host)))), 'Android app links must allow only the trusted hosts or nexus scheme');
const claimedAndroidHosts = (app.android?.intentFilters ?? []).flatMap((filter) => filter.data ?? []).filter((entry) => entry.scheme === 'https').map((entry) => entry.host);
assert(TRUSTED_APP_HOSTS.every((host) => claimedAndroidHosts.includes(host)), 'Android app links must claim both of the app\'s web addresses');

/**
 * The other half of `autoVerify`.
 *
 * 🔴 Declaring `autoVerify: true` for app.project-nexus.ie only asks Android to check; what
 * it checks is `https://app.project-nexus.ie/.well-known/assetlinks.json`, served by the
 * React frontend. Found on 2026-09-06 naming the WRONG package (`com.nexus.timebank`, which
 * is not this app) with a literal `REPLACE_WITH_...` fingerprint — so verification could
 * only ever fail, and every https deep link opened the browser or a chooser instead of the
 * app. The app.json half looked correct the whole time, which is why nothing caught it.
 *
 * 🔴 The fingerprint below is the LOCAL upload key. If Play App Signing is enabled — it is
 * mandatory for apps published since 2021 — Google re-signs the app with its own
 * certificate, and THAT SHA-256 (Play Console -> Test and release -> App integrity -> App
 * signing key certificate) must be listed here too, or links stay unverified for every
 * member who installed from Play. Listing several fingerprints is supported and expected.
 * Adding it needs the owner's Play Console; until then this file is correct for locally
 * installed builds only.
 */
const assetLinksUrl = new URL('../../react-frontend/public/.well-known/assetlinks.json', import.meta.url);
if (!fs.existsSync(assetLinksUrl)) {
  assert(false, 'assetlinks.json must exist for Android App Links autoVerify to succeed');
} else {
  const raw = fs.readFileSync(assetLinksUrl, 'utf8');
  assert(!/REPLACE_WITH/i.test(raw), 'assetlinks.json still contains a placeholder fingerprint');
  let assetLinks = null;
  try {
    assetLinks = JSON.parse(raw);
  } catch {
    assert(false, 'assetlinks.json must be valid JSON');
  }
  if (Array.isArray(assetLinks)) {
    const target = assetLinks.find((entry) => entry?.target?.namespace === 'android_app');
    assert(Boolean(target), 'assetlinks.json must declare an android_app target');
    assert(
      target?.target?.package_name === app.android?.package,
      `assetlinks.json package must be ${app.android?.package}, the package Android verifies`,
    );
    const fingerprints = target?.target?.sha256_cert_fingerprints ?? [];
    assert(
      fingerprints.length > 0
        && fingerprints.every((value) => /^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/.test(value)),
      'assetlinks.json fingerprints must be upper-case colon-separated SHA-256 values',
    );
  }
}

if (failures.length) {
  failures.forEach((failure) => console.error(`release gate: ${failure}`));
  process.exit(1);
}
console.log('mobile release configuration verified');
