<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-655 (E-145 journeys-03) — WalletService::transfer cast the amount with
 * (float) and no format check, so "1abc" moved 1.00 credit, "1,5" moved 1.00
 * instead of 1.50 and "1e-1" moved 0.10. A garbled amount is now refused with
 * the invalid-amount error and no credit moves. Plain numbers and plain
 * decimal strings still work, and the existing positive / two-decimal-place
 * errors are unchanged.
 */
final class WalletTransferAmountFormatTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        $this->app['auth']->forgetGuards();
        Cache::flush();
        TenantContext::setById($this->testTenantId);
    }

    /**
     * @return array<string, array{0: mixed}>
     */
    public static function garbledAmounts(): array
    {
        return [
            'trailing letters' => ['1abc'],
            'comma decimal' => ['1,5'],
            'exponent string' => ['1e-1'],
            'array' => [[1]],
            'boolean' => [true],
            'leading plus' => ['+1'],
            'hex' => ['0x1A'],
        ];
    }

    /** @dataProvider garbledAmounts */
    public function test_a_garbled_amount_is_refused_and_moves_nothing(mixed $amount): void
    {
        [$sender, $recipient] = $this->pair();

        $response = $this->apiPost('/v2/wallet/transfer', [
            'recipient' => $recipient->id,
            'amount' => $amount,
            'description' => 'F655 garbled amount',
        ]);

        $response->assertStatus(400);
        $this->assertSame(__('api.amount_invalid'), $response->json('errors.0.message'));
        $this->assertEqualsWithDelta(5.0, $this->balance($sender), 0.001);
        $this->assertEqualsWithDelta(0.0, $this->balance($recipient), 0.001);
    }

    /**
     * @return array<string, array{0: mixed, 1: float}>
     */
    public static function plainAmounts(): array
    {
        return [
            'integer' => [2, 2.0],
            'float' => [1.5, 1.5],
            'decimal string' => ['1.50', 1.5],
            'whole string' => ['3', 3.0],
        ];
    }

    /** @dataProvider plainAmounts */
    public function test_a_plain_amount_still_transfers(mixed $amount, float $moved): void
    {
        [$sender, $recipient] = $this->pair();

        $this->apiPost('/v2/wallet/transfer', [
            'recipient' => $recipient->id,
            'amount' => $amount,
            'description' => 'F655 plain amount',
        ])->assertStatus(201);

        $this->assertEqualsWithDelta(5.0 - $moved, $this->balance($sender), 0.001);
        $this->assertEqualsWithDelta($moved, $this->balance($recipient), 0.001);
    }

    public function test_existing_positive_and_precision_errors_are_unchanged(): void
    {
        [$sender, $recipient] = $this->pair();

        $this->apiPost('/v2/wallet/transfer', ['recipient' => $recipient->id, 'amount' => '-1', 'description' => 'neg'])
            ->assertStatus(400)->assertJsonPath('errors.0.message', __('api.wallet_transfer_amount_positive'));
        $this->apiPost('/v2/wallet/transfer', ['recipient' => $recipient->id, 'amount' => '0.001', 'description' => 'sub'])
            ->assertStatus(400)->assertJsonPath('errors.0.message', __('api.wallet_transfer_amount_precision'));

        $this->assertEqualsWithDelta(5.0, $this->balance($sender), 0.001);
    }

    /** @return array{0: User, 1: User} */
    private function pair(): array
    {
        $attributes = ['status' => 'active', 'is_approved' => true, 'onboarding_completed' => true, 'role' => 'member'];
        $sender = User::factory()->forTenant($this->testTenantId)->create($attributes + ['balance' => 5.0]);
        $recipient = User::factory()->forTenant($this->testTenantId)->create($attributes + ['balance' => 0.0]);
        Sanctum::actingAs($sender, ['*']);

        return [$sender, $recipient];
    }

    private function balance(User $user): float
    {
        return (float) DB::table('users')->where('id', $user->id)->value('balance');
    }
}
