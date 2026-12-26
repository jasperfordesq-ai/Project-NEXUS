<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Wallet;

use App\Models\User;
use App\Services\WalletService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * The phone app forgets a send only when the server says, with a clear code,
 * that nothing moved. A database fault must therefore never look like a refusal.
 */
final class WalletTransferRefusalCodesTest extends TestCase
{
    use DatabaseTransactions;

    private function sender(): User
    {
        $sender = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => 1, 'balance' => 10]);
        Sanctum::actingAs($sender);

        return $sender;
    }

    public function test_a_database_fault_is_not_answered_as_a_refusal(): void
    {
        $this->sender();
        $this->partialMock(WalletService::class)
            ->shouldReceive('transfer')->andThrow(new \PDOException('SQLSTATE[HY000] secret_table is gone'));

        $response = $this->apiPost('/v2/wallet/transfer', ['recipient' => 5, 'amount' => 1]);

        $response->assertStatus(500);
        $response->assertJsonPath('errors.0.code', 'SERVER_ERROR');
        $this->assertStringNotContainsString('secret_table', (string) $response->getContent());
    }

    public function test_an_inactive_recipient_has_its_own_code(): void
    {
        $this->sender();
        $gone = User::factory()->forTenant($this->testTenantId)->create(['status' => 'suspended', 'is_approved' => 1]);

        $response = $this->apiPost('/v2/wallet/transfer', ['recipient' => $gone->id, 'amount' => 1]);

        $response->assertStatus(422);
        $response->assertJsonPath('errors.0.code', 'RECIPIENT_INACTIVE');
    }

    public function test_the_limit_is_named_in_full(): void
    {
        $this->sender();
        $other = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => 1]);
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->testTenantId, 'setting_key' => 'wallet.max_transfer'],
            ['setting_value' => '2.5']
        );
        app(\App\Services\TenantSettingsService::class)->clearCacheForTenant($this->testTenantId);

        $response = $this->apiPost('/v2/wallet/transfer', ['recipient' => $other->id, 'amount' => 3]);

        $response->assertStatus(400);
        $this->assertStringContainsString('2.5', (string) $response->json('errors.0.message'));
    }
}
