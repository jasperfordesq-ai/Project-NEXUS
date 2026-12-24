<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * What a member sees and does in the ideas module: drafts, votes, paging,
 * counts, attachments and tags. Every case here was broken on 22 Dec 2026.
 */
class IdeationMemberJourneyTest extends TestCase
{
    use DatabaseTransactions;

    private User $owner;
    private User $member;

    protected function setUp(): void
    {
        parent::setUp();
        $this->owner = $this->activeUser();
        $this->member = $this->activeUser();
        Sanctum::actingAs($this->member, ['*']);
    }

    // ---- Drafts --------------------------------------------------------

    public function test_a_saved_draft_stays_private_and_tells_nobody(): void
    {
        $challengeId = $this->challenge();

        $ideaId = $this->saveDraft($challengeId);

        self::assertSame('draft', DB::table('challenge_ideas')->where('id', $ideaId)->value('status'));
        self::assertSame(0, $this->ownerNotifications());
        $drafts = $this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas/drafts")->assertOk();
        self::assertSame([$ideaId], array_map('intval', array_column($drafts->json('data'), 'id')));

        Sanctum::actingAs($this->activeUser(), ['*']);
        $this->apiGet("/v2/ideation-ideas/{$ideaId}")->assertNotFound();
    }

    public function test_publishing_a_draft_makes_it_visible_and_tells_the_challenge_owner(): void
    {
        $challengeId = $this->challenge();
        $ideaId = $this->saveDraft($challengeId);

        $this->publishDraft($ideaId)->assertOk();

        self::assertSame('submitted', DB::table('challenge_ideas')->where('id', $ideaId)->value('status'));
        self::assertSame(1, $this->ownerNotifications());
        $this->apiGet("/v2/ideation-challenges/{$challengeId}")->assertJsonPath('data.ideas_count', 1);
    }

    public function test_a_draft_cannot_be_published_after_the_deadline(): void
    {
        $challengeId = $this->challenge();
        $ideaId = $this->saveDraft($challengeId);
        DB::table('ideation_challenges')->where('id', $challengeId)->update(['submission_deadline' => now()->subMinute()]);

        $this->publishDraft($ideaId)
            ->assertStatus(409)
            ->assertJsonPath('errors.0.code', 'IDEATION_SUBMISSION_DEADLINE');

        self::assertSame('draft', DB::table('challenge_ideas')->where('id', $ideaId)->value('status'));
    }

    public function test_a_draft_cannot_be_published_past_the_idea_limit(): void
    {
        $challengeId = $this->challenge(['max_ideas_per_user' => 1]);
        $ideaId = $this->saveDraft($challengeId);
        $this->idea($challengeId, (int) $this->member->id);

        $this->publishDraft($ideaId)
            ->assertStatus(409)
            ->assertJsonPath('errors.0.code', 'IDEATION_SUBMISSION_LIMIT');
    }

    // ---- Votes ---------------------------------------------------------

    public function test_a_vote_after_the_voting_deadline_is_refused(): void
    {
        $challengeId = $this->challenge(['status' => 'voting', 'voting_deadline' => now()->subDays(3)]);
        $ideaId = $this->idea($challengeId);

        $this->apiPost("/v2/ideation-ideas/{$ideaId}/vote")->assertStatus(422);

        self::assertSame(0, DB::table('challenge_idea_votes')->where('idea_id', $ideaId)->count());
        $this->apiGet("/v2/ideation-ideas/{$ideaId}")->assertJsonPath('data.can_vote', false);
    }

    public function test_a_vote_before_the_voting_deadline_counts(): void
    {
        $challengeId = $this->challenge(['status' => 'voting', 'voting_deadline' => now()->addDay()]);
        $ideaId = $this->idea($challengeId);

        $this->apiGet("/v2/ideation-ideas/{$ideaId}")->assertJsonPath('data.can_vote', true);
        $this->apiPost("/v2/ideation-ideas/{$ideaId}/vote")->assertOk()->assertJsonPath('data.voted', true);
    }

    public function test_a_member_is_told_they_cannot_vote_on_their_own_idea(): void
    {
        $ideaId = $this->idea($this->challenge(), (int) $this->member->id);

        $this->apiGet("/v2/ideation-ideas/{$ideaId}")
            ->assertJsonPath('data.can_vote', false)
            ->assertJsonPath('data.can_edit', true);
    }

    public function test_the_idea_list_marks_the_ideas_i_voted_for(): void
    {
        $challengeId = $this->challenge();
        $voted = $this->idea($challengeId);
        $other = $this->idea($challengeId);
        $this->vote($voted, (int) $this->member->id);

        $ideas = collect($this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas")->json('data'))->keyBy('id');

        self::assertTrue($ideas[$voted]['has_voted']);
        self::assertFalse($ideas[$other]['has_voted']);
        self::assertTrue($ideas[$other]['can_vote']);
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('sortModes')]
    public function test_paging_shows_every_idea_exactly_once(string $sort): void
    {
        $challengeId = $this->challenge();
        // The oldest idea has the most votes, so vote order and id order disagree.
        $expected = [];
        foreach ([3, 0, 2, 0, 2] as $votes) {
            $id = $this->idea($challengeId);
            $expected[] = $id;
            for ($i = 0; $i < $votes; $i++) {
                $this->vote($id, 900000 + $i);
            }
        }

        $seen = [];
        $cursor = null;
        for ($page = 0; $page < 5; $page++) {
            $response = $this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas?per_page=2&sort={$sort}"
                . ($cursor !== null ? '&cursor=' . urlencode($cursor) : ''))->assertOk();
            $seen = array_merge($seen, array_map('intval', array_column($response->json('data'), 'id')));
            $cursor = $response->json('meta.cursor');
            if (! $response->json('meta.has_more')) {
                break;
            }
        }

        self::assertCount(5, $seen);
        self::assertEqualsCanonicalizing($expected, $seen);
        if ($sort === 'votes') {
            self::assertSame([$expected[0], $expected[4], $expected[2], $expected[3], $expected[1]], $seen);
        }
    }

    public static function sortModes(): array
    {
        return ['most votes' => ['votes'], 'newest' => ['newest']];
    }

    // ---- Counts, favourites, attachments --------------------------------

    public function test_the_challenge_list_shows_live_idea_counts_and_my_favourites(): void
    {
        $challengeId = $this->challenge();
        $other = $this->challenge();
        $this->idea($challengeId);
        $this->idea($challengeId);
        $this->idea($challengeId, null, 'draft');
        $this->idea($challengeId, null, 'withdrawn');
        DB::table('challenge_favorites')->insert(['challenge_id' => $challengeId, 'user_id' => $this->member->id]);

        $list = collect($this->apiGet('/v2/ideation-challenges?per_page=100')->json('data'))->keyBy('id');

        self::assertSame(2, $list[$challengeId]['ideas_count']);
        self::assertTrue($list[$challengeId]['is_favorited']);
        self::assertSame(0, $list[$other]['ideas_count']);
        self::assertFalse($list[$other]['is_favorited']);
    }

    public function test_opening_a_challenge_counts_a_view_but_not_from_its_owner(): void
    {
        $challengeId = $this->challenge();
        DB::table('ideation_challenges')->where('id', $challengeId)->update(['updated_at' => '2026-01-01 00:00:00']);

        $this->apiGet("/v2/ideation-challenges/{$challengeId}")->assertOk()->assertJsonPath('data.views_count', 1);
        Sanctum::actingAs($this->owner, ['*']);
        $this->apiGet("/v2/ideation-challenges/{$challengeId}")->assertOk()->assertJsonPath('data.views_count', 1);

        self::assertSame('2026-01-01 00:00:00', DB::table('ideation_challenges')->where('id', $challengeId)->value('updated_at'));
    }

    public function test_attachments_come_back_with_the_idea_and_in_the_list(): void
    {
        $challengeId = $this->challenge();
        $ideaId = $this->idea($challengeId, (int) $this->member->id);
        $this->apiPost("/v2/ideation-ideas/{$ideaId}/media", [
            'media_type' => 'link', 'url' => 'https://example.org/plan', 'caption' => 'The plan',
        ])->assertStatus(201);

        $this->apiGet("/v2/ideation-ideas/{$ideaId}")
            ->assertJsonPath('data.media.0.url', 'https://example.org/plan')
            ->assertJsonPath('data.media.0.media_type', 'link');
        $this->apiGet("/v2/ideation-challenges/{$challengeId}/ideas")
            ->assertJsonPath('data.0.media.0.caption', 'The plan');
    }

    // ---- Tags ------------------------------------------------------------

    public function test_tags_typed_on_a_challenge_become_filters(): void
    {
        $tagged = $this->challenge(['tags' => json_encode(['zq-Café', 'zq-garden'])]);
        $this->challenge(['tags' => json_encode(['zq-garden'])]);
        $this->challenge(['tags' => json_encode(['zq-hidden']), 'status' => 'draft']);

        $popular = collect($this->apiGet('/v2/ideation-tags/popular')->assertOk()->json('data'))->pluck('count', 'tag');
        self::assertSame(2, $popular['zq-garden'] ?? null);
        self::assertSame(1, $popular['zq-Café'] ?? null);
        self::assertArrayNotHasKey('zq-hidden', $popular->all());

        $filtered = $this->apiGet('/v2/ideation-challenges?tags=' . urlencode('zq-Café'))->assertOk();
        self::assertSame([$tagged], array_map('intval', array_column($filtered->json('data'), 'id')));
    }

    // ---- Photos and the idea page ------------------------------------------

    public function test_the_idea_page_is_told_about_its_challenge(): void
    {
        $challengeId = $this->challenge(['voting_deadline' => '2030-01-05 12:00:00']);
        $ideaId = $this->idea($challengeId);

        $this->apiGet("/v2/ideation-ideas/{$ideaId}")->assertOk()
            ->assertJsonPath('data.challenge.id', $challengeId)
            ->assertJsonPath('data.challenge.title', 'Greener streets')
            ->assertJsonPath('data.challenge.status', 'open')
            ->assertJsonPath('data.challenge.voting_deadline', '2030-01-05T12:00:00+00:00');
    }

    public function test_an_author_can_add_replace_and_remove_a_photo(): void
    {
        $ideaId = $this->idea($this->challenge(), $this->member->id);

        $first = $this->uploadPhoto("/ideation-ideas/{$ideaId}/image");
        self::assertStringContainsString('/ideation/', $first);
        self::assertFileExists(base_path('httpdocs' . $first));
        $this->apiGet("/v2/ideation-ideas/{$ideaId}")->assertJsonPath('data.image_url', $first);

        $second = $this->uploadPhoto("/ideation-ideas/{$ideaId}/image");
        $this->assertPhotoGone($first);
        self::assertFileExists(base_path('httpdocs' . $second));

        $this->apiDelete("/v2/ideation-ideas/{$ideaId}/image")->assertOk();
        $this->assertPhotoGone($second);
        self::assertNull(DB::table('challenge_ideas')->where('id', $ideaId)->value('image_url'));
    }

    public function test_deleting_an_idea_deletes_its_photo(): void
    {
        $ideaId = $this->idea($this->challenge(), $this->member->id);
        $photo = $this->uploadPhoto("/ideation-ideas/{$ideaId}/image");

        $this->apiDelete("/v2/ideation-ideas/{$ideaId}")->assertNoContent();

        $this->assertPhotoGone($photo);
    }

    public function test_a_photo_is_refused_for_someone_elses_idea_and_after_the_challenge_closes(): void
    {
        $challengeId = $this->challenge();
        $theirs = $this->idea($challengeId);
        $mine = $this->idea($challengeId, $this->member->id);

        $this->sendPhoto("/ideation-ideas/{$theirs}/image")->assertForbidden();
        DB::table('ideation_challenges')->where('id', $challengeId)->update(['status' => 'voting']);
        $this->sendPhoto("/ideation-ideas/{$mine}/image")->assertStatus(422);
        $this->apiDelete("/v2/ideation-ideas/{$mine}/image")->assertStatus(422);

        self::assertSame(0, DB::table('challenge_ideas')->whereIn('id', [$theirs, $mine])->whereNotNull('image_url')->count());
    }

    public function test_only_a_real_picture_is_accepted(): void
    {
        $ideaId = $this->idea($this->challenge(), $this->member->id);

        $this->sendPhoto("/ideation-ideas/{$ideaId}/image", UploadedFile::fake()->createWithContent('photo.jpg', '<?php echo 1;'))
            ->assertStatus(422);
        $this->sendPhoto("/ideation-ideas/{$ideaId}/image", UploadedFile::fake()->image('photo.jpg')->size(9000))
            ->assertStatus(413);
    }

    public function test_an_administrator_uploads_a_challenge_photo_and_a_copy_keeps_it(): void
    {
        $challengeId = $this->challenge();
        $this->sendPhoto("/ideation-challenges/{$challengeId}/image")->assertForbidden();

        $admin = $this->activeUser();
        DB::table('users')->where('id', $admin->id)->update(['role' => 'admin']);
        Sanctum::actingAs($admin->fresh(), ['*']);
        $photo = $this->uploadPhoto("/ideation-challenges/{$challengeId}/image");
        $this->apiGet("/v2/ideation-challenges/{$challengeId}")->assertJsonPath('data.cover_image', $photo);

        $copyId = (int) $this->apiPost("/v2/ideation-challenges/{$challengeId}/duplicate")->json('data.id');
        $this->apiDelete("/v2/ideation-challenges/{$challengeId}")->assertSuccessful();
        self::assertFileExists(base_path('httpdocs' . $photo));

        $this->apiDelete("/v2/ideation-challenges/{$copyId}")->assertSuccessful();
        $this->assertPhotoGone($photo);
    }

    public function test_erasing_an_account_removes_the_photos_on_its_ideas(): void
    {
        $ideaId = $this->idea($this->challenge(), $this->member->id);
        $photo = $this->uploadPhoto("/ideation-ideas/{$ideaId}/image");

        (new \App\Services\Enterprise\GdprService($this->testTenantId))->executeAccountDeletion($this->member->id);

        $this->assertPhotoGone($photo);
        self::assertNull(DB::table('challenge_ideas')->where('id', $ideaId)->value('image_url'));
    }

    // ---- Helpers -----------------------------------------------------------

    /** @var string[] */
    private array $uploaded = [];

    protected function tearDown(): void
    {
        foreach ($this->uploaded as $url) {
            @unlink(base_path('httpdocs' . $url));
            @unlink(base_path('httpdocs' . $this->webpOf($url)));
        }
        parent::tearDown();
    }

    private function sendPhoto(string $path, ?UploadedFile $file = null): \Illuminate\Testing\TestResponse
    {
        return $this->post('/api/v2' . $path, [
            'image' => $file ?? UploadedFile::fake()->image('photo.jpg', 60, 40),
        ], $this->withTenantHeader());
    }

    private function uploadPhoto(string $path): string
    {
        $url = (string) $this->sendPhoto($path)->assertOk()->json('data.image_url');
        $this->uploaded[] = $url;
        self::assertStringStartsWith('/uploads/tenants/', $url);

        return $url;
    }

    private function webpOf(string $url): string
    {
        return (string) preg_replace('/\.[a-z]+$/', '.webp', $url);
    }

    private function assertPhotoGone(string $url): void
    {
        self::assertFileDoesNotExist(base_path('httpdocs' . $url));
        self::assertFileDoesNotExist(base_path('httpdocs' . $this->webpOf($url)));
    }

    private function activeUser(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    private function challenge(array $extra = []): int
    {
        return DB::table('ideation_challenges')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId,
            'user_id' => $this->owner->id,
            'title' => 'Greener streets',
            'description' => 'How should we make our streets greener?',
            'status' => 'open',
            'created_at' => now(),
            'updated_at' => now(),
        ], $extra));
    }

    private function idea(int $challengeId, ?int $authorId = null, string $status = 'submitted'): int
    {
        return DB::table('challenge_ideas')->insertGetId([
            'challenge_id' => $challengeId,
            'user_id' => $authorId ?? $this->owner->id,
            'title' => 'Plant a tree on every corner',
            'description' => 'One tree each.',
            'status' => $status,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function vote(int $ideaId, int $userId): void
    {
        DB::table('challenge_idea_votes')->insert(['idea_id' => $ideaId, 'user_id' => $userId, 'created_at' => now()]);
        DB::table('challenge_ideas')->where('id', $ideaId)->increment('votes_count');
    }

    private function saveDraft(int $challengeId): int
    {
        return (int) $this->apiPost("/v2/ideation-challenges/{$challengeId}/ideas", [
            'title' => 'Half an idea', 'description' => '', 'is_draft' => true,
        ])->assertStatus(201)->json('data.id');
    }

    private function publishDraft(int $ideaId): \Illuminate\Testing\TestResponse
    {
        return $this->apiPut("/v2/ideation-ideas/{$ideaId}/draft", [
            'title' => 'A whole idea', 'description' => 'Now it is finished.', 'publish' => true,
        ]);
    }

    private function ownerNotifications(): int
    {
        return DB::table('notifications')
            ->where('user_id', $this->owner->id)
            ->where('type', 'ideation_idea_submitted')
            ->count();
    }
}
