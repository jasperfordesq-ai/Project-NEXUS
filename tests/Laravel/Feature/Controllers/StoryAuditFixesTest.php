<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use App\Services\StoryService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * The stories audit of 17 December 2026: audience on view and analytics,
 * highlights that outlive the 24 hours, upload metadata, video posters,
 * audience-aware notifications, erasure, input validation, poll state, the
 * archive, inactive authors, duplicate reactions and display-order limits.
 */
class StoryAuditFixesTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> absolute paths created by a test, removed in tearDown */
    private array $createdFiles = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->app['auth']->forgetGuards();
        Cache::flush();
    }

    protected function tearDown(): void
    {
        foreach ($this->createdFiles as $path) {
            if (is_file($path)) {
                @unlink($path);
            }
        }
        parent::tearDown();
    }

    // ── 2. view + analytics follow audience and blocks ─────────────────

    public function test_view_is_refused_outside_the_audience_and_across_a_block(): void
    {
        [$owner, $stranger, $blocker] = [$this->member(), $this->member(), $this->member()];
        $connectionsOnly = $this->story($owner->id, ['audience' => 'connections']);
        $open = $this->story($owner->id);
        $this->block($blocker->id, $owner->id);

        $this->actAs($stranger);
        $this->apiPost("/v2/stories/{$connectionsOnly}/view")->assertStatus(404);
        $this->actAs($blocker);
        $this->apiPost("/v2/stories/{$open}/view")->assertStatus(404);

        $this->assertSame(0, DB::table('story_views')->whereIn('story_id', [$connectionsOnly, $open])->count());
        $this->assertSame(0, (int) DB::table('stories')->where('id', $open)->value('view_count'));
    }

    public function test_analytics_are_refused_outside_the_audience(): void
    {
        [$owner, $stranger, $friend] = [$this->member(), $this->member(), $this->member()];
        $this->connect($owner->id, $friend->id);
        $storyId = $this->story($owner->id, ['audience' => 'connections']);

        $this->actAs($stranger);
        $this->apiPost("/v2/stories/{$storyId}/analytics", ['event_type' => 'view_start'])->assertStatus(404);
        $this->actAs($friend);
        $this->apiPost("/v2/stories/{$storyId}/analytics", ['event_type' => 'view_start'])->assertStatus(200);

        $this->assertSame(1, DB::table('story_analytics')->where('story_id', $storyId)->count());
    }

    // ── 3 + 4. highlights outlive expiry, deletion removes, audience applies

    public function test_an_expired_story_keeps_showing_in_its_highlight_with_the_full_story_shape(): void
    {
        [$owner, $viewer] = [$this->member(), $this->member()];
        $storyId = $this->story($owner->id, ['media_type' => 'poll', 'poll_question' => 'Tea?', 'poll_options' => json_encode(['Yes', 'No'])]);
        $highlightId = $this->highlight($owner->id, [$storyId]);
        DB::table('story_poll_votes')->insert([
            'tenant_id' => $this->testTenantId, 'story_id' => $storyId, 'user_id' => $viewer->id, 'option_index' => 1, 'created_at' => now(),
        ]);
        $this->expire($storyId);
        app(StoryService::class)->cleanupExpired();

        $this->actAs($viewer);
        $stories = $this->apiGet("/v2/stories/highlights/{$highlightId}/stories")->assertStatus(200)->json('data');

        $this->assertCount(1, $stories);
        $this->assertSame($storyId, $stories[0]['id']);
        $this->assertSame(1, $stories[0]['my_poll_vote']);
        $this->assertArrayHasKey('my_reaction', $stories[0]);
        $this->assertArrayHasKey('poll_results', $stories[0]);
        $this->assertSame((int) $owner->id, $stories[0]['user']['id']);

        $highlights = $this->apiGet("/v2/stories/highlights/{$owner->id}")->assertStatus(200)->json('data');
        $this->assertSame(1, $highlights[0]['story_count']);
    }

    public function test_deleting_a_story_removes_it_from_every_highlight_and_the_archive(): void
    {
        $owner = $this->member();
        $storyId = $this->story($owner->id);
        $first = $this->highlight($owner->id, [$storyId]);
        $second = $this->highlight($owner->id, [$storyId]);
        $this->actAs($owner);

        $this->apiDelete("/v2/stories/{$storyId}")->assertStatus(200);

        $this->assertSame(0, DB::table('story_highlight_items')->where('story_id', $storyId)->count());
        $this->assertSame([], $this->apiGet("/v2/stories/highlights/{$first}/stories")->json('data'));
        $this->assertSame([], $this->apiGet("/v2/stories/highlights/{$second}/stories")->json('data'));

        // A deleted story cannot be put back into a highlight, and is not in the archive.
        $this->apiPost("/v2/stories/highlights/{$first}/items", ['story_id' => $storyId])->assertStatus(403);
        $this->assertNotContains($storyId, array_column($this->apiGet('/v2/stories/archive')->json('data'), 'id'));
    }

    public function test_an_expired_story_already_archived_can_be_deleted(): void
    {
        $owner = $this->member();
        $storyId = $this->story($owner->id);
        $this->highlight($owner->id, [$storyId]);
        $this->expire($storyId);
        app(StoryService::class)->cleanupExpired();
        $this->actAs($owner);

        $this->apiDelete("/v2/stories/{$storyId}")->assertStatus(200);

        $this->assertSame(0, DB::table('story_archive')->where('original_story_id', $storyId)->count());
    }

    public function test_a_close_friends_story_in_a_highlight_is_hidden_from_others_with_its_cover(): void
    {
        [$owner, $closeFriend, $other] = [$this->member(), $this->member(), $this->member()];
        $this->connect($owner->id, $closeFriend->id);
        $this->closeFriend($owner->id, $closeFriend->id);
        $secret = $this->story($owner->id, ['audience' => 'close_friends', 'media_type' => 'image', 'media_url' => '/uploads/stories/secret.jpg', 'text_content' => null]);
        $onlySecret = $this->highlight($owner->id, [$secret], '/uploads/stories/secret.jpg');
        $public = $this->story($owner->id, ['media_type' => 'image', 'media_url' => '/uploads/stories/public.jpg', 'text_content' => null]);
        $mixed = $this->highlight($owner->id, [$secret, $public], '/uploads/stories/secret.jpg');

        $this->actAs($other);
        $highlights = $this->apiGet("/v2/stories/highlights/{$owner->id}")->assertStatus(200)->json('data');
        $this->assertSame([$mixed], array_column($highlights, 'id'));
        $this->assertSame(1, $highlights[0]['story_count']);
        $this->assertSame('/uploads/stories/public.jpg', $highlights[0]['cover_url']);
        $this->assertStringNotContainsString('secret.jpg', (string) json_encode($highlights));
        $this->assertSame([], $this->apiGet("/v2/stories/highlights/{$onlySecret}/stories")->json('data'));

        $this->actAs($closeFriend);
        $this->assertCount(2, $this->apiGet("/v2/stories/highlights/{$owner->id}")->json('data'));
        $this->assertCount(1, $this->apiGet("/v2/stories/highlights/{$onlySecret}/stories")->json('data'));

        $this->actAs($owner);
        $this->assertCount(2, $this->apiGet("/v2/stories/highlights/{$owner->id}")->json('data'));
    }

    public function test_an_owners_story_can_be_added_to_a_highlight_until_the_cleanup_deletes_it(): void
    {
        $owner = $this->member();
        $live = $this->story($owner->id);
        $endedThisHour = $this->story($owner->id);
        $this->expire($endedThisHour);
        $highlightId = $this->highlight($owner->id, []);
        $this->actAs($owner);

        $this->apiPost("/v2/stories/highlights/{$highlightId}/items", ['story_id' => $live])->assertStatus(200);
        $this->apiPost("/v2/stories/highlights/{$highlightId}/items", ['story_id' => $endedThisHour])->assertStatus(200);
        $this->assertCount(2, $this->apiGet("/v2/stories/highlights/{$highlightId}/stories")->json('data'));

        // Ended and in no highlight: the cleanup deletes it, so it can no
        // longer be added.
        $lost = $this->story($owner->id);
        $this->expire($lost);
        app(StoryService::class)->cleanupExpired();
        $this->assertSame(0, DB::table('stories')->where('id', $lost)->count());
        $this->apiPost("/v2/stories/highlights/{$highlightId}/items", ['story_id' => $lost])->assertStatus(403);
    }

    public function test_media_cleanup_keeps_files_used_by_a_highlight(): void
    {
        $owner = $this->member();
        $kept = $this->mediaFile('kept');
        $purged = $this->mediaFile('purged');
        $keptId = $this->story($owner->id, ['media_type' => 'image', 'media_url' => $kept, 'text_content' => null]);
        $purgedId = $this->story($owner->id, ['media_type' => 'image', 'media_url' => $purged, 'text_content' => null]);
        $this->highlight($owner->id, [$keptId]);
        $this->expire($keptId);
        $this->expire($purgedId);

        app(StoryService::class)->cleanupExpired();

        $this->assertFileExists(base_path('httpdocs' . $kept));
        $this->assertSame($kept, DB::table('stories')->where('id', $keptId)->value('media_url'));
        $this->assertFileDoesNotExist(base_path('httpdocs' . $purged));
        $this->assertSame(0, DB::table('stories')->where('id', $purgedId)->count());
    }

    public function test_an_ended_story_outside_every_highlight_is_deleted_with_all_its_data_and_files(): void
    {
        [$owner, $viewer] = [$this->member(), $this->member()];
        $photo = $this->mediaFile('ended');
        $webp = base_path('httpdocs' . preg_replace('/\.jpg$/', '.webp', $photo));
        file_put_contents($webp, 'webp copy');
        $this->createdFiles[] = $webp;
        $storyId = $this->story($owner->id, ['media_type' => 'image', 'media_url' => $photo, 'text_content' => 'Words']);
        DB::table('story_views')->insert(['tenant_id' => $this->testTenantId, 'story_id' => $storyId, 'viewer_id' => $viewer->id, 'viewed_at' => now()]);
        DB::table('story_reactions')->insert(['tenant_id' => $this->testTenantId, 'story_id' => $storyId, 'user_id' => $viewer->id, 'reaction_type' => 'heart', 'created_at' => now()]);
        DB::table('story_archive')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $owner->id, 'original_story_id' => $storyId,
            'media_type' => 'image', 'media_url' => $photo, 'original_created_at' => now()->subDay(),
        ]);
        $liveId = $this->story($owner->id);
        $this->expire($storyId);

        $removed = app(StoryService::class)->cleanupExpired();

        $this->assertGreaterThanOrEqual(1, $removed);
        $this->assertSame(0, DB::table('stories')->where('id', $storyId)->count());
        $this->assertSame(0, DB::table('story_views')->where('story_id', $storyId)->count());
        $this->assertSame(0, DB::table('story_reactions')->where('story_id', $storyId)->count());
        $this->assertSame(0, DB::table('story_archive')->where('original_story_id', $storyId)->count());
        $this->assertFileDoesNotExist(base_path('httpdocs' . $photo));
        $this->assertFileDoesNotExist($webp);
        // A live story is untouched.
        $this->assertSame(1, DB::table('stories')->where('id', $liveId)->count());
    }

    public function test_a_story_taken_out_of_its_highlight_after_ending_is_deleted_at_the_next_cleanup(): void
    {
        $owner = $this->member();
        $storyId = $this->story($owner->id);
        $highlightId = $this->highlight($owner->id, [$storyId]);
        $this->expire($storyId);
        $service = app(StoryService::class);

        $service->cleanupExpired();
        $this->assertSame(1, DB::table('stories')->where('id', $storyId)->count());

        DB::table('story_highlight_items')->where('highlight_id', $highlightId)->delete();
        $service->cleanupExpired();
        $this->assertSame(0, DB::table('stories')->where('id', $storyId)->count());
        $this->assertSame(0, DB::table('story_archive')->where('original_story_id', $storyId)->count());
    }

    public function test_a_story_the_owner_deleted_is_removed_by_the_cleanup_without_waiting_for_its_end(): void
    {
        $owner = $this->member();
        $storyId = $this->story($owner->id);
        $this->actAs($owner);
        $this->apiDelete("/v2/stories/{$storyId}")->assertStatus(200);

        app(StoryService::class)->cleanupExpired();

        $this->assertSame(0, DB::table('stories')->where('id', $storyId)->count());
    }

    public function test_story_files_no_record_refers_to_are_deleted_once_two_days_old(): void
    {
        $owner = $this->member();
        $root = sys_get_temp_dir() . '/story-sweep-' . bin2hex(random_bytes(6));
        $dir = $root . '/tenants/sweep/stories';
        mkdir($dir, 0777, true);
        $write = function (string $name, int $ageSeconds) use ($dir): string {
            file_put_contents($dir . '/' . $name, 'x');
            touch($dir . '/' . $name, time() - $ageSeconds);
            return $dir . '/' . $name;
        };
        $orphanOld = $write('orphan-old.jpg', 3 * 24 * 3600);
        $orphanNew = $write('orphan-new.jpg', 3600);
        $inUse = $write('in-use.jpg', 3 * 24 * 3600);
        $this->story($owner->id, [
            'media_type' => 'image',
            'media_url' => '/uploads/tenants/sweep/stories/in-use.jpg',
            'text_content' => null,
        ]);

        StoryService::useOrphanSweepRootForTests($root);
        try {
            app(StoryService::class)->cleanupExpired();
        } finally {
            StoryService::useOrphanSweepRootForTests(null);
        }

        $this->assertFileDoesNotExist($orphanOld);
        // Too new: its story may still be being created.
        $this->assertFileExists($orphanNew);
        // A live story still uses it.
        $this->assertFileExists($inUse);

        foreach ([$orphanNew, $inUse] as $file) {
            @unlink($file);
        }
        @rmdir($dir);
        @rmdir(dirname($dir));
        @rmdir(dirname($dir, 2));
        @rmdir($root);
    }

    public function test_the_orphan_sweep_never_touches_real_files_while_testing(): void
    {
        $file = $this->mediaFile('must-survive');
        touch(base_path('httpdocs' . $file), time() - 30 * 24 * 3600);

        app(StoryService::class)->cleanupExpired();

        $this->assertFileExists(base_path('httpdocs' . $file));
    }

    // ── 5. uploaded photos lose their metadata ──────────────────────────

    public function test_story_photo_upload_strips_embedded_metadata(): void
    {
        $owner = $this->member();
        $this->actAs($owner);
        $file = $this->jpegWithExif('NEXUSGPSMARKER');

        $response = $this->post('/api/v2/stories', [
            'media_type' => 'image',
            'media' => $file,
        ], $this->tenantHeaders());

        $response->assertStatus(201);
        $url = (string) $response->json('data.media_url');
        $path = base_path('httpdocs' . $url);
        $this->createdFiles[] = $path;
        $this->assertFileExists($path);
        $bytes = (string) file_get_contents($path);
        $this->assertStringNotContainsString('NEXUSGPSMARKER', $bytes);
        $this->assertStringNotContainsString("Exif\0\0", $bytes);
    }

    // ── 6. video poster frame and duration ──────────────────────────────

    public function test_a_video_story_accepts_a_poster_image(): void
    {
        $owner = $this->member();
        $this->actAs($owner);

        $response = $this->post('/api/v2/stories', [
            'media_type' => 'video',
            'media' => $this->mp4(),
            'thumbnail' => UploadedFile::fake()->image('poster.png', 30, 50),
            'video_duration' => '12.5',
        ], $this->tenantHeaders());

        $response->assertStatus(201);
        $this->createdFiles[] = base_path('httpdocs' . $response->json('data.media_url'));
        $thumb = (string) $response->json('data.thumbnail_url');
        $this->assertNotSame('', $thumb);
        $this->createdFiles[] = base_path('httpdocs' . $thumb);
        $this->assertFileExists(base_path('httpdocs' . $thumb));
        $this->assertSame(13, $response->json('data.duration'));
    }

    public function test_a_video_duration_outside_0_to_600_seconds_is_refused(): void
    {
        $owner = $this->member();
        $this->actAs($owner);

        foreach (['abc', '601', '-1'] as $bad) {
            $this->post('/api/v2/stories', [
                'media_type' => 'video',
                'media' => $this->mp4(),
                'video_duration' => $bad,
            ], $this->tenantHeaders())->assertStatus(422);
        }
        $this->assertSame(0, DB::table('stories')->where('user_id', $owner->id)->count());
    }

    // ── 7. notifications follow the audience ────────────────────────────

    public function test_a_close_friends_story_notifies_only_close_friends_who_are_connections(): void
    {
        [$owner, $closeFriend, $connection, $blockedFriend] = [$this->member(), $this->member(), $this->member(), $this->member()];
        foreach ([$closeFriend, $connection, $blockedFriend] as $other) {
            $this->connect($owner->id, $other->id);
        }
        $this->closeFriend($owner->id, $closeFriend->id);
        $this->closeFriend($owner->id, $blockedFriend->id);
        $this->block($blockedFriend->id, $owner->id);
        $service = app(StoryService::class);

        $this->assertSame([(int) $closeFriend->id], $this->recipientIds($service, $owner->id, 'close_friends'));
        $this->assertSame(
            [(int) $closeFriend->id, (int) $connection->id],
            $this->recipientIds($service, $owner->id, 'connections')
        );
    }

    // ── 8. erasure removes every story trace ────────────────────────────

    public function test_erasure_removes_every_story_table_row_for_the_member(): void
    {
        [$erased, $other] = [$this->member(), $this->member()];
        $file = $this->mediaFile('erased');
        $own = $this->story($erased->id, ['media_type' => 'image', 'media_url' => $file, 'text_content' => null]);
        $theirs = $this->story($other->id);
        $highlightId = $this->highlight($erased->id, [$own]);
        DB::table('story_archive')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $erased->id, 'original_story_id' => $own,
            'media_type' => 'image', 'media_url' => $file, 'original_created_at' => now(),
        ]);
        $this->closeFriend($erased->id, $other->id);
        $this->closeFriend($other->id, $erased->id);
        DB::table('story_views')->insert([
            ['tenant_id' => $this->testTenantId, 'story_id' => $theirs, 'viewer_id' => $erased->id, 'viewed_at' => now()],
            ['tenant_id' => $this->testTenantId, 'story_id' => $own, 'viewer_id' => $other->id, 'viewed_at' => now()],
        ]);
        DB::table('story_poll_votes')->insert([
            'tenant_id' => $this->testTenantId, 'story_id' => $theirs, 'user_id' => $erased->id, 'option_index' => 0, 'created_at' => now(),
        ]);
        DB::table('story_analytics')->insert([
            ['story_id' => $theirs, 'viewer_id' => $erased->id, 'event_type' => 'view_start'],
            ['story_id' => $own, 'viewer_id' => $other->id, 'event_type' => 'view_start'],
        ]);

        (new GdprService($this->testTenantId))->executeAccountDeletion((int) $erased->id);

        $this->assertSame(0, DB::table('stories')->where('user_id', $erased->id)->count());
        $this->assertSame(0, DB::table('story_archive')->where('user_id', $erased->id)->count());
        $this->assertSame(0, DB::table('story_highlights')->where('user_id', $erased->id)->count());
        $this->assertSame(0, DB::table('story_highlight_items')->where('highlight_id', $highlightId)->count());
        $this->assertSame(0, DB::table('close_friends')->where('user_id', $erased->id)->orWhere('friend_id', $erased->id)->count());
        $this->assertSame(0, DB::table('story_views')->where('viewer_id', $erased->id)->orWhere('story_id', $own)->count());
        $this->assertSame(0, DB::table('story_poll_votes')->where('user_id', $erased->id)->count());
        $this->assertSame(0, DB::table('story_analytics')->where('viewer_id', $erased->id)->orWhere('story_id', $own)->count());
        $this->assertFileDoesNotExist(base_path('httpdocs' . $file));
        // The other member's story is untouched.
        $this->assertTrue(DB::table('stories')->where('id', $theirs)->exists());
    }

    // ── 9. input validation ─────────────────────────────────────────────

    public function test_story_input_is_validated_with_422(): void
    {
        $owner = $this->member();
        $this->actAs($owner);
        $cases = [
            ['media_type' => 'text', 'text_content' => 'Hi', 'background_gradient' => 'from-black to-evil'],
            ['media_type' => 'text', 'text_content' => 'Hi', 'background_color' => 'red; x'],
            ['media_type' => 'audio', 'text_content' => 'Hi'],
            ['media_type' => 'text', 'text_content' => str_repeat('a', 501)],
            ['media_type' => 'poll', 'poll_question' => str_repeat('q', 201), 'poll_options' => ['A', 'B']],
            ['media_type' => 'poll', 'poll_question' => 'Q?', 'poll_options' => ['A', str_repeat('b', 81)]],
            ['media_type' => 'poll', 'poll_question' => 'Q?', 'poll_options' => ['A', '   ']],
            ['media_type' => 'poll', 'poll_question' => 'Q?', 'poll_options' => ['A', 'B', 'C', 'D', 'E']],
            ['media_type' => 'poll', 'poll_question' => 'Q?', 'poll_options' => ['A']],
        ];

        foreach ($cases as $i => $body) {
            $this->assertSame(422, $this->apiPost('/v2/stories', $body)->status(), "case {$i}");
        }
        $this->assertSame(0, DB::table('stories')->where('user_id', $owner->id)->count());

        Cache::flush(); // stories.create allows 10 a minute
        $this->apiPost('/v2/stories', [
            'media_type' => 'text',
            'text_content' => str_repeat('a', 500),
            'background_gradient' => 'from-cyan-500 to-blue-500',
            'background_color' => '#1a2B3c',
        ])->assertStatus(201);
        $this->apiPost('/v2/stories', [
            'media_type' => 'poll',
            'poll_question' => 'Best day?',
            'poll_options' => ['  Saturday ', 'Sunday'],
        ])->assertStatus(201)->assertJsonPath('data.poll_options', ['Saturday', 'Sunday']);
    }

    // ── 10. poll state ──────────────────────────────────────────────────

    public function test_stories_carry_my_poll_vote_and_a_second_vote_is_a_409_with_results(): void
    {
        [$owner, $voter] = [$this->member(), $this->member()];
        $pollId = $this->story($owner->id, ['media_type' => 'poll', 'poll_question' => 'Q?', 'poll_options' => json_encode(['A', 'B'])]);
        $this->actAs($voter);

        $this->assertNull($this->apiGet("/v2/stories/user/{$owner->id}")->json('data.0.my_poll_vote'));
        $this->apiPost("/v2/stories/{$pollId}/poll/vote", ['option_index' => 1])
            ->assertStatus(200)
            ->assertJsonPath('data.my_poll_vote', 1);
        $this->assertSame(1, $this->apiGet("/v2/stories/user/{$owner->id}")->json('data.0.my_poll_vote'));

        $again = $this->apiPost("/v2/stories/{$pollId}/poll/vote", ['option_index' => 0]);
        $again->assertStatus(409);
        $this->assertSame('ALREADY_VOTED', $again->json('code'));
        $this->assertFalse($again->json('success'));
        $this->assertSame('ALREADY_VOTED', $again->json('errors.0.code'));
        $this->assertSame(1, $again->json('data.total_votes'));
        $this->assertSame(1, $again->json('data.my_poll_vote'));
    }

    // ── 11 + 15. archive: no duplicates; ids usable for highlights ──────

    public function test_the_archiver_skips_stories_already_archived(): void
    {
        $owner = $this->member();
        $storyId = $this->story($owner->id);
        $this->highlight($owner->id, [$storyId]);
        $this->expire($storyId);
        $service = app(StoryService::class);

        $service->cleanupExpired();
        DB::table('stories')->where('id', $storyId)->update(['is_active' => 1]);
        $service->cleanupExpired();

        $this->assertSame(1, DB::table('story_archive')->where('original_story_id', $storyId)->count());
    }

    public function test_the_archive_lists_the_stories_the_owner_can_still_put_in_a_highlight(): void
    {
        [$owner, $other] = [$this->member(), $this->member()];
        $archived = $this->story($owner->id, ['background_color' => '#123456', 'background_gradient' => 'from-red-500 to-yellow-500']);
        $this->highlight($owner->id, [$archived]);
        $this->expire($archived);
        $deletedByCleanup = $this->story($owner->id);
        $this->expire($deletedByCleanup);
        app(StoryService::class)->cleanupExpired();
        $expiredNotYetArchived = $this->story($owner->id);
        $this->expire($expiredNotYetArchived);
        $live = $this->story($owner->id);
        $othersExpired = $this->story($other->id);
        $this->expire($othersExpired);
        $this->actAs($owner);

        $rows = $this->apiGet('/v2/stories/archive')->assertStatus(200)->json('data');
        $ids = array_column($rows, 'id');

        $this->assertContains($archived, $ids);
        $this->assertContains($expiredNotYetArchived, $ids);
        $this->assertContains($live, $ids);
        $this->assertNotContains($deletedByCleanup, $ids);
        $this->assertNotContains($othersExpired, $ids);
        $row = $rows[array_search($archived, $ids, true)];
        foreach (['media_type', 'media_url', 'thumbnail_url', 'text_content', 'background_gradient', 'background_color', 'created_at'] as $key) {
            $this->assertArrayHasKey($key, $row);
        }
        $this->assertSame('#123456', $row['background_color']);
    }

    // ── 12. inactive authors disappear ──────────────────────────────────

    public function test_stories_of_an_author_who_is_no_longer_active_are_hidden(): void
    {
        [$owner, $viewer] = [$this->member(), $this->member()];
        $storyId = $this->story($owner->id);
        $this->highlight($owner->id, [$storyId]);
        DB::table('users')->where('id', $owner->id)->update(['status' => 'suspended']);
        $this->actAs($viewer);

        $this->assertNotContains((int) $owner->id, array_column($this->apiGet('/v2/stories')->json('data'), 'user_id'));
        $this->assertSame([], $this->apiGet("/v2/stories/user/{$owner->id}")->json('data'));
        $this->assertSame([], $this->apiGet("/v2/stories/highlights/{$owner->id}")->json('data'));
    }

    // ── 13. duplicate reactions collapse ────────────────────────────────

    public function test_reacting_leaves_exactly_one_reaction_row_even_after_a_double_tap_race(): void
    {
        [$owner, $viewer] = [$this->member(), $this->member()];
        $storyId = $this->story($owner->id);
        foreach (['heart', 'heart'] as $type) {
            DB::table('story_reactions')->insert([
                'tenant_id' => $this->testTenantId, 'story_id' => $storyId, 'user_id' => $viewer->id,
                'reaction_type' => $type, 'created_at' => now(),
            ]);
        }
        $this->actAs($viewer);

        $this->apiPost("/v2/stories/{$storyId}/react", ['reaction_type' => 'fire'])->assertStatus(200);

        $rows = DB::table('story_reactions')->where('story_id', $storyId)->where('user_id', $viewer->id)->pluck('reaction_type')->all();
        $this->assertSame(['fire'], $rows);
    }

    // ── 14. display_order never overflows ───────────────────────────────

    public function test_highlight_and_item_limits_are_a_translated_422(): void
    {
        $owner = $this->member();
        for ($i = 0; $i < 100; $i++) {
            $this->highlight($owner->id, [], null, $i);
        }
        $this->actAs($owner);

        $create = $this->apiPost('/v2/stories/highlights', ['title' => 'One too many']);
        $create->assertStatus(422);
        $this->assertSame('HIGHLIGHT_LIMIT_REACHED', $create->json('errors.0.code'));

        DB::table('story_highlights')->where('user_id', $owner->id)->delete();
        $highlightId = $this->highlight($owner->id, []);
        for ($i = 0; $i < 100; $i++) {
            DB::table('story_highlight_items')->insert([
                'highlight_id' => $highlightId,
                'story_id' => $this->story($owner->id),
                'display_order' => $i,
            ]);
        }
        $extra = $this->story($owner->id);
        $add = $this->apiPost("/v2/stories/highlights/{$highlightId}/items", ['story_id' => $extra]);
        $add->assertStatus(422);
        $this->assertSame('HIGHLIGHT_ITEMS_LIMIT_REACHED', $add->json('errors.0.code'));
    }

    public function test_adding_after_order_255_renumbers_instead_of_overflowing(): void
    {
        $owner = $this->member();
        $highlightId = $this->highlight($owner->id, [], null, 255);
        $last = $this->story($owner->id);
        DB::table('story_highlight_items')->insert(['highlight_id' => $highlightId, 'story_id' => $last, 'display_order' => 255]);
        $this->actAs($owner);

        $this->apiPost('/v2/stories/highlights', ['title' => 'Next'])->assertStatus(201);
        $next = $this->story($owner->id);
        $this->apiPost("/v2/stories/highlights/{$highlightId}/items", ['story_id' => $next])->assertStatus(200);

        $this->assertSame(
            [$last, $next],
            array_map('intval', DB::table('story_highlight_items')->where('highlight_id', $highlightId)->orderBy('display_order')->pluck('story_id')->all())
        );
        $this->assertLessThanOrEqual(255, (int) DB::table('story_highlights')->where('user_id', $owner->id)->max('display_order'));
    }

    // ------------------------------------------------------------------

    /** @return list<int> */
    private function recipientIds(StoryService $service, int $ownerId, string $audience): array
    {
        $ids = array_map(fn ($r) => (int) $r->friend_id, $service->storyNotificationRecipients($ownerId, $audience));
        sort($ids);

        return $ids;
    }

    // ── regression: a story posted outside the author's home community ─

    /**
     * A platform-team account (home community 1) that posts a story while in
     * another community must still see it in that community's feed. The E-142
     * fix briefly required the author's home community to equal the story's,
     * which hid every such story, including from its own author.
     */
    public function test_a_story_posted_outside_the_authors_home_community_still_shows(): void
    {
        $platform = User::factory()->forTenant(1)->create([
            'status' => 'active', 'is_approved' => true, 'is_super_admin' => true,
        ]);
        $member = $this->member();
        $storyId = $this->story((int) $platform->id);
        TenantContext::setById($this->testTenantId);
        $service = app(StoryService::class);

        $own = array_column($service->getFeedStories((int) $platform->id), 'user_id');
        $this->assertContains((int) $platform->id, $own, 'author does not see their own story');

        $seen = array_column($service->getFeedStories((int) $member->id), 'user_id');
        $this->assertContains((int) $platform->id, $seen, 'member does not see the story');

        $ids = array_column($service->getUserStories((int) $platform->id, (int) $member->id), 'id');
        $this->assertContains($storyId, $ids, 'story list for the author is empty');
    }

    private function member(array $overrides = []): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active',
            'is_approved' => true,
        ], $overrides));
        TenantContext::setById($this->testTenantId);

        return $user;
    }

    private function actAs(User $user): void
    {
        $this->app['auth']->forgetGuards();
        Sanctum::actingAs($user, ['*']);
    }

    /** @return array<string, string> */
    private function tenantHeaders(): array
    {
        return ['X-Tenant-ID' => (string) $this->testTenantId, 'Accept' => 'application/json'];
    }

    private function story(int $ownerId, array $overrides = []): int
    {
        return (int) DB::table('stories')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId,
            'user_id' => $ownerId,
            'media_type' => 'text',
            'text_content' => 'Audit story',
            'audience' => 'everyone',
            'duration' => 5,
            'is_active' => 1,
            'expires_at' => now()->addDay(),
            'created_at' => now()->subMinute(),
        ], $overrides));
    }

    private function expire(int $storyId): void
    {
        DB::table('stories')->where('id', $storyId)->update(['expires_at' => now()->subHour()]);
    }

    /** @param list<int> $storyIds */
    private function highlight(int $ownerId, array $storyIds, ?string $cover = null, int $order = 0): int
    {
        $id = (int) DB::table('story_highlights')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $ownerId,
            'title' => 'Highlight',
            'cover_url' => $cover,
            'display_order' => $order,
            'created_at' => now(),
        ]);
        foreach (array_values($storyIds) as $i => $storyId) {
            DB::table('story_highlight_items')->insert(['highlight_id' => $id, 'story_id' => $storyId, 'display_order' => $i]);
        }

        return $id;
    }

    private function connect(int $a, int $b): void
    {
        DB::table('connections')->insert([
            'tenant_id' => $this->testTenantId,
            'requester_id' => $a,
            'receiver_id' => $b,
            'status' => 'accepted',
            'created_at' => now(),
        ]);
    }

    private function closeFriend(int $owner, int $friend): void
    {
        DB::table('close_friends')->insert([
            'user_id' => $owner, 'friend_id' => $friend, 'tenant_id' => $this->testTenantId, 'created_at' => now(),
        ]);
    }

    private function block(int $blocker, int $blocked): void
    {
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $blocker, 'blocked_user_id' => $blocked, 'created_at' => now(),
        ]);
    }

    /** A real file under httpdocs/uploads/stories, returned as its public URL. */
    private function mediaFile(string $label): string
    {
        $dir = base_path('httpdocs/uploads/stories/audit-test');
        if (!is_dir($dir)) {
            mkdir($dir, 0755, true);
        }
        $name = $label . '_' . bin2hex(random_bytes(6)) . '.jpg';
        file_put_contents($dir . '/' . $name, 'not really a jpeg');
        $this->createdFiles[] = $dir . '/' . $name;

        return '/uploads/stories/audit-test/' . $name;
    }

    /** A JPEG with an APP1 Exif segment carrying a marker string. */
    private function jpegWithExif(string $marker): UploadedFile
    {
        $image = imagecreatetruecolor(20, 20);
        ob_start();
        imagejpeg($image, null, 90);
        $jpeg = (string) ob_get_clean();
        imagedestroy($image);

        $payload = "Exif\0\0" . 'MM' . "\0\x2A\0\0\0\x08\0\0" . $marker;
        $segment = "\xFF\xE1" . pack('n', strlen($payload) + 2) . $payload;
        $bytes = substr($jpeg, 0, 2) . $segment . substr($jpeg, 2);

        $path = tempnam(sys_get_temp_dir(), 'exif') . '.jpg';
        file_put_contents($path, $bytes);

        return new UploadedFile($path, 'IMG_0001.jpg', 'image/jpeg', null, true);
    }

    /** A tiny file that content sniffing reads as MP4. */
    private function mp4(): UploadedFile
    {
        $ftyp = "\x00\x00\x00\x18ftypisom\x00\x00\x02\x00isomiso2";
        $mdat = "\x00\x00\x00\x08mdat";
        $path = tempnam(sys_get_temp_dir(), 'mp4') . '.mp4';
        file_put_contents($path, $ftyp . $mdat);

        return new UploadedFile($path, 'clip.mp4', 'video/mp4', null, true);
    }
}
