<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\Listing;
use App\Models\User;
use App\Services\ListingService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** Browsing offers and requests: the recommended order, the counts, and saving. */
class ListingsBrowseTest extends TestCase
{
    use DatabaseTransactions;

    private User $viewer;
    private User $owner;

    protected function setUp(): void
    {
        parent::setUp();
        // These listings are never sent to a search engine, so the database must
        // answer word searches even where one is running.
        (new \ReflectionProperty(\App\Services\SearchService::class, 'available'))->setValue(null, false);
        // Start from an empty board so page numbers and counts are exact.
        DB::table('listings')->where('tenant_id', $this->testTenantId)->update(['status' => 'closed']);
        $this->owner = $this->member();
        $this->viewer = $this->member();
        Sanctum::actingAs($this->viewer, ['*']);
    }

    protected function tearDown(): void
    {
        (new \ReflectionProperty(\App\Services\SearchService::class, 'available'))->setValue(null, null);
        parent::tearDown();
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    private function listing(array $data = []): Listing
    {
        return Listing::factory()->forTenant($this->testTenantId)->create($data + [
            'user_id' => $this->owner->id, 'type' => 'offer', 'status' => 'active', 'moderation_status' => 'approved',
            // Fixed, so the ranking never turns on the factory's random values.
            'description' => 'Happy to help.', 'location' => null, 'latitude' => null, 'longitude' => null,
            'hours_estimate' => 1, 'service_type' => 'physical_only', 'view_count' => 0, 'contact_count' => 0,
            'category_id' => null, 'is_featured' => 0, 'created_at' => now()->subDay(), 'updated_at' => now()->subDay(),
        ]);
    }

    private function theme(string $slug): int
    {
        return (int) DB::table('categories')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => ucfirst($slug), 'slug' => $slug, 'type' => 'listing',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** @return list<int> every id, in the order "Load more" would show them */
    private function walk(string $query): array
    {
        $ids = [];
        $cursor = null;
        for ($page = 0; $page < 10; $page++) {
            $response = $this->apiGet("/v2/listings?{$query}" . ($cursor ? '&cursor=' . urlencode($cursor) : ''));
            $response->assertOk();
            $ids = [...$ids, ...array_map('intval', array_column($response->json('data'), 'id'))];
            $cursor = $response->json('meta.cursor');
            if (! $response->json('meta.has_more')) {
                break;
            }
        }

        return $ids;
    }

    public function test_recommended_finds_the_best_match_among_all_listings_not_only_the_newest_page(): void
    {
        $theme = $this->theme('piano-browse-test');
        $match = $this->listing(['category_id' => $theme]);
        $others = [];
        for ($i = 0; $i < 12; $i++) {
            $others[] = $this->listing()->id;
        }
        // The viewer asked for exactly what the oldest listing offers.
        $request = $this->listing(['user_id' => $this->viewer->id, 'type' => 'request', 'category_id' => $theme]);

        $first = $this->apiGet('/v2/listings?type=offer&personalised=true&per_page=5');
        $first->assertOk();
        $this->assertSame($match->id, (int) $first->json('data.0.id'));
        $this->assertNotNull($first->json('data.0.reciprocity_match'));

        $walked = $this->walk('personalised=true&per_page=5');
        $this->assertCount(14, $walked);
        $this->assertEqualsCanonicalizing([$match->id, $request->id, ...$others], $walked, 'every listing once, none twice');
    }

    public function test_recommended_puts_featured_listings_first_but_not_expired_ones(): void
    {
        $featured = $this->listing(['is_featured' => 1, 'featured_until' => now()->addDay()]);
        $lapsed = $this->listing(['is_featured' => 1, 'featured_until' => now()->subDay(), 'created_at' => now()->subMonths(5)]);
        for ($i = 0; $i < 8; $i++) {
            $this->listing();
        }

        $ids = $this->walk('personalised=true&per_page=4');
        $this->assertSame($featured->id, $ids[0]);
        $this->assertNotSame($lapsed->id, $ids[1]);
    }

    public function test_a_page_leaves_out_a_listing_taken_down_since_page_one(): void
    {
        for ($i = 0; $i < 6; $i++) {
            $this->listing();
        }
        $first = $this->apiGet('/v2/listings?personalised=true&per_page=3');
        $shown = array_column($first->json('data'), 'id');
        $gone = (int) DB::table('listings')->where('tenant_id', $this->testTenantId)->where('status', 'active')->whereNotIn('id', $shown)->value('id');
        DB::table('listings')->where('id', $gone)->update(['status' => 'closed']);

        $second = $this->apiGet('/v2/listings?personalised=true&per_page=3&cursor=' . urlencode($first->json('meta.cursor')));
        $this->assertCount(2, $second->json('data'));
        $this->assertNotContains($gone, array_column($second->json('data'), 'id'));
    }

    public function test_near_me_count_matches_what_is_shown_with_every_other_filter(): void
    {
        $theme = $this->theme('garden-browse-test');
        $near = ['latitude' => 51.90, 'longitude' => -8.47];
        $this->listing($near + ['title' => 'Hedge trimming', 'category_id' => $theme, 'hours_estimate' => 2, 'service_type' => 'physical_only']);
        $this->listing($near + ['title' => 'Old remote help', 'hours_estimate' => 9, 'service_type' => 'remote_only', 'created_at' => now()->subDays(60)]);
        $this->listing(['latitude' => 40.0, 'longitude' => -70.0, 'title' => 'Hedge far away', 'category_id' => $theme]);

        $at = 'near_lat=51.9&near_lng=-8.47&radius_km=10';
        $expected = ['' => 2, '&category=garden-browse-test' => 1, '&q=hedge' => 1, '&posted_within=7' => 1,
            '&service_type=remote_only,hybrid' => 1, '&min_hours=6' => 1, '&min_hours=20' => 0];
        foreach ($expected as $extra => $count) {
            $response = $this->apiGet("/v2/listings?{$at}{$extra}");
            $response->assertOk();
            $this->assertCount($count, $response->json('data'), "shown{$extra}");
            $this->assertSame($count, $response->json('meta.total_items'), "count{$extra}");
        }
    }

    public function test_newest_first_orders_search_engine_results_by_date_and_pages_through_them(): void
    {
        $ids = [];
        for ($i = 0; $i < 5; $i++) {
            $ids[] = $this->listing()->id;
        }
        $this->listing();
        // What the search engine matched, best match first.
        $matched = [$ids[2], $ids[0], $ids[4], $ids[1], $ids[3]];
        $filters = ['search' => 'x', 'search_ids' => $matched, 'sort' => 'newest', 'limit' => 3];

        $first = ListingService::getAll($filters);
        $second = ListingService::getAll($filters + ['cursor' => $first['cursor']]);

        $this->assertSame([$ids[4], $ids[3], $ids[2]], array_column($first['items'], 'id'));
        $this->assertSame([$ids[1], $ids[0]], array_column($second['items'], 'id'));
        $this->assertSame(5, ListingService::countAll($filters));
    }

    public function test_an_offer_saved_with_the_heart_is_on_the_saved_page_until_unsaved(): void
    {
        $id = $this->listing(['title' => 'Bread baking'])->id;

        $this->apiPost("/v2/listings/{$id}/save", [])->assertOk();
        $saved = $this->apiGet('/v2/bookmarks?type=listing');
        $this->assertSame([[$id, 'Bread baking']], array_map(fn ($b) => [$b['bookmarkable_id'], $b['title']], $saved->json('data')));

        $this->apiDelete("/v2/listings/{$id}/save")->assertOk();
        $this->assertSame([], $this->apiGet('/v2/bookmarks?type=listing')->json('data'));
    }

    public function test_removing_an_offer_on_the_saved_page_clears_its_heart(): void
    {
        $id = $this->listing()->id;
        $this->apiPost("/v2/listings/{$id}/save", [])->assertOk();

        $this->apiPost('/v2/bookmarks', ['type' => 'listing', 'id' => $id])->assertOk();

        $this->assertFalse($this->apiGet('/v2/listings?sort=newest')->json('data.0.is_favorited'));
        $this->assertSame(0, (int) DB::table('listings')->where('id', $id)->value('save_count'));

        $this->apiPost('/v2/bookmarks', ['type' => 'listing', 'id' => $id])->assertOk();
        $this->assertTrue($this->apiGet('/v2/listings?sort=newest')->json('data.0.is_favorited'));
    }

    public function test_the_migration_copies_earlier_saves_both_ways_and_can_run_twice(): void
    {
        $hearted = $this->listing()->id;
        $bookmarked = $this->listing()->id;
        $me = ['tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id];
        DB::table('user_saved_listings')->insert($me + ['listing_id' => $hearted]);
        DB::table('bookmarks')->insert($me + ['bookmarkable_type' => 'listing', 'bookmarkable_id' => $bookmarked]);

        $migration = require database_path('migrations/2026_12_22_220000_join_saved_listings_and_bookmarks.php');
        $migration->up();
        $migration->up();

        $this->assertEqualsCanonicalizing([$hearted, $bookmarked], ListingService::getSavedListingIds($this->viewer->id));
        $this->assertEqualsCanonicalizing([$hearted, $bookmarked], DB::table('bookmarks')->where($me)->pluck('bookmarkable_id')->map('intval')->all());
    }
}
