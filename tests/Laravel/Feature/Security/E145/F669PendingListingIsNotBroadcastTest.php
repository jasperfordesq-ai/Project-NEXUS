<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Events\ListingCreated;
use App\Models\Listing;
use App\Models\User;
use App\Services\ListingService;
use Illuminate\Broadcasting\BroadcastEvent;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Tests\Laravel\TestCase;

/**
 * F-669 (E-145 r2-federation-02) — a listing still waiting for a moderator is
 * not pushed live to every signed-in member.
 *
 * Before: ListingService::create() always fired ListingCreated, which
 * implements ShouldBroadcast on private-tenant.{T}.feed with the title, 200
 * characters of description and the author's name, and had no
 * broadcastWhen(). In a community that moderates new listings, a pending
 * listing reached every signed-in member's browser before any moderator saw
 * it. The feed listener already skipped such listings
 * (UpdateFeedOnListingCreated); the broadcast now applies the same rule.
 */
final class F669PendingListingIsNotBroadcastTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_listing_created_while_moderation_is_on_is_not_broadcast(): void
    {
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->testTenantId, 'setting_key' => 'general.listing_moderation_enabled'],
            ['setting_value' => '1', 'setting_type' => 'boolean']
        );
        $author = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        TenantContext::setById($this->testTenantId);
        $this->actingAs($author);
        $categoryId = (int) DB::table('categories')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'name' => 'F669 category',
            'slug' => 'f669-' . bin2hex(random_bytes(5)),
            'type' => 'listing',
        ]);

        $queue = Queue::fake();
        $listing = ListingService::create($author->id, [
            'title' => 'F669 pending listing title',
            'description' => 'F669 pending description a moderator has not seen',
            'type' => 'offer',
            'category_id' => $categoryId,
        ]);

        $this->assertSame('pending', $listing->status, 'Precondition: moderation is on, so the listing waits');
        $this->assertSame('pending_review', $listing->moderation_status);
        $this->assertCount(
            0,
            $queue->pushed(BroadcastEvent::class, fn ($job) => $job->event instanceof ListingCreated),
            'A listing waiting for a moderator was queued for broadcast to the community feed'
        );
    }

    /** @return array<string, array{0: ?string, 1: ?string, 2: bool}> */
    public static function listingStates(): array
    {
        return [
            'live (active, approved)' => ['active', 'approved', true],
            'live, no moderation status recorded' => ['active', null, true],
            'waiting (pending, pending_review)' => ['pending', 'pending_review', false],
            'active but awaiting review' => ['active', 'pending_review', false],
            'rejected' => ['active', 'rejected', false],
            'inactive' => ['inactive', 'approved', false],
        ];
    }

    /** @dataProvider listingStates */
    public function test_only_a_live_listing_is_broadcast(?string $status, ?string $moderationStatus, bool $broadcast): void
    {
        $author = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $listing = new Listing();
        $listing->forceFill([
            'id' => 669,
            'tenant_id' => $this->testTenantId,
            'user_id' => $author->id,
            'title' => 'F669 listing',
            'description' => 'F669 description',
            'type' => 'offer',
            'status' => $status,
            'moderation_status' => $moderationStatus,
        ]);

        $queue = Queue::fake();
        event(new ListingCreated($listing, $author, $this->testTenantId));
        $this->assertCount(
            $broadcast ? 1 : 0,
            $queue->pushed(BroadcastEvent::class, fn ($job) => $job->event instanceof ListingCreated)
        );
    }
}
