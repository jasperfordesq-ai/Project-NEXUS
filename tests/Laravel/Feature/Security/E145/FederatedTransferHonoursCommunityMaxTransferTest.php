<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\FederationFeatureService;
use App\Services\TenantSettingsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\Concerns\FederationIntegrationHarness;
use Tests\Laravel\Feature\Security\E065\Concerns\SeedsInternalFederation;
use Tests\Laravel\TestCase;

/**
 * E-145 round 2, r2-federation-01 — a transfer to a member of a partner
 * community ignored the sending community's own 'Maximum transfer' limit
 * (System Config, stored as `wallet.max_transfer`). An ordinary wallet transfer
 * honours it through WalletService::maxTransferAmount(); the federated path
 * applied only its fixed 1–100 hour range, so with a limit of 5 a member could
 * still send 50 hours to a partner community (probe T1: 201, 80 -> 30).
 *
 * The federated transfer now refuses an amount above the sending community's
 * limit with the same code, status and wording an over-limit wallet transfer
 * gives, and moves nothing. The fixed 1–100 range still applies on top.
 */
final class FederatedTransferHonoursCommunityMaxTransferTest extends TestCase
{
    use DatabaseTransactions;
    use FederationIntegrationHarness;
    use SeedsInternalFederation;

    private int $partner;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        $this->partner = $this->seedPartnerTenant('E145 Cap Partner');
        $this->seedPartnership($this->partner);
        $this->app->make(FederationFeatureService::class)->clearCache();
        TenantContext::setById($this->testTenantId);
    }

    public function test_a_federated_transfer_above_the_community_limit_is_refused_like_a_wallet_transfer(): void
    {
        $sender = $this->seedFederatedUser($this->testTenantId, ['balance' => 80]);
        $local = $this->seedFederatedUser($this->testTenantId, ['balance' => 0]);
        $receiver = $this->seedFederatedUser($this->partner, ['balance' => 0]);
        app(TenantSettingsService::class)->set($this->testTenantId, 'wallet.max_transfer', '5', 'integer');

        Sanctum::actingAs($sender, ['*']);

        // The reference answer: an ordinary transfer over the limit.
        $wallet = $this->apiPost('/v2/wallet/transfer', [
            'recipient' => $local->id,
            'amount' => 50,
            'description' => 'E145 cap reference',
        ]);
        $wallet->assertStatus(400);

        $federated = $this->apiPost('/v2/federation/transactions', [
            'receiver_id' => $receiver->id,
            'receiver_tenant_id' => $this->partner,
            'amount' => 50,
            'description' => 'E145 cap probe',
        ]);

        $federated->assertStatus(400);
        self::assertSame($wallet->json('errors.0.code'), $federated->json('errors.0.code'), (string) $federated->getContent());
        self::assertSame($wallet->json('errors.0.message'), $federated->json('errors.0.message'));
        self::assertSame(__('api.wallet_transfer_amount_max', ['max' => 5]), $federated->json('errors.0.message'));

        self::assertSame(80.0, $this->balanceOf($sender), 'the sender must not be debited');
        self::assertSame(0.0, $this->balanceOf($receiver), 'the receiver must not be credited');
        self::assertSame(0, (int) DB::table('transactions')
            ->where('sender_id', $sender->id)->where('is_federated', 1)->count());
    }

    public function test_a_federated_transfer_at_the_community_limit_still_goes_through(): void
    {
        $sender = $this->seedFederatedUser($this->testTenantId, ['balance' => 80]);
        $receiver = $this->seedFederatedUser($this->partner, ['balance' => 0]);
        app(TenantSettingsService::class)->set($this->testTenantId, 'wallet.max_transfer', '5', 'integer');

        Sanctum::actingAs($sender, ['*']);
        $res = $this->apiPost('/v2/federation/transactions', [
            'receiver_id' => $receiver->id,
            'receiver_tenant_id' => $this->partner,
            'amount' => 5,
            'description' => 'E145 cap at limit',
        ]);

        $res->assertStatus(201);
        self::assertSame(75.0, $this->balanceOf($sender));
        self::assertSame(5.0, $this->balanceOf($receiver));
    }

    public function test_the_fixed_federated_range_still_applies_when_the_community_limit_is_higher(): void
    {
        $sender = $this->seedFederatedUser($this->testTenantId, ['balance' => 500]);
        $receiver = $this->seedFederatedUser($this->partner, ['balance' => 0]);
        app(TenantSettingsService::class)->set($this->testTenantId, 'wallet.max_transfer', '500', 'integer');

        Sanctum::actingAs($sender, ['*']);
        $res = $this->apiPost('/v2/federation/transactions', [
            'receiver_id' => $receiver->id,
            'receiver_tenant_id' => $this->partner,
            'amount' => 101,
            'description' => 'E145 above the fixed range',
        ]);

        $res->assertStatus(400);
        self::assertSame('INVALID_AMOUNT', $res->json('errors.0.code'));
        self::assertSame(500.0, $this->balanceOf($sender));
    }

    private function balanceOf(User $user): float
    {
        return (float) DB::table('users')->where('id', $user->id)->value('balance');
    }
}
