<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Security\E163;

use App\Core\TenantContext;
use App\Models\Group;
use App\Models\User;
use App\Services\AI\Tools\SearchMarketplaceTool;
use App\Services\AI\Tools\SemanticSearchTool;
use App\Services\EmbeddingService;
use App\Services\SearchService;
use App\Support\SavedItemVisibility;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-747 / F-741: a block, in either direction, hides a seller and their items
 * everywhere the marketplace is read, and in the counts beside the lists.
 * F-746: "near me" does not measure to the seller's exact position.
 * F-748: a stored shop name does not give away a private seller's surname.
 */
final class MarketplaceBlocksNamesAndDistanceTest extends TestCase
{
    use DatabaseTransactions;

    private User $viewer;
    private User $seller;
    private int $categoryId;
    private int $itemId;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(['marketplace' => true, 'groups' => true]),
        ]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);

        // The database answers the word search; the search engine's answer goes
        // through the same query (MarketplaceItemReadsAndSellerActionsTest).
        $available = new \ReflectionProperty(SearchService::class, 'available');
        $before = $available->getValue();
        $available->setValue(null, false);
        $this->beforeApplicationDestroyed(static fn () => $available->setValue(null, $before));

        $this->viewer = $this->member('Vera', 'Viewer');
        $this->seller = $this->member('Sam', 'Zorblatt');
        $this->categoryId = (int) DB::table('marketplace_categories')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'name' => 'Zorbly things',
            'slug' => 'zorbly-things',
            'is_active' => 1,
            'sort_order' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->itemId = $this->item();
        Sanctum::actingAs($this->viewer, ['*']);
    }

    /** @return array<string, array{bool}> */
    public static function directions(): array
    {
        return ['the viewer blocked the seller' => [true], 'the seller blocked the viewer' => [false]];
    }

    /** @dataProvider directions */
    public function test_a_block_hides_the_seller_and_their_items_everywhere(bool $viewerBlocks): void
    {
        $this->profile(['display_name' => 'Corner shop']);
        $shopId = (int) DB::table('marketplace_seller_profiles')->where('user_id', $this->seller->id)->value('id');
        $group = $this->sharedGroup();
        $collectionId = (int) DB::table('marketplace_collections')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'name' => 'Mine',
            'is_public' => 0, 'item_count' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('marketplace_collection_items')->insert([
            'tenant_id' => $this->testTenantId, 'collection_id' => $collectionId,
            'marketplace_listing_id' => $this->itemId, 'created_at' => now(),
        ]);
        DB::table('marketplace_saved_listings')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id,
            'marketplace_listing_id' => $this->itemId, 'created_at' => now(),
        ]);

        $lists = [
            '/v2/marketplace/listings?limit=100',
            '/v2/marketplace/listings?limit=100&q=zorbly',
            '/v2/marketplace/listings/free?limit=100',
            '/v2/marketplace/listings/saved?limit=100',
            '/v2/marketplace/listings/saved?limit=100&include_unavailable=1',
            '/v2/marketplace/listings/nearby?latitude=53.35&longitude=-6.26&radius=5&limit=100',
            '/v2/marketplace/categories/zorbly-things/listings',
            "/v2/marketplace/groups/{$group->id}/listings",
            "/v2/marketplace/collections/{$collectionId}/items",
        ];
        $pages = [
            "/v2/marketplace/listings/{$this->itemId}",
            "/v2/marketplace/sellers/{$this->seller->id}",
            "/v2/marketplace/sellers/{$shopId}",
            "/v2/marketplace/sellers/{$this->seller->id}/listings",
            "/v2/marketplace/sellers/{$this->seller->id}/shipping-options",
        ];
        foreach ($lists as $url) {
            $this->assertContains($this->itemId, $this->ids($url), "before the block: {$url}");
        }
        foreach ($pages as $url) {
            $this->apiGet($url)->assertOk();
        }
        $this->assertSame([1, 1, 1], $this->counts($group->id));
        $this->assertTrue(SavedItemVisibility::canView('marketplace_listing', $this->itemId, $this->viewer->id));

        $this->block($viewerBlocks);

        foreach ($lists as $url) {
            $this->assertNotContains($this->itemId, $this->ids($url), "after the block: {$url}");
        }
        foreach ($pages as $url) {
            $this->apiGet($url)->assertNotFound();
        }
        $this->assertSame([0, 0, 0], $this->counts($group->id));
        $this->assertFalse(SavedItemVisibility::canView('marketplace_listing', $this->itemId, $this->viewer->id));
        $this->apiPost("/v2/marketplace/listings/{$this->itemId}/save")->assertNotFound();
        $this->assertGreaterThanOrEqual(400, $this->apiPost("/v2/marketplace/collections/{$collectionId}/items", [
            'listing_id' => $this->itemId, 'marketplace_listing_id' => $this->itemId,
        ])->status());
    }

    /** @dataProvider directions */
    public function test_a_block_hides_items_from_the_ai_assistant_and_collection_times(bool $viewerBlocks): void
    {
        $this->profile(['display_name' => 'Corner shop']);
        DB::table('marketplace_listings')->where('id', $this->itemId)->update(['delivery_method' => 'pickup']);
        DB::table('marketplace_pickup_slots')->insert([
            'tenant_id' => $this->testTenantId,
            'seller_id' => DB::table('marketplace_seller_profiles')->where('user_id', $this->seller->id)->value('id'),
            'slot_start' => now()->addDay(), 'slot_end' => now()->addDay()->addHour(),
            'capacity' => 3, 'booked_count' => 0, 'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $embeddings = $this->createMock(EmbeddingService::class);
        $embeddings->method('semanticSearch')->willReturn([
            ['content_type' => 'marketplace', 'content_id' => $this->itemId, 'score' => 0.9],
        ]);
        $title = (string) DB::table('marketplace_listings')->where('id', $this->itemId)->value('title');
        $keyword = fn (): array => array_column(
            (new SearchMarketplaceTool())->execute(['query' => $title], $this->viewer->id)['results'], 'id'
        );
        $semantic = fn (): array => array_column(
            (new SemanticSearchTool($embeddings))
                ->execute(['query' => $title, 'types' => ['marketplace']], $this->viewer->id)['results'], 'id'
        );
        $times = fn (): int => count(
            $this->apiGet("/v2/marketplace/listings/{$this->itemId}/pickup-slots")->assertOk()->json('data')
        );

        $this->assertContains($this->itemId, $keyword());
        $this->assertSame([$this->itemId], $semantic());
        $this->assertSame(1, $times());

        $this->block($viewerBlocks);

        $this->assertNotContains($this->itemId, $keyword());
        $this->assertSame([], $semantic());
        $this->assertSame(0, $times());

        // Somebody who already has an order must still be able to collect it.
        DB::table('marketplace_orders')->insert([
            'tenant_id' => $this->testTenantId, 'order_number' => 'E163-1',
            'buyer_id' => $this->viewer->id, 'seller_id' => $this->seller->id,
            'marketplace_listing_id' => $this->itemId, 'quantity' => 1, 'unit_price' => 0, 'total_price' => 0,
            'currency' => 'EUR', 'status' => 'paid', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->assertSame(1, $times());
    }

    public function test_near_me_measures_to_the_rounded_position(): void
    {
        // 53.3540 is shown as 53.35. Standing on the shown position, the exact
        // distance would be 0.4 km and give the real place away.
        DB::table('marketplace_listings')->where('id', $this->itemId)->update(['latitude' => 53.3540, 'longitude' => -6.2640]);

        $found = collect($this->apiGet('/v2/marketplace/listings/nearby?latitude=53.35&longitude=-6.26&radius=5&limit=100')
            ->assertOk()->json('data'))->firstWhere('id', $this->itemId);

        $this->assertEquals(0.0, $found['distance_km']);
        $this->assertEquals([53.35, -6.26], [$found['latitude'], $found['longitude']]);
    }

    /** @return array<string, array{array<string, string|null>, string}> */
    public static function shopNames(): array
    {
        return [
            'full name typed as the shop name' => [['display_name' => 'Sam Zorblatt'], 'Sam'],
            'surname inside a longer name' => [['display_name' => "ZORBLATT's attic"], 'Sam'],
            'surname first' => [['display_name' => 'Zorblatt, Sam'], 'Sam'],
            'a real shop name' => [['display_name' => 'Corner shop'], 'Corner shop'],
            'no shop name' => [['display_name' => null], 'Sam'],
            'a business named after its owner' => [
                ['display_name' => 'Zorblatt Plumbing', 'seller_type' => 'business'], 'Zorblatt Plumbing',
            ],
            'a business that only has the full name' => [
                ['display_name' => 'Sam Zorblatt', 'seller_type' => 'business', 'business_name' => 'SZ Plumbing'], 'SZ Plumbing',
            ],
        ];
    }

    /**
     * @dataProvider shopNames
     * @param array<string, string|null> $profile
     */
    public function test_a_shop_name_never_shows_other_members_a_private_sellers_surname(array $profile, string $shown): void
    {
        $this->profile($profile);

        $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}")
            ->assertOk()
            ->assertJsonPath('data.display_name', $shown);
    }

    public function test_sellers_still_see_the_name_they_typed(): void
    {
        $this->profile(['display_name' => 'Sam Zorblatt']);
        Sanctum::actingAs($this->seller, ['*']);

        $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}")
            ->assertOk()
            ->assertJsonPath('data.display_name', 'Sam Zorblatt');
    }

    private function member(string $first, string $last): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'first_name' => $first, 'last_name' => $last, 'name' => "{$first} {$last}",
            'profile_type' => 'individual', 'status' => 'active', 'is_approved' => true,
        ]);
    }

    private function item(): int
    {
        return (int) DB::table('marketplace_listings')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'category_id' => $this->categoryId,
            'title' => 'Zorbly lamp', 'description' => 'A zorbly lamp.', 'price' => null, 'price_currency' => 'EUR',
            'price_type' => 'free', 'quantity' => 1, 'delivery_method' => 'pickup', 'seller_type' => 'private',
            'location' => 'Dublin', 'latitude' => 53.35, 'longitude' => -6.26,
            'status' => 'active', 'moderation_status' => 'approved', 'expires_at' => now()->addWeek(),
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** @param array<string, string|null> $with */
    private function profile(array $with): void
    {
        DB::table('marketplace_seller_profiles')->insert($with + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'seller_type' => 'private',
            'business_name' => null, 'is_suspended' => 0, 'joined_marketplace_at' => now(),
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function sharedGroup(): Group
    {
        $group = Group::factory()->forTenant($this->testTenantId)->create(['owner_id' => $this->seller->id]);
        foreach ([$this->seller, $this->viewer] as $user) {
            DB::table('group_members')->updateOrInsert(
                ['group_id' => $group->id, 'user_id' => $user->id],
                ['tenant_id' => $this->testTenantId, 'role' => 'member', 'status' => 'active', 'created_at' => now()],
            );
        }

        return $group;
    }

    private function block(bool $viewerBlocks): void
    {
        [$by, $of] = $viewerBlocks ? [$this->viewer, $this->seller] : [$this->seller, $this->viewer];
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $by->id, 'blocked_user_id' => $of->id, 'created_at' => now(),
        ]);
    }

    /** @return list<int> */
    private function ids(string $url): array
    {
        return collect($this->apiGet($url)->assertOk()->json('data'))
            ->map(static fn (array $row): int => (int) ($row['listing']['id'] ?? $row['id']))->all();
    }

    /** @return array{int, int, int} the category, the group and the collection */
    private function counts(int $groupId): array
    {
        return [
            (int) collect($this->apiGet('/v2/marketplace/categories')->assertOk()->json('data'))
                ->firstWhere('slug', 'zorbly-things')['listing_count'],
            (int) $this->apiGet("/v2/marketplace/groups/{$groupId}/stats")->assertOk()->json('data.active_listings'),
            (int) $this->apiGet('/v2/marketplace/collections')->assertOk()->json('data.0.item_count'),
        ];
    }
}
