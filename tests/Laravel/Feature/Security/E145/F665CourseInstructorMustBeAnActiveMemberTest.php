<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-665 (E-145 r2-xtenant-03) — only an active member of the admin's own
 * community can be made a course instructor.
 *
 * Before: POST /v2/admin/courses/instructors passed user_id straight to
 * CourseInstructorService::grant(), so an account of another community, or
 * one that does not exist, answered 201 and left a course_instructors row in
 * this community. The matching revoke already refused a foreign or missing id
 * with 404 (CrossCommunityAccessSweepTest); grant now does the same, and also
 * refuses an account of this community that is not active.
 */
final class F665CourseInstructorMustBeAnActiveMemberTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();

        $features = DB::table('tenants')->where('id', $this->testTenantId)->value('features');
        $decoded = is_string($features) ? (json_decode($features, true) ?: []) : [];
        $decoded['courses'] = true;
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode($decoded)]);

        $this->admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($this->admin);
    }

    public function test_an_account_of_another_community_is_refused(): void
    {
        $otherTenantId = $this->testTenantId === 1 ? 2 : 1;
        $foreign = User::factory()->forTenant($otherTenantId)->create(['status' => 'active', 'is_approved' => true]);

        $this->apiPost('/v2/admin/courses/instructors', ['user_id' => $foreign->id])->assertStatus(404);

        $this->assertFalse($this->grantExists($foreign->id), 'A grant was stored for another community\'s account');
    }

    public function test_an_account_that_does_not_exist_is_refused(): void
    {
        $missing = (int) DB::table('users')->max('id') + 100000;

        $this->apiPost('/v2/admin/courses/instructors', ['user_id' => $missing])->assertStatus(404);

        $this->assertFalse($this->grantExists($missing));
    }

    public function test_an_account_of_this_community_that_is_not_active_is_refused(): void
    {
        $suspended = User::factory()->forTenant($this->testTenantId)->create(['status' => 'suspended', 'is_approved' => true]);

        $response = $this->apiPost('/v2/admin/courses/instructors', ['user_id' => $suspended->id])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'user_id');
        // Worded, not the raw translation key.
        $this->assertStringNotContainsString('instructor_must_be_active', (string) $response->json('errors.0.message'));

        $this->assertFalse($this->grantExists($suspended->id));
    }

    public function test_a_zero_user_id_is_refused_rather_than_read_as_account_one(): void
    {
        $before = DB::table('course_instructors')->where('user_id', 1)->count();

        $this->apiPost('/v2/admin/courses/instructors', ['user_id' => 0])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'user_id');

        $this->assertSame($before, DB::table('course_instructors')->where('user_id', 1)->count());
    }

    public function test_an_active_member_of_this_community_is_granted(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);

        $this->apiPost('/v2/admin/courses/instructors', ['user_id' => $member->id])->assertStatus(201);

        $this->assertSame(
            1,
            DB::table('course_instructors')
                ->where('tenant_id', $this->testTenantId)
                ->where('user_id', $member->id)
                ->count()
        );
    }

    private function grantExists(int $userId): bool
    {
        // Deliberately not scoped by tenant: a grant in ANY community is wrong.
        return DB::table('course_instructors')->where('user_id', $userId)->exists();
    }
}
