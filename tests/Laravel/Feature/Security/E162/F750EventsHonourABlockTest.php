<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E162;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\BlockUserService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-750: where and when somebody will be. Two members with a block between
 * them, whichever of them made it, are not told that the other is going to an
 * event. Whoever runs the event still sees everybody.
 */
final class F750EventsHonourABlockTest extends TestCase
{
    use DatabaseTransactions;

    private User $organiser;

    private User $viewer;

    private User $other;

    private User $blockedByViewer;

    private User $blockedViewer;

    private int $event;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        Cache::flush();
        $this->organiser = $this->member('Olga');
        $this->viewer = $this->member('Vera');
        $this->other = $this->member('Omar');
        $this->blockedByViewer = $this->member('Bess');
        $this->blockedViewer = $this->member('Boris');
        $this->event = (int) DB::table('events')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->organiser->id,
            'title' => 'Seed swap', 'description' => 'Bring seeds.', 'location' => 'Library',
            'occurrence_key' => 'e162:' . bin2hex(random_bytes(8)),
            'start_time' => now()->addDays(5), 'end_time' => now()->addDays(5)->addHours(2),
            'status' => 'active', 'publication_status' => 'published', 'operational_status' => 'scheduled',
            'created_at' => now(), 'updated_at' => now(),
        ]);
        foreach ([$this->other, $this->blockedByViewer, $this->blockedViewer, $this->viewer] as $person) {
            DB::table('event_rsvps')->insert([
                'tenant_id' => $this->testTenantId, 'event_id' => $this->event, 'user_id' => $person->id,
                'status' => 'going', 'created_at' => now(), 'updated_at' => now(),
            ]);
        }
    }

    public function test_the_attendee_list_and_the_faces_leave_out_both_sides_of_a_block(): void
    {
        $everyone = [$this->other->id, $this->blockedByViewer->id, $this->blockedViewer->id];
        self::assertEqualsCanonicalizing([...$everyone, $this->viewer->id], $this->attendees($this->viewer));
        self::assertEqualsCanonicalizing($everyone, $this->faces($this->viewer));

        $this->block();

        self::assertEqualsCanonicalizing([$this->other->id, $this->viewer->id], $this->attendees($this->viewer));
        self::assertSame([$this->other->id], $this->faces($this->viewer));
        foreach ([$this->blockedByViewer, $this->blockedViewer] as $person) {
            self::assertNotContains($this->viewer->id, $this->attendees($person));
            self::assertNotContains($this->viewer->id, $this->faces($person));
            self::assertContains($person->id, $this->attendees($person), 'their own name stays');
        }
        self::assertContains($this->blockedByViewer->id, $this->attendees($this->other), 'nobody else is affected');

        BlockUserService::unblock($this->viewer->id, $this->blockedByViewer->id);
        self::assertContains($this->blockedByViewer->id, $this->attendees($this->viewer));
        self::assertContains($this->blockedByViewer->id, $this->faces($this->viewer));
    }

    public function test_the_list_still_goes_on_to_the_next_page(): void
    {
        $this->block();
        $first = $this->ask($this->viewer, "/v2/events/{$this->event}/attendees?per_page=1");
        self::assertSame([$this->other->id], array_column($first->json('data'), 'id'));
        self::assertTrue($first->json('meta.has_more'));
        $second = $this->ask($this->viewer, "/v2/events/{$this->event}/attendees?per_page=1&cursor=" . urlencode((string) $first->json('meta.cursor')));
        self::assertSame([$this->viewer->id], array_column($second->json('data'), 'id'));
        self::assertFalse($second->json('meta.has_more'));
    }

    public function test_whoever_runs_the_event_still_sees_everybody(): void
    {
        BlockUserService::block($this->blockedViewer->id, $this->organiser->id);
        BlockUserService::block($this->organiser->id, $this->blockedByViewer->id);

        $ids = $this->attendees($this->organiser);
        self::assertContains($this->blockedViewer->id, $ids);
        self::assertContains($this->blockedByViewer->id, $ids);
    }

    private function block(): void
    {
        BlockUserService::block($this->viewer->id, $this->blockedByViewer->id);
        BlockUserService::block($this->blockedViewer->id, $this->viewer->id);
    }

    /** @return list<int> */
    private function attendees(User $viewer): array
    {
        return array_column($this->ask($viewer, "/v2/events/{$this->event}/attendees?per_page=50")->json('data'), 'id');
    }

    /** @return list<int> */
    private function faces(User $viewer): array
    {
        foreach ($this->ask($viewer, '/v2/events?per_page=50&q=Seed+swap')->json('data') as $event) {
            if ((int) $event['id'] === $this->event) {
                return array_column($event['going_preview'], 'id');
            }
        }
        self::fail('the event is not listed');
    }

    private function ask(User $viewer, string $uri): TestResponse
    {
        Sanctum::actingAs($viewer, ['*']);

        return $this->apiGet($uri, ['X-Events-Contract' => '2'])->assertOk();
    }

    private function member(string $name): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'first_name' => $name, 'role' => 'member', 'status' => 'active', 'is_approved' => true,
            'onboarding_completed' => 1, 'privacy_search' => 1, 'privacy_profile' => 'public',
        ]);
        TenantContext::setById($this->testTenantId);

        return $user;
    }
}
