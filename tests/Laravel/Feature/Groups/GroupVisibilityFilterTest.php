<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Groups;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\GroupService;
use App\Services\TenantFeatureConfig;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * F-730: the database compares `visibility` without regard to case or trailing spaces, PHP does
 * not. `?visibility=Private` matched the rows and skipped the rule that hides them.
 */
final class GroupVisibilityFilterTest extends TestCase
{
    use DatabaseTransactions;

    private User $member;

    private User $stranger;

    private int $privateId;

    private int $secretId;

    protected function setUp(): void
    {
        parent::setUp();

        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(array_merge(TenantFeatureConfig::FEATURE_DEFAULTS, ['groups' => true]), JSON_THROW_ON_ERROR),
        ]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);

        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->stranger = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->privateId = $this->insertGroup('private', (int) $owner->id);
        $this->secretId = $this->insertGroup('secret', (int) $owner->id);
    }

    private function insertGroup(string $visibility, int $ownerId): int
    {
        $id = (int) DB::table('groups')->insertGetId([
            'tenant_id' => $this->testTenantId, 'owner_id' => $ownerId, 'name' => "filter-{$visibility}-" . uniqid(),
            'visibility' => $visibility, 'is_featured' => 0, 'status' => 'active', 'is_active' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('group_members')->insert([
            'tenant_id' => $this->testTenantId, 'group_id' => $id, 'user_id' => $this->member->id,
            'role' => 'member', 'status' => 'active', 'created_at' => now(), 'updated_at' => now(),
        ]);

        return $id;
    }

    /** @return array<string, array{string}> */
    public static function spellings(): array
    {
        return [
            'as written by the apps' => ['visibility=private'],
            'capital letter' => ['visibility=Private'],
            'all capitals' => ['visibility=SECRET'],
            'trailing space' => ['visibility=secret%20'],
            'a list' => ['visibility[]=private&visibility[]=secret'],
            'no such value' => ['visibility=hidden'],
        ];
    }

    #[DataProvider('spellings')]
    public function test_no_spelling_of_the_filter_lists_a_hidden_group_to_an_outsider(string $query): void
    {
        Sanctum::actingAs($this->stranger, ['*']);

        $ids = array_column($this->apiGet("/v2/groups?per_page=100&{$query}")->assertOk()->json('data'), 'id');

        $this->assertNotContains($this->privateId, $ids);
        $this->assertNotContains($this->secretId, $ids);
    }

    public function test_a_member_finds_their_own_private_and_secret_groups_however_it_is_written(): void
    {
        Sanctum::actingAs($this->member, ['*']);

        $ids = array_column($this->apiGet('/v2/groups?per_page=100&visibility=Private')->assertOk()->json('data'), 'id');

        $this->assertContains($this->privateId, $ids);
        $this->assertContains($this->secretId, $ids);
    }

    public function test_nobody_signed_in_sees_none_of_them(): void
    {
        foreach (['Private', 'SECRET', ['private']] as $visibility) {
            $this->assertSame([], GroupService::getAll(['visibility' => $visibility, 'limit' => 100])['items']);
        }
    }
}
