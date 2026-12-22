<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use App\Services\SocialNotificationService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\Laravel\TestCase;

/**
 * F-695 — building the link of a like or comment notice looked up "the comment
 * with this number" for every kind of item. A comment numbered like the item it
 * is on sent that look-up round for ever and killed the server process.
 *
 * SAFETY: the listener in setUp() stops a runaway look-up after a few queries.
 * Without it a regression ends PHPUnit with a segmentation fault.
 */
final class F695NotificationLinkLoopTest extends TestCase
{
    use DatabaseTransactions;

    private const STOP_AFTER = 20;

    private const N = 1987650001;

    private int $commentLookups = 0;

    private User $member;

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake();
        $this->member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        DB::listen(function ($query): void {
            if (str_contains($query->sql, 'from `comments`') && ++$this->commentLookups > self::STOP_AFTER) {
                throw new \RuntimeException('Runaway comment look-up stopped by the test');
            }
        });
    }

    public function test_a_comment_numbered_like_its_item_does_not_loop(): void
    {
        $this->comment(self::N, 'listing', self::N);

        foreach (['listing' => '/listings/', 'event' => '/events/', 'goal' => '/goals/', 'post' => '/feed/posts/'] as $type => $path) {
            $this->assertSame($path . self::N, SocialNotificationService::getContentLink($type, self::N));
        }
        $this->assertSame(0, $this->commentLookups, 'Only a comment needs a comment look-up');

        $this->assertSame(
            '/listings/' . self::N . '#comment-' . self::N,
            SocialNotificationService::getContentLink('comment', self::N),
        );
        $this->assertSame(1, $this->commentLookups);
    }

    public function test_two_comments_that_point_at_each_others_numbers_do_not_loop(): void
    {
        // Comment A on listing B, comment B on event A.
        $this->comment(self::N, 'listing', self::N + 1);
        $this->comment(self::N + 1, 'event', self::N);

        $this->assertSame('/listings/' . (self::N + 1), SocialNotificationService::getContentLink('listing', self::N + 1));
        $this->assertSame('/events/' . self::N, SocialNotificationService::getContentLink('event', self::N));
        $this->assertSame(0, $this->commentLookups);
    }

    public function test_comments_on_comments_end_in_a_circle(): void
    {
        // An ordinary comment on a comment still links to the item underneath.
        $this->comment(self::N + 5, 'listing', 7);
        $this->comment(self::N + 6, 'comment', self::N + 5);
        $this->assertSame(
            '/listings/7#comment-' . (self::N + 5) . '#comment-' . (self::N + 6),
            SocialNotificationService::getContentLink('comment', self::N + 6),
        );

        // On itself, and two that point at each other: no item underneath.
        $this->comment(self::N, 'comment', self::N);
        $this->comment(self::N + 1, 'comment', self::N + 2);
        $this->comment(self::N + 2, 'comment', self::N + 1);
        $this->commentLookups = 0;

        $this->assertStringStartsWith('/notifications', SocialNotificationService::getContentLink('comment', self::N));
        $this->assertStringStartsWith('/notifications', SocialNotificationService::getContentLink('comment', self::N + 1));
        $this->assertSame(3, $this->commentLookups, 'Each comment is looked up once');
    }

    public function test_the_owner_still_gets_the_like_notice(): void
    {
        $this->comment(self::N, 'listing', self::N);
        $liker = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        SocialNotificationService::notifyLike((int) $this->member->id, (int) $liker->id, 'listing', self::N);

        $this->assertSame(0, $this->commentLookups);
        $this->assertDatabaseHas('notifications', [
            'user_id' => $this->member->id,
            'type' => 'like',
            'link' => '/listings/' . self::N,
        ]);
    }

    private function comment(int $id, string $targetType, int $targetId): void
    {
        DB::table('comments')->insert([
            'id' => $id,
            'tenant_id' => $this->testTenantId,
            'user_id' => $this->member->id,
            'target_type' => $targetType,
            'target_id' => $targetId,
            'content' => 'x',
            'created_at' => now(),
        ]);
    }
}
