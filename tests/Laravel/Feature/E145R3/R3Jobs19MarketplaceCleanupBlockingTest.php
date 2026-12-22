<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\MarketplaceOffer;
use App\Models\User;
use App\Services\MarketplaceEscrowService;
use App\Services\MarketplaceOfferService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-19 — held payments that cannot be paid yet, and one faulty
 * offer, must not hold up everyone behind them.
 *
 * The sellers here have no payout account, so a payment that is reached is
 * marked `failed` before any Stripe call: that is the proof it was reached.
 */
final class R3Jobs19MarketplaceCleanupBlockingTest extends TestCase
{
    use DatabaseTransactions;

    private int $buyerId;
    private int $sellerId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->buyerId = (int) User::factory()->forTenant($this->testTenantId)->create()->id;
        $this->sellerId = (int) User::factory()->forTenant($this->testTenantId)->create()->id;
    }

    public function test_a_payable_order_is_reached_behind_a_hundred_unconfirmed_ones(): void
    {
        for ($i = 0; $i < 100; $i++) {
            $this->heldPayment('paid', null);
        }
        $payable = $this->heldPayment('delivered', now()->subDay()->toDateTimeString());

        MarketplaceEscrowService::processAutoReleases();

        $this->assertSame('failed', $this->payoutStatus($payable));
    }

    public function test_a_payable_order_is_reached_behind_a_hundred_payouts_that_keep_failing(): void
    {
        for ($i = 0; $i < 100; $i++) {
            $this->heldPayment('delivered', now()->subDay()->toDateTimeString());
        }
        $payable = $this->heldPayment('delivered', now()->subDay()->toDateTimeString());

        MarketplaceEscrowService::processAutoReleases();

        $this->assertSame('failed', $this->payoutStatus($payable));
    }

    public function test_orders_that_are_not_payable_are_left_alone(): void
    {
        $notDue = $this->heldPayment('delivered', now()->addDay()->toDateTimeString());
        $unconfirmed = $this->heldPayment('shipped', null);
        $disputed = $this->heldPayment('delivered', now()->subDay()->toDateTimeString());
        $orderId = (int) DB::table('marketplace_payments')->where('id', $disputed)->value('order_id');
        DB::table('marketplace_disputes')->insert([
            'tenant_id' => $this->testTenantId, 'order_id' => $orderId, 'opened_by' => $this->buyerId,
            'reason' => 'not_received', 'description' => 'Nothing arrived', 'status' => 'under_review',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        MarketplaceEscrowService::processAutoReleases();

        foreach ([$notDue, $unconfirmed, $disputed] as $paymentId) {
            $this->assertSame('pending', $this->payoutStatus($paymentId));
        }
    }

    public function test_one_faulty_offer_does_not_stop_the_others(): void
    {
        TenantContext::setById($this->testTenantId);
        $faulty = $this->acceptedOffer();
        $next = $this->acceptedOffer();
        MarketplaceOffer::saving(static function (MarketplaceOffer $offer) use ($faulty): void {
            if ((int) $offer->id === $faulty) {
                throw new \RuntimeException('Faulty offer record');
            }
        });

        MarketplaceOfferService::expireStaleOffers();

        $this->assertSame('accepted', DB::table('marketplace_offers')->where('id', $faulty)->value('status'));
        $this->assertSame('expired', DB::table('marketplace_offers')->where('id', $next)->value('status'));
    }

    private function heldPayment(string $orderStatus, ?string $autoCompleteAt): int
    {
        $orderId = (int) DB::table('marketplace_orders')->insertGetId([
            'tenant_id' => $this->testTenantId, 'order_number' => substr(md5(uniqid('', true)), 0, 20),
            'buyer_id' => $this->buyerId, 'seller_id' => $this->sellerId, 'unit_price' => 1, 'total_price' => 1,
            'status' => $orderStatus, 'auto_complete_at' => $autoCompleteAt, 'created_at' => now(),
        ]);
        $paymentId = (int) DB::table('marketplace_payments')->insertGetId([
            'tenant_id' => $this->testTenantId, 'order_id' => $orderId, 'amount' => 1, 'status' => 'succeeded',
            'payout_status' => 'pending', 'stripe_charge_id' => 'ch_test',
            'funds_flow' => 'separate_charge_transfer', 'created_at' => now(),
        ]);
        DB::table('marketplace_escrow')->insert([
            'tenant_id' => $this->testTenantId, 'order_id' => $orderId, 'payment_id' => $paymentId, 'amount' => 1,
            'status' => 'held', 'held_at' => now()->subDays(20), 'release_after' => now()->subDays(5),
            'created_at' => now(),
        ]);

        return $paymentId;
    }

    private function payoutStatus(int $paymentId): string
    {
        return (string) DB::table('marketplace_payments')->where('id', $paymentId)->value('payout_status');
    }

    private function acceptedOffer(): int
    {
        $listingId = (int) DB::table('marketplace_listings')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->sellerId, 'title' => 'Chair',
            'description' => 'Oak chair', 'price' => 10, 'price_currency' => 'EUR', 'price_type' => 'fixed',
            'inventory_count' => 1, 'quantity' => 1, 'status' => 'reserved', 'moderation_status' => 'approved',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        return (int) DB::table('marketplace_offers')->insertGetId([
            'tenant_id' => $this->testTenantId, 'marketplace_listing_id' => $listingId,
            'buyer_id' => $this->buyerId, 'seller_id' => $this->sellerId, 'amount' => 9, 'currency' => 'EUR',
            'status' => 'accepted', 'accepted_at' => now()->subDays(3), 'expires_at' => now()->subMinute(),
            'created_at' => now()->subDays(3), 'updated_at' => now()->subDays(3),
        ]);
    }
}
