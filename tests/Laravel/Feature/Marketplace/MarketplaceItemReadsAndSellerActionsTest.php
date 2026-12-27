<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Marketplace;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\MarketplaceConfigurationService;
use App\Services\MarketplaceOfferService;
use App\Services\SearchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * What the marketplace answers to somebody browsing, and what a seller can do
 * with their own items (findings of the 26 December 2026 marketplace audit).
 */
final class MarketplaceItemReadsAndSellerActionsTest extends TestCase
{
    use DatabaseTransactions;

    private User $buyer;
    private User $seller;
    /** @var resource|null */
    private $engine = null;
    private string $folder = '';
    private mixed $savedAvailability;
    /** @var array{0: mixed, 1: mixed, 2: string|false} */
    private array $savedHost;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['marketplace' => true])]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        Queue::fake();

        $this->savedAvailability = $this->availability()->getValue();
        $this->savedHost = [$_SERVER['MEILISEARCH_HOST'] ?? null, $_ENV['MEILISEARCH_HOST'] ?? null, getenv('MEILISEARCH_HOST')];
        $this->availability()->setValue(null, false);
        $this->buyer = $this->member('Bea');
        $this->seller = $this->member('Sol');
        Sanctum::actingAs($this->buyer, ['*']);
    }

    protected function tearDown(): void
    {
        if (is_resource($this->engine)) {
            proc_terminate($this->engine);
            proc_close($this->engine);
        }
        if ($this->folder !== '') {
            unlink($this->folder . '/engine.php');
            rmdir($this->folder);
        }
        [$server, $env, $process] = $this->savedHost;
        unset($_SERVER['MEILISEARCH_HOST'], $_ENV['MEILISEARCH_HOST']);
        if ($server !== null) {
            $_SERVER['MEILISEARCH_HOST'] = $server;
        }
        if ($env !== null) {
            $_ENV['MEILISEARCH_HOST'] = $env;
        }
        putenv($process === false ? 'MEILISEARCH_HOST' : 'MEILISEARCH_HOST=' . $process);
        $this->availability()->setValue(null, $this->savedAvailability);
        Cache::forget("marketplace_config:{$this->testTenantId}");
        parent::tearDown();
    }

    // ---- Search -------------------------------------------------------

    /** Finding 5. */
    public function test_a_search_word_with_punctuation_is_not_a_server_error(): void
    {
        $id = $this->item(['title' => 'Quizzle (red) 50% off', 'price' => 5, 'price_type' => 'fixed']);

        foreach (['quizzle (red', '(red)', '50%'] as $word) {
            $this->assertContains($id, $this->ids('/v2/marketplace/listings?limit=100&price_min=1&q=' . rawurlencode($word)), $word);
        }
        $this->assertNotContains($id, $this->ids('/v2/marketplace/listings?limit=100&q=' . rawurlencode('q%e')), '% is a letter here, not "anything"');
        // The full-text index does not see rows inside this test's transaction,
        // so for these it is only the database error that can be checked.
        foreach (['quizzle ++', '@quizzle', 'quizzle -', '"quizzle', '+', '***', '()'] as $word) {
            $this->apiGet('/v2/marketplace/listings?limit=100&price_min=1&q=' . rawurlencode($word))->assertOk();
        }
    }

    /** Findings 6 and 70. */
    public function test_a_word_search_keeps_the_chosen_order_and_its_pages_are_full(): void
    {
        $dear = $this->item(['price' => 30, 'price_type' => 'fixed']);
        $cheap = $this->item(['price' => 10, 'price_type' => 'fixed']);
        $middle = $this->item(['price' => 20, 'price_type' => 'negotiable']);
        $blocked = $this->member('Bo');
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $blocked->id, 'blocked_user_id' => $this->buyer->id, 'created_at' => now(),
        ]);
        $gone = [
            $this->item(['status' => 'sold']),
            $this->item(['expires_at' => now()->subDay()]),
            $this->item(['user_id' => $blocked->id]),
        ];
        $this->startEngine([...$gone, $dear, $cheap, $middle]);

        $best = $this->apiGet('/v2/marketplace/listings?limit=2&q=zorbly')->assertOk();
        $this->assertSame([$dear, $cheap], array_column($best->json('data'), 'id'), 'best match first, without the ones that have gone or are blocked');
        $this->assertTrue($best->json('meta.has_more'));
        $this->assertSame(3, $best->json('meta.total_items'));
        $next = $this->apiGet('/v2/marketplace/listings?limit=2&q=zorbly&cursor=' . urlencode($best->json('meta.cursor')))->assertOk();
        $this->assertSame([$middle], array_column($next->json('data'), 'id'));
        $this->assertFalse($next->json('meta.has_more'));

        $this->assertSame([$cheap, $middle, $dear], $this->ids('/v2/marketplace/listings?q=zorbly&sort=price_asc'));
        $this->assertSame([$middle, $cheap, $dear], $this->ids('/v2/marketplace/listings?q=zorbly&sort=newest'));
        $this->assertEqualsCanonicalizing([$dear, $cheap], $this->ids('/v2/marketplace/listings?q=zorbly&price_type=fixed'));
        $this->assertCount(3, $this->ids('/v2/marketplace/listings?q=zorbly&price_type=fixed,negotiable'));
    }

    public function test_price_type_takes_several_values(): void
    {
        $free = $this->item();
        $sale = $this->item(['price' => 3, 'price_type' => 'negotiable']);

        $ids = $this->ids('/v2/marketplace/listings?limit=100&price_type=fixed,negotiable,contact,auction');
        $this->assertContains($sale, $ids);
        $this->assertNotContains($free, $ids);
    }

    // ---- What a card says ---------------------------------------------

    /** Findings 23 and 37. */
    public function test_cards_and_the_item_say_how_the_stock_stands_but_never_the_number(): void
    {
        foreach ([[null, null, null], [0, 5, 'sold_out'], [2, 5, 'low'], [9, 5, 'in_stock'], [1, null, 'in_stock']] as [$count, $low, $says]) {
            $id = $this->item(['inventory_count' => $count, 'low_stock_threshold' => $low]);
            $card = collect($this->apiGet('/v2/marketplace/listings?limit=100')->assertOk()->json('data'))->firstWhere('id', $id);
            $item = $this->apiGet("/v2/marketplace/listings/{$id}")->assertOk()->json('data');
            foreach ([$card, $item] as $row) {
                $this->assertArrayHasKey('stock_status', $row);
                $this->assertSame($says, $row['stock_status']);
                $this->assertArrayNotHasKey('inventory_count', $row);
                $this->assertArrayNotHasKey('moderation_status', $row);
                $this->assertArrayNotHasKey('moderation_reason', $row);
            }
        }
    }

    /** Decision 3. */
    public function test_an_item_says_whether_its_seller_can_be_paid_by_card_and_nothing_more(): void
    {
        $id = $this->item(['price' => 5, 'price_type' => 'fixed']);
        $this->profile(['stripe_account_id' => 'acct_zorbly', 'stripe_onboarding_complete' => 1]);
        $url = "/v2/marketplace/listings/{$id}";

        $this->setting('stripe_enabled', true);
        $response = $this->apiGet($url)->assertOk()->assertJsonPath('data.seller_accepts_cards', true);
        $this->assertStringNotContainsString('acct_zorbly', (string) $response->getContent());

        DB::table('marketplace_seller_profiles')->where('user_id', $this->seller->id)->update(['stripe_onboarding_complete' => 0]);
        $this->apiGet($url)->assertOk()->assertJsonPath('data.seller_accepts_cards', false);

        DB::table('marketplace_seller_profiles')->where('user_id', $this->seller->id)->update(['stripe_onboarding_complete' => 1]);
        $this->setting('stripe_enabled', false);
        $this->apiGet($url)->assertOk()->assertJsonPath('data.seller_accepts_cards', false);
    }

    /** Finding 13. */
    public function test_settings_say_what_the_community_allows(): void
    {
        $this->setting('allow_free_items', false);
        $data = $this->apiGet('/v2/marketplace/settings')->assertOk()->json('data');

        $this->assertSame([
            'card_payments', 'free_items', 'shipping', 'community_delivery', 'business_sellers',
            'hybrid_pricing', 'promotions', 'moderation', 'max_images',
        ], array_keys($data));
        $this->assertFalse($data['free_items']);
        $this->assertIsInt($data['max_images']);
        unset($data['max_images']);
        $this->assertContainsOnly('bool', $data);
    }

    public function test_settings_need_a_signed_in_member(): void
    {
        app('auth')->forgetGuards();

        $this->apiGet('/v2/marketplace/settings')->assertUnauthorized();
    }

    /** Findings 24 and 69. */
    public function test_near_me_marks_saved_items_own_items_and_verified_sellers(): void
    {
        $this->seller->forceFill(['is_verified' => 1])->save();
        $place = ['location' => 'Town', 'latitude' => 10.10, 'longitude' => 20.20];
        $theirs = $this->item($place);
        $mine = $this->item($place + ['user_id' => $this->buyer->id]);
        $this->save($theirs);

        $rows = collect($this->apiGet('/v2/marketplace/listings/nearby?latitude=10.10&longitude=20.20&radius=5')->assertOk()->json('data'))->keyBy('id');

        $this->assertTrue($rows[$theirs]['is_saved']);
        $this->assertTrue($rows[$theirs]['user']['is_verified']);
        $this->assertFalse($rows[$theirs]['is_own']);
        $this->assertTrue($rows[$mine]['is_own']);
        $this->assertFalse($rows[$mine]['is_saved']);
    }

    /** Finding 71. */
    public function test_counts_agree_with_the_lists_beside_them(): void
    {
        $this->profile();
        $this->item();
        $this->item(['expires_at' => now()->subDay()]);
        $category = (int) DB::table('marketplace_categories')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Zorbly', 'slug' => 'zorbly', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $suspended = $this->member('Suzy');
        $suspended->forceFill(['status' => 'suspended'])->save();
        $this->item(['category_id' => $category, 'user_id' => $suspended->id]);

        $seller = "/v2/marketplace/sellers/{$this->seller->id}";
        $this->assertCount(1, $this->ids("{$seller}/listings"));
        $this->apiGet($seller)->assertOk()->assertJsonPath('data.active_listings', 1);
        $this->assertSame(0, collect($this->apiGet('/v2/marketplace/categories')->json('data'))->firstWhere('slug', 'zorbly')['listing_count']);
    }

    /** Finding 70. */
    public function test_saved_pages_are_full_and_can_keep_items_that_have_gone(): void
    {
        $first = $this->item();
        $sold = $this->item(['status' => 'sold']);
        $takenDown = $this->item(['status' => 'removed', 'moderation_status' => 'rejected']);
        $last = $this->item();
        foreach ([$first, $sold, $takenDown, $last] as $id) {
            $this->save($id);
        }

        $page = $this->apiGet('/v2/marketplace/listings/saved?limit=2')->assertOk();
        $this->assertSame([$last, $first], array_column($page->json('data'), 'id'));
        $this->assertFalse($page->json('meta.has_more'));

        $all = $this->apiGet('/v2/marketplace/listings/saved?include_unavailable=1')->assertOk()->json('data');
        $this->assertSame([[$last, true], [$sold, false], [$first, true]], array_map(static fn (array $i): array => [$i['id'], $i['is_available']], $all));
    }

    /** Finding 91. */
    public function test_the_seller_page_can_list_the_ratings_it_counts(): void
    {
        $this->profile(['total_ratings' => 2, 'avg_rating' => 4.5]);
        $item = $this->item();
        foreach ([[$this->member('Nia'), 0], [$this->member('Hidden'), 1]] as [$rater, $anonymous]) {
            $order = (int) DB::table('marketplace_orders')->insertGetId($this->order($item, 'completed', (int) $rater->id));
            DB::table('marketplace_seller_ratings')->insert([
                'tenant_id' => $this->testTenantId, 'order_id' => $order, 'rater_id' => $rater->id, 'ratee_id' => $this->seller->id,
                'rater_role' => 'buyer', 'rating' => 5, 'comment' => 'Lovely lamp', 'is_anonymous' => $anonymous,
                'created_at' => now(),
            ]);
        }

        $response = $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}/ratings")->assertOk();
        $rows = $response->json('data');
        $this->assertCount(2, $rows);
        $this->assertSame([null, 'Nia'], [$rows[0]['rater'], $rows[1]['rater']['name']]);
        $this->assertArrayNotHasKey('order', $rows[1]);

        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->buyer->id, 'blocked_user_id' => $this->seller->id, 'created_at' => now(),
        ]);
        $this->apiGet("/v2/marketplace/sellers/{$this->seller->id}/ratings")->assertNotFound();
    }

    // ---- What a seller does with their own items -----------------------

    /** Finding 60. */
    public function test_a_refused_edit_says_why(): void
    {
        $this->actAsSeller();
        $say = [
            'expired' => 'api.marketplace_item_expired_renew_first',
            'sold' => 'api.marketplace_item_gone_locked',
            'reserved' => 'api.marketplace_item_reserved_locked',
            'removed' => 'api.marketplace_item_removed_locked',
        ];
        foreach ($say as $status => $key) {
            $id = $this->item(['status' => $status]);
            $response = $this->apiPut("/v2/marketplace/listings/{$id}", ['title' => 'New title', 'status' => 'active'])->assertStatus(422);
            $this->assertStringContainsString(__($key), (string) $response->getContent());
            $this->assertNotSame($key, __($key));
        }
    }

    /** Finding 61. */
    public function test_a_priced_item_can_become_one_to_lend(): void
    {
        $this->actAsSeller();
        $id = $this->item(['price' => 25, 'time_credit_price' => 2, 'price_type' => 'fixed']);

        $this->apiPut("/v2/marketplace/listings/{$id}", [
            'price_type' => 'lend', 'price' => null, 'time_credit_price' => null,
        ])->assertOk()->assertJsonPath('data.price_type', 'lend');

        $kept = $this->item(['price' => 25, 'price_type' => 'fixed']);
        $this->apiPut("/v2/marketplace/listings/{$kept}", ['price_type' => 'lend'])->assertStatus(422);
    }

    /** Finding 62. */
    public function test_an_edit_that_needs_approval_says_so_once(): void
    {
        $this->actAsSeller();
        $this->setting('moderation_enabled', true);
        $id = $this->item();
        $notice = __('emails_misc.marketplace.listing_pending_notice');

        $this->apiPut("/v2/marketplace/listings/{$id}", ['title' => 'A better title'])
            ->assertOk()
            ->assertJsonPath('meta.notice', $notice)
            ->assertJsonPath('data.moderation_status', 'pending');
        $this->assertNull($this->apiPut("/v2/marketplace/listings/{$id}", ['title' => 'Better still'])->assertOk()->json('meta.notice'));
    }

    /** Finding 63. */
    public function test_a_rejected_item_stays_with_its_seller_and_goes_back_for_approval_when_corrected(): void
    {
        $this->setting('moderation_enabled', true);
        $id = $this->item(['moderation_status' => 'pending']);
        $waiting = $this->item(['moderation_status' => 'pending']);
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($admin, ['*']);
        $this->apiPost("/v2/admin/marketplace/listings/{$id}/reject", ['notes' => 'Please add a photo'])->assertOk();

        $this->actAsSeller();
        $drafts = collect($this->apiGet("/v2/marketplace/listings?user_id={$this->seller->id}&status=draft")->assertOk()->json('data'));
        $this->assertSame(['rejected', 'Please add a photo'], [$drafts->firstWhere('id', $id)['moderation_status'], $drafts->firstWhere('id', $id)['moderation_reason']]);
        $this->assertSame([$waiting], $this->ids("/v2/marketplace/listings?user_id={$this->seller->id}&status=active&moderation_status=pending"));
        $counts = $this->apiGet('/v2/marketplace/seller/dashboard')->assertOk()->json('data');
        $this->assertSame([1, 1], [$counts['pending_listings'], $counts['rejected_listings']]);

        $this->apiPut("/v2/marketplace/listings/{$id}", ['description' => 'Now with a photo.'])
            ->assertOk()
            ->assertJsonPath('data.status', 'active')
            ->assertJsonPath('data.moderation_status', 'pending')
            ->assertJsonPath('data.moderation_reason', null)
            ->assertJsonPath('meta.notice', __('emails_misc.marketplace.listing_pending_notice'));

        Sanctum::actingAs($this->buyer, ['*']);
        $this->apiGet("/v2/marketplace/listings/{$id}")->assertNotFound();
    }

    public function test_renewing_a_rejected_item_does_not_get_round_the_moderator(): void
    {
        $this->actAsSeller();
        $this->setting('moderation_enabled', true);
        $id = $this->item(['status' => 'draft', 'moderation_status' => 'rejected', 'moderation_notes' => 'No']);

        $this->apiPost("/v2/marketplace/listings/{$id}/renew", [])->assertOk()->assertJsonPath('data.moderation_status', 'pending');
    }

    /** Finding 67. */
    public function test_a_new_town_does_not_keep_the_old_map_position(): void
    {
        $this->actAsSeller();
        $id = $this->item(['location' => 'Old town', 'latitude' => 10.5, 'longitude' => 20.5]);
        $url = "/v2/marketplace/listings/{$id}";

        // The form sends back the position it loaded.
        $this->apiPut($url, ['location' => 'Old town', 'latitude' => 10.5, 'longitude' => 20.5])->assertOk();
        $this->assertEquals(10.5, DB::table('marketplace_listings')->where('id', $id)->value('latitude'));

        $this->apiPut($url, ['location' => 'New town', 'latitude' => 10.5, 'longitude' => 20.5])->assertOk();
        $this->assertNotEquals(10.5, DB::table('marketplace_listings')->where('id', $id)->value('latitude'));

        $this->apiPut($url, ['location' => 'Third town', 'latitude' => 30.5, 'longitude' => 40.5])->assertOk();
        $this->assertEquals(30.5, DB::table('marketplace_listings')->where('id', $id)->value('latitude'));

        $this->apiPut($url, ['location' => null])->assertOk();
        $this->assertNull(DB::table('marketplace_listings')->where('id', $id)->value('latitude'));
    }

    /** Finding 86. */
    public function test_a_seller_can_list_reserved_items_with_the_active_ones(): void
    {
        $this->actAsSeller();
        $active = $this->item();
        $reserved = $this->item(['status' => 'reserved']);
        $removed = $this->item(['status' => 'removed']);

        $this->assertEqualsCanonicalizing([$active, $reserved], $this->ids("/v2/marketplace/listings?user_id={$this->seller->id}&status=active,reserved"));
        $this->assertNotContains($removed, $this->ids("/v2/marketplace/listings?user_id={$this->seller->id}"));
    }

    /** Finding 49. */
    public function test_marking_an_item_as_gone_ends_it_and_tells_whoever_made_an_offer(): void
    {
        $this->buyer->forceFill(['preferred_language' => 'de'])->save();
        $id = $this->item(['status' => 'reserved', 'inventory_count' => 1, 'price' => 5, 'price_type' => 'fixed']);
        $offer = (int) DB::table('marketplace_offers')->insertGetId([
            'tenant_id' => $this->testTenantId, 'marketplace_listing_id' => $id, 'buyer_id' => $this->buyer->id,
            'seller_id' => $this->seller->id, 'amount' => 4, 'currency' => 'EUR', 'status' => 'accepted',
            'expires_at' => now()->addDay(), 'created_at' => now(), 'updated_at' => now(),
        ]);
        $other = $this->member('Otto');
        $open = (int) DB::table('marketplace_offers')->insertGetId([
            'tenant_id' => $this->testTenantId, 'marketplace_listing_id' => $id, 'buyer_id' => $other->id,
            'seller_id' => $this->seller->id, 'amount' => 3, 'currency' => 'EUR', 'status' => 'pending',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->apiPost("/v2/marketplace/listings/{$id}/mark-gone")->assertForbidden();

        $this->actAsSeller();
        $this->apiPost("/v2/marketplace/listings/{$id}/mark-gone")
            ->assertOk()
            ->assertJsonPath('data.id', $id)
            ->assertJsonPath('data.status', 'sold')
            ->assertJsonPath('data.stock_status', 'sold_out');
        // Paid in person, the accepted offer is the sale. It neither turns into a refusal nor runs out.
        MarketplaceOfferService::expireStaleOffers();
        $this->assertSame('accepted', DB::table('marketplace_offers')->where('id', $offer)->value('status'));
        $this->assertSame('declined', DB::table('marketplace_offers')->where('id', $open)->value('status'));
        $this->assertSame(
            [__('notifications.marketplace.item_gone', ['title' => 'Zorbly lamp'])],
            DB::table('notifications')->where('user_id', $other->id)->pluck('message')->all(),
        );
        $this->assertSame(
            [__('notifications.marketplace.item_gone_accepted', ['title' => 'Zorbly lamp'], 'de')],
            DB::table('notifications')->where('user_id', $this->buyer->id)->pluck('message')->all(),
        );
        $this->apiPost("/v2/marketplace/listings/{$id}/mark-gone")->assertStatus(422);
    }

    /** Finding 49. */
    public function test_an_item_with_an_unfinished_order_cannot_be_marked_as_gone(): void
    {
        $this->actAsSeller();
        $id = $this->item();
        $order = (int) DB::table('marketplace_orders')->insertGetId($this->order($id, 'paid', (int) $this->buyer->id));

        $this->apiPost("/v2/marketplace/listings/{$id}/mark-gone")
            ->assertStatus(409)
            ->assertJsonPath('errors.0.code', 'ORDER_UNFINISHED');
        $this->assertSame('active', DB::table('marketplace_listings')->where('id', $id)->value('status'));

        DB::table('marketplace_orders')->where('id', $order)->update(['status' => 'cancelled']);
        $this->apiPost("/v2/marketplace/listings/{$id}/mark-gone")->assertOk();
    }

    /** Finding 98. */
    public function test_an_item_that_has_gone_is_a_plain_not_found(): void
    {
        foreach (['sold', 'removed', 'expired', 'draft'] as $status) {
            $this->apiGet('/v2/marketplace/listings/' . $this->item(['status' => $status]))
                ->assertNotFound()
                ->assertJsonPath('errors.0.code', 'RESOURCE_NOT_FOUND');
        }
    }

    // ---- Helpers --------------------------------------------------------

    private function member(string $first): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'first_name' => $first, 'last_name' => 'Surname', 'profile_type' => 'individual',
            'status' => 'active', 'is_approved' => true, 'preferred_language' => 'en',
        ]);
    }

    private function actAsSeller(): void
    {
        Sanctum::actingAs($this->seller, ['*']);
    }

    /** @param array<string, mixed> $with */
    private function item(array $with = []): int
    {
        return (int) DB::table('marketplace_listings')->insertGetId($with + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'title' => 'Zorbly lamp',
            'description' => 'A zorbly lamp.', 'price' => null, 'price_currency' => 'EUR', 'price_type' => 'free',
            'quantity' => 1, 'delivery_method' => 'pickup', 'seller_type' => 'private', 'status' => 'active',
            'moderation_status' => 'approved', 'expires_at' => now()->addWeek(), 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** @return array<string, mixed> */
    private function order(int $item, string $status, int $buyerId): array
    {
        return [
            'tenant_id' => $this->testTenantId, 'order_number' => 'T' . bin2hex(random_bytes(6)), 'buyer_id' => $buyerId,
            'seller_id' => $this->seller->id, 'marketplace_listing_id' => $item, 'quantity' => 1, 'unit_price' => 0,
            'total_price' => 0, 'currency' => 'EUR', 'status' => $status, 'created_at' => now(), 'updated_at' => now(),
        ];
    }

    /** @param array<string, mixed> $with */
    private function profile(array $with = []): void
    {
        DB::table('marketplace_seller_profiles')->insert($with + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'seller_type' => 'private',
            'is_suspended' => 0, 'joined_marketplace_at' => now(), 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function save(int $item): void
    {
        DB::table('marketplace_saved_listings')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->buyer->id, 'marketplace_listing_id' => $item, 'created_at' => now(),
        ]);
    }

    private function setting(string $key, bool $value): void
    {
        MarketplaceConfigurationService::set("marketplace.{$key}", $value);
    }

    /** @return list<int> */
    private function ids(string $url): array
    {
        return array_column($this->apiGet($url)->assertOk()->json('data'), 'id');
    }

    private function availability(): \ReflectionProperty
    {
        return new \ReflectionProperty(SearchService::class, 'available');
    }

    /**
     * A stand-in search engine that finds these items, best match first.
     *
     * @param list<int> $ids
     */
    private function startEngine(array $ids): void
    {
        $this->folder = sys_get_temp_dir() . '/marketplace-search-' . bin2hex(random_bytes(6));
        mkdir($this->folder);
        $answer = json_encode([
            'hits' => array_map(static fn (int $id): array => ['id' => $id], $ids),
            'query' => '', 'processingTimeMs' => 0, 'limit' => 1000, 'offset' => 0, 'estimatedTotalHits' => count($ids),
        ]);
        file_put_contents($this->folder . '/engine.php', '<?php header("Content-Type: application/json"); '
            . 'echo str_contains($_SERVER["REQUEST_URI"], "/search") ? ' . var_export($answer, true) . ' : \'{"status":"available"}\';');
        $free = stream_socket_server('tcp://127.0.0.1:0');
        $address = (string) stream_socket_get_name($free, false);
        fclose($free);
        $pipes = [];
        $this->engine = proc_open([PHP_BINARY, '-S', $address, $this->folder . '/engine.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        [$host, $port] = explode(':', $address);
        for ($try = 0; $try < 100 && ! @fsockopen('tcp://' . $host, (int) $port); $try++) {
            usleep(50_000);
        }
        $_SERVER['MEILISEARCH_HOST'] = $_ENV['MEILISEARCH_HOST'] = 'http://' . $address;
        putenv('MEILISEARCH_HOST=http://' . $address);
        $this->availability()->setValue(null, null);
        $this->assertTrue(SearchService::isAvailable(), 'the stand-in search engine did not start');
    }
}
