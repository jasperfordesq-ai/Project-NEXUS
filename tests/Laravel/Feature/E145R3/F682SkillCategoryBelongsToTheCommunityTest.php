<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** F-682 (E-145 r3-xtenant-05) — a skill only takes, and only names, a category of its own community. */
final class F682SkillCategoryBelongsToTheCommunityTest extends TestCase
{
    use DatabaseTransactions;

    private User $member;
    private int $own;
    private int $foreign;

    protected function setUp(): void
    {
        parent::setUp();
        $this->member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->own = $this->category($this->testTenantId, 'Our gardening');
        $this->foreign = $this->category(999, 'Their secret category');
        Sanctum::actingAs($this->member, ['*']);
    }

    public function test_a_skill_cannot_be_added_with_another_communitys_category(): void
    {
        $response = $this->apiPost('/v2/users/me/skills', ['skill_name' => 'Digging', 'category_id' => $this->foreign])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'category_id');

        $this->assertStringNotContainsString('Their secret category', (string) $response->getContent());
        $this->assertSame(0, DB::table('user_skills')->where('user_id', $this->member->id)->count());
    }

    public function test_a_skill_cannot_be_moved_to_another_communitys_category(): void
    {
        $skillId = $this->skill($this->own);

        $this->apiPut("/v2/users/me/skills/{$skillId}", ['category_id' => $this->foreign])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'category_id');

        $this->assertSame($this->own, (int) DB::table('user_skills')->where('id', $skillId)->value('category_id'));
    }

    public function test_a_foreign_category_already_stored_is_not_named(): void
    {
        $this->skill($this->foreign);

        $response = $this->apiGet('/v2/users/me/skills')->assertStatus(200)->assertJsonCount(1, 'data');

        $this->assertStringNotContainsString('Their secret category', (string) $response->getContent());
        $this->assertNull($response->json('data.0.category_name'));
    }

    public function test_a_category_of_the_own_community_and_none_still_work(): void
    {
        $this->apiPost('/v2/users/me/skills', ['skill_name' => 'Digging', 'category_id' => $this->own])
            ->assertStatus(201)
            ->assertJsonPath('data.0.category_name', 'Our gardening');
        $skillId = (int) DB::table('user_skills')->where('user_id', $this->member->id)->value('id');

        $this->apiPut("/v2/users/me/skills/{$skillId}", ['category_id' => 0])->assertStatus(200);
        $this->assertNull(DB::table('user_skills')->where('id', $skillId)->value('category_id'));
    }

    private function category(int $tenantId, string $name): int
    {
        return (int) DB::table('skill_categories')->insertGetId([
            'tenant_id' => $tenantId, 'name' => $name, 'slug' => 'f682-' . uniqid(),
        ]);
    }

    private function skill(int $categoryId): int
    {
        return (int) DB::table('user_skills')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->member->id, 'category_id' => $categoryId,
            'skill_name' => 'Digging', 'proficiency' => 'beginner', 'is_offering' => 1, 'is_requesting' => 0,
        ]);
    }
}
