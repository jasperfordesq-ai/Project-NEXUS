<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gamification;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * The XP leaderboard ranked lifetime XP whatever period was chosen, and
 * "season" was mapped to all-time for every type (29 Oct 2026). XP for a period
 * is now the XP logged in it; "season" is the current calendar month, the span
 * LeaderboardSeasonService creates seasons for.
 */
final class LeaderboardPeriodTest extends TestCase
{
    use DatabaseTransactions;

    public function test_xp_ranking_uses_the_chosen_period(): void
    {
        DB::table('users')->where('tenant_id', $this->testTenantId)->update(['xp' => 0]);
        DB::table('user_xp_log')->where('tenant_id', $this->testTenantId)->delete();
        Cache::flush();

        $veteran = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true, 'xp' => 5000]);
        $newcomer = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true, 'xp' => 40]);
        DB::table('user_xp_log')->insert([
            ['tenant_id' => $this->testTenantId, 'user_id' => $veteran->id, 'xp_amount' => 5000, 'action' => 'old', 'source_reference' => 'p1', 'created_at' => now()->subMonths(3)],
            ['tenant_id' => $this->testTenantId, 'user_id' => $newcomer->id, 'xp_amount' => 40, 'action' => 'new', 'source_reference' => 'p2', 'created_at' => now()],
        ]);
        Sanctum::actingAs($veteran, ['*']);

        $ids = fn (string $period): array => array_map(
            static fn (array $row): int => (int) $row['user']['id'],
            $this->apiGet('/v2/gamification/leaderboard?type=xp&limit=50&period=' . $period)->json('data') ?? []
        );

        $this->assertSame([(int) $veteran->id, (int) $newcomer->id], array_slice($ids('all'), 0, 2), 'all time: lifetime XP');
        $this->assertSame([(int) $newcomer->id], $ids('season'), 'season: only XP earned this month');
        $this->assertSame([(int) $newcomer->id], $ids('month'));
        $this->assertSame([(int) $newcomer->id], $ids('week'));
    }

    /** "Load More" sent `offset`, the server ignored it, and the first page came back again (22 Dec 2026). */
    public function test_offset_returns_the_next_members_with_their_true_positions(): void
    {
        $members = $this->rankedMembers([500, 400, 300, 200, 100]);
        Sanctum::actingAs($members[4], ['*']);

        $first = $this->apiGet('/v2/gamification/leaderboard?type=xp&period=all&limit=2');
        $second = $this->apiGet('/v2/gamification/leaderboard?type=xp&period=all&limit=2&offset=2');
        $last = $this->apiGet('/v2/gamification/leaderboard?type=xp&period=all&limit=2&offset=4');

        $this->assertSame([[1, $members[0]->id], [2, $members[1]->id]], $this->positions($first));
        $this->assertSame([[3, $members[2]->id], [4, $members[3]->id]], $this->positions($second));
        $this->assertSame([[5, $members[4]->id]], $this->positions($last));
        $second->assertJsonPath('meta.has_more', true);
        $last->assertJsonPath('meta.has_more', false);
        $first->assertJsonPath('meta.your_position', 5);
    }

    public function test_nexus_score_ranking_honours_offset(): void
    {
        $members = $this->rankedMembers([10, 10, 10]);
        DB::table('nexus_score_cache')->where('tenant_id', $this->testTenantId)->delete();
        foreach ([900, 800, 700] as $i => $score) {
            DB::table('nexus_score_cache')->insert([
                'tenant_id' => $this->testTenantId, 'user_id' => $members[$i]->id, 'total_score' => $score, 'percentile' => 50, 'tier' => 'Novice',
            ]);
        }
        Sanctum::actingAs($members[0], ['*']);

        $page = $this->apiGet('/v2/gamification/leaderboard?type=nexus_score&limit=2&offset=2');

        $this->assertSame([[3, $members[2]->id]], $this->positions($page));
        $page->assertJsonPath('meta.has_more', false);
    }

    /** Volunteer-hours and credits rows carried no level, so everyone showed as "Level 1". */
    public function test_volunteer_hours_ranking_shows_each_members_real_level(): void
    {
        [$member] = $this->rankedMembers([500]);
        DB::table('users')->where('id', $member->id)->update(['level' => 7]);
        DB::table('vol_logs')->where('tenant_id', $this->testTenantId)->delete();
        DB::table('vol_logs')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'date_logged' => now()->toDateString(),
            'hours' => 3, 'status' => 'approved', 'created_at' => now(),
        ]);
        Cache::flush();
        Sanctum::actingAs($member, ['*']);

        $rows = $this->apiGet('/v2/gamification/leaderboard?type=volunteer_hours&period=all')->json('data');

        $this->assertSame((int) $member->id, $rows[0]['user']['id']);
        $this->assertSame(7, $rows[0]['level']);
    }

    /** A member with no XP this week was told their all-time place as this week's. */
    public function test_a_member_outside_a_period_ranking_is_not_given_their_all_time_place(): void
    {
        [$veteran] = $this->rankedMembers([5000]);
        Sanctum::actingAs($veteran, ['*']);

        $this->apiGet('/v2/gamification/leaderboard?type=xp&period=week')->assertJsonPath('meta.your_position', null);
    }

    /**
     * The nightly job pays end-of-month XP only for a season row that exists, and
     * viewing the page is what creates it. The page no longer asks for the season.
     */
    public function test_viewing_the_ranking_still_opens_this_months_season(): void
    {
        [$member] = $this->rankedMembers([10]);
        DB::table('leaderboard_seasons')->where('tenant_id', $this->testTenantId)->delete();
        Sanctum::actingAs($member, ['*']);

        $this->apiGet('/v2/gamification/leaderboard?type=xp&period=all')->assertOk();
        $this->apiGet('/v2/gamification/leaderboard?type=xp&period=all')->assertOk();

        $this->assertSame(1, DB::table('leaderboard_seasons')->where('tenant_id', $this->testTenantId)->count());
    }

    /**
     * @param  list<int>  $xp
     * @return list<User>
     */
    private function rankedMembers(array $xp): array
    {
        DB::table('users')->where('tenant_id', $this->testTenantId)->update(['xp' => 0]);
        DB::table('user_xp_log')->where('tenant_id', $this->testTenantId)->delete();
        Cache::flush();

        return array_map(fn (int $points): User => User::factory()->forTenant($this->testTenantId)
            ->create(['status' => 'active', 'is_approved' => true, 'xp' => $points]), $xp);
    }

    /** @return list<array{int, int}> */
    private function positions(\Illuminate\Testing\TestResponse $response): array
    {
        return array_map(static fn (array $row): array => [$row['position'], $row['user']['id']], $response->assertOk()->json('data'));
    }
}
