<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gamification;

use App\Models\User;
use App\Services\NexusScoreCacheService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A score is saved for an hour, but only the six totals were kept. On every later
 * visit the page lost what each area was made of, and the tips fell back to "connect
 * with more people" and "earn reviews" for members who had done both (22 Dec 2026).
 */
final class NexusScoreTest extends TestCase
{
    use DatabaseTransactions;

    private function member(string $language = 'en'): User
    {
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'preferred_language' => $language,
        ]);
        Sanctum::actingAs($member, ['*']);

        return $member;
    }

    private function giveBadges(User $member, int $count): void
    {
        for ($i = 0; $i < $count; $i++) {
            DB::table('user_badges')->insert([
                'tenant_id' => $this->testTenantId, 'user_id' => $member->id,
                'badge_key' => "test_{$i}", 'name' => "Badge {$i}", 'awarded_at' => now(),
            ]);
        }
    }

    public function test_a_saved_score_gives_the_same_details_and_tips_as_a_fresh_one(): void
    {
        $member = $this->member();
        $this->giveBadges($member, 3);

        $fresh = $this->apiGet('/v2/gamification/nexus-score?force=true')->assertOk()->json('data');
        // Prove the second answer is the saved one, not another calculation.
        DB::table('user_badges')->where('user_id', $member->id)->delete();
        $saved = $this->apiGet('/v2/gamification/nexus-score')->assertOk()->json('data');

        $badges = collect($saved['breakdown'])->firstWhere('key', 'badges');
        $this->assertSame(3, $badges['details']['badge_count']);
        $this->assertEquals($fresh['breakdown'], $saved['breakdown']);
        $this->assertSame($fresh['insights'], $saved['insights']);
    }

    public function test_a_saved_score_whose_details_are_gone_is_worked_out_again(): void
    {
        $member = $this->member();
        $this->giveBadges($member, 2);
        $this->apiGet('/v2/gamification/nexus-score?force=true')->assertOk();
        Cache::flush();

        $data = $this->apiGet('/v2/gamification/nexus-score')->assertOk()->json('data');

        $this->assertSame(2, collect($data['breakdown'])->firstWhere('key', 'badges')['details']['badge_count']);
    }

    public function test_a_member_with_no_points_is_not_told_they_have_a_strongest_area(): void
    {
        $member = $this->member();

        $score = app(NexusScoreCacheService::class)->getScore((int) $member->id, $this->testTenantId, true);

        $this->assertEquals(0, $score['total_score']);
        $this->assertNotContains('strength', array_column($score['insights'], 'type'));
    }

    public function test_the_strongest_area_is_named_in_the_members_language(): void
    {
        $member = $this->member('de');
        $this->giveBadges($member, 3);

        $insights = $this->apiGet('/v2/gamification/nexus-score?force=true')->assertOk()->json('data.insights');

        $this->assertStringContainsString('Abzeichen & Erfolge', $insights[0]);
    }
}
