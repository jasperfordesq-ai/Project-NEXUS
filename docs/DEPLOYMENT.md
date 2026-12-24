# Project NEXUS Deployment

Last reviewed: 2026-12-22

This is the maintained production deployment guide for Project NEXUS.

Deployment requires explicit owner approval. Do not deploy merely because a code or documentation task is complete.

## Production Model

Production runs on Apache with Docker blue/green app stacks. The live color keeps serving traffic while the inactive color is prepared, migrated, smoke-tested, and switched into service by the Apache route file. GitHub builds the images and the server downloads them: see [Where the images are built](#where-the-images-are-built).

Queue and scheduler containers are color-scoped alongside the app. During cutover the deploy engine starts the new color's workers, disables the old containers' restart policies, asks Horizon to terminate from the container's process-owning user, and waits for an orderly stop. If Horizon cannot signal its master process, deployment falls back to Docker's graceful stop timeout rather than leaving both colors consuming the same queues. The scheduler receives `schedule:interrupt` before its container stops.

The canonical deploy engine is:

```bash
sudo bash scripts/deploy/bluegreen-deploy.sh deploy --detach
```

Use `--detach` for production deploys so they do not depend on an open SSH session.

## Public Hosts

| Hostname | Service | Deployment target |
| --- | --- | --- |
| `app.project-nexus.ie` | Primary React frontend | React blue/green frontend container |
| `api.project-nexus.ie` | Laravel API and server-rendered PHP surfaces | PHP blue/green app container |
| `accessible.project-nexus.ie` | Accessibility-first frontend (`web-uk`) | `web-uk` blue/green container — `nexus-blue-webuk` port **3500** / `nexus-green-webuk` port **3600** |
| `accessible-uk.timebank.global` | Community accessibility-first frontend (`web-uk`) | Same `web-uk` container and ports as above |
| `accessible-minehead-and-coast.timebank.global` | Former community accessibility-first frontend | ⛔ **RETIRED by 22 Oct 2026** — the community is now West Somerset Time Bank at `uk.timebank.global/west-somerset`. The host no longer resolves; removed from the uptime check on 21 Dec 2026. |
| `project-nexus.ie` | Commercial sales site | Separate sales-site deployment |
| `api.project-nexus.net` | Experimental ASP.NET backend | ⛔ **RETIRED 2026-08-10** — container stopped, returns 503. Domain retained. |
| `uk.project-nexus.net` | Experimental Web UK accessible client | ⛔ **RETIRED 2026-08-10** — container stopped, returns 503. Domain retained. |

The accessible frontend **is** its own container. Its source is `web-uk/` — a Node/Express
application that reads the Laravel API — and it runs as `nexus-blue-webuk` /
`nexus-green-webuk`. Apache reaches it through the `Define NEXUS_WEBUK_PORT` line in the
production routes file: **3500** when blue is the active colour, **3600** when green is.

🔴 **Never point an accessible hostname at the PHP app ports (8090 blue, 8190 green).**
Since the Blade accessible frontend was deleted on 2026-08-14 the PHP application has
nothing to serve there, so an Apache vhost rebuilt that way takes the live accessible
site offline.

> 🔴 **Corrected 2026-08-17 — the two paragraphs that used to sit here were wrong.**
> The first read: "The accessible frontend is not a separate SPA container. It is
> rendered by Laravel, with source under `accessible-frontend/` and built assets under
> `httpdocs/build/accessible-frontend/`." Both halves are now false — `accessible-frontend/`
> was deleted on 2026-08-14 and does not exist.
> The second said the `web-uk` takeover decided on 2026-08-11 was "**not built or
> deployed yet**", so "the current instructions stand unchanged". That was already
> contradicted by the two dated corrections further down this page. The takeover was
> **deployed and completed on 2026-08-14**: all three accessible hostnames listed in the
> table above are served by the `web-uk` container, and each answers `/version` with
> `{"service":"nexus-webuk",...}`. Both public URL shapes are preserved, so no
> member-facing address changed. See
> [ACCESSIBLE-FRONTEND-TAKEOVER.md](ACCESSIBLE-FRONTEND-TAKEOVER.md) for the record.
> One point from the old text still holds: `web-uk`'s own release runbook referred to a
> `.claude/production-containers.md` file that was never imported into this repository,
> so use the deploy steps in this document rather than that runbook.

Before deploying accessible frontend changes, run:

```bash
npm --prefix web-uk run brand:check
npm --prefix web-uk run lint
npm --prefix web-uk test
npm --prefix web-uk run build:css
```

🔴 **Two corrections, both dated 2026-08-14.**

1. The three `*:accessible-frontend*` commands previously listed here **no longer
   exist**. They built and tested the Laravel Blade accessible frontend, which was
   deleted. Following the old text failed at the first line.
2. **The accessible frontend deploy flag is mandatory:**

   ```bash
   bash scripts/deploy.sh --with-webuk
   ```

   Without web-uk in the deploy, the Apache routes file is written without
   `Define NEXUS_WEBUK_PORT`, and since Blade was deleted there is nothing behind the
   fallback arm — every accessible address goes down. A server-side guard
   (`/opt/nexus-php/.webuk-live`) refuses such a deploy, so this fails loudly rather
   than silently. Do not remove that guard.

   🔴 **Update 2026-08-17: `scripts/deploy.sh` now includes web-uk by DEFAULT.** Running
   `bash scripts/deploy.sh` with no flag is the same as `--with-webuk`, so the command
   above is still correct — it is just no longer possible to forget it by accident. The
   flag to be careful with is now `--without-webuk`: giving it deliberately takes every
   accessible hostname offline, because there is nothing to fall back to.

## Gated Deploy From The Dev Machine

The preferred local entry point is:

```bash
bash scripts/deploy.sh
```

That script runs the local static-analysis gate, pushes `main`, asks GitHub to build the images for that exact commit, waits until the commit is fully checked and the images are ready, and starts the blue/green deploy. It reads production connection details from ignored local secrets, not from committed files.

## Where The Images Are Built

GitHub builds the three images a deploy needs (`app`, `frontend` and `webuk`), and the server only downloads them. Building them on the server takes a lot of memory: measured from 23 November to 22 December 2026, the production server peaked at 5.2 GB in use in a typical hour, and at up to 8.3 GB in an hour with a deploy.

| Step | Where | What happens |
| --- | --- | --- |
| 1 | `scripts/deploy.sh` | Pushes, then starts the **Deploy Images** workflow (`.github/workflows/deploy-images.yml`) for the pinned commit. The normal checks run at the same time. |
| 2 | GitHub | `scripts/ci/build-deploy-images.sh` builds from a clean checkout with the same compose files the server uses, checks the result, and publishes it to the public package `ghcr.io/jasperfordesq-ai/project-nexus`. |
| 3 | `scripts/deploy.sh` | Checks the images can be downloaded without signing in, and sends their digests to the server: `--prebuilt-images app@sha256:…,frontend@sha256:…,webuk@sha256:…`. |
| 4 | Server | Downloads all three by digest and refuses any that is not labelled as that piece of that commit. |
| 5 | Server | Puts this installation's own settings into the website (`scripts/deploy/website-settings/`). Only then does it touch the inactive color, and from there the deploy is the same whichever way the images were made. |

- **Nothing from a server's `.env` is in a published image.** They hold only the public code. The website is built with stand-ins such as `@@NEXUS:<commit>:VITE_SENTRY_DSN@@`, and the server replaces them with its own values. A blank setting stops the deploy before the inactive color is touched. A new `VITE_` setting must be added in three places: `args:` in `compose.bluegreen.yml`, `react-frontend/Dockerfile.bluegreen`, and `scripts/deploy/website-settings/Dockerfile`; `scripts/test/test-website-settings-fill.sh` fails until they agree.
- **After changing a website setting in the server's `.env`, deploy a new commit.** The names of the website's files change with the commit, and browsers keep a file for a year by its name. Deploying the same commit again would leave some visitors on the old value, and the engine warns about that. `--build-on-server` does not have this limit.
- **It never falls back by itself.** If GitHub cannot provide the images, the deploy stops and the live site is untouched. Run the script again: finished images are kept and reused.
- **The older way still works, when asked for.** `bash scripts/deploy.sh --build-on-server` builds on the server. So does running the engine directly with no `--prebuilt-images`. Both refuse when less than 5,000 MB of memory is free, because the live site runs on the same server. The refusal prints the command that builds anyway, with the flags and the commit for that server.
- **A rollback downloads and builds nothing.** It switches back to the color already on the server. It keeps the accessible site whenever that is live, so `rollback --detach` works as printed below. It needs the release folder of the version before, which every deploy keeps and which it makes again if it is missing. After a deploy that failed there is no version before to go back to, and the rollback refuses without touching anything.
- **If a deploy or a rollback fails half-way, the live color gets its visitors and its background jobs back.** That also happens when it is interrupted. Only a server that stops in that moment is not covered: start the live color's queue and scheduler containers by hand then.
- **The package has to be public.** For this repository GitHub made it public by itself on the first run (23 December 2026). If GitHub creates it as private, in a fork for example, `scripts/deploy.sh` stops and says so. Open the package's settings on GitHub, then Danger Zone, Change visibility, Public. That is done once, by hand.
- **Running your own copy?** Nothing changes. When the code is pushed to any other repository, `scripts/deploy.sh` builds on your own server, as it did before.

## Direct Production Commands

When operating directly on the production server:

```bash
sudo bash scripts/deploy/bluegreen-deploy.sh deploy --detach
sudo bash scripts/deploy/bluegreen-deploy.sh status
sudo bash scripts/deploy/bluegreen-deploy.sh logs
sudo bash scripts/deploy/bluegreen-deploy.sh logs -f
sudo bash scripts/deploy/bluegreen-deploy.sh monitor
sudo bash scripts/deploy/bluegreen-deploy.sh rollback --detach
```

From a development machine, load the private deployment environment first:

```bash
source .secrets.local/deploy.env

ssh -i "$PROD_SSH_KEY" -o RequestTTY=force "$PROD_SSH_HOST" \
  "cd /opt/nexus-php && sudo bash scripts/deploy/bluegreen-deploy.sh status"
```

`.secrets.local/deploy.env` defines only `PROD_SSH_HOST` and `PROD_SSH_KEY`. `PROD_SSH_HOST` is already a full `user@host` string, so do not prefix it with a separate user variable — there is no `PROD_SSH_USER`. `-o RequestTTY=force` is required because the remote sudoers uses `use_pty`.

The `.secrets.local/` directory is intentionally not committed.

## Maintenance Mode

Blue/green deploys normally do not need maintenance mode.

Use maintenance mode only when explicitly approved or when a destructive operation requires it:

```bash
sudo bash scripts/maintenance.sh on
sudo bash scripts/maintenance.sh status
sudo bash scripts/maintenance.sh off
```

The maintenance script toggles both enforcement layers: the pre-framework `.maintenance` file and the database maintenance flag. Never toggle only one layer.

## 🔴 The two experimental hosts have NO deploy path from this repository

`api.project-nexus.net` and `uk.project-nexus.net` are live and serving, but
they were deployed from the former `api.project-nexus.net` repository, which
was archived on 2026-08-10. **This repository cannot update either of them.**
That is deliberate, not an oversight: `aspnet-backend/` is a secondary,
development-only track and must never ride along with a Laravel deploy.

> 🔴 **Corrected 2026-08-17.** This paragraph and the list below used to name
> **`web-uk/` alongside `aspnet-backend/`** as "secondary, development-only tracks"
> whose checks could not block a Laravel release. That was true when it was written
> on 2026-08-10 and is now wrong, and wrong in the direction that matters: `web-uk`
> became the production accessible frontend, and since 2026-08-14 it is the ONLY
> one, serving three live hostnames. It deploys with this repository's own
> `--with-webuk` path. The two experimental hosts named above
> (`uk.project-nexus.net`, `api.project-nexus.net`) are a different, retired thing
> and still have no deploy path here.

The isolation below applies to **`aspnet-backend/` only**. It was re-verified
2026-08-10, and the ASP.NET half is unchanged:

- `REQUIRED_JOBS` in `scripts/predeploy-ci-verify.mjs` lists no ASP.NET job, so a
  red ASP.NET check cannot block a Laravel release. 🔴 It DOES now require the two
  `Web UK` jobs (added 2026-08-17), because the accessible frontend is production
  and its tests are the only automated cover it has
- `Dockerfile.bluegreen` copies an explicit allowlist and `.dockerignore`
  excludes both directories, so neither can enter the **PHP** production image
  (guarded by `scripts/check-production-image-allowlist.mjs`). This still holds
  for `web-uk` and is still correct: it ships as its own image and container,
  not inside the PHP one
- no deploy script references `aspnet-backend/`. 🔴 The deploy scripts DO
  reference `web-uk/` — `compose.webuk.bluegreen.yml`, ports 3500/3600, and the
  `--with-webuk` flag — which is how the accessible frontend reaches production

🔴 Before any deploy path is built for the ASP.NET backend, note that its
deployed database is **112 migrations behind** this repository (53 applied vs
165 files). Deploying would apply all 112 at once. Since 2026-08-10 the app
refuses to start with pending migrations rather than applying them silently,
so this must be a deliberate, planned operation. See
[PLATFORM-MONOREPO.md](PLATFORM-MONOREPO.md).

## Shared Redis

Both colours share one Redis container, `nexus-php-redis`, defined in
[`compose.redis.yml`](../compose.redis.yml) rather than in `compose.bluegreen.yml`
because it must outlive both colours. It holds the Laravel queue (including
delayed jobs), Horizon's records, the cache, rate-limiter counters, cache and
scheduler locks, and Web UK sessions.

- 🔴 **It runs `maxmemory-policy noeviction`.** A full Redis then refuses new
  writes with errors that reach Sentry. The evicting policies (`allkeys-lru`,
  `volatile-lru`) instead delete queued jobs or locks silently. Production ran
  `allkeys-lru` from 2026-05-01 until 2026-10-09: the policy had been fixed in the
  old `compose.prod.yml`, but the container was never recreated, and that file was
  later deleted.
- Every deploy re-asserts the policy and logs usage and the number of keys
  discarded since Redis last started (`secure_redis_eviction_policy` in
  `scripts/deploy/phases/validate-env.sh`). A setting changed at runtime is lost
  when Redis restarts, so the lasting fix is recreating the container from the
  file. That restarts Redis for a few seconds, so do it only with the owner's
  agreement: `sudo docker compose -f compose.redis.yml up -d redis` from
  `/opt/nexus-php`. Never add `--remove-orphans`.
- 🔴 Never run a bare `docker compose up` in `/opt/nexus-php`. `compose.yml` is
  the local development file, and its `redis` service would recreate
  `nexus-php-redis` on the wrong network, which cuts both colours off from it.

## Shared virus scanner

Hosted podcast audio is virus-scanned before it can be published, streamed or
put in an RSS feed. The scanner is one ClamAV container, `nexus-php-clamav`,
defined in [`compose.clamav.yml`](../compose.clamav.yml) and shared by both
colours. `compose.bluegreen.yml` points the app, queue and scheduler at it as
`CLAMAV_ADDRESS=tcp://nexus-php-clamav:3310`.

- Every deploy runs `docker compose -f compose.clamav.yml up -d clamav` from the
  release being deployed (`ensure_clamav_scanner` in
  `scripts/deploy/phases/validate-env.sh`). That starts the scanner if it is
  missing and recreates it only when the file changed. It never stops a deploy;
  `NEXUS_SKIP_CLAMAV=1` skips it.
- It holds its signature database in memory: about 1.1 GB measured locally, and
  briefly about double while it installs a signature update. Its limit is 3 GB.
  On first start it takes a minute or two to load the signatures.
- A scan that cannot run (scanner down or still starting) records
  `scan_unavailable`. That media is never treated as clean, so it cannot be
  published. `podcasts:rescan-unavailable-media` runs every 15 minutes and
  re-queues it once the scanner answers.
- Until 2026-10-21 production had no scanner, so no hosted podcast upload could
  be published.
- Never add `--remove-orphans`: the `nexus-php` project also owns `nexus-php-db`
  and `nexus-php-redis`.

## Monitoring and backups

| What | Where it runs | Schedule | Alerts via |
| --- | --- | --- | --- |
| Uptime check (addresses in `scripts/uptime-targets.json`) | GitHub Actions (`uptime-check.yml`) | set to every 15 min; **really about every 6½ hours** (see below) | Telegram, plus Slack when the `SLACK_UPTIME_WEBHOOK` secret is set; on state **change** only |
| Scheduler still running (`/api/v2/health` reports `scheduler: ok` or `stale`; stale = no five-minute heartbeat for 15 minutes) | The uptime check above, target "Laravel scheduler is running" | as the uptime check | as the uptime check |
| Deploy drift watchdog | GitHub Actions (`deploy-drift-watchdog.yml`) | set to every 10 min; **really about every 6½ hours** (see below) | Telegram |
| ASP.NET database backup | Production host cron | ⛔ disabled 2026-08-10 with the retirement | — |
| ASP.NET backup freshness | Production host cron | ⛔ disabled 2026-08-10 with the retirement | — |

🔴 **Telegram credentials live in two different places, and only one is
populated.** `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` exist as **GitHub repo
secrets**, which is why the Actions-based alerts work. The **production host
has no Telegram credentials at all**, so the cron-based backup alerts currently
reach `/var/log/nexus-aspnet-db-backup.log` only. To complete them, create
`/opt/nexus-backend/.backup-alerts.env` on the host containing those two
variables. The backup script reports loudly when they are absent rather than
degrading into silent success.

🔴 **A GitHub schedule is a request, not a promise.** GitHub starts scheduled
workflows only when it has spare capacity. Measured from the run history for
7–21 December 2026: the uptime check ran 41 times (a 15-minute schedule would be
about 1,400), with a median gap of 6.5 hours and a longest gap of 21.2 hours; the
drift watchdog ran 42 times, median gap 6.6 hours, longest 21.6 hours. So an outage
of the API or the accessible site can go unnoticed for hours. The only monitor that
runs on time is one Sentry uptime monitor on a single community's front page, which
can still load while the API behind it is down. Whether to add an outside monitor
(for example Sentry uptime monitors on the API and the accessible site) is an open
decision for the owner; until then, treat these two checks as a slow safety net, not
as alerting.

Scheduled GitHub workflows only run from the **default branch**, so
`uptime-check.yml` does not fire on a timer until it is merged to `main`. It
can be run by hand from the Actions tab meanwhile.

## Rules

- Do not build React locally and upload `dist/`, and do not publish images from a workstation. The website is built inside its container image, by GitHub or on the server.
- Do not use legacy maintenance-mode deploy paths as the normal production route.
- Do not deploy without an explicit deployment instruction.
- After a deploy, verify the active color, health endpoints, `X-Build` header, and that only the active color's queue and scheduler containers are running.
- 🔴 Observed 2026-08-10: **green** was the active colour (running the queue and scheduler, serving real traffic); blue was standby with its queue and scheduler stopped. Confirm with `bluegreen-deploy.sh status` rather than assuming — this repository's notes have been stale on this before.
