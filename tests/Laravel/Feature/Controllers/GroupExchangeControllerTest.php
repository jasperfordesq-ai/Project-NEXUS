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
 * Feature tests for GroupExchangeController — group time exchanges.
 *
 * Covers the full end-to-end lifecycle over HTTP (create → list → show → start →
 * confirm → complete → wallet), plus the response-contract regressions that made
 * the whole module non-functional in production even though the old unit tests
 * (which mocked an imagined contract) stayed green:
 *   - index() double-nested the envelope, so the React list was ALWAYS empty.
 *   - "Start" went through PUT {status}, which the update allow-list drops, so the
 *     exchange was stuck in draft forever and could never be confirmed/completed.
 *   - show()/list() omitted organizer_name + participant user_name, so names and
 *     avatars rendered blank.
 */
class GroupExchangeControllerTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        // Keep the real API/ledger journey, but isolate external notification delivery.
        $this->mock(\App\Services\EmailDispatchService::class, fn ($mock) => $mock->shouldReceive('send')->andReturn(true));
        $this->mock(\App\Services\WebPushService::class, fn ($mock) => $mock->shouldReceive('sendToUser')->andReturn(true));
        \Illuminate\Support\Facades\Http::fake();
    }

    private function makeUser(float $balance = 0.0): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status'      => 'active',
            'is_approved' => true,
            'balance'     => $balance,
        ]);
    }

    private function authenticatedUser(): User
    {
        $user = $this->makeUser();
        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    // ------------------------------------------------------------------
    //  Auth guards
    // ------------------------------------------------------------------

    public function test_index_requires_auth(): void
    {
        $this->apiGet('/v2/group-exchanges')->assertStatus(401);
    }

    public function test_store_requires_auth(): void
    {
        $this->apiPost('/v2/group-exchanges', ['title' => 'Group session'])->assertStatus(401);
    }

    public function test_show_requires_auth(): void
    {
        $this->apiGet('/v2/group-exchanges/1')->assertStatus(401);
    }

    public function test_update_requires_auth(): void
    {
        $this->apiPut('/v2/group-exchanges/1', ['title' => 'Updated'])->assertStatus(401);
    }

    public function test_destroy_requires_auth(): void
    {
        $this->apiDelete('/v2/group-exchanges/1')->assertStatus(401);
    }

    public function test_start_requires_auth(): void
    {
        $this->apiPost('/v2/group-exchanges/1/start')->assertStatus(401);
    }

    public function test_confirm_requires_auth(): void
    {
        $this->apiPost('/v2/group-exchanges/1/confirm')->assertStatus(401);
    }

    public function test_complete_requires_auth(): void
    {
        $this->apiPost('/v2/group-exchanges/1/complete')->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  Feature switch (HELP-12)
    // ------------------------------------------------------------------

    /** @param array<string, bool> $overrides */
    private function setTenantFeatures(array $overrides): void
    {
        $tenant = DB::table('tenants')->where('id', $this->testTenantId)->first();
        $features = [];
        if ($tenant && ! empty($tenant->features)) {
            $decoded = is_string($tenant->features) ? json_decode($tenant->features, true) : $tenant->features;
            $features = is_array($decoded) ? $decoded : [];
        }
        DB::table('tenants')
            ->where('id', $this->testTenantId)
            ->update(['features' => json_encode(array_merge($features, $overrides))]);
        \App\Core\TenantContext::setById($this->testTenantId);
    }

    /**
     * Group exchanges have their own switch, `group_exchanges`, and every client
     * (React, web-uk, the Expo app) shows the screens on that switch. The API used
     * to gate them on `groups` instead, so a community with community groups off
     * showed members the form and then refused every save with "Service
     * unavailable" (HELP-12, Feminist Marketplace).
     */
    public function test_group_exchanges_work_when_community_groups_are_switched_off(): void
    {
        $this->setTenantFeatures(['groups' => false, 'group_exchanges' => true]);
        $this->authenticatedUser();
        $provider = $this->makeUser();
        $receiver = $this->makeUser();

        $this->apiGet('/v2/group-exchanges')->assertStatus(200);

        $this->apiPost('/v2/group-exchanges', [
            'title' => 'Small group session',
            'total_hours' => 2,
            'participants' => [
                ['user_id' => $provider->id, 'role' => 'provider', 'hours' => 1],
                ['user_id' => $receiver->id, 'role' => 'receiver', 'hours' => 1],
            ],
        ])->assertStatus(201);
    }

    public function test_group_exchanges_are_refused_when_their_own_switch_is_off(): void
    {
        $this->setTenantFeatures(['groups' => true, 'group_exchanges' => false]);
        $this->authenticatedUser();

        $this->apiGet('/v2/group-exchanges')
            ->assertStatus(403)
            ->assertJsonPath('errors.0.code', 'FEATURE_DISABLED');
        $this->apiPost('/v2/group-exchanges', ['title' => 'Blocked', 'total_hours' => 1])
            ->assertStatus(403)
            ->assertJsonPath('errors.0.code', 'FEATURE_DISABLED');
    }

    // ------------------------------------------------------------------
    //  Store validation
    // ------------------------------------------------------------------

    public function test_store_and_update_refuse_an_unknown_kind_in_plain_words(): void
    {
        $organizer = $this->authenticatedUser();

        $this->apiPost('/v2/group-exchanges', ['title' => 'Odd', 'total_hours' => 1, 'split_type' => 'banana'])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.code', 'SPLIT_TYPE_INVALID')
            ->assertJsonPath('errors.0.message', 'Choose one of the five kinds of group exchange.');

        $id = (int) DB::table('group_exchanges')->insertGetId([
            'tenant_id' => $this->testTenantId, 'title' => 'Draft', 'organizer_id' => $organizer->id,
            'status' => 'draft', 'split_type' => 'equal', 'total_hours' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->apiPut('/v2/group-exchanges/' . $id, ['split_type' => 'banana'])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.code', 'SPLIT_TYPE_INVALID');
        $this->assertSame('equal', DB::table('group_exchanges')->where('id', $id)->value('split_type'));
    }

    public function test_store_accepts_the_workshop_and_team_kinds(): void
    {
        $this->authenticatedUser();
        $giver = $this->makeUser();
        $attendee = $this->makeUser();

        foreach (['workshop', 'team'] as $kind) {
            $this->apiPost('/v2/group-exchanges', [
                'title' => ucfirst($kind),
                'total_hours' => 2,
                'split_type' => $kind,
                'participants' => [
                    ['user_id' => $giver->id, 'role' => 'provider', 'hours' => 2],
                    ['user_id' => $attendee->id, 'role' => 'receiver', 'hours' => 2],
                ],
            ])->assertStatus(201)->assertJsonPath('data.split_type', $kind);
        }
    }

    /**
     * Review finding I1: someone added to a workshop after it was created (the
     * web app's "Add participants" sends no hours) got 0 hours, so the exchange
     * could never start. Without hours they now get the session length; a team
     * helper gets the hours per helper; a team's people helped need none.
     */
    public function test_a_person_added_later_without_hours_gets_the_session_length(): void
    {
        $organizer = $this->authenticatedUser();
        $late = $this->makeUser();
        $helper = $this->makeUser();
        foreach ([['workshop', 'receiver', $late], ['team', 'provider', $helper]] as [$kind, $role, $person]) {
            $id = (int) DB::table('group_exchanges')->insertGetId([
                'tenant_id' => $this->testTenantId, 'title' => ucfirst($kind), 'organizer_id' => $organizer->id,
                'status' => 'draft', 'split_type' => $kind, 'total_hours' => 2,
                'created_at' => now(), 'updated_at' => now(),
            ]);

            $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $person->id, 'role' => $role]);

            $this->assertSame(2.0, (float) DB::table('group_exchange_participants')
                ->where('group_exchange_id', $id)->where('user_id', $person->id)->value('hours'), $kind);
        }
    }

    public function test_store_requires_title_and_positive_hours(): void
    {
        $this->authenticatedUser();

        $this->apiPost('/v2/group-exchanges', ['total_hours' => 5])->assertStatus(400);
        $this->apiPost('/v2/group-exchanges', ['title' => 'No hours', 'total_hours' => 0])->assertStatus(400);
    }

    public function test_store_replays_one_exchange_after_response_loss(): void
    {
        $organizer = $this->authenticatedUser();
        $provider = $this->makeUser();
        $receiver = $this->makeUser();
        $payload = [
            'title' => 'Restart-safe group exchange',
            'description' => 'One shared creation intent.',
            'split_type' => 'weighted',
            'total_hours' => 6,
            'participants' => [
                ['user_id' => $provider->id, 'role' => 'provider', 'hours' => 2, 'weight' => 1.5],
                ['user_id' => $receiver->id, 'role' => 'receiver', 'hours' => 4, 'weight' => 2],
            ],
            'idempotency_key' => 'mobile-group-exchange-response-loss-1',
        ];
        $headers = ['Idempotency-Key' => $payload['idempotency_key']];

        $first = $this->apiPost('/v2/group-exchanges', $payload, $headers)->assertStatus(201);
        $replay = $this->apiPost('/v2/group-exchanges', $payload, $headers)->assertStatus(201);

        $exchangeId = (int) $first->json('data.id');
        $this->assertSame($exchangeId, (int) $replay->json('data.id'));
        $this->assertSame(1, DB::table('group_exchanges')
            ->where('tenant_id', $this->testTenantId)
            ->where('organizer_id', $organizer->id)
            ->where('title', $payload['title'])
            ->count());
        $this->assertSame(2, DB::table('group_exchange_participants')
            ->where('group_exchange_id', $exchangeId)
            ->count());
        $this->assertSame(1, DB::table('group_exchange_creation_receipts')
            ->where('tenant_id', $this->testTenantId)
            ->where('actor_user_id', $organizer->id)
            ->where('group_exchange_id', $exchangeId)
            ->count());
    }

    public function test_store_rejects_changed_intent_for_the_same_creation_key(): void
    {
        $this->authenticatedUser();
        $key = 'mobile-group-exchange-content-conflict-1';
        $headers = ['Idempotency-Key' => $key];
        $payload = [
            'title' => 'Original exchange',
            'split_type' => 'equal',
            'total_hours' => 3,
            'idempotency_key' => $key,
        ];

        $this->apiPost('/v2/group-exchanges', $payload, $headers)->assertStatus(201);
        $payload['title'] = 'Changed exchange';
        $this->apiPost('/v2/group-exchanges', $payload, $headers)
            ->assertStatus(409)
            ->assertJsonPath('errors.0.code', 'IDEMPOTENCY_CONFLICT');
    }

    // ------------------------------------------------------------------
    //  Response contract
    // ------------------------------------------------------------------

    public function test_index_returns_a_top_level_array_with_organizer_and_count(): void
    {
        $organizer = $this->authenticatedUser();
        $provider  = $this->makeUser();
        $receiver  = $this->makeUser();

        $id = $this->createExchange($organizer, $provider, $receiver);

        $index = $this->apiGet('/v2/group-exchanges');
        $index->assertStatus(200);

        // Regression: data MUST be a flat array (was nested under data.data → the
        // client unwrapped once and Array.isArray failed → list always empty).
        $data = $index->json('data');
        $this->assertIsArray($data);
        $this->assertArrayNotHasKey('data', $data, 'list payload must not be double-nested');

        $item = collect($data)->firstWhere('id', $id);
        $this->assertNotNull($item, 'created exchange must appear in the list');
        $this->assertArrayHasKey('organizer_name', $item);
        $this->assertSame(2, $item['participant_count']);
        $this->assertTrue($index->json('meta.has_more') === false || $index->json('meta.has_more') === null);
    }

    public function test_show_returns_frontend_field_names_and_flat_split(): void
    {
        $organizer = $this->authenticatedUser();
        $provider  = $this->makeUser();
        $receiver  = $this->makeUser();

        $id = $this->createExchange($organizer, $provider, $receiver);

        $show = $this->apiGet("/v2/group-exchanges/{$id}");
        $show->assertStatus(200);

        $show->assertJsonPath('data.organizer_id', $organizer->id);
        $this->assertNotEmpty($show->json('data.organizer_name'));

        // Participants must expose user_name (the React detail page reads user_name,
        // not name) and the split must be a flat per-participant list.
        $this->assertArrayHasKey('user_name', $show->json('data.participants.0'));
        $this->assertIsArray($show->json('data.calculated_split'));
        $this->assertArrayHasKey('role', $show->json('data.calculated_split.0'));
    }

    // ------------------------------------------------------------------
    //  Start transition (regression F2)
    // ------------------------------------------------------------------

    public function test_start_moves_draft_to_pending_confirmation(): void
    {
        $organizer = $this->authenticatedUser();
        $provider  = $this->makeUser();
        $receiver  = $this->makeUser();

        $id = $this->createExchange($organizer, $provider, $receiver);
        $this->assertSame('draft', (string) DB::table('group_exchanges')->where('id', $id)->value('status'));

        $start = $this->apiPost("/v2/group-exchanges/{$id}/start");
        $start->assertStatus(200);
        $start->assertJsonPath('data.status', 'pending_confirmation');

        // Starting must notify each participant that they need to confirm.
        foreach ([$provider->id, $receiver->id] as $participantId) {
            $this->assertSame(
                1,
                (int) DB::table('notifications')
                    ->where('user_id', $participantId)
                    ->where('link', "/group-exchanges/{$id}")
                    ->where('type', 'group_exchange')
                    ->count(),
                "participant {$participantId} should get a start/confirm notification"
            );
        }
        // The organizer (not a participant) is not spammed.
        $this->assertSame(0, (int) DB::table('notifications')
            ->where('user_id', $organizer->id)
            ->where('link', "/group-exchanges/{$id}")
            ->count());
    }

    public function test_start_rejects_non_organizer(): void
    {
        $organizer = $this->authenticatedUser();
        $provider  = $this->makeUser();
        $receiver  = $this->makeUser();
        $id = $this->createExchange($organizer, $provider, $receiver);

        Sanctum::actingAs($provider, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(403);
    }

    public function test_start_requires_a_provider_and_a_receiver(): void
    {
        $organizer = $this->authenticatedUser();
        $provider  = $this->makeUser();

        // Provider only — no receiver.
        $create = $this->apiPost('/v2/group-exchanges', [
            'title'        => 'Lopsided',
            'total_hours'  => 4,
            'split_type'   => 'equal',
            'participants' => [
                ['user_id' => $provider->id, 'role' => 'provider'],
            ],
        ]);
        $create->assertStatus(201);
        $id = $create->json('data.id');

        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(400);
    }

    // ------------------------------------------------------------------
    //  Full lifecycle → wallet settlement
    // ------------------------------------------------------------------

    public function test_full_lifecycle_settles_wallets(): void
    {
        $organizer = $this->authenticatedUser();
        $provider  = $this->makeUser(0);
        $receiver  = $this->makeUser(10);

        $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);

        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);

        // Each participant confirms.
        Sanctum::actingAs($provider, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => app(\App\Services\GroupExchangeService::class)->get($id)['terms_token']])->assertStatus(200);
        Sanctum::actingAs($receiver, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => app(\App\Services\GroupExchangeService::class)->get($id)['terms_token']])->assertStatus(200);

        // Organizer completes.
        Sanctum::actingAs($organizer, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertStatus(200);

        // Provider +6, receiver −6 (10 → 4); conserved.
        $this->assertEqualsWithDelta(6, (float) DB::table('users')->where('id', $provider->id)->value('balance'), 0.001);
        $this->assertEqualsWithDelta(4, (float) DB::table('users')->where('id', $receiver->id)->value('balance'), 0.001);
        $this->assertSame('completed', (string) DB::table('group_exchanges')->where('id', $id)->value('status'));

        // A stale organiser cancellation must not relabel an already settled ledger.
        $this->apiDelete("/v2/group-exchanges/{$id}")->assertStatus(400);
        $this->assertSame('completed', (string) DB::table('group_exchanges')->where('id', $id)->value('status'));
        $this->assertEqualsWithDelta(6, (float) DB::table('users')->where('id', $provider->id)->value('balance'), 0.001);
        $this->assertEqualsWithDelta(4, (float) DB::table('users')->where('id', $receiver->id)->value('balance'), 0.001);
    }

    public function test_cancellation_is_repeatable_and_prevents_completion(): void
    {
        $organizer = $this->authenticatedUser();
        $provider = $this->makeUser(0);
        $receiver = $this->makeUser(10);
        $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);

        $this->apiDelete("/v2/group-exchanges/{$id}")->assertStatus(200);
        $this->apiDelete("/v2/group-exchanges/{$id}")->assertStatus(200);
        $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertStatus(400);
        $this->assertSame('cancelled', (string) DB::table('group_exchanges')->where('id', $id)->value('status'));
        $this->assertEqualsWithDelta(0, (float) DB::table('users')->where('id', $provider->id)->value('balance'), 0.001);
        $this->assertEqualsWithDelta(10, (float) DB::table('users')->where('id', $receiver->id)->value('balance'), 0.001);
    }

    public function test_changed_hours_or_split_require_fresh_confirmation_before_settlement(): void
    {
        foreach ([['total_hours' => 8], ['split_type' => 'weighted']] as $change) {
            $organizer = $this->authenticatedUser();
            $provider = $this->makeUser(0);
            $receiver = $this->makeUser(10);
            $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);
            $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);
            foreach ([$provider, $receiver] as $member) {
                Sanctum::actingAs($member, ['*']);
                $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => app(\App\Services\GroupExchangeService::class)->get($id)['terms_token']])->assertStatus(200);
            }
            Sanctum::actingAs($organizer, ['*']);
            $this->apiPut("/v2/group-exchanges/{$id}", ['title' => 'Updated title', 'total_hours' => '6.00', 'split_type' => 'equal'])->assertStatus(200);
            $participants = DB::table('group_exchange_participants')->where('group_exchange_id', $id);
            $this->assertSame(2, (clone $participants)->where('confirmed', 1)->count(), 'unchanged terms preserve confirmation');

            $this->apiPut("/v2/group-exchanges/{$id}", $change)->assertStatus(200);
            $this->assertSame(2, (clone $participants)->where('confirmed', 0)->whereNull('confirmed_at')->count());
            $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertStatus(400);
            $this->assertSame(0.0, (float) DB::table('users')->where('id', $provider->id)->value('balance'));
            $this->assertSame(10.0, (float) DB::table('users')->where('id', $receiver->id)->value('balance'));

            // A draft again, so everyone is told before they are asked about the new hours.
            $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);
            foreach ([$provider, $receiver] as $member) {
                Sanctum::actingAs($member, ['*']);
                $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => app(\App\Services\GroupExchangeService::class)->get($id)['terms_token']])->assertStatus(200);
            }
            Sanctum::actingAs($organizer, ['*']);
            $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertStatus(200);
            $hours = (float) ($change['total_hours'] ?? 6);
            $this->assertSame($hours, (float) DB::table('users')->where('id', $provider->id)->value('balance'));
            $this->assertSame(10 - $hours, (float) DB::table('users')->where('id', $receiver->id)->value('balance'));
        }
    }

    public function test_complete_blocked_until_all_confirmed(): void
    {
        $organizer = $this->authenticatedUser();
        $provider  = $this->makeUser(0);
        $receiver  = $this->makeUser(10);

        $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);

        // Only the provider confirms.
        Sanctum::actingAs($provider, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => app(\App\Services\GroupExchangeService::class)->get($id)['terms_token']])->assertStatus(200);

        Sanctum::actingAs($organizer, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertStatus(400);

        // No money moved.
        $this->assertEqualsWithDelta(0, (float) DB::table('users')->where('id', $provider->id)->value('balance'), 0.001);
        $this->assertEqualsWithDelta(10, (float) DB::table('users')->where('id', $receiver->id)->value('balance'), 0.001);
    }

    public function test_terminal_exchange_keeps_participants_when_removal_is_requested(): void
    {
        foreach (['completed', 'cancelled'] as $status) {
            $organizer = $this->authenticatedUser();
            $provider = $this->makeUser();
            $receiver = $this->makeUser(10);
            $id = $this->createExchange($organizer, $provider, $receiver);
            DB::table('group_exchanges')->where('id', $id)->update(['status' => $status]);
            $before = DB::table('group_exchange_participants')->where('group_exchange_id', $id)->orderBy('id')->get()->toArray();

            $this->apiDelete("/v2/group-exchanges/{$id}/participants/{$provider->id}")->assertStatus(400);

            $this->assertEquals($before, DB::table('group_exchange_participants')->where('group_exchange_id', $id)->orderBy('id')->get()->toArray());
        }
    }

    public function test_confirmation_requires_an_exchange_awaiting_confirmation(): void
    {
        foreach (['draft', 'pending_participants', 'pending_broker', 'active', 'completed', 'cancelled', 'disputed'] as $status) {
            $organizer = $this->authenticatedUser();
            $provider = $this->makeUser();
            $receiver = $this->makeUser(10);
            $id = $this->createExchange($organizer, $provider, $receiver);
            DB::table('group_exchanges')->where('id', $id)->update(['status' => $status]);
            Sanctum::actingAs($provider, ['*']);
            $this->apiPost("/v2/group-exchanges/{$id}/confirm")->assertStatus(400);
            $participant = DB::table('group_exchange_participants')->where('group_exchange_id', $id)->where('user_id', $provider->id)->first();
            $this->assertSame(0, (int) $participant->confirmed, $status);
            $this->assertNull($participant->confirmed_at, $status);
        }
    }

    public function test_terminal_exchange_cannot_add_participants(): void
    {
        foreach (['completed', 'cancelled'] as $status) {
            $organizer = $this->authenticatedUser();
            $provider = $this->makeUser();
            $receiver = $this->makeUser(10);
            $extra = $this->makeUser();
            $id = $this->createExchange($organizer, $provider, $receiver);
            DB::table('group_exchanges')->where('id', $id)->update(['status' => $status]);

            $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $extra->id, 'role' => 'provider'])->assertStatus(400);

            $this->assertSame(2, DB::table('group_exchange_participants')->where('group_exchange_id', $id)->count());
        }
    }

    public function test_open_exchange_can_add_and_remove_participants_and_repeat_removal(): void
    {
        $organizer = $this->authenticatedUser();
        $provider = $this->makeUser();
        $receiver = $this->makeUser(10);
        $extra = $this->makeUser();
        $id = $this->createExchange($organizer, $provider, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $extra->id, 'role' => 'provider'])->assertStatus(200);
        $this->assertSame(3, DB::table('group_exchange_participants')->where('group_exchange_id', $id)->count());
        $this->apiDelete("/v2/group-exchanges/{$id}/participants/{$extra->id}")->assertStatus(200);
        $this->apiDelete("/v2/group-exchanges/{$id}/participants/{$extra->id}")->assertStatus(200);
        $this->assertSame(2, DB::table('group_exchange_participants')->where('group_exchange_id', $id)->count());
    }

    public function test_membership_changes_require_reconfirmation_but_retries_preserve_it(): void
    {
        foreach (['equal', 'weighted'] as $split) {
            foreach (['add', 'remove'] as $operation) {
                $organizer = $this->authenticatedUser();
                $provider = $this->makeUser();
                $receiver = $this->makeUser(10);
                $extra = $this->makeUser();
                $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);
                $this->apiPut("/v2/group-exchanges/{$id}", ['split_type' => $split])->assertStatus(200);
                if ($operation === 'remove') {
                    $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $extra->id, 'role' => 'provider'])->assertStatus(200);
                }
                $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);
                foreach ($operation === 'remove' ? [$provider, $receiver, $extra] : [$provider, $receiver] as $member) {
                    Sanctum::actingAs($member, ['*']);
                    $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => app(\App\Services\GroupExchangeService::class)->get($id)['terms_token']])->assertStatus(200);
                }
                $reviewedToken = app(\App\Services\GroupExchangeService::class)->get($id)['terms_token'];
                Sanctum::actingAs($organizer, ['*']);
                if ($operation === 'add') {
                    $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $extra->id, 'role' => 'provider'])->assertStatus(200);
                } else {
                    $this->apiDelete("/v2/group-exchanges/{$id}/participants/{$extra->id}")->assertStatus(200);
                }
                $participants = DB::table('group_exchange_participants')->where('group_exchange_id', $id);
                $remaining = $operation === 'add' ? [$provider, $receiver, $extra] : [$provider, $receiver];
                Sanctum::actingAs($receiver, ['*']);
                $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => $reviewedToken])->assertStatus(409);
                Sanctum::actingAs($organizer, ['*']);
                $this->assertSame(count($remaining), (clone $participants)->where('confirmed', 0)->whereNull('confirmed_at')->count());
                $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertStatus(400);
                $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);
                foreach ($remaining as $member) {
                    Sanctum::actingAs($member, ['*']);
                    $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => app(\App\Services\GroupExchangeService::class)->get($id)['terms_token']])->assertStatus(200);
                }
                Sanctum::actingAs($organizer, ['*']);
                if ($operation === 'add') {
                    $this->apiPost("/v2/group-exchanges/{$id}/participants", ['user_id' => $extra->id, 'role' => 'provider'])->assertStatus(400);
                } else {
                    $this->apiDelete("/v2/group-exchanges/{$id}/participants/{$extra->id}")->assertStatus(200);
                }
                $this->assertSame(count($remaining), (clone $participants)->where('confirmed', 1)->count());
                $this->apiPost("/v2/group-exchanges/{$id}/complete")->assertStatus(200);
                $this->assertSame($operation === 'add' ? 3.0 : 6.0, (float) DB::table('users')->where('id', $provider->id)->value('balance'));
                $this->assertSame(4.0, (float) DB::table('users')->where('id', $receiver->id)->value('balance'));
                $this->assertSame($operation === 'add' ? 3.0 : 0.0, (float) DB::table('users')->where('id', $extra->id)->value('balance'));
            }
        }
    }

    /**
     * Create an equal-split exchange as the organizer with one provider + one
     * receiver, returning its id.
     */
    private function createExchange(User $organizer, User $provider, User $receiver, float $totalHours = 5.0): int
    {
        Sanctum::actingAs($organizer, ['*']);

        $create = $this->apiPost('/v2/group-exchanges', [
            'title'        => 'Barn raising',
            'total_hours'  => $totalHours,
            'split_type'   => 'equal',
            'participants' => [
                ['user_id' => $provider->id, 'role' => 'provider'],
                ['user_id' => $receiver->id, 'role' => 'receiver'],
            ],
        ]);

        $create->assertStatus(201);

        return (int) $create->json('data.id');
    }

    public function test_confirmation_requires_the_terms_that_were_reviewed(): void
    {
        foreach ([['total_hours' => 8], ['split_type' => 'weighted']] as $change) {
            $organizer = $this->authenticatedUser();
            $provider = $this->makeUser(0);
            $receiver = $this->makeUser(10);
            $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);
            $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);
            Sanctum::actingAs($receiver, ['*']);
            $seen = $this->apiGet("/v2/group-exchanges/{$id}")->assertStatus(200)->json('data.terms_token');
            Sanctum::actingAs($organizer, ['*']);
            $this->apiPut("/v2/group-exchanges/{$id}", $change)->assertStatus(200);
            Sanctum::actingAs($receiver, ['*']);
            $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => $seen])->assertStatus(409)->assertJsonPath('errors.0.code', 'TERMS_CHANGED');
            $this->assertSame(0, (int) DB::table('group_exchange_participants')->where('group_exchange_id', $id)->where('user_id', $receiver->id)->value('confirmed'));
            $fresh = $this->apiGet("/v2/group-exchanges/{$id}")->assertStatus(200)->json('data.terms_token');
            $this->assertNotSame($seen, $fresh);
            Sanctum::actingAs($organizer, ['*']);
            $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);
            Sanctum::actingAs($receiver, ['*']);
            $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => $fresh])->assertStatus(200);
        }
    }

    public function test_confirmation_without_a_terms_token_is_accepted_from_an_older_client(): void
    {
        $organizer = $this->authenticatedUser();
        $provider = $this->makeUser(0);
        $receiver = $this->makeUser(10);
        $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);

        // The live Play Store app (build 12 / 1.6.0) sends no terms_token at all.
        // A client that cannot send one must still be able to confirm; the stale-terms
        // protection lives in rejecting a MISMATCHED token, not a missing one.
        Sanctum::actingAs($receiver, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm")->assertStatus(200);

        $this->assertSame(1, (int) DB::table('group_exchange_participants')
            ->where('group_exchange_id', $id)->where('user_id', $receiver->id)->value('confirmed'));
    }

    public function test_confirmation_with_a_blank_terms_token_is_treated_as_an_older_client(): void
    {
        $organizer = $this->authenticatedUser();
        $provider = $this->makeUser(0);
        $receiver = $this->makeUser(10);
        $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);

        Sanctum::actingAs($receiver, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => ''])->assertStatus(200);

        $this->assertSame(1, (int) DB::table('group_exchange_participants')
            ->where('group_exchange_id', $id)->where('user_id', $receiver->id)->value('confirmed'));
    }

    public function test_confirmation_with_a_wrong_terms_token_is_still_refused(): void
    {
        $organizer = $this->authenticatedUser();
        $provider = $this->makeUser(0);
        $receiver = $this->makeUser(10);
        $id = $this->createExchange($organizer, $provider, $receiver, totalHours: 6);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertStatus(200);

        Sanctum::actingAs($receiver, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => str_repeat('a', 64)])
            ->assertStatus(409)->assertJsonPath('errors.0.code', 'TERMS_CHANGED');

        $this->assertSame(0, (int) DB::table('group_exchange_participants')
            ->where('group_exchange_id', $id)->where('user_id', $receiver->id)->value('confirmed'));
    }

    /**
     * The list gave no sign of what needed doing: a member had to open every exchange to find the
     * one waiting for them.
     */
    public function test_index_says_who_has_confirmed_and_whether_the_viewer_still_has_to(): void
    {
        $organizer = $this->authenticatedUser();
        $provider = $this->makeUser();
        $receiver = $this->makeUser(20);
        $id = $this->createExchange($organizer, $provider, $receiver);

        Sanctum::actingAs($provider, ['*']);
        $row = $this->apiGet('/v2/group-exchanges')->assertOk()->json('data.0');
        $this->assertSame(0, $row['confirmed_count']);
        $this->assertFalse($row['needs_my_confirmation'], 'A draft asks nobody to confirm.');

        Sanctum::actingAs($organizer, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();
        $this->assertFalse(
            $this->apiGet('/v2/group-exchanges')->json('data.0.needs_my_confirmation'),
            'The organiser is not taking part in this one.',
        );

        Sanctum::actingAs($provider, ['*']);
        $this->assertTrue($this->apiGet('/v2/group-exchanges')->json('data.0.needs_my_confirmation'));
        $this->apiPost("/v2/group-exchanges/{$id}/confirm")->assertOk();
        $row = $this->apiGet('/v2/group-exchanges')->json('data.0');
        $this->assertSame(1, $row['confirmed_count']);
        $this->assertFalse($row['needs_my_confirmation']);
    }

    /** A confirmation whose answer was lost is sent again. It was told it had failed. */
    public function test_confirming_again_is_accepted_but_never_with_the_wrong_terms(): void
    {
        $organizer = $this->authenticatedUser();
        $provider = $this->makeUser();
        $receiver = $this->makeUser(20);
        $id = $this->createExchange($organizer, $provider, $receiver);
        $this->apiPost("/v2/group-exchanges/{$id}/start")->assertOk();

        Sanctum::actingAs($provider, ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm")->assertOk();
        $first = DB::table('group_exchange_participants')
            ->where('group_exchange_id', $id)->where('user_id', $provider->id)->value('confirmed_at');
        $this->apiPost("/v2/group-exchanges/{$id}/confirm")->assertOk();
        $this->assertSame($first, DB::table('group_exchange_participants')
            ->where('group_exchange_id', $id)->where('user_id', $provider->id)->value('confirmed_at'));

        $this->apiPost("/v2/group-exchanges/{$id}/confirm", ['terms_token' => str_repeat('0', 64)])->assertStatus(409);
        Sanctum::actingAs($this->makeUser(), ['*']);
        $this->apiPost("/v2/group-exchanges/{$id}/confirm")->assertStatus(403);
    }

    /**
     * Someone suspended between being picked and Create being pressed gave a server error. The answer
     * is the same for any account that cannot take part, so it cannot be used to look people up.
     */
    public function test_creating_with_someone_who_cannot_take_part_says_so(): void
    {
        $organizer = $this->authenticatedUser();
        $suspended = $this->makeUser();
        DB::table('users')->where('id', $suspended->id)->update(['status' => 'suspended']);
        $before = DB::table('group_exchanges')->count();

        $messages = [];
        foreach ([$suspended->id, 999999999] as $personId) {
            $response = $this->apiPost('/v2/group-exchanges', [
                'title' => 'Garden day',
                'split_type' => 'equal',
                'total_hours' => 2,
                'participants' => [
                    ['user_id' => $organizer->id, 'role' => 'provider'],
                    ['user_id' => $personId, 'role' => 'receiver'],
                ],
            ])->assertStatus(422);
            $this->assertSame('PARTICIPANT_UNAVAILABLE', $response->json('errors.0.code'));
            $messages[] = $response->json('errors.0.message');
        }
        $this->assertSame($messages[0], $messages[1]);
        $this->assertLessThan(200, mb_strlen($messages[0]), 'The phone drops a longer message.');
        $this->assertSame($before, DB::table('group_exchanges')->count());
    }
}
