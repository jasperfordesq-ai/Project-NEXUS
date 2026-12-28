<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use Tests\Laravel\TestCase;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use App\Models\Tenant;
use App\Models\User;

/**
 * Feature tests for IdeationChallengesController — ideation challenges, ideas, voting.
 */
class IdeationChallengesControllerTest extends TestCase
{
    use DatabaseTransactions;

    private function authenticatedUser(): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);

        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    // ------------------------------------------------------------------
    //  GET /v2/ideation-challenges
    // ------------------------------------------------------------------

    public function test_index_requires_authentication(): void
    {
        $this->apiGet('/v2/ideation-challenges')->assertStatus(401);
    }

    public function test_index_returns_data(): void
    {
        $this->authenticatedUser();

        $response = $this->apiGet('/v2/ideation-challenges');

        $response->assertStatus(200);
    }

    /**
     * The list filters React and the accessible site send (29 Oct 2026). The
     * controller read `category_id` and `search` but the service never applied
     * them, and `category` (slug, what React sends), `favorites` and `tags` were
     * not read at all — every filter returned the unfiltered list.
     */
    public function test_index_applies_category_search_favourites_and_tag_filters(): void
    {
        $viewer = $this->authenticatedUser();
        $mk = function (string $title, array $extra = []) use ($viewer): int {
            return DB::table('ideation_challenges')->insertGetId(array_merge([
                'tenant_id' => $this->testTenantId,
                'user_id' => $viewer->id,
                'title' => $title,
                'description' => 'Filter test challenge.',
                'status' => 'open',
                'created_at' => now(),
                'updated_at' => now(),
            ], $extra));
        };
        $categoryId = DB::table('challenge_categories')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Green spaces', 'slug' => 'green-spaces-f29', 'sort_order' => 0,
        ]);
        $inCategory = $mk('Plant trees zqfilter', ['category_id' => $categoryId]);
        $favourite = $mk('Repair cafe zqfilter');
        $tagged = $mk('Coding club zqfilter');
        $plain = $mk('Plain challenge zqfilter');
        DB::table('challenge_favorites')->insert(['challenge_id' => $favourite, 'user_id' => $viewer->id]);
        $tagId = DB::table('challenge_tags')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'zq-technology', 'slug' => 'zq-technology', 'tag_type' => 'general',
        ]);
        DB::table('challenge_tag_links')->insert(['challenge_id' => $tagged, 'tag_id' => $tagId]);

        $ids = fn (string $query): array => array_map(
            'intval',
            array_column($this->apiGet('/v2/ideation-challenges?per_page=100&' . $query)->json('data') ?? [], 'id')
        );

        $this->assertSame([$inCategory], $ids('category=green-spaces-f29'));
        $this->assertSame([$inCategory], $ids('category_id=' . $categoryId));
        $this->assertSame([$favourite], array_values(array_intersect($ids('favorites=1'), [$inCategory, $favourite, $tagged, $plain])));
        $this->assertSame([$tagged], $ids('tags=zq-technology'));
        $this->assertSame([$plain], $ids('search=' . urlencode('Plain challenge zqfilter')));
        $this->assertCount(4, array_intersect($ids(''), [$inCategory, $favourite, $tagged, $plain]), 'control: no filter returns all four');
    }

    public function test_member_cannot_enumerate_draft_challenges_by_filter_or_id(): void
    {
        $viewer = $this->authenticatedUser();
        $creator = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $draftId = DB::table('ideation_challenges')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $creator->id,
            'title' => 'Private draft challenge',
            'description' => 'This draft must remain hidden.',
            'status' => 'draft',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('ideation_challenges')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $creator->id,
            'title' => 'Published open challenge',
            'description' => 'This challenge is member-visible.',
            'status' => 'open',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $list = $this->apiGet('/v2/ideation-challenges?status=draft');
        $list->assertOk();
        $this->assertNotContains($draftId, array_map('intval', array_column($list->json('data'), 'id')));
        $this->apiGet("/v2/ideation-challenges/{$draftId}")->assertNotFound();
        $this->assertNotSame($viewer->id, $creator->id);
    }

    // ------------------------------------------------------------------
    //  POST /v2/ideation-challenges
    // ------------------------------------------------------------------

    public function test_store_requires_auth(): void
    {
        $response = $this->apiPost('/v2/ideation-challenges', [
            'title' => 'New Challenge',
            'description' => 'A test challenge',
        ]);

        $response->assertStatus(401);
    }

    public function test_store_creates_challenge_against_current_schema(): void
    {
        $user = $this->authenticatedUser();

        $response = $this->apiPost('/v2/ideation-challenges', [
            'title' => 'Community welcome challenge',
            'description' => 'Gather practical ideas for helping new members feel welcome.',
            'status' => 'open',
            'submission_deadline' => '2026-06-15 09:00:00',
            'voting_deadline' => '2026-06-20 09:00:00',
        ]);

        $response->assertStatus(201);
        $id = $response->json('data.id');

        $this->assertDatabaseHas('ideation_challenges', [
            'id' => $id,
            'tenant_id' => $this->testTenantId,
            'user_id' => $user->id,
            'title' => 'Community welcome challenge',
            'description' => 'Gather practical ideas for helping new members feel welcome.',
            'status' => 'open',
            'submission_deadline' => '2026-06-15 09:00:00',
            'voting_deadline' => '2026-06-20 09:00:00',
        ]);
    }

    // ------------------------------------------------------------------
    //  GET /v2/ideation-challenges/{id}
    // ------------------------------------------------------------------

    public function test_show_requires_authentication(): void
    {
        $this->apiGet('/v2/ideation-challenges/1')->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  GET /v2/ideation-challenges/{id}/ideas
    // ------------------------------------------------------------------

public function test_ideas_requires_auth(): void
    {
        $response = $this->apiGet('/v2/ideation-challenges/1/ideas');

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  POST /v2/ideation-challenges/{id}/ideas
    // ------------------------------------------------------------------

    public function test_submit_idea_requires_auth(): void
    {
        $response = $this->apiPost('/v2/ideation-challenges/1/ideas', [
            'title' => 'My Idea',
            'description' => 'A great idea',
        ]);

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  GET /v2/ideation-ideas/{id}
    // ------------------------------------------------------------------

    public function test_show_idea_requires_auth(): void
    {
        $response = $this->apiGet('/v2/ideation-ideas/1');

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  POST /v2/ideation-ideas/{id}/vote
    // ------------------------------------------------------------------

    public function test_vote_idea_requires_auth(): void
    {
        $response = $this->apiPost('/v2/ideation-ideas/1/vote');

        $response->assertStatus(401);
    }

    public function test_idea_list_cannot_read_a_foreign_tenant_through_its_parent_id(): void
    {
        $this->authenticatedUser();
        $victimTenant = Tenant::factory()->create();
        $victim = User::factory()->forTenant((int) $victimTenant->id)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $foreignChallenge = $this->createChallengeForTenant((int) $victimTenant->id, (int) $victim->id, 'open');
        $this->createIdea($foreignChallenge, (int) $victim->id, 'submitted', 'Foreign tenant secret');

        $this->apiGet("/v2/ideation-challenges/{$foreignChallenge}/ideas")
            ->assertNotFound()
            ->assertJsonMissing(['title' => 'Foreign tenant secret']);
    }

    public function test_member_idea_reads_hide_drafts_withdrawals_and_unpublished_challenges(): void
    {
        $viewer = $this->authenticatedUser();
        $owner = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $openChallenge = $this->createOpenChallenge((int) $owner->id);
        $submitted = $this->createIdea($openChallenge, (int) $owner->id, 'submitted', 'Published idea');
        $draft = $this->createIdea($openChallenge, (int) $owner->id, 'draft', 'Private draft idea');
        $withdrawn = $this->createIdea($openChallenge, (int) $owner->id, 'withdrawn', 'Withdrawn idea');
        $draftChallenge = $this->createChallengeForTenant($this->testTenantId, (int) $owner->id, 'draft');
        $ideaUnderDraftChallenge = $this->createIdea(
            $draftChallenge,
            (int) $owner->id,
            'submitted',
            'Idea under unpublished challenge'
        );

        $response = $this->apiGet("/v2/ideation-challenges/{$openChallenge}/ideas")->assertOk();
        $ids = array_map('intval', array_column($response->json('data'), 'id'));
        $this->assertContains($submitted, $ids);
        $this->assertNotContains($draft, $ids);
        $this->assertNotContains($withdrawn, $ids);

        $this->apiGet("/v2/ideation-ideas/{$draft}")->assertNotFound();
        $this->apiGet("/v2/ideation-ideas/{$withdrawn}")->assertNotFound();
        $this->apiGet("/v2/ideation-challenges/{$draftChallenge}/ideas")->assertNotFound();
        $this->apiGet("/v2/ideation-ideas/{$ideaUnderDraftChallenge}")->assertNotFound();
        $this->assertNotSame($viewer->id, $owner->id);
    }

    public function test_comments_and_media_do_not_republish_a_hidden_idea(): void
    {
        $this->authenticatedUser();
        $owner = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $challengeId = $this->createOpenChallenge((int) $owner->id);
        $draftId = $this->createIdea($challengeId, (int) $owner->id, 'draft', 'Hidden idea with side data');
        DB::table('challenge_idea_comments')->insert([
            'idea_id' => $draftId,
            'user_id' => $owner->id,
            'body' => 'Hidden comment body',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('idea_media')->insert([
            'idea_id' => $draftId,
            'tenant_id' => $this->testTenantId,
            'media_type' => 'document',
            'url' => 'https://example.invalid/private-draft.pdf',
            'caption' => 'Hidden media caption',
            'sort_order' => 0,
            'created_at' => now(),
        ]);

        $this->apiGet("/v2/ideation-ideas/{$draftId}/comments")
            ->assertNotFound()
            ->assertJsonMissing(['body' => 'Hidden comment body']);
        $this->apiGet("/v2/ideation-ideas/{$draftId}/media")
            ->assertNotFound()
            ->assertJsonMissing(['caption' => 'Hidden media caption']);
    }

    public function test_an_admin_keeps_access_to_a_withdrawn_idea_but_not_to_a_draft(): void
    {
        $author = $this->authenticatedUser();
        $challengeId = $this->createOpenChallenge((int) $author->id);
        $draftId = $this->createIdea($challengeId, (int) $author->id, 'draft', 'Author draft');
        $withdrawnId = $this->createIdea($challengeId, (int) $author->id, 'withdrawn', 'Author withdrawal');

        $this->apiGet("/v2/ideation-ideas/{$draftId}")->assertOk();
        $this->apiGet("/v2/ideation-ideas/{$withdrawnId}")->assertOk();

        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        Sanctum::actingAs($admin, ['*']);
        $adminList = $this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas")->assertOk();
        $adminIds = array_map('intval', array_column($adminList->json('data'), 'id'));
        $this->assertNotContains($draftId, $adminIds);
        $this->assertContains($withdrawnId, $adminIds);
        $this->apiGet("/v2/ideation-ideas/{$draftId}")->assertNotFound();
        $this->apiGet("/v2/ideation-ideas/{$withdrawnId}")->assertOk();
    }

    public function test_native_idea_submission_replays_one_accepted_write_and_rejects_changed_content(): void
    {
        $user = $this->authenticatedUser();
        $challengeId = $this->createOpenChallenge((int) $user->id);
        $headers = ['Idempotency-Key' => 'mobile-idea-submit-replay-1'];

        $first = $this->apiPost("/v2/ideation-challenges/{$challengeId}/ideas", [
            'title' => 'A shared tool library',
            'description' => 'Create one place where neighbours can borrow tools.',
        ], $headers)->assertCreated();
        $replay = $this->apiPost("/v2/ideation-challenges/{$challengeId}/ideas", [
            'title' => 'A shared tool library',
            'description' => 'Create one place where neighbours can borrow tools.',
        ], $headers)->assertCreated();

        self::assertSame($first->json('data.id'), $replay->json('data.id'));
        self::assertSame(1, DB::table('challenge_ideas')->where('challenge_id', $challengeId)->count());

        $this->apiPost("/v2/ideation-challenges/{$challengeId}/ideas", [
            'title' => 'Changed intent',
            'description' => 'This must not inherit the earlier operation key.',
        ], $headers)
            ->assertStatus(409)
            ->assertJsonPath('errors.0.code', 'IDEMPOTENCY_CONFLICT');
        self::assertSame(1, DB::table('challenge_ideas')->where('challenge_id', $challengeId)->count());
    }

    public function test_native_comment_replay_preserves_one_comment_and_counter(): void
    {
        $user = $this->authenticatedUser();
        $challengeId = $this->createOpenChallenge((int) $user->id);
        $ideaId = $this->createIdea($challengeId, (int) $user->id);
        $headers = ['Idempotency-Key' => 'mobile-idea-comment-replay-1'];

        $first = $this->apiPost("/v2/ideation-ideas/{$ideaId}/comments", ['body' => 'I can help with this.'], $headers)
            ->assertCreated();
        DB::table('challenge_idea_comments')->insert([
            'idea_id' => $ideaId,
            'user_id' => $user->id,
            'body' => 'A newer unrelated comment',
            'created_at' => now()->addSecond(),
            'updated_at' => now()->addSecond(),
        ]);
        $replay = $this->apiPost("/v2/ideation-ideas/{$ideaId}/comments", ['body' => 'I can help with this.'], $headers)
            ->assertCreated();

        self::assertSame($first->json('data.id'), $replay->json('data.id'));
        self::assertSame('I can help with this.', $replay->json('data.body'));
        self::assertSame(1, DB::table('challenge_idea_comments')->where('idea_id', $ideaId)->where('body', 'I can help with this.')->count());
        self::assertSame(1, (int) DB::table('challenge_ideas')->where('id', $ideaId)->value('comments_count'));
    }

    public function test_native_vote_replay_cannot_reverse_an_accepted_vote(): void
    {
        $voter = $this->authenticatedUser();
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $challengeId = $this->createOpenChallenge((int) $owner->id);
        $ideaId = $this->createIdea($challengeId, (int) $owner->id);
        $headers = ['Idempotency-Key' => 'mobile-idea-vote-replay-1'];

        $first = $this->apiPost("/v2/ideation-ideas/{$ideaId}/vote", ['voted' => true], $headers)
            ->assertOk()
            ->assertJsonPath('data.voted', true)
            ->assertJsonPath('data.votes_count', 1);
        $replay = $this->apiPost("/v2/ideation-ideas/{$ideaId}/vote", ['voted' => true], $headers)
            ->assertOk()
            ->assertJsonPath('data.voted', true)
            ->assertJsonPath('data.votes_count', 1);

        self::assertSame($first->json('data'), $replay->json('data'));
        self::assertSame(1, DB::table('challenge_idea_votes')->where('idea_id', $ideaId)->where('user_id', $voter->id)->count());
        self::assertSame(1, (int) DB::table('challenge_ideas')->where('id', $ideaId)->value('votes_count'));

        $this->apiPost("/v2/ideation-ideas/{$ideaId}/vote", ['voted' => false], $headers)
            ->assertStatus(409)
            ->assertJsonPath('errors.0.code', 'IDEMPOTENCY_CONFLICT');
        self::assertSame(1, DB::table('challenge_idea_votes')->where('idea_id', $ideaId)->where('user_id', $voter->id)->count());
    }

    public function test_idea_submission_eligibility_is_enforced_and_explained_by_the_server(): void
    {
        $user = $this->authenticatedUser();

        $closedId = $this->createOpenChallenge((int) $user->id);
        DB::table('ideation_challenges')->where('id', $closedId)->update(['status' => 'voting']);
        $this->apiGet("/v2/ideation-challenges/{$closedId}")
            ->assertOk()
            ->assertJsonPath('data.accepting_submissions', false)
            ->assertJsonPath('data.submission_unavailable_reason', 'phase');
        $this->apiPost("/v2/ideation-challenges/{$closedId}/ideas", [
            'title' => 'Too late',
            'description' => 'The voting phase must not accept this.',
        ])->assertStatus(409)->assertJsonPath('errors.0.code', 'IDEATION_SUBMISSION_CLOSED');

        $deadlineId = $this->createOpenChallenge((int) $user->id);
        DB::table('ideation_challenges')->where('id', $deadlineId)->update([
            'submission_deadline' => now()->subMinute(),
        ]);
        $this->apiPost("/v2/ideation-challenges/{$deadlineId}/ideas", [
            'title' => 'After deadline',
            'description' => 'The elapsed deadline must be authoritative.',
        ])->assertStatus(409)->assertJsonPath('errors.0.code', 'IDEATION_SUBMISSION_DEADLINE');

        $limitedId = $this->createOpenChallenge((int) $user->id);
        DB::table('ideation_challenges')->where('id', $limitedId)->update(['max_ideas_per_user' => 1]);
        $this->createIdea($limitedId, (int) $user->id);
        $this->apiGet("/v2/ideation-challenges/{$limitedId}")
            ->assertOk()
            ->assertJsonPath('data.user_idea_count', 1)
            ->assertJsonPath('data.accepting_submissions', false)
            ->assertJsonPath('data.submission_unavailable_reason', 'limit');
        $this->apiPost("/v2/ideation-challenges/{$limitedId}/ideas", [
            'title' => 'Over limit',
            'description' => 'The member has already used their allowance.',
        ])->assertStatus(409)->assertJsonPath('errors.0.code', 'IDEATION_SUBMISSION_LIMIT');

        self::assertSame(1, DB::table('challenge_ideas')->where('challenge_id', $limitedId)->count());
    }

    private function createOpenChallenge(int $ownerId): int
    {
        return DB::table('ideation_challenges')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $ownerId,
            'title' => 'Neighbourhood improvements',
            'description' => 'Share practical improvements for the area.',
            'status' => 'open',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createChallengeForTenant(int $tenantId, int $ownerId, string $status): int
    {
        return DB::table('ideation_challenges')->insertGetId([
            'tenant_id' => $tenantId,
            'user_id' => $ownerId,
            'title' => 'Scoped challenge ' . uniqid('', false),
            'description' => 'A challenge used to verify tenant and lifecycle visibility.',
            'status' => $status,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function createIdea(
        int $challengeId,
        int $ownerId,
        string $status = 'submitted',
        string $title = 'Tool library'
    ): int
    {
        return DB::table('challenge_ideas')->insertGetId([
            'challenge_id' => $challengeId,
            'user_id' => $ownerId,
            'title' => $title,
            'description' => 'Share useful tools.',
            'votes_count' => 0,
            'comments_count' => 0,
            'status' => $status,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    // ------------------------------------------------------------------
    //  GET /v2/ideation-categories
    // ------------------------------------------------------------------

    public function test_categories_requires_auth(): void
    {
        $response = $this->apiGet('/v2/ideation-categories');

        $response->assertStatus(401);
    }

    public function test_categories_returns_data(): void
    {
        $this->authenticatedUser();

        $response = $this->apiGet('/v2/ideation-categories');

        $response->assertStatus(200);
    }

    // ------------------------------------------------------------------
    //  POST, PUT, DELETE /v2/ideation-categories and POST, DELETE /v2/ideation-tags
    //
    //  Both tables have `created_at` but no `updated_at`. Eloquent wrote the
    //  missing column on every save, so until 24 Dec 2026 none of these
    //  addresses could create or change anything.
    // ------------------------------------------------------------------

    private function authenticatedAdmin(): User
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create([
            'status' => 'active',
            'is_approved' => true,
        ]);

        Sanctum::actingAs($admin, ['*']);

        return $admin;
    }

    public function test_an_admin_can_create_a_category_and_members_see_it_in_the_list(): void
    {
        $this->authenticatedAdmin();

        $response = $this->apiPost('/v2/ideation-categories', [
            'name' => 'Green spaces zq24',
            'icon' => 'Leaf',
            'color' => 'green',
            'sort_order' => 3,
        ]);

        $response->assertStatus(201);
        $response->assertJsonPath('data.name', 'Green spaces zq24');
        $response->assertJsonPath('data.slug', 'green-spaces-zq24');
        $this->assertDatabaseHas('challenge_categories', [
            'id' => $response->json('data.id'),
            'tenant_id' => $this->testTenantId,
            'name' => 'Green spaces zq24',
            'icon' => 'Leaf',
            'color' => 'green',
            'sort_order' => 3,
        ]);

        $this->authenticatedUser();
        $listed = array_column($this->apiGet('/v2/ideation-categories')->assertOk()->json('data'), 'name', 'id');
        $this->assertSame('Green spaces zq24', $listed[$response->json('data.id')] ?? null);
    }

    public function test_an_admin_can_change_a_category(): void
    {
        $this->authenticatedAdmin();
        $id = DB::table('challenge_categories')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Old name zq24', 'slug' => 'old-name-zq24', 'sort_order' => 1,
        ]);

        $response = $this->apiPut("/v2/ideation-categories/{$id}", ['name' => 'New name zq24', 'sort_order' => 7]);

        $response->assertStatus(200);
        $response->assertJsonPath('data.name', 'New name zq24');
        $this->assertDatabaseHas('challenge_categories', [
            'id' => $id, 'name' => 'New name zq24', 'slug' => 'new-name-zq24', 'sort_order' => 7,
        ]);
    }

    public function test_an_admin_can_delete_a_category_they_created(): void
    {
        $this->authenticatedAdmin();
        $id = $this->apiPost('/v2/ideation-categories', ['name' => 'Short lived zq24'])->assertStatus(201)->json('data.id');

        $this->apiDelete("/v2/ideation-categories/{$id}")->assertStatus(204);

        $this->assertDatabaseMissing('challenge_categories', ['id' => $id]);
    }

    public function test_an_admin_can_create_a_tag_and_delete_it_again(): void
    {
        $this->authenticatedAdmin();

        $response = $this->apiPost('/v2/ideation-tags', ['name' => 'Repair zq24', 'tag_type' => 'skill']);

        $response->assertStatus(201);
        $response->assertJsonPath('data.slug', 'repair-zq24');
        $id = $response->json('data.id');
        $this->assertDatabaseHas('challenge_tags', [
            'id' => $id, 'tenant_id' => $this->testTenantId, 'name' => 'Repair zq24', 'tag_type' => 'skill',
        ]);

        $this->apiDelete("/v2/ideation-tags/{$id}")->assertStatus(204);
        $this->assertDatabaseMissing('challenge_tags', ['id' => $id]);
    }

    // ------------------------------------------------------------------
    //  GET /v2/ideation-tags/popular
    // ------------------------------------------------------------------

    public function test_popular_tags_requires_auth(): void
    {
        $response = $this->apiGet('/v2/ideation-tags/popular');

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  GET /v2/ideation-templates
    // ------------------------------------------------------------------

    public function test_templates_requires_auth(): void
    {
        $response = $this->apiGet('/v2/ideation-templates');

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  GET /v2/ideation-campaigns
    // ------------------------------------------------------------------

    public function test_campaigns_requires_auth(): void
    {
        $response = $this->apiGet('/v2/ideation-campaigns');

        $response->assertStatus(401);
    }
}
