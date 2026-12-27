<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Security\E168;

use App\Core\TenantContext;
use App\Models\Group;
use App\Models\MarketplaceListing;
use App\Models\User;
use App\Services\AI\Tools\SearchMarketplaceTool;
use App\Services\AI\Tools\SemanticSearchTool;
use App\Services\EmbeddingService;
use App\Services\MarketplaceInventoryService;
use App\Services\SearchService;
use App\Support\SavedItemVisibility;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-741, owner decision of 27 December 2026: a member whose profile is open to
 * connections only has a marketplace shop that is open to connections only.
 */
final class ConnectionsOnlyShopTest extends TestCase
{
    use DatabaseTransactions;

    private User $viewer;
    private User $seller;
    private int $shopId;
    private int $categoryId;
    private int $itemId;
    private int $pricedId;
    private int $couponId;
    private int $collectionId;
    private Group $group;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(['marketplace' => true, 'groups' => true, 'merchant_coupons' => true]),
        ]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);

        // The database answers the word search here; the search engine's answer
        // goes through the same query.
        $available = new \ReflectionProperty(SearchService::class, 'available');
        $before = $available->getValue();
        $available->setValue(null, false);
        $this->beforeApplicationDestroyed(static fn () => $available->setValue(null, $before));

        $this->viewer = $this->member('Vera');
        $this->seller = $this->member('Sam');
        $row = ['tenant_id' => $this->testTenantId, 'created_at' => now(), 'updated_at' => now()];
        $this->categoryId = (int) DB::table('marketplace_categories')->insertGetId($row + [
            'name' => 'Zorbly things', 'slug' => 'zorbly-things', 'is_active' => 1, 'sort_order' => 0,
        ]);
        $this->shopId = (int) DB::table('marketplace_seller_profiles')->insertGetId($row + [
            'user_id' => $this->seller->id, 'seller_type' => 'private', 'display_name' => 'Corner shop',
            'is_suspended' => 0, 'joined_marketplace_at' => now(),
        ]);
        $this->itemId = $this->item(['title' => 'Zorbly lamp', 'price' => null, 'price_type' => 'free']);
        $this->pricedId = $this->item(['title' => 'Zorbly chair', 'price' => 20, 'price_type' => 'negotiable']);
        $this->couponId = (int) DB::table('merchant_coupons')->insertGetId($row + [
            'seller_id' => $this->shopId, 'code' => 'ZORBLY10', 'title' => 'Ten off', 'discount_type' => 'percent',
            'discount_value' => 10, 'status' => 'active', 'applies_to' => 'all_listings',
        ]);
        $this->group = Group::factory()->forTenant($this->testTenantId)->create(['owner_id' => $this->seller->id]);
        foreach ([$this->seller, $this->viewer] as $user) {
            DB::table('group_members')->updateOrInsert(
                ['group_id' => $this->group->id, 'user_id' => $user->id],
                ['tenant_id' => $this->testTenantId, 'role' => 'member', 'status' => 'active', 'created_at' => now()],
            );
        }
        $this->collectionId = (int) DB::table('marketplace_collections')->insertGetId($row + [
            'user_id' => $this->viewer->id, 'name' => 'Mine', 'is_public' => 0, 'item_count' => 1,
        ]);
        DB::table('marketplace_collection_items')->insert([
            'tenant_id' => $this->testTenantId, 'collection_id' => $this->collectionId,
            'marketplace_listing_id' => $this->itemId, 'created_at' => now(),
        ]);
        DB::table('marketplace_saved_listings')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id,
            'marketplace_listing_id' => $this->itemId, 'created_at' => now(),
        ]);
        DB::table('marketplace_pickup_slots')->insert($row + [
            'seller_id' => $this->shopId, 'slot_start' => now()->addDay(), 'slot_end' => now()->addDay()->addHour(),
            'capacity' => 3, 'booked_count' => 0, 'is_active' => 1,
        ]);
        Sanctum::actingAs($this->viewer, ['*']);
    }

    public function test_connections_only_closes_the_shop_to_everybody_else(): void
    {
        foreach (['public', 'members'] as $setting) {
            $this->setting($setting);
            $this->assertShopIs(true, $setting);
        }

        $this->setting('connections');
        $this->assertShopIs(false, 'connections, not connected');

        $this->connect('pending');
        $this->assertShopIs(false, 'connections, only asked');

        DB::table('connections')->where('receiver_id', $this->seller->id)->update(['status' => 'accepted']);
        $this->assertShopIs(true, 'connections, connected');
    }

    public function test_the_seller_and_the_communitys_administrators_still_see_the_shop(): void
    {
        $this->setting('connections');

        Sanctum::actingAs($this->seller, ['*']);
        $this->assertContains($this->itemId, $this->ids('/v2/marketplace/listings?limit=100'));
        $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}")->assertOk();

        $admin = $this->member('Ada', ['role' => 'admin']);
        Sanctum::actingAs($admin, ['*']);
        $this->assertContains($this->itemId, $this->ids('/v2/marketplace/listings?limit=100'));
        $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}")->assertOk();
    }

    public function test_nothing_can_be_bought_from_a_closed_shop_by_item_number(): void
    {
        $this->setting('connections');

        $this->assertSame(422, $this->offer()->status());
        $this->assertSame(422, $this->claim()->status());
        $this->assertSame(0, DB::table('marketplace_offers')->where('buyer_id', $this->viewer->id)->count());
        $this->assertSame(0, DB::table('marketplace_orders')->where('buyer_id', $this->viewer->id)->count());

        $this->connect('accepted');
        $this->offer()->assertCreated();
        $this->claim()->assertCreated();
    }

    public function test_a_discount_code_gives_no_price_for_a_closed_shop(): void
    {
        $quote = fn () => $this->apiPost('/v2/coupons/validate', ['code' => 'ZORBLY10', 'listing_id' => $this->pricedId]);
        $quote()->assertOk();

        $this->setting('connections');
        $this->assertStringNotContainsString('Ten off', $quote()->assertStatus(422)->getContent());
    }

    public function test_a_refusal_says_nothing_about_the_item_in_a_closed_shop(): void
    {
        $this->setting('connections');
        $closed = __('api.marketplace_listing_unavailable_for_purchase');
        $this->assertSame($closed, $this->offer()->json('errors.0.message'));

        // Each of these has a message of its own in an open shop.
        DB::table('marketplace_listings')->where('id', $this->pricedId)->update(['price_type' => 'free']);
        $this->assertSame($closed, $this->offer()->json('errors.0.message'));
        DB::table('marketplace_listings')->where('id', $this->itemId)->update(['moderation_status' => 'pending']);
        $this->assertSame($closed, $this->claim()->json('errors.0.message'));
    }

    public function test_reporting_an_item_by_number_does_not_name_it(): void
    {
        $report = fn () => $this->apiPost("/v2/marketplace/listings/{$this->itemId}/report", [
            'reason' => 'unsafe', 'description' => 'The plug sparks when it is switched on.',
        ]);
        $this->setting('connections');
        $report()->assertStatus(422);
        $this->assertSame(0, DB::table('marketplace_reports')->where('reporter_id', $this->viewer->id)->count());

        // Somebody who bought it can still report it, long after the purchase.
        DB::table('marketplace_orders')->insert([
            'tenant_id' => $this->testTenantId, 'order_number' => 'E168-2', 'buyer_id' => $this->viewer->id,
            'seller_id' => $this->seller->id, 'marketplace_listing_id' => $this->itemId, 'quantity' => 1,
            'unit_price' => 0, 'total_price' => 0, 'currency' => 'EUR', 'status' => 'completed',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $report()->assertCreated();
    }

    public function test_the_promotion_of_an_item_in_a_closed_shop_is_not_shown(): void
    {
        DB::table('marketplace_promotions')->insert([
            'tenant_id' => $this->testTenantId, 'marketplace_listing_id' => $this->itemId,
            'user_id' => $this->seller->id, 'promotion_type' => 'featured', 'amount_paid' => 0, 'currency' => 'EUR',
            'started_at' => now()->subDay(), 'expires_at' => now()->addDay(), 'is_active' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $promotion = fn () => $this->apiGet("/v2/marketplace/listings/{$this->itemId}/promotion")->assertOk()->json('data');
        $this->assertNotEmpty($promotion());

        $this->setting('connections');
        $this->assertEmpty($promotion());
    }

    /** A platform owner can list an item in a community that is not their own. */
    public function test_a_seller_from_another_community_follows_the_same_rule(): void
    {
        $home = (int) DB::table('tenants')->where('id', '!=', $this->testTenantId)->value('id');
        DB::table('users')->where('id', $this->seller->id)->update(['tenant_id' => $home]);
        $shown = fn (): array => [
            $this->apiGet("/v2/marketplace/listings/{$this->itemId}")->status(),
            $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}/listings")->status(),
        ];

        $this->setting('members');
        $this->assertSame([200, 200], $shown());
        $this->setting('connections');
        $this->assertSame([404, 404], $shown());
    }

    /** @return array<string, array{string, array<string, mixed>, bool}> */
    public static function deals(): array
    {
        return [
            'an offer waiting for an answer' => ['marketplace_offers', ['status' => 'pending'], true],
            'an offer answered with another price' => ['marketplace_offers', ['status' => 'countered'], true],
            'an offer the seller accepted' => ['marketplace_offers', ['status' => 'accepted'], true],
            'an offer that ran out' => ['marketplace_offers', ['status' => 'accepted', 'expires_at' => '2026-01-01 00:00:00'], false],
            'an offer the seller declined' => ['marketplace_offers', ['status' => 'declined'], false],
            'an order on its way' => ['marketplace_orders', ['status' => 'shipped'], true],
            'an order that is finished' => ['marketplace_orders', ['status' => 'completed'], false],
        ];
    }

    /**
     * Closing the shop does not strand a buyer half way through a purchase.
     *
     * @dataProvider deals
     * @param array<string, mixed> $with
     */
    public function test_a_buyer_half_way_through_keeps_that_item_only(string $table, array $with, bool $open): void
    {
        $this->setting('connections');
        $row = $with + [
            'tenant_id' => $this->testTenantId, 'marketplace_listing_id' => $this->pricedId,
            'buyer_id' => $this->viewer->id, 'seller_id' => $this->seller->id, 'currency' => 'EUR',
            'created_at' => now(), 'updated_at' => now(),
        ];
        DB::table($table)->insert($row + ($table === 'marketplace_orders'
            ? ['order_number' => 'E168-1', 'quantity' => 1, 'unit_price' => 20, 'total_price' => 20]
            : ['amount' => 20, 'expires_at' => now()->addDay()]));

        $status = $open ? 200 : 404;
        $this->assertSame($status, $this->apiGet("/v2/marketplace/listings/{$this->pricedId}")->status());
        $this->assertSame($status, $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}/shipping-options")->status());
        $this->assertCount(
            $open ? 1 : 0,
            $this->apiGet("/v2/marketplace/listings/{$this->pricedId}/pickup-slots")->assertOk()->json('data'),
        );

        $this->apiGet("/v2/marketplace/listings/{$this->itemId}")->assertNotFound();
        $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}")->assertNotFound();
        $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}/listings")->assertNotFound();
    }

    public function test_a_back_in_stock_notice_goes_only_to_members_who_can_open_the_item(): void
    {
        DB::table('marketplace_saved_searches')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'name' => 'Lamps',
            'search_query' => 'Zorbly lamp', 'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $notices = fn (): int => DB::table('notifications')
            ->where('user_id', $this->viewer->id)->where('type', 'marketplace_restocked')->count();
        $restock = fn () => (new \ReflectionMethod(MarketplaceInventoryService::class, 'fanoutRestock'))
            ->invoke(null, MarketplaceListing::findOrFail($this->itemId));

        $this->setting('connections');
        $restock();
        $this->assertSame(0, $notices());

        $this->setting('members');
        $restock();
        $this->assertSame(1, $notices());
    }

    private function assertShopIs(bool $open, string $when): void
    {
        foreach ([
            '/v2/marketplace/listings?limit=100',
            '/v2/marketplace/listings?limit=100&q=zorbly',
            "/v2/marketplace/listings?limit=100&user_id={$this->seller->id}",
            '/v2/marketplace/listings/free?limit=100',
            '/v2/marketplace/listings/saved?limit=100',
            '/v2/marketplace/listings/saved?limit=100&include_unavailable=1',
            '/v2/marketplace/listings/nearby?latitude=53.35&longitude=-6.26&radius=5&limit=100',
            '/v2/marketplace/categories/zorbly-things/listings',
            "/v2/marketplace/groups/{$this->group->id}/listings",
            "/v2/marketplace/collections/{$this->collectionId}/items",
        ] as $url) {
            $this->assertSame($open, in_array($this->itemId, $this->ids($url), true), "{$when}: {$url}");
        }
        foreach ([
            "/v2/marketplace/listings/{$this->itemId}",
            "/v2/marketplace/sellers/{$this->seller->id}",
            "/v2/marketplace/sellers/{$this->shopId}",
            "/v2/marketplace/sellers/{$this->seller->id}/listings",
            "/v2/marketplace/sellers/{$this->seller->id}/ratings",
            "/v2/marketplace/sellers/{$this->seller->id}/shipping-options",
            "/v2/coupons/{$this->couponId}",
        ] as $url) {
            $this->assertSame($open ? 200 : 404, $this->apiGet($url)->status(), "{$when}: {$url}");
        }

        $stats = $this->apiGet("/v2/marketplace/groups/{$this->group->id}/stats")->assertOk()->json('data');
        $this->assertSame(
            $open ? [2, 2, 2, 1, 1] : [0, 0, 0, 0, 0],
            [
                (int) collect($this->apiGet('/v2/marketplace/categories')->assertOk()->json('data'))
                    ->firstWhere('slug', 'zorbly-things')['listing_count'],
                (int) $stats['active_listings'],
                (int) $stats['total_listed'],
                (int) $stats['total_sellers'],
                (int) $this->apiGet('/v2/marketplace/collections')->assertOk()->json('data.0.item_count'),
            ],
            "{$when}: totals",
        );
        $this->assertSame($open, $stats['categories'] !== [], "{$when}: the group's categories");
        $this->assertSame($open, SavedItemVisibility::canView('marketplace_listing', $this->itemId, $this->viewer->id), $when);
        $this->assertSame($open ? 201 : 404, $this->apiPost("/v2/marketplace/listings/{$this->itemId}/save")->status(), "{$when}: save");
        $this->assertSame($open, str_contains($this->apiGet('/v2/coupons')->assertOk()->getContent(), 'ZORBLY10'), "{$when}: coupons");
        $this->assertCount(
            $open ? 1 : 0,
            $this->apiGet("/v2/marketplace/listings/{$this->itemId}/pickup-slots")->assertOk()->json('data'),
            "{$when}: collection times",
        );

        $embeddings = $this->createMock(EmbeddingService::class);
        $embeddings->method('semanticSearch')->willReturn([
            ['content_type' => 'marketplace', 'content_id' => $this->itemId, 'score' => 0.9],
        ]);
        $this->assertSame($open, in_array($this->itemId, array_column(
            (new SearchMarketplaceTool())->execute(['query' => 'Zorbly lamp'], $this->viewer->id)['results'], 'id'
        ), true), "{$when}: AI word search");
        $this->assertSame($open ? [$this->itemId] : [], array_column((new SemanticSearchTool($embeddings))
            ->execute(['query' => 'Zorbly lamp', 'types' => ['marketplace']], $this->viewer->id)['results'], 'id'), "{$when}: AI search");
    }

    private function setting(string $value): void
    {
        DB::table('users')->where('id', $this->seller->id)->update(['privacy_profile' => $value]);
    }

    private function connect(string $status): void
    {
        DB::table('connections')->insert([
            'tenant_id' => $this->testTenantId, 'requester_id' => $this->viewer->id,
            'receiver_id' => $this->seller->id, 'status' => $status, 'created_at' => now(),
        ]);
    }

    private function offer(): \Illuminate\Testing\TestResponse
    {
        return $this->apiPost("/v2/marketplace/listings/{$this->pricedId}/offers", ['amount' => 15]);
    }

    private function claim(): \Illuminate\Testing\TestResponse
    {
        return $this->apiPost('/v2/marketplace/orders', [
            'listing_id' => $this->itemId, 'marketplace_listing_id' => $this->itemId, 'quantity' => 1,
            'idempotency_key' => 'e168-' . uniqid(), 'shipping_method' => 'pickup', 'payment_method' => 'free',
            'pickup_slot_id' => (int) DB::table('marketplace_pickup_slots')->where('seller_id', $this->shopId)->value('id'),
        ]);
    }

    /** @param array<string, mixed> $with */
    private function member(string $first, array $with = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($with + [
            'first_name' => $first, 'last_name' => 'Zorblatt', 'name' => "{$first} Zorblatt",
            'profile_type' => 'individual', 'status' => 'active', 'is_approved' => true,
        ]);
    }

    /** @param array<string, mixed> $with */
    private function item(array $with): int
    {
        return (int) DB::table('marketplace_listings')->insertGetId($with + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'category_id' => $this->categoryId,
            'description' => 'A zorbly thing.', 'price_currency' => 'EUR', 'quantity' => 1,
            'delivery_method' => 'pickup', 'seller_type' => 'private', 'location' => 'Dublin',
            'latitude' => 53.35, 'longitude' => -6.26, 'status' => 'active', 'moderation_status' => 'approved',
            'expires_at' => now()->addWeek(), 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** @return list<int> */
    private function ids(string $url): array
    {
        return collect($this->apiGet($url)->assertOk()->json('data'))
            ->map(static fn (array $row): int => (int) ($row['listing']['id'] ?? $row['id']))->all();
    }
}
