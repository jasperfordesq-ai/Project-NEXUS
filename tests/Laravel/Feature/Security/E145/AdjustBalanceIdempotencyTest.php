<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-654 (E-145 money-04) — an admin or broker balance adjustment had no guard
 * against being applied twice. Two tabs, a double tap or a resent request
 * changed the member's balance twice. It now follows the same contract as
 * AdminWalletGrantController::store and WalletService::transfer: an explicit
 * Idempotency-Key gets a durable receipt, and without one an identical request
 * within 120 seconds replays the original instead of applying again.
 */
final class AdjustBalanceIdempotencyTest extends TestCase
{
    use DatabaseTransactions;

    private const URL = '/v2/admin/timebanking/adjust-balance';

    public function test_a_repeated_request_with_the_same_idempotency_key_applies_once(): void
    {
        [$admin, $member] = $this->actors();
        $headers = ['Idempotency-Key' => 'adjust-' . uniqid('', true)];
        $body = ['user_id' => $member->id, 'amount' => 10, 'reason' => 'Correction for a missed exchange'];

        $first = $this->apiPost(self::URL, $body, $headers)->assertOk();
        $second = $this->apiPost(self::URL, $body, $headers)->assertOk();

        $this->assertEqualsWithDelta(10.0, $this->balance($member), 0.001, 'The balance must change once.');
        $this->assertSame(1, $this->auditRows($member));
        $this->assertSame(1, $this->ledgerRows($member));
        $this->assertTrue((bool) $second->json('data.replayed'));
        $this->assertNull($first->json('data.replayed'));
    }

    public function test_the_receipt_outlives_the_cache(): void
    {
        [$admin, $member] = $this->actors();
        $headers = ['Idempotency-Key' => 'adjust-' . uniqid('', true)];
        $body = ['user_id' => $member->id, 'amount' => 10, 'reason' => 'Correction for a missed exchange'];

        $this->apiPost(self::URL, $body, $headers)->assertOk();
        Cache::flush();
        $this->apiPost(self::URL, $body, $headers)->assertOk();

        $this->assertEqualsWithDelta(10.0, $this->balance($member), 0.001);
        $this->assertSame(1, $this->auditRows($member));
    }

    public function test_an_identical_request_without_a_key_inside_the_window_applies_once(): void
    {
        [$admin, $member] = $this->actors();
        $body = ['user_id' => $member->id, 'amount' => 10, 'reason' => 'Correction for a missed exchange'];

        $this->apiPost(self::URL, $body)->assertOk();
        $this->apiPost(self::URL, $body)->assertOk();

        $this->assertEqualsWithDelta(10.0, $this->balance($member), 0.001);
        $this->assertSame(1, $this->auditRows($member));
    }

    public function test_genuinely_different_adjustments_still_both_apply(): void
    {
        [$admin, $member] = $this->actors();
        $headers = ['Idempotency-Key' => 'adjust-' . uniqid('', true)];

        // Same key, different amount: a different adjustment, never swallowed.
        $this->apiPost(self::URL, ['user_id' => $member->id, 'amount' => 10, 'reason' => 'First correction'], $headers)->assertOk();
        $this->apiPost(self::URL, ['user_id' => $member->id, 'amount' => 5, 'reason' => 'First correction'], $headers)->assertOk();
        // No key, different reason.
        $this->apiPost(self::URL, ['user_id' => $member->id, 'amount' => 10, 'reason' => 'Second correction'])->assertOk();

        $this->assertEqualsWithDelta(25.0, $this->balance($member), 0.001);
        $this->assertSame(3, $this->auditRows($member));
    }

    /** @return array{0: User, 1: User} */
    private function actors(): array
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $member = User::factory()->forTenant($this->testTenantId)->create(['balance' => 0, 'status' => 'active']);
        Sanctum::actingAs($admin);

        return [$admin, $member];
    }

    private function balance(User $member): float
    {
        return (float) DB::table('users')->where('id', $member->id)->value('balance');
    }

    private function auditRows(User $member): int
    {
        return DB::table('org_audit_log')
            ->where('tenant_id', $this->testTenantId)
            ->where('action', 'member_balance_adjusted')
            ->where('target_user_id', $member->id)
            ->count();
    }

    private function ledgerRows(User $member): int
    {
        return DB::table('transactions')
            ->where('tenant_id', $this->testTenantId)
            ->where('receiver_id', $member->id)
            ->where('transaction_type', 'admin_grant')
            ->count();
    }
}
