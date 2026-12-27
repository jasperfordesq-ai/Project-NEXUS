<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * The clubs directory belongs to Caring Community (owner, 27 Dec 2026): with that
 * switch off, no club is served to anybody.
 */
class ClubsApiControllerTest extends TestCase
{
    use DatabaseTransactions;

    private function setCaringCommunity(?bool $enabled): void
    {
        $raw = DB::table('tenants')->where('id', $this->testTenantId)->value('features');
        $features = json_decode($raw ?: '{}', true, 512, JSON_THROW_ON_ERROR);
        unset($features['caring_community']);
        if ($enabled !== null) {
            $features['caring_community'] = $enabled;
        }
        DB::table('tenants')->where('id', $this->testTenantId)
            ->update(['features' => json_encode((object) $features, JSON_THROW_ON_ERROR)]);
        TenantContext::setById($this->testTenantId);
    }

    private function createClub(): string
    {
        $name = 'Switch Test Club ' . uniqid();
        DB::table('vol_organizations')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => User::factory()->forTenant($this->testTenantId)->create()->id,
            'name' => $name,
            'slug' => 'switch-test-club-' . uniqid(),
            'description' => 'A club used to test the Caring Community switch.',
            'status' => 'active',
            'org_type' => 'club',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $name;
    }

    public function test_clubs_are_refused_when_caring_community_is_off(): void
    {
        $name = $this->createClub();
        $this->setCaringCommunity(false);

        $response = $this->apiGet('/v2/clubs');

        $response->assertStatus(403);
        $response->assertJsonPath('errors.0.code', 'FEATURE_DISABLED');
        $this->assertStringNotContainsString($name, $response->getContent());
    }

    public function test_clubs_are_refused_when_the_community_never_chose(): void
    {
        $this->createClub();
        $this->setCaringCommunity(null);

        $this->apiGet('/v2/clubs')->assertStatus(403);
    }

    public function test_clubs_are_listed_when_caring_community_is_on(): void
    {
        $name = $this->createClub();
        $this->setCaringCommunity(true);

        $response = $this->apiGet('/v2/clubs?search=' . urlencode($name));

        $response->assertOk();
        $response->assertJsonPath('data.0.name', $name);
    }
}
