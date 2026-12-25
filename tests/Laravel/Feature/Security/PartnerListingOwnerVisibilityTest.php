<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Security;

use App\Core\FederationApiMiddleware;
use App\Core\TenantContext;
use App\Http\Controllers\Api\FederationExternalWebhookController;
use App\Http\Controllers\Api\PartnerApi\PartnerV1Controller;
use App\Models\User;
use App\Services\FederationFeatureService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionMethod;
use Tests\Laravel\Concerns\EnablesExternalFederation;
use Tests\Laravel\Concerns\FederationIntegrationHarness;
use Tests\Laravel\TestCase;

/**
 * F-728 between communities: a partner community, or an outside partner, is not
 * shown a listing its own community would no longer show.
 */
class PartnerListingOwnerVisibilityTest extends TestCase
{
    use DatabaseTransactions;
    use EnablesExternalFederation;
    use FederationIntegrationHarness;

    protected function tearDown(): void
    {
        FederationApiMiddleware::reset();
        unset($_SERVER['HTTP_X_API_KEY']);
        parent::tearDown();
    }

    private function member(int $tenantId): User
    {
        $user = User::factory()->forTenant($tenantId)->create(['status' => 'active', 'is_approved' => true]);
        DB::table('federation_user_settings')->updateOrInsert(['user_id' => $user->id], [
            'federation_optin' => 1, 'profile_visible_federated' => 1, 'appear_in_federated_search' => 1, 'updated_at' => now(),
        ]);

        return $user;
    }

    private function listing(User $owner, array $data = []): int
    {
        return (int) DB::table('listings')->insertGetId($data + [
            'tenant_id' => $owner->tenant_id, 'user_id' => $owner->id, 'title' => 'Shared listing', 'description' => 'Shared.',
            'type' => 'offer', 'status' => 'active', 'federated_visibility' => 'listed', 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** @return array<string, array{string}> */
    public static function reasons(): array
    {
        return ['suspended' => ['suspended'], 'banned' => ['banned'], 'not approved' => ['unapproved']];
    }

    private function hide(string $reason, User $owner, int $listing): void
    {
        if ($reason === 'unapproved') {
            DB::table('listings')->where('id', $listing)->update(['moderation_status' => 'pending_review']);
        } else {
            DB::table('users')->where('id', $owner->id)->update(['status' => $reason]);
        }
    }

    #[DataProvider('reasons')]
    public function test_a_partner_community_is_not_shown_it(string $reason): void
    {
        [$owner, $listing, $other] = $this->partnerCommunity();
        $this->assertEqualsCanonicalizing([$listing, $other], $this->partnerPage());
        $this->assertSame([2, 2], $this->partnerCounts($owner->tenant_id));

        $this->hide($reason, $owner, $listing);

        $this->assertSame([$other], $this->partnerPage());
        $this->assertSame([1, 1], $this->partnerCounts($owner->tenant_id));
    }

    /** O-383. */
    public function test_a_partner_community_is_not_shown_a_suspended_members_event(): void
    {
        [$owner, , , ] = $this->partnerCommunity();
        DB::table('federation_partnerships')->where('partner_tenant_id', $owner->tenant_id)->update(['events_enabled' => 1]);
        $event = (int) DB::table('events')->insertGetId([
            'tenant_id' => $owner->tenant_id, 'user_id' => $owner->id, 'title' => 'Shared evening', 'description' => 'Shared.',
            'start_time' => now()->addDays(3), 'end_time' => now()->addDays(3)->addHour(), 'status' => 'active', 'federated_visibility' => 'listed',
            'occurrence_key' => 'o383-' . bin2hex(random_bytes(6)), 'created_at' => now(), 'updated_at' => now(),
        ]);
        $shown = fn (): array => array_map('intval', array_column($this->apiGet('/v2/federation/events')->assertOk()->json('data'), 'id'));
        $this->assertSame([$event], $shown());

        $this->hide('suspended', $owner, $event);

        $this->assertSame([], $shown());
    }

    public function test_a_partner_members_page_does_not_name_a_listing_that_is_not_approved(): void
    {
        [$owner, $listing] = $this->partnerCommunity();
        DB::table('users')->where('id', $owner->id)->update(['onboarding_completed' => 1]);
        DB::table('federation_partnerships')->where('partner_tenant_id', $owner->tenant_id)->update(['profiles_enabled' => 1]);
        $named = fn (): array => array_column($this->apiGet("/v2/federation/members/{$owner->id}")->assertOk()->json('data.listings'), 'id');
        $this->assertSame([$listing], $named());

        $this->hide('unapproved', $owner, $listing);

        $this->assertSame([], $named());
    }

    public function test_a_block_reaches_across_communities_both_ways(): void
    {
        [$owner, , $other, $viewer] = $this->partnerCommunity();
        foreach ([[$viewer, $owner], [$owner, $viewer]] as [$by, $whom]) {
            $block = DB::table('user_blocks')->insertGetId([
                'tenant_id' => $by->tenant_id, 'user_id' => $by->id, 'blocked_user_id' => $whom->id, 'created_at' => now(),
            ]);
            $this->assertSame([$other], $this->partnerPage());
            DB::table('user_blocks')->where('id', $block)->delete();
        }
    }

    #[DataProvider('reasons')]
    public function test_an_outside_partner_is_not_given_it(string $reason): void
    {
        $this->enableExternalFederation();
        $owner = $this->member($this->testTenantId);
        [$listing, $other] = [$this->listing($owner), $this->listing($this->member($this->testTenantId))];
        $key = $this->outsideKey();
        $partner = (object) ['id' => 1, 'allow_listing_search' => 1];

        $lists = function () use ($key, $partner): array {
            $this->useKey($key, '/api/v1/federation/listings');
            $v1 = $this->apiGet('/v1/federation/listings?per_page=100', ['X-API-Key' => $key])->assertOk();
            TenantContext::setById($this->testTenantId);
            $partnerApi = app(PartnerV1Controller::class)->listListings(Request::create('/', 'GET', ['per_page' => 100]))->getData(true);
            $answer = (new ReflectionMethod(FederationExternalWebhookController::class, 'handleListingsList'))
                ->invoke(app(FederationExternalWebhookController::class), [], $partner);

            return array_map(fn (array $rows): array => array_map('intval', array_column($rows, 'id')),
                [$v1->json('data'), $partnerApi['data'], $answer['listings']]);
        };
        foreach ($lists() as $ids) {
            $this->assertContains($listing, $ids);
        }

        $this->hide($reason, $owner, $listing);

        foreach ($lists() as $ids) {
            $this->assertNotContains($listing, $ids);
            $this->assertContains($other, $ids);
        }
        $this->useKey($key, "/api/v1/federation/listings/{$listing}");
        $this->apiGet("/v1/federation/listings/{$listing}", ['X-API-Key' => $key])->assertNotFound();
    }

    #[DataProvider('reasons')]
    public function test_the_rounded_total_for_an_outside_partner_leaves_it_out(string $reason): void
    {
        DB::table('listings')->where('tenant_id', $this->testTenantId)->update(['status' => 'closed']);
        $owner = $this->member($this->testTenantId);
        $listing = $this->listing($owner);
        $other = $this->member($this->testTenantId);
        for ($i = 0; $i < 9; $i++) {
            $this->listing($other);
        }
        TenantContext::setById($this->testTenantId);
        $total = fn (): int => app(PartnerV1Controller::class)->communityAggregates()->getData(true)['data']['active_listings_bucket'];
        $this->assertSame(10, $total());

        $this->hide($reason, $owner, $listing);

        $this->assertSame(0, $total());
    }

    /** @return array{User, int, int, User} */
    private function partnerCommunity(): array
    {
        $suffix = bin2hex(random_bytes(4));
        $partner = (int) DB::table('tenants')->insertGetId([
            'name' => "Partner {$suffix}", 'slug' => "partner-{$suffix}", 'is_active' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('federation_partnerships')->where('tenant_id', $this->testTenantId)->orWhere('partner_tenant_id', $this->testTenantId)->delete();
        DB::table('federation_partnerships')->insert([
            'tenant_id' => $this->testTenantId, 'partner_tenant_id' => $partner, 'status' => 'active', 'federation_level' => 4,
            'listings_enabled' => 1, 'canonical_pair' => min($this->testTenantId, $partner) . '-' . max($this->testTenantId, $partner),
            'requested_at' => now(), 'approved_at' => now(), 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->enableFederationForTenant($this->testTenantId);
        $this->enableFederationForTenant($partner);
        app(FederationFeatureService::class)->clearCache();
        TenantContext::setById($this->testTenantId);

        $owner = $this->member($partner);
        $viewer = $this->member($this->testTenantId);
        Sanctum::actingAs($viewer, ['*']);

        return [$owner, $this->listing($owner), $this->listing($this->member($partner)), $viewer];
    }

    /** @return array{int, int} the count in the list of partners, and on the partner's own page */
    private function partnerCounts(int $partner): array
    {
        $listed = collect($this->apiGet('/v2/federation/partners')->assertOk()->json('data'))->firstWhere('id', $partner);

        return [$listed['listing_count'], $this->apiGet("/v2/federation/partners/{$partner}")->assertOk()->json('data.listing_count')];
    }

    /** @return list<int> */
    private function partnerPage(): array
    {
        $answer = $this->apiGet('/v2/federation/listings')->assertOk();
        $ids = array_map('intval', array_column($answer->json('data'), 'id'));
        $this->assertSame(count($ids), $answer->json('meta.total_items'));

        return $ids;
    }

    private function outsideKey(): string
    {
        $key = 'f728-' . bin2hex(random_bytes(10));
        DB::table('federation_api_keys')->insert([
            'tenant_id' => $this->testTenantId, 'name' => 'F-728', 'key_hash' => hash('sha256', $key), 'key_prefix' => substr($key, 0, 8),
            'signing_enabled' => 0, 'platform_id' => 'f728', 'permissions' => json_encode(['listings:read']), 'rate_limit' => 100000,
            'status' => 'active', 'created_by' => 1, 'created_at' => now(), 'updated_at' => now(), 'hourly_request_count' => 0,
        ]);

        return $key;
    }

    private function useKey(string $key, string $uri): void
    {
        FederationApiMiddleware::reset();
        $_SERVER['HTTP_X_API_KEY'] = $key;
        $_SERVER['REQUEST_METHOD'] = 'GET';
        $_SERVER['REQUEST_URI'] = $uri;
        $_SERVER['REMOTE_ADDR'] = '127.0.0.1';
    }
}
