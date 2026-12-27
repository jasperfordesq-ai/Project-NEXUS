<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Marketplace;

use App\Core\TenantContext;
use App\Models\MarketplaceOrder;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\MarketplaceCommunityDeliveryService;
use App\Services\MarketplaceConfigurationService;
use App\Services\MarketplaceOrderService;
use App\Services\TenantFeatureConfig;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Rejected, ended and claimed items stay off the lists until somebody who may
 * decide it puts them back, and a block also covers deliveries and coupons.
 */
final class MarketplaceReviewFixesTest extends TestCase
{
    use DatabaseTransactions;

    /** @var object{sent: list<array{to:string,subject:string,body:string}>} */
    private object $mail;
    private User $seller;
    private User $buyer;
    private int $profileId;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(
                ['marketplace' => true, 'merchant_coupons' => true] + TenantFeatureConfig::FEATURE_DEFAULTS,
                JSON_THROW_ON_ERROR,
            ),
        ]);
        TenantContext::setById($this->testTenantId);
        MarketplaceConfigurationService::set(MarketplaceConfigurationService::CONFIG_STRIPE_ENABLED, true);
        MarketplaceConfigurationService::set(MarketplaceConfigurationService::CONFIG_ALLOW_SHIPPING, true);
        $this->mail = new class extends EmailDispatchService {
            /** @var list<array{to:string,subject:string,body:string}> */
            public array $sent = [];

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                $this->sent[] = ['to' => $to, 'subject' => $subject, 'body' => $body];

                return true;
            }
        };
        app()->instance(EmailDispatchService::class, $this->mail);

        $this->seller = $this->member('Sam');
        $this->buyer = $this->member('Bea');
        $this->profileId = (int) DB::table('marketplace_seller_profiles')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'seller_type' => 'private',
            'display_name' => 'Sam', 'stripe_account_id' => 'acct_' . uniqid(), 'stripe_onboarding_complete' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function admin(): User
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active', 'is_approved' => true]);
        TenantContext::setById($this->testTenantId);

        return $admin;
    }

    private function actAs(User $user): void
    {
        TenantContext::setById($this->testTenantId);
        Sanctum::actingAs($user);
    }

    private function block(User $by, User $blocked): void
    {
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $by->id, 'blocked_user_id' => $blocked->id, 'created_at' => now(),
        ]);
    }

    private function moderationOf(int $listingId): string
    {
        return (string) DB::table('marketplace_listings')->where('id', $listingId)->value('moderation_status');
    }

    public function test_a_rejected_item_waits_for_approval_even_where_new_items_are_not_checked(): void
    {
        MarketplaceConfigurationService::set(MarketplaceConfigurationService::CONFIG_MODERATION_ENABLED, false);
        $renewed = $this->freeItem();
        $edited = $this->freeItem();
        $admin = $this->admin();
        foreach ([$renewed, $edited] as $id) {
            $this->actAs($admin);
            $this->apiPost("/v2/admin/marketplace/listings/{$id}/reject", ['notes' => 'Not allowed here'])->assertOk();
            $this->assertItem($id, 'draft', null);
        }

        $this->actAs($this->seller);
        $this->apiPost("/v2/marketplace/listings/{$renewed}/renew")->assertOk();
        $this->apiPut("/v2/marketplace/listings/{$edited}", ['title' => 'Oak chair, described better'])->assertOk();

        $this->assertSame('pending', $this->moderationOf($renewed));
        $this->assertSame('pending', $this->moderationOf($edited));
    }

    public function test_rejecting_an_item_that_has_gone_does_not_bring_it_back(): void
    {
        $removed = $this->freeItem(['status' => 'removed']);
        $claimed = $this->freeItem();
        $this->claim($this->buyer, $claimed);
        $onShow = $this->freeItem();

        $this->actAs($this->admin());
        $this->apiPost('/v2/admin/marketplace/bulk-reject', ['listing_ids' => [$removed, $claimed, $onShow], 'reason' => 'Tidy up'])->assertOk();
        $this->apiPost("/v2/admin/marketplace/listings/{$claimed}/reject", ['notes' => 'Tidy up'])->assertOk();

        $this->assertItem($removed, 'removed', null);
        $this->assertItem($claimed, 'sold', 0);
        $this->assertItem($onShow, 'draft', null);
        $this->assertSame('rejected', $this->moderationOf($claimed));
    }

    public function test_an_item_marked_as_gone_stays_gone_after_a_refund(): void
    {
        $id = $this->freeItem(['inventory_count' => 5]);
        $order = $this->claim($this->buyer, $id);
        DB::table('marketplace_orders')->where('id', $order->id)->update(['status' => 'completed']);
        $this->actAs($this->seller);
        $this->apiPost("/v2/marketplace/listings/{$id}/mark-gone")->assertOk();

        MarketplaceOrderService::restoreInventoryForRefund($order->fresh());

        $this->assertItem($id, 'sold', null);
    }

    public function test_a_sale_from_when_the_item_had_a_price_does_not_stop_a_claim(): void
    {
        $id = $this->freeItem();
        $this->order($id, ['status' => 'completed']);

        $this->claim($this->buyer, $id);

        $this->assertItem($id, 'sold', 0);
    }

    public function test_free_items_claimed_before_the_rule_leave_the_lists(): void
    {
        $free = ['unit_price' => 0, 'total_price' => 0];
        $claimed = $this->freeItem();
        $this->order($claimed, ['status' => 'completed'] + $free);
        $twice = $this->freeItem();
        $this->order($twice, ['status' => 'completed'] + $free);
        $left = $this->order($twice, ['status' => 'paid'] + $free);
        $cancelled = $this->freeItem();
        $this->order($cancelled, ['status' => 'cancelled'] + $free);
        $soldOnce = $this->freeItem();
        $this->order($soldOnce, ['status' => 'completed']);
        $priced = $this->freeItem(['price_type' => 'fixed', 'price' => 10]);
        $this->order($priced, ['status' => 'completed']);

        (require database_path('migrations/2026_12_26_200000_end_free_marketplace_items_already_claimed.php'))->up();

        $this->assertItem($claimed, 'sold', 0);
        $this->assertItem($twice, 'sold', null);
        // One of two old claims ending does not offer again what the other person has.
        MarketplaceOrderService::cancel(MarketplaceOrder::withoutGlobalScopes()->findOrFail($left), 'No longer needed');
        $this->assertItem($twice, 'sold', null);
        foreach ([$cancelled, $soldOnce, $priced] as $id) {
            $this->assertItem($id, 'active', null);
        }
    }

    public function test_saving_an_old_form_does_not_lose_a_claimed_item(): void
    {
        $id = $this->freeItem();
        $order = $this->claim($this->buyer, $id);
        $this->actAs($this->seller);
        $this->apiPut("/v2/marketplace/listings/{$id}", ['title' => 'Oak chair, dark', 'inventory_count' => null])->assertOk();

        MarketplaceOrderService::cancel($order->fresh(), 'No longer needed');

        $this->assertItem($id, 'active', 1);
    }

    public function test_a_block_with_either_party_hides_a_delivery(): void
    {
        $id = $this->freeItem(['price_type' => 'fixed', 'price' => 10, 'delivery_method' => 'community_delivery', 'location' => 'Cork']);
        $orderId = $this->order($id, ['status' => 'paid', 'shipping_method' => 'community_delivery']);
        $offered = static fn (User $to): bool => in_array(
            $orderId,
            array_column(MarketplaceCommunityDeliveryService::getDeliveryOpportunities((int) $to->id)['items'], 'order_id'),
            true,
        );
        [$cal, $dee, $eve] = [$this->member('Cal'), $this->member('Dee'), $this->member('Eve')];
        $this->block($this->seller, $cal);
        $this->block($dee, $this->buyer);

        $this->assertFalse($offered($cal));
        $this->assertFalse($offered($dee));
        $this->assertTrue($offered($eve));

        // A block that came later leaves the delivery where its helper can still take it back.
        DB::table('marketplace_delivery_offers')->insert([
            'tenant_id' => $this->testTenantId, 'order_id' => $orderId, 'deliverer_id' => $cal->id,
            'time_credits' => 1, 'status' => 'accepted', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->assertTrue($offered($cal));
        $this->assertFalse($offered($dee));
    }

    public function test_coupons_follow_blocks_and_suspensions_and_drafts_stay_private(): void
    {
        $open = $this->coupon([]);
        $draft = $this->coupon(['status' => 'draft']);
        [$cal, $eve] = [$this->member('Cal'), $this->member('Eve')];
        $this->block($this->seller, $cal);
        $listed = fn (): bool => in_array($open, array_column($this->apiGet('/v2/coupons')->assertOk()->json('data.items'), 'id'), true);

        $this->actAs($cal);
        $this->assertFalse($listed());
        $this->apiGet("/v2/coupons/{$open}")->assertNotFound();
        $this->apiPost("/v2/coupons/{$open}/qr")->assertNotFound();

        $this->actAs($eve);
        $this->assertTrue($listed());
        $this->assertSame('Sam', collect($this->apiGet('/v2/coupons')->json('data.items'))->firstWhere('id', $open)['seller_name']);
        $this->apiGet("/v2/coupons/{$open}")->assertOk();
        $this->apiGet("/v2/coupons/{$draft}")->assertNotFound();

        $this->actAs($this->seller);
        $this->apiGet("/v2/coupons/{$draft}")->assertOk();

        DB::table('marketplace_seller_profiles')->where('id', $this->profileId)->update(['is_suspended' => 1]);
        $this->actAs($eve);
        $this->assertFalse($listed());
        $this->apiPost("/v2/coupons/{$open}/qr")->assertNotFound();
    }

    // ---- Fixtures ---------------------------------------------------------------

    private function member(string $firstName): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'first_name' => $firstName, 'last_name' => 'Surname', 'name' => $firstName . ' Surname',
            'status' => 'active', 'is_approved' => true, 'preferred_language' => 'en',
        ]);
        TenantContext::setById($this->testTenantId);

        return $user;
    }

    private function freeItem(array $with = []): int
    {
        return (int) DB::table('marketplace_listings')->insertGetId($with + [
            'tenant_id' => $this->testTenantId, 'user_id' => $this->seller->id, 'title' => 'Oak chair',
            'description' => 'A chair to give away.', 'price' => 0, 'price_currency' => 'EUR', 'price_type' => 'free',
            'quantity' => 1, 'inventory_count' => null, 'is_oversold_protected' => 1, 'local_pickup' => 1,
            'shipping_available' => 0, 'delivery_method' => 'pickup', 'seller_type' => 'private', 'status' => 'active',
            'moderation_status' => 'approved', 'expires_at' => now()->addMonth(), 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function claim(User $by, int $listingId, ?string $key = null, array $with = []): MarketplaceOrder
    {
        return MarketplaceOrderService::createDirectPurchase((int) $by->id, $listingId, $with + [
            'listing_id' => $listingId, 'quantity' => 1, 'shipping_method' => 'pickup',
            'idempotency_key' => $key ?? 'claim-' . uniqid('', true),
        ]);
    }

    private function assertItem(int $listingId, string $status, ?int $left): void
    {
        $row = DB::table('marketplace_listings')->where('id', $listingId)->first();
        $this->assertSame($status, $row->status);
        $this->assertSame($left, $row->inventory_count === null ? null : (int) $row->inventory_count);
    }

    private function order(int $listingId, array $with = []): int
    {
        return (int) DB::table('marketplace_orders')->insertGetId($with + [
            'tenant_id' => $this->testTenantId, 'order_number' => 'MKT-' . strtoupper(uniqid()),
            'buyer_id' => $this->buyer->id, 'seller_id' => $this->seller->id, 'marketplace_listing_id' => $listingId,
            'quantity' => 1, 'unit_price' => 10, 'total_price' => 10, 'currency' => 'EUR',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function coupon(array $with): int
    {
        return (int) DB::table('merchant_coupons')->insertGetId($with + [
            'tenant_id' => $this->testTenantId, 'seller_id' => $this->profileId, 'code' => strtoupper(uniqid('C')),
            'title' => 'Offer', 'discount_type' => 'percent', 'discount_value' => 10, 'max_uses' => 10,
            'max_uses_per_member' => 1, 'status' => 'active', 'applies_to' => 'all_listings', 'usage_count' => 0,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}
