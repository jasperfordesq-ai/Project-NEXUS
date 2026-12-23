# Project NEXUS — Agent Guide

## New-installation scope and implementation assessment — 25 October 2026

The owner clarified that **new installations must work on either backend with both web frontends unchanged**. Laravel remains supported. Existing-community data transfer, a shared live database and simultaneous cross-engine synchronization are not part of this stage. Fresh database, first tenant/admin, configuration, workers, media, install/recovery and all required current client workflows are included. Audit and planning are authorized; implementation remains paused. See the [costed restart scope](aspnet-backend/docs/ROADMAP.md). The audit contains an unstarted work breakdown and verification requirements; it is not authority to implement or deploy. An independent second review the same day confirmed every Codex finding and found further blockers in basic journeys. Among them, a new ASP.NET installation has no way to create its first community or administrator. See the [verification section](aspnet-backend/docs/CURRENT_ASPNET_CONTRACT_STATUS.md#independent-verification--25-october-2026-second-reviewer).


## Audit reconciliation — 25 October 2026 (two passes)

The owner authorized a code-led ASP.NET/Laravel comparison against both unchanged web frontends and documentation updates on 25 October. This is a narrow exception to the September pause, not a resumption. ASP.NET is not currently interchangeable; earlier completeness or active-delivery statements are superseded by the current audit.

Current readiness: [code-led contract audit](aspnet-backend/docs/CURRENT_ASPNET_CONTRACT_STATUS.md). Development remains paused; this audit/doc update does not authorize implementation, CI reactivation, container restart or deployment.


Universal guide for all AI coding agents (Claude Code, Codex, GitHub Copilot, Cursor, etc.).
This is the single source of truth for project conventions, rules, and workflows.

---

## Quick Reference

| Item | Value |
|------|-------|
| **Project** | Project NEXUS - Timebanking Platform |
| **License** | AGPL-3.0-or-later (open source) |
| **GitHub Repo** | <https://github.com/jasperfordesq-ai/Project-NEXUS> |
| **Frontend Stack** | React 19 + TypeScript + HeroUI v3 + Tailwind CSS 4 |
| **PHP Version** | 8.2+ (API backend only) |
| **Database** | MariaDB 10.11 (MySQL compatible) |
| **Cache** | Redis 7+ |
| **Production Server** | Azure VM — see `.secrets.local/deploy.env` (`PROD_SSH_HOST`) |
| **React Frontend URL** | <https://app.project-nexus.ie> |
| **Accessible Frontend URL** | <https://accessible.project-nexus.ie> |
| **PHP API URL** | <https://api.project-nexus.ie> |
| **Sales Site URL** | <https://project-nexus.ie> |
| **Test Tenant** | `hour-timebank` (tenant 2) |

---

## Owner preference — branches and worktrees

- Work on `main` in the shared checkout at `C:\platforms\htdocs\staging` whenever practical. Do not create a branch or worktree just because it is a familiar default workflow.
- Use a separate branch or worktree when there is a concrete need, such as protecting another task's uncommitted changes, isolating risky work, or meeting a required PR review gate. Before working there, tell the owner in plain language **why**, the **branch name**, the **full worktree path**, and where the result is intended to go.
- If the Codex task still appears to be on `main` while commands run in a different worktree, say so explicitly. Label progress updates with **branch, worktree, and destination** so the owner can see where changes actually live.
- When the separate work is ready, state clearly whether it has been merged into `main`, remains only in a PR, or has been deployed. A green PR is not a merge or a deployment. Preserve unrelated work and the existing rules requiring owner authorisation for pushes, merges, and server changes.

---

## Project Overview

Project NEXUS is an enterprise **multi-tenant community platform** with timebanking, enabling communities to exchange services using time credits.

**Core Modules:** Feed, Listings, Messages, Events, Groups, Members, Connections, Wallet, Volunteering, Organizations, Blog, Resources, Goals, Matches, Reviews, Search, Leaderboard, Achievements, Help, AI Chat.

**Platform Features:** Multi-tenant architecture, gamification (badges, XP, challenges), federation, real-time WebSockets (Pusher), push notifications, light/dark theme and PWA. The sole native mobile app is the Expo / React Native client in `mobile/`, for both Android and iOS. The former web-wrapper mobile project is abandoned and its integration has been removed. Do not restore it or treat it as a supported client.

**Federation is two things.** Internal cross-tenant federation (communities on one installation) is live and ungated by design. External partner federation (other installations, other platforms) is built and tested but **switched off by default** and has been off in production since 2026-07-27, with no partner connected — see the kill-switch rules below and `docs/FEDERATION_API_MANUAL.md`.

**Infrastructure:** The web server is **Apache** (not nginx) running on Plesk/Azure. Do not assume nginx for any server configuration tasks.

---

## Directory Structure

```text
project-nexus/
├── react-frontend/               # React 19 + HeroUI v3 + Tailwind CSS 4 SPA (PRIMARY UI)
│   ├── src/                      # components/, contexts/, pages/, lib/, hooks/, styles/, types/
│   ├── CLAUDE.md                 # React frontend conventions
│   └── package.json
├── app/                          # PHP source — Laravel 12 (PSR-4: App\)
│   ├── Http/Controllers/Api/     # V2 API controllers (for React)
│   ├── Http/Middleware/          # Tenant, auth, CORS middleware
│   ├── Services/                 # Business logic (220+ services)
│   ├── Models/                   # Eloquent models
│   ├── Listeners/                # Event listeners
│   └── Core/                     # Legacy helpers (TenantContext, ImageUploader)
├── views/                        # PHP admin templates only (DEAD — see rules below)
├── httpdocs/                     # Web root (index.php, routes.php, health.php)
├── tests/                        # PHPUnit tests
├── migrations/                   # SQL migration files
├── scripts/                      # Build, deploy, maintenance
├── docs/                         # Documentation
├── compose.yml                   # Docker Compose (primary dev env)
└── Dockerfile                    # PHP app container
```

---

## Documentation Index

| Document | Purpose |
|----------|---------|
| [react-frontend/CLAUDE.md](react-frontend/CLAUDE.md) | React frontend stack conventions, contexts, hooks, pages |
| [docs/README.md](docs/README.md) | Public documentation index and publication standards |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Maintained platform architecture map and major runtime boundaries |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Deployment guide (public-safe; secrets stay in local env files) |
| [docs/SECURITY-ASSURANCE.md](docs/SECURITY-ASSURANCE.md) | How security assessment works, the finding register and its rules, evidence handling, and what a public-sector customer can ask for. 🔴 Read before any security work — the private master record is `.local-docs-archive/security-log/REGISTER.md` |
| [docs/REACT-DUAL-BACKEND.md](docs/REACT-DUAL-BACKEND.md) | React backend-neutrality guardrails (historical dual-backend doc; ASP.NET edition halted 2026-09-11) |
| [aspnet-backend/docs/decisions/ADR-0005-aspnet-edition-halted.md](aspnet-backend/docs/decisions/ADR-0005-aspnet-edition-halted.md) | 🔴 Why the ASP.NET edition is halted, what was switched off, and what would re-open it |
| [docs/PLATFORM-MONOREPO.md](docs/PLATFORM-MONOREPO.md) | Monorepo boundaries, provenance, deployment isolation, and contract-work commands |
| [docs/govuk-alpha/RESEARCH.md](docs/govuk-alpha/RESEARCH.md) | GOV.UK-based accessible frontend architecture, official repos, licensing, and branding limits |
| [LARAVEL_MIGRATION_PLAN.md](LARAVEL_MIGRATION_PLAN.md) | Historical Laravel migration record and current backend migration guidance |
| `BACKUP.md` (local-only, gitignored) | Full backup system and private backup-remote workflow for machine transfers |

> Note: `docs/` is public documentation. Local prompts, scratch reports, handoffs, and stale generated artifacts belong in `.local-docs-archive/`, which is gitignored. PHP_CONVENTIONS / API_REFERENCE / REGRESSION_PREVENTION / QA_AUDIT_AND_TEST_PLAN / LOCAL_DEV_SETUP have been retired — follow existing code patterns in `app/Services/` and `routes/api.php` instead.

### Documentation Hygiene

`docs/` must stay small, public-safe, and maintained. Do not write routine prompts, plans, handoffs, audit dumps, generated reports, exported PDFs, screenshots, or scratch notes into `docs/`, including `docs/superpowers/plans/`. Put local task output in `.local-docs-archive/` instead.

Every public doc must be Markdown, linked from [docs/README.md](docs/README.md), and pass:

```bash
npm run check:docs
```

### Version and Changelog Hygiene

`VERSION` is the canonical platform semantic version. Keep it in sync with `composer.json`, `react-frontend/package.json`, `config/app.php`, `README.md`, `CHANGELOG.md`, `react-frontend/src/config/releaseStatus.ts`, and current public collateral. Verify with:

```bash
npm run check:version
```

For every release-relevant change (code, config, scripts, CI, public docs, user-visible behaviour, or release/version metadata), update [CHANGELOG.md](CHANGELOG.md) under `[Unreleased]` before finishing. Then refresh the in-app bundled copy:

```bash
npm --prefix react-frontend run copy-changelog
```

If a change genuinely needs no release note, state that explicitly in the final response. Do not silently skip the changelog.

#### 🔴 Versioning is Semantic Versioning, and it is now enforced

Full policy: [docs/VERSIONING.md](docs/VERSIONING.md). The short version:

- **MAJOR** = something a consumer depends on broke. **MINOR** = new functionality, nothing broken. **PATCH** = fixes only.
- 🔴 **These are numbers, not digits. There is no carry at nine.** `1.6.9` is followed by `1.6.10`. The history before `1.7.0` rolled over instead — `1.5.9` → `1.6.0` — which is why the number carried no information.
- 🔴 **Put entries under the right `### ` subsection** (`Added` / `Changed` / `Deprecated` / `Removed` / `Fixed` / `Security`). This is not cosmetic: `npm run check:semver` derives the minimum required bump from those headings, so an `### Added` entry filed under `### Fixed` will let a MINOR release ship as a PATCH.
- 🔴 **A breaking change must be declared** with a literal `**BREAKING:**` marker at the start of its entry. Nothing else can detect one — a `### Removed` entry may be dead internal code or may be a field a client reads.
- 🔴 **Never write entries above the `## [Unreleased]` heading.** Entries placed between the preamble and the `---` separator are outside every section, and a release cut skips them. Nine such entries survived two consecutive releases before being found. `scripts/release.mjs` now refuses to run when any exist.

Cut releases with the tool, never by hand — it touches thirty-six files and creates the tag:

```bash
node scripts/release.mjs --dry-run   # show the plan
node scripts/release.mjs --minor     # cut it (bump type must be explicit)
npm run check:semver                 # BLOCKING gate; also runs in CI and preflight
```

It does not push and does not deploy.

---

## 🔴 Three environments — "staging" is a SERVER, not this checkout

| The owner says | It means | Tell it apart by |
|---|---|---|
| **"staging", "the staging server", "rebuild staging"** | The isolated pen-test target on its own Azure subscription (synthetic data, built 21 September 2026 for the independent test Coventry City Council requires) | Containers `nexus-staging-*`, `APP_ENV=staging`, hosts `*.staging.project-nexus.ie` |
| "local", "dev" | The Docker stack on the workstation | Containers `nexus-php-app` / `nexus-php-db`, `APP_ENV=development`, `127.0.0.1:8090` |
| "production", "live" | The real platform | `*.project-nexus.ie` without `staging` |

🔴 The working checkout lives in a folder named `staging` (`C:\platforms\htdocs\staging`). **That does not
make it the staging server.** A session on 2026-09-23 changed the local database believing it was staging.

Everything about the staging server — access, current state, the rebuild command, and the rules — is in the
private guide `.local-docs-archive/third-party-pentest-readiness/STAGING-SERVER.md` (gitignored; not in a
fresh clone). Read it before acting on any instruction that mentions staging. Never point `scripts/deploy.sh`
or the blue/green scripts at the staging server.

---

## Local Development (Docker-First)

| Service | URL |
|---------|-----|
| **React Frontend** | http://127.0.0.1:5173 |
| **PHP API** | http://127.0.0.1:8090 |
| **React Admin** | http://127.0.0.1:5173/admin |
| **Docker DB** | 127.0.0.1:3307 -> MariaDB 3306 |
| **Docker Redis** | 127.0.0.1:6379 |
| **Meilisearch** | http://127.0.0.1:7700 |

```bash
npm run dev:docker      # Start Docker PHP, database, Redis, Meilisearch, and native Vite
npm run dev:frontend    # Start only native Vite on http://127.0.0.1:5173
npm --prefix web-uk run dev      # Start the accessible frontend (web-uk) on :3001
```

> 🔴 `npm run dev:accessible-frontend` was listed here and **does not exist** — it
> started the Blade accessible frontend, deleted 2026-08-14. The accessible frontend
> is `web-uk/` and has its own scripts.

**Important:** Project NEXUS is Docker-first for local development. The Laravel/PHP API runs in the Docker PHP app on `127.0.0.1:8090`; MariaDB, Redis, and Meilisearch run from the same Compose stack. The default frontend workflow uses native Vite on Windows for fast HMR, proxying `/api` to the Docker PHP app. Use the Docker frontend profile only when deliberately testing the frontend container.

Docker queue, sales, and frontend are opt-in profiles:

```bash
docker compose --profile docker-php up -d app
docker compose --profile docker-frontend up -d frontend
```

### WebAuthn / Passkeys — Windows Dev Environment

**RP ID is derived per tenant.** `WebAuthnController::getRpId()` reads the request's `Origin` header and validates it against the tenant's registered domains (`tenants.domain`, `tenants.accessible_domain`) plus the platform default — a tenant on a custom domain (e.g. `hour-timebank.ie`) gets its own domain as RP ID, because WebAuthn requires the RP ID to be a registrable suffix of the page's domain. Slug-only sub-tenants (no domain, `parent_id` set — e.g. `stratford` served at `uk.timebank.global/stratford`) inherit the parent tenant's domains as valid RP IDs; credentials stay tenant-scoped in `webauthn_credentials`, so a shared RP ID cannot cross-authenticate tenants. Passkeys are scoped to the RP ID they were registered under, so a passkey created on `app.project-nexus.ie` does not work on a tenant custom domain and vice versa.
- `WEBAUTHN_RP_ID` is the **platform default**, used for `*.project-nexus.ie` origins and as the fallback for unrecognised origins: `project-nexus.ie` in production (set as a container env var, not in compose files), `localhost` in local dev
- The `HTTP_HOST` code fallback (when `WEBAUTHN_RP_ID` is unset) sees the **API** host, never the frontend's custom domain — do not rely on it in production
- Regression tests: `tests/Laravel/Feature/Controllers/WebAuthnControllerTest.php` (RP ID derivation section)

**Windows Hello requirement:** Chrome uses the native Windows WebAuthn API which requires `WbioSrvc` (Windows Biometric Service) to be **running** at the moment the passkey dialog opens. This service idles down and stops automatically — if it's stopped, Chrome's "Choose a passkey" dialog will show NO "This Windows device" / Windows Hello option.

**Fix:** Run `scripts/setup-wbio-keepalive.ps1` once as Administrator on your dev machine. This sets service auto-recovery and a scheduled task to restart WbioSrvc every 5 minutes.
- Manual restart: `Start-Service WbioSrvc` in PowerShell
- Check status: `(Get-Service WbioSrvc).Status`

**If "This Windows device" never appears in Chrome's passkey dialog:**
The NGC folder (`%LOCALAPPDATA%\Microsoft\Ngc`) must exist — this is where Windows Hello credentials are stored. If it doesn't exist, Windows Hello is NOT enrolled and Chrome has no platform authenticator to offer.
- Diagnostic: `Test-Path "$env:LOCALAPPDATA\Microsoft\Ngc"` — must be `True`
- Fix: Open Settings > Accounts > Sign-in options > PIN (Windows Hello) and set it up. A regular Windows sign-in PIN is NOT the same as Windows Hello PIN and does NOT support WebAuthn.
- WbioSrvc stops immediately when no biometric hardware and no NGC credentials exist — this is a symptom of the above, not the cause.

**Key files:**
- `react-frontend/src/lib/webauthn.ts` — all WebAuthn frontend logic (SimpleWebAuthn wrapper)
- `react-frontend/src/components/security/BiometricSettings.tsx` — passkey settings UI
- `app/Http/Controllers/Api/WebAuthnController.php` — registration/auth endpoints
- `app/Services/WebAuthnChallengeStore.php` — Redis/file challenge storage

---

## LARAVEL MIGRATION — STATUS

The Laravel migration has been **merged to `main`** (2026-03-19) and is live in production. The `laravel-migration` branch no longer exists.

- **Phases 0–5 are complete**: Laravel 12.54 is the sole HTTP handler, routing, middleware, controllers, and auth
- **All 223 services are native Laravel implementations** — zero stubs remain (47 converted + 45 dead stubs deleted on 2026-03-21)
- **Legacy top-level `src/` directory has been fully removed** — all PHP now lives in `app/` (PSR-4 `App\`); there is no longer a `Nexus\` autoload namespace. `app/Core/ImageUploader.php` is the last remaining legacy-style helper.
- **5 Event Listeners** in `app/Listeners/` are fully implemented (completed 2026-03-21)
- All new schema changes use Laravel migrations in `database/migrations/` (5 Laravel, 190 legacy SQL)
- See [LARAVEL_MIGRATION_PLAN.md](LARAVEL_MIGRATION_PLAN.md) for the historical migration record and current schema-migration guidance.

---

## MANDATORY RULES

### 🔴 PRIORITIZE PUBLIC REPOSITORIES & SHARED COMPONENTS

When upgrading this platform, ALWAYS look through public repositories for the best available shared components before writing custom code. **Your 1st priority must ALWAYS be using HeroUI and Tailwind CSS shared components.** It is highly preferable to use established, working components rather than building custom variations from scratch.

---

### 🔴 NO HARDCODED STRINGS — ALL USER-FACING TEXT MUST USE TRANSLATIONS (CRITICAL)

**NEVER write hardcoded English strings in email templates or end-user React frontend output.** This has regressed repeatedly — every new feature ships with inline English, making the platform untranslatable.

**Rules:**
- **PHP emails/services:** Every user-facing string MUST use `__('emails.section.key')` with keys in `lang/en/emails.json`
- **React frontend (end-user UI):** Every label MUST use `t('key')` with keys in the appropriate namespace — applies to everything under `react-frontend/src/pages/`, `src/components/`, etc.
- **When adding a new email:** Add ALL translation keys to `lang/en/emails.json` FIRST, then reference them with `__()`

**What counts as hardcoded:** Subject lines, greetings ("Hi {name},"), button text ("View Profile"), footer text ("All rights reserved"), info card labels, body paragraphs, notice text, page titles. All of these must be translated — in emails, React frontend, and the admin panel.

**CI enforcement:** `scripts/check-i18n.sh` runs in CI. It does **not** run in a git hook — there is no pre-push hook (see "Local hooks" below), so nothing catches a hardcoded string before you push.

---

### 🔴 EMAIL & NOTIFICATION LOCALE — MUST WRAP IN LocaleContext (CRITICAL)

Every user-facing `__('emails...')`, `__('notifications...')`, or `__('svc_notifications...')` call MUST render in the **recipient's** `preferred_language` — not the HTTP caller's locale, not the queue worker's default, not `config('app.locale')`. Without the wrap, Laravel's `__()` resolves against `App::getLocale()` at call time, so emails dispatched from cron/queues go out in English regardless of what the recipient chose.

**Rules:**
- Every service/listener/job that renders a notification MUST wrap the render + send block in `App\I18n\LocaleContext::withLocale($recipient, fn () => {...})`
- Every user SELECT / eager-load feeding a notification MUST include `preferred_language` (or use `User::findByIdSelectColumns`, which already returns it)
- **Admin fanouts / attendee loops:** wrap INSIDE the per-recipient loop — the subject line must also render in each admin's language, not just the body
- **Queue jobs:** pass `preferred_language` into the job payload and wrap the `handle()` body — queue workers boot once with a default locale and never change it otherwise
- `LocaleContext::withLocale()` accepts a string locale code, a User-like object with `->preferred_language`, or null (no-op). It restores the prior locale in a `finally` block, so exceptions can't leak the switched locale

**Before (leaks caller locale to recipient):**
```php
foreach ($admins as $admin) {
    $subject = __('emails.report.subject'); // renders in caller's locale
    $mailer->send($admin->email, $subject, $body);
}
```

**After (renders in each admin's `preferred_language`):**
```php
use App\I18n\LocaleContext;

foreach ($admins as $admin) {
    LocaleContext::withLocale($admin, function () use ($admin, $mailer, $body) {
        $subject = __('emails.report.subject');
        $mailer->send($admin->email, $subject, $body);
    });
}
```

Regression test: `tests/Laravel/Feature/I18n/EmailLocaleIntegrationTest.php`.

---

### 🔴 GLOBAL PLATFORM — NO LOCALE-SPECIFIC VALIDATION (CRITICAL)

Project NEXUS is a **global platform** serving timebanks worldwide. It is NOT an Irish-only product.

- **NEVER use `Validator::isIrishPhone()`** — use `Validator::isPhone()` for international E.164 format
- **NEVER validate phone numbers against Irish patterns** (no `+353`, `08x`, `00353` checks)
- **NEVER add Irish-specific placeholders** in forms — use neutral international examples like `+1 555 123 4567`
- **NEVER hardcode Ireland/Dublin as a default location** — maps default to a neutral global center
- **No locale-specific location validation** — the old `validateIrishLocation()` helper has been deleted; do not reintroduce anything like it
- `isIrishPhone()` no longer exists: `app/Core/Validator.php` only records at the top of the file that it is deliberately not exposed, and offers `isPhone()` instead — do not reintroduce it

---

### 🔴 OPEN SOURCE — AGPL-3.0 (CRITICAL)

This project is **publicly released** under AGPL-3.0-or-later at <https://github.com/jasperfordesq-ai/Project-NEXUS>.

- **Every new source file** (PHP, TS, TSX) MUST have this SPDX header:

  ```text
  // Copyright © 2024–2026 Jasper Ford
  // SPDX-License-Identifier: AGPL-3.0-or-later
  // Author: Jasper Ford
  // See NOTICE file for attribution and acknowledgements.
  ```

  PHP: after `<?php`. TS/TSX: first lines. Run `node scripts/add-spdx-headers.mjs` to batch-add, `node scripts/check-spdx.mjs` to verify.

- **Attribution on every page** — Footer, mobile drawer, auth pages must show AGPL Section 7(b) attribution. Do NOT remove.
- **About page contributors** from `react-frontend/src/data/contributors.json` — rendered programmatically, never hardcoded.
- **NOTICE file** contains authoritative legal terms (Section 7 a–f). Do NOT modify without understanding implications.
- **Never commit secrets** — `.gitignore` protects `.env`, uploads, vendor. The repo is PUBLIC.

---

### 🔴 LEGACY PHP THEMES ARE DEAD — NEVER TOUCH (CRITICAL)

**ALL `views/` content is DEAD legacy code.** `/admin-legacy/` and `/super-admin/` have been decommissioned. Do NOT spend any time or credits on any PHP views. Ever.

- **NEVER modify, fix, refactor, or audit** any PHP view files under `views/` (including `views/admin/`, `views/modern/admin/`, `views/civicone/`, `views/starter/`, etc.)
- **NEVER create hooks, checks, or CI gates** that reference legacy views
- **NEVER suggest improvements** to any legacy PHP view code
- All user-facing UI is React. Period.
- **⚠️ Two live exceptions (do NOT delete):** `views/emails/match_{hot,mutual,digest}.php` are still rendered by `app/Services/NotificationDispatcher.php` (each with an inline HTML fallback), and `views/errors/404.php` by `app/Middleware/TenantModuleMiddleware.php`. Deleting these silently changes match-notification emails / the module-404 page. To fully retire `views/`, migrate these into the Laravel mail/view layer first.

---

### 🔴 REACT FRONTEND IS THE PRIMARY UI (CRITICAL)

**The React frontend (`react-frontend/`) is the sole frontend for all pages.** There are no maintained PHP views.

- **ALL UI work** goes in `react-frontend/`
- **UI stack**: React 19 + TypeScript + **HeroUI v3** (`@heroui/react`) + **Tailwind CSS 4**. The v3 package migration is complete (no v2 npm alias). Framer Motion has been removed — animations use the local `@/lib/motion` shim (CSS-transition-backed) or Tailwind/CSS. Do NOT reintroduce `framer-motion`.
- **Icons**: Lucide React (`lucide-react`)
- Use HeroUI components as primary building blocks
- Use Tailwind CSS utilities for layout/spacing — **no separate CSS component files**
- Use CSS tokens in `src/styles/tokens.css` for theme-aware colors
- **Do NOT** create PHP views
- **Header/footer logo exception:** Tenant logos rendered in the React header/footer must use uploaded raster image assets (prefer transparent PNG; JPEG only when transparency is not required). Do **not** replace these brand logos with inline SVGs or generated SVG wrappers. SVG may still be appropriate elsewhere in the app for icons/illustration, but header/footer brand marks are the exception because light/dark logo contrast depends on real transparent raster assets.

- 🔴 **The ASP.NET edition is PAUSED (owner decision, 2026-09-11) — paused, not abandoned: development resumes when the rest of the platform is more mature.** Until then Laravel is the only backend being worked on. Do not read, test, build, fix or plan work in `aspnet-backend/`; do not spend session or CI time on it. Its four CI jobs in `platform-contracts.yml` are pinned `if: false`, its local dev containers (`nexus-aspnet-dev-*`) are stopped, and the reasons and the resume steps are in [ADR-0005](aspnet-backend/docs/decisions/ADR-0005-aspnet-edition-halted.md). The code, ledger and ADRs stay in the repository untouched so resuming is a switch, not a rediscovery; nothing below this line about ASP.NET describes current work.

  *Historical framing, kept so the record stays honest:* until 2026-09-11 the bullet read "Laravel is the production/default backend contract, and ASP.NET is a committed second edition. ASP.NET work must make ASP.NET conform to the Laravel API rather than changing frontend behaviour — never fix a mismatch in a frontend, never add an ASP.NET-specific branch, never invent a success response." The frontend-neutrality rule in that sentence still holds on its own merits: never add a backend-specific branch to a frontend.

  🔴 **Corrected 2026-08-21.** This bullet described ASP.NET as "development-only" and "an optional future alternative, not Laravel's planned replacement". That framing was wrong and it cost the workstream weeks — an optional project gets no scoped delivery plan, so its goal stayed at the maximal reading and no agent was authorised to narrow it. **The ASP.NET edition is a committed deliverable with a commercial driver: a segment of public-sector buyers require a .NET stack as a condition of procurement.** Laravel remains the production default *until the ASP.NET edition is certified*. Growth still never triggers a cutover.

  🔴 **The target is journey equivalence at consumed boundaries, NOT field-for-field response matching.** "Contract-identical" was implemented as a whole-response-body diff, which made Laravel's raw-Eloquent internal columns (down to `category.reset_token`) count as required work. A field is in scope only if a client reads it, acts on it, or its difference changes an outcome. Read [ADR-0004](aspnet-backend/docs/decisions/ADR-0004-journey-equivalence-is-the-target.md) before any parity work, and [ADR-0003](aspnet-backend/docs/decisions/ADR-0003-aspnet-is-a-committed-deliverable.md) for the commitment and go-live gate. The finite work list is [JOURNEY_CERTIFICATION_LEDGER.md](aspnet-backend/docs/JOURNEY_CERTIFICATION_LEDGER.md). See also [docs/REACT-DUAL-BACKEND.md](docs/REACT-DUAL-BACKEND.md); [ADR-0002](aspnet-backend/docs/decisions/ADR-0002-laravel-production-authority-and-aspnet-optionality.md) is superseded in part and retains its scaling reasoning only.
- **Repository co-location does not change deployment scope.** `aspnet-backend/`
  is **not in the deployment scope** and may not be added to the Laravel
  blue/green Compose file or production deployment scripts without separate,
  explicit authorization. (This said "is development-only" until 2026-08-21 —
  the *rule* is unchanged and binding, but the reason is release isolation
  between two editions, not that the edition is speculative.) `web-uk/` is the production accessible frontend and deploys
  only through `bash scripts/deploy.sh --with-webuk`; see
  [docs/ACCESSIBLE-FRONTEND-TAKEOVER.md](docs/ACCESSIBLE-FRONTEND-TAKEOVER.md).

See [react-frontend/CLAUDE.md](react-frontend/CLAUDE.md) for full styling rules, contexts, hooks, and component reference.

### Accessible Frontend (GOV.UK-Based)

The accessible frontend is an explicitly approved UI track that complements, but does not replace, `react-frontend/`. It is the only maintained exception to the React-primary UI rule and is intended for users who benefit from a highly accessible, HTML-first experience. It is served under `/{tenantSlug}/accessible/...` on the platform host, and slug-less on a community's own accessible domain (legacy `/alpha/...` URLs permanently redirect). The `govuk_alpha` name survives on the **translation files only**; the `GovukAlpha` namespace and `govuk-alpha.*` route names are gone.

#### 🔴 THERE IS ONE ACCESSIBLE FRONTEND: `web-uk`. THE BLADE ONE WAS DELETED (2026-08-14)

`web-uk/` is an Express/Nunjucks application consuming the Laravel API. It serves
**every** accessible surface: `accessible.project-nexus.ie`,
`accessible-uk.timebank.global`, the other community accessible domains listed in
`scripts/uptime-targets.json`, and `/{tenantSlug}/accessible/...` for all eleven
communities. (`accessible-minehead-and-coast.timebank.global` was listed here until
21 Dec 2026. That community's own domain was retired by 22 Oct 2026; it is now West
Somerset Time Bank at `uk.timebank.global/west-somerset`, and the host no longer
resolves.)

**This section said the opposite until 2026-08-14** — that there were TWO accessible
frontends, that the Blade one was "frozen but still deployed and still serving
traffic", and that you should "read it freely" as the behaviour specification. That
was true from 2026-08-13 to 2026-08-14 and is now wrong in its central claim. It is
quoted rather than deleted because an agent that half-remembers the old wording goes
looking for `accessible-frontend/` and concludes the repository is broken.

- 🔴 **`accessible-frontend/`, `app/Http/Controllers/GovukAlpha/`,
  `routes/govuk-alpha.php` and `routes/govuk-alpha-parity/` DO NOT EXIST.** Do not
  try to read them, do not restore them, and do not treat their absence as damage.
- 🔴 **`lang/*/govuk_alpha*.php` IS ALIVE AND MUST NOT BE DELETED.** It is the source
  `web-uk`'s eleven translation catalogues are generated from
  (`web-uk/scripts/sync-laravel-locales.php`), and three non-Blade classes read it:
  `EventsController`, `MemberDataExportService`, `StaticPublicPageContentService`.
  Deleting it strips the live accessible frontend's translations in every language.
- **Where behaviour is defined now:** GOV.UK Design System + WCAG 2.2 for
  presentation, `react-frontend/` for what a member can do, and the Laravel API for
  the contract. There is no Blade to compare against.
- **The final Blade route inventory is frozen** at
  `web-uk/scripts/blade-route-inventory.frozen.json` (707 routes, all matched by
  `web-uk` on the day Blade was retired). `npm run route:matrix` compares against
  that snapshot, so a `web-uk` route that disappears still shows up as a regression.

[docs/ACCESSIBLE-FRONTEND-TAKEOVER.md](docs/ACCESSIBLE-FRONTEND-TAKEOVER.md) is
the single place status is stated — read it before acting on any status claim.
The GOV.UK branding prohibitions below are unchanged and still binding.

- Keep it isolated under root-level `web-uk/`.
- Public subdomain: `accessible.project-nexus.ie`, plus per-community accessible domains.
- 🔴 **Deploy it with `bash scripts/deploy.sh --with-webuk`.** The flag is not optional: a guard on the server (`/opt/nexus-php/.webuk-live`) refuses a deploy that would drop web-uk, because since Blade was deleted there is nothing behind the Apache fallback arm and every accessible address would go down.
- Use official `govuk-frontend` first. 🔴 **This line named `6.1.0` until 2026-08-13 while `web-uk` had actually been on `6.3.0` for some time — do not trust a version written in prose; read `web-uk/package.json` and `node_modules/govuk-frontend/package.json`.** `web-uk` now installs **`govuk-frontend@6.4.0`** (upgraded 2026-08-13, owner-approved, npm latest stable that day). The `6.x` line requires Sass modules (`@use`/`@forward`) — `@import` is deprecated and will be removed. 🔴 `web-uk/src/assets/scss/main.scss` must keep its `@use "govuk/index" as * with ($govuk-font-family: (arial, helvetica, sans-serif), …)` override on every upgrade, or the compiled CSS reintroduces the licensed GDS Transport typeface; `npm run brand:check` now scans the compiled CSS for it.
- Use official GOV.UK Frontend markup/classes/Sass/JS with HTML-first progressive enhancement; do not use unofficial React GOV.UK libraries as the foundation.
- Do not use the GOV.UK crown, GOV.UK logotype, GOV.UK header identity, GDS Transport, or wording that implies this is an official UK government service.
- Do not use deprecated GOV.UK repos/packages: `govuk_template`, `govuk_elements`, or `govuk_frontend_toolkit`.
- All user-facing strings must use `lang/en/govuk_alpha.php`.
- Preserve tenant context, module gates, and AGPL Section 7(b) attribution on every accessible frontend page.

See [docs/govuk-alpha/RESEARCH.md](docs/govuk-alpha/RESEARCH.md) for the architecture decision and source list.

---

### 🔴 THE CONFLUENCE POLICY HUB BELONGS TO THE DATA PROTECTION OFFICER — HANDS OFF (CRITICAL)

The charity's Atlassian site (Jira + Confluence) holds a **policy / governance hub that the Data
Protection Officer created and owns.** Neither the owner nor any agent may touch it. This applies to
every session and every tool: the Atlassian MCP connector, a browser, the API, or email.

- **Never** create, edit, comment on, move, archive or restructure the DPO's Confluence pages or spaces.
  That includes the governance hub, the privacy notice and every policy.
- **Never** change Atlassian organisation or site settings, users or permissions, and never touch the
  DPO's own Jira board.
- **Never** make or imply a data-protection decision. For example, never decide that the privacy notice
  covers Atlassian as a processor. That decision is the DPO's.
- **Never** edit platform documents to match a policy, or a policy to match the platform. Report the
  mismatch to the owner.
- **Allowed:** the **HELP** "Timebank Help Desk" Jira Service Management space, for reading and working
  support tickets.
- If a task seems to need anything else on that site, stop and tell the owner what the DPO would need to
  do.

Access details (site, connector, fallbacks) are in the private
`.local-docs-archive/support-helpdesk/README-ATLASSIAN-ACCESS-AND-BOUNDARIES.md`.

#### 🔴 Whose DPO this is — ONE community's, not the platform's (owner, 15 Oct 2026)

**Project NEXUS does not have a Data Protection Officer.** The DPO named in this file and in the
register below is **Timebank Ireland's** DPO. Timebank Ireland is one community on the platform:
tenant 2, `hour-timebank`. The DPO's remit is that community, not the platform and not other
communities.

- **Every other community answers for its own data protection.** Timebanking UK is responsible for
  appointing its own DPO, if UK law requires one. Timebanking UK has nothing to do with Project NEXUS
  beyond being a community on it.
- **Giving a hub's managers access to the communities below it is a platform feature, not a decision
  Timebank Ireland's DPO makes** for those other communities. Never describe the DPO as approving, or
  needing to approve, anything for the platform as a whole or for a community other than tenant 2.
- When a change raises a data-protection question, say **which community** it affects. Only questions
  touching tenant 2 belong in front of Timebank Ireland's DPO.

#### 🔴 Everything the DPO needs to be told goes in ONE register

`.local-docs-archive/dpo/DPO-REGISTER.md` (private, gitignored — not in a fresh clone; if it is
missing, say so) lists every open question for the DPO, numbered `DPO-n`, with what the platform
does today and what the DPO must decide. **Read it before changing anything that shares, keeps or
deletes personal data**, and **add an item in the same session** when a change creates a new
data-protection question (who is told about a member, what leaves the platform, how long something
is kept, what erasure removes). Write the facts and the question, never the answer, and never contact
the DPO yourself — the owner does.

---

### 🔴 SECURITY WORK IS A MAINTAINED RECORD, NOT A ONE-OFF (CRITICAL)

**Project NEXUS hosts communities for public-sector bodies, and they have supplier-assurance
obligations.** A council must be able to ask "what security work has been done, what did it find,
what happened to each finding" and get one ordered answer. That has already been asked once
(Coventry City Council, September 2026) and will be asked at every renewal and by every new
public-sector customer.

So security work is **cumulative and cross-referenced**, never a standalone exercise:

- **The master record is `.local-docs-archive/security-log/REGISTER.md`** — private (gitignored)
  because it carries finding detail. The public-safe description of the process is
  [docs/SECURITY-ASSURANCE.md](docs/SECURITY-ASSURANCE.md).
- **Before starting any security assessment, audit, pen-test-like exercise or remediation pass,
  READ THE REGISTER.** Re-finding a known finding as if it were new destroys the credibility of
  the whole record. Re-testing a closed finding is welcome; reporting it as new is not.
- **Append to the register as you go**, not afterwards. An engagement that is not in it did not
  happen as far as any customer is concerned. Add the engagement block *before* you start.
- **Finding identifiers are permanent.** Never reused, never renumbered, never deleted. A finding
  that proves wrong is marked withdrawn with the reason.
- **Reconcile with the other security documents every time.** Section 5 of the register lists
  them: `SECURITY.md`, `docs/SECURITY-ASSURANCE.md`, `docs/SECURITY-SCANNING.md`, `docs/CI.md`,
  this file, and the private customer packages under `.local-docs-archive/`. A finding that
  contradicts a statement in customer collateral is a documentation defect as well as a technical
  one — record both. 🔴 **Never edit a customer-facing package to match; surface the discrepancy
  to the owner.** That collateral is the owner's, and some of it is unsent.
- **Use the six-state status vocabulary**: found → confirmed → fixed in source → locally retested
  → CI verified → deployed → production retested → independently verified. "Fixed" alone is not a
  status. 🔴 "CI verified" requires reading the JOB LIST, not the green tick (this pipeline skips
  jobs by path). 🔴 A configuration fix verified only locally has shipped broken before — the host
  layer above the application does not exist locally, so header/config fixes need a production
  re-check.
- **Freeze evidence per engagement.** Test runs overwrite their own output files, so any figure
  quoted anywhere must point at a frozen copy. Evidence is never committed: it contains response
  bodies and member-shaped fixtures.
- **Quote coverage honestly.** A probed count without its skipped and inconclusive counts beside
  it is not a coverage statement. "Unavailable" is never a pass.
- **Findings stay in the record.** The answer to "this makes us look bad" is the severity
  distribution and the remediation history, never a shorter list. Never write "bombproof",
  "unbreakable" or "fully secure".

Two standing facts that are easy to get wrong and damaging to state incorrectly:

- **An independent penetration test HAS been performed** (corrected 2026-10-09; until then this
  line said none had). A specialist firm tested the isolated pen-test staging server; the owner
  recorded the engagement complete on 2026-10-09 (register E-100). Its report is proprietary and
  internal only — never quote from it or share it. What can be shared, on request, is the firm's
  **letter of assurance**. The next independent test is due about October 2027, or sooner if a
  new customer requires one. An independent test covers the build it tested, not later changes.
- **Coventry did not offer to perform testing.**

---

### 🔴 NEVER AUTO-DEPLOY (CRITICAL)

**NEVER start a deployment unless the user explicitly tells you to deploy.** Completing a task (code changes, bug fix, feature implementation, audit fix, etc.) does NOT imply "deploy it." Always stop after committing/pushing and wait for the user to give a direct deployment instruction.

No agent may initiate SSH, run `bluegreen-deploy.sh` / `safe-deploy.sh`, or trigger any production deployment autonomously.

---

### 🔴 NEVER AUTO-PUSH TO BACKUP REPO (CRITICAL)

**NEVER push to the `backup` remote (`Project-NEXUS-backup`) unless the user explicitly tells you to.** The backup repo is private and contains credentials, secrets, and all gitignored files.

See local-only `BACKUP.md` for the full backup system documentation.

---

## General Principles

- **Do NOT default to the quickest solution** — prioritize maintainability
- Follow existing patterns in the codebase
- Ask if unsure about where code should live
- **Don't hallucinate fixes** — never claim you've fixed something you haven't actually edited
- **Don't go in circles when debugging** — if an approach fails twice, stop and reassess the root cause
- **Verify before claiming complete** — after deploying a fix, verify it actually resolved the issue

---

## HeroUI Migration Workflow

For any HeroUI v2/v3 migration, component API question, or related React code change, check the official HeroUI v3 docs before giving migration advice or editing components.

- Prefer official HeroUI v3 migration docs over memory, especially for `Select`, `Dropdown`, `Accordion`, `Progress`, `DateInput`, `TimeInput`, modals, hooks, and styling.
- Use the project-installed HeroUI skills in `.agents/skills/` as persistent local guidance, and use `https://heroui.com/react/llms.txt` as the lightweight docs index.
- For broader static reference, use `https://heroui.com/react/llms-full.txt`; for narrower reference, use `https://heroui.com/react/llms-components.txt` or `https://heroui.com/react/llms-patterns.txt`.
- Treat broad renames as suspicious until verified against the docs, because many v3 components use compound APIs rather than simple find-and-replace migrations.
- In progress updates or final summaries, state which HeroUI docs were checked when HeroUI migration work was involved.

---

## Git & Commits

**Commit directly to `main`.** Do not create feature branches or PRs — this is a solo project and the branch-per-change workflow adds unnecessary overhead.

#### 🔴 No git worktrees. If you create one, you remove it.

`C:\platforms\htdocs\staging` is the working checkout. **Do not create a git
worktree**, and do not assume one you find is meant to be there.

This is written down because it went wrong. A Codex session created
`C:\platforms\htdocs\nexus-platform-consolidation` on a branch
`codex/platform-monorepo`. When that work merged on 2026-08-10 the branch was
deleted, but the folder stayed behind on disk — tens of gigabytes of
dependencies and build output, orphaned, for the owner to find and clear up.
No workflow step caught it, because worktrees are not part of this workflow.

If a task genuinely needs one, the session that creates it removes it:

```bash
git worktree remove <path>       # NOT rm -rf: that leaves stale git metadata
git worktree prune               # tidy any leftover registrations
git worktree list                # verify: only the main checkout should remain
```

🔴 Three traps, all hit in practice on 2026-08-10:

1. **`git worktree remove` fails on Windows while any process has that
   directory as its working directory** — including the agent session running
   inside it. Git still deregisters the worktree, but the folder survives and
   `Remove-Item -Recurse -Force` then reports *"being used by another
   process"*. Finish worktree work from the main checkout, or leave the folder
   for the owner to delete after the session ends.
2. **`git branch -d` compares against your LOCAL `main`.** A branch merged on
   the remote reports "not fully merged" until you fast-forward local `main`.
   Fast-forward first (`git merge --ff-only origin/main`) rather than reaching
   for `-D`, which discards the check that keeps you safe.
3. **The `nexus-php-app` container bind-mounts `C:\platforms\htdocs\staging` to
   `/var/www/html`.** Anything `docker cp`-ed into that container lands in the
   staging working tree, not in a container-only path. A temporary test file
   copied in that way turned up as an untracked file in the owner's checkout.

#### Local hooks — what actually runs

Exactly **one** git hook is installed: `pre-commit`, copied from `scripts/git-hooks/pre-commit` by
`bash scripts/git-hooks/install-hooks.sh`, which installs nothing else. There is **no pre-push
hook**, there is **no `.husky/` directory**, and no lint, typecheck or build runs locally on commit
or push. `scripts/pre-push-checks.sh` exists but nothing invokes it — it is a script you run by
hand. **CI is the only safety net**, which is why a push can only be judged by CI going green.

If a commit is ever blocked by a pre-existing lint or build failure in files your change did not
touch, `--no-verify` is the documented escape hatch — but note that no such hook exists today, so
in practice the only thing `--no-verify` can bypass is the gate below, and it must not.

#### 🔴 EXCEPTION — never `--no-verify` past the test verify-gate

The `pre-commit` hook (`scripts/git-hooks/pre-commit`, installed via `bash scripts/git-hooks/install-hooks.sh`) has **two gates**. Gate A is a **credential scan** that runs on every commit and needs only git+grep — it blocks private keys, AWS/`sk-` keys, literal-IP SSH strings and database dumps in staged content (restored 2026-08-10 from the upstream ASP.NET hook the monorepo move dropped; deliberately excludes the two generic password patterns, which false-positive constantly on Laravel factories/seeders). Gate B runs **only the PHP test files staged in the current commit**. A failure there is, by definition, in a file *you are committing right now* — it is never "pre-existing" or "unrelated". If this gate fails, **fix the test or drop the file. Do NOT `--no-verify` past it.** This exists because automated coverage/test batches repeatedly landed broken tests on `main` and turned CI red. The `--no-verify` allowance above applies ONLY to pre-existing lint/build failures in files you did not change.

Any automated loop that generates and commits test batches MUST let this gate run (no `--no-verify`); if it commits a failing test, it has broken `main` for everyone.

### Git Commit Convention

```
feat: Add new feature       fix: Bug fix           docs: Documentation only
style: Formatting           refactor: Restructure  test: Adding tests
chore: Maintenance

Example: feat(wallet): Add time credit transfer confirmation modal
Co-Authored-By: Claude <noreply@anthropic.com>
```

### GitHub PR Gates (READ BEFORE OPENING ANY PR)

Some environments (Claude Code on the web, GitHub Actions) force a branch + PR workflow. PRs in this repo are gated by **description checks** that fail instantly unless the PR body contains exact fields from `.github/pull_request_template.md`. These gates re-run when the PR body is **edited** — no push needed to clear them.

When opening a PR, always build the body from `.github/pull_request_template.md`. The hard requirements:

1. **Root Cause Analysis Check** — any PR whose title starts with `fix` or contains `bug`/`hotfix` MUST include literal `**Root Cause:**` and `**Prevention:**` fields (the colon is required; a `### Root Cause` heading does NOT satisfy it).
2. **Translation Review Check** — any PR touching `react-frontend/public/locales/<non-en>/*.json` MUST include `**Translation Status:** reviewed` (or `approved`) and `**Translation Reviewer:** @handle`. Owner-authored PRs are exempt; call out machine-filled translations in a `**Translation Notes:**` field regardless.
3. **Contributor Terms Acceptance** — the `## Contributor Terms` section with all three checkboxes checked (`- [x]`) plus `**Third-Party Material Disclosure:**` and `**AI Contribution Disclosure:**` fields (use `None` when not applicable). Owner-authored and bot PRs are exempt.
4. **Translation Drift Detection** — `node scripts/check-php-lang-parity.mjs` AND `node scripts/check-php-lang-untranslated.mjs` must pass. Adding keys to `lang/en/*.php` means adding **translated** counterparts to all ten other locales in the same commit. 🔴 Do NOT copy the English value across to satisfy parity: parity compares **key sets only**, which is exactly how 99,139 values ended up as byte-identical English while it stayed green. Use `node scripts/translate-php-lang-gaps.mjs --google --namespace <file>` — see the i18n section below for the full sequence.

### 🔴 Keep `main` green

A failing check on `main` is inherited by **every** subsequent PR and trains everyone to ignore CI. If a push to `main` turns any CI gate red (lang parity, i18n baseline, build), fix it or revert it immediately — do not leave it for "later". Before starting feature work on a branch, if CI on `main` is already red for a mechanical reason (e.g. missing translation keys), fix that first in its own commit so your PR isn't born failing.

---

## Code Patterns

PHP patterns: follow existing services in `app/Services/` (the conventions doc has been retired).

### Multi-Tenant Awareness (CRITICAL)

**Always scope queries by tenant:**

```php
$tenantId = TenantContext::getId();
$stmt = Database::query(
    "SELECT * FROM users WHERE tenant_id = ? AND status = ?",
    [$tenantId, 'active']
);
```

**CRITICAL**: Never pass arrays to query parameters. Use `implode(',', array_fill(...))` for IN clauses.

### Key Patterns

- **Services**: Static methods, always scope by `TenantContext::getId()`
- **Controllers**: `jsonResponse()` + `getAllInput()` helpers. 🔴 `getJsonInput()`
  does NOT exist — it was removed in the Laravel migration and this line advertised
  it until 2026-08-19, by which point six live endpoints called it and threw a fatal
  error on every request. Use `getAllInput()` (`request()->all()`, JSON body
  included) or `requireInput('field')` when the value is mandatory.
- **Authentication**: `Auth::user()`, `ApiAuth::authenticate()` (token-based), `Csrf::token()`
- **Feature gating**: `TenantContext::hasFeature('events')` (PHP) / `useTenant().hasFeature('events')` (React)

### 🔴 Authorisation — the access levels, and `broker` is not a junior admin

Full reference: [docs/ROLES-AND-PERMISSIONS.md](docs/ROLES-AND-PERMISSIONS.md).
Summary, because getting this wrong is common. Use the owner's names (12 Oct
2026); 🔴 **never say "network admin(istrator)"** — that name is retired.

`member` → `broker`/`coordinator` (operational, own tenant) → **tenant admin**
(`role = 'admin'` or legacy `is_admin`: own tenant) → **tenant super admin**
(`is_tenant_super_admin`: own tenant **+ every tenant below it**) → **global super
admin** (`is_super_admin`: platform-wide) → **god** (`is_god` **and**
`is_super_admin`: platform-wide plus the god-only actions).

- 🔴 **The reach rule (owner, 12 Oct 2026): "A tenant super admin can administer
  all communities below it in the hierarchy, but not above it."** Below = a
  trailing-slash-anchored prefix match on `tenants.path`. Never a parent, never a
  sibling, never another root. A tenant super admin on the master tenant (id 1)
  gets **no** special level — it reaches `/1/…` descendants only (which in
  production is most communities, because the panel creates them under tenant 1).
- 🔴 **Where that rule is live:** the super-admin panel, the `TenantAdminScope`
  predicate, and the HTTP layer (`app/Support/Authorization/CrossTenantEntry.php`,
  called from `TenantContext` and `Authenticate`): a tenant super admin may enter
  a tenant strictly below its home tenant **for management requests only**
  (`/api/v2/admin/*`, read-only `GET /api/v2/users/me` and `GET /api/v2/users`,
  and the event organiser tools). 🔴 Since 15 Oct 2026 (owner, E-107) it may
  also **look around the member side** there — `GET`/`HEAD` of `api/v2/*`
  minus `CrossTenantEntry::VISITOR_REFUSED_READS` — but **never take part**:
  every member write answers `403 visiting_manager_read_only`. Browsing must
  leave no trace (view/download counters check `CrossTenantEntry::isVisitingNow()`;
  a new GET that writes, or creates rows for the caller, belongs on the refused
  list). It can sign in on a sub-community's login page and keep its session
  there; the React app shows a "visiting" banner, and signs out any account the
  server refuses in the community it moved to (`tenant_mismatch`).
  🔴 Below, it ACTS as its **delegate** (`ManagerDelegate`, `status =
  'delegate'`), because 45 event tables only accept an actor of the record's own
  community. A delegate never signs in, cannot be taken over (DB triggers), and
  is never a member. An actor check reading `status = 'active'` must use
  `ManagerDelegate::isActingAccount()`; a member acted ON stays strictly active
  and in-community. See `docs/ROLES-AND-PERMISSIONS.md`.
- 🔴 God accounts need `is_super_admin` too: `BaseApiController::requireSuperAdmin()`
  (first check on every super-panel endpoint) does not read `is_god`, and
  `requireGod()` reads only the `is_god` column, not `role = 'god'`.
- 🔴 **The Platform team panel (owner, 15 Nov 2026).** The god level has its own
  panel at `/platform-team` (`react-frontend/src/platform-team/`), and **on
  screen it is always "Platform team", never "God"** — the code keeps `is_god`.
  Platform team = `is_god` **and** super admin, one definition:
  `App\Support\Authorization\PlatformTeam::includes()`, reached through
  `requireGodPlatformAdmin()` in a controller or the `platform-team` route
  middleware, and mirrored in the browser by `isPlatformTeamUser()`
  (`lib/access.ts`). A global super admin without `is_god` is **not** on it.
  🔴 Members are added and removed on the panel's Senior accounts page (owner,
  17 Nov 2026; `PlatformTeamMembershipService`, the only code that writes
  `users.is_god`): recent second sign-in step, the account active with two-step
  on, never yourself, every change in `super_admin_audit_log`. Do not set the
  flag in the database by hand: that leaves no record.
  🔴 **There is always at least one platform team member** (owner, 17 Nov 2026):
  two triggers on `users` (`trg_users_last_platform_team_*`) refuse any write
  that would delete, erase or demote the last one, with
  `platform_team_last_member`. A test or script that takes the ONLY member off
  the team fails by design: create a second member first.
  `PlatformTeam::isLastMember()` is the same question asked early. A
  page in the panel is locked on the server, not only hidden: every endpoint
  that only panel pages call starts with `requireGodPlatformAdmin()`, pinned
  per controller in `tests/Laravel/Feature/Security/PlatformTeamLocks/`. An
  endpoint a screen outside the panel still calls is left open on purpose and
  listed in `docs/ROLES-AND-PERMISSIONS.md`. Old `/admin/...` addresses of moved
  pages are redirects (`MovedToPlatformTeam`). 🔴 `GodOnlyRoute`,
  `GodPlatformRoute` and `PlatformOnlyRoute` **no longer exist** — do not look
  for them or restore them; a platform-team-only page goes in the panel.
  🔴 **The super admin panel has no platform tier in the browser any more**
  (owner, 15 Nov 2026: "Yes, move it"): it shows the same eight branch pages (Branch payments was added 20 Nov 2026, Branch plans 21 Nov 2026) to a
  global super admin and to a tenant super admin, and its platform-wide
  screens (federation controls, platform billing and revenue, provisioning
  queue, pilot inquiries, platform capabilities, translation key, regional
  analytics subscriptions, national dashboard) are in the Platform team panel.
  The tier B endpoints only those screens call are platform-team-only in the
  controller; the ones a page that stays still calls (the audit log, the
  community list) are left open and pinned by
  `AdminSuperControllerPlatformTeamLockTest`. The federation whitelist and
  partnership endpoints (list / suspend / reactivate / terminate) became
  platform-team-only on 17 Nov 2026 (owner decision); the per-community
  federation page reads its own scoped request and shows them read-only.

- `app/Support/Authorization/AdminTier.php` is the canonical predicate. It
  **deliberately returns `false` for `broker`/`coordinator`** — a broker is an
  operational role with its own application (`react-frontend/src/broker/`), not a
  lesser admin, and is deliberately refused generic `/v2/admin/*`.
- 🔴 **But every function of the broker application must work for a broker**
  (owner, 2 Oct 2026). An admin endpoint a broker page calls belongs in the
  `broker-or-admin` route group with `requireBrokerOrAdmin()` — never "admins plus
  an individual permission grant": no screen can issue one, and that exact change
  (`07860e414`) left every broker's Safeguarding page empty for eight weeks
  (F-542). Self-interest guards still apply.
- Gates: `EnsureIsBrokerOrAdmin`, `EnsureIsAdmin`, `EnsureIsSuperAdmin`.
  `EnsureIsSuperAdmin` deliberately rejects `is_tenant_super_admin`.
- Cross-tenant scoping in the super-admin panel is `app/Core/SuperPanelAccess.php`:
  level `master` (global super admin or god **only**) sees everything; level
  `regional` (a tenant super admin on a hub tenant — tenant 1 included) is
  confined to its own subtree by a materialised-path prefix match. A tenant super
  admin on tenant 1 is **not** `master` (it was until 11 Oct 2026). Cross-tenant actions must check
  `canAccessTenant()` **at both ends** — see `AdminSuperController::userMoveTenant()`.
- 🔴 `super_admin`, `god`, `tenant_admin` and `coordinator` are **never written to
  `users.role`** by the API — they are expressed as boolean flags. A gate that
  checks only the role string will under-authorise a real platform admin. Use
  `AdminTier`.
- 🔴 Most declared RBAC permission slugs are **not enforced anywhere**. Grantable
  ≠ checked. Verify before relying on one.

### 🔴 Safeguarding, guardians and consent EXIST — ~30 tables, previously undocumented

Full reference: [docs/SAFEGUARDING-AND-CONSENT.md](docs/SAFEGUARDING-AND-CONSENT.md).
This subsystem had no documentation until 2026-08-04, which caused at least one
audit to conclude it did not exist. It does, and parts of it are the best-built
code in the repo.

- Guardian relationships: `safeguarding_assignments` (staff-created, record-only —
  confers **no** capability), `event_guardian_consents` (encrypted identity,
  single-use token, DB-trigger-enforced append-only history — copy this pattern),
  `vol_guardian_consents` (genuinely gates minors).
- Consent: `user_consents` is versioned and hashed. `consent_types` is
  PLATFORM-GLOBAL GDPR consent and does **not** model proxy representation.
- Concerns: `safeguarding_reports` is a real case workflow (SLA, escalation,
  append-only action log). 🔴 There are **four** parallel reporting systems and
  none can reference an exchange.
- Staff decisions: `member_vetting_attestations` has closed reason codes and
  before/after values — the model to imitate.
- `account_relationships` presents four carer permissions. `can_view_activity`,
  `can_manage_listings` and `can_transact` are enforced (since 2026-08-04) via
  `SubAccountService`; proxy actions MUST record `acting_user_id` and audit to
  `org_audit_log`. 🔴 **`can_view_messages` is still NOT enforced** — it needs the
  counterparty notice first; do not wire it up or present it as working.
- A relationship record is never authorisation. Nothing is implicit — add an
  explicit check.

### 🔴 Request performance recording — two endpoints, easily confused

`/admin/performance` reads **`/v2/admin/performance/summary`**
(`AdminPerformanceController` → `PerformanceInsightsService`). It read
`/v2/metrics/summary` until 2026-08-05 and crashed on the first missing key:
that route is `MetricsController`, an unrelated **event counter** returning
`period` / `total_events` / `events_by_type`. Do not point the page back at it,
and do not bolt profiling keys onto `MetricsService` — they answer different
questions. The shape is pinned from both ends by
`tests/Laravel/Feature/Performance/PerformanceSummaryContractTest.php`; rename a
key there and you must rename it in `PerformanceDashboard.tsx` in the same commit.

Recording is `App\Http\Middleware\RecordPerformanceSample` (terminable — all work
happens **after** the response is sent) plus `App\Support\Performance\PerformanceRecorder`
(query listener attached in `AppServiceProvider::boot`). Config and thresholds:
`config/performance.php`.

- Every request increments **one hourly counter row**; a detail row is written
  only when the request is slow / memory-hungry / query-heavy / repeating a
  query. Totals and the volume chart are therefore exact, not sampled. Do not
  "simplify" this into a row per request.
- 🔴 Only the query **template** is stored (`QueryExecuted::$sql`, placeholder
  form). Never interpolate bindings — that would put member data in a
  diagnostics table. A test enforces it.
- The master switch is **platform-wide by design**, not per tenant: reading a
  per-tenant setting on every request would cost a query on the hottest path.
- Recording failures are swallowed and logged once per process. That is the
  narrow, allowed case of the `catch (\Throwable)` rule above — nothing returns a
  success-shaped value to a caller.
- `performance:prune` (nightly, 03:15) enforces retention. Without it the tables
  grow for ever.

---

## Validation Commands

### Local preflight — run BEFORE pushing

```bash
node scripts/preflight.mjs               # check working tree + unpushed commits
node scripts/preflight.mjs --base <sha>  # replay a committed range (validation)
```

Change-aware local checks (a few minutes) that catch ordinary mistakes before the 20–35-minute CI round-trip: docs/version/changelog hygiene, SPDX, workflow YAML parsing, scoped PHPStan + focused PHPUnit on changed files (Docker; **never** host PHPUnit — incomplete host `vendor/` gives false failures), frontend `tsc` + test-type ratchet + focused vitest (`--retry=0`), mobile `tsc`, and the php-lang gates. Area detection reads `.github/ci-paths.yml`, so preflight and CI agree on what a change touches.

Statuses are honest: **UNAVAILABLE** (e.g. Docker down, timeout) is never a pass — exit 0 all good, 1 something failed, 2 nothing failed but something couldn't run. Passing preflight does **not** replace CI: the full GitHub pipeline remains the authoritative gate, and full suites / Docker builds / E2E / accessibility are deliberately deferred to it. There is intentionally no pre-push hook — run it yourself.

### Backend CI gates

```bash
vendor/bin/phpunit --testsuite=Laravel,LaravelMigrated --colors=always
vendor/bin/phpstan analyse --no-progress --memory-limit=512M --error-format=github
```

### React / Frontend checks

```bash
cd react-frontend && npx tsc --noEmit
cd react-frontend && npm run build
cd react-frontend && npm test
```

### i18n checks (run after any locale changes)

```bash
npm run check:i18n:baseline
npm run check:i18n:gaps
node scripts/check-php-lang-parity.mjs
node scripts/check-php-lang-untranslated.mjs
```

**Adding a new PHP lang key — the sequence that does not recreate the debt.**
`check-php-lang-parity.mjs` compares **key sets only**, so copying the English
value into the other ten locales makes it pass while leaving the string
untranslated. `check-php-lang-untranslated.mjs` is the gate that catches that: a
shrink-only ratchet (ceiling in `.github/php-lang-untranslated-baseline.json`,
**112** on 21 Dec 2026; the gate prints the current ceiling) counting values
byte-identical to English. It is BLOCKING.

1. Add the key to `lang/en/<ns>.php`.
2. Insert the same key with the **English** value into each of the ten locale
   files (the translator only fills keys that already exist).
3. Clear that namespace from `.local-docs-archive/php-lang-translate-checkpoint.json`,
   or the script prints `already done … skipping` and does nothing.
4. `node scripts/translate-php-lang-gaps.mjs --google --namespace <ns>.php`
   (a separate script — the React one hard-excludes PHP).
5. Check the result: the placeholder guard protects `:name`, but it cannot see
   that Google capitalised a literal field name (`peer_slug` → `Peer_slug`) or
   mistranslated a technical word.
6. Re-run both gates. Re-baseline (`--write-baseline`) only on genuine improvement.

🔴 **`__()` reads `lang/<locale>/<ns>.json` FIRST** (`App\I18n\Translator`) and
falls back to Laravel's `.php` loader only when that misses. So a `.php`
namespace can be entirely dead while the live JSON is entirely English — and the
ratchet scans `.php` only, so it cannot see it. Check which of the two files
actually serves a namespace before translating either.

A value that is correct *because* it is identical to English (a brand name, an
SI unit, a language endonym, a placeholder-only string) belongs in
`scripts/php-lang-invariant-allowlist.json`. A `byLocale` entry must survive the
gate's own check: that locale must never render the same English value
differently anywhere else in `lang/`. If it does, a translator did translate it,
and it is real work.

### E2E / Browser tests

```bash
npm run test:e2e
npx playwright test e2e/tests/smoke.spec.ts --grep '@smoke' --project=chromium-modern
```

E2E defaults to `http://localhost:5173`; use `E2E_BASE_URL=...` only when deliberately targeting another environment. Run Playwright from the root dependency tree — do not keep a nested `e2e/node_modules` alongside root Playwright.

### Accessible frontend (`web-uk`)

🔴 The three `*:accessible-frontend*` commands that used to be listed here were
removed on 2026-08-14 with the Blade accessible frontend. They do not exist. Run
these instead — all from the repository root:

```bash
npm --prefix web-uk run brand:check   # BLOCKING: no crown, no GDS Transport, no gov branding
npm --prefix web-uk run lint
npm --prefix web-uk test              # 363 suites / 5,873 tests (measured 21 Dec 2026)
npm --prefix web-uk run build:css
npm --prefix web-uk run route:matrix && npm --prefix web-uk run api:ledger
node scripts/check-doc-scores.mjs
```

---

## Testing

```bash
# PHP
vendor/bin/phpunit                          # All tests
vendor/bin/phpunit --testsuite Unit         # Unit only
vendor/bin/phpunit --testsuite Services     # Services only
php tests/run-api-tests.php                 # API tests

# React
cd react-frontend
npm test                                    # Vitest
npm run lint                                # TypeScript check (tsc --noEmit)
npm run build                               # Production build
```

Test environment: `APP_ENV=testing`, `DB_DATABASE=nexus_test`, `CACHE_DRIVER=array`.

### 🔴 What a green pipeline actually proves (frontend)

`npm test` is not the gate. The gate is **`React Full Suite (shard N/8)`**, which
runs the whole Vitest suite across eight shards via
`react-frontend/scripts/run-vitest-shard.mjs`. It is **BLOCKING** as of
2026-07-28 and is in the release gate's `needs:` list.

It skips the suites listed in `react-frontend/src/test/failing-suites.baseline.json`
— **0 of 1,640** test files on 21 Dec 2026 (the list was emptied on 2026-08-28;
it said 55 of 1,283 before), so a green pipeline proves the whole suite.
`totals.count` in that file is the current figure. The list is a fix-and-remove
queue, not a set of exemptions:

- It may only **shrink**. `react-frontend/scripts/check-quarantine-budget.mjs`
  holds a `BASELINE` constant that must be lowered in the **same commit** as any
  removal, and it runs in `react-build`, not in the shard job, so growing the
  list cannot make a red shard green.
- A quarantined path that no longer exists fails the runner rather than rotting
  there silently.
- A visibility step runs the quarantined suites on shard 1 without gating, so a
  suite that gets fixed is noticed.
- Verify a fix with `--retry=0`. The shard runner passes `--retry=1`, so a suite
  can be retry-rescued; removing one on that basis puts a flaky suite in the gate.

🔴 **Two ways a test greens locally and reds a CI shard.** Laravel's test HTTP
kernel does not populate `$_SERVER['REQUEST_METHOD']`, so any code reading it
directly 500s under test only. And config sourced from a dev `.env` — e.g.
`FEDERATION_JWT_SECRET` — is simply absent in CI; a test must establish its own
preconditions rather than inherit them. Reproduce by clearing the variable on the
command line before assuming the test is fine.

🔴 The `pre-commit` hook's second gate runs **only the PHP test files staged in this commit** (its first gate is a credential scan that runs on every commit).
A failure there is in a file you are committing right now, so it is never
"pre-existing" — fix it or drop the file. This is the one gate the `--no-verify`
allowance never covers.

> **🔴 NOTE — running PHP tests via `docker exec` that use `Crypt`/encryption:** You MUST pass the test `APP_KEY` explicitly on the `docker exec` line. The container's `.env` ships a dev placeholder (`APP_KEY=nexus-dev-app-key-change-in-production`) that is **not** a valid base64 32-byte key. Laravel loads that value into config during app bootstrap, and phpunit.xml's `<env name="APP_KEY" force="true">` does **not** reliably override it for the `Encrypter` singleton inside the container — so any test that touches `Crypt` (e.g. the federation listener tests in `tests/Laravel/Unit/Listeners/`: `PushGroupToFederatedPartnersTest`, `PushGroupMembershipToFederatedPartnersTest`, `PushGroupRetractionToFederatedPartnersTest`, `PushMemberProfileUpdateToFederatedPartnersTest`) fails with `RuntimeException: Unsupported cipher or incorrect key length` from `Encrypter.php`.
>
> **Fix:** add `-e APP_KEY="base64:HfQEDtbtr90JIXhsaAhSFWnzIo1f31VZ2e5qLqKKnls="` (the same fixed, non-secret test key already in `phpunit.xml`) to the `docker exec` command:
>
> ```bash
> docker exec \
>   -e MAIL_MAILER=array \
>   -e APP_KEY="base64:HfQEDtbtr90JIXhsaAhSFWnzIo1f31VZ2e5qLqKKnls=" \
>   nexus-php-app php vendor/bin/phpunit tests/Laravel/Unit/Listeners/...
> ```
>
> This applies to CI and any local `docker exec` run. The `-e APP_KEY=...` flag is not needed when running phpunit directly on the host, where phpunit.xml's `<env>` is authoritative.

---

## Deployment

Full deployment guide: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)

| Item | Value |
|------|-------|
| **Host** | Azure VM — `.secrets.local/deploy.env` holds `PROD_SSH_HOST` (a full `user@host` string, not a bare IP) and `PROD_SSH_KEY` |
| **SSH** | `ssh -i "$PROD_SSH_KEY" -o RequestTTY=force "$PROD_SSH_HOST"` — 🔴 do **not** prefix a user: `PROD_SSH_HOST` already contains one, and there is no `PROD_SSH_USER`. `RequestTTY=force` is required because the remote sudoers uses `use_pty`. Read the values with `grep`/`cut`, not `source` (see `scripts/deploy.sh:43-45`). |
| **Deploy Path** | `/opt/nexus-php/` |
| **Deploy Script** | `scripts/deploy/bluegreen-deploy.sh` (canonical production deploy engine) |
| **Legacy Wrapper** | `scripts/safe-deploy.sh` (compatibility shim only; production delegates to blue-green) |
| **Method** | Zero-downtime blue/green switch via Apache route file |

**Preferred: gated deploy from the dev machine.** Run `bash scripts/deploy.sh` — it runs the larastan/PHPStan static-analysis gate first (catches the job-offers class of bug; only NEW findings beyond `phpstan-baseline.neon` block — override a false alarm with `ALLOW_PHPSTAN_FAIL=1`), pushes, **asks GitHub to build the images for that commit** (see the next section), **then blocks until GitHub confirms the pushed commit is fully checked**, runs the blue/green deploy below, and finally **watches production error rates for 30 minutes after the traffic switch** and, once the server's detached post-deploy render has published (`scripts/wait-for-prerender-publish.sh`, bounded), **probes every host as a crawler** (`scripts/check-prerender-delivery.mjs`, non-blocking but loud — until 2026-09-16 it fired seconds after the switch and cried BLANK on snapshots the render had not yet replaced) (`scripts/postdeploy-watch.mjs` — Sentry counts scoped to the new release tag; on a spike it alarms and prints the rollback command, never rolls back itself; skip with `SKIP_POSTDEPLOY_WATCH=1`). The watch needs a Sentry token with `org:read, project:read, event:read` in `.secrets.local/sentry.env` as `SENTRY_AUTH_TOKEN_MONITOR`; without one it reports UNVERIFIED rather than pretending health. The static gate runs locally in the `nexus-php-app` container, so it adds only a couple of minutes and can't break the server-side deploy. The raw steps below still work as a fallback — but they bypass the check gate and the watch.

### 🔴 GitHub builds the images; the server only downloads them (since 22 Dec 2026)

Building the website on the server took it to 8.3 GB of memory in use, against 5.2 GB in a typical hour, and the owner needs a smaller server. Full guide: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#where-the-images-are-built).

- `scripts/deploy.sh` starts `.github/workflows/deploy-images.yml` for the pinned commit and passes the image digests to the engine as `--prebuilt-images`. The workflow is separate from `ci.yml` on purpose: a new job there makes the deploy check refuse.
- 🔴 **Never add a fallback that builds on the server when a download fails.** On a small server that fallback is an outage. `--build-on-server` is the older way and has to be typed; the server refuses it when less than 5,000 MB of memory is free. (A fork pushed to another repository still builds on its own server.)
- 🔴 **The images are public.** Never put a value from a server's `.env` or an untracked file in one. The website is built with stand-ins, and the server fills in its own `.env` values (`scripts/deploy/website-settings/`).
- A new `VITE_` setting goes in three places: `args:` in `compose.bluegreen.yml`, `react-frontend/Dockerfile.bluegreen`, and `scripts/deploy/website-settings/Dockerfile`. `scripts/test/test-website-settings-fill.sh` fails until they agree. After changing a setting in the server's `.env`, deploy a NEW commit: browsers keep the website's files for a year by name, and the names change with the commit.

### 🔴 A green tick is NOT proof the code was checked

`ci.yml` skips whole jobs when its `changes` filter judges an area untouched, and `release-gate` treats a **skipped** need as passing (it fails only on `failure`/`cancelled`). Combined with `cancel-in-progress`, a commit routinely carries a green tick while its PHP suite, React suite, Docker build, E2E and accessibility jobs never ran on it. Example: run `30795897364` on `7277682cd` is green with **11 of 20 jobs skipped**.

`scripts/predeploy-ci-check.sh` is the compensating control at deploy time. Evidence evaluation lives in `scripts/predeploy-ci-verify.mjs`, which uses **result inheritance**: a required check counts as passed if it ran and passed on the exact deploy SHA, **or** on an ancestor commit with none of its watched paths (per `.github/ci-paths.yml`) changed since. A check that *failed* on the newest code it ran against always refuses — the walk never skips past a failure — and skipped/cancelled are never evidence — including a matrix run in which some shards passed but others were cancelled: that run counts for nothing, because the check only passed if every shard did (pinned by `npm run test:predeploy-verify`). It **fails closed** (no `gh`/`node`, not authenticated, no evidence, commit not on `origin/main` ⇒ refuse). `scripts/deploy.sh` calls it with `--trigger`, so a genuinely uncovered commit forces a full run and waits; with the nightly scheduled full run, evidence is normally fresh and deploys verify in seconds.

```bash
bash scripts/predeploy-ci-check.sh            # is HEAD fully checked? (report only)
bash scripts/predeploy-ci-check.sh --trigger  # force a full run only if evidence is missing
```

🔴 Invariants to preserve when touching CI or the verifier:

- `.github/ci-paths.yml` is the **single source of truth** for which paths wake which areas — both `dorny/paths-filter` steps in ci.yml and the verifier read it. Change watch-lists there and only there.
- `workflow_dispatch` **and** `schedule` must genuinely force **every** job (each job's `if:` carries the escape), or the verifier can never reach full coverage and deploys block forever. `docker-verify` and `i18n-drift` needed explicit escapes for this reason.
- A new ci.yml job ⇒ add it to `REQUIRED_JOBS` in `scripts/predeploy-ci-verify.mjs` (an unrecognised job name on the deploy SHA's runs makes it refuse, by design).
- 🔴 **The verifier watches TWO workflows (since 2026-08-17).** `ci.yml` in full, and `platform-contracts.yml` **only for its `Web UK …` jobs** — because `web-uk` is the production accessible frontend serving every accessible hostname (listed in `scripts/uptime-targets.json`), yet its suite/lint/brand/accessibility jobs live there, not in ci.yml. The ci.yml job that used to cover the accessible frontend (`Accessible Frontend Release Gate`) was deleted with Blade on 2026-08-14 and never replaced, so for three days a deploy could ship the accessible frontend unverified. Consequences to preserve: a new `Web UK …` job must be added to `REQUIRED_JOBS` too; every **non**-`Web UK` job in that workflow is deliberately ignored so the ASP.NET track can never gate a Laravel release (the reason is release isolation between two editions, **not** that ASP.NET is paused or optional — it is neither; the exclusion itself stays); and all three `Web UK` jobs in `REQUIRED_JOBS` (`Web UK checks`, `Web UK image builds`, `Web UK authenticated accessibility`) must keep their `workflow_dispatch`/`schedule` escapes, or `--trigger` can never clear a refusal and deploys block forever. `scripts/predeploy-ci-check.sh` dispatches both workflows for the same reason.
- The nightly `schedule` run (cron 03:30 UTC; GitHub queues scheduled runs, so the last ten, 12–21 Dec 2026, actually started between 09:27 and 23:29 UTC) has its **own concurrency group** so it and push runs never cancel each other — keep that when editing `concurrency:`. 🔴 `platform-contracts.yml` sweeps **weekly** (Mondays 04:10 UTC), not nightly. That is fine for the `Web UK` jobs because they also run on every push that touches `web-uk/**`, and path-based inheritance covers the rest — but after a long stretch with no web-uk change, the first deploy may have to force a run.

Emergency override: `ALLOW_UNVERIFIED_DEPLOY=1 bash scripts/deploy.sh` — deliberate, loud, and not for routine use.

```bash
# Step 1: Push code
git push origin main

# Step 2: Deploy with the canonical blue-green engine
source .secrets.local/deploy.env
ssh -i "$PROD_SSH_KEY" -o RequestTTY=force "$PROD_SSH_HOST" \
  "cd /opt/nexus-php && sudo bash scripts/deploy/bluegreen-deploy.sh deploy --detach"

# Step 3: Check progress
source .secrets.local/deploy.env
ssh -i "$PROD_SSH_KEY" -o RequestTTY=force "$PROD_SSH_HOST" \
  "cd /opt/nexus-php && sudo bash scripts/deploy/bluegreen-deploy.sh logs"

# Other modes
sudo bash scripts/deploy/bluegreen-deploy.sh rollback --detach # Rollback to previous color
sudo bash scripts/deploy/bluegreen-deploy.sh status            # Show active color + deploy status
sudo bash scripts/deploy/bluegreen-deploy.sh logs              # Blue-green specific log tail
sudo bash scripts/deploy/bluegreen-deploy.sh logs -f           # Follow blue-green log live
sudo bash scripts/deploy/bluegreen-deploy.sh monitor           # Live monitor dashboard
```

> **ALWAYS use `--detach` for deploys.** Building the images on the server, as Step 2 above does, takes 10+ minutes. Without `--detach`, SSH will timeout part-way.
>
> **How it works on production:** `bluegreen-deploy.sh` prepares and tests the inactive color while the active color keeps serving live traffic. The Apache route file is atomically swapped after smoke checks pass: **zero downtime, no maintenance window.**

### 🔴 Critical Deploy Rules

1. **Blue-green prepares the inactive color** — the live color keeps serving; no maintenance window required
2. **Never build React locally and upload `dist/`, and never publish images from a workstation** — the website is built inside its container image, by GitHub or on the server
3. **Cloudflare cache purge after every deploy** — automated, fires after traffic switch + smoke tests pass
4. **Do not use `safe-deploy.sh quick/full` as the normal production command** — those modes are legacy maintenance-mode fallback paths only

### Container Ownership

**Our containers (production — blue-green):** `nexus-blue-php-app`, `nexus-blue-react`, `nexus-blue-sales`, `nexus-blue-php-queue`, `nexus-blue-php-scheduler`, `nexus-green-php-app`, `nexus-green-react`, `nexus-green-sales`, `nexus-green-php-queue`, `nexus-green-php-scheduler`, `nexus-php-db`, `nexus-php-redis`, `nexus-meilisearch`.

**Legacy single-color containers** (may still exist on first migration): `nexus-php-app`, `nexus-react-prod`, `nexus-sales-site`, `nexus-php-queue`, `nexus-php-scheduler`.

**NEVER touch:** `nexus-frontend-*`, `nexus-civic-*` — they belong to other projects.

🔴 **Corrected 2026-08-10.** `nexus-backend-*` and `nexus-uk-*` were also listed
here as "other projects". They are **not** — they are this platform's own
ASP.NET backend and Web UK frontend, live at
`api.project-nexus.net` and `uk.project-nexus.net`, deployed from the former
`api.project-nexus.net` repository into `/opt/nexus-backend/`. The wording made
every agent refuse to look at the very containers it was asked about.

They are still **not to be deployed, restarted or modified** — but for the real
reasons, which an agent needs to know rather than a false ownership claim:

- The owner declared that repository and its deployment **dead** on 2026-08-10.
  The domains are kept; this repository is the control panel, and how it deploys
  is undesigned work.
- 🔴 The live ASP.NET database has **no successful backup since 2026-03-08**
  (156 consecutive failures), and its app runs `Database.MigrateAsync()` on
  every start. Restarting that container can irreversibly change live data with
  nothing to restore from. See `docs/PLATFORM-MONOREPO.md`.

Read-only inspection is fine and often necessary. Anything that writes, restarts
or redeploys needs explicit owner authorization, as always.

---

## 🔴 Global Maintenance Mode (CRITICAL — CANONICAL METHOD)

**This section documents the ONLY reliable method for putting the entire Project NEXUS platform into maintenance mode. Do NOT improvise, guess, or use alternative approaches. Updated 2026-03-21.**

When maintenance mode is ON, **all tenants across the entire platform** are blocked. Two independent layers enforce this — **BOTH must be toggled together**.

| Layer | Mechanism | Where checked | What it blocks |
|-------|-----------|---------------|---------------|
| **Layer 1: File** | `.maintenance` file in PHP container | `httpdocs/index.php` line 16 (pre-framework) | ALL HTTP traffic except localhost |
| **Layer 2: Database** | `tenant_settings.general.maintenance_mode` | Laravel `CheckMaintenanceMode` middleware + React `TenantShell` | Non-admin API requests + React frontend |

**`scripts/maintenance.sh` controls BOTH layers atomically.** One command toggles both.

```bash
# Enable maintenance mode (file + database, all tenants, immediate)
sudo bash scripts/maintenance.sh on

# Disable maintenance mode (file + database, all tenants, immediate)
sudo bash scripts/maintenance.sh off

# Check both layers' status
sudo bash scripts/maintenance.sh status
```

**Blue-green path (production):** The deploy script does NOT use maintenance mode. The inactive color builds and tests while the live color keeps serving.

**Migrations run automatically.** As of 2026-05-03, `bluegreen-deploy.sh deploy` runs `php artisan migrate --force` against the new color before the traffic switch. Pass `--no-migrate` only for emergency rollback deploys.

**NEVER toggle only one layer.** Always use `maintenance.sh` which handles both.

---

## Database & Migrations

- Before writing code that queries tables, verify actual column names via schema inspection — do not assume.
- When generating migrations, check for FK column type consistency (signed vs unsigned int) against referenced tables.
- Use current Laravel 12 migration APIs; avoid deprecated patterns.

### 🔴 `catch (\Throwable)` hides schema mismatches — the gate is the compensating control

This codebase wraps method bodies in `catch (\Throwable)` as a matter of course:
**2,882 occurrences across 540 files in `app/`, 350 of which return a falsy
default** (`null`, `false`, `[]`, `0`) from the catch. That is an established
idiom here, not a smell to be stamped out — but it has one specific, expensive
consequence you must account for.

**A query against a column that does not exist becomes a plausible return value.**
`GroupModerationService` wrote `updated_at`, `moderated_at` and `action_taken` to
`group_content_flags`, whose real columns are `resolved_at` and
`moderation_action`. Every write threw. `flagContent()` returned `null`,
`moderateContent()` returned `false`, `getModerationHistory()` returned `[]` — all
of which read as "nothing to do" rather than "broken". It went unnoticed from
2026-03-20 to 2026-07-30, and the tests covering those paths asserted the
swallowed value. PHPStan cannot see it; it does not know the schema.

Two consequences for how you work:

- **When auditing a service whose methods each swallow `Throwable`, assume nothing
  works until you have proven otherwise.** A green test and a plausible return
  value are not evidence.
- **Do not add a `catch (\Throwable)` whose only effect is to convert a schema or
  contract error into a success-shaped value.** If the caller cannot distinguish
  "no rows" from "the query is invalid", log at `error` and re-throw, or return a
  result type that says which happened.

The compensating control is `npm run check:db-columns`
(`scripts/check-db-column-references.mjs`), **BLOCKING** in the Migration Safety
Gate. It parses the committed schema dump — no database, so it cannot pass
vacuously on a runner with different env config — and fails when PHP writes a
column or table that does not exist. Pre-existing problems are tracked in
`.github/db-column-reference-baseline.json`, shrink-only and enforced in both
directions: an entry that no longer occurs also fails, so a fix cannot land
without removing its entry. It checks the ~8,400 places where both the table and
the column are literal; `where()`/`orderBy()`/`select()` are deliberately out of
scope because they can name a joined table's column.

🔴 The provenance is worth knowing: commit `de2e48396` (2026-03-20, "add missing
service methods") wrote **15 services against an imagined schema**. Anything that
commit touched deserves a column-level check before you trust it.

### Schema Dump (for fresh database setup)

`database/schema/mysql-schema.sql` contains the **full database schema** plus `laravel_migrations` table data. This is committed to git so new contributors can set up a working database with:

```bash
docker compose up -d
docker exec nexus-php-app php artisan migrate   # loads schema dump + runs any newer migrations
```

**Keeping it current:** To refresh manually:

```bash
bash scripts/refresh-schema-dump.sh             # local Docker
bash scripts/refresh-schema-dump.sh --production # on production server
```

After refreshing, **commit the updated `database/schema/mysql-schema.sql` to git**.

### Laravel Migrations (primary system)

New schema changes go in `database/migrations/` using standard Laravel migrations (`php artisan make:migration`). Use `Schema::hasTable()` / `Schema::hasColumn()` guards for idempotency.

### 🔴 Changing an existing column: append, and prove it is instant

Blue/green shares **one database**. A migration runs while the other colour is
still serving live traffic, so a column change that rebuilds a table locks the
site that is currently up. `scripts/deploy/phases/check-migration-safety.sh`
blocks the deploy for exactly this reason, and it is BLOCKING.

Two rules make such a change safe, and they only work together:

1. **Add new values at the END of an enum/set, never in the middle.** Appending
   is a metadata-only edit. Inserting renumbers every value after it, which
   forces a full table rebuild.
2. **Spell out `ALGORITHM=INSTANT, LOCK=NONE`.** This is the part that turns a
   claim into a guarantee: MariaDB *refuses* the statement if it cannot honour
   it, so the migration can never silently degrade into a locking rebuild.

```php
// Safe: appended, and the server enforces the promise.
DB::statement(
    "ALTER TABLE `achievement_campaigns` MODIFY `status`
     ENUM('draft','scheduled','running','completed','cancelled','paused')
     NOT NULL DEFAULT 'draft', ALGORITHM=INSTANT, LOCK=NONE"
);
```

Measured on MariaDB 10.11.18 (this platform's version), 2026-08-29:

| Statement | Result |
|---|---|
| value appended at the end, `ALGORITHM=INSTANT` | accepted — instant, no rebuild |
| value inserted mid-list, `ALGORITHM=INSTANT` | `ERROR 1846` *Cannot change column type. Try ALGORITHM=COPY* |

A statement written this way passes the safety gate without an override. Any
raw `ALTER … MODIFY/CHANGE/DROP/RENAME` **without** the clause is still
blocked, and so is `->change()` — Laravel's schema builder gives you no way to
demand `INSTANT`, so it can prove nothing. Both directions are pinned by
`bash scripts/test/test-migration-safety-gate.sh`; run it after touching the gate.

🔴 **If the gate does block you, do not reach for the override reflexively.**
`DEPLOY_ALLOW_DESTRUCTIVE_MIGRATION=1` is correct only when you have checked
the real cost on production — start with the table's **row count**, because on
an empty or tiny table a rebuild is free and maintenance mode would be a
self-inflicted outage. Record what you checked. 🔴 `scripts/deploy.sh` does not
pass that variable through its ssh line, so an override has to be run as the
server command directly — which also **skips deploy.sh step 5, the 30-minute
post-deploy error watch**. Run `node scripts/postdeploy-watch.mjs` by hand
afterwards, or the deploy goes unwatched.

🔴 **Never edit a migration that has already run in production.** Laravel will
not re-run it, so production does not change — but a fresh database built from
the migrations then gets a different schema from the live one. Fix it forward
with a new migration, or leave it alone.

### Legacy SQL Migrations

Located in `/migrations/` with timestamp naming. **Do not add new legacy SQL migrations** — use Laravel migrations instead.

### 🔴 Running migrations on production — CORRECT METHOD

**Laravel migrations (preferred):**
```bash
source .secrets.local/deploy.env
ssh -i "$PROD_SSH_KEY" -o RequestTTY=force "$PROD_SSH_HOST" \
    "sudo docker exec nexus-php-app php artisan migrate --force"
```

**Legacy SQL migrations (if needed):**
Use the checked-in wrappers below. Do not publish production hostnames, database credentials, or copied one-off shell snippets in documentation.

**Why `-o RequestTTY=force`?** Sudoers has `use_pty` — sudo refuses without a terminal. `-t` and `-tt` fail when stdin isn't a TTY. `-o RequestTTY=force` is the only flag that works.

**After running migrations, refresh the schema dump:**
```bash
bash scripts/refresh-schema-dump.sh
# Then commit the updated database/schema/mysql-schema.sql
```

### Migration workflow (Makefile wrappers)

Prefer the checked-in wrappers for raw SQL migrations:
- `make migrate FILE=...`
- `make migrate-dry FILE=...`
- `make migrate-prod FILE=...`
- `make migrate-prod-dry FILE=...`
- `make drift-check`

---

## Regression Prevention

(The standalone regression-prevention doc has been retired; the layers are summarised below.)

**5 layers:** Staged-PHP-test pre-commit hook (`scripts/git-hooks/pre-commit`, installed manually via `bash scripts/git-hooks/install-hooks.sh`) → CI pipeline (stages 0–8 in `.github/workflows/ci.yml`) → PR enforcement → Zod runtime validation (dev only) → Local scripts + deploy rules.

🔴 There is **no Husky and no lint-staged in this repo's root** (no `.husky/` directory, no `prepare` script, neither package in `package.json` — they exist only inside the `mobile/` subproject) and **no pre-push hook**. `scripts/pre-push-checks.sh` is a manual bundle and must not be wired into `.husky/pre-push` without an explicit instruction. Do not assume any local gate other than the pre-commit hook (credential scan + staged PHP tests) — CI is the authoritative net.

### Mandatory Rules (NEVER SKIP)

1. **`--no-cache` on production builds**
2. **Restart `nexus-php-app` after PHP deploys** (OPCache)
3. **Never double-unwrap** — `response.data` IS the final data
4. **Every DELETE/UPDATE must include `AND tenant_id = ?`** on tenant-scoped tables
5. **Dockerfile limits must match** between `Dockerfile` and `Dockerfile.prod`
6. **Fix PRs must explain Root Cause + Prevention** — enforced by CI

---

## Common Tasks

### Add a New API Endpoint

1. Create controller in `app/Http/Controllers/Api/`
2. Add route in `routes/api.php`
3. Add tests in `tests/Laravel/Feature/Controllers/`

### Add a New Service

1. Create in `app/Services/` (scope by tenant — see existing services)
2. Always scope by tenant — follow existing services
3. Add unit tests

### Add a New Page (React Frontend)

1. Create page in `react-frontend/src/pages/`
2. Use HeroUI + Tailwind CSS — see [react-frontend/CLAUDE.md](react-frontend/CLAUDE.md)
3. Add the route in `react-frontend/src/routes/AppRoutes.tsx` with `FeatureGate` if needed (`src/App.tsx` holds only providers and one catch-all route; public routes go in `PublicAppRoutes.tsx`, auth routes in `AuthRoutes.tsx`, admin routes in `src/admin/routes.tsx`)
4. Add `usePageTitle()` hook
5. Use `tenantPath()` for internal links

### Add a Database Migration

1. Create migration: `php artisan make:migration add_foo_to_bar_table`
2. Use `Schema::hasTable()` / `Schema::hasColumn()` guards for idempotency
3. Run locally: `docker exec nexus-php-app php artisan migrate`
4. Refresh schema dump: `bash scripts/refresh-schema-dump.sh`
5. Commit both the migration file AND the updated `database/schema/mysql-schema.sql`

---

## Security Checklist

- [ ] Prepared statements (never concatenate SQL)
- [ ] CSRF tokens on forms
- [ ] Scope all queries by `tenant_id`
- [ ] `htmlspecialchars()` for output
- [ ] Rate limit auth endpoints
- [ ] Validate/sanitize all input
- [ ] Never expose internal errors

## Accessibility (WCAG 2.1 AA)

Minimum 4.5:1 contrast, focus indicators, semantic HTML, ARIA labels, keyboard navigation, screen reader support. HeroUI provides built-in accessibility props.

## Environment Variables

Key `.env` variables (never commit — repo is PUBLIC):

```
DB_HOST, DB_NAME, DB_USER, DB_PASS
PUSHER_APP_ID, PUSHER_KEY, PUSHER_SECRET
USE_GMAIL_API, GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REFRESH_TOKEN
OPENAI_API_KEY
```

---

## Useful Commands

```bash
# React Frontend
npm run dev:frontend                # Native Vite dev server (localhost:5173)
npm run build                       # Production build
npm test                            # Vitest
npm run lint                        # TypeScript check

# PHP Backend
vendor/bin/phpunit                  # All tests
php tests/run-api-tests.php         # API tests

# Database
docker exec nexus-php-app php artisan migrate  # Run migrations (local)
bash scripts/refresh-schema-dump.sh            # Refresh schema dump after migrations
php scripts/backup_database.php                # Backup

# Maintenance Mode (run on Azure VM via SSH)
sudo bash scripts/maintenance.sh on         # Enable (all tenants, immediate)
sudo bash scripts/maintenance.sh off        # Disable (platform goes live)
sudo bash scripts/maintenance.sh status     # Check current status

# Deploy (run on Azure VM via SSH) — ALWAYS use --detach to survive SSH disconnects
sudo bash scripts/deploy/bluegreen-deploy.sh deploy --detach   # Zero-downtime production deploy
sudo bash scripts/deploy/bluegreen-deploy.sh rollback --detach # Rollback to previous color
sudo bash scripts/deploy/bluegreen-deploy.sh status            # Show active color + deploy status
sudo bash scripts/deploy/bluegreen-deploy.sh logs              # Tail blue-green deploy log
sudo bash scripts/deploy/bluegreen-deploy.sh logs -f           # Follow blue-green log live
sudo bash scripts/deploy/bluegreen-deploy.sh monitor           # Live deploy dashboard
bash scripts/purge-cloudflare-cache.sh                         # Cache purge only

# Meilisearch — re-sync search index (run from LOCAL machine via SSH)
# scripts/ is NOT volume-mounted in the PHP container, so must docker cp before exec
# Run after: bulk listing imports, data migrations, or any Meilisearch data loss
source .secrets.local/deploy.env
ssh -i "$PROD_SSH_KEY" -o RequestTTY=force "$PROD_SSH_HOST" \
  "sudo docker exec nexus-php-app mkdir -p /var/www/html/scripts && \
   sudo docker cp /opt/nexus-php/scripts/sync_search_index.php \
     nexus-php-app:/var/www/html/scripts/sync_search_index.php && \
   sudo docker exec nexus-php-app php scripts/sync_search_index.php --all-tenants"

# Backup (full project snapshot to private repo)
# See BACKUP.md for full documentation
git checkout full-backup                    # Switch to backup branch
git merge main --no-edit                    # Merge latest source
# (swap .gitignore to minimal version — see BACKUP.md)
git add -A && git commit --no-verify -m "chore: backup snapshot $(date +%Y-%m-%d)"
git checkout main                           # Switch back
git push backup full-backup                 # Push ONLY when user says to

# Prerender operations
sudo bash scripts/prerender-tenants.sh --force              # Re-render everything
sudo bash scripts/prerender-tenants.sh --tenant hour-timebank  # Re-render one tenant
sudo bash scripts/prerender-tenants.sh --routes /about,/blog   # Re-render specific routes
sudo docker stop nexus-prerender-worker                        # Stop a stuck worker
```

> 🔴 **Path note for the generated HeroUI docs index below.** Its `root: ./.heroui-docs/react` resolves from `react-frontend/`, not from the repo root where this file lives — the tree is at `react-frontend/.heroui-docs/react/`. Repo-root `.heroui-docs/` holds only `migration/`. The directory is gitignored (`.gitignore:325`), so it is machine-local; regenerate with `heroui agents-md --react` from `react-frontend/` if it is missing.

<!-- HEROUI-REACT-AGENTS-MD-START -->
[HeroUI React v3 Docs Index]|root: ./.heroui-docs/react|STOP. What you remember about HeroUI React v3 is WRONG for this project. Always search docs and read before any task.|If docs missing, run this command first: heroui agents-md --react --output ../AGENTS.md|.:{components\(buttons)\button-group.mdx,components\(buttons)\button.mdx,components\(buttons)\close-button.mdx,components\(buttons)\toggle-button-group.mdx,components\(buttons)\toggle-button.mdx,components\(collections)\dropdown.mdx,components\(collections)\list-box.mdx,components\(collections)\tag-group.mdx,components\(colors)\color-area.mdx,components\(colors)\color-field.mdx,components\(colors)\color-picker.mdx,components\(colors)\color-slider.mdx,components\(colors)\color-swatch-picker.mdx,components\(colors)\color-swatch.mdx,components\(controls)\slider.mdx,components\(controls)\switch.mdx,components\(data-display)\badge.mdx,components\(data-display)\chip.mdx,components\(data-display)\table.mdx,components\(date-and-time)\calendar.mdx,components\(date-and-time)\date-field.mdx,components\(date-and-time)\date-picker.mdx,components\(date-and-time)\date-range-picker.mdx,components\(date-and-time)\range-calendar.mdx,components\(date-and-time)\time-field.mdx,components\(feedback)\alert.mdx,components\(feedback)\meter.mdx,components\(feedback)\progress-bar.mdx,components\(feedback)\progress-circle.mdx,components\(feedback)\skeleton.mdx,components\(feedback)\spinner.mdx,components\(forms)\checkbox-group.mdx,components\(forms)\checkbox.mdx,components\(forms)\description.mdx,components\(forms)\error-message.mdx,components\(forms)\field-error.mdx,components\(forms)\fieldset.mdx,components\(forms)\form.mdx,components\(forms)\input-group.mdx,components\(forms)\input-otp.mdx,components\(forms)\input.mdx,components\(forms)\label.mdx,components\(forms)\number-field.mdx,components\(forms)\radio-group.mdx,components\(forms)\search-field.mdx,components\(forms)\text-area.mdx,components\(forms)\text-field.mdx,components\(layout)\card.mdx,components\(layout)\separator.mdx,components\(layout)\surface.mdx,components\(layout)\toolbar.mdx,components\(media)\avatar.mdx,components\(navigation)\accordion.mdx,components\(navigation)\breadcrumbs.mdx,components\(navigation)\disclosure-group.mdx,components\(navigation)\disclosure.mdx,components\(navigation)\link.mdx,components\(navigation)\pagination.mdx,components\(navigation)\tabs.mdx,components\(overlays)\alert-dialog.mdx,components\(overlays)\drawer.mdx,components\(overlays)\modal.mdx,components\(overlays)\popover.mdx,components\(overlays)\toast.mdx,components\(overlays)\tooltip.mdx,components\(pickers)\autocomplete.mdx,components\(pickers)\combo-box.mdx,components\(pickers)\select.mdx,components\(typography)\kbd.mdx,components\(typography)\typography.mdx,components\(utilities)\scroll-shadow.mdx,components\index.mdx,getting-started\(handbook)\animation.mdx,getting-started\(handbook)\colors.mdx,getting-started\(handbook)\composition.mdx,getting-started\(handbook)\styling.mdx,getting-started\(handbook)\theming.mdx,getting-started\(overview)\cli.mdx,getting-started\(overview)\design-principles.mdx,getting-started\(overview)\frameworks.mdx,getting-started\(overview)\quick-start.mdx,getting-started\(ui-for-agents)\agent-skills.mdx,getting-started\(ui-for-agents)\agents-md.mdx,getting-started\(ui-for-agents)\llms-txt.mdx,getting-started\(ui-for-agents)\mcp-server.mdx,getting-started\index.mdx,releases\index.mdx,releases\v3-0-0-alpha-32.mdx,releases\v3-0-0-alpha-33.mdx,releases\v3-0-0-alpha-34.mdx,releases\v3-0-0-alpha-35.mdx,releases\v3-0-0-beta-1.mdx,releases\v3-0-0-beta-2.mdx,releases\v3-0-0-beta-3.mdx,releases\v3-0-0-beta-4.mdx,releases\v3-0-0-beta-6.mdx,releases\v3-0-0-beta-7.mdx,releases\v3-0-0-beta-8.mdx,releases\v3-0-0-rc-1.mdx,releases\v3-0-0.mdx,releases\v3-0-2.mdx,releases\v3-0-3.mdx,releases\v3-0-4.mdx,releases\v3-0-5.mdx}|demos/.:{accordion\basic.tsx,accordion\controlled.tsx,accordion\custom-indicator.tsx,accordion\custom-render-function.tsx,accordion\custom-styles.tsx,accordion\disabled.tsx,accordion\faq.tsx,accordion\multiple.tsx,accordion\surface.tsx,accordion\without-separator.tsx,alert-dialog\backdrop-variants.tsx,alert-dialog\close-methods.tsx,alert-dialog\controlled.tsx,alert-dialog\custom-animations.tsx,alert-dialog\custom-backdrop.tsx,alert-dialog\custom-icon.tsx,alert-dialog\custom-portal.tsx,alert-dialog\custom-trigger.tsx,alert-dialog\default.tsx,alert-dialog\dismiss-behavior.tsx,alert-dialog\placements.tsx,alert-dialog\sizes.tsx,alert-dialog\statuses.tsx,alert-dialog\with-close-button.tsx,alert\basic.tsx,autocomplete\allows-empty-collection.tsx,autocomplete\asynchronous-filtering.tsx,autocomplete\controlled-open-state.tsx,autocomplete\controlled.tsx,autocomplete\custom-indicator.tsx,autocomplete\default.tsx,autocomplete\disabled.tsx,autocomplete\email-recipients.tsx,autocomplete\full-width.tsx,autocomplete\location-search.tsx,autocomplete\multiple-select.tsx,autocomplete\required.tsx,autocomplete\single-select.tsx,autocomplete\tag-group-selection.tsx,autocomplete\user-selection-multiple.tsx,autocomplete\user-selection.tsx,autocomplete\variants.tsx,autocomplete\with-description.tsx,autocomplete\with-disabled-options.tsx,autocomplete\with-sections.tsx,avatar\basic.tsx,avatar\colors.tsx,avatar\custom-styles.tsx,avatar\fallback.tsx,avatar\group.tsx,avatar\sizes.tsx,avatar\variants.tsx,badge\basic.tsx,badge\colors.tsx,badge\dot.tsx,badge\placements.tsx,badge\sizes.tsx,badge\variants.tsx,badge\with-content.tsx,breadcrumbs\basic.tsx,breadcrumbs\custom-render-function.tsx,breadcrumbs\custom-separator.tsx,breadcrumbs\disabled.tsx,breadcrumbs\level-2.tsx,breadcrumbs\level-3.tsx,button-group\basic.tsx,button-group\disabled.tsx,button-group\full-width.tsx,button-group\orientation.tsx,button-group\sizes.tsx,button-group\variants.tsx,button-group\with-icons.tsx,button-group\without-separator.tsx,button\basic.tsx,button\custom-render-function.tsx,button\custom-variants.tsx,button\disabled.tsx,button\full-width.tsx,button\icon-only.tsx,button\loading-state.tsx,button\loading.tsx,button\outline-variant.tsx,button\ripple-effect.tsx,button\sizes.tsx,button\social.tsx,button\variants.tsx,button\with-icons.tsx,calendar\basic.tsx,calendar\booking-calendar.tsx,calendar\controlled.tsx,calendar\custom-icons.tsx,calendar\custom-styles.tsx,calendar\default-value.tsx,calendar\disabled.tsx,calendar\focused-value.tsx,calendar\international-calendar.tsx,calendar\min-max-dates.tsx,calendar\multiple-months.tsx,calendar\read-only.tsx,calendar\unavailable-dates.tsx,calendar\with-indicators.tsx,calendar\year-picker.tsx,card\default.tsx,card\horizontal.tsx,card\variants.tsx,card\with-avatar.tsx,card\with-form.tsx,card\with-images.tsx,checkbox-group\basic.tsx,checkbox-group\controlled.tsx,checkbox-group\custom-render-function.tsx,checkbox-group\disabled.tsx,checkbox-group\features-and-addons.tsx,checkbox-group\indeterminate.tsx,checkbox-group\on-surface.tsx,checkbox-group\validation.tsx,checkbox-group\with-custom-indicator.tsx,checkbox\basic.tsx,checkbox\controlled.tsx,checkbox\custom-indicator.tsx,checkbox\custom-render-function.tsx,checkbox\custom-styles.tsx,checkbox\default-selected.tsx,checkbox\disabled.tsx,checkbox\form.tsx,checkbox\full-rounded.tsx,checkbox\indeterminate.tsx,checkbox\invalid.tsx,checkbox\render-props.tsx,checkbox\variants.tsx,checkbox\with-description.tsx,checkbox\with-label.tsx,chip\basic.tsx,chip\statuses.tsx,chip\variants.tsx,chip\with-icon.tsx,close-button\default.tsx,close-button\interactive.tsx,close-button\variants.tsx,close-button\with-custom-icon.tsx,color-area\basic.tsx,color-area\controlled.tsx,color-area\custom-render-function.tsx,color-area\disabled.tsx,color-area\space-and-channels.tsx,color-area\with-dots.tsx,color-field\basic.tsx,color-field\channel-editing.tsx,color-field\controlled.tsx,color-field\custom-render-function.tsx,color-field\disabled.tsx,color-field\form-example.tsx,color-field\full-width.tsx,color-field\invalid.tsx,color-field\on-surface.tsx,color-field\required.tsx,color-field\variants.tsx,color-field\with-description.tsx,color-picker\basic.tsx,color-picker\controlled.tsx,color-picker\with-fields.tsx,color-picker\with-sliders.tsx,color-picker\with-swatches.tsx,color-slider\alpha-channel.tsx,color-slider\basic.tsx,color-slider\channels.tsx,color-slider\controlled.tsx,color-slider\custom-render-function.tsx,color-slider\disabled.tsx,color-slider\rgb-channels.tsx,color-slider\vertical.tsx,color-swatch-picker\basic.tsx,color-swatch-picker\controlled.tsx,color-swatch-picker\custom-indicator.tsx,color-swatch-picker\custom-render-function.tsx,color-swatch-picker\default-value.tsx,color-swatch-picker\disabled.tsx,color-swatch-picker\sizes.tsx,color-swatch-picker\stack-layout.tsx,color-swatch-picker\variants.tsx,color-swatch\accessibility.tsx,color-swatch\basic.tsx,color-swatch\custom-render-function.tsx,color-swatch\custom-styles.tsx,color-swatch\shapes.tsx,color-swatch\sizes.tsx,color-swatch\transparency.tsx,combo-box\allows-custom-value.tsx,combo-box\asynchronous-loading.tsx,combo-box\controlled-input-value.tsx,combo-box\controlled.tsx,combo-box\custom-filtering.tsx,combo-box\custom-indicator.tsx,combo-box\custom-render-function.tsx,combo-box\custom-value.tsx,combo-box\default-selected-key.tsx,combo-box\default.tsx,combo-box\disabled.tsx,combo-box\full-width.tsx,combo-box\menu-trigger.tsx,combo-box\on-surface.tsx,combo-box\required.tsx,combo-box\with-description.tsx,combo-box\with-disabled-options.tsx,combo-box\with-sections.tsx,date-field\basic.tsx,date-field\controlled.tsx,date-field\custom-render-function.tsx,date-field\disabled.tsx,date-field\form-example.tsx,date-field\full-width.tsx,date-field\granularity.tsx,date-field\invalid.tsx,date-field\on-surface.tsx,date-field\required.tsx,date-field\variants.tsx,date-field\with-description.tsx,date-field\with-prefix-and-suffix.tsx,date-field\with-prefix-icon.tsx,date-field\with-suffix-icon.tsx,date-field\with-validation.tsx,date-picker\basic.tsx,date-picker\controlled.tsx,date-picker\custom-render-function.tsx,date-picker\disabled.tsx,date-picker\form-example.tsx,date-picker\format-options-no-ssr.tsx,date-picker\format-options.tsx,date-picker\international-calendar.tsx,date-picker\with-custom-indicator.tsx,date-picker\with-validation.tsx,date-range-picker\basic.tsx,date-range-picker\controlled.tsx,date-range-picker\custom-render-function.tsx,date-range-picker\disabled.tsx,date-range-picker\form-example.tsx,date-range-picker\format-options-no-ssr.tsx,date-range-picker\format-options.tsx,date-range-picker\input-container.tsx,date-range-picker\international-calendar.tsx,date-range-picker\with-custom-indicator.tsx,date-range-picker\with-validation.tsx,description\basic.tsx,disclosure-group\basic.tsx,disclosure-group\controlled.tsx,disclosure\basic.tsx,disclosure\custom-render-function.tsx,drawer\backdrop-variants.tsx,drawer\basic.tsx,drawer\controlled.tsx,drawer\navigation.tsx,drawer\non-dismissable.tsx,drawer\placements.tsx,drawer\scrollable-content.tsx,drawer\with-form.tsx,dropdown\controlled-open-state.tsx,dropdown\controlled.tsx,dropdown\custom-trigger.tsx,dropdown\default.tsx,dropdown\long-press-trigger.tsx,dropdown\single-with-custom-indicator.tsx,dropdown\with-custom-submenu-indicator.tsx,dropdown\with-descriptions.tsx,dropdown\with-disabled-items.tsx,dropdown\with-icons.tsx,dropdown\with-keyboard-shortcuts.tsx,dropdown\with-multiple-selection.tsx,dropdown\with-section-level-selection.tsx,dropdown\with-sections.tsx,dropdown\with-single-selection.tsx,dropdown\with-submenus.tsx,error-message\basic.tsx,error-message\with-tag-group.tsx,field-error\basic.tsx,fieldset\basic.tsx,fieldset\on-surface.tsx,form\basic.tsx,form\custom-render-function.tsx,input-group\default.tsx,input-group\disabled.tsx,input-group\full-width.tsx,input-group\invalid.tsx,input-group\on-surface.tsx,input-group\password-with-toggle.tsx,input-group\required.tsx,input-group\variants.tsx,input-group\with-badge-suffix.tsx,input-group\with-copy-suffix.tsx,input-group\with-icon-prefix-and-copy-suffix.tsx,input-group\with-icon-prefix-and-text-suffix.tsx,input-group\with-keyboard-shortcut.tsx,input-group\with-loading-suffix.tsx,input-group\with-prefix-and-suffix.tsx,input-group\with-prefix-icon.tsx,input-group\with-suffix-icon.tsx,input-group\with-text-prefix.tsx,input-group\with-text-suffix.tsx,input-group\with-textarea.tsx,input-otp\basic.tsx,input-otp\controlled.tsx,input-otp\disabled.tsx,input-otp\form-example.tsx,input-otp\four-digits.tsx,input-otp\on-complete.tsx,input-otp\on-surface.tsx,input-otp\variants.tsx,input-otp\with-pattern.tsx,input-otp\with-validation.tsx,input\basic.tsx,input\controlled.tsx,input\full-width.tsx,input\on-surface.tsx,input\types.tsx,input\variants.tsx,kbd\basic.tsx,kbd\inline.tsx,kbd\instructional.tsx,kbd\navigation.tsx,kbd\special.tsx,kbd\variants.tsx,label\basic.tsx,link\basic.tsx,link\custom-icon.tsx,link\custom-render-function.tsx,link\icon-placement.tsx,link\underline-and-offset.tsx,link\underline-offset.tsx,link\underline-variants.tsx,list-box\controlled.tsx,list-box\custom-check-icon.tsx,list-box\custom-render-function.tsx,list-box\default.tsx,list-box\multi-select.tsx,list-box\virtualization.tsx,list-box\with-disabled-items.tsx,list-box\with-sections.tsx,meter\basic.tsx,meter\colors.tsx,meter\custom-value.tsx,meter\sizes.tsx,meter\without-label.tsx,modal\backdrop-variants.tsx,modal\close-methods.tsx,modal\controlled.tsx,modal\custom-animations.tsx,modal\custom-backdrop.tsx,modal\custom-portal.tsx,modal\custom-trigger.tsx,modal\default.tsx,modal\dismiss-behavior.tsx,modal\placements.tsx,modal\scroll-comparison.tsx,modal\sizes.tsx,modal\with-form.tsx,number-field\basic.tsx,number-field\controlled.tsx,number-field\custom-icons.tsx,number-field\custom-render-function.tsx,number-field\disabled.tsx,number-field\form-example.tsx,number-field\full-width.tsx,number-field\on-surface.tsx,number-field\required.tsx,number-field\validation.tsx,number-field\variants.tsx,number-field\with-chevrons.tsx,number-field\with-description.tsx,number-field\with-format-options.tsx,number-field\with-step.tsx,number-field\with-validation.tsx,pagination\basic.tsx,pagination\controlled.tsx,pagination\custom-icons.tsx,pagination\disabled.tsx,pagination\simple-prev-next.tsx,pagination\sizes.tsx,pagination\with-ellipsis.tsx,pagination\with-summary.tsx,popover\basic.tsx,popover\custom-render-function.tsx,popover\interactive.tsx,popover\placement.tsx,popover\with-arrow.tsx,progress-bar\basic.tsx,progress-bar\colors.tsx,progress-bar\custom-value.tsx,progress-bar\indeterminate.tsx,progress-bar\sizes.tsx,progress-bar\without-label.tsx,progress-circle\basic.tsx,progress-circle\colors.tsx,progress-circle\custom-svg.tsx,progress-circle\indeterminate.tsx,progress-circle\sizes.tsx,progress-circle\with-label.tsx,radio-group\basic.tsx,radio-group\controlled.tsx,radio-group\custom-indicator.tsx,radio-group\custom-render-function.tsx,radio-group\delivery-and-payment.tsx,radio-group\disabled.tsx,radio-group\horizontal.tsx,radio-group\on-surface.tsx,radio-group\uncontrolled.tsx,radio-group\validation.tsx,radio-group\variants.tsx,range-calendar\allows-non-contiguous-ranges.tsx,range-calendar\basic.tsx,range-calendar\booking-calendar.tsx,range-calendar\controlled.tsx,range-calendar\default-value.tsx,range-calendar\disabled.tsx,range-calendar\focused-value.tsx,range-calendar\international-calendar.tsx,range-calendar\invalid.tsx,range-calendar\min-max-dates.tsx,range-calendar\multiple-months.tsx,range-calendar\read-only.tsx,range-calendar\three-months.tsx,range-calendar\unavailable-dates.tsx,range-calendar\with-indicators.tsx,range-calendar\year-picker.tsx,scroll-shadow\custom-size.tsx,scroll-shadow\default.tsx,scroll-shadow\hide-scroll-bar.tsx,scroll-shadow\orientation.tsx,scroll-shadow\visibility-change.tsx,scroll-shadow\with-card.tsx,search-field\basic.tsx,search-field\controlled.tsx,search-field\custom-icons.tsx,search-field\custom-render-function.tsx,search-field\disabled.tsx,search-field\form-example.tsx,search-field\full-width.tsx,search-field\on-surface.tsx,search-field\required.tsx,search-field\validation.tsx,search-field\variants.tsx,search-field\with-description.tsx,search-field\with-keyboard-shortcut.tsx,search-field\with-validation.tsx,select\asynchronous-loading.tsx,select\controlled-multiple.tsx,select\controlled-open-state.tsx,select\controlled.tsx,select\custom-indicator.tsx,select\custom-render-function.tsx,select\custom-value-multiple.tsx,select\custom-value.tsx,select\default.tsx,select\disabled.tsx,select\full-width.tsx,select\multiple-select.tsx,select\on-surface.tsx,select\required.tsx,select\variants.tsx,select\with-description.tsx,select\with-disabled-options.tsx,select\with-sections.tsx,separator\basic.tsx,separator\custom-render-function.tsx,separator\manual-variant-override.tsx,separator\variants.tsx,separator\vertical.tsx,separator\with-content.tsx,separator\with-surface.tsx,skeleton\animation-types.tsx,skeleton\basic.tsx,skeleton\card.tsx,skeleton\grid.tsx,skeleton\list.tsx,skeleton\single-shimmer.tsx,skeleton\text-content.tsx,skeleton\user-profile.tsx,slider\custom-render-function.tsx,slider\default.tsx,slider\disabled.tsx,slider\range.tsx,slider\vertical.tsx,spinner\basic.tsx,spinner\colors.tsx,spinner\sizes.tsx,surface\variants.tsx,switch\basic.tsx,switch\controlled.tsx,switch\custom-render-function.tsx,switch\custom-styles.tsx,switch\default-selected.tsx,switch\disabled.tsx,switch\form.tsx,switch\group-horizontal.tsx,switch\group.tsx,switch\label-position.tsx,switch\render-props.tsx,switch\sizes.tsx,switch\with-description.tsx,switch\with-icons.tsx,switch\without-label.tsx,table\async-loading.tsx,table\basic.tsx,table\column-resizing.tsx,table\custom-cells.tsx,table\empty-state.tsx,table\expandable-rows.tsx,table\pagination.tsx,table\secondary-variant.tsx,table\selection.tsx,table\sorting.tsx,table\tanstack-table.tsx,table\virtualization.tsx,tabs\basic.tsx,tabs\custom-render-function.tsx,tabs\custom-styles.tsx,tabs\disabled.tsx,tabs\secondary-vertical.tsx,tabs\secondary.tsx,tabs\vertical.tsx,tabs\with-separator.tsx,tag-group\basic.tsx,tag-group\controlled.tsx,tag-group\custom-render-function.tsx,tag-group\disabled.tsx,tag-group\selection-modes.tsx,tag-group\sizes.tsx,tag-group\variants.tsx,tag-group\with-error-message.tsx,tag-group\with-list-data.tsx,tag-group\with-prefix.tsx,tag-group\with-remove-button.tsx,textarea\basic.tsx,textarea\controlled.tsx,textarea\full-width.tsx,textarea\on-surface.tsx,textarea\rows.tsx,textarea\variants.tsx,textfield\basic.tsx,textfield\controlled.tsx,textfield\custom-render-function.tsx,textfield\disabled.tsx,textfield\full-width.tsx,textfield\input-types.tsx,textfield\on-surface.tsx,textfield\required.tsx,textfield\textarea.tsx,textfield\validation.tsx,textfield\with-description.tsx,textfield\with-error.tsx,time-field\basic.tsx,time-field\controlled.tsx,time-field\custom-render-function.tsx,time-field\disabled.tsx,time-field\form-example.tsx,time-field\full-width.tsx,time-field\invalid.tsx,time-field\on-surface.tsx,time-field\required.tsx,time-field\with-description.tsx,time-field\with-prefix-and-suffix.tsx,time-field\with-prefix-icon.tsx,time-field\with-suffix-icon.tsx,time-field\with-validation.tsx,toast\callbacks.tsx,toast\custom-indicator.tsx,toast\custom-queue.tsx,toast\custom-toast.tsx,toast\default.tsx,toast\placements.tsx,toast\promise.tsx,toast\simple.tsx,toast\variants.tsx,toggle-button-group\attached.tsx,toggle-button-group\basic.tsx,toggle-button-group\controlled.tsx,toggle-button-group\disabled.tsx,toggle-button-group\full-width.tsx,toggle-button-group\orientation.tsx,toggle-button-group\selection-mode.tsx,toggle-button-group\sizes.tsx,toggle-button-group\without-separator.tsx,toggle-button\basic.tsx,toggle-button\controlled.tsx,toggle-button\disabled.tsx,toggle-button\icon-only.tsx,toggle-button\sizes.tsx,toggle-button\variants.tsx,toolbar\basic.tsx,toolbar\custom-styles.tsx,toolbar\vertical.tsx,toolbar\with-button-group.tsx,tooltip\basic.tsx,tooltip\custom-render-function.tsx,tooltip\custom-trigger.tsx,tooltip\placement.tsx,tooltip\with-arrow.tsx,typography\default.tsx,typography\primitives.tsx,typography\prose.tsx,typography\render-props.tsx,typography\typography-scale.tsx}
<!-- HEROUI-REACT-AGENTS-MD-END -->
