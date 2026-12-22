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

/** E-145 r3b-routes-02 — the older reaction address says a missing comment is not found. */
final class R3bRoutes02ReactionToMissingCommentTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_missing_comment_is_not_a_server_error(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($member, ['*']);

        $this->apiPost('/social/reaction', ['target_type' => 'comment', 'target_id' => 2_000_000_001, 'emoji' => 'love'])
            ->assertStatus(404)
            ->assertJsonPath('errors.0.code', 'NOT_FOUND')
            ->assertJsonPath('errors.0.message', __('api.comment_not_found'));

        $postId = DB::table('feed_posts')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'content' => 'x', 'created_at' => now(),
        ]);
        $commentId = DB::table('comments')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'target_type' => 'post', 'target_id' => $postId, 'content' => 'c',
        ]);
        $this->apiPost('/social/reaction', ['target_type' => 'comment', 'target_id' => $commentId, 'emoji' => 'love'])->assertStatus(200);
    }
}
