<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Models\User;
use App\Services\MemberDataExportService;
use Illuminate\Support\Facades\DB;

final class PollStaffTest extends PollTestCase
{
    private function admin(): User
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active']);

        return $this->signIn($admin);
    }

    /** A poll with a vote, a ranking, a reaction, a comment with a reply, and a hide. */
    private function busyPoll(User $owner): int
    {
        $pollId = $this->poll($owner);
        $member = $this->member();
        $scope = ['tenant_id' => $this->testTenantId, 'user_id' => $member->id];
        DB::table('poll_votes')->insert($scope + ['poll_id' => $pollId, 'option_id' => $this->optionIds($pollId)[0]]);
        $this->rank($pollId, [0, 1], $member);
        DB::table('feed_hidden')->insert($scope + ['target_type' => 'poll', 'target_id' => $pollId]);
        DB::table('reactions')->insert($scope + ['target_type' => 'poll', 'target_id' => $pollId, 'emoji' => 'like']);
        $commentId = DB::table('comments')->insertGetId($scope + ['target_type' => 'poll', 'target_id' => $pollId, 'content' => 'Tea']);
        DB::table('comments')->insert($scope + ['target_type' => 'poll', 'target_id' => $pollId, 'parent_id' => $commentId, 'content' => 'Reply']);

        return $pollId;
    }

    private function assertGone(int $pollId): void
    {
        $left = ['polls' => DB::table('polls')->where('id', $pollId)->count()];
        foreach (['poll_options', 'poll_votes', 'poll_rankings'] as $table) {
            $left[$table] = DB::table($table)->where('poll_id', $pollId)->count();
        }
        foreach (['reactions', 'comments', 'feed_hidden'] as $table) {
            $left[$table] = DB::table($table)->where('target_type', 'poll')->where('target_id', $pollId)->count();
        }
        $left['feed_activity'] = DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $pollId)->count();

        $this->assertSame([], array_filter($left));
    }

    public function test_the_list_searches_filters_counts_and_pages(): void
    {
        $owner = $this->member(['first_name' => 'Zebedee', 'last_name' => 'Quill']);
        $groupId = $this->privateGroup($owner);
        $inGroup = $this->poll($owner, ['question' => 'Zzgroup lunch 100%', 'group_id' => $groupId]);
        $hidden = $this->poll($owner, ['question' => 'Zzhidden']);
        DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $hidden)->update(['is_hidden' => 1]);
        $ranked = $this->poll($owner, ['question' => 'Zzranked', 'poll_type' => 'ranked']);
        $this->rank($ranked, [0, 1, 2]);
        $this->rank($ranked, [1]);
        $this->end($ranked);
        $this->poll($this->member(), ['question' => 'Another matter']);
        $this->admin();

        $rows = $this->apiGet('/v2/admin/polls?search=Zebedee%20Quill')->assertOk();
        $this->assertSame([$ranked, $hidden, $inGroup], array_column($rows->json('data'), 'id'));
        $this->assertSame(3, $rows->json('meta.total'));
        $first = $rows->json('data.0');
        $this->assertSame([2, 3, 'closed'], [$first['votes_count'], $first['options_count'], $first['status']]);
        $this->assertSame(DB::table('groups')->where('id', $groupId)->value('name'), $rows->json('data.2.group_name'));

        $ids = fn (string $query): array => array_column($this->apiGet('/v2/admin/polls?' . $query)->assertOk()->json('data'), 'id');
        $this->assertSame([$inGroup], $ids('search=' . urlencode('100%')));
        $this->assertSame([$hidden], $ids('search=Zz&status=hidden'));
        $this->assertSame([$ranked], $ids('search=Zz&status=closed'));
        $this->assertSame([$hidden, $inGroup], $ids('search=Zz&status=open'));
        $this->assertSame([$inGroup], $ids('search=Zz&limit=2&page=2'));
    }

    public function test_staff_can_open_close_and_delete_another_members_group_poll(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner, ['group_id' => $this->privateGroup($owner)]);
        $broker = $this->signIn($this->member(['role' => 'broker']));

        $this->apiGet("/v2/admin/polls/{$pollId}")->assertOk()->assertJsonPath('data.id', $pollId);
        $this->apiPost("/v2/admin/polls/{$pollId}/close")->assertOk()->assertJsonPath('data.status', 'closed');
        $this->apiPost("/v2/admin/polls/{$pollId}/close")->assertOk();
        $this->assertSame((int) $broker->id, (int) DB::table('polls')->where('id', $pollId)->value('closed_by'));
        $this->apiDelete("/v2/admin/polls/{$pollId}")->assertOk();

        $this->assertGone($pollId);
        $this->assertSame(['close_poll', 'delete_poll'], DB::table('activity_log')->where('user_id', $broker->id)
            ->whereIn('action', ['close_poll', 'delete_poll'])->orderBy('id')->pluck('action')->all());
    }

    public function test_a_broker_may_not_close_or_delete_their_own_poll_but_an_admin_may(): void
    {
        $broker = $this->signIn($this->member(['role' => 'broker']));
        $pollId = $this->poll($broker);
        $this->apiPost("/v2/admin/polls/{$pollId}/close")->assertForbidden();
        $this->apiDelete("/v2/admin/polls/{$pollId}")->assertForbidden();
        $this->assertSame(1, (int) DB::table('polls')->where('id', $pollId)->value('is_active'));

        $own = $this->poll($this->admin());
        $this->apiDelete("/v2/admin/polls/{$own}")->assertOk();
    }

    public function test_an_admin_deleting_a_members_poll_clears_every_table(): void
    {
        $pollId = $this->busyPoll($this->member());
        $this->admin();

        $this->apiDelete("/v2/admin/polls/{$pollId}")->assertOk();

        $this->assertGone($pollId);
    }

    public function test_members_and_other_communities_are_kept_out(): void
    {
        $pollId = $this->poll($this->member());
        $this->signIn();
        $this->apiGet('/v2/admin/polls')->assertForbidden();
        $this->apiDelete("/v2/admin/polls/{$pollId}")->assertForbidden();

        $otherTenant = (int) DB::table('tenants')->where('id', '!=', $this->testTenantId)->value('id');
        DB::table('polls')->where('id', $pollId)->update(['tenant_id' => $otherTenant]);
        $this->admin();
        $this->apiGet("/v2/admin/polls/{$pollId}")->assertNotFound();
        $this->apiPost("/v2/admin/polls/{$pollId}/close")->assertNotFound();
        $this->apiDelete("/v2/admin/polls/{$pollId}")->assertNotFound();
        $this->assertSame(1, DB::table('polls')->where('id', $pollId)->count());
    }

    public function test_deleting_a_poll_in_feed_moderation_deletes_the_poll(): void
    {
        $pollId = $this->busyPoll($this->member());
        $this->admin();

        $this->apiDelete("/v2/admin/feed/posts/{$pollId}?type=poll")->assertOk();

        $this->assertGone($pollId);
    }

    public function test_hiding_a_poll_in_feed_moderation_hides_it_everywhere_and_stops_votes(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner);
        $this->admin();
        \Illuminate\Support\Facades\Cache::put("nexus:explore:{$this->testTenantId}:active_polls", ['stale'], 600);

        $this->apiPost("/v2/admin/feed/posts/{$pollId}/hide", ['type' => 'poll'])->assertOk();

        $this->assertNull(\Illuminate\Support\Facades\Cache::get("nexus:explore:{$this->testTenantId}:active_polls"));
        $this->signIn();
        $this->apiGet("/v2/polls/{$pollId}")->assertNotFound();
        $this->apiPost("/v2/polls/{$pollId}/vote", ['option_id' => $this->optionIds($pollId)[0]])->assertNotFound();
        $this->signIn($owner);
        $this->apiGet("/v2/polls/{$pollId}")->assertOk()->assertJsonPath('data.is_hidden', true);
    }

    public function test_the_data_export_holds_own_polls_votes_and_rankings_only(): void
    {
        $member = $this->member();
        $own = $this->poll($member, ['question' => 'Mine']);
        $this->rank($own, [0]);
        $voted = $this->poll($this->member(), ['question' => 'Voted']);
        $ranked = $this->poll($this->member(), ['question' => 'Ranked', 'poll_type' => 'ranked']);
        DB::table('poll_votes')->insert([
            'tenant_id' => $this->testTenantId, 'poll_id' => $voted, 'user_id' => $member->id, 'option_id' => $this->optionIds($voted)[1],
        ]);
        $this->rank($ranked, [2, 0], $member);

        $polls = app(MemberDataExportService::class)->buildArchive((int) $member->id)['polls'];

        $this->assertSame([$own], array_column($polls['created'], 'id'));
        $this->assertSame(['Tea', 'Coffee', 'Water'], $polls['created'][0]['options']);
        $this->assertSame([[$voted, 'Voted', 'Coffee']], array_map(static fn (array $v): array => [$v['poll_id'], $v['question'], $v['choice']], $polls['votes']));
        $this->assertSame([['Water', 1], ['Tea', 2]], array_map(static fn (array $r): array => [$r['choice'], $r['rank']], $polls['rankings']));
    }

    public function test_an_event_editor_keeps_linked_polls_and_adds_only_their_own(): void
    {
        $admin = $this->admin();
        $organiser = $this->member();
        $eventId = (int) DB::table('events')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $organiser->id, 'title' => 'Fair', 'description' => 'A fair for everyone.',
            'location' => 'Hall', 'start_time' => now()->addWeek(), 'end_time' => now()->addWeek()->addHour(), 'created_at' => now(),
            'status' => 'active', 'publication_status' => 'published', 'operational_status' => 'scheduled',
        ]);
        $linked = $this->poll($organiser);
        DB::table('polls')->where('id', $linked)->update(['event_id' => $eventId]);
        $own = $this->poll($admin);
        $dropped = $this->poll($admin);
        DB::table('polls')->where('id', $dropped)->update(['event_id' => $eventId]);
        $foreign = $this->poll($this->member());
        $eventOf = static fn (int $id) => DB::table('polls')->where('id', $id)->value('event_id');

        $this->apiPut("/v2/events/{$eventId}", ['title' => 'Big fair', 'poll_ids' => [$linked, $own]])->assertOk();
        $this->assertSame([$eventId, $eventId, null], [$eventOf($linked), $eventOf($own), $eventOf($dropped)]);

        $this->apiPut("/v2/events/{$eventId}", ['title' => 'Bigger fair', 'poll_ids' => [$linked, $own, $foreign]])->assertForbidden();
        $this->assertNull($eventOf($foreign));
    }
}
