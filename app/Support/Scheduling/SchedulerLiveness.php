<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Scheduling;

use App\Console\Commands\VerifyQueueLiveness;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

/**
 * Is the scheduler still running? Answered from outside it, for /api/v2/health.
 *
 * The backup freshness check, the queue liveness check and the weekly alarm
 * self-test all run INSIDE the scheduler, so a scheduler that hangs while its
 * container stays up silences every one of them at once (E-145 prod-health-03).
 * The scheduler already stamps `queue_heartbeat:dispatched_at` every five
 * minutes (`queue-heartbeat-dispatch` in bootstrap/app.php, via
 * VerifyQueueLiveness::recordDispatch). That stamp lives in the shared cache
 * (Redis in production), so the app container can read it.
 *
 * The answer is one word and nothing else — no timestamp — because the health
 * route is public. An unreadable or missing stamp is `stale`: this can only say
 * "ok" when there is evidence the scheduler ran recently.
 */
final class SchedulerLiveness
{
    public const OK = 'ok';

    public const STALE = 'stale';

    /**
     * Heartbeats are five minutes apart, so 15 minutes of silence means at least
     * two were missed — long enough to ride out the scheduler swap in a
     * blue/green deploy, short against how rarely the uptime check really runs.
     */
    public const STALE_AFTER_SECONDS = 900;

    public static function state(): string
    {
        try {
            $dispatchedAt = Cache::get(VerifyQueueLiveness::DISPATCHED_AT_KEY);
        } catch (\Throwable $e) {
            // Reported as stale, never as ok: a broken cache must not read as a
            // healthy scheduler. The class name only; the message may carry a host.
            Log::warning('SchedulerLiveness: the scheduler heartbeat could not be read.', [
                'exception' => $e::class,
            ]);

            return self::STALE;
        }

        if (!is_numeric($dispatchedAt)) {
            return self::STALE;
        }

        return now()->getTimestamp() - (int) $dispatchedAt > self::STALE_AFTER_SECONDS
            ? self::STALE
            : self::OK;
    }
}
