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
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\Concerns\MakesNetworkAdminHierarchy;
use Tests\Laravel\TestCase;

/**
 * E-145 authz-01 / F-659: an administrator adding a member must not learn
 * whether an email address has an account in a community they cannot reach.
 *
 * Root cause: User::findByEmail() matched the address in this community OR on
 * ANY super admin / tenant super admin anywhere, with no reach check, and the
 * add-member endpoint answered 422 for those. An ordinary member elsewhere
 * then hit User::createWithTenant()'s platform-wide duplicate check and got a
 * 500 instead. Three different answers: own/senior (422), elsewhere (500),
 * unused (created).
 *
 * Fixture: hub 999 above the shared test community 2; unrelated root 998.
 */
final class F659AdminAddMemberEmailProbeTest extends TestCase
{
    use DatabaseTransactions;
    use MakesNetworkAdminHierarchy;

    private const HUB = 999;
    private const HERE = 2;
    private const UNRELATED = 998;

    protected function setUp(): void
    {
        parent::setUp();
        $this->makeHomeTenantOversee(self::HUB, self::HERE);
        DB::table('tenants')->where('id', self::UNRELATED)->delete();
        DB::table('tenants')->insert([
            'id' => self::UNRELATED,
            'name' => 'Unrelated ' . self::UNRELATED,
            'slug' => 'f659-unrelated-' . Str::lower(Str::random(6)),
            'configuration' => json_encode([]),
            'path' => '/' . self::UNRELATED . '/',
            'depth' => 0,
            'parent_id' => null,
            'allows_subtenants' => 0,
            'is_active' => 1,
        ]);
    }

    private function account(int $tenantId, string $email, array $flags = []): User
    {
        return User::factory()->forTenant($tenantId)->create(array_merge([
            'email' => $email,
            'status' => 'active',
            'is_approved' => 1,
        ], $flags));
    }

    public function test_find_by_email_only_matches_accounts_this_community_can_reach(): void
    {
        $this->account(self::HERE, 'f659-local@example.test');
        $this->account(self::HUB, 'f659-hub-super@example.test', ['role' => 'admin', 'is_tenant_super_admin' => 1]);
        $this->account(self::UNRELATED, 'f659-platform@example.test', ['role' => 'admin', 'is_super_admin' => 1]);
        $this->account(self::UNRELATED, 'f659-stranger-super@example.test', ['role' => 'admin', 'is_tenant_super_admin' => 1]);
        $this->account(self::UNRELATED, 'f659-stranger-member@example.test');

        TenantContext::setById(self::HERE);

        $this->assertNotNull(User::findByEmail('f659-local@example.test'), 'An account in this community.');
        $this->assertNotNull(User::findByEmail('f659-hub-super@example.test'), 'A tenant super admin of the hub above this community reaches it.');
        $this->assertNotNull(User::findByEmail('f659-platform@example.test'), 'A platform super admin reaches every community.');
        $this->assertNull(User::findByEmail('f659-stranger-super@example.test'), 'A tenant super admin of an unrelated community does not reach this one.');
        $this->assertNull(User::findByEmail('f659-stranger-member@example.test'), 'An ordinary member elsewhere is never matched.');
    }

    public function test_find_by_email_prefers_this_communitys_account(): void
    {
        $local = $this->account(self::HERE, 'f659-both@example.test');
        $this->account(self::UNRELATED, 'f659-both@example.test', ['role' => 'admin', 'is_super_admin' => 1]);

        TenantContext::setById(self::HERE);

        $this->assertSame($local->id, (int) (User::findByEmail('f659-both@example.test')['id'] ?? 0));
    }

    public function test_adding_a_member_answers_the_same_whether_the_email_is_used_here_or_elsewhere(): void
    {
        $admin = $this->account(self::HERE, 'f659-admin@example.test', ['role' => 'admin']);
        $this->account(self::HERE, 'f659-local@example.test');
        $this->account(self::UNRELATED, 'f659-stranger-super@example.test', ['role' => 'admin', 'is_tenant_super_admin' => 1]);
        $this->account(self::UNRELATED, 'f659-stranger-member@example.test');

        Sanctum::actingAs($admin);

        $answers = [];
        foreach ([
            'here' => 'f659-local@example.test',
            'senior account elsewhere' => 'f659-stranger-super@example.test',
            'member elsewhere' => 'f659-stranger-member@example.test',
        ] as $case => $email) {
            $response = $this->apiPost('/v2/admin/users', [
                'first_name' => 'Probe',
                'last_name' => 'Person',
                'email' => $email,
                'password' => 'a-long-enough-password-1',
                'role' => 'member',
            ]);
            $answers[$case] = [$response->status(), $response->json('errors')];
        }

        $this->assertSame(422, $answers['here'][0]);
        $this->assertSame($answers['here'], $answers['senior account elsewhere'], 'A senior account elsewhere must look like any other used address.');
        $this->assertSame($answers['here'], $answers['member elsewhere'], 'A member elsewhere must look like any other used address.');

        // And nothing was created for any of them.
        $this->assertSame(1, DB::table('users')->where('email', 'f659-stranger-member@example.test')->count());
        $this->assertSame(0, DB::table('users')->where('tenant_id', self::HERE)->where('email', 'f659-stranger-super@example.test')->count());
    }
}
