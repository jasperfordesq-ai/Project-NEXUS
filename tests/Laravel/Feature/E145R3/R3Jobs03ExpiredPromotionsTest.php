<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\MarketplacePromotionService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-03 — the hourly clean-up ends expired promotions in every
 * community, not only the one the scheduler happens to resolve to.
 */
final class R3Jobs03ExpiredPromotionsTest extends TestCase
{
    use DatabaseTransactions;

    public function test_expired_promotions_end_in_every_community(): void
    {
        $listings = [];
        foreach ([$this->testTenantId, 999] as $tenantId) {
            $listings[] = $this->promotedListing($tenantId, now()->subHour()->toDateTimeString());
        }
        $running = $this->promotedListing(999, now()->addDay()->toDateTimeString());
        TenantContext::reset();

        $this->assertGreaterThanOrEqual(2, MarketplacePromotionService::deactivateExpired());

        foreach ($listings as $listingId) {
            $this->assertSame(0, $this->active($listingId));
            $this->assertNull($this->promotedUntil($listingId));
        }
        $this->assertSame(1, $this->active($running));
        $this->assertNotNull($this->promotedUntil($running));
    }

    public function test_a_leftover_promotion_date_is_cleared_when_nothing_expires_now(): void
    {
        $listingId = $this->promotedListing(999, now()->subHour()->toDateTimeString());
        DB::table('marketplace_promotions')->update(['is_active' => 0]);
        TenantContext::reset();

        $this->assertSame(0, MarketplacePromotionService::deactivateExpired());

        $this->assertNull($this->promotedUntil($listingId));
    }

    private function promotedListing(int $tenantId, string $expiresAt): int
    {
        DB::table('tenants')->insertOrIgnore([
            'id' => $tenantId, 'name' => 'Other', 'slug' => "test-{$tenantId}", 'is_active' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $userId = (int) User::factory()->forTenant($tenantId)->create()->id;
        $listingId = (int) DB::table('marketplace_listings')->insertGetId([
            'tenant_id' => $tenantId, 'user_id' => $userId, 'title' => 'Chair', 'description' => 'Oak chair',
            'price' => 10, 'price_currency' => 'EUR', 'price_type' => 'fixed', 'quantity' => 1,
            'status' => 'active', 'moderation_status' => 'approved', 'promoted_until' => $expiresAt,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('marketplace_promotions')->insert([
            'tenant_id' => $tenantId, 'marketplace_listing_id' => $listingId, 'user_id' => $userId,
            'promotion_type' => 'bump', 'started_at' => now()->subDays(2), 'expires_at' => $expiresAt,
            'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);

        return $listingId;
    }

    private function active(int $listingId): int
    {
        return (int) DB::table('marketplace_promotions')->where('marketplace_listing_id', $listingId)->value('is_active');
    }

    private function promotedUntil(int $listingId): ?string
    {
        return DB::table('marketplace_listings')->where('id', $listingId)->value('promoted_until');
    }
}
