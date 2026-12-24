<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Payments;

use App\Core\TenantContext;
use App\Models\ExchangeRequest;
use App\Models\Goal;
use App\Models\Listing;
use App\Models\MerchantCoupon;
use App\Models\User;
use App\Services\BrokerControlConfigService;
use App\Services\CreditCommonsNodeService;
use App\Services\ExchangeWorkflowService;
use App\Services\FederationFeatureService;
use App\Services\GoalCheckinService;
use App\Services\GoalProgressService;
use App\Services\GroupExchangeSplitCalculator;
use App\Services\MarketplaceConfigurationService;
use App\Services\MarketplacePromotionService;
use App\Services\MemberActivityService;
use App\Services\MemberReportService;
use App\Services\MerchantCouponService;
use App\Services\MunicipalImpactReportService;
use App\Services\RegionalAnalyticsService;
use App\Services\ReportExportService;
use App\Services\SocialValueService;
use App\Services\StripeDonationService;
use App\Services\TenantBillingService;
use App\Support\StripeCurrency;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Stripe\ApiRequestor;
use Stripe\HttpClient\ClientInterface;
use Tests\Laravel\TestCase;

/**
 * PHP 8.4 stopped tidying a calculated number before round(). 34.30 at 5% is
 * exactly 1.715, but the computer holds 1.71499…, so PHP 8.2 answered 1.72 and
 * PHP 8.5 answers 1.71. Each amount below is an exact half that plain round()
 * gets wrong on PHP 8.5; each expected figure is worked out by hand.
 */
final class CalculatedAmountsRoundExactlyTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        Cache::flush();
    }

    protected function tearDown(): void
    {
        ApiRequestor::setHttpClient(null);
        parent::tearDown();
    }

    public function test_a_marketplace_fee_matches_whole_number_arithmetic_for_every_cent_to_two_thousand(): void
    {
        foreach ([500, 750] as $hundredthsOfAPercent) {
            $wrong = [];
            for ($cents = 0; $cents <= 200000; $cents++) {
                $exact = intdiv(2 * $cents * $hundredthsOfAPercent + 10000, 20000);
                $fee = StripeCurrency::roundMajor(($cents / 100) * (($hundredthsOfAPercent / 100) / 100), 'EUR');
                if ((int) round($fee * 100) !== $exact) {
                    $wrong[] = $cents / 100;
                }
            }

            self::assertSame([], array_slice($wrong, 0, 5), count($wrong) . ' order totals got the wrong fee');
        }
    }

    public function test_a_percentage_coupon(): void
    {
        $coupon = new MerchantCoupon(['discount_type' => 'percent', 'discount_value' => 19.99]);

        // 50.00 x 19.99% = 9.995
        self::assertSame(1000, MerchantCouponService::calculateDiscountMinor($coupon, 5000));
    }

    public function test_the_top_of_category_promotion_price(): void
    {
        MarketplaceConfigurationService::set(MarketplaceConfigurationService::CONFIG_PROMOTIONS_ENABLED, true);
        MarketplaceConfigurationService::set(MarketplaceConfigurationService::CONFIG_FEATURED_PRICE, 9.95);

        // 9.95 x 1.5 = 14.925
        self::assertSame(14.93, MarketplacePromotionService::getProducts()['top_of_category']['price']);
    }

    public function test_a_discounted_plan_price(): void
    {
        $price = TenantBillingService::getEffectivePrice([
            'price_monthly' => 290.90,
            'price_yearly' => 291.70,
            'discount_percentage' => 5,
        ]);

        // 290.90 less 5% = 276.355; 291.70 less 5% = 277.115
        self::assertSame(276.36, $price['monthly']);
        self::assertSame(277.12, $price['yearly']);
    }

    public function test_a_yearly_plan_spread_over_twelve_months_in_the_revenue_total(): void
    {
        $before = $this->monthlyRevenueInEuro();
        $planId = DB::table('pay_plans')->insertGetId([
            'name' => 'Rounding plan', 'slug' => 'rounding-' . uniqid(), 'price_monthly' => 100, 'price_yearly' => 1162.86,
            'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $tenantId = DB::table('tenants')->insertGetId([
            'name' => 'Rounding community', 'slug' => 'rounding-' . uniqid(), 'is_active' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('tenants')->where('id', $tenantId)->update(['path' => "/{$tenantId}/"]);
        DB::table('tenant_plan_assignments')->insert([
            'tenant_id' => $tenantId, 'pay_plan_id' => $planId, 'status' => 'active', 'billing_interval' => 'yearly',
            'starts_at' => now(), 'created_at' => now(), 'updated_at' => now(),
        ]);
        Cache::flush();

        // 1162.86 / 12 = 96.905
        self::assertEqualsWithDelta(96.91, $this->monthlyRevenueInEuro() - $before, 0.001);
    }

    private function monthlyRevenueInEuro(): float
    {
        foreach (TenantBillingService::getRevenueDashboard()['totals'] ?? [] as $total) {
            if (($total['currency'] ?? '') === 'eur') {
                return (float) $total['monthly'];
            }
        }

        return 0.0;
    }

    public function test_the_average_of_two_confirmed_hour_figures_moves_the_same_credits_on_both_sides(): void
    {
        $requester = $this->memberWithTwentyHours();
        $provider = $this->memberWithTwentyHours();
        $listing = Listing::factory()->create(['tenant_id' => $this->testTenantId, 'user_id' => $provider->id, 'type' => 'offer']);
        $exchange = ExchangeRequest::factory()->forTenant($this->testTenantId)->create([
            'listing_id' => $listing->id,
            'requester_id' => $requester->id,
            'provider_id' => $provider->id,
            'status' => 'pending_confirmation',
            'proposed_hours' => 5,
            'provider_confirmed_at' => now(),
            'provider_confirmed_hours' => 5.17,
        ]);
        Sanctum::actingAs($requester, ['*']);

        $this->apiPost("/v2/exchanges/{$exchange->id}/confirm", ['hours' => 4.96])
            ->assertOk()
            ->assertJsonPath('data.status', 'completed');

        // (4.96 + 5.17) / 2 = 5.065
        self::assertSame('5.07', (string) DB::table('exchange_requests')->where('id', $exchange->id)->value('final_hours'));
        self::assertSame('14.93', (string) DB::table('users')->where('id', $requester->id)->value('balance'));
        self::assertSame('25.07', (string) DB::table('users')->where('id', $provider->id)->value('balance'));
    }

    private function memberWithTwentyHours(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'balance' => 20,
        ]);
    }

    public function test_the_hours_a_dispute_may_be_settled_at(): void
    {
        BrokerControlConfigService::updateConfig(['max_hour_variance_percent' => 15]);

        // 6.50 less 15% = 5.525; 6.50 plus 15% = 7.475
        self::assertSame(['min_hours' => 5.53, 'max_hours' => 7.48], ExchangeWorkflowService::disputeHoursWindow(6.50));
        // 1.50 less 15% = 1.275; 1.50 plus 15% = 1.725
        self::assertSame(['min_hours' => 1.28, 'max_hours' => 1.73], ExchangeWorkflowService::disputeHoursWindow(1.50));
    }

    public function test_an_equal_share_of_a_group_exchange(): void
    {
        $people = [['user_id' => 1, 'role' => 'provider', 'hours' => 0.0, 'weight' => 1.0]];
        for ($id = 2; $id <= 13; $id++) {
            $people[] = ['user_id' => $id, 'role' => 'receiver', 'hours' => 0.0, 'weight' => 1.0];
        }

        $lines = GroupExchangeSplitCalculator::compute('equal', 14.70, $people)['lines'];

        // 14.70 / 12 = 1.225 each; the last person takes what is left.
        self::assertSame(1.23, $lines[1]['hours']);
        self::assertSame(1.17, $lines[12]['hours']);
    }

    public function test_the_social_value_report_and_its_export(): void
    {
        DB::table('social_value_config')->updateOrInsert(
            ['tenant_id' => $this->testTenantId],
            ['hour_value_currency' => 'EUR', 'hour_value_amount' => 12.35, 'social_multiplier' => 3.50, 'reporting_period' => 'annually'],
        );
        $giver = $this->memberWithTwentyHours();
        $receiver = $this->memberWithTwentyHours();
        foreach (['2019-03-15 12:00:00' => 73.00, '2019-04-15 12:00:00' => 64.50] as $when => $hours) {
            DB::table('transactions')->insert([
                'tenant_id' => $this->testTenantId, 'sender_id' => $receiver->id, 'receiver_id' => $giver->id,
                'amount' => $hours, 'description' => 'Exchange', 'transaction_type' => 'exchange', 'status' => 'completed',
                'created_at' => $when, 'updated_at' => $when,
            ]);
        }

        $march = app(SocialValueService::class)->calculateSROI($this->testTenantId, ['from' => '2019-03-01', 'to' => '2019-03-31']);
        $april = app(SocialValueService::class)->calculateSROI($this->testTenantId, ['from' => '2019-04-01', 'to' => '2019-04-30']);

        // 73.00 x 12.35 = 901.55, x 3.5 = 3155.425, together 4056.975; 64.50 x 12.35 = 796.575
        self::assertSame(3155.43, $march['summary']['social_value']);
        self::assertSame(4056.98, $march['summary']['total_value']);
        self::assertSame(3155.43, $march['categories'][0]['social_value']);
        self::assertSame(796.58, $april['summary']['direct_value']);
        self::assertSame(796.58, $april['categories'][0]['direct_value']);

        $csv = app(ReportExportService::class)->export('social_value', $this->testTenantId, ['date_from' => '2019-03-01', 'date_to' => '2019-04-30'])['csv'];
        self::assertStringContainsString('3155.43', $csv);
        self::assertStringContainsString('796.58', $csv);
    }

    public function test_the_monthly_figures_of_the_social_value_report(): void
    {
        DB::table('social_value_config')->updateOrInsert(
            ['tenant_id' => $this->testTenantId],
            ['hour_value_currency' => 'EUR', 'hour_value_amount' => 12.35, 'social_multiplier' => 3.50, 'reporting_period' => 'annually'],
        );
        DB::table('transactions')->where('tenant_id', $this->testTenantId)->delete();
        [$member, $other] = [$this->memberWithTwentyHours(), $this->memberWithTwentyHours()];
        $this->exchange($member, $other, 4.50, (string) now()->startOfMonth()->subMonth());
        $this->exchange($member, $other, 3.00, (string) now()->startOfMonth());

        [$lastMonth, $thisMonth] = app(SocialValueService::class)->calculateSROI($this->testTenantId)['monthly_trend'];

        // 4.50 x 12.35 = 55.575; 3.00 x 12.35 = 37.05, x 3.5 = 129.675, together 166.725
        self::assertSame(55.58, $lastMonth['direct_value']);
        self::assertSame(129.68, $thisMonth['social_value']);
        self::assertSame(166.73, $thisMonth['total_value']);
    }

    public function test_a_card_donation_typed_with_three_decimals_is_charged_what_is_recorded(): void
    {
        config(['services.stripe.secret' => 'sk_test_rounding_fake']);
        $charged = [];
        ApiRequestor::setHttpClient(new class ($charged) implements ClientInterface {
            /** @param array<int, int> $charged */
            public function __construct(private array &$charged)
            {
            }

            public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1')
            {
                if (str_contains($absUrl, '/v1/customers')) {
                    return [json_encode(['id' => 'cus_rounding_fake', 'object' => 'customer']), 200, []];
                }
                $this->charged[] = (int) $params['amount'];
                $id = 'pi_rounding_' . bin2hex(random_bytes(4));

                return [json_encode(['id' => $id, 'object' => 'payment_intent', 'client_secret' => $id . '_secret_fake']), 200, []];
            }
        });
        $donor = User::factory()->forTenant($this->testTenantId)->create();
        $currency = strtolower(TenantContext::getCurrency());

        foreach ([1.005, 1.255, 8.575] as $amount) {
            $result = StripeDonationService::createPaymentIntent((int) $donor->id, $this->testTenantId, [
                'amount' => $amount, 'currency' => $currency,
            ]);
            $recorded = (string) DB::table('vol_donations')->where('id', $result['donation_id'])->value('amount');

            self::assertSame($recorded, number_format(end($charged) / 100, 2, '.', ''), "typed {$amount}");
        }
    }

    public function test_credits_converted_at_a_partner_rate(): void
    {
        DB::table('federation_cc_node_config')->updateOrInsert(
            ['tenant_id' => $this->testTenantId],
            ['node_slug' => 'rounding-node', 'display_name' => 'Rounding', 'exchange_rate' => 0.5025, 'parent_node_slug' => 'rounding-parent', 'parent_node_url' => 'https://93.184.216.34'],
        );

        // 2.50 x 0.5025 = 1.25625
        self::assertSame(1.2563, CreditCommonsNodeService::convertAmount(2.50, 'rounding-parent', $this->testTenantId));

        $this->mock(FederationFeatureService::class)->shouldReceive('isExternalProtocolEnabled')->andReturnTrue();
        Http::fake(['*' => Http::response([])]);
        CreditCommonsNodeService::relayTransaction(['payer' => 'rounding-node/ann', 'payee' => 'rounding-parent/bob', 'quant' => 2.50], $this->testTenantId);
        Http::assertSent(static fn (Request $request): bool => $request['quant'] === 1.2563);
    }

    public function test_progress_on_a_goal_given_as_a_percentage(): void
    {
        $owner = $this->memberWithTwentyHours();
        $goal = Goal::factory()->create(['tenant_id' => $this->testTenantId, 'user_id' => $owner->id, 'status' => 'active', 'target_value' => 0.35, 'current_value' => 0]);
        app(GoalCheckinService::class)->create($goal->id, $owner->id, ['progress_percent' => 90]);

        // 0.35 x 90% = 0.315
        self::assertSame(0.32, (float) DB::table('goals')->where('id', $goal->id)->value('current_value'));

        $goal = Goal::factory()->create(['tenant_id' => $this->testTenantId, 'user_id' => $owner->id, 'status' => 'active', 'target_value' => 1.14]);
        app(GoalProgressService::class)->seedDefaultMilestones($goal);

        // 1.14 x 75% = 0.855
        self::assertSame(0.86, (float) DB::table('goal_milestones')->where('goal_id', $goal->id)->where('target_percent', 75)->value('target_value'));
    }

    public function test_the_value_estimates_in_the_impact_report(): void
    {
        DB::table('social_value_config')->updateOrInsert(
            ['tenant_id' => $this->testTenantId],
            ['hour_value_currency' => 'EUR', 'hour_value_amount' => 19.50, 'social_multiplier' => 3.50, 'reporting_period' => 'annually'],
        );
        $giver = $this->memberWithTwentyHours();
        $receiver = $this->memberWithTwentyHours();
        foreach (['2019-03-15 12:00:00' => 0.29, '2019-05-15 12:00:00' => 0.30] as $when => $hours) {
            DB::table('transactions')->insert([
                'tenant_id' => $this->testTenantId, 'sender_id' => $receiver->id, 'receiver_id' => $giver->id,
                'amount' => $hours, 'description' => 'Exchange', 'transaction_type' => 'exchange', 'status' => 'completed',
                'created_at' => $when, 'updated_at' => $when,
            ]);
        }
        $report = app(MunicipalImpactReportService::class);
        $march = $report->summary($this->testTenantId, ['date_from' => '2019-03-01', 'date_to' => '2019-03-31']);
        $may = $report->summary($this->testTenantId, ['date_from' => '2019-05-01', 'date_to' => '2019-05-31', 'audience' => 'canton']);

        // 0.29 x 19.50 = 5.655; 0.30 x 19.50 = 5.85, x 3.5 = 20.475 and x 1.5 = 8.775
        self::assertSame(5.66, (float) $march['stats']['direct_value']);
        self::assertSame(20.48, $may['stats']['social_value']);
        self::assertContains(8.78, array_map(static fn (mixed $v): mixed => is_numeric($v) ? (float) $v : $v, Arr::dot($may['canton_variant'])));
    }

    public function test_hours_added_up_or_taken_off_each_other(): void
    {
        $member = $this->memberWithTwentyHours();
        $other = $this->memberWithTwentyHours();
        $this->exchange($member, $other, 0.35);
        $this->exchange($other, $member, 0.10);

        // 0.10 less 0.35 = -0.25; 0.35 and 0.10 = 0.45
        self::assertSame(-0.3, $this->netBalance($member));
        $row = collect(app(MemberReportService::class)->getTopContributors($this->testTenantId, 30, 1000))->firstWhere('id', $member->id);
        self::assertSame(0.5, $row['total_hours']);

        $member = $this->memberWithTwentyHours();
        $this->exchange($member, $other, 1.10);
        $this->exchange($other, $member, 1.15);

        // 1.15 less 1.10 = 0.05, but the computer holds 0.04999999999999982
        self::assertSame(0.1, $this->netBalance($member));
    }

    private function exchange(User $from, User $to, float $hours, ?string $when = null): void
    {
        DB::table('transactions')->insert([
            'tenant_id' => $this->testTenantId, 'sender_id' => $from->id, 'receiver_id' => $to->id,
            'amount' => $hours, 'description' => 'Exchange', 'transaction_type' => 'exchange', 'status' => 'completed',
            'created_at' => $when ?? now(), 'updated_at' => $when ?? now(),
        ]);
    }

    private function netBalance(User $member): float
    {
        return app(MemberActivityService::class)->getHoursSummary($member->id, $this->testTenantId)['net_balance'];
    }

    private function volunteer(User $member, float $hours, string $day): void
    {
        DB::table('vol_logs')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'hours' => $hours, 'status' => 'approved',
            'date_logged' => $day, 'created_at' => $day, 'updated_at' => $day,
        ]);
    }

    public function test_exchanged_and_volunteered_hours_added_up_in_the_impact_report(): void
    {
        $member = $this->memberWithTwentyHours();
        $this->exchange($member, $this->memberWithTwentyHours(), 0.10, '2019-03-15 12:00:00');
        $this->volunteer($member, 0.35, '2019-03-16');

        $report = app(MunicipalImpactReportService::class)->summary($this->testTenantId, [
            'date_from' => '2019-03-01', 'date_to' => '2019-03-31', 'audience' => 'canton',
        ]);

        // 0.35 and 0.10 = 0.45
        self::assertSame(0.5, $report['stats']['verified_hours']);
        self::assertSame(0.5, $report['canton_variant']['multi_node_total_hours']);
        self::assertSame(0.5, $report['trends'][0]['verified_hours']);
    }

    public function test_the_average_hours_of_a_volunteer(): void
    {
        DB::table('vol_logs')->where('tenant_id', $this->testTenantId)->delete();
        foreach (User::factory()->count(12)->forTenant($this->testTenantId)->create() as $i => $volunteer) {
            $this->volunteer($volunteer, $i < 6 ? 0.30 : 0.25, now()->subDay()->toDateString());
        }

        // 3.30 / 12 = 0.275
        self::assertSame(0.28, RegionalAnalyticsService::getVolunteerBreakdown($this->testTenantId)['avg_hours_per_volunteer']);
    }
}
