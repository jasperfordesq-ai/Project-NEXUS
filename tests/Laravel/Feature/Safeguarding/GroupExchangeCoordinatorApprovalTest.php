<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Safeguarding;

use App\Models\User;
use App\Services\SafeguardingTriggerService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A member can ask that "a coordinator looks over any exchange you arrange
 * before it goes ahead". One-to-one exchanges kept that promise. A group
 * exchange created with such a member went ahead with no check, while adding
 * them later was refused outright with "They may already be taking part".
 *
 * Now the exchange waits for a coordinator after the organiser starts it, and
 * nobody is asked to confirm until one has approved it.
 */
final class GroupExchangeCoordinatorApprovalTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        $this->mock(\App\Services\EmailDispatchService::class, fn ($mock) => $mock->shouldReceive('send')->andReturn(true));
        $this->mock(\App\Services\WebPushService::class, fn ($mock) => $mock->shouldReceive('sendToUser')->andReturn(true));
        \Illuminate\Support\Facades\Http::fake();
        \Illuminate\Support\Facades\Queue::fake();
    }

    // ---- when an exchange waits ------------------------------------------

    public function test_an_exchange_created_with_a_member_who_asked_for_checks_waits_for_a_coordinator(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);

        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk()->assertJsonPath('data.status', 'pending_broker');

        // Nobody taking part is asked to confirm yet; the coordinator is told.
        $this->assertSame(0, $this->bells($giver));
        $this->assertSame(0, $this->bells($receiver));
        $this->assertSame(1, $this->bells($broker));
        $this->assertSame(
            "/broker/group-exchanges/{$id}",
            DB::table('notifications')->where('user_id', $broker->id)->value('link'),
        );
        $this->assertNotNull(DB::table('group_exchanges')->where('id', $id)->value('approval_requested_at'));

        Sanctum::actingAs($receiver, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm")->assertStatus(400);
        Sanctum::actingAs($organizer, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertStatus(400);
    }

    public function test_the_organisers_own_choice_counts_even_when_they_do_not_take_part(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $this->askForChecks($organizer);
        $id = $this->create($organizer, $giver, $receiver);

        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk()->assertJsonPath('data.status', 'pending_broker');
    }

    public function test_an_exchange_nobody_asked_to_have_checked_starts_as_before(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $id = $this->create($organizer, $giver, $receiver);

        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk()->assertJsonPath('data.status', 'pending_confirmation');
        $this->assertSame(1, $this->bells($giver));
        $this->assertSame(0, $this->bells($broker));
    }

    public function test_a_member_who_asked_for_checks_can_be_added_to_a_draft(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $added = $this->member();
        $this->askForChecks($added);
        $id = $this->create($organizer, $giver, $receiver);

        $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $added->id, 'role' => 'receiver'])
            ->assertOk()->assertJsonPath('data.status', 'draft');
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk()->assertJsonPath('data.status', 'pending_broker');
    }

    /** Otherwise an approval could be used for a different exchange from the one the coordinator read. */
    public function test_any_change_after_approval_goes_back_to_the_coordinator(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $later = $this->member();

        $changes = [
            fn () => $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $later->id, 'role' => 'receiver']),
            fn () => $this->apiDelete("/v2/group-exchanges/{$id}/participants/{$later->id}"),
            fn () => $this->apiPut("/v2/group-exchanges/{$id}", ['total_hours' => 9]),
            fn () => $this->apiPut("/v2/group-exchanges/{$id}", ['description' => 'At my house instead.']),
        ];
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        foreach ($changes as $index => $change) {
            $this->approve($broker, $id)->assertOk();
            Sanctum::actingAs($organizer, ['*']);
            $change()->assertOk()->assertJsonPath('data.status', 'pending_broker');
            $row = DB::table('group_exchanges')->where('id', $id)->first();
            $this->assertNull($row->broker_decision, "change {$index}");
            $this->assertNull($row->broker_id, "change {$index}");
            $this->assertSame($index + 2, $this->bells($broker), "change {$index} told the coordinator");
        }

        // Saving the same details again is not a change.
        $this->approve($broker, $id)->assertOk();
        Sanctum::actingAs($organizer, ['*']);
        $this->apiPut("/v2/group-exchanges/{$id}", ['total_hours' => 9, 'description' => 'At my house instead.'])
            ->assertOk()->assertJsonPath('data.status', 'pending_confirmation');
    }

    public function test_adding_someone_who_asked_for_checks_after_the_start_waits_for_a_coordinator(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $added = $this->member();
        $this->askForChecks($added);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk()->assertJsonPath('data.status', 'pending_confirmation');

        $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $added->id, 'role' => 'receiver'])
            ->assertOk()->assertJsonPath('data.status', 'pending_broker');
        $this->assertSame(1, $this->bells($broker));
    }

    /** Whoever is removed, the answer is the same: a different one would say who had asked. */
    public function test_removing_the_person_who_asked_looks_the_same_as_removing_anyone_else(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $other = $this->member();
        $this->askForChecks($other);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $other->id, 'role' => 'receiver'])->assertOk();
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        $this->approve($broker, $id)->assertOk();

        Sanctum::actingAs($organizer, ['*']);
        $this->apiDelete("/v2/group-exchanges/{$id}/participants/{$other->id}")
            ->assertOk()->assertJsonPath('data.status', 'pending_broker');
    }

    // ---- the decision ----------------------------------------------------

    public function test_approval_asks_everyone_to_confirm_and_the_exchange_can_be_completed(): void
    {
        [$organizer, $giver, $receiver] = $this->people(receiverBalance: 5);
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();

        $this->approve($broker, $id, ['notes' => 'Spoke to both by phone.'])->assertOk()
            ->assertJsonPath('data.status', 'pending_confirmation');

        $row = DB::table('group_exchanges')->where('id', $id)->first();
        $this->assertSame('approved', $row->broker_decision);
        $this->assertSame((int) $broker->id, (int) $row->broker_id);
        $this->assertNotNull($row->broker_decided_at);
        $this->assertSame(1, $this->bells($giver));
        $this->assertSame(1, $this->bells($receiver));
        $this->assertSame(1, $this->bells($organizer), 'an organiser who takes no part is told it was approved');
        $this->assertTrue(DB::table('org_audit_log')->where('user_id', $broker->id)->where('action', 'group_exchange_approved')->exists());

        foreach ([$giver, $receiver] as $person) {
            Sanctum::actingAs($person, ['*']);
            $this->apiPost("/v2/group-exchanges/{$id}/confirm")->assertOk();
        }
        Sanctum::actingAs($organizer, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertOk();
        $this->assertSame(5.0, (float) $giver->fresh()->balance);
    }

    public function test_an_organiser_who_takes_part_is_told_once(): void
    {
        [$organizer, , $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $organizer, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        $this->approve($broker, $id)->assertOk();

        $this->assertSame(1, $this->bells($organizer));
    }

    public function test_refusal_needs_a_reason_and_only_the_organiser_sees_it(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'coordinator']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();

        Sanctum::actingAs($broker, ['*']);
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/reject", ['reason' => '  '])->assertStatus(400);
        $this->assertSame('pending_broker', DB::table('group_exchanges')->where('id', $id)->value('status'));
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/reject", ['reason' => 'Please ring me first.'])
            ->assertOk()->assertJsonPath('data.status', 'cancelled');

        $this->assertSame(1, $this->bells($organizer));
        $this->assertSame(0, $this->bells($receiver));
        $this->assertStringContainsString('Please ring me first.', (string) DB::table('notifications')->where('user_id', $organizer->id)->value('message'));

        Sanctum::actingAs($organizer, ['*']);
        $this->apiGet("/v2/group-exchanges/{$id}")->assertOk()
            ->assertJsonPath('data.broker_notes', 'Please ring me first.')->assertJsonPath('data.broker_id', null)
            ->assertJsonPath('data.coordinator_decision', 'refused');
        Sanctum::actingAs($receiver, ['*']);
        $this->apiGet("/v2/group-exchanges/{$id}")->assertOk()->assertJsonPath('data.broker_notes', null);
    }

    public function test_what_a_coordinator_writes_when_approving_is_never_shown_to_members(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        $this->approve($broker, $id, ['notes' => 'Private note about Ada.'])->assertOk();

        foreach ([$organizer, $giver, $receiver] as $person) {
            Sanctum::actingAs($person, ['*']);
            $body = $this->apiGet("/v2/group-exchanges/{$id}")->assertOk()->getContent();
            $this->assertStringNotContainsString('Private note', (string) $body);
        }
        // Nor when the organiser later cancels it.
        Sanctum::actingAs($organizer, ['*']);
        $this->apiDelete("/v2/group-exchanges/{$id}")->assertOk();
        $this->assertStringNotContainsString('Private note', (string) $this->apiGet("/v2/group-exchanges/{$id}")->getContent());
        // The confirm answer goes through the same filter.
    }

    public function test_a_coordinator_cannot_approve_something_they_did_not_read(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        Sanctum::actingAs($broker, ['*']);
        $token = (string) $this->apiGet("/v2/admin/broker/group-exchanges/{$id}")->assertOk()->json('data.approval_token');

        Sanctum::actingAs($organizer, ['*']);
        $this->apiPut("/v2/group-exchanges/{$id}", ['description' => 'Somewhere else.'])->assertOk();

        Sanctum::actingAs($broker, ['*']);
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/approve", ['approval_token' => $token])->assertStatus(409);
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/approve")->assertStatus(409);
        $this->assertSame('pending_broker', DB::table('group_exchanges')->where('id', $id)->value('status'));
    }

    public function test_a_decision_is_made_once(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        $this->approve($broker, $id)->assertOk();

        $this->approve($broker, $id)->assertStatus(400);
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/reject", ['reason' => 'Too late'])->assertStatus(400);
        $this->assertSame(1, $this->bells($giver));
    }

    // ---- who may decide --------------------------------------------------

    public function test_a_coordinator_who_organises_or_takes_part_cannot_decide_or_see_it_in_the_queue(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $other = $this->member(['role' => 'broker']);
        DB::table('users')->whereIn('id', [$organizer->id, $giver->id])->update(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer->fresh(), $giver->fresh(), $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();

        foreach ([$organizer, $giver] as $party) {
            Sanctum::actingAs($party->fresh(), ['*']);
            $this->apiGet("/v2/admin/broker/group-exchanges/{$id}")->assertStatus(403);
            $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/approve", ['approval_token' => 'x'])->assertStatus(403);
            $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/reject", ['reason' => 'x'])->assertStatus(403);
            $this->assertSame([], $this->apiGet('/v2/admin/broker/group-exchanges')->assertOk()->json('data'));
            $this->assertSame(0, $this->apiGet('/v2/admin/broker/dashboard')->assertOk()->json('data.pending_group_exchanges'));
        }
        // They are not asked to look at their own exchange either.
        $this->assertSame(0, $this->bells($organizer));
        $this->assertSame(0, $this->bells($giver));
        $this->assertSame(1, $this->bells($other));
    }

    public function test_members_cannot_reach_the_coordinator_pages(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();

        $this->apiGet('/v2/admin/broker/group-exchanges')->assertStatus(403);
        $this->apiGet("/v2/admin/broker/group-exchanges/{$id}")->assertStatus(403);
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/approve")->assertStatus(403);
    }

    public function test_another_communitys_exchange_cannot_be_seen_or_decided(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        DB::table('group_exchanges')->where('id', $id)->update(['tenant_id' => 999]);

        Sanctum::actingAs($this->member(['role' => 'admin']), ['*']);
        $this->apiGet("/v2/admin/broker/group-exchanges/{$id}")->assertStatus(404);
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/approve", ['approval_token' => 'x'])->assertStatus(404);
        $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/reject", ['reason' => 'x'])->assertStatus(404);
        $this->assertNotContains($id, array_column((array) $this->apiGet('/v2/admin/broker/group-exchanges')->json('data'), 'id'));
    }

    // ---- the coordinator's pages -----------------------------------------

    public function test_the_queue_the_detail_and_the_count_agree(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $waiting = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$waiting}/start")->assertOk();
        $approved = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$approved}/start")->assertOk();
        $this->create($organizer, $giver, $receiver); // a draft is nobody's business yet
        $this->approve($broker, $approved)->assertOk();

        $this->assertSame([$waiting], array_column($this->apiGet('/v2/admin/broker/group-exchanges')->assertOk()->json('data'), 'id'));
        $this->assertSame([$approved], array_column($this->apiGet('/v2/admin/broker/group-exchanges?status=approved')->assertOk()->json('data'), 'id'));
        $this->assertSame([], $this->apiGet('/v2/admin/broker/group-exchanges?status=refused')->assertOk()->json('data'));

        $dashboard = $this->apiGet('/v2/admin/broker/dashboard')->assertOk();
        $this->assertSame(1, $dashboard->json('data.pending_group_exchanges'));
        $this->assertNotNull($dashboard->json('data.oldest_waiting.pending_group_exchanges'));

        $detail = $this->apiGet("/v2/admin/broker/group-exchanges/{$waiting}")->assertOk();
        $asked = collect($detail->json('data.people'))->where('asked_for_checks', true)->pluck('user_id')->all();
        $this->assertSame([(int) $receiver->id], $asked);
        $this->assertFalse($detail->json('data.organizer_asked_for_checks'));
        $this->assertCount(2, $detail->json('data.calculated_split'));
        // Members are told every look at a safeguarding choice is recorded.
        $this->assertTrue(DB::table('activity_log')->where('user_id', $broker->id)->where('entity_id', $receiver->id)
            ->where('action', 'safeguarding_preferences_viewed')->exists());
    }

    public function test_the_organiser_is_never_told_who_asked(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $body = (string) $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk()->getContent();

        $this->assertStringNotContainsString('asked_for_checks', $body);
        $this->assertStringNotContainsString('asked_for_checks', (string) $this->apiGet("/v2/group-exchanges/{$id}")->getContent());
    }

    /** The page refuses them; the dashboard's activity list must not hand over the same note. */
    public function test_a_coordinator_in_the_exchange_does_not_read_a_colleagues_note_in_the_activity_list(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $taking = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $taking->id, 'role' => 'receiver'])->assertOk();
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        $this->approve($broker, $id, ['notes' => 'She is nervous about the garden job.'])->assertOk();

        $entry = function (User $viewer) use ($id): array {
            Sanctum::actingAs($viewer, ['*']);
            $rows = array_filter(
                (array) $this->apiGet('/v2/admin/broker/dashboard')->assertOk()->json('data.recent_activity'),
                static fn (array $row): bool => $row['action_type'] === 'group_exchange_approved'
                    && (json_decode($row['details'], true)['group_exchange_id'] ?? null) === $id,
            );
            $this->assertCount(1, $rows, 'the decision itself is listed for every coordinator');

            return json_decode(array_values($rows)[0]['details'], true);
        };
        $this->assertSame('She is nervous about the garden job.', $entry($broker)['notes']);
        $this->assertArrayNotHasKey('notes', $entry($taking));
    }

    public function test_a_decision_by_a_manager_of_the_community_above_still_has_a_name(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $broker = $this->member(['role' => 'broker']);
        $this->askForChecks($receiver);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        $this->approve($broker, $id)->assertOk();
        $manager = $this->member(['tenant_id' => 999, 'first_name' => 'Hattie', 'last_name' => 'Overbury']);
        DB::table('group_exchanges')->where('id', $id)->update(['broker_id' => $manager->id]);

        Sanctum::actingAs($broker, ['*']);
        $this->apiGet("/v2/admin/broker/group-exchanges/{$id}")->assertOk()->assertJsonPath('data.decided_by', 'Hattie Overbury');
        $row = collect($this->apiGet('/v2/admin/broker/group-exchanges?status=approved')->json('data'))->firstWhere('id', $id);
        $this->assertSame('Hattie Overbury', $row['decided_by']);
    }

    public function test_the_organiser_is_told_when_a_waiting_exchange_cannot_be_approved_as_it_is(): void
    {
        [$organizer, $giver, $receiver] = $this->people();
        $this->askForChecks($organizer);
        $id = $this->create($organizer, $giver, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk()->assertJsonPath('data.waiting_problem', null);

        $this->assertSame(
            'Add at least one person receiving time.',
            $this->apiDelete("/v2/group-exchanges/{$id}/participants/{$receiver->id}")->assertOk()->json('data.waiting_problem'),
        );
        Sanctum::actingAs($giver, ['*']);
        $this->apiGet("/v2/group-exchanges/{$id}")->assertOk()->assertJsonPath('data.waiting_problem', null);
    }

    // ---- helpers ---------------------------------------------------------

    private function member(array $values = [], float $balance = 0): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'balance' => $balance, ...$values,
        ]);
    }

    /** @return array{User, User, User} organiser, giver, receiver */
    private function people(float $receiverBalance = 0): array
    {
        return [$this->member(), $this->member(), $this->member([], $receiverBalance)];
    }

    private function create(User $organizer, User $giver, User $receiver): int
    {
        Sanctum::actingAs($organizer, ['*']);

        return (int) $this->apiPost('/v2/group-exchanges', [
            'title' => 'Garden day', 'total_hours' => 5, 'split_type' => 'equal',
            'participants' => [
                ['user_id' => $giver->id, 'role' => 'provider'],
                ['user_id' => $receiver->id, 'role' => 'receiver'],
            ],
        ])->assertStatus(201)->json('data.id');
    }

    private function approve(User $broker, int $id, array $body = []): \Illuminate\Testing\TestResponse
    {
        Sanctum::actingAs($broker, ['*']);
        $token = $this->apiGet("/v2/admin/broker/group-exchanges/{$id}")->json('data.approval_token');

        return $this->apiPost("/v2/admin/broker/group-exchanges/{$id}/approve", ['approval_token' => $token, ...$body]);
    }

    private function bells(User $user): int
    {
        return DB::table('notifications')->where('user_id', $user->id)->count();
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
