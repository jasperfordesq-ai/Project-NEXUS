<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\AI\Tools\SearchListingsTool;
use App\Services\ListingFeaturedService;
use App\Services\ListingRankingService;
use App\Services\ListingService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-02: "Featured" ended on its end date in one community only, and
 * three places that put featured listings first did not look at the end date.
 */
class R3Jobs02FeaturedEndDateTest extends TestCase
{
    use DatabaseTransactions;

    public function test_the_hourly_clean_up_works_in_every_active_community(): void
    {
        $ended = [
            $this->listing($this->community(1), now()->subHour()),
            $this->listing($this->community(1), now()->subHour()),
        ];
        $running = $this->listing($this->community(1), now()->addDay());
        $noEnd = $this->listing($this->community(1), null);
        $switchedOff = $this->listing($this->community(0), now()->subHour());

        TenantContext::reset(); // the scheduler has no community
        app(ListingFeaturedService::class)->processExpiredFeatured();

        foreach ($ended as $id) {
            $this->assertSame(0, (int) DB::table('listings')->where('id', $id)->value('is_featured'));
        }
        foreach ([$running, $noEnd, $switchedOff] as $id) {
            $this->assertSame(1, (int) DB::table('listings')->where('id', $id)->value('is_featured'));
        }
    }

    public function test_an_ended_feature_no_longer_puts_a_listing_first(): void
    {
        $tenantId = $this->community(1);
        TenantContext::setById($tenantId);
        $ended = $this->listing($tenantId, now()->subMinute());
        $running = $this->listing($tenantId, now()->addDay());
        $plain = $this->listing($tenantId, null, 0);

        $order = array_map('intval', array_column(app(ListingService::class)->getAll(['featured_first' => true])['items'], 'id'));
        $this->assertSame([$running, $plain, $ended], $order, 'listing service');

        $tool = app(SearchListingsTool::class)->execute(['query' => 'r3-jobs-02'], 0);
        $ids = array_map('intval', array_column($tool['results'], 'id'));
        $this->assertSame($running, $ids[0] ?? null, 'assistant search');

        $ranked = array_column(app(ListingRankingService::class)->rankListings(array_map(
            static fn (int $id): array => (array) DB::table('listings')->where('id', $id)->first(),
            [$ended, $running, $plain],
        )), '_match_rank', 'id');
        $this->assertGreaterThan($ranked[$ended], $ranked[$running]);
        $this->assertEqualsWithDelta($ranked[$plain], $ranked[$ended], $ranked[$plain] * 0.05, 'ranking');
    }

    private function community(int $active): int
    {
        return (int) DB::table('tenants')->insertGetId([
            'name' => 'r3-jobs-02', 'slug' => 'r3j02-' . bin2hex(random_bytes(4)), 'parent_id' => $this->testTenantId,
            'is_active' => $active, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function listing(int $tenantId, ?\DateTimeInterface $until, int $featured = 1): int
    {
        static $age = 0;

        return (int) DB::table('listings')->insertGetId([
            'tenant_id' => $tenantId, 'user_id' => User::factory()->create(['tenant_id' => $tenantId, 'status' => 'active'])->id,
            'title' => 'r3-jobs-02', 'description' => 'r3-jobs-02', 'type' => 'offer', 'status' => 'active',
            'is_featured' => $featured, 'featured_until' => $until,
            // The ended one is made first and is the newest, so date order alone would put it first.
            'created_at' => now()->subSeconds(++$age), 'updated_at' => now(),
        ]);
    }
}
