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
 * E-145 round 2, r2-federation-07 — on another community's member page, every
 * review written by someone from that member's own community came back with a
 * blank reviewer ({id: null, name: '', avatar: null}): the reviewer relation is
 * the tenant-scoped User model, so only reviewers from the VIEWER's community
 * resolved (probe T4).
 *
 * The fix creates no new rule about who may see a member. A reviewer from
 * another community is named — first name only, as everywhere across
 * communities (E-122) — only when they are visible under the rules the member
 * page itself applies (opted in, visible to other communities, onboarded,
 * active, in a partner community that shares profiles, no block between the
 * pair). Anyone else gets the label the page already uses for an anonymous
 * review, with no id and no picture.
 */
final class FederatedReviewerIsNamedOnlyWhenVisibleTest extends TestCase
{
    use DatabaseTransactions;
    use FederationIntegrationHarness;
    use SeedsInternalFederation;

    private int $partner;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        $this->partner = $this->seedPartnerTenant('E145 Review Partner');
        $this->seedPartnership($this->partner);
        $this->app->make(FederationFeatureService::class)->clearCache();
        TenantContext::setById($this->testTenantId);
    }

    public function test_a_visible_reviewer_from_the_members_community_is_named_by_first_name(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner);
        $reviewer = $this->seedFederatedUser($this->partner, [
            'first_name' => 'Rexzyx', 'last_name' => 'Surnamezyx', 'avatar_url' => '/uploads/e145-rex.jpg',
        ]);
        $this->seedReview($member, $reviewer, $this->partner);

        $row = $this->onlyReviewer($viewer, $member);

        self::assertSame('Rexzyx', $row['name']);
        self::assertSame((int) $reviewer->id, (int) $row['id']);
        self::assertSame('/uploads/e145-rex.jpg', $row['avatar']);
    }

    public function test_a_reviewer_who_never_joined_federation_is_not_named(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner);
        $reviewer = User::factory()->forTenant($this->partner)->create([
            'status' => 'active', 'is_approved' => true,
            'first_name' => 'Privatezyx', 'avatar_url' => '/uploads/e145-private.jpg',
        ]);
        $this->seedReview($member, $reviewer, $this->partner);

        $this->assertNeutral($this->onlyReviewer($viewer, $member), 'Privatezyx');
    }

    public function test_a_reviewer_hidden_from_other_communities_is_not_named(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner);
        $hidden = $this->seedFederatedUser($this->partner, ['first_name' => 'Hiddenzyx'], ['profile_visible_federated' => 0]);
        $this->seedReview($member, $hidden, $this->partner);

        $this->assertNeutral($this->onlyReviewer($viewer, $member), 'Hiddenzyx');
    }

    public function test_a_reviewer_who_has_not_onboarded_is_not_named(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner);
        $newcomer = $this->seedFederatedUser($this->partner, ['first_name' => 'Newzyx', 'onboarding_completed' => 0]);
        $this->seedReview($member, $newcomer, $this->partner);

        $this->assertNeutral($this->onlyReviewer($viewer, $member), 'Newzyx');
    }

    public function test_control_a_reviewer_from_the_viewers_own_community_is_still_named(): void
    {
        $viewer = $this->seedFederatedUser($this->testTenantId);
        $member = $this->seedFederatedUser($this->partner);
        $neighbour = $this->seedFederatedUser($this->testTenantId, ['first_name' => 'Halzyx']);
        $this->seedReview($member, $neighbour, $this->testTenantId);

        $row = $this->onlyReviewer($viewer, $member);
        self::assertSame('Halzyx', $row['name']);
        self::assertSame((int) $neighbour->id, (int) $row['id']);
    }

    /** @param array<string,mixed> $row */
    private function assertNeutral(array $row, string $firstName): void
    {
        self::assertSame(__('api.fed_review_anonymous'), $row['name']);
        self::assertNull($row['id']);
        self::assertNull($row['avatar']);
        self::assertStringNotContainsString($firstName, (string) json_encode($row));
    }

    /** @return array<string,mixed> */
    private function onlyReviewer(User $viewer, User $member): array
    {
        Sanctum::actingAs($viewer, ['*']);
        $res = $this->apiGet('/v2/federation/members/' . $member->id . '/reviews?tenant_id=' . $this->partner);
        $res->assertOk();
        $data = $res->json('data') ?? [];
        self::assertCount(1, $data, (string) $res->getContent());

        return $data[0]['reviewer'];
    }

    private function seedReview(User $member, User $reviewer, int $reviewerTenantId): void
    {
        DB::table('reviews')->insert([
            'tenant_id' => $reviewerTenantId,
            'reviewer_id' => $reviewer->id,
            'reviewer_tenant_id' => $reviewerTenantId,
            'receiver_id' => $member->id,
            'receiver_tenant_id' => $this->partner,
            'rating' => 5,
            'comment' => 'E145 reviewer naming',
            'review_type' => $reviewerTenantId === $this->partner ? 'local' : 'federated',
            'status' => 'approved',
            'created_at' => now(),
        ]);
    }
}
