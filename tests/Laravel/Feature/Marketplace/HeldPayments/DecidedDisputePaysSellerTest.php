<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Marketplace\HeldPayments;

use App\Services\MarketplaceDisputeService;
use App\Services\MarketplaceEscrowService;
use App\Services\MarketplaceRatingService;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

/** O-353 part 1 — a decision that leaves money with the seller pays the seller. */
final class DecidedDisputePaysSellerTest extends HeldPaymentTestCase
{
    /** @return array<string,array{string}> */
    public static function unconfirmedStates(): array
    {
        return ['never sent' => ['paid'], 'sent' => ['shipped']];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('unconfirmedStates')]
    public function test_a_decision_for_the_seller_pays_once(string $status): void
    {
        $held = $this->heldOrder($status);

        $this->decide($held['order'], 'seller');
        MarketplaceEscrowService::processAutoReleases();

        $this->assertCount(1, $this->stripe->transfers);
        $this->assertSame(950, (int) $this->stripe->transfers[0]['amount']);
        $this->assertDatabaseHas('marketplace_escrow', [
            'id' => $held['escrow'], 'status' => 'released', 'release_trigger' => 'dispute_resolved',
        ]);
        $this->assertSame('completed', $this->orderStatus($held['order']));
    }

    public function test_a_stripe_failure_keeps_the_decision_and_the_hourly_job_pays_once(): void
    {
        $held = $this->heldOrder('shipped');
        $this->stripe->refuse = true;

        $this->decide($held['order'], 'seller');

        $this->assertDatabaseHas('marketplace_disputes', ['order_id' => $held['order'], 'status' => 'resolved_seller']);
        $this->assertSame('held', $this->escrowStatus($held['escrow']));

        $this->stripe->refuse = false;
        MarketplaceEscrowService::processAutoReleases();
        MarketplaceEscrowService::processAutoReleases();

        $this->assertCount(1, $this->stripe->transfers);
        $this->assertSame('released', $this->escrowStatus($held['escrow']));
    }

    public function test_a_part_refund_pays_the_seller_only_what_is_left(): void
    {
        $held = $this->heldOrder('shipped');

        $this->decide($held['order'], 'buyer', 4.0);

        $this->assertCount(1, $this->stripe->transfers);
        $left = (float) DB::table('marketplace_payments')->where('id', $held['payment'])->value('seller_payout');
        $this->assertLessThan(9.5, $left);
        $this->assertSame((int) round($left * 100), (int) $this->stripe->transfers[0]['amount']);
    }

    public function test_a_full_refund_pays_the_seller_nothing(): void
    {
        $held = $this->heldOrder('shipped');

        $this->decide($held['order'], 'buyer');
        MarketplaceEscrowService::processAutoReleases();

        $this->assertCount(0, $this->stripe->transfers);
        $this->assertSame('refunded', $this->escrowStatus($held['escrow']));
    }

    public function test_closing_without_a_decision_pays_nobody(): void
    {
        $held = $this->heldOrder('shipped');

        $this->decide($held['order'], 'closed');
        MarketplaceEscrowService::processAutoReleases();

        $this->assertCount(0, $this->stripe->transfers);
        $this->assertSame('held', $this->escrowStatus($held['escrow']));
        $this->assertSame('shipped', $this->orderStatus($held['order']));
    }

    public function test_an_open_card_company_dispute_blocks_the_payout(): void
    {
        $held = $this->heldOrder('shipped', [], ['stripe_dispute_id' => 'dp_1', 'stripe_dispute_status' => 'needs_response']);
        DB::table('marketplace_escrow')->where('id', $held['escrow'])->update(['status' => 'disputed']);

        $this->decide($held['order'], 'seller');
        MarketplaceEscrowService::processAutoReleases();

        $this->assertCount(0, $this->stripe->transfers);
        $this->assertSame('disputed', $this->escrowStatus($held['escrow']));
    }

    public function test_the_dispute_trigger_needs_a_decided_dispute(): void
    {
        $held = $this->heldOrder('shipped');

        $this->expectException(\InvalidArgumentException::class);
        MarketplaceEscrowService::releaseFunds(MarketplaceEscrowService::getByOrderId($held['order']), 'dispute_resolved');
    }

    public function test_the_api_says_when_a_problem_can_no_longer_be_reported(): void
    {
        $held = $this->heldOrder('shipped');
        $path = "/api/v2/marketplace/orders/{$held['order']}";
        $headers = ['X-Tenant-ID' => (string) $this->testTenantId];
        Sanctum::actingAs($this->buyer, ['*']);
        $this->getJson($path, $headers)->assertOk()
            ->assertJsonPath('data.can_report_problem', true)->assertJsonPath('data.viewer_role', 'buyer');

        $this->stripe->refuse = true; // The order stays "shipped" after the decision.
        $this->decide($held['order'], 'seller');
        $this->assertSame('shipped', $this->orderStatus($held['order']));

        Sanctum::actingAs($this->buyer, ['*']);
        $this->getJson('/api/v2/marketplace/orders/purchases', $headers)->assertOk()
            ->assertJsonPath('data.0.can_report_problem', false);
        $this->postJson("{$path}/dispute", ['reason' => 'damaged', 'description' => 'It is broken.'], $headers)
            ->assertStatus(422)->assertSee(__('api.marketplace_dispute_already_resolved'));

        DB::table('marketplace_disputes')->where('order_id', $held['order'])->update(['status' => 'closed']);
        $this->getJson($path, $headers)->assertJsonPath('data.can_report_problem', true);

        Sanctum::actingAs($this->seller, ['*']);
        $this->getJson($path, $headers)->assertOk()->assertJsonPath('data.viewer_role', 'seller');
    }

    private function decide(int $orderId, string $resolution, ?float $refund = null): void
    {
        $dispute = MarketplaceRatingService::openDispute($orderId, (int) $this->buyer->id, [
            'reason' => 'not_received', 'description' => 'It has not arrived.',
        ], $this->testTenantId);
        app(MarketplaceDisputeService::class)->resolve((int) $dispute->id, (int) $this->admin()->id, [
            'resolution' => $resolution, 'resolution_notes' => 'Decided on the evidence.', 'refund_amount' => $refund,
        ]);
    }
}
