<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Commands;

use App\Models\User;
use App\Services\RedisCache;
use Illuminate\Support\Arr;
use Laravel\Sanctum\Sanctum;

/**
 * The demonstration community is busy every day, with people who do not exist.
 * Counted in, it would make the platform look bigger than it is.
 */
class DemoCommunityTotalsTest extends DemoCommunityTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        Sanctum::actingAs(User::factory()->create([
            'tenant_id' => 1, 'role' => 'admin', 'is_super_admin' => 1, 'is_god' => 1, 'status' => 'active',
        ]), ['*']);
    }

    protected function tearDown(): void
    {
        $this->forgetPublicFigures();

        parent::tearDown();
    }

    public function test_the_platforms_own_figures_leave_it_out(): void
    {
        $before = $this->platformFigures();
        $this->assertGreaterThan(0, $before['front page']['communities']);

        $this->fill();

        foreach ($this->platformFigures() as $screen => $figures) {
            $this->assertSame($before[$screen], $figures, $screen);
        }
    }

    public function test_it_keeps_its_own_figures_and_its_place_in_the_list_of_communities(): void
    {
        $this->fill();

        $own = $this->publicFigures($this->demoId());
        $this->assertSame('tenant', $own['scope']);
        foreach (['members', 'hours_exchanged', 'listings', 'skills'] as $figure) {
            $this->assertGreaterThan(5, $own[$figure], $figure);
        }
        $this->assertContains($this->slug, array_column($this->read('/api/v2/admin/super/tenants'), 'slug'));
    }

    // --------------------------------------------------------------- helpers

    /** @return array<string, array<string, mixed>> screen => what it shows */
    private function platformFigures(): array
    {
        return [
            'front page' => $this->publicFigures(1),
            'super admin panel' => $this->read('/api/v2/admin/super/dashboard'),
            'Platform team panel' => Arr::except($this->read('/api/v2/platform-team/community-health'), ['generated_at']),
        ];
    }

    /** @return array<string, mixed> */
    private function publicFigures(int $tenantId): array
    {
        $this->forgetPublicFigures();

        return $this->read('/api/v2/platform/stats', $tenantId);
    }

    /** @return array<mixed> */
    private function read(string $address, int $tenantId = 1): array
    {
        return $this->getJson($address, ['X-Tenant-ID' => (string) $tenantId])->assertOk()->json('data');
    }

    /** Kept for some minutes in the store the development site uses too, so no test may leave its own there. */
    private function forgetPublicFigures(): void
    {
        app(RedisCache::class)->delete('platform_stats_public');
        app(RedisCache::class)->delete('platform_stats_public:tenant:' . $this->demoId());
    }
}
