<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Events;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Short lists of coming events show a repeating event once, as its next date.
 *
 * Every date is an event of its own. A daily drop-in took all three places in
 * the box beside the feed, and all eight on Explore.
 */
final class RepeatingEventListedOnceTest extends TestCase
{
    use DatabaseTransactions;

    private User $organiser;

    protected function setUp(): void
    {
        parent::setUp();
        $this->organiser = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        // The lists are short: nothing that was there before may take a place.
        DB::table('events')->where('tenant_id', $this->testTenantId)->where('start_time', '>', now())
            ->update(['start_time' => now()->subDays(3), 'end_time' => now()->subDays(2)]);
        Sanctum::actingAs($this->organiser, ['*']);
    }

    public function test_each_list_shows_the_next_date_and_leaves_room_for_other_events(): void
    {
        $dates = $this->series(10);
        $first = $this->event(now()->addMinutes(30));
        $last = $this->event(now()->addDays(60));

        self::assertSame([$first, $dates[0], $last], $this->box(), 'box beside the feed');
        self::assertSame([$first, $dates[0], $last], $this->explore(), 'Explore');
        self::assertEqualsCanonicalizing([$first, $dates[0], $last], $this->forYou(), 'Explore, for you');
    }

    public function test_the_next_date_takes_over_when_one_has_started_or_is_called_off(): void
    {
        $dates = $this->series(4);

        DB::table('events')->where('id', $dates[0])->update(['start_time' => now()->subMinute()]);
        self::assertSame([$dates[1]], $this->box());
        self::assertSame([$dates[1]], $this->explore());

        DB::table('events')->where('id', $dates[1])->update(['status' => 'cancelled', 'operational_status' => 'cancelled']);
        self::assertSame([$dates[2]], $this->box());
        self::assertSame([$dates[2]], $this->explore());

        // Going ahead comes before postponed. Explore leaves postponed events out, as before.
        DB::table('events')->where('id', $dates[2])->update(['status' => 'cancelled', 'operational_status' => 'postponed']);
        self::assertSame([$dates[3]], $this->box());
        self::assertSame([$dates[3]], $this->explore());

        DB::table('events')->where('id', $dates[3])->update(['status' => 'cancelled', 'operational_status' => 'postponed']);
        self::assertSame([$dates[2]], $this->box(), 'all postponed: still listed, once');
        self::assertSame([], $this->explore());
    }

    public function test_a_date_the_viewer_may_not_see_does_not_stand_for_the_others(): void
    {
        $dates = $this->series(3);
        $groupId = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $this->organiser->id, 'name' => 'Walkers', 'description' => 'Walks',
            'visibility' => 'private', 'status' => 'active', 'is_active' => 1, 'created_at' => now(),
        ]);
        DB::table('events')->where('id', $dates[0])->update(['group_id' => $groupId]);

        self::assertSame([$dates[0]], $this->box(), 'the group owner');
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]), ['*']);
        self::assertSame([$dates[1]], $this->box());
        self::assertSame([$dates[1]], $this->explore());
    }

    /** @return list<int> */
    private function box(): array
    {
        return array_column($this->apiGet('/v2/feed/sidebar')->assertOk()->json('data.upcoming_events'), 'id');
    }

    /** @return list<int> */
    private function explore(): array
    {
        Cache::flush();

        return array_column($this->apiGet('/v2/explore')->assertOk()->json('data.upcoming_events'), 'id');
    }

    /** @return list<int> */
    private function forYou(): array
    {
        Cache::flush();
        $items = $this->apiGet('/v2/explore/for-you?per_page=50')->assertOk()->json('data');
        $items = $items['items'] ?? $items;

        return array_values(array_column(array_filter($items, static fn (array $item): bool => $item['content_type'] === 'event'), 'id'));
    }

    /** @return list<int> a daily event, last date saved first so that the order of ids proves nothing */
    private function series(int $days): array
    {
        $template = $this->event(now()->addHour(), ['is_recurring_template' => 1]);
        $dates = [];
        for ($day = $days - 1; $day >= 0; $day--) {
            array_unshift($dates, $this->event(now()->addHour()->addDays($day), ['parent_event_id' => $template]));
        }

        return $dates;
    }

    /** @param array<string,mixed> $with */
    private function event(Carbon $start, array $with = []): int
    {
        return (int) DB::table('events')->insertGetId($with + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->organiser->id, 'title' => 'Drop-in', 'description' => 'Tea and a chat.',
            'location' => 'Hall', 'start_time' => $start, 'end_time' => $start->copy()->addHours(2), 'status' => 'active',
            'publication_status' => 'published', 'operational_status' => 'scheduled', 'is_recurring_template' => 0,
            'lifecycle_version' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}
