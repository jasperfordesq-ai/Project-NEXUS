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
use App\Services\MemberRankingService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-745: two members with a block between them, whichever of them made it, do
 * not find each other in the member directory, its search, or "near me". Their
 * profiles have always been closed to each other; the lists still showed them.
 *
 * The one exception is naming somebody in an incident report, so that nobody
 * can keep out of a report with a block.
 */
final class F745MemberSearchesHonourABlockTest extends TestCase
{
    use DatabaseTransactions;

    private User $viewer;

    private User $other;

    private User $blockedByViewer;

    private User $blockedViewer;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        Cache::flush();
        $this->viewer = $this->member(['first_name' => 'Vera']);
        $this->other = $this->member();
        $this->blockedByViewer = $this->member();
        $this->blockedViewer = $this->member();
    }

    public function test_every_people_list_leaves_out_both_sides_of_a_block(): void
    {
        $everyone = [$this->other->id, $this->blockedByViewer->id, $this->blockedViewer->id];
        foreach ($this->lists() as $name => $uri) {
            self::assertEqualsCanonicalizing($everyone, $this->found($this->viewer, $uri), "$name: before any block");
        }

        BlockUserService::block($this->viewer->id, $this->blockedByViewer->id);
        BlockUserService::block($this->blockedViewer->id, $this->viewer->id);

        foreach ($this->lists() as $name => $uri) {
            self::assertSame([$this->other->id], $this->found($this->viewer, $uri), "$name: the viewer");
            self::assertNotContains($this->viewer->id, $this->found($this->blockedByViewer, $uri), "$name: blocked by the viewer");
            self::assertNotContains($this->viewer->id, $this->found($this->blockedViewer, $uri), "$name: blocked the viewer");
            self::assertContains($this->blockedByViewer->id, $this->found($this->other, $uri), "$name: somebody else");
        }

        BlockUserService::unblock($this->viewer->id, $this->blockedByViewer->id);
        BlockUserService::unblock($this->blockedViewer->id, $this->viewer->id);
        foreach ($this->lists() as $name => $uri) {
            self::assertEqualsCanonicalizing($everyone, $this->found($this->viewer, $uri), "$name: after unblocking");
        }
    }

    public function test_totals_and_pages_do_not_count_somebody_left_out(): void
    {
        BlockUserService::block($this->blockedViewer->id, $this->viewer->id);

        foreach (['communityrank', 'name'] as $sort) {
            $uri = "/v2/users?sort={$sort}&limit=1&q=Zorblyn";
            $first = $this->ask($this->viewer, $uri);
            self::assertSame(2, $first->json('meta.total_items') ?? $first->json('meta.total'), $sort);
            $second = $this->ask($this->viewer, $uri . '&offset=1');
            self::assertEqualsCanonicalizing(
                [$this->other->id, $this->blockedByViewer->id],
                [...array_column($first->json('data'), 'id'), ...array_column($second->json('data'), 'id')],
                $sort,
            );
        }
    }

    public function test_the_directory_total_follows_the_block_and_the_community_total_does_not(): void
    {
        $before = $this->ask($this->viewer, '/v2/users?limit=1')->json('meta');
        BlockUserService::block($this->blockedViewer->id, $this->viewer->id);
        $after = $this->ask($this->viewer, '/v2/users?limit=1')->json('meta');

        self::assertSame($before['directory_total'] - 1, $after['directory_total']);
        self::assertSame($before['community_total'], $after['community_total']);
    }

    public function test_staff_looking_at_the_directory_follow_the_same_rule_as_the_profile(): void
    {
        $admin = $this->member(['role' => 'admin', 'first_name' => 'Adam']);
        BlockUserService::block($this->other->id, $admin->id);

        self::assertSame(403, $this->ask($admin, "/v2/users/{$this->other->id}")->status());
        self::assertNotContains($this->other->id, $this->found($admin, '/v2/users?limit=100&q=Zorblyn'));
        // They still manage that member from the admin panel.
        self::assertContains($this->other->id, array_column($this->ask($admin, '/v2/admin/users?search=Zorblyn&limit=100')->assertOk()->json('data'), 'id'));
    }

    public function test_a_visitor_who_is_not_signed_in_is_unaffected(): void
    {
        BlockUserService::block($this->viewer->id, $this->other->id);
        $ranked = app(MemberRankingService::class)->rankMembers($this->testTenantId, 100, 0, 'Zorblyn');

        self::assertSame(3, $ranked['total']);
    }

    public function test_an_incident_report_can_name_somebody_with_a_block_either_way(): void
    {
        $this->volunteeringOn();
        BlockUserService::block($this->viewer->id, $this->blockedByViewer->id);
        BlockUserService::block($this->blockedViewer->id, $this->viewer->id);

        $data = $this->ask($this->viewer, '/v2/volunteering/incidents/report-options?person=Zorblyn')->assertOk()->json('data');

        self::assertSame(['people'], array_keys($data));
        self::assertEqualsCanonicalizing([$this->other->id, $this->blockedByViewer->id, $this->blockedViewer->id], array_column($data['people'], 'id'));
        foreach ($data['people'] as $person) {
            self::assertSame(['id', 'name', 'avatar_url'], array_keys($person));
            self::assertSame('Zorblyn', $person['name'], 'a surname is never shown to another member');
        }

        $this->apiPost('/v2/volunteering/incidents', [
            'title' => 'About somebody I blocked', 'description' => 'They followed me home after the shift.',
            'severity' => 'high', 'incident_type' => 'concern', 'subject_user_id' => $this->blockedByViewer->id,
        ])->assertStatus(201);
        self::assertSame($this->blockedByViewer->id, (int) DB::table('vol_safeguarding_incidents')->where('title', 'About somebody I blocked')->value('subject_user_id'));
    }

    public function test_a_connections_only_member_can_be_named_after_the_block_ended_the_connection(): void
    {
        $this->volunteeringOn();
        [$connected, $private] = [$this->member(['privacy_profile' => 'connections']), $this->member(['privacy_profile' => 'connections'])];
        DB::table('connections')->insert(['tenant_id' => $this->testTenantId, 'requester_id' => $this->viewer->id, 'receiver_id' => $connected->id, 'status' => 'accepted', 'created_at' => now()]);
        BlockUserService::block($connected->id, $this->viewer->id);

        $ids = array_column($this->ask($this->viewer, '/v2/volunteering/incidents/report-options?person=Zorblyn')->json('data.people'), 'id');
        self::assertContains($connected->id, $ids);
        self::assertNotContains($private->id, $ids, 'somebody else keeps to their connections');
        self::assertContains($this->other->id, $ids);
    }

    public function test_an_organiser_can_name_somebody_they_have_a_block_with_in_a_safety_review(): void
    {
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['events' => true] + $features)]);
        TenantContext::setById($this->testTenantId);
        $admin = $this->member(['role' => 'admin', 'first_name' => 'Adam']);
        $event = (int) DB::table('events')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'title' => 'Walk', 'description' => 'A walk.', 'occurrence_key' => 'e162:' . bin2hex(random_bytes(8)),
            'start_time' => now()->addWeek(), 'end_time' => now()->addWeek()->addHour(), 'status' => 'active',
            'publication_status' => 'published', 'operational_status' => 'scheduled', 'created_at' => now(),
        ]);
        BlockUserService::block($this->blockedViewer->id, $admin->id);
        BlockUserService::block($this->blockedViewer->id, $this->viewer->id);
        $uri = "/v2/events/{$event}/safety/reviews?person=Zorblyn";

        foreach ([$admin, $this->viewer] as $organiser) {
            $people = $this->ask($organiser, $uri)->assertOk()->json('data.people');
            self::assertContains($this->blockedViewer->id, array_column($people, 'id'));
            self::assertSame(['id', 'name', 'avatar_url'], array_keys($people[0]));
        }
        $this->ask($this->other, $uri)->assertStatus(403);
        self::assertArrayHasKey('items', $this->ask($admin, "/v2/events/{$event}/safety/reviews")->assertOk()->json('data'));
    }

    public function test_the_report_search_keeps_every_other_rule_of_member_search(): void
    {
        $this->volunteeringOn();
        $optedOut = $this->member(['privacy_search' => 0]);
        $waiting = $this->member(['is_approved' => false]);
        $elsewhere = User::factory()->forTenant(1)->create(['first_name' => 'Zorblyn', 'status' => 'active', 'is_approved' => true]);
        TenantContext::setById($this->testTenantId);
        $uri = '/v2/volunteering/incidents/report-options?person=';

        $ids = array_column($this->ask($this->viewer, $uri . 'Zorblyn')->json('data.people'), 'id');
        foreach ([$optedOut, $waiting, $elsewhere] as $hidden) {
            self::assertNotContains($hidden->id, $ids);
        }
        self::assertSame([], $this->ask($this->viewer, $uri . 'Vera')->json('data.people'), 'a report is about somebody else');
        $short = $this->member(['first_name' => '李']);
        self::assertSame([$short->id], array_column($this->ask($this->viewer, $uri . rawurlencode('李'))->json('data.people'), 'id'), 'a name can be one character');
        self::assertArrayHasKey('organisations', $this->ask($this->viewer, '/v2/volunteering/incidents/report-options')->json('data'));
    }

    /** @return array<string, string> */
    private function lists(): array
    {
        return [
            'directory by community rank' => '/v2/users?sort=communityrank&limit=100',
            'directory by name' => '/v2/users?sort=name&limit=100',
            'directory search by community rank' => '/v2/users?sort=communityrank&limit=100&q=Zorblyn',
            'directory search by name' => '/v2/users?sort=name&limit=100&q=Zorblyn',
            'member search' => '/v2/users/search?limit=100&q=Zorblyn',
            'near me' => '/v2/members/nearby?lat=12.34&lon=56.78&radius_km=5&limit=100',
        ];
    }

    /** @return list<int> the people of this test in the answer */
    private function found(User $viewer, string $uri): array
    {
        $mine = [$this->viewer->id, $this->other->id, $this->blockedByViewer->id, $this->blockedViewer->id];
        $ids = [];
        // Every page: a shared test database can hold more people than one.
        for ($offset = 0; $offset < 2000; $offset += 100) {
            $data = $this->ask($viewer, "{$uri}&offset={$offset}")->assertOk()->json('data');
            $page = array_column($data['items'] ?? $data, 'id');
            $ids = [...$ids, ...$page];
            if (count($page) < 100) {
                break;
            }
        }

        return array_values(array_unique(array_intersect($ids, $mine)));
    }

    private function ask(User $viewer, string $uri): \Illuminate\Testing\TestResponse
    {
        app('auth')->forgetGuards();
        Sanctum::actingAs($viewer, ['*']);

        return $this->apiGet($uri);
    }

    private function member(array $with = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($with + [
            'status' => 'active', 'is_approved' => true, 'privacy_search' => 1, 'privacy_profile' => 'public',
            'onboarding_completed' => true, 'profile_type' => 'individual', 'organization_name' => null,
            'first_name' => 'Zorblyn', 'last_name' => 'Quuxton', 'bio' => 'Likes walking.', 'avatar_url' => '/uploads/a.png',
            'latitude' => 12.34, 'longitude' => 56.78, 'location' => 'Elsewhere',
        ]);
    }

    private function volunteeringOn(): void
    {
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['volunteering' => true] + $features)]);
        TenantContext::setById($this->testTenantId);
    }
}
