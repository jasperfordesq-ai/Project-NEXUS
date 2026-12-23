<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Wallet;

use App\Http\Controllers\Api\AiChatController;
use App\Models\User;
use App\Services\AdminAnalyticsService;
use App\Services\HoursReportService;
use App\Services\MemberReportService;
use App\Services\RedisCache;
use App\Services\ReportExportService;
use App\Support\Wallet\OpeningBalance;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use ReflectionMethod;
use Tests\Laravel\TestCase;

/**
 * Every page that shows the hours a community has exchanged gives the same
 * answer: the hours one member gave another.
 *
 * Each page used to carry its own idea of what to leave out. The free credits a
 * new member starts with were left out on the admin dashboard and the impact
 * report, and counted on the front page, Explore, the Timebanking dashboard,
 * the Hours report and the analytics page. A community of 41 members had
 * exchanged 202 hours and was shown 407.
 *
 * One brand-new community, so every number below is exact:
 *   counted      5 + 2 (exchanges) + 1 (wallet transfer) = 8 hours, 3 times
 *   not counted  starting credits, an admin's grant, the community fund, a
 *                donation, hours brought from another timebank, a reversal,
 *                an old self-made welcome bonus, and rows still waiting or
 *                cancelled
 */
final class HoursExchangedIsOneFigureTest extends TestCase
{
    use DatabaseTransactions;

    private const HOURS = 8.0;
    private const TIMES = 3;

    private User $admin;
    private User $helper;
    private User $helped;
    private User $newcomer;

    protected function setUp(): void
    {
        parent::setUp();

        $tenantId = (int) DB::table('tenants')->insertGetId([
            'name' => 'Hours fixture community', 'slug' => 'hours-fixture-' . uniqid(), 'domain' => null,
            'is_active' => true, 'depth' => 0, 'allows_subtenants' => false, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->withTenant($tenantId);

        $this->admin = $this->member(['role' => 'admin']);
        $this->helper = $this->member();
        $this->helped = $this->member();
        $this->newcomer = $this->member();

        // Counted. The member who did the work is the one paid.
        $this->ledger($this->helped->id, $this->helper->id, 5, 'exchange');
        $this->ledger($this->newcomer->id, $this->helper->id, 2, 'exchange');
        $this->ledger($this->helper->id, $this->newcomer->id, 1, 'transfer');

        // Not counted.
        foreach ([$this->admin, $this->helper, $this->helped, $this->newcomer] as $member) {
            $this->ledger(0, $member->id, 50, 'starting_balance');
        }
        $this->ledger(null, $this->helped->id, 60, 'admin_grant');
        $this->ledger(null, $this->newcomer->id, 70, 'community_fund');
        $this->ledger($this->helped->id, $this->newcomer->id, 30, 'donation');
        $this->ledger(0, $this->helped->id, 40, OpeningBalance::TYPE);
        $this->ledger($this->helper->id, $this->newcomer->id, 20, 'exchange_reversal');
        $this->ledger($this->helped->id, $this->helped->id, 90, 'transfer', ['description' => '[Welcome Bonus] signup']);
        $this->ledger($this->helped->id, $this->helper->id, 9, 'exchange', ['status' => 'pending']);
        $this->ledger($this->helped->id, $this->helper->id, 11, 'exchange', ['status' => 'cancelled']);

        Cache::flush();
        $redis = app(RedisCache::class);
        $redis->delete('platform_stats_public:tenant:' . $tenantId);

        Sanctum::actingAs($this->admin);
    }

    /** @param array<string, mixed> $attributes */
    private function member(array $attributes = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($attributes + [
            'is_approved' => 1, 'status' => 'active', 'last_login_at' => now(), 'created_at' => now()->subYear(),
        ]);
    }

    /** @param array<string, mixed> $row */
    private function ledger(?int $from, int $to, int $hours, string $type, array $row = []): void
    {
        DB::table('transactions')->insert($row + [
            'tenant_id' => $this->testTenantId, 'sender_id' => $from, 'receiver_id' => $to, 'amount' => $hours,
            'transaction_type' => $type, 'status' => 'completed', 'description' => 'fixture',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    // ------------------------------------------------------------------
    // What visitors and members see
    // ------------------------------------------------------------------

    public function test_the_front_page(): void
    {
        $data = $this->apiGet('/v2/platform/stats')->assertOk()->json('data');

        $this->assertSame('tenant', $data['scope']);
        $this->assertEquals(self::HOURS, $data['hours_exchanged']);
    }

    public function test_the_explore_page(): void
    {
        $stats = $this->apiGet('/v2/explore')->assertOk()->json('data.community_stats');

        $this->assertEquals(self::HOURS, $stats['hours_exchanged']);
        $this->assertSame(self::TIMES, $stats['exchanges_this_month']);
    }

    /**
     * The accessible leaderboard's "Community impact" boxes. It had no hours
     * exchanged to show, so it showed volunteering hours under that name; its
     * exchanges counted starting credits, and its "active" listings were all of
     * them.
     */
    public function test_the_community_impact_boxes_on_the_leaderboard(): void
    {
        DB::table('vol_logs')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->helper->id,
            'date_logged' => now()->toDateString(), 'hours' => 6, 'status' => 'approved', 'created_at' => now(),
        ]);
        foreach (['active', 'active', 'completed', 'pending'] as $i => $status) {
            DB::table('listings')->insert([
                'tenant_id' => $this->testTenantId, 'user_id' => $this->helper->id, 'title' => "Listing {$i}",
                'description' => 'fixture', 'type' => $i % 2 === 0 ? 'offer' : 'request', 'status' => $status,
                'created_at' => now(), 'updated_at' => now(),
            ]);
        }

        $data = $this->apiGet('/v2/gamification/community-dashboard')->assertOk()->json('data');

        $this->assertEquals(self::HOURS, $data['total_hours_exchanged']);
        $this->assertSame(self::TIMES, $data['total_exchanges']);
        $this->assertSame(2, $data['active_listings']);
        // Unchanged: the main site shows these two under names that fit them.
        $this->assertEquals(6, $data['total_volunteer_hours']);
        $this->assertSame(4, $data['total_listings']);
    }

    public function test_the_figures_the_newsletter_assistant_is_given(): void
    {
        // Private, and the endpoint around it calls an AI provider; the figures do not.
        $method = new ReflectionMethod(AiChatController::class, 'getNewsletterPlatformData');
        $method->setAccessible(true);
        $data = $method->invoke(app(AiChatController::class));

        $this->assertEquals(self::HOURS, $data['hours_exchanged_this_month']);
        $this->assertSame(self::TIMES, $data['exchanges_this_month']);
    }

    // ------------------------------------------------------------------
    // What administrators see
    // ------------------------------------------------------------------

    /** Already right: the figure every other page has to match. */
    public function test_the_admin_dashboard(): void
    {
        $data = $this->apiGet('/v2/admin/dashboard/stats')->assertOk()->json('data');

        $this->assertEquals(self::HOURS, $data['total_hours_exchanged']);
        $this->assertSame(self::TIMES, $data['total_transactions']);
    }

    public function test_the_timebanking_dashboard(): void
    {
        $data = $this->apiGet('/v2/admin/timebanking/stats')->assertOk()->json('data');

        $this->assertEquals(self::HOURS, $data['total_volume']);
        $this->assertSame(self::TIMES, $data['total_transactions']);
        $this->assertEquals(2.67, $data['avg_transaction']);
        $this->assertEquals(
            [$this->helper->id => 7, $this->newcomer->id => 1],
            array_column($data['top_earners'], 'amount', 'user_id'),
        );
        $this->assertEquals(
            [$this->helped->id => 5, $this->newcomer->id => 2, $this->helper->id => 1],
            array_column($data['top_spenders'], 'amount', 'user_id'),
        );
    }

    public function test_the_timebanking_member_list_agrees_with_top_earners(): void
    {
        $rows = collect($this->apiGet('/v2/admin/timebanking/user-report?per_page=100')->assertOk()->json('data'))->keyBy('id');

        foreach ([[$this->helper, 7, 1, 3], [$this->helped, 0, 5, 1], [$this->newcomer, 1, 2, 2], [$this->admin, 0, 0, 0]] as [$member, $earned, $spent, $count]) {
            $this->assertEquals($earned, $rows[$member->id]['total_earned']);
            $this->assertEquals($spent, $rows[$member->id]['total_spent']);
            $this->assertSame($count, $rows[$member->id]['transaction_count']);
        }
    }

    public function test_the_hours_report(): void
    {
        $service = app(HoursReportService::class);

        $summary = $service->getHoursSummary($this->testTenantId);
        $this->assertEquals(self::HOURS, $summary['total_hours']);
        $this->assertSame(self::TIMES, $summary['total_transactions']);
        $this->assertEquals(2.67, $summary['avg_hours_per_transaction']);
        $this->assertEquals(5, $summary['max_single_transaction']);
        $this->assertEquals(self::HOURS, $summary['this_month']['hours']);

        $byCategory = $service->getHoursByCategory($this->testTenantId);
        $this->assertEquals(self::HOURS, array_sum(array_column($byCategory, 'total_hours')));

        $byPeriod = $service->getHoursByPeriod($this->testTenantId);
        $this->assertEquals([self::HOURS], array_column($byPeriod, 'total_hours'));

        // The administrator never took part, so the free credits must not list them.
        $byMember = $service->getHoursByMember($this->testTenantId);
        $this->assertEqualsCanonicalizing(
            [$this->helper->id, $this->helped->id, $this->newcomer->id],
            array_column($byMember['data'], 'user_id'),
        );
        $this->assertSame(3, $byMember['total']);
        $this->assertEquals(self::HOURS, array_sum(array_column($byMember['data'], 'hours_received')));
        $this->assertEquals(self::HOURS, array_sum(array_column($byMember['data'], 'hours_given')));
    }

    /** The download has its own copy of two of the queries, so it is checked on its own. */
    public function test_the_hours_report_downloads(): void
    {
        $service = app(ReportExportService::class);

        foreach (['hours_summary', 'hours_category', 'hours_period'] as $type) {
            $lines = array_map('str_getcsv', array_filter(explode("\n", trim((string) $service->export($type, $this->testTenantId, [])['csv']))));
            $header = array_values(array_filter($lines, fn (array $line): bool => in_array('Total Hours', $line, true)))[0];
            $rows = array_slice($lines, (int) array_search($header, $lines, true) + 1);

            $this->assertCount(1, $rows, "{$type}: one month, one category");
            $this->assertEquals(self::HOURS, (float) $rows[0][array_search('Total Hours', $header, true)], $type);
            $this->assertEquals(self::TIMES, (int) $rows[0][array_search('Transactions', $header, true)], $type);
        }
    }

    public function test_the_community_analytics_page(): void
    {
        $data = $this->apiGet('/v2/admin/community-analytics')->assertOk()->json('data');

        $this->assertEquals(self::HOURS, $data['overview']['transaction_volume_30d']);
        $this->assertSame(self::TIMES, $data['overview']['transaction_count_30d']);
        $this->assertEquals(2.67, $data['overview']['avg_transaction_size']);
        $this->assertSame(3, $data['overview']['active_traders_30d']);
        $this->assertEquals([self::HOURS], array_column($data['monthly_trends'], 'total_volume'));
        $this->assertEquals([self::HOURS], array_column($data['weekly_trends'], 'total_volume'));
        $this->assertEquals(
            [$this->helper->id => 7, $this->newcomer->id => 1],
            array_column($data['top_earners'], 'total', 'id'),
        );
        $this->assertEquals(
            [$this->helped->id => 5, $this->newcomer->id => 2, $this->helper->id => 1],
            array_column($data['top_spenders'], 'total', 'id'),
        );

        $dashboard = app(AdminAnalyticsService::class)->getDashboard($this->testTenantId);
        $this->assertEquals(self::HOURS, $dashboard['transaction_volume_30d']);
        $this->assertSame(self::TIMES, $dashboard['transaction_count_30d']);
    }

    public function test_the_community_analytics_download(): void
    {
        $response = $this->get('/api/v2/admin/community-analytics/export', $this->withTenantHeader())->assertOk();
        $lines = array_map('str_getcsv', explode("\n", trim((string) $response->getContent())));
        $row = array_combine($lines[0], $lines[1]);

        $this->assertEquals(self::HOURS, (float) $row['Hours Exchanged']);
        $this->assertSame((string) self::TIMES, $row['Transactions']);
        $this->assertSame('3', $row['Active Traders'], 'a member who only has their starting credits has not traded');
    }

    /** Everyone has starting credits, so counting them called every member a trader. */
    public function test_the_member_report_trading_rate(): void
    {
        $engagement = app(MemberReportService::class)->getEngagementMetrics($this->testTenantId, 30);

        $this->assertSame(3, $engagement['trading_users']);
        $this->assertEquals(0.75, $engagement['trading_rate']);
    }
}
