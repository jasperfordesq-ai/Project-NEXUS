<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\FeedPost;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-11 — the notice that a post or comment was hidden or deleted is
 * written in its author's language, not in the administrator's.
 */
final class R3Jobs11ModerationNoticeLanguageTest extends TestCase
{
    use DatabaseTransactions;

    private User $author;

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake();
        $this->author = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'preferred_language' => 'de']);
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(['preferred_language' => 'en']), ['*']);
    }

    public function test_hidden_post(): void
    {
        $this->apiPost('/v2/admin/feed/posts/' . $this->postByAuthor() . '/hide', ['type' => 'post'])->assertOk();
        $this->assertNoticeIsGerman('post_hidden');
    }

    public function test_deleted_post(): void
    {
        $this->apiDelete('/v2/admin/feed/posts/' . $this->postByAuthor() . '?type=post')->assertOk();
        $this->assertNoticeIsGerman('post_removed');
    }

    public function test_hidden_comment(): void
    {
        $this->apiPost('/v2/admin/comments/' . $this->commentByAuthor() . '/hide')->assertOk();
        $this->assertNoticeIsGerman('comment_hidden');
    }

    public function test_deleted_comment(): void
    {
        $this->apiDelete('/v2/admin/comments/' . $this->commentByAuthor())->assertOk();
        $this->assertNoticeIsGerman('comment_removed');
    }

    private function assertNoticeIsGerman(string $key): void
    {
        $german = trans("api_controllers_3.admin_bells.{$key}", [], 'de');
        $this->assertNotSame(trans("api_controllers_3.admin_bells.{$key}", [], 'en'), $german);
        $this->assertSame(
            [$german],
            DB::table('notifications')->where('user_id', $this->author->id)->where('type', 'moderation')->pluck('message')->all(),
        );
        $this->assertSame('en', app()->getLocale(), "The administrator's own language is restored");
    }

    private function postByAuthor(): int
    {
        $post = FeedPost::factory()->create(['user_id' => $this->author->id, 'content' => 'x', 'visibility' => 'public', 'type' => 'post']);
        DB::table('feed_activity')->insertOrIgnore([
            'tenant_id' => $this->testTenantId,
            'user_id' => $this->author->id,
            'source_type' => 'post',
            'source_id' => $post->id,
            'content' => 'x',
            'is_visible' => 1,
            'created_at' => now(),
        ]);

        return (int) $post->id;
    }

    private function commentByAuthor(): int
    {
        return (int) DB::table('comments')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $this->author->id,
            'target_type' => 'post',
            'target_id' => $this->postByAuthor(),
            'content' => 'x',
            'created_at' => now(),
        ]);
    }
}
