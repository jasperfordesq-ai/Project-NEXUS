<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-520 (E-145 r3b-routes-04) — taking the announcer role from someone who does
 * not hold it here says so and writes no "revoked" log line.
 */
final class F520RevokeAnnouncerNothingRemovedTest extends TestCase
{
    use DatabaseTransactions;

    private const OTHER_TENANT = 999;

    private int $roleId;
    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('roles')->insertOrIgnore(['name' => 'municipality_announcer', 'display_name' => 'Municipality announcer']);
        $this->roleId = (int) DB::table('roles')->where('name', 'municipality_announcer')->value('id');
        $this->admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($this->admin, ['*']);
    }

    public function test_another_communitys_announcer_is_not_found_and_nothing_is_logged(): void
    {
        $announcer = $this->announcer(self::OTHER_TENANT);

        $this->apiDelete("/v2/admin/feed/revoke-announcer/{$announcer->id}")->assertNotFound();

        $this->assertSame(1, $this->rolesHeldBy($announcer));
        $this->assertSame(0, $this->logLines());
    }

    public function test_a_real_removal_still_succeeds_and_is_logged_once(): void
    {
        $announcer = $this->announcer($this->testTenantId);

        $this->apiDelete("/v2/admin/feed/revoke-announcer/{$announcer->id}")->assertOk();
        $this->apiDelete("/v2/admin/feed/revoke-announcer/{$announcer->id}")->assertNotFound();

        $this->assertSame(0, $this->rolesHeldBy($announcer));
        $this->assertSame(1, $this->logLines());
    }

    private function announcer(int $tenantId): User
    {
        $user = User::factory()->forTenant($tenantId)->create(['status' => 'active']);
        DB::table('user_roles')->insert(['user_id' => $user->id, 'role_id' => $this->roleId, 'tenant_id' => $tenantId]);

        return $user;
    }

    private function rolesHeldBy(User $user): int
    {
        return DB::table('user_roles')->where('user_id', $user->id)->where('role_id', $this->roleId)->count();
    }

    private function logLines(): int
    {
        return DB::table('activity_log')->where('user_id', $this->admin->id)->where('action', 'revoke_municipality_announcer')->count();
    }
}
