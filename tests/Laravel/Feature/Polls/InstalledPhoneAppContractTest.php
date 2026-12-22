<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Services\PollService;

/**
 * Phone apps already installed (1.14 and earlier) keep calling this server. They read
 * `is_active`, not `status`, to decide whether a poll takes votes, and count a ranked poll
 * as answered only when `user_rankings` is filled.
 */
class InstalledPhoneAppContractTest extends PollTestCase
{
    public function test_a_vote_from_an_installed_app_gets_the_fields_its_card_reads(): void
    {
        $pollId = $this->poll($this->member());
        [$choice] = $this->optionIds($pollId);
        $this->signIn();

        $poll = $this->apiPost("/v2/feed/polls/{$pollId}/vote", ['option_id' => $choice])->assertOk()->json('data');

        $this->assertSame($pollId, $poll['id']);
        $this->assertSame($choice, $poll['user_vote_option_id']);
        $this->assertTrue($poll['is_active']);
        $this->assertSame('standard', $poll['poll_type']);
        $this->assertCount(3, $poll['options']);
        foreach ($poll['options'] as $option) {
            $this->assertIsInt($option['id']);
            $this->assertIsString($option['text']);
            $this->assertArrayHasKey('vote_count', $option);
            $this->assertArrayHasKey('percentage', $option);
        }
    }

    public function test_a_ranking_from_an_installed_app_is_shown_as_answered(): void
    {
        $pollId = $this->poll($this->member(), ['poll_type' => 'ranked']);
        [$a, $b, $c] = $this->optionIds($pollId);
        $this->signIn();

        $reply = $this->apiPost("/v2/polls/{$pollId}/rank", ['rankings' => [
            ['option_id' => $b, 'rank' => 1], ['option_id' => $a, 'rank' => 2], ['option_id' => $c, 'rank' => 3],
        ]])->assertOk()->json('data');

        $this->assertSame('ranked', $reply['poll']['poll_type']);
        $this->assertSame([$b, $a, $c], array_column($reply['poll']['user_rankings'], 'option_id'));
        $this->assertFalse($reply['results_visible']);
        $this->assertNull($reply['ranked_results']);

        $this->end($pollId);
        $closed = $this->apiGet("/v2/polls/{$pollId}/ranked-results")->assertOk()->json('data');
        $this->assertSame(1, $closed['ranked_results']['total_voters']);
        foreach ($closed['ranked_results']['results'] as $row) {
            $this->assertIsInt($row['option_id']);
            $this->assertIsString($row['text']);
            $this->assertIsInt($row['votes']);
        }
    }

    public function test_the_feed_says_an_ended_poll_is_not_active(): void
    {
        $pollId = $this->poll($this->member());
        $viewer = $this->signIn();
        $this->assertTrue(PollService::forFeed([$pollId], (int) $viewer->id)[$pollId]['is_active']);

        $this->end($pollId);
        $this->assertFalse(PollService::forFeed([$pollId], (int) $viewer->id)[$pollId]['is_active']);
    }

    public function test_the_date_part_of_the_end_date_is_the_communitys_own_day(): void
    {
        $this->timezone('America/New_York');
        $day = now('America/New_York')->addDays(10)->toDateString();
        $pollId = $this->poll($this->member(), ['expires_at' => $day]);
        $this->signIn();

        // Edit forms take the day from the text. 23:59:59 there is the next day in UTC.
        $this->assertStringStartsWith($day, (string) $this->apiGet("/v2/polls/{$pollId}")->assertOk()->json('data.expires_at'));
    }
}
