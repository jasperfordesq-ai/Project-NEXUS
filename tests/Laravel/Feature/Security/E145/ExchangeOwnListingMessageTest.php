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
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * E-145 journeys-04 — requesting an exchange on your own listing was refused
 * (correctly) with the generic "We couldn't send your exchange request. Please
 * try again." The member would try again and fail again. It now answers with
 * the specific, already-translated "You cannot request an exchange on your own
 * listing." and its own code. Nothing is created either way.
 */
final class ExchangeOwnListingMessageTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        $this->setExchangeFeature(true);
    }

    public function test_requesting_an_exchange_on_your_own_listing_says_why(): void
    {
        $owner = $this->member();
        $listingId = $this->listing($owner);
        Sanctum::actingAs($owner, ['*']);

        $response = $this->apiPost('/v2/exchanges', ['listing_id' => $listingId]);

        $response->assertStatus(400);
        $response->assertJsonPath('errors.0.code', 'EXCHANGE_OWN_LISTING');
        $message = (string) $response->json('errors.0.message');
        $this->assertSame(__('govuk_alpha.listings.own_listing'), $message);
        $this->assertNotSame('govuk_alpha.listings.own_listing', $message, 'The translation key must resolve.');
        $this->assertNotSame(__('api.exchange_create_failed'), $message);
        $this->assertSame(0, DB::table('exchange_requests')->where('listing_id', $listingId)->count());
    }

    public function test_control_requesting_someone_elses_listing_still_works(): void
    {
        $owner = $this->member();
        $requester = $this->member();
        $listingId = $this->listing($owner);
        Sanctum::actingAs($requester, ['*']);

        $this->apiPost('/v2/exchanges', ['listing_id' => $listingId])->assertStatus(201);
        $this->assertSame(1, DB::table('exchange_requests')->where('listing_id', $listingId)->count());
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
            'onboarding_completed' => true,
        ]);
    }

    private function listing(User $owner): int
    {
        return (int) DB::table('listings')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $owner->id,
            'title' => 'E145 journeys-04 listing ' . uniqid(),
            'description' => 'fixture',
            'type' => 'offer',
            'status' => 'active',
            'created_at' => now(),
        ]);
    }

    private function setExchangeFeature(bool $on): void
    {
        $raw = DB::table('tenants')->where('id', $this->testTenantId)->value('features');
        $features = is_string($raw) ? (json_decode($raw, true) ?: []) : [];
        $features['exchange_workflow'] = $on;
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode($features)]);
        TenantContext::setById($this->testTenantId);
    }
}
