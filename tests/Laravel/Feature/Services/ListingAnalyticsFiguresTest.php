<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Services;

use App\Models\Listing;
use App\Models\User;
use App\Services\ListingAnalyticsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * The owner's "How it's doing" card must agree with itself (6 Dec 2026).
 *
 * It showed 35 views over a chart saying "No views yet", and Contacts could
 * only ever read 0 because nothing recorded a contact. Every figure now comes
 * from the underlying records; these tests pin each one against real rows.
 */
class ListingAnalyticsFiguresTest extends TestCase
{
    use DatabaseTransactions;

    private function makeListing(): array
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        $listing = Listing::factory()->forTenant($this->testTenantId)->create([
            'user_id' => $owner->id,
            'status' => 'active',
            // Stale cached counters that must NOT reach the card.
            'view_count' => 35,
            'save_count' => 9,
            'contact_count' => 0,
        ]);

        return [$owner, $listing];
    }

    private function logView(int $listingId, ?int $userId, string $ago): void
    {
        DB::table('listing_views')->insert([
            'tenant_id' => $this->testTenantId,
            'listing_id' => $listingId,
            'user_id' => $userId,
            'ip_hash' => $userId ? null : hash('sha256', $ago . $listingId),
            'viewed_at' => now()->modify($ago)->format('Y-m-d H:i:s'),
        ]);
    }

    public function test_views_come_from_the_logged_views_not_the_stale_counter(): void
    {
        [, $listing] = $this->makeListing();
        $a = User::factory()->forTenant($this->testTenantId)->create();
        $b = User::factory()->forTenant($this->testTenantId)->create();

        $this->logView($listing->id, $a->id, '-60 days');   // outside the chart window
        $this->logView($listing->id, $a->id, '-2 days');    // same person again
        $this->logView($listing->id, $b->id, '-10 days');   // the week before
        $this->logView($listing->id, null, '-1 day');       // anonymous

        $data = app(ListingAnalyticsService::class)->getAnalytics($listing->id, 30);

        $this->assertSame(4, $data['summary']['total_views'], 'total must equal logged views, not the counter of 35');
        $this->assertSame(3, $data['summary']['unique_viewers']);
        $this->assertSame(2, $data['summary']['views_last_7_days']);
        $this->assertSame(1, $data['summary']['views_previous_7_days']);
        $this->assertSame(100.0, (float) $data['summary']['views_trend_percent']);
        $this->assertSame(3, array_sum(array_column($data['views_over_time'], 'count')), 'the chart covers the last 30 days only');
    }

    public function test_saves_count_the_real_saved_rows_not_the_stale_counter(): void
    {
        [, $listing] = $this->makeListing();
        $a = User::factory()->forTenant($this->testTenantId)->create();
        $this->logView($listing->id, $a->id, '-1 day');
        DB::table('user_saved_listings')->insert([
            'user_id' => $a->id,
            'listing_id' => $listing->id,
            'tenant_id' => $this->testTenantId,
        ]);

        $data = app(ListingAnalyticsService::class)->getAnalytics($listing->id, 30);

        $this->assertSame(1, $data['summary']['total_saves'], 'saves must equal saved rows, not the counter of 9');
        $this->assertSame(100.0, (float) $data['summary']['save_rate']);
    }

    public function test_contacts_count_each_person_who_asked_for_an_exchange_or_messaged_about_the_listing_once(): void
    {
        [$owner, $listing] = $this->makeListing();
        $asker = User::factory()->forTenant($this->testTenantId)->create();
        $messager = User::factory()->forTenant($this->testTenantId)->create();
        foreach ([$asker, $messager] as $u) {
            $this->logView($listing->id, $u->id, '-3 days');
        }

        DB::table('exchange_requests')->insert([
            'tenant_id' => $this->testTenantId,
            'listing_id' => $listing->id,
            'requester_id' => $asker->id,
            'provider_id' => $owner->id,
            'proposed_hours' => 1,
            'status' => 'pending_provider',
            'created_at' => now()->subDays(2),
        ]);
        // The same person also messaged: still one contact.
        $base = ['tenant_id' => $this->testTenantId, 'listing_id' => $listing->id, 'body' => 'hello'];
        DB::table('messages')->insert($base + ['sender_id' => $asker->id, 'receiver_id' => $owner->id, 'created_at' => now()->subDay()]);
        DB::table('messages')->insert($base + ['sender_id' => $messager->id, 'receiver_id' => $owner->id, 'created_at' => now()->subDay()]);
        // The owner's own reply is not a contact.
        DB::table('messages')->insert($base + ['sender_id' => $owner->id, 'receiver_id' => $messager->id, 'created_at' => now()]);

        $data = app(ListingAnalyticsService::class)->getAnalytics($listing->id, 30);

        $this->assertSame(2, $data['summary']['total_contacts']);
        $this->assertSame(100.0, (float) $data['summary']['contact_rate']);
        $this->assertSame(2, array_sum(array_column($data['contacts_over_time'], 'count')));
        $types = array_column($data['contact_types'], 'count', 'contact_type');
        $this->assertSame(['exchange_request' => 1, 'message' => 2], $types);
    }

    public function test_an_unseen_listing_reports_zeros_without_dividing_by_zero(): void
    {
        [, $listing] = $this->makeListing();

        $data = app(ListingAnalyticsService::class)->getAnalytics($listing->id, 30);

        $this->assertSame(0, $data['summary']['total_views']);
        $this->assertSame(0, $data['summary']['total_saves']);
        $this->assertSame(0, $data['summary']['total_contacts']);
        $this->assertSame(0.0, (float) $data['summary']['contact_rate']);
        $this->assertSame([], $data['views_over_time']);
    }
}
