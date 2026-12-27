<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\Connection;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Feature tests for ConnectionsController — request, accept, decline, list.
 */
class ConnectionsControllerTest extends TestCase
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

    /** @param array<string, mixed> $overrides */
    private function member(array $overrides = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'location' => null, // searched as well as the name, so never a random one
            'status' => 'active',
            'is_approved' => true,
        ], $overrides));
    }

    private function connect(User $requester, User $receiver, string $status): void
    {
        Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => $status,
        ]);
    }

    // ------------------------------------------------------------------
    //  INDEX
    // ------------------------------------------------------------------

    public function test_index_returns_connections(): void
    {
        $user = $this->authenticatedUser();
        $other = User::factory()->forTenant($this->testTenantId)->create();

        Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $user->id,
            'receiver_id' => $other->id,
            'status' => 'accepted',
        ]);

        $response = $this->apiGet('/v2/connections');

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    /** People left out must not use up the page: it arrived empty and still said there was more. */
    public function test_index_pages_are_filled_with_people_it_can_show(): void
    {
        $me = $this->authenticatedUser();
        $older = [$this->member(), $this->member(), $this->member()];
        foreach ($older as $friend) {
            $this->connect($me, $friend, 'accepted');
        }
        $this->connect($me, $this->member(['status' => 'suspended']), 'accepted');
        $this->connect($this->member(['status' => 'suspended']), $me, 'accepted');

        $first = $this->apiGet('/v2/connections?per_page=2')->assertStatus(200);
        $this->assertSame([$older[2]->id, $older[1]->id], array_column(array_column($first->json('data'), 'user'), 'id'));
        $this->assertTrue($first->json('meta.has_more'));

        $second = $this->apiGet('/v2/connections?per_page=2&cursor=' . urlencode((string) $first->json('meta.cursor')));
        $this->assertSame([$older[0]->id], array_column(array_column($second->json('data'), 'user'), 'id'));
        $this->assertFalse($second->json('meta.has_more'));
    }

    /** Connections by the day they were made, across pages, with rows that have no such day or share one. */
    public function test_index_lists_the_newest_connection_first_across_pages(): void
    {
        $me = $this->authenticatedUser();
        $expected = [];
        foreach ([
            ['2026-01-05 10:00:00', '2026-12-20 09:00:00', 1], // asked long ago, accepted last
            ['2026-06-01 10:00:00', '2026-06-02 10:00:00', 3],
            ['2026-06-01 10:00:00', '2026-06-02 10:00:00', 2], // same second: the later request first
            ['2026-03-01 10:00:00', null, 4],
            [null, null, 5],
        ] as [$asked, $accepted, $place]) {
            $friend = $this->member();
            \Illuminate\Support\Facades\DB::table('connections')->insert([
                'tenant_id' => $this->testTenantId, 'requester_id' => $friend->id, 'receiver_id' => $me->id,
                'status' => 'accepted', 'created_at' => $asked, 'updated_at' => $accepted,
            ]);
            $expected[$place] = $friend->id;
        }
        ksort($expected);

        $seen = [];
        $cursor = null;
        for ($page = 0; $page < 5; $page++) {
            $response = $this->apiGet('/v2/connections?per_page=1' . ($cursor === null ? '' : '&cursor=' . urlencode($cursor)))->assertStatus(200);
            $seen = array_merge($seen, array_column(array_column($response->json('data'), 'user'), 'id'));
            $cursor = $response->json('meta.cursor');
        }

        $this->assertSame(array_values($expected), $seen);
        $this->assertNull($cursor);
    }

    public function test_index_finds_a_connection_by_name_without_showing_the_surname(): void
    {
        config(['names.members_find_by_surname' => true]);
        $me = $this->authenticatedUser();
        $asha = $this->member(['first_name' => 'Asha', 'last_name' => 'Quillfeather', 'name' => 'Asha Quillfeather']);
        $this->connect($me, $asha, 'accepted');
        $this->connect($this->member(['first_name' => 'Bruno', 'last_name' => 'Oakes', 'name' => 'Bruno Oakes']), $me, 'accepted');
        $this->connect($me, $this->member(['first_name' => 'Asha', 'last_name' => 'Waiting', 'name' => 'Asha Waiting']), 'pending');
        $this->member(['first_name' => 'Asha', 'last_name' => 'Stranger', 'name' => 'Asha Stranger']);

        foreach (['ash', 'Quillfea', 'asha quill', ' Asha '] as $typed) {
            $response = $this->apiGet('/v2/connections?search=' . urlencode($typed))->assertStatus(200);
            $this->assertSame([$asha->id], array_column(array_column($response->json('data'), 'user'), 'id'), $typed);
            $this->assertStringNotContainsString('Quillfeather', (string) $response->getContent());
        }
        // Not wildcards, and an empty search is no search.
        $this->assertCount(0, $this->apiGet('/v2/connections?search=%25')->json('data'));
        $this->assertCount(2, $this->apiGet('/v2/connections?search=')->json('data'));

        config(['names.members_find_by_surname' => false]);
        $this->assertCount(0, $this->apiGet('/v2/connections?search=Quillfea')->json('data'));
        $this->assertCount(1, $this->apiGet('/v2/connections?search=ash')->json('data'));
    }

    /** An organisation's first and last name belong to a contact person nobody is shown. */
    public function test_index_search_does_not_reveal_an_organisations_contact_person(): void
    {
        config(['names.members_find_by_surname' => true]);
        $me = $this->authenticatedUser();
        $org = $this->member([
            'profile_type' => 'organisation', 'organization_name' => 'Larkbridge Tool Library',
            'first_name' => 'Hidden', 'last_name' => 'Contact', 'name' => 'Hidden Contact',
        ]);
        $this->connect($me, $org, 'accepted');

        $this->assertCount(1, $this->apiGet('/v2/connections?search=tool')->json('data'));
        $this->assertCount(0, $this->apiGet('/v2/connections?search=Hidden')->json('data'));
        $this->assertCount(0, $this->apiGet('/v2/connections?search=Contact')->json('data'));
    }

    public function test_index_search_finds_people_by_place_only_where_their_place_is_shown(): void
    {
        $me = $this->authenticatedUser();
        $place = ['first_name' => 'Ash', 'location' => 'Quillbridge'];
        $this->connect($me, $this->member($place + ['privacy_profile' => 'connections']), 'accepted');
        $this->connect($me, $this->member($place), 'pending');
        $this->connect($me, $this->member($place + ['privacy_profile' => 'connections']), 'pending');

        $this->assertCount(1, $this->apiGet('/v2/connections?search=quillb')->json('data'));
        $this->assertCount(2, $this->apiGet('/v2/connections?status=pending_sent&search=ash')->json('data'));
        $sent = $this->apiGet('/v2/connections?status=pending_sent&search=quillb')->json('data');
        $this->assertSame(['Quillbridge'], array_column(array_column($sent, 'user'), 'location'));
    }

    /** It is listed by its first name, so that is what it is found by. */
    public function test_index_search_finds_an_organisation_that_gave_no_name(): void
    {
        config(['names.members_find_by_surname' => false]);
        $me = $this->authenticatedUser();
        $this->connect($me, $this->member([
            'profile_type' => 'organisation', 'organization_name' => null,
            'first_name' => 'Mairead', 'last_name' => 'Quillfeather',
        ]), 'accepted');

        $found = $this->apiGet('/v2/connections?search=maire')->json('data');
        $this->assertSame(['Mairead'], array_column(array_column($found, 'user'), 'name'));
        $this->assertCount(0, $this->apiGet('/v2/connections?search=Quillfea')->json('data'));
    }

    public function test_index_requires_authentication(): void
    {
        $response = $this->apiGet('/v2/connections');

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  PENDING COUNTS
    // ------------------------------------------------------------------

    public function test_pending_counts_returns_data(): void
    {
        $this->authenticatedUser();

        $response = $this->apiGet('/v2/connections/pending');

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    /**
     * 27 Dec 2026: the counts included people the lists leave out (a suspended
     * member, a registration waiting), so a tab could say 1 and open empty.
     */
    public function test_pending_counts_match_the_lists_they_count(): void
    {
        $me = $this->authenticatedUser();
        foreach ([[], ['status' => 'suspended'], ['is_approved' => false]] as $account) {
            $this->connect($this->member($account), $me, 'pending');
            $this->connect($me, $this->member($account), 'pending');
            $this->connect($this->member($account), $me, 'accepted');
        }

        $counts = $this->apiGet('/v2/connections/pending')->assertStatus(200)->json('data');

        $this->assertSame(['received' => 1, 'sent' => 1, 'total_friends' => 1], $counts);
        foreach (['pending_received', 'pending_sent', 'accepted'] as $status) {
            $this->assertCount(1, $this->apiGet("/v2/connections?status={$status}")->json('data'), $status);
        }
    }

    /** A broker sees suspended members, so one who also has a private profile is counted AND listed. */
    public function test_pending_counts_match_the_lists_for_a_broker_too(): void
    {
        $broker = $this->authenticatedUser(['role' => 'broker']);
        $this->connect($broker, $this->member([
            'status' => 'suspended', 'privacy_profile' => 'connections', 'bio' => 'Private words',
        ]), 'pending');

        $rows = $this->apiGet('/v2/connections?status=pending_sent')->json('data');
        $this->assertCount(1, $rows);
        $this->assertNull($rows[0]['user']['bio']);
        $this->assertSame(1, $this->apiGet('/v2/connections/pending')->json('data.sent'));
    }

    public function test_pending_counts_requires_authentication(): void
    {
        $response = $this->apiGet('/v2/connections/pending');

        $response->assertStatus(401);
    }

    // ------------------------------------------------------------------
    //  STATUS
    // ------------------------------------------------------------------

    public function test_status_returns_connection_status(): void
    {
        $user = $this->authenticatedUser();
        $other = User::factory()->forTenant($this->testTenantId)->create();

        $response = $this->apiGet("/v2/connections/status/{$other->id}");

        $response->assertStatus(200);
        $response->assertJsonStructure(['data']);
    }

    public function test_status_does_not_confirm_pending_or_unapproved_user_id(): void
    {
        $member = $this->authenticatedUser();

        foreach ([
            ['status' => 'pending', 'is_approved' => false],
            ['status' => 'active', 'is_approved' => false],
        ] as $state) {
            $other = User::factory()->forTenant($this->testTenantId)->create($state);
            $this->apiGet("/v2/connections/status/{$other->id}")
                ->assertStatus(404)
                ->assertJsonPath('errors.0.code', 'NOT_FOUND');

            $staff = User::factory()->forTenant($this->testTenantId)->create([
                'role' => 'coordinator', 'status' => 'active', 'is_approved' => true,
            ]);
            Sanctum::actingAs($staff, ['*']);
            $this->apiGet("/v2/connections/status/{$other->id}")
                ->assertStatus(200);
            Sanctum::actingAs($member, ['*']);
        }
    }

    public function test_status_requires_authentication(): void
    {
        $response = $this->apiGet('/v2/connections/status/1');

        $response->assertStatus(401);
    }

    public function test_status_with_self_returns_error(): void
    {
        // The route /v2/connections/status/me has a guard closure returning 422
        $this->authenticatedUser();

        $response = $this->apiGet('/v2/connections/status/me');

        $response->assertStatus(422);
    }

    // ------------------------------------------------------------------
    //  REQUEST (send connection)
    // ------------------------------------------------------------------

    public function test_can_send_connection_request(): void
    {
        $user = $this->authenticatedUser();
        $other = User::factory()->forTenant($this->testTenantId)->create();

        $response = $this->apiPost('/v2/connections/request', [
            'user_id' => $other->id,
        ]);

        $this->assertContains($response->getStatusCode(), [200, 201]);
    }

    public function test_unapproved_privileged_account_cannot_send_connection_request(): void
    {
        $sender = $this->authenticatedUser([
            'role' => 'admin', 'status' => 'active', 'is_approved' => false,
        ]);
        $recipient = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true,
        ]);

        $this->apiPost('/v2/connections/request', ['user_id' => $recipient->id])
            ->assertStatus(422);
        $this->assertDatabaseMissing('connections', [
            'requester_id' => $sender->id, 'receiver_id' => $recipient->id,
        ]);
    }

    public function test_cannot_connect_to_pending_or_unapproved_registrant_by_id(): void
    {
        $user = $this->authenticatedUser();

        foreach ([
            ['status' => 'pending', 'is_approved' => false],
            ['status' => 'active', 'is_approved' => false],
        ] as $state) {
            $other = User::factory()->forTenant($this->testTenantId)->create($state + [
                'privacy_profile' => 'public',
            ]);

            $this->apiPost('/v2/connections/request', ['user_id' => $other->id])
                ->assertStatus(422)
                ->assertJsonPath('errors.0.code', 'VALIDATION_ERROR');
            $this->assertDatabaseMissing('connections', [
                'requester_id' => $user->id,
                'receiver_id' => $other->id,
            ]);
        }
    }

    public function test_old_connection_rows_do_not_show_unapproved_partner_to_member(): void
    {
        $user = $this->authenticatedUser();
        foreach ([
            ['status' => 'pending', 'is_approved' => false],
            ['status' => 'active', 'is_approved' => false],
        ] as $state) {
            $other = User::factory()->forTenant($this->testTenantId)->create($state + [
                'first_name' => 'PendingSynthetic', 'privacy_profile' => 'public',
            ]);
            Connection::factory()->forTenant($this->testTenantId)->create([
                'requester_id' => $user->id,
                'receiver_id' => $other->id,
                'status' => 'pending',
            ]);
        }

        $response = $this->apiGet('/v2/connections?status=pending_sent');
        $response->assertStatus(200);
        $this->assertStringNotContainsString('PendingSynthetic', $response->getContent());
        $this->assertSame([], $response->json('data'));
    }

    public function test_pending_sent_list_keeps_approved_private_recipient_card(): void
    {
        $user = $this->authenticatedUser();
        $other = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true,
            'first_name' => 'ApprovedSynthetic',
            'privacy_profile' => 'connections',
        ]);
        Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $user->id,
            'receiver_id' => $other->id,
            'status' => 'pending',
        ]);

        $response = $this->apiGet('/v2/connections?status=pending_sent');
        $response->assertStatus(200);
        $response->assertJsonPath('data.0.user.first_name', 'ApprovedSynthetic');
        $response->assertJsonPath('data.0.user.bio', null);
    }

    public function test_send_request_requires_authentication(): void
    {
        $response = $this->apiPost('/v2/connections/request', [
            'user_id' => 1,
        ]);

        $response->assertStatus(401);
    }

    public function test_cannot_send_request_to_self(): void
    {
        $user = $this->authenticatedUser();

        $response = $this->apiPost('/v2/connections/request', [
            'user_id' => $user->id,
        ]);

        $response->assertStatus(400);
    }

    public function test_cannot_send_duplicate_request(): void
    {
        $user = $this->authenticatedUser();
        $other = User::factory()->forTenant($this->testTenantId)->create();

        Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $user->id,
            'receiver_id' => $other->id,
            'status' => 'pending',
        ]);

        $response = $this->apiPost('/v2/connections/request', [
            'user_id' => $other->id,
        ]);

        $response->assertStatus(409);
    }

    public function test_send_request_fails_without_user_id(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/connections/request', []);

        $this->assertContains($response->getStatusCode(), [400, 422]);
    }

    // ------------------------------------------------------------------
    //  ACCEPT
    // ------------------------------------------------------------------

    public function test_receiver_can_accept_request(): void
    {
        $requester = User::factory()->forTenant($this->testTenantId)->create();
        $receiver = $this->authenticatedUser();

        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => 'pending',
        ]);

        $response = $this->apiPost("/v2/connections/{$connection->id}/accept");

        $response->assertStatus(200);
        $response->assertJsonPath('data.status', 'connected');
        $this->apiGet("/v2/connections/status/{$requester->id}")
            ->assertOk()
            ->assertJsonPath('data.status', 'connected')
            ->assertJsonPath('data.connection_id', $connection->id);
        $accepted = $this->apiGet('/v2/connections?status=accepted')->assertOk();
        self::assertContains($requester->id, array_column(array_column($accepted->json('data'), 'user'), 'id'));
        $this->apiDelete("/v2/connections/{$connection->id}")->assertSuccessful();
        $this->apiGet("/v2/connections/status/{$requester->id}")
            ->assertOk()
            ->assertJsonPath('data.status', 'none');
        $remaining = $this->apiGet('/v2/connections?status=accepted')->assertOk();
        self::assertNotContains($requester->id, array_column(array_column($remaining->json('data'), 'user'), 'id'));
    }

    public function test_accept_requires_authentication(): void
    {
        $response = $this->apiPost('/v2/connections/1/accept');

        $response->assertStatus(401);
    }

    public function test_accept_nonexistent_connection_returns_404(): void
    {
        $this->authenticatedUser();

        $response = $this->apiPost('/v2/connections/999999/accept');

        $response->assertStatus(404);
    }

    public function test_non_receiver_cannot_accept_request(): void
    {
        $requester = User::factory()->forTenant($this->testTenantId)->create();
        $receiver = User::factory()->forTenant($this->testTenantId)->create();
        $stranger = $this->authenticatedUser();

        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => 'pending',
        ]);

        $response = $this->apiPost("/v2/connections/{$connection->id}/accept");

        $this->assertContains($response->getStatusCode(), [403, 404]);
    }

    public function test_receiver_can_decline_pending_request_once(): void
    {
        $requester = User::factory()->forTenant($this->testTenantId)->create();
        $receiver = $this->authenticatedUser();
        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => 'pending',
        ]);

        $this->apiPost("/v2/connections/{$connection->id}/decline")->assertNoContent();
        $this->assertDatabaseMissing('connections', ['id' => $connection->id]);
        $this->apiPost("/v2/connections/{$connection->id}/decline")->assertNotFound();
    }

    public function test_accepted_connection_cannot_be_declined(): void
    {
        $requester = User::factory()->forTenant($this->testTenantId)->create();
        $receiver = $this->authenticatedUser();
        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => 'accepted',
        ]);

        $this->apiPost("/v2/connections/{$connection->id}/decline")->assertConflict();
        $this->assertDatabaseHas('connections', ['id' => $connection->id, 'status' => 'accepted']);
    }

    // ------------------------------------------------------------------
    //  DESTROY
    // ------------------------------------------------------------------

    public function test_user_can_delete_own_connection(): void
    {
        $user = $this->authenticatedUser();
        $other = User::factory()->forTenant($this->testTenantId)->create();

        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $user->id,
            'receiver_id' => $other->id,
            'status' => 'accepted',
        ]);

        $response = $this->apiDelete("/v2/connections/{$connection->id}");

        $this->assertContains($response->getStatusCode(), [200, 204]);
    }

    public function test_pending_cancellation_cannot_delete_a_connection_accepted_before_the_delete_arrives(): void
    {
        $requester = $this->authenticatedUser();
        $receiver = User::factory()->forTenant($this->testTenantId)->create();
        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => 'accepted',
        ]);

        $this->apiDelete("/v2/connections/{$connection->id}", [
            'expected_status' => 'pending',
        ])->assertConflict()->assertJsonPath('errors.0.code', 'CONNECTION_STATE_CHANGED');

        $this->assertDatabaseHas('connections', [
            'id' => $connection->id,
            'status' => 'accepted',
        ]);
    }

    public function test_requester_can_cancel_only_the_pending_request_they_sent(): void
    {
        $requester = $this->authenticatedUser();
        $receiver = User::factory()->forTenant($this->testTenantId)->create();
        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => 'pending',
        ]);

        $this->apiDelete("/v2/connections/{$connection->id}", [
            'expected_status' => 'pending',
        ])->assertNoContent();

        $this->assertDatabaseMissing('connections', ['id' => $connection->id]);
    }

    public function test_receiver_cannot_bypass_decline_workflow_with_pending_cancel_contract(): void
    {
        $requester = User::factory()->forTenant($this->testTenantId)->create();
        $receiver = $this->authenticatedUser();
        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => 'pending',
        ]);

        $this->apiDelete("/v2/connections/{$connection->id}", [
            'expected_status' => 'pending',
        ])->assertConflict()->assertJsonPath('errors.0.code', 'CONNECTION_STATE_CHANGED');

        $this->assertDatabaseHas('connections', ['id' => $connection->id, 'status' => 'pending']);
    }

    public function test_accepted_disconnect_contract_refuses_a_pending_request(): void
    {
        $requester = $this->authenticatedUser();
        $receiver = User::factory()->forTenant($this->testTenantId)->create();
        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $requester->id,
            'receiver_id' => $receiver->id,
            'status' => 'pending',
        ]);

        $this->apiDelete("/v2/connections/{$connection->id}", [
            'expected_status' => 'accepted',
        ])->assertConflict()->assertJsonPath('errors.0.code', 'CONNECTION_STATE_CHANGED');

        $this->assertDatabaseHas('connections', ['id' => $connection->id, 'status' => 'pending']);
    }

    public function test_delete_rejects_an_unknown_expected_state(): void
    {
        $user = $this->authenticatedUser();
        $other = User::factory()->forTenant($this->testTenantId)->create();
        $connection = Connection::factory()->forTenant($this->testTenantId)->create([
            'requester_id' => $user->id,
            'receiver_id' => $other->id,
            'status' => 'accepted',
        ]);

        $this->apiDelete("/v2/connections/{$connection->id}", [
            'expected_status' => 'anything',
        ])->assertUnprocessable()->assertJsonPath('errors.0.field', 'expected_status');

        $this->assertDatabaseHas('connections', ['id' => $connection->id, 'status' => 'accepted']);
    }

    public function test_delete_requires_authentication(): void
    {
        $response = $this->apiDelete('/v2/connections/1');

        $response->assertStatus(401);
    }

    public function test_delete_nonexistent_connection_returns_404(): void
    {
        $this->authenticatedUser();

        $response = $this->apiDelete('/v2/connections/999999');

        $response->assertStatus(404);
    }

    // ------------------------------------------------------------------
    //  TENANT ISOLATION
    // ------------------------------------------------------------------

    public function test_cannot_delete_other_tenant_connection(): void
    {
        $this->authenticatedUser();
        $otherConnection = Connection::factory()->forTenant(999)->create([
            'status' => 'accepted',
        ]);

        $response = $this->apiDelete("/v2/connections/{$otherConnection->id}");

        $response->assertStatus(404);
    }
}
