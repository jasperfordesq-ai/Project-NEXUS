<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Groups;

use App\Models\Tenant;
use App\Models\User;
use App\Services\SmartGroupRankingService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 data-05: the featured-group ranking counted recent posts with
 * `group_posts.group_id`, a column that does not exist (posts belong to a
 * discussion, which belongs to a group). The error was swallowed, so every
 * group scored zero recent posts and recent activity never lifted a group.
 * The existing SmartGroupRankingServiceTest mocks DB and could not see it.
 */
class SmartGroupRankingRecentPostsTest extends TestCase
{
    use DatabaseTransactions;

    private function group(int $tenantId, int $ownerId, string $name): int
    {
        return (int) DB::table('groups')->insertGetId([
            'tenant_id' => $tenantId,
            'owner_id' => $ownerId,
            'name' => $name,
            'slug' => 'ranking-' . uniqid('', true),
            'visibility' => 'public',
            'status' => 'active',
            'cached_member_count' => 4,
            'created_at' => now(),
        ]);
    }

    private function oldDiscussion(int $tenantId, int $groupId, int $userId): int
    {
        // Older than the 30-day window, so it does not add to the discussion count.
        return (int) DB::table('group_discussions')->insertGetId([
            'tenant_id' => $tenantId,
            'group_id' => $groupId,
            'user_id' => $userId,
            'title' => 'Long-running thread',
            'created_at' => now()->subDays(60),
            'updated_at' => now()->subDays(60),
        ]);
    }

    public function test_recent_posts_in_a_groups_discussions_raise_its_score(): void
    {
        $tenant = Tenant::factory()->create(['slug' => 'ranking-' . uniqid('', true), 'domain' => null]);
        $tenantId = (int) $tenant->id;
        $this->withTenant($tenantId);
        $owner = User::factory()->forTenant($tenantId)->create();

        $busy = $this->group($tenantId, $owner->id, 'Busy group');
        $quiet = $this->group($tenantId, $owner->id, 'Quiet group');

        $busyThread = $this->oldDiscussion($tenantId, $busy, $owner->id);
        $quietThread = $this->oldDiscussion($tenantId, $quiet, $owner->id);

        // Busy: 3 posts this month. Quiet: 1 post two months ago (outside the window).
        foreach ([1, 2, 3] as $n) {
            DB::table('group_posts')->insert([
                'tenant_id' => $tenantId,
                'discussion_id' => $busyThread,
                'user_id' => $owner->id,
                'content' => "Recent post {$n}",
                'created_at' => now()->subDays($n),
            ]);
        }
        DB::table('group_posts')->insert([
            'tenant_id' => $tenantId,
            'discussion_id' => $quietThread,
            'user_id' => $owner->id,
            'content' => 'Old post',
            'created_at' => now()->subDays(60),
        ]);

        $result = SmartGroupRankingService::updateFeaturedLocalHubs($tenantId, 1);

        $scores = collect($result['scores'])->keyBy('group_id');
        $this->assertTrue($scores->has($busy) && $scores->has($quiet), 'Both groups must be scored.');
        // Same members (4 * 3 = 12), no recent events or discussions; 3 recent posts * 2 = 6.
        $this->assertEqualsWithDelta(18.0, (float) $scores[$busy]['score'], 0.001);
        $this->assertEqualsWithDelta(12.0, (float) $scores[$quiet]['score'], 0.001);

        $this->assertSame(1, (int) DB::table('groups')->where('id', $busy)->value('is_featured'));
        $this->assertSame(0, (int) DB::table('groups')->where('id', $quiet)->value('is_featured'));
    }
}
