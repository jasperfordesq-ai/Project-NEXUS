<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use App\Models\User;
use App\Services\TenantSettingsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * A closing time typed on a challenge is the community's own clock.
 *
 * Until 24 December 2026 it was stored as typed and read as UTC: "20:00" in a
 * London community in July closed at 21:00, and a date typed alone closed at
 * the start of that day. Times below that end in Z are written out by hand.
 */
class IdeationDeadlineTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;
    private User $member;

    protected function setUp(): void
    {
        parent::setUp();
        $this->travelTo('2027-07-01 12:00:00');
        $this->timezone('Europe/London');
        $this->admin = $this->person('admin');
        $this->member = $this->person('member');
    }

    // ---- When it closes --------------------------------------------------

    public function test_ideas_close_at_the_time_typed(): void
    {
        $id = $this->create(['submission_deadline' => '2027-07-15T20:00']);

        $this->travelTo('2027-07-15T18:59:59Z');
        $this->sendIdea($id)->assertCreated();

        $this->travelTo('2027-07-15T19:00:00Z');
        $this->sendIdea($id)->assertStatus(409)->assertJsonPath('errors.0.code', 'IDEATION_SUBMISSION_DEADLINE');
        $this->show($id)->assertJsonPath('data.accepting_submissions', false)
            ->assertJsonPath('data.submission_unavailable_reason', 'deadline');
    }

    public function test_votes_close_at_the_time_typed(): void
    {
        $id = $this->create(['voting_deadline' => '2027-07-15T20:00']);
        $ideaId = (int) $this->sendIdea($id)->assertCreated()->json('data.id');

        $this->travelTo('2027-07-15T18:59:59Z');
        $this->vote($ideaId)->assertOk();

        $this->travelTo('2027-07-15T19:00:00Z');
        $this->vote($ideaId)->assertUnprocessable()->assertJsonPath('errors.0.code', 'CONFLICT');
    }

    public function test_a_date_alone_closes_at_the_end_of_that_day(): void
    {
        $id = $this->create(['submission_deadline' => '2027-07-15']);

        $this->travelTo('2027-07-15T22:59:58Z');
        $this->sendIdea($id)->assertCreated();

        $this->travelTo('2027-07-15T23:00:00Z');
        $this->sendIdea($id)->assertStatus(409);
    }

    /** @return iterable<string, array{string, string, string}> time zone, as typed, the moment it means */
    public static function typedTimes(): iterable
    {
        yield 'London in winter' => ['Europe/London', '2027-12-15T20:00', '2027-12-15T20:00:00Z'];
        yield 'New York, already the next day in UTC' => ['America/New_York', '2027-07-15T20:00', '2027-07-16T00:00:00Z'];
        yield 'Auckland, still the day before in UTC' => ['Pacific/Auckland', '2027-07-15T08:00', '2027-07-14T20:00:00Z'];
        yield 'a half-hour zone' => ['Asia/Kolkata', '2027-07-15T20:00', '2027-07-15T14:30:00Z'];
        yield 'a date alone in New York' => ['America/New_York', '2027-07-15', '2027-07-16T03:59:59Z'];
        yield 'a space instead of the T' => ['Europe/London', '2027-07-15 20:00', '2027-07-15T19:00:00Z'];
        yield 'the exact moment a phone sends' => ['Europe/London', '2027-07-15T19:00:00.000Z', '2027-07-15T19:00:00Z'];
        yield 'a time with its own offset' => ['Europe/London', '2027-07-15T20:00:00-04:00', '2027-07-16T00:00:00Z'];
    }

    #[DataProvider('typedTimes')]
    public function test_a_typed_time_is_the_communitys_own_clock(string $timezone, string $typed, string $moment): void
    {
        $this->timezone($timezone);

        $id = $this->create(['submission_deadline' => $typed, 'voting_deadline' => $typed]);

        $this->assertMoment($moment, $this->show($id)->json('data.submission_deadline'));
        $this->assertMoment($moment, $this->show($id)->json('data.voting_deadline'));
        self::assertSame($moment, $this->stored($id, 'submission_deadline'));
        self::assertSame($moment, $this->stored($id, 'voting_deadline'));
    }

    // ---- What is sent back ------------------------------------------------

    public function test_every_screen_is_sent_the_communitys_clock_with_its_offset(): void
    {
        $sent = '2027-07-15T20:00:00+01:00';
        $created = $this->store(['submission_deadline' => '2027-07-15T20:00', 'voting_deadline' => '2027-07-15T20:00'])->assertCreated();
        $id = (int) $created->json('data.id');
        $ideaId = (int) $this->sendIdea($id)->assertCreated()->json('data.id');

        foreach (['submission_deadline', 'voting_deadline'] as $field) {
            $created->assertJsonPath("data.{$field}", $sent);
            $this->show($id)->assertJsonPath("data.{$field}", $sent);
            $this->as($this->member)->apiGet("/v2/ideation-ideas/{$ideaId}")->assertOk()->assertJsonPath("data.challenge.{$field}", $sent);
            self::assertSame($sent, $this->listed('/v2/ideation-challenges', $id)[$field]);
            self::assertSame($sent, $this->listed('/v2/admin/ideation', $id)[$field]);
        }
    }

    public function test_the_feed_card_shows_the_deadline_the_challenge_has_now(): void
    {
        $id = $this->create(['submission_deadline' => '2027-07-15T20:00']);
        self::assertSame('2027-07-15T20:00:00+01:00', $this->feedCard($id)['submission_deadline']);

        $this->save($id, ['submission_deadline' => '2027-07-20T09:30'])->assertOk();
        self::assertSame('2027-07-20T09:30:00+01:00', $this->feedCard($id)['submission_deadline']);

        $this->save($id, ['submission_deadline' => null])->assertOk();
        self::assertNull($this->feedCard($id)['submission_deadline']);
    }

    // ---- Editing ----------------------------------------------------------

    /** @return iterable<string, array{string}> a stored moment, in UTC */
    public static function storedMoments(): iterable
    {
        yield 'the end of a day, whose seconds no form shows' => ['2027-07-15T22:59:59Z'];
        yield 'a time stored before this was fixed' => ['2027-07-15T20:00:00Z'];
        yield 'the first 01:30 on the night the clocks go back' => ['2027-10-31T00:30:00Z'];
        yield 'the second 01:30 that night' => ['2027-10-31T01:30:00Z'];
    }

    #[DataProvider('storedMoments')]
    public function test_saving_the_edit_form_without_a_change_does_not_move_the_time(string $moment): void
    {
        $id = $this->create();
        $this->storeDirectly($id, $moment);

        // The web forms show the first 16 characters: day, hour and minute.
        $shown = substr((string) $this->show($id)->json('data.submission_deadline'), 0, 16);
        $this->save($id, ['title' => 'A new title', 'submission_deadline' => $shown])->assertOk();
        self::assertSame($moment, $this->stored($id, 'submission_deadline'));

        // Phones already installed send the exact moment, with the seconds cut off.
        $this->save($id, ['submission_deadline' => substr($moment, 0, 16) . ':00.000Z'])->assertOk();
        self::assertSame($moment, $this->stored($id, 'submission_deadline'));
    }

    public function test_a_deadline_can_be_moved_and_removed(): void
    {
        $id = $this->create(['submission_deadline' => '2027-07-15T20:00', 'voting_deadline' => '2027-07-16T20:00']);

        $this->save($id, ['submission_deadline' => '2027-07-15T20:01'])->assertOk()
            ->assertJsonPath('data.submission_deadline', '2027-07-15T20:01:00+01:00')
            ->assertJsonPath('data.voting_deadline', '2027-07-16T20:00:00+01:00');
        $this->save($id, ['submission_deadline' => '', 'voting_deadline' => null])->assertOk()
            ->assertJsonPath('data.submission_deadline', null)
            ->assertJsonPath('data.voting_deadline', null);
        self::assertNull($this->stored($id, 'submission_deadline'));
    }

    public function test_an_exact_moment_can_move_a_deadline_between_the_two_halves_of_the_repeated_hour(): void
    {
        $id = $this->create();
        $this->storeDirectly($id, '2027-10-31T01:30:00Z');

        $this->save($id, ['submission_deadline' => '2027-10-31T00:30:00Z'])->assertOk();

        self::assertSame('2027-10-31T00:30:00Z', $this->stored($id, 'submission_deadline'));
    }

    // ---- What cannot be read ---------------------------------------------

    /** @return iterable<string, array{mixed, string}> as sent, time zone */
    public static function unreadable(): iterable
    {
        yield 'a day first' => ['15/07/2027', 'Europe/London'];
        yield 'a day that does not exist' => ['2027-02-30', 'Europe/London'];
        yield 'an hour that does not exist' => ['2027-07-15T25:00', 'Europe/London'];
        yield 'words' => ['next Tuesday', 'Europe/London'];
        yield 'a list' => [['2027-07-15'], 'Europe/London'];
        yield 'later than the database can hold, once in UTC' => ['9999-12-31', 'America/New_York'];
    }

    #[DataProvider('unreadable')]
    public function test_a_deadline_that_cannot_be_read_is_refused_and_named(mixed $value, string $timezone): void
    {
        $this->timezone($timezone);
        $id = $this->create(['submission_deadline' => '2027-07-15T20:00', 'voting_deadline' => '2027-07-16T20:00']);
        $before = $this->row($id);
        $challenges = DB::table('ideation_challenges')->count();

        foreach (['submission_deadline', 'voting_deadline'] as $field) {
            foreach ([$this->store([$field => $value]), $this->save($id, ['title' => 'Not saved', $field => $value])] as $answer) {
                $answer->assertUnprocessable()->assertJsonCount(1, 'errors')->assertJsonPath('errors.0.field', $field);
                self::assertSame(__('api.poll_end_date_invalid'), $answer->json('errors.0.message'));
            }
        }

        self::assertSame($challenges, DB::table('ideation_challenges')->count());
        self::assertEquals($before, $this->row($id));
    }

    // ---- Helpers ----------------------------------------------------------

    private function timezone(string $timezone): void
    {
        app(TenantSettingsService::class)->set($this->testTenantId, 'general.timezone', $timezone);
    }

    private function person(string $role): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'role' => $role, 'status' => 'active', 'is_approved' => true, 'email_verified_at' => now(),
        ]);
    }

    private function as(User $user): self
    {
        Sanctum::actingAs($user, ['*']);

        return $this;
    }

    /** @param array<string, mixed> $extra */
    private function store(array $extra = []): TestResponse
    {
        return $this->as($this->admin)->apiPost('/v2/ideation-challenges', $extra + [
            'title' => 'Greener streets', 'description' => 'How should we make our streets greener?', 'status' => 'open',
        ]);
    }

    /** @param array<string, mixed> $extra */
    private function create(array $extra = []): int
    {
        return (int) $this->store($extra)->assertCreated()->json('data.id');
    }

    /** @param array<string, mixed> $changes */
    private function save(int $id, array $changes): TestResponse
    {
        return $this->as($this->admin)->apiPut("/v2/ideation-challenges/{$id}", $changes);
    }

    private function show(int $id): TestResponse
    {
        return $this->as($this->member)->apiGet("/v2/ideation-challenges/{$id}")->assertOk();
    }

    private function sendIdea(int $id): TestResponse
    {
        return $this->as($this->member)->apiPost("/v2/ideation-challenges/{$id}/ideas", [
            'title' => 'Plant a tree on every corner', 'description' => 'One tree each.',
        ]);
    }

    private function vote(int $ideaId): TestResponse
    {
        return $this->as($this->admin)->apiPost("/v2/ideation-ideas/{$ideaId}/vote");
    }

    /** @return array<string, mixed> */
    private function listed(string $path, int $id): array
    {
        $items = $this->as($this->admin)->apiGet($path)->assertOk()->json('data');

        return collect($items)->firstWhere('id', $id);
    }

    /** @return array<string, mixed> */
    private function feedCard(int $id): array
    {
        return $this->as($this->member)->apiGet("/v2/feed/items/challenge/{$id}")->assertOk()->json('data');
    }

    private function row(int $id): object
    {
        return DB::table('ideation_challenges')->where('id', $id)->first();
    }

    private function storeDirectly(int $id, string $moment): void
    {
        DB::table('ideation_challenges')->where('id', $id)
            ->update(['submission_deadline' => str_replace(['T', 'Z'], [' ', ''], $moment)]);
    }

    private function stored(int $id, string $field): ?string
    {
        $value = $this->row($id)->{$field};

        return $value === null ? null : str_replace(' ', 'T', $value) . 'Z';
    }

    private function assertMoment(string $expected, ?string $sent): void
    {
        self::assertNotNull($sent);
        self::assertMatchesRegularExpression('/(Z|[+-]\d{2}:\d{2})$/', $sent, 'Without its offset every reader takes it for their own clock.');
        self::assertSame(strtotime($expected), strtotime($sent));
    }
}
