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
use App\Services\GroupConversationService;
use App\Services\MessageService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * Messages were cleaned with strip_tags(), which drops everything after a bare
 * "<": "We <3 you all" was stored, and sent, as "We". Real markup must still go.
 */
class MessageKeepsEveryWordTest extends TestCase
{
    use DatabaseTransactions;

    private User $sender;
    private User $receiver;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->app->instance('tenant.id', $this->testTenantId);
        Event::fake([MessageSent::class]);
        Queue::fake();
        $this->sender = $this->member();
        $this->receiver = $this->member();
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    /** @return array<string, array{0: string, 1: string}> */
    public static function typed(): array
    {
        return [
            'a heart' => ['We <3 you all', 'We <3 you all'],
            'numbers' => ["Under <12 or >70 welcome\nTea & cake", "Under <12 or >70 welcome\nTea & cake"],
            'an arrow' => ['Leeds <- York', 'Leeds <- York'],
            'an unfinished bracket' => ['Bring < two chairs, please', 'Bring < two chairs, please'],
            'a pasted address' => ['Ask Ann <ann@example.org> or <https://example.org/?a=1>', 'Ask Ann ann@example.org or https://example.org/?a=1'],
            'an injected link' => ['<a href="https://evil.example">Sign in again</a>', 'Sign in again'],
            'a script' => ['Hello<script>alert(1)</script> there', 'Hello there'],
            'a split tag' => ['<<a@b.c>img src=x onerror=alert(1)>Hi', 'Hi'],
        ];
    }

    #[DataProvider('typed')]
    public function test_a_private_message_is_stored_and_edited_with_every_word(string $typed, string $stored): void
    {
        Sanctum::actingAs($this->sender, ['*']);
        $sent = $this->apiPost('/v2/messages', ['recipient_id' => $this->receiver->id, 'body' => $typed])->assertCreated();
        self::assertSame($stored, $sent->json('data.body'));
        $id = (int) $sent->json('data.id');
        self::assertSame($stored, DB::table('messages')->where('id', $id)->value('body'));

        DB::table('messages')->where('id', $id)->update(['body' => 'before']);
        $this->apiPut("/v2/messages/{$id}", ['body' => $typed])->assertOk()->assertJsonPath('data.body', $stored);
        self::assertSame($stored, DB::table('messages')->where('id', $id)->value('body'));
    }

    #[DataProvider('typed')]
    public function test_a_group_message_is_stored_with_every_word(string $typed, string $stored): void
    {
        $group = GroupConversationService::createGroup($this->sender->id, [$this->receiver->id, $this->member()->id], 'Tea');
        self::assertNotNull($group, json_encode(GroupConversationService::getErrors()) ?: '');

        $message = GroupConversationService::sendGroupMessage((int) $group['id'], $this->sender->id, $typed);
        self::assertSame($stored, $message['body'] ?? null);
        self::assertSame($stored, DB::table('messages')->where('id', $message['id'])->value('body'));
    }

    public function test_an_edit_with_no_words_in_it_does_not_blank_the_message(): void
    {
        $id = (int) MessageService::send($this->sender->id, $this->receiver->id, ['body' => 'my words'])['id'];
        Sanctum::actingAs($this->sender, ['*']);

        $this->apiPut("/v2/messages/{$id}", ['body' => '<b></b>'])->assertStatus(422);

        self::assertSame('my words', DB::table('messages')->where('id', $id)->value('body'));
    }
}
