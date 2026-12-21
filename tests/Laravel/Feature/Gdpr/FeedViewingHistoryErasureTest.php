<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gdpr;

use App\Models\User;
use App\Services\Enterprise\GdprService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * F-661 (E-145 privacy-06, erasure part only) — the record of which posts a
 * member looked at and clicked survived erasure, still linked to the
 * anonymised account.
 *
 * post_views, feed_impressions and feed_clicks have no foreign key to users,
 * and erasure anonymises the users row in place anyway, so only an explicit
 * delete removes them. The member's rows go; another member's rows stay. The
 * post's displayed view count (feed_posts.views_count, a stored counter) is
 * not recalculated, so community totals do not move.
 *
 * Retention periods for these tables are an open owner/DPO decision and are
 * deliberately NOT part of this fix.
 */
final class FeedViewingHistoryErasureTest extends TestCase
{
    use DatabaseTransactions;

    private ?string $originalStoragePath = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->originalStoragePath = getenv('STORAGE_PATH') ?: null;
        putenv('STORAGE_PATH=' . rtrim(sys_get_temp_dir(), '/\\') . '/f661-erasure-' . getmypid());
    }

    protected function tearDown(): void
    {
        if ($this->originalStoragePath === null) {
            putenv('STORAGE_PATH');
        } else {
            putenv('STORAGE_PATH=' . $this->originalStoragePath);
        }
        parent::tearDown();
    }

    public function test_erasure_deletes_the_members_views_impressions_and_clicks_only(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $other = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);

        // Synthetic post ids: none of the three tables has a foreign key.
        $postId = 990000 + random_int(1, 9999);

        foreach ([(int) $member->id, (int) $other->id] as $userId) {
            DB::table('post_views')->insert([
                'tenant_id' => $this->testTenantId,
                'post_id' => $postId,
                'user_id' => $userId,
                'viewed_at' => now(),
            ]);
            DB::table('feed_impressions')->insert([
                'tenant_id' => $this->testTenantId,
                'post_id' => $postId,
                'target_type' => 'post',
                'user_id' => $userId,
                'view_count' => 3,
                'created_at' => now(),
            ]);
            DB::table('feed_clicks')->insert([
                'tenant_id' => $this->testTenantId,
                'post_id' => $postId,
                'target_type' => 'post',
                'user_id' => $userId,
                'click_count' => 1,
                'created_at' => now(),
            ]);
        }

        (new GdprService($this->testTenantId))->executeAccountDeletion((int) $member->id);

        $this->assertSame('Deleted User', DB::table('users')->where('id', $member->id)->value('name'), 'precondition: erasure ran');

        foreach (['post_views', 'feed_impressions', 'feed_clicks'] as $table) {
            $this->assertSame(
                0,
                DB::table($table)->where('tenant_id', $this->testTenantId)->where('user_id', $member->id)->count(),
                "the erased member's rows must be deleted from {$table}"
            );
            $this->assertSame(
                1,
                DB::table($table)->where('tenant_id', $this->testTenantId)->where('user_id', $other->id)->where('post_id', $postId)->count(),
                "another member's rows in {$table} must survive"
            );
        }
    }
}
