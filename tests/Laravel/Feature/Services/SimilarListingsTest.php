<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Services;

use App\Models\User;
use App\Services\CollaborativeFilteringService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * "Members who saved this also saved that", which the Recommended order of
 * offers and requests uses for every listing a member has saved.
 *
 * The nightly job saves its listing lists under a MEMBER's number. This
 * calculation asked for them with a LISTING's number, so a member who had
 * saved listing 50 was shown what had been picked for member 50 (F-719).
 */
class SimilarListingsTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_saved_listing_does_not_bring_in_the_list_of_the_member_with_the_same_number(): void
    {
        $owner = $this->member();
        $saved = $this->listing($owner, 'Bicycle repair');
        $savedWithIt = $this->listing($owner, 'Puncture repair');
        $pickedForSomebodyElse = $this->listing($owner, 'Piano lessons');
        foreach ([$this->member(), $this->member()] as $member) {
            $this->save($member, $saved);
            $this->save($member, $savedWithIt);
        }

        // Last night's list for the member whose number is the saved listing's number.
        Cache::put("recs_listings_{$this->testTenantId}_{$saved}", [$pickedForSomebodyElse], 86400);

        $this->assertSame(
            [$savedWithIt],
            CollaborativeFilteringService::getSimilarListings($saved, $this->testTenantId, 10),
        );
    }

    protected function setUp(): void
    {
        parent::setUp();
        // Saves loaded by an earlier test in the same process.
        CollaborativeFilteringService::flushRequestCache();
    }

    protected function tearDown(): void
    {
        CollaborativeFilteringService::flushRequestCache();
        parent::tearDown();
    }

    private function member(): int
    {
        return (int) User::factory()->forTenant($this->testTenantId)->create()->id;
    }

    private function listing(int $owner, string $title): int
    {
        return (int) DB::table('listings')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $owner, 'title' => $title,
            'description' => $title, 'type' => 'offer', 'status' => 'active', 'created_at' => now(),
        ]);
    }

    private function save(int $member, int $listing): void
    {
        DB::table('listing_favorites')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $member, 'listing_id' => $listing,
        ]);
    }
}
