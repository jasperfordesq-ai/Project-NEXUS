<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Social;

use App\Helpers\HtmlSanitizer;
use App\Models\User;
use App\Services\BookmarkService;
use App\Services\MemberActivityService;
use App\Services\MentionService;
use App\Services\Social\SavedCollectionService;
use App\Services\SocialNotificationService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * Feed posts are stored as HTML. Lists that use a post as a title, an activity line
 * or a notice sent that HTML as it was, so members read "<p>Bring tea &amp; cake</p>".
 */
class StoredPostsReadAsWordsTest extends TestCase
{
    use DatabaseTransactions;

    private const STORED = '<p>Bring tea &amp; cake</p><p>We &lt;3 helpers</p>';
    private const WORDS = 'Bring tea & cake We <3 helpers';

    private User $member;
    private int $postId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->postId = (int) DB::table('feed_posts')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $this->member->id,
            'content' => self::STORED,
            'visibility' => 'public',
            'publish_status' => 'published',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_excerpt_keeps_words_apart_and_cuts_by_character(): void
    {
        self::assertSame(self::WORDS, HtmlSanitizer::postExcerpt(self::STORED));
        self::assertSame('Milk Bread', HtmlSanitizer::postExcerpt('<ul><li>Milk</li><li>Bread</li></ul>'));
        self::assertSame(str_repeat('é', 10), HtmlSanitizer::postExcerpt(str_repeat('é', 40), 10));
        self::assertSame('', HtmlSanitizer::postExcerpt(null));
    }

    public function test_saved_post_is_named_by_its_words(): void
    {
        DB::table('bookmarks')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $this->member->id,
            'bookmarkable_type' => 'post',
            'bookmarkable_id' => $this->postId,
            'created_at' => now(),
        ]);
        $saved = app(BookmarkService::class)->getUserBookmarks($this->member->id, 'post');
        self::assertSame([self::WORDS], collect($saved->items())->pluck('title')->all());

        $collections = new SavedCollectionService();
        $collection = $collections->createCollection($this->member->id, 'Later');
        $collections->saveItem($this->member->id, $collection->id, 'post', $this->postId);
        $items = $collections->getSavedItems($collection->id, $this->member->id);
        self::assertSame(self::WORDS, collect($items['data'])->first()->preview['title']);
    }

    public function test_activity_lists_show_words(): void
    {
        $service = app(MemberActivityService::class);
        foreach ([$service->getTimeline($this->member->id), $service->getRecentTimeline($this->member->id)] as $timeline) {
            $post = collect($timeline)->firstWhere('activity_type', 'post');
            self::assertSame(self::WORDS, $post['description']);
        }
    }

    public function test_notices_quote_words(): void
    {
        self::assertSame(self::WORDS, SocialNotificationService::getContentPreview('post', $this->postId));

        $named = User::factory()->forTenant($this->testTenantId)
            ->create(['status' => 'active', 'is_approved' => true, 'username' => 'teafriend' . $this->postId]);
        $words = "@{$named->username} tea &amp; cake";
        self::assertSame(1, MentionService::processText($words, $this->postId, 'post', $this->member->id));

        $message = (string) DB::table('notifications')->where('user_id', $named->id)->where('type', 'mention')->value('message');
        self::assertStringContainsString("@{$named->username} tea & cake", $message);
    }
}
