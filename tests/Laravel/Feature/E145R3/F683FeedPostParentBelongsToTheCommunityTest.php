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
 * E-145 r3-xtenant-06 / F-683, feed part: POST /v2/feed/posts stored parent_id
 * as sent, so a post could point at a record of another community.
 */
class F683FeedPostParentBelongsToTheCommunityTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_post_may_only_hang_off_an_item_of_its_own_community(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $other = (int) DB::table('tenants')->insertGetId([
            'name' => 'F-683 other', 'slug' => 'f683-' . bin2hex(random_bytes(4)), 'parent_id' => $this->testTenantId,
            'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $foreign = $this->feedPost($other, (int) User::factory()->create(['tenant_id' => $other])->id);
        $own = $this->feedPost($this->testTenantId, (int) $member->id);
        Sanctum::actingAs($member, ['*']);

        $before = DB::table('feed_posts')->where('user_id', $member->id)->count();
        $refused = $this->apiPost('/v2/feed/posts', ['content' => 'F-683', 'parent_id' => $foreign]);
        $this->assertGreaterThanOrEqual(400, $refused->status());
        $this->assertLessThan(500, $refused->status());
        $this->assertSame($before, DB::table('feed_posts')->where('user_id', $member->id)->count());

        $this->apiPost('/v2/feed/posts', ['content' => 'F-683 own', 'parent_id' => $own])->assertSuccessful();
        $this->apiPost('/v2/feed/posts', ['content' => 'F-683 none'])->assertSuccessful();
        $this->assertSame($own, (int) DB::table('feed_posts')->where('user_id', $member->id)->where('content', 'like', '%F-683 own%')->value('parent_id'));
    }

    private function feedPost(int $tenantId, int $userId): int
    {
        return (int) DB::table('feed_posts')->insertGetId([
            'tenant_id' => $tenantId, 'user_id' => $userId, 'content' => 'x', 'visibility' => 'public',
            'publish_status' => 'published', 'created_at' => now(),
        ]);
    }
}
