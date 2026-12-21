<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\MemberVettingAttestationService;
use App\Services\SafeguardingJurisdictionService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-676 (E-145 round 2, r2-safeguarding-04) — F-437 withholds from the subject
 * of a vetting record its private fields (private notes, scope summary, the
 * internal revocation reason code, the deciding officer's name) on the two
 * single-record admin routes. The vetting LIST (GET /v2/admin/vetting) still
 * returned the caller's own row unfiltered, so a broker read the reason code
 * for the withdrawal of their own vetting there.
 *
 * AdminVettingController::list() now applies the same withholdOwnPrivateFields()
 * to the caller's own row. Officer ids are untouched: F-437 never withheld
 * them, and the single-record route returns them too.
 */
final class F676VettingListWithholdsOwnRowPrivateFieldsTest extends TestCase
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
        TenantContext::setById($this->testTenantId);
    }

    public function test_the_callers_own_row_carries_no_revocation_reason_code(): void
    {
        [$broker, $admin] = $this->brokerWithRevokedVetting();

        Sanctum::actingAs($broker, ['*']);
        $row = $this->listRow((int) $broker->id);

        self::assertSame('revoked', (string) $row['decision'], 'the clearance state itself is still readable');
        self::assertArrayHasKey('revocation_reason_code', $row);
        self::assertNull($row['revocation_reason_code'],
            'the internal reason code for the caller\'s own revocation must be withheld');
    }

    /**
     * CONTROL — the same broker still reads another member's reason code, and
     * an admin still reads the broker's: only the caller's own row changes.
     */
    public function test_control_other_rows_and_other_readers_are_unchanged(): void
    {
        [$broker, $admin] = $this->brokerWithRevokedVetting();
        $member = $this->staff('member');
        $svc = app(MemberVettingAttestationService::class);
        $svc->confirmForCurrentPolicy($this->testTenantId, (int) $member->id, (int) $admin->id);
        $svc->revokeForCurrentPolicy($this->testTenantId, (int) $member->id, (int) $admin->id, 'policy_changed');

        Sanctum::actingAs($broker, ['*']);
        self::assertSame('policy_changed', $this->listRow((int) $member->id)['revocation_reason_code']);

        Sanctum::actingAs($admin, ['*']);
        self::assertSame('recorded_in_error', $this->listRow((int) $broker->id)['revocation_reason_code']);
    }

    // ----- fixtures -----

    /** @return array{0:User,1:User} the broker and the admin who decided */
    private function brokerWithRevokedVetting(): array
    {
        $admin = $this->staff('admin');
        $broker = $this->staff('broker');
        app(SafeguardingJurisdictionService::class)->configure($this->testTenantId, 'ireland', (int) $admin->id);
        $svc = app(MemberVettingAttestationService::class);
        $svc->confirmForCurrentPolicy($this->testTenantId, (int) $broker->id, (int) $admin->id);
        $svc->revokeForCurrentPolicy($this->testTenantId, (int) $broker->id, (int) $admin->id, 'recorded_in_error');

        return [$broker, $admin];
    }

    /** @return array<string,mixed> */
    private function listRow(int $userId): array
    {
        $res = $this->apiGet('/v2/admin/vetting?status=revoked&per_page=100');
        $res->assertStatus(200);
        foreach ($res->json('data') ?? [] as $row) {
            if ((int) ($row['user_id'] ?? 0) === $userId) {
                return $row;
            }
        }
        self::fail("no vetting list row for user {$userId}");
    }

    private function staff(string $role): User
    {
        $u = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        DB::table('users')->where('id', $u->id)->update([
            'role' => $role,
            'is_admin' => $role === 'admin' ? 1 : 0,
        ]);

        return User::find($u->id);
    }
}
