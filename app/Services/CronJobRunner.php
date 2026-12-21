<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Core\Env;
use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Models\User;
use App\Services\NewsletterService;
use App\Services\MatchingService;
use App\Services\NotificationDispatcher;
use App\Services\GeocodingService;
use App\Services\FederationEmailService;
use App\Services\GamificationService;
use App\Services\GamificationEmailService;
use App\Services\AchievementCampaignService;
use App\Services\DailyRewardService;
use App\Services\ChallengeService;
use App\Services\AbuseDetectionService;
use App\Services\GroupReportingService;
use App\Services\BalanceAlertService;
use App\Services\SmartMatchingEngine;
use App\Services\BrokerMessageVisibilityService;
use App\Services\GoalReminderService;
use App\Services\InactiveMemberService;
use App\Services\EventReminderService;
use App\Services\ListingExpiryService;
use App\Services\ListingExpiryReminderService;
use App\Services\JobVacancyService;
use App\Services\RecurringShiftService;
use App\Services\StoryService;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Str;

/**
 * Executes scheduled cron jobs (digests, newsletters, cleanup, matching, etc.).
 */
class CronJobRunner
{
    /** Most members the manual /cron/geocode-batch page looks up in one request. */
    public const MANUAL_GEOCODE_MEMBER_LIMIT = 20;

    /** The manual page stops starting member lookups after this many seconds (it runs inside a web request). */
    public const MANUAL_GEOCODE_BUDGET_SECONDS = 20.0;

    private ?float $jobStartTime = null;
    private ?string $currentJobId = null;

    private function checkAccess()
    {
        // 1. CLI Access is always allowed
        if (php_sapi_name() === 'cli') {
            return;
        }

        // 2. IP-based rate limiting — 120 requests per hour (cron runs every minute = 60/hr, 2x headroom)
        $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
        $rateLimitKey = 'cron-access:' . $ip;

        if (RateLimiter::tooManyAttempts($rateLimitKey, 120)) {
            $retryAfter = RateLimiter::availableIn($rateLimitKey);
            throw new \Symfony\Component\HttpKernel\Exception\HttpException(429, 'Too Many Requests: Rate limit exceeded. Retry after ' . $retryAfter . ' seconds.', [], ['Retry-After' => (string) $retryAfter]);
        }

        RateLimiter::hit($rateLimitKey, 3600);

        // 3. HTTP Access requires a Key
        // Try to get key from request query param or Header
        $key = request()->query('key');
        if (!$key) {
            $key = request()->header('X-Cron-Key');
        }

        // SECURITY: Require CRON_KEY to be explicitly set - no insecure defaults
        $validKey = Env::get('CRON_KEY');

        if (empty($validKey)) {
            \Log::error('SECURITY: CRON_KEY environment variable is not set. Cron access blocked.');
            throw new \Symfony\Component\HttpKernel\Exception\HttpException(503, 'Service Unavailable: Cron key not configured');
        }

        if (!$key || !hash_equals($validKey, $key)) {
            throw new \Symfony\Component\HttpKernel\Exception\HttpException(403, 'Access Denied: Invalid Cron Key');
        }
    }

    /**
     * Ensure the cron_logs table exists
     */
    private function ensureLogsTable(): void
    {
        try {
            // CREATE TABLE commits implicitly even with IF NOT EXISTS, ending
            // any transaction the caller has open. The table is in the schema,
            // so ask first and only create it when it is genuinely missing.
            if (\Illuminate\Support\Facades\Schema::hasTable('cron_logs')) {
                return;
            }
            DB::statement("
                CREATE TABLE IF NOT EXISTS cron_logs (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    job_id VARCHAR(100) NOT NULL,
                    status ENUM('success', 'error', 'running') DEFAULT 'running',
                    output TEXT,
                    duration_seconds DECIMAL(10,2),
                    executed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    executed_by INT,
                    tenant_id INT,
                    INDEX idx_job_id (job_id),
                    INDEX idx_executed_at (executed_at),
                    INDEX idx_status (status)
                )
            ");
        } catch (\Exception $e) {
            // Table likely exists or DB error - log and continue
            \Illuminate\Support\Facades\Log::warning("Cron logs table check: " . $e->getMessage());
        }
    }

    /**
     * Check if we're being called from the admin panel (which handles its own logging)
     */
    private function isInternalRun(): bool
    {
        return defined('CRON_INTERNAL_RUN') && CRON_INTERNAL_RUN === true;
    }

    /**
     * Start tracking a cron job execution
     */
    private function startJob(string $jobId): void
    {
        // Skip logging if called from admin panel (it handles its own logging)
        if ($this->isInternalRun()) {
            return;
        }

        $this->currentJobId = $jobId;
        $this->jobStartTime = microtime(true);
        $this->ensureLogsTable();
    }

    /**
     * Log the completion of a cron job
     */
    private function logJob(string $status, string $output): void
    {
        // Skip logging if called from admin panel (it handles its own logging)
        if ($this->isInternalRun()) {
            return;
        }

        if (!$this->currentJobId || !$this->jobStartTime) {
            return;
        }

        $duration = microtime(true) - $this->jobStartTime;
        // F-064: every CronJobRunner job runs across ALL communities, and its
        // output can name members of any of them. Log it platform-wide
        // (tenant_id NULL, visible only to platform super-admins) instead of
        // under whichever community TenantContext happens to hold.
        $tenantId = null;

        try {
            DB::insert(
                "INSERT INTO cron_logs (job_id, status, output, duration_seconds, executed_by, tenant_id) VALUES (?, ?, ?, ?, NULL, ?)",
                [
                    $this->currentJobId,
                    $status,
                    substr($output, 0, 65000),
                    round($duration, 2),
                    $tenantId,
                ]
            );
        } catch (\Exception $e) {
            \Illuminate\Support\Facades\Log::warning("Failed to log cron execution for {$this->currentJobId}: " . $e->getMessage());
        }

        $this->currentJobId = null;
        $this->jobStartTime = null;
    }

    /**
     * Log a sub-task executed within runAll() to cron_logs.
     * Called after each sub-task so the admin page shows per-job last run times.
     */
    private function logSubTask(string $jobId, string $status, string $output, float $startTime): void
    {
        $duration = microtime(true) - $startTime;
        // F-064: platform-wide job output — see logJob().
        $tenantId = null;
        try {
            DB::insert(
                "INSERT INTO cron_logs (job_id, status, output, duration_seconds, executed_by, tenant_id) VALUES (?, ?, ?, ?, NULL, ?)",
                [$jobId, $status, substr($output, 0, 65000), round($duration, 2), $tenantId]
            );
        } catch (\Exception $e) {
            // Silently fail — don't break the cron run
        }
    }

    /**
     * Execute a sub-task within runAll(), capturing output and logging to cron_logs.
     */
    private function runSubTask(string $jobId, callable $task): string
    {
        // Circuit breaker: if this task has failed 3+ times consecutively,
        // skip it for this run to avoid wasting resources on a broken task.
        // Resets automatically once a run succeeds.
        try {
            $recentRuns = DB::select(
                "SELECT status FROM cron_logs WHERE job_id = ? ORDER BY executed_at DESC LIMIT 3",
                [$jobId]
            );
            if (count($recentRuns) >= 3) {
                $allFailed = true;
                foreach ($recentRuns as $run) {
                    if ($run->status !== 'error') {
                        $allFailed = false;
                        break;
                    }
                }
                if ($allFailed) {
                    $msg = "CIRCUIT BREAKER: Skipped '{$jobId}' — failed 3+ times consecutively. Will auto-reset on next success.\n";
                    echo $msg;
                    return $msg;
                }
            }
        } catch (\Throwable $e) {
            // cron_logs table may not exist yet — skip circuit breaker check
        }

        $start = microtime(true);
        $status = 'success';
        ob_start();
        // Reset TenantContext before and after every sub-task so static state
        // from one task can never leak into the next. CronJobRunner's per-task
        // methods set context via forEachTenant or setById, and many tasks
        // call User::findById() which goes through HasTenantScope — without
        // a clean baseline a leaked tenant id from the previous task silently
        // breaks the Eloquent lookup.
        TenantContext::reset();
        try {
            $task();
        } catch (\Throwable $e) {
            echo "Error: " . $e->getMessage() . "\n";
            $status = 'error';
        } finally {
            TenantContext::reset();
        }
        $output = ob_get_clean() ?: '';
        $this->logSubTask($jobId, $status, $output, $start);
        return $output;
    }

    /**
     * Run Daily Digest
     * Should be triggered once every 24 hours via cron job.
     * URI: /cron/daily-digest
     */
    public function dailyDigest()
    {
        $this->checkAccess();
        $this->startJob('daily-digest');
        ob_start();
        try {
            $this->processDigest('daily');
            $output = ob_get_clean();
            echo $output;
            $this->logJob('success', $output);
        } catch (\Throwable $e) {
            $output = ob_get_clean() . "\nError: " . $e->getMessage();
            echo $output;
            $this->logJob('error', $output);
        }
    }

    /**
     * Run monthly digest.
     * Kept under the legacy method name for admin/manual trigger compatibility.
     * URI: /cron/weekly-digest
     */
    public function weeklyDigest()
    {
        $this->checkAccess();
        $this->startJob('monthly-digest');
        ob_start();
        try {
            $this->processDigest('monthly');
            $output = ob_get_clean();
            echo $output;
            $this->logJob('success', $output);
        } catch (\Throwable $e) {
            $output = ob_get_clean() . "\nError: " . $e->getMessage();
            echo $output;
            $this->logJob('error', $output);
        }
    }


    private function repairNotificationQueueTenantIds(): int
    {
        try {
            return DB::update(
                "UPDATE notification_queue q
                 JOIN users u ON u.id = q.user_id
                    SET q.tenant_id = u.tenant_id
                  WHERE q.tenant_id IS NULL"
            );
        } catch (\Throwable $e) {
            Log::warning('CronJobRunner: notification_queue tenant_id repair failed', [
                'error' => $e->getMessage(),
            ]);
            return 0;
        }
    }


    private function processDigest($frequency)
    {
        header('Content-Type: text/plain');
        echo "Starting $frequency digest processing...\n";

        $this->repairNotificationQueueTenantIds();

        $this->releaseStaleNotificationQueueRows($frequency, 30);

        // 1. Find users with pending items for this frequency
        // Deleted/anonymised accounts are excluded at the query level, not just
        // at the send guard. GDPR erasure rewrites users.email to
        // deleted_<id>_<hash>@anonymized.local and stamps deleted_at +
        // anonymized_at; those rows kept surfacing here, so every run believed
        // an erased person was still a recipient and spent a round trip
        // discovering they were not.
        $sql = "SELECT q.user_id, q.tenant_id, COUNT(*) as count
                FROM notification_queue q
                JOIN users u ON u.id = q.user_id AND u.tenant_id = q.tenant_id
                WHERE q.frequency = ? AND q.status = 'pending'
                  AND u.deleted_at IS NULL AND u.anonymized_at IS NULL
                GROUP BY q.user_id, q.tenant_id";

        $users = array_map(fn($r) => (array) $r, DB::select($sql, [$frequency]));

        if (empty($users)) {
            echo "No pending notifications for $frequency digest.\n";
            return;
        }

        echo "Found " . count($users) . " users to process.\n";

        foreach ($users as $uRow) {
            // Reset TenantContext at the start of every iteration.
            // The previous iteration left context set to the previous user's
            // tenant. User::findById() goes through Eloquent with HasTenantScope,
            // which adds WHERE tenant_id = <stale> — and silently returns null
            // for any user not on that tenant. This was the root cause of
            // "Skipping User ID X (No email/Invalid)" for every user across
            // all tenants except whichever happened to match the leaked context.
            TenantContext::reset();

            $userId = $uRow['user_id'];
            $userTenantId = (int) $uRow['tenant_id'];
            $count = $uRow['count'];

            TenantContext::setById($userTenantId);

            $user = User::findById($userId);
            if (!$user || empty($user['email'])) {
                echo "Skipping User ID $userId (No email/Invalid).\n";
                DB::update(
                    "UPDATE notification_queue
                        SET status = 'failed'
                      WHERE user_id = ? AND tenant_id = ? AND frequency = ? AND status = 'pending'",
                    [$userId, $userTenantId, $frequency]
                );
                continue;
            }

            // Set tenant context so email links and SMTP credentials are correct
            if (!empty($user['tenant_id'])) {
                TenantContext::setById($user['tenant_id']);
            }

            // Honour the user's digest preference. notification_queue rows
            // can accumulate from dispatch() before a user toggles their
            // setting off; this is the last gate before we actually send.
            // Default is true so legacy users with no JSON pref still get
            // their digest until they opt out.
            //
            // Items are still 'pending' here (the claim happens below); mark
            // them as suppressed so the audit trail does not claim an email was
            // sent when the recipient intentionally opted out of digests.
            try {
                $prefs = User::getNotificationPreferences($userId);
                if (!(bool) ($prefs['email_digest'] ?? true)) {
                    echo " - User has email_digest off, marking pending items as suppressed without emailing.\n";
                    DB::update(
                        "UPDATE notification_queue
                            SET status = 'suppressed', sent_at = NULL
                          WHERE user_id = ? AND frequency = ? AND status = 'pending'
                            AND tenant_id = ?",
                        [$userId, $frequency, $userTenantId]
                    );
                    continue;
                }
            } catch (\Throwable $prefError) {
                Log::debug('processDigest: could not read email_digest pref', [
                    'user_id' => $userId,
                    'error'   => $prefError->getMessage(),
                ]);
            }

            if ($this->isEmailSuppressed((string) $user['email'])) {
                echo " - Recipient is suppressed, marking pending items as suppressed without emailing.\n";
                $this->logSuppressedDigestEmail($user, $frequency, $userTenantId);
                DB::update(
                    "UPDATE notification_queue
                        SET status = 'suppressed', sent_at = NULL
                      WHERE user_id = ? AND frequency = ? AND status = 'pending'
                        AND tenant_id = ?",
                    [$userId, $frequency, $userTenantId]
                );
                continue;
            }

            echo "Processing User: {$user['name']} ($count items)...\n";

            $batchId = (string) Str::uuid();

            // Race condition fix: atomically claim this digest batch, then
            // fetch only rows carrying the batch id.
            $claimSql = "UPDATE notification_queue
                         SET status = 'processing',
                             processing_batch_id = ?,
                             processing_started_at = NOW(),
                             attempts = attempts + 1,
                             last_attempted_at = NOW(),
                             last_error = NULL
                         WHERE user_id = ? AND tenant_id = ? AND frequency = ? AND status = 'pending'";
            $claimed = DB::update($claimSql, [$batchId, $userId, $userTenantId, $frequency]);

            if ($claimed === 0) {
                echo " - Items already claimed by another runner, skipping.\n";
                continue;
            }

            // Fetch the items we just claimed
            $itemsSql = "SELECT * FROM notification_queue
                         WHERE user_id = ? AND tenant_id = ? AND frequency = ? AND status = 'processing'
                           AND processing_batch_id = ?
                         ORDER BY created_at ASC";
            $items = array_map(fn($r) => (array) $r, DB::select($itemsSql, [$userId, $userTenantId, $frequency, $batchId]));

            // Re-check category consent after claiming. An Events unsubscribe
            // may happen after enqueue; suppress only Events rows so unrelated
            // items in the same digest remain eligible.
            $items = $this->filterEventQueueItemsByPreference(
                $items,
                (int) $userId,
                $userTenantId,
                $batchId,
            );
            if ($items === []) {
                echo " - No claimed items remain eligible after Events delivery policy.\n";
                continue;
            }

            // Render digest in the RECIPIENT's preferred language — cron workers
            // default to config('app.locale') = 'en' otherwise.
            [$subject, $body] = LocaleContext::withLocale(
                $user['preferred_language'] ?? null,
                fn () => [
                    self::digestSubject($frequency),
                    $this->generateEmailHtml($user, $items, $frequency),
                ]
            );

            // Send Email
            $unsubscribeUrl = $this->notificationQueueUnsubscribeUrl($items, (int) $userId, $userTenantId);
            if (EmailDispatchService::sendRaw($user['email'], $subject, $body, null, null, $unsubscribeUrl, 'notification_digest', ['tenant_id' => (int) $user['tenant_id']])) {
                echo " - Email Sent.\n";

                // Mark as Sent
                // SECURITY: also scope by tenant_id to prevent a bad row (somehow
                // matching an ID range) from crossing tenants. The user's tenant
                // is the authoritative source here.
                $ids = array_column($items, 'id');
                if (!empty($ids)) {
                    $inQuery = implode(',', array_fill(0, count($ids), '?'));
                    $updateSql = "UPDATE notification_queue
                                     SET status = 'sent',
                                         sent_at = NOW(),
                                         processing_batch_id = NULL,
                                         processing_started_at = NULL,
                                         last_error = NULL
                                   WHERE id IN ($inQuery) AND tenant_id = ?";
                    DB::update($updateSql, array_merge($ids, [$userTenantId]));
                    echo " - Queue updated (Marked as sent).\n";
                }
            } else {
                echo " - FAILED to send email.\n";

                // Revert processing items back to pending so they can be retried
                $ids = array_column($items, 'id');
                if (!empty($ids)) {
                    $inQuery = implode(',', array_fill(0, count($ids), '?'));
                    $revertSql = "UPDATE notification_queue
                                     SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'pending' END,
                                         processing_batch_id = NULL,
                                         processing_started_at = NULL,
                                         last_error = ?
                                   WHERE id IN ($inQuery) AND tenant_id = ?";
                    DB::update($revertSql, array_merge(['notification digest send returned false'], $ids, [$userTenantId]));
                }
            }
        }

        TenantContext::reset();

        echo "Done.\n";
    }

    private function logSuppressedDigestEmail(array $user, string $frequency, int $tenantId): void
    {
        try {
            if (!\Illuminate\Support\Facades\Schema::hasTable('email_log')) {
                return;
            }

            $subject = LocaleContext::withLocale(
                $user['preferred_language'] ?? null,
                fn () => self::digestSubject($frequency)
            );

            DB::table('email_log')->insert([
                'tenant_id' => $tenantId,
                'user_id' => (int) $user['id'],
                'recipient_email' => (string) $user['email'],
                'category' => 'notification_digest',
                'subject' => mb_substr((string) $subject, 0, 255),
                'provider' => null,
                'status' => 'suppressed',
                'provider_message_id' => null,
                'error' => 'recipient on local suppression list',
                'sent_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        } catch (\Throwable $e) {
            Log::debug('processDigest: suppressed digest email_log insert failed', [
                'user_id' => $user['id'] ?? null,
                'tenant_id' => $tenantId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    private function logSuppressedNotificationQueueEmail(array $item, string $subject, int $tenantId): void
    {
        try {
            if (!\Illuminate\Support\Facades\Schema::hasTable('email_log')) {
                return;
            }

            DB::table('email_log')->insert([
                'tenant_id' => $tenantId,
                'user_id' => (int) ($item['user_id'] ?? 0),
                'recipient_email' => (string) ($item['email'] ?? ''),
                'category' => 'notification_queue',
                'subject' => mb_substr($subject, 0, 255),
                'provider' => null,
                'status' => 'suppressed',
                'provider_message_id' => null,
                'error' => 'recipient on local suppression list',
                'sent_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        } catch (\Throwable $e) {
            Log::debug('instant notification_queue: suppressed email_log insert failed', [
                'queue_id' => $item['id'] ?? null,
                'tenant_id' => $tenantId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    private function markNotificationQueueSuppressed(int $id, int $tenantId, string $batchId, string $reason = 'recipient on local suppression list'): void
    {
        DB::update(
            "UPDATE notification_queue
                SET status = 'suppressed',
                    sent_at = NULL,
                    processing_batch_id = NULL,
                    processing_started_at = NULL,
                    last_error = ?
              WHERE id = ? AND tenant_id = ? AND processing_batch_id = ?",
            [$reason, $id, $tenantId, $batchId]
        );
    }

    /**
     * @param list<array<string,mixed>> $items
     * @return list<array<string,mixed>>
     */
    private function filterEventQueueItemsByPreference(array $items, int $userId, int $tenantId, string $batchId): array
    {
        $eventItems = array_values(array_filter(
            $items,
            static fn (array $item): bool => EventNotificationPreferenceResolver::isEventActivityType(
                (string) ($item['activity_type'] ?? ''),
            ),
        ));
        if ($eventItems === []) {
            return $items;
        }

        return DB::transaction(function () use ($items, $eventItems, $userId, $tenantId, $batchId): array {
            // Serialize with unsubscribe/settings writes before re-resolving the
            // current cadence. A stale queue row is never authoritative.
            DB::table('users')
                ->where('id', $userId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first(['id']);

            $legacyFrequency = null;
            $removeIds = [];
            foreach ($eventItems as $item) {
                $id = (int) $item['id'];
                $activityType = (string) ($item['activity_type'] ?? '');
                $queuedFrequency = strtolower((string) ($item['frequency'] ?? ''));
                $eventId = (int) ($item['event_id'] ?? 0);

                if (!EventNotificationPreferenceResolver::allowsBackgroundActivity($tenantId, $activityType)) {
                    $this->updateClaimedEventQueueRow(
                        $id,
                        $userId,
                        $tenantId,
                        $batchId,
                        'suppressed',
                        $queuedFrequency,
                        'Events feature disabled for routine background delivery',
                    );
                    $removeIds[] = $id;
                    continue;
                }

                if ($eventId > 0) {
                    $resolution = EventNotificationPreferenceResolver::resolveForEvent(
                        $userId,
                        $tenantId,
                        $eventId,
                    );
                    $emailEnabled = (bool) ($resolution['channels']['email'] ?? false);
                    $currentFrequency = strtolower((string) ($resolution['cadence'] ?? 'off'));
                    $eventUnavailable = (string) (
                        $resolution['channel_sources']['email'] ?? ''
                    ) === 'subject_unavailable';
                    if ($eventUnavailable
                        && EventNotificationPreferenceResolver::isCriticalEventActivity($activityType)) {
                        // A cancellation/retraction already accepted into the
                        // durable queue must remain deliverable if the event is
                        // later deleted. Global Events consent/cadence is the
                        // only preference evidence still resolvable at send time.
                        $currentFrequency = EventNotificationPreferenceResolver::frequency(
                            $userId,
                            $tenantId,
                        );
                        $emailEnabled = $currentFrequency !== 'off';
                    }
                    if (! $emailEnabled) {
                        $this->updateClaimedEventQueueRow(
                            $id,
                            $userId,
                            $tenantId,
                            $batchId,
                            'suppressed',
                            $queuedFrequency,
                            'Events email disabled by current event/category/global preference',
                        );
                        $removeIds[] = $id;
                        continue;
                    }
                } else {
                    // Rows created before the additive Events context migration
                    // retain their established global Events cadence behavior.
                    $legacyFrequency ??= EventNotificationPreferenceResolver::frequency(
                        $userId,
                        $tenantId,
                    );
                    $currentFrequency = $legacyFrequency;
                }

                if ($currentFrequency === 'off') {
                    $this->updateClaimedEventQueueRow(
                        $id,
                        $userId,
                        $tenantId,
                        $batchId,
                        'suppressed',
                        $queuedFrequency,
                        'Events email disabled or recipient is not eligible',
                    );
                    $removeIds[] = $id;
                    continue;
                }

                if ($queuedFrequency !== $currentFrequency) {
                    // Move, do not send or discard: the current preference owns
                    // delivery. Clearing the claim makes the destination worker
                    // able to pick it up atomically after this transaction.
                    $this->updateClaimedEventQueueRow(
                        $id,
                        $userId,
                        $tenantId,
                        $batchId,
                        'pending',
                        $currentFrequency,
                        "Events cadence changed from {$queuedFrequency} to {$currentFrequency}",
                    );
                    $removeIds[] = $id;
                }
            }

            if ($removeIds === []) {
                return $items;
            }

            return array_values(array_filter(
                $items,
                static fn (array $item): bool => !in_array((int) $item['id'], $removeIds, true),
            ));
        }, 3);
    }

    private function updateClaimedEventQueueRow(
        int $id,
        int $userId,
        int $tenantId,
        string $batchId,
        string $status,
        string $frequency,
        string $reason,
    ): void {
        DB::table('notification_queue')
            ->where('id', $id)
            ->where('tenant_id', $tenantId)
            ->where('user_id', $userId)
            ->where('status', 'processing')
            ->where('processing_batch_id', $batchId)
            ->update([
                'status' => $status,
                'frequency' => $frequency,
                'sent_at' => null,
                'processing_batch_id' => null,
                'processing_started_at' => null,
                'last_error' => $reason,
            ]);
    }

    /**
     * @param list<array<string,mixed>> $items
     */
    private function notificationQueueUnsubscribeUrl(array $items, int $userId, int $tenantId): string
    {
        $containsOnlyEvents = $items !== [];
        foreach ($items as $item) {
            if (!EventNotificationPreferenceResolver::isEventActivityType((string) ($item['activity_type'] ?? ''))) {
                $containsOnlyEvents = false;
                break;
            }
        }

        if ($containsOnlyEvents) {
            return EventNotificationPreferenceResolver::unsubscribeUrl($userId, $tenantId);
        }

        return \App\Http\Controllers\Api\NotificationUnsubscribeController::buildSignedUrl(
            $userId,
            $tenantId,
            'digest',
        );
    }

    private function isEmailSuppressed(string $email): bool
    {
        try {
            if (!\Illuminate\Support\Facades\Schema::hasTable('email_suppression')) {
                return false;
            }

            return DB::table('email_suppression')
                ->where('email', $email)
                ->exists();
        } catch (\Throwable $e) {
            Log::debug('processDigest: suppression lookup failed', [
                'error' => $e->getMessage(),
            ]);

            return false;
        }
    }

    private function releaseStaleNotificationQueueRows(string $frequency, int $minutes): void
    {
        $minutes = max(1, $minutes);

        DB::update(
            "UPDATE notification_queue
                SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'pending' END,
                    processing_batch_id = NULL,
                    processing_started_at = NULL,
                    last_error = COALESCE(last_error, 'stale processing batch released')
              WHERE frequency = ?
                AND status = 'processing'
                AND (
                    processing_started_at < DATE_SUB(NOW(), INTERVAL {$minutes} MINUTE)
                    OR (processing_started_at IS NULL AND created_at < DATE_SUB(NOW(), INTERVAL {$minutes} MINUTE))
                )",
            [$frequency]
        );
    }

    private function markNotificationQueueAttemptFailed(int $id, int $tenantId, string $batchId, string $error): void
    {
        DB::update(
            "UPDATE notification_queue
                SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'pending' END,
                    processing_batch_id = NULL,
                    processing_started_at = NULL,
                    last_error = ?
              WHERE id = ? AND tenant_id = ? AND processing_batch_id = ?",
            [mb_substr($error, 0, 4000), $id, $tenantId, $batchId]
        );
    }

    public function runInstantQueue()
    {
        $this->checkAccess();
        $this->startJob('process-queue');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';

        try {
            echo "Processing Instant Queue...\n";

            $lockKey = 'notification_queue:instant:runner_lock';
            if (!Cache::add($lockKey, getmypid() ?: uniqid('runner_', true), 120)) {
                echo "Instant queue is already being processed by another runner.\n";
                $output = ob_get_clean();
                echo $output;
                $this->logJob('success', $output);
                return;
            }

            $this->repairNotificationQueueTenantIds();
            $this->releaseStaleNotificationQueueRows('instant', 10);
            $batchId = (string) Str::uuid();

            // Race condition fix: atomically claim up to 50 pending items.
            // The EXISTS test mirrors the JOIN in the fetch below on purpose: a
            // row this claims but the fetch drops would be stranded in
            // 'processing' and burn a retry on every sweep.
            $claimSql = "UPDATE notification_queue
                         SET status = 'processing',
                             processing_batch_id = ?,
                             processing_started_at = NOW(),
                             attempts = attempts + 1,
                             last_attempted_at = NOW(),
                             last_error = NULL
                         WHERE frequency = 'instant' AND status = 'pending' AND tenant_id IS NOT NULL
                           AND attempts < 3
                           AND EXISTS (
                               SELECT 1 FROM users u
                                WHERE u.id = notification_queue.user_id
                                  AND u.tenant_id = notification_queue.tenant_id
                                  AND u.deleted_at IS NULL
                                  AND u.anonymized_at IS NULL
                           )
                         ORDER BY created_at ASC
                         LIMIT 50";
            $claimed = DB::update($claimSql, [$batchId]);

            if ($claimed === 0) {
                echo "No pending instant notifications.\n";
            } else {
                // Fetch ONLY items we just claimed (status=processing) — use a batch marker
                // to avoid picking up stale items from crashed previous runs
                $sql = "SELECT q.*, u.email, u.name, u.tenant_id as user_tenant_id, u.preferred_language
                        FROM notification_queue q
                        JOIN users u ON q.user_id = u.id AND q.tenant_id = u.tenant_id
                        WHERE q.frequency = 'instant' AND q.status = 'processing'
                          AND u.deleted_at IS NULL AND u.anonymized_at IS NULL
                          AND q.processing_batch_id = ?
                        ORDER BY q.created_at ASC
                        LIMIT 50";

                $items = array_map(fn($r) => (array) $r, DB::select($sql, [$batchId]));

                foreach ($items as $item) {
                    // Per-item exception handling: one bad item must never affect others
                    try {
                        // Set tenant context so URLs and SMTP credentials are correct
                        if (!empty($item['user_tenant_id'])) {
                            TenantContext::setById($item['user_tenant_id']);
                        }

                        echo "Sending Instant ID {$item['id']} to {$item['email']}... ";

                        // Subject rendering must use recipient's preferred language
                        // (cron default is 'en'). resolveEmailSubject calls __() internally.
                        $subject = LocaleContext::withLocale(
                            $item['preferred_language'] ?? null,
                            fn () => self::resolveEmailSubject($item['activity_type'], $item['content_snippet'] ?? '')
                        );

                        $body = $item['email_body']
                            ?? self::renderPlainTextEmailBody((string) ($item['content_snippet'] ?? ''));

                        // Replace placeholder URLs in email body
                        $baseUrl = TenantContext::getFrontendUrl();
                        $basePath = TenantContext::getSlugPrefix();

                        // Replace {{MATCHES_URL}} placeholder
                        $body = str_replace('{{MATCHES_URL}}', $baseUrl . $basePath . '/matches', $body);

                        // Replace {{LISTING_URL}} placeholder (for hot/mutual match emails)
                        if (!empty($item['link']) && strpos($item['link'], '/listings/') !== false) {
                            $body = str_replace('{{LISTING_URL}}', $baseUrl . $basePath . $item['link'], $body);
                        }

                        // Replace {{EXCHANGE_URL}} placeholder (for exchange notifications)
                        if (!empty($item['link']) && strpos($item['link'], '/exchanges/') !== false) {
                            $body = str_replace('{{EXCHANGE_URL}}', $baseUrl . $basePath . $item['link'], $body);
                        }

                        $itemTenantId = (int) ($item['tenant_id'] ?? $item['user_tenant_id'] ?? 0);
                        $eligibleItems = $this->filterEventQueueItemsByPreference(
                            [$item],
                            (int) ($item['user_id'] ?? 0),
                            $itemTenantId,
                            $batchId,
                        );
                        if ($eligibleItems === []) {
                            echo "EVENTS OPT-OUT.\n";
                            continue;
                        }
                        if ($this->isEmailSuppressed((string) ($item['email'] ?? ''))) {
                            $this->logSuppressedNotificationQueueEmail($item, $subject, $itemTenantId);
                            $this->markNotificationQueueSuppressed((int) $item['id'], $itemTenantId, $batchId);
                            echo "SUPPRESSED.\n";
                            continue;
                        }

                        $auditCategory = self::resolveNotificationQueueAuditCategory((string) ($item['activity_type'] ?? ''));
                        $unsubscribeUrl = EventNotificationPreferenceResolver::isEventActivityType((string) ($item['activity_type'] ?? ''))
                            ? EventNotificationPreferenceResolver::unsubscribeUrl((int) $item['user_id'], $itemTenantId)
                            : null;

                        if (EmailDispatchService::sendRaw($item['email'], $subject, $body, null, null, $unsubscribeUrl, $auditCategory, ['tenant_id' => $itemTenantId])) {
                            DB::update(
                                "UPDATE notification_queue
                                    SET status = 'sent',
                                        sent_at = NOW(),
                                        processing_batch_id = NULL,
                                        processing_started_at = NULL,
                                        last_error = NULL
                                  WHERE id = ? AND tenant_id = ? AND processing_batch_id = ?",
                                [$item['id'], $itemTenantId, $batchId]
                            );
                            echo "OK.\n";
                        } else {
                            $this->markNotificationQueueAttemptFailed((int) $item['id'], $itemTenantId, $batchId, 'notification queue send returned false');
                            echo "FAILED.\n";
                        }
                    } catch (\Throwable $itemError) {
                        // Release this individual item for a capped retry without
                        // affecting the rest of the claimed batch.
                        echo "ERROR: {$itemError->getMessage()}\n";
                        try {
                            $this->markNotificationQueueAttemptFailed(
                                (int) $item['id'],
                                (int) ($item['tenant_id'] ?? $item['user_tenant_id'] ?? 0),
                                $batchId,
                                $itemError->getMessage()
                            );
                        } catch (\Throwable $dbError) {
                            echo "Could not mark item {$item['id']} as failed: {$dbError->getMessage()}\n";
                        }
                    }
                }
            }

            TenantContext::reset();

            // Clean up stale rows from crashed runs without touching another
            // active runner's current batch.
            $this->releaseStaleNotificationQueueRows('instant', 10);
            Cache::forget($lockKey);

            echo "Done.\n";
        } catch (\Throwable $e) {
            if (isset($lockKey)) {
                Cache::forget($lockKey);
            }
            TenantContext::reset();
            echo "\nError: " . $e->getMessage() . "\n";
            $status = 'error';

            // Release only this runner's batch. Per-item send failures are retried
            // up to the attempts cap; another runner's active batch is untouched.
            if (isset($batchId)) {
                DB::update(
                    "UPDATE notification_queue
                        SET status = CASE WHEN attempts >= 3 THEN 'failed' ELSE 'pending' END,
                            processing_batch_id = NULL,
                            processing_started_at = NULL,
                            last_error = ?
                      WHERE frequency = 'instant' AND status = 'processing'
                        AND processing_batch_id = ?",
                    [mb_substr($e->getMessage(), 0, 4000), $batchId]
                );
            }
        }

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    /**
     * Queued activity type => the `email_log.category` its email is logged
     * under (instant and digest sends alike). Anything not listed is logged as
     * `notification_queue`; event activity types as `event_reminder`.
     * 🔴 EmailTriggerAuditService counts every category this can produce as
     * evidence that a sent queue row really sent an email
     * (notificationQueueAuditCategories()); one missing there raises a false
     * critical alarm.
     */
    private const NOTIFICATION_QUEUE_AUDIT_CATEGORIES = [
        'new_message' => 'message',
        'message_received' => 'message',
        'voice_message' => 'message',

        'connection_request' => 'connection',
        'connection_accepted' => 'connection',
        'friend_request' => 'connection',
        'friend_accepted' => 'connection',

        'vol_application_received' => 'volunteering',
        'vol_application_submitted' => 'volunteering',
        'vol_application_approved' => 'volunteering',
        'vol_application_declined' => 'volunteering',
        'vol_volunteer_removed' => 'volunteering',
        'vol_hours_approved' => 'volunteering',
        'vol_shift_reminder' => 'volunteering',
        'vol_expense_status' => 'volunteering',

        'goal_reminder' => 'goal_reminder',

        'marketplace_order' => 'marketplace',
        'marketplace_offer' => 'marketplace',
        'marketplace_payment' => 'marketplace',
        'marketplace_rating' => 'marketplace',
        'marketplace_report' => 'marketplace',

        'listing_approved' => 'listing',
        'listing_rejected' => 'listing',
        'listing_expiry' => 'listing',
        'listing_expiry_reminder' => 'listing',
        'saved_search_match' => 'listing',

        'hot_match' => 'job_alert',
        'mutual_match' => 'job_alert',
        'match_digest' => 'job_alert',
        'match_approval_request' => 'job_alert',
        'match_approved' => 'job_alert',
        'match_rejected' => 'job_alert',
        'job_alert' => 'job_alert',

        'new_topic' => 'group',
        'new_reply' => 'group',
        'mention' => 'group',
        'group_member_joined' => 'group',
        'group_role_changed' => 'group',

        'exchange_request' => 'exchange',
        'exchange_update' => 'exchange',
        'exchange_completed' => 'exchange',

        // Linked / sub-account relationship requests, approvals, and proxy
        // actions (a carer posted or spent for the member). Needs an
        // explicit category so these appear as their own line in the email
        // trigger audit rather than being lumped into 'notification_queue' —
        // see EmailTriggerAuditService::eventMatrix().
        'sub_account_request' => 'sub_account',
        'sub_account_approved' => 'sub_account',
        'sub_account_proxy_listing' => 'sub_account',
        'sub_account_proxy_transfer' => 'sub_account',
        'sub_account_permissions_expanded' => 'sub_account',
        'sub_account_permissions_changed' => 'sub_account',
        'sub_account_revoked' => 'sub_account',
        'support_action_withdrawn' => 'sub_account',
        'support_action_lapsed' => 'sub_account',
    ];

    /**
     * Map queued activity types to stable email audit matrix categories.
     */
    private static function resolveNotificationQueueAuditCategory(string $activityType): string
    {
        if (EventNotificationPreferenceResolver::isEventActivityType($activityType)) {
            return 'event_reminder';
        }

        return self::NOTIFICATION_QUEUE_AUDIT_CATEGORIES[$activityType] ?? 'notification_queue';
    }

    /**
     * Every `email_log.category` a notification-queue email can be logged
     * under, for EmailTriggerAuditService's evidence check.
     *
     * @return list<string>
     */
    public static function notificationQueueAuditCategories(): array
    {
        $categories = array_values(array_unique([
            ...array_values(self::NOTIFICATION_QUEUE_AUDIT_CATEGORIES),
            'event_reminder',
            'notification_queue',
        ]));
        sort($categories);

        return $categories;
    }

    /**
     * Convert a plain notification snippet into a minimal HTML body.
     *
     * The snippet also feeds bells, push and digest text, so it must remain
     * plain at rest. Escape only at this HTML sink, before adding line breaks.
     */
    private static function renderPlainTextEmailBody(string $snippet): string
    {
        return nl2br(
            htmlspecialchars($snippet, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'),
            false,
        );
    }

    /**
     * Map activity_type to a human-readable email subject line.
     */
    private static function resolveEmailSubject(string $activityType, string $contentSnippet = ''): string
    {
        if ($activityType === 'new_topic') {
            $snippet = substr(strip_tags($contentSnippet), 0, 50) . '...';
            return __('emails.notification_subject.new_topic', ['snippet' => $snippet]);
        }

        $key = "emails.notification_subject.{$activityType}";
        $translated = __($key);

        // If the key was not found, fall back to the default subject
        return $translated !== $key ? $translated : __('emails.notification_subject.default', ['community' => self::communityName()]);
    }

    /**
     * The digest email's subject, naming the recipient's community (the
     * caller has set its context). It said "from Project NEXUS" until Nov 2026.
     */
    private static function digestSubject(string $frequency): string
    {
        return __('emails.digest.subject', ['frequency' => $frequency, 'community' => self::communityName()]);
    }

    /** The name of the community in context, for subjects that name the sender. */
    private static function communityName(): string
    {
        try {
            $name = trim((string) (TenantContext::get()['name'] ?? ''));
        } catch (\Throwable) {
            $name = '';
        }

        return $name !== '' ? $name : (string) __('emails.common.fallback_tenant_name');
    }

    private function generateEmailHtml($user, $items, $frequency)
    {
        // Simple HTML Template
        $viewLabel = __('emails.digest.view_item');
        $listHtml = '';
        foreach ($items as $item) {
            // isoFormat's localised tokens render both the month name AND the
            // field order in the recipient's locale (the caller wraps this in
            // LocaleContext::withLocale). translatedFormat('M j, g:i a')
            // translated the month name but kept the American order for every
            // language.
            $date = \Illuminate\Support\Carbon::parse($item['created_at'])
                ->locale(\App\I18n\FormattingLocale::carbon())
                ->isoFormat('ll LT');
            $snippet = htmlspecialchars($item['content_snippet']);
            $link = $item['link'] ? TenantContext::getFrontendUrl() . TenantContext::getSlugPrefix() . $item['link'] : '#';

            $listHtml .= "
            <div style='margin-bottom: 15px; padding-bottom: 15px; border-bottom: 1px solid #eee;'>
                <div style='font-size: 14px; color: #333;'>$snippet</div>
                <div style='font-size: 12px; color: #888; margin-top: 4px;'>
                    $date - <a href='$link' style='color: #4f46e5; text-decoration: none;'>{$viewLabel}</a>
                </div>
            </div>";
        }

        $freqLabel = in_array($frequency, ['instant', 'daily', 'weekly', 'monthly'], true)
            ? __('emails.digest.frequency_' . $frequency)
            : ucfirst($frequency);
        $digestTitle = __('emails.digest.title', ['frequency' => $freqLabel]);
        $userName = htmlspecialchars($user['name'] ?? __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
        $digestGreeting = __('emails.digest.greeting', ['name' => $userName]);
        $digestOptedIn = __('emails.digest.opted_in_notice', ['frequency' => $freqLabel]);
        $manageNotifications = __('emails.digest.manage_notifications');
        $settingsUrl = TenantContext::getFrontendUrl() . TenantContext::getSlugPrefix() . '/dashboard?tab=notifications';
        $tenantName = htmlspecialchars(TenantContext::get()['name'] ?? __('emails.common.platform_name'), ENT_QUOTES, 'UTF-8');
        $digestIntro = __('emails.digest.intro', ['community' => $tenantName]);
        $allRightsReserved = __('emails.footer.all_rights_reserved');
        $year = date('Y');
        $hasEvents = collect($items)->contains(
            static fn (array $item): bool => EventNotificationPreferenceResolver::isEventActivityType(
                (string) ($item['activity_type'] ?? ''),
            ),
        );
        $hasOtherActivity = collect($items)->contains(
            static fn (array $item): bool => !EventNotificationPreferenceResolver::isEventActivityType(
                (string) ($item['activity_type'] ?? ''),
            ),
        );
        $eventsUnsubscribeAction = '';
        if ($hasEvents && $hasOtherActivity) {
            $eventsUnsubscribeUrl = htmlspecialchars(
                EventNotificationPreferenceResolver::unsubscribeUrl(
                    (int) ($user['id'] ?? 0),
                    (int) ($user['tenant_id'] ?? 0),
                ),
                ENT_QUOTES,
                'UTF-8',
            );
            $eventsUnsubscribeLabel = __('emails.digest.unsubscribe_events');
            $eventsUnsubscribeAction = "<p><a href='{$eventsUnsubscribeUrl}' style='color: #aaa;'>{$eventsUnsubscribeLabel}</a></p>";
        }

        return "
        <html>
        <body style='font-family: sans-serif; line-height: 1.5; color: #333;'>
            <div style='max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #ddd; border-radius: 8px;'>
                <p style='margin: 0 0 4px; font-size: 14px; font-weight: 600; color: #4f46e5;'>{$tenantName}</p>
                <h2 style='color: #4f46e5; margin-top: 0;'>{$digestTitle}</h2>
                <p>{$digestGreeting}</p>
                <p>{$digestIntro}</p>

                <div style='margin-top: 20px; border-top: 2px solid #eee; padding-top: 20px;'>
                    $listHtml
                </div>

                <div style='margin-top: 30px; font-size: 12px; color: #aaa; text-align: center;'>
                    <p>{$digestOptedIn}</p>
                    <p><a href='{$settingsUrl}' style='color: #aaa;'>{$manageNotifications}</a></p>
                    {$eventsUnsubscribeAction}
                    <p>&copy; {$year} {$tenantName}. {$allRightsReserved}</p>
                </div>
            </div>
        </body>
        </html>
        ";
    }

    /**
     * Process Scheduled Newsletters
     * Called internally by runAll() every 5 minutes and by admin panel manual trigger.
     * NOT an HTTP endpoint — the /cron/* routes were removed (2026-04-02, email bombing fix).
     */
    public function processNewsletters()
    {
        $this->checkAccess();
        $this->startJob('process-newsletters');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';

        try {
            echo "Processing scheduled newsletters...\n";
            $processed = NewsletterService::processScheduled();
            echo "Processed $processed scheduled newsletters.\n";
            echo "Done.\n";
        } catch (\Exception $e) {
            echo "Error: " . $e->getMessage() . "\n";
            \Illuminate\Support\Facades\Log::warning("Newsletter cron error: " . $e->getMessage());
            $status = 'error';
        }

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    /**
     * Process Recurring Newsletters
     * Called internally by runAll() every 15 minutes and by admin panel manual trigger.
     * NOT an HTTP endpoint — the /cron/* routes were removed (2026-04-02, email bombing fix).
     */
    public function processRecurring()
    {
        $this->checkAccess();
        $this->startJob('process-recurring');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';

        try {
            echo "Processing recurring newsletters...\n";
            $processed = NewsletterService::processRecurring();
            echo "Processed $processed recurring newsletters.\n";
            echo "Done.\n";
        } catch (\Exception $e) {
            echo "Error: " . $e->getMessage() . "\n";
            \Illuminate\Support\Facades\Log::warning("Recurring newsletter cron error: " . $e->getMessage());
            $status = 'error';
        }

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    /**
     * Process Newsletter Queue (for large sends)
     * Called internally by runAll() every minute and by admin panel manual trigger.
     * NOT an HTTP endpoint — the /cron/* routes were removed (2026-04-02, email bombing fix).
     */
    public function processNewsletterQueue()
    {
        $this->checkAccess();
        $this->startJob('process-newsletter-queue');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';
        $totalSent = 0;
        $totalFailed = 0;

        try {
            echo "Processing newsletter queue...\n";

            // Find newsletters with queue work that can be claimed by NewsletterService::processQueue().
            // Only newsletters being sent, oldest first, so leftover rows of a
            // newsletter that is not being sent cannot fill the slots
            // (E-145 r2-email-01; same rule as processNewsletterQueueInternal()).
            $sql = "SELECT DISTINCT nq.newsletter_id FROM newsletter_queue nq
                    INNER JOIN newsletters n ON n.id = nq.newsletter_id AND n.tenant_id = nq.tenant_id
                    INNER JOIN tenants t ON t.id = nq.tenant_id AND t.is_active = 1
                    WHERE n.status = 'sending'
                      AND (
                           nq.status = 'pending'
                           OR (
                               nq.status = 'failed'
                               AND nq.attempts < 5
                               AND (nq.last_attempted_at IS NULL
                                    OR NOW() >= nq.last_attempted_at + INTERVAL (POW(nq.attempts, 2) * 60) SECOND)
                           )
                           OR (
                               nq.status = 'processing'
                               AND nq.last_attempted_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE)
                           )
                      )
                    ORDER BY nq.newsletter_id ASC
                    LIMIT 10";
            $pending = array_map(fn($r) => (array) $r, DB::select($sql));

            foreach ($pending as $row) {
                TenantContext::reset();

                $newsletter = \App\Models\Newsletter::findById($row['newsletter_id']);
                if ($newsletter && $newsletter['status'] === 'sending') {
                    TenantContext::setById($newsletter['tenant_id']);

                    // Process ALL pending items for this newsletter (loop until done)
                    // Use smaller batches and pauses to avoid overwhelming the server
                    $batchSize = 25; // Smaller batches for stability
                    $batchCount = 0;
                    $newsletterSent = 0;
                    $newsletterFailed = 0;

                    do {
                        $result = NewsletterService::processQueue($row['newsletter_id'], $batchSize);
                        $batchSent = $result['sent'] ?? 0;
                        $batchFailed = $result['failed'] ?? 0;
                        $newsletterSent += $batchSent;
                        $newsletterFailed += $batchFailed;
                        $batchCount++;

                        // Check if there are more pending
                        $stats = \App\Models\Newsletter::getQueueStats($row['newsletter_id']);
                        $morePending = ($stats['pending'] ?? 0) > 0;

                        if ($batchSent > 0) {
                            echo "   Batch $batchCount: Sent $batchSent, Failed $batchFailed\n";
                            ob_flush();
                            flush();
                            // Pause between batches to prevent server overload
                            if ($morePending) {
                                sleep(2);
                            }
                        }
                    } while ($morePending && $batchSent > 0);

                    echo "Newsletter {$row['newsletter_id']}: Total sent $newsletterSent, failed $newsletterFailed\n";
                    $totalSent += $newsletterSent;
                    $totalFailed += $newsletterFailed;
                }
            }

            TenantContext::reset();

            echo "Complete: Sent $totalSent emails, $totalFailed failed.\n";
            echo "Done.\n";
        } catch (\Exception $e) {
            TenantContext::reset();
            echo "Error: " . $e->getMessage() . "\n";
            \Illuminate\Support\Facades\Log::warning("Newsletter queue cron error: " . $e->getMessage());
            $status = 'error';
        }

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    /**
     * Cleanup expired tokens and old data
     * Called internally by runAll() daily at midnight and by admin panel manual trigger.
     * NOT an HTTP endpoint — the /cron/* routes were removed (2026-04-02, email bombing fix).
     */
    public function cleanup()
    {
        // DELIBERATELY CROSS-TENANT (2026-07-09 audit): this is platform-wide
        // maintenance run from cron. The DELETE/UPDATE statements below
        // intentionally omit tenant_id — they expire rows by their own
        // row-level expiry/staleness across ALL tenants. Do NOT add tenant
        // filters here (it would break the cleanup), and do NOT copy these
        // query shapes into request-path code.
        $this->checkAccess();
        $this->startJob('cleanup');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';

        echo "Running cleanup tasks...\n";

        $tasks = [];

        // 1. Clean expired password reset tokens (using reset_token_expiry column)
        try {
            $sql = "UPDATE users SET reset_token = NULL WHERE reset_token IS NOT NULL AND (reset_token_expiry IS NOT NULL AND reset_token_expiry < NOW())";
            DB::update($sql);
            $tasks[] = "Cleaned expired password reset tokens";
        } catch (\Exception $e) {
            // Column may not exist in this schema version
            $tasks[] = "Password reset tokens: skipped (column not found)";
        }

        // 1b. Clean expired password_resets links: reset links after 1 hour,
        // account invitations at their own expires_at (7 days) — never by age alone.
        try {
            app(\App\Services\Auth\PasswordResetTokens::class)->deleteExpired();
            $tasks[] = "Cleaned expired password_resets entries";
        } catch (\Exception $e) {
            $tasks[] = "password_resets table: skipped (" . $e->getMessage() . ")";
        }

        // 2a. Expire pending digest items older than 7 days.
        //
        // Without this, the daily-digest cron will eventually send a member
        // a "what happened to your group" email summarising activity that's
        // weeks or months old — they don't want a 7-week-old digest, and
        // the queue accumulates rows forever if the user has email_digest=off
        // and the dispatch path keeps inserting new rows.
        //
        // We mark them 'failed' (not 'sent') so the audit trail is honest
        // about the fact they were never delivered, and the 30-day sent-row
        // cleanup below will reap them.
        try {
            $expired = DB::update(
                "UPDATE notification_queue
                    SET status = 'failed'
                  WHERE status = 'pending'
                    AND created_at < DATE_SUB(NOW(), INTERVAL 7 DAY)"
            );
            $tasks[] = "Expired {$expired} stale digest queue rows older than 7 days";
        } catch (\Exception $e) {
            $tasks[] = "Stale digest expiry: " . $e->getMessage();
        }

        // 2a-bis. Drop queue rows belonging to erased accounts.
        try {
            $erased = $this->clearErasedAccountNotificationQueue();
            $tasks[] = "Cleared {$erased} notification queue rows for erased accounts";
        } catch (\Exception $e) {
            $tasks[] = "Erased-account queue cleanup: " . $e->getMessage();
        }

        // 2b. Clean old notification queue items (older than 30 days, already sent, failed, or suppressed)
        // notification_queue housekeeping — tenant_id column added 2026-03-29; cleans up stale rows.
        try {
            $sql = "DELETE FROM notification_queue WHERE status IN ('sent', 'failed', 'suppressed') AND COALESCE(sent_at, created_at) < DATE_SUB(NOW(), INTERVAL 30 DAY)";
            $deleted = DB::delete($sql);
            $tasks[] = "Cleaned {$deleted} old notification queue entries";
        } catch (\Exception $e) {
            $tasks[] = "Notification queue: " . $e->getMessage();
        }

        // 2c. Clean old email_log rows (older than 90 days).
        // The audit trail is most useful for the recent past; older rows
        // are kept long enough to investigate deliverability issues but
        // not so long that the table grows unbounded.
        try {
            $deleted = DB::delete(
                "DELETE FROM email_log WHERE created_at < DATE_SUB(NOW(), INTERVAL 90 DAY)"
            );
            $tasks[] = "Cleaned {$deleted} email_log rows older than 90 days";
        } catch (\Exception $e) {
            // Table may not exist on older deployments
            $tasks[] = "email_log: skipped (" . $e->getMessage() . ")";
        }

        // 3. Clean expired newsletter suppression entries
        // Global cleanup across all tenants — expired suppression rows (tenant_id present, but expiry is row-level not tenant-scoped); not user-facing.
        try {
            $sql = "DELETE FROM newsletter_suppression_list WHERE expires_at IS NOT NULL AND expires_at < NOW()";
            DB::delete($sql);
            $tasks[] = "Cleaned expired suppression list entries";
        } catch (\Exception $e) {
            // Table may not exist
            $tasks[] = "Suppression list: skipped or " . $e->getMessage();
        }

        // 4. Clean old newsletter tracking data (older than 90 days)
        // DISABLED: newsletter_link_clicks table missing
        // Global cleanup across all tenants — expired click tracking (tenant_id present), not user-facing.
        /*
        try {
            $sql = "DELETE FROM newsletter_link_clicks WHERE clicked_at < DATE_SUB(NOW(), INTERVAL 90 DAY)";
            DB::delete($sql);
            $tasks[] = "Cleaned old newsletter click tracking data";
        } catch (\Exception $e) {
            // Table may not exist
        }
        */

        // 5. Clean old API logs if they exist
        // DISABLED: api_logs table missing
        // Global cleanup across all tenants — expired request logs (tenant_id present), not user-facing.
        /*
        try {
            $sql = "DELETE FROM api_logs WHERE created_at < DATE_SUB(NOW(), INTERVAL 30 DAY)";
            DB::delete($sql);
            $tasks[] = "Cleaned old API logs";
        } catch (\Exception $e) {
            // Table may not exist
        }
        */

        // 6. Clean expired API tokens
        // Global cleanup across all tenants — expired auth tokens (table not present in current schema; user-keyed if added), not user-facing.
        if (\Illuminate\Support\Facades\Schema::hasTable('api_tokens')) {
            try {
                DB::delete("DELETE FROM api_tokens WHERE expires_at IS NOT NULL AND expires_at < NOW()");
                $tasks[] = "Cleaned expired API tokens";
            } catch (\Exception $e) {
                $tasks[] = "API tokens: skipped (" . $e->getMessage() . ")";
            }
        }

        // 7. Clean expired password_resets links (duplicate of step 1b, kept for safety).
        try {
            app(\App\Services\Auth\PasswordResetTokens::class)->deleteExpired();
            $tasks[] = "Cleaned expired password_resets entries";
        } catch (\Exception $e) {
            $tasks[] = "password_resets: skipped (" . $e->getMessage() . ")";
        }

        // 8. Expire stale exchange requests (pending_provider > 14 days)
        try {
            $expired = DB::update(
                "UPDATE exchange_requests SET status = 'expired', updated_at = NOW()
                 WHERE status = 'pending_provider' AND created_at < DATE_SUB(NOW(), INTERVAL 14 DAY)"
            );
            $tasks[] = "Expired $expired stale exchange requests";
        } catch (\Exception $e) {
            $tasks[] = "Exchange expiry: skipped (" . $e->getMessage() . ")";
        }

        foreach ($tasks as $task) {
            echo " - $task\n";
        }

        echo "Done.\n";

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    /**
     * Run all cron tasks (master scheduler)
     * Called every minute via `artisan schedule:run` (Laravel scheduler in bootstrap/app.php).
     * The HTTP /cron/run-all route was removed (2026-04-02) to prevent duplicate execution.
     * The ONLY trigger is: docker exec nexus-php-app php artisan schedule:run (host crontab).
     *
     * Schedule overview:
     *   Every run:    Instant queue, newsletter queue
     *   Every 5 min:  Scheduled newsletters
     *   Every 15 min: Recurring newsletters
     *   Every 30 min: Geocode batch, warm match cache
     *   Hourly :00:   Hot matches, gamification campaigns, abuse detection, session/token cleanup
     *   Hourly :30:   Challenge expiry check
     *   00:00:        Daily cleanup, story cleanup, leaderboard snapshot
     *   01:00:        Streak milestones
     *   03:00:        Gamification daily tasks
     *   06:00:        Recurring shift generation
     *   07:00:        Abuse daily report
     *   08:00:        Daily digest, balance alerts, job expiry
     *   09:00:        Match digest daily
     *   Every 6 hrs:  Verification reminders
     *   04:30:        Expire abandoned verifications
     *   Fri 17:00:    Weekly digest
     *   Sun 02:00:    Abuse cleanup
     *   Sun 03:00:    Gamification cleanup
     *   Sun 03:30:    Purge old verification sessions
     *   Mon 04:00:    Gamification weekly digest
     *   Mon 09:00:    Federation digest, group digests, match digest weekly
     */
    public function runAll()
    {
        $this->checkAccess();

        // Acquire exclusive lock — prevents concurrent execution from HTTP + scheduler.
        // If another runner holds the lock, bail immediately to avoid double-sends.
        // TTL must comfortably exceed the scheduler's withoutOverlapping(30) window
        // in bootstrap/app.php so the cache lock never expires before the mutex.
        $lock = Cache::lock('cron:run-all', 1800); // 30-minute TTL
        if (!$lock->get()) {
            if (php_sapi_name() !== 'cli') {
                header('Content-Type: text/plain');
            }
            echo "Cron already running — skipped to prevent duplicate execution.\n";
            return;
        }

        try {
            $this->runAllInternal();
        } finally {
            $lock->release();
        }
    }

    /**
     * Internal implementation of runAll(), called under exclusive lock.
     */
    private function runAllInternal(): void
    {
        $this->startJob('run-all');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';

        $minute = (int) date('i');
        $hour = (int) date('H');
        $dayOfWeek = (int) date('w'); // 0 = Sunday
        $dayOfMonth = (int) date('j');
        $taskNum = 0;

        try {
            echo "=== NEXUS Cron Runner ===\n";
            echo "Time: " . date('Y-m-d H:i:s') . " (min=$minute, hour=$hour, dow=$dayOfWeek)\n\n";

            // ── EVERY RUN (every minute) ──
            $taskNum++;
            echo "[{$taskNum}] Processing instant queue...\n";
            echo $this->runSubTask('process-queue', fn() => $this->runInstantQueueInternal());

            $taskNum++;
            echo "\n[{$taskNum}] Processing newsletter queue...\n";
            echo $this->runSubTask('process-newsletter-queue', fn() => $this->processNewsletterQueueInternal());

            // ── EVERY 5 MINUTES ──
            if ($minute % 5 === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Processing scheduled newsletters...\n";
                echo $this->runSubTask('process-newsletters', function () {
                    $processed = NewsletterService::processScheduled();
                    echo "   Processed $processed scheduled newsletters.\n";
                });

                $taskNum++;
                echo "\n[{$taskNum}] Retrying failed webhooks...\n";
                echo $this->runSubTask('retry-failed-webhooks', fn() => $this->retryFailedWebhooksInternal());
            }

            // ── EVERY 15 MINUTES ──
            if ($minute % 15 === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Processing recurring newsletters...\n";
                echo $this->runSubTask('process-recurring', function () {
                    $processed = NewsletterService::processRecurring();
                    echo "   Processed $processed recurring newsletters.\n";
                });

                $taskNum++;
                echo "\n[{$taskNum}] Event reminders...\n";
                echo $this->runSubTask('event-reminders', fn() => $this->eventRemindersInternal());
            }

            // ── EVERY 30 MINUTES ──
            if ($minute % 30 === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Batch geocoding...\n";
                echo $this->runSubTask('geocode-batch', fn() => $this->geocodeBatchInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Volunteer pre-shift reminders...\n";
                echo $this->runSubTask('volunteer-pre-shift', fn() => $this->volunteerPreShiftRemindersInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Volunteer post-shift feedback...\n";
                echo $this->runSubTask('volunteer-post-shift', fn() => $this->volunteerPostShiftFeedbackInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Volunteer waitlist offer expiry...\n";
                echo $this->runSubTask('volunteer-waitlist-expiry', fn() => $this->volunteerWaitlistExpiryInternal());
            }

            if ($minute === 30) {
                $taskNum++;
                echo "\n[{$taskNum}] Warming match cache...\n";
                echo $this->runSubTask('warm-match-cache', fn() => $this->warmMatchCacheInternal());
            }

            // ── HOURLY (at :00) ──
            if ($minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Hot match notifications...\n";
                echo $this->runSubTask('notify-hot-matches', fn() => $this->notifyHotMatchesInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Gamification campaigns...\n";
                echo $this->runSubTask('gamification-campaigns', fn() => $this->gamificationCampaignsInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Abuse detection...\n";
                echo $this->runSubTask('abuse-detection', fn() => $this->abuseDetectionInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Cleaning sessions & tokens...\n";
                echo $this->runSubTask('cleanup-sessions', fn() => $this->cleanSessionsAndTokensInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Expiring monitoring restrictions...\n";
                echo $this->runSubTask('expire-monitoring', fn() => $this->expireMonitoringRestrictionsInternal());

                // Hourly since 18 Dec 2026: an ended story is deleted, files
                // and all, unless it is in a highlight (owner decision).
                $taskNum++;
                echo "\n[{$taskNum}] Story cleanup (delete ended stories)...\n";
                echo $this->runSubTask('story-cleanup', function () {
                    $removed = (new StoryService())->cleanupExpired();
                    echo "   Story cleanup complete: {$removed} ended stories removed.\n";
                });
            }

            // ── HOURLY (at :30) ──
            if ($minute === 30) {
                $taskNum++;
                echo "\n[{$taskNum}] Challenge expiry check...\n";
                echo $this->runSubTask('gamification-challenges', fn() => $this->gamificationChallengeCheckInternal());
            }

            // ── DAILY ──
            if ($hour === 0 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Running daily cleanup...\n";
                echo $this->runSubTask('cleanup', fn() => $this->cleanupInternal());

                $taskNum++;
                echo "\n[{$taskNum}] GDPR export cleanup (expired files)...\n";
                echo $this->runSubTask('gdpr-export-cleanup', function () {
                    $cleaned = (new \App\Services\Enterprise\GdprService())->cleanupExpiredExports();
                    echo "   GDPR export cleanup complete: {$cleaned} expired files removed.\n";
                });

                $taskNum++;
                echo "\n[{$taskNum}] Leaderboard snapshot...\n";
                echo $this->runSubTask('gamification-leaderboard', fn() => $this->gamificationLeaderboardSnapshotInternal());
            }

            if ($hour === 1 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Streak milestones...\n";
                echo $this->runSubTask('gamification-streaks', fn() => $this->gamificationStreakMilestonesInternal());
            }

            if ($hour === 3 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Gamification daily tasks...\n";
                echo $this->runSubTask('gamification-daily', fn() => $this->gamificationDailyInternal());
            }

            if ($hour === 4 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Regenerating XML sitemaps...\n";
                echo $this->runSubTask('sitemap-generate', fn() => $this->sitemapGenerateInternal());
            }

            if ($hour === 5 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Volunteer lapsed nudge...\n";
                echo $this->runSubTask('volunteer-lapsed-nudge', fn() => $this->volunteerLapsedNudgeInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Volunteer expiry warnings...\n";
                echo $this->runSubTask('volunteer-expiry-warnings', fn() => $this->volunteerExpiryWarningsInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Guardian consent expiry...\n";
                echo $this->runSubTask('volunteer-expire-consents', fn() => $this->volunteerExpireConsentsInternal());
            }

            if ($hour === 6 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Recurring shift generation...\n";
                echo $this->runSubTask('recurring-shifts', fn() => $this->recurringShiftGenerationInternal());
            }

            if ($hour === 7 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Abuse daily report...\n";
                echo $this->runSubTask('abuse-daily-report', fn() => $this->abuseDetectionDailyReportInternal());
            }

            if ($hour === 10 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Offers & requests round-up...\n";
                echo $this->runSubTask('listings-digest', fn() => $this->listingsDigestInternal());
            }

            if ($hour === 8 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Processing daily digest...\n";
                echo $this->runSubTask('daily-digest', fn() => $this->processDigest('daily'));

                $taskNum++;
                echo "\n[{$taskNum}] Balance alerts...\n";
                echo $this->runSubTask('balance-alerts', fn() => $this->balanceAlertsInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Goal reminders...\n";
                echo $this->runSubTask('goal-reminders', fn() => $this->goalRemindersInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Listing expiry processing...\n";
                echo $this->runSubTask('listing-expiry', fn() => $this->listingExpiryInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Listing expiry reminders...\n";
                echo $this->runSubTask('listing-expiry-reminders', fn() => $this->listingExpiryRemindersInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Job expiry processing...\n";
                echo $this->runSubTask('job-expiry', fn() => $this->jobExpiryInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Featured job expiry...\n";
                echo $this->runSubTask('featured-job-expiry', fn() => $this->featuredJobExpiryInternal());
            }

            if ($hour === 2 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Inactive member detection...\n";
                echo $this->runSubTask('inactive-members', fn() => $this->inactiveMemberDetectionInternal());
            }

            if ($hour === 9 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Match digest daily...\n";
                echo $this->runSubTask('match-digest-daily', fn() => $this->matchDigestInternal('daily'));

                // Fortnightly digest: every second Monday.
                if (self::isFortnightlyMatchDigestDay(new \DateTimeImmutable())) {
                    $taskNum++;
                    echo "\n[{$taskNum}] Match digest fortnightly...\n";
                    echo $this->runSubTask('match-digest-fortnightly', fn() => $this->matchDigestInternal('fortnightly'));
                }
            }

            // ── WEEKLY ──
            if ($dayOfMonth === 1 && $hour === 17 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Processing monthly digest...\n";
                echo $this->runSubTask('monthly-digest', fn() => $this->processDigest('monthly'));
            }

            if ($dayOfWeek === 0 && $hour === 2 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Abuse cleanup...\n";
                echo $this->runSubTask('abuse-cleanup', fn() => $this->abuseDetectionCleanupInternal());
            }

            if ($dayOfWeek === 0 && $hour === 3 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Gamification cleanup...\n";
                echo $this->runSubTask('gamification-cleanup', fn() => $this->gamificationCleanupInternal());
            }

            if ($dayOfMonth === 1 && $hour === 4 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Gamification monthly digest...\n";
                echo $this->runSubTask('gamification-monthly-digest', fn() => $this->gamificationWeeklyDigestInternal());
            }

            if ($dayOfMonth === 1 && $hour === 9 && $minute === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Federation monthly digest...\n";
                echo $this->runSubTask('federation-monthly-digest', fn() => $this->processFederationWeeklyDigestInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Group monthly digests...\n";
                echo $this->runSubTask('group-monthly-digest', fn() => $this->groupWeeklyDigestsInternal());

                $taskNum++;
                echo "\n[{$taskNum}] Match digest monthly...\n";
                echo $this->runSubTask('match-digest-monthly', fn() => $this->matchDigestInternal('monthly'));
            }

            // ── IDENTITY VERIFICATION TASKS ──
            // These were previously triggered via curl cron entries hitting HTTP endpoints
            // that no longer exist. Migrated into runAll() on 2026-04-02.

            // Every 6 hours: send verification reminders to users with incomplete verifications
            if ($minute === 0 && $hour % 6 === 0) {
                $taskNum++;
                echo "\n[{$taskNum}] Verification reminders...\n";
                echo $this->runSubTask('verification-reminders', function () {
                    $sent = \App\Services\Identity\RegistrationOrchestrationService::sendVerificationReminders();
                    echo "   Sent {$sent} verification reminders.\n";
                });
            }

            // Daily at 4:30 AM: expire abandoned verification sessions (72h+)
            if ($hour === 4 && $minute === 30) {
                $taskNum++;
                echo "\n[{$taskNum}] Expire abandoned verifications...\n";
                echo $this->runSubTask('expire-verifications', function () {
                    $expired = \App\Services\Identity\RegistrationOrchestrationService::expireAbandonedSessions();
                    echo "   Expired {$expired} abandoned verification sessions.\n";
                });
            }

            // Weekly (Sunday 3:30 AM): purge completed/expired sessions older than 180 days
            if ($dayOfWeek === 0 && $hour === 3 && $minute === 30) {
                $taskNum++;
                echo "\n[{$taskNum}] Purge old verification sessions...\n";
                echo $this->runSubTask('purge-verification-sessions', function () {
                    $purged = \App\Services\Identity\RegistrationOrchestrationService::purgeOldSessions(180);
                    echo "   Purged {$purged} old verification sessions.\n";
                });
            }

            echo "\n=== Cron Run Complete ({$taskNum} tasks checked) ===\n";
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::error('[CronJobRunner] Fatal error', [
                'error' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);
            echo "\nFatal Error: " . $e->getMessage() . "\n";
            $status = 'error';
        }

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    /**
     * Internal method for queue processing (no access check)
     */
    private function runInstantQueueInternal()
    {
        $lockKey = 'notification_queue:instant:runner_lock';
        if (!Cache::add($lockKey, getmypid() ?: uniqid('runner_', true), 120)) {
            echo "   Instant queue is already being processed by another runner.\n";
            return;
        }

        try {
        $this->repairNotificationQueueTenantIds();
        $this->releaseStaleNotificationQueueRows('instant', 10);
        $batchId = (string) Str::uuid();

        // Race condition fix: atomically claim up to 50 pending items.
        // The EXISTS test mirrors the JOIN in the fetch below on purpose — see
        // runInstantQueue().
        $claimSql = "UPDATE notification_queue
                     SET status = 'processing',
                         processing_batch_id = ?,
                         processing_started_at = NOW(),
                         attempts = attempts + 1,
                         last_attempted_at = NOW(),
                         last_error = NULL
                     WHERE frequency = 'instant' AND status = 'pending' AND tenant_id IS NOT NULL
                       AND attempts < 3
                       AND EXISTS (
                           SELECT 1 FROM users u
                            WHERE u.id = notification_queue.user_id
                              AND u.tenant_id = notification_queue.tenant_id
                              AND u.deleted_at IS NULL
                              AND u.anonymized_at IS NULL
                       )
                     ORDER BY created_at ASC
                     LIMIT 50";
        $claimed = DB::update($claimSql, [$batchId]);

        if ($claimed === 0) {
            echo "   No pending instant notifications.\n";
            return;
        }

        // Fetch ONLY items we just claimed (limit matches claim batch).
        // preferred_language is loaded so the subject (and any locale-aware
        // body interpolation) renders in the recipient's locale, not the
        // cron worker's. Mirrors the public runInstantQueue() at line 409.
        $sql = "SELECT q.*, u.email, u.name, u.tenant_id as user_tenant_id, u.preferred_language
                FROM notification_queue q
                JOIN users u ON q.user_id = u.id AND q.tenant_id = u.tenant_id
                WHERE q.frequency = 'instant' AND q.status = 'processing'
                  AND u.deleted_at IS NULL AND u.anonymized_at IS NULL
                  AND q.processing_batch_id = ?
                ORDER BY q.created_at ASC
                LIMIT 50";

        $items = array_map(fn($r) => (array) $r, DB::select($sql, [$batchId]));

        $sent = 0;
        foreach ($items as $item) {
            // Per-item exception handling: one bad item must never affect others
            try {
                // Set tenant context so SMTP credentials are correct
                if (!empty($item['user_tenant_id'])) {
                    TenantContext::setById($item['user_tenant_id']);
                }

                // Subject rendering must use recipient's preferred language
                // (cron worker default is the system locale, not the user's).
                // Same pattern as public runInstantQueue().
                $subject = LocaleContext::withLocale(
                    $item['preferred_language'] ?? null,
                    fn () => self::resolveEmailSubject($item['activity_type'], $item['content_snippet'] ?? '')
                );

                $body = $item['email_body']
                    ?? self::renderPlainTextEmailBody((string) ($item['content_snippet'] ?? ''));

                // Replace placeholder URLs in email body
                $baseUrl = TenantContext::getFrontendUrl();
                $basePath = TenantContext::getSlugPrefix();
                $body = str_replace('{{MATCHES_URL}}', $baseUrl . $basePath . '/matches', $body);
                if (!empty($item['link']) && strpos($item['link'], '/listings/') !== false) {
                    $body = str_replace('{{LISTING_URL}}', $baseUrl . $basePath . $item['link'], $body);
                }
                if (!empty($item['link']) && strpos($item['link'], '/exchanges/') !== false) {
                    $body = str_replace('{{EXCHANGE_URL}}', $baseUrl . $basePath . $item['link'], $body);
                }

                $itemTenantId = (int) ($item['tenant_id'] ?? $item['user_tenant_id'] ?? 0);
                $eligibleItems = $this->filterEventQueueItemsByPreference(
                    [$item],
                    (int) ($item['user_id'] ?? 0),
                    $itemTenantId,
                    $batchId,
                );
                if ($eligibleItems === []) {
                    continue;
                }
                if ($this->isEmailSuppressed((string) ($item['email'] ?? ''))) {
                    $this->logSuppressedNotificationQueueEmail($item, $subject, $itemTenantId);
                    $this->markNotificationQueueSuppressed((int) $item['id'], $itemTenantId, $batchId);
                    continue;
                }

                $auditCategory = self::resolveNotificationQueueAuditCategory((string) ($item['activity_type'] ?? ''));
                $unsubscribeUrl = EventNotificationPreferenceResolver::isEventActivityType((string) ($item['activity_type'] ?? ''))
                    ? EventNotificationPreferenceResolver::unsubscribeUrl((int) $item['user_id'], $itemTenantId)
                    : null;

                if (EmailDispatchService::sendRaw($item['email'], $subject, $body, null, null, $unsubscribeUrl, $auditCategory, ['tenant_id' => $itemTenantId])) {
                    DB::update(
                        "UPDATE notification_queue
                            SET status = 'sent',
                                sent_at = NOW(),
                                processing_batch_id = NULL,
                                processing_started_at = NULL,
                                last_error = NULL
                          WHERE id = ? AND tenant_id = ? AND processing_batch_id = ?",
                        [$item['id'], $itemTenantId, $batchId]
                    );
                    $sent++;
                } else {
                    $this->markNotificationQueueAttemptFailed((int) $item['id'], $itemTenantId, $batchId, 'notification queue send returned false');
                }
            } catch (\Throwable $itemError) {
                // Release this individual item for a capped retry without leaving
                // it stuck in processing.
                echo "   ERROR on item {$item['id']}: {$itemError->getMessage()}\n";
                try {
                    $this->markNotificationQueueAttemptFailed(
                        (int) $item['id'],
                        (int) ($item['tenant_id'] ?? $item['user_tenant_id'] ?? 0),
                        $batchId,
                        $itemError->getMessage()
                    );
                } catch (\Throwable $dbError) {
                    // Last resort — log but don't crash the batch
                }
            }
        }

        TenantContext::reset();

        // Clean up stale rows from crashed runs without touching another
        // active runner's current batch.
        $this->releaseStaleNotificationQueueRows('instant', 10);

        echo "   Sent $sent instant notifications.\n";
        } finally {
            TenantContext::reset();
            Cache::forget($lockKey);
        }
    }

    /**
     * Internal method for newsletter queue processing
     */
    private function processNewsletterQueueInternal()
    {
        // Only newsletters that are being sent are candidates, oldest first.
        // Without the status filter, rows left behind by a newsletter that is
        // not being sent (which the loop below skips) filled all five slots
        // and stopped every other newsletter on the platform from finishing
        // (E-145 r2-email-01). A community the platform team has switched off
        // sends nothing; its send resumes if it is switched back on
        // (E-145 r2-email-03).
        $sql = "SELECT DISTINCT nq.newsletter_id FROM newsletter_queue nq
                INNER JOIN newsletters n ON n.id = nq.newsletter_id AND n.tenant_id = nq.tenant_id
                INNER JOIN tenants t ON t.id = nq.tenant_id AND t.is_active = 1
                WHERE n.status = 'sending'
                  AND (
                       nq.status = 'pending'
                       OR (
                           nq.status = 'failed'
                           AND nq.attempts < 5
                           AND (nq.last_attempted_at IS NULL
                                OR NOW() >= nq.last_attempted_at + INTERVAL (POW(nq.attempts, 2) * 60) SECOND)
                       )
                       OR (
                           nq.status = 'processing'
                           AND nq.last_attempted_at < DATE_SUB(NOW(), INTERVAL 10 MINUTE)
                       )
                  )
                ORDER BY nq.newsletter_id ASC
                LIMIT 5";
        $pending = array_map(fn($r) => (array) $r, DB::select($sql));

        if (empty($pending)) {
            echo "   No pending newsletter queues.\n";
            return;
        }

        // Time-box the drain. runAll() holds a global mutex; an unbounded
        // drain of a large newsletter used to hold it across exact-minute
        // gates (08:00 digests, 00:00 leaderboard snapshot, monthly jobs),
        // silently skipping them for the whole day/month. Remaining items
        // are picked up by the next every-minute tick.
        $deadline = time() + 45;

        try {
            foreach ($pending as $row) {
                TenantContext::reset();

                $newsletter = \App\Models\Newsletter::findById($row['newsletter_id']);
                if ($newsletter && $newsletter['status'] === 'sending') {
                    TenantContext::setById($newsletter['tenant_id']);

                    // Smaller batches with pauses for stability
                    $batchSize = 25;
                    $newsletterSent = 0;
                    $newsletterFailed = 0;

                    do {
                        // Pass the REMAINING budget down. processQueue() loops over
                        // batches internally until the queue is empty, so without a
                        // budget the first call drains everything and the deadline
                        // check below never gets a turn - the time-box described
                        // above was ineffective until this was plumbed through.
                        $result = NewsletterService::processQueue(
                            $row['newsletter_id'],
                            $batchSize,
                            max(1, $deadline - time())
                        );
                        $batchSent = $result['sent'] ?? 0;
                        $batchFailed = $result['failed'] ?? 0;
                        $newsletterSent += $batchSent;
                        $newsletterFailed += $batchFailed;

                        $stats = \App\Models\Newsletter::getQueueStats($row['newsletter_id']);
                        $morePending = ($stats['pending'] ?? 0) > 0;

                        // Pause between batches to prevent server overload
                        if ($morePending && $batchSent > 0 && time() < $deadline) {
                            sleep(2);
                        }
                    } while ($morePending && $batchSent > 0 && time() < $deadline);

                    $note = ($morePending && time() >= $deadline) ? ' (time-boxed; continuing next tick)' : '';
                    echo "   Newsletter {$row['newsletter_id']}: Sent $newsletterSent, failed $newsletterFailed{$note}\n";
                }

                if (time() >= $deadline) {
                    break;
                }
            }
        } finally {
            TenantContext::reset();
        }
    }

    /**
     * Internal cleanup method
     *
     * DELIBERATELY CROSS-TENANT (2026-07-09 audit): platform-wide cron
     * maintenance. The unscoped DELETE/UPDATEs expire rows by row-level
     * expiry across ALL tenants — do NOT add tenant filters, and do NOT
     * copy these query shapes into request-path code.
     */
    /**
     * Delete notification_queue rows belonging to erased accounts.
     *
     * The digest and instant runners deliberately skip users with deleted_at /
     * anonymized_at set, so their rows are never claimed and never reach a
     * terminal status of their own. Erasure now deletes them at source
     * (GdprService, UserService::deleteAccount); this sweep clears rows left by
     * accounts erased before that change, and is the safety net if a future
     * erasure path forgets. The predicate is the same one the recipient queries
     * use, so the two cannot drift apart.
     *
     * Deleted rather than marked failed: content_snippet and email_body are the
     * erased person's own data, and nothing here was ever sent, so there is no
     * delivery audit trail worth keeping for another 30 days of retention.
     *
     * DELIBERATELY CROSS-TENANT, like the rest of this cron maintenance — the
     * join pins each queue row to a user in its own tenant.
     */
    private function clearErasedAccountNotificationQueue(): int
    {
        return (int) DB::delete(
            "DELETE q FROM notification_queue q
               JOIN users u ON u.id = q.user_id AND u.tenant_id = q.tenant_id
              WHERE u.deleted_at IS NOT NULL OR u.anonymized_at IS NOT NULL"
        );
    }

    private function cleanupInternal()
    {
        // Each step below catches its own error and carries on, so the run is
        // logged as success; CleanUpStepFailures notes each failed step for
        // the Platform team's Clean-up jobs page. It never throws.
        \App\Support\Scheduling\CleanUpStepFailures::startRun('cleanup');

        try {
            DB::update("UPDATE users SET reset_token = NULL WHERE reset_token IS NOT NULL AND (reset_token_expiry IS NOT NULL AND reset_token_expiry < NOW())");
            echo "   Cleaned expired reset tokens.\n";
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup', 'reset_tokens');
            Log::warning('[CronCleanup] Failed to clean expired reset tokens: ' . $e->getMessage());
        }

        try {
            $erasedQueueRows = $this->clearErasedAccountNotificationQueue();
            echo "   Cleared {$erasedQueueRows} notification queue rows for erased accounts.
";

            DB::delete("DELETE FROM notification_queue WHERE status = 'sent' AND sent_at < DATE_SUB(NOW(), INTERVAL 30 DAY)");
            echo "   Cleaned old notification queue.\n";
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup', 'notification_queue');
            Log::warning('[CronCleanup] Failed to clean notification queue: ' . $e->getMessage());
        }

        try {
            DB::delete("DELETE FROM newsletter_suppression_list WHERE expires_at IS NOT NULL AND expires_at < NOW()");
            echo "   Cleaned expired suppressions.\n";
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup', 'suppressions');
            Log::warning('[CronCleanup] Failed to clean expired suppressions: ' . $e->getMessage());
        }

        // Clean expired password_resets links (reset: 1 hour; invitation: its expires_at).
        try {
            app(\App\Services\Auth\PasswordResetTokens::class)->deleteExpired();
            echo "   Cleaned expired password_resets.\n";
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup', 'password_resets');
            Log::warning('[CronCleanup] Failed to clean expired password_resets: ' . $e->getMessage());
        }

        // Clean expired API tokens (table not present in current schema; guarded so
        // the nightly cleanup doesn't log a warning on every run)
        if (\Illuminate\Support\Facades\Schema::hasTable('api_tokens')) {
            try {
                DB::delete("DELETE FROM api_tokens WHERE expires_at IS NOT NULL AND expires_at < NOW()");
                echo "   Cleaned expired API tokens.\n";
            } catch (\Exception $e) {
                \App\Support\Scheduling\CleanUpStepFailures::note('cleanup', 'api_tokens');
                Log::warning('[CronCleanup] Failed to clean expired API tokens: ' . $e->getMessage());
            }
        }

        // Clean old match cache entries (older than 24 hours)
        // Global cleanup across all tenants — expired/stale data (tenant_id present, but expiry is row-level), not user-facing.
        try {
            DB::delete("DELETE FROM match_cache WHERE expires_at < NOW()");
            echo "   Cleaned expired match cache.\n";
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup', 'match_cache');
            Log::warning('[CronCleanup] Failed to clean expired match cache: ' . $e->getMessage());
        }

        // Clean old cron_logs entries (older than 30 days)
        try {
            DB::delete("DELETE FROM cron_logs WHERE executed_at < DATE_SUB(NOW(), INTERVAL 30 DAY)");
            echo "   Cleaned old cron logs.\n";
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup', 'cron_logs');
            Log::warning('[CronCleanup] Failed to clean old cron logs: ' . $e->getMessage());
        }

        // Expire stale exchange requests stuck in pending_provider for 14+ days
        try {
            $expired = DB::update(
                "UPDATE exchange_requests SET status = 'expired', updated_at = NOW()
                 WHERE status = 'pending_provider'
                 AND created_at < DATE_SUB(NOW(), INTERVAL 14 DAY)"
            );
            if ($expired > 0) {
                echo "   Expired $expired stale exchange requests (pending_provider > 14 days).\n";
            }
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup', 'exchange_requests');
            Log::warning('[CronCleanup] Failed to expire stale exchange requests: ' . $e->getMessage());
        }
    }

    /**
     * Internal method to process federation weekly digest
     */
    private function processFederationWeeklyDigestInternal()
    {
        try {
            $sql = "SELECT u.id, u.tenant_id
                    FROM users u
                    INNER JOIN federation_user_settings fus ON u.id = fus.user_id
                    WHERE u.status = 'active'
                    AND fus.federation_optin = 1
                    AND fus.email_notifications = 1
                    AND u.email IS NOT NULL";

            $users = array_map(fn($r) => (array) $r, DB::select($sql));

            if (empty($users)) {
                echo "   No users eligible for federation digest.\n";
                return;
            }

            $sent = 0;
            foreach ($users as $user) {
                try {
                    if (FederationEmailService::sendWeeklyDigest($user['id'], $user['tenant_id'])) {
                        $sent++;
                    }
                } catch (\Exception $e) {
                    // Continue on individual user errors
                }
            }

            echo "   Sent $sent federation digests.\n";
        } catch (\Exception $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Process Daily Match Digests
     * Sends match digest notifications to users who opted for daily frequency.
     * URI: /cron/match-digest-daily
     */
    public function matchDigestDaily()
    {
        $this->checkAccess();
        $this->startJob('match-digest-daily');
        ob_start();
        try {
            $this->processMatchDigest('daily');
            $output = ob_get_clean();
            echo $output;
            $this->logJob('success', $output);
        } catch (\Throwable $e) {
            $output = ob_get_clean() . "\nError: " . $e->getMessage();
            echo $output;
            $this->logJob('error', $output);
        }
    }

    /**
     * Process Weekly Match Digests
     * Sends match digest notifications to users who opted for weekly frequency.
     * URI: /cron/match-digest-weekly
     */
    public function matchDigestWeekly()
    {
        $this->checkAccess();
        $this->startJob('match-digest-monthly');
        ob_start();
        try {
            $this->processMatchDigest('monthly');
            $output = ob_get_clean();
            echo $output;
            $this->logJob('success', $output);
        } catch (\Throwable $e) {
            $output = ob_get_clean() . "\nError: " . $e->getMessage();
            echo $output;
            $this->logJob('error', $output);
        }
    }

    /**
     * Internal method to process match digests
     */
    private function processMatchDigest($frequency)
    {
        header('Content-Type: text/plain');
        echo "Starting $frequency match digest processing...\n";
        // The scheduled task and this "run now" entry are one implementation.
        $this->matchDigestInternal((string) $frequency);
        echo "Done.\n";
    }

    /**
     * Notify users of new hot matches (real-time)
     * This should be called when a new listing is created.
     * Can also be run periodically to catch any missed notifications.
     * URI: /cron/notify-hot-matches
     */
    public function notifyHotMatches()
    {
        $this->checkAccess();
        $this->startJob('notify-hot-matches');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';

        try {
            echo "Processing match alerts for new listings...\n";
            // The scheduled task and this "run now" entry are one
            // implementation. (This method used to carry its own copy: the
            // retired v1 scorer, a hard-coded 85, and a dedup query on a
            // match_history action that is not in the column's enum.)
            $this->notifyHotMatchesInternal();
            echo "Done.\n";
        } catch (\Throwable $e) {
            echo "\nError: " . $e->getMessage() . "\n";
            $status = 'error';
        }

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    /**
     * Batch geocode users and listings without coordinates
     * URI: /cron/geocode-batch
     */
    public function geocodeBatch()
    {
        $this->checkAccess();
        $this->startJob('geocode-batch');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';

        try {
            echo "Starting batch geocoding...\n\n";

            // Get stats first
            $stats = GeocodingService::getStats();
            echo "Current Status:\n";
            echo "  Users with coordinates: {$stats['users_with_coords']}\n";
            echo "  Users needing geocoding: {$stats['users_without_coords']}\n";
            echo "  Listings with coordinates: {$stats['listings_with_coords']}\n";
            echo "  Listings needing geocoding: {$stats['listings_without_coords']}\n";
            echo '  Cache entries: ' . ($stats['cache_entries'] ?? 0) . "\n\n";

            // Geocode users across all tenants, marking each attempt so an
            // unfindable town cannot block the rest. This page runs inside a
            // web request, so it is kept short; the scheduled
            // members:geocode-pending command works through the rest.
            echo "Geocoding users...\n";
            $userResults = GeocodingService::geocodePendingUsers(
                self::MANUAL_GEOCODE_MEMBER_LIMIT,
                self::MANUAL_GEOCODE_BUDGET_SECONDS
            );
            echo "  Processed: {$userResults['processed']}\n";
            echo "  Success: {$userResults['success']}\n";
            echo "  Failed: {$userResults['failed']}\n\n";

            // Geocode listings (limit to 50 per run)
            echo "Geocoding listings...\n";
            $listingResults = GeocodingService::batchGeocodeListings(50);
            echo "  Processed: {$listingResults['processed']}\n";
            echo "  Success: {$listingResults['success']}\n";
            echo "  Failed: {$listingResults['failed']}\n\n";

            echo "Done.\n";
        } catch (\Throwable $e) {
            echo "\nError: " . $e->getMessage() . "\n";
            $status = 'error';
        }

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    /**
     * Process federation monthly digest.
     * Kept under the legacy method name for admin/manual trigger compatibility.
     * URI: /cron/federation-weekly-digest
     */
    public function federationWeeklyDigest()
    {
        $this->checkAccess();
        $this->startJob('federation-monthly-digest');

        header('Content-Type: text/plain');
        ob_start();
        $status = 'success';

        try {
            echo "Starting federation monthly digest processing...\n";

            // Find all users who have federation opted in and email notifications enabled
            $sql = "SELECT u.id, u.tenant_id, u.email, u.first_name
                    FROM users u
                    INNER JOIN federation_user_settings fus ON u.id = fus.user_id
                    WHERE u.status = 'active'
                    AND fus.federation_optin = 1
                    AND fus.email_notifications = 1
                    AND u.email IS NOT NULL";

            $users = array_map(fn($r) => (array) $r, DB::select($sql));

            if (empty($users)) {
                echo "No users eligible for federation monthly digest.\n";
                echo "Done.\n";
                $output = ob_get_clean();
                echo $output;
                $this->logJob($status, $output);
                return;
            }

            echo "Found " . count($users) . " users to check for federation activity.\n";

            $sent = 0;
            $skipped = 0;
            $errors = 0;

            foreach ($users as $user) {
                try {
                    // sendWeeklyDigest returns false if user has no activity
                    if (FederationEmailService::sendWeeklyDigest($user['id'], $user['tenant_id'])) {
                        echo "  User {$user['id']}: Sent digest.\n";
                        $sent++;
                    } else {
                        echo "  User {$user['id']}: No federation activity, skipped.\n";
                        $skipped++;
                    }
                } catch (\Exception $e) {
                    echo "  User {$user['id']}: Error - " . $e->getMessage() . "\n";
                    $errors++;
                }
            }

            echo "\nSent: $sent, Skipped (no activity): $skipped, Errors: $errors\n";
            echo "Done.\n";
        } catch (\Throwable $e) {
            echo "\nError: " . $e->getMessage() . "\n";
            $status = 'error';
        }

        $output = ob_get_clean();
        echo $output;
        $this->logJob($status, $output);
    }

    // ═══════════════════════════════════════════════════════════════
    // Internal helper methods for runAll() — all tasks below
    // ═══════════════════════════════════════════════════════════════

    /**
     * Iterate over all tenants, calling $callback($tenantId, $tenantSlug) for each.
     */
    private function forEachTenant(callable $callback): void
    {
        $tenants = array_map(fn($r) => (array) $r, DB::select("SELECT id, slug FROM tenants WHERE is_active = 1"));
        try {
            foreach ($tenants as $tenant) {
                // Reset before each iteration to guarantee the callback sees
                // EXACTLY the tenant we set, with no leftover from a previous
                // iteration's mutations to TenantContext static state.
                TenantContext::reset();
                try {
                    TenantContext::setById($tenant['id']);
                    $callback($tenant['id'], $tenant['slug']);
                } catch (\Throwable $e) {
                    echo "   [Tenant {$tenant['slug']}] Error: " . $e->getMessage() . "\n";
                }
            }
        } finally {
            // Ensure context is null when forEachTenant returns. Callers do
            // not expect the cursor to be left on whichever tenant happened
            // to be processed last.
            TenantContext::reset();
        }
    }

    /**
     * Clean old sessions and expired tokens (hourly)
     *
     * DELIBERATELY CROSS-TENANT (2026-07-09 audit): platform-wide cron
     * maintenance — sessions/tokens expire by their own timestamps across
     * ALL tenants. Do NOT add tenant filters here.
     */
    private function cleanSessionsAndTokensInternal(): void
    {
        // Failed steps are noted for the Clean-up jobs page (never throws).
        \App\Support\Scheduling\CleanUpStepFailures::startRun('cleanup-sessions');

        try {
            DB::delete("DELETE FROM sessions WHERE last_activity < DATE_SUB(NOW(), INTERVAL 24 HOUR)");
            echo "   Cleaned old sessions.\n";
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup-sessions', 'sessions');
            echo "   Sessions: skipped (" . $e->getMessage() . ")\n";
        }

        try {
            DB::update("UPDATE users SET reset_token = NULL WHERE reset_token IS NOT NULL AND (reset_token_expiry IS NOT NULL AND reset_token_expiry < NOW())");
            echo "   Cleaned expired reset tokens.\n";
        } catch (\Exception $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('cleanup-sessions', 'reset_tokens');
            echo "   Reset tokens: skipped.\n";
        }

        $tokenRows = app(TokenService::class)->cleanupExpiredRevocations();
        echo "   Cleaned {$tokenRows} expired token/revocation rows.\n";
    }

    /**
     * Expire monitoring restrictions that have passed their expiry date (hourly)
     */
    private function expireMonitoringRestrictionsInternal(): void
    {
        // FEATURE STATUS: not implemented on the current schema.
        //
        // BrokerMessageVisibilityService::expireMonitoringBatch() was
        // referenced by an earlier prototype that tracked broker monitoring
        // restrictions with an `expires_at` column on a `broker_monitoring`
        // table. Neither the table nor the column exists on the production
        // schema (verified 2026-05-17 via SHOW TABLES LIKE '%monitoring%').
        //
        // Leaving this as a deliberate no-op rather than guessing at a
        // replacement: an incorrect implementation that auto-clears the
        // wrong restrictions would be worse than the current state where
        // broker tooling shows monitoring as permanent until manual reset.
        //
        // If broker monitoring auto-expiry is wanted: design a schema
        // (broker_monitoring with expires_at), wire BrokerMessageVisibilityService
        // accordingly, then re-implement this method to call it.
        echo "   Expire monitoring: skipped (broker monitoring auto-expiry not implemented on current schema).\n";
    }

    /**
     * Batch geocode users and listings (every 30 min)
     */
    private function geocodeBatchInternal(): void
    {
        $this->forEachTenant(function ($tenantId, $slug) {
            try {
                // Members are NOT geocoded here any more. This job picks rows with
                // no ORDER BY and keeps no record of what it tried, so fifty
                // unfindable towns in one tenant were re-asked about on every run
                // and nobody after them was ever looked up. Members now go through
                // the members:geocode-pending command (every minute, all tenants),
                // which marks each attempt and moves on. Listings stay here.
                $listingResults = GeocodingService::batchGeocodeListings(50);
                if ($listingResults['processed'] > 0) {
                    echo "   [{$slug}] Listings: {$listingResults['processed']} processed, {$listingResults['success']} success.\n";
                }
            } catch (\Throwable $e) {
                echo "   [{$slug}] Geocoding error: " . $e->getMessage() . "\n";
            }
        });
    }

    /**
     * Whether the fortnightly match digest runs on this day: every second
     * Monday, counted from Monday 23 November 2026.
     *
     * It used to be "a Monday in an even-numbered ISO week". A year with 53
     * weeks ends on an odd week and the next begins on week 1, so the digest
     * ran on 21 December 2026 and not again until 11 January 2027: three
     * weeks apart, each looking back two, and whatever was posted in the
     * first of them was in no digest at all. The dates before the turn of
     * the year are unchanged.
     */
    public static function isFortnightlyMatchDigestDay(\DateTimeInterface $day): bool
    {
        if ((int) $day->format('N') !== 1) {
            return false;
        }

        $anchor = new \DateTimeImmutable('2026-11-23', $day->getTimezone());
        $thisMonday = new \DateTimeImmutable($day->format('Y-m-d'), $day->getTimezone());
        $days = (int) $anchor->diff($thisMonday)->format('%r%a');

        return intdiv($days, 7) % 2 === 0;
    }

    /**
     * Warm match cache (every 30 min at :00/:30).
     *
     * Adaptive batch size: a fixed 20 users/slot cannot cover a large tenant
     * inside the 7-day cache TTL (48 slots/day), so the batch scales with the
     * tenant's eligible-user count, capped at 150. warmUpCache() itself holds
     * a per-tenant wall-clock budget so a heavy tenant can't starve the rest
     * of the cron tick — uncovered users carry over to the next slot.
     */
    private function warmMatchCacheInternal(): void
    {
        try {
            $totalCached = 0;
            $this->forEachTenant(function ($tenantId, $slug) use (&$totalCached) {
                $batch = 20;
                try {
                    $eligible = (int) (DB::selectOne(
                        "SELECT COUNT(DISTINCT u.id) as cnt
                         FROM users u
                         INNER JOIN listings l
                             ON u.id = l.user_id AND l.status = 'active' AND l.tenant_id = u.tenant_id
                         WHERE u.tenant_id = ? AND u.status = 'active'",
                        [$tenantId]
                    )->cnt ?? 0);
                    $batch = (int) min(150, max(20, ceil($eligible / 48)));
                } catch (\Throwable $e) {
                    // Count failed — keep the default batch.
                }

                // SmartMatchingEngine is a DI service (instance method), not static.
                $result = app(SmartMatchingEngine::class)->warmUpCache($batch);
                $totalCached += $result['cached'] ?? 0;

                // Group matches warm in the same slot (smaller batch — group
                // recommendations are cheaper and less volatile than listings).
                try {
                    $groupResult = app(\App\Services\GroupMatchingService::class)
                        ->warmUpCache(min(50, $batch));
                    $totalCached += $groupResult['cached'] ?? 0;
                } catch (\Throwable $e) {
                    echo "   [{$slug}] Group match warm error: " . $e->getMessage() . "\n";
                }

                // LLM "why this match" explanations for AI-enabled tenants —
                // queued per user (one batched prompt each), only for freshly
                // warmed rows without an explanation and recently active users.
                try {
                    $smConfig = app(SmartMatchingEngine::class)->getConfig();
                    if ((bool) ($smConfig['ai']['llm_explanations'] ?? true)
                        && \App\Services\AI\AIServiceFactory::isEnabled()
                    ) {
                        $topN = max(1, min(10, (int) ($smConfig['ai']['explanation_top_n'] ?? 5)));
                        $userRows = DB::select(
                            "SELECT DISTINCT mc.user_id
                             FROM match_cache mc
                             JOIN users u ON u.id = mc.user_id AND u.tenant_id = mc.tenant_id
                             WHERE mc.tenant_id = ?
                               AND mc.explanation IS NULL
                               AND mc.expires_at > NOW()
                               AND mc.status NOT IN ('dismissed')
                               AND u.last_active_at >= DATE_SUB(NOW(), INTERVAL 14 DAY)
                             LIMIT 30",
                            [$tenantId]
                        );
                        foreach ($userRows as $userRow) {
                            \App\Jobs\GenerateMatchExplanationsJob::dispatch($tenantId, (int) $userRow->user_id, $topN);
                        }
                    }
                } catch (\Throwable $e) {
                    // explanation column may pre-date the v2 migration — non-fatal.
                }

                // AI reading of listings for matching (OpenAI or Anthropic):
                // catches up after a community switches AI on, and retries
                // listings whose reading failed. Bounded per run; nothing is
                // queued while the community's AI is off or paused after a
                // provider failure.
                try {
                    $enrichment = app(\App\Services\Matching\ListingEnrichmentService::class);
                    foreach ($enrichment->listingsNeedingReading((int) $tenantId, 20) as $listingId) {
                        \App\Jobs\EnrichListingForMatchingJob::dispatch((int) $tenantId, $listingId);
                    }
                } catch (\Throwable $e) {
                    echo "   [{$slug}] Listing reading error: " . $e->getMessage() . "\n";
                }

                // The rest of the AI layer's catch-up: profile skills,
                // opportunities and events not yet read, and listings the AI
                // has not yet looked for matches for. A few per run; nothing
                // for a community with AI off.
                try {
                    $owed = app(\App\Services\Matching\MatchAiCatchUpService::class)->queueFor((int) $tenantId);
                    if ($owed['readings'] + $owed['discoveries'] > 0) {
                        echo "   [{$slug}] AI catch-up queued: {$owed['readings']} readings, {$owed['discoveries']} match searches\n";
                    }
                } catch (\Throwable $e) {
                    echo "   [{$slug}] AI catch-up error: " . $e->getMessage() . "\n";
                }
            });
            echo "   Cached $totalCached matches across all tenants.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Hot match notifications for new listings (hourly)
     */
    private function notifyHotMatchesInternal(): void
    {
        // This used to end in MatchingService::notifyNewMatches(), a stub
        // returning 0: no alert was ever sent. See MatchNotificationService.
        $totalNotified = 0;
        $failures = [];
        $this->forEachTenant(function ($tenantId, $slug) use (&$totalNotified, &$failures) {
            try {
                $sent = app(\App\Services\Matching\MatchNotificationService::class)->notifyForNewListings();
            } catch (\Throwable $e) {
                $failures[] = "[{$slug}] " . $e->getMessage();
                return;
            }
            $totalNotified += $sent;
            if ($sent > 0) {
                echo "   [{$slug}] {$sent} match alert(s).\n";
            }
        });
        echo "   Sent $totalNotified match alerts.\n";
        self::failIfAnyCommunityFailed('Match alerts', $failures);
    }

    /**
     * A run that failed for a community is a failed run.
     *
     * The match jobs used to print the error and carry on, so the job log
     * recorded "success" with "Sent 0" and nothing ever counted towards the
     * repeated-failure alarm. Every community is still attempted first.
     *
     * @param string[] $failures
     */
    private static function failIfAnyCommunityFailed(string $job, array $failures): void
    {
        if ($failures === []) {
            return;
        }
        foreach ($failures as $failure) {
            echo "   Error: {$failure}\n";
            Log::error("[CronJobRunner] {$job} failed for a community", ['failure' => $failure]);
        }

        throw new \RuntimeException($job . ' failed for ' . count($failures) . ' community(ies): ' . implode('; ', $failures));
    }

    /**
     * Process gamification campaigns (hourly)
     */
    private function gamificationCampaignsInternal(): void
    {
        try {
            $service = app(\App\Services\AchievementCampaignService::class);
            $this->forEachTenant(function ($tenantId, $slug) use ($service) {
                if (!TenantContext::hasFeature('gamification')) return;
                $results = $service->processRecurringCampaigns();
                $awarded = 0;
                foreach ($results as $result) {
                    $awarded += $result['awarded'] ?? 0;
                }
                if ($awarded > 0 || count($results) > 0) {
                    echo "   [$slug] " . count($results) . " campaign(s) ticked, $awarded awards delivered.\n";
                }
            });
            echo "   Campaigns processed.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Abuse detection checks (hourly)
     */
    private function abuseDetectionInternal(): void
    {
        try {
            $totalAlerts = 0;
            $this->forEachTenant(function ($tenantId, $slug) use (&$totalAlerts) {
                $results = (new AbuseDetectionService())->runAllChecks();
                $count = array_sum($results);
                $totalAlerts += $count;
                if ($count > 0) {
                    echo "   [$slug] $count new abuse alerts.\n";
                }
            });
            echo "   Abuse detection complete ($totalAlerts total alerts).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Check and expire gamification challenges (hourly at :30)
     */
    private function gamificationChallengeCheckInternal(): void
    {
        try {
            $this->forEachTenant(function ($tenantId, $slug) {
                if (!TenantContext::hasFeature('gamification')) return;

                $expiredCount = DB::update(
                    "UPDATE challenges SET is_active = 0 WHERE tenant_id = ? AND end_date < CURDATE() AND is_active = 1",
                    [$tenantId]
                );

                DB::update(
                    "UPDATE friend_challenges SET status = 'expired' WHERE tenant_id = ? AND end_date < CURDATE() AND status IN ('pending', 'active')",
                    [$tenantId]
                );

                if ($expiredCount > 0) {
                    echo "   [$slug] Expired {$expiredCount} challenges.\n";
                }
            });
            echo "   Challenge check complete.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Leaderboard snapshot (daily midnight)
     */
    private function gamificationLeaderboardSnapshotInternal(): void
    {
        try {
            $this->forEachTenant(function ($tenantId, $slug) {
                if (!TenantContext::hasFeature('gamification')) return;

                DB::insert(
                    "INSERT IGNORE INTO weekly_rank_snapshots (tenant_id, user_id, rank_position, xp, snapshot_date)
                     SELECT ?, id, @rank := @rank + 1, xp, CURDATE()
                     FROM users, (SELECT @rank := 0) r
                     WHERE tenant_id = ? AND is_approved = 1
                     ORDER BY xp DESC",
                    [$tenantId, $tenantId]
                );

                // Finalize ended seasons
                $endedSeasons = array_map(fn($r) => (array) $r, DB::select(
                    "SELECT id FROM leaderboard_seasons WHERE tenant_id = ? AND end_date < CURDATE() AND is_finalized = 0",
                    [$tenantId]
                ));

                foreach ($endedSeasons as $season) {
                    $topUsers = array_map(fn($r) => (array) $r, DB::select(
                        "SELECT user_id, rank_position FROM weekly_rank_snapshots
                         WHERE tenant_id = ? AND snapshot_date = (SELECT end_date FROM leaderboard_seasons WHERE id = ?)
                         ORDER BY rank_position ASC LIMIT 10",
                        [$tenantId, $season['id']]
                    ));

                    // A season whose end-date snapshot is missing (skipped
                    // 00:00 run, downtime) would otherwise be finalized
                    // SILENTLY with zero rewards — make that loud.
                    if (empty($topUsers)) {
                        Log::warning('[CronJobRunner] Finalizing season with NO end-date rank snapshot — no season rewards will be awarded', [
                            'tenant_id' => $tenantId,
                            'season_id' => $season['id'],
                        ]);
                        echo "   [$slug] WARNING: season {$season['id']} has no end-date snapshot — finalizing with zero rewards.\n";
                    }

                    $rewards = [1 => 500, 2 => 300, 3 => 200, 4 => 100, 5 => 100];
                    foreach ($topUsers as $user) {
                        $xp = $rewards[$user['rank_position']] ?? 50;
                        GamificationService::awardXP($user['user_id'], $xp, 'season_reward', "Season #{$season['id']} rank #{$user['rank_position']}");
                    }

                    DB::update("UPDATE leaderboard_seasons SET is_finalized = 1 WHERE id = ?", [$season['id']]);
                    echo "   [$slug] Finalized season {$season['id']}.\n";
                }
            });
            echo "   Leaderboard snapshots complete.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Streak milestone badges (daily 1am)
     */
    private function gamificationStreakMilestonesInternal(): void
    {
        try {
            // Keys MUST match GamificationService::getBadgeDefinitions() —
            // the old loop awarded "streak_7"/"streak_14"/… which don't exist
            // (real keys are streak_7d/30d/100d/365d), so this cron had never
            // awarded a single badge.
            $milestones = [7 => 'streak_7d', 30 => 'streak_30d', 100 => 'streak_100d', 365 => 'streak_365d'];
            $this->forEachTenant(function ($tenantId, $slug) use ($milestones) {
                if (!TenantContext::hasFeature('gamification')) return;

                foreach ($milestones as $days => $badgeKey) {
                    // >= not ==: with an exact match, a user whose streak
                    // incremented past the milestone before this 01:00 check
                    // (early-morning login) or during a skipped run would
                    // permanently miss the badge. awardBadge() dedupes, so
                    // re-matching higher streaks is an idempotent no-op.
                    $users = array_map(fn($r) => (array) $r, DB::select(
                        "SELECT id FROM users WHERE tenant_id = ? AND login_streak >= ?",
                        [$tenantId, $days]
                    ));

                    foreach ($users as $user) {
                        GamificationService::awardBadge($user['id'], $badgeKey);
                    }

                    if (count($users) > 0) {
                        echo "   [$slug] Awarded {$days}-day streak to " . count($users) . " users.\n";
                    }
                }
            });
            echo "   Streak milestones complete.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Gamification daily tasks: streak resets, daily bonuses, badge checks (daily 3am)
     */
    private function gamificationDailyInternal(): void
    {
        try {
            $this->forEachTenant(function ($tenantId, $slug) {
                if (!TenantContext::hasFeature('gamification')) return;

                // Reset streaks for inactive users
                $resetCount = DB::update(
                    "UPDATE users SET login_streak = 0
                     WHERE tenant_id = ? AND COALESCE(last_login_at, created_at) < DATE_SUB(CURDATE(), INTERVAL 1 DAY) AND login_streak > 0",
                    [$tenantId]
                );
                echo "   [$slug] Reset {$resetCount} streaks.\n";

                // Award daily bonuses
                $activeUsers = array_map(fn($r) => (array) $r, DB::select(
                    "SELECT id FROM users
                     WHERE tenant_id = ? AND DATE(COALESCE(last_login_at, created_at)) = CURDATE()
                     AND id NOT IN (SELECT user_id FROM daily_rewards WHERE tenant_id = ? AND reward_date = CURDATE())",
                    [$tenantId, $tenantId]
                ));

                $bonuses = 0;
                foreach ($activeUsers as $user) {
                    try {
                        DailyRewardService::checkAndAwardDailyReward($user['id']);
                        $bonuses++;
                    } catch (\Throwable $e) {
                        // Continue
                    }
                }
                echo "   [$slug] Awarded $bonuses daily bonuses.\n";

                // Badge checks for recently active users
                $users = array_map(fn($r) => (array) $r, DB::select(
                    "SELECT id FROM users
                     WHERE tenant_id = ? AND is_approved = 1
                     AND COALESCE(last_login_at, created_at) > DATE_SUB(NOW(), INTERVAL 24 HOUR)
                     LIMIT 200",
                    [$tenantId]
                ));

                $badges = 0;
                foreach ($users as $user) {
                    try {
                        $before = DB::selectOne("SELECT COUNT(*) as c FROM user_badges WHERE user_id = ?", [$user['id']])->c;
                        GamificationService::runAllBadgeChecks($user['id']);
                        $after = DB::selectOne("SELECT COUNT(*) as c FROM user_badges WHERE user_id = ?", [$user['id']])->c;
                        $badges += ($after - $before);
                    } catch (\Throwable $e) {
                        // Continue
                    }
                }
                echo "   [$slug] Processed " . count($users) . " users, awarded $badges badges.\n";
            });
            echo "   Gamification daily complete.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Abuse detection daily report (daily 7am)
     */
    private function abuseDetectionDailyReportInternal(): void
    {
        try {
            $this->forEachTenant(function ($tenantId, $slug) {
                $counts = AbuseDetectionService::getAlertCounts();
                $newAlerts = $counts['new'] ?? 0;
                $reviewing = $counts['reviewing'] ?? 0;

                if ($newAlerts > 0 || $reviewing > 0) {
                    echo "   [$slug] $newAlerts new alerts, $reviewing under review.\n";

                    $criticalRow = DB::selectOne(
                        "SELECT COUNT(*) as cnt FROM abuse_alerts WHERE tenant_id = ? AND status = 'new' AND severity IN ('critical', 'high')",
                        [$tenantId]
                    );
                    $critical = $criticalRow->cnt ?? 0;

                    if ($critical > 0) {
                        echo "   [$slug] *** $critical CRITICAL/HIGH severity alerts! ***\n";
                    }
                }
            });
            echo "   Abuse daily report complete.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Balance alerts for organisation wallets (daily 8am)
     */
    private function balanceAlertsInternal(): void
    {
        try {
            $totalAlerts = 0;
            $balanceAlertService = app(BalanceAlertService::class);
            $this->forEachTenant(function ($tenantId, $slug) use (&$totalAlerts, $balanceAlertService) {
                // checkAllBalances() is an INSTANCE method — calling statically
                // was throwing "Non-static method ... cannot be called statically"
                // every day at 08:00, silently dropping low-balance alert
                // emails to organisation wallet holders across every tenant.
                $alertsSent = $balanceAlertService->checkAllBalances();
                $totalAlerts += $alertsSent;
                if ($alertsSent > 0) {
                    echo "   [$slug] Sent $alertsSent balance alerts.\n";
                }
            });
            echo "   Balance alerts complete ($totalAlerts total).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Match digest (daily or weekly)
     */
    private function matchDigestInternal(string $frequency): void
    {
        // This used to email RANDOM members as "matches", and in fact sent
        // nothing because it crashed on every member behind a bare catch.
        // See MatchNotificationService.
        $totalSent = 0;
        $failures = [];
        $this->forEachTenant(function ($tenantId, $slug) use ($frequency, &$totalSent, &$failures) {
            try {
                $sent = app(\App\Services\Matching\MatchNotificationService::class)->sendDigests($frequency);
            } catch (\Throwable $e) {
                $failures[] = "[{$slug}] " . $e->getMessage();
                return;
            }
            $totalSent += $sent;
            if ($sent > 0) {
                echo "   [{$slug}] {$sent} digest(s).\n";
            }
        });
        echo "   Sent $frequency match digest to $totalSent users.\n";
        self::failIfAnyCommunityFailed("Match digest ({$frequency})", $failures);
    }

    /**
     * Abuse detection cleanup (Sunday 2am)
     */
    private function abuseDetectionCleanupInternal(): void
    {
        // Failed steps are noted for the Clean-up jobs page (never throws).
        \App\Support\Scheduling\CleanUpStepFailures::startRun('abuse-cleanup');

        try {
            $this->forEachTenant(function ($tenantId, $slug) {
                try {
                    $archivedCount = DB::delete(
                        "DELETE FROM abuse_alerts WHERE tenant_id = ? AND status IN ('resolved', 'dismissed') AND resolved_at < DATE_SUB(NOW(), INTERVAL 90 DAY)",
                        [$tenantId]
                    );

                    $autoDismissedCount = DB::update(
                        "UPDATE abuse_alerts SET status = 'dismissed', resolved_at = NOW(), resolution_notes = 'Auto-dismissed (aged out)'
                         WHERE tenant_id = ? AND status = 'new' AND severity = 'low' AND created_at < DATE_SUB(NOW(), INTERVAL 30 DAY)",
                        [$tenantId]
                    );
                } catch (\Throwable $e) {
                    // Noted, then handed on unchanged to forEachTenant(), which
                    // reports it and moves to the next community as before.
                    \App\Support\Scheduling\CleanUpStepFailures::note('abuse-cleanup', 'community');
                    throw $e;
                }

                if ($archivedCount > 0 || $autoDismissedCount > 0) {
                    echo "   [$slug] Archived {$archivedCount}, auto-dismissed {$autoDismissedCount}.\n";
                }
            });
            echo "   Abuse cleanup complete.\n";
        } catch (\Throwable $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('abuse-cleanup', 'all');
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Gamification cleanup: old XP notifications, campaign awards, analytics (Sunday 3am)
     */
    private function gamificationCleanupInternal(): void
    {
        // Failed steps are noted for the Clean-up jobs page (never throws).
        \App\Support\Scheduling\CleanUpStepFailures::startRun('gamification-cleanup');

        try {
            $this->forEachTenant(function ($tenantId, $slug) {
                if (!TenantContext::hasFeature('gamification')) return;

                try {
                    DB::delete("DELETE FROM xp_notifications WHERE tenant_id = ? AND created_at < DATE_SUB(NOW(), INTERVAL 7 DAY)", [$tenantId]);
                    DB::delete("DELETE FROM campaign_awards WHERE tenant_id = ? AND awarded_at < DATE_SUB(NOW(), INTERVAL 1 YEAR)", [$tenantId]);
                    DB::delete("DELETE FROM achievement_analytics WHERE tenant_id = ? AND date < DATE_SUB(CURDATE(), INTERVAL 2 YEAR)", [$tenantId]);
                } catch (\Throwable $e) {
                    // Noted, then handed on unchanged to forEachTenant(), which
                    // reports it and moves to the next community as before.
                    \App\Support\Scheduling\CleanUpStepFailures::note('gamification-cleanup', 'community');
                    throw $e;
                }
            });
            echo "   Gamification cleanup complete.\n";
        } catch (\Throwable $e) {
            \App\Support\Scheduling\CleanUpStepFailures::note('gamification-cleanup', 'all');
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Gamification monthly digest emails.
     *
     * NOTE: sendWeeklyDigests() iterates all tenants internally,
     * so we must NOT wrap it in forEachTenant() — that caused a nested
     * loop where every user received one copy per tenant (11× duplicates).
     */
    private function gamificationWeeklyDigestInternal(): void
    {
        try {
            $result = app(GamificationEmailService::class)->sendWeeklyDigests();
            echo "   Sent {$result['sent']}, skipped {$result['skipped']}, errors {$result['errors']}.\n";
            echo "   Gamification monthly digest complete.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Group monthly digest emails to group owners.
     *
     * NOTE: GroupReportingService does not exist yet — this is a stub.
     * When implemented, do NOT wrap in forEachTenant() if the service
     * iterates tenants internally (same bug that caused 11× duplicate
     * gamification emails — see gamificationWeeklyDigestInternal).
     */
    /**
     * Offers & requests round-up (daily 10:00). Each member falls due on
     * their own weekly/monthly interval, so most days send to few people.
     * ListingsDigestService iterates tenants itself — do NOT wrap this in
     * forEachTenant() (see gamificationWeeklyDigestInternal).
     */
    private function listingsDigestInternal(): void
    {
        $stats = app(\App\Services\ListingsDigestService::class)->runScheduled();
        echo "   Communities: {$stats['tenants']}, sent: {$stats['sent']}, nothing new: {$stats['skipped_empty']}, failed: {$stats['failed']}.\n";
    }

    private function groupWeeklyDigestsInternal(): void
    {
        try {
            if (!class_exists(\App\Services\GroupReportingService::class)) {
                echo "   GroupReportingService not implemented — skipping.\n";
                return;
            }

            $stats = GroupReportingService::sendAllWeeklyDigests();
            echo "   Sent {$stats['sent']}/{$stats['total_groups']} group digests.\n";
            echo "   Group monthly digests complete.\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Goal reminders — send due reminders across all tenants (daily 8am)
     */
    private function goalRemindersInternal(): void
    {
        try {
            $totalSent = 0;
            $this->forEachTenant(function ($tenantId, $slug) use (&$totalSent) {
                if (!TenantContext::hasFeature('goals')) return;

                $sent = GoalReminderService::sendDueReminders();
                $totalSent += $sent;
                if ($sent > 0) {
                    echo "   [$slug] Sent $sent goal reminders.\n";
                }
            });
            echo "   Goal reminders complete ($totalSent total).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Inactive member detection — flag inactive/dormant members (daily 2am)
     */
    private function inactiveMemberDetectionInternal(): void
    {
        try {
            $totalFlagged = 0;
            $service = app(InactiveMemberService::class);
            $this->forEachTenant(function ($tenantId, $slug) use (&$totalFlagged, $service) {
                $result = $service->detectInactive($tenantId);
                $totalFlagged += $result['total_flagged'];
                if ($result['total_flagged'] > 0) {
                    echo "   [$slug] Flagged {$result['flagged_inactive']} inactive, {$result['flagged_dormant']} dormant.\n";
                }
            });
            echo "   Inactive member detection complete ($totalFlagged total flagged).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Event reminders — send 24h and 1h reminders (every 15 minutes)
     */
    private function eventRemindersInternal(): void
    {
        try {
            $totalSent = 0;
            $service = app(EventReminderService::class);
            $this->forEachTenant(function ($tenantId, $slug) use (&$totalSent, $service) {
                if (!TenantContext::hasFeature('events')) return;

                $sent = $service->sendDueReminders($tenantId);
                $totalSent += $sent;
                if ($sent > 0) {
                    echo "   [$slug] Sent {$sent} event reminders.\n";
                }
            });

            // Cleanup old reminder tracking records (older than 90 days)
            try {
                DB::delete("DELETE FROM event_reminder_sent WHERE sent_at < DATE_SUB(NOW(), INTERVAL 90 DAY)");
            } catch (\Exception $e) {
                // Table may not exist yet
            }

            echo "   Event reminders complete ($totalSent sent).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Listing expiry — expire overdue listings across all tenants (daily 8am)
     */
    private function listingExpiryInternal(): void
    {
        try {
            // processAllTenants() is an INSTANCE method — calling statically
            // was throwing every day, silently skipping listing expiry across
            // every tenant (and therefore the expiry notification emails).
            $result = app(ListingExpiryService::class)->processAllTenants();
            echo "   Listing expiry complete ({$result['total_expired']} expired across {$result['tenants_processed']} tenants).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * Listing expiry reminders — send 7-day, 3-day, 1-day warning emails + expired-today (daily 8am)
     */
    private function listingExpiryRemindersInternal(): void
    {
        try {
            $totalSent = 0;
            $service = app(ListingExpiryReminderService::class);
            $this->forEachTenant(function ($tenantId, $slug) use (&$totalSent, $service) {
                $result = $service->sendDueReminders();
                $totalSent += $result['sent'];
                if ($result['sent'] > 0) {
                    echo "   [$slug] Sent {$result['sent']} listing expiry reminders.\n";
                }
            });
            $service->cleanupOldRecords();
            echo "   Listing expiry reminders complete ($totalSent total).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * J7: Expire overdue job vacancies across all tenants
     */
    private function jobExpiryInternal(): void
    {
        try {
            $totalClosed = 0;
            $service = app(\App\Services\JobVacancyService::class);
            $this->forEachTenant(function (int $tenantId, string $slug) use (&$totalClosed, $service) {
                $closed = $service->expireOverdueJobs();
                $totalClosed += $closed;
                if ($closed > 0) {
                    echo "   [$slug] Closed $closed overdue job postings.\n";
                }
            });
            echo "   Job expiry complete ($totalClosed total).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * J7: Expire featured status on jobs past their featured_until date
     */
    private function featuredJobExpiryInternal(): void
    {
        try {
            $totalUnfeatured = 0;
            $service = app(\App\Services\JobVacancyService::class);
            $this->forEachTenant(function (int $tenantId, string $slug) use (&$totalUnfeatured, $service) {
                $cleared = $service->expireFeaturedJobs();
                $totalUnfeatured += $cleared;
                if ($cleared > 0) {
                    echo "   [$slug] Unfeatured $cleared expired jobs.\n";
                }
            });
            echo "   Featured job expiry complete ($totalUnfeatured total).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    /**
     * V8: Generate upcoming recurring shift occurrences across all tenants
     */
    private function recurringShiftGenerationInternal(): void
    {
        try {
            $totalGenerated = 0;
            $totalPatterns = 0;
            $this->forEachTenant(function (int $tenantId, string $slug) use (&$totalGenerated, &$totalPatterns) {
                $result = app(RecurringShiftService::class)->processAllPatterns(14);
                $generated = (int) ($result['generated'] ?? 0);
                $processed = (int) ($result['processed'] ?? 0);
                $totalGenerated += $generated;
                $totalPatterns += $processed;
                if ($generated > 0) {
                    echo "   [$slug] Generated {$generated} shifts from {$processed} patterns.\n";
                }
            });
            echo "   Recurring shift generation complete ($totalGenerated shifts from $totalPatterns patterns).\n";
        } catch (\Throwable $e) {
            echo "   Error: " . $e->getMessage() . "\n";
        }
    }

    // ─── Identity Verification Cron ─────────────────────────────────────

    /**
     * Send reminder emails for abandoned verification sessions (24h+ old).
     * Schedule: every hour.
     */
    public function verificationReminders()
    {
        $this->checkAccess();
        try {
            $sent = \App\Services\Identity\RegistrationOrchestrationService::sendVerificationReminders();
            echo json_encode(['success' => true, 'reminders_sent' => $sent]);
        } catch (\Throwable $e) {
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Expire verification sessions older than 72 hours.
     * Schedule: daily.
     */
    public function expireVerifications()
    {
        $this->checkAccess();
        try {
            $expired = \App\Services\Identity\RegistrationOrchestrationService::expireAbandonedSessions();
            echo json_encode(['success' => true, 'sessions_expired' => $expired]);
        } catch (\Throwable $e) {
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Purge completed/expired verification sessions older than 180 days.
     * Audit events are retained separately. Schedule: weekly.
     */
    public function purgeVerificationSessions()
    {
        $this->checkAccess();
        try {
            $purged = \App\Services\Identity\RegistrationOrchestrationService::purgeOldSessions(180);
            echo json_encode(['success' => true, 'sessions_purged' => $purged]);
        } catch (\Throwable $e) {
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    // ─── Volunteer Reminders Cron ───────────────────────────────────────

    /**
     * Send pre-shift reminders (24h and 2h before). Schedule: every 30 minutes.
     */
    public function volunteerPreShiftReminders()
    {
        $this->checkAccess();
        $this->startJob('volunteer_pre_shift_reminders');
        try {
            $sent = \App\Services\VolunteerReminderService::sendPreShiftReminders();
            $this->logJob('success', "Sent {$sent} pre-shift reminders");
            echo json_encode(['success' => true, 'reminders_sent' => $sent]);
        } catch (\Throwable $e) {
            $this->logJob('error', $e->getMessage());
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Send post-shift feedback requests. Schedule: every hour.
     */
    public function volunteerPostShiftFeedback()
    {
        $this->checkAccess();
        $this->startJob('volunteer_post_shift_feedback');
        try {
            $sent = \App\Services\VolunteerReminderService::sendPostShiftFeedback();
            $this->logJob('success', "Sent {$sent} feedback requests");
            echo json_encode(['success' => true, 'feedback_sent' => $sent]);
        } catch (\Throwable $e) {
            $this->logJob('error', $e->getMessage());
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Nudge lapsed volunteers. Schedule: daily.
     */
    public function volunteerLapsedNudge()
    {
        $this->checkAccess();
        $this->startJob('volunteer_lapsed_nudge');
        try {
            $sent = \App\Services\VolunteerReminderService::nudgeLapsedVolunteers();
            $this->logJob('success', "Nudged {$sent} lapsed volunteers");
            echo json_encode(['success' => true, 'nudges_sent' => $sent]);
        } catch (\Throwable $e) {
            $this->logJob('error', $e->getMessage());
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Send credential and training expiry warnings. Schedule: daily.
     */
    public function volunteerExpiryWarnings()
    {
        $this->checkAccess();
        $this->startJob('volunteer_expiry_warnings');
        try {
            $credentials = \App\Services\VolunteerReminderService::sendCredentialExpiryWarnings();
            $training = \App\Services\VolunteerReminderService::sendTrainingExpiryWarnings();
            $total = $credentials + $training;
            $this->logJob('success', "Sent {$total} expiry warnings (creds: {$credentials}, training: {$training})");
            echo json_encode(['success' => true, 'credential_warnings' => $credentials, 'training_warnings' => $training]);
        } catch (\Throwable $e) {
            $this->logJob('error', $e->getMessage());
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Expire old guardian consents past their expiry date. Schedule: daily.
     */
    public function volunteerExpireConsents()
    {
        $this->checkAccess();
        $this->startJob('volunteer_expire_consents');
        try {
            $expired = self::expireLapsedGuardianConsents();
            $this->logJob('success', "Expired {$expired} consents");
            echo json_encode(['success' => true, 'consents_expired' => $expired]);
        } catch (\Throwable $e) {
            $this->logJob('error', $e->getMessage());
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    // ─── Outbound Webhook Retry Cron ────────────────────────────────────

    /**
     * Retry failed outbound webhook deliveries. Schedule: every 5 minutes.
     */
    public function retryFailedWebhooks()
    {
        $this->checkAccess();
        $this->startJob('retry_failed_webhooks');
        try {
            $retried = \App\Services\WebhookDispatchService::retryFailed();
            $this->logJob('success', "Retried {$retried} failed webhooks");
            echo json_encode(['success' => true, 'webhooks_retried' => $retried]);
        } catch (\Throwable $e) {
            $this->logJob('error', $e->getMessage());
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    // ─── Volunteer Cron Internal Methods (for runAll scheduler) ─────────

    private function volunteerPreShiftRemindersInternal(): void
    {
        $this->forEachTenant(function ($tenantId, $slug) {
            try {
                $sent = \App\Services\VolunteerReminderService::sendPreShiftReminders((int) $tenantId);
                if ($sent > 0) {
                    echo "   [{$slug}] Pre-shift reminders: {$sent} sent.\n";
                }
            } catch (\Throwable $e) {
                echo "   [{$slug}] Pre-shift error: {$e->getMessage()}\n";
            }
        });
    }

    private function volunteerWaitlistExpiryInternal(): void
    {
        // Cross-tenant by design: the service iterates stale offers globally
        // and NotificationDispatcher resolves each recipient's tenant itself.
        try {
            $expired = \App\Services\ShiftWaitlistService::expireStaleNotifications();
            if ($expired > 0) {
                echo "   Waitlist offers expired and passed on: {$expired}.\n";
            }
        } catch (\Throwable $e) {
            echo "   Waitlist expiry error: {$e->getMessage()}\n";
        }
    }

    private function volunteerPostShiftFeedbackInternal(): void
    {
        $this->forEachTenant(function ($tenantId, $slug) {
            try {
                $sent = \App\Services\VolunteerReminderService::sendPostShiftFeedback((int) $tenantId);
                if ($sent > 0) {
                    echo "   [{$slug}] Post-shift feedback: {$sent} sent.\n";
                }
            } catch (\Throwable $e) {
                echo "   [{$slug}] Post-shift error: {$e->getMessage()}\n";
            }
        });
    }

    private function volunteerLapsedNudgeInternal(): void
    {
        $this->forEachTenant(function ($tenantId, $slug) {
            try {
                $sent = \App\Services\VolunteerReminderService::nudgeLapsedVolunteers((int) $tenantId);
                if ($sent > 0) {
                    echo "   [{$slug}] Lapsed nudges: {$sent} sent.\n";
                }
            } catch (\Throwable $e) {
                echo "   [{$slug}] Lapsed nudge error: {$e->getMessage()}\n";
            }
        });
    }

    private function volunteerExpiryWarningsInternal(): void
    {
        $this->forEachTenant(function ($tenantId, $slug) {
            try {
                $creds = \App\Services\VolunteerReminderService::sendCredentialExpiryWarnings((int) $tenantId);
                $train = \App\Services\VolunteerReminderService::sendTrainingExpiryWarnings((int) $tenantId);
                $total = $creds + $train;
                if ($total > 0) {
                    echo "   [{$slug}] Expiry warnings: {$total} sent (creds: {$creds}, training: {$train}).\n";
                }
            } catch (\Throwable $e) {
                echo "   [{$slug}] Expiry warning error: {$e->getMessage()}\n";
            }
        });
    }

    /**
     * Mark historical guardian consents whose expiry date has passed as expired.
     *
     * Guardian consent was retired with the adults-only decision (E-035 F-160)
     * and GuardianConsentService was removed on 7 Oct 2026, but the rows stay for
     * GDPR export and retention, so their status is still kept accurate here.
     * Retention itself measures from expires_at, not from this status.
     * Deliberately NOT tenant-scoped: one sweep for the whole platform.
     */
    public static function expireLapsedGuardianConsents(): int
    {
        return DB::table('vol_guardian_consents')
            ->whereIn('status', ['pending', 'active'])
            ->whereNotNull('expires_at')
            ->where('expires_at', '<', now())
            ->update(['status' => 'expired']);
    }

    private function volunteerExpireConsentsInternal(): void
    {
        // Guardian consent expiry is not tenant-scoped (runs across all tenants in one query)
        try {
            $expired = self::expireLapsedGuardianConsents();
            if ($expired > 0) {
                echo "   Expired {$expired} guardian consents.\n";
            }
        } catch (\Throwable $e) {
            echo "   Consent expiry error: {$e->getMessage()}\n";
        }
    }

    private function retryFailedWebhooksInternal(): void
    {
        $this->forEachTenant(function ($tenantId, $slug) {
            try {
                $retried = \App\Services\WebhookDispatchService::retryFailed();
                if ($retried > 0) {
                    echo "   [{$slug}] Webhook retries: {$retried}.\n";
                }
            } catch (\Throwable $e) {
                echo "   [{$slug}] Webhook retry error: {$e->getMessage()}\n";
            }
        });
    }

    /**
     * Regenerate XML sitemaps for all active tenants.
     * Clears cache and warms fresh sitemaps so crawlers get up-to-date URLs.
     */
    private function sitemapGenerateInternal(): void
    {
        try {
            $service = app(SitemapService::class);
            $service->clearCache();

            $tenants = DB::select("SELECT id, name, slug FROM tenants WHERE is_active = 1 ORDER BY id");
            $totalUrls = 0;

            foreach ($tenants as $tenant) {
                $xml = $service->generateForTenant((int) $tenant->id);
                $urlCount = substr_count($xml, '<url>');
                $totalUrls += $urlCount;
                $slug = $tenant->slug ?: 'main';
                echo "   [{$slug}] {$urlCount} URLs\n";
            }

            $service->generateIndex();
            echo "   Sitemap index + " . count($tenants) . " tenant sitemaps generated ({$totalUrls} total URLs).\n";
        } catch (\Throwable $e) {
            echo "   Sitemap generation error: {$e->getMessage()}\n";
        }
    }

    // ─── Admin Panel Wrapper Methods ────────────────────────────────────
    // Thin wrappers that let the admin panel manually trigger tasks that
    // normally run inside runAll(). Added 2026-04-02 to complete the
    // migration from old PHP scripts to CronJobRunner.

    public function gamificationDaily(): void
    {
        $this->checkAccess();
        $this->startJob('gamification-daily');
        ob_start();
        try { $this->gamificationDailyInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function gamificationCampaigns(): void
    {
        $this->checkAccess();
        $this->startJob('gamification-campaigns');
        ob_start();
        try { $this->gamificationCampaignsInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function gamificationLeaderboard(): void
    {
        $this->checkAccess();
        $this->startJob('gamification-leaderboard');
        ob_start();
        try { $this->gamificationLeaderboardSnapshotInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function gamificationChallenges(): void
    {
        $this->checkAccess();
        $this->startJob('gamification-challenges');
        ob_start();
        try { $this->gamificationChallengeCheckInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function gamificationWeeklyDigest(): void
    {
        $this->checkAccess();
        $this->startJob('gamification-monthly-digest');
        ob_start();
        try { $this->gamificationWeeklyDigestInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function gamificationStreaks(): void
    {
        $this->checkAccess();
        $this->startJob('gamification-streaks');
        ob_start();
        try { $this->gamificationStreakMilestonesInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function gamificationCleanup(): void
    {
        $this->checkAccess();
        $this->startJob('gamification-cleanup');
        ob_start();
        try { $this->gamificationCleanupInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function listingsDigest(): void
    {
        $this->checkAccess();
        $this->startJob('listings-digest');
        ob_start();
        try { $this->listingsDigestInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function groupWeeklyDigest(): void
    {
        $this->checkAccess();
        $this->startJob('group-monthly-digest');
        ob_start();
        try { $this->groupWeeklyDigestsInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function abuseDetection(): void
    {
        $this->checkAccess();
        $this->startJob('abuse-detection');
        ob_start();
        try { $this->abuseDetectionInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function abuseDailyReport(): void
    {
        $this->checkAccess();
        $this->startJob('abuse-daily-report');
        ob_start();
        try { $this->abuseDetectionDailyReportInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function abuseCleanup(): void
    {
        $this->checkAccess();
        $this->startJob('abuse-cleanup');
        ob_start();
        try { $this->abuseDetectionCleanupInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function eventReminders(): void
    {
        $this->checkAccess();
        $this->startJob('event-reminders');
        ob_start();
        try { $this->eventRemindersInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function inactiveMembers(): void
    {
        $this->checkAccess();
        $this->startJob('inactive-members');
        ob_start();
        try { $this->inactiveMemberDetectionInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function listingExpiry(): void
    {
        $this->checkAccess();
        $this->startJob('listing-expiry');
        ob_start();
        try { $this->listingExpiryInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function listingExpiryReminders(): void
    {
        $this->checkAccess();
        $this->startJob('listing-expiry-reminders');
        ob_start();
        try { $this->listingExpiryRemindersInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function jobExpiry(): void
    {
        $this->checkAccess();
        $this->startJob('job-expiry');
        ob_start();
        try { $this->jobExpiryInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function balanceAlerts(): void
    {
        $this->checkAccess();
        $this->startJob('balance-alerts');
        ob_start();
        try { $this->balanceAlertsInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function goalReminders(): void
    {
        $this->checkAccess();
        $this->startJob('goal-reminders');
        ob_start();
        try { $this->goalRemindersInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }

    public function recurringShifts(): void
    {
        $this->checkAccess();
        $this->startJob('recurring-shifts');
        ob_start();
        try { $this->recurringShiftGenerationInternal(); $this->logJob('success', ob_get_clean()); }
        catch (\Throwable $e) { $out = ob_get_clean(); $this->logJob('error', $out . "\n" . $e->getMessage()); }
    }
}
