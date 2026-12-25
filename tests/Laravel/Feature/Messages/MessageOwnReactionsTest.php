<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Messages;

use App\Core\TenantContext;
use App\Events\MessageReaction;
use App\Models\User;
use App\Services\MessageService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A client can set the totals after its own reaction instead of adding one, and
 * a member still sees which reactions are theirs after reopening a thread.
 */
final class MessageOwnReactionsTest extends TestCase
{
    use DatabaseTransactions;

    private User $sender;
    private User $receiver;
    private int $messageId;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->app->instance('tenant.id', $this->testTenantId);
        Event::fake([MessageReaction::class]);
        $this->sender = $this->member();
        $this->receiver = $this->member();
        $this->messageId = $this->message();
    }

    public function test_the_toggle_answers_with_the_totals_the_live_event_carries(): void
    {
        $steps = [
            [$this->sender, '👍', 'added', ['👍' => 1], ['👍']],
            [$this->receiver, '👍', 'added', ['👍' => 2], ['👍']],
            [$this->receiver, '❤️', 'added', ['👍' => 2, '❤️' => 1], ['👍', '❤️']],
            [$this->receiver, '👍', 'removed', ['👍' => 1, '❤️' => 1], ['❤️']],
        ];
        foreach ($steps as [$member, $emoji, $action, $counts, $mine]) {
            $answer = $this->toggle($member, $emoji)->json('data');
            $this->assertSame([$action, $emoji, $this->messageId], [$answer['action'], $answer['emoji'], $answer['message_id']]);
            $this->assertEquals($counts, $answer['counts']);
            $this->assertSame($mine, $answer['my_reactions']);
            $event = Event::dispatched(MessageReaction::class)->last()[0];
            $this->assertSame($event->broadcastWith()['counts'], $answer['counts']);
        }
    }

    /**
     * The emoji column's collation holds 👍 😂 😮 😢 🙏 equal, so one member's 👍
     * and the other's 😂 were counted as two of the same.
     */
    public function test_different_emojis_of_two_members_are_counted_apart(): void
    {
        $this->toggle($this->sender, '👍');

        $answer = $this->toggle($this->receiver, '😂')->json('data');

        $this->assertEquals(['👍' => 1, '😂' => 1], $answer['counts']);
        $this->assertSame(['😂'], $answer['my_reactions']);
    }

    /**
     * Tapping 🙏 with a 👍 already there answered "removed 🙏" and took the 👍
     * away. The unique key cannot hold both, so the emoji just chosen replaces it.
     */
    public function test_a_second_emoji_is_added_not_taken_for_the_first(): void
    {
        $this->toggle($this->receiver, '👍');

        $answer = $this->toggle($this->receiver, '🙏')->json('data');

        $this->assertSame('added', $answer['action']);
        $this->assertSame(['🙏' => 1], $answer['counts']);
        $this->assertSame(['🙏'], $answer['my_reactions']);
        $stored = json_decode((string) DB::table('messages')->where('id', $this->messageId)->value('reactions'), true);
        $this->assertSame(['_users' => ["{$this->receiver->id}_🙏" => true], '🙏' => 1], $stored);
        $this->assertSame('removed', $this->toggle($this->receiver, '🙏')->json('data.action'));
    }

    public function test_no_reactions_left_is_an_object_not_a_list(): void
    {
        $this->toggle($this->sender, '👍');
        $body = $this->toggle($this->sender, '👍')->getContent();

        $this->assertStringContainsString('"counts":{}', $body);
        $this->assertStringContainsString('"my_reactions":[]', $body);
    }

    public function test_the_thread_tells_each_member_only_their_own(): void
    {
        $plain = $this->message();
        $this->toggle($this->sender, '👍');
        $this->toggle($this->receiver, '👍');
        $this->toggle($this->receiver, '❤️');

        foreach ([[$this->sender, $this->receiver, ['👍']], [$this->receiver, $this->sender, ['👍', '❤️']]] as [$viewer, $partner, $mine]) {
            Sanctum::actingAs($viewer, ['*']);
            $thread = array_column($this->apiGet("/v2/messages/{$partner->id}")->assertOk()->json('data'), null, 'id');
            $this->assertSame($mine, $thread[$this->messageId]['my_reactions']);
            $this->assertEquals(['👍' => 2, '❤️' => 1], $thread[$this->messageId]['reactions']);
            $this->assertSame([], $thread[$plain]['my_reactions']);
        }
    }

    /** A supporter reads a member's thread through this method, as that member. */
    public function test_reading_a_thread_on_a_members_behalf_does_not_say_which_reactions_are_theirs(): void
    {
        $this->toggle($this->receiver, '👍');

        $items = MessageService::getMessages((int) $this->sender->id, (int) $this->receiver->id)['items'];

        $this->assertArrayNotHasKey('my_reactions', $items[0]);
    }

    public function test_the_number_of_queries_does_not_grow_with_the_thread(): void
    {
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            MessageService::getMessages((int) $this->sender->id, (int) $this->receiver->id, ['with_my_reactions' => true]);
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $count(); // fills the per-process schema cache
        $one = $count();
        for ($i = 0; $i < 6; $i++) {
            DB::table('message_reactions')->insert([
                'tenant_id' => $this->testTenantId, 'message_id' => $this->message(), 'user_id' => $this->receiver->id, 'emoji' => '👍',
            ]);
        }

        $this->assertSame($one, $count());
    }

    private function toggle(User $member, string $emoji): \Illuminate\Testing\TestResponse
    {
        Sanctum::actingAs($member, ['*']);

        return $this->apiPost("/v2/messages/{$this->messageId}/reactions", ['emoji' => $emoji])->assertOk();
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    private function message(): int
    {
        return (int) DB::table('messages')->insertGetId([
            'tenant_id' => $this->testTenantId, 'sender_id' => $this->sender->id, 'receiver_id' => $this->receiver->id,
            'body' => 'hello', 'is_read' => 1, 'created_at' => now(),
        ]);
    }
}
