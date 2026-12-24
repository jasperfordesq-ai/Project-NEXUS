<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Services;

use App\Services\PollRankingService;
use PHPUnit\Framework\TestCase;

/** The instant-runoff count itself, without a database. */
final class PollRankedCountTest extends TestCase
{
    private const OPTIONS = [1 => 'A', 2 => 'B', 3 => 'C', 4 => 'D'];

    public function test_no_ballots_is_no_result(): void
    {
        $result = PollRankingService::count(self::OPTIONS, []);

        $this->assertSame(0, $result['total_voters']);
        $this->assertCount(4, $result['results']);
        $this->assertSame([], $result['rounds']);
        $this->assertNull($result['winner']);
        $this->assertFalse($result['is_tie']);
    }

    public function test_a_first_round_majority_wins_at_once(): void
    {
        $result = $this->tally(['A', 'A B', 'B']);

        $this->assertSame('A', $result['winner']['text']);
        $this->assertCount(1, $result['rounds']);
        $this->assertSame([], $result['rounds'][0]['eliminated']);
        $this->assertSame(66.7, $result['results'][0]['percentage']);
    }

    /** 23 of 80 is exactly 28.75%. */
    public function test_a_share_that_ends_in_an_exact_half_rounds_up(): void
    {
        $result = $this->tally([...array_fill(0, 23, 'A'), ...array_fill(0, 57, 'B')]);

        $this->assertSame(['B' => 71.3, 'A' => 28.8], array_slice(array_column($result['results'], 'percentage', 'text'), 0, 2));
    }

    /** Most first choices is not enough: B wins on second choices. */
    public function test_transferred_votes_can_overtake_the_first_round_leader(): void
    {
        $result = $this->tally(['A', 'A', 'A', 'A', 'B', 'B', 'B', 'C B', 'C B']);

        $this->assertSame('A', $result['results'][0]['text']);
        $this->assertSame('B', $result['winner']['text']);
        $this->assertSame([['D'], ['C'], []], array_map(
            static fn (array $round): array => array_column($round['eliminated'], 'text'),
            $result['rounds'],
        ));
        $this->assertSame([2, 5, 55.6], [
            $result['rounds'][2]['counts'][0]['option_id'],
            $result['rounds'][2]['counts'][0]['votes'],
            $result['rounds'][2]['counts'][0]['percentage'],
        ]);
    }

    /** A majority is of the ballots still in play, not of everybody who voted. */
    public function test_exhausted_ballots_leave_the_majority(): void
    {
        $result = $this->tally(['A', 'A', 'A', 'B', 'B', 'C', 'D']);

        $this->assertSame('A', $result['winner']['text']);
        $this->assertSame(2, $result['rounds'][1]['exhausted']);
        $this->assertSame(60.0, $result['rounds'][1]['counts'][0]['percentage']);
    }

    /** B and C are level in round 2; C had fewer first choices, so C goes. */
    public function test_a_tie_for_last_is_broken_by_the_earlier_round(): void
    {
        $result = $this->tally(['A', 'A', 'A', 'A', 'B A', 'B A', 'B A', 'C B', 'C B', 'D C']);

        $this->assertSame(['D'], array_column($result['rounds'][0]['eliminated'], 'text'));
        $second = array_column($result['rounds'][1]['counts'], 'votes', 'text');
        $this->assertSame($second['B'], $second['C']);
        $this->assertSame(['C'], array_column($result['rounds'][1]['eliminated'], 'text'));
        $this->assertSame('B', $result['winner']['text']);
    }

    public function test_options_never_separated_go_out_together(): void
    {
        $result = $this->tally(['A', 'A', 'A', 'B', 'B', 'B', 'C A', 'D C A']);

        $this->assertSame(['C', 'D'], array_column($result['rounds'][0]['eliminated'], 'text'));
        $this->assertSame('A', $result['winner']['text']);
    }

    public function test_a_dead_heat_is_a_tie_not_a_winner(): void
    {
        $result = $this->tally(['A', 'A', 'B', 'B', 'C']);

        $this->assertNull($result['winner']);
        $this->assertTrue($result['is_tie']);
        $this->assertSame(['A', 'B'], array_column($result['tied'], 'text'));
    }

    /**
     * @param list<string> $ballots choices in order, e.g. 'B A'
     * @return array<string, mixed>
     */
    private function tally(array $ballots): array
    {
        $ids = array_flip(self::OPTIONS);

        return PollRankingService::count(self::OPTIONS, array_map(
            static fn (string $ballot): array => array_map(static fn (string $name): int => $ids[$name], explode(' ', $ballot)),
            $ballots,
        ));
    }
}
