<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-642 — story close friends crossed communities.
 *
 * POST /v2/stories/close-friends accepted any user id from any community, and
 * GET /v2/stories/close-friends joined `users` without a tenant check and
 * returned `last_name`. So a member could add someone from another community
 * and read back that person's full name and avatar.
 *
 * Close friends are chosen from the member's own connections: same community,
 * active, not themselves, no block either way, and an accepted connection.
 */
class F642CloseFriendsSameCommunityTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        $this->app['auth']->forgetGuards();
        Cache::flush();
    }

    public function test_a_member_of_another_community_is_refused_and_not_stored(): void
    {
        $owner = $this->member();
        $foreign = User::factory()->forTenant(999)->create([
            'status' => 'active',
            'first_name' => 'Foreign',
            'last_name' => 'Surnameleak',
        ]);
        TenantContext::setById($this->testTenantId);
        $this->actAs($owner);

        $response = $this->apiPost('/v2/stories/close-friends', ['friend_id' => $foreign->id]);

        $response->assertStatus(422);
        $this->assertSame('CLOSE_FRIEND_NOT_ALLOWED', $response->json('errors.0.code'));
        $this->assertFalse(DB::table('close_friends')->where('friend_id', $foreign->id)->exists());
        $this->assertStringNotContainsString('Surnameleak', (string) $response->getContent());
    }

    public function test_a_same_community_member_who_is_not_a_connection_is_refused(): void
    {
        [$owner, $stranger] = [$this->member(), $this->member()];
        $this->actAs($owner);

        $this->apiPost('/v2/stories/close-friends', ['friend_id' => $stranger->id])->assertStatus(422);

        $this->assertFalse(DB::table('close_friends')->where('friend_id', $stranger->id)->exists());
    }

    public function test_yourself_a_blocked_connection_and_an_inactive_connection_are_refused(): void
    {
        [$owner, $blocked, $suspended] = [$this->member(), $this->member(), $this->member(['status' => 'suspended'])];
        $this->connect($owner->id, $blocked->id);
        $this->connect($owner->id, $suspended->id);
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $blocked->id,
            'blocked_user_id' => $owner->id,
            'created_at' => now(),
        ]);
        $this->actAs($owner);

        $this->apiPost('/v2/stories/close-friends', ['friend_id' => $owner->id])->assertStatus(422);
        $this->apiPost('/v2/stories/close-friends', ['friend_id' => $blocked->id])->assertStatus(422);
        $this->apiPost('/v2/stories/close-friends', ['friend_id' => $suspended->id])->assertStatus(422);

        $this->assertSame(0, DB::table('close_friends')->where('user_id', $owner->id)->count());
    }

    public function test_a_connection_is_added_and_listed_without_a_surname(): void
    {
        [$owner, $friend] = [$this->member(), $this->member(['first_name' => 'Aoife', 'last_name' => 'Hiddensurname'])];
        $this->connect($friend->id, $owner->id);
        $this->actAs($owner);

        $this->apiPost('/v2/stories/close-friends', ['friend_id' => $friend->id])->assertStatus(200);

        $response = $this->apiGet('/v2/stories/close-friends');
        $response->assertStatus(200);
        $rows = $response->json('data');
        $this->assertCount(1, $rows);
        $this->assertSame((int) $friend->id, $rows[0]['friend_id']);
        $this->assertSame('Aoife', $rows[0]['first_name']);
        $this->assertArrayHasKey('name', $rows[0]);
        $this->assertArrayHasKey('avatar_url', $rows[0]);
        $this->assertArrayNotHasKey('last_name', $rows[0]);
        $this->assertStringNotContainsString('Hiddensurname', (string) $response->getContent());
    }

    public function test_the_list_drops_foreign_disconnected_and_inactive_rows_stored_before_the_fix(): void
    {
        $owner = $this->member();
        $good = $this->member();
        $notConnected = $this->member();
        $inactive = $this->member();
        $this->connect($owner->id, $good->id);
        $this->connect($owner->id, $inactive->id);
        $foreign = User::factory()->forTenant(999)->create(['status' => 'active', 'last_name' => 'Foreignsurname']);
        TenantContext::setById($this->testTenantId);

        foreach ([$good->id, $notConnected->id, $inactive->id, $foreign->id] as $friendId) {
            DB::table('close_friends')->insert([
                'user_id' => $owner->id,
                'friend_id' => $friendId,
                'tenant_id' => $this->testTenantId,
                'created_at' => now(),
            ]);
        }
        DB::table('users')->where('id', $inactive->id)->update(['status' => 'suspended']);
        $this->actAs($owner);

        $response = $this->apiGet('/v2/stories/close-friends')->assertStatus(200);

        $this->assertSame([(int) $good->id], array_column($response->json('data'), 'friend_id'));
        $this->assertStringNotContainsString('Foreignsurname', (string) $response->getContent());
    }

    // ------------------------------------------------------------------

    private function member(array $overrides = []): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active',
            'is_approved' => true,
        ], $overrides));
        TenantContext::setById($this->testTenantId);

        return $user;
    }

    private function connect(int $a, int $b): void
    {
        DB::table('connections')->insert([
            'tenant_id' => $this->testTenantId,
            'requester_id' => $a,
            'receiver_id' => $b,
            'status' => 'accepted',
            'created_at' => now(),
        ]);
    }

    private function actAs(User $user): void
    {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs($user, ['*']);
    }
}
