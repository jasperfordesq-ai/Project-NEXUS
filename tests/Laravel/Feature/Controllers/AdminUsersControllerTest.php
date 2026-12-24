<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\TokenService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\RateLimiter;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Feature tests for AdminUsersController.
 *
 * Covers index, show, store, update, destroy, approve, suspend, ban,
 * reactivate, reset2fa, addBadge, removeBadge, impersonate,
 * setSuperAdmin, recheckBadges, getConsents, setPassword,
 * sendPasswordReset, sendWelcomeEmail.
 */
class AdminUsersControllerTest extends TestCase
{
    use DatabaseTransactions;

    public function test_emailed_admin_created_accounts_use_one_time_tenant_bound_set_password_links(): void
    {
        // This test exercises six reset submissions; the separate route-level
        // five-per-minute throttle is covered elsewhere.
        $this->withoutMiddleware(\Illuminate\Routing\Middleware\ThrottleRequests::class);
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $adminAuthorization = 'Bearer ' . app(TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        );
        $mailer = new AdminUsersSuccessfulEmailDispatchService();
        app()->instance(EmailDispatchService::class, $mailer);
        Http::fake(['api.pwnedpasswords.com/*' => Http::response('', 200)]);
        foreach (['member', 'broker', 'admin'] as $role) {
            $this->withHeader('Authorization', $adminAuthorization);
            $email = 'invite-' . $role . '-' . uniqid('', true) . '@example.test';
            $submittedPassword = 'Admin-chosen-password-' . $role . '-123';
            $response = $this->apiPost('/v2/admin/users', [
                'first_name' => 'Invitation',
                'last_name' => ucfirst($role),
                'email' => $email,
                'role' => $role,
                'password' => $submittedPassword,
                'send_welcome_email' => true,
            ]);
            $response->assertStatus(201);
            $response->assertJsonPath('data.welcome_email_sent', true);

            $userId = (int) $response->json('data.id');
            $storedHash = (string) DB::table('users')->where('id', $userId)->value('password_hash');
            $this->assertFalse(Hash::check($submittedPassword, $storedHash));
            $mail = end($mailer->calls);
            $this->assertSame($email, $mail['to']);
            $this->assertSame('admin_welcome', $mail['options']['category']);
            $this->assertStringNotContainsString($submittedPassword, $mail['body']);
            $this->assertSame(1, preg_match('/token=([a-f0-9]{64})/', $mail['body'], $matches));
            $token = $matches[1];
            $this->assertDatabaseHas('password_resets', [
                'email' => $email,
                'tenant_id' => $this->testTenantId,
                'token' => hash('sha256', $token),
            ]);

            RateLimiter::clear('api:reset_password:ip:' . request()->ip());
            RateLimiter::clear("api:reset_password:user:{$admin->id}");
            $this->withHeader('Authorization', '');
            if ($role === 'member') {
                $this->withHeader('X-Tenant-ID', '1')->postJson('/api/auth/reset-password', [
                    'token' => $token,
                    'password' => 'Member-chosen-password-456',
                    'password_confirmation' => 'Member-chosen-password-456',
                ])->assertStatus(400);
                $this->assertDatabaseHas('password_resets', ['email' => $email, 'token' => hash('sha256', $token)]);

                // An invitation lives 7 days by its own expires_at (owner
                // decision, 8 Oct 2026; was 1 hour by age): an expired one is
                // refused. AccountInvitationLinkTest covers the 7-day window.
                DB::table('password_resets')->where('email', $email)->where('tenant_id', $this->testTenantId)
                    ->update(['expires_at' => DB::raw('DATE_SUB(NOW(), INTERVAL 1 MINUTE)')]);
                $this->withHeader('X-Tenant-ID', (string) $this->testTenantId)->postJson('/api/auth/reset-password', [
                    'token' => $token,
                    'password' => 'Member-chosen-password-456',
                    'password_confirmation' => 'Member-chosen-password-456',
                ])->assertStatus(400);
                DB::table('password_resets')->where('email', $email)->where('tenant_id', $this->testTenantId)
                    ->update(['expires_at' => DB::raw('DATE_ADD(NOW(), INTERVAL 7 DAY)')]);
            }

            $this->withHeader('X-Tenant-ID', (string) $this->testTenantId)->postJson('/api/auth/reset-password', [
                'token' => $token,
                'password' => 'Member-chosen-password-456',
                'password_confirmation' => 'Member-chosen-password-456',
            ])->assertStatus(200);
            $this->assertTrue(Hash::check('Member-chosen-password-456',
                (string) DB::table('users')->where('id', $userId)->value('password_hash')));
            $this->withHeader('X-Tenant-ID', (string) $this->testTenantId)->postJson('/api/auth/reset-password', [
                'token' => $token,
                'password' => 'Another-member-password-789',
                'password_confirmation' => 'Another-member-password-789',
            ])->assertStatus(400);
        }
    }

    public function test_admin_created_account_reports_invitation_failure_without_leaving_a_valid_link(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $email = 'invite-failure-' . uniqid('', true) . '@example.test';
        app()->instance(EmailDispatchService::class, new AdminUsersFailingEmailDispatchService());
        $this->withHeaders(['Authorization' => 'Bearer ' . app(TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $this->apiPost('/v2/admin/users', [
            'first_name' => 'Invitation',
            'last_name' => 'Failure',
            'email' => $email,
            'role' => 'member',
            'send_welcome_email' => true,
        ])->assertStatus(201)->assertJsonPath('data.welcome_email_sent', false);

        $this->assertSame(1, DB::table('users')->where('email', $email)
            ->where('tenant_id', $this->testTenantId)->count());
        $this->assertSame(0, DB::table('password_resets')->where('email', $email)
            ->where('tenant_id', $this->testTenantId)->count());
    }

    // ================================================================
    // INDEX — GET /v2/admin/users
    // ================================================================

    public function test_index_returns_200_for_admin(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiGet('/v2/admin/users');

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_index_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiGet('/v2/admin/users');

        $response->assertStatus(403);
    }

    public function test_index_returns_401_for_unauthenticated(): void
    {
        $response = $this->apiGet('/v2/admin/users');

        $response->assertStatus(401);
    }

    public function test_registration_alert_member_list_finds_an_incomplete_private_registrant_for_staff_only(): void
    {
        $registrant = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'private-registration-' . uniqid('', true) . '@example.test',
            'status' => 'active',
            'is_approved' => true,
            'onboarding_completed' => false,
            'privacy_profile' => 'connections',
        ]);

        foreach (['admin', 'broker', 'coordinator'] as $role) {
            $staff = User::factory()->forTenant($this->testTenantId)->create([
                'role' => $role, 'status' => 'active', 'is_approved' => true,
            ]);
            Sanctum::actingAs($staff, ['*']);
            $this->apiGet('/v2/admin/users?search=' . urlencode($registrant->email))
                ->assertStatus(200)
                ->assertJsonPath('data.0.id', $registrant->id);
        }

        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create(['role' => 'member']), ['*']);
        $this->apiGet('/v2/admin/users?search=' . urlencode($registrant->email))->assertStatus(403);
    }

    public function test_index_includes_email_activation_timestamp(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $verifiedAt = now()->subDay()->setMicrosecond(0);
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'activated-member-' . uniqid('', true) . '@example.test',
            'email_verified_at' => $verifiedAt,
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiGet('/v2/admin/users?search=' . urlencode($user->email));

        $response->assertStatus(200);
        $this->assertSame($verifiedAt->toDateTimeString(), $response->json('data.0.email_verified_at'));
    }

    public function test_index_no_location_filter_lists_only_members_with_an_empty_location_in_this_tenant(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['location' => 'Dublin']);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        // A unique surname keeps the check independent of however many location-less
        // members the shared test database already holds (the list is paginated).
        $marker = 'Noloc' . bin2hex(random_bytes(4));
        $make = fn (?string $location) => User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
            'last_name' => $marker,
            'location' => $location,
        ]);
        $withNull = $make(null);
        $withEmpty = $make('');
        $withSpaces = $make('   ');
        $withTabs = $make("\t \n");
        $withTown = $make('Cork');

        // Deleted and anonymised accounts lose their location, but can never be asked for one.
        $deleted = $make(null);
        DB::table('users')->where('id', $deleted->id)->update(['deleted_at' => now()]);
        $anonymised = $make(null);
        DB::table('users')->where('id', $anonymised->id)->update(['anonymized_at' => now()]);

        // A member with no location in ANOTHER community must never be listed.
        DB::table('tenants')->insertOrIgnore([
            'id' => 998,
            'name' => 'Other Tenant',
            'slug' => 'other-tenant-no-location',
            'is_active' => true,
            'depth' => 0,
            'allows_subtenants' => false,
        ]);
        $foreign = User::factory()->forTenant(998)->create([
            'status' => 'active',
            'is_approved' => true,
            'last_name' => $marker,
            'location' => null,
        ]);

        $response = $this->apiGet('/v2/admin/users?status=no_location&limit=100&search=' . $marker);

        $response->assertStatus(200);
        $ids = collect($response->json('data'))->pluck('id')->map(fn ($id) => (int) $id)->all();

        $this->assertContains($withNull->id, $ids);
        $this->assertContains($withEmpty->id, $ids);
        $this->assertContains($withSpaces->id, $ids);
        $this->assertContains($withTabs->id, $ids);
        $this->assertNotContains($withTown->id, $ids);
        $this->assertNotContains($foreign->id, $ids);
        $this->assertNotContains($deleted->id, $ids);
        $this->assertNotContains($anonymised->id, $ids);
        $this->assertCount(4, $ids);

        // And the filter really is the thing narrowing the list: without it the
        // member with a town is there too.
        $all = collect($this->apiGet('/v2/admin/users?limit=100&search=' . $marker)->json('data'))->pluck('id')->map(fn ($id) => (int) $id)->all();
        $this->assertContains($withTown->id, $all);
    }

    // ================================================================
    // SHOW — GET /v2/admin/users/{id}
    // ================================================================

    public function test_show_returns_200_for_existing_user(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create();
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiGet('/v2/admin/users/' . $user->id);

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_show_returns_badges_using_current_schema_columns(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create();

        DB::table('badges')->insertOrIgnore([
            'tenant_id' => $this->testTenantId,
            'badge_key' => 'welcome-helper',
            'name' => 'Welcome Helper',
            'description' => 'Completed the welcome helper path.',
            'icon' => 'fa-award',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('user_badges')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $user->id,
            'badge_key' => 'welcome-helper',
            'name' => 'Legacy Welcome Helper',
            'title' => 'Legacy Welcome Helper',
            'icon' => 'fa-star',
            'awarded_at' => now(),
        ]);

        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiGet('/v2/admin/users/' . $user->id);

        $response->assertStatus(200);
        $response->assertJsonPath('data.badges.0.slug', 'welcome-helper');
        $response->assertJsonPath('data.badges.0.name', 'Welcome Helper');
        $response->assertJsonPath('data.badges.0.description', 'Completed the welcome helper path.');
        $response->assertJsonPath('data.badges.0.icon', 'fa-award');
    }

    /**
     * The badge beside "Insurance Certificates" on the member's admin page, and
     * "Insurance" in the coordinators' member window. Until 24 Dec 2026 it said
     * "None" above a verified certificate: it came from a stored column that
     * nothing has written since 20 March 2026.
     */
    public function test_show_works_the_insurance_status_out_from_the_members_certificates(): void
    {
        $this->signInStaff('admin');

        // On record, oldest first, as [status, days until the expiry date] => the badge.
        $cases = [
            'nothing on record' => [[], 'none'],
            'checked, with no expiry date' => [[['verified', null]], 'verified'],
            'checked, and today is its last day' => [[['verified', 0]], 'verified'],
            'checked, but it ran out yesterday' => [[['verified', -1]], 'expired'],
            'marked as expired' => [[['expired', null]], 'expired'],
            'waiting to be checked' => [[['pending', 90]], 'pending'],
            'sent in by the member' => [[['submitted', 90]], 'pending'],
            'turned down' => [[['rejected', 90]], 'none'],
            'withdrawn' => [[['revoked', 90]], 'none'],
            'one in date, and a newer one that ran out' => [[['verified', 90], ['verified', -1]], 'verified'],
            'one in date, and its renewal waiting' => [[['verified', 9], ['submitted', 374]], 'verified'],
            'one that ran out, and its renewal waiting' => [[['verified', -1], ['submitted', 364]], 'pending'],
        ];

        $expected = $shown = [];
        foreach ($cases as $case => [$certificates, $badge]) {
            $member = User::factory()->forTenant($this->testTenantId)->create();
            foreach ($certificates as [$status, $days]) {
                $this->recordInsurance($member->id, $status, $days);
            }
            $expected[$case] = $badge;
            $shown[$case] = $this->apiGet('/v2/admin/users/' . $member->id)
                ->assertStatus(200)
                ->json('data.insurance_status');
        }

        $this->assertSame($expected, $shown);
    }

    /** The old column may still say "verified" for a member whose cover is long gone. */
    public function test_show_ignores_the_stored_insurance_status(): void
    {
        $this->signInStaff('broker');
        $member = User::factory()->forTenant($this->testTenantId)->create();
        DB::table('users')->where('id', $member->id)->update(['insurance_status' => 'verified']);

        $this->apiGet('/v2/admin/users/' . $member->id)
            ->assertStatus(200)
            ->assertJsonPath('data.insurance_status', 'none');
    }

    public function test_show_insurance_status_leaves_out_another_communitys_certificate(): void
    {
        $this->signInStaff('broker');
        $member = User::factory()->forTenant($this->testTenantId)->create();
        $this->recordInsurance($member->id, 'verified', 90, 999);

        $this->apiGet('/v2/admin/users/' . $member->id)
            ->assertStatus(200)
            ->assertJsonPath('data.insurance_status', 'none');
    }

    private function signInStaff(string $role): void
    {
        $staff = User::factory()->forTenant($this->testTenantId)->create(['role' => $role, 'status' => 'active']);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(TokenService::class)->generateToken(
            $staff->id, $staff->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);
    }

    private function recordInsurance(int $userId, string $status, ?int $daysLeft, ?int $tenantId = null): void
    {
        DB::table('insurance_certificates')->insert([
            'tenant_id' => $tenantId ?? $this->testTenantId,
            'user_id' => $userId,
            'insurance_type' => 'public_liability',
            'provider_name' => 'Test Mutual',
            'expiry_date' => $daysLeft === null ? null : now()->addDays($daysLeft)->toDateString(),
            'status' => $status,
        ]);
    }

    public function test_show_returns_404_for_nonexistent_user(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiGet('/v2/admin/users/99999');

        $response->assertStatus(404);
    }

    public function test_show_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiGet('/v2/admin/users/1');

        $response->assertStatus(403);
    }

    // ================================================================
    // APPROVE — POST /v2/admin/users/{id}/approve
    // ================================================================

    public function test_approve_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiPost('/v2/admin/users/1/approve');

        $response->assertStatus(403);
    }

    public function test_approve_returns_401_for_unauthenticated(): void
    {
        $response = $this->apiPost('/v2/admin/users/1/approve');

        $response->assertStatus(401);
    }

    public function test_approve_lifts_registration_pending_status_so_login_gate_passes(): void
    {
        // Registration on an approval-required tenant leaves status='pending'.
        // The login gate rejects that status before it ever reads is_approved,
        // so approval must flip BOTH — or the member gets the welcome email
        // and stays locked out.
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $pending = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'pending',
            'is_approved' => false,
            'email_verified_at' => now(),
        ]);
        $mailer = new AdminUsersSuccessfulEmailDispatchService();
        app()->instance(EmailDispatchService::class, $mailer);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/' . $pending->id . '/approve');

        $response->assertStatus(200);
        $row = DB::table('users')->where('id', $pending->id)->first(['status', 'is_approved']);
        $this->assertSame('active', strtolower((string) $row->status));
        $this->assertSame(1, (int) $row->is_approved);

        $gate = app(\App\Services\TenantSettingsService::class)->checkLoginGatesForUser(
            (array) DB::table('users')->where('id', $pending->id)->first()
        );
        $this->assertNull($gate, 'approved member must pass the login gates');
    }

    // ================================================================
    // REJECT — POST /v2/admin/users/{id}/reject
    //
    // 🔴 There was no way to reject an applicant at all. A community could
    // approve, suspend, ban or hard-delete, and nothing else — so a declined
    // registration was left pending indefinitely, invisibly and unreasoned, and
    // `users` had nowhere to record why. `users.status` did not even have a
    // 'rejected' value, though RegistrationService already wrote one on a lost
    // invite-code race; under this database's STRICT_TRANS_TABLES that threw,
    // so the invite race 500'd instead of returning its intended 422.
    // ================================================================

    public function test_reject_marks_a_pending_applicant_with_a_reason(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $pending = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'pending',
            'is_approved' => false,
            'email_verified_at' => now(),
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/' . $pending->id . '/reject', [
            'reason' => 'Outside the area this community covers',
        ]);

        $response->assertStatus(200);
        $response->assertJsonPath('data.rejected', true);

        $row = DB::table('users')->where('id', $pending->id)
            ->first(['status', 'is_approved', 'rejection_reason', 'rejected_at', 'rejected_by']);

        // The 'rejected' enum value must actually persist — this database runs
        // STRICT_TRANS_TABLES, so before the migration this write threw.
        $this->assertSame('rejected', strtolower((string) $row->status));
        $this->assertSame(0, (int) $row->is_approved);
        // The reason lives on the row, not only in a log.
        $this->assertSame('Outside the area this community covers', $row->rejection_reason);
        $this->assertNotNull($row->rejected_at);
        $this->assertEquals($admin->id, (int) $row->rejected_by);

        // The applicant is told, rather than left wondering.
        $this->assertDatabaseHas('notifications', ['user_id' => $pending->id]);

        // And it is durably audited.
        $audit = DB::table('org_audit_log')
            ->where('action', 'member_registration_rejected')
            ->where('target_user_id', $pending->id)
            ->first();
        $this->assertNotNull($audit, 'Rejecting an applicant must be audited.');
    }

    public function test_reject_requires_a_reason(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $pending = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'pending', 'is_approved' => false,
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $this->apiPost('/v2/admin/users/' . $pending->id . '/reject', ['reason' => '   '])
            ->assertStatus(400);

        $this->assertSame(
            'pending',
            strtolower((string) DB::table('users')->where('id', $pending->id)->value('status'))
        );
    }

    public function test_reject_refuses_an_already_approved_member(): void
    {
        // Rejecting is a decision about an APPLICANT. Removing an active member is
        // suspension or a ban — different decisions with different consequences.
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true,
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $this->apiPost('/v2/admin/users/' . $member->id . '/reject', ['reason' => 'Changed my mind'])
            ->assertStatus(400);

        $this->assertSame(
            'active',
            strtolower((string) DB::table('users')->where('id', $member->id)->value('status'))
        );
    }

    public function test_reject_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $this->apiPost('/v2/admin/users/1/reject', ['reason' => 'Nope'])->assertStatus(403);
    }

    public function test_approving_a_rejected_applicant_clears_the_rejection(): void
    {
        // A community must be able to change its mind without the applicant having
        // to register again.
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $rejected = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'pending',
            'is_approved' => false,
            'email_verified_at' => now(),
        ]);
        $mailer = new AdminUsersSuccessfulEmailDispatchService();
        app()->instance(EmailDispatchService::class, $mailer);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $this->apiPost('/v2/admin/users/' . $rejected->id . '/reject', ['reason' => 'Rejected in error'])
            ->assertStatus(200);

        $this->apiPost('/v2/admin/users/' . $rejected->id . '/approve')->assertStatus(200);

        $row = DB::table('users')->where('id', $rejected->id)
            ->first(['status', 'is_approved', 'rejection_reason', 'rejected_at', 'rejected_by']);

        $this->assertSame('active', strtolower((string) $row->status));
        $this->assertSame(1, (int) $row->is_approved);
        $this->assertNull($row->rejection_reason, 'Approving must clear the earlier rejection.');
        $this->assertNull($row->rejected_at);
        $this->assertNull($row->rejected_by);
    }

    public function test_approve_repairs_already_approved_account_stuck_on_pending_status(): void
    {
        // Accounts approved by the pre-fix endpoint ended up is_approved=1
        // with status still 'pending' (locked out). Re-approving must repair
        // them without re-granting welcome credits.
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $stuck = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'pending',
            'is_approved' => true,
            'email_verified_at' => now(),
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/' . $stuck->id . '/approve');

        $response->assertStatus(200);
        $response->assertJsonPath('data.already_approved', true);
        $this->assertSame(
            'active',
            strtolower((string) DB::table('users')->where('id', $stuck->id)->value('status'))
        );
    }

    public function test_bulk_approve_lifts_registration_pending_status(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $pending = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'pending',
            'is_approved' => false,
            'email_verified_at' => now(),
        ]);
        $mailer = new AdminUsersSuccessfulEmailDispatchService();
        app()->instance(EmailDispatchService::class, $mailer);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/bulk-approve', [
            'user_ids' => [$pending->id],
        ]);

        $response->assertStatus(200);
        $row = DB::table('users')->where('id', $pending->id)->first(['status', 'is_approved']);
        $this->assertSame('active', strtolower((string) $row->status));
        $this->assertSame(1, (int) $row->is_approved);
    }

    // ================================================================
    // SUSPEND — POST /v2/admin/users/{id}/suspend
    // ================================================================

    public function test_suspend_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiPost('/v2/admin/users/1/suspend');

        $response->assertStatus(403);
    }

    public function test_bulk_suspend_notifies_each_suspended_user(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $first = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $second = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $mailer = new AdminUsersSuccessfulEmailDispatchService();
        app()->instance(EmailDispatchService::class, $mailer);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/bulk-suspend', [
            'user_ids' => [$first->id, $second->id],
            'reason' => 'Policy review',
        ]);

        $response->assertStatus(200);
        $response->assertJsonPath('data.success', 2);
        $this->assertCount(2, $mailer->calls);
        $this->assertEqualsCanonicalizing(
            [$first->email, $second->email],
            array_column($mailer->calls, 'to')
        );
        foreach ($mailer->calls as $call) {
            $this->assertSame('admin_user_status', $call['options']['category']);
            $this->assertSame($this->testTenantId, $call['options']['tenant_id']);
        }
        $this->assertSame(1, DB::table('notifications')
            ->where('tenant_id', $this->testTenantId)
            ->where('user_id', $first->id)
            ->where('type', 'system')
            ->count());
        $this->assertSame(1, DB::table('notifications')
            ->where('tenant_id', $this->testTenantId)
            ->where('user_id', $second->id)
            ->where('type', 'system')
            ->count());
    }

    // ================================================================
    // BAN — POST /v2/admin/users/{id}/ban
    // ================================================================

    public function test_ban_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiPost('/v2/admin/users/1/ban');

        $response->assertStatus(403);
    }

    public function test_ban_pending_user_is_reported_as_banned(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'is_approved' => false,
            'status' => 'active',
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/' . $user->id . '/ban');

        $response->assertStatus(200);
        $this->assertDatabaseHas('users', [
            'id' => $user->id,
            'tenant_id' => $this->testTenantId,
            'status' => 'banned',
        ]);

        $this->apiGet('/v2/admin/users/' . $user->id)
            ->assertStatus(200)
            ->assertJsonPath('data.status', 'banned');
    }

    public function test_update_can_move_active_user_back_to_pending(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'is_approved' => true,
            'status' => 'active',
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPut('/v2/admin/users/' . $user->id, [
            'status' => 'pending',
        ]);

        $response->assertStatus(200);
        $response->assertJsonPath('data.status', 'pending');
        $this->assertDatabaseHas('users', [
            'id' => $user->id,
            'tenant_id' => $this->testTenantId,
            'status' => 'pending',
            'is_approved' => false,
        ]);
    }

    /**
     * An address is used once in a community. The database refused the change,
     * and until 24 Dec 2026 the administrator was shown a server error.
     */
    public function test_update_refuses_an_email_another_member_of_the_community_uses(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['preferred_language' => 'de']);
        $taken = 'taken-' . bin2hex(random_bytes(4)) . '@member.example.org';
        User::factory()->forTenant($this->testTenantId)->create(['email' => $taken]);
        $member = User::factory()->forTenant($this->testTenantId)->create(['first_name' => 'Nuala']);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPut('/v2/admin/users/' . $member->id, [
            'first_name' => 'Changed',
            'email' => strtoupper($taken),
        ]);

        $response->assertStatus(422);
        $response->assertJsonPath('errors.0.code', 'VALIDATION_ERROR');
        $response->assertJsonPath('errors.0.field', 'email');
        // In the administrator's own language.
        $response->assertJsonPath('errors.0.message', 'Ein Benutzer mit dieser E-Mail-Adresse existiert bereits');
        // Nothing on the form was saved, and no change of address was recorded.
        $this->assertDatabaseHas('users', ['id' => $member->id, 'email' => $member->email, 'first_name' => 'Nuala']);
        $this->assertDatabaseMissing('org_audit_log', [
            'target_user_id' => $member->id,
            'action' => 'admin_change_user_email',
        ]);
    }

    // ================================================================
    // REACTIVATE — POST /v2/admin/users/{id}/reactivate
    // ================================================================

    public function test_reactivate_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiPost('/v2/admin/users/1/reactivate');

        $response->assertStatus(403);
    }

    // ================================================================
    // DELETE — DELETE /v2/admin/users/{id}
    // ================================================================

    public function test_destroy_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiDelete('/v2/admin/users/1');

        $response->assertStatus(403);
    }

    public function test_destroy_returns_401_for_unauthenticated(): void
    {
        $response = $this->apiDelete('/v2/admin/users/1');

        $response->assertStatus(401);
    }

    public function test_destroy_routes_through_gdpr_erasure_not_hard_delete(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $target = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'erase-target-' . uniqid() . '@example.test',
            'status' => 'active',
        ]);
        TenantContext::setById($this->testTenantId);

        // A volunteering review the target authored — GDPR erasure deletes it.
        DB::table('vol_reviews')->insert([
            'tenant_id' => $this->testTenantId,
            'reviewer_id' => $target->id,
            'target_type' => 'user',
            'target_id' => $admin->id,
            'rating' => 5,
            'created_at' => now(),
        ]);

        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);
        $response = $this->apiDelete("/v2/admin/users/{$target->id}");

        $response->assertStatus(200);
        $response->assertJsonPath('data.deleted', true);

        // Anonymised IN PLACE, not hard-deleted: the row survives (so child
        // tables are not orphaned) but is deactivated with PII wiped.
        $row = DB::table('users')->where('id', $target->id)->first();
        $this->assertNotNull($row, 'user row must survive as an anonymised record');
        $this->assertSame('inactive', $row->status);
        $this->assertStringContainsString('@anonymized.local', (string) $row->email);

        // Volunteering PII was actually cleaned (proves the erasure ran, not a raw delete).
        $this->assertSame(0, DB::table('vol_reviews')->where('reviewer_id', $target->id)->where('tenant_id', $this->testTenantId)->count());
    }

    // ================================================================
    // IMPORT TEMPLATE — GET /v2/admin/members/import/template
    // ================================================================

    /** Moved to /v2/admin/members/import on 8 Oct 2026 when the old endpoint was replaced. */
    public function test_import_template_returns_200_for_admin(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiGet('/v2/admin/members/import/template');

        $response->assertStatus(200);
    }

    /** Moved to /v2/admin/members/import on 8 Oct 2026 when the old endpoint was replaced. */
    public function test_import_template_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiGet('/v2/admin/members/import/template');

        $response->assertStatus(403);
    }

    // ================================================================
    // CONSENTS — GET /v2/admin/users/{id}/consents
    // ================================================================

    public function test_consents_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiGet('/v2/admin/users/1/consents');

        $response->assertStatus(403);
    }

    // ================================================================
    // RESET 2FA — POST /v2/admin/users/{id}/reset-2fa
    // ================================================================

    public function test_reset_2fa_returns_403_for_regular_member(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiPost('/v2/admin/users/1/reset-2fa');

        $response->assertStatus(403);
    }

    public function test_set_password_rolls_back_when_session_revocation_fails(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $oldPassword = 'old-admin-managed-password';
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'admin-password-failure-' . uniqid('', true) . '@example.test',
            'password_hash' => Hash::make($oldPassword),
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $tokens = \Mockery::mock(TokenService::class)->makePartial();
        $tokens->shouldReceive('revokeAllTokensForUser')
            ->once()
            ->with((int) $user->id, 'admin_password_change')
            ->andReturn(0);
        app()->instance(TokenService::class, $tokens);

        $this->apiPost('/v2/admin/users/' . $user->id . '/password', [
            'password' => 'new-admin-managed-password',
        ])->assertStatus(500);

        $this->assertTrue(Hash::check(
            $oldPassword,
            (string) DB::table('users')->where('id', $user->id)->value('password_hash')
        ));
    }

    public function test_peer_admin_security_mutations_are_denied_for_legacy_admin_flags(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $oldPassword = 'peer-admin-old-password';
        $peer = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'peer-admin-' . uniqid('', true) . '@example.test',
            'password_hash' => Hash::make($oldPassword),
            'role' => 'member',
            'is_admin' => true,
            'is_approved' => false,
            'status' => 'suspended',
        ]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $this->apiPut('/v2/admin/users/' . $peer->id, [
            'email' => 'attacker-controlled@example.test',
        ])->assertStatus(403);
        $this->apiPost('/v2/admin/users/' . $peer->id . '/password', [
            'password' => 'peer-admin-replacement-password',
        ])->assertStatus(403);
        $this->apiPost('/v2/admin/users/' . $peer->id . '/suspend')->assertStatus(403);
        $this->apiPost('/v2/admin/users/' . $peer->id . '/ban')->assertStatus(403);
        $this->apiPost('/v2/admin/users/' . $peer->id . '/reactivate')->assertStatus(403);
        $this->apiPost('/v2/admin/users/' . $peer->id . '/approve')->assertStatus(403);
        $this->apiPost('/v2/admin/users/' . $peer->id . '/impersonate')->assertStatus(403);
        $this->apiDelete('/v2/admin/users/' . $peer->id)->assertStatus(403);

        $stored = DB::table('users')->where('id', $peer->id)->first();
        $this->assertNotNull($stored);
        $this->assertSame($peer->email, $stored->email);
        $this->assertSame('suspended', $stored->status);
        $this->assertSame(0, (int) $stored->is_approved);
        $this->assertTrue(Hash::check($oldPassword, (string) $stored->password_hash));
    }

    public function test_set_password_invalidates_only_the_targets_tenant_reset_links(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'admin-reset-invalidate-' . uniqid('', true) . '@example.test',
            'password_hash' => Hash::make('old-password-123'),
        ]);
        foreach ([$this->testTenantId, 999] as $tenantId) {
            DB::table('password_resets')->insert([
                'email' => $user->email,
                'tenant_id' => $tenantId,
                'token' => hash('sha256', 'admin-set-password-' . $tenantId),
                'created_at' => now(),
            ]);
        }
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $this->apiPost('/v2/admin/users/' . $user->id . '/password', [
            'password' => 'new-admin-managed-password',
        ])->assertOk();

        $this->assertSame(0, DB::table('password_resets')
            ->where('tenant_id', $this->testTenantId)
            ->where('email', $user->email)
            ->count());
        $this->assertSame(1, DB::table('password_resets')
            ->where('tenant_id', 999)
            ->where('email', $user->email)
            ->count());
        $this->assertTrue(Hash::check(
            'new-admin-managed-password',
            (string) DB::table('users')->where('id', $user->id)->value('password_hash')
        ));
    }

    public function test_send_password_reset_preserves_existing_token_when_email_send_fails(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'admin-reset-preserve-' . uniqid('', true) . '@example.test',
            'status' => 'active',
            'is_approved' => true,
            // Someone with a password: before the first sign-in it is an
            // invitation, not a reset (AccountInvitationLinkTest).
            'last_login_at' => now()->subDay(),
            'password_hash' => Hash::make('old-password-123'),
        ]);
        $oldToken = hash('sha256', 'previous-admin-reset-token');
        DB::table('password_resets')->insert([
            'email' => $user->email,
            'tenant_id' => $this->testTenantId,
            'token' => $oldToken,
            'created_at' => now(),
        ]);
        app()->instance(EmailDispatchService::class, new AdminUsersFailingEmailDispatchService());
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/' . $user->id . '/send-password-reset');

        $response->assertStatus(500);
        $this->assertSame(1, DB::table('password_resets')
            ->where('email', $user->email)
            ->where('tenant_id', $this->testTenantId)
            ->count());
        $this->assertSame($oldToken, DB::table('password_resets')
            ->where('email', $user->email)
            ->where('tenant_id', $this->testTenantId)
            ->value('token'));
    }

    public function test_send_password_reset_rotates_token_only_after_email_send_acceptance(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'admin-reset-rotate-' . uniqid('', true) . '@example.test',
            'status' => 'active',
            'is_approved' => true,
            // Someone with a password: before the first sign-in it is an
            // invitation, not a reset (AccountInvitationLinkTest).
            'last_login_at' => now()->subDay(),
            'password_hash' => Hash::make('old-password-123'),
        ]);
        $oldToken = hash('sha256', 'previous-admin-reset-token');
        DB::table('password_resets')->insert([
            'email' => $user->email,
            'tenant_id' => $this->testTenantId,
            'token' => $oldToken,
            'created_at' => now(),
        ]);
        $mailer = new AdminUsersSuccessfulEmailDispatchService();
        app()->instance(EmailDispatchService::class, $mailer);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/' . $user->id . '/send-password-reset');

        $response->assertStatus(200);
        $this->assertCount(1, $mailer->calls);
        $this->assertSame($user->email, $mailer->calls[0]['to']);
        $this->assertSame('password_reset', $mailer->calls[0]['options']['category']);
        $this->assertSame($this->testTenantId, $mailer->calls[0]['options']['tenant_id']);
        $this->assertSame(1, DB::table('password_resets')
            ->where('email', $user->email)
            ->where('tenant_id', $this->testTenantId)
            ->count());
        $this->assertNotSame($oldToken, DB::table('password_resets')
            ->where('email', $user->email)
            ->where('tenant_id', $this->testTenantId)
            ->value('token'));
    }

    public function test_send_verification_email_creates_token_for_unverified_user(): void
    {
        $this->ensureEmailVerificationTokenTable();

        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'admin-verify-resend-' . uniqid('', true) . '@example.test',
            'email_verified_at' => null,
            'is_verified' => false,
            'preferred_language' => 'en',
        ]);
        $mailer = new AdminUsersSuccessfulEmailDispatchService();
        app()->instance(EmailDispatchService::class, $mailer);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/' . $user->id . '/send-verification-email');

        $response->assertStatus(200);
        $response->assertJsonPath('data.sent', true);
        $this->assertCount(1, $mailer->calls);
        $this->assertSame($user->email, $mailer->calls[0]['to']);
        $this->assertSame('email_verification', $mailer->calls[0]['options']['category']);
        $this->assertSame(1, DB::table('email_verification_tokens')
            ->where('user_id', $user->id)
            ->where('tenant_id', $this->testTenantId)
            ->count());
    }

    public function test_send_verification_email_skips_already_verified_user(): void
    {
        $this->ensureEmailVerificationTokenTable();

        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'admin-verify-already-' . uniqid('', true) . '@example.test',
            'email_verified_at' => now(),
            'is_verified' => true,
        ]);
        $mailer = new AdminUsersSuccessfulEmailDispatchService();
        app()->instance(EmailDispatchService::class, $mailer);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(\App\Services\TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, \App\Services\TwoFactorPolicy::claims('totp')
        )]);

        $response = $this->apiPost('/v2/admin/users/' . $user->id . '/send-verification-email');

        $response->assertStatus(200);
        $response->assertJsonPath('data.already_verified', true);
        $this->assertCount(0, $mailer->calls);
        $this->assertSame(0, DB::table('email_verification_tokens')
            ->where('user_id', $user->id)
            ->where('tenant_id', $this->testTenantId)
            ->count());
    }

    public function test_token_table_helper_keeps_the_test_transaction_open(): void
    {
        // CREATE TABLE commits implicitly on MariaDB even when IF NOT EXISTS
        // finds the table, which ends DatabaseTransactions' wrapper: every
        // later write in the test becomes permanent in nexus_test.
        $this->ensureEmailVerificationTokenTable();

        $this->assertSame(
            1,
            (int) DB::selectOne('SELECT @@in_transaction AS t')->t,
            'the helper must not end the test transaction'
        );
    }

    private function ensureEmailVerificationTokenTable(): void
    {
        // Check first: CREATE TABLE commits the test transaction implicitly,
        // even when IF NOT EXISTS finds the table already there.
        if (\Illuminate\Support\Facades\Schema::hasTable('email_verification_tokens')) {
            return;
        }

        DB::statement("
            CREATE TABLE IF NOT EXISTS `email_verification_tokens` (
                `id` INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
                `user_id` INT UNSIGNED NOT NULL,
                `tenant_id` INT(11) NOT NULL,
                `token` VARCHAR(255) NOT NULL,
                `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                `expires_at` TIMESTAMP NOT NULL,
                INDEX `idx_user_id` (`user_id`),
                INDEX `idx_tenant_id` (`tenant_id`),
                INDEX `idx_tenant_user` (`tenant_id`, `user_id`),
                INDEX `idx_expires_at` (`expires_at`)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        ");
    }
}

class AdminUsersFailingEmailDispatchService extends EmailDispatchService
{
    public function send(string $to, string $subject, string $body, array $options = []): bool
    {
        return false;
    }
}

class AdminUsersSuccessfulEmailDispatchService extends EmailDispatchService
{
    public array $calls = [];

    public function send(string $to, string $subject, string $body, array $options = []): bool
    {
        $this->calls[] = compact('to', 'subject', 'body', 'options');

        return true;
    }
}
