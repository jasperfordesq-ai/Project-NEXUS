<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E161;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-739 (E-161) — the reviews a member has received, one at a time, as a list,
 * as an employer, or as totals, follow the same rule as their profile. F-081,
 * F-073 and F-286 applied "connections only"; none asked about a block, and the
 * totals asked nothing at all.
 */
final class F739ReviewsFollowTheProfileGateTest extends TestCase
{
    use DatabaseTransactions;

    private const WORDS = 'F739 lent me a ladder';

    private int $reviewId = 0;

    private User $author;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
    }

    public function test_reviews_and_their_totals_are_refused_as_the_profile_is(): void
    {
        $target = $this->member(['privacy_profile' => 'connections']);
        $friend = $this->member();
        $stranger = $this->member();
        $blocked = $this->member();
        $blocker = $this->member();
        $this->review($target);
        DB::table('connections')->insert(['tenant_id' => $this->testTenantId, 'requester_id' => (int) $friend->id, 'receiver_id' => (int) $target->id, 'status' => 'accepted', 'created_at' => now()]);
        $this->block($target, $blocked);
        $this->block($blocker, $target);

        foreach ($this->paths($target) as $name => $uri) {
            $res = $this->ask($stranger, $uri);
            self::assertSame(404, $res->status(), "$name: stranger");
            self::assertSame('PROFILE_PRIVATE', $res->json('errors.0.code'), "$name: stranger");
            foreach (['blocked' => $blocked, 'blocker' => $blocker] as $who => $viewer) {
                $res = $this->ask($viewer, $uri);
                self::assertSame(403, $res->status(), "$name: $who");
                self::assertStringNotContainsString(self::WORDS, (string) $res->getContent(), "$name: $who");
            }
            foreach (['friend' => $friend, 'the member' => $target] as $who => $viewer) {
                self::assertSame(200, $this->ask($viewer, $uri)->status(), "$name: $who");
            }
        }
        self::assertStringContainsString(self::WORDS, (string) $this->ask($friend, $this->paths($target)['list'])->getContent());
        self::assertSame(1, $this->ask($friend, $this->paths($target)['totals'])->json('data.total'));
    }

    public function test_a_public_profile_still_opens_and_a_block_still_closes_it(): void
    {
        $target = $this->member(['privacy_profile' => 'public']);
        $blocked = $this->member();
        $other = $this->member();
        $this->review($target);
        $this->block($target, $blocked);

        foreach ($this->paths($target) as $name => $uri) {
            self::assertSame(200, $this->ask($other, $uri)->status(), "$name: member");
            self::assertSame(403, $this->ask($blocked, $uri)->status(), "$name: blocked");
        }
        // Whoever wrote a review can still read it, whoever has blocked whom since.
        $this->block($target, $this->author);
        self::assertSame(200, $this->ask($this->author, $this->paths($target)['one review'])->status());
    }

    /** @return array<string, string> */
    private function paths(User $target): array
    {
        return ['list' => "/v2/reviews/user/{$target->id}", 'totals' => "/v2/reviews/user/{$target->id}/stats", 'as an employer' => "/v2/jobs/employer-reviews/{$target->id}", 'one review' => '/v2/reviews/' . $this->reviewId];
    }

    private function ask(User $viewer, string $uri): \Illuminate\Testing\TestResponse
    {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs($viewer, ['*']);

        return $this->apiGet($uri);
    }

    private function review(User $about): void
    {
        $this->author = $this->member();
        $this->reviewId = (int) DB::table('reviews')->insertGetId(['tenant_id' => $this->testTenantId, 'reviewer_id' => (int) $this->author->id, 'receiver_id' => (int) $about->id, 'receiver_tenant_id' => $this->testTenantId, 'rating' => 5, 'comment' => self::WORDS, 'status' => 'approved', 'created_at' => now()]);
    }

    private function block(User $blocker, User $blockee): void
    {
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => (int) $blocker->id, 'blocked_user_id' => (int) $blockee->id, 'created_at' => now()]);
    }

    /** @param array<string, mixed> $attrs */
    private function member(array $attrs = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge(['status' => 'active', 'is_approved' => true], $attrs));
    }
}
