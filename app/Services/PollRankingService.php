<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Exceptions\PollRefusedException;
use App\Models\Poll;
use App\Support\CalculatedAmount;
use Illuminate\Support\Facades\DB;

/**
 * Ranked-choice polls: taking a ballot, and counting them by instant runoff.
 */
class PollRankingService
{
    /** @return bool true if this call stored the ballot */
    public function submitRanking(int $pollId, int $userId, array $rankings): bool
    {
        $result = $this->submitRankingWithResult($pollId, $userId, $rankings);

        return $result['accepted'] && ! $result['replayed'];
    }

    /**
     * `accepted` is false only when the member already sent a different ballot.
     *
     * @return array{accepted:bool,replayed:bool}
     *
     * @throws PollRefusedException when the poll or the ballot is not acceptable
     */
    public function submitRankingWithResult(int $pollId, int $userId, array $rankings): array
    {
        $result = DB::transaction(function () use ($pollId, $userId, $rankings): array {
            $poll = PollService::lockForBallot($pollId, $userId);
            if ($poll->poll_type !== 'ranked') {
                throw new PollRefusedException('POLL_NOT_RANKED', __('api.poll_not_ranked_choice'), 422);
            }

            $tenantId = (int) TenantContext::getId();
            $ballot = $this->normaliseBallot($rankings, $pollId, $tenantId);

            $existing = DB::table('poll_rankings')->where('tenant_id', $tenantId)
                ->where('poll_id', $pollId)->where('user_id', $userId)->orderBy('rank')
                ->pluck('option_id')->map(static fn ($id): int => (int) $id)->all();
            if ($existing !== []) {
                $same = $existing === $ballot;

                return ['accepted' => $same, 'replayed' => $same];
            }

            PollService::assertMayVoteOn($poll, $userId, 'poll_ranking');

            foreach ($ballot as $index => $optionId) {
                DB::table('poll_rankings')->insert([
                    'poll_id' => $pollId, 'user_id' => $userId,
                    'option_id' => $optionId, 'rank' => $index + 1,
                    'tenant_id' => $tenantId, 'created_at' => now(),
                ]);
            }
            PollService::awardVoteXp($poll, $userId);

            return ['accepted' => true, 'replayed' => false];
        });
        if ($result['accepted'] && ! $result['replayed']) {
            PollNotificationService::ballotReceived($pollId, $userId);
        }

        return $result;
    }

    /**
     * The option ids in order of preference: at least one, no repeats, ranks
     * 1, 2, 3... without gaps, and only options of this poll.
     *
     * @return non-empty-list<int>
     */
    private function normaliseBallot(array $rankings, int $pollId, int $tenantId): array
    {
        $byRank = [];
        foreach ($rankings as $ranking) {
            $optionId = is_array($ranking) ? filter_var($ranking['option_id'] ?? null, FILTER_VALIDATE_INT) : false;
            $rank = is_array($ranking) ? filter_var($ranking['rank'] ?? null, FILTER_VALIDATE_INT) : false;
            if ($optionId === false || $rank === false || isset($byRank[$rank])) {
                $this->refuseBallot();
            }
            $byRank[$rank] = $optionId;
        }
        ksort($byRank);

        $ballot = array_values($byRank);
        if ($ballot === []
            || array_keys($byRank) !== range(1, count($byRank))
            || count(array_unique($ballot)) !== count($ballot)) {
            $this->refuseBallot();
        }

        $known = DB::table('poll_options')->where('tenant_id', $tenantId)->where('poll_id', $pollId)
            ->whereIn('id', $ballot)->count();
        if ($known !== count($ballot)) {
            $this->refuseBallot();
        }

        return $ballot;
    }

    private function refuseBallot(): never
    {
        throw new PollRefusedException('INVALID_RANKING', __('api.poll_invalid_ranking'), 422, 'rankings');
    }

    /**
     * The result of one ranked poll. See {@see self::count()} for the shape.
     *
     * @return array<string, mixed>
     */
    public function calculateResults(int $pollId): array
    {
        Poll::query()->findOrFail($pollId);

        return $this->resultsFor([$pollId])[$pollId];
    }

    /**
     * Results of several ranked polls in two queries.
     *
     * @param list<int> $pollIds
     * @return array<int, array<string, mixed>> keyed by poll id
     */
    public function resultsFor(array $pollIds): array
    {
        if ($pollIds === []) {
            return [];
        }
        $tenantId = (int) TenantContext::getId();

        $options = [];
        foreach (DB::table('poll_options')->where('tenant_id', $tenantId)->whereIn('poll_id', $pollIds)
            ->orderBy('id')->get(['id', 'poll_id', 'label']) as $option) {
            $options[(int) $option->poll_id][(int) $option->id] = (string) $option->label;
        }

        $ballots = [];
        foreach (DB::table('poll_rankings')->where('tenant_id', $tenantId)->whereIn('poll_id', $pollIds)
            ->orderBy('rank')->get(['poll_id', 'user_id', 'option_id']) as $row) {
            $ballots[(int) $row->poll_id][(int) $row->user_id][] = (int) $row->option_id;
        }

        $results = [];
        foreach ($pollIds as $pollId) {
            $results[$pollId] = self::count($options[$pollId] ?? [], array_values($ballots[$pollId] ?? []));
        }

        return $results;
    }

    /**
     * Instant runoff.
     *
     * Each round, every ballot counts for its highest choice still in the
     * running; a ballot with none left is exhausted. An option with more than
     * half of the continuing ballots wins. Otherwise the lowest option goes
     * out. A tie for lowest is broken by the most recent earlier round in
     * which they differed; options never separated go out together, unless
     * that would leave nobody, and then the poll is a tie between them.
     *
     * `results` is the first-choice count of every option, highest first.
     *
     * @param array<int, string> $options option id => text
     * @param list<list<int>> $ballots option ids in order of preference
     * @return array{
     *   total_voters: int,
     *   results: list<array{option_id: int, text: string, votes: int, percentage: float}>,
     *   rounds: list<array{number: int, counts: list<array{option_id: int, text: string, votes: int, percentage: float}>, eliminated: list<array{option_id: int, text: string}>, exhausted: int}>,
     *   winner: array{option_id: int, text: string}|null,
     *   tied: list<array{option_id: int, text: string}>,
     *   is_tie: bool
     * }
     */
    public static function count(array $options, array $ballots): array
    {
        $running = array_keys($options);
        $rounds = [];
        $history = [];
        $winner = null;
        $tied = [];
        $name = static fn (int $id): array => ['option_id' => $id, 'text' => $options[$id]];

        while ($ballots !== [] && $running !== []) {
            [$votes, $exhausted] = self::countRound($running, $ballots);
            $continuing = count($ballots) - $exhausted;
            $eliminated = [];

            $leader = (int) array_search(max($votes), $votes, true);
            if ($votes[$leader] * 2 > $continuing) {
                $winner = $name($leader);
            } else {
                $lowest = array_keys($votes, min($votes), true);
                for ($round = count($history) - 1; $round >= 0 && count($lowest) > 1; $round--) {
                    $earlier = array_intersect_key($history[$round], array_flip($lowest));
                    $lowest = array_keys($earlier, min($earlier), true);
                }
                if (count($lowest) === count($running)) {
                    $tied = array_map($name, $lowest);
                } else {
                    $eliminated = $lowest;
                }
            }

            $rounds[] = [
                'number' => count($rounds) + 1,
                'counts' => self::rows($votes, $options, $continuing),
                'eliminated' => array_map($name, $eliminated),
                'exhausted' => $exhausted,
            ];
            $history[] = $votes;
            if ($eliminated === []) {
                break;
            }
            $running = array_values(array_diff($running, $eliminated));
        }

        return [
            'total_voters' => count($ballots),
            'results' => self::rows($history[0] ?? array_fill_keys(array_keys($options), 0), $options, count($ballots)),
            'rounds' => $rounds,
            'winner' => $winner,
            'tied' => $tied,
            'is_tie' => $tied !== [],
        ];
    }

    /**
     * @param list<int> $running
     * @param list<list<int>> $ballots
     * @return array{0: non-empty-array<int, int>, 1: int} votes per option, exhausted ballots
     */
    private static function countRound(array $running, array $ballots): array
    {
        $votes = array_fill_keys($running, 0);
        $exhausted = 0;
        foreach ($ballots as $ballot) {
            foreach ($ballot as $optionId) {
                if (isset($votes[$optionId])) {
                    $votes[$optionId]++;
                    continue 2;
                }
            }
            $exhausted++;
        }

        return [$votes, $exhausted];
    }

    /**
     * @param array<int, int> $votes
     * @param array<int, string> $options
     * @return list<array{option_id: int, text: string, votes: int, percentage: float}>
     */
    private static function rows(array $votes, array $options, int $total): array
    {
        arsort($votes);
        $rows = [];
        foreach ($votes as $id => $count) {
            $rows[] = [
                'option_id' => $id,
                'text' => $options[$id],
                'votes' => $count,
                'percentage' => $total > 0 ? CalculatedAmount::round($count / $total * 100, 1) : 0.0,
            ];
        }

        return $rows;
    }

    /**
     * A member's own ballot, first choice first.
     *
     * @return list<array{option_id: int, rank: int}>|null
     */
    public function getUserRankings(int $pollId, int $userId): ?array
    {
        Poll::query()->findOrFail($pollId);

        $rankings = DB::table('poll_rankings')
            ->where('tenant_id', TenantContext::getId())
            ->where('poll_id', $pollId)
            ->where('user_id', $userId)
            ->orderBy('rank')
            ->get(['option_id', 'rank'])
            ->map(static fn (object $row): array => ['option_id' => (int) $row->option_id, 'rank' => (int) $row->rank])
            ->all();

        return $rankings === [] ? null : array_values($rankings);
    }
}
