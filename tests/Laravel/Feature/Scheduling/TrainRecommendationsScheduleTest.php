<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Scheduling;

use Illuminate\Console\Scheduling\Event;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Artisan;
use Tests\Laravel\TestCase;

/**
 * The nightly recommendation lists are part of the platform's own schedule.
 *
 * Until 24 December 2026 a line in the server's crontab started them, so an
 * installation without that line had none (F-719).
 */
class TrainRecommendationsScheduleTest extends TestCase
{
    public function test_the_lists_are_made_once_a_day_at_three_in_the_morning_utc(): void
    {
        $event = $this->scheduled();

        // A summer day, when Irish and British clocks are an hour ahead of UTC.
        $due = [];
        for ($minute = Carbon::parse('2027-07-01 00:00:00', 'UTC'); $minute->day === 1; $minute = $minute->copy()->addMinute()) {
            Carbon::setTestNow($minute);
            if ($event->isDue($this->app)) {
                $due[] = $minute->format('H:i');
            }
        }

        $this->assertSame(['03:00'], $due);
    }

    public function test_a_night_cut_short_by_a_deploy_does_not_cost_the_next_one(): void
    {
        $event = $this->scheduled();

        // A run that is stopped half way leaves its lock behind. The lists last
        // 24 hours, so the lock has to be gone before the next night.
        $this->assertTrue($event->withoutOverlapping);
        $this->assertLessThan(24 * 60, $event->expiresAt);
    }

    public function test_two_schedulers_during_a_deploy_make_the_lists_once(): void
    {
        $this->assertTrue($this->scheduled()->onOneServer);
    }

    public function test_a_night_that_fails_is_reported_once(): void
    {
        // The command reports what failed. In the foreground the scheduler
        // would add an error of its own that says only "exit code [1]".
        $this->assertTrue($this->scheduled()->runInBackground);
    }

    private function scheduled(): Event
    {
        // The schedule is registered when the console application boots.
        Artisan::call('list');

        $events = array_values(array_filter(
            $this->app->make(Schedule::class)->events(),
            static fn (Event $event): bool => is_string($event->command) && str_contains($event->command, 'recommendations:train'),
        ));
        $this->assertCount(1, $events, 'recommendations:train must be in the schedule exactly once');

        return $events[0];
    }
}
