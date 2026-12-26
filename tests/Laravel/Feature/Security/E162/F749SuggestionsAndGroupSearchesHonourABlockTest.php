<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E162;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\BlockUserService;
use App\Services\SearchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-749: the same rule as F-745 where a name is typed elsewhere: the suggestions
 * under the main search box, a group's members, and naming somebody in a group.
 * The suggestions that come from the search engine are pinned in
 * MemberSearchBestMatchFirstTest, which has a stand-in for it.
 */
final class F749SuggestionsAndGroupSearchesHonourABlockTest extends TestCase
{
    use DatabaseTransactions;

    private mixed $engineAvailable = null;

    protected function setUp(): void
    {
        parent::setUp();
        // Suggestions from the database: a search engine here does not know these members.
        $available = new \ReflectionProperty(SearchService::class, 'available');
        $this->engineAvailable = $available->getValue();
        $available->setValue(null, false);
    }

    protected function tearDown(): void
    {
        (new \ReflectionProperty(SearchService::class, 'available'))->setValue(null, $this->engineAvailable);
        parent::tearDown();
    }

    public function test_two_members_with_a_block_between_them_do_not_find_each_other(): void
    {
        TenantContext::setById($this->testTenantId);
        [$owner, $reader, $open, $blocker, $blocked] = array_map(fn (): User => $this->member(), range(1, 5));
        $group = $this->groupOf($owner, $reader, $open, $blocker, $blocked);
        BlockUserService::block($blocker->id, $reader->id);
        BlockUserService::block($reader->id, $blocked->id);
        BlockUserService::block($blocked->id, $owner->id);

        $searches = [
            'suggestions' => '/v2/search/suggestions?limit=10&q=Zorblyn',
            'group members' => "/v2/groups/{$group}/members?per_page=100",
            'group member search' => "/v2/groups/{$group}/members?per_page=100&q=Zorblyn",
            'group mentions' => "/v2/groups/{$group}/mentions/suggest?q=Zorblyn",
        ];
        foreach ($searches as $name => $uri) {
            $seen = $this->ids($reader, $uri);
            self::assertContains($open->id, $seen, $name);
            self::assertNotContains($blocker->id, $seen, "$name: blocked the reader");
            self::assertNotContains($blocked->id, $seen, "$name: blocked by the reader");
            self::assertNotContains($reader->id, $this->ids($blocker, $uri), "$name: the other way round");
            self::assertContains($blocker->id, $this->ids($open, $uri), "$name: somebody else");
        }

        // Whoever runs the group works from the whole list, so they can still remove somebody.
        foreach (['group members', 'group member search'] as $name) {
            self::assertContains($blocked->id, $this->ids($owner, $searches[$name]), $name);
        }
    }

    /** @return list<int> */
    private function ids(User $viewer, string $uri): array
    {
        app('auth')->forgetGuards();
        Sanctum::actingAs($viewer, ['*']);
        $data = $this->apiGet($uri)->assertOk()->json('data');

        return array_map('intval', array_column($data['users'] ?? $data['items'] ?? $data['suggestions'] ?? $data, 'id'));
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'privacy_search' => 1, 'privacy_profile' => 'public',
            'onboarding_completed' => true, 'profile_type' => 'individual', 'organization_name' => null,
            'first_name' => 'Zorblyn', 'last_name' => 'Quuxton', 'bio' => 'Likes walking.', 'avatar_url' => '/uploads/a.png',
        ]);
    }

    private function groupOf(User $owner, User ...$members): int
    {
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['groups' => true, 'search' => true] + $features)]);
        TenantContext::setById($this->testTenantId);
        $group = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $owner->id, 'name' => 'Zorblyn walkers', 'description' => 'Walks.',
            'visibility' => 'public', 'status' => 'active', 'created_at' => now(), 'updated_at' => now(),
        ]);
        foreach ([$owner, ...$members] as $i => $member) {
            DB::table('group_members')->insert([
                'tenant_id' => $this->testTenantId, 'group_id' => $group, 'user_id' => $member->id, 'role' => $i === 0 ? 'owner' : 'member',
                'status' => 'active', 'joined_at' => now(), 'created_at' => now(), 'updated_at' => now(),
            ]);
        }

        return $group;
    }
}
