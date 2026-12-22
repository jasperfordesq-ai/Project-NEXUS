<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\FeedService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-04 / F-689: a post written to appear later was published even
 * after its author was banned, had been removed from the group, or the community
 * was switched off.
 */
class R3Jobs04ScheduledPostsTest extends TestCase
{
    use DatabaseTransactions;

    public function test_only_posts_that_may_still_be_published_appear(): void
    {
        $active = $this->member();
        $banned = $this->member(['status' => 'banned']);
        $deleted = $this->member(['deleted_at' => now()]);
        $removed = $this->member();
        $inGroup = $this->member();
        $groupId = $this->group($this->member());
        DB::table('group_members')->insert([
            'tenant_id' => $this->testTenantId, 'group_id' => $groupId, 'user_id' => $inGroup,
            'role' => 'member', 'status' => 'active', 'created_at' => now(),
        ]);
        $off = (int) DB::table('tenants')->insertGetId([
            'name' => 'F-689 off', 'slug' => 'f689-' . bin2hex(random_bytes(4)), 'parent_id' => $this->testTenantId,
            'is_active' => 0, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $offMember = (int) User::factory()->create(['tenant_id' => $off, 'status' => 'active'])->id;

        $refused = [
            'banned author' => $this->scheduled($banned),
            'deleted author' => $this->scheduled($deleted),
            'removed from the group' => $this->scheduled($removed, ['group_id' => $groupId]),
            'community switched off' => $this->scheduled($offMember, ['tenant_id' => $off]),
        ];
        $published = [
            'active author' => $this->scheduled($active),
            'still in the group' => $this->scheduled($inGroup, ['group_id' => $groupId]),
        ];

        $removedPost = $this->scheduled($active, ['deleted_at' => now()]);

        $count = app(FeedService::class)->publishScheduledPosts();

        $this->assertSame(0, DB::table('feed_activity')->where('source_type', 'post')->where('source_id', $removedPost)->count(), 'a removed post');

        foreach ($refused as $case => $id) {
            // `draft`, not `scheduled`: the job must not pick it up every minute.
            $this->assertSame('draft', DB::table('feed_posts')->where('id', $id)->value('publish_status'), $case);
            $this->assertSame(0, DB::table('feed_activity')->where('source_type', 'post')->where('source_id', $id)->count(), $case);
        }
        foreach ($published as $case => $id) {
            $this->assertSame('published', DB::table('feed_posts')->where('id', $id)->value('publish_status'), $case);
            $this->assertSame(1, DB::table('feed_activity')->where('source_type', 'post')->where('source_id', $id)->count(), $case);
        }
        $this->assertGreaterThanOrEqual(2, $count);
    }

    /** A PHP error is not an Exception, and used to end the whole run. */
    public function test_one_failing_post_does_not_stop_the_others_and_is_given_up_after_a_day(): void
    {
        $author = $this->member();
        $broken = $this->scheduled($author, ['content' => 'f689-broken']);
        $longBroken = $this->scheduled($author, ['content' => 'f689-broken', 'scheduled_at' => now()->subDays(2)]);
        $good = $this->scheduled($author);

        \App\Models\FeedPost::updating(static function (\App\Models\FeedPost $post): void {
            if ($post->content === 'f689-broken') {
                throw new \TypeError('F-689 simulated fault');
            }
        });
        try {
            app(FeedService::class)->publishScheduledPosts();
        } finally {
            \App\Models\FeedPost::flushEventListeners();
        }

        $this->assertSame('published', DB::table('feed_posts')->where('id', $good)->value('publish_status'));
        $this->assertSame('scheduled', DB::table('feed_posts')->where('id', $broken)->value('publish_status'));
        $this->assertSame('draft', DB::table('feed_posts')->where('id', $longBroken)->value('publish_status'));
    }

    /** @param array<string,mixed> $overrides */
    private function member(array $overrides = []): int
    {
        return (int) User::factory()->forTenant($this->testTenantId)->create($overrides + ['status' => 'active'])->id;
    }

    private function group(int $ownerId): int
    {
        TenantContext::setById($this->testTenantId);

        return (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $ownerId, 'name' => 'F-689 group', 'visibility' => 'private',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** @param array<string,mixed> $overrides */
    private function scheduled(int $userId, array $overrides = []): int
    {
        return (int) DB::table('feed_posts')->insertGetId($overrides + [
            'tenant_id' => $this->testTenantId, 'user_id' => $userId, 'content' => 'F-689 post', 'visibility' => 'public',
            'publish_status' => 'scheduled', 'scheduled_at' => now()->subMinutes(5), 'created_at' => now()->subHours(2),
        ]);
    }
}
