<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gamification;

use App\Models\User;
use App\Models\UserXpLog;
use App\Services\GamificationService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/** Finishing a journey pays its bonus once. Nothing paid it before 22 Dec 2026. */
final class JourneyBonusTest extends TestCase
{
    use DatabaseTransactions;

    private int $journeyId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->journeyId = $this->journey($this->testTenantId);
    }

    private function journey(int $tenantId): int
    {
        $id = (int) DB::table('badge_collections')->insertGetId([
            'tenant_id' => $tenantId, 'collection_key' => 'test_journey',
            'collection_type' => 'journey', 'name' => 'Joining in', 'bonus_xp' => 100,
        ]);
        foreach (['offer_1', 'group_join_1'] as $key) {
            DB::table('badge_collection_items')->insert(['collection_id' => $id, 'badge_key' => $key]);
        }

        return $id;
    }

    private function member(): int
    {
        return (int) User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true,
        ])->id;
    }

    /** @return list<int> */
    private function payments(int $userId): array
    {
        return DB::table('user_xp_log')->where('user_id', $userId)->where('action', 'collection_complete')
            ->pluck('xp_amount')->map(fn ($xp) => (int) $xp)->all();
    }

    public function test_the_last_badge_pays_the_bonus_and_tells_the_member(): void
    {
        $member = $this->member();

        GamificationService::awardBadgeByKey($member, 'offer_1');
        $this->assertSame([], $this->payments($member), 'Half a journey pays nothing.');

        $before = (int) DB::table('users')->where('id', $member)->value('xp');
        GamificationService::awardBadgeByKey($member, 'group_join_1');

        $this->assertSame([100], $this->payments($member));
        $this->assertSame(
            $before + 100 + GamificationService::XP_VALUES['earn_badge'],
            (int) DB::table('users')->where('id', $member)->value('xp'),
        );
        $messages = DB::table('notifications')->where('user_id', $member)->pluck('message')->implode(' | ');
        $this->assertStringContainsString("You finished 'Joining in' and earned 100 bonus XP!", $messages);
    }

    public function test_someone_who_finished_before_is_paid_once_however_often_it_is_checked(): void
    {
        $member = $this->member();
        foreach (['offer_1', 'group_join_1'] as $key) {
            DB::table('user_badges')->insert([
                'tenant_id' => $this->testTenantId, 'user_id' => $member, 'badge_key' => $key, 'name' => $key, 'awarded_at' => now(),
            ]);
        }

        GamificationService::runAllBadgeChecks($member);
        GamificationService::runAllBadgeChecks($member);

        $this->assertSame([100], $this->payments($member));
    }

    public function test_a_payment_that_fails_is_tried_again(): void
    {
        $member = $this->member();
        GamificationService::awardBadgeByKey($member, 'offer_1');

        $fail = true;
        UserXpLog::creating(function (UserXpLog $row) use (&$fail): void {
            if ($fail && $row->action === 'collection_complete') {
                throw new \RuntimeException('database hiccup');
            }
        });

        $this->assertTrue(GamificationService::awardBadgeByKey($member, 'group_join_1'), 'The badge itself is kept.');
        $this->assertSame([], $this->payments($member));
        $this->assertDatabaseMissing('user_collection_completions', ['user_id' => $member, 'collection_id' => $this->journeyId]);

        $fail = false;
        GamificationService::runAllBadgeChecks($member);
        $this->assertSame([100], $this->payments($member));
    }

    public function test_another_communitys_journey_pays_nothing(): void
    {
        $member = $this->member();
        DB::table('badge_collections')->where('id', $this->journeyId)->delete();
        $this->journey(999);

        GamificationService::awardBadgeByKey($member, 'offer_1');
        GamificationService::awardBadgeByKey($member, 'group_join_1');

        $this->assertSame([], $this->payments($member));
    }
}
