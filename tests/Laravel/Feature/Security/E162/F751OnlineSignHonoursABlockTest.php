<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E162;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\BlockUserService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-743 and F-751: two members with a block between them, whichever of them
 * made it, are not told that the other is online. An existing conversation
 * stays readable; only the sign goes, and it looks like somebody offline.
 */
final class F751OnlineSignHonoursABlockTest extends TestCase
{
    use DatabaseTransactions;

    private User $viewer;

    private User $other;

    private User $blockedByViewer;

    private User $blockedViewer;

    private int $group;

    protected function setUp(): void
    {
        parent::setUp();
        $this->app->instance('tenant.id', $this->testTenantId);
        [$this->viewer, $this->other, $this->blockedByViewer, $this->blockedViewer]
            = [$this->member(), $this->member(), $this->member(), $this->member()];
        $this->group = (int) DB::table('conversations')->insertGetId([
            'tenant_id' => $this->testTenantId, 'is_group' => 1, 'group_name' => 'Walkers',
            'created_by' => $this->viewer->id, 'created_at' => now(), 'updated_at' => now(),
        ]);
        foreach ([$this->viewer, $this->other, $this->blockedByViewer, $this->blockedViewer] as $person) {
            DB::table('conversation_participants')->insert([
                'tenant_id' => $this->testTenantId, 'conversation_id' => $this->group, 'user_id' => $person->id, 'role' => 'member', 'joined_at' => now(),
            ]);
            DB::table('user_presence')->insert([
                'user_id' => $person->id, 'tenant_id' => $this->testTenantId, 'status' => 'online',
                'custom_status' => 'At the allotment', 'last_seen_at' => now(), 'last_activity_at' => now(),
            ]);
            if ($person !== $this->viewer) {
                DB::table('messages')->insert([
                    'tenant_id' => $this->testTenantId, 'sender_id' => $person->id, 'receiver_id' => $this->viewer->id,
                    'subject' => '', 'body' => 'Hello', 'created_at' => now(),
                ]);
            }
        }
    }

    protected function tearDown(): void
    {
        foreach ([$this->viewer, $this->other, $this->blockedByViewer, $this->blockedViewer] as $person) {
            try {
                Redis::del("nexus:presence:{$this->testTenantId}:{$person->id}");
            } catch (\Throwable) {
                // No Redis on this machine: nothing was kept.
            }
        }
        parent::tearDown();
    }

    public function test_nobody_with_a_block_sees_the_other_online(): void
    {
        foreach ([$this->other, $this->blockedByViewer, $this->blockedViewer] as $person) {
            self::assertSame(array_fill(0, 4, true), $this->signs($this->viewer, $person), 'before any block');
        }

        BlockUserService::block($this->viewer->id, $this->blockedByViewer->id);
        BlockUserService::block($this->blockedViewer->id, $this->viewer->id);

        self::assertSame(array_fill(0, 4, true), $this->signs($this->viewer, $this->other), 'somebody else');
        foreach ([$this->blockedByViewer, $this->blockedViewer] as $person) {
            self::assertSame(array_fill(0, 4, false), $this->signs($this->viewer, $person));
            self::assertSame(array_fill(0, 4, false), $this->signs($person, $this->viewer), 'the other way round');
        }

        BlockUserService::unblock($this->viewer->id, $this->blockedByViewer->id);
        self::assertSame(array_fill(0, 4, true), $this->signs($this->viewer, $this->blockedByViewer), 'after unblocking');
    }

    public function test_the_answer_is_the_same_as_for_somebody_offline_and_own_status_stays(): void
    {
        BlockUserService::block($this->blockedViewer->id, $this->viewer->id);
        Sanctum::actingAs($this->viewer, ['*']);

        $nobody = $this->member();
        $answer = $this->apiGet("/v2/presence/users?user_ids={$this->blockedViewer->id},{$nobody->id},{$this->viewer->id}")->assertOk()->json('data');
        self::assertSame($answer[$nobody->id], $answer[$this->blockedViewer->id]);
        self::assertGreaterThan(
            array_search($this->blockedViewer->id, array_keys($answer), true),
            array_search($nobody->id, array_keys($answer), true),
            'the order is the same as without a block',
        );
        self::assertSame('At the allotment', $answer[$this->viewer->id]['custom_status']);
    }

    public function test_a_connection_left_behind_by_a_block_shows_no_sign_beside_the_feed(): void
    {
        foreach ([$this->other, $this->blockedViewer] as $friend) {
            if ($friend === $this->blockedViewer) {
                BlockUserService::block($friend->id, $this->viewer->id);
            }
            // Blocking ends a connection; this one was written afterwards.
            DB::table('connections')->insert([
                'tenant_id' => $this->testTenantId, 'requester_id' => $friend->id, 'receiver_id' => $this->viewer->id,
                'status' => 'accepted', 'created_at' => now(),
            ]);
        }
        Sanctum::actingAs($this->viewer, ['*']);
        $friends = collect($this->apiGet('/v2/feed/sidebar')->assertOk()->json('data.friends'))->keyBy('id');

        self::assertTrue($friends[$this->other->id]['is_online']);
        self::assertFalse($friends[$this->blockedViewer->id]['is_online']);
        self::assertFalse($friends[$this->blockedViewer->id]['is_recent']);
    }

    public function test_a_supporter_reading_a_members_conversations_sees_no_sign_across_their_own_block(): void
    {
        $supporter = $this->member();
        DB::table('account_relationships')->insert([
            'tenant_id' => $this->testTenantId, 'parent_user_id' => $supporter->id, 'child_user_id' => $this->viewer->id,
            'relationship_type' => 'carer', 'status' => 'active',
            'permissions' => json_encode(['tiers' => ['activity' => 'assist', 'messages' => 'assist']]),
            'approved_at' => now(), 'message_access_granted_at' => now(), 'created_at' => now(), 'updated_at' => now(),
        ]);
        BlockUserService::block($this->blockedViewer->id, $supporter->id);
        Sanctum::actingAs($supporter, ['*']);

        $rows = collect($this->apiGet("/v2/users/me/sub-accounts/{$this->viewer->id}/messages?purpose=check")
            ->assertOk()->json('data.conversations'))->keyBy('partner_id');

        self::assertTrue($rows[$this->other->id]['other_user']['is_online']);
        self::assertFalse($rows[$this->blockedViewer->id]['other_user']['is_online'], 'the conversation stays, the sign goes');
    }

    /** @return list<bool> inbox, conversation, group chat, presence address */
    private function signs(User $viewer, User $person): array
    {
        Sanctum::actingAs($viewer, ['*']);
        $inbox = collect($this->apiGet('/v2/messages')->assertOk()->json('data'))->keyBy('partner_id');
        $group = collect($this->apiGet("/v2/conversations/{$this->group}/participants")->assertOk()->json('data'))->keyBy('id');

        return [
            $inbox[$person->id]['other_user']['is_online'],
            $this->apiGet("/v2/messages/{$person->id}")->assertOk()->json('meta.conversation.other_user.is_online'),
            $group[$person->id]['is_online'],
            $this->apiGet("/v2/presence/users?user_ids={$person->id}")->assertOk()->json("data.{$person->id}.status") === 'online',
        ];
    }

    private function member(): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(['role' => 'member', 'status' => 'active', 'is_approved' => true]);
        DB::table('users')->where('id', $user->id)->update(['last_active_at' => now()]);
        TenantContext::setById($this->testTenantId);

        return $user;
    }
}
