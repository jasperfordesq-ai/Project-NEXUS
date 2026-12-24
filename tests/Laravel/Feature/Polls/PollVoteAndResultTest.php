<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Models\User;
use App\Services\PollService;
use Illuminate\Support\Facades\DB;

final class PollVoteAndResultTest extends PollTestCase
{
    public function test_each_refused_vote_has_its_own_code_and_message(): void
    {
        $owner = $this->member();
        $standard = $this->poll($owner);
        $ranked = $this->poll($owner, ['poll_type' => 'ranked']);
        $foreign = $this->optionIds($this->poll($owner))[0];
        [$first, $second] = $this->optionIds($standard);
        $this->signIn();

        foreach (['polls', 'feed/polls'] as $base) {
            $this->refused("/v2/{$base}/{$standard}/vote", ['option_id' => $foreign], 422, 'INVALID_OPTION', 'poll_invalid_option');
            $this->refused("/v2/{$base}/{$ranked}/vote", ['option_id' => $first], 422, 'POLL_IS_RANKED', 'poll_is_ranked');
        }
        $this->apiPost("/v2/polls/{$standard}/vote", ['option_id' => $first])->assertOk();
        foreach (['polls', 'feed/polls'] as $base) {
            $this->refused("/v2/{$base}/{$standard}/vote", ['option_id' => $second], 409, 'ALREADY_VOTED', 'poll_already_voted');
        }
        $this->end($standard);
        $this->signIn();
        foreach (['polls', 'feed/polls'] as $base) {
            $this->refused("/v2/{$base}/{$standard}/vote", ['option_id' => $first], 409, 'POLL_CLOSED', 'poll_closed');
        }
    }

    public function test_a_bad_ballot_is_not_called_already_ranked(): void
    {
        $pollId = $this->poll($this->member(), ['poll_type' => 'ranked']);
        [$a, $b, $c] = $this->optionIds($pollId);
        $this->signIn();
        $url = "/v2/polls/{$pollId}/rank";

        foreach ([
            'plain ids' => [$a, $b, $c],
            'gap' => [['option_id' => $a, 'rank' => 1], ['option_id' => $b, 'rank' => 3]],
            'starts at two' => [['option_id' => $a, 'rank' => 2]],
            'same rank' => [['option_id' => $a, 'rank' => 1], ['option_id' => $b, 'rank' => 1]],
            'same option' => [['option_id' => $a, 'rank' => 1], ['option_id' => $a, 'rank' => 2]],
            'unknown option' => [['option_id' => 999999999, 'rank' => 1]],
        ] as $case => $ballot) {
            $this->refused($url, ['rankings' => $ballot], 422, 'INVALID_RANKING', 'poll_invalid_ranking', $case);
        }
        $this->assertSame(0, DB::table('poll_rankings')->where('poll_id', $pollId)->count());

        // One choice is a valid ballot.
        $this->apiPost($url, ['rankings' => [['option_id' => $c, 'rank' => 1]]])->assertOk()
            ->assertJsonPath('data.poll.has_voted', true)
            ->assertJsonPath('data.poll.user_rankings', [['option_id' => $c, 'rank' => 1]]);
        $this->refused($url, ['rankings' => [['option_id' => $a, 'rank' => 1]]], 409, 'ALREADY_VOTED', 'poll_already_ranked');

        PollService::closePoll($pollId, 1);
        $this->signIn();
        $this->refused($url, ['rankings' => [['option_id' => $a, 'rank' => 1]]], 409, 'POLL_CLOSED', 'poll_closed');
    }

    public function test_the_creator_can_vote_but_earns_no_points_for_it(): void
    {
        $owner = $this->signIn();
        $standard = $this->poll($owner);
        $ranked = $this->poll($owner, ['poll_type' => 'ranked']);

        $this->apiPost("/v2/polls/{$standard}/vote", ['option_id' => $this->optionIds($standard)[0]])->assertOk();
        $this->apiPost("/v2/polls/{$ranked}/rank", ['rankings' => [['option_id' => $this->optionIds($ranked)[0], 'rank' => 1]]])->assertOk();

        $xp = fn (int $userId): int => DB::table('user_xp_log')->where('user_id', $userId)->where('action', 'vote_poll')->count();
        $this->assertSame(0, $xp((int) $owner->id));

        $voter = $this->signIn();
        $this->apiPost("/v2/polls/{$ranked}/rank", ['rankings' => [['option_id' => $this->optionIds($ranked)[0], 'rank' => 1]]])->assertOk();
        $this->assertSame(1, $xp((int) $voter->id));
    }

    public function test_an_open_poll_shows_how_many_voted_but_not_for_what(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner);
        $rankedId = $this->poll($owner, ['poll_type' => 'ranked']);
        PollService::vote($pollId, $this->optionIds($pollId)[1], (int) $this->member()->id);
        $this->rank($rankedId, [2, 0]);

        $this->signIn();
        foreach ([$pollId, $rankedId] as $id) {
            foreach (["/v2/polls/{$id}", "/v2/feed/polls/{$id}"] as $url) {
                $this->apiGet($url)->assertOk()
                    ->assertJsonPath('data.results_visible', false)
                    ->assertJsonPath('data.total_votes', 1)
                    ->assertJsonPath('data.options.1.vote_count', null)
                    ->assertJsonPath('data.options.1.percentage', null)
                    ->assertJsonPath('data.ranked_result', null);
            }
        }
        $feed = collect($this->apiGet('/v2/feed?type=polls&mode=chronological')->assertOk()->json('data'))->keyBy('id');
        foreach ([$pollId, $rankedId] as $id) {
            $this->assertSame(1, $feed[$id]['poll_data']['total_votes']);
            $this->assertFalse($feed[$id]['poll_data']['results_visible']);
            $this->assertNull($feed[$id]['poll_data']['options'][1]['vote_count']);
        }
    }

    /** Tea leads on first choices; Coffee wins once Water's ballots move. */
    public function test_a_closed_ranked_poll_tells_every_client_the_same_result(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner, ['poll_type' => 'ranked']);
        foreach ([[0], [0], [0], [0], [1, 0], [1, 0], [1, 0], [2, 1], [2, 1]] as $order) {
            $this->rank($pollId, $order);
        }
        $this->end($pollId);
        $this->signIn();

        $poll = $this->apiGet("/v2/polls/{$pollId}")->assertOk()
            ->assertJsonPath('data.total_votes', 9)
            ->assertJsonPath('data.options.0.vote_count', 4)
            ->assertJsonPath('data.options.0.percentage', 44.4)
            ->assertJsonPath('data.ranked_result.winner.text', 'Coffee')
            ->assertJsonPath('data.ranked_result.rounds.0.eliminated.0.text', 'Water')
            ->json('data');
        $this->assertSame($poll['ranked_result'], $this->apiGet("/v2/polls/{$pollId}/ranked-results")->json('data.ranked_results'));
        $feed = collect($this->apiGet('/v2/feed?type=polls&mode=chronological')->json('data'))->firstWhere('id', $pollId);
        $this->assertSame($poll['ranked_result'], $feed['poll_data']['ranked_result']);

        $this->signIn($owner);
        $csv = (string) $this->apiGet("/v2/polls/{$pollId}/export")->assertOk()->getContent();
        $this->assertStringContainsString(__('api.poll_export_winner', ['option' => 'Coffee']), $csv);
        $this->assertStringContainsString('1,"Water",2,"' . __('api.poll_export_eliminated') . '"', $csv);
        $this->assertStringContainsString('2,"Coffee",5,""', $csv);
    }

    /** 23 of 80 is exactly 28.75%; the computer holds 28.74999…, which PHP 8.5 rounds down. */
    public function test_a_share_that_ends_in_an_exact_half_rounds_up(): void
    {
        $owner = $this->member();
        $members = User::factory()->count(79)->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true])->all();
        $pollId = $this->poll($owner, ['group_id' => $this->privateGroup($owner, $members)]);
        [$tea, $coffee] = $this->optionIds($pollId);
        $vote = fn (array $voters, int $option): bool => DB::table('poll_votes')->insert(array_map(fn (User $voter): array => [
            'tenant_id' => $this->testTenantId, 'poll_id' => $pollId, 'option_id' => $option, 'user_id' => $voter->id, 'created_at' => now(),
        ], $voters));
        $this->signIn($owner);

        $vote(array_slice($members, 0, 23), $tea);
        $this->apiGet("/v2/polls/{$pollId}")->assertJsonPath('data.turnout_percentage', 28.8);
        $vote([$owner, ...array_slice($members, 23)], $coffee);
        $this->end($pollId);
        $this->apiGet("/v2/polls/{$pollId}")->assertJsonPath('data.total_votes', 80)->assertJsonPath('data.options.0.percentage', 28.8);
    }

    public function test_turnout_counts_active_members_of_the_community_or_the_group(): void
    {
        $owner = $this->member();
        $members = [$this->member(), $this->member(), $this->member(['status' => 'suspended'])];
        $pollId = $this->poll($owner, ['group_id' => $this->privateGroup($owner, $members)]);
        PollService::vote($pollId, $this->optionIds($pollId)[0], (int) $members[0]->id);
        $this->signIn($owner);

        $this->apiGet("/v2/polls/{$pollId}")
            ->assertJsonPath('data.eligible_voters', 3)
            ->assertJsonPath('data.turnout_percentage', 33.3)
            ->assertJsonPath('data.can_edit_options', false)
            ->assertJsonPath('data.can_close', true);

        $everyone = DB::table('users')->where('tenant_id', $this->testTenantId)->where('status', 'active')->where('is_approved', 1)->count();
        $this->apiGet('/v2/polls/' . $this->poll($owner))
            ->assertJsonPath('data.eligible_voters', $everyone)
            ->assertJsonPath('data.can_edit_options', true);
    }

    public function test_lists_follow_open_closed_and_mine(): void
    {
        $owner = $this->signIn();
        $open = $this->poll($owner);
        $ended = $this->poll($owner);
        $this->end($ended);
        $stopped = $this->poll($owner);
        PollService::closePoll($stopped, (int) $owner->id);
        $others = $this->poll($this->member());

        $default = $this->listed();
        $this->assertContains($open, $default);
        $this->assertSame([], array_intersect([$ended, $stopped], $default));
        $closed = $this->listed('&status=closed');
        $this->assertNotContains($open, $closed);
        $this->assertCount(2, array_intersect([$ended, $stopped], $closed));
        $this->assertCount(4, array_intersect([$open, $ended, $stopped, $others], $this->listed('&status=all')));
        $this->assertSame([$stopped, $ended, $open], $this->listed('&mine=1'));
        $this->assertSame([$open], $this->listed('&mine=1&status=open'));

        $page = $this->apiGet('/v2/polls?mine=1&limit=2')->assertOk()->assertJsonPath('meta.has_more', true);
        $this->assertSame([$stopped, $ended], array_column($page->json('data'), 'id'));
        $next = $this->apiGet('/v2/polls?mine=1&limit=2&cursor=' . urlencode($page->json('meta.cursor')))->assertOk();
        $this->assertSame([$open], array_column($next->json('data'), 'id'));
    }

    public function test_the_list_carries_comments_and_likes(): void
    {
        $viewer = $this->signIn();
        $pollId = $this->poll($this->member());
        DB::table('comments')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $viewer->id, 'target_type' => 'poll', 'target_id' => $pollId, 'content' => 'x']);
        DB::table('reactions')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $viewer->id, 'target_type' => 'poll', 'target_id' => $pollId, 'emoji' => 'love']);

        $poll = collect($this->apiGet('/v2/polls')->json('data'))->firstWhere('id', $pollId);
        $this->assertSame([1, 1, true], [$poll['comments_count'], $poll['likes_count'], $poll['is_liked']]);
    }

    /** One list request used about nine queries per poll. */
    public function test_a_page_of_twenty_polls_takes_a_fixed_number_of_queries(): void
    {
        $owner = $this->member();
        $viewer = $this->member();
        $groupId = $this->privateGroup($owner, [$viewer]);
        for ($i = 0; $i < 20; $i++) {
            $pollId = $this->poll($owner, ['poll_type' => $i % 2 ? 'ranked' : 'standard', 'group_id' => $i % 3 ? null : $groupId]);
            if ($i % 4 === 1) {
                $this->rank($pollId, [0, 1]);
            }
        }
        $this->signIn($viewer);

        $this->listed();
        DB::enableQueryLog();
        $polls = $this->apiGet('/v2/polls?per_page=20&status=all')->assertOk()->json('data');
        $queries = array_column(DB::getQueryLog(), 'query');
        DB::disableQueryLog();

        $this->assertCount(20, $polls);
        // About ten of these run before the controller, on every request.
        $this->assertLessThanOrEqual(30, count($queries), implode("\n", $queries));
    }

    public function test_the_old_vote_address_is_gone(): void
    {
        $this->signIn();
        $this->apiPost('/polls/vote', ['poll_id' => 1, 'option_id' => 1])->assertNotFound();
    }

    /** @param array<string, mixed> $body */
    private function refused(string $url, array $body, int $status, string $code, string $message, string $case = ''): void
    {
        $response = $this->apiPost($url, $body);
        $this->assertSame(
            [$status, $code, __("api.{$message}")],
            [$response->status(), $response->json('errors.0.code'), $response->json('errors.0.message')],
            "{$url} {$case}",
        );
    }
}
