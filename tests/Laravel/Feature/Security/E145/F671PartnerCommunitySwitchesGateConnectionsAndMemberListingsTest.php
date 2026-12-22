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
 * F-671 (E-145 round 2, r2-federation-04) — sibling paths the F-156 fix did
 * not reach. A partner community's OWN federation switches were honoured by
 * search, the member page, messages and transfers, but:
 *
 *  - with the partner's 'profiles' switch off, a member there could still be
 *    sent a connection request (bell, push and email), and was then named in
 *    the sender's pending list (probe T5a: 201, one bell row, name 'Offzyx');
 *  - with the partner's 'listings' switch off, the listings page hid their
 *    listings but each member page still listed them (probe T11).
 *
 * A connection request now needs the partner community to allow 'profiles'
 * (through the same partner gate as F-156, which includes the billing pause),
 * and the member page lists listings only while both communities allow
 * 'listings', as the listings page requires.
 */
final class F671PartnerCommunitySwitchesGateConnectionsAndMemberListingsTest extends TestCase
{
    use DatabaseTransactions;
    use FederationIntegrationHarness;
    use SeedsInternalFederation;

    private int $partner;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        $this->partner = $this->seedPartnerTenant('E145 Switch Partner');
        $this->seedPartnership($this->partner);
        $this->app->make(FederationFeatureService::class)->clearCache();
        TenantContext::setById($this->testTenantId);
    }

    public function test_no_connection_request_reaches_a_community_that_switched_profiles_off(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner, ['first_name' => 'Offzyx']);
        $this->switchFeature($this->partner, FederationFeatureService::TENANT_PROFILES_ENABLED, false);

        Sanctum::actingAs($viewer, ['*']);
        $res = $this->apiPost('/v2/federation/connections', [
            'receiver_id' => $member->id,
            'receiver_tenant_id' => $this->partner,
            'message' => 'hello',
        ]);

        $res->assertStatus(400);
        self::assertSame('CONNECTION_ERROR', $res->json('errors.0.code'), (string) $res->getContent());
        self::assertSame(__('api.cannot_send_request_to_user'), $res->json('errors.0.message'));
        self::assertSame(0, (int) DB::table('federation_connections')
            ->where('requester_user_id', $viewer->id)->where('receiver_user_id', $member->id)->count(),
            'no connection row may be written');
        self::assertSame(0, (int) DB::table('notifications')->where('user_id', $member->id)->count(),
            'the member must not be notified');

        $pending = $this->apiGet('/v2/federation/connections?status=pending_sent');
        $pending->assertOk();
        self::assertSame([], $pending->json('data'));
    }

    public function test_control_a_connection_request_still_works_while_profiles_are_on(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner);

        Sanctum::actingAs($viewer, ['*']);
        $this->apiPost('/v2/federation/connections', [
            'receiver_id' => $member->id,
            'receiver_tenant_id' => $this->partner,
        ])->assertStatus(201);
    }

    public function test_a_request_from_a_community_that_since_switched_profiles_off_cannot_be_accepted(): void
    {
        // Sent while the partner shared profiles; the partner then stopped.
        // Accepting would still create the connection and put a bell, a push
        // and an email in front of a member whose community hides them.
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $requester = $this->seedFederatedUser($this->partner, ['first_name' => 'Askzyx']);
        $connectionId = $this->seedPendingRequest($requester, $viewer);
        $this->switchFeature($this->partner, FederationFeatureService::TENANT_PROFILES_ENABLED, false);

        Sanctum::actingAs($viewer, ['*']);
        $res = $this->apiPost('/v2/federation/connections/' . $connectionId . '/accept', []);

        $res->assertStatus(400);
        self::assertSame('CONNECTION_ERROR', $res->json('errors.0.code'), (string) $res->getContent());
        self::assertSame('pending', (string) DB::table('federation_connections')->where('id', $connectionId)->value('status'),
            'the request must stay unaccepted');
        self::assertSame(0, (int) DB::table('notifications')->where('user_id', $requester->id)->count(),
            'the requester must not be notified');
    }

    public function test_control_a_request_can_be_accepted_while_profiles_are_on(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $requester = $this->seedFederatedUser($this->partner);
        $connectionId = $this->seedPendingRequest($requester, $viewer);

        Sanctum::actingAs($viewer, ['*']);
        $this->apiPost('/v2/federation/connections/' . $connectionId . '/accept', [])->assertOk();
        self::assertSame('accepted', (string) DB::table('federation_connections')->where('id', $connectionId)->value('status'));
    }

    public function test_the_member_page_does_not_list_listings_the_partner_stopped_sharing(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner, ['first_name' => 'Lisazyx']);
        $this->seedListing($member);

        Sanctum::actingAs($viewer, ['*']);
        self::assertSame(['E145 federated listing'], $this->memberPageListingTitles($member),
            'control: the listing is shown while sharing is on');

        $this->switchFeature($this->partner, FederationFeatureService::TENANT_LISTINGS_ENABLED, false);

        $listings = $this->apiGet('/v2/federation/listings?per_page=50');
        $listings->assertOk();
        self::assertNotContains('E145 federated listing', array_column($listings->json('data') ?? [], 'title'),
            'reference: the listings page already hides it');
        self::assertSame([], $this->memberPageListingTitles($member), 'the member page must hide it too');
    }

    public function test_the_member_page_does_not_list_listings_when_the_viewers_community_has_listings_off(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner);
        $this->seedListing($member);
        $this->switchFeature($this->testTenantId, FederationFeatureService::TENANT_LISTINGS_ENABLED, false);

        Sanctum::actingAs($viewer, ['*']);
        $this->apiGet('/v2/federation/listings?per_page=50')->assertStatus(403);
        self::assertSame([], $this->memberPageListingTitles($member));
    }

    /** @return list<string> */
    private function memberPageListingTitles(User $member): array
    {
        $this->app->make(FederationFeatureService::class)->clearCache();
        $page = $this->apiGet('/v2/federation/members/' . $member->id . '?tenant_id=' . $this->partner);
        $page->assertOk();

        return array_column($page->json('data.listings') ?? [], 'title');
    }

    private function switchFeature(int $tenantId, string $featureKey, bool $enabled): void
    {
        DB::table('federation_tenant_features')->updateOrInsert(
            ['tenant_id' => $tenantId, 'feature_key' => $featureKey],
            ['is_enabled' => $enabled ? 1 : 0, 'updated_at' => now()]
        );
        $this->app->make(FederationFeatureService::class)->clearCache();
    }

    private function seedPendingRequest(User $requester, User $receiver): int
    {
        return (int) DB::table('federation_connections')->insertGetId([
            'requester_user_id' => $requester->id,
            'requester_tenant_id' => $this->partner,
            'receiver_user_id' => $receiver->id,
            'receiver_tenant_id' => $this->testTenantId,
            'status' => 'pending',
            'created_at' => now(),
        ]);
    }

    private function seedListing(User $member): void
    {
        DB::table('listings')->insert([
            'tenant_id' => $this->partner,
            'user_id' => $member->id,
            'title' => 'E145 federated listing',
            'description' => 'd',
            'type' => 'offer',
            'status' => 'active',
            'federated_visibility' => 'listed',
            'moderation_status' => 'approved',
            'created_at' => now(),
        ]);
    }
}
