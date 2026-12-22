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
 * F-670 (E-145 round 2, r2-federation-03) — a block between members of two
 * partner communities stopped messages, transfers and connection requests
 * (F-284), but the person on the other side of the block could still find the
 * member in the cross-community directory, search for them by first name and
 * open their profile and reviews (probe T9: profile 200 with bio). Inside one
 * community a block hides the profile in both directions (UserService).
 *
 * The federated directory, member page and member reviews now leave out a
 * member when either of the pair has blocked the other, using the same
 * cross-community rule as BlockUserService::isBlockedEitherAcrossCommunities()
 * (a row counts while it matches its blocker's current community). The member
 * page answers the same 404 as for any member the viewer may not see.
 */
final class F670CrossCommunityBlockHidesTheFederatedProfileTest extends TestCase
{
    use DatabaseTransactions;
    use FederationIntegrationHarness;
    use SeedsInternalFederation;

    private int $partner;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        $this->partner = $this->seedPartnerTenant('E145 Block Partner');
        $this->seedPartnership($this->partner);
        $this->app->make(FederationFeatureService::class)->clearCache();
        TenantContext::setById($this->testTenantId);
    }

    public function test_a_member_who_blocked_the_viewer_is_hidden_from_directory_search_profile_and_reviews(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $blocker = $this->seedFederatedUser($this->partner, ['first_name' => 'Blockzyx', 'bio' => 'E145 blocker bio']);
        $control = $this->seedFederatedUser($this->partner, ['first_name' => 'Openzyx']);
        $this->seedReview($blocker);
        $this->block($this->partner, $blocker, $viewer);

        Sanctum::actingAs($viewer, ['*']);
        $this->assertHiddenFromViewer($blocker, 'Blockzyx');

        // Control: an unblocked member of the same community stays visible.
        self::assertContains((int) $control->id, $this->directoryIds(), 'an unblocked member must still be listed');
        $this->apiGet('/v2/federation/members/' . $control->id . '?tenant_id=' . $this->partner)->assertOk();
    }

    public function test_a_member_the_viewer_blocked_is_hidden_from_the_viewer_too(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $blocked = $this->seedFederatedUser($this->partner, ['first_name' => 'Blockedzyx']);
        $this->seedReview($blocked);
        $this->block($this->testTenantId, $viewer, $blocked);

        Sanctum::actingAs($viewer, ['*']);
        $this->assertHiddenFromViewer($blocked, 'Blockedzyx');
    }

    public function test_a_block_row_left_behind_by_a_community_move_stays_inert(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner, ['first_name' => 'Movedzyx']);
        $this->seedReview($member);
        // The row carries a community the blocker no longer belongs to, so
        // isBlockedEitherAcrossCommunities() does not honour it (F-285).
        $this->block($this->testTenantId, $member, $viewer);

        Sanctum::actingAs($viewer, ['*']);
        self::assertContains((int) $member->id, $this->directoryIds());
        $this->apiGet('/v2/federation/members/' . $member->id . '?tenant_id=' . $this->partner)->assertOk();
        $reviews = $this->apiGet('/v2/federation/members/' . $member->id . '/reviews?tenant_id=' . $this->partner);
        $reviews->assertOk();
        self::assertCount(1, $reviews->json('data'), 'the reviews are shown when no block applies');
    }

    private function assertHiddenFromViewer(User $member, string $firstName): void
    {
        self::assertNotContains((int) $member->id, $this->directoryIds(), 'the directory must not list the member');

        $search = $this->apiGet('/v2/federation/members?q=' . $firstName);
        $search->assertOk();
        self::assertSame([], array_map(fn ($r) => (int) ($r['id'] ?? 0), $search->json('data') ?? []),
            'a search for their first name must find nothing');

        $page = $this->apiGet('/v2/federation/members/' . $member->id . '?tenant_id=' . $this->partner);
        $page->assertStatus(404);
        self::assertSame('MEMBER_NOT_FOUND', $page->json('errors.0.code'));

        $reviews = $this->apiGet('/v2/federation/members/' . $member->id . '/reviews?tenant_id=' . $this->partner);
        $reviews->assertOk();
        self::assertSame([], $reviews->json('data'), 'their reviews must not be shown');
    }

    /** @return list<int> */
    private function directoryIds(): array
    {
        $list = $this->apiGet('/v2/federation/members?per_page=100');
        $list->assertOk();

        return array_map(fn ($r) => (int) ($r['id'] ?? 0), $list->json('data') ?? []);
    }

    private function block(int $rowTenantId, User $blocker, User $blocked): void
    {
        DB::table('user_blocks')->insert([
            'tenant_id' => $rowTenantId,
            'user_id' => $blocker->id,
            'blocked_user_id' => $blocked->id,
            'created_at' => now(),
        ]);
    }

    private function seedReview(User $member): void
    {
        $reviewer = $this->seedFederatedUser($this->partner, ['first_name' => 'Reviewerzyx']);
        DB::table('reviews')->insert([
            'tenant_id' => $this->partner,
            'reviewer_id' => $reviewer->id,
            'reviewer_tenant_id' => $this->partner,
            'receiver_id' => $member->id,
            'receiver_tenant_id' => $this->partner,
            'rating' => 5,
            'comment' => 'E145 F670 review',
            'review_type' => 'local',
            'status' => 'approved',
            'created_at' => now(),
        ]);
    }
}
