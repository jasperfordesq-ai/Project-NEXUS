<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\SafeguardingJurisdictionService;
use App\Services\TokenService;
use App\Services\TwoFactorPolicy;
use App\Services\Volunteering\IncidentAccess;
use App\Support\Authorization\ManagerDelegate;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use Tests\Laravel\TestCase;

/**
 * E-145 round 2, r2-safeguarding-02 — a tenant super admin managing a
 * community below its own could LIST that community's volunteering
 * safeguarding incidents and vetting records, but opening an incident answered
 * "not found" and every vetting decision was refused
 * (VETTING_DECISION_ACTOR_NOT_FOUND). The community's own admin could do both.
 *
 * Root cause: IncidentAccess::isStaff() and
 * MemberVettingAttestationService::assertActorMayDecideForMember() looked the
 * actor up with tenant_id = the community and status = 'active'. A manager
 * from above acts there as its DELEGATE (ManagerDelegate, status 'delegate';
 * owner, 12 Oct 2026, option 3), which that lookup never matched, and the
 * controllers passed the manager's home account, which is not in the
 * community at all.
 *
 * The owner's reach rule (12 Oct 2026): "A tenant super admin can administer
 * all communities below it in the hierarchy, but not above it." So the
 * visiting manager now handles the case file and the vetting decision exactly
 * like the community's own admin, recorded against its delegate; a tenant
 * super admin from an unrelated root still cannot, and a delegate whose
 * manager has lost the flag is no longer staff.
 *
 * Fixture: hub (allows sub-communities) → child (volunteering on, Irish
 * vetting policy); a separate root with its own tenant super admin.
 */
final class VisitingManagerSafeguardingCaseworkTest extends TestCase
{
    use DatabaseTransactions;

    private int $hub;
    private int $child;
    private int $otherRoot;

    protected function setUp(): void
    {
        parent::setUp();
        Queue::fake();
        Cache::flush();
        $this->withoutMiddleware([
            \Illuminate\Routing\Middleware\ThrottleRequests::class,
            \Illuminate\Routing\Middleware\ThrottleRequestsWithRedis::class,
        ]);

        $this->hub = $this->tenant('hub', null, true);
        $this->child = $this->tenant('child', $this->hub, false);
        $this->otherRoot = $this->tenant('other', null, true);
        $this->withTenant($this->child);
    }

    protected function tearDown(): void
    {
        unset($_SERVER['HTTP_AUTHORIZATION'], $_SERVER['HTTP_X_TENANT_ID'], $_SERVER['HTTP_X_TENANT_SLUG']);
        parent::tearDown();
    }

    public function test_a_visiting_tenant_super_admin_opens_the_case_file_and_adds_a_note(): void
    {
        $tsa = $this->tenantSuperAdmin($this->hub);
        $incidentId = $this->incident();

        $case = $this->ask('GET', "/v2/admin/volunteering/incidents/{$incidentId}", $tsa);
        $case->assertStatus(200);
        self::assertSame($incidentId, (int) $case->json('data.id'));

        $note = $this->ask('POST', "/v2/admin/volunteering/incidents/{$incidentId}/notes", $tsa, ['body' => 'Visiting manager note']);
        $note->assertStatus(201);

        // The note is recorded against an account of THIS community: the
        // manager's delegate, never its home account.
        $actorId = (int) DB::table('vol_incident_events')->where('id', (int) $note->json('data.event_id'))->value('actor_user_id');
        $actor = DB::table('users')->where('id', $actorId)->first(['tenant_id', 'status']);
        self::assertNotSame((int) $tsa->id, $actorId);
        self::assertSame($this->child, (int) $actor->tenant_id);
        self::assertSame(ManagerDelegate::STATUS, (string) $actor->status);
    }

    public function test_a_visiting_tenant_super_admins_status_change_is_recorded_against_its_delegate(): void
    {
        // The case file's status change goes through VolunteerWellbeingController::
        // updateIncident, which recorded the manager's HOME account: an account
        // of another community, so the case timeline showed no name for it.
        $tsa = $this->tenantSuperAdmin($this->hub);
        $incidentId = $this->incident();

        $this->ask('PUT', "/v2/admin/volunteering/incidents/{$incidentId}", $tsa, ['status' => 'investigating'])
            ->assertStatus(200);

        self::assertSame('investigating', (string) DB::table('vol_safeguarding_incidents')->where('id', $incidentId)->value('status'));
        $actorId = (int) DB::table('vol_incident_events')
            ->where('incident_id', $incidentId)
            ->where('event_type', 'status_changed')
            ->value('actor_user_id');
        $actor = DB::table('users')->where('id', $actorId)->first(['tenant_id', 'status']);
        self::assertNotSame((int) $tsa->id, $actorId, 'never the home account');
        self::assertNotNull($actor);
        self::assertSame($this->child, (int) $actor->tenant_id);
        self::assertSame(ManagerDelegate::STATUS, (string) $actor->status);
    }

    public function test_a_status_change_by_a_tenant_super_admin_from_an_unrelated_root_is_refused(): void
    {
        $stranger = $this->tenantSuperAdmin($this->otherRoot);
        $incidentId = $this->incident();

        self::assertNotSame(200, $this->ask('PUT', "/v2/admin/volunteering/incidents/{$incidentId}", $stranger, ['status' => 'investigating'])->getStatusCode());
        self::assertSame('open', (string) DB::table('vol_safeguarding_incidents')->where('id', $incidentId)->value('status'));
        self::assertSame(0, DB::table('vol_incident_events')->where('incident_id', $incidentId)->count());
    }

    public function test_a_visiting_tenant_super_admin_records_a_vetting_decision(): void
    {
        $tsa = $this->tenantSuperAdmin($this->hub);
        $member = $this->user($this->child, ['role' => 'member']);

        $response = $this->ask('POST', "/v2/admin/vetting/user/{$member->id}/confirm", $tsa, ['acknowledgement' => true]);

        $response->assertStatus(201);
        $confirmedBy = (int) DB::table('member_vetting_attestations')
            ->where('tenant_id', $this->child)
            ->where('user_id', $member->id)
            ->value('confirmed_by');
        $actor = DB::table('users')->where('id', $confirmedBy)->first(['tenant_id', 'status']);
        self::assertSame($this->child, (int) $actor->tenant_id);
        self::assertSame(ManagerDelegate::STATUS, (string) $actor->status);
    }

    /** E-145 round 3: wellbeing-alert notes kept the manager's HOME account. */
    public function test_a_visiting_tenant_super_admins_wellbeing_notes_are_recorded_against_its_delegate(): void
    {
        $tsa = $this->tenantSuperAdmin($this->hub);
        $alertId = (int) DB::table('vol_wellbeing_alerts')->insertGetId([
            'tenant_id' => $this->child,
            'user_id' => $this->user($this->child, ['role' => 'member'])->id,
            'indicators' => '{}',
        ]);

        $this->ask('POST', "/v2/admin/volunteering/wellbeing/alerts/{$alertId}/notes", $tsa, ['body' => 'Added'])->assertStatus(201);
        $this->ask('PUT', "/v2/admin/volunteering/wellbeing/alerts/{$alertId}", $tsa, ['status' => 'acknowledged', 'note' => 'With the change'])->assertStatus(200);

        $authors = DB::table('vol_wellbeing_alert_notes')->where('alert_id', $alertId)->orderBy('id')->pluck('author_user_id')->all();
        self::assertCount(2, $authors);
        foreach ($authors as $author) {
            $this->assertIsDelegateOfTheChild((int) $author);
        }
    }

    /** E-145 round 3: so did a decision on a member's safeguarding training. */
    public function test_a_visiting_tenant_super_admins_training_decisions_are_recorded_against_its_delegate(): void
    {
        $tsa = $this->tenantSuperAdmin($this->hub);

        foreach (['verify' => 'verified', 'reject' => 'rejected'] as $action => $status) {
            $id = (int) DB::table('vol_safeguarding_training')->insertGetId([
                'tenant_id' => $this->child,
                'user_id' => $this->user($this->child, ['role' => 'member'])->id,
                'training_type' => 'first_aid',
                'completed_at' => '2026-01-01',
            ]);

            $this->ask('PUT', "/v2/admin/volunteering/training/{$id}/{$action}", $tsa, ['reason' => 'Certificate unreadable'])->assertStatus(200);

            $record = DB::table('vol_safeguarding_training')->where('id', $id)->first(['status', 'verified_by']);
            self::assertSame($status, $record->status);
            $this->assertIsDelegateOfTheChild((int) $record->verified_by);
            $this->assertIsDelegateOfTheChild((int) DB::table('activity_log')
                ->where('action', "safeguarding_training_{$status}")->where('entity_id', $id)->value('user_id'));
        }
    }

    private function assertIsDelegateOfTheChild(int $userId): void
    {
        $account = DB::table('users')->where('id', $userId)->first(['tenant_id', 'status']);
        self::assertNotNull($account);
        self::assertSame($this->child, (int) $account->tenant_id);
        self::assertSame(ManagerDelegate::STATUS, (string) $account->status);
    }

    public function test_a_tenant_super_admin_from_an_unrelated_root_still_cannot(): void
    {
        $stranger = $this->tenantSuperAdmin($this->otherRoot);
        $incidentId = $this->incident();
        $member = $this->user($this->child, ['role' => 'member']);

        self::assertNotSame(200, $this->ask('GET', "/v2/admin/volunteering/incidents/{$incidentId}", $stranger)->getStatusCode());
        self::assertNotSame(201, $this->ask('POST', "/v2/admin/vetting/user/{$member->id}/confirm", $stranger, ['acknowledgement' => true])->getStatusCode());
        self::assertSame(0, DB::table('member_vetting_attestations')->where('user_id', $member->id)->count());
        self::assertSame(0, DB::table('vol_incident_events')->where('incident_id', $incidentId)->count());
    }

    public function test_the_child_communitys_own_admin_still_can(): void
    {
        $admin = $this->user($this->child, ['role' => 'admin', 'is_admin' => 1]);
        $incidentId = $this->incident();
        $member = $this->user($this->child, ['role' => 'member']);

        $this->ask('GET', "/v2/admin/volunteering/incidents/{$incidentId}", $admin)->assertStatus(200);
        $this->ask('POST', "/v2/admin/vetting/user/{$member->id}/confirm", $admin, ['acknowledgement' => true])->assertStatus(201);
        self::assertSame((int) $admin->id, (int) DB::table('member_vetting_attestations')->where('user_id', $member->id)->value('confirmed_by'));
    }

    public function test_staff_status_never_reaches_a_home_account_or_a_spent_delegate(): void
    {
        $tsa = $this->tenantSuperAdmin($this->hub);
        $incidentId = $this->incident();
        $this->ask('GET', "/v2/admin/volunteering/incidents/{$incidentId}", $tsa)->assertStatus(200);
        $delegateId = (int) DB::table('tenant_manager_delegates')
            ->where('principal_user_id', $tsa->id)
            ->where('tenant_id', $this->child)
            ->value('delegate_user_id');
        self::assertGreaterThan(0, $delegateId);

        // The manager's home account is never staff of the community below.
        self::assertFalse(IncidentAccess::isStaff($this->child, (int) $tsa->id));
        self::assertTrue(IncidentAccess::isStaff($this->child, $delegateId));
        // A delegate is staff only in its own community.
        self::assertFalse(IncidentAccess::isStaff($this->hub, $delegateId));

        // Once the manager loses the flag, its delegate is no longer staff.
        DB::table('users')->where('id', $tsa->id)->update(['is_tenant_super_admin' => 0]);
        self::assertFalse(IncidentAccess::isStaff($this->child, $delegateId));
    }

    // ── fixtures ──────────────────────────────────────────────────────────────

    private function tenant(string $label, ?int $parentId, bool $allowsSubtenants): int
    {
        $id = (int) DB::table('tenants')->insertGetId([
            'name' => 'R2 visiting ' . $label,
            'slug' => 'r2-visit-' . $label . '-' . uniqid(),
            'domain' => null,
            'is_active' => 1,
            'parent_id' => $parentId,
            'path' => '/',
            'depth' => $parentId === null ? 0 : 1,
            'allows_subtenants' => $allowsSubtenants ? 1 : 0,
            'features' => json_encode(['volunteering' => true]),
            'configuration' => json_encode([]),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $path = $parentId === null ? "/{$id}/" : "/{$parentId}/{$id}/";
        DB::table('tenants')->where('id', $id)->update(['path' => $path]);

        return $id;
    }

    private function incident(): int
    {
        $reporter = $this->user($this->child, ['role' => 'member']);
        $admin = $this->user($this->child, ['role' => 'admin', 'is_admin' => 1]);
        app(SafeguardingJurisdictionService::class)->configure($this->child, 'ireland', (int) $admin->id);

        return (int) DB::table('vol_safeguarding_incidents')->insertGetId([
            'tenant_id' => $this->child,
            'reported_by' => $reporter->id,
            'title' => 'Visiting manager incident',
            'incident_type' => 'concern',
            'severity' => 'high',
            'description' => 'Synthetic incident for the visiting manager test.',
            'status' => 'open',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function tenantSuperAdmin(int $tenantId): User
    {
        $user = $this->user($tenantId, ['role' => 'admin', 'is_admin' => 1, 'is_tenant_super_admin' => 1]);
        if ($tenantId !== $this->hub) {
            return $user;
        }
        // The child community needs a vetting policy for a decision to be possible.
        $childAdmin = $this->user($this->child, ['role' => 'admin', 'is_admin' => 1]);
        app(SafeguardingJurisdictionService::class)->configure($this->child, 'ireland', (int) $childAdmin->id);

        return $user;
    }

    /** @param array<string,mixed> $attributes */
    private function user(int $tenantId, array $attributes): User
    {
        $user = User::factory()->forTenant($tenantId)->create([
            'status' => 'active',
            'is_approved' => true,
            'is_admin' => 0,
            'is_super_admin' => 0,
            'is_tenant_super_admin' => 0,
            'is_god' => 0,
            'email_verified_at' => now(),
            ...$attributes,
        ]);
        TenantContext::setById($this->child);

        return $user;
    }

    /** @param array<string,mixed> $body */
    private function ask(string $method, string $uri, User $actor, array $body = []): TestResponse
    {
        $token = app(TokenService::class)->generateToken(
            (int) $actor->id,
            (int) $actor->tenant_id,
            TwoFactorPolicy::claims('totp'),
        );
        TenantContext::reset();
        unset($_SERVER['HTTP_X_TENANT_ID'], $_SERVER['HTTP_X_TENANT_SLUG']);
        app('auth')->forgetGuards();

        return $this->withHeaders([
            'X-Tenant-ID' => (string) $this->child,
            'Accept' => 'application/json',
            'Authorization' => 'Bearer ' . $token,
        ])->json($method, '/api' . $uri, $body);
    }
}
