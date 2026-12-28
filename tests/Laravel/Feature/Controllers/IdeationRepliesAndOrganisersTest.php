<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * What the ideas module sends to its clients, who may run it, and who does not
 * meet whom in it. Every case here was wrong on 27 Dec 2026.
 */
class IdeationRepliesAndOrganisersTest extends TestCase
{
    use DatabaseTransactions;

    private User $author;
    private User $member;
    private User $organiser;

    protected function setUp(): void
    {
        parent::setUp();
        $this->author = $this->activeUser(['first_name' => 'Aoife', 'last_name' => 'Zqsurname']);
        $this->member = $this->activeUser();
        // An administrator as the panel makes them: by flag, with an ordinary role word.
        $this->organiser = $this->activeUser(['role' => 'member', 'is_admin' => 1]);
        Sanctum::actingAs($this->member, ['*']);
    }

    public function test_an_administrator_by_flag_can_run_a_challenge(): void
    {
        $challengeId = $this->challenge();
        $this->apiGet("/v2/ideation-challenges/{$challengeId}")->assertJsonPath('data.can_manage', false);
        $this->apiPut("/v2/ideation-challenges/{$challengeId}/status", ['status' => 'voting'])->assertForbidden();

        Sanctum::actingAs($this->organiser, ['*']);
        $this->apiGet("/v2/ideation-challenges/{$challengeId}")->assertJsonPath('data.can_manage', true);
        $this->apiGet('/v2/ideation-ideas/' . $this->idea($challengeId))->assertJsonPath('data.can_manage', true);
        $this->apiPut("/v2/ideation-challenges/{$challengeId}/status", ['status' => 'voting'])->assertOk();
    }

    public function test_a_broker_does_not_run_challenges(): void
    {
        $broker = $this->activeUser(['role' => 'broker']);
        Sanctum::actingAs($broker, ['*']);

        $this->apiPut('/v2/ideation-challenges/' . $this->challenge() . '/status', ['status' => 'voting'])->assertForbidden();
    }

    public function test_a_saved_result_keeps_its_status_under_either_name(): void
    {
        $challengeId = $this->challenge();
        $ideaId = $this->idea($challengeId);
        Sanctum::actingAs($this->organiser, ['*']);

        foreach (['implementation_status', 'status'] as $name) {
            DB::table('challenge_outcomes')->where('challenge_id', $challengeId)->delete();
            $this->apiPut("/v2/ideation-challenges/{$challengeId}/outcome", [
                $name => 'implemented', 'winning_idea_id' => $ideaId, 'impact_description' => 'Twelve trees',
            ])->assertOk()->assertJsonPath('data.status', 'implemented');
        }
    }

    public function test_the_results_page_is_sent_the_figures_and_the_winner(): void
    {
        $challengeId = $this->challenge();
        $this->outcome($challengeId, $this->idea($challengeId));

        $data = $this->apiGet('/v2/ideation-outcomes/dashboard')->assertOk()->json('data');

        self::assertSame($data['stats']['total'], $data['total']);
        self::assertGreaterThanOrEqual(1, $data['implemented']);
        $row = collect($data['outcomes'])->firstWhere('challenge_id', $challengeId);
        self::assertSame('implemented', $row['implementation_status']);
        self::assertSame('Plant a tree on every corner', $row['winning_idea_title']);
    }

    public function test_the_winner_is_named_without_a_surname(): void
    {
        $challengeId = $this->challenge();
        $this->outcome($challengeId, $this->idea($challengeId));

        $reply = $this->apiGet("/v2/ideation-challenges/{$challengeId}/outcome")->assertOk();

        $reply->assertJsonPath('data.winning_idea.author', 'Aoife');
        // The names the websites read: without them the form there opened on "not started".
        self::assertSame($reply->json('data.status'), $reply->json('data.implementation_status'));
        self::assertSame($reply->json('data.winning_idea.title'), $reply->json('data.winning_idea_title'));
        self::assertNotEmpty($reply->json('data.winning_idea_title'));
        self::assertStringNotContainsString('Zqsurname', (string) $reply->getContent());
    }

    public function test_campaigns_say_how_many_challenges_they_hold(): void
    {
        $campaignId = DB::table('campaigns')->insertGetId([
            'tenant_id' => $this->testTenantId, 'title' => 'Green year', 'status' => 'active',
            'created_by' => $this->author->id, 'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('campaign_challenges')->insert(['campaign_id' => $campaignId, 'challenge_id' => $this->challenge(), 'sort_order' => 0]);

        $row = collect($this->apiGet('/v2/ideation-campaigns')->assertOk()->json('data'))->firstWhere('id', $campaignId);
        self::assertSame(1, $row['challenges_count']);
        self::assertSame(1, $row['challenge_count']);
        $this->apiGet("/v2/ideation-campaigns/{$campaignId}")
            ->assertJsonPath('data.challenges_count', 1)
            ->assertJsonPath('data.challenges.0.description', 'How should we make our streets greener?');
    }

    public function test_a_notice_about_an_idea_opens_that_idea(): void
    {
        $challengeId = $this->challenge();
        $ideaId = $this->idea($challengeId);

        $this->apiPost("/v2/ideation-ideas/{$ideaId}/vote")->assertOk();

        self::assertSame(
            "/ideation/{$challengeId}/ideas/{$ideaId}",
            DB::table('notifications')->where('user_id', $this->author->id)->where('type', 'ideation_idea_voted')->value('link'),
        );
    }

    public function test_a_long_accented_title_is_shortened_between_letters(): void
    {
        $ideaId = $this->idea($this->challenge(), str_repeat('é', 60));

        $this->apiPost("/v2/ideation-ideas/{$ideaId}/vote")->assertOk();

        $message = (string) DB::table('notifications')->where('user_id', $this->author->id)->where('type', 'ideation_idea_voted')->value('message');
        self::assertStringContainsString(str_repeat('é', 50) . '...', $message);
    }

    public function test_the_same_challenge_sent_twice_is_created_once(): void
    {
        $body = ['title' => 'Zq one challenge', 'description' => 'Only one of these.'];
        $headers = ['Idempotency-Key' => 'zq-challenge-key-1'];

        $first = (int) $this->apiPost('/v2/ideation-challenges', $body, $headers)->assertStatus(201)->json('data.id');
        $second = (int) $this->apiPost('/v2/ideation-challenges', $body, $headers)->assertStatus(201)->json('data.id');

        self::assertSame($first, $second);
        self::assertSame(1, DB::table('ideation_challenges')->where('title', 'Zq one challenge')->count());
        $this->apiPost('/v2/ideation-challenges', ['title' => 'Another'] + $body, $headers)->assertStatus(409);
    }

    public function test_a_member_cannot_start_a_challenge_half_way(): void
    {
        $body = ['title' => 'Zq closed', 'description' => 'Starts closed.', 'status' => 'closed'];

        $this->apiPost('/v2/ideation-challenges', $body)->assertStatus(201)->assertJsonPath('data.status', 'open');

        Sanctum::actingAs($this->organiser, ['*']);
        $this->apiPost('/v2/ideation-challenges', $body)->assertStatus(201)->assertJsonPath('data.status', 'closed');
    }

    public function test_members_who_blocked_each_other_do_not_meet_in_the_ideas(): void
    {
        $challengeId = $this->challenge();
        $theirs = $this->idea($challengeId);
        $neutral = $this->idea($challengeId, 'Neutral', 'submitted', (int) $this->organiser->id);
        DB::table('challenge_idea_comments')->insert([
            'idea_id' => $neutral, 'user_id' => $this->author->id, 'body' => 'Hello there', 'created_at' => now(),
        ]);
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->member->id, 'blocked_user_id' => $this->author->id, 'created_at' => now(),
        ]);

        $ids = array_map('intval', array_column($this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas")->json('data'), 'id'));
        self::assertSame([$neutral], $ids);
        $this->apiGet("/v2/ideation-ideas/{$theirs}")->assertNotFound();
        $this->apiPost("/v2/ideation-ideas/{$theirs}/vote")->assertNotFound();
        self::assertSame([], $this->apiGet("/v2/ideation-ideas/{$neutral}/comments")->json('data'));

        Sanctum::actingAs($this->author, ['*']);
        $this->apiGet("/v2/ideation-ideas/{$theirs}")->assertOk();

        // Whoever runs the challenge still sees everything.
        Sanctum::actingAs($this->organiser, ['*']);
        self::assertCount(2, $this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas")->json('data'));
        self::assertCount(1, $this->apiGet("/v2/ideation-ideas/{$neutral}/comments")->json('data'));
    }

    public function test_publishing_a_draft_is_news_on_the_day_it_is_published(): void
    {
        Sanctum::actingAs($this->organiser, ['*']);
        $id = (int) $this->apiPost('/v2/ideation-challenges', [
            'title' => 'Zq draft', 'description' => 'Not yet.', 'status' => 'draft',
        ])->assertStatus(201)->json('data.id');
        $entry = fn () => DB::table('feed_activity')->where('source_type', 'challenge')->where('source_id', $id);
        $entry()->update(['created_at' => now()->subDays(9)]);

        $this->apiPut("/v2/ideation-challenges/{$id}/status", ['status' => 'open'])->assertOk();

        self::assertSame(1, $entry()->count());
        self::assertGreaterThan(now()->subHour()->toDateTimeString(), $entry()->value('created_at'));
    }

    public function test_an_unsent_idea_is_seen_only_by_the_member_who_wrote_it(): void
    {
        $challengeId = $this->challenge();
        $draft = $this->idea($challengeId, 'Zqunsent words', 'draft');
        $withdrawn = $this->idea($challengeId, 'Taken down', 'withdrawn');
        $media = DB::table('idea_media')->insertGetId([
            'tenant_id' => $this->testTenantId, 'idea_id' => $draft, 'media_type' => 'link', 'url' => 'https://example.org/zqunsent', 'created_at' => now(),
        ]);

        Sanctum::actingAs($this->organiser, ['*']);
        foreach (['votes', 'newest'] as $sort) {
            $ids = array_map('intval', array_column($this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas?sort={$sort}")->json('data'), 'id'));
            self::assertSame([$withdrawn], $ids, 'an organiser still sees what was taken down');
        }
        self::assertSame([], $this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas/drafts")->json('data'));
        foreach (['', '/comments', '/media'] as $page) {
            $this->apiGet("/v2/ideation-ideas/{$draft}{$page}")->assertNotFound();
        }

        // Nor may they publish it, remove it, or show its words by another way.
        $answers = [
            $this->apiPut("/v2/ideation-ideas/{$draft}/status", ['status' => 'submitted']),
            $this->apiDelete("/v2/ideation-ideas/{$draft}"),
            $this->apiPut("/v2/ideation-ideas/{$draft}/draft", ['title' => 'Mine now', 'publish' => true]),
            $this->apiPost("/v2/ideation-ideas/{$draft}/media", ['url' => 'https://example.org/x', 'media_type' => 'link']),
            $this->apiDelete("/v2/ideation-media/{$media}"),
            $this->apiPost("/v2/ideation-ideas/{$draft}/convert-to-group", ['name' => 'Team']),
        ];
        foreach ($answers as $i => $answer) {
            self::assertSame(404, $answer->status(), "way {$i}: " . $answer->getContent());
            self::assertStringNotContainsString('Zqunsent', (string) $answer->getContent());
        }
        $this->apiPut("/v2/ideation-challenges/{$challengeId}/outcome", ['status' => 'implemented', 'winning_idea_id' => $draft])->assertStatus(422);
        self::assertSame('draft', DB::table('challenge_ideas')->where('id', $draft)->value('status'));
        self::assertTrue(DB::table('idea_media')->where('id', $media)->exists());

        // Its author still can do all of it.
        Sanctum::actingAs($this->author, ['*']);
        $this->apiGet("/v2/ideation-ideas/{$draft}")->assertOk()->assertJsonPath('data.title', 'Zqunsent words');
        $this->apiGet("/v2/ideation-ideas/{$draft}/media")->assertOk()->assertJsonCount(1, 'data');
        self::assertCount(1, $this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas/drafts")->json('data'));
        $this->apiDelete("/v2/ideation-media/{$media}")->assertSuccessful();
        $this->apiPut("/v2/ideation-ideas/{$draft}/draft", ['title' => 'Zqunsent words', 'description' => 'Now shared.', 'publish' => true])->assertOk();

        // Once it is sent, the organiser has it.
        Sanctum::actingAs($this->organiser, ['*']);
        $this->apiGet("/v2/ideation-ideas/{$draft}")->assertOk();
        $this->apiPut("/v2/ideation-ideas/{$draft}/status", ['status' => 'shortlisted'])->assertOk();
    }

    public function test_the_person_who_set_the_challenge_cannot_make_a_team_from_an_unsent_idea(): void
    {
        $challengeId = $this->challenge();
        DB::table('ideation_challenges')->where('id', $challengeId)->update(['user_id' => $this->member->id]);

        $this->apiPost('/v2/ideation-ideas/' . $this->idea($challengeId, 'Zqunsent words', 'draft') . '/convert-to-group')->assertNotFound();
    }

    public function test_a_result_saved_earlier_does_not_show_an_unsent_idea(): void
    {
        $challengeId = $this->challenge();
        $this->outcome($challengeId, $this->idea($challengeId, 'Zqunsent words', 'draft'));

        foreach (["/v2/ideation-challenges/{$challengeId}/outcome", '/v2/ideation-outcomes/dashboard'] as $page) {
            $reply = $this->apiGet($page)->assertOk();
            self::assertStringNotContainsString('Zqunsent', (string) $reply->getContent());
        }
        $this->apiGet("/v2/ideation-challenges/{$challengeId}/outcome")->assertJsonPath('data.winning_idea', null);
    }

    // ---- Helpers -----------------------------------------------------------

    /** @param array<string, mixed> $extra */
    private function activeUser(array $extra = []): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        if ($extra !== []) {
            DB::table('users')->where('id', $user->id)->update($extra);
        }

        return $user->fresh();
    }

    private function challenge(): int
    {
        return DB::table('ideation_challenges')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $this->organiser->id,
            'title' => 'Greener streets',
            'description' => 'How should we make our streets greener?',
            'status' => 'open',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function idea(int $challengeId, string $title = 'Plant a tree on every corner', string $status = 'submitted', ?int $authorId = null): int
    {
        return DB::table('challenge_ideas')->insertGetId([
            'challenge_id' => $challengeId,
            'user_id' => $authorId ?? $this->author->id,
            'title' => $title,
            'description' => 'One tree each.',
            'status' => $status,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function outcome(int $challengeId, int $ideaId): void
    {
        DB::table('challenge_outcomes')->insert([
            'tenant_id' => $this->testTenantId, 'challenge_id' => $challengeId, 'winning_idea_id' => $ideaId,
            'status' => 'implemented', 'impact_description' => 'Twelve trees', 'created_at' => now(), 'updated_at' => now(),
        ]);
    }
}
