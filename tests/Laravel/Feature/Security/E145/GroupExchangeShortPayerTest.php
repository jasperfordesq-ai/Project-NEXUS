<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\SafeguardingInteractionPolicy;
use App\Support\SafeguardingInteractionDecision;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Mockery;
use Tests\Laravel\TestCase;

/**
 * E-145 money-03 — completing a group exchange when a paying participant no
 * longer has enough credits answered with a 500 server error, so the organiser
 * saw only "could not complete" and every attempt was logged as a crash. The
 * settlement rollback itself was correct. It now answers 409 with a message
 * that names (first name only) the participant who is short, and still moves
 * nothing.
 */
final class GroupExchangeShortPayerTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->allowSafeguarding();
    }

    protected function tearDown(): void
    {
        Mockery::close();
        parent::tearDown();
    }

    public function test_completing_with_a_short_payer_names_them_and_moves_nothing(): void
    {
        $organiser = $this->makeUser(0.0, 'Orla', 'Organiserson');
        $payer = $this->makeUser(1.0, 'Shortina', 'Surnamelyn');
        $exchangeId = $this->makeConfirmedExchange($organiser, $payer, 4.0);

        Sanctum::actingAs($organiser, ['*']);
        $response = $this->apiPost('/v2/group-exchanges/' . $exchangeId . '/complete', []);

        $response->assertStatus(409);
        $response->assertJsonPath('errors.0.code', 'GROUP_EXCHANGE_PARTY_INSUFFICIENT_BALANCE');
        $message = (string) $response->json('errors.0.message');
        $this->assertSame(__('api.group_exchange_party_insufficient_balance', ['name' => 'Shortina']), $message);
        $this->assertStringNotContainsString('Surnamelyn', (string) $response->getContent());

        $this->assertEqualsWithDelta(0.0, $this->balanceOf($organiser), 0.001, 'No credit may land.');
        $this->assertEqualsWithDelta(1.0, $this->balanceOf($payer), 0.001, 'No debit may happen.');
        $this->assertSame(
            'pending_confirmation',
            (string) DB::table('group_exchanges')->where('id', $exchangeId)->value('status'),
            'The exchange stays completable once the payer has enough credits.',
        );
    }

    public function test_control_the_same_exchange_completes_when_the_payer_can_pay(): void
    {
        $organiser = $this->makeUser(0.0, 'Orla', 'Organiserson');
        $payer = $this->makeUser(10.0, 'Fullina', 'Payerson');
        $exchangeId = $this->makeConfirmedExchange($organiser, $payer, 4.0);

        Sanctum::actingAs($organiser, ['*']);
        $this->apiPost('/v2/group-exchanges/' . $exchangeId . '/complete', [])->assertOk();

        $this->assertEqualsWithDelta(4.0, $this->balanceOf($organiser), 0.001);
        $this->assertEqualsWithDelta(6.0, $this->balanceOf($payer), 0.001);
    }

    /** The organiser provides; the payer receives. Both have confirmed. */
    private function makeConfirmedExchange(User $organiser, User $payer, float $hours): int
    {
        $exchangeId = (int) DB::table('group_exchanges')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'title' => 'E145 money-03 group exchange',
            'description' => 'fixture',
            'organizer_id' => $organiser->id,
            'listing_id' => null,
            'status' => 'pending_confirmation',
            'split_type' => 'equal',
            'total_hours' => $hours,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        foreach ([[$organiser->id, 'provider'], [$payer->id, 'receiver']] as [$userId, $role]) {
            DB::table('group_exchange_participants')->insert([
                'group_exchange_id' => $exchangeId,
                'user_id' => $userId,
                'role' => $role,
                'hours' => $hours,
                'weight' => 1.00,
                'confirmed' => 1,
                'confirmed_at' => now(),
                'created_at' => now(),
            ]);
        }

        return $exchangeId;
    }

    private function makeUser(float $balance, string $first, string $last): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
            'balance' => $balance,
            'first_name' => $first,
            'last_name' => $last,
            'preferred_language' => 'en',
        ]);
    }

    private function balanceOf(User $user): float
    {
        return (float) DB::table('users')->where('id', $user->id)->value('balance');
    }

    private function allowSafeguarding(): void
    {
        $decision = new SafeguardingInteractionDecision(
            status: SafeguardingInteractionDecision::ALLOW,
            code: 'ALLOWED',
            recipientTenantId: $this->testTenantId,
            purposeCode: 'safeguarded_member_contact',
            scopeType: 'tenant',
            scopeIdentifier: '',
            policyVersion: 'e145-money-03',
        );
        $policy = Mockery::mock(SafeguardingInteractionPolicy::class);
        $policy->shouldReceive('evaluateLocalContact')->andReturn($decision);
        $policy->shouldReceive('evaluateCrossTenantContact')->andReturn($decision);
        $policy->shouldReceive('evaluateExternalContact')->andReturn($decision);
        $policy->shouldReceive('assertLocalContactAllowed')->andReturnNull();
        $this->app->instance(SafeguardingInteractionPolicy::class, $policy);
    }
}
