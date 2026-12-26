<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Reviews;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A member's rating is worked out from the reviews people can read. Until 26 Dec
 * 2026 the profile and the member directory also counted reviews still waiting
 * for a decision, turned down, or deleted by the person who wrote them, so a
 * profile could say "8 reviews" above a list of six.
 */
final class RatingCountsOnlyShownReviewsTest extends TestCase
{
    use DatabaseTransactions;

    private User $viewer;

    private User $member;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $where = ['latitude' => 51.5001, 'longitude' => -0.1201];
        $this->viewer = $this->user($where);
        $this->member = $this->user(['first_name' => 'Zebedee', 'latitude' => 51.5002, 'longitude' => -0.1202]);
        $this->review(5, 'approved');
        $this->review(4, 'approved');
        $this->review(1, 'pending');
        $this->review(1, 'rejected');
        $this->review(1, 'rejected', ['deleted_by_author_at' => now()]);
        Sanctum::actingAs($this->viewer, ['*']);
    }

    public function test_the_profile_counts_the_reviews_its_own_list_shows(): void
    {
        $id = (int) $this->member->id;
        $profile = $this->apiGet("/v2/users/{$id}")->assertOk();
        $list = $this->apiGet("/v2/reviews/user/{$id}")->assertOk();

        self::assertCount(2, $list->json('data'));
        self::assertSame(2, $profile->json('data.stats.reviews_count'));
        self::assertEquals(4.5, $profile->json('data.stats.average_rating'));
        self::assertEquals(4.5, $profile->json('data.rating'));
    }

    public function test_a_review_from_a_connected_community_counts_when_it_is_shown(): void
    {
        $elsewhere = User::factory()->forTenant(999)->create(['status' => 'active', 'is_approved' => true]);
        $shared = ['tenant_id' => 999, 'reviewer_id' => (int) $elsewhere->id, 'reviewer_tenant_id' => 999, 'receiver_tenant_id' => $this->testTenantId, 'review_type' => 'federated'];
        $this->review(3, 'approved', $shared + ['show_cross_tenant' => 1]);
        $this->review(1, 'approved', $shared + ['show_cross_tenant' => 0]);

        $id = (int) $this->member->id;
        self::assertCount(3, $this->apiGet("/v2/reviews/user/{$id}")->json('data'));
        $profile = $this->apiGet("/v2/users/{$id}")->assertOk();
        self::assertSame(3, $profile->json('data.stats.reviews_count'));
        self::assertEquals(4, $profile->json('data.rating'));
    }

    public function test_the_member_directory_and_nearby_list_show_the_same_rating(): void
    {
        foreach (['/v2/users?q=Zebedee&limit=50', '/v2/users?q=Zebedee&sort=rating&order=desc&limit=50', '/v2/members/nearby?lat=51.5&lon=-0.12&radius_km=5&limit=50'] as $uri) {
            $rows = $this->apiGet($uri)->assertOk()->json('data');
            $row = collect($rows)->firstWhere('id', (int) $this->member->id);
            self::assertNotNull($row, "$uri lists the member");
            self::assertEquals(4.5, (float) $row['rating'], $uri);
        }
    }

    public function test_a_listing_shows_the_same_rating_beside_its_author(): void
    {
        $listing = \App\Models\Listing::factory()->forTenant($this->testTenantId)->create(['user_id' => (int) $this->member->id, 'title' => 'Zebedee ladder loan', 'status' => 'active']);

        $one = $this->apiGet("/v2/listings/{$listing->id}")->assertOk();
        self::assertEquals(4.5, $one->json('data.author_rating'));
        self::assertSame(2, $one->json('data.author_reviews_count'));

        $rows = $this->apiGet("/v2/listings?user_id={$this->member->id}&per_page=50")->assertOk()->json('data');
        $row = collect($rows)->firstWhere('id', (int) $listing->id);
        self::assertNotNull($row, 'the list has the listing');
        self::assertEquals(4.5, $row['author_rating']);
    }

    /** @param array<string, mixed> $more */
    private function review(int $rating, string $status, array $more = []): void
    {
        DB::table('reviews')->insert($more + [
            'tenant_id' => $this->testTenantId, 'reviewer_id' => (int) $this->user()->id, 'receiver_id' => (int) $this->member->id,
            'receiver_tenant_id' => $this->testTenantId, 'rating' => $rating, 'comment' => 'Helpful', 'status' => $status, 'created_at' => now(),
        ]);
    }

    /** @param array<string, mixed> $attrs */
    private function user(array $attrs = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($attrs + ['status' => 'active', 'is_approved' => true, 'privacy_profile' => 'public', 'privacy_search' => 1]);
    }
}
