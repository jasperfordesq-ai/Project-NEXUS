<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Core;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Rate limiting for login attempts and API endpoints.
 *
 * Provides two mechanisms:
 * 1. Login-specific rate limiting (database-based, brute force protection)
 * 2. General API rate limiting (cache-based, request throttling)
 *
 * `login_attempts` is schema-managed (database/schema/mysql-schema.sql). Do not
 * reintroduce a request-time `CREATE TABLE IF NOT EXISTS`: MariaDB implicitly
 * commits the open transaction before any DDL, even a no-op one, which split
 * callers' transactions and leaked test fixtures into nexus_test.
 */
class RateLimiter
{
    // Login rate limiting constants
    private const MAX_ATTEMPTS = 10;
    private const LOCKOUT_DURATION = 300;
    private const ATTEMPT_WINDOW = 300;

    /**
     * F-667: failed sign-ins against ONE account from ALL addresses together,
     * in the same 5-minute window, before that account is refused everywhere.
     *
     * The 10-failure lock-out for an email counts per account AND client
     * address, so failures from somewhere else can no longer keep the account
     * holder out. This ceiling still caps guessing spread over many addresses.
     * It is set well above what one address normally contributes: one address
     * records at most 10 failures in any 5-minute window (its own lock-out then
     * refuses, and does not record, the rest). Requests sent in parallel can
     * all pass that check before any of their failures is written, bounded
     * only by the route throttle (30 a minute), so the margin is not absolute.
     * A distributed attacker is held to 50 guesses per account per 5 minutes
     * instead of 10 per address with no ceiling at all.
     */
    private const ACCOUNT_MAX_ATTEMPTS = 50;

    /** Default rate limits by request type (requests per minute) */
    public const DEFAULT_LIMITS = [
        'read'   => 120,
        'write'  => 60,
        'upload' => 20,
        'auth'   => 10,
        'search' => 30,
    ];

    /** Cache of rate limit state for current request */
    private static ?array $currentRateLimitState = null;

    /**
     * Hourly count of failed email sign-ins per community, for the Platform
     * team panel's Security page. A property only so a test can point it at a
     * table that does not exist (the broken-counter case); never set otherwise.
     */
    private static string $failureCounterTable = 'sign_in_failure_hours';

    /** Whether a failed count has already been logged in this process. */
    private static bool $failureCounterLogged = false;

    /**
     * Check if an IP/email combination is currently rate limited.
     *
     * For an email the answer is about this account FROM THIS CLIENT ADDRESS
     * (ClientIp::get(), the address recordAttempt() stores), plus the
     * account-wide ceiling above (F-667). For an IP it is that address across
     * every account, unchanged (F-110, F-167).
     *
     * @param string $identifier Email or IP address
     * @param string $type       'email' or 'ip'
     * @return array{limited: bool, remaining_attempts: int, retry_after: int|null}
     */
    public static function check(string $identifier, string $type = 'email'): array
    {
        self::cleanupOldAttempts();

        $identifier = self::scopeLoginIdentifier($identifier, $type);

        $cutoff = date('Y-m-d H:i:s', time() - self::ATTEMPT_WINDOW);

        if ($type === 'email') {
            return self::checkAccount($identifier, $cutoff);
        }

        $result = DB::selectOne(
            "SELECT COUNT(*) as attempt_count, MAX(attempted_at) as last_attempt
             FROM login_attempts
             WHERE identifier = ? AND type = ? AND attempted_at > ? AND success = 0",
            [$identifier, $type, $cutoff]
        );

        $attemptCount = (int)($result->attempt_count ?? 0);
        $lastAttempt = $result->last_attempt ?? null;

        if ($attemptCount >= self::MAX_ATTEMPTS) {
            $lastAttemptTime = $lastAttempt ? strtotime($lastAttempt) : time();
            $lockoutEnd = $lastAttemptTime + self::LOCKOUT_DURATION;
            $retryAfter = $lockoutEnd - time();

            if ($retryAfter > 0) {
                return [
                    'limited' => true,
                    'remaining_attempts' => 0,
                    'retry_after' => $retryAfter
                ];
            }
        }

        return [
            'limited' => false,
            'remaining_attempts' => max(0, self::MAX_ATTEMPTS - $attemptCount),
            'retry_after' => null
        ];
    }

    /**
     * The email lock-out (F-667). Before this, failures were counted per
     * account from every address, so anyone who knew a member's email could
     * keep them out of password sign-in indefinitely with ~10 guesses every
     * 5 minutes from anywhere. Now:
     *  - 10 failures against this account from THIS client address lock this
     *    address out of this account (the existing numbers), and
     *  - ACCOUNT_MAX_ATTEMPTS failures from all addresses lock the account.
     *
     * @return array{limited: bool, remaining_attempts: int, retry_after: int|null}
     */
    private static function checkAccount(string $scopedIdentifier, string $cutoff): array
    {
        $ip = ClientIp::get();

        $result = DB::selectOne(
            "SELECT COUNT(*) AS account_count,
                    MAX(attempted_at) AS account_last,
                    COALESCE(SUM(CASE WHEN ip_address = ? THEN 1 ELSE 0 END), 0) AS address_count,
                    MAX(CASE WHEN ip_address = ? THEN attempted_at END) AS address_last
             FROM login_attempts
             WHERE identifier = ? AND type = 'email' AND attempted_at > ? AND success = 0",
            [$ip, $ip, $scopedIdentifier, $cutoff]
        );

        $accountCount = (int) ($result->account_count ?? 0);
        $addressCount = (int) ($result->address_count ?? 0);

        $retryAfter = 0;
        if ($addressCount >= self::MAX_ATTEMPTS) {
            $retryAfter = max($retryAfter, self::lockoutRemaining($result->address_last ?? null));
        }
        if ($accountCount >= self::ACCOUNT_MAX_ATTEMPTS) {
            $retryAfter = max($retryAfter, self::lockoutRemaining($result->account_last ?? null));
        }

        if ($retryAfter > 0) {
            return [
                'limited' => true,
                'remaining_attempts' => 0,
                'retry_after' => $retryAfter,
            ];
        }

        return [
            'limited' => false,
            'remaining_attempts' => max(0, min(
                self::MAX_ATTEMPTS - $addressCount,
                self::ACCOUNT_MAX_ATTEMPTS - $accountCount
            )),
            'retry_after' => null,
        ];
    }

    /** Seconds left of a lock-out that started at the given last failure. */
    private static function lockoutRemaining(?string $lastAttempt): int
    {
        $lastAttemptTime = $lastAttempt ? strtotime($lastAttempt) : time();

        return ($lastAttemptTime + self::LOCKOUT_DURATION) - time();
    }

    /**
     * Record a login attempt.
     *
     * @param string $identifier Email or IP address
     * @param string $type       'email' or 'ip'
     * @param bool   $success    Whether the attempt was successful
     */
    public static function recordAttempt(string $identifier, string $type = 'email', bool $success = false): void
    {
        $identifier = self::scopeLoginIdentifier($identifier, $type);

        $ip = ClientIp::get();

        DB::insert(
            "INSERT INTO login_attempts (identifier, type, ip_address, success, attempted_at)
             VALUES (?, ?, ?, ?, NOW())",
            [$identifier, $type, $ip, $success ? 1 : 0]
        );

        // On successful login, clear failed attempts for this identifier
        if ($success) {
            self::clearScopedAttempts($identifier, $type);
        } elseif ($type === 'email') {
            // Only the `email` row: every failed sign-in also writes an `ip`
            // row, so counting that too would count one failure twice.
            self::countFailedSignIn($identifier);
        }
    }

    /**
     * Add one to this hour's failed sign-in count for the community in the
     * stored identifier (`tenant:<id>:email:<digest>`). `login_attempts` is
     * not a record: cleanupOldAttempts() deletes it after 20 minutes and a
     * successful sign-in deletes the account's failed rows. This count is
     * what the Platform team panel's Security page reads instead.
     *
     * Counts only: an hour, a community id, a number. Nothing about the person.
     *
     * 🔴 This is the sign-in path. A failure to count must never fail the
     * sign-in or its lock-out record, so it is caught and logged once per
     * process (the narrow allowed case of swallowing a Throwable: nothing
     * returns a success-shaped value to a caller). No DDL here, ever (see the
     * class comment): the table is created by a migration.
     */
    private static function countFailedSignIn(string $scopedIdentifier): void
    {
        // Read the community from the identifier just stored, so the count
        // can never disagree with the lock-out record. 0 = not known.
        $tenantId = preg_match('/^tenant:(\d+):email:/', $scopedIdentifier, $match) === 1 ? (int) $match[1] : 0;

        try {
            DB::insert(
                'INSERT INTO `' . self::$failureCounterTable . "` (hour_start, tenant_id, failures)
                 VALUES (DATE_FORMAT(NOW(), '%Y-%m-%d %H:00:00'), ?, 1)
                 ON DUPLICATE KEY UPDATE failures = failures + 1",
                [$tenantId]
            );
        } catch (\Throwable $e) {
            if (!self::$failureCounterLogged) {
                self::$failureCounterLogged = true;
                Log::error('Failed sign-in could not be counted (sign_in_failure_hours); the sign-in itself was recorded. Logged once per process.', [
                    'exception' => $e::class,
                    'message' => $e->getMessage(),
                ]);
            }
        }
    }

    /**
     * Add one to this hour's "refused by the lock-out" count. Called by the
     * sign-in just before it answers 429 because of too many attempts: such
     * an attempt never reaches the password check, so countFailedSignIn()
     * never sees it, and a locked-out attacker's guesses would otherwise not
     * be counted at all.
     *
     * The community is the one emailIdentifierFor() would use for this email
     * in the current request. `$email` null (the address lock-out, which has
     * no account to tie the refusal to) counts under community 0.
     *
     * Same guarantees as countFailedSignIn(): one upsert, counts only, never
     * throws, logged once per process if it fails, no DDL.
     */
    public static function countRefusedSignIn(?string $email): void
    {
        try {
            $tenantId = 0;
            if ($email !== null) {
                $scoped = self::emailIdentifierFor($email, TenantContext::currentId());
                $tenantId = preg_match('/^tenant:(\d+):email:/', $scoped, $match) === 1 ? (int) $match[1] : 0;
            }

            DB::insert(
                'INSERT INTO `' . self::$failureCounterTable . "` (hour_start, tenant_id, failures, refused)
                 VALUES (DATE_FORMAT(NOW(), '%Y-%m-%d %H:00:00'), ?, 0, 1)
                 ON DUPLICATE KEY UPDATE refused = refused + 1",
                [$tenantId]
            );
        } catch (\Throwable $e) {
            if (!self::$failureCounterLogged) {
                self::$failureCounterLogged = true;
                Log::error('Refused sign-in could not be counted (sign_in_failure_hours); the refusal itself was unaffected. Logged once per process.', [
                    'exception' => $e::class,
                    'message' => $e->getMessage(),
                ]);
            }
        }
    }

    /**
     * Clear failed attempts for an identifier (called on successful login).
     */
    public static function clearAttempts(string $identifier, string $type = 'email'): void
    {
        self::clearScopedAttempts(self::scopeLoginIdentifier($identifier, $type), $type);
    }

    private static function clearScopedAttempts(string $identifier, string $type): void
    {
        DB::delete("DELETE FROM login_attempts WHERE identifier = ? AND type = ? AND success = 0", [$identifier, $type]);
    }

    private static function scopeLoginIdentifier(string $identifier, string $type): string
    {
        if ($type !== 'email') {
            return $identifier;
        }

        return self::emailIdentifierFor($identifier, TenantContext::currentId());
    }

    /**
     * The stored login_attempts identifier for an email in a given tenant.
     * Public so the member data export (E-035 F-191) can find a member's own
     * sign-in history without re-deriving the scheme.
     */
    public static function emailIdentifierFor(string $email, ?int $tenantId): string
    {
        // Keep the persisted identifier comfortably inside the legacy
        // VARCHAR(255) column even when the submitted email is at its maximum
        // valid length. The raw address is not needed to enforce or clear the
        // bucket, so a stable digest also avoids retaining it in this table.
        $emailDigest = hash('sha256', mb_strtolower(trim($email)));

        return 'tenant:' . ($tenantId ?? 0) . ':email:' . $emailDigest;
    }

    /**
     * Get formatted retry message for users.
     */
    public static function getRetryMessage(int $retryAfter): string
    {
        $minutes = max(1, (int) ceil($retryAfter / 60));

        return trans_choice('api.too_many_login_attempts_minutes', $minutes, ['count' => $minutes]);
    }

    /**
     * Cleanup old attempts to prevent table bloat.
     */
    private static function cleanupOldAttempts(): void
    {
        // Only cleanup occasionally (1% of requests)
        if (random_int(1, 100) !== 1) {
            return;
        }

        $cutoff = date('Y-m-d H:i:s', time() - (self::ATTEMPT_WINDOW * 4));
        DB::delete("DELETE FROM login_attempts WHERE attempted_at < ?", [$cutoff]);
    }

    // ============================================
    // API RATE LIMITING (Cache-based)
    // ============================================

    /**
     * Check and record an API request attempt (cache-based throttling).
     *
     * @param string $key           Unique key (e.g. "api:listings:user:123")
     * @param int    $maxAttempts   Maximum requests allowed in the window
     * @param int    $windowSeconds Time window in seconds
     * @return bool True if request is allowed, false if rate limited
     */
    public static function attempt(string $key, int $maxAttempts = 60, int $windowSeconds = 60): bool
    {
        $state = self::getApiRateLimitState($key, $maxAttempts, $windowSeconds);

        // Store state for header generation
        self::$currentRateLimitState = $state;

        if ($state['remaining'] <= 0) {
            return false;
        }

        // Increment the counter
        self::incrementApiCounter($key, $windowSeconds);

        // Update state after increment
        self::$currentRateLimitState['remaining']--;

        return true;
    }

    /**
     * Get rate limit state without consuming an attempt.
     *
     * @return array{limit: int, remaining: int, reset: int, window: int}
     */
    public static function getApiRateLimitState(string $key, int $maxAttempts = 60, int $windowSeconds = 60): array
    {
        $count = self::getApiCounter($key);
        $windowStart = self::getWindowStart($key, $windowSeconds);
        $resetTime = $windowStart + $windowSeconds;

        return [
            'limit' => $maxAttempts,
            'remaining' => max(0, $maxAttempts - $count),
            'reset' => $resetTime,
            'window' => $windowSeconds,
        ];
    }

    /**
     * Get the current rate limit state from the last attempt() call.
     *
     * @return array|null
     */
    public static function getCurrentState(): ?array
    {
        return self::$currentRateLimitState;
    }

    /**
     * Get the current request count for a key.
     */
    private static function getApiCounter(string $key): int
    {
        // Try APCu first (fastest)
        if (function_exists('apcu_enabled') && apcu_enabled()) {
            $count = apcu_fetch($key);
            return $count === false ? 0 : (int) $count;
        }

        // Fall back to file-based storage
        return self::getFileCounter($key);
    }

    /**
     * Increment the request counter for a key.
     */
    private static function incrementApiCounter(string $key, int $windowSeconds): void
    {
        // Try APCu first
        if (function_exists('apcu_enabled') && apcu_enabled()) {
            if (apcu_exists($key)) {
                apcu_inc($key);
            } else {
                apcu_store($key, 1, $windowSeconds);
            }
            return;
        }

        // Fall back to file-based storage
        self::incrementFileCounter($key, $windowSeconds);
    }

    /**
     * Get the window start time for a key.
     */
    private static function getWindowStart(string $key, int $windowSeconds): int
    {
        $windowKey = $key . ':window';

        if (function_exists('apcu_enabled') && apcu_enabled()) {
            $start = apcu_fetch($windowKey);
            if ($start === false) {
                $start = time();
                apcu_store($windowKey, $start, $windowSeconds);
            }
            return (int) $start;
        }

        return self::getFileWindowStart($key, $windowSeconds);
    }

    // ============================================
    // FILE-BASED RATE LIMITING (Fallback)
    // ============================================

    private static function getCacheDir(): string
    {
        $dir = sys_get_temp_dir() . '/nexus_ratelimit';
        if (!is_dir($dir)) {
            @mkdir($dir, 0755, true);
        }
        return $dir;
    }

    private static function getCacheFile(string $key): string
    {
        return self::getCacheDir() . '/' . md5($key) . '.json';
    }

    private static function getFileCounter(string $key): int
    {
        $file = self::getCacheFile($key);
        if (!file_exists($file)) {
            return 0;
        }

        $data = @json_decode(file_get_contents($file), true);
        if (!$data || !isset($data['count']) || !isset($data['expires'])) {
            return 0;
        }

        if (time() > $data['expires']) {
            @unlink($file);
            return 0;
        }

        return (int) $data['count'];
    }

    private static function incrementFileCounter(string $key, int $windowSeconds): void
    {
        $file = self::getCacheFile($key);
        $data = ['count' => 0, 'expires' => time() + $windowSeconds, 'window_start' => time()];

        if (file_exists($file)) {
            $existing = @json_decode(file_get_contents($file), true);
            if ($existing && isset($existing['expires']) && time() <= $existing['expires']) {
                $data = $existing;
            }
        }

        $data['count']++;
        @file_put_contents($file, json_encode($data), LOCK_EX);
    }

    private static function getFileWindowStart(string $key, int $windowSeconds): int
    {
        $file = self::getCacheFile($key);
        if (!file_exists($file)) {
            return time();
        }

        $data = @json_decode(file_get_contents($file), true);
        if (!$data || !isset($data['window_start']) || !isset($data['expires'])) {
            return time();
        }

        if (time() > $data['expires']) {
            return time();
        }

        return (int) $data['window_start'];
    }

    /**
     * Clean up old rate limit cache files.
     */
    public static function cleanupApiCache(): void
    {
        // Only run 1% of the time
        if (random_int(1, 100) !== 1) {
            return;
        }

        $dir = self::getCacheDir();
        if (!is_dir($dir)) {
            return;
        }

        $files = glob($dir . '/*.json');
        $now = time();

        foreach ($files as $file) {
            $data = @json_decode(file_get_contents($file), true);
            if (!$data || !isset($data['expires']) || $now > $data['expires']) {
                @unlink($file);
            }
        }
    }
}
