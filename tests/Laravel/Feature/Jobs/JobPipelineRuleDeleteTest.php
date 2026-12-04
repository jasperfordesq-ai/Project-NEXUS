<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Jobs;

use App\Models\JobPipelineRule;
use App\Models\JobVacancy;
use App\Models\User;
use App\Services\JobPipelineRuleService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Tests\Laravel\TestCase;

/**
 * Deleting a pipeline rule against real rows.
 *
 * Until December 2026 JobPipelineRule had no vacancy() relation, so
 * JobPipelineRuleService::delete() threw RelationNotFoundException on every
 * call. Its catch (\Throwable) turned that into `false`, and the unit tests
 * mocked the model away, so nobody could ever delete a rule and nothing
 * noticed. These tests use the database so the relation is really resolved.
 */
class JobPipelineRuleDeleteTest extends TestCase
{
    use DatabaseTransactions;

    private function makeRule(int $ownerId): JobPipelineRule
    {
        $vacancy = JobVacancy::factory()->forTenant($this->testTenantId)->create([
            'user_id' => $ownerId,
            'status' => 'open',
        ]);

        return JobPipelineRule::create([
            'tenant_id' => $this->testTenantId,
            'vacancy_id' => $vacancy->id,
            'name' => 'Move stale applications',
            'trigger_stage' => 'applied',
            'condition_days' => 7,
            'action' => 'move_stage',
            'action_target' => 'screening',
            'is_active' => true,
        ]);
    }

    public function test_rule_belongs_to_its_vacancy(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $rule = $this->makeRule((int) $owner->id);

        $this->assertNotNull($rule->vacancy);
        $this->assertSame((int) $rule->vacancy_id, (int) $rule->vacancy->id);
    }

    public function test_vacancy_owner_can_delete_rule(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $rule = $this->makeRule((int) $owner->id);

        $this->assertTrue(JobPipelineRuleService::delete((int) $rule->id, (int) $owner->id));
        $this->assertDatabaseMissing('job_pipeline_rules', ['id' => $rule->id]);
    }

    public function test_other_member_cannot_delete_rule(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $stranger = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'role' => 'member',
            'is_admin' => false,
        ]);
        $rule = $this->makeRule((int) $owner->id);

        $this->assertFalse(JobPipelineRuleService::delete((int) $rule->id, (int) $stranger->id));
        $this->assertDatabaseHas('job_pipeline_rules', ['id' => $rule->id]);
    }
}
