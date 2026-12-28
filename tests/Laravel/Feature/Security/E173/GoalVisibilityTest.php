<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E173;

use App\Core\TenantContext;
use App\Models\Goal;
use App\Models\User;
use App\Services\BlockUserService;
use App\Services\FeedActivityService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-784: a goal made private (or deleted) stayed in the community feed, title and text.
 * F-785: public goals ignored blocks and suspended owners in Discover and on their own page.
 */
final class GoalVisibilityTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_goal_made_private_leaves_everybody_elses_feed_and_comes_back_when_public(): void
    {
        [$owner, $reader] = [$this->member(), $this->member()];
        $goal = $this->publicGoal($owner);
        self::assertContains($goal->id, $this->feedGoals($reader));

        $this->as($owner)->apiPut("/v2/goals/{$goal->id}", ['is_public' => false])->assertStatus(200);
        self::assertNotContains($goal->id, $this->feedGoals($reader));
        self::assertContains($goal->id, $this->feedGoals($owner), 'still the owner\'s own');

        $this->as($owner)->apiPut("/v2/goals/{$goal->id}", ['is_public' => true])->assertStatus(200);
        self::assertContains($goal->id, $this->feedGoals($reader));
    }

    public function test_a_deleted_goal_leaves_the_feed(): void
    {
        [$owner, $reader] = [$this->member(), $this->member()];
        $goal = $this->publicGoal($owner);

        $this->as($owner)->apiDelete("/v2/goals/{$goal->id}")->assertStatus(204);

        self::assertNotContains($goal->id, $this->feedGoals($reader));
        self::assertNotContains($goal->id, $this->feedGoals($owner));
    }

    public function test_discover_and_a_goals_page_follow_blocks_and_suspensions(): void
    {
        [$reader, $open, $blocker, $blocked, $suspended] = array_map(fn (): User => $this->member(), range(1, 5));
        [$fromOpen, $fromBlocker, $fromBlocked, $fromSuspended] = array_map(
            fn (User $owner): Goal => $this->publicGoal($owner),
            [$open, $blocker, $blocked, $suspended],
        );
        BlockUserService::block($blocker->id, $reader->id);
        BlockUserService::block($reader->id, $blocked->id);
        $suspended->forceFill(['status' => 'suspended'])->save();

        $seen = array_column($this->as($reader)->apiGet('/v2/goals/discover?per_page=100')->assertStatus(200)->json('data'), 'id');
        self::assertContains($fromOpen->id, $seen);
        $this->apiGet("/v2/goals/{$fromOpen->id}")->assertStatus(200);
        foreach (['blocked the reader' => $fromBlocker, 'blocked by the reader' => $fromBlocked, 'suspended' => $fromSuspended] as $why => $goal) {
            self::assertNotContains($goal->id, $seen, $why);
            self::assertSame(403, $this->apiGet("/v2/goals/{$goal->id}")->status(), $why);
            self::assertSame([], $this->apiGet("/v2/goals?user_id={$goal->user_id}")->json('data'), $why);
        }
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    private function as(User $user): self
    {
        Sanctum::actingAs($user, ['*']);

        return $this;
    }

    private function publicGoal(User $owner): Goal
    {
        TenantContext::setById($this->testTenantId);
        $goal = Goal::factory()->forTenant($this->testTenantId)->create([
            'user_id' => $owner->id, 'status' => 'active', 'is_public' => true, 'mentor_id' => null,
        ]);
        app(FeedActivityService::class)->recordActivity($this->testTenantId, $owner->id, 'goal', $goal->id, ['title' => $goal->title]);

        return $goal;
    }

    /** @return list<int> */
    private function feedGoals(User $reader): array
    {
        return array_map('intval', array_column(
            $this->as($reader)->apiGet('/v2/feed?type=goals&mode=recent&per_page=100')->assertStatus(200)->json('data'),
            'id',
        ));
    }
}
