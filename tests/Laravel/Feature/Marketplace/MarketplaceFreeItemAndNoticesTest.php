<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Marketplace;

use App\Core\TenantContext;
use App\Models\MarketplaceOffer;
use App\Models\MarketplaceOrder;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\MarketplaceCommunityDeliveryService;
use App\Services\MarketplaceConfigurationService;
use App\Services\MarketplaceDisputeService;
use App\Services\MarketplaceOfferService;
use App\Services\MarketplaceOrderService;
use App\Services\MarketplacePaymentService;
use App\Services\MarketplacePickupSlotService;
use App\Services\MerchantCouponService;
use App\Services\TenantFeatureConfig;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * One claim for each item given away, and notices that fit how an item changes
 * hands and open a page that exists.
 */
final class MarketplaceFreeItemAndNoticesTest extends TestCase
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

    // ---- One free item, one claim ------------------------------------------

    public function test_the_first_claim_takes_a_free_item_with_no_stock_number_off_the_lists(): void
    {
        $listingId = $this->freeItem();
        $order = $this->claim($this->buyer, $listingId);

        $this->assertSame('paid', $order->status);
        $this->assertItem($listingId, 'sold', 0);
        foreach ([$this->member('Cal'), $this->buyer] as $next) {
            $this->assertClaimRefused($next, $listingId);
        }
        $this->assertSame(1, DB::table('marketplace_orders')->where('marketplace_listing_id', $listingId)->count());
    }

    public function test_a_second_claim_is_a_plain_refusal_over_the_api(): void
    {
        $listingId = $this->freeItem();
        $this->claim($this->buyer, $listingId);
        Sanctum::actingAs($this->member('Cal'));

        $this->apiPost('/v2/marketplace/orders', [
            'listing_id' => $listingId, 'shipping_method' => 'pickup', 'idempotency_key' => 'second-claim-of-one-item',
        ])->assertStatus(422);
    }

    public function test_the_same_request_sent_again_gives_the_first_claim_back(): void
    {
        $listingId = $this->freeItem();
        $first = $this->claim($this->buyer, $listingId, 'the-same-request-again');
        $again = $this->claim($this->buyer, $listingId, 'the-same-request-again');

        $this->assertSame($first->id, $again->id);
    }

    public function test_an_item_claimed_before_this_rule_cannot_be_claimed_again(): void
    {
        $listingId = $this->freeItem();
        $this->claim($this->buyer, $listingId);
        // How a claimed item was left until now: still on the lists, no number.
        DB::table('marketplace_listings')->where('id', $listingId)->update(['status' => 'active', 'inventory_count' => null]);

        $this->assertClaimRefused($this->member('Cal'), $listingId);
    }

    public function test_a_free_item_is_one_item_whatever_quantity_is_asked_for(): void
    {
        $listingId = $this->freeItem();
        $this->assertClaimRefused($this->buyer, $listingId, ['quantity' => 2]);
        $this->assertItem($listingId, 'active', null);
    }

    public function test_a_giver_of_several_can_give_each_one_and_no_more(): void
    {
        // Even when the listing allows selling more than there are.
        $listingId = $this->freeItem(['inventory_count' => 2, 'is_oversold_protected' => 0]);
        $this->claim($this->buyer, $listingId);
        $this->assertItem($listingId, 'active', 1);
        $this->claim($this->member('Cal'), $listingId);
        $this->assertClaimRefused($this->member('Dee'), $listingId);
    }

    public function test_cancelling_the_claim_puts_the_item_back(): void
    {
        $listingId = $this->freeItem();
        $order = $this->claim($this->buyer, $listingId);
        MarketplaceOrderService::cancel($order, 'No longer needed');

        $this->assertItem($listingId, 'active', 1);
        $this->claim($this->member('Cal'), $listingId);
        $this->assertItem($listingId, 'sold', 0);
    }

    public function test_a_dispute_decided_for_the_buyer_puts_the_item_back_once(): void
    {
        $listingId = $this->freeItem();
        $order = $this->claim($this->buyer, $listingId);
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active', 'is_approved' => true]);
        TenantContext::setById($this->testTenantId);
        DB::table('marketplace_orders')->where('id', $order->id)->update(['status' => 'disputed']);
        $disputeId = (int) DB::table('marketplace_disputes')->insertGetId([
            'tenant_id' => $this->testTenantId, 'order_id' => $order->id, 'opened_by' => $this->buyer->id,
            'reason' => 'not_received', 'description' => 'It was not there.', 'status' => 'open', 'prior_order_status' => 'paid',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        app(MarketplaceDisputeService::class)->resolve($disputeId, (int) $admin->id, [
            'resolution' => 'buyer', 'resolution_notes' => 'The item was never handed over.',
        ]);

        $this->assertItem($listingId, 'active', 1);
    }

    public function test_cancelling_never_brings_back_an_unlimited_listing_its_seller_removed(): void
    {
        $listingId = $this->freeItem(['price_type' => 'fixed', 'price' => 10]);
        $order = $this->claim($this->buyer, $listingId);
        DB::table('marketplace_listings')->where('id', $listingId)->update(['status' => 'removed']);
        MarketplaceOrderService::cancel($order, 'No longer needed');

        $this->assertItem($listingId, 'removed', null);
    }

    public function test_a_priced_listing_with_no_stock_number_is_still_unlimited(): void
    {
        $listingId = $this->freeItem(['price_type' => 'fixed', 'price' => 10]);
        $this->claim($this->buyer, $listingId);
        $this->claim($this->member('Cal'), $listingId);

        $this->assertItem($listingId, 'active', null);
    }

    public function test_an_offer_on_a_free_item_is_refused_with_what_to_do(): void
    {
        Sanctum::actingAs($this->buyer);
        $response = $this->apiPost('/v2/marketplace/listings/' . $this->freeItem() . '/offers', ['amount' => 5, 'currency' => 'EUR'])
            ->assertStatus(422);
        $this->assertStringContainsString(__('marketplace_notices.claim_instead_of_offer'), (string) $response->getContent());
    }

    // ---- What the notices say ----------------------------------------------

    public function test_a_claimed_item_is_never_said_to_be_posted_bought_or_paid_for(): void
    {
        $order = $this->claim($this->buyer, $this->freeItem());
        $this->assertStringContainsString('“Oak chair” is reserved for you. Message Sam to arrange collection.', $this->bells($this->buyer));
        $this->assertStringContainsString('Bea has claimed', $this->bells($this->seller));

        $order = MarketplaceOrderService::markShipped($order->fresh(), []);
        $order = MarketplaceOrderService::confirmDelivery($order->fresh());
        MarketplaceOrderService::complete($order->fresh());

        $told = $this->bells($this->buyer) . $this->bells($this->seller) . $this->letters();
        foreach (['shipped', 'delivered', 'delivery', 'purchase', 'escrow', 'Surname'] as $wrong) {
            $this->assertStringNotContainsStringIgnoringCase($wrong, $told);
        }
        $this->assertCount(6, $this->mail->sent, 'both people hear of the claim and the end, and each hears once in between');
    }

    public function test_a_posted_order_keeps_the_ordinary_words(): void
    {
        $listingId = $this->freeItem(['price_type' => 'fixed', 'price' => 10]);
        $order = $this->claim($this->buyer, $listingId);
        DB::table('marketplace_orders')->where('id', $order->id)->update(['status' => 'paid']);
        MarketplaceOrderService::markShipped($order->fresh(), ['tracking_number' => 'TRACK1', 'shipping_method' => 'Post']);

        $this->assertStringContainsStringIgnoringCase('shipped', $this->bells($this->buyer));
    }

    public function test_a_claim_is_told_in_each_persons_own_language(): void
    {
        DB::table('users')->where('id', $this->buyer->id)->update(['preferred_language' => 'de']);
        $this->claim($this->buyer, $this->freeItem());

        $this->assertStringContainsString('ist für Sie reserviert', $this->bells($this->buyer));
        $this->assertStringContainsString('Bea has claimed', $this->bells($this->seller));
        $this->assertContains('Für Sie reserviert: Oak chair', array_column($this->mail->sent, 'subject'));
    }

    // ---- Where the notices go ----------------------------------------------

    public function test_offer_notices_open_the_offers_page_on_the_right_side(): void
    {
        $listingId = $this->freeItem(['price_type' => 'negotiable', 'price' => 10]);
        $offer = MarketplaceOfferService::create((int) $this->buyer->id, $listingId, ['amount' => 5, 'currency' => 'EUR']);
        $this->assertLastLink($this->seller, '/marketplace/offers?mode=received');
        MarketplaceOfferService::counter($offer->fresh(), (int) $this->seller->id, ['amount' => 8]);
        $this->assertLastLink($this->buyer, '/marketplace/offers?tab=sent');
        MarketplaceOfferService::acceptCounter($offer->fresh(), (int) $this->buyer->id);
        $this->assertLastLink($this->seller, '/marketplace/offers?mode=received');

        $second = $this->freeItem(['price_type' => 'negotiable', 'price' => 10]);
        $offer = MarketplaceOfferService::create((int) $this->buyer->id, $second, ['amount' => 5, 'currency' => 'EUR']);
        MarketplaceOfferService::accept($offer->fresh(), (int) $this->seller->id);
        $this->assertLastLink($this->buyer, '/marketplace/offers?tab=sent');
        $this->assertStringContainsString(__('marketplace_notices.complete_purchase'), end($this->mail->sent)['body']);
    }

    public function test_the_payments_ready_notice_opens_the_payments_page(): void
    {
        (new \ReflectionMethod(MarketplacePaymentService::class, 'notifySellerOnboardingComplete'))
            ->invoke(null, (int) $this->seller->id, $this->testTenantId);

        $this->assertLastLink($this->seller, '/marketplace/seller/onboard');
    }

    public function test_both_people_hear_about_an_offer_to_deliver(): void
    {
        $listingId = $this->freeItem(['price_type' => 'fixed', 'price' => 10, 'delivery_method' => 'community_delivery']);
        $orderId = $this->order($listingId, ['status' => 'paid', 'shipping_method' => 'community_delivery']);
        $helper = $this->member('Hal');
        DB::table('users')->where('id', $helper->id)->update(['preferred_language' => 'fr']);

        $offer = MarketplaceCommunityDeliveryService::offerDelivery($orderId, (int) $helper->id, ['time_credits' => 1.5]);
        $this->assertLastLink($this->buyer, '/marketplace/orders/' . $orderId);
        $this->assertStringContainsString('Hal has offered to deliver', $this->bells($this->buyer));
        $this->assertStringContainsString('1.5', end($this->mail->sent)['body']);

        MarketplaceCommunityDeliveryService::acceptDeliveryOffer($orderId, (int) $helper->id, (int) $this->buyer->id);
        $this->assertLastLink($helper, '/marketplace?view=deliveries');
        $this->assertStringContainsString('Bea a accepté', $this->bells($helper));
        $this->assertStringNotContainsString('Surname', $this->bells($this->buyer) . $this->bells($helper) . $this->letters());
        $this->assertGreaterThan(0, $offer['id'] ?? 0);
    }

    // ---- Orders -------------------------------------------------------------

    public function test_order_lists_carry_the_ratings_and_the_booked_collection_time(): void
    {
        $orderId = $this->order($this->freeItem(), ['status' => 'completed', 'shipping_method' => 'pickup', 'unit_price' => 0, 'total_price' => 0]);
        DB::table('marketplace_seller_ratings')->insert([
            'tenant_id' => $this->testTenantId, 'order_id' => $orderId, 'rater_id' => $this->buyer->id,
            'ratee_id' => $this->seller->id, 'rater_role' => 'buyer', 'rating' => 5, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->book($orderId);

        foreach ([['buyer', 'purchases'], ['seller', 'sales']] as [$who, $list]) {
            Sanctum::actingAs($this->{$who});
            $order = $this->apiGet("/v2/marketplace/orders/{$list}")->assertOk()->json('data.0');
            $this->assertCount(1, $order['ratings'] ?? [], $list);
            $this->assertTrue($order['given_away']);
            $this->assertSame('reserved', $order['pickup']['status']);
            $this->assertArrayNotHasKey('qr_code', $order['pickup']);
        }
    }

    public function test_an_address_is_kept_for_a_posted_order_and_seen_by_its_two_people_only(): void
    {
        $listingId = $this->freeItem(['price_type' => 'fixed', 'price' => 10, 'delivery_method' => 'shipping', 'shipping_available' => 1]);
        $optionId = (int) DB::table('marketplace_shipping_options')->insertGetId([
            'tenant_id' => $this->testTenantId, 'seller_id' => $this->profileId, 'courier_name' => 'Post', 'price' => 2,
            'currency' => 'EUR', 'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $request = ['listing_id' => $listingId, 'shipping_option_id' => $optionId, 'idempotency_key' => 'a-posted-order-with-address'];
        Sanctum::actingAs($this->buyer);
        $this->apiPost('/v2/marketplace/orders', $request + ['delivery_address' => ['city' => 'Lyon']])->assertStatus(422);
        $this->apiPost('/v2/marketplace/orders', $request + ['delivery_address' => ['line1' => '1 Rue', 'phone' => '1']])->assertStatus(422);
        $id = $this->apiPost('/v2/marketplace/orders', $request + [
            'delivery_address' => ['name' => 'Bea', 'line1' => '1 Rue Test', 'line2' => '', 'city' => 'Lyon', 'country' => 'France'],
        ])->assertSuccessful()->json('data.id');

        $address = ['name' => 'Bea', 'line1' => '1 Rue Test', 'city' => 'Lyon', 'country' => 'France'];
        foreach ([$this->buyer, $this->seller] as $person) {
            Sanctum::actingAs($person);
            $this->assertEquals($address, $this->apiGet("/v2/marketplace/orders/{$id}")->assertOk()->json('data.delivery_address'));
        }
        Sanctum::actingAs($this->member('Cal'));
        $this->assertContains($this->apiGet("/v2/marketplace/orders/{$id}")->status(), [403, 404]);
    }

    public function test_no_address_is_kept_for_an_order_collected_in_person(): void
    {
        $order = $this->claim($this->buyer, $this->freeItem(), null, ['delivery_address' => ['line1' => '1 Private Road']]);
        $this->assertNull($order->fresh()->delivery_address);
    }

    // ---- Collection times ----------------------------------------------------

    public function test_a_seller_sees_who_booked_first_names_only_and_no_code(): void
    {
        $orderId = $this->order($this->freeItem(), ['status' => 'paid', 'shipping_method' => 'pickup']);
        $this->book($orderId);

        Sanctum::actingAs($this->seller);
        $rows = $this->apiGet('/v2/marketplace/seller/pickup-bookings')->assertOk()->json('data');
        $this->assertCount(1, $rows);
        $this->assertSame('Bea', $rows[0]['buyer']['name']);
        $this->assertSame($orderId, $rows[0]['order_id']);
        $this->assertNotEmpty($rows[0]['slot']['slot_start']);
        $this->assertStringNotContainsString('Surname', json_encode($rows, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString('qr_code', json_encode($rows, JSON_THROW_ON_ERROR));
        $this->assertStringNotContainsString('SECRETCODE', json_encode($rows, JSON_THROW_ON_ERROR));

        foreach ([$this->buyer, $this->member('Cal')] as $other) {
            Sanctum::actingAs($other);
            $this->assertSame([], $this->apiGet('/v2/marketplace/seller/pickup-bookings')->assertOk()->json('data'));
        }
    }

    public function test_repeat_weekly_makes_the_following_weeks_at_the_same_clock_time(): void
    {
        DB::table('tenants')->where('id', $this->testTenantId)->update(['configuration' => json_encode(['timezone' => 'Europe/Paris'])]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        $timezone = \App\Support\CommunityDeadline::timezone();
        // Twelve weeks from here cross the end of summer time in most of Europe.
        $start = Carbon::create((int) now()->addYear()->format('Y'), 9, 15, 10, 0, 0, $timezone)->utc();
        $slot = MarketplacePickupSlotService::create($this->profileId, [
            'slot_start' => $start->toDateTimeString(), 'slot_end' => $start->copy()->addHour()->toDateTimeString(),
            'capacity' => 2, 'is_recurring' => true, 'recurring_pattern' => ['weekly'],
        ]);

        $starts = DB::table('marketplace_pickup_slots')->where('seller_id', $this->profileId)->orderBy('slot_start')->pluck('slot_start');
        $this->assertCount(12, $starts);
        foreach ($starts as $week => $value) {
            $local = Carbon::parse($value, 'UTC')->setTimezone($timezone);
            $this->assertSame('10:00', $local->format('H:i'), "week {$week}");
            $this->assertSame($start->copy()->setTimezone($timezone)->addWeeks($week)->toDateString(), $local->toDateString());
        }

        // Saving it again must not make them a second time.
        MarketplacePickupSlotService::update($slot, ['capacity' => 3, 'is_recurring' => true]);
        $this->assertSame(12, DB::table('marketplace_pickup_slots')->where('seller_id', $this->profileId)->count());
    }

    // ---- Coupons --------------------------------------------------------------

    public function test_a_buy_one_get_one_coupon_can_be_saved_with_no_amount(): void
    {
        $coupon = $this->coupon(['discount_type' => 'percent', 'discount_value' => 10]);
        Sanctum::actingAs($this->seller);
        $this->apiPut("/v2/marketplace/seller/coupons/{$coupon}", [
            'title' => 'Two for one', 'discount_type' => 'bogo', 'discount_value' => null, 'max_uses_per_member' => null,
        ])->assertSuccessful();

        $row = DB::table('merchant_coupons')->where('id', $coupon)->first();
        $this->assertSame('bogo', $row->discount_type);
        $this->assertSame(0.0, (float) $row->discount_value);
        $this->assertSame(1, (int) $row->max_uses_per_member);
    }

    public function test_every_kind_of_coupon_can_be_used_in_a_shop(): void
    {
        foreach ([
            ['min_order_cents' => 5000],
            ['applies_to' => 'listing_ids', 'applies_to_ids' => json_encode([$this->freeItem()])],
            ['discount_type' => 'bogo', 'discount_value' => 0],
        ] as $conditions) {
            $coupon = $this->coupon($conditions);
            $made = MerchantCouponService::generateQrToken($coupon, (int) $this->buyer->id);
            Sanctum::actingAs($this->seller);
            $till = $this->apiPost('/v2/coupons/redeem-qr', ['token' => $made['token']])
                ->assertSuccessful()->json('data');

            // The seller must see what to check before giving the discount.
            foreach ($conditions as $field => $value) {
                $expected = $field === 'applies_to_ids' ? json_decode((string) $value, true) : $value;
                $this->assertEquals($expected, $till['coupon'][$field]);
            }
            $this->assertSame(1, DB::table('merchant_coupon_redemptions')->where('coupon_id', $coupon)->count());
        }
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

    private function assertClaimRefused(User $by, int $listingId, array $with = []): void
    {
        try {
            $this->claim($by, $listingId, null, $with);
            $this->fail('This claim must be refused.');
        } catch (\InvalidArgumentException $exception) {
            $this->assertSame(__('api.marketplace_listing_unavailable_for_purchase'), $exception->getMessage());
        }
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

    private function book(int $orderId): void
    {
        $slot = MarketplacePickupSlotService::create($this->profileId, [
            'slot_start' => now()->addDay()->toDateTimeString(), 'slot_end' => now()->addDay()->addHour()->toDateTimeString(), 'capacity' => 2,
        ]);
        DB::table('marketplace_pickup_reservations')->insert([
            'tenant_id' => $this->testTenantId, 'slot_id' => $slot->id, 'order_id' => $orderId,
            'listing_id' => DB::table('marketplace_orders')->where('id', $orderId)->value('marketplace_listing_id'),
            'buyer_user_id' => $this->buyer->id, 'qr_code' => 'SECRETCODE' . $orderId, 'status' => 'reserved',
            'reserved_at' => now(), 'created_at' => now(), 'updated_at' => now(),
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

    private function bells(User $of): string
    {
        return DB::table('notifications')->where('user_id', $of->id)->orderBy('id')->pluck('message')->implode("\n");
    }

    private function letters(): string
    {
        return implode("\n", array_map(
            static fn (array $mail): string => $mail['subject'] . "\n" . strip_tags((string) preg_replace('#<style.*?</style>#s', '', $mail['body'])),
            $this->mail->sent,
        ));
    }

    private function assertLastLink(User $of, string $link): void
    {
        $this->assertSame($link, DB::table('notifications')->where('user_id', $of->id)->orderByDesc('id')->value('link'));
    }
}
