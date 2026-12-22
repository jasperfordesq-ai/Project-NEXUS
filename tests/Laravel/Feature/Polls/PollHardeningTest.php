<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Models\User;
use App\Services\BlockUserService;
use App\Services\ContentModerationService;
use App\Services\ExploreService;
use App\Services\PollNotificationService;
use App\Services\PollService;
use App\Support\FeedItemTables;
use Illuminate\Support\Facades\DB;

/** Faults found when the rebuilt polls were reviewed. */
final class PollHardeningTest extends PollTestCase
{
    private function feedRow(int $pollId): \Illuminate\Database\Query\Builder
    {
        return DB::table('feed_activity')->where('tenant_id', $this->testTenantId)
            ->where('source_type', 'poll')->where('source_id', $pollId);
    }

    private function admin(): User
    {
        return $this->member(['role' => 'admin']);
    }

    /** Account erasure deletes the member's feed rows, and with them the only record that staff hid the poll. */
    public function test_a_hidden_poll_stays_hidden_when_its_feed_row_is_deleted(): void
    {
        $pollId = $this->poll($this->member());
        $this->signIn($this->admin());
        $this->apiPost("/v2/admin/feed/posts/{$pollId}/hide", ['type' => 'poll'])->assertOk();
        $this->feedRow($pollId)->delete();

        $viewer = $this->signIn();
        $this->apiGet("/v2/polls/{$pollId}")->assertNotFound();
        $this->assertNotContains($pollId, $this->listed());
        $this->assertFalse(FeedItemTables::canView('poll', $pollId, (int) $viewer->id));
        $this->assertNotContains($pollId, array_column(app(ExploreService::class)->getExploreData((int) $viewer->id)['active_polls'], 'id'));
        $this->apiPost("/v2/polls/{$pollId}/vote", ['option_id' => $this->optionIds($pollId)[0]])->assertNotFound();
    }

    public function test_a_held_poll_a_moderator_released_is_not_held_again_by_a_later_end_date(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner, [
            'description' => 'casino bonus free money click here http://a.com http://b.com http://c.com http://d.com http://e.com http://f.com',
            'expires_at' => now()->addDays(3)->toIso8601String(),
        ]);
        $item = DB::table('content_moderation_queue')->where('content_type', 'poll')->where('content_id', $pollId)->first();
        $this->assertNotNull($item, 'the sample text must match the spam patterns');
        ContentModerationService::review((int) $item->id, $this->testTenantId, (int) $this->admin()->id, 'approved');
        $voter = $this->signIn();
        $this->apiPost("/v2/polls/{$pollId}/vote", ['option_id' => $this->optionIds($pollId)[0]])->assertOk();

        $this->signIn($owner);
        $this->apiPut("/v2/polls/{$pollId}", ['expires_at' => now()->addDays(6)->toIso8601String()])->assertOk();

        $this->signIn($voter);
        $this->apiGet("/v2/polls/{$pollId}")->assertOk();
        $this->assertSame('approved', DB::table('content_moderation_queue')->where('id', $item->id)->value('status'));
    }

    /** The column may be empty on very old rows; the poll is shown as closed, so the filter must agree. */
    public function test_a_poll_with_no_active_mark_is_listed_as_closed(): void
    {
        $pollId = $this->poll($this->signIn());
        DB::table('polls')->where('id', $pollId)->update(['is_active' => null]);

        $ids = fn (string $status): array => array_column($this->apiGet("/v2/polls?status={$status}")->assertOk()->json('data'), 'id');
        $this->assertContains($pollId, $ids('closed'));
        $this->assertNotContains($pollId, $ids('open'));
    }

    /** The previous version stored the category as typed and accepted blank or repeated options. */
    public function test_an_older_poll_with_votes_can_still_be_extended(): void
    {
        $owner = $this->signIn();
        $pollId = $this->poll($owner, ['expires_at' => now()->addDays(3)->toIso8601String()]);
        DB::table('polls')->where('id', $pollId)->update(['category' => 'Social ']);
        DB::table('poll_options')->where('poll_id', $pollId)->update(['label' => 'Same']);
        PollService::vote($pollId, $this->optionIds($pollId)[0], (int) $this->member()->id);
        $later = now()->addDays(6)->startOfSecond()->toIso8601String();

        $this->apiPut("/v2/polls/{$pollId}", ['expires_at' => $later])->assertOk()->assertJsonPath('data.expires_at', $later);

        $latest = now()->addDays(8)->startOfSecond()->toIso8601String();
        $this->apiPut("/v2/polls/{$pollId}", [
            'question' => 'Tea or coffee?', 'category' => 'Social', 'options' => ['Same', 'Same', 'Same'], 'expires_at' => $latest,
        ])->assertOk()->assertJsonPath('data.expires_at', $latest);
    }

    public function test_a_new_question_replaces_the_old_one_everywhere_in_the_feed_row(): void
    {
        $owner = $this->signIn();
        $pollId = $this->poll($owner);
        $this->feedRow($pollId)->update(['content' => 'Tea or coffee?']);

        $this->apiPut("/v2/polls/{$pollId}", ['question' => 'Soup or salad?'])->assertOk();

        $row = $this->feedRow($pollId)->first();
        $this->assertSame('Soup or salad?', $row->title);
        $this->assertStringNotContainsString('Tea', (string) $row->content);
    }

    public function test_people_still_waiting_for_approval_are_not_counted_or_reminded(): void
    {
        $owner = $this->member();
        $inside = $this->member();
        $waiting = $this->member(['is_approved' => false]);
        $groupId = $this->privateGroup($owner, [$inside, $waiting]);
        $pollId = $this->poll($owner, ['group_id' => $groupId]);
        DB::table('polls')->where('id', $pollId)->update(['created_at' => now()->subDays(3), 'end_date' => now()->addHours(10)]);

        $this->assertSame(2, PollService::getById($pollId, (int) $owner->id)['eligible_voters']);
        $before = PollService::getById($this->poll($owner), (int) $owner->id)['eligible_voters'];
        $this->member(['is_approved' => false]);
        $this->assertSame($before, PollService::getById($this->poll($owner), (int) $owner->id)['eligible_voters']);

        $this->artisan('polls:process-lifecycle', ['--tenant' => $this->testTenantId])->assertSuccessful();

        $told = DB::table('notifications')->where('type', 'poll_closing')->where('link', "/polls/{$pollId}")->pluck('user_id')->all();
        $this->assertSame([(int) $inside->id], array_map('intval', $told));
    }

    /** While a deploy runs, the previous version still writes polls whose group is on the feed row only. */
    public function test_the_scheduled_command_gives_such_a_poll_its_own_group(): void
    {
        $owner = $this->member();
        $groupId = $this->privateGroup($owner);
        $pollId = $this->poll($owner, ['group_id' => $groupId]);
        DB::table('polls')->where('id', $pollId)->update(['group_id' => null]);

        $this->artisan('polls:process-lifecycle')->assertSuccessful();
        $this->feedRow($pollId)->delete();

        $this->assertSame($groupId, (int) DB::table('polls')->where('id', $pollId)->value('group_id'));
        $this->signIn();
        $this->apiGet("/v2/polls/{$pollId}")->assertNotFound();
    }

    public function test_explore_leaves_out_polls_by_blocked_members(): void
    {
        DB::table('polls')->where('tenant_id', $this->testTenantId)->delete();
        $viewer = $this->member();
        $author = $this->member();
        $pollId = $this->poll($author);
        $explore = static fn (User $user): array => array_column(app(ExploreService::class)->getExploreData((int) $user->id)['active_polls'], 'id');
        $this->assertSame([$pollId], $explore($viewer));

        BlockUserService::block((int) $viewer->id, (int) $author->id);

        $this->assertSame([], $explore($viewer));
        $this->assertSame([$pollId], $explore($this->member()));
    }

    /**
     * A vote sent in the last second holds the poll row until it is stored.
     * Claiming the row first makes the announcement wait for it.
     */
    public function test_the_result_is_counted_after_the_poll_row_is_claimed(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner);
        PollService::vote($pollId, $this->optionIds($pollId)[0], (int) $this->member()->id);
        $this->end($pollId);

        DB::enableQueryLog();
        $this->assertSame(2, PollNotificationService::sendClosed($pollId));
        $queries = array_column(DB::getQueryLog(), 'query');
        DB::disableQueryLog();

        $first = static fn (string $needle): int => (int) array_key_first(array_filter($queries, static fn (string $sql): bool => str_contains($sql, $needle)));
        $this->assertLessThan($first('from `poll_votes`'), $first('set `results_notified_at`'));
    }

    /** The clocks change on both days: the poll still ends as the local day does. */
    public function test_a_bare_end_date_means_the_end_of_that_day_when_the_clocks_change(): void
    {
        $this->travelTo('2027-01-10 12:00:00');
        $this->timezone('Europe/Dublin');
        $this->signIn();

        foreach ([
            '2027-03-27' => '2027-03-27 23:59:59',
            '2027-03-28' => '2027-03-28 22:59:59',
            '2027-10-30' => '2027-10-30 22:59:59',
            '2027-10-31' => '2027-10-31 23:59:59',
        ] as $sent => $stored) {
            $response = $this->apiPost('/v2/polls', ['question' => 'When?', 'options' => ['A', 'B'], 'expires_at' => $sent])->assertCreated();
            $this->assertSame($stored, (string) DB::table('polls')->where('id', $response->json('data.id'))->value('end_date'));
            $this->assertStringStartsWith("{$sent}T23:59:59", $response->json('data.expires_at'));
        }
    }
}
