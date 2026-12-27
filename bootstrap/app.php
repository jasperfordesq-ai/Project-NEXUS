<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Sentry\Laravel\Integration;

$app = Application::configure(basePath: dirname(__DIR__))
    // Laravel 12 enables listener auto-discovery in Application::configure().
    // This app uses an explicit EventServiceProvider map; leaving discovery on
    // registers the same listeners twice and sends duplicate emails.
    ->withEvents(false)
    ->withProviders([
        \App\Providers\AppServiceProvider::class,
        \App\Providers\RouteServiceProvider::class,
        \App\Providers\EventServiceProvider::class,
        \App\Providers\BroadcastServiceProvider::class,
        \App\Providers\HorizonServiceProvider::class,
    ])
    ->withCommands([
        __DIR__ . '/../app/Console/Commands',
    ])
    ->withSchedule(function (Schedule $schedule) {
        // SINGLE source of truth for scheduling — do NOT also define in Kernel.php.
        // CronJobRunner::runAll() has internal time-checking that determines which
        // tasks to execute. We schedule it every minute and let it handle the rest.
        $schedule->call(function () {
            $runner = app(\App\Services\CronJobRunner::class);
            $runner->runAll();
        })
            ->everyMinute()
            ->name('nexus:run-all')
            // Must stay below the 30-min cron:run-all cache-lock TTL in
            // CronJobRunner::runAll() so the mutex expires before the lock.
            ->withoutOverlapping(30);

        $schedule->call(function () {
            \App\Services\JobExpiryNotificationService::notifyExpiringSoon();
        })
            ->dailyAt('08:00')
            ->name('job-expiry-notifications')
            ->withoutOverlapping();

        $schedule->command('safeguarding:clear-expired-monitoring')
            ->daily()
            ->withoutOverlapping()
            ->name('safeguarding-clear-expired-monitoring');

        // Co-decide support actions (guardian redesign phase 3): unanswered
        // prepared actions expire after 14 days rather than lingering; the
        // supporter is notified so an expiry is never silent.
        $schedule->command('support-actions:expire')
            ->daily()
            ->withoutOverlapping()
            ->name('support-actions-expire');

        // Support reports copied to the Jira help desk: mirror ticket status
        // back (Jira → platform only; never writes to Jira). No-op while
        // SUPPORT_JIRA_ENABLED is off.
        $schedule->command('support:jira-sync-status')
            ->everyFifteenMinutes()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('support-jira-sync-status');

        // SLO watch (docs/SLO.md): evaluate the exchange-completion success rate
        // daily and alert (log → Sentry → Slack) + exit non-zero when breached,
        // so a money-path regression is VISIBLE before users complain.
        // NB: the four monitors below (slo-check, stripe-check-stuck-webhooks,
        // gdpr-check-overdue-requests, backup-verify) intentionally exit non-zero
        // when they DETECT a problem — that exit code is a signal for a human
        // running them by hand. They MUST run in the background: a *foreground*
        // scheduled command with a non-zero exit makes Laravel's ScheduleRunCommand
        // throw "Scheduled command [...] failed with exit code [1]" and report THAT
        // to Sentry, a second context-free error on top of the real captureMessage
        // alert (Sentry issue 128022136, which fired daily off the GDPR pager).
        // runInBackground() bypasses that throw (vendor guard is `&& ! $event->
        // runInBackground`) while preserving both the real alert and the manual-run
        // exit code. Guarded by PagerCommandsRunInBackgroundTest — keep it.
        // What search engines receive (2026-10-23): each community's home and
        // About page, sitemap, robots.txt and llms.txt fetched as Googlebot.
        // Same alert path and exit-code rule as slo:check below.
        $schedule->command('seo:probe')
            ->dailyAt('06:15')
            ->withoutOverlapping()
            ->onOneServer()
            ->runInBackground()
            ->name('seo-probe');

        // Category and skill-category names in every platform language
        // (AWID feedback, 30 Oct 2026). Fills only what is missing — a repeat
        // run sends nothing to the provider.
        $schedule->command('taxonomy:translate-names')
            ->dailyAt('03:40')
            ->withoutOverlapping()
            ->onOneServer()
            ->runInBackground()
            ->name('taxonomy-translate-names');

        // Platform team → Addresses and certificates: does each community and
        // platform address resolve, when does its certificate run out. Hosts
        // from the tenants table and the platform's own list only. A failing
        // host is a finding on the page, not a failed run.
        $schedule->command('domains:check')
            ->dailyAt('05:20')
            ->withoutOverlapping()
            ->onOneServer()
            ->runInBackground()
            ->name('domains-check');

        $schedule->command('slo:check')
            ->dailyAt('07:30')
            ->withoutOverlapping()
            ->onOneServer()
            ->runInBackground()
            ->name('slo-check');

        // Stuck-Stripe-webhook pager (B3): a webhook event left in 'failed'
        // status means a payment/refund Stripe gave up retrying (~3 days) — silent
        // money-state drift. Alert (log → Sentry → Slack) + non-zero exit daily.
        $schedule->command('stripe:check-stuck-webhooks')
            ->dailyAt('07:45')
            ->withoutOverlapping()
            ->onOneServer()
            ->runInBackground()
            ->name('stripe-check-stuck-webhooks');

        // Overdue-GDPR-request pager: data-subject requests are created as
        // pending rows actioned MANUALLY by an admin (no automated processor),
        // so a request nobody opens silently breaches the GDPR Art.12(3) one-
        // month deadline. Alert (log → Sentry → Slack) + non-zero exit daily,
        // warning a few days before the 30-day deadline. Does not process them.
        $schedule->command('gdpr:check-overdue-requests')
            ->dailyAt('07:50')
            ->withoutOverlapping()
            ->onOneServer()
            ->runInBackground()
            ->name('gdpr-check-overdue-requests');

        // Safeguarding policy-health pager: a tenant where members chose
        // "only vetted people may contact me" but the safeguarding
        // jurisdiction is unconfigured/unusable leaves the contact gate
        // permanently UNAVAILABLE — members silently vanish from matches and
        // nobody is told (Sentry 134069538 ran for weeks this way). One
        // fingerprinted daily alert naming the tenants; the fix is an admin
        // action in the broker panel, not code.
        $schedule->command('safeguarding:check-policy-health')
            ->dailyAt('08:05')
            ->withoutOverlapping()
            ->onOneServer()
            ->runInBackground()
            ->name('safeguarding-check-policy-health');

        // Alarm delivery heartbeat (watcher-of-the-watcher): the three breach
        // alarms above only fire when something is wrong, so a silently-broken
        // Sentry/Slack delivery path would go unnoticed. This fires a benign
        // weekly heartbeat through the SAME legs (log → Sentry → Slack); if it
        // ever stops arriving, alarm delivery itself is broken. Always exits 0.
        $schedule->command('monitoring:alarm-selftest')
            ->weeklyOn(1, '07:55')
            ->withoutOverlapping()
            ->onOneServer()
            ->name('monitoring-alarm-selftest');

        // Backup dead-man's switch: the nightly backup script only writes a
        // local log, so a stopped cron / unreachable DB / full disk would let
        // backups silently lapse until a restore is needed and there's nothing
        // to restore. This alarms (log -> Sentry -> Slack + non-zero exit) if the
        // newest nexus_db_*.sql.gz is missing, zero-byte, or > ~26h old.
        //
        // 🔴 Four times a day (03:30, 09:30, 15:30, 21:30), not once. Each run
        // leaves the verdict the Platform team's backup card reads, and the
        // card stops trusting a verdict after 26 hours. At one run a day a
        // single missed run blanked the card for a day (17 Nov 2026) while
        // the backups were fine. Six hours apart, three runs in a row have to
        // be missed first. A lost 02:00 backup is still first reported at
        // 09:30 (at 03:30 the previous night's is 25.5h old, inside the
        // limit), then again at each later run until it is put right.
        // Pinned by BackupVerifyScheduleTest.
        $schedule->command('backup:verify')
            ->cron('30 3,9,15,21 * * *')
            ->withoutOverlapping()
            ->onOneServer()
            ->runInBackground()
            ->name('backup-verify');

        // Performance sample retention. Diagnostic data about the platform's own
        // speed, not a business record — see config/performance.php. Without
        // this the samples tables grow for ever.
        $schedule->command('performance:prune')
            ->dailyAt('03:15')
            ->withoutOverlapping()
            ->onOneServer()
            ->name('performance-prune');

        // Tenant data retention disposal (IT-Data-03) — off-peak nightly pass
        $schedule->command('retention:enforce')
            ->dailyAt('03:30')
            ->withoutOverlapping()
            ->onOneServer()
            ->name('retention-enforce');

        // Volunteer burnout-risk assessment — refreshes wellbeing alerts off the
        // read path (the dashboard GET no longer writes vol_wellbeing_alerts).
        $schedule->command('volunteering:assess-wellbeing')
            ->dailyAt('04:00')
            ->withoutOverlapping()
            ->onOneServer()
            ->name('volunteering-assess-wellbeing')
            // The command stamps its own last clean run (shown on the admin alerts
            // page); a failed run is logged at error so it reaches Sentry (deep
            // audit O4, 21 Oct 2026).
            ->onFailure(function (): void {
                \Illuminate\Support\Facades\Log::error('[WellbeingAssessment] scheduled scan failed: at least one community was not assessed');
            });

        $schedule->command('safeguarding:sla-escalate')
            ->everyFifteenMinutes()
            ->withoutOverlapping()
            ->onOneServer()
            ->name('safeguarding-sla-escalate');

        $schedule->command('events:expire-waitlist-offers --limit=250')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('events-expire-waitlist-offers');

        $schedule->command('events:queue-reminders --limit=200')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('events-queue-reminders');

        $schedule->command('events:process-notification-outbox --limit=50')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('events-process-notification-outbox');

        // Background (E-106): the sender now works for up to
        // events.broadcast.budget_seconds per run, which in the foreground
        // would hold up every task scheduled after it; and it exits non-zero
        // when a delivery is given up on, which in the foreground the
        // scheduler re-reports as "Scheduled command failed" (see slo:check).
        $schedule->command('events:process-broadcasts --limit=100')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->runInBackground()
            ->name('events-process-broadcasts');

        $schedule->command('events:process-federation --limit=50')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('events-process-federation');

        // Policy publication and the start of its recipient ledger commit
        // together; a queued job writes the rest (F-471), and this command
        // also resumes any fan-out whose job was lost before sending.
        $schedule->command('legal:process-publication-emails --limit=100')
            ->everyMinute()->withoutOverlapping(10)->onOneServer()
            ->name('legal-publication-emails');

        // Message rows and this outbox fact commit together. This consumer
        // repairs a Redis/event enqueue outage without asking the sender to
        // create another message or silently abandoning recipient delivery.
        $schedule->command('messages:process-delivery-outbox --limit=100')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('messages-process-delivery-outbox');

        // Course completion commits with a durable repair fact. This consumer
        // retries certificate, member notification and gamification work after
        // an application, mail or queue failure without repeating the course.
        $schedule->command('courses:process-completion-outbox --limit=100')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('courses-process-completion-outbox');

        // Candidate decisions commit with a durable member-delivery fact. This
        // repairs bell, push and realtime dispatch after a transient failure.
        $schedule->command('jobs:process-application-decision-outbox --limit=100')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('jobs-process-application-decision-outbox');

        // Offer and interview actions commit with a durable member-delivery
        // fact so partial bell, push, realtime or email failures can resume.
        $schedule->command('jobs:process-hiring-delivery-outbox --limit=100')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('jobs-process-hiring-delivery-outbox');

        // Retry durable podcast storage deletions. Domain rows never lose the
        // last object pointer before this ledger confirms cleanup succeeded.
        $schedule->command('podcasts:dispatch-media-cleanup --limit=100')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('podcasts-dispatch-media-cleanup');

        // Hosted podcast audio that could not be virus-scanned (scanner missing,
        // still loading signatures, or briefly down) is unpublishable until it is
        // scanned. Re-queue it once the scanner answers; a no-op otherwise.
        $schedule->command('podcasts:rescan-unavailable-media --limit=50')
            ->everyFifteenMinutes()
            ->withoutOverlapping(30)
            ->onOneServer()
            ->name('podcasts-rescan-unavailable-media');

        // Welcome invitations queued by the member import and the admin "send
        // invitation" action go out about one a second from a durable outbox.
        // Claim tokens make an overlapping run harmless; these are a second line.
        // In the background: production's scheduler is one `schedule:run; sleep
        // 60` loop, and a 50-second foreground run would push every later
        // minute's run past the exact minute that daily and every-N-minute jobs
        // need. A deploy that kills a run mid-send is covered by the outbox's
        // interrupted-send rule (that row is never retried).
        $schedule->command('members:send-invitations --limit=60 --budget=50')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->runInBackground()
            ->name('members-send-invitations');

        // Map lookups for members' towns. Each member is marked as attempted
        // before the network call, so an unfindable town never blocks the rest.
        // Kept in the FOREGROUND so it never runs at the same moment as the
        // 30-minute listings lookup (Nominatim allows one request a second
        // across both) — and therefore kept SHORT (10 lookups, 12 s), so it
        // does not hold up the scheduler loop.
        $schedule->command('members:geocode-pending --limit=10 --budget=12')
            ->everyMinute()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('members-geocode-pending');

        $schedule->command('events:materialize-recurrences')
            ->hourly()
            ->withoutOverlapping(55)
            ->onOneServer()
            ->name('events-materialize-recurrences');

        // Surface federated transactions stuck in 'pending' (saga safety-net).
        $schedule->job(new \App\Jobs\ReconcileFederationPendingTxJob())
            ->everyFiveMinutes()
            ->name('federation-reconcile-pending-tx')
            ->withoutOverlapping(10);

        // Queue worker liveness: dispatch a heartbeat through a real worker…
        $schedule->call(function () {
            \App\Console\Commands\VerifyQueueLiveness::recordDispatch();
            \App\Jobs\QueueHeartbeatJob::dispatch();
        })
            ->everyFiveMinutes()
            ->name('queue-heartbeat-dispatch');

        // …and alarm (log + Sentry, 6h throttle) when heartbeats stop coming
        // back. Runs in the scheduler container, independent of the workers
        // it watches — "Horizon master alive" is NOT proof jobs process
        // (see the 2026-06-06→11 outage).
        $schedule->command('queue:verify-liveness')
            ->everyTenMinutes()
            ->withoutOverlapping()
            ->name('queue-verify-liveness');

        // Proactive email-deliverability pager: runs the existing
        // EmailMonitorService warning checks and pushes critical/warning issues
        // to Slack (SLACK_EMAIL_ALERTS_WEBHOOK) so delivery problems surface
        // before users report them. De-dupes identical issue sets internally,
        // so hourly cadence will not spam a persistent problem.
        $schedule->command('email:health-alert')
            ->hourly()
            ->withoutOverlapping()
            ->onOneServer()
            ->name('email-health-alert');

        // Self-healing safety net for the activation/welcome email (H5): if the
        // queue worker is dead or a send fails, new signups never get their
        // verification link and are silently locked out. This re-sends ONLY to
        // recent users with NO activation email on record (the command excludes
        // anyone who already received an 'activation' or 'email_verification'
        // email), so a healthy system sends nothing here.
        $schedule->command('emails:resend-stuck-activations --since=7days --limit=100')
            ->hourly()
            ->withoutOverlapping()
            ->onOneServer()
            ->name('emails-resend-stuck-activations');

        // Recover only transactionally captured, never-attempted staff alerts.
        // UNKNOWN or abandoned claims require operator/provider reconciliation.
        $schedule->command('emails:recover-captured-registration-staff --limit=20')
            ->everyFiveMinutes()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('emails-recover-captured-registration-staff');

        $schedule->command('safeguarding:purge-message-copies')
            ->weekly()
            ->withoutOverlapping()
            ->name('safeguarding-purge-message-copies');

        // Tier 2b governance — annual review of safeguarding preferences.
        // Runs monthly on the 1st at 06:00 (tenant-local is ambiguous for cross-
        // timezone platforms, so we pick a quiet server-time slot).
        $schedule->command('safeguarding:review-flags')
            ->monthlyOn(1, '06:00')
            ->withoutOverlapping()
            ->name('safeguarding-review-flags');

        // Community vetting confirmations have an explicit review date. Notify
        // active brokers/admins before renewal and immediately after expiry.
        $schedule->command('safeguarding:vetting-renewals')
            ->dailyAt('06:15')
            ->withoutOverlapping()
            ->onOneServer()
            ->name('safeguarding-vetting-renewals');

        // Volunteer qualifications register: mark records past their expiry
        // date as expired, and remind the volunteer (plus the organisations
        // they volunteer with) once before and once after. Window and on/off
        // come from the tenant's "credential expiry" reminder setting.
        $schedule->command('volunteering:qualification-expiry')
            ->dailyAt('07:50')
            ->withoutOverlapping()
            ->onOneServer()
            ->name('volunteering-qualification-expiry');

        // Announce podcast episodes whose scheduled publish time has arrived —
        // notifies subscribers + posts the feed activity. Deferred from publish
        // time so future-scheduled episodes aren't announced before they're live.
        $schedule->command('podcasts:release-due')
            ->everyFiveMinutes()
            ->withoutOverlapping()
            ->onOneServer()
            ->name('podcasts-release-due');

        // Tells people a poll has closed, and reminds members who have not
        // voted the day before one does. Each notice is claimed on the poll
        // row, so it goes out once however often this runs.
        $schedule->command('polls:process-lifecycle')
            ->everyFifteenMinutes()
            ->withoutOverlapping()
            ->onOneServer()
            ->name('polls-process-lifecycle');

        // AG59 — Regional analytics monthly PDF reports for paid subscriptions.
        $schedule->command('regional-analytics:generate-monthly')
            ->monthlyOn(1, '06:00')
            ->withoutOverlapping()
            ->name('regional-analytics-generate-monthly');

        $schedule->command('federation:sync-partners')
            ->hourly()
            ->withoutOverlapping()
            ->name('federation-sync-partners');

        $schedule->command('federation:purge-external-logs')
            ->daily()
            ->withoutOverlapping()
            ->name('federation-purge-external-logs');

        // Prune federation aggregate query log (12-month retention) daily at 02:00.
        $schedule->command('federation:prune-aggregate-logs')
            ->dailyAt('02:00')
            ->withoutOverlapping()
            ->name('federation-prune-aggregate-logs');

        $schedule->command('federation:expire-cc-validations')
            ->everyMinute()
            ->withoutOverlapping(2)
            ->name('federation-expire-cc-validations');

        // AG55 — daily expiry of Verein cross-invitations (30-day window)
        $schedule->command('verein-federation:expire-invitations')
            ->daily()
            ->withoutOverlapping()
            ->name('verein-federation-expire-invitations');

        // AG54 — Verein membership dues lifecycle commands
        $schedule->command('verein:mark-overdue')
            ->dailyAt('05:00')
            ->withoutOverlapping()
            ->name('verein-mark-overdue-dues');

        $schedule->command('verein:send-dues-reminders')
            ->dailyAt('06:00')
            ->withoutOverlapping()
            ->name('verein-send-dues-reminders');

        // Annual run on Jan 1 at 02:00 — idempotent, regenerating skips rows already present.
        $schedule->command('verein:generate-annual-dues')
            ->yearlyOn(1, 1, '02:00')
            ->withoutOverlapping()
            ->name('verein-generate-annual-dues');

        $schedule->command('sitemap:generate')
            ->dailyAt('04:00')
            ->withoutOverlapping()
            ->name('sitemap-generate');

        $schedule->call(function () {
            app(\App\Services\FeedService::class)->publishScheduledPosts();
        })
            ->everyMinute()
            ->name('feed:publish-scheduled-posts')
            ->withoutOverlapping(5);

        $schedule->command('groups:publish-scheduled')
            ->everyFiveMinutes()
            ->withoutOverlapping()
            ->name('groups-publish-scheduled');

        $schedule->command('groups:dispatch-webhooks')
            ->everyMinute()
            ->withoutOverlapping(5)
            ->name('groups-dispatch-webhooks');

        // 🔴 groups:check-inactive is DELIBERATELY NOT SCHEDULED (owner decision, 2026-08-18).
        //
        // Nothing may hide a community's groups on its own. This ran nightly at 03:30 and on
        // 2026-07-13 it archived 431 of tenant 2's 434 groups in twenty seconds, including
        // every geographic hub the community is organised around. Guards were added first
        // (see GroupLifecycleService), and they work — measured against production the same
        // evening, the run would still have wanted to hide 278 groups and was refused because
        // that exceeds a fifth of the directory.
        //
        // That measurement is the argument against automation, not for it: the guard was the
        // only thing standing between a restore and a repeat. The decision is that a group is
        // hidden only because a person chose to hide it. Admins already have that control at
        // /v2/admin/groups/{id}/archive.
        //
        // The command still exists and now REPORTS by default (writing needs --apply), so a
        // community can still be shown which groups look dead. Do not re-add it here without
        // a new owner decision recorded alongside this comment.

        $schedule->command('groups:prune-exports')
            ->dailyAt('04:15')
            ->withoutOverlapping()
            ->name('groups-prune-exports');

        $schedule->command('listings:process-search-alerts')
            ->hourly()
            ->withoutOverlapping()
            ->name('listings-process-search-alerts');

        $schedule->command('caring:nudges-dispatch')
            ->dailyAt('07:30')
            ->withoutOverlapping()
            ->name('caring-nudges-dispatch');

        $schedule->command('caring:hour-transfers-retry')
            ->everyFiveMinutes()
            ->withoutOverlapping(10)
            ->name('caring-hour-transfers-retry');

        // AG90 — Personalised civic digest dispatch (email + push).
        // Daily run at 07:00 for members opted into daily cadence; monthly run
        // on the 1st at 07:30. Both have idempotency guards inside the command
        // (last_sent_at per user) so re-running within the cadence window is a
        // no-op.
        $schedule->command('caring:civic-digest-dispatch --cadence=daily')
            ->dailyAt('07:00')
            ->withoutOverlapping(60)
            ->runInBackground()
            ->name('caring-civic-digest-daily');

        $schedule->command('caring:civic-digest-dispatch --cadence=monthly')
            ->monthlyOn(1, '07:30')
            ->withoutOverlapping(60)
            ->runInBackground()
            ->name('caring-civic-digest-monthly');

        // Listings: auto-unfeature listings whose featured_until has passed
        $schedule->call(function () {
            app(\App\Services\ListingFeaturedService::class)->processExpiredFeatured();
        })
            ->hourly()
            ->name('listings:process-expired-featured')
            ->withoutOverlapping(5);

        // Marketplace: expire stale offers (pending/countered past their expires_at)
        $schedule->call(function () {
            \App\Services\MarketplaceOfferService::expireStaleOffers();
        })
            ->hourly()
            ->name('marketplace:expire-stale-offers')
            ->withoutOverlapping(5);

        $schedule->command('marketplace:retry-report-notifications')
            ->everyFiveMinutes()
            ->withoutOverlapping(10)
            ->name('marketplace-retry-report-notifications');

        $schedule->command('marketplace:expire-pending-orders')
            ->everyFiveMinutes()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('marketplace-expire-pending-orders');

        $schedule->command('marketplace:expire-listings')
            ->everyFifteenMinutes()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('marketplace-expire-listings');

        // Marketplace: tell sellers an item is about to end or has ended, hourly but not at night
        $schedule->command('marketplace:send-expiry-notices')
            ->cron('0 8-20 * * *')
            ->withoutOverlapping(30)
            ->onOneServer()
            ->name('marketplace-send-expiry-notices');

        $schedule->command('marketplace:complete-orders')
            ->everyFifteenMinutes()
            ->withoutOverlapping(10)
            ->onOneServer()
            ->name('marketplace-complete-orders');

        // Jobs: send interview reminders (24h and 1h before)
        $schedule->call(function () {
            \App\Services\JobInterviewService::sendReminders();
        })
            ->everyFifteenMinutes()
            ->name('jobs:interview-reminders')
            ->withoutOverlapping(10);

        // Marketplace: deactivate expired promotions
        $schedule->call(function () {
            \App\Services\MarketplacePromotionService::deactivateExpired();
        })
            ->hourly()
            ->name('marketplace:deactivate-expired-promotions')
            ->withoutOverlapping(5);

        // Marketplace: remind a silent buyer, then treat the order as delivered (O-353)
        $schedule->call(function () {
            \App\Services\MarketplaceUnconfirmedDeliveryService::processDue();
        })
            ->hourly()
            ->name('marketplace:unconfirmed-deliveries')
            ->withoutOverlapping(30);

        // Marketplace: auto-release escrow holds past their release_after date
        $schedule->call(function () {
            \App\Services\MarketplaceEscrowService::processAutoReleases();
        })
            ->hourly()
            ->name('marketplace:process-escrow-releases')
            ->withoutOverlapping(5);

        // Marketplace: auto-acknowledge DSA reports older than 24h (MKT6)
        $schedule->call(function () {
            \App\Services\MarketplaceReportService::processUnacknowledged();
        })
            ->hourly()
            ->name('marketplace:process-unacknowledged-reports')
            ->withoutOverlapping(5);

        // Identity: fallback-poll stuck Stripe Identity sessions.
        // Stripe Identity webhooks are unreliable — users who leave the
        // verification page before webhook delivery get stuck in pending
        // forever. This hourly poll catches them.
        $schedule->command('nexus:identity:poll-stuck')
            ->hourly()
            ->withoutOverlapping()
            ->runInBackground()
            ->name('identity-poll-stuck');

        // Billing: the daily payment and member-limit check. Does nothing at
        // all until the platform team turns its master switch on
        // (platform_billing_settings.automation_enabled, default off). Runs
        // before the two subscription reminders below.
        // A command since 21 Nov 2026, so it can also be run by hand
        // (`php artisan billing:apply-standing`, `--dry-run` to only look),
        // leaves a "last ran" record, and logs an error when it fails.
        $schedule->command('billing:apply-standing')
            ->dailyAt('08:00')
            ->name('billing:apply-standing')
            ->withoutOverlapping(5);

        // Subscriptions: send 7-day renewal reminder to tenant admins
        $schedule->call(function () {
            \App\Services\StripeSubscriptionService::sendRenewalReminders();
        })
            ->dailyAt('09:00')
            ->name('subscriptions:renewal-reminders')
            ->withoutOverlapping(5);

        // Subscriptions: send trial-ending reminders (7-day and 1-day before expiry)
        $schedule->call(function () {
            \App\Services\StripeSubscriptionService::sendTrialEndingReminders();
        })
            ->dailyAt('10:00')
            ->name('subscriptions:trial-ending-reminders')
            ->withoutOverlapping(5);

        // H6: Prune unbounded logging tables (cron_logs 90d, error_404_log 30d,
        // activity_log 180d, api_logs 30d, federation_api_logs 30d) daily at 03:00.
        $schedule->command('nexus:prune-logs')
            ->dailyAt('03:00')
            ->withoutOverlapping()
            ->runInBackground()
            ->name('nexus-prune-logs');

        // Prune match-notification dedup markers older than 30 days.
        // The hot-match cron writes to match_notification_sent to avoid re-emailing
        // the same user about the same listing; rows are dropped after the 30-day TTL.
        $schedule->command('nexus:prune-match-notifications')
            ->dailyAt('03:15')
            ->withoutOverlapping()
            ->runInBackground()
            ->name('nexus-prune-match-notifications');

        // Which members to suggest to each member (Explore and
        // matching). Until 24 December 2026 a line in the server's crontab
        // started a script for this (F-719).
        // They last 24 hours, so a missed night leaves members without them: a
        // run that a deploy cuts short may hold its lock for an hour, not for
        // the day it holds by default.
        $schedule->command('recommendations:train')
            ->dailyAt('03:00')
            ->withoutOverlapping(60)
            ->onOneServer()
            ->runInBackground()
            ->name('recommendations-train');

        // Onboarding nurture sequence — Day 2, Day 5, Day 7 emails to new users
        $schedule->call(function () {
            \App\Services\OnboardingNurtureService::sendDueNurtureEmails();
        })
            ->dailyAt('08:00')
            ->name('onboarding:nurture-sequence')
            ->withoutOverlapping(30);

        // AG61 — KI-Agenten Autonomous Agent Framework
        // Runs for all tenants that have agent_config.enabled=1
        $schedule->command('agents:dispatch --tenant=all')
            ->dailyAt('02:00')
            ->withoutOverlapping(60)
            ->runInBackground()
            ->name('ki-agents-dispatch');

        // AG61 — KI-Agenten new framework: hourly run of every enabled
        // `agent_definitions` row across tenants. Idempotent — disabled
        // definitions are skipped automatically by AgentRunner.
        $schedule->command('agents:run')
            ->hourly()
            ->withoutOverlapping(15)
            ->runInBackground()
            ->name('ag61-agents-run');

        // Horizon metrics snapshots — required for the Horizon dashboard charts.
        // Without periodic snapshots the wait-time and throughput graphs stay empty.
        $schedule->command('horizon:snapshot')
            ->everyFiveMinutes()
            ->name('horizon-snapshot');

        // Prerender freshness — three-layer model. See react-frontend/CLAUDE.md.
        //   Layer 2 (minute): drift detector compares sitemap <lastmod> vs
        //   snapshot mtimes and enqueues HIGH-priority recaches. Catches every
        //   code path that bypasses Eloquent observers (raw DB, migrations,
        //   queue jobs that use the query builder).
        // After every prerender scheduled task finishes, stamp the cache so
        // the health endpoint can detect "scheduler stopped firing" silently.
        $stampOk = fn(string $name) => function () use ($name) {
            \Illuminate\Support\Facades\Cache::put('prerender:sched:' . $name . ':last_ok_at', time(), 86400);
        };

        $schedule->command('prerender:detect-drift')
            ->everyTwoMinutes()
            ->withoutOverlapping(5)
            ->runInBackground()
            ->onSuccess($stampOk('prerender-detect-drift'))
            ->name('prerender-detect-drift');

        //   Layer 3 (hour/day floor): TTL-based recache. Bounded by config
        //   so a single tick can't flood the queue. Backstop for content
        //   the drift detector + observers don't reach.
        $schedule->command('prerender:auto-recache')
            ->cron('*/20 * * * *')
            ->withoutOverlapping(15)
            ->runInBackground()
            ->onSuccess($stampOk('prerender-auto-recache'))
            ->name('prerender-auto-recache');

        // URL-redirect markers nginx reads (SeoRedirectPublisher). Saving a
        // redirect republishes its community at once; this keeps the markers
        // right if a write failed or the shared volume was recreated.
        $schedule->command('seo:publish-redirects')
            ->hourly()
            ->withoutOverlapping(30)
            ->runInBackground()
            ->name('seo-publish-redirects');

    })
    ->withRouting(
        // Routes loaded by RouteServiceProvider (no /api prefix).
        // Only register the health-check here to avoid double-loading.
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware) {
        // EnsureCorsHeaders runs as the outermost middleware to guarantee
        // CORS headers on ALL responses, including 401/403 from auth middleware.
        $middleware->prepend(\App\Http\Middleware\EnsureCorsHeaders::class);
        // Prepended after CORS so this becomes the true outer edge and can
        // preserve the Events contract Vary token on success and error paths.
        $middleware->prepend(\App\Http\Middleware\NegotiateEventsContract::class);
        $middleware->append(\App\Http\Middleware\AssignRequestId::class);

        $middleware->api(prepend: [
            \App\Http\Middleware\SecurityHeaders::class,
            \App\Http\Middleware\ResolveTenant::class,
            \App\Http\Middleware\BrowserRefreshCookie::class,
            \App\Http\Middleware\CheckMaintenanceMode::class,
            // Closes the member side of a community paused for non-payment.
            // After ResolveTenant (it needs the community) and before sign-in:
            // it closes the member API for everyone and leaves the admin API
            // to that API's own gates.
            \App\Http\Middleware\CheckBillingLock::class,
            // The server half of the mobile force-update lever. Sits high in the
            // stack on purpose: a build too old to be trusted should be refused
            // before it can authenticate, resolve anything, or mutate data. It acts
            // ONLY on a request carrying X-Nexus-Mobile-Version and fails open, so
            // it cannot affect the web frontend.
            \App\Http\Middleware\EnforceMobileMinimumVersion::class,
            \App\Http\Middleware\SetLocale::class,
            \App\Http\Middleware\EnsureCaringCommunityEnabled::class,
            \App\Http\Middleware\SeoRedirectMiddleware::class,
        ], append: [
            'throttle:api',
            // F-551: refuse uploaded PDFs carrying scripts or other active
            // content, whichever feature they were uploaded to. After the
            // throttle so a flood of uploads is limited before any parsing.
            \App\Http\Middleware\RejectActivePdfUploads::class,
            \App\Http\Middleware\RefuseImpossibleNumbers::class,
            // Terminable: writes the request's performance sample AFTER the
            // response has been sent, so it costs the user nothing. Position in
            // the stack is irrelevant — timing comes from LARAVEL_START.
            \App\Http\Middleware\RecordPerformanceSample::class,
        ]);

        $middleware->alias([
            'auth' => \App\Http\Middleware\Authenticate::class,
            'admin' => \App\Http\Middleware\EnsureIsAdmin::class,
            'broker-or-admin' => \App\Http\Middleware\EnsureIsBrokerOrAdmin::class,
            'super-admin' => \App\Http\Middleware\EnsureIsSuperAdmin::class,
            // The platform team only: is_god AND super admin (E-128). Narrower than
            // 'super-admin', which admits a global super admin who is not on the
            // team and admits is_god on its own. For the Platform team panel.
            'platform-team' => \App\Http\Middleware\EnsureIsPlatformTeam::class,
            // Subtree tier of the super panel: platform super-admins AND super-admins
            // of a tenant that has children, the latter confined to their own subtree.
            // 🔴 Only for endpoints that already scope themselves — see the class docblock.
            'super-panel' => \App\Http\Middleware\EnsureSuperPanelAccess::class,
            // Super-admin of SOMETHING — the platform, or the caller's own community.
            // Wider than 'super-admin' (which refuses is_tenant_super_admin) and
            // narrower than 'admin'. Unlike 'super-panel' it does NOT require the
            // community to have children, because the routes behind it act within a
            // single community. Admission only: the route must still scope its target.
            'tenant-super-admin' => \App\Http\Middleware\EnsureIsTenantSuperAdmin::class,
            // A second factor entered recently, before high-risk staff actions
            // (E-085). Attach PER ROUTE, after the route's admission gate.
            'step-up' => \App\Http\Middleware\RequireRecentSecondFactor::class,
            'federation.api' => \App\Http\Middleware\FederationApiAuth::class,
            'federation.external' => \App\Http\Middleware\EnsureExternalFederationEnabled::class,
            'partner.api' => \App\Http\Middleware\PartnerApiAuth::class,
            'partner.api.enabled' => \App\Http\Middleware\EnsurePartnerApiEnabled::class,
            'onboarding-required' => \App\Http\Middleware\EnsureOnboardingComplete::class,
            // Server-side legal-acceptance gate. Attach PER ROUTE, never to a
            // group. Default mode is `off` (config/legal.php) — deploying the code
            // must not start blocking members.
            'legal-acceptance' => \App\Http\Middleware\EnsureLegalAcceptance::class,
            'feature' => \App\Middleware\TenantFeatureMiddleware::class,
            'group.tab' => \App\Middleware\GroupTabFeatureMiddleware::class,
            'module' => \App\Middleware\TenantModuleMiddleware::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions) {
        // 🔴 REMOVED 2026-08-14 with the Blade accessible frontend: an
        // `App\Support\AccessibleErrorPage` renderable was registered HERE, FIRST,
        // to skin errors on `/{tenantSlug}/accessible/...` and on community
        // accessible domains with the GOV.UK layout.
        //
        // It is recorded rather than quietly dropped because leaving it in place
        // was actively harmful, not merely dead. Its `handles()` still matched any
        // path shaped `{slug}/accessible/...` and any host listed in
        // `tenants.accessible_domain`, then rendered `accessible-frontend::error`
        // — a view namespace that no longer resolves. So a clean 404 from a stale
        // bookmark became `InvalidArgumentException: View [error] not found`
        // thrown from INSIDE the exception handler, i.e. a hard 500.
        //
        // Error pages for the accessible frontend are web-uk's own concern now;
        // Laravel serves the API and should answer these with its normal
        // response. Do not reintroduce a Laravel-side accessible error skin
        // without a view that actually exists.

        // JSON error responses for API — see App\Exceptions\Handler
        $exceptions->renderable(function (\Illuminate\Validation\ValidationException $e) {
            return response()->json([
                'errors' => [
                    ['code' => 'validation_failed', 'message' => __('api.validation_failed'), 'details' => $e->errors()],
                ],
                'success' => false,
            ], 422, ['API-Version' => '2.0']);
        });

        $exceptions->renderable(function (\Illuminate\Auth\AuthenticationException $e) {
            return response()->json([
                'errors' => [
                    ['code' => 'auth_required', 'message' => __('api.auth_required_detail')],
                ],
                'success' => false,
            ], 401, ['API-Version' => '2.0']);
        });

        $exceptions->renderable(function (\Illuminate\Database\Eloquent\ModelNotFoundException $e) {
            $model = class_basename($e->getModel());
            return response()->json([
                'errors' => [
                    ['code' => 'not_found', 'message' => __('api.not_found', ['model' => $model])],
                ],
                'success' => false,
            ], 404, ['API-Version' => '2.0']);
        });

        $exceptions->renderable(function (\Symfony\Component\HttpKernel\Exception\TooManyRequestsHttpException $e) {
            return response()->json([
                'errors' => [
                    ['code' => 'rate_limited', 'message' => __('api.rate_limit_exceeded')],
                ],
                'success' => false,
                'retry_after' => $e->getHeaders()['Retry-After'] ?? null,
            ], 429, ['API-Version' => '2.0']);
        });

        // Symfony Console CLI-input noise — not application bugs. These fire
        // when an operator types a bad artisan command (`artisan tinker` with
        // tinker uninstalled, `artisan x --columns` with no such option, etc.).
        // Filtering them out of Sentry keeps the dashboard signal-to-noise high.
        $exceptions->dontReport([
            \Symfony\Component\Console\Exception\CommandNotFoundException::class,
            \Symfony\Component\Console\Exception\RuntimeException::class,
        ]);

        // Sentry — captures unhandled exceptions and wires tracing context.
        // Driven by config/sentry.php (which reads SENTRY_DSN_PHP from .env).
        Integration::handles($exceptions);
    })
    ->create();

// NOTE: App\Core\Database now delegates directly to DB::connection()->getPdo()
// so no explicit bridge setup is needed.

return $app;
