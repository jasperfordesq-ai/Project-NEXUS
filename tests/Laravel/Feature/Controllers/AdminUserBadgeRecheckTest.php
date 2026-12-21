<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * E-145 data-02: POST /v2/admin/users/{id}/badges/recheck must report success
 * when the recheck works and return the member's badge list in the shape the
 * admin user-edit page shows (UserEdit.tsx replaces its list with it).
 *
 * Root cause: after running the badge checks the endpoint selected
 * ub.badge_name / ub.badge_description / ub.badge_icon, which user_badges
 * does not have. The query always failed, so the admin always saw
 * "recheck failed" after the badges had already been awarded.
 */
class AdminUserBadgeRecheckTest extends TestCase
{
    use DatabaseTransactions;

    public function test_recheck_succeeds_and_returns_the_badge_list_shown_on_the_edit_page(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $member = User::factory()->forTenant($this->testTenantId)->create();

        DB::table('badges')->insert([
            'tenant_id' => $this->testTenantId,
            'badge_key' => 'e145_recheck_probe',
            'name' => 'Recheck probe badge',
            'description' => 'Awarded for the recheck regression test',
            'icon' => 'fa-star',
        ]);
        DB::table('user_badges')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $member->id,
            'badge_key' => 'e145_recheck_probe',
            'name' => 'Stored name',
            'icon' => 'fa-circle',
            'awarded_at' => now(),
        ]);

        Sanctum::actingAs($admin);
        $response = $this->apiPost("/v2/admin/users/{$member->id}/badges/recheck");

        $response->assertStatus(200);
        $response->assertJsonPath('data.rechecked', true);
        $response->assertJsonPath('data.user_id', $member->id);

        $badges = collect($response->json('data.badges'));
        $probe = $badges->firstWhere('slug', 'e145_recheck_probe');
        $this->assertNotNull($probe, 'The member\'s badge must be in the refreshed list.');
        $this->assertSame([
            'id', 'name', 'slug', 'description', 'icon', 'awarded_at',
        ], array_keys($probe));
        // Same resolution as GET /v2/admin/users/{id}: the badge definition wins.
        $this->assertSame('Recheck probe badge', $probe['name']);
        $this->assertSame('Awarded for the recheck regression test', $probe['description']);
        $this->assertSame('fa-star', $probe['icon']);
    }

    public function test_recheck_lists_only_badges_from_the_admins_community(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $member = User::factory()->forTenant($this->testTenantId)->create();
        $otherTenantId = (int) DB::table('tenants')->where('id', '!=', $this->testTenantId)->value('id');
        $this->assertGreaterThan(0, $otherTenantId);

        DB::table('user_badges')->insert([
            'tenant_id' => $otherTenantId,
            'user_id' => $member->id,
            'badge_key' => 'e145_other_community_badge',
            'name' => 'Elsewhere',
            'awarded_at' => now(),
        ]);

        Sanctum::actingAs($admin);
        $response = $this->apiPost("/v2/admin/users/{$member->id}/badges/recheck");

        $response->assertStatus(200);
        $this->assertNull(collect($response->json('data.badges'))->firstWhere('slug', 'e145_other_community_badge'));
    }
}
