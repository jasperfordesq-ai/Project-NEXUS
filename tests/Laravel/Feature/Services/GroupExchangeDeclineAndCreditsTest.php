<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Services;

use App\Models\User;
use App\Services\SafeguardingTriggerService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Two things a group exchange could not do: somebody asked to take part had no
 * way to say no, so the organiser could only wait or cancel; and nobody was told
 * that a person could not pay until every one of them had confirmed and Complete
 * failed.
 */
final class GroupExchangeDeclineAndCreditsTest extends TestCase
{
    use DatabaseTransactions;

    private User $organizer;
    private User $giver;
    private User $receiver;

    protected function setUp(): void
    {
        parent::setUp();
        $this->mock(\App\Services\EmailDispatchService::class, fn ($mock) => $mock->shouldReceive('send')->andReturn(true));
        $this->mock(\App\Services\WebPushService::class, fn ($mock) => $mock->shouldReceive('sendToUser')->andReturn(true));
        \Illuminate\Support\Facades\Http::fake();
        \Illuminate\Support\Facades\Queue::fake();
        $this->organizer = $this->member(['first_name' => 'Olive', 'last_name' => 'Secretname']);
        $this->giver = $this->member(['first_name' => 'Gwen', 'last_name' => 'Hiddenname']);
        $this->receiver = $this->member(['first_name' => 'Rory', 'last_name' => 'Privatename'], 20);
    }

    // ---- declining -------------------------------------------------------

    public function test_declining_after_the_start_makes_it_a_draft_again_and_tells_only_the_organiser(): void
    {
        $second = $this->member([], 20);
        $id = $this->create([$second]);
        $this->start($id)->assertJsonPath('data.status', 'pending_confirmation');
        $this->as($this->giver)->apiPost("/v2/group-exchanges/{$id}/confirm")->assertOk();
        $before = [$this->bells($this->giver), $this->bells($second)];

        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk()
            ->assertJsonPath('data.declined', true);

        $this->assertSame('draft', DB::table('group_exchanges')->where('id', $id)->value('status'));
        $people = DB::table('group_exchange_participants')->where('group_exchange_id', $id);
        $this->assertSame([$this->giver->id, $second->id], (clone $people)->orderBy('user_id')->pluck('user_id')->all());
        // Equal shares have grown for whoever is left, so nobody's agreement still stands.
        $this->assertSame(0, (clone $people)->where('confirmed', 1)->count());

        $told = DB::table('notifications')->where('user_id', $this->organizer->id)->where('link', "/group-exchanges/{$id}")->pluck('message');
        $this->assertCount(1, $told);
        $this->assertStringContainsString('Rory', $told[0]);
        $this->assertStringNotContainsString('Privatename', $told[0]);
        $this->assertStringContainsString('draft again', $told[0]);
        $this->assertSame($before, [$this->bells($this->giver), $this->bells($second)]);

        // The organiser can see why it is a draft, change it and start it again.
        $this->as($this->organizer)->apiGet("/v2/group-exchanges/{$id}")->assertOk()
            ->assertJsonPath('data.declined_notice', __('group_exchange.decline.notice', ['names' => 'Rory']));
        $this->start($id)->assertJsonPath('data.status', 'pending_confirmation')->assertJsonPath('data.declined_notice', null);
    }

    public function test_the_person_who_declined_no_longer_sees_it_and_nobody_else_learns_of_it(): void
    {
        $second = $this->member([], 20);
        $id = $this->create([$second]);
        $this->start($id);
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();

        $this->apiGet("/v2/group-exchanges/{$id}")->assertStatus(403);
        $this->assertNotContains($id, array_column((array) $this->apiGet('/v2/group-exchanges')->json('data'), 'id'));
        $this->as($second)->apiGet("/v2/group-exchanges/{$id}")->assertOk()->assertJsonPath('data.declined_notice', null);
    }

    public function test_a_lost_answer_can_be_sent_again_without_telling_the_organiser_twice(): void
    {
        $id = $this->create();
        $this->start($id);
        $this->as($this->receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();
        $this->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk()->assertJsonPath('data.declined', true);

        $this->assertSame(1, $this->bellsFor($this->organizer, $id));
        $this->assertSame(1, DB::table('group_exchange_declines')->where('group_exchange_id', $id)->count());
    }

    public function test_a_draft_can_be_declined_and_stays_a_draft(): void
    {
        $id = $this->create();
        $this->as($this->giver)->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.can_decline', true);
        $this->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();

        $this->assertSame('draft', DB::table('group_exchanges')->where('id', $id)->value('status'));
        $message = (string) DB::table('notifications')->where('user_id', $this->organizer->id)->value('message');
        $this->assertStringContainsString('Gwen', $message);
        $this->assertStringNotContainsString('draft again', $message);
    }

    public function test_somebody_who_both_gives_and_receives_leaves_both_sides(): void
    {
        $id = $this->create([$this->member([], 20)], [['user_id' => $this->receiver->id, 'role' => 'provider']]);
        $this->start($id);
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();

        $this->assertFalse(DB::table('group_exchange_participants')
            ->where('group_exchange_id', $id)->where('user_id', $this->receiver->id)->exists());
    }

    public function test_someone_asked_again_is_no_longer_listed_as_declined_and_may_decline_again(): void
    {
        $id = $this->create();
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();
        $this->as($this->organizer)->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $this->receiver->id, 'role' => 'receiver'])
            ->assertOk()->assertJsonPath('data.declined_notice', null);
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();

        $this->assertSame(2, $this->bellsFor($this->organizer, $id));
        $this->assertFalse(DB::table('group_exchange_participants')->where('user_id', $this->receiver->id)->exists());
    }

    public function test_who_may_not_decline(): void
    {
        $stranger = $this->member();
        $id = $this->create([], [['user_id' => $this->organizer->id, 'role' => 'provider']]);

        $this->as($stranger)->apiPost("/v2/group-exchanges/{$id}/decline")->assertStatus(403);
        // The organiser has Cancel, and can take themselves out of the draft.
        $this->as($this->organizer)->apiPost("/v2/group-exchanges/{$id}/decline")->assertStatus(400)
            ->assertJsonPath('errors.0.message', __('group_exchange.decline.organiser'));
        $this->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.can_decline', false);

        foreach (['completed', 'cancelled'] as $status) {
            DB::table('group_exchanges')->where('id', $id)->update(['status' => $status]);
            $this->as($this->giver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertStatus(409)
                ->assertJsonPath('errors.0.code', 'EXCHANGE_CLOSED');
            $this->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.can_decline', false);
        }
        $this->assertSame(0, DB::table('group_exchange_declines')->where('group_exchange_id', $id)->count());
    }

    public function test_an_exchange_in_another_community_cannot_be_declined(): void
    {
        $id = $this->create();
        DB::table('group_exchanges')->where('id', $id)->update(['tenant_id' => 999]);

        $this->as($this->giver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertStatus(404);
        $this->assertTrue(DB::table('group_exchange_participants')->where('group_exchange_id', $id)->where('user_id', $this->giver->id)->exists());
    }

    /** Otherwise starting again without a wait would tell the organiser that the one who left had asked. */
    public function test_starting_again_after_the_person_who_asked_has_left_still_waits_for_a_coordinator(): void
    {
        $second = $this->member([], 20);
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($this->receiver);
        $id = $this->create([$second]);
        $this->start($id)->assertJsonPath('data.status', 'pending_broker');
        $this->approve($broker, $id);
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();

        $row = DB::table('group_exchanges')->where('id', $id)->first();
        $this->assertSame(['draft', null, null], [$row->status, $row->broker_decision, $row->broker_id]);
        $this->start($id)->assertJsonPath('data.status', 'pending_broker');
    }

    public function test_declining_while_it_waits_leaves_it_waiting_and_an_open_decision_is_refused_as_changed(): void
    {
        $second = $this->member([], 20);
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($this->giver);
        $id = $this->create([$second]);
        $this->start($id);
        $token = $this->as($broker)->apiGet("/v2/admin/broker/group-exchanges/{$id}")->json('data.approval_token');
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();

        $this->assertSame('pending_broker', DB::table('group_exchanges')->where('id', $id)->value('status'));
        $this->as($broker)->apiPost("/v2/admin/broker/group-exchanges/{$id}/approve", ['approval_token' => $token])->assertStatus(409);
        $this->as($this->organizer)->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.declined_notice', __('group_exchange.decline.notice', ['names' => 'Rory']));
    }

    public function test_the_organiser_is_told_in_their_own_language(): void
    {
        DB::table('users')->where('id', $this->organizer->id)->update(['preferred_language' => 'de']);
        $id = $this->create();
        $this->as($this->giver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();

        $this->assertSame(
            __('svc_notifications.group_exchange.declined', ['name' => 'Gwen', 'title' => 'Garden day'], 'de'),
            DB::table('notifications')->where('user_id', $this->organizer->id)->value('message'),
        );
    }

    // ---- not enough credits ----------------------------------------------

    public function test_the_organiser_is_told_who_is_short_when_they_start_and_it_does_not_stop_them(): void
    {
        DB::table('users')->where('id', $this->receiver->id)->update(['balance' => 1]);
        $id = $this->create();

        $warning = $this->start($id)->assertJsonPath('data.status', 'pending_confirmation')->json('data.credit_warning');
        $this->assertSame(__('group_exchange.credits.others', ['names' => 'Rory']) . ' ' . __('group_exchange.credits.effect'), $warning);
        // Never how many they have, nor a surname.
        $this->assertDoesNotMatchRegularExpression('/\d|Privatename/', $warning);

        // Enough by the time it matters: the warning goes.
        DB::table('users')->where('id', $this->receiver->id)->update(['balance' => 5]);
        $this->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.credit_warning', null);
    }

    /**
     * A person can be put in a draft without hearing of it. If a draft warned about
     * them, changing the hours a few times would give their balance away.
     */
    public function test_a_draft_or_a_waiting_exchange_says_nothing_about_other_peoples_credits(): void
    {
        DB::table('users')->where('id', $this->receiver->id)->update(['balance' => 1]);
        $this->askForChecks($this->receiver);
        $id = $this->create();
        $this->apiGet("/v2/group-exchanges/{$id}")->assertOk()->assertJsonPath('data.credit_warning', null);
        $this->apiPut("/v2/group-exchanges/{$id}", ['total_hours' => 6])->assertOk()->assertJsonPath('data.credit_warning', null);
        $this->start($id)->assertJsonPath('data.status', 'pending_broker')->assertJsonPath('data.credit_warning', null);
    }

    /**
     * After the start too: whoever is named must have been asked about exactly these
     * hours. Otherwise somebody could be added quietly and their balance worked out.
     */
    public function test_changing_the_people_or_hours_after_the_start_makes_it_a_draft_and_names_nobody(): void
    {
        $outsider = $this->member(['first_name' => 'Vera'], 1);
        DB::table('users')->where('id', $this->receiver->id)->update(['balance' => 1]);
        $id = $this->create();
        $url = "/v2/group-exchanges/{$id}";
        $changes = [
            fn () => $this->apiPost("{$url}/participants", ['user_id' => $outsider->id, 'role' => 'receiver']),
            fn () => $this->apiPut($url, ['total_hours' => 8]),
            fn () => $this->apiDelete("{$url}/participants/{$outsider->id}"),
        ];
        foreach ($changes as $n => $change) {
            $this->assertNotNull($this->start($id)->assertJsonPath('data.status', 'pending_confirmation')->json('data.credit_warning'));
            $change()->assertSuccessful();
            $this->apiGet($url)->assertJsonPath('data.status', 'draft')->assertJsonPath('data.credit_warning', null);
            // Every start asks everyone again, so nobody is looked at without knowing.
            $this->assertSame($n + 1, $this->bellsFor($this->receiver, $id));
        }

        // Words alone change nobody's hours.
        $this->start($id);
        $this->apiPut($url, ['title' => 'Garden afternoon'])->assertOk()->assertJsonPath('data.status', 'pending_confirmation');
    }

    /** The page can be asked for in the same moment as somebody is added. */
    public function test_an_exchange_read_just_before_somebody_was_added_does_not_name_them(): void
    {
        $outsider = $this->member(['first_name' => 'Vera'], 1);
        $id = $this->create();
        $this->start($id);
        $service = app(\App\Services\GroupExchangeService::class);
        $readBefore = $service->get($id);
        $this->assertSame('pending_confirmation', $readBefore['status']);
        $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $outsider->id, 'role' => 'receiver'])->assertSuccessful();

        $this->assertNull($service->creditWarning($readBefore, $this->organizer->id));
    }

    public function test_starting_is_refused_if_somebody_declined_while_the_organiser_had_it_open(): void
    {
        $second = $this->member(['first_name' => 'Sam'], 20);
        $id = $this->create([$second]);
        $seen = $this->apiGet("/v2/group-exchanges/{$id}")->json('data.terms_token');
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/decline")->assertOk();

        $refused = $this->as($this->organizer)->apiPost("/v2/group-exchanges/{$id}/start", ['terms_token' => $seen]);
        $refused->assertStatus(409)->assertJsonPath('errors.0.code', 'TERMS_CHANGED')
            ->assertJsonPath('errors.0.message', __('group_exchange.start_changed'));
        $this->assertSame(0, $this->bellsFor($second, $id));

        $now = $this->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.status', 'draft');
        $this->assertStringContainsString('Rory', (string) $now->json('data.declined_notice'));
        $this->apiPost("/v2/group-exchanges/{$id}/start", ['terms_token' => $now->json('data.terms_token')])
            ->assertOk()->assertJsonPath('data.status', 'pending_confirmation');
    }

    public function test_each_person_is_told_about_themselves_at_any_time_and_never_about_each_other(): void
    {
        DB::table('users')->where('id', $this->receiver->id)->update(['balance' => 1]);
        $id = $this->create();
        $own = __('group_exchange.credits.own') . ' ' . __('group_exchange.credits.effect');
        $this->as($this->receiver)->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.credit_warning', $own);
        $this->start($id);

        $this->as($this->receiver)->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.credit_warning', $own);
        $this->as($this->giver)->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.credit_warning', null);
    }

    public function test_an_organiser_who_is_short_too_hears_both(): void
    {
        DB::table('users')->where('id', $this->receiver->id)->update(['balance' => 1]);
        $id = $this->create([], [['user_id' => $this->organizer->id, 'role' => 'receiver']]);

        $this->start($id)->assertJsonPath('data.credit_warning', implode(' ', [
            __('group_exchange.credits.own'), __('group_exchange.credits.others', ['names' => 'Rory']), __('group_exchange.credits.effect'),
        ]));
    }

    /** The warning must agree with complete(): silent exactly when settlement goes through. */
    public function test_the_warning_agrees_with_what_completing_does(): void
    {
        foreach ([[4.99, false], [5, true]] as [$balance, $enough]) {
            DB::table('users')->where('id', $this->receiver->id)->update(['balance' => $balance]);
            $id = $this->create();
            $warned = $this->start($id)->json('data.credit_warning') !== null;
            foreach ([$this->giver, $this->receiver] as $person) {
                $this->as($person)->apiPost("/v2/group-exchanges/{$id}/confirm")->assertOk();
            }
            $completed = $this->as($this->organizer)->apiPost("/v2/group-exchanges/{$id}/complete")->getStatusCode();
            $this->assertSame([! $enough, $enough ? 200 : 409], [$warned, $completed], "balance {$balance}");
            $this->apiGet("/v2/group-exchanges/{$id}")->assertJsonPath('data.status', $enough ? 'completed' : 'pending_confirmation');
        }
    }

    /** Someone who gives as well pays partly with what they have just earned, as complete() does it. */
    public function test_hours_earned_in_the_same_exchange_count_when_they_come_first(): void
    {
        $id = $this->create([], [], 'custom', [
            ['user_id' => $this->receiver->id, 'role' => 'provider', 'hours' => 3],
            ['user_id' => $this->receiver->id, 'role' => 'receiver', 'hours' => 3],
        ]);
        DB::table('users')->where('id', $this->receiver->id)->update(['balance' => 0]);
        $warned = $this->start($id)->json('data.credit_warning') !== null;
        $this->as($this->receiver)->apiPost("/v2/group-exchanges/{$id}/confirm")->assertOk();
        $status = $this->as($this->organizer)->apiPost("/v2/group-exchanges/{$id}/complete")->getStatusCode();

        $this->assertSame($warned ? 409 : 200, $status);
        $this->assertFalse($warned);
    }

    // ---- helpers ---------------------------------------------------------

    private function member(array $values = [], float $balance = 0): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'balance' => $balance, ...$values,
        ]);
    }

    private function as(User $user): static
    {
        Sanctum::actingAs($user, ['*']);

        return $this;
    }

    /** @param list<User> $moreReceivers */
    private function create(array $moreReceivers = [], array $extra = [], string $kind = 'equal', ?array $people = null): int
    {
        return (int) $this->as($this->organizer)->apiPost('/v2/group-exchanges', [
            'title' => 'Garden day', 'total_hours' => 5, 'split_type' => $kind,
            'participants' => $people ?? [
                ['user_id' => $this->giver->id, 'role' => 'provider'],
                ['user_id' => $this->receiver->id, 'role' => 'receiver'],
                ...array_map(static fn (User $u): array => ['user_id' => $u->id, 'role' => 'receiver'], $moreReceivers),
                ...$extra,
            ],
        ])->assertStatus(201)->json('data.id');
    }

    private function start(int $id): \Illuminate\Testing\TestResponse
    {
        return $this->as($this->organizer)->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
    }

    private function approve(User $broker, int $id): void
    {
        $token = $this->as($broker)->apiGet("/v2/admin/broker/group-exchanges/{$id}")->json('data.approval_token');
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/approve", ['approval_token' => $token])->assertOk();
    }

    private function bells(User $user): int
    {
        return DB::table('notifications')->where('user_id', $user->id)->count();
    }

    private function bellsFor(User $user, int $id): int
    {
        return DB::table('notifications')->where('user_id', $user->id)->where('link', "/group-exchanges/{$id}")->count();
    }

    private function askForChecks(User $user): void
    {
        $option = DB::table('tenant_safeguarding_options')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'option_key' => 'check_' . $user->id,
            'option_type' => 'checkbox',
            'label' => 'Keep an eye on my exchanges',
            'triggers' => json_encode(['requires_broker_approval' => true]),
            'is_active' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('user_safeguarding_preferences')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $user->id,
            'option_id' => $option,
            'selected_value' => '1',
            'consent_given_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        SafeguardingTriggerService::invalidateCache((int) $user->id, $this->testTenantId);
    }
}
