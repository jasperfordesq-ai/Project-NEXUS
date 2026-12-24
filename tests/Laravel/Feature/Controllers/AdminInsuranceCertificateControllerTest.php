<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\User;
use App\Services\EmailDispatchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Feature tests for AdminInsuranceCertificateController.
 *
 * Covers list, stats, show, store, update, verify, reject, destroy, getUserCertificates.
 */
class AdminInsuranceCertificateControllerTest extends TestCase
{
    use DatabaseTransactions;

    // ================================================================
    // STATS — GET /v2/admin/insurance/stats
    // ================================================================

    public function test_stats_returns_200_for_admin(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);

        $response = $this->apiGet('/v2/admin/insurance/stats');

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_stats_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiGet('/v2/admin/insurance/stats');

        $response->assertStatus(403);
    }

    public function test_stats_returns_401_for_unauthenticated(): void
    {
        $response = $this->apiGet('/v2/admin/insurance/stats');

        $response->assertStatus(401);
    }

    // ================================================================
    // LIST — GET /v2/admin/insurance
    // ================================================================

    public function test_list_returns_200_for_admin(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);

        $response = $this->apiGet('/v2/admin/insurance');

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_list_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiGet('/v2/admin/insurance');

        $response->assertStatus(403);
    }

    /**
     * Every row on the coordinator's insurance page said "Unknown member": the
     * list stopped sending names when the service was rewritten in March 2026.
     */
    public function test_list_says_whose_certificate_it_is_and_who_checked_it(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'first_name' => 'Ivy',
            'last_name' => 'Policyholder',
            'email' => 'ivy.policyholder@example.test',
            'avatar_url' => '/uploads/ivy.jpg',
        ]);
        $checker = User::factory()->forTenant($this->testTenantId)->admin()->create([
            'first_name' => 'Vera',
            'last_name' => 'Checker',
        ]);
        $checked = $this->createCertificateForUser($member, ['status' => 'verified', 'verified_by' => $checker->id]);
        $waiting = $this->createCertificateForUser($member);
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create(['role' => 'coordinator']));

        $rows = collect($this->apiGet('/v2/admin/insurance?per_page=100')->assertStatus(200)->json('data'))->keyBy('id');

        foreach ([$checked, $waiting] as $id) {
            $this->assertSame('Ivy', $rows[$id]['first_name'] ?? null);
            $this->assertSame('Policyholder', $rows[$id]['last_name'] ?? null);
            $this->assertSame('ivy.policyholder@example.test', $rows[$id]['email'] ?? null);
            $this->assertSame('/uploads/ivy.jpg', $rows[$id]['avatar_url'] ?? null);
        }
        $this->assertSame('Vera', $rows[$checked]['verifier_first_name'] ?? null);
        $this->assertSame('Checker', $rows[$checked]['verifier_last_name'] ?? null);
        $this->assertNull($rows[$waiting]['verifier_first_name']);
    }

    /** An organisation account is known by its trading name, not its contact person. */
    public function test_list_sends_an_organisations_own_name(): void
    {
        $id = $this->createCertificateForUser(User::factory()->forTenant($this->testTenantId)->create([
            'profile_type' => 'organisation',
            'organization_name' => 'Riverside Repair Shed',
        ]));
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create());

        $row = collect($this->apiGet('/v2/admin/insurance?per_page=100')->json('data'))->firstWhere('id', $id);

        $this->assertSame('organisation', $row['profile_type'] ?? null);
        $this->assertSame('Riverside Repair Shed', $row['organization_name'] ?? null);
    }

    /** The search box on that page says "Search by member name". */
    public function test_list_search_finds_a_member_by_first_name_surname_or_both(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'first_name' => 'Quillon',
            'last_name' => 'Zephyrstone',
        ]);
        $wanted = $this->createCertificateForUser($member);
        $other = $this->createCertificateForUser(User::factory()->forTenant($this->testTenantId)->create());
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create());

        foreach (['Quillon', 'zephyrstone', 'Quillon Zephyrstone'] as $search) {
            $response = $this->apiGet('/v2/admin/insurance?per_page=100&search=' . urlencode($search));

            $this->assertSame([$wanted], collect($response->json('data'))->pluck('id')->all(), $search);
            $this->assertSame(1, $response->json('meta.total'), $search);
        }
        $ids = collect($this->apiGet('/v2/admin/insurance?per_page=100&search=Audit+Insurance')->json('data'))->pluck('id');
        $this->assertTrue($ids->contains($wanted) && $ids->contains($other), 'searching by insurer still works');
    }

    /** A row that points at another community's account must not reveal who that is. */
    public function test_list_never_names_somebody_from_another_community(): void
    {
        $id = $this->createCertificateForUser(User::factory()->forTenant(999)->create([
            'first_name' => 'Elsewhere',
            'last_name' => 'Person',
        ]));
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create());

        $row = collect($this->apiGet('/v2/admin/insurance?per_page=100')->json('data'))->firstWhere('id', $id);

        $this->assertNotNull($row, 'the record itself is still listed');
        $this->assertNull($row['first_name']);
        $this->assertNull($row['email']);
        $this->assertSame([], $this->apiGet('/v2/admin/insurance?search=Elsewhere')->json('data'));
    }

    /**
     * "Manage" on a member's page in the admin area opens this list with that
     * member's id. The page named the member in a banner, but nothing here read
     * the id, so the certificates under the banner were everybody's.
     */
    public function test_list_shows_only_the_member_asked_for(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        $verified = $this->createCertificateForUser($member, ['status' => 'verified']);
        $waiting = $this->createCertificateForUser($member);
        $somebodyElses = $this->createCertificateForUser(User::factory()->forTenant($this->testTenantId)->create());
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create(['role' => 'coordinator']));

        $theirs = $this->apiGet('/v2/admin/insurance?per_page=100&user_id=' . $member->id)->assertStatus(200);

        $this->assertEqualsCanonicalizing([$verified, $waiting], array_column($theirs->json('data'), 'id'));
        $this->assertSame(2, $theirs->json('meta.total'));

        // A tab narrows within that member, not across the community again.
        $tab = $this->apiGet('/v2/admin/insurance?per_page=100&status=verified&user_id=' . $member->id);
        $this->assertSame([$verified], array_column($tab->json('data'), 'id'));

        // "Clear filter" asks for nobody in particular: everybody is back.
        $everybody = array_column($this->apiGet('/v2/admin/insurance?per_page=100')->json('data'), 'id');
        $this->assertContains($somebodyElses, $everybody);
        $this->assertContains($verified, $everybody);
    }

    /** The table asks for one page at a time, and Export CSV reads the pages to the end. */
    public function test_list_pages_through_one_members_certificates(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        $other = User::factory()->forTenant($this->testTenantId)->create();
        $newestFirst = [];
        foreach (range(1, 12) as $minutesAgo) {
            $newestFirst[] = $this->createCertificateForUser($member, ['created_at' => now()->subMinutes($minutesAgo)]);
            $this->createCertificateForUser($other, ['created_at' => now()->subMinutes($minutesAgo)]);
        }
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create());

        $first = $this->apiGet('/v2/admin/insurance?per_page=10&page=1&user_id=' . $member->id)->assertStatus(200);
        $second = $this->apiGet('/v2/admin/insurance?per_page=10&page=2&user_id=' . $member->id)->assertStatus(200);

        $this->assertSame($newestFirst, array_column([...$first->json('data'), ...$second->json('data')], 'id'));
        $this->assertSame([12, 2, true], [$first->json('meta.total'), $first->json('meta.total_pages'), $first->json('meta.has_more')]);
        $this->assertFalse($second->json('meta.has_more'));
    }

    /**
     * Asking for a member of another community finds nothing: not their
     * certificates, and not this community's list instead.
     */
    public function test_list_for_a_member_of_another_community_is_empty(): void
    {
        $outsider = User::factory()->forTenant(999)->create();
        $this->createCertificateForUser($outsider, ['tenant_id' => 999]);
        $local = User::factory()->forTenant($this->testTenantId)->create();
        $localCertificate = $this->createCertificateForUser($local);
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create());

        $response = $this->apiGet('/v2/admin/insurance?per_page=100&user_id=' . $outsider->id)->assertStatus(200);

        $this->assertSame([], $response->json('data'));
        $this->assertSame(0, $response->json('meta.total'));
        // list() answers a failed query with an empty list too, so show that
        // the same question about a member of this community does find them.
        $ids = array_column($this->apiGet('/v2/admin/insurance?per_page=100&user_id=' . $local->id)->json('data'), 'id');
        $this->assertSame([$localCertificate], $ids);
    }

    // ================================================================
    // SHOW — GET /v2/admin/insurance/{id}
    // ================================================================

    public function test_show_returns_404_for_nonexistent_certificate(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);

        $response = $this->apiGet('/v2/admin/insurance/99999');

        $response->assertStatus(404);
    }

    // ================================================================
    // STORE — POST /v2/admin/insurance
    // ================================================================

    public function test_store_requires_user_id(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);

        $response = $this->apiPost('/v2/admin/insurance', [
            'insurance_type' => 'public_liability',
        ]);

        $response->assertStatus(422);
    }

    public function test_store_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiPost('/v2/admin/insurance', [
            'user_id' => 1,
            'insurance_type' => 'public_liability',
        ]);

        $response->assertStatus(403);
    }

    // ================================================================
    // REJECT — POST /v2/admin/insurance/{id}/reject
    // ================================================================

    public function test_reject_requires_reason(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);

        $response = $this->apiPost('/v2/admin/insurance/1/reject', []);

        $response->assertStatus(422);
    }

    public function test_verify_sends_insurance_certificate_email_with_tenant_evidence(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'insurance-verified@example.test',
        ]);
        $mailer = $this->fakeEmailDispatchService();
        $certificateId = $this->createCertificateForUser($member);
        Sanctum::actingAs($admin);

        $response = $this->apiPost('/v2/admin/insurance/' . $certificateId . '/verify');

        $response->assertStatus(200);
        $response->assertJsonPath('data.email_sent', true);
        $this->assertCount(1, $mailer->sends);
        $this->assertSame('insurance-verified@example.test', $mailer->sends[0]['to']);
        $this->assertSame('insurance_certificate', $mailer->sends[0]['options']['category']);
        $this->assertSame($this->testTenantId, $mailer->sends[0]['options']['tenant_id']);
    }

    public function test_reject_sends_insurance_certificate_email_with_reason_and_tenant_evidence(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'insurance-rejected@example.test',
        ]);
        $mailer = $this->fakeEmailDispatchService();
        $certificateId = $this->createCertificateForUser($member);
        Sanctum::actingAs($admin);

        $response = $this->apiPost('/v2/admin/insurance/' . $certificateId . '/reject', [
            'reason' => 'Need updated expiry date',
        ]);

        $response->assertStatus(200);
        $response->assertJsonPath('data.email_sent', true);
        $this->assertCount(1, $mailer->sends);
        $this->assertSame('insurance-rejected@example.test', $mailer->sends[0]['to']);
        $this->assertSame('insurance_certificate', $mailer->sends[0]['options']['category']);
        $this->assertSame($this->testTenantId, $mailer->sends[0]['options']['tenant_id']);
        $this->assertStringContainsString('Need updated expiry date', $mailer->sends[0]['body']);
    }

    // ================================================================
    // DELETE — DELETE /v2/admin/insurance/{id}
    // ================================================================

    public function test_destroy_returns_404_for_nonexistent_certificate(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);

        $response = $this->apiDelete('/v2/admin/insurance/99999');

        $response->assertStatus(404);
    }

    // ================================================================
    // USER CERTIFICATES — GET /v2/admin/insurance/user/{userId}
    // ================================================================

    public function test_user_certificates_returns_200_for_admin(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($admin);

        $response = $this->apiGet('/v2/admin/insurance/user/' . $user->id);

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_user_certificates_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiGet('/v2/admin/insurance/user/1');

        $response->assertStatus(403);
    }

    // ================================================================
    // "EXPIRING SOON" FOLLOWS THE COMMUNITY'S OWN WARNING SETTING
    // ================================================================

    /**
     * The broker Configuration page offers "Insurance expiry warning (days)".
     * Until 1 Dec 2026 only the days-left label on the page read it: the
     * Expiring Soon tab and its count used a fixed 30 days.
     */
    public function test_expiring_soon_list_follows_the_communitys_warning_days(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);
        $member = User::factory()->forTenant($this->testTenantId)->create();
        $certificateId = $this->createCertificateForUser($member, [
            'status' => 'verified',
            'expiry_date' => now()->addDays(45)->toDateString(),
        ]);

        // Nothing saved: the default window of 30 days does not reach 45.
        $this->setInsuranceWarningDays(null);
        $ids = array_column($this->apiGet('/v2/admin/insurance?expiring_soon=1&per_page=100')->assertStatus(200)->json('data'), 'id');
        $this->assertNotContains($certificateId, $ids);

        // The community asks for 60 days' warning: 45 days away is now "soon".
        $this->setInsuranceWarningDays(60);
        $ids = array_column($this->apiGet('/v2/admin/insurance?expiring_soon=1&per_page=100')->assertStatus(200)->json('data'), 'id');
        $this->assertContains($certificateId, $ids);

        // And a shorter window drops a certificate the fixed 30 days would list.
        $nearId = $this->createCertificateForUser($member, [
            'status' => 'verified',
            'expiry_date' => now()->addDays(20)->toDateString(),
        ]);
        $this->setInsuranceWarningDays(7);
        $ids = array_column($this->apiGet('/v2/admin/insurance?expiring_soon=1&per_page=100')->assertStatus(200)->json('data'), 'id');
        $this->assertNotContains($nearId, $ids);
        $this->assertNotContains($certificateId, $ids);
    }

    public function test_expiring_soon_count_follows_the_communitys_warning_days(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);
        $member = User::factory()->forTenant($this->testTenantId)->create();

        $this->setInsuranceWarningDays(null);
        $before = (int) $this->apiGet('/v2/admin/insurance/stats')->assertStatus(200)->json('data.expiring_soon');

        $this->createCertificateForUser($member, [
            'status' => 'verified',
            'expiry_date' => now()->addDays(45)->toDateString(),
        ]);

        $this->assertSame($before, (int) $this->apiGet('/v2/admin/insurance/stats')->json('data.expiring_soon'));

        $this->setInsuranceWarningDays(60);
        $this->assertSame($before + 1, (int) $this->apiGet('/v2/admin/insurance/stats')->json('data.expiring_soon'));
    }

    /**
     * The number on the Expiring Soon card never counted rejected or revoked
     * certificates. Until 2 Dec 2026 the list behind the card did show them,
     * so a broker could open the tab and find more rows than the card said.
     */
    public function test_expiring_soon_list_and_count_leave_out_the_same_certificates(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);
        $member = User::factory()->forTenant($this->testTenantId)->create();
        $this->setInsuranceWarningDays(null);

        $soon = now()->addDays(5)->toDateString();
        $verifiedId = $this->createCertificateForUser($member, ['status' => 'verified', 'expiry_date' => $soon]);
        $rejectedId = $this->createCertificateForUser($member, ['status' => 'rejected', 'expiry_date' => $soon]);
        $revokedId = $this->createCertificateForUser($member, ['status' => 'revoked', 'expiry_date' => $soon]);
        $expiredId = $this->createCertificateForUser($member, ['status' => 'expired', 'expiry_date' => $soon]);

        $ids = array_column(
            $this->apiGet('/v2/admin/insurance?expiring_soon=1&per_page=100')->assertStatus(200)->json('data'),
            'id'
        );

        $this->assertContains($verifiedId, $ids);
        $this->assertNotContains($rejectedId, $ids);
        $this->assertNotContains($revokedId, $ids);
        $this->assertNotContains($expiredId, $ids);

        // The card and the list behind it agree.
        $count = (int) $this->apiGet('/v2/admin/insurance/stats')->assertStatus(200)->json('data.expiring_soon');
        $this->assertCount($count, $ids);
    }

    public function test_a_warning_setting_outside_the_pages_range_is_held_to_it(): void
    {
        // The save endpoint stores the number as sent, so the reader clamps to
        // the 1 to 365 the page allows rather than trust the stored value.
        $this->setInsuranceWarningDays(0);
        $this->assertSame(1, \App\Services\BrokerControlConfigService::insuranceExpiryWarningDays($this->testTenantId));
        $this->setInsuranceWarningDays(5000);
        $this->assertSame(365, \App\Services\BrokerControlConfigService::insuranceExpiryWarningDays($this->testTenantId));
        $this->setInsuranceWarningDays(null);
        $this->assertSame(
            \App\Services\BrokerControlConfigService::DEFAULT_INSURANCE_EXPIRY_WARNING_DAYS,
            \App\Services\BrokerControlConfigService::insuranceExpiryWarningDays($this->testTenantId)
        );
    }

    /** Sets (or, with null, clears) the community's saved warning days. */
    private function setInsuranceWarningDays(?int $days): void
    {
        DB::table('tenant_settings')
            ->where('tenant_id', $this->testTenantId)
            ->where('setting_key', 'broker_config')
            ->delete();
        if ($days === null) {
            return;
        }
        DB::table('tenant_settings')->insert([
            'tenant_id' => $this->testTenantId,
            'setting_key' => 'broker_config',
            'setting_value' => json_encode(['insurance_expiry_warning_days' => $days]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createCertificateForUser(User $user, array $overrides = []): int
    {
        return (int) DB::table('insurance_certificates')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId,
            'user_id' => $user->id,
            'insurance_type' => 'public_liability',
            'provider_name' => 'Audit Insurance Co',
            'policy_number' => 'AUDIT-123',
            'status' => 'submitted',
            'created_at' => now(),
            'updated_at' => now(),
        ], $overrides));
    }

    private function fakeEmailDispatchService(): EmailDispatchService
    {
        $mailer = new class extends EmailDispatchService {
            /** @var list<array{to:string,subject:string,body:string,options:array<string,mixed>}> */
            public array $sends = [];

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                $this->sends[] = [
                    'to' => $to,
                    'subject' => $subject,
                    'body' => $body,
                    'options' => $options,
                ];

                return true;
            }
        };

        app()->instance(EmailDispatchService::class, $mailer);

        return $mailer;
    }
}
