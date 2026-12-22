<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\FederationFeatureService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\Concerns\FederationIntegrationHarness;
use Tests\Laravel\Feature\Security\E065\Concerns\SeedsInternalFederation;
use Tests\Laravel\TestCase;

/**
 * F-672 (E-145 round 2, r2-federation-05) — sibling paths of F-606.
 *
 * Owner rule, 28 Oct 2026: only members who have finished onboarding may be
 * seen from another community. F-606 applied it to the member list, profile,
 * reviews and counts, but a member of a partner community who knew the account
 * number could still send a not-yet-onboarded member a connection request or a
 * message, and the reply named them (probe T5b: connection 201, message 201
 * with data.receiver.name 'Newzyx'); the pending list named them too.
 *
 * Both write paths now answer as they do for a member who cannot be found, and
 * the connections list withholds the name and picture of a counterparty who
 * has not onboarded, as it already does for one who is not visible (F-351).
 * Every harm case has a control on an identical member who has onboarded.
 */
final class F672MembersWhoHaveNotOnboardedCannotBeContactedAcrossCommunitiesTest extends TestCase
{
    use DatabaseTransactions;
    use FederationIntegrationHarness;
    use SeedsInternalFederation;

    private int $partner;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        $this->partner = $this->seedPartnerTenant('E145 Onboarding Partner');
        $this->seedPartnership($this->partner);
        $this->app->make(FederationFeatureService::class)->clearCache();
        TenantContext::setById($this->testTenantId);
    }

    public function test_a_member_who_has_not_onboarded_cannot_be_sent_a_connection_request(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $newcomer = $this->seedFederatedUser($this->partner, ['first_name' => 'Newzyx', 'onboarding_completed' => 0]);
        $onboarded = $this->seedFederatedUser($this->partner, ['first_name' => 'Donezyx', 'onboarding_completed' => 1]);

        Sanctum::actingAs($viewer, ['*']);
        $res = $this->apiPost('/v2/federation/connections', [
            'receiver_id' => $newcomer->id,
            'receiver_tenant_id' => $this->partner,
        ]);

        $res->assertStatus(400);
        self::assertSame('CONNECTION_ERROR', $res->json('errors.0.code'), (string) $res->getContent());
        self::assertSame(__('api.cannot_send_request_to_user'), $res->json('errors.0.message'));
        self::assertSame(0, (int) DB::table('federation_connections')->where('receiver_user_id', $newcomer->id)->count());
        self::assertSame(0, (int) DB::table('notifications')->where('user_id', $newcomer->id)->count());

        // Control: the same request to an onboarded member goes through.
        $this->apiPost('/v2/federation/connections', [
            'receiver_id' => $onboarded->id,
            'receiver_tenant_id' => $this->partner,
        ])->assertStatus(201);
    }

    public function test_a_member_who_has_not_onboarded_cannot_be_messaged_and_is_not_named(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $newcomer = $this->seedFederatedUser($this->partner, ['first_name' => 'Newzyx', 'onboarding_completed' => 0]);
        $onboarded = $this->seedFederatedUser($this->partner, ['first_name' => 'Donezyx', 'onboarding_completed' => 1]);

        Sanctum::actingAs($viewer, ['*']);
        $res = $this->apiPost('/v2/federation/messages', [
            'receiver_id' => $newcomer->id,
            'receiver_tenant_id' => $this->partner,
            'body' => 'hello',
        ]);

        $res->assertStatus(404);
        self::assertSame('RECIPIENT_NOT_FOUND', $res->json('errors.0.code'), (string) $res->getContent());
        self::assertStringNotContainsString('Newzyx', (string) $res->getContent());
        self::assertSame(0, (int) DB::table('federation_messages')->where('receiver_user_id', $newcomer->id)->count());

        // Control: an onboarded member can be messaged.
        $this->apiPost('/v2/federation/messages', [
            'receiver_id' => $onboarded->id,
            'receiver_tenant_id' => $this->partner,
            'body' => 'hello',
        ])->assertStatus(201);
    }

    public function test_the_pending_list_does_not_name_a_member_who_has_not_onboarded(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $newcomer = $this->seedFederatedUser($this->partner, [
            'first_name' => 'Newzyx', 'onboarding_completed' => 0, 'avatar_url' => '/uploads/e145-newcomer.jpg',
        ]);
        $onboarded = $this->seedFederatedUser($this->partner, ['first_name' => 'Donezyx', 'onboarding_completed' => 1]);
        // Requests already on record (made before this fix) stay listed so the
        // sender can withdraw them; only the person's identity is withheld.
        $this->seedPendingRequest($viewer, $newcomer);
        $this->seedPendingRequest($viewer, $onboarded);

        Sanctum::actingAs($viewer, ['*']);
        $list = $this->apiGet('/v2/federation/connections?status=pending_sent');
        $list->assertOk();

        $byUser = [];
        foreach ($list->json('data') ?? [] as $row) {
            $byUser[(int) $row['user_id']] = $row;
        }
        self::assertArrayHasKey((int) $newcomer->id, $byUser, 'the pending request stays listed');
        self::assertSame(__('emails.common.fallback_someone'), $byUser[(int) $newcomer->id]['name']);
        self::assertNull($byUser[(int) $newcomer->id]['avatar_url']);
        self::assertStringNotContainsString('Newzyx', (string) $list->getContent());

        // Control: the onboarded member is still named.
        self::assertSame('Donezyx', $byUser[(int) $onboarded->id]['name']);
    }

    private function seedPendingRequest(User $from, User $to): void
    {
        DB::table('federation_connections')->insert([
            'requester_user_id' => $from->id,
            'requester_tenant_id' => (int) $from->tenant_id,
            'receiver_user_id' => $to->id,
            'receiver_tenant_id' => (int) $to->tenant_id,
            'status' => 'pending',
            'created_at' => now(),
        ]);
    }
}
