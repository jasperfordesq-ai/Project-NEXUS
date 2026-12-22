<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use App\Services\Identity\RegistrationOrchestrationService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-688 — the Suspend and Ban buttons removed a member's phone and browser
 * registrations (F-117), but suspending several members at once, or changing the
 * status on the edit form, left them in place. So did the automatic switch-off
 * of an account that fails its identity check.
 */
final class F688ClosingAnAccountForgetsItsDevicesTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake();
    }

    public function test_bulk_suspension_removes_the_devices(): void
    {
        [$first, $second, $bystander] = [$this->memberWithDevices(), $this->memberWithDevices(), $this->memberWithDevices()];
        $this->actingAsAdmin();

        $this->apiPost('/v2/admin/users/bulk-suspend', ['user_ids' => [$first->id, $second->id]])->assertOk();

        $this->assertSame('suspended', $this->statusOf($first));
        $this->assertSame(0, $this->deviceCount($first));
        $this->assertSame(0, $this->deviceCount($second));
        $this->assertSame(2, $this->deviceCount($bystander), "Another member's devices are untouched");
    }

    public function test_the_edit_form_removes_the_devices_only_when_it_closes_the_account(): void
    {
        $this->actingAsAdmin();

        foreach (['suspended' => 0, 'banned' => 0, 'active' => 2] as $status => $devicesLeft) {
            $member = $this->memberWithDevices();
            $this->apiPut("/v2/admin/users/{$member->id}", ['status' => $status])->assertOk();

            $this->assertSame($status, $this->statusOf($member));
            $this->assertSame($devicesLeft, $this->deviceCount($member), $status);
        }
    }

    public function test_a_failed_identity_check_that_closes_the_account_removes_the_devices(): void
    {
        DB::table('tenant_registration_policies')->updateOrInsert(
            ['tenant_id' => $this->testTenantId],
            [
                'registration_mode' => 'verified_identity',
                'verification_level' => 'document_only',
                'post_verification' => 'reject_on_fail',
                'fallback_mode' => 'none',
                'is_active' => 1,
            ],
        );
        $member = $this->memberWithDevices();

        RegistrationOrchestrationService::applyPostVerificationAction((int) $member->id, $this->testTenantId, 'failed');

        $this->assertSame('inactive', $this->statusOf($member));
        $this->assertSame(0, $this->deviceCount($member));
    }

    private function actingAsAdmin(): void
    {
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);
    }

    private function memberWithDevices(): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        DB::table('fcm_device_tokens')->insert([
            'user_id' => $user->id,
            'tenant_id' => $this->testTenantId,
            'token' => 'ExponentPushToken[' . uniqid('f688', true) . ']',
            'platform' => 'android',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('push_subscriptions')->insert([
            'user_id' => $user->id,
            'tenant_id' => $this->testTenantId,
            'endpoint' => 'https://push.example.test/' . uniqid('f688', true),
            'p256dh_key' => 'key',
            'auth_key' => 'auth',
            'created_at' => now(),
        ]);

        return $user;
    }

    private function deviceCount(User $user): int
    {
        return DB::table('fcm_device_tokens')->where('user_id', $user->id)->count()
            + DB::table('push_subscriptions')->where('user_id', $user->id)->count();
    }

    private function statusOf(User $user): string
    {
        return (string) DB::table('users')->where('id', $user->id)->value('status');
    }
}
