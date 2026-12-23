<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use App\Models\Event;
use App\Models\EventRsvp;
use App\Models\Group;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * GET /v2/users/me carries the member's own hours, groups and events.
 *
 * The accessible site reads them from here for the member's own home page and
 * profile (web-uk routes/dashboard.js and routes/profile.js), and treats a
 * missing figure as nought. They were only ever sent for OTHER members, so
 * everybody's own pages said 0.0 hours, 0 groups and 0 events. The accessible
 * site's own tests passed throughout: they made up a member who had them.
 */
final class OwnProfileFiguresTest extends TestCase
{
    use DatabaseTransactions;

    public function test_my_own_account_carries_the_figures_my_public_profile_shows(): void
    {
        $me = $this->member();
        $neighbour = $this->member();

        $this->exchange($neighbour, $me, 3);
        $this->exchange($me, $neighbour, 1.5);

        $group = Group::factory()->forTenant($this->testTenantId)->create(['owner_id' => $neighbour->id]);
        DB::table('group_members')->insert([
            'tenant_id' => $this->testTenantId, 'group_id' => $group->id, 'user_id' => $me->id, 'status' => 'active',
        ]);
        $event = Event::factory()->forTenant($this->testTenantId)->create(['user_id' => $neighbour->id]);
        EventRsvp::factory()->create([
            'tenant_id' => $this->testTenantId, 'event_id' => $event->id, 'user_id' => $me->id, 'status' => 'going',
        ]);

        Sanctum::actingAs($me);
        $own = $this->apiGet('/v2/users/me')->assertOk()->json('data.stats');
        $public = $this->apiGet("/v2/users/{$me->id}")->assertOk()->json('data.stats');

        foreach (['total_hours_given', 'total_hours_received', 'groups_count', 'events_attended', 'listings_count'] as $figure) {
            $this->assertArrayHasKey($figure, $own);
            $this->assertEquals($public[$figure], $own[$figure], $figure);
        }
        $this->assertEqualsCanonicalizing([3, 1.5], [$own['total_hours_given'], $own['total_hours_received']]);
        $this->assertSame(1, $own['groups_count']);
        $this->assertSame(1, $own['events_attended']);

        // Only the member themself is told how many ledger rows they have.
        $this->assertSame(2, $own['transactions_count']);
        $this->assertArrayNotHasKey('transactions_count', $public);
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'is_approved' => 1, 'status' => 'active', 'onboarding_completed' => 1,
        ]);
    }

    private function exchange(User $paidBy, User $paidTo, float $hours): void
    {
        DB::table('transactions')->insert([
            'tenant_id' => $this->testTenantId, 'sender_id' => $paidBy->id, 'receiver_id' => $paidTo->id,
            'amount' => $hours, 'transaction_type' => 'exchange', 'status' => 'completed', 'description' => 'fixture',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}
