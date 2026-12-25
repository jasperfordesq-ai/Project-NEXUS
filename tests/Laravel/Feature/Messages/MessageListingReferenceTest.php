<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Messages;

use App\Core\TenantContext;
use App\Events\MessageSent;
use App\Models\User;
use App\Services\Matching\UnmetNeedsService;
use App\Services\MessageService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Both frontends and the phone app send `listing_id` when a conversation starts
 * from a listing, and until 25 Dec 2026 it was thrown away: the listing's owner
 * could not tell which listing "is this still available?" was about.
 */
final class MessageListingReferenceTest extends TestCase
{
    use DatabaseTransactions;

    private User $sender;
    private User $recipient;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->app->instance('tenant.id', $this->testTenantId);
        Event::fake([MessageSent::class]);
        $this->sender = $this->member();
        $this->recipient = $this->member();
        Sanctum::actingAs($this->sender, ['*']);
    }

    public function test_the_listing_is_saved_returned_and_sent_live(): void
    {
        $listing = $this->listing($this->recipient);

        $answer = $this->send($listing);

        $this->assertSame($listing, $answer['listing_id']);
        $this->assertSame($listing, (int) DB::table('messages')->where('id', $answer['id'])->value('listing_id'));
        Event::assertDispatched(MessageSent::class, static fn (MessageSent $event): bool => $event->broadcastWith()['message']['listing_id'] === $listing);
        Sanctum::actingAs($this->recipient, ['*']);
        $thread = $this->apiGet("/v2/messages/{$this->sender->id}")->assertOk()->json('data');
        $this->assertSame($listing, $thread[0]['listing_id']);
    }

    public function test_listings_that_may_be_recorded(): void
    {
        $allowed = [
            'the sender\'s own' => $this->listing($this->sender),
            'the sender\'s own, closed' => $this->listing($this->sender, ['status' => 'closed']),
            'the recipient\'s own, closed' => $this->listing($this->recipient, ['status' => 'closed']),
        ];
        foreach ($allowed as $what => $listing) {
            $this->assertSame($listing, $this->send($listing)['listing_id'], $what);
        }
        $this->assertSame($allowed['the sender\'s own'], $this->send((string) $allowed['the sender\'s own'])['listing_id'], 'sent as text, as a form does');
    }

    public function test_any_other_listing_is_ignored_and_the_message_still_goes(): void
    {
        $bystander = $this->member();
        $blocker = $this->member();
        DB::table('user_blocks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $blocker->id, 'blocked_user_id' => $this->sender->id]);
        $foreigner = User::factory()->forTenant(1)->create(['status' => 'active', 'is_approved' => true]);
        $refused = [
            'someone else\'s, public' => $this->listing($bystander),
            'someone else\'s, closed' => $this->listing($bystander, ['status' => 'closed']),
            'someone else\'s, held for review' => $this->listing($bystander, ['moderation_status' => 'pending_review']),
            'by a suspended member' => $this->listing($this->member('suspended')),
            'by a member who blocked the sender' => $this->listing($blocker),
            'in another community' => $this->listing($foreigner, ['tenant_id' => 1]),
            'no such listing' => 2147483600,
            'larger than the column' => 99999999999,
            'not a number' => 'abc',
            'a list' => [1, 2],
            'zero' => 0,
            'negative' => -5,
        ];
        foreach ($refused as $what => $listing) {
            $this->assertNull($this->send($listing)['listing_id'], $what);
        }
    }

    /**
     * Phones installed before 25 Dec 2026 send a MARKETPLACE item's number here
     * ("Ask to borrow"). A timebank listing with the same number belongs to
     * somebody unrelated: saving it took that member's unanswered request off
     * the coordinators' list, and copied a private message to brokers as being
     * about her high-risk listing.
     */
    public function test_a_number_that_happens_to_be_a_third_members_listing_touches_nothing_of_hers(): void
    {
        $request = $this->listing($this->member(), ['type' => 'request', 'created_at' => now()->subDays(60)]);
        DB::table('listing_risk_tags')->insert([
            'tenant_id' => $this->testTenantId, 'listing_id' => $request, 'risk_level' => 'high',
            'risk_category' => 'other', 'tagged_by' => $this->sender->id, 'created_at' => now(),
        ]);
        $isWaiting = fn (): bool => in_array($request, array_map(
            static fn (array $item): int => (int) $item['id'],
            app(UnmetNeedsService::class)->forTenant($this->testTenantId)['items'],
        ), true);
        $this->assertTrue($isWaiting(), 'the request waits for an answer to begin with');

        $answer = $this->send($request);

        $this->assertNull(DB::table('messages')->where('id', $answer['id'])->value('listing_id'));
        $this->assertTrue($isWaiting(), 'nobody has contacted her about it');
        Event::assertDispatched(MessageSent::class, static fn (MessageSent $event): bool => $event->message->listing_id === null);
    }

    public function test_a_photo_message_keeps_the_listing(): void
    {
        $listing = $this->listing($this->recipient);
        $photo = UploadedFile::fake()->image('table.jpg', 20, 20);

        $id = (int) $this->post('/api/v2/messages', [
            'recipient_id' => $this->recipient->id, 'body' => '', 'listing_id' => (string) $listing, 'attachments' => [$photo],
        ], $this->withTenantHeader(['Accept' => 'application/json']))->assertCreated()->json('data.id');

        $this->assertSame($listing, (int) DB::table('messages')->where('id', $id)->value('listing_id'));
    }

    public function test_a_voice_message_keeps_the_listing(): void
    {
        $listing = $this->listing($this->recipient);
        $voice = "message-media/{$this->testTenantId}/voice/voice_test_" . uniqid() . '.webm';
        $path = storage_path('app/private/' . $voice);
        if (! is_dir(dirname($path))) {
            mkdir(dirname($path), 0775, true);
        }
        file_put_contents($path, 'test voice bytes');

        try {
            $with = MessageService::sendVoice((int) $this->sender->id, (int) $this->recipient->id, $voice, 3, listingId: (string) $listing);
            $without = MessageService::sendVoice((int) $this->sender->id, (int) $this->recipient->id, $voice, 3);
        } finally {
            @unlink($path);
        }

        $this->assertSame($listing, $with['listing_id']);
        $this->assertNull($without['listing_id']);
    }

    /** @return array<string, mixed> */
    private function send(mixed $listingId): array
    {
        return $this->apiPost('/v2/messages', [
            'recipient_id' => $this->recipient->id, 'body' => 'Is this still available?', 'listing_id' => $listingId,
        ])->assertCreated()->json('data');
    }

    private function member(string $status = 'active'): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => $status, 'is_approved' => true]);
    }

    private function listing(User $owner, array $row = []): int
    {
        return (int) DB::table('listings')->insertGetId($row + [
            'tenant_id' => $this->testTenantId, 'user_id' => $owner->id, 'title' => 'Garden table', 'type' => 'offer',
            'status' => 'active', 'moderation_status' => 'approved', 'created_at' => now(),
        ]);
    }
}
