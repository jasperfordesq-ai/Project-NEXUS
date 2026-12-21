<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E122;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-616 (E-122 audit row L52; E-145 privacy-03) — a volunteer organisation's
 * volunteer list (GET /v2/volunteering/organisations/{id}/volunteers) sent each
 * volunteer's FULL name to the organisation's manager, including a manager who
 * is an ordinary member (any member may create an organisation).
 *
 * Owner, 10 Nov 2026 (O-269): "Yes, hide them" — an organisation manager who is
 * not an admin or broker gets first names only in their own lists. The E-122
 * sweep calls routes as an ordinary member, which this route refuses, so it
 * never reached it. Admins keep the full name. Both the active and the
 * retired list are covered.
 */
final class OrgVolunteerListSurnameTest extends TestCase
{
    use DatabaseTransactions;

    private const FIRST = 'Zqofirstvolunteer';
    private const LAST = 'Zqosurnamevolunteer';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware([
            \Illuminate\Routing\Middleware\ThrottleRequests::class,
            \Illuminate\Routing\Middleware\ThrottleRequestsWithRedis::class,
        ]);
        Cache::flush();
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true);
        $features = is_array($features) ? $features : [];
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(array_merge($features, ['volunteering' => true, 'organisations' => true])),
        ]);
        TenantContext::setById($this->testTenantId);
    }

    public function test_a_manager_who_is_an_ordinary_member_sees_first_names_on_both_lists(): void
    {
        $manager = $this->member();
        [$orgId] = $this->organisationWithVolunteers((int) $manager->id);

        Sanctum::actingAs($manager, ['*']);

        foreach (['', '?status=retired'] as $query) {
            $response = $this->apiGet("/v2/volunteering/organisations/{$orgId}/volunteers{$query}");
            $response->assertStatus(200);
            $body = (string) $response->getContent();
            $this->assertStringContainsString('"name":"' . self::FIRST . '"', $body, "list '{$query}' should name the volunteer by first name");
            $this->assertStringNotContainsString(self::LAST, $body, "list '{$query}' must not carry the volunteer's surname");
        }
    }

    public function test_an_admin_of_the_community_still_sees_full_names(): void
    {
        $manager = $this->member();
        [$orgId] = $this->organisationWithVolunteers((int) $manager->id);

        Sanctum::actingAs($this->member(['role' => 'admin']), ['*']);

        $response = $this->apiGet("/v2/volunteering/organisations/{$orgId}/volunteers");
        $response->assertStatus(200);
        $this->assertStringContainsString(self::FIRST . ' ' . self::LAST, (string) $response->getContent());
    }

    /**
     * One active volunteer and one retired volunteer, both named FIRST LAST.
     *
     * @return array{0: int}
     */
    private function organisationWithVolunteers(int $managerId): array
    {
        $orgId = (int) DB::table('vol_organizations')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $managerId,
            'name' => 'Zqo Org',
            'slug' => 'zqo-org-' . uniqid(),
            'description' => 'Zqo organisation',
            'status' => 'active',
            'created_at' => now(),
        ]);
        $opportunityId = (int) DB::table('vol_opportunities')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'organization_id' => $orgId,
            'title' => 'Zqo opportunity',
            'description' => 'Zqo opportunity description',
            'created_at' => now(),
        ]);

        foreach (['active', 'retired'] as $state) {
            $volunteer = $this->member([
                'first_name' => self::FIRST,
                'last_name' => self::LAST,
                'name' => self::FIRST . ' ' . self::LAST,
            ]);
            DB::table('vol_applications')->insert([
                'tenant_id' => $this->testTenantId,
                'opportunity_id' => $opportunityId,
                'user_id' => $volunteer->id,
                'status' => 'approved',
                'created_at' => now(),
            ]);
            if ($state === 'retired') {
                DB::table('vol_org_retired_volunteers')->insert([
                    'tenant_id' => $this->testTenantId,
                    'organization_id' => $orgId,
                    'user_id' => $volunteer->id,
                    'retired_by' => $managerId,
                    'retired_at' => now(),
                ]);
            }
        }

        return [$orgId];
    }

    /**
     * @param array<string, mixed> $overrides
     */
    private function member(array $overrides = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active',
            'is_approved' => true,
            'role' => 'member',
        ], $overrides));
    }
}
