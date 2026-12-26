<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E162;

use App\Core\TenantContext;
use App\Events\MessageRead;
use App\Models\User;
use App\Services\BlockUserService;
use App\Services\FederationRealtimeService;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-754: opening an old conversation does not tell somebody on the other side
 * of a block, whichever of the two made it, that a message was read, live or
 * on a later visit. What they knew before the block stays, the reader's own
 * devices still hear it, and the read itself is still stored.
 */
final class F754ReadSignStopsAtABlockTest extends TestCase
{
    use DatabaseTransactions;

    private User $sender;

    private User $reader;

    private int $before;

    private int $after;

    protected function setUp(): void
    {
        parent::setUp();
        $this->app->instance('tenant.id', $this->testTenantId);
        [$this->sender, $this->reader] = [$this->member(), $this->member()];
        $this->before = $this->message($this->sender, $this->reader, ['is_read' => 1, 'read_at' => now()->subHour(), 'created_at' => now()->subHours(2)]);
        $this->after = $this->message($this->sender, $this->reader, ['created_at' => now()->subMinutes(30)]);
    }

    /** @return array<string, array{bool}> */
    public static function whoBlocks(): array
    {
        return ['the reader made the block' => [true], 'the sender made the block' => [false]];
    }

    /** @dataProvider whoBlocks */
    public function test_a_message_read_after_the_block_stays_unread_for_its_sender(bool $readerBlocks): void
    {
        $readerBlocks
            ? BlockUserService::block($this->reader->id, $this->sender->id)
            : BlockUserService::block($this->sender->id, $this->reader->id);
        Event::fake([MessageRead::class]);

        $this->as($this->reader)->apiGet("/v2/messages/{$this->sender->id}")->assertOk();

        Event::assertDispatched(MessageRead::class, fn (MessageRead $event): bool => $this->channels($event) === [$this->channel($this->reader)]);
        self::assertNotNull(DB::table('messages')->where('id', $this->after)->value('read_at'), 'the read is stored');
        self::assertSame([[true, true], [false, false]], $this->threadOf($this->sender, $this->reader), 'earlier read known, later one not');
        self::assertFalse($this->inboxOf($this->sender, $this->reader)['last_message']['is_read']);
        self::assertFalse($this->inboxOf($this->sender, $this->reader)['is_read']);
        self::assertNull($this->inboxOf($this->sender, $this->reader)['read_at']);

        self::assertSame([[true, true], [true, true]], $this->threadOf($this->reader, $this->sender), 'the reader sees their own state');
        self::assertSame(0, $this->inboxOf($this->reader, $this->sender)['unread_count']);

        $readerBlocks
            ? BlockUserService::unblock($this->reader->id, $this->sender->id)
            : BlockUserService::unblock($this->sender->id, $this->reader->id);
        self::assertSame([[true, true], [true, true]], $this->threadOf($this->sender, $this->reader), 'the rule ends with the block');
    }

    public function test_nothing_changes_without_a_block(): void
    {
        BlockUserService::block($this->reader->id, $this->member()->id);
        Event::fake([MessageRead::class]);

        $this->as($this->reader)->apiGet("/v2/messages/{$this->sender->id}")->assertOk();

        Event::assertDispatched(MessageRead::class, fn (MessageRead $event): bool => $this->channels($event) === [$this->channel($this->sender), $this->channel($this->reader)]);
        self::assertSame([[true, true], [true, true]], $this->threadOf($this->sender, $this->reader));
        self::assertTrue($this->inboxOf($this->sender, $this->reader)['last_message']['is_read']);
    }

    public function test_a_supporter_sees_no_later_read_across_their_own_block_either(): void
    {
        $supporter = $this->member();
        DB::table('account_relationships')->insert([
            'tenant_id' => $this->testTenantId, 'parent_user_id' => $supporter->id, 'child_user_id' => $this->sender->id,
            'relationship_type' => 'carer', 'status' => 'active',
            'permissions' => json_encode(['tiers' => ['activity' => 'assist', 'messages' => 'assist']]),
            'approved_at' => now(), 'message_access_granted_at' => now(), 'created_at' => now(), 'updated_at' => now(),
        ]);
        BlockUserService::block($this->reader->id, $supporter->id);
        $this->as($this->reader)->apiGet("/v2/messages/{$this->sender->id}")->assertOk();
        $base = "/v2/users/me/sub-accounts/{$this->sender->id}/messages";

        $row = collect($this->as($supporter)->apiGet("{$base}?purpose=check")->assertOk()->json('data.conversations'))->firstWhere('partner_id', $this->reader->id);
        self::assertFalse($row['last_message']['is_read']);
        self::assertFalse($row['is_read']);
        $items = $this->as($supporter)->apiGet("{$base}/{$this->reader->id}?purpose=check")->assertOk()->json('data.items');
        self::assertSame([[true, true], [false, false]], $this->signs($items));
    }

    public function test_no_live_sign_goes_to_another_community_across_a_block(): void
    {
        $pusher = $this->createMock(\Pusher\Pusher::class);
        $pusher->expects(self::exactly(2))->method('trigger');
        $kept = new \ReflectionProperty(FederationRealtimeService::class, 'pusherInstance');
        $was = $kept->getValue();
        $kept->setValue(null, $pusher);
        try {
            $send = fn (): bool => FederationRealtimeService::broadcastMessageRead($this->reader->id, $this->testTenantId, $this->sender->id, $this->testTenantId);
            self::assertTrue($send(), 'without a block');
            BlockUserService::block($this->sender->id, $this->reader->id);
            self::assertFalse($send(), 'across a block');
        } finally {
            $kept->setValue(null, $was);
        }
    }

    public function test_a_receipt_queued_by_the_previous_version_still_goes_out(): void
    {
        $event = (new \ReflectionClass(MessageRead::class))->newInstanceWithoutConstructor();
        foreach (['tenantId' => 4, 'readerId' => 5, 'senderId' => 9] as $name => $value) {
            (new \ReflectionProperty($event, $name))->setValue($event, $value);
        }

        self::assertSame(['private-tenant.4.user.9', 'private-tenant.4.user.5'], $this->channels($event));
    }

    /** @return list<array{bool, bool}> [is read, has a time], oldest first */
    private function threadOf(User $viewer, User $partner): array
    {
        return $this->signs($this->as($viewer)->apiGet("/v2/messages/{$partner->id}")->assertOk()->json('data'));
    }

    /** @return list<array{bool, bool}> */
    private function signs(array $items): array
    {
        return collect($items)->sortBy('id')->map(fn (array $m): array => [(bool) $m['is_read'], $m['read_at'] !== null])->values()->all();
    }

    /** @return array<string, mixed> */
    private function inboxOf(User $viewer, User $partner): array
    {
        return collect($this->as($viewer)->apiGet('/v2/messages')->assertOk()->json('data'))->firstWhere('partner_id', $partner->id);
    }

    /** @return list<string> */
    private function channels(MessageRead $event): array
    {
        return array_map(static fn (PrivateChannel $channel): string => $channel->name, $event->broadcastOn());
    }

    private function channel(User $user): string
    {
        return "private-tenant.{$this->testTenantId}.user.{$user->id}";
    }

    private function as(User $user): static
    {
        Sanctum::actingAs($user, ['*']);

        return $this;
    }

    private function message(User $from, User $to, array $with): int
    {
        return (int) DB::table('messages')->insertGetId($with + [
            'tenant_id' => $this->testTenantId, 'sender_id' => $from->id, 'receiver_id' => $to->id,
            'subject' => '', 'body' => 'Hello', 'is_read' => 0,
        ]);
    }

    private function member(): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(['role' => 'member', 'status' => 'active', 'is_approved' => true]);
        TenantContext::setById($this->testTenantId);

        return $user;
    }
}
