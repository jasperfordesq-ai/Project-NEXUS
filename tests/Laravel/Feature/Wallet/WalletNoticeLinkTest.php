<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Wallet;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\CreditDonationService;
use App\Services\VolunteerService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * A wallet notice about one transaction names that transaction.
 *
 * Every wallet bell, push and email used to link to `/wallet`, so a member who tapped
 * "Alice sent you 2 hours" had to find the entry in the list. The link is now
 * `/wallet?transaction={id}`: the phone app opens the transaction and both websites, which
 * have no page for one transaction, still open the wallet.
 *
 * Each case follows the link the way the app does, as the member who was told.
 */
final class WalletNoticeLinkTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_donation_notice_opens_the_donation(): void
    {
        $donor = User::factory()->forTenant($this->testTenantId)->create(['balance' => 10]);
        $member = $this->member();
        TenantContext::setById($this->testTenantId);

        $this->assertTrue(app(CreditDonationService::class)->donate(
            $this->testTenantId,
            (int) $donor->id,
            (int) $member->id,
            3,
            'thanks',
        ));

        $this->assertNoticeOpensTheMembersTransaction($member, 3.0);
    }

    public function test_an_admin_grant_notice_opens_the_grant(): void
    {
        $member = $this->member();
        $this->actingAsAdmin();

        $this->apiPost('/v2/admin/wallet/grant', [
            'user_id' => $member->id,
            'amount' => 4,
            'reason' => 'Welcome credits',
        ])->assertSuccessful();

        $this->assertNoticeOpensTheMembersTransaction($member, 4.0);
    }

    #[DataProvider('adjustments')]
    public function test_a_balance_adjustment_notice_opens_the_adjustment(float $amount, bool $withKey): void
    {
        $member = $this->member(20);
        $this->actingAsAdmin();

        $this->apiPost('/v2/admin/timebanking/adjust-balance', [
            'user_id' => $member->id,
            'amount' => $amount,
            'reason' => 'Correction for a missed exchange',
        ], $withKey ? ['Idempotency-Key' => 'adjust-' . uniqid('', true)] : [])->assertOk();

        $this->assertNoticeOpensTheMembersTransaction($member, abs($amount));
    }

    /** @return array<string, array{0: float, 1: bool}> */
    public static function adjustments(): array
    {
        return [
            'credits added' => [5.0, false],
            'credits removed' => [-2.5, false],
            'with an idempotency key' => [5.0, true],
        ];
    }

    public function test_a_volunteer_payment_notice_opens_the_payment_when_the_organisation_approves(): void
    {
        $member = $this->member();
        $owner = User::factory()->forTenant($this->testTenantId)->create();
        $logId = $this->pendingHours($member, $owner);

        TenantContext::setById($this->testTenantId);
        $this->assertTrue(VolunteerService::verifyHours($logId, (int) $owner->id, 'approve'));

        $this->assertNoticeOpensTheMembersTransaction($member, 3.0, 'vol_hours_approved');
        $this->assertVolunteerEmailOpensTheSameTransaction($member);
    }

    public function test_a_volunteer_payment_notice_opens_the_payment_when_an_admin_approves(): void
    {
        $member = $this->member();
        $logId = $this->pendingHours($member, User::factory()->forTenant($this->testTenantId)->create());
        $this->actingAsAdmin();

        $this->apiPost("/v2/admin/volunteering/hours/{$logId}/verify", ['action' => 'approve'])
            ->assertOk()
            ->assertJsonPath('data.paid', true);

        $this->assertNoticeOpensTheMembersTransaction($member, 3.0, 'vol_hours_approved');
        $this->assertVolunteerEmailOpensTheSameTransaction($member);
    }

    /** Three hours waiting for approval, at an approved organisation run by $owner. */
    private function pendingHours(User $member, User $owner): int
    {
        $organizationId = (int) DB::table('vol_organizations')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $owner->id,
            'name' => 'Notice Link Org',
            'status' => 'approved',
            'balance' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return (int) DB::table('vol_logs')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $member->id,
            'organization_id' => $organizationId,
            'date_logged' => now()->toDateString(),
            'hours' => 3,
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function assertVolunteerEmailOpensTheSameTransaction(User $member): void
    {
        $link = (string) DB::table('notifications')->where('user_id', $member->id)
            ->where('type', 'vol_hours_approved')->value('link');
        $email = (string) DB::table('notification_queue')->where('user_id', $member->id)
            ->where('activity_type', 'vol_hours_approved')->value('email_body');

        $this->assertStringContainsString($link . '"', $email);
    }

    private function member(float $balance = 0): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'balance' => $balance,
            'status' => 'active',
            'is_approved' => true,
        ]);
    }

    private function actingAsAdmin(): void
    {
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create());
    }

    private function assertNoticeOpensTheMembersTransaction(User $member, float $amount, string $type = 'transaction'): void
    {
        $link = (string) DB::table('notifications')
            ->where('tenant_id', $this->testTenantId)
            ->where('user_id', $member->id)
            ->where('type', $type)
            ->value('link');

        $this->assertMatchesRegularExpression('#^/wallet\?transaction=[1-9][0-9]*$#', $link);
        parse_str((string) parse_url($link, PHP_URL_QUERY), $query);

        Sanctum::actingAs($member);
        $response = $this->apiGet('/v2/wallet/transactions/' . $query['transaction'])->assertOk();
        $this->assertEqualsWithDelta($amount, (float) $response->json('data.amount'), 0.001);
    }
}
