<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Http\Controllers\Api\FederationCreditCommonsController;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-696 — `min((int) limit, 100)` has no lower bound and the query builder
 * ignores a negative limit, so `?limit=-2` returned the whole list in one reply.
 */
final class F696NegativeLimitIsClampedTest extends TestCase
{
    use DatabaseTransactions;

    /** More rows than a clamped page (one) may ever hold. */
    private const ROWS = 6;

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake();
    }

    public function test_member_directory(): void
    {
        $this->members();
        Sanctum::actingAs($this->member(), ['*']);

        foreach (['name', 'communityrank'] as $sort) {
            foreach ([-2, 0] as $limit) {
                $rows = $this->apiGet("/v2/users?sort={$sort}&limit={$limit}")->assertOk()->json('data');
                $this->assertCount(1, $rows, "sort={$sort} limit={$limit}");
            }
        }
        $this->assertGreaterThanOrEqual(self::ROWS, count($this->apiGet('/v2/users?sort=name&limit=50')->json('data')));
    }

    public function test_member_spotlight(): void
    {
        $this->members();
        Sanctum::actingAs($this->member(), ['*']);

        $this->assertCount(1, $this->apiGet('/v2/gamification/member-spotlight?limit=-2')->assertOk()->json('data'));
        $this->assertCount(3, $this->apiGet('/v2/gamification/member-spotlight')->assertOk()->json('data'));
    }

    public function test_volunteer_certificates(): void
    {
        $me = $this->member();
        for ($i = 0; $i < self::ROWS; $i++) {
            DB::table('vol_certificates')->insert([
                'tenant_id' => $this->testTenantId,
                'user_id' => $me->id,
                'verification_code' => Str::random(24),
                'total_hours' => 1,
                'date_range_start' => '2026-01-01',
                'date_range_end' => '2026-01-31',
                'organizations' => '[]',
            ]);
        }
        Sanctum::actingAs($me, ['*']);

        $page = $this->apiGet('/v2/volunteering/certificates?limit=-2')->assertOk()->json('data');
        $this->assertCount(1, $page['items']);
        $this->assertTrue($page['has_more']);
    }

    public function test_supporter_message_view(): void
    {
        $supporter = $this->member();
        $supported = $this->member();
        $partners = $this->members();
        DB::table('account_relationships')->insert([
            'tenant_id' => $this->testTenantId,
            'parent_user_id' => $supporter->id,
            'child_user_id' => $supported->id,
            'relationship_type' => 'carer',
            'permissions' => json_encode(['tiers' => ['activity' => 'assist', 'messages' => 'assist']]),
            'status' => 'active',
            'approved_at' => now(),
            'message_access_granted_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        foreach ([...$partners, ...array_fill(0, self::ROWS, $partners[0])] as $partner) {
            DB::table('messages')->insert([
                'tenant_id' => $this->testTenantId,
                'sender_id' => $partner->id,
                'receiver_id' => $supported->id,
                'body' => 'Hello',
                'is_read' => 0,
                'created_at' => now(),
            ]);
        }
        Sanctum::actingAs($supporter, ['*']);
        $base = "/v2/users/me/sub-accounts/{$supported->id}/messages";

        $this->assertCount(1, $this->apiGet("{$base}?purpose=check&limit=-2")->assertOk()->json('data.conversations'));
        $this->assertCount(1, $this->apiGet("{$base}/{$partners[0]->id}?purpose=check&limit=-2")->assertOk()->json('data.items'));
    }

    /** What a connected partner platform may read, once external federation is on. */
    public function test_credit_commons_accounts(): void
    {
        foreach ($this->members() as $member) {
            DB::table('federation_user_settings')->updateOrInsert(['user_id' => $member->id], [
                'federation_optin' => 1,
                'profile_visible_federated' => 1,
                'appear_in_federated_search' => 1,
                'transactions_enabled_federated' => 1,
            ]);
        }

        $paths = app(FederationCreditCommonsController::class)
            ->accounts(Request::create('/', 'GET', ['limit' => '-2']))
            ->getData(true);

        $this->assertCount(1, $paths);
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
            'onboarding_completed' => 1,
            'privacy_search' => 1,
            'xp' => 10,
            'avatar_url' => '/uploads/a.png',
            'bio' => 'Hello there',
        ]);
    }

    /** @return list<User> */
    private function members(): array
    {
        return array_map(fn (): User => $this->member(), range(1, self::ROWS));
    }
}
