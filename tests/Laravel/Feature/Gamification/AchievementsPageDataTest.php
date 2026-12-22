<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gamification;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** What the achievements page is told about badges, streaks and the XP shop. */
final class AchievementsPageDataTest extends TestCase
{
    use DatabaseTransactions;

    /** @param array<string, mixed> $attributes */
    private function member(array $attributes = []): User
    {
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true,
        ]);
        if ($attributes !== []) {
            DB::table('users')->where('id', $member->id)->update($attributes);
        }
        Sanctum::actingAs($member, ['*']);

        return $member;
    }

    private function giveBadge(User $member, string $key): void
    {
        DB::table('user_badges')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $member->id,
            'badge_key' => $key, 'name' => $key, 'awarded_at' => '2026-06-09 10:00:00',
        ]);
    }

    public function test_an_earned_badge_carries_the_date_it_was_awarded(): void
    {
        $member = $this->member();
        $this->giveBadge($member, 'offer_1');

        $badge = $this->apiGet('/v2/gamification/badges')->assertOk()->json('data.0');

        $this->assertTrue($badge['earned']);
        $this->assertStringStartsWith('2026-06-09', (string) $badge['earned_at']);
    }

    public function test_locked_badges_come_only_when_asked_for_and_say_how_far_along_the_member_is(): void
    {
        $member = $this->member(['login_streak' => 5, 'last_daily_reward' => now()->toDateString()]);
        $this->giveBadge($member, 'offer_1');

        $this->assertCount(1, $this->apiGet('/v2/gamification/badges')->assertOk()->json('data'));

        $response = $this->apiGet('/v2/gamification/badges?include_locked=1')->assertOk();
        $badges = collect($response->json('data'))->keyBy('badge_key');

        $this->assertSame(1, $response->json('meta.total'));
        $this->assertTrue($badges['offer_1']['earned']);
        $this->assertFalse($badges['streak_7d']['earned']);
        $this->assertSame(5, $badges['streak_7d']['progress']);
        $this->assertSame(0, $badges['offer_5']['progress']);
        $this->assertFalse($badges->has('early_adopter'), 'A badge staff give is not a goal.');
    }

    public function test_another_members_locked_badges_are_never_shown(): void
    {
        $other = $this->member();
        $this->giveBadge($other, 'offer_1');
        $this->member();

        $data = $this->apiGet("/v2/gamification/badges?user_id={$other->id}&include_locked=1")->assertOk()->json('data');

        $this->assertSame(['offer_1'], array_column($data, 'badge_key'));
    }

    public function test_the_daily_reward_that_makes_seven_days_awards_the_streak_badge(): void
    {
        $member = $this->member(['login_streak' => 6, 'last_daily_reward' => now()->subDay()->toDateString()]);

        $this->apiPost('/v2/gamification/daily-reward')->assertOk();

        $this->assertDatabaseHas('user_badges', ['user_id' => $member->id, 'badge_key' => 'streak_7d']);
    }

    public function test_the_daily_reward_can_raise_the_members_level(): void
    {
        $member = $this->member(['xp' => 99, 'level' => 1]);

        $this->apiPost('/v2/gamification/daily-reward')->assertOk();

        $this->assertSame(2, (int) DB::table('users')->where('id', $member->id)->value('level'));
    }

    public function test_the_shop_says_how_many_are_left_not_how_many_there_were(): void
    {
        $buyer = $this->member();
        $itemId = DB::table('xp_shop_items')->insertGetId([
            'tenant_id' => $this->testTenantId, 'item_key' => 'test_bag', 'name' => 'Bag',
            'xp_cost' => 10, 'stock_limit' => 3, 'per_user_limit' => 1, 'is_active' => 1,
        ]);
        DB::table('user_xp_purchases')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $buyer->id, 'item_id' => $itemId, 'xp_spent' => 10,
        ]);

        $item = collect($this->apiGet('/v2/gamification/shop')->assertOk()->json('data'))->firstWhere('id', $itemId);

        $this->assertSame(2, $item['stock_remaining']);
    }
}
