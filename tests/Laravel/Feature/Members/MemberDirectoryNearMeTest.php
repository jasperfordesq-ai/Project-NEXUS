<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Members;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\TokenService;
use App\Services\TwoFactorPolicy;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * What the members directory needs from the server: a map position that follows
 * the member's town, "near me" pages that neither repeat nor skip anyone, and
 * verification badges sent with the list rather than fetched one card at a time
 * (the per-member endpoint allows 30 a minute; one directory page is 50).
 */
class MemberDirectoryNearMeTest extends TestCase
{
    use DatabaseTransactions;

    // Open ocean, so no seeded member is within reach.
    private const LAT = -47.12;
    private const LON = -112.34;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
    }

    public function test_typing_a_new_town_forgets_the_old_map_position(): void
    {
        $member = $this->member(['location' => 'Cork', 'latitude' => 51.9, 'longitude' => -8.47, 'geocode_attempted_at' => now()]);
        Sanctum::actingAs($member, ['*']);

        // The phone app sends the town alone.
        $this->apiPut('/v2/users/me', ['location' => 'Galway'])->assertStatus(200);

        $row = DB::table('users')->where('id', $member->id)->first();
        $this->assertSame('Galway', $row->location);
        $this->assertNull($row->latitude);
        $this->assertNull($row->longitude);
        $this->assertNull($row->geocode_attempted_at, 'The map lookup may try the new town at once.');
    }

    public function test_a_new_town_sent_with_the_old_position_forgets_it_too(): void
    {
        // The website's settings form keeps the last picked position when a town is typed by hand.
        $member = $this->member(['location' => 'Cork', 'latitude' => 51.9, 'longitude' => -8.47]);
        Sanctum::actingAs($member, ['*']);

        $this->apiPut('/v2/users/me', ['location' => 'Galway', 'latitude' => 51.9, 'longitude' => -8.47])->assertStatus(200);

        $this->assertNull(DB::table('users')->where('id', $member->id)->value('latitude'));
    }

    public function test_a_town_picked_with_its_own_position_keeps_that_position(): void
    {
        $member = $this->member(['location' => 'Cork', 'latitude' => 51.9, 'longitude' => -8.47]);
        Sanctum::actingAs($member, ['*']);

        $this->apiPut('/v2/users/me', ['location' => 'Galway', 'latitude' => 53.27, 'longitude' => -9.05])->assertStatus(200);

        $this->assertEqualsWithDelta(53.27, (float) DB::table('users')->where('id', $member->id)->value('latitude'), 0.0001);
    }

    public function test_an_unchanged_town_keeps_its_position(): void
    {
        $member = $this->member(['location' => 'Cork', 'latitude' => 51.9, 'longitude' => -8.47]);
        Sanctum::actingAs($member, ['*']);

        $this->apiPut('/v2/users/me', ['location' => ' cork ', 'bio' => 'Hello'])->assertStatus(200);

        $this->assertEqualsWithDelta(51.9, (float) DB::table('users')->where('id', $member->id)->value('latitude'), 0.0001);
    }

    /** @return array<string, array{string}> */
    public static function adminEditRoutes(): array
    {
        return ['community admin' => ['/v2/admin/users/'], 'super panel' => ['/v2/admin/super/users/']];
    }

    #[DataProvider('adminEditRoutes')]
    public function test_an_admin_changing_the_town_forgets_the_old_position_too(string $route): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()
            ->create(['is_super_admin' => 1, 'status' => 'active', 'is_approved' => true]);
        $member = $this->member(['location' => 'Cork', 'latitude' => 51.9, 'longitude' => -8.47]);
        $this->withHeaders(['Authorization' => 'Bearer ' . app(TokenService::class)->generateToken(
            $admin->id, $admin->tenant_id, TwoFactorPolicy::claims('totp')
        )]);
        $edit = ['first_name' => 'Same', 'last_name' => 'Person', 'email' => $member->email, 'role' => 'member'];

        $this->apiPut($route . $member->id, [...$edit, 'location' => 'Cork'])->assertStatus(200);
        $this->assertNotNull(DB::table('users')->where('id', $member->id)->value('latitude'), 'same town, same position');

        $this->apiPut($route . $member->id, [...$edit, 'location' => 'Galway'])->assertStatus(200);
        $row = DB::table('users')->where('id', $member->id)->first();
        $this->assertSame('Galway', $row->location);
        $this->assertNull($row->latitude);
        $this->assertNull($row->longitude);
    }

    public function test_nearby_pages_list_everyone_once_nearest_first_with_a_total(): void
    {
        $viewer = $this->member();
        // Five people in one spot are all exactly as far away; one is further off, one out of reach.
        $same = [];
        for ($i = 0; $i < 5; $i++) {
            $same[] = $this->member(['latitude' => self::LAT, 'longitude' => self::LON])->id;
        }
        $further = $this->member(['latitude' => self::LAT + 0.05, 'longitude' => self::LON])->id;
        $this->member(['latitude' => self::LAT + 2, 'longitude' => self::LON]);
        Sanctum::actingAs($viewer, ['*']);

        $seen = [];
        foreach ([0, 2, 4] as $offset) {
            $page = $this->apiGet('/v2/members/nearby?lat=' . self::LAT . '&lon=' . self::LON . "&radius_km=25&limit=2&offset={$offset}")
                ->assertStatus(200);
            $this->assertSame(6, $page->json('meta.total_items'));
            $seen = array_merge($seen, array_column($page->json('data'), 'id'));
        }

        $this->assertSame([...$same, $further], $seen);
    }

    public function test_sorted_directory_pages_do_not_depend_on_chance_between_equal_members(): void
    {
        $viewer = $this->member();
        for ($i = 0; $i < 4; $i++) {
            $this->member(['first_name' => 'Tiebreak', 'last_name' => 'Same', 'name' => 'Tiebreak Same']);
        }
        Sanctum::actingAs($viewer, ['*']);

        $queries = [];
        DB::listen(function ($query) use (&$queries): void {
            $queries[] = $query->sql;
        });
        foreach (['name', 'joined', 'rating', 'hours_given'] as $sort) {
            $this->apiGet("/v2/users?sort={$sort}&order=desc&limit=2")->assertStatus(200);
        }

        $listing = array_values(array_filter($queries, static fn (string $sql): bool => str_contains($sql, 'as total_given') && str_contains($sql, 'LIMIT ? OFFSET ?')));
        $this->assertCount(4, $listing);
        foreach ($listing as $sql) {
            $this->assertMatchesRegularExpression('/ORDER BY \S+ DESC, u\.id ASC\s+LIMIT/', $sql);
        }
    }

    public function test_the_directory_and_nearby_carry_verification_badges(): void
    {
        $viewer = $this->member();
        $checked = $this->member(['first_name' => 'Badgeholder', 'latitude' => self::LAT, 'longitude' => self::LON]);
        $plain = $this->member(['latitude' => self::LAT, 'longitude' => self::LON]);
        $blocker = $this->member(['latitude' => self::LAT, 'longitude' => self::LON]);
        $this->idVerified($checked->id);
        $this->idVerified($blocker->id);
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $blocker->id, 'blocked_user_id' => $viewer->id, 'created_at' => now()]);
        Sanctum::actingAs($viewer, ['*']);

        $near = collect($this->apiGet('/v2/members/nearby?lat=' . self::LAT . '&lon=' . self::LON . '&limit=100')->assertStatus(200)->json('data'));
        $this->assertSame(['id_verified'], array_column($near->firstWhere('id', $checked->id)['verification_badges'], 'type'));
        $this->assertSame([], $near->firstWhere('id', $plain->id)['verification_badges']);

        foreach (['name', 'joined', 'communityrank'] as $sort) {
            $rows = collect($this->apiGet("/v2/users?sort={$sort}&order=desc&limit=100")->assertStatus(200)->json('data'));
            $this->assertNotEmpty($rows);
            foreach ($rows as $row) {
                $this->assertIsArray($row['verification_badges'] ?? null, "sort={$sort}");
            }
        }

        // The per-member endpoint refuses badges between two people with a block; the list says nothing either.
        $blocked = $near->firstWhere('id', $blocker->id);
        if ($blocked !== null) {
            $this->assertSame([], $blocked['verification_badges']);
        }
    }

    private function idVerified(int $userId): void
    {
        DB::table('member_verification_badges')->insert([
            'user_id' => $userId,
            'tenant_id' => $this->testTenantId,
            'badge_type' => 'id_verified',
            'granted_at' => now(),
        ]);
    }

    /** @param array<string, mixed> $overrides */
    private function member(array $overrides = []): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active',
            'is_approved' => true,
            'privacy_search' => 1,
            'privacy_profile' => 'public',
            'onboarding_completed' => 1,
            'avatar_url' => '/uploads/test/near-me.png',
            'bio' => 'Near me fixture.',
            'latitude' => null,
            'longitude' => null,
        ], $overrides));
        TenantContext::setById($this->testTenantId);

        return $user;
    }
}
