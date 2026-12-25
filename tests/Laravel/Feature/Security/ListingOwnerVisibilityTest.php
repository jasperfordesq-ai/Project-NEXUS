<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Security;

use App\Models\Listing;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\AI\Tools\SearchListingsTool;
use App\Services\AI\Tools\SemanticSearchTool;
use App\Services\ExchangeWorkflowService;
use App\Services\ExploreService;
use App\Services\ListingService;
use App\Services\SearchService;
use App\Support\FeedItemTables;
use App\Support\SavedItemVisibility;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionMethod;
use ReflectionProperty;
use Tests\Laravel\TestCase;

/**
 * F-728: a listing is only as visible as the member who posted it. Someone who
 * blocked a member, was blocked by them, or is looking for a suspended or
 * banned member's listings must not find them anywhere a listing is shown.
 */
class ListingOwnerVisibilityTest extends TestCase
{
    use DatabaseTransactions;

    private const WORD = 'zebrawort';

    private User $viewer;
    private User $owner;
    private int $theirs;
    private int $other;
    private int $theme;
    private ReflectionProperty $engine;
    private mixed $engineBefore;

    protected function setUp(): void
    {
        parent::setUp();
        // The database answers searches here; the engine's hits are re-read
        // through the same rule (see the hydration test below).
        $this->engine = new ReflectionProperty(SearchService::class, 'available');
        $this->engineBefore = $this->engine->getValue();
        $this->engine->setValue(null, false);
        Cache::flush();

        DB::table('listings')->where('tenant_id', $this->testTenantId)->update(['status' => 'closed']);
        $this->theme = (int) DB::table('categories')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Zebrawort', 'slug' => 'zebrawort-theme', 'type' => 'listing',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $place = ['latitude' => 51.90, 'longitude' => -8.47];
        $this->owner = $this->member($place);
        $this->viewer = $this->member($place);
        $this->theirs = $this->listing($this->owner);
        $this->other = $this->listing($this->member($place));
        Sanctum::actingAs($this->viewer, ['*']);
    }

    protected function tearDown(): void
    {
        $this->engine->setValue(null, $this->engineBefore);
        parent::tearDown();
    }

    private function member(array $data = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($data + ['status' => 'active', 'is_approved' => true, 'role' => 'member']);
    }

    private function listing(User $owner): int
    {
        return (int) Listing::factory()->forTenant($this->testTenantId)->create([
            'user_id' => $owner->id, 'type' => 'offer', 'status' => 'active', 'moderation_status' => 'approved',
            'title' => 'Help with ' . self::WORD, 'description' => 'Happy to help with ' . self::WORD . ' in your garden.',
            'latitude' => 51.90, 'longitude' => -8.47, 'location' => 'Cork', 'category_id' => $this->theme,
            'service_type' => 'physical_only', 'hours_estimate' => 1, 'is_featured' => 1, 'featured_until' => null,
        ])->id;
    }

    /** @return array<string, array{string}> */
    public static function reasons(): array
    {
        return [
            'the viewer blocked them' => ['blocked'],
            'they blocked the viewer' => ['blocked_by'],
            'suspended' => ['suspended'],
            'banned' => ['banned'],
        ];
    }

    /** @return array<string, array{string}> */
    public static function reasonsAndNotApproved(): array
    {
        return self::reasons() + ['refused by a moderator' => ['rejected'], 'waiting for a moderator' => ['pending_review']];
    }

    private function hide(string $reason): void
    {
        if (in_array($reason, ['suspended', 'banned'], true)) {
            DB::table('users')->where('id', $this->owner->id)->update(['status' => $reason]);

            return;
        }
        if (in_array($reason, ['rejected', 'pending_review'], true)) {
            DB::table('listings')->where('id', $this->theirs)->update(['moderation_status' => $reason]);

            return;
        }
        [$by, $whom] = $reason === 'blocked' ? [$this->viewer, $this->owner] : [$this->owner, $this->viewer];
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $by->id, 'blocked_user_id' => $whom->id, 'created_at' => now(),
        ]);
    }

    /** @param list<int> $expected */
    private function assertShows(array $expected, string $url): void
    {
        $response = $this->apiGet($url);
        $response->assertOk();
        $this->assertEqualsCanonicalizing($expected, array_map('intval', array_column($response->json('data'), 'id')), $url);
        if ($response->json('meta.total_items') !== null) {
            $this->assertSame(count($expected), $response->json('meta.total_items'), "count for {$url}");
        }
    }

    #[DataProvider('reasons')]
    public function test_the_listings_page_and_its_count_leave_them_out(string $reason): void
    {
        $urls = [
            '/v2/listings?personalised=true',
            '/v2/listings?sort=newest',
            '/v2/listings?q=' . self::WORD,
            '/v2/listings?near_lat=51.9&near_lng=-8.47&radius_km=10',
            '/v2/listings/nearby?lat=51.9&lon=-8.47&radius_km=10',
        ];
        foreach ($urls as $url) {
            $this->assertShows([$this->theirs, $this->other], $url);
        }

        $this->hide($reason);

        foreach ($urls as $url) {
            $this->assertShows([$this->other], $url);
        }
        $this->assertShows([], "/v2/listings?user_id={$this->owner->id}");
    }

    #[DataProvider('reasons')]
    public function test_the_listing_itself_cannot_be_opened_or_saved(string $reason): void
    {
        $this->apiGet("/v2/listings/{$this->theirs}")->assertOk();
        $this->assertTrue(SavedItemVisibility::canView('listing', $this->theirs, (int) $this->viewer->id));

        $this->hide($reason);

        $this->apiGet("/v2/listings/{$this->theirs}")->assertNotFound();
        $this->apiPost("/v2/listings/{$this->theirs}/save", [])->assertNotFound();
        $this->assertFalse(SavedItemVisibility::canView('listing', $this->theirs, (int) $this->viewer->id));
    }

    #[DataProvider('reasons')]
    public function test_site_search_leaves_them_out(string $reason): void
    {
        $this->hide($reason);

        $search = app(SearchService::class);
        $found = $search->unifiedSearch(self::WORD, $this->viewer->id, ['type' => 'listings']);
        $this->assertSame([$this->other], array_map('intval', array_column($found['items'], 'id')));

        // The engine's stored hits are re-read through the same rule.
        $hydrate = new \ReflectionMethod(SearchService::class, 'visibleListingHits');
        $hits = $hydrate->invoke($search, [['id' => $this->theirs], ['id' => $this->other]], $this->testTenantId, $this->viewer->id);
        $this->assertSame([$this->other], array_column($hits, 'id'));

        $suggested = $this->apiGet('/v2/search/suggestions?q=' . self::WORD);
        $suggested->assertOk();
        $this->assertStringNotContainsString('"id":' . $this->theirs . ',', json_encode($suggested->json('data.listings') ?? []));
    }

    #[DataProvider('reasonsAndNotApproved')]
    public function test_explore_and_the_assistant_leave_them_out(string $reason): void
    {
        $this->hide($reason);

        $explore = app(ExploreService::class);
        $data = $explore->getExploreData($this->viewer->id);
        foreach (['popular_listings', 'recommended_listings', 'near_you_listings'] as $section) {
            $ids = array_map('intval', array_column($data[$section], 'id'));
            $this->assertNotContains($this->theirs, $ids, $section);
        }
        $this->assertContains($this->other, array_map('intval', array_column($data['popular_listings'], 'id')));

        $popular = $this->apiGet('/v2/explore/popular-listings');
        $popular->assertOk();
        $this->assertStringNotContainsString('"id":' . $this->theirs . ',', $popular->getContent());
        $this->assertStringContainsString('"id":' . $this->other . ',', $popular->getContent());

        $category = $this->apiGet('/v2/explore/category/zebrawort-theme');
        $category->assertOk();
        $this->assertSame(1, app(ExploreService::class)->getListingsByCategory($this->testTenantId, 'zebrawort-theme', 1, 20, $this->viewer->id)['total']);
        $this->assertStringNotContainsString('"id":' . $this->theirs . ',', $category->getContent());
        $this->assertStringContainsString('"id":' . $this->other . ',', $category->getContent());

        $answer = json_encode(app(SearchListingsTool::class)->execute(['query' => self::WORD], $this->viewer->id));
        $this->assertStringNotContainsString('"id":' . $this->theirs . ',', $answer);
        $this->assertStringContainsString('"id":' . $this->other . ',', $answer);
    }

    public function test_a_listing_not_yet_approved_is_not_named_under_the_members_other_listings(): void
    {
        $shown = $this->listing($this->owner);
        foreach (['pending_review', 'rejected'] as $state) {
            DB::table('listings')->where('id', $this->listing($this->owner))->update(['moderation_status' => $state]);
        }

        $offers = $this->apiGet("/v2/listings/{$this->theirs}")->assertOk()->json('data.member_offers');

        $this->assertSame([$shown], array_column($offers, 'id'));
    }

    public function test_the_communitys_listing_total_counts_only_listings_members_can_see(): void
    {
        $total = function (): int {
            return (new \ReflectionMethod(ExploreService::class, 'getCommunityStats'))
                ->invoke(app(ExploreService::class), $this->testTenantId)['active_listings'];
        };
        $before = $total();

        $this->hide('rejected');
        $this->assertSame($before - 1, $total());

        DB::table('listings')->where('id', $this->theirs)->update(['moderation_status' => 'approved']);
        $this->hide('suspended');
        $this->assertSame($before - 1, $total());
    }

    /** Every "active listings" figure a member, a visitor or a goal reads. */
    public function test_the_other_listing_totals_and_the_category_list_agree_with_the_listings_page(): void
    {
        $figures = function (): array {
            Cache::flush();
            app(\App\Services\RedisCache::class)->delete("platform_stats_public:tenant:{$this->testTenantId}");
            $sidebar = $this->apiGet('/v2/feed/sidebar')->assertOk();
            $theme = collect($sidebar->json('data.top_categories'))->firstWhere('id', $this->theme);

            return [
                'sidebar' => $sidebar->json('data.community_stats.listings'),
                'community' => $this->apiGet('/v2/community/stats')->assertOk()->json('data.listings'),
                'front page' => $this->apiGet('/v2/platform/stats')->assertOk()->json('data.listings'),
                'dashboard' => app(\App\Services\CommunityDashboardService::class)->getCommunityImpact($this->testTenantId)['active_listings'],
                'category' => $theme['count'] ?? 0,
            ];
        };
        $this->assertSame(array_fill_keys(['sidebar', 'community', 'front page', 'dashboard', 'category'], 2), array_map('intval', $figures()));

        foreach (['suspended', 'rejected'] as $reason) {
            $this->hide($reason);
            $this->assertSame(array_fill_keys(['sidebar', 'community', 'front page', 'dashboard', 'category'], 1), array_map('intval', $figures()), $reason);
            DB::table('users')->where('id', $this->owner->id)->update(['status' => 'active']);
            DB::table('listings')->where('id', $this->theirs)->update(['moderation_status' => 'approved']);
        }

        // Shown to one member, so a block counts here too.
        $this->hide('blocked');
        $this->assertSame(1, (int) $figures()['category']);
    }

    public function test_a_members_listing_count_leaves_out_what_is_not_approved(): void
    {
        $count = fn (): int => (int) $this->apiGet("/v2/users/{$this->owner->id}")->assertOk()->json('data.stats.listings_count');
        $this->assertSame(1, $count());

        $this->hide('rejected');

        $this->assertSame(0, $count());
    }

    #[DataProvider('reasons')]
    public function test_the_skill_words_of_hidden_listings_are_not_suggested(string $reason): void
    {
        DB::table('listing_skill_tags')->insert(['tenant_id' => $this->testTenantId, 'listing_id' => $this->theirs, 'tag' => self::WORD]);
        $words = fn (): array => [
            in_array(self::WORD, array_column($this->apiGet('/v2/listings/tags/popular?limit=50')->assertOk()->json('data'), 'tag'), true),
            in_array(self::WORD, $this->apiGet('/v2/listings/tags/autocomplete?q=zebra')->assertOk()->json('data'), true),
        ];
        $this->assertSame([true, true], $words());

        $this->hide($reason);

        $this->assertSame([false, false], $words());
    }

    #[DataProvider('reasonsAndNotApproved')]
    public function test_nobody_can_ask_for_an_exchange_on_it(string $reason): void
    {
        $this->hide($reason);

        $this->assertNull(ExchangeWorkflowService::createRequest($this->viewer->id, $this->theirs, ['proposed_hours' => 1]));

        $this->assertDatabaseMissing('exchange_requests', ['listing_id' => $this->theirs]);
        $this->assertNotNull(ExchangeWorkflowService::createRequest($this->viewer->id, $this->other, ['proposed_hours' => 1]));
    }

    public function test_nobody_can_ask_for_an_exchange_on_a_listing_that_ran_out(): void
    {
        DB::table('listings')->where('id', $this->theirs)->update(['status' => 'expired']);

        $this->assertNull(ExchangeWorkflowService::createRequest($this->viewer->id, $this->theirs, ['proposed_hours' => 1]));
    }

    /** Comments, likes and shares ask this one question first. */
    #[DataProvider('reasons')]
    public function test_its_comments_and_likes_close_with_it(string $reason): void
    {
        $this->assertDatabaseHas('feed_activity', ['source_type' => 'listing', 'source_id' => $this->theirs, 'is_visible' => 1]);
        $this->assertTrue(FeedItemTables::canView('listing', $this->theirs, $this->viewer->id));

        $this->hide($reason);

        $this->assertFalse(FeedItemTables::canView('listing', $this->theirs, $this->viewer->id));
        $this->assertTrue(FeedItemTables::canView('listing', $this->theirs, (int) $this->member(['role' => 'admin'])->id), 'staff');
        $this->assertSame(in_array($reason, ['blocked', 'blocked_by'], true), FeedItemTables::canView('listing', $this->theirs), 'a visitor');
    }

    #[DataProvider('reasonsAndNotApproved')]
    public function test_nobody_who_saved_it_is_emailed_about_a_change_to_it(string $reason): void
    {
        $mail = new class extends EmailDispatchService {
            /** @var list<string> */
            public array $to = [];

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                $this->to[] = $to;

                return true;
            }
        };
        $this->app->instance(EmailDispatchService::class, $mail);
        DB::table('user_saved_listings')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'listing_id' => $this->theirs, 'created_at' => now()]);
        $change = fn () => app(ListingService::class)->update($this->theirs, ['location' => 'Cork ' . bin2hex(random_bytes(3))]);
        $change();
        $this->assertContains($this->viewer->email, $mail->to);

        $mail->to = [];
        $this->hide($reason);
        $change();

        $this->assertNotContains($this->viewer->email, $mail->to);
    }

    #[DataProvider('reasons')]
    public function test_a_member_can_always_take_back_their_own_save(string $reason): void
    {
        $this->apiPost("/v2/listings/{$this->theirs}/save", [])->assertOk();
        $this->hide($reason);

        $this->apiDelete("/v2/listings/{$this->theirs}/save")->assertOk()->assertJsonPath('data.saved', false);

        $this->assertDatabaseMissing('user_saved_listings', ['user_id' => $this->viewer->id, 'listing_id' => $this->theirs]);
    }

    public function test_the_listings_page_shows_staff_one_suspended_members_listings_but_nobody_else(): void
    {
        $this->hide('suspended');
        $url = "/v2/listings?user_id={$this->owner->id}";
        $this->assertShows([], $url);

        Sanctum::actingAs($this->member(['role' => 'broker']), ['*']);
        $this->assertShows([$this->theirs], $url);
        // Only on that member's own list: the general page stays as members see it.
        $this->assertShows([$this->other], '/v2/listings?sort=newest');
    }

    public function test_staff_can_still_open_a_suspended_members_listing(): void
    {
        $this->hide('suspended');
        Sanctum::actingAs($this->member(['role' => 'admin']), ['*']);

        $this->apiGet("/v2/listings/{$this->theirs}")->assertOk();
    }

    public function test_a_block_hides_nothing_from_anybody_else(): void
    {
        $this->hide('blocked');
        Sanctum::actingAs($this->member(), ['*']);

        $this->assertShows([$this->theirs, $this->other], '/v2/listings?sort=newest');
    }

    #[DataProvider('reasons')]
    public function test_the_feed_leaves_them_out(string $reason): void
    {
        foreach ([$this->theirs, $this->other] as $id) {
            DB::table('feed_activity')->updateOrInsert(
                ['tenant_id' => $this->testTenantId, 'source_type' => 'listing', 'source_id' => $id],
                ['user_id' => DB::table('listings')->where('id', $id)->value('user_id'), 'title' => 'Help with ' . self::WORD,
                    'content' => 'Happy to help', 'is_visible' => 1, 'is_hidden' => 0, 'created_at' => now()->addMinute()],
            );
        }
        $inFeed = fn (): array => array_column(array_filter(
            $this->apiGet('/v2/feed?type=listings&per_page=50')->assertOk()->json('data'),
            fn (array $item): bool => $item['type'] === 'listing',
        ), 'id');
        $this->assertContains($this->theirs, $inFeed());

        $this->hide($reason);
        Cache::flush();

        $this->assertNotContains($this->theirs, $inFeed());
        $this->assertContains($this->other, $inFeed());
    }

    #[DataProvider('reasons')]
    public function test_the_feeds_suggestions_and_the_assistants_search_by_meaning_leave_them_out(string $reason): void
    {
        $this->hide($reason);

        $suggested = array_column($this->apiGet('/v2/feed/sidebar')->assertOk()->json('data.suggested_listings'), 'id');
        $this->assertNotContains($this->theirs, $suggested);
        $this->assertContains($this->other, $suggested);

        $hits = array_map(fn (int $id): array => ['content_type' => 'listing', 'content_id' => $id, 'score' => 0.9], [$this->theirs, $this->other]);
        $cards = (new ReflectionMethod(SemanticSearchTool::class, 'hydrate'))
            ->invoke(app(SemanticSearchTool::class), $hits, $this->testTenantId, $this->viewer->id);
        $this->assertSame([$this->other], array_map('intval', array_column($cards, 'id')));
    }

    public function test_staff_reviewing_a_suspended_member_still_see_the_members_listings(): void
    {
        $this->hide('suspended');
        Sanctum::actingAs($this->member(['role' => 'broker']), ['*']);

        $ids = array_column($this->apiGet("/v2/users/{$this->owner->id}/listings")->assertOk()->json('data'), 'id');
        $this->assertContains($this->theirs, $ids);
    }

    public function test_a_saved_search_alert_counts_nothing_across_a_block(): void
    {
        $searchId = (int) DB::table('saved_searches')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'name' => self::WORD,
            'query_params' => json_encode(['q' => self::WORD]), 'notify_on_new' => 1, 'created_at' => now()->subDay(), 'updated_at' => now(),
        ]);
        $newListings = function () use ($searchId): int {
            DB::table('saved_searches')->where('id', $searchId)->update(['last_notified_at' => '2020-01-01 00:00:00', 'last_result_count' => null]);
            $this->artisan('listings:process-search-alerts', ['--tenant' => $this->testTenantId])->assertSuccessful();

            return (int) DB::table('saved_searches')->where('id', $searchId)->value('last_result_count');
        };
        $this->assertSame(2, $newListings());

        $this->hide('blocked_by');

        $this->assertSame(1, $newListings());
    }

    public function test_a_saved_search_alert_does_not_count_a_suspended_members_listing(): void
    {
        $this->hide('suspended');

        $visible = ListingService::applyPublicVisibility(Listing::query())->pluck('id')->all();
        $this->assertNotContains($this->theirs, $visible);
        $this->assertContains($this->other, $visible);
    }
}
