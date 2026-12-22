<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * E-145 round 2, r2-safeguarding-07 — an offline gift (cash, bank transfer)
 * stays a pledge until an administrator confirms the money arrived. Nothing
 * stopped an administrator confirming their OWN pledge, so without paying they
 * could raise a giving day's total by any amount and have the organisation
 * told a gift arrived. Expense claims and volunteer hours already refuse this
 * kind of self-approval.
 *
 * VolunteerDonationService::markCompleted() now refuses when the actor is the
 * donor, and the completion endpoint answers 403 with a translated message.
 * Another administrator still confirms the same pledge.
 */
final class AdminCannotCompleteOwnPledgeTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        Queue::fake();
        Cache::flush();
        $this->withoutMiddleware([
            \Illuminate\Routing\Middleware\ThrottleRequests::class,
            \Illuminate\Routing\Middleware\ThrottleRequestsWithRedis::class,
        ]);
        $id = (int) DB::table('tenants')->insertGetId([
            'name' => 'Own pledge', 'slug' => 'own-pledge-' . uniqid(), 'domain' => null, 'is_active' => true,
            'parent_id' => null, 'path' => '/', 'depth' => 0, 'allows_subtenants' => false,
            'features' => json_encode(['volunteering' => true]),
            'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('tenants')->where('id', $id)->update(['path' => "/{$id}/"]);
        $this->withTenant($id);
    }

    public function test_an_admin_cannot_mark_their_own_pledge_as_received(): void
    {
        $admin = $this->admin();
        $dayId = $this->givingDay((int) $admin->id);
        Sanctum::actingAs($admin, ['*']);
        $donationId = $this->pledge($dayId);

        $res = $this->apiPost("/v2/admin/volunteering/donations/{$donationId}/complete");

        $res->assertStatus(403);
        self::assertSame('FORBIDDEN', $res->json('errors.0.code'));
        $message = __('api_controllers_2.volunteer_community.own_pledge_completion_forbidden');
        self::assertNotSame('api_controllers_2.volunteer_community.own_pledge_completion_forbidden', $message, 'the refusal is translated');
        self::assertSame($message, $res->json('errors.0.message'));
        self::assertSame('pending', DB::table('vol_donations')->where('id', $donationId)->value('status'));
        self::assertEqualsWithDelta(0.0, (float) DB::table('vol_giving_days')->where('id', $dayId)->value('raised_amount'), 0.001,
            'the giving day total does not move');
    }

    /** CONTROL — another administrator confirms the same pledge as before. */
    public function test_control_another_admin_still_confirms_it(): void
    {
        $donor = $this->admin();
        $colleague = $this->admin();
        $dayId = $this->givingDay((int) $donor->id);
        Sanctum::actingAs($donor, ['*']);
        $donationId = $this->pledge($dayId);

        Sanctum::actingAs($colleague, ['*']);
        $this->apiPost("/v2/admin/volunteering/donations/{$donationId}/complete")->assertStatus(200);

        self::assertSame('completed', DB::table('vol_donations')->where('id', $donationId)->value('status'));
        self::assertEqualsWithDelta(250.0, (float) DB::table('vol_giving_days')->where('id', $dayId)->value('raised_amount'), 0.001);
    }

    // ----- fixtures -----

    private function pledge(int $dayId): int
    {
        $res = $this->apiPost('/v2/volunteering/donations', ['amount' => 250, 'payment_method' => 'bank_transfer', 'giving_day_id' => $dayId]);
        $res->assertStatus(201);
        self::assertSame('pending', $res->json('data.status'));

        return (int) $res->json('data.id');
    }

    private function givingDay(int $creatorId): int
    {
        return (int) DB::table('vol_giving_days')->insertGetId([
            'tenant_id' => $this->testTenantId, 'title' => 'Own pledge day', 'raised_amount' => 0,
            'start_date' => now()->subDay()->toDateString(), 'end_date' => now()->addDays(5)->toDateString(),
            'is_active' => 1, 'created_by' => $creatorId, 'created_at' => now(),
        ]);
    }

    private function admin(): User
    {
        $u = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'role' => 'admin', 'is_admin' => 1,
            'is_super_admin' => 0, 'is_tenant_super_admin' => 0, 'is_god' => 0, 'email_verified_at' => now(),
        ]);
        TenantContext::setById($this->testTenantId);

        return User::withoutGlobalScopes()->findOrFail($u->id);
    }
}
