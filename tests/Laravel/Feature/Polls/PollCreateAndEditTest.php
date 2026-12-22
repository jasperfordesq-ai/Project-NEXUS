<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Models\User;
use App\Services\PollService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use PHPUnit\Framework\Attributes\DataProvider;

final class PollCreateAndEditTest extends PollTestCase
{
    /** @return array<string, array{0: array<string, mixed>, 1: string, 2: string}> */
    public static function refusedInput(): array
    {
        $long = str_repeat('é', 256);

        return [
            'no question' => [['question' => '  '], 'question', 'social_question_required'],
            'question is a list' => [['question' => ['x']], 'question', 'social_question_required'],
            'question too long' => [['question' => $long], 'question', 'poll_question_too_long'],
            'description too long' => [['description' => str_repeat('a', 5001)], 'description', 'poll_description_too_long'],
            'category too long' => [['category' => str_repeat('a', 101)], 'category', 'poll_category_too_long'],
            'one option' => [['options' => ['A']], 'options', 'social_min_2_options'],
            'options is text' => [['options' => 'A,B'], 'options', 'social_min_2_options'],
            'too many options' => [['options' => array_map('strval', range(1, 21))], 'options', 'too_many_poll_options'],
            'blank option' => [['options' => ['A', ' ']], 'options', 'poll_option_blank'],
            'option is a list' => [['options' => ['A', ['B']]], 'options', 'poll_option_blank'],
            'option too long' => [['options' => ['A', $long]], 'options', 'poll_option_too_long'],
            'same option twice' => [['options' => ['Été', ' été ']], 'options', 'poll_options_duplicate'],
            'unknown type' => [['poll_type' => 'mystery'], 'poll_type', 'poll_type_invalid'],
            'unreadable date' => [['expires_at' => 'banana'], 'expires_at', 'poll_end_date_invalid'],
            'impossible date' => [['expires_at' => '2030-02-31'], 'expires_at', 'poll_end_date_invalid'],
            'past date' => [['expires_at' => '2020-01-01'], 'expires_at', 'poll_end_date_future'],
            'more than a year' => [['expires_at' => '2099-01-01'], 'expires_at', 'poll_end_date_too_far'],
            'unknown event' => [['event_id' => 999999999], 'event_id', 'poll_event_not_allowed'],
        ];
    }

    /** @param array<string, mixed> $input */
    #[DataProvider('refusedInput')]
    public function test_both_create_routes_refuse_the_same_input_and_say_why(array $input, string $field, string $message): void
    {
        $user = $this->signIn();
        $text = __("api.{$message}", ['max' => ['category' => 100, 'description' => 5000][$field] ?? 255]);

        foreach (['/v2/polls', '/v2/feed/polls'] as $route) {
            $this->apiPost($route, $input + ['question' => 'Fine?', 'options' => ['A', 'B']])
                ->assertStatus(422)
                ->assertJsonPath('errors.0.field', $field)
                ->assertJsonPath('errors.0.message', $text);
        }
        $this->assertSame(0, DB::table('polls')->where('user_id', $user->id)->count());
    }

    public function test_both_create_routes_store_the_same_poll(): void
    {
        $this->signIn();
        $body = [
            'question' => str_repeat('é', 255), 'description' => 'More', 'category' => 'Social',
            'options' => ['One', 'Two'], 'poll_type' => 'ranked', 'is_anonymous' => true,
        ];

        $rows = [];
        foreach (['/v2/polls', '/v2/feed/polls'] as $route) {
            $id = $this->apiPost($route, $body)->assertCreated()->json('data.id');
            $rows[] = [
                collect((array) DB::table('polls')->find($id))->except(['id', 'created_at'])->all(),
                collect((array) DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $id)->first())
                    ->except(['id', 'source_id', 'created_at'])->all(),
            ];
        }

        $this->assertSame($rows[0], $rows[1]);
        $this->assertSame('ranked', $rows[0][0]['poll_type']);
        $this->assertSame(1, (int) $rows[0][0]['is_anonymous']);
    }

    /** A bare date is the whole of that day where the community is. */
    public function test_the_end_date_is_read_in_the_communitys_timezone(): void
    {
        $this->travelTo('2026-07-01 12:00:00');
        $this->timezone('America/New_York');
        $owner = $this->member();

        foreach ([
            '2026-07-01' => '2026-07-02 03:59:59',
            '2026-07-10' => '2026-07-11 03:59:59',
            '2026-07-10T18:30' => '2026-07-10 22:30:00',
            '2026-07-10T18:30:00+01:00' => '2026-07-10 17:30:00',
            '2026-07-10T18:30:00Z' => '2026-07-10 18:30:00',
            '2026-07-10T18:30:00+01:00[Europe/Dublin]' => '2026-07-10 17:30:00',
            '2027-07-01' => '2027-07-02 03:59:59',
        ] as $sent => $stored) {
            $id = $this->poll($owner, ['expires_at' => $sent]);
            $this->assertSame($stored, DB::table('polls')->where('id', $id)->value('end_date'), (string) $sent);
        }

        $this->signIn();
        $this->apiGet("/v2/polls/{$id}")->assertJsonPath('data.expires_at', '2027-07-01T23:59:59-04:00');
    }

    /** Only somebody who runs the event may put a poll on it. */
    public function test_a_poll_on_an_event_needs_an_organiser(): void
    {
        $organiser = $this->member();
        $eventId = (int) DB::table('events')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $organiser->id, 'title' => 'Fair', 'description' => 'x',
            'start_time' => now()->addWeek(), 'created_at' => now(),
        ]);
        $body = ['question' => 'Stall?', 'options' => ['A', 'B'], 'event_id' => $eventId];

        $this->signIn();
        $this->apiPost('/v2/polls', $body)->assertStatus(422)->assertJsonPath('errors.0.field', 'event_id');

        $this->signIn($organiser);
        $this->apiPost('/v2/polls', $body)->assertCreated()->assertJsonPath('data.event_id', $eventId);
    }

    public function test_before_any_vote_everything_can_be_edited(): void
    {
        $owner = $this->signIn();
        $pollId = $this->poll($owner, ['expires_at' => now()->addDays(5)->toIso8601String()]);

        $this->apiPut("/v2/polls/{$pollId}", [
            'question' => 'Better question?', 'description' => 'Why', 'category' => 'Food',
            'options' => ['Soup', 'Salad'], 'expires_at' => null,
        ])->assertOk()
            ->assertJsonPath('data.question', 'Better question?')
            ->assertJsonPath('data.category', 'Food')
            ->assertJsonPath('data.options.1.text', 'Salad')
            ->assertJsonPath('data.expires_at', null);
        $this->assertCount(2, $this->optionIds($pollId));
        $this->assertSame('Better question?', DB::table('feed_activity')
            ->where('source_type', 'poll')->where('source_id', $pollId)->value('title'));

        foreach ([['question' => ''], ['options' => ['A', 'a']], ['end_date' => 'banana'], ['end_date' => '2020-01-01']] as $bad) {
            $this->apiPut("/v2/polls/{$pollId}", $bad)->assertStatus(422);
        }

        $this->signIn();
        $this->apiPut("/v2/polls/{$pollId}", ['question' => 'Mine now'])->assertNotFound();
    }

    public function test_after_a_vote_only_a_later_end_date_is_accepted(): void
    {
        $owner = $this->signIn();
        $end = now()->addDays(5)->startOfSecond();
        $pollId = $this->poll($owner, ['expires_at' => $end->toIso8601String()]);
        PollService::vote($pollId, $this->optionIds($pollId)[0], (int) $this->member()->id);

        foreach ([
            ['question' => 'Changed?'], ['description' => 'New'], ['options' => ['X', 'Y']],
            ['expires_at' => $end->copy()->subDay()->toIso8601String()], ['expires_at' => null],
        ] as $change) {
            $this->apiPut("/v2/polls/{$pollId}", $change)
                ->assertStatus(409)
                ->assertJsonPath('errors.0.code', 'POLL_HAS_VOTES')
                ->assertJsonPath('errors.0.field', array_key_first($change));
        }

        // A form that sends everything back unchanged with a later date is fine.
        $later = $end->copy()->addDay();
        $this->apiPut("/v2/polls/{$pollId}", [
            'question' => 'Tea or coffee?', 'options' => ['Tea', 'Coffee', 'Water'], 'expires_at' => $later->toIso8601String(),
        ])->assertOk()->assertJsonPath('data.expires_at', $later->toIso8601String())->assertJsonPath('data.total_votes', 1);
    }

    public function test_closing_a_poll_ends_it_once_and_for_all(): void
    {
        $owner = $this->member();
        $pollId = $this->poll($owner, ['expires_at' => now()->addDays(5)->toIso8601String()]);
        $optionId = $this->optionIds($pollId)[0];

        $this->signIn();
        $this->apiPost("/v2/polls/{$pollId}/close")->assertNotFound();

        $this->signIn($owner);
        $first = $this->apiPost("/v2/polls/{$pollId}/close")->assertOk()
            ->assertJsonPath('data.status', 'closed')
            ->assertJsonPath('data.closed_early', true)
            ->assertJsonPath('data.can_edit', false)
            ->assertJsonPath('data.can_close', false);
        $this->assertSame((int) $owner->id, (int) DB::table('polls')->where('id', $pollId)->value('closed_by'));

        $this->travel(1)->hours();
        $this->apiPost("/v2/polls/{$pollId}/close")->assertOk()
            ->assertJsonPath('data.closed_at', $first->json('data.closed_at'));
        $this->apiPut("/v2/polls/{$pollId}", ['question' => 'Reopen?'])
            ->assertStatus(409)->assertJsonPath('errors.0.code', 'POLL_CLOSED');
        $this->apiPost("/v2/polls/{$pollId}/vote", ['option_id' => $optionId])
            ->assertStatus(409)->assertJsonPath('errors.0.code', 'POLL_CLOSED');
    }

    public function test_an_admin_can_close_and_delete_somebody_elses_poll(): void
    {
        $pollId = $this->poll($this->member());

        $this->signIn();
        $this->apiPost("/v2/admin/polls/{$pollId}/close")->assertForbidden();

        $this->signIn(User::factory()->forTenant($this->testTenantId)->admin()->create());
        $this->apiPost("/v2/admin/polls/{$pollId}/close")->assertOk()->assertJsonPath('data.status', 'closed');
        $this->apiPost('/v2/admin/polls/999999999/close')->assertNotFound();
        $this->apiDelete("/v2/admin/polls/{$pollId}")->assertOk();
        $this->assertDatabaseMissing('polls', ['id' => $pollId]);
    }

    /** @return array<string, array{0: string}> */
    public static function deleteRoutes(): array
    {
        return ['polls' => ['polls'], 'feed' => ['feed']];
    }

    #[DataProvider('deleteRoutes')]
    public function test_deleting_leaves_nothing_behind(string $route): void
    {
        RateLimiter::clear('social_delete');
        $owner = $this->member();
        $other = $this->member();
        $pollId = $this->poll($owner);
        $kept = $this->poll($owner);
        foreach ([$pollId, $kept] as $id) {
            PollService::vote($id, $this->optionIds($id)[0], (int) $other->id);
            $this->rank($id, [0, 1]);
            DB::table('feed_hidden')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $other->id, 'target_type' => 'poll', 'target_id' => $id]);
            $comment = $this->comment($other, 'poll', $id);
            $this->comment($owner, 'comment', $comment, $comment);
            foreach (['poll' => $id, 'comment' => $comment] as $type => $target) {
                DB::table('reactions')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $other->id, 'target_type' => $type, 'target_id' => $target, 'emoji' => 'like']);
            }
        }
        $count = fn (int $id): array => [
            DB::table('polls')->where('id', $id)->count(),
            DB::table('poll_options')->where('poll_id', $id)->count(),
            DB::table('poll_votes')->where('poll_id', $id)->count(),
            DB::table('poll_rankings')->where('poll_id', $id)->count(),
            DB::table('feed_activity')->where('source_type', 'poll')->where('source_id', $id)->count(),
            DB::table('feed_hidden')->where('target_type', 'poll')->where('target_id', $id)->count(),
            DB::table('reactions')->where('target_type', 'poll')->where('target_id', $id)->count(),
            DB::table('comments')->where('target_type', 'poll')->where('target_id', $id)->count(),
        ];
        $comments = DB::table('comments')->where('tenant_id', $this->testTenantId)->count();

        $this->signIn($owner);
        $route === 'polls'
            ? $this->apiDelete("/v2/polls/{$pollId}")->assertNoContent()
            : $this->apiPost('/social/delete', ['target_type' => 'poll', 'target_id' => $pollId])->assertOk();

        $this->assertSame([0, 0, 0, 0, 0, 0, 0, 0], $count($pollId));
        $this->assertSame([1, 3, 1, 2, 1, 1, 1, 1], $count($kept));
        $this->assertSame($comments - 2, DB::table('comments')->where('tenant_id', $this->testTenantId)->count());
    }

    private function comment(User $by, string $type, int $target, ?int $parent = null): int
    {
        return (int) DB::table('comments')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $by->id, 'target_type' => $type, 'target_id' => $target,
            'parent_id' => $parent, 'content' => 'Hello', 'created_at' => now(),
        ]);
    }
}
