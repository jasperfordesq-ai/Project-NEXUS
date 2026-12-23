<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Feature tests for the skills taxonomy endpoints.
 *
 * Routes are handled by SkillTaxonomyController:
 *   GET /v2/skills/categories — public
 *   GET /v2/skills/search     — public
 */
class SkillsControllerTest extends TestCase
{
    use DatabaseTransactions;

    private function authenticatedUser(array $overrides = []): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status'      => 'active',
            'is_approved' => true,
        ], $overrides));

        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    // ================================================================
    // CATEGORIES — Public endpoint
    // ================================================================

    public function test_categories_returns_200_without_auth(): void
    {
        $response = $this->apiGet('/v2/skills/categories');

        $response->assertStatus(200);
    }

    public function test_categories_returns_array_in_data(): void
    {
        $response = $this->apiGet('/v2/skills/categories');

        $response->assertStatus(200);
        $this->assertIsArray($response->json('data'), 'data should be an array');
    }

    public function test_categories_returns_200_when_authenticated(): void
    {
        $this->authenticatedUser();

        $response = $this->apiGet('/v2/skills/categories');

        $response->assertStatus(200);
        $this->assertIsArray($response->json('data'));
    }

    // ================================================================
    // CATEGORIES — Includes seeded category
    // ================================================================

    public function test_categories_includes_seeded_category(): void
    {
        $name = 'Technology-' . uniqid();
        DB::table('skill_categories')->insert([
            'tenant_id'  => $this->testTenantId,
            'name'       => $name,
            'slug'       => strtolower($name),
            'icon'       => null,
            'parent_id'  => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $response = $this->apiGet('/v2/skills/categories');

        $response->assertStatus(200);

        // The seeded category should appear somewhere in the response body
        $body = $response->getContent();
        $this->assertStringContainsString($name, $body, 'Seeded category name should appear in response');
    }

    /**
     * The skills directory always said "0 Skills Listed": the page reads
     * `skills_count`, which was never sent.
     */
    public function test_each_category_says_how_many_skills_and_members_it_has(): void
    {
        $parent = $this->skillCategory('Workshop');
        $child = $this->skillCategory('Woodwork', $parent);
        $empty = $this->skillCategory('Nobody here');
        [$ann, $bob] = User::factory()->count(2)->forTenant($this->testTenantId)->create(['status' => 'active'])->all();
        $waiting = User::factory()->forTenant($this->testTenantId)->create(['status' => 'pending']);
        $elsewhere = User::factory()->forTenant(999)->create(['status' => 'active']);
        // Two different skills between two members, one of them spelt in another case.
        $this->giveSkill($ann, $parent, 'Bike repair');
        $this->giveSkill($bob, $parent, 'bike repair');
        $this->giveSkill($ann, $parent, 'Soldering');
        $this->giveSkill($waiting, $parent, 'Soldering');
        $this->giveSkill($elsewhere, $parent, 'Welding', 999);
        $this->giveSkill($bob, $child, 'Carving');

        $tree = collect($this->apiGet('/v2/skills/categories')->assertStatus(200)->json('data'))->keyBy('id');

        $this->assertSame([2, 2], [$tree[$parent]['skills_count'], $tree[$parent]['members_count']]);
        $this->assertSame([1, 1], [$tree[$parent]['children'][0]['skills_count'], $tree[$parent]['children'][0]['members_count']]);
        $this->assertSame([0, 0], [$tree[$empty]['skills_count'], $tree[$empty]['members_count']]);
        // The number is the length of the list the page opens under the category (members only).
        $this->authenticatedUser();
        $this->assertCount(2, $this->apiGet("/v2/skills/categories/{$parent}")->json('data.skills'));
    }

    private function skillCategory(string $name, ?int $parentId = null): int
    {
        return (int) DB::table('skill_categories')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'name' => $name,
            'slug' => strtolower(str_replace(' ', '-', $name)) . '-' . uniqid(),
            'parent_id' => $parentId,
            'is_active' => 1,
            'created_at' => now(),
        ]);
    }

    private function giveSkill(User $user, int $categoryId, string $skill, ?int $tenantId = null): void
    {
        DB::table('user_skills')->insert([
            'user_id' => $user->id,
            'tenant_id' => $tenantId ?? $this->testTenantId,
            'category_id' => $categoryId,
            'skill_name' => $skill,
        ]);
    }

    // ================================================================
    // SEARCH — Public endpoint
    // ================================================================

    public function test_search_returns_200_without_auth(): void
    {
        $response = $this->apiGet('/v2/skills/search?q=php');

        $response->assertStatus(200);
    }

    public function test_search_returns_array_in_data(): void
    {
        $response = $this->apiGet('/v2/skills/search?q=php');

        $response->assertStatus(200);
        $this->assertIsArray($response->json('data'), 'data should be an array');
    }

    public function test_search_returns_empty_array_for_empty_query(): void
    {
        $response = $this->apiGet('/v2/skills/search?q=');

        $response->assertStatus(200);
        $this->assertEmpty($response->json('data'), 'empty q should return empty results');
    }

    // ================================================================
    // SEARCH — Respects q param
    // ================================================================

    public function test_search_respects_q_param(): void
    {
        $uniqueSuffix = uniqid();
        $skillName = 'UniqueSkillXYZ' . $uniqueSuffix;

        // Seed a skill category first (required FK if FK constraints enforced)
        $categoryId = DB::table('skill_categories')->insertGetId([
            'tenant_id'  => $this->testTenantId,
            'name'       => 'Test Category ' . $uniqueSuffix,
            'slug'       => 'test-cat-' . $uniqueSuffix,
            'icon'       => null,
            'parent_id'  => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // The search endpoint queries user_skills (not skills), so we need a
        // user_skills row linked to a real user for the search to find it.
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'status'      => 'active',
            'is_approved' => true,
        ]);

        DB::table('user_skills')->insert([
            'tenant_id'   => $this->testTenantId,
            'user_id'     => $user->id,
            'category_id' => $categoryId,
            'skill_name'  => $skillName,
            'proficiency'  => 'intermediate',
            'is_offering'  => 1,
            'is_requesting' => 0,
            'created_at'  => now(),
        ]);

        $response = $this->apiGet('/v2/skills/search?q=' . urlencode('UniqueSkillXYZ' . $uniqueSuffix));

        $response->assertStatus(200);

        $body = $response->getContent();
        $this->assertStringContainsString($skillName, $body, 'Search should return matching skill by name');
    }

    public function test_search_does_not_return_skills_not_matching_q(): void
    {
        // Use a highly unlikely search term
        $response = $this->apiGet('/v2/skills/search?q=ZZZNOMATCHZZZ99999');

        $response->assertStatus(200);
        $this->assertEmpty($response->json('data'), 'Search for non-existent term should return empty array');
    }
}
