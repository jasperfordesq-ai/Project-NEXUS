<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Services;

use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\GroupExchangeService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * The organiser had to keep looking to see whether everybody had confirmed, and people
 * who had been asked to confirm were not told when the exchange was called off.
 */
final class GroupExchangeNewsTest extends TestCase
{
    use DatabaseTransactions;

    private User $organizer;
    private User $giver;
    private User $receiver;
    /** @var list<array{0: string, 1: string}> address and subject */
    private array $emails = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->mock(EmailDispatchService::class, fn ($mock) => $mock->shouldReceive('send')->andReturnUsing(function (...$args): bool {
            $this->emails[] = [(string) $args[0], (string) $args[1]];

            return true;
        }));
        $this->mock(\App\Services\WebPushService::class, fn ($mock) => $mock->shouldReceive('sendToUser')->andReturn(true));
        \Illuminate\Support\Facades\Http::fake();
        Queue::fake();
        $this->organizer = $this->member(['preferred_language' => 'de']);
        $this->giver = $this->member(['preferred_language' => 'ga']);
        $this->receiver = $this->member();
    }

    // ---- everyone has confirmed -------------------------------------------

    public function test_the_organiser_is_told_once_when_the_last_person_confirms_in_their_language(): void
    {
        $id = $this->started();
        $this->confirm($this->giver, $id);
        $this->assertSame([], $this->news($this->organizer, $id));

        $this->confirm($this->receiver, $id);
        // The answer was lost and the phone sends it again.
        $this->confirm($this->receiver, $id);

        $this->assertSame(['Alle haben deinen Gruppenaustausch "Garden day" bestätigt. Öffne ihn, um ihn abzuschließen.'], $this->news($this->organizer, $id));
        $this->assertSame(['Alle haben bestätigt: Garden day'], $this->emailsTo($this->organizer));
        foreach ([$this->giver, $this->receiver] as $person) {
            $this->assertCount(1, $this->news($person, $id), 'only the request to confirm');
        }
    }

    public function test_an_organiser_who_confirms_last_is_not_told_what_they_just_did(): void
    {
        $id = $this->started([['user_id' => $this->organizer->id, 'role' => 'provider']]);
        $this->confirm($this->giver, $id);
        $this->confirm($this->receiver, $id);
        $this->confirm($this->organizer, $id);

        $this->assertSame([], $this->news($this->organizer, $id));
    }

    public function test_the_organiser_is_told_again_after_a_change_and_new_confirmations(): void
    {
        $id = $this->started();
        $this->confirm($this->giver, $id);
        $this->confirm($this->receiver, $id);
        $this->as($this->organizer)->apiPut("/v2/group-exchanges/{$id}", ['total_hours' => 3])->assertOk();
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        $this->confirm($this->giver, $id);
        $this->confirm($this->receiver, $id);

        $this->assertCount(2, $this->news($this->organizer, $id));
    }

    // ---- called off --------------------------------------------------------

    public function test_people_who_were_asked_to_confirm_hear_that_it_is_cancelled_once_and_in_their_language(): void
    {
        $id = $this->started();
        $this->cancel($id);
        $this->cancel($id);

        $this->assertSame('Cealaíodh an malartú grúpa "Garden day". Ní bhogfar aon chreidmheasanna ama.', $this->news($this->giver, $id)[1]);
        $this->assertCount(2, $this->news($this->giver, $id));
        $this->assertCount(2, $this->news($this->receiver, $id));
        $this->assertSame('Malartú grúpa cealaithe: Garden day', $this->emailsTo($this->giver)[1]);
        $this->assertSame([], $this->news($this->organizer, $id));
    }

    public function test_nobody_hears_that_a_draft_they_never_heard_of_is_cancelled(): void
    {
        $id = $this->create();
        $this->cancel($id);

        $this->assertSame([], $this->news($this->giver, $id));
        $this->assertSame([], $this->emails);
    }

    public function test_a_draft_that_had_been_started_still_tells_those_who_were_asked_and_only_them(): void
    {
        $id = $this->started();
        $new = $this->member();
        $this->as($this->organizer)->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $new->id, 'role' => 'receiver'])->assertOk();
        // Clearing the bell does not mean they have not been asked.
        DB::table('notifications')->where('user_id', $this->giver->id)->update(['deleted_at' => now()]);
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();
        $this->cancel($id);

        $this->assertCount(2, $this->news($this->giver, $id));
        $this->assertCount(1, $this->news($this->receiver, $id), 'they declined: it is no longer theirs');
        $this->assertSame([], $this->news($new, $id));
    }

    public function test_the_phone_is_told_of_a_cancellation_straight_after_the_request_to_confirm(): void
    {
        $id = $this->started();
        $this->cancel($id);

        // Run in a test there is no queue worker to hand to; the claim says it was sent.
        foreach (['gx_needs_confirmatio', 'gx_cancelled'] as $thread) {
            $this->assertTrue(Cache::has('push_dedup:' . $this->receiver->id . ':group_exchange:' . md5("/group-exchanges/{$id}") . ':' . md5("{$thread}:{$id}")), $thread);
        }
    }

    public function test_cancelling_while_people_are_still_being_asked_tells_them_all_and_asks_nobody_else(): void
    {
        $id = $this->create();
        $called = false;
        $this->mock(EmailDispatchService::class, fn ($mock) => $mock->shouldReceive('send')->andReturnUsing(function () use ($id, &$called): bool {
            // The first email is slow; the organiser cancels from another screen meanwhile.
            if (! $called) {
                $called = true;
                app(GroupExchangeService::class)->cancel($id);
            }

            return true;
        }));
        $this->as($this->organizer)->apiPost("/v2/group-exchanges/{$id}/start");

        $this->assertCount(2, $this->news($this->giver, $id));
        $this->assertSame(['The group exchange "Garden day" has been cancelled. No time credits will move.'], $this->news($this->receiver, $id));
    }

    public function test_an_exchange_is_cancelled_even_when_nobody_can_be_told(): void
    {
        $id = $this->started();
        $this->mock(EmailDispatchService::class, fn ($mock) => $mock->shouldReceive('send')->andThrow(new \RuntimeException('mail is down')));
        $this->cancel($id);

        $this->assertSame('cancelled', DB::table('group_exchanges')->where('id', $id)->value('status'));
    }

    public function test_a_completed_exchange_is_not_cancelled_and_nobody_is_told_that_it_was(): void
    {
        $id = $this->started();
        DB::table('group_exchanges')->where('id', $id)->update(['status' => 'completed']);

        $this->assertFalse(app(GroupExchangeService::class)->cancel($id));
        $this->assertCount(1, $this->news($this->giver, $id));
    }

    public function test_when_a_coordinator_refuses_one_that_had_been_confirmed_people_hear_only_that_it_is_off(): void
    {
        $id = $this->started();
        $broker = $this->member(['role' => 'broker']);
        DB::table('group_exchanges')->where('id', $id)->update(['status' => 'pending_broker', 'approval_requested_at' => now()]);
        $this->as($broker)->apiPost("/v2/admin/broker/group-exchanges/{$id}/reject", ['reason' => 'Meet somewhere public'])->assertOk();

        $told = $this->news($this->receiver, $id);
        $this->assertSame('The group exchange "Garden day" has been cancelled. No time credits will move.', $told[1]);
        $this->assertCount(2, $told);
        $this->assertCount(1, $this->news($this->organizer, $id));
        $this->assertStringContainsString('Meet somewhere public', $this->news($this->organizer, $id)[0]);
    }

    private function member(array $values = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'balance' => 20, 'preferred_language' => 'en', ...$values,
        ]);
    }

    private function as(User $user): static
    {
        Sanctum::actingAs($user, ['*']);

        return $this;
    }

    private function create(array $more = []): int
    {
        return (int) $this->as($this->organizer)->apiPost('/v2/group-exchanges', [
            'title' => 'Garden day', 'total_hours' => 4, 'split_type' => 'equal',
            'participants' => [
                ['user_id' => $this->giver->id, 'role' => 'provider'],
                ['user_id' => $this->receiver->id, 'role' => 'receiver'],
                ...$more,
            ],
        ])->assertStatus(201)->json('data.id');
    }

    private function started(array $more = []): int
    {
        $id = $this->create($more);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        // What the organiser gets as somebody taking part is not what these tests are about.
        DB::table('notifications')->where('user_id', $this->organizer->id)->delete();

        return $id;
    }

    private function confirm(User $user, int $id): void
    {
        $this->as($user)->apiPost("/v2/group-exchanges/{$id}/confirm")->assertOk();
    }

    private function cancel(int $id): void
    {
        $this->as($this->organizer)->apiDelete("/v2/group-exchanges/{$id}")->assertOk();
    }

    /** @return list<string> */
    private function news(User $user, int $id): array
    {
        return DB::table('notifications')->where('user_id', $user->id)->where('link', "/group-exchanges/{$id}")->orderBy('id')->pluck('message')->all();
    }

    /** @return list<string> */
    private function emailsTo(User $user): array
    {
        return array_column(array_values(array_filter($this->emails, static fn (array $sent): bool => $sent[0] === $user->email)), 1);
    }
}
