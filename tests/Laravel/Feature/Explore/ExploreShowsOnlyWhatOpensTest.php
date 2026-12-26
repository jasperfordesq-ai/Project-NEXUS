<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Explore;

use App\Core\TenantContext;
use App\Models\Event;
use App\Models\FeedPost;
use App\Models\JobVacancy;
use App\Models\Listing;
use App\Models\User;
use App\Models\VolOpportunity;
use App\Models\VolOrganization;
use App\Services\OnboardingConfigService;
use App\Support\WithheldAuthor;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * Explore showed cards that could not be opened, or that the member had asked
 * not to see (26 December 2026): hidden and blocked people, closed
 * volunteering, jobs held for review, and more.
 *
 * Every section swallows its errors and answers an empty list, so each test
 * has something that must show beside something that must not.
 */
class ExploreShowsOnlyWhatOpensTest extends TestCase
{
    use DatabaseTransactions;

    private User $viewer;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();

        // Nothing else of these kinds, so a section's whole answer can be compared.
        $here = ['tenant_id' => $this->testTenantId];
        DB::table('users')->where($here)->update(['status' => 'inactive']);
        DB::table('feed_posts')->where($here)->update(['is_hidden' => 1]);
        DB::table('listings')->where($here)->update(['status' => 'deleted']);
        DB::table('events')->where($here)->update(['status' => 'draft']);
        DB::table('job_vacancies')->where($here)->update(['status' => 'closed']);
        DB::table('vol_opportunities')->where($here)->update(['is_active' => 0]);
        DB::table('vol_organizations')->where($here)->update(['status' => 'pending']);

        $this->viewer = $this->member(['created_at' => now()->subYear()]);
        Sanctum::actingAs($this->viewer, ['*']);
    }

    /** @param array<string, mixed> $attributes */
    private function member(array $attributes = []): User
    {
        $member = User::factory()->forTenant($this->testTenantId)->create($attributes + [
            'password_hash' => 'not-used', 'privacy_search' => true, 'privacy_profile' => 'public', 'xp' => 0,
        ]);
        TenantContext::setById($this->testTenantId);

        return $member;
    }

    private function block(User $by, User $whom): void
    {
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $by->id, 'blocked_user_id' => $whom->id]);
    }

    private function connect(User $one, User $other): void
    {
        DB::table('connections')->insert([
            'tenant_id' => $this->testTenantId, 'requester_id' => $one->id, 'receiver_id' => $other->id, 'status' => 'accepted',
        ]);
    }

    /** One member for each reason their profile would not open, or they asked not to be listed. */
    private function membersWhoMustNotShow(array $attributes = []): array
    {
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->testTenantId, 'setting_key' => 'onboarding.require_completion_for_visibility'],
            ['setting_value' => '1', 'setting_type' => 'boolean']
        );
        OnboardingConfigService::clearConfigCache($this->testTenantId);

        $hidden = [
            'not in member search' => $this->member($attributes + ['privacy_search' => false]),
            'connections only' => $this->member($attributes + ['privacy_profile' => 'connections']),
            'not approved' => $this->member($attributes + ['is_approved' => false]),
            'welcome steps not finished' => $this->member($attributes + ['onboarding_completed' => false]),
            'blocked by the viewer' => $this->member($attributes),
            'blocked the viewer' => $this->member($attributes),
        ];
        $this->block($this->viewer, $hidden['blocked by the viewer']);
        $this->block($hidden['blocked the viewer'], $this->viewer);

        return $hidden;
    }

    private function newPost(User $author, string $content = 'Tea in the hall'): int
    {
        return (int) FeedPost::factory()->forTenant($this->testTenantId)->create([
            'user_id' => $author->id, 'content' => $content, 'visibility' => 'public', 'type' => 'text',
            'image_url' => null, 'created_at' => now()->subHour(),
        ])->id;
    }

    /** @param array<string, mixed> $attributes */
    private function newListing(User $owner, array $attributes = []): int
    {
        return (int) Listing::factory()->forTenant($this->testTenantId)->create($attributes + [
            'user_id' => $owner->id, 'type' => 'offer', 'status' => 'active', 'moderation_status' => 'approved',
            'title' => 'Help with quillowfen', 'description' => 'Happy to help with quillowfen in your garden.',
        ])->id;
    }

    /** @return list<int> */
    private function shown(string $section): array
    {
        return $this->ids('/v2/explore', "data.{$section}");
    }

    /** @return list<int> */
    private function forYou(string $type): array
    {
        $response = $this->apiGet('/v2/explore/for-you?per_page=50');
        $response->assertOk();

        return array_values(array_map(
            static fn (array $item): int => (int) $item['id'],
            array_filter($response->json('data'), static fn (array $item): bool => $item['content_type'] === $type)
        ));
    }

    /** @return list<int> */
    private function ids(string $url, string $path): array
    {
        $response = $this->apiGet($url);
        $response->assertOk();

        return array_map('intval', array_column($response->json($path), 'id'));
    }

    // ─── People ───

    public function test_suggested_people_are_only_those_whose_profile_opens(): void
    {
        $hidden = $this->membersWhoMustNotShow();
        $good = array_map(fn (): User => $this->member(), range(1, 9));
        $goodIds = array_map(static fn (User $member): int => $member->id, $good);
        shuffle($goodIds);
        $friend = $this->member(['privacy_profile' => 'connections']);
        // The nightly list knows nothing of privacy or blocks, and puts them first here.
        Cache::put("recs_members_{$this->testTenantId}_{$this->viewer->id}", [
            ...array_values(array_map(static fn (User $member): int => $member->id, $hidden)), $friend->id, ...$goodIds,
        ]);

        // Still eight, best first.
        $this->assertSame(array_slice($goodIds, 0, 8), $this->shown('suggested_connections'));
        $this->assertEqualsCanonicalizing(array_slice($goodIds, 0, 8), $this->forYou('member'));
    }

    public function test_hidden_friends_of_friends_do_not_push_out_one_who_can_be_seen(): void
    {
        [$friend, $otherFriend] = [$this->member(), $this->member()];
        $this->connect($this->viewer, $friend);
        $this->connect($this->viewer, $otherFriend);
        for ($i = 0; $i < 9; $i++) {
            $hidden = $this->member(['privacy_search' => false]);
            $this->connect($friend, $hidden);
            $this->connect($hidden, $otherFriend);
        }
        $visible = $this->member(['created_at' => now()->subYears(3)]);
        $this->connect($friend, $visible);
        $newer = $this->member();
        // Nobody to be seen here, so friends of friends is the only way to them.
        Cache::put("recs_members_{$this->testTenantId}_{$this->viewer->id}", [$hidden->id]);

        $rows = $this->apiGet('/v2/explore')->json('data.suggested_connections');

        $this->assertSame([$visible->id, $newer->id], array_column($rows, 'id'));
        $this->assertNotNull($rows[0]['reason']);
    }

    public function test_when_every_suggestion_is_hidden_the_newest_members_fill_the_places(): void
    {
        $hidden = array_map(fn (): int => $this->member(['privacy_search' => false])->id, range(1, 20));
        Cache::put("recs_members_{$this->testTenantId}_{$this->viewer->id}", $hidden);
        $connected = $this->member();
        $this->connect($this->viewer, $connected);
        $good = array_map(fn (int $age): int => $this->member(['created_at' => now()->subDays($age)])->id, range(1, 9));

        $this->assertSame(array_slice($good, 0, 8), $this->shown('suggested_connections'));
    }

    /** An administrator's own request for such a profile is refused as well. */
    public function test_an_administrator_is_not_shown_a_profile_only_connections_may_open(): void
    {
        $this->viewer->forceFill(['role' => 'admin', 'is_admin' => 1])->save();
        TenantContext::setById($this->testTenantId);
        $this->member(['privacy_profile' => 'connections', 'xp' => 900]);
        $open = $this->member(['xp' => 500]);

        $this->assertSame([$open->id], $this->shown('top_contributors'));
        $this->assertSame([$open->id], $this->shown('suggested_connections'));
    }

    /** @return array<string, array{string, bool}> */
    public static function waysToMute(): array
    {
        return ['from the feed' => ['/v2/feed/users/%d/mute', false], 'older apps' => ['/feed/mute', true]];
    }

    #[DataProvider('waysToMute')]
    public function test_muting_somebody_takes_them_off_explore_at_once(string $url, bool $inBody): void
    {
        $spot = ['latitude' => 51.9, 'longitude' => -8.47];
        $this->viewer->forceFill($spot)->save();
        [$owner, $muted] = [$this->member($spot), $this->member($spot)];
        [$kept, $gone] = [$this->newListing($owner), $this->newListing($muted)];
        $this->assertEqualsCanonicalizing([$kept, $gone], $this->shown('near_you_listings'));

        $this->apiPost(sprintf($url, $muted->id), $inBody ? ['user_id' => $muted->id] : [])->assertOk();

        $this->assertSame([$kept], $this->shown('near_you_listings'));
    }

    /** @return array<string, array{string}> */
    public static function peopleSections(): array
    {
        return ['new members' => ['new_members'], 'top contributors' => ['top_contributors']];
    }

    #[DataProvider('peopleSections')]
    public function test_people_sections_leave_out_who_cannot_be_opened(string $section): void
    {
        // They come before everybody else, so they would also take up the places.
        $this->membersWhoMustNotShow(['created_at' => now()->subMinute(), 'xp' => 900]);
        $good = $this->member(['created_at' => now()->subHour(), 'xp' => 500]);
        // The viewer sees themselves whatever they chose.
        $this->viewer->forceFill([
            'created_at' => now()->subDay(), 'xp' => 100, 'privacy_search' => false, 'onboarding_completed' => false,
        ])->save();
        TenantContext::setById($this->testTenantId);

        $this->assertSame([$good->id, $this->viewer->id], $this->shown($section));
    }

    public function test_top_contributors_leaves_out_members_taken_off_the_leaderboard(): void
    {
        $off = $this->member(['xp' => 900]);
        $never = $this->member(['xp' => 800]);
        $on = $this->member(['xp' => 700]);
        DB::table('users')->where('id', $off->id)->update(['show_on_leaderboard' => 0]);
        DB::table('users')->where('id', $never->id)->update(['show_on_leaderboard' => null]);

        $this->assertSame([$never->id, $on->id], $this->shown('top_contributors'));
    }

    // ─── Posts ───

    /** @return array<string, array{string}> */
    public static function reasonsForAPost(): array
    {
        return [
            'the viewer blocked the author' => ['blocked'],
            'the author blocked the viewer' => ['blocked_by'],
            'muted' => ['feed_muted_users'],
            'muted, older table' => ['user_muted_users'],
            'hidden' => ['feed_hidden'],
            'hidden, older table' => ['user_hidden_posts'],
        ];
    }

    #[DataProvider('reasonsForAPost')]
    public function test_popular_posts_leave_out_what_the_member_asked_not_to_see(string $reason): void
    {
        [$author, $friend] = [$this->member(), $this->member()];
        $theirs = $this->newPost($author);
        $other = $this->newPost($friend);
        // A hidden listing that happens to have the other post's number, and somebody else's choices.
        $me = ['tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id];
        DB::table('feed_hidden')->insert($me + ['target_type' => 'listing', 'target_id' => $other]);
        DB::table('feed_hidden')->insert(['user_id' => $author->id] + $me + ['target_type' => 'post', 'target_id' => $other]);
        DB::table('feed_muted_users')->insert(['user_id' => $author->id] + $me + ['muted_user_id' => $friend->id]);

        $this->assertEqualsCanonicalizing([$theirs, $other], $this->shown('trending_posts'));

        match ($reason) {
            'blocked' => $this->block($this->viewer, $author),
            'blocked_by' => $this->block($author, $this->viewer),
            'feed_muted_users', 'user_muted_users' => DB::table($reason)->insert($me + ['muted_user_id' => $author->id]),
            'feed_hidden' => DB::table($reason)->insert($me + ['target_type' => 'post', 'target_id' => $theirs]),
            'user_hidden_posts' => DB::table($reason)->insert($me + ['post_id' => $theirs]),
        };

        $this->assertSame([$other], $this->shown('trending_posts'));
        $this->assertSame([$other], $this->forYou('post'));
        $paged = $this->apiGet('/v2/explore/trending');
        $this->assertSame([$other], array_map('intval', array_column($paged->json('data'), 'id')));
        $this->assertSame(1, $paged->json('meta.total') ?? $paged->json('meta.total_items'));
    }

    public function test_a_post_excerpt_is_plain_words(): void
    {
        $author = $this->member();
        $link = '<a class="' . str_repeat('underline ', 60) . '" href="https://example.org/a">';
        $this->newPost($author, "<p>Hello all &amp; welcome,&nbsp;see</p><p>{$link}this link</a> I &lt;3 tea</p><p>" . str_repeat('wörd ', 200) . '</p>');

        $this->assertExcerpts(static fn (string $excerpt, int $longest): bool => str_starts_with($excerpt, 'Hello all & welcome, see this link I <3 tea wörd wörd')
            && mb_strlen($excerpt) > $longest - 10 && mb_strlen($excerpt) <= $longest);
    }

    public function test_a_tag_cut_in_two_by_the_length_read_does_not_show(): void
    {
        $words = 'Tea' . str_repeat(' ', 3975);
        $this->newPost($this->member(), "<p>{$words}<a class=\"underline\" href=\"https://example.org/a\">here</a></p>");

        $this->assertExcerpts(static fn (string $excerpt): bool => $excerpt === 'Tea');
    }

    public function test_a_post_with_only_a_picture_has_an_empty_excerpt(): void
    {
        $this->newPost($this->member(), '');

        $this->assertExcerpts(static fn (string $excerpt): bool => $excerpt === '');
    }

    private function assertExcerpts(callable $right): void
    {
        foreach (['/v2/explore' => ['data.trending_posts', 200], '/v2/explore/trending' => ['data', 300]] as $url => [$path, $longest]) {
            $posts = $this->apiGet($url)->json($path);
            $this->assertCount(1, $posts, $url);
            $this->assertTrue($right($posts[0]['excerpt'], $longest), "{$url}: {$posts[0]['excerpt']}");
        }
    }

    // ─── Volunteering, organisations, jobs ───

    public function test_volunteering_shows_only_open_opportunities_of_approved_organisations(): void
    {
        $approved = $this->organisation('approved', ['logo_url' => '/uploads/logo.png']);
        $open = $this->opportunity($approved, ['end_date' => null, 'created_at' => now()->subDays(3)]);
        $endsToday = $this->opportunity($approved, ['end_date' => now()->toDateString(), 'status' => 'active', 'created_at' => now()->subDays(4)]);
        $this->opportunity($approved, ['status' => 'closed']);
        $this->opportunity($approved, ['is_active' => false]);
        $this->opportunity($approved, ['end_date' => now()->subDay()->toDateString()]);
        $this->opportunity($this->organisation('pending'));
        $this->opportunity($this->organisation('suspended'));

        $rows = $this->apiGet('/v2/explore')->json('data.volunteering_opportunities');

        $this->assertSame([$open, $endsToday], array_column($rows, 'id'));
        $this->assertSame('/uploads/logo.png', $rows[0]['org_logo']);
    }

    public function test_organisations_send_their_logo_and_count_only_open_opportunities(): void
    {
        $organisation = $this->organisation('approved', ['logo_url' => '/uploads/logo.png']);
        $this->opportunity($organisation);
        $this->opportunity($organisation, ['status' => 'active']);
        $this->opportunity($organisation, ['status' => 'closed']);
        $this->opportunity($organisation, ['is_active' => false]);
        $this->organisation('pending');

        $rows = $this->apiGet('/v2/explore')->json('data.active_organisations');

        $this->assertSame([$organisation], array_column($rows, 'id'));
        $this->assertSame('/uploads/logo.png', $rows[0]['logo_url']);
        $this->assertSame(2, $rows[0]['opportunity_count']);
    }

    /** @param array<string, mixed> $attributes */
    private function organisation(string $status, array $attributes = []): int
    {
        return (int) VolOrganization::factory()->forTenant($this->testTenantId)->create($attributes + [
            'user_id' => $this->viewer->id, 'status' => $status,
        ])->id;
    }

    /** @param array<string, mixed> $attributes */
    private function opportunity(int $organisation, array $attributes = []): int
    {
        return (int) VolOpportunity::factory()->forTenant($this->testTenantId)->create($attributes + [
            'organization_id' => $organisation, 'created_by' => $this->viewer->id, 'status' => 'open', 'is_active' => true,
        ])->id;
    }

    public function test_jobs_leave_out_those_held_for_review_and_keep_one_on_its_closing_day(): void
    {
        $job = fn (?string $moderation, mixed $deadline, int $age): int => (int) JobVacancy::factory()->create([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'status' => 'open',
            'moderation_status' => $moderation, 'deadline' => $deadline, 'created_at' => now()->subHours($age),
        ])->id;
        $closesToday = $job('approved', now()->startOfDay(), 10);
        $unchecked = $job(null, null, 11);
        $job('pending_review', null, 1);
        $job('flagged', null, 2);
        $job('rejected', null, 3);
        $job('approved', now()->startOfDay()->subSecond(), 4);

        $this->assertSame([$closesToday, $unchecked], $this->shown('latest_jobs'));
    }

    // ─── Listings ───

    public function test_near_you_keeps_a_listing_at_exactly_the_same_spot(): void
    {
        // At this spot rounding gives a cosine just above 1, which has no distance.
        $spot = ['latitude' => -58.5341, 'longitude' => -166.6723];
        $this->viewer->forceFill($spot)->save();
        $same = $this->newListing($this->member($spot));
        $this->newListing($this->member(['latitude' => 51.9, 'longitude' => -8.47]));

        $rows = $this->apiGet('/v2/explore')->json('data.near_you_listings');

        $this->assertSame([$same], array_column($rows, 'id'));
        $this->assertEquals(0, $rows[0]['distance_km']);
    }

    public function test_near_you_leaves_out_dismissed_listings_and_muted_members(): void
    {
        $spot = ['latitude' => 51.9, 'longitude' => -8.47];
        $this->viewer->forceFill($spot)->save();
        [$owner, $muted] = [$this->member($spot), $this->member($spot)];
        $kept = $this->newListing($owner);
        $dismissed = $this->newListing($owner);
        $this->newListing($muted);
        $this->dismiss($dismissed);
        DB::table('user_muted_users')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'muted_user_id' => $muted->id]);

        $this->assertSame([$kept], $this->shown('near_you_listings'));
    }

    /** With no other source to go on, the list is the community's most viewed. */
    public function test_a_dismissed_listing_does_not_come_back_for_a_member_with_no_history(): void
    {
        $owner = $this->member();
        $kept = $this->newListing($owner, ['view_count' => 1]);
        $dismissed = $this->newListing($owner, ['view_count' => 50]);
        $this->dismiss($dismissed);
        $service = app(\App\Services\ExploreService::class);
        $coldStart = new \ReflectionMethod($service, 'getColdStartListings');

        $rows = $coldStart->invoke($service, $this->testTenantId, $this->viewer->id, [$dismissed], [], 6);

        $this->assertSame([$kept], array_column($rows, 'id'));
        $this->assertSame([$kept], $this->shown('recommended_listings'));
        $this->assertSame([$kept], $this->forYou('listing'));
    }

    private function dismiss(int $listing): void
    {
        DB::table('match_dismissals')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'listing_id' => $listing]);
    }

    /** SRV-14: the stored list must not name a suspended member until it runs out. */
    public function test_suspending_a_member_drops_the_stored_popular_listings(): void
    {
        $owner = $this->member();
        $other = $this->member();
        $theirs = $this->newListing($owner);
        $kept = $this->newListing($other);
        $this->assertEqualsCanonicalizing([$theirs, $kept], $this->shown('popular_listings'));

        DB::table('users')->where('id', $owner->id)->update(['status' => 'suspended']);
        WithheldAuthor::forgetStoredAnswers($this->testTenantId, $owner->id);

        $this->assertSame([$kept], $this->shown('popular_listings'));
    }

    // ─── Events ───

    public function test_event_times_say_which_zone_they_are_in(): void
    {
        $start = now()->addDays(3)->setTime(18, 30);
        $event = fn (array $attributes): int => (int) Event::factory()->create($attributes + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'status' => 'active',
            'start_time' => $start, 'end_time' => $start->copy()->addHour(), 'timezone' => 'Europe/Dublin', 'all_day' => 0,
            'is_online' => 0, 'allow_remote_attendance' => 0,
        ])->id;
        $inPerson = $event([]);
        $online = $event(['is_online' => 1, 'end_time' => null, 'all_day' => 1]);
        $both = $event(['allow_remote_attendance' => 1]);
        $event(['status' => 'draft']);

        $rows = collect($this->apiGet('/v2/explore')->json('data.upcoming_events'))->keyBy('id');

        $this->assertEqualsCanonicalizing([$inPerson, $online, $both], $rows->keys()->all());
        $this->assertSame($start->format('Y-m-d') . 'T18:30:00+00:00', $rows[$inPerson]['start_at']);
        $this->assertSame($start->format('Y-m-d') . 'T19:30:00+00:00', $rows[$inPerson]['end_at']);
        $this->assertSame('Europe/Dublin', $rows[$inPerson]['timezone']);
        $this->assertFalse($rows[$inPerson]['all_day']);
        $this->assertNull($rows[$online]['end_at']);
        $this->assertTrue($rows[$online]['all_day']);
        // The website prints this one as it stands.
        $meta = collect($this->apiGet('/v2/explore/for-you?per_page=50')->json('data'))->firstWhere('id', $inPerson)['meta'];
        $this->assertSame($start->format('Y-m-d') . ' 18:30:00', $meta);
        $this->assertSame([false, true, true], [$rows[$inPerson]['is_online'], $rows[$online]['is_online'], $rows[$both]['is_online']]);
    }
}
