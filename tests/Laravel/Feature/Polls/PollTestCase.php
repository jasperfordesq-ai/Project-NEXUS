<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Models\User;
use App\Services\PollService;
use App\Services\TenantSettingsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

abstract class PollTestCase extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)
            ->update(['features' => json_encode(['polls' => true] + $features)]);
        $this->setUpTenantContext();
        Cache::flush();
    }

    /** @param array<string, mixed> $extra */
    protected function member(array $extra = []): User
    {
        return User::factory()->forTenant($this->testTenantId)
            ->create($extra + ['status' => 'active', 'is_approved' => true, 'email_verified_at' => now()]);
    }

    protected function signIn(?User $user = null): User
    {
        $user ??= $this->member();
        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    /** @param array<string, mixed> $extra */
    protected function poll(User $owner, array $extra = []): int
    {
        return (int) PollService::create((int) $owner->id, $extra + ['question' => 'Tea or coffee?', 'options' => ['Tea', 'Coffee', 'Water']])->id;
    }

    /** @return list<int> */
    protected function optionIds(int $pollId): array
    {
        return DB::table('poll_options')->where('poll_id', $pollId)->orderBy('id')->pluck('id')->map(fn ($id) => (int) $id)->all();
    }

    /** @param list<int> $order option positions, first choice first */
    protected function rank(int $pollId, array $order, ?User $voter = null): void
    {
        $voter ??= $this->member();
        $options = $this->optionIds($pollId);
        foreach ($order as $index => $position) {
            DB::table('poll_rankings')->insert([
                'tenant_id' => $this->testTenantId, 'poll_id' => $pollId, 'user_id' => $voter->id,
                'option_id' => $options[$position], 'rank' => $index + 1, 'created_at' => now(),
            ]);
        }
    }

    protected function end(int $pollId): void
    {
        DB::table('polls')->where('id', $pollId)->update(['end_date' => now()->subMinute()]);
    }

    /** @param list<User> $members */
    protected function privateGroup(User $owner, array $members = []): int
    {
        $groupId = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $owner->id, 'name' => 'Circle ' . uniqid(),
            'visibility' => 'private', 'status' => 'active', 'is_active' => 1, 'created_at' => now(),
        ]);
        foreach ([$owner, ...$members] as $member) {
            DB::table('group_members')->insert([
                'tenant_id' => $this->testTenantId, 'group_id' => $groupId, 'user_id' => $member->id,
                'role' => 'member', 'status' => 'active',
            ]);
        }

        return $groupId;
    }

    protected function timezone(string $timezone): void
    {
        app(TenantSettingsService::class)->set($this->testTenantId, 'general.timezone', $timezone);
    }

    /** @return list<int> */
    protected function listed(string $query = ''): array
    {
        return array_column($this->apiGet('/v2/polls?per_page=100' . $query)->assertOk()->json('data'), 'id');
    }
}
