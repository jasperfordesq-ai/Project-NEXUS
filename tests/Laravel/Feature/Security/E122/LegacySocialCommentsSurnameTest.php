<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E122;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-614 (E-122 audit row L21; E-145 privacy-04) — the legacy comment address
 * POST /api/social/comments gave any signed-in member the FULL name of every
 * commenter. CommentService::fetchComments and ::addComment built
 * `author_name` from the stored full name, with no viewer-aware helper.
 *
 * Owner rule, 10 Nov 2026: "No surnames should be anywhere on the site apart
 * from for admins" (brokers too). The surname sweep covers GET routes only, so
 * it never reached this POST route. No first-party client calls it, but any
 * member could.
 */
final class LegacySocialCommentsSurnameTest extends TestCase
{
    use DatabaseTransactions;

    private const FIRST = 'Zqlfirstcommenter';
    private const LAST = 'Zqlsurnamecommenter';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware([
            \Illuminate\Routing\Middleware\ThrottleRequests::class,
            \Illuminate\Routing\Middleware\ThrottleRequestsWithRedis::class,
        ]);
        Cache::flush();
        TenantContext::setById($this->testTenantId);
    }

    public function test_an_ordinary_member_fetching_comments_sees_first_names_only(): void
    {
        [$postId] = $this->postWithComment();

        Sanctum::actingAs($this->member(), ['*']);
        $response = $this->apiPost('/social/comments', [
            'action' => 'fetch',
            'target_type' => 'post',
            'target_id' => $postId,
        ]);

        $response->assertStatus(200);
        $body = (string) $response->getContent();
        $this->assertStringContainsString('"author_name":"' . self::FIRST . '"', $body);
        $this->assertStringNotContainsString(self::LAST, $body, 'a member must not receive another member\'s surname');
    }

    public function test_an_admin_of_the_community_still_sees_full_names(): void
    {
        [$postId] = $this->postWithComment();

        Sanctum::actingAs($this->member(['role' => 'admin']), ['*']);
        $response = $this->apiPost('/social/comments', [
            'action' => 'fetch',
            'target_type' => 'post',
            'target_id' => $postId,
        ]);

        $response->assertStatus(200);
        $this->assertStringContainsString(self::FIRST . ' ' . self::LAST, (string) $response->getContent());
    }

    public function test_submitting_a_comment_returns_no_surname_to_an_ordinary_member(): void
    {
        $owner = $this->member();
        $postId = $this->makePost((int) $owner->id);
        $commenter = $this->member(['first_name' => self::FIRST, 'last_name' => self::LAST, 'name' => self::FIRST . ' ' . self::LAST]);

        Sanctum::actingAs($commenter, ['*']);
        $response = $this->apiPost('/social/comments', [
            'action' => 'submit',
            'target_type' => 'post',
            'target_id' => $postId,
            'content' => 'Zql comment words',
        ]);

        $response->assertStatus(200);
        $body = (string) $response->getContent();
        $this->assertStringContainsString(self::FIRST, $body);
        $this->assertStringNotContainsString(self::LAST, $body);
    }

    /**
     * @return array{0: int}
     */
    private function postWithComment(): array
    {
        $owner = $this->member();
        $commenter = $this->member(['first_name' => self::FIRST, 'last_name' => self::LAST, 'name' => self::FIRST . ' ' . self::LAST]);
        $postId = $this->makePost((int) $owner->id);
        DB::table('comments')->insert([
            'tenant_id' => $this->testTenantId,
            'target_type' => 'post',
            'target_id' => $postId,
            'user_id' => $commenter->id,
            'content' => 'Zql existing comment',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return [$postId];
    }

    /**
     * @param array<string, mixed> $overrides
     */
    private function member(array $overrides = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active',
            'is_approved' => true,
            'role' => 'member',
        ], $overrides));
    }

    private function makePost(int $userId): int
    {
        return (int) DB::table('feed_posts')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $userId,
            'content' => 'Zql target post ' . uniqid(),
            'type' => 'post',
            'visibility' => 'public',
            'publish_status' => 'published',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
