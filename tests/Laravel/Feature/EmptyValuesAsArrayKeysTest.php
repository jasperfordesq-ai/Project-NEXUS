<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\MarketplaceListingService;
use App\Services\SkillTaxonomyService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\Concerns\RefusesOutdatedCalls;
use Tests\Laravel\TestCase;

/** PHP 8.5 calls an empty (null) array key outdated, and a later PHP will refuse it. */
final class EmptyValuesAsArrayKeysTest extends TestCase
{
    use DatabaseTransactions;
    use RefusesOutdatedCalls;

    public function test_a_marketplace_listing_with_no_category(): void
    {
        TenantContext::setById($this->testTenantId);
        $seller = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        DB::table('marketplace_categories')->where('tenant_id', $this->testTenantId)->delete();
        $category = DB::table('marketplace_categories')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Books', 'slug' => 'books-' . uniqid(), 'is_active' => 1, 'sort_order' => 0,
        ]);
        foreach ([$category, null, null] as $n => $categoryId) {
            DB::table('marketplace_listings')->insert([
                'tenant_id' => $this->testTenantId, 'user_id' => $seller->id, 'title' => "Item {$n}", 'description' => 'Test',
                'category_id' => $categoryId, 'status' => 'active', 'moderation_status' => 'approved',
                'created_at' => now(), 'updated_at' => now(),
            ]);
        }

        $counts = $this->withoutOutdatedCalls(static fn (): array => MarketplaceListingService::getCategories());

        $this->assertSame(1, array_column($counts, 'listing_count', 'id')[$category]);
    }

    public function test_a_skill_with_no_level(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        foreach (['Baking' => null, 'Joinery' => 'expert'] as $skill => $level) {
            DB::table('user_skills')->insert([
                'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'skill_name' => $skill, 'proficiency' => $level,
            ]);
        }

        $this->assertSame(['baking' => 1.0, 'joinery' => 1.6], $this->withoutOutdatedCalls(
            fn (): array => SkillTaxonomyService::getProficiencyWeightedSkills((int) $member->id, $this->testTenantId)
        ));
    }

    public function test_a_push_message_with_no_type(): void
    {
        DB::table('push_log')->insert([
            ['activity_type' => null, 'status' => 'delivered', 'tenant_id' => $this->testTenantId, 'created_at' => now()],
            ['activity_type' => 'new_message', 'status' => 'delivered', 'tenant_id' => $this->testTenantId, 'created_at' => now()],
        ]);
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create([
            'is_god' => true, 'is_super_admin' => true, 'role' => 'super_admin',
        ]));

        $response = $this->withoutOutdatedCalls(fn () => $this->apiGet('/v2/admin/email-deliverability/push-summary'));

        $response->assertOk();
        $this->assertSame(1, $response->json('data.by_type.new_message'));
    }
}
