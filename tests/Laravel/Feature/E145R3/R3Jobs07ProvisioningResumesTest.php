<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Services\EmailDispatchService;
use App\Services\TenantProvisioning\TenantProvisioningService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-07: a community being set up from an application could not be
 * finished after an interruption, and was live without an administrator.
 */
class R3Jobs07ProvisioningResumesTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> */
    public static array $mail = [];

    protected function setUp(): void
    {
        parent::setUp();
        self::$mail = [];
        $this->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function __construct()
            {
            }

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                R3Jobs07ProvisioningResumesTest::$mail[] = $body;

                return true;
            }
        });
    }

    public function test_an_interrupted_set_up_is_finished_by_the_next_try(): void
    {
        $requestId = $this->request();

        // Cut off at the administrator step.
        $realHash = $this->app->make('hash');
        Hash::shouldReceive('make')->once()->andThrow(new \RuntimeException('r3-jobs-07 cut off'));
        try {
            TenantProvisioningService::approveAndProvision($requestId, 1);
            $this->fail('The first run must not finish.');
        } catch (\RuntimeException) {
        }
        Hash::swap($realHash);

        $half = $this->row($requestId);
        $this->assertSame('failed', $half->status);
        $this->assertNotNull($half->provisioned_tenant_id, 'the community made so far is recorded');
        $this->assertSame(0, (int) DB::table('tenants')->where('id', $half->provisioned_tenant_id)->value('is_active'), 'not live without an administrator');

        TenantProvisioningService::approveAndProvision($requestId, 1);

        $done = $this->row($requestId);
        $this->assertSame('provisioned', $done->status);
        $this->assertSame((int) $half->provisioned_tenant_id, (int) $done->provisioned_tenant_id);
        $this->assertSame(1, DB::table('tenants')->where('slug', $done->requested_slug)->count());
        $this->assertSame(1, (int) DB::table('tenants')->where('id', $done->provisioned_tenant_id)->value('is_active'));
        $this->assertSame(1, DB::table('users')->where('tenant_id', $done->provisioned_tenant_id)->where('role', 'admin')->count());
    }

    /** Cut off after the administrator was made: the invitation still goes out, once. */
    public function test_the_invitation_is_still_sent_and_only_once(): void
    {
        $requestId = $this->request();
        TenantProvisioningService::approveAndProvision($requestId, 1);
        $this->assertCount(1, self::$mail);

        // As if the run had ended just before the email.
        DB::table(TenantProvisioningService::TABLE)->where('id', $requestId)->update(['status' => 'approved', 'provisioning_log' => '[]']);
        TenantProvisioningService::approveAndProvision($requestId, 1);
        $this->assertCount(2, self::$mail);
        $this->assertStringContainsString('/password/reset?token=', self::$mail[1]);

        // As if it had ended just after the email.
        DB::table(TenantProvisioningService::TABLE)->where('id', $requestId)->update(['status' => 'approved']);
        TenantProvisioningService::approveAndProvision($requestId, 1);
        $this->assertCount(2, self::$mail);
        $this->assertSame('provisioned', $this->row($requestId)->status);
    }

    public function test_a_second_approval_during_the_first_changes_nothing(): void
    {
        $requestId = $this->request();
        $first = Cache::lock("tenant-provisioning:{$requestId}", 60);
        $this->assertTrue($first->get());

        TenantProvisioningService::approveAndProvision($requestId, 1);
        $this->assertSame('pending', $this->row($requestId)->status);
        $this->assertSame(0, DB::table('tenants')->where('slug', $this->row($requestId)->requested_slug)->count());

        $first->release();
        TenantProvisioningService::approveAndProvision($requestId, 1);
        $this->assertSame('provisioned', $this->row($requestId)->status);
    }

    private function request(): int
    {
        $slug = 'r3j07-' . bin2hex(random_bytes(4));

        return (int) DB::table(TenantProvisioningService::TABLE)->insertGetId([
            'applicant_name' => 'Ann Bell', 'applicant_email' => "{$slug}@example.org", 'org_name' => 'r3-jobs-07',
            'requested_slug' => $slug, 'tenant_category' => 'community', 'languages' => '["en"]', 'default_language' => 'en',
            'status' => 'pending', 'status_token' => $slug, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function row(int $requestId): object
    {
        return DB::table(TenantProvisioningService::TABLE)->where('id', $requestId)->first();
    }
}
