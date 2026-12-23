# Continuous Integration & Quality Gates

Last reviewed: 2026-12-17

> **Diátaxis:** explanation. What runs on every push and pull request, which checks are blocking, and how to run the same checks locally before you push.

Project NEXUS uses GitHub Actions. The pipeline is designed so that **`main` stays green** — a failing check on `main` is inherited by every later PR, so gates are kept meaningful and are fixed or reverted immediately.

## The main pipeline — `.github/workflows/ci.yml`

| Job | Blocking steps | What it proves |
|-----|----------------|----------------|
| **PHP Tests / PHP Static Analysis / PHP Checks** | Sharded PHPUnit suites; schema-driven test-skip budget; PHPStan/Larastan with the checked-in baseline; Laravel boot/cache checks; PHP syntax checks | Backend behaviour, static analysis, and bootability. `PHP Checks` is the stable aggregate status. |
| **React Build & Tests** | TypeScript; ESLint (`--max-warnings 0`); component accessibility tests; UI-contract tests; dead-mock and mock-contract checks; quarantine-budget ceiling; focused Vitest smoke set (run serially); production build | Frontend type safety, lint, accessibility contracts, UI contracts, and buildability. The focused smoke set has been blocking since the serial single-worker run fixed the worker-pool hang; its coverage step was removed on 2026-09-06. The whole suite is gated by the job below. |
| **React Full Suite (shard N/8)** | The entire Vitest suite, split across eight shards by `scripts/run-vitest-shard.mjs` | Frontend behaviour across the whole suite: **1,640 test files, 0 quarantined** (measured 21 Dec 2026). **Blocking since 2026-07-28** and present in the release gate's `needs:` list. The quarantine list, `react-frontend/src/test/failing-suites.baseline.json`, has been empty since 2026-08-28; see [TESTING.md](TESTING.md). |
| **API Contract Validation** | Focused Zod response-shape tests | Representative Laravel responses still match the TypeScript contract consumed by React. |
| **Docker Build Verify / Dockerfile Drift Detection** | Development and production PHP images; React image; the blue/green PHP and React images production actually deploys (`Dockerfile.bluegreen`, `react-frontend/Dockerfile.bluegreen`), including that the Redis extension loads; PHP configuration parity | Deployment images build and paired Dockerfiles have not silently diverged. Image builds run after merge or by manual dispatch rather than on every pull request. |
| **Migration Safety Gate** | Schema changes require Laravel migrations; new legacy SQL migrations are rejected; the deploy scripts' own tests | Schema evolution remains deployable and uses the supported migration system, and the deploy scripts behave as documented. |
| **Translation Drift Detection** | Changed-locale parity and i18n quality gates | Locale files stay structurally aligned and new translated output passes the repository checks. |
| **Documentation, Version, and Changelog Hygiene** | `check:docs`, `check:version`, base-aware `check:changelog`, `npm --prefix web-uk run check:changelog:released`, `check:lockfiles` | Public docs are indexed and safe, version metadata agrees, release-relevant changes include a release note, the accessible frontend's committed `/changelog` pages cover every released version, and every registry package in the five npm lock files carries its download address and checksum (see [SECURITY-SCANNING.md](SECURITY-SCANNING.md#lock-file-checksums)). |
| **SPDX License Compliance / Regression Pattern Detection** | SPDX header check; repository-specific security and regression scans | New source remains AGPL-attributed and known failure patterns do not return. |
| **E2E Smoke Tests / Accessibility Audit** | Authenticated browser smoke matrix; Events enterprise journey; real-browser accessibility; PWA offline; editor isolation; axe scan | Cross-surface runtime journeys and accessibility contracts work in built applications. |
| **Android Native Release Gate** | Release/OTA verifier; typecheck/tests; Expo prebuild; generated network-security policy inspection | Android release channels, certificate pins, deep links, and native release configuration are safe to publish. |
| **Release Gate** | Aggregates every authoritative job above | A failure or cancellation in any required release gate keeps the overall pipeline red; legitimate path-filter skips are allowed. |

🔴 The accessible frontend (`web-uk`) is **not** tested in this workflow. Its ci.yml job, `Accessible Frontend Release Gate`, was deleted with the Blade frontend on 2026-08-14; `web-uk` is covered by `platform-contracts.yml`, below.

Steps labelled **BLOCKING** fail their job. Steps labelled **WARNING**, and steps with `continue-on-error: true`, report evidence without blocking. TypeScript, ESLint, accessibility/UI contracts, the focused Vitest smoke set, the production React build, and the eight-shard full Vitest suite are all blocking.

> Two structural traps this pipeline has been bitten by, recorded so they are not
> reintroduced. A job-level `continue-on-error: true` silently swallows **every**
> step inside that job, including ones labelled BLOCKING. And `Release Gate`
> aggregates `needs.*.result`, so a job that is not in its `needs:` list cannot
> fail the pipeline no matter what it concludes — adding a gate without adding it
> there produces something that reads as enforced and enforces nothing.

### Where CI's Docker images come from

CI downloads its Docker Hub images (the database, Redis, PHP, Node and the React image's web server, among others) anonymously. Anonymous downloads share one allowance with everyone else on GitHub's runners. On 16 December 2026 Docker Hub refused GitHub's runners for an evening, and every check that needed an image failed on a commit that changed nothing Docker-related.

CI now goes through Google's public Docker Hub mirror, `mirror.gcr.io`, in two ways:

- **Job `services:`** (the throwaway database and Redis) name `mirror.gcr.io/library/…` directly, because they start before any step can run.
- **Every other Docker download** (`docker pull`, `docker run`, `docker build`, `docker compose`, and scripts that call them) goes through the local action `.github/actions/docker-hub-mirror`, which jobs that use Docker run right after checkout. It adds the mirror to the runner's Docker daemon and reloads it live, so running service containers are not disturbed. If the mirror lacks an image or is unreachable, Docker falls back to Docker Hub, so the step only ever adds a source. If the step itself fails, it logs a warning and the job carries on as before.

Not covered: Docker container actions built during job set-up, such as `Dependency-Check_Action` in `security-scan.yml`, which still fetch their base image from Docker Hub. Production builds are unchanged and still pull from Docker Hub on the server.

## The accessible frontend — `.github/workflows/platform-contracts.yml`

`web-uk` serves every accessible address, and its checks live here, not in `ci.yml`. They run on every push that touches `web-uk/**`, on manual dispatch, and on a weekly schedule (Mondays 04:10 UTC). The pre-deploy verifier (`scripts/predeploy-ci-verify.mjs`) requires all three and ignores every other job in this workflow: `Detect changed siblings`, `Static contract inventory` and `React backend guardrails` still run but are not deploy preconditions, and the four ASP.NET jobs belong to the paused edition and are switched off (`if: false`).

| Job | Blocking steps | What it proves |
|-----|----------------|----------------|
| **Web UK checks** | CSS build; `brand:check` (no GOV.UK crown, logotype or GDS Transport); lint; the full Jest suite (`--runInBand`); route matrix and API ledger current; generated artefacts current; isolated accessibility checks; documentation score markers | The accessible frontend builds, keeps its branding constraints, passes its tests, and its committed artefacts match the code. |
| **Web UK image builds** | The `web-uk` production image | The production `web-uk` image builds. |
| **Web UK authenticated accessibility** | Laravel with synthetic accounts only; authenticated, Irish and Arabic (right-to-left) accessibility gates; recorded GET API contracts checked against the live local API | Signed-in pages are accessible in three languages, and the API still answers the way `web-uk` expects. |

## Other workflows

| Workflow | Purpose |
|----------|---------|
| `pr-checks.yml` | PR description gates (Root-Cause/Prevention, Translation Status, Contributor Terms). |
| `contributor-terms.yml` | Enforces the contributor-terms acceptance section on PRs. |
| `dependency-review.yml` | Flags risky dependency changes on PRs. |
| `docs-lint.yml` | Markdown structure, OpenAPI lint, documentation hygiene, and strict MkDocs build. |
| `docs-site.yml` | Publishes the MkDocs/Redoc documentation site when maintained documentation changes. |
| `security-scan.yml` | Security scanners (see [SECURITY-SCANNING.md](SECURITY-SCANNING.md)). |
| `e2e-tests.yml` | Playwright end-to-end smoke tests. |
| `lighthouse.yml` | Lighthouse performance/accessibility budget. |
| `deploy-drift-watchdog.yml` | Detects drift between deployed and committed state. |
| `deploy-images.yml` | Builds and publishes the images for one deploy. Started only by `scripts/deploy.sh`; it deploys nothing (see [DEPLOYMENT.md](DEPLOYMENT.md#where-the-images-are-built)). |
| `uptime-check.yml` | Probes the public endpoints in `scripts/uptime-targets.json` and sends a Telegram message when their state changes. Scheduled, so it runs only when GitHub has capacity (see [DEPLOYMENT.md](DEPLOYMENT.md#monitoring-and-backups)). |
| `sentry-nightly.yml` | Daily Sentry triage; sends a Telegram message when the set of production issues needing attention changes. |
| `mobile-device-tests.yml` | Nightly: the Maestro end-to-end flows on an Android emulator against a real local Laravel API. Not a deploy precondition (the phone app ships separately). |
| `mobile-emulator.yml` | Nightly: do the native Android and iOS apps start? |
| `ios-simulator-screenshots.yml` | Manual: draft App Store screenshots from the iOS Simulator. |
| `release.yml` | Builds a GitHub Release from a version tag (see [RELEASES.md](../RELEASES.md)). |

## Pull-request gates

Some PRs are gated by **description checks** that fail instantly unless the PR body contains exact fields (these re-run when the PR body is edited — no push needed):

- **Root Cause Analysis** — `fix`/`bug`/`hotfix` PRs must include `**Root Cause:**` and `**Prevention:**`.
- **Translation Review** — PRs touching non-English locale files must declare `**Translation Status:**` and `**Translation Reviewer:**`.
- **Contributor Terms** — the `## Contributor Terms` section with all checkboxes checked (owner/bot PRs exempt).
- **Translation drift** — `node scripts/check-php-lang-parity.mjs` and `node scripts/check-php-lang-untranslated.mjs` must both pass. Parity checks key sets; the ratchet checks that the values are not still English. See [I18N.md](I18N.md).

Build the PR body from [.github/pull_request_template.md](../.github/pull_request_template.md).

## Run the gates locally (before you push)

```bash
# Backend
vendor/bin/phpunit --testsuite=Laravel,LaravelMigrated
vendor/bin/phpstan analyse --no-progress --memory-limit=512M

# Frontend
cd react-frontend && npm run lint && npm run test:a11y -- --run && npm run test:ui-contracts -- --run && npm run build

# Docs / version / changelog
npm run check:docs && npm run check:version && npm run check:changelog

# Published documentation and API contract (same pinned tools as CI)
npx --yes markdownlint-cli2@0.23.0
node scripts/check-openapi-route-contract.mjs
npx --yes @redocly/cli@2.39.0 lint openapi.json resources/openapi.json resources/openapi.yaml --max-problems 1000
python -m pip install "mkdocs==1.6.1" "mkdocs-material==9.7.6" "pymdown-extensions==11.0.1"
cp openapi.json docs/openapi.json
python -m mkdocs build --clean --strict
rm -f docs/openapi.json

# i18n (after locale changes)
npm run check:i18n
npm --prefix web-uk run locales:audit
npm --prefix web-uk run locales:audit-irish
```

**Nothing above runs automatically on commit or push.** Husky is intentionally disabled at repository root — there is no root `.husky/` directory and no `husky`/`lint-staged` dependency (the only Husky config in the tree belongs to the `mobile/` subproject). Run the commands yourself, or rely on CI.

The one real local hook is `scripts/git-hooks/pre-commit`, installed once per clone with `bash scripts/git-hooks/install-hooks.sh`. It has two gates: a **credential scan** on every commit (private keys, AWS/`sk-` keys, literal-IP SSH strings, database dumps — git+grep only, so it works even where PHP is unavailable), then the **PHP test files staged in the current commit**, so a test failure is always in a file you are committing right now. 🔴 Never `--no-verify` past it. The pre-existing-failure exception in [CONTRIBUTING.md](../CONTRIBUTING.md) covers lint/build failures in files your change does not touch — it does not cover this gate.
