<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Scheduling;

use App\Console\Commands\VerifyQueueLiveness;
use App\Support\Scheduling\SchedulerLiveness;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Tests\Laravel\TestCase;

/**
 * E-145 prod-health-03: nothing outside the scheduler noticed if the scheduler
 * itself stopped, although the backup, queue and alarm self-test checks all run
 * inside it. /api/v2/health, which the uptime check already calls, was a static
 * `{"status":"ok"}`.
 *
 * It now also reports `scheduler: ok|stale` from the heartbeat the scheduler
 * already stamps every five minutes for the queue liveness check
 * (VerifyQueueLiveness::recordDispatch, `queue-heartbeat-dispatch`). Stale is
 * more than SchedulerLiveness::STALE_AFTER_SECONDS without one. The answer stays
 * HTTP 200 — the route still means "Laravel routing works", and the deploy and
 * Sentry scripts read only its headers — and exposes nothing but the two words.
 */
class ApiHealthReportsSchedulerTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        Cache::forget(VerifyQueueLiveness::DISPATCHED_AT_KEY);
    }

    public function test_a_recent_heartbeat_reports_the_scheduler_ok_and_nothing_else(): void
    {
        Cache::put(VerifyQueueLiveness::DISPATCHED_AT_KEY, now()->getTimestamp() - 60);

        $this->getJson('/api/v2/health')
            ->assertOk()
            ->assertExactJson(['status' => 'ok', 'scheduler' => 'ok']);
    }

    public function test_the_schedulers_own_heartbeat_dispatch_counts(): void
    {
        VerifyQueueLiveness::recordDispatch();

        $this->getJson('/api/v2/health')->assertOk()->assertJsonPath('scheduler', 'ok');
    }

    public function test_a_heartbeat_older_than_the_limit_reports_stale_but_stays_http_200(): void
    {
        Cache::put(
            VerifyQueueLiveness::DISPATCHED_AT_KEY,
            now()->getTimestamp() - SchedulerLiveness::STALE_AFTER_SECONDS - 1
        );

        $this->getJson('/api/v2/health')
            ->assertOk()
            ->assertExactJson(['status' => 'ok', 'scheduler' => 'stale']);
    }

    public function test_a_heartbeat_exactly_at_the_limit_is_still_ok(): void
    {
        Cache::put(
            VerifyQueueLiveness::DISPATCHED_AT_KEY,
            now()->getTimestamp() - SchedulerLiveness::STALE_AFTER_SECONDS
        );

        $this->getJson('/api/v2/health')->assertOk()->assertJsonPath('scheduler', 'ok');
    }

    public function test_no_heartbeat_at_all_reports_stale(): void
    {
        $this->getJson('/api/v2/health')
            ->assertOk()
            ->assertExactJson(['status' => 'ok', 'scheduler' => 'stale']);
    }

    public function test_the_limit_allows_two_missed_five_minute_heartbeats(): void
    {
        // The heartbeat runs every five minutes; anything shorter than two missed
        // beats would flag the ordinary scheduler swap during a blue/green deploy.
        self::assertGreaterThanOrEqual(600, SchedulerLiveness::STALE_AFTER_SECONDS);
        self::assertLessThanOrEqual(1800, SchedulerLiveness::STALE_AFTER_SECONDS);
    }

    public function test_an_unreadable_heartbeat_reports_stale_rather_than_ok(): void
    {
        Log::spy();
        Cache::shouldReceive('get')
            ->once()
            ->with(VerifyQueueLiveness::DISPATCHED_AT_KEY)
            ->andThrow(new \RuntimeException('cache down'));

        self::assertSame(SchedulerLiveness::STALE, SchedulerLiveness::state());
        Log::shouldHaveReceived('warning')->once();
    }
}
