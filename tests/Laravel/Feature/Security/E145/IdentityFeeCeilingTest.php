<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Models\User;
use App\Services\Identity\IdentityVerificationPaymentService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * E-145 round 2, r2-safeguarding-06 — the identity-check fee members pay
 * before an identity check had no upper limit on the server. The admin screen
 * stops at 10,000 cents (moduleRegistry.ts, identity_verification_fee_cents
 * max 10000), but a community admin stored 99,999,999 through
 * PUT /v2/admin/config/identity/bulk, and the super admin route
 * PUT /v2/admin/super/identity/fee had no ceiling either.
 *
 * Both now refuse a fee above 10,000 cents with a translated 422 and store
 * nothing. The zero end is unchanged (owner item O-077).
 */
final class IdentityFeeCeilingTest extends TestCase
{
    use DatabaseTransactions;

    private const CEILING = 10000;

    public function test_a_community_admin_cannot_store_a_fee_above_the_ceiling(): void
    {
        $before = IdentityVerificationPaymentService::getFeeCents($this->testTenantId);
        Sanctum::actingAs($this->admin(), ['*']);

        $res = $this->apiPut('/v2/admin/config/identity/bulk', ['settings' => ['identity_verification_fee_cents' => 99999999]]);

        $res->assertStatus(422);
        self::assertSame('identity_verification_fee_cents', $res->json('errors.0.field'));
        self::assertSame($this->expectedMessage(), $res->json('errors.0.message'));
        self::assertSame($before, IdentityVerificationPaymentService::getFeeCents($this->testTenantId),
            'nothing is stored when the fee is refused');
    }

    /**
     * A leading-numeric string ("99999999abc") is not is_numeric(), but the
     * integer cast still reads 99999999 from it, so a check on the raw value
     * alone let it through and stored it (reviewer follow-up).
     */
    public function test_a_community_admin_cannot_slip_a_large_fee_past_as_a_leading_numeric_string(): void
    {
        $before = IdentityVerificationPaymentService::getFeeCents($this->testTenantId);
        Sanctum::actingAs($this->admin(), ['*']);

        $res = $this->apiPut('/v2/admin/config/identity/bulk', ['settings' => ['identity_verification_fee_cents' => '99999999abc']]);

        $res->assertStatus(422);
        self::assertSame('identity_verification_fee_cents', $res->json('errors.0.field'));
        self::assertSame($before, IdentityVerificationPaymentService::getFeeCents($this->testTenantId),
            'nothing is stored when the fee is refused');
    }

    public function test_a_community_admin_may_store_the_ceiling_and_zero(): void
    {
        Sanctum::actingAs($this->admin(), ['*']);

        $this->apiPut('/v2/admin/config/identity/bulk', ['settings' => ['identity_verification_fee_cents' => self::CEILING]])
            ->assertStatus(200);
        self::assertSame(self::CEILING, IdentityVerificationPaymentService::getFeeCents($this->testTenantId));

        $this->apiPut('/v2/admin/config/identity/bulk', ['settings' => ['identity_verification_fee_cents' => 0]])
            ->assertStatus(200);
        self::assertSame(0, IdentityVerificationPaymentService::getFeeCents($this->testTenantId));
    }

    public function test_the_super_admin_route_refuses_a_fee_above_the_ceiling(): void
    {
        $before = IdentityVerificationPaymentService::getFeeCents($this->testTenantId);
        Sanctum::actingAs($this->superAdmin(), ['*']);

        $res = $this->apiPut('/v2/admin/super/identity/fee', ['tenant_id' => $this->testTenantId, 'fee_cents' => 5000000]);

        $res->assertStatus(422);
        self::assertSame('fee_cents', $res->json('errors.0.field'));
        self::assertSame($this->expectedMessage(), $res->json('errors.0.message'));
        self::assertSame($before, IdentityVerificationPaymentService::getFeeCents($this->testTenantId));
    }

    public function test_the_super_admin_route_still_accepts_the_ceiling(): void
    {
        Sanctum::actingAs($this->superAdmin(), ['*']);

        $this->apiPut('/v2/admin/super/identity/fee', ['tenant_id' => $this->testTenantId, 'fee_cents' => self::CEILING])
            ->assertStatus(200);
        self::assertSame(self::CEILING, IdentityVerificationPaymentService::getFeeCents($this->testTenantId));
    }

    // ----- fixtures -----

    private function expectedMessage(): string
    {
        $message = __('api_controllers_2.identity.fee_cents_too_high', ['max' => self::CEILING]);
        self::assertNotSame('api_controllers_2.identity.fee_cents_too_high', $message, 'the refusal is translated');

        return $message;
    }

    private function admin(): User
    {
        $u = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        DB::table('users')->where('id', $u->id)->update(['role' => 'admin', 'is_admin' => 1]);

        return User::find($u->id);
    }

    private function superAdmin(): User
    {
        $u = User::factory()->forTenant($this->testTenantId)->admin()->create();
        DB::table('users')->where('id', $u->id)->update(['is_super_admin' => 1, 'is_tenant_super_admin' => 1]);
        if (trim((string) DB::table('tenants')->where('id', $this->testTenantId)->value('path')) === '') {
            DB::table('tenants')->where('id', $this->testTenantId)->update(['path' => '/' . $this->testTenantId . '/']);
        }

        return User::find($u->id);
    }
}
