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
 * F-738 (E-161) — another member's level and badges follow the same rule as
 * their profile, GET /v2/users/{id}: a block either way is refused with 403,
 * "connections only" with 404 PROFILE_PRIVATE. F-246 covered the other
 * per-member addresses and left these two out.
 */
final class F738GamificationFollowsTheProfileGateTest extends TestCase
{
    use DatabaseTransactions;

    private const NAME = 'F738Wren';

    private const BADGE = 'vol_1h';

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
    }

    /** @return array<string, string> */
    private function paths(User $target): array
    {
        return [
            'level' => "/v2/gamification/profile?user_id={$target->id}",
            'badges' => "/v2/gamification/badges?user_id={$target->id}",
            'showcased badges' => "/v2/gamification/badges?user_id={$target->id}&showcased=1",
            'showcase address' => "/gamification/showcased?user_id={$target->id}",
        ];
    }

    public function test_connections_only_and_blocks_are_refused_as_the_profile_is(): void
    {
        $target = $this->member(['first_name' => self::NAME, 'privacy_profile' => 'connections']);
        $friend = $this->member();
        $stranger = $this->member();
        $blocked = $this->member();
        $blocker = $this->member();
        $this->badge($target);
        DB::table('connections')->insert(['tenant_id' => $this->testTenantId, 'requester_id' => (int) $friend->id, 'receiver_id' => (int) $target->id, 'status' => 'accepted', 'created_at' => now()]);
        $this->block($target, $blocked);
        $this->block($blocker, $target);

        foreach ($this->paths($target) as $name => $uri) {
            self::assertSame(401, $this->ask(null, $uri)->status(), "$name: guest");
            $res = $this->ask($stranger, $uri);
            self::assertSame(404, $res->status(), "$name: stranger");
            self::assertSame('PROFILE_PRIVATE', $res->json('errors.0.code'), "$name: stranger");
            $this->assertNothingShown($res->getContent(), "$name: stranger");
            foreach (['blocked' => $blocked, 'blocker' => $blocker] as $who => $viewer) {
                $res = $this->ask($viewer, $uri);
                self::assertSame(403, $res->status(), "$name: $who");
                $this->assertNothingShown($res->getContent(), "$name: $who");
            }
            foreach (['friend' => $friend, 'the member' => $target] as $who => $viewer) {
                $res = $this->ask($viewer, $uri);
                self::assertSame(200, $res->status(), "$name: $who");
            }
        }

        // The badge really is there for those who may see it.
        self::assertStringContainsString(self::BADGE, (string) $this->ask($friend, $this->paths($target)['badges'])->getContent());
        self::assertStringContainsString(self::NAME, (string) $this->ask($friend, $this->paths($target)['level'])->getContent());
    }

    public function test_a_public_profile_still_opens_and_a_block_still_closes_it(): void
    {
        $target = $this->member(['privacy_profile' => 'public']);
        $blocked = $this->member();
        $other = $this->member();
        $this->badge($target);
        $this->block($target, $blocked);

        foreach ($this->paths($target) as $name => $uri) {
            self::assertSame(200, $this->ask($other, $uri)->status(), "$name: member");
            self::assertSame(403, $this->ask($blocked, $uri)->status(), "$name: blocked");
        }
    }

    private function assertNothingShown(string|false $body, string $message): void
    {
        self::assertStringNotContainsString(self::NAME, (string) $body, $message);
        self::assertStringNotContainsString('"badge_key":"' . self::BADGE, (string) $body, $message);
    }

    private function ask(?User $viewer, string $uri): \Illuminate\Testing\TestResponse
    {
        $this->app['auth']->forgetGuards();
        if ($viewer !== null) {
            Sanctum::actingAs($viewer, ['*']);
        }

        return $this->apiGet($uri);
    }

    private function badge(User $user): void
    {
        DB::table('user_badges')->insert(['tenant_id' => $this->testTenantId, 'user_id' => (int) $user->id, 'badge_key' => self::BADGE, 'name' => 'Quiet helper', 'icon' => 'star', 'is_showcased' => 1, 'awarded_at' => now()]);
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
