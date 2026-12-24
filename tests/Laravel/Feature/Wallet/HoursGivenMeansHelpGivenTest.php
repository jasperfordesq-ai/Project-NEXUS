<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Wallet;

use App\Models\User;
use App\Services\MemberActivityService;
use App\Services\MemberRankingService;
use App\Services\HoursReportService;
use App\Services\NexusScoreService;
use App\Services\ReportExportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * "Hours given" is the help a member gave and "Hours received" the help they
 * had, wherever either is shown (owner's decision, 24 December 2026).
 *
 * The member who does the work is the one PAID, so the hours somebody gave are
 * the credits that came in. Every page had the two the wrong way round, counted
 * the free credits a member starts with as help received, and some cut the
 * halves off. In the demonstration community Arthur had helped his neighbours
 * for 14 hours and been helped for 16.5, and was shown as "given 16, received
 * 19". He is the member below.
 *
 *            gave help        was helped
 *   Arthur   10 + 4 = 14      16.5
 *   Bea      16.5             10
 *   Cyril    0                4
 */
final class HoursGivenMeansHelpGivenTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;
    private User $arthur;
    private User $bea;
    private User $cyril;

    protected function setUp(): void
    {
        parent::setUp();

        $this->withTenant((int) DB::table('tenants')->insertGetId([
            'name' => 'Help given community', 'slug' => 'help-given-' . uniqid(), 'domain' => null,
            'is_active' => true, 'depth' => 0, 'allows_subtenants' => false, 'created_at' => now(), 'updated_at' => now(),
        ]));

        $this->admin = $this->member('Dana', ['role' => 'admin']);
        $this->arthur = $this->member('Arthur');
        $this->bea = $this->member('Bea');
        $this->cyril = $this->member('Cyril');

        // Whoever is helped pays whoever helped.
        $this->ledger($this->bea, $this->arthur, 10);
        $this->ledger($this->cyril, $this->arthur, 4);
        $this->ledger($this->arthur, $this->bea, 16.5);

        // Credits that are nobody's help, and an exchange still waiting.
        foreach ([$this->admin, $this->arthur, $this->bea, $this->cyril] as $member) {
            $this->ledger(null, $member, 5, 'starting_balance');
        }
        $this->ledger(null, $this->arthur, 7, 'admin_grant');
        $this->ledger($this->arthur, $this->cyril, 3, 'donation');
        $this->ledger($this->cyril, $this->arthur, 9, 'exchange', 'pending');

        Cache::flush();
    }

    /** @param array<string, mixed> $attributes */
    private function member(string $firstName, array $attributes = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($attributes + [
            'first_name' => $firstName, 'is_approved' => 1, 'status' => 'active', 'onboarding_completed' => 1,
            'privacy_profile' => 'members', 'privacy_search' => 1, 'last_login_at' => now(),
            'latitude' => 51.5000, 'longitude' => -0.1200,
        ]);
    }

    private function ledger(?User $paidBy, User $paidTo, float $hours, string $type = 'exchange', string $status = 'completed'): void
    {
        DB::table('transactions')->insert([
            'tenant_id' => $this->testTenantId, 'sender_id' => $paidBy?->id ?? 0, 'receiver_id' => $paidTo->id,
            'amount' => $hours, 'transaction_type' => $type, 'status' => $status, 'description' => 'fixture',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /**
     * What a list of members says each one gave and received.
     *
     * @param array<int, array<string, mixed>> $rows
     * @return array<string, array{0: mixed, 1: mixed}>
     */
    private function perMember(array $rows, string $id = 'id', string $given = 'hours_given', string $received = 'hours_received'): array
    {
        $rows = array_column($rows, null, $id);
        $figures = [];
        foreach (['Arthur' => $this->arthur, 'Bea' => $this->bea, 'Cyril' => $this->cyril] as $name => $member) {
            $figures[$name] = [$rows[$member->id][$given], $rows[$member->id][$received]];
        }

        return $figures;
    }

    private const PER_MEMBER = ['Arthur' => [14, 16.5], 'Bea' => [16.5, 10], 'Cyril' => [0, 4]];

    // ------------------------------------------------------------------
    // What members see
    // ------------------------------------------------------------------

    public function test_a_members_profile(): void
    {
        Sanctum::actingAs($this->bea);
        $profile = $this->apiGet("/v2/users/{$this->arthur->id}")->assertOk()->json('data');

        $this->assertEquals([14, 16.5], [$profile['total_hours_given'], $profile['total_hours_received']]);
        $this->assertEquals([14, 16.5], [$profile['stats']['total_hours_given'], $profile['stats']['total_hours_received']]);
    }

    public function test_the_members_own_pages(): void
    {
        Sanctum::actingAs($this->arthur);

        $me = $this->apiGet('/v2/users/me')->assertOk()->json('data.stats');
        $this->assertEquals([14, 16.5], [$me['total_hours_given'], $me['total_hours_received']]);

        $card = $this->apiGet('/v2/me/stats')->assertOk()->json('data');
        $this->assertEquals([14, 16.5], [$card['given_count'], $card['received_count']]);

        $sidebar = $this->apiGet('/v2/feed/sidebar')->assertOk()->json('data.profile_stats');
        $this->assertEquals([14, 16.5], [$sidebar['hours_given'], $sidebar['hours_received']]);
    }

    public function test_the_members_activity_page(): void
    {
        Sanctum::actingAs($this->arthur);
        $data = $this->apiGet('/v2/users/me/activity/dashboard')->assertOk()->json('data');

        $this->assertEquals([
            'hours_given' => 14, 'hours_received' => 16.5, 'transactions_given' => 2, 'transactions_received' => 1,
            // Below nought: he has had more help than he has given.
            'net_balance' => -2.5,
        ], $data['hours_summary']);

        $thisMonth = end($data['monthly_hours']);
        $this->assertEquals([14, 16.5], [$thisMonth['given'], $thisMonth['received']]);

        $hours = array_values(array_filter($data['timeline'], fn (array $item): bool => str_ends_with($item['activity_type'], '_hours')));
        $said = array_map(fn (array $item): string => $item['activity_type'] . ': ' . $item['description'], $hours);
        sort($said);
        $this->assertCount(3, $said, 'the three exchanges, and no free credits, grants or gifts');
        $this->assertStringStartsWith('gave_hours: Gave 10.00 hour(s) to Bea', $said[0]);
        $this->assertStringStartsWith('gave_hours: Gave 4.00 hour(s) to Cyril', $said[1]);
        $this->assertStringStartsWith('received_hours: Received 16.50 hour(s) from Bea', $said[2]);

        // The service's older, shorter version of the page.
        $older = app(MemberActivityService::class)->getDashboard($this->arthur->id);
        $this->assertEquals(['given' => 14, 'received' => 16.5, 'balance' => -2.5], $older['hours']);
        $said = array_map(fn (array $item): string => $item['activity_type'] . ': ' . $item['description'], $older['timeline']);
        sort($said);
        $this->assertSame(['gave_hours: 10.00 hour(s)', 'gave_hours: 4.00 hour(s)', 'received_hours: 16.50 hour(s)'], $said);
    }

    public function test_the_members_list_shows_halves_and_puts_the_most_helpful_first(): void
    {
        // The list leaves out whoever is looking at it.
        Sanctum::actingAs($this->member('Eve'));
        $figures = fn (array $rows): array => $this->perMember($rows, 'id', 'total_hours_given', 'total_hours_received');

        $this->assertEquals(self::PER_MEMBER, $figures($this->apiGet('/v2/users?limit=50')->assertOk()->json('data')));
        $this->assertEquals(self::PER_MEMBER, $figures($this->apiGet('/v2/users?limit=50&sort=communityrank')->assertOk()->json('data')));
        $this->assertEquals(self::PER_MEMBER, $figures($this->apiGet('/v2/members/nearby?lat=51.5&lon=-0.12&radius_km=25')->assertOk()->json('data')));

        $mostActive = $this->apiGet('/v2/users?limit=2&sort=hours_given&order=DESC')->assertOk()->json('data');
        $this->assertSame([$this->bea->id, $this->arthur->id], array_column($mostActive, 'id'));
    }

    /** The suggested order counts the help a member gave, not what they paid for. */
    public function test_the_suggested_order_of_members(): void
    {
        $ranked = app(MemberRankingService::class)->rankMembers($this->testTenantId, viewerId: $this->admin->id)['items'];
        $contribution = array_column($ranked, 'contribution', 'user_id');

        $this->assertEquals(1, $contribution[$this->bea->id]);
        $this->assertEqualsWithDelta(14 / 16.5, $contribution[$this->arthur->id], 0.001);
        $this->assertEquals(0, $contribution[$this->cyril->id]);
    }

    public function test_the_members_score(): void
    {
        $details = app(NexusScoreService::class)
            ->calculateNexusScore($this->arthur->id, $this->testTenantId)['breakdown']['engagement']['details'];

        $this->assertEquals([14, 16.5], [$details['hours_given'], $details['hours_received']]);
        // 100 hours given earn 80 points, 100 hours received earn 70.
        $this->assertEqualsWithDelta(11.2, $details['hours_given_score'], 0.051);
        $this->assertEqualsWithDelta(11.55, $details['hours_received_score'], 0.051);
    }

    public function test_the_members_score_counts_exchanges_only(): void
    {
        $breakdown = app(NexusScoreService::class)
            ->calculateNexusScore($this->arthur->id, $this->testTenantId)['breakdown'];

        // Bea and Cyril. The free credits came from nobody.
        $this->assertSame(2, $breakdown['engagement']['details']['unique_connections']);
        $this->assertSame(1, $breakdown['engagement']['details']['active_days']);
        // Three exchanges finished and one still waiting.
        $this->assertEquals(75, $breakdown['quality']['details']['success_rate']);
    }

    public function test_free_credits_alone_earn_no_score(): void
    {
        $newcomer = $this->member('Edith');
        $this->ledger(null, $newcomer, 5, 'starting_balance');
        $this->ledger(null, $newcomer, 2, 'admin_grant');
        // An older welcome bonus: a payment to oneself that was never given a type.
        $this->ledger($newcomer, $newcomer, 1, 'transfer');

        $score = app(NexusScoreService::class)->calculateNexusScore($newcomer->id, $this->testTenantId);

        $this->assertSame(0, $score['breakdown']['engagement']['details']['unique_connections']);
        $this->assertSame(0, $score['breakdown']['engagement']['details']['active_days']);
        $this->assertEquals(0, $score['breakdown']['quality']['details']['success_rate']);
        $this->assertEquals(0, $score['total_score']);
    }

    // ------------------------------------------------------------------
    // What administrators see
    // ------------------------------------------------------------------

    public function test_the_member_report(): void
    {
        Sanctum::actingAs($this->admin);

        $active = $this->apiGet('/v2/admin/reports/members?type=active')->assertOk()->json('data.members');
        $this->assertEquals(self::PER_MEMBER, $this->perMember($active));
        $this->assertSame(3, array_column($active, 'transaction_count', 'id')[$this->arthur->id]);
        $this->assertSame(0, array_column($active, 'transaction_count', 'id')[$this->admin->id], 'only has their starting credits');

        $contributors = $this->apiGet('/v2/admin/reports/members?type=top_contributors')->assertOk()->json('data.contributors');
        $this->assertEquals(self::PER_MEMBER, $this->perMember($contributors));
        $this->assertSame([$this->arthur->id, $this->bea->id, $this->cyril->id], array_column($contributors, 'id'));
        $this->assertSame(3, $contributors[0]['transaction_count']);
    }

    public function test_the_hours_report(): void
    {
        Sanctum::actingAs($this->admin);
        $report = fn (string $query): mixed => $this->apiGet("/v2/admin/reports/hours?{$query}")->assertOk()->json('data');

        $members = $report('group_by=member&sort_by=given')['members']['data'];
        $this->assertEquals(self::PER_MEMBER, $this->perMember($members, 'user_id'));
        $this->assertSame([$this->bea->id, $this->arthur->id, $this->cyril->id], array_column($members, 'user_id'));
        $this->assertSame([2, 1], [$members[1]['given_count'], $members[1]['received_count']]);

        // Two people gave help; three had some.
        foreach ([$report('group_by=summary'), $report('group_by=category')['categories'][0], $report('group_by=period')['periods'][0]] as $row) {
            $this->assertSame([2, 3], [$row['unique_providers'], $row['unique_receivers']]);
        }
    }

    public function test_the_hours_report_counts_each_person_once(): void
    {
        // Arthur and Bea both helped and were helped; Cyril was only helped.
        $service = app(HoursReportService::class);
        $period = $service->getHoursByPeriod($this->testTenantId)[0];
        $this->assertSame([2, 3, 3], [$period['unique_providers'], $period['unique_receivers'], $period['unique_participants']]);
        $this->assertEquals([30.5, 3], [$period['total_hours'], $period['transaction_count']]);
        $this->assertSame('3', $this->download('hours_period')[0]['Unique Participants']);

        // Three of the four members, the administrator being the fourth.
        $summary = $service->getHoursSummary($this->testTenantId);
        $this->assertEquals(75, $summary['participation_rate']);
        $this->assertEquals([30.5, 3, 16.5], [$summary['total_hours'], $summary['total_transactions'], $summary['max_single_transaction']]);
        $this->assertEqualsWithDelta(10.17, $summary['avg_hours_per_transaction'], 0.001);

        // Somebody who is no longer a member counts on neither side of the rate.
        $this->cyril->forceFill(['is_approved' => 0])->save();
        $this->assertEquals(66.7, $service->getHoursSummary($this->testTenantId)['participation_rate']);
    }

    public function test_the_impact_report(): void
    {
        Sanctum::actingAs($this->admin);
        $sroi = $this->apiGet('/v2/admin/impact-report')->assertOk()->json('data.sroi');

        $this->assertSame([2, 3], [$sroi['unique_givers'], $sroi['unique_receivers']]);
    }

    public function test_the_downloads(): void
    {
        foreach (['hours_summary', 'hours_category', 'hours_period'] as $type) {
            $row = $this->download($type)[0];
            $this->assertSame(['2', '3'], [$row['Unique Providers'], $row['Unique Receivers']], $type);
        }
        $this->assertSame('2', $this->download('social_value')[0]['Unique Givers']);

        $arthur = array_values(array_filter($this->download('hours_member'), fn (array $row): bool => str_starts_with($row['Member'], 'Arthur')))[0];
        $this->assertEquals([14, 16.5], [(float) $arthur['Hours Given'], (float) $arthur['Hours Received']]);

        // The list of transactions called the member who paid the "provider".
        $tenHours = array_values(array_filter($this->download('transactions'), fn (array $row): bool => (float) $row['Hours'] === 10.0))[0];
        $this->assertStringStartsWith('Bea', $tenHours['Paid By']);
        $this->assertStringStartsWith('Arthur', $tenHours['Paid To']);
    }

    /** @return list<array<string, string>> The rows of a report's CSV file, by column name. */
    private function download(string $type): array
    {
        // The file starts with a mark that tells Excel it is UTF-8.
        $csv = trim((string) app(ReportExportService::class)->export($type, $this->testTenantId, [])['csv'], "\u{FEFF} \n\r");
        $lines = array_map(fn (string $line): array => str_getcsv($line, escape: '\\'), array_filter(explode("\n", $csv)));
        $first = (int) array_key_first(array_filter($lines, fn (array $line): bool => array_intersect(['Hours', 'Total Hours'], $line) !== []));

        return array_map(fn (array $line): array => array_combine($lines[$first], $line), array_values(array_slice($lines, $first + 1)));
    }
}
