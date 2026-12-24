<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Tests for DonationPaymentController.
 *
 * Note: /v2/donations/payment-intent and /v2/donations/{id}/receipt
 * are not inside auth:sanctum middleware group, but the controller
 * calls requireAuth() internally — so they return 401 without a token.
 * adminRefund requires admin role.
 */
class DonationPaymentControllerTest extends TestCase
{
    use DatabaseTransactions;

    // -------- Smoke (kept) --------

    public function test_create_payment_intent_is_public(): void
    {
        $response = $this->apiPost('/v2/donations/payment-intent', []);
        $this->assertLessThan(500, $response->status());
    }

    public function test_get_donation_receipt_is_public(): void
    {
        $response = $this->apiGet('/v2/donations/99999999/receipt');
        $this->assertLessThan(500, $response->status());
    }

    public function test_admin_refund_requires_auth(): void
    {
        $this->apiPost('/v2/admin/donations/1/refund', [])->assertStatus(401);
    }

    public function test_admin_refund_rejects_non_admin(): void
    {
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create());
        $this->apiPost('/v2/admin/donations/1/refund', [])->assertStatus(403);
    }

    // -------- Deep tests --------

    public function test_create_payment_intent_rejects_missing_amount(): void
    {
        Sanctum::actingAs(User::factory()->forTenant(2)->create(['status' => 'active', 'is_approved' => true]));
        $response = $this->apiPost('/v2/donations/payment-intent', ['currency' => 'EUR']);
        $this->assertEquals(422, $response->status());
    }

    public function test_create_payment_intent_rejects_negative_amount(): void
    {
        Sanctum::actingAs(User::factory()->forTenant(2)->create(['status' => 'active', 'is_approved' => true]));
        $response = $this->apiPost('/v2/donations/payment-intent', [
            'amount' => -10,
            'currency' => 'EUR',
        ]);
        $this->assertEquals(422, $response->status());
    }

    public function test_create_payment_intent_rejects_below_minimum_amount(): void
    {
        // min:0.50 per validator rules
        Sanctum::actingAs(User::factory()->forTenant(2)->create(['status' => 'active', 'is_approved' => true]));
        $response = $this->apiPost('/v2/donations/payment-intent', [
            'amount' => 0.1,
            'currency' => 'EUR',
        ]);
        $this->assertEquals(422, $response->status());
    }

    public function test_a_donation_larger_than_its_record_can_hold_is_refused_before_stripe_is_called(): void
    {
        $donor = User::factory()->forTenant(2)->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($donor);
        foreach (['/v2/donations/payment-intent', '/v2/donations/checkout'] as $path) {
            foreach ([100000000, '100000000000000000', '1e300'] as $amount) {
                $this->apiPost($path, ['amount' => $amount, 'currency' => 'EUR'])->assertStatus(422);
            }
        }
        $this->assertDatabaseMissing('vol_donations', ['user_id' => $donor->id]);
    }

    public function test_create_payment_intent_rejects_missing_currency(): void
    {
        Sanctum::actingAs(User::factory()->forTenant(2)->create(['status' => 'active', 'is_approved' => true]));
        $response = $this->apiPost('/v2/donations/payment-intent', ['amount' => 5]);
        $this->assertEquals(422, $response->status());
    }

    public function test_create_payment_intent_rejects_bad_currency_length(): void
    {
        Sanctum::actingAs(User::factory()->forTenant(2)->create(['status' => 'active', 'is_approved' => true]));
        $response = $this->apiPost('/v2/donations/payment-intent', [
            'amount' => 5,
            'currency' => 'EU',
        ]);
        $this->assertEquals(422, $response->status());
    }

    public function test_get_receipt_returns_404_for_missing_donation(): void
    {
        Sanctum::actingAs(User::factory()->forTenant(2)->create(['status' => 'active', 'is_approved' => true]));
        $response = $this->apiGet('/v2/donations/99999999/receipt');
        $this->assertEquals(404, $response->status());
    }

    public function test_admin_refund_allowed_for_admin_role(): void
    {
        $admin = User::factory()->forTenant(2)->create([
            'role' => 'admin',
            'status' => 'active',
            'is_approved' => true,
        ]);
        Sanctum::actingAs($admin, ['*']);

        // Non-existent donation → service will throw RuntimeException → 500 REFUND_ERROR
        // The point is we pass the requireAdmin() gate (not 403/401)
        $response = $this->apiPost('/v2/admin/donations/99999999/refund', []);
        $this->assertNotContains($response->status(), [401, 403]);
    }

    public function test_create_payment_intent_resolves_cross_tenant_actor(): void
    {
        // Regression: the actor self-lookup must resolve by GLOBAL user id, not
        // tenant-scoped. A platform super-admin / cross-tenant actor (home tenant
        // != request tenant) previously 500'd with 'User not found' on a valid
        // donation because StripeDonationService scoped the self-lookup by
        // tenant_id (Sentry PHP 131343236 / React 131343241). We assert the actor
        // now gets PAST the lookup; a later Stripe-config error in the test env is
        // expected and fine — what must never recur is the 'User not found' throw.
        $foreignTenantId = (int) \Illuminate\Support\Facades\DB::table('tenants')->insertGetId([
            'name' => 'Donation Foreign Tenant',
            'slug' => 'donation-foreign-' . strtolower(\Illuminate\Support\Str::random(8)),
            'is_active' => true,
            'depth' => 0,
            'allows_subtenants' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $actor = User::factory()->forTenant($foreignTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);

        \App\Core\TenantContext::setById($this->testTenantId);
        $currency = (string) \App\Core\TenantContext::runForTenant(
            $this->testTenantId,
            fn () => \App\Core\TenantContext::getCurrency()
        );
        if (strlen(trim($currency)) !== 3) {
            $currency = 'EUR';
        }

        try {
            \App\Services\StripeDonationService::createPaymentIntent($actor->id, $this->testTenantId, [
                'amount' => 5,
                'currency' => strtoupper(trim($currency)),
            ]);
            // Reached Stripe (or succeeded) — the actor lookup passed either way.
            $this->addToAssertionCount(1);
        } catch (\Throwable $e) {
            $this->assertStringNotContainsString(
                'User not found',
                $e->getMessage(),
                'Cross-tenant actor must pass the de-scoped actor self-lookup (a later Stripe-config error is expected in tests).'
            );
        }
    }

    public function test_member_support_invalid_interval_uses_translated_api_error(): void
    {
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        Sanctum::actingAs($user, ['*']);

        $features = json_decode((string) \Illuminate\Support\Facades\DB::table('tenants')
            ->where('id', $this->testTenantId)
            ->value('features'), true) ?: [];
        $features['member_premium'] = true;
        \Illuminate\Support\Facades\DB::table('tenants')
            ->where('id', $this->testTenantId)
            ->update(['features' => json_encode($features)]);

        $response = $this->apiPost('/v2/member-premium/checkout', [
            'tier_id' => 1,
            'interval' => 'weekly',
        ]);

        $response->assertStatus(422);
        $response->assertJsonFragment([
            'message' => __('api.member_premium_invalid_interval'),
        ]);
    }
}
