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
 * Feature tests for StoryController — stories CRUD, views, reactions, polls, highlights.
 */
class StoryControllerTest extends TestCase
{
    use DatabaseTransactions;

    private function authenticatedUser(array $overrides = []): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active',
            'is_approved' => true,
        ], $overrides));

        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    /**
     * Insert a story directly into the database and return its ID.
     */
    private function createStoryRecord(int $userId, array $overrides = []): int
    {
        $data = array_merge([
            'tenant_id' => $this->testTenantId,
            'user_id' => $userId,
            'media_type' => 'text',
            'text_content' => 'Test story content',
            'duration' => 5,
            'is_active' => 1,
            'view_count' => 0,
            'expires_at' => now()->addHours(24)->format('Y-m-d H:i:s'),
            'created_at' => now(),
        ], $overrides);

        return DB::table('stories')->insertGetId($data);
    }

    // ------------------------------------------------------------------
    //  INDEX — GET /api/v2/stories
    // ------------------------------------------------------------------

    public function test_index_requires_authentication(): void
    {
        $response = $this->apiGet('/v2/stories');

        $response->assertStatus(401);
    }

    public function test_index_returns_data(): void
    {
        $user = $this->authenticatedUser();

        $this->createStoryRecord($user->id);

        $response = $this->apiGet('/v2/stories');

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_index_includes_a_preview_of_the_newest_story(): void
    {
        $user = $this->authenticatedUser();

        $this->createStoryRecord($user->id, [
            'text_content' => 'Older story',
            'created_at' => now()->subHours(2),
        ]);
        $this->createStoryRecord($user->id, [
            'media_type' => 'image',
            'media_url' => '/uploads/stories/newest.jpg',
            'thumbnail_url' => '/uploads/stories/newest-thumb.jpg',
            'text_content' => null,
            'background_gradient' => 'from-accent to-blue-500',
            'created_at' => now()->subMinutes(5),
        ]);

        $response = $this->apiGet('/v2/stories');

        $response->assertStatus(200);
        $response->assertJsonPath('data.0.preview.media_type', 'image');
        $response->assertJsonPath('data.0.preview.image_url', '/uploads/stories/newest-thumb.jpg');
        $response->assertJsonPath('data.0.preview.text_content', null);
    }

    public function test_index_preview_never_shows_a_story_the_viewer_cannot_see(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $this->createStoryRecord($owner->id, [
            'text_content' => 'For everyone',
            'created_at' => now()->subHours(1),
        ]);
        // Newer, but only for the owner's close friends — the viewer is not one.
        $this->createStoryRecord($owner->id, [
            'text_content' => 'Close friends only',
            'audience' => 'close_friends',
            'created_at' => now()->subMinutes(1),
        ]);

        $this->authenticatedUser();

        $response = $this->apiGet('/v2/stories');

        $response->assertStatus(200);
        $response->assertJsonPath('data.0.user_id', $owner->id);
        $response->assertJsonPath('data.0.preview.text_content', 'For everyone');
        $this->assertStringNotContainsString('Close friends only', $response->getContent());
    }

    public function test_index_returns_empty_when_no_stories(): void
    {
        $this->authenticatedUser();

        $response = $this->apiGet('/v2/stories');

        $response->assertStatus(200);
        $response->assertJsonPath('data', []);
    }

    // ------------------------------------------------------------------
    //  USER STORIES — GET /api/v2/stories/user/{userId}
    // ------------------------------------------------------------------

    public function test_user_stories_requires_authentication(): void
    {
        $response = $this->apiGet('/v2/stories/user/1');

        $response->assertStatus(401);
    }

    public function test_user_stories_returns_stories(): void
    {
        $user = $this->authenticatedUser();
        $storyUser = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        $this->createStoryRecord($storyUser->id);

        $response = $this->apiGet("/v2/stories/user/{$storyUser->id}");

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_user_stories_returns_empty_for_user_without_stories(): void
    {
        $this->authenticatedUser();
        $otherUser = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        $response = $this->apiGet("/v2/stories/user/{$otherUser->id}");

        $response->assertStatus(200);
        $response->assertJsonPath('data', []);
    }

    // ------------------------------------------------------------------
    //  STORE — POST /api/v2/stories
    // ------------------------------------------------------------------

    public function test_store_requires_authentication(): void
    {
        $response = $this->apiPost('/v2/stories', [
            'media_type' => 'text',
            'text_content' => 'Hello world',
        ]);

        $response->assertStatus(401);
    }

    public function test_store_creates_text_story(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories', [
            'media_type' => 'text',
            'text_content' => 'This is my text story',
            'background_color' => '#FF5733',
            'duration' => 5,
        ]);

        $this->assertContains($response->getStatusCode(), [200, 201]);
        $response->assertJsonStructure(['data']);
    }

    public function test_store_fails_for_text_story_without_content(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories', [
            'media_type' => 'text',
        ]);

        $response->assertStatus(400);
    }

    public function test_store_fails_for_image_story_without_media(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories', [
            'media_type' => 'image',
        ]);

        $response->assertStatus(400);
    }

    // ------------------------------------------------------------------
    //  VIEW — POST /api/v2/stories/{id}/view
    // ------------------------------------------------------------------

    public function test_view_requires_authentication(): void
    {
        $response = $this->apiPost('/v2/stories/1/view');

        $response->assertStatus(401);
    }

    public function test_view_marks_story_as_viewed(): void
    {
        $viewer = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        $storyId = $this->createStoryRecord($storyOwner->id);

        $response = $this->apiPost("/v2/stories/{$storyId}/view");

        $response->assertStatus(200);
        $response->assertJsonPath('data.viewed', true);
    }

    public function test_view_is_recorded_so_the_owner_sees_it(): void
    {
        $viewer = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $storyId = $this->createStoryRecord($storyOwner->id);

        $this->apiPost("/v2/stories/{$storyId}/view")->assertStatus(200);

        $this->assertSame(1, DB::table('story_views')
            ->where('story_id', $storyId)
            ->where('viewer_id', $viewer->id)
            ->where('tenant_id', $this->testTenantId)
            ->count());
        $this->assertSame(1, (int) DB::table('stories')->where('id', $storyId)->value('view_count'));
    }

    public function test_view_of_nonexistent_story_is_not_found(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories/999999/view');

        // Until 2026-09-10 this answered 200 {"viewed": true} for a story that
        // does not exist — and, identically, for a story in ANOTHER community,
        // which the cross-community write sweep flagged. The service now
        // reports whether the story was found in this community and the
        // controller refuses with 404 when it was not.
        $response->assertStatus(404);
        $response->assertJsonPath('errors.0.code', 'NOT_FOUND');
    }

    // ------------------------------------------------------------------
    //  VIEWERS — GET /api/v2/stories/{id}/viewers
    // ------------------------------------------------------------------

    public function test_viewers_requires_authentication(): void
    {
        $response = $this->apiGet('/v2/stories/1/viewers');

        $response->assertStatus(401);
    }

    public function test_viewers_returns_list_for_owner(): void
    {
        $owner = $this->authenticatedUser();
        $storyId = $this->createStoryRecord($owner->id);

        $response = $this->apiGet("/v2/stories/{$storyId}/viewers");

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_viewers_rejects_non_owner(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $storyId = $this->createStoryRecord($owner->id);

        $this->authenticatedUser(); // Different user

        $response = $this->apiGet("/v2/stories/{$storyId}/viewers");

        $response->assertStatus(403);
    }

    // ------------------------------------------------------------------
    //  REACT — POST /api/v2/stories/{id}/react
    // ------------------------------------------------------------------

    public function test_react_requires_authentication(): void
    {
        $response = $this->apiPost('/v2/stories/1/react', ['reaction_type' => 'heart']);

        $response->assertStatus(401);
    }

    public function test_react_adds_reaction(): void
    {
        $user = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $storyId = $this->createStoryRecord($storyOwner->id);

        $response = $this->apiPost("/v2/stories/{$storyId}/react", [
            'reaction_type' => 'heart',
        ]);

        $response->assertStatus(200);
        $response->assertJsonPath('data.reacted', true);
    }

    public function test_react_reports_add_change_and_take_back(): void
    {
        $user = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $storyId = $this->createStoryRecord($storyOwner->id);

        $this->apiPost("/v2/stories/{$storyId}/react", ['reaction_type' => 'heart'])
            ->assertStatus(200)
            ->assertJsonPath('data.outcome', 'added')
            ->assertJsonPath('data.reaction_type', 'heart');

        $this->apiPost("/v2/stories/{$storyId}/react", ['reaction_type' => 'fire'])
            ->assertStatus(200)
            ->assertJsonPath('data.outcome', 'changed')
            ->assertJsonPath('data.reaction_type', 'fire');

        // A second tap on the same reaction takes it back. The answer used to
        // say "reacted: true" here, so the app showed a reaction that was gone.
        $this->apiPost("/v2/stories/{$storyId}/react", ['reaction_type' => 'fire'])
            ->assertStatus(200)
            ->assertJsonPath('data.outcome', 'removed')
            ->assertJsonPath('data.reacted', false)
            ->assertJsonPath('data.reaction_type', null);

        $this->assertSame(0, DB::table('story_reactions')
            ->where('story_id', $storyId)->where('user_id', $user->id)->count());
    }

    public function test_user_stories_include_the_viewers_own_reaction_only(): void
    {
        $viewer = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $someoneElse = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $reacted = $this->createStoryRecord($storyOwner->id, ['created_at' => now()->subMinutes(5)]);
        $untouched = $this->createStoryRecord($storyOwner->id);

        DB::table('story_reactions')->insert([
            ['tenant_id' => $this->testTenantId, 'story_id' => $reacted, 'user_id' => $viewer->id, 'reaction_type' => 'clap', 'created_at' => now()],
            ['tenant_id' => $this->testTenantId, 'story_id' => $untouched, 'user_id' => $someoneElse->id, 'reaction_type' => 'sad', 'created_at' => now()],
        ]);

        $stories = collect($this->apiGet("/v2/stories/user/{$storyOwner->id}")->assertStatus(200)->json('data'))
            ->keyBy('id');

        $this->assertSame('clap', $stories[$reacted]['my_reaction']);
        // Another member's reaction is never reported as the viewer's.
        $this->assertNull($stories[$untouched]['my_reaction']);
    }

    public function test_viewers_list_shows_each_viewers_reaction(): void
    {
        $owner = $this->authenticatedUser();
        $storyId = $this->createStoryRecord($owner->id);
        $fan = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $quiet = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        DB::table('story_views')->insert([
            ['tenant_id' => $this->testTenantId, 'story_id' => $storyId, 'viewer_id' => $fan->id, 'viewed_at' => now()],
            ['tenant_id' => $this->testTenantId, 'story_id' => $storyId, 'viewer_id' => $quiet->id, 'viewed_at' => now()->subMinute()],
        ]);
        DB::table('story_reactions')->insert([
            'tenant_id' => $this->testTenantId, 'story_id' => $storyId, 'user_id' => $fan->id,
            'reaction_type' => 'heart', 'created_at' => now(),
        ]);

        $viewers = collect($this->apiGet("/v2/stories/{$storyId}/viewers")->assertStatus(200)->json('data'))
            ->keyBy('id');

        $this->assertCount(2, $viewers);
        $this->assertSame('heart', $viewers[$fan->id]['reaction']);
        $this->assertNull($viewers[$quiet->id]['reaction']);
    }

    public function test_react_fails_without_reaction_type(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories/1/react', []);

        $response->assertStatus(400);
    }

    public function test_react_fails_for_nonexistent_story(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories/999999/react', [
            'reaction_type' => 'heart',
        ]);

        // The controller resolves the story up-front and returns NOT_FOUND (404)
        // when it does not exist for the current tenant.
        $response->assertStatus(404);
    }

    public function test_react_fails_for_invalid_reaction_type(): void
    {
        $user = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $storyId = $this->createStoryRecord($storyOwner->id);

        $response = $this->apiPost("/v2/stories/{$storyId}/react", [
            'reaction_type' => 'invalid_emoji',
        ]);

        $response->assertStatus(400);
    }

    // ------------------------------------------------------------------
    //  DELETE — DELETE /api/v2/stories/{id}
    // ------------------------------------------------------------------

    public function test_destroy_requires_authentication(): void
    {
        $response = $this->apiDelete('/v2/stories/1');

        $response->assertStatus(401);
    }

    public function test_owner_can_delete_story(): void
    {
        $owner = $this->authenticatedUser();
        $storyId = $this->createStoryRecord($owner->id);

        $response = $this->apiDelete("/v2/stories/{$storyId}");

        $response->assertStatus(200);
        $response->assertJsonPath('data.deleted', true);
    }

    public function test_non_owner_cannot_delete_story(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $storyId = $this->createStoryRecord($owner->id);

        $this->authenticatedUser(); // Different user

        $response = $this->apiDelete("/v2/stories/{$storyId}");

        $response->assertStatus(403);
    }

    public function test_delete_nonexistent_story(): void
    {
        $this->authenticatedUser();

        $response = $this->apiDelete('/v2/stories/999999');

        $response->assertStatus(403);
    }

    // ------------------------------------------------------------------
    //  POLL VOTE — POST /api/v2/stories/{id}/poll/vote
    // ------------------------------------------------------------------

    public function test_poll_vote_requires_authentication(): void
    {
        $response = $this->apiPost('/v2/stories/1/poll/vote', ['option_index' => 0]);

        $response->assertStatus(401);
    }

    public function test_poll_vote_fails_without_option_index(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories/1/poll/vote', []);

        $response->assertStatus(400);
    }

    public function test_poll_vote_succeeds_on_poll_story(): void
    {
        $user = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        $storyId = $this->createStoryRecord($storyOwner->id, [
            'media_type' => 'poll',
            'poll_question' => 'Favorite color?',
            'poll_options' => json_encode(['Red', 'Blue', 'Green']),
        ]);

        $response = $this->apiPost("/v2/stories/{$storyId}/poll/vote", [
            'option_index' => 1,
        ]);

        $response->assertStatus(200);
        $response->assertJsonStructure(['data' => ['votes', 'total_votes']]);
    }

    public function test_poll_vote_fails_on_non_poll_story(): void
    {
        $user = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        $storyId = $this->createStoryRecord($storyOwner->id, [
            'media_type' => 'text',
        ]);

        $response = $this->apiPost("/v2/stories/{$storyId}/poll/vote", [
            'option_index' => 0,
        ]);

        $response->assertStatus(400);
    }

    public function test_poll_vote_fails_for_invalid_option_index(): void
    {
        $user = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        $storyId = $this->createStoryRecord($storyOwner->id, [
            'media_type' => 'poll',
            'poll_question' => 'Favorite color?',
            'poll_options' => json_encode(['Red', 'Blue']),
        ]);

        $response = $this->apiPost("/v2/stories/{$storyId}/poll/vote", [
            'option_index' => 99,
        ]);

        $response->assertStatus(400);
    }

    public function test_poll_double_vote_fails(): void
    {
        $user = $this->authenticatedUser();
        $storyOwner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        $storyId = $this->createStoryRecord($storyOwner->id, [
            'media_type' => 'poll',
            'poll_question' => 'Best day?',
            'poll_options' => json_encode(['Monday', 'Friday']),
        ]);

        // First vote
        $this->apiPost("/v2/stories/{$storyId}/poll/vote", ['option_index' => 0]);

        // Second vote
        $response = $this->apiPost("/v2/stories/{$storyId}/poll/vote", ['option_index' => 1]);

        // 409 ALREADY_VOTED with the current results (stories audit, 17 Dec 2026).
        $response->assertStatus(409);
        $response->assertJsonPath('code', 'ALREADY_VOTED');
        $response->assertJsonPath('data.my_poll_vote', 0);
    }

    // ------------------------------------------------------------------
    //  HIGHLIGHTS — GET /api/v2/stories/highlights/{userId}
    // ------------------------------------------------------------------

    public function test_highlights_requires_authentication(): void
    {
        $response = $this->apiGet('/v2/stories/highlights/1');

        $response->assertStatus(401);
    }

    public function test_highlights_returns_data(): void
    {
        $user = $this->authenticatedUser();

        $response = $this->apiGet("/v2/stories/highlights/{$user->id}");

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    // ------------------------------------------------------------------
    //  CREATE HIGHLIGHT — POST /api/v2/stories/highlights
    // ------------------------------------------------------------------

    public function test_create_highlight_requires_authentication(): void
    {
        $response = $this->apiPost('/v2/stories/highlights', ['title' => 'My Highlight']);

        $response->assertStatus(401);
    }

    public function test_create_highlight_requires_title(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories/highlights', []);

        $response->assertStatus(400);
    }

    public function test_create_highlight_succeeds(): void
    {
        $user = $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories/highlights', [
            'title' => 'My Best Stories',
        ]);

        $this->assertContains($response->getStatusCode(), [200, 201]);
        $response->assertJsonStructure(['data']);
    }

    public function test_create_highlight_with_story_ids(): void
    {
        $user = $this->authenticatedUser();
        $storyId = $this->createStoryRecord($user->id);

        $response = $this->apiPost('/v2/stories/highlights', [
            'title' => 'Highlight With Stories',
            'story_ids' => [$storyId],
        ]);

        $this->assertContains($response->getStatusCode(), [200, 201]);
    }

    // ------------------------------------------------------------------
    //  HIGHLIGHT STORIES — GET /api/v2/stories/highlights/{id}/stories
    // ------------------------------------------------------------------

    public function test_highlight_stories_requires_authentication(): void
    {
        $response = $this->apiGet('/v2/stories/highlights/1/stories');

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  ADD HIGHLIGHT ITEM — POST /api/v2/stories/highlights/{id}/items
    // ------------------------------------------------------------------

    public function test_add_highlight_item_requires_authentication(): void
    {
        $response = $this->apiPost('/v2/stories/highlights/1/items', ['story_id' => 1]);

        $response->assertStatus(401);
    }

    public function test_add_highlight_item_requires_story_id(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/stories/highlights/1/items', []);

        $response->assertStatus(400);
    }

    // ------------------------------------------------------------------
    //  DELETE HIGHLIGHT — DELETE /api/v2/stories/highlights/{id}
    // ------------------------------------------------------------------

    public function test_delete_highlight_requires_authentication(): void
    {
        $response = $this->apiDelete('/v2/stories/highlights/1');

        $response->assertStatus(401);
    }

    public function test_owner_can_delete_highlight(): void
    {
        $user = $this->authenticatedUser();

        // Create highlight directly
        DB::table('story_highlights')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $user->id,
            'title' => 'To Delete',
            'display_order' => 1,
            'created_at' => now(),
        ]);
        $highlightId = DB::getPdo()->lastInsertId();

        $response = $this->apiDelete("/v2/stories/highlights/{$highlightId}");

        $response->assertStatus(200);
        $response->assertJsonPath('data.deleted', true);
    }

    public function test_non_owner_cannot_delete_highlight(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);

        DB::table('story_highlights')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $owner->id,
            'title' => 'Protected',
            'display_order' => 1,
            'created_at' => now(),
        ]);
        $highlightId = DB::getPdo()->lastInsertId();

        $this->authenticatedUser(); // Different user

        $response = $this->apiDelete("/v2/stories/highlights/{$highlightId}");

        $response->assertStatus(403);
    }

    // ------------------------------------------------------------------
    //  TENANT ISOLATION
    // ------------------------------------------------------------------

    public function test_cannot_view_other_tenant_story_viewers(): void
    {
        $otherUser = User::factory()->forTenant(999)->create(['status' => 'active']);

        $storyId = DB::table('stories')->insertGetId([
            'tenant_id' => 999,
            'user_id' => $otherUser->id,
            'media_type' => 'text',
            'text_content' => 'Other tenant story',
            'duration' => 5,
            'is_active' => 1,
            'view_count' => 0,
            'expires_at' => now()->addHours(24)->format('Y-m-d H:i:s'),
            'created_at' => now(),
        ]);

        $this->authenticatedUser(); // Our tenant user

        $response = $this->apiGet("/v2/stories/{$storyId}/viewers");

        // Should fail because story is in different tenant
        $this->assertContains($response->getStatusCode(), [403, 404, 500]);
    }

    public function test_cannot_delete_other_tenant_story(): void
    {
        $otherUser = User::factory()->forTenant(999)->create(['status' => 'active']);

        $storyId = DB::table('stories')->insertGetId([
            'tenant_id' => 999,
            'user_id' => $otherUser->id,
            'media_type' => 'text',
            'text_content' => 'Other tenant story',
            'duration' => 5,
            'is_active' => 1,
            'view_count' => 0,
            'expires_at' => now()->addHours(24)->format('Y-m-d H:i:s'),
            'created_at' => now(),
        ]);

        $this->authenticatedUser(); // Our tenant user

        $response = $this->apiDelete("/v2/stories/{$storyId}");

        $response->assertStatus(403);
    }

    public function test_expired_stories_not_in_feed(): void
    {
        $user = $this->authenticatedUser();

        // Create an expired story
        $this->createStoryRecord($user->id, [
            'expires_at' => now()->subHour()->format('Y-m-d H:i:s'),
        ]);

        $response = $this->apiGet('/v2/stories');

        $response->assertStatus(200);
        // Expired stories should not appear in the feed
        $data = $response->json('data');
        $this->assertEmpty($data);
    }

    public function test_inactive_stories_not_in_user_stories(): void
    {
        $user = $this->authenticatedUser();

        // Create an inactive story
        $this->createStoryRecord($user->id, [
            'is_active' => 0,
        ]);

        $response = $this->apiGet("/v2/stories/user/{$user->id}");

        $response->assertStatus(200);
        $data = $response->json('data');
        $this->assertEmpty($data);
    }

    // -----------------------------------------------------------------
    //  REMOVE HIGHLIGHT ITEM — DELETE /api/v2/stories/highlights/{id}/items/{storyId}
    //
    //  E-022. The cross-community child sweep flagged this endpoint as
    //  ACCEPTED_NO_CHANGE: handed another community's story id it answers 200
    //  `removed: true` instead of refusing. Before that could be recorded as a
    //  deliberate no-op in KNOWN_CHILD_ACCEPTED_NO_CHANGE, the claim underneath
    //  it had to be PROVED rather than read off the source, because adding an
    //  allow-list entry is editing a security control so that a hit disappears.
    //
    //  The claim has two halves and both are tested here:
    //    1. nothing of anyone else's is touched, and
    //    2. the answer does not reveal whether the story exists.
    // -----------------------------------------------------------------

    private function createHighlight(int $userId): int
    {
        return (int) DB::table('story_highlights')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $userId,
            'title' => 'Sweep highlight',
            'created_at' => now(),
        ]);
    }

    public function test_remove_highlight_item_answers_identically_for_a_foreign_story_and_a_nonexistent_one(): void
    {
        $owner = $this->authenticatedUser();
        $highlight = $this->createHighlight($owner->id);

        // A story belonging to a different community entirely.
        // 999 is the foreign-community id the security sweeps already use.
        $foreignTenantId = 999;
        $stranger = User::factory()->forTenant($foreignTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $foreignStoryId = $this->createStoryRecord($stranger->id, [
            'tenant_id' => $foreignTenantId,
        ]);

        $foreign = $this->apiDelete("/v2/stories/highlights/{$highlight}/items/{$foreignStoryId}");
        $absent  = $this->apiDelete("/v2/stories/highlights/{$highlight}/items/999999999");

        // (2) No existence disclosure: byte-identical answers.
        $this->assertSame($absent->getStatusCode(), $foreign->getStatusCode());
        $this->assertSame(
            $absent->getContent(),
            $foreign->getContent(),
            'The answer for another community\'s story must not differ from the answer for an id '
            . 'that exists nowhere, or the endpoint becomes an existence oracle.'
        );

        // (1) Nothing of theirs was touched — the story itself survives intact.
        $this->assertDatabaseHas('stories', [
            'id' => $foreignStoryId,
            'tenant_id' => $foreignTenantId,
            'user_id' => $stranger->id,
        ]);
    }

    public function test_remove_highlight_item_refuses_a_highlight_the_caller_does_not_own(): void
    {
        $stranger = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $theirHighlight = $this->createHighlight($stranger->id);
        $theirStory = $this->createStoryRecord($stranger->id);
        DB::table('story_highlight_items')->insert([
            'highlight_id' => $theirHighlight,
            'story_id' => $theirStory,
        ]);

        // Now act as somebody else entirely.
        $this->authenticatedUser();

        $response = $this->apiDelete("/v2/stories/highlights/{$theirHighlight}/items/{$theirStory}");

        $this->assertSame(403, $response->getStatusCode());
        $this->assertDatabaseHas('story_highlight_items', [
            'highlight_id' => $theirHighlight,
            'story_id' => $theirStory,
        ]);
    }

    /**
     * E-022. CI reported `DELETE api/v2/stories/highlights/{id} -> 200` against
     * another member's highlight in the same-community write sweep, which would
     * be a real defect. Asked directly rather than inferred from the sweep.
     */
    public function test_cannot_delete_highlight_belonging_to_another_member(): void
    {
        $victim = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        $theirHighlight = $this->createHighlight($victim->id);

        // Now act as a DIFFERENT member of the same community.
        $this->authenticatedUser();

        $response = $this->apiDelete("/v2/stories/highlights/{$theirHighlight}");

        $this->assertNotEquals(
            200,
            $response->getStatusCode(),
            'A member deleted another member\'s story highlight. Status: '
            . $response->getStatusCode() . ' Body: ' . $response->getContent()
        );
        $this->assertDatabaseHas('story_highlights', [
            'id' => $theirHighlight,
            'user_id' => $victim->id,
        ]);
    }
}
