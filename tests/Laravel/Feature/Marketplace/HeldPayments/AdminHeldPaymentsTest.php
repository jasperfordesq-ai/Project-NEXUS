<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Marketplace\HeldPayments;

use App\Models\User;
use App\Services\MarketplaceRatingService;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

/** O-353 part 4 — administrators see held payments and can pay a seller with a reason. */
final class AdminHeldPaymentsTest extends HeldPaymentTestCase
{
    public function test_the_list_says_why_each_payment_is_held(): void
    {
        $notSent = $this->heldOrder('paid');
        $waiting = $this->heldOrder('shipped');
        $window = $this->heldOrder('delivered', ['auto_complete_at' => now()->addDays(5)]);
        $failed = $this->heldOrder('shipped', [], ['payout_status' => 'failed']);
        $bank = $this->heldOrder('shipped', [], ['stripe_dispute_status' => 'needs_response']);
        $disputed = $this->heldOrder('shipped');
        $this->dispute($disputed['order']);
        $paid = $this->heldOrder('shipped');
        DB::table('marketplace_escrow')->where('id', $paid['escrow'])->update(['status' => 'released']);
        DB::table('marketplace_escrow')->where('id', $notSent['escrow'])->update(['held_at' => now()->subDays(61)]);

        $this->signIn($this->admin());
        $items = collect($this->apiGet('/v2/admin/marketplace/held-payments?per_page=100')->assertOk()->json('data'))->keyBy('id');

        $this->assertSame('not_sent', $items[$notSent['escrow']]['why']);
        $this->assertTrue($items[$notSent['escrow']]['held_too_long']);
        $this->assertSame('awaiting_buyer', $items[$waiting['escrow']]['why']);
        $this->assertFalse($items[$waiting['escrow']]['held_too_long']);
        $this->assertTrue($items[$waiting['escrow']]['can_release']);
        $this->assertSame('delivery_window', $items[$window['escrow']]['why']);
        $this->assertFalse($items[$window['escrow']]['can_release']);
        $this->assertSame('payout_failed', $items[$failed['escrow']]['why']);
        $this->assertSame('card_dispute', $items[$bank['escrow']]['why']);
        $this->assertFalse($items[$bank['escrow']]['can_release']);
        $this->assertSame('dispute', $items[$disputed['escrow']]['why']);
        $this->assertFalse($items[$disputed['escrow']]['can_release']);
        $this->assertFalse($items->has($paid['escrow']));
        $this->assertSame($notSent['escrow'], $items->first()['id'], 'longest held first');
    }

    public function test_paying_the_seller_needs_a_reason_pays_once_and_is_recorded(): void
    {
        $held = $this->heldOrder('shipped');
        $admin = $this->admin();
        $this->signIn($admin);

        $this->release($held)->assertStatus(422);
        $this->assertCount(0, $this->stripe->transfers);

        $this->release($held, 'Both told me by phone it arrived.')->assertOk();
        $this->release($held, 'Pressed again by mistake.');

        $this->assertCount(1, $this->stripe->transfers);
        $this->assertDatabaseHas('marketplace_escrow', [
            'id' => $held['escrow'], 'status' => 'released', 'release_trigger' => 'admin_override',
        ]);
        $log = DB::table('org_audit_log')->where('action', 'admin_marketplace_held_payment_release')
            ->where('user_id', $admin->id)->orderBy('id')->first();
        $this->assertNotNull($log);
        $this->assertStringContainsString('by phone', (string) $log->details);
    }

    public function test_a_payout_whose_answer_was_lost_can_be_tried_again_and_pays_once(): void
    {
        $held = $this->heldOrder('paid');
        $this->signIn($this->admin());
        $this->stripe->loseAnswer = true;
        $this->release($held, 'Both told me it was handed over.');
        $this->assertSame('held', $this->escrowStatus($held['escrow']));
        $this->assertStringContainsString('unconfirmed', (string) DB::table('org_audit_log')
            ->where('action', 'admin_marketplace_held_payment_release')->orderByDesc('id')->value('details'));

        $canRelease = fn (): bool => (bool) collect($this->apiGet('/v2/admin/marketplace/held-payments?per_page=100')
            ->assertOk()->json('data'))->firstWhere('id', $held['escrow'])['can_release'];
        $this->assertFalse($canRelease(), 'it may still be on its way');
        $this->travel(11)->minutes();
        $this->assertTrue($canRelease());

        $this->stripe->loseAnswer = false;
        $this->release($held, 'Trying again after the lost answer.')->assertOk();
        $this->assertCount(1, $this->stripe->transfers);
        $this->assertSame('released', $this->escrowStatus($held['escrow']));
    }

    public function test_refused_for_a_party_a_running_window_and_an_open_dispute(): void
    {
        $own = $this->heldOrder('shipped');
        $adminSeller = $this->admin();
        DB::table('marketplace_orders')->where('id', $own['order'])->update(['seller_id' => $adminSeller->id]);
        $this->signIn($adminSeller);
        $this->release($own, 'It is mine, pay me.')->assertStatus(422);
        $listed = collect($this->apiGet('/v2/admin/marketplace/held-payments')->json('data'))->firstWhere('id', $own['escrow']);
        $this->assertFalse($listed['can_release']);

        $this->signIn($this->admin());
        $window = $this->heldOrder('delivered', ['auto_complete_at' => now()->addDays(5)]);
        $this->release($window, 'The seller is in a hurry.')->assertStatus(422);
        $disputed = $this->heldOrder('shipped');
        $this->dispute($disputed['order']);
        $this->release($disputed, 'I do not believe the buyer.')->assertStatus(422);

        $this->assertCount(0, $this->stripe->transfers);
    }

    public function test_a_member_and_another_community_are_kept_out(): void
    {
        $held = $this->heldOrder('shipped');
        $this->signIn($this->buyer);
        $this->apiGet('/v2/admin/marketplace/held-payments')->assertForbidden();
        $this->release($held, 'A member tries this.')->assertForbidden();

        $other = $this->heldOrder('shipped');
        DB::table('marketplace_escrow')->where('id', $other['escrow'])->update(['tenant_id' => 999]);
        $this->signIn($this->admin());
        $this->release($other, 'Another community.')->assertNotFound();
        $this->assertNull(collect($this->apiGet('/v2/admin/marketplace/held-payments')->json('data'))->firstWhere('id', $other['escrow']));
        $this->assertCount(0, $this->stripe->transfers);
    }

    public function test_a_stripe_refusal_is_told_to_the_administrator(): void
    {
        $held = $this->heldOrder('shipped');
        $this->stripe->refuse = true;
        $this->signIn($this->admin());

        $this->release($held, 'Both agree it arrived.')->assertStatus(409);
        $this->assertSame('held', $this->escrowStatus($held['escrow']));
    }

    private function signIn(User $user): void
    {
        Sanctum::actingAs($user, ['*']);
    }

    /** @param array{escrow:int} $held */
    private function release(array $held, string $reason = ''): \Illuminate\Testing\TestResponse
    {
        return $this->apiPost("/v2/admin/marketplace/held-payments/{$held['escrow']}/release", ['reason' => $reason]);
    }

    private function dispute(int $orderId): void
    {
        MarketplaceRatingService::openDispute($orderId, (int) $this->buyer->id, [
            'reason' => 'damaged', 'description' => 'It is broken.',
        ], $this->testTenantId);
    }
}
