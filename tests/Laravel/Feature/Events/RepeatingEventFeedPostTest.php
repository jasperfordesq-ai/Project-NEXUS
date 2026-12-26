<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Events;

use App\Models\Event;
use App\Models\User;
use App\Services\EventRecurrenceMaterializationService;
use App\Services\FeedService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A repeating event is one post in the feed, not one for each date.
 *
 * Every date is an event of its own with its own feed row, so a walk held every
 * week for eight weeks filled the feed with eight posts, and each date added
 * later was one more.
 */
final class RepeatingEventFeedPostTest extends TestCase
{
    use DatabaseTransactions;

    private const LIVE = ['status' => 'active', 'publication_status' => 'published', 'operational_status' => 'scheduled'];

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    public function test_a_series_is_shown_once_through_its_next_date(): void
    {
        $organiser = $this->member();
        $viewer = $this->member();
        $dates = $this->series($organiser);
        $single = $this->event($organiser, now()->addDays(3));

        foreach (['all', 'events'] as $type) {
            self::assertEqualsCanonicalizing([$dates[0], $single], $this->feed($viewer, ['type' => $type]), $type);
        }
        self::assertEqualsCanonicalizing([$dates[0], $single], $this->feed($viewer, ['user_id' => $organiser->id]), 'profile');
        self::assertEqualsCanonicalizing([$dates[0], $single], $this->feed(null), 'guest');
    }

    public function test_one_page_is_not_used_up_by_one_series(): void
    {
        $organiser = $this->member();
        $older = $this->event($organiser, now()->addDays(3), [], now()->subHour());
        $dates = $this->series($organiser);

        $page = app(FeedService::class)->getFeed($organiser->id, ['type' => 'events', 'user_id' => $organiser->id, 'limit' => 2]);

        self::assertSame([$dates[0], $older], array_column($page['items'], 'id'));
        self::assertFalse($page['has_more']);
    }

    public function test_the_post_moves_on_when_a_date_is_over_or_called_off(): void
    {
        $organiser = $this->member();
        $dates = $this->series($organiser);

        DB::table('events')->where('id', $dates[0])->update(['start_time' => now()->subHour(), 'end_time' => now()->addHour()]);
        self::assertSame([$dates[0]], $this->feed($organiser), 'a date that is on now is still the next one');

        DB::table('events')->where('id', $dates[0])->update(['end_time' => now()->subMinute()]);
        self::assertSame([$dates[1]], $this->feed($organiser));

        DB::table('events')->where('id', $dates[1])->update(['status' => 'cancelled', 'operational_status' => 'cancelled']);
        self::assertSame([$dates[2]], $this->feed($organiser));
    }

    public function test_a_date_with_no_post_of_its_own_does_not_hide_the_series(): void
    {
        $organiser = $this->member();
        $dates = $this->series($organiser);
        DB::table('feed_activity')->where('source_type', 'event')->where('source_id', $dates[0])->delete();

        self::assertSame([$dates[1]], $this->feed($organiser));
    }

    public function test_dates_held_for_a_group_do_not_stand_for_the_public_ones(): void
    {
        $organiser = $this->member();
        $viewer = $this->member();
        $dates = $this->series($organiser);
        $groupId = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $organiser->id, 'name' => 'Walkers', 'slug' => 'walkers-' . uniqid(),
            'description' => 'Walkers', 'visibility' => 'private', 'status' => 'active', 'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('events')->where('id', $dates[0])->update(['group_id' => $groupId]);
        DB::table('feed_activity')->where('source_type', 'event')->where('source_id', $dates[0])->update(['group_id' => $groupId]);

        self::assertSame([$dates[1]], $this->feed($viewer));

        DB::table('group_members')->insert([
            'tenant_id' => $this->testTenantId, 'group_id' => $groupId, 'user_id' => $viewer->id, 'role' => 'member', 'status' => 'active', 'created_at' => now(),
        ]);
        self::assertSame([$dates[0]], $this->feed($viewer), 'one post for a member of the group too');
        self::assertSame([$dates[0]], $this->feed($viewer, ['group_id' => $groupId]));

        // The moderation list shows the group's date apart, so it is moderated apart.
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);
        $this->apiPost("/v2/admin/feed/posts/{$dates[0]}/hide", ['type' => 'event'])->assertOk();
        self::assertSame([$dates[1]], $this->feed($viewer));
    }

    public function test_a_later_date_can_still_be_opened_saved_and_shared(): void
    {
        $organiser = $this->member();
        $viewer = $this->member();
        $dates = $this->series($organiser);

        self::assertSame([$dates[3]], $this->feed($viewer, ['entity_type' => 'event', 'entity_id' => $dates[3]]));

        DB::table('bookmarks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $viewer->id, 'bookmarkable_type' => 'event', 'bookmarkable_id' => $dates[3], 'created_at' => now(),
        ]);
        self::assertSame([$dates[3]], $this->feed($viewer, ['type' => 'saved']));

        DB::table('post_shares')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $viewer->id, 'post_id' => $dates[2],
            'original_post_id' => $dates[2], 'original_type' => 'event', 'created_at' => now(),
        ]);
        self::assertSame([$dates[2]], $this->feed($viewer, ['user_id' => $viewer->id]));
        Sanctum::actingAs($organiser, ['*']);
        $this->apiPost("/v2/feed/posts/{$dates[0]}/not-interested", ['type' => 'event'])->assertOk();
        self::assertSame([], $this->feed($organiser, ['user_id' => $viewer->id]), 'hidden is hidden, also where somebody shared it');
    }

    public function test_hiding_the_post_hides_the_series_for_that_member_only(): void
    {
        $organiser = $this->member();
        $viewer = $this->member();
        $dates = $this->series($organiser);

        Sanctum::actingAs($viewer, ['*']);
        $this->apiPost("/v2/feed/posts/{$dates[0]}/hide", ['type' => 'event'])->assertOk();

        self::assertSame([], $this->feed($viewer), 'the next date must not take its place');
        self::assertSame([$dates[0]], $this->feed($organiser));
        $this->laterDate($organiser, $dates[0]);
        DB::table('events')->where('id', $dates[0])->update(['start_time' => now()->subDay(), 'end_time' => now()->subHours(20)]);
        self::assertSame([], $this->feed($viewer), 'nor when its turn comes');
    }

    public function test_duplicates_a_member_hid_before_do_not_hide_the_series(): void
    {
        $organiser = $this->member();
        $viewer = $this->member();
        $dates = $this->series($organiser);
        foreach ([$dates[0], $dates[4]] as $id) {
            DB::table('feed_hidden')->insert(['user_id' => $viewer->id, 'tenant_id' => $this->testTenantId, 'target_type' => 'event', 'target_id' => $id]);
        }
        // The older table holds ids of ordinary posts, which may be the same number.
        DB::table('user_hidden_posts')->insert(['user_id' => $viewer->id, 'tenant_id' => $this->testTenantId, 'post_id' => $dates[1]]);

        self::assertSame([$dates[1]], $this->feed($viewer));
    }

    public function test_a_date_going_ahead_comes_before_a_postponed_one(): void
    {
        $organiser = $this->member();
        $dates = $this->series($organiser);

        DB::table('events')->where('id', $dates[0])->update(['status' => 'cancelled', 'operational_status' => 'postponed']);
        self::assertSame([$dates[1]], $this->feed($organiser));

        DB::table('events')->whereIn('id', $dates)->update(['status' => 'cancelled', 'operational_status' => 'postponed']);
        self::assertSame([$dates[0]], $this->feed($organiser), 'all postponed: still one post');
    }

    public function test_an_administrator_hiding_the_post_hides_every_date_and_the_ones_added_later(): void
    {
        $organiser = $this->member();
        $dates = $this->series($organiser);
        $single = $this->event($organiser, now()->addDays(3));

        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);
        $this->apiPost("/v2/admin/feed/posts/{$dates[0]}/hide", ['type' => 'event'])->assertOk();
        self::assertSame([$single], $this->feed($organiser));

        $this->laterDate($organiser, $dates[0]);
        self::assertSame([$single], $this->feed($organiser), 'a date added later is not a way back');
        self::assertSame([], $this->feed($organiser, ['entity_type' => 'event', 'entity_id' => $dates[3]]));

        // The post is gone, not the events: their pages keep their comments.
        Sanctum::actingAs($this->member(), ['*']);
        foreach ([$dates[0], $dates[3]] as $id) {
            $this->apiGet("/v2/comments?target_type=event&target_id={$id}")->assertOk();
        }
    }

    public function test_an_administrator_removing_the_post_does_not_bring_up_the_next_date(): void
    {
        $organiser = $this->member();
        $dates = $this->series($organiser);

        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);
        $comment = DB::table('comments')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $organiser->id, 'target_type' => 'event', 'target_id' => $dates[0],
            'content' => 'Is there parking?', 'created_at' => now(),
        ]);
        $this->apiDelete("/v2/admin/feed/posts/{$dates[0]}?type=event")->assertOk();
        self::assertSame([], $this->feed($organiser));
        self::assertTrue(DB::table('comments')->where('id', $comment)->exists(), 'it is on the page of that date');

        $this->laterDate($organiser, $dates[0]);
        self::assertSame([], $this->feed($organiser));
        self::assertSame([], array_column($this->apiGet("/v2/admin/feed/posts?type=event&user_id={$organiser->id}")->assertOk()->json('data'), 'id'));
        self::assertSame(8 + 1, DB::table('events')->where('parent_event_id', $this->parentOf($dates[0]))->count(), 'only the post goes, never the event');
    }

    public function test_the_moderation_list_shows_a_series_once(): void
    {
        $organiser = $this->member();
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);
        $before = $this->apiGet('/v2/admin/feed/stats')->assertOk()->json('data.total');
        $dates = $this->series($organiser);
        $single = $this->event($organiser, now()->addDays(3));
        $listed = fn (string $more = ''): array => array_map('intval', array_column(
            $this->apiGet("/v2/admin/feed/posts?type=event&limit=100&user_id={$organiser->id}{$more}")->assertOk()->json('data'),
            'id',
        ));

        self::assertEqualsCanonicalizing([$dates[0], $single], $listed());
        self::assertSame($before + 2, $this->apiGet('/v2/admin/feed/stats')->json('data.total'));

        $post = DB::table('feed_activity')->where('source_type', 'event')->where('source_id', $dates[4]);
        $post->clone()->update(['content' => 'Something else on this day.']);
        self::assertEqualsCanonicalizing([$dates[0], $dates[4], $single], $listed(), 'a date with wording of its own');
        $this->apiPost("/v2/admin/feed/posts/{$dates[4]}/hide", ['type' => 'event'])->assertOk();
        self::assertEqualsCanonicalizing([$dates[0], $single], $this->feed($organiser), 'only that date goes');
        self::assertSame([$dates[4]], $listed('&is_hidden=1'));
        $post->clone()->update(['is_hidden' => 0, 'is_visible' => 1]);
        $post->clone()->update(['content' => 'An easy two miles.']);

        DB::table('events')->where('id', $dates[0])->update(['start_time' => now()->subDay(), 'end_time' => now()->subHours(20)]);
        self::assertEqualsCanonicalizing([$dates[1], $single], $listed());
        DB::table('events')->whereIn('id', $dates)->update(['operational_status' => 'cancelled']);
        self::assertEqualsCanonicalizing([$dates[7], $single], $listed(), 'all called off: the last one');

        $this->apiPost("/v2/admin/feed/posts/{$dates[7]}/hide", ['type' => 'event'])->assertOk();
        self::assertSame([$single], $listed('&is_hidden=0'));
        $series = $this->parentOf($dates[0]);
        self::assertSame([$series], $listed('&is_hidden=1'));
        self::assertSame($before + 2, $this->apiGet('/v2/admin/feed/stats')->json('data.total'));

        // Removing the hidden series takes it off the list, and it stays out of the feed.
        DB::table('events')->whereIn('id', $dates)->update(['operational_status' => 'scheduled']);
        $this->apiDelete("/v2/admin/feed/posts/{$series}?type=event")->assertOk();
        self::assertSame([$single], $listed());
        self::assertSame([$single], $this->feed($organiser));
    }

    public function test_wording_kept_by_past_dates_is_not_a_second_post_to_moderate(): void
    {
        $organiser = $this->member();
        $dates = $this->series($organiser);
        DB::table('events')->whereIn('id', array_slice($dates, 0, 3))->update(['start_time' => now()->subDays(2), 'end_time' => now()->subDay()]);
        DB::table('feed_activity')->where('source_type', 'event')->whereIn('source_id', array_slice($dates, 3))->update(['title' => 'Longer walk']);

        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);
        $listed = fn (): array => $this->apiGet("/v2/admin/feed/posts?type=event&user_id={$organiser->id}")->assertOk()->json('data');
        self::assertSame([$dates[3]], array_column($listed(), 'id'));

        $postedAt = $listed()[0]['created_at'];
        Carbon::setTestNow(now()->addHour());
        $this->apiPost("/v2/admin/feed/posts/{$dates[3]}/hide", ['type' => 'event'])->assertOk();
        self::assertSame([[$this->parentOf($dates[0]), 'Longer walk', $postedAt, true]], array_map(
            static fn (array $row): array => [$row['id'], $row['title'], $row['created_at'], $row['is_hidden']],
            $listed(),
        ));
    }

    public function test_a_duplicate_an_administrator_hid_before_does_not_hide_the_rest(): void
    {
        $organiser = $this->member();
        $dates = $this->series($organiser);
        DB::table('feed_activity')->where('source_type', 'event')->whereIn('source_id', [$dates[0], $dates[2]])
            ->update(['is_hidden' => 1, 'is_visible' => 0]);

        self::assertSame([$dates[1]], $this->feed($organiser));
        $this->laterDate($organiser, $dates[0]);
        self::assertSame([$dates[1]], $this->feed($organiser));
    }

    public function test_a_real_weekly_event_makes_one_post_and_so_do_the_dates_added_later(): void
    {
        config()->set('events.recurrence.engine_v2_enabled', true);
        config()->set('events.recurrence.max_occurrences', 6);
        config()->set('events.recurrence.materialization.enabled', true);
        config()->set('events.recurrence.materialization.lookahead_days', 90);
        config()->set('events.recurrence.materialization.refresh_margin_days', 30);

        $organiser = $this->member();
        Sanctum::actingAs($organiser, ['*']);
        $start = now()->addDay()->setTime(9, 0);
        $rootId = (int) $this->apiPost('/v2/events/recurring', [
            'title' => 'Weekly walk', 'description' => 'An easy two miles.',
            'start_time' => $start->format('Y-m-d H:i:s'), 'end_time' => $start->copy()->addHour()->format('Y-m-d H:i:s'),
            'timezone' => 'UTC', 'all_day' => false, 'location' => 'Car park', 'is_online' => false,
            'allow_remote_attendance' => false, 'federated_visibility' => 'none',
            'recurrence_frequency' => 'weekly', 'recurrence_ends_type' => 'never',
        ])->assertCreated()->json('data.template.id');
        $this->apiPost("/v2/events/{$rootId}/publish", [], ['Idempotency-Key' => 'feed-series-' . $rootId])->assertOk();

        $posts = fn (): int => DB::table('feed_activity')->where('tenant_id', $this->testTenantId)
            ->where('source_type', 'event')->where('is_visible', 1)
            ->whereIn('source_id', DB::table('events')->where('parent_event_id', $rootId)->select('id'))->count();
        self::assertSame(6, $posts(), 'each date keeps its own row');
        $first = $this->feed($organiser);
        self::assertCount(1, $first);
        self::assertSame($start->format('Y-m-d H:i:s'), (string) DB::table('events')->where('id', $first[0])->value('start_time'));

        Carbon::setTestNow(now()->addDays(16));
        app(EventRecurrenceMaterializationService::class)->materialize($this->testTenantId, 10);
        self::assertGreaterThan(6, $posts(), 'dates were added');
        $next = $this->feed($organiser);
        self::assertCount(1, $next);
        self::assertNotSame($first, $next);
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    /**
     * Ids of the events this viewer meets, leaving out any that were there before.
     *
     * @param array<string,mixed> $filters
     * @return list<int>
     */
    private function feed(?User $viewer, array $filters = []): array
    {
        $items = app(FeedService::class)->getFeed($viewer?->id, $filters + ['type' => 'events', 'limit' => 100])['items'];
        $events = array_filter($items, static fn (array $item): bool => $item['type'] === 'event');

        return array_values(array_intersect(array_map('intval', array_column($events, 'id')), $this->made()));
    }

    /** @var list<int> */
    private array $eventIds = [];

    /** @return list<int> */
    private function made(): array
    {
        return array_map('intval', DB::table('events')->whereIn('id', $this->eventIds)
            ->orWhere(fn ($q) => $q->where('tenant_id', $this->testTenantId)->where('title', 'Weekly walk'))->pluck('id')->all());
    }

    private function parentOf(int $eventId): int
    {
        return (int) DB::table('events')->where('id', $eventId)->value('parent_event_id');
    }

    /** @return list<int> eight dates a week apart, saved last one first so that the order of ids proves nothing */
    private function series(User $organiser): array
    {
        $template = $this->event($organiser, now()->addWeek(), ['is_recurring_template' => 1], null, false);
        $dates = [];
        for ($week = 8; $week >= 1; $week--) {
            array_unshift($dates, $this->event($organiser, now()->addWeeks($week), ['parent_event_id' => $template]));
        }

        return $dates;
    }

    /** A date added to the series the way the platform does it: a draft, then published. */
    private function laterDate(User $organiser, int $anyDateId): void
    {
        $id = $this->event($organiser, now()->addWeeks(9), [
            'parent_event_id' => $this->parentOf($anyDateId), 'status' => 'draft', 'publication_status' => 'draft',
        ], null, false);
        Event::withoutGlobalScopes()->findOrFail($id)->forceFill(self::LIVE)->save();
        self::assertSame(1, DB::table('feed_activity')->where('source_type', 'event')->where('source_id', $id)->count());
    }

    /** @param array<string,mixed> $with */
    private function event(User $organiser, Carbon $start, array $with = [], ?Carbon $postedAt = null, bool $posted = true): int
    {
        $id = (int) DB::table('events')->insertGetId($with + self::LIVE + [
            'tenant_id' => $this->testTenantId, 'user_id' => $organiser->id, 'title' => 'Walk', 'description' => 'An easy two miles.',
            'location' => 'Car park', 'start_time' => $start, 'end_time' => $start->copy()->addHour(),
            'is_recurring_template' => 0, 'lifecycle_version' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->eventIds[] = $id;
        if ($posted) {
            DB::table('feed_activity')->insert([
                'tenant_id' => $this->testTenantId, 'user_id' => $organiser->id, 'source_type' => 'event', 'source_id' => $id,
                'title' => 'Walk', 'content' => 'An easy two miles.', 'is_visible' => 1, 'created_at' => $postedAt ?? now(),
            ]);
        }

        return $id;
    }
}
