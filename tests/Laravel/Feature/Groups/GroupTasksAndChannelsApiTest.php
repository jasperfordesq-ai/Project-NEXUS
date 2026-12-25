<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Groups;

use App\Core\TenantContext;
use App\Models\Group;
use App\Models\User;
use App\Services\GroupConfigurationService;
use App\Services\TenantFeatureConfig;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

final class GroupTasksAndChannelsApiTest extends TestCase
{
    use DatabaseTransactions;

    private int $groupId;

    protected function setUp(): void
    {
        parent::setUp();

        $this->setFeatures(['groups' => true, 'ideation_challenges' => false]);
        GroupConfigurationService::set(GroupConfigurationService::CONFIG_TAB_TASKS, true);
        GroupConfigurationService::set(GroupConfigurationService::CONFIG_TAB_CHATROOMS, true);
        Cache::forget("group_config:{$this->testTenantId}");

        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->groupId = (int) Group::factory()->forTenant($this->testTenantId)->create([
            'owner_id' => $owner->id,
            'status' => 'active',
            'is_active' => true,
        ])->id;
        TenantContext::setById($this->testTenantId);
        Sanctum::actingAs($owner, ['*']);
    }

    /** @param array<string, bool> $features */
    private function setFeatures(array $features): void
    {
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(array_merge(TenantFeatureConfig::FEATURE_DEFAULTS, $features), JSON_THROW_ON_ERROR),
        ]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
    }

    public function test_tasks_and_channels_work_when_ideas_are_switched_off(): void
    {
        $this->apiGet('/v2/ideation-challenges')->assertStatus(403);

        $this->apiGet("/v2/groups/{$this->groupId}/tasks")->assertOk();
        $this->apiGet("/v2/groups/{$this->groupId}/task-stats")->assertOk();
        $this->apiPost("/v2/groups/{$this->groupId}/tasks", ['title' => 'Book the hall'])->assertCreated();

        $this->apiGet("/v2/groups/{$this->groupId}/chatrooms")->assertOk();
        $room = $this->apiPost("/v2/groups/{$this->groupId}/chatrooms", ['name' => 'Garden'])->assertCreated()->json('data.id');
        $this->apiPost("/v2/group-chatrooms/{$room}/messages", ['body' => 'Hello'])->assertCreated();
        $this->apiGet("/v2/group-chatrooms/{$room}/messages")->assertOk();
    }

    public function test_tasks_and_channels_are_refused_when_groups_are_switched_off(): void
    {
        $this->setFeatures(['groups' => false, 'ideation_challenges' => true]);

        $this->apiGet("/v2/groups/{$this->groupId}/tasks")->assertStatus(403);
        $this->apiGet("/v2/groups/{$this->groupId}/chatrooms")->assertStatus(403);
    }

    /** @return array<string, array{mixed}> */
    public static function unrealDates(): array
    {
        return [
            'a day that does not exist' => ['2026-02-30'],
            'another order' => ['30/06/2026'],
            'words' => ['next week'],
            'a time as well' => ['2026-06-30T10:00:00Z'],
            'a number' => [20260630],
        ];
    }

    #[DataProvider('unrealDates')]
    public function test_a_due_date_that_is_not_a_real_day_is_refused(mixed $dueDate): void
    {
        $this->apiPost("/v2/groups/{$this->groupId}/tasks", ['title' => 'Book the hall', 'due_date' => $dueDate])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.code', 'VALIDATION_ERROR')
            ->assertJsonPath('errors.0.field', 'due_date');
        self::assertSame(0, DB::table('team_tasks')->where('group_id', $this->groupId)->count());

        $id = $this->apiPost("/v2/groups/{$this->groupId}/tasks", ['title' => 'Book the hall', 'due_date' => '2026-06-30'])
            ->assertCreated()->json('data.id');
        $this->apiPut("/v2/team-tasks/{$id}", ['due_date' => $dueDate])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'due_date');
        self::assertStringStartsWith('2026-06-30', (string) DB::table('team_tasks')->where('id', $id)->value('due_date'));
    }

    public function test_a_due_date_can_be_removed(): void
    {
        $id = $this->apiPost("/v2/groups/{$this->groupId}/tasks", ['title' => 'Book the hall', 'due_date' => '2026-06-30'])
            ->assertCreated()->json('data.id');

        $this->apiPut("/v2/team-tasks/{$id}", ['due_date' => null])->assertOk()->assertJsonPath('data.due_date', null);
    }
}
