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
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-10 / F-691: the hourly AI helpers ran where the feature or the
 * whole community was off, drafted the same message every hour, and used the
 * member's surname.
 */
class R3Jobs10AgentDraftsTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        putenv('OPENAI_API_KEY=');
        DB::table('agent_definitions')->update(['is_enabled' => 0]);
    }

    public function test_helpers_run_only_where_the_feature_and_the_community_are_on(): void
    {
        $on = $this->community(1, true);
        $featureOff = $this->community(1, false);
        $switchedOff = $this->community(0, true);

        $this->artisan('agents:run')->assertExitCode(0);

        $this->assertSame(1, $this->drafts($on, 'send_nudge'));
        $this->assertSame(0, $this->drafts($featureOff, 'send_nudge'));
        $this->assertSame(0, $this->drafts($switchedOff, 'send_nudge'));
    }

    public function test_the_same_message_is_not_drafted_every_hour(): void
    {
        $tenantId = $this->community(1, true);
        $admin = User::factory()->create(['tenant_id' => $tenantId, 'status' => 'active', 'role' => 'admin', 'last_login' => now()]);
        DB::table('vol_logs')->insert([
            'tenant_id' => $tenantId, 'user_id' => $admin->id, 'date_logged' => now()->toDateString(),
            'hours' => 2, 'status' => 'approved', 'created_at' => now(),
        ]);
        $this->agent($tenantId, 'activity_summariser');

        for ($hour = 0; $hour < 3; $hour++) {
            $this->artisan('agents:run')->assertExitCode(0);
        }
        $this->assertSame(1, $this->drafts($tenantId, 'send_nudge'));
        $this->assertSame(1, $this->drafts($tenantId, 'send_activity_summary'));

        // Staff refused it and the quiet period is over: a new draft is right.
        DB::table('agent_proposals')->where('tenant_id', $tenantId)
            ->update(['status' => 'rejected', 'created_at' => now()->subDays(20)]);
        $this->artisan('agents:run')->assertExitCode(0);
        $this->assertSame(2, $this->drafts($tenantId, 'send_nudge'));
        $this->assertSame(2, $this->drafts($tenantId, 'send_activity_summary'));
    }

    public function test_the_draft_uses_the_first_name_only(): void
    {
        $tenantId = $this->community(1, true);

        $this->artisan('agents:run')->assertExitCode(0);

        $draft = (string) DB::table('agent_proposals')->where('tenant_id', $tenantId)->value('proposal_data');
        $this->assertStringContainsString('Aoife', $draft);
        $this->assertStringNotContainsString('Zzsurname', $draft);
    }

    /** A community with one idle member and the "we miss you" helper on. */
    private function community(int $active, bool $feature): int
    {
        $tenantId = (int) DB::table('tenants')->insertGetId([
            'name' => 'r3-jobs-10', 'slug' => 'r3j10-' . bin2hex(random_bytes(4)), 'parent_id' => $this->testTenantId,
            'is_active' => $active, 'features' => json_encode(['ai_agents' => $feature]),
            'created_at' => now(), 'updated_at' => now(),
        ]);
        User::factory()->create([
            'tenant_id' => $tenantId, 'status' => 'active', 'role' => 'member', 'last_login' => now()->subDays(60),
            'first_name' => 'Aoife', 'last_name' => 'Zzsurname', 'name' => 'Aoife Zzsurname',
            'profile_type' => 'individual', 'organization_name' => null,
        ]);
        $this->agent($tenantId, 'nudge_drafter');

        return $tenantId;
    }

    private function agent(int $tenantId, string $type): void
    {
        DB::table('agent_definitions')->insert([
            'tenant_id' => $tenantId, 'slug' => $type, 'name' => $type, 'agent_type' => $type,
            'is_enabled' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function drafts(int $tenantId, string $type): int
    {
        return DB::table('agent_proposals')->where('tenant_id', $tenantId)->where('proposal_type', $type)->count();
    }
}
