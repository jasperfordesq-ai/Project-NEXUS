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

/** F-683 (E-145 r3-xtenant-06), poll part — a poll may only name an event of its own community. */
final class F683PollEventBelongsToTheCommunityTest extends TestCase
{
    use DatabaseTransactions;

    private const OTHER_TENANT = 999;

    public function test_another_communitys_event_is_refused_and_no_poll_is_stored(): void
    {
        $this->signIn();

        foreach ([$this->eventIn(self::OTHER_TENANT), 999999999] as $eventId) {
            $response = $this->createPoll(['event_id' => $eventId]);

            $response->assertStatus(422);
            $response->assertJsonPath('errors.0.field', 'event_id');
        }
        $this->assertSame(0, DB::table('polls')->where('question', 'F-683 question')->count());
    }

    public function test_the_communitys_own_event_and_no_event_still_work(): void
    {
        // Only an organiser may put a poll on the event.
        $eventId = $this->eventIn($this->testTenantId, (int) $this->signIn()->id);

        $this->createPoll(['event_id' => $eventId])->assertStatus(201);
        $this->createPoll([])->assertStatus(201);

        $stored = DB::table('polls')->where('question', 'F-683 question')->orderBy('id')->pluck('event_id')->all();
        $this->assertEquals([$eventId, null], $stored);
    }

    private function signIn(): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    /** @param array<string, mixed> $extra */
    private function createPoll(array $extra): \Illuminate\Testing\TestResponse
    {
        return $this->apiPost('/v2/polls', ['question' => 'F-683 question', 'options' => ['Yes', 'No']] + $extra);
    }

    private function eventIn(int $tenantId, ?int $organiserId = null): int
    {
        return (int) DB::table('events')->insertGetId([
            'tenant_id' => $tenantId,
            'user_id' => $organiserId ?? User::factory()->forTenant($tenantId)->create()->id,
            'title' => 'F-683 event', 'description' => 'x', 'start_time' => now()->addWeek(),
            'created_at' => now(),
        ]);
    }
}
