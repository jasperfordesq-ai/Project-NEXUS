<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use Tests\Laravel\TestCase;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use App\Models\User;
use App\Services\Identity\InviteCodeService;
use App\Services\Identity\TenantProviderCredentialService;

/**
 * Feature tests for RegistrationPolicyController — verification status, invite codes.
 */
class RegistrationPolicyControllerTest extends TestCase
{
    use DatabaseTransactions;

    private function authenticatedUser(): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);

        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    private function authenticatedAdmin(): User
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin, ['*']);

        return $admin;
    }

    /** @param array<string,mixed> $columns */
    private function inviteCode(string $code, int $createdBy, array $columns = []): void
    {
        DB::table('tenant_invite_codes')->insert($columns + [
            'tenant_id' => $this->testTenantId,
            'code' => $code,
            'created_by' => $createdBy,
            'max_uses' => 1,
            'uses_count' => 0,
            'is_active' => 1,
            'expires_at' => null,
        ]);
    }

    // ------------------------------------------------------------------
    //  /v2/admin/identity/providers and /v2/admin/identity/provider-credentials
    // ------------------------------------------------------------------

    /** @return array<string, bool> which identity checks the two lists show as set up */
    private function shownAsSetUp(): array
    {
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
            'is_super_admin' => true,
            'is_god' => true,
        ]), ['*']);
        $list = $this->apiGet('/v2/admin/identity/providers')->assertOk()->json('data');
        $keys = $this->apiGet('/v2/admin/identity/provider-credentials')->assertOk()->json('data');
        $shown = array_column($keys, 'has_credentials', 'provider_slug');
        $this->assertNotEmpty($shown);
        foreach ($shown as $slug => $isSetUp) {
            $this->assertSame($isSetUp, array_column($list, 'has_credentials', 'slug')[$slug], "the two lists disagree about {$slug}");
        }

        return $shown;
    }

    public function test_an_identity_check_whose_keys_are_saved_is_shown_as_set_up(): void
    {
        $elsewhere = (int) DB::table('tenants')->where('id', '!=', $this->testTenantId)->value('id');
        TenantProviderCredentialService::save($this->testTenantId, 'veriff', ['api_key' => 'ours']);
        TenantProviderCredentialService::save($elsewhere, 'jumio', ['api_key' => 'of another community']);

        $shown = $this->shownAsSetUp();

        $this->assertTrue($shown['veriff']);
        $this->assertFalse($shown['jumio']);
    }

    public function test_an_identity_check_whose_keys_are_removed_is_no_longer_shown_as_set_up(): void
    {
        TenantProviderCredentialService::save($this->testTenantId, 'veriff', ['api_key' => 'ours']);
        TenantProviderCredentialService::save($this->testTenantId, 'jumio', ['api_key' => 'ours too']);
        TenantProviderCredentialService::delete($this->testTenantId, 'veriff');

        $shown = $this->shownAsSetUp();

        $this->assertFalse($shown['veriff']);
        $this->assertTrue($shown['jumio']);
    }

    // ------------------------------------------------------------------
    //  /v2/admin/invite-codes
    // ------------------------------------------------------------------

    /** "Invite only" with no code that works means nobody can sign up: the Settings page warns about it. */
    public function test_the_list_says_how_many_invite_codes_still_work(): void
    {
        $admin = $this->authenticatedAdmin();
        DB::table('tenant_invite_codes')->where('tenant_id', $this->testTenantId)->delete();
        $this->inviteCode('USEDUP22', $admin->id, ['uses_count' => 1]);
        $this->inviteCode('STOPPED2', $admin->id, ['is_active' => 0]);
        $this->inviteCode('RANOUT22', $admin->id, ['expires_at' => now()->subDay()]);
        $otherTenant = (int) DB::table('tenants')->where('id', '!=', $this->testTenantId)->value('id');
        $this->inviteCode('ELSEWHER', $admin->id, ['tenant_id' => $otherTenant]);

        $this->apiGet('/v2/admin/invite-codes')->assertOk()
            ->assertJsonPath('data.total', 3)
            ->assertJsonPath('data.usable', 0);

        $this->inviteCode('GOODCODE', $admin->id, ['max_uses' => 20, 'uses_count' => 3, 'expires_at' => now()->addDay()]);

        $this->apiGet('/v2/admin/invite-codes?limit=1')->assertOk()->assertJsonPath('data.usable', 1);
    }

    /** A code made "until today" for an open evening must work at the open evening. */
    public function test_the_expiry_date_is_the_last_day_a_code_works(): void
    {
        $this->authenticatedAdmin();
        $today = now()->toDateString();

        $code = (string) $this->apiPost('/v2/admin/invite-codes', ['expires_at' => $today])->assertOk()->json('data.codes.0');

        $this->assertSame(
            $today . ' 23:59:59',
            (string) DB::table('tenant_invite_codes')->where('tenant_id', $this->testTenantId)->where('code', $code)->value('expires_at')
        );
        $this->assertTrue(InviteCodeService::validate($this->testTenantId, $code)['valid']);
    }

    // ------------------------------------------------------------------
    //  GET /v2/auth/verification-status (auth required)
    // ------------------------------------------------------------------

    public function test_verification_status_requires_auth(): void
    {
        $response = $this->apiGet('/v2/auth/verification-status');

        $response->assertStatus(401);
    }

    public function test_verification_status_returns_data(): void
    {
        $this->authenticatedUser();

        $response = $this->apiGet('/v2/auth/verification-status');

        $response->assertStatus(200);
    }

    // ------------------------------------------------------------------
    //  POST /v2/auth/start-verification (auth required)
    // ------------------------------------------------------------------

    public function test_start_verification_requires_auth(): void
    {
        $response = $this->apiPost('/v2/auth/start-verification', [
            'provider' => 'email',
        ]);

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  POST /v2/auth/validate-invite (public pre-registration)
    // ------------------------------------------------------------------

    public function test_validate_invite_is_public_and_validates_input(): void
    {
        $response = $this->apiPost('/v2/auth/validate-invite', [
            'code' => '',
        ]);

        $response->assertStatus(400);
    }

    public function test_validate_invite_does_not_reveal_valid_codes_when_registration_is_closed(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);

        DB::table('tenant_invite_codes')->insert([
            'tenant_id' => $this->testTenantId,
            'code' => 'CLOSED01',
            'created_by' => $admin->id,
            'max_uses' => 1,
            'uses_count' => 0,
            'is_active' => 1,
            'created_at' => now(),
        ]);
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->testTenantId, 'setting_key' => 'general.registration_mode'],
            [
                'setting_value' => 'closed',
                'setting_type' => 'string',
                'updated_at' => now(),
            ]
        );
        app(\App\Services\TenantSettingsService::class)->clearCacheForTenant($this->testTenantId);

        $response = $this->apiPost('/v2/auth/validate-invite', [
            'code' => 'CLOSED01',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.valid', false);
        $response->assertJsonPath('data.reason', 'registration_closed');
    }

    public function test_validate_invite_still_reports_valid_code_when_registration_allows_invites(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);

        DB::table('tenant_invite_codes')->insert([
            'tenant_id' => $this->testTenantId,
            'code' => 'INVITE01',
            'created_by' => $admin->id,
            'max_uses' => 1,
            'uses_count' => 0,
            'is_active' => 1,
            'created_at' => now(),
        ]);
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->testTenantId, 'setting_key' => 'general.registration_mode'],
            [
                'setting_value' => 'invite_only',
                'setting_type' => 'string',
                'updated_at' => now(),
            ]
        );
        app(\App\Services\TenantSettingsService::class)->clearCacheForTenant($this->testTenantId);

        $response = $this->apiPost('/v2/auth/validate-invite', [
            'code' => 'INVITE01',
        ]);

        $response->assertOk();
        $response->assertJsonPath('data.valid', true);
        $response->assertJsonPath('data.reason', null);
    }

    // ------------------------------------------------------------------
    //  GET /v2/auth/registration-info (public pre-registration)
    // ------------------------------------------------------------------

    public function test_registration_info_is_public_and_returns_data(): void
    {
        $response = $this->apiGet('/v2/auth/registration-info');

        $response->assertStatus(200);
    }

    public function test_registration_info_reports_admin_closed_mode_even_when_policy_is_open(): void
    {
        DB::table('tenant_registration_policies')->updateOrInsert(
            ['tenant_id' => $this->testTenantId],
            [
                'registration_mode' => 'open',
                'verification_level' => 'none',
                'post_verification' => 'activate',
                'fallback_mode' => 'none',
                'require_email_verify' => 1,
                'is_active' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]
        );
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->testTenantId, 'setting_key' => 'general.registration_mode'],
            [
                'setting_value' => 'closed',
                'setting_type' => 'string',
                'updated_at' => now(),
            ]
        );
        app(\App\Services\TenantSettingsService::class)->clearCacheForTenant($this->testTenantId);

        $response = $this->apiGet('/v2/auth/registration-info');

        $response->assertOk();
        $response->assertJsonPath('data.registration_mode', 'closed');
        $response->assertJsonPath('data.is_closed', true);
        $response->assertJsonPath('data.can_register', false);
        $response->assertJsonPath('data.requires_invite_code', false);
    }
}
