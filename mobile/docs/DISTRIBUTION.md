# Timebank Global mobile distribution

Last reviewed: 2026-10-17

This file records the release identity and distribution decisions for the native mobile app.

## App identity

| Item | Value |
|------|-------|
| Store listing title | Timebank Global |
| Installed app name | Timebank Global |
| Publisher / developer | Jasper Ford - Project NEXUS |
| Android package ID | ie.project.nexus |
| iOS bundle ID | ie.project.nexus |
| Download site | https://mobile.project-nexus.ie |

The package and bundle IDs are permanent release identifiers. Do not change them after public distribution unless intentionally shipping a separate app.

## Domain roles

| Domain | Purpose |
|--------|---------|
| https://mobile.project-nexus.ie | Public mobile download landing page only |
| https://app.project-nexus.ie | Web app and app/deep-link target |
| https://api.project-nexus.ie | Production API |

The mobile download domain is not an app-link domain and does not need API interaction.

## Android packaging

Use both Android package formats:

| Channel | Format | EAS profile |
|---------|--------|-------------|
| Website download | Signed APK | `website` |
| Google Play | Android App Bundle (AAB) | `production` |

Commands:

```bash
cd mobile
npm run build:android:website
npm run build:android:play
```

The profile name describes the distribution channel, not the target device. The `website` profile is still an Android build; it produces a signed APK because website/direct Android installs need APK files. The `production` profile produces an AAB because Google Play expects Android App Bundles.

## Apple packaging

The same Expo/React Native source is used for Android and iOS, but Apple receives a
separately compiled and signed iOS binary. The Windows workstation can prepare and
test shared source, inspect generated native configuration, and request an EAS cloud
build; it cannot run Xcode or an iOS Simulator.

| Channel | Purpose | EAS profile |
|---------|---------|-------------|
| Registered-device preview | Physical-device testing before TestFlight | `preview` |
| App Store / TestFlight | Signed archive uploaded to App Store Connect | `production` |

Commands:

```bash
cd mobile
npm run verify:ios-release
npm run build:ios:preview
npm run build:ios:production
npm run submit:ios:testflight
```

`verify:ios-release` must pass before requesting a production build. Uploading to
TestFlight and submitting for App Review are distinct actions; neither authorizes a
public App Store release. See [APPLE_SUBMISSION.md](APPLE_SUBMISSION.md).

## EAS project and credentials

| Item | Value |
|------|-------|
| Expo/EAS account | `timebank-global` |
| EAS project | `@timebank-global/nexus-mobile` |
| EAS project ID | `90f411f3-b6b4-4251-85ad-00937bb0513d` |
| Android application identifier | `ie.project.nexus` |
| EAS build credential | `b8UXpzut1O` |
| Keystore type | EAS-managed JKS |
| Keystore SHA1 | `29:86:3A:4E:69:B4:8E:D2:2B:41:E1:F0:69:F8:22:88:D3:16:48:13` |
| Keystore SHA256 | `F5:0D:87:55:56:B8:01:76:3D:89:B2:54:47:E7:CD:96:58:06:FE:43:96:1C:0B:46:12:2D:42:4E:0B:40:D9:7B` |

The table records the current production upload key, re-verified from the ignored local JKS
and `credentials.json` on 2026-08-27. The previous `02:F5:0F:55...` certificate is not the
current production upload credential. The EAS-managed keystore is shared by Android builds
for `ie.project.nexus`; it is not specific to the `website` profile. Both the direct-download
APK and the Google Play AAB use the same Android application identifier and signing identity.

Configured EAS credentials:

- Android keystore: configured and EAS-managed.
- Push Notifications (FCM V1): Google Service Account Key assigned to `ie.project.nexus`.
- Push Notifications (FCM Legacy): intentionally empty.
- Play Store submissions Google Service Account: not configured yet. Configure this later when submitting directly from EAS to Google Play.
- Apple distribution certificate and provisioning profile: EAS-managed, created 2026-10-16 (team `UUQ2A2KD52`, expire 2026-10-16 +1y). An App Store Connect API key ("EAS build and submit", Admin) is held outside git in `.secrets.local/apple/`; `eas.json` names it under `submit.production.ios`, so builds and TestFlight uploads need no Apple password. The APNs key `T6LWGFU5D6` is in `.secrets.local/apple/` and was uploaded to EAS through expo.dev on 2026-10-16 (the CLI's team-ID prompt could not be driven from an agent terminal; the website form could). Delivery to a real iPhone is not yet proven.

EAS environment variables:

| Environment | Variable | Purpose |
|-------------|----------|---------|
| `preview` | `GOOGLE_SERVICES_JSON` secret file | Supplies Firebase config for `website` APK builds |
| `production` | `GOOGLE_SERVICES_JSON` secret file | Supplies Firebase config for Play Store AAB builds |

Credential setup commands used:

```bash
cd mobile
npx eas-cli@latest credentials -p android
npx eas-cli@latest env:create --environment production --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json
npx eas-cli@latest env:create --environment preview --name GOOGLE_SERVICES_JSON --type file --value ./google-services.json
```

## Android push notification prerequisites

Before release builds:

1. Create or update the Firebase Android app for package `ie.project.nexus`.
2. Download the matching `google-services.json`.
3. Place it at `mobile/google-services.json` for local/EAS builds.
4. Configure EAS Android FCM credentials.
5. Confirm the EAS project ID is available through `EAS_PROJECT_ID` or `EXPO_PUBLIC_EAS_PROJECT_ID`.
6. Build a new native binary; push, camera, and location changes cannot be delivered by OTA alone.

For iOS, the APNs key is on EAS (expo.dev → project → Credentials → ie.project.nexus →
Push key). Delivery still has to be proved on a real iPhone. Firebase's `GoogleService-Info.plist` is not an
iOS prerequisite for this Expo notification path.

## Where a built APK can be put on the live server

🔴 **The real download folder is `uploads/downloads/`**, served at
`https://api.project-nexus.ie/uploads/downloads/<name>.apk`. Builds have been distributed
from there since at least June 2026 (`timebank-global-2026-06-12-v8.apk`), and that is
where the owner's phone downloads from.

🔴 **How this folder was missed, because the mistake is repeatable.** A first pass reported
"there is no downloads folder" after checking `/downloads/` and `httpdocs/downloads`, then
listing the uploads volume with `ls | head -8`. The volume's entries are tenant-id
directories, so the listing began `1, 11, 2, 4, 5, 6, 7, 8` — and `downloads` sorted just
past the cutoff. **A truncated listing was read as absence.** Never conclude "not there"
from a `head`-limited listing; grep for the name instead.

**Where a file CAN live durably.** The container's web root is baked into the image, so
anything written into `httpdocs/` is lost on the next deploy. `httpdocs/uploads` is
different: it is the `nexus-php-uploads` Docker volume, mounted by BOTH colours, so it
survives deploys and colour switches — and it is already served as static files.

```bash
# from the repo root, with .secrets.local/deploy.env loaded as in the deploy docs
scp -i "$PROD_SSH_KEY" mobile/releases/android/sideload/<filed-name>.apk     "$PROD_SSH_HOST:/tmp/nexus-<version>-<random>.apk"
ssh -i "$PROD_SSH_KEY" -o RequestTTY=force "$PROD_SSH_HOST"   "sudo mkdir -p /var/lib/docker/volumes/nexus-php-uploads/_data/builds &&    sudo mv /tmp/nexus-<version>-<random>.apk /var/lib/docker/volumes/nexus-php-uploads/_data/builds/ &&    sudo chown www-data:www-data /var/lib/docker/volumes/nexus-php-uploads/_data/builds/nexus-<version>-<random>.apk"
```

Served at `https://api.project-nexus.ie/uploads/builds/<name>.apk`, with content type
`application/vnd.android.package-archive`, so a phone offers to install it. Always verify
the served bytes against the local file (`sha256sum`) before installing — a truncated
upload installs as a corrupt app.

🔴 **Use a RANDOM filename, not a guessable one, while builds are debug-signed.** The debug
keystore's private key ships with Android Studio and is public, so anyone can sign a
different APK with the same key and a phone will accept it as an update over this one. An
unguessable path is what keeps a convenience link from being an attack surface. A guessable
public download waits on a real upload keystore — see the signing note below.

## Building an APK on this machine, without paying for a cloud build

```bash
cd mobile
npm run build:apk                                   # points at the live API
API_URL=http://192.168.1.36:8090 npm run build:apk  # or at this machine over the LAN
npm run build:apk -- --clean                        # wipe caches first
```

→ filed as `releases/android/sideload/timebank-global-<version>-<live|local>-<time>.apk`,
with its SHA-256 and commit in `releases/android/INDEX.tsv`. Every Android build — Play
bundles and sideload APKs — is filed in that one folder; see "Where every build lives" in
[`PLAY_RELEASE_PROCEDURE.md`](PLAY_RELEASE_PROCEDURE.md).

EAS cloud builds are billed per build, and for "put it on my phone and try it" there is
nothing a paid build does that Gradle here does not. Measured 2026-08-20: **1 m 36 s** for
an incremental release build, producing a **50 MB** APK with the 9.6 MB JavaScript bundle
embedded — so it runs standalone, with no Metro and no laptop attached. Verified by
installing it on the emulator with the dev server killed and every `adb reverse` rule
removed: it reached the production API and returned a real "Invalid credentials".

The paid service still earns its keep for **store submissions**, for builds from a clean
machine, and for anything needing a managed signing identity.

### 🔴 Signing — read before sharing an APK with anyone

The Expo/React Native template signs `release` with the **debug keystore**
(`android/app/build.gradle`: `release { signingConfig signingConfigs.debug }`). That is why
this needs no setup, and it is fine for sideloading onto your own phone.

It is not fine for anything else:

- Google Play will not accept a debug-signed upload.
- A device refuses to install a differently-signed build **over** it. Anyone given this APK
  must uninstall before moving to a properly signed one.
- 🔴 Generating a real upload keystore is a **one-way decision**: the signing identity can
  never change afterwards, and losing the file means never being able to update the app
  again. It needs a deliberate backup plan, so it is not done automatically here.

### Two traps this route has already hit

1. **The emulator's address in a real build.** `.env.local` normally holds
   `http://10.0.2.2:8090` — the emulator's name for this machine, meaningless on a phone.
   On 2026-06-12 that value was baked into a real build and every request timed out.
   `lib/constants.ts` now refuses a loopback URL when `__DEV__` is false, and the build
   script writes `.env.production.local`, which Expo loads ABOVE `.env.local`. Verified in
   the artefact: `api.project-nexus.ie` present, `10.0.2.2` absent.
2. **Stale certificate pins.** `android/` is gitignored and regenerated by prebuild, so the
   pins live in the source file and are copied in by the config plugin. The build script
   copies them itself, because a native project generated before a pin change would ship the
   old ones. Verified in the artefact: both current pins present, the retired leaf absent.

## The three ways a member is told about an update

| What happened | What the member sees | Where |
| --- | --- | --- |
| An over-the-air fix has downloaded | "Update ready" toast with **Restart now**; skippable | `components/ui/UpdateReadyHost.tsx` |
| A newer store build is live | "New version available" toast with **Update**, opening the store; skippable, at most once a week per version | `components/ui/StoreUpdateHost.tsx`, fed by `GET /api/app/store-version` |
| The server refuses this build (below `expo.minimum_version`) | A blocking screen with no way past it | `components/UpdateRequiredScreen.tsx` |

The middle one only works if `MOBILE_EXPO_LATEST_ANDROID` / `MOBILE_EXPO_LATEST_IOS`
are raised on the server after each store release goes live — see the Play and iOS
release procedures. The prompt itself is plain JavaScript, so it reaches installed
copies by over-the-air update as well as by the next store build.

## Sending an update, and taking one back

🔴 **Over-the-air updates are ON again, unsigned (owner decision, 2026-10-17, permanent).**
They were switched off on 2026-09-25 (security finding F-201: updates are not code-signed,
and EAS update signing needs the Production plan). The owner reversed that and accepted
the risk. `app.json` has `updates.enabled: true` and `checkAutomatically: "ON_LOAD"`, and
`npm run verify:release` now requires that. The control is the Expo account itself:
two-factor sign-in, the owner as the only publisher, and no long-lived access tokens.

🔴 **Builds made while updates were off can never take one** — they have
`EXUpdatesEnabled false` baked in: Android 1.9.0 (code 22) back to code 13, and iOS 1.10.0
build 8. Updates reach members only from the next store build on each platform.
`publish-update.mjs` compares the native surface with `live-store-build.json`, which
records Android only; add an `ios` record when the first update-capable iPhone build goes
live, and check BOTH before publishing. The Free plan allows 1,000 monthly users who
download an update (Android and iPhone together); Starter ($19/month) allows 3,000.

🔴 **No over-the-air update had ever been published before 2026-09-10, and the build on
Play could not have received one.** Opening the version code 8 bundle showed two faults:
it carried **no update channel** — EAS writes the channel into a cloud build, but the Play
bundle is built locally by `scripts/build-aab-play.sh`, and nothing in `app.json` set one
— and its **runtime version read 1.2.0** inside an app labelled 1.4.0, because that script
only regenerated the native project when `android/` was missing. Either fault alone means
the update service serves the build nothing. Both are closed: `app.json` now carries
`updates.requestHeaders["expo-channel-name"] = "production"` (the channel the store
profile is pinned to — `native-config.test.js` pins the two together), the build script
runs `expo prebuild` on every build, and it opens the finished bundle and refuses it if
the channel or the runtime version is missing or stale. **Version code 9 is the first
build that can take an update.** Everything below applies from that build on.

✅ **Confirmed working on a real phone, 2026-09-10.** The first update ever published
(channel `production`, runtime 1.4.0, update group `05e7ad87-52be-42b0-8f32-661d1d981575`,
built from commit `773562745`) went out at about 11:35. Version code 9 was released to
Production at 12:24. The owner installed it from Play, opened it, and the app's own
"Update ready" prompt (`components/ui/UpdateReadyHost.tsx`) appeared — which it only does
after the app has downloaded a new update from the channel. That prompt is the evidence:
build 9 asked the channel, got the update, and offered to apply it. The update carried the
same code as build 9, so nothing visible changed; it was published to prove the path.

```bash
cd mobile
npm run update:staging                                          # internal testers
NEXUS_APPROVE_WEBSITE_OTA=yes    npm run update:website          # public download build
NEXUS_APPROVE_PRODUCTION_OTA=yes npm run update:production       # store build
```

Publishing requires a **clean worktree**, and the two public channels also require **main**
— it ships the code in your tree, so an unreviewed change must not be able to leave.

```bash
npm run rollback:staging
NEXUS_APPROVE_WEBSITE_ROLLBACK=yes    npm run rollback:website
NEXUS_APPROVE_PRODUCTION_ROLLBACK=yes npm run rollback:production
```

🔴 **Rollback deliberately does NOT require a clean worktree or main.** It ships nothing
from your machine — it re-points a channel at an update EAS already has — and whoever runs
it is by definition mid-emergency, quite possibly with a half-written fix in the tree. It
does still require the per-channel approval variable, because a rollback is itself a
publish: it changes what every member's app runs, and that is the guard that stops one
meant for staging landing on production while someone is under pressure.

**A rollback is not instant.** It does not delete the bad update; members receive the
previous one on their next check, applied on the next cold start — or immediately, if they
accept the "Update ready" prompt (`components/ui/UpdateReadyHost.tsx`).

`npm run verify:release` asserts that every channel a build can be pinned to has **both** a
publish path and a rollback path, and that the two scripts have not drifted apart. A channel
you can break and cannot unbreak is worse than one you cannot publish to at all, because the
damage is already live.

## What an over-the-air update cannot do

`updates.checkAutomatically` is `ON_LOAD` with `fallbackToCacheTimeout: 0`, so the app
fetches a published update in the background as it opens. Since 18 December 2026 (owner
decision) it also applies updates **when the member comes back to the app**
(`components/ui/ResumeUpdateHost.tsx`, rules in `lib/updates/resumeUpdatePolicy.ts`):

- after **10 minutes or more** away, a downloaded update is applied by restarting the app as
  they return, unless something is in the way (`lib/updates/updateHolds.ts`): any screen
  using `useUnsavedChangesGuard` that is dirty or saving, any request that sends data still
  in flight, or a text field that had the keyboard when they left;
- while the app is open, and on any return, it asks for a new update once the last check
  is 15 minutes or more old and downloads it quietly; the "Update ready — Restart now"
  prompt then appears without the member leaving the app (owner, 18 Dec 2026). It never
  restarts by itself while the app is in use.

Otherwise an update still waits for the next cold start or the "Update ready" prompt, so do
not assume a published fix is in use the moment it is published. This behaviour is itself
plain JavaScript, so it reaches update-capable builds by over-the-air update; it only takes
effect from the first restart after that update arrives.

Anything native — permissions, push, camera, location, the certificate pins in
`android-network-security-config.xml` — needs a new binary. An OTA update cannot replace
packaged native configuration.

🔴 **The runtime version does not prove compatibility, and the update service will not
check for you.** The policy is `appVersion`, so two builds share a runtime version whenever
`expo.version` is the same — regardless of what is inside them. On 2026-09-12 the store
build (version code 9, from `773562745`) was on Expo SDK 54 / React Native 0.81 with
`expo-av`, while `main` had moved to SDK 55 / React Native 0.83 with `expo-audio` and
`expo-video` — at the same `expo.version` 1.4.0. An OTA of `main`, which was the planned fix
for administrators locked out by mandatory two-factor, would have been served to build 9
and every member's app would have failed on its next cold start; expo-updates' error
recovery is documented by Expo as "not a full safety net". It was caught by diffing
`package.json` against the live build's commit, not by any tool.

Two things now stand in the way of a repeat. `live-store-build.json` records the commit,
version code and runtime version of the build members actually have; update it by hand the
moment a new build is released on Play. `scripts/publish-update.mjs` compares the native
surface (every dependency name, the version of every Expo/React Native/native package,
`app.json` plugins, permissions, `newArchEnabled`, update URL and channel — see
`scripts/native-surface-lib.cjs`) between that commit and the tree, and **refuses** a
`production` or `website` publish on any difference. There is no override: the remedy is a
new store build with a new `expo.version`, which is also what moves the runtime version so
the old binary stops listening. Bump `expo.version` whenever the native surface changes,
even when nothing user-visible did.

## Sentry source maps

The EAS build profiles currently set `SENTRY_DISABLE_AUTO_UPLOAD=true` so Sentry source-map upload cannot block APK/AAB packaging while Sentry organization/project/token values are not configured. Runtime Sentry reporting can still be configured separately. Re-enable source-map upload only after setting `SENTRY_ORG`, `SENTRY_PROJECT`, and `SENTRY_AUTH_TOKEN` in EAS.

## Website download page contents

The page at `https://mobile.project-nexus.ie` should include:

- Android APK download link.
- Version number and release date.
- File size and SHA-256 checksum.
- Short install instructions for Android "install unknown apps".
- Link to the Google Play listing when available.
- Privacy policy, support contact, and source/license links.
- A clear note that direct website download is Android-only.

## Google Play declarations that are already decided

The Play Console asks questions whose answers must match what the app tells its users.
These two are settled, so nobody has to guess at submission time:

- **Target audience: adults only, 18 and over.** Sign-up requires confirming you are 18 or
  older, and since 2026-08-25 the app's own sign-up form says so in all seven of its
  languages, matching the web and accessible frontends. Google Play's **Families policy
  therefore does not apply**, and the app must not be declared as targeting children.
  `node ../scripts/check-age-declaration.mjs` runs in the mobile CI job and fails if any
  sign-up form stops stating a minimum age — the declaration and the product cannot drift
  apart silently. Background and the open gaps (social sign-up makes no age statement; two
  tenants' terms documents contain no age clause) are in
  [../../docs/PRODUCT-AUDIENCE.md](../../docs/PRODUCT-AUDIENCE.md).
- **In-app account deletion exists (built 2026-08-25), so the hardest of these
  requirements is met.** Play requires that an app which lets people create an account
  lets them request deletion *inside the app*, not only on a website, and until this date
  the app had no such path at all — a certain rejection. It is at Settings → Account →
  Delete account (`app/(modals)/settings-delete-account.tsx`), calls the same
  `DELETE /v2/users/me` the web app calls, and performs a full GDPR Article 17 erasure
  rather than a deactivation. The Data Safety form's deletion question can be answered
  "users can request that their data be deleted" without qualification.
- **There is no under-18 journey (owner decision, 2026-09-25).** The whole platform is
  adults-only: guardian consent is switched off, the app contains no guardian-consent
  screens, and an account recorded as under 18 is refused sign-in. Never describe the app or
  the platform as a service for under-18s. See
  [STORE_AUDIENCE_POLICY.md](STORE_AUDIENCE_POLICY.md).
