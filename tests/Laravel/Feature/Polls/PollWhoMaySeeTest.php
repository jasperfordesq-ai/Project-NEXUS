<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Services\BlockUserService;
use App\Services\ContentModerationService;
use App\Services\ExploreService;
use App\Services\PollService;
use App\Support\FeedItemTables;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;

/** Group privacy and moderation hold on every path that can reach a poll. */
final class PollWhoMaySeeTest extends PollTestCase
{
    public function test_losing_the_feed_row_does_not_open_a_private_groups_poll(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner, ['group_id' => $this->privateGroup($owner), 'category' => 'Secret topic']);
        DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $pollId)->delete();

        $outsider = $this->signIn();

        $this->apiGet("/v2/polls/{$pollId}")->assertNotFound();
        $this->apiGet("/v2/feed/polls/{$pollId}")->assertNotFound();
        $this->assertNotContains($pollId, $this->listed());
        $this->assertNotContains('Secret topic', $this->apiGet('/v2/polls/categories')->json('data'));
        $this->assertFalse(FeedItemTables::canView('poll', $pollId, (int) $outsider->id));
        $this->apiPost("/v2/polls/{$pollId}/vote", ['option_id' => $this->optionIds($pollId)[0]])->assertNotFound();
        $this->assertSame(0, DB::table('poll_votes')->where('poll_id', $pollId)->count());

        $this->signIn($owner);
        $this->assertContains($pollId, $this->listed());
        $this->assertContains('Secret topic', $this->apiGet('/v2/polls/categories')->json('data'));
    }

    /** Written by the previous version: the group is on the feed row only. */
    public function test_an_older_poll_still_takes_its_group_from_the_feed_row(): void
    {
        $owner = $this->member();
        $groupId = $this->privateGroup($owner);
        $pollId = $this->poll($owner, ['group_id' => $groupId]);
        DB::table('polls')->where('id', $pollId)->update(['group_id' => null]);

        $this->signIn();
        $this->apiGet("/v2/polls/{$pollId}")->assertNotFound();
        $this->assertNotContains($pollId, $this->listed());

        $this->signIn($owner);
        $this->apiGet("/v2/polls/{$pollId}")->assertOk()->assertJsonPath('data.group_id', $groupId);
    }

    /** The list is cached once for everybody, so a group poll must never be in it. */
    public function test_explore_shows_only_open_visible_community_polls_and_counts_rankings(): void
    {
        DB::table('polls')->where('tenant_id', $this->testTenantId)->delete();
        $owner = $this->member();
        $group = $this->poll($owner, ['group_id' => $this->privateGroup($owner)]);
        $hidden = $this->poll($owner);
        DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $hidden)->update(['is_hidden' => 1]);
        $closed = $this->poll($owner);
        PollService::closePoll($closed, (int) $owner->id);
        $ranked = $this->poll($owner, ['poll_type' => 'ranked']);
        $this->rank($ranked, [0, 1]);

        $polls = fn (): array => array_column(app(ExploreService::class)->getExploreData($this->testTenantId)['active_polls'], 'vote_count', 'id');

        $this->assertSame([$ranked => 1], $polls());
        $this->assertNotContains($group, array_keys($polls()));

        // Closing drops the cached list at once.
        PollService::closePoll($ranked, (int) $owner->id);
        $this->assertSame([], $polls());
    }

    public function test_a_poll_hidden_by_staff_is_gone_for_members_and_takes_no_votes(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner);
        $optionId = $this->optionIds($pollId)[0];
        DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $pollId)
            ->update(['is_hidden' => 1, 'is_visible' => 0]);

        $this->signIn();
        $this->apiGet("/v2/polls/{$pollId}")->assertNotFound();
        $this->apiGet("/v2/feed/polls/{$pollId}")->assertNotFound();
        $this->assertNotContains($pollId, $this->listed());
        $this->apiPost("/v2/polls/{$pollId}/vote", ['option_id' => $optionId])->assertNotFound();

        foreach ([$owner, $this->member(['role' => 'admin']), $this->member(['role' => 'broker'])] as $allowed) {
            Sanctum::actingAs($allowed, ['*']);
            $this->apiGet("/v2/polls/{$pollId}")->assertOk()->assertJsonPath('data.is_hidden', true);
            $this->apiPost("/v2/polls/{$pollId}/vote", ['option_id' => $optionId])
                ->assertStatus(409)->assertJsonPath('errors.0.code', 'POLL_HIDDEN');
        }
        $this->assertSame(0, DB::table('poll_votes')->where('poll_id', $pollId)->count());
    }

    public function test_lists_leave_out_polls_by_blocked_members_both_ways(): void
    {
        $viewer = $this->member();
        $blocked = $this->member();
        $blocker = $this->member();
        BlockUserService::block((int) $viewer->id, (int) $blocked->id);
        BlockUserService::block((int) $blocker->id, (int) $viewer->id);
        $hidden = [$this->poll($blocked), $this->poll($blocker)];
        $shown = $this->poll($this->member());

        $this->signIn($viewer);

        $listed = $this->listed();
        $this->assertContains($shown, $listed);
        $this->assertSame([], array_intersect($hidden, $listed));
    }

    public function test_a_spam_poll_waits_for_a_moderator_who_can_release_it(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner, ['description' => $this->spam()]);

        $this->signIn();
        $this->apiGet("/v2/polls/{$pollId}")->assertNotFound();

        $item = DB::table('content_moderation_queue')->where('content_type', 'poll')->where('content_id', $pollId)->first();
        $this->assertNotNull($item);
        $this->assertSame('flagged', $item->status);
        $this->assertSame((int) $owner->id, (int) $item->author_id);

        ContentModerationService::review((int) $item->id, $this->testTenantId, (int) $this->member(['role' => 'admin'])->id, 'approved');
        $this->apiGet("/v2/polls/{$pollId}")->assertOk();
    }

    public function test_an_edit_cannot_slip_spam_past_the_check(): void
    {
        $owner = $this->signIn();
        $pollId = $this->poll($owner);
        $this->apiPut("/v2/polls/{$pollId}", ['description' => $this->spam()])->assertOk();

        $this->signIn();
        $this->apiGet("/v2/polls/{$pollId}")->assertNotFound();
    }

    private function spam(): string
    {
        foreach (['Buy viagra now', 'casino bonus free money click here', 'http://a.com http://b.com http://c.com http://d.com http://e.com http://f.com', 'FREE BITCOIN!!! CLICK HERE!!! WIN $$$'] as $text) {
            if (ContentModerationService::detectSpam($text)) {
                return $text;
            }
        }
        $this->fail('No sample matches the spam patterns.');
    }
}
