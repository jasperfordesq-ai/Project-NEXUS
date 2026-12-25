<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Messages;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\MessageService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * The inbox row says what the last message was, and never shows a message the
 * member removed from their own view. Before 25 Dec 2026 a voice note or photo
 * left the phone app claiming "No messages yet", and a message deleted "for me"
 * kept its full text in the inbox.
 */
final class MessageInboxPreviewTest extends TestCase
{
    use DatabaseTransactions;

    private User $me;
    private User $other;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->app->instance('tenant.id', $this->testTenantId);
        $this->me = $this->member();
        $this->other = $this->member();
    }

    public function test_last_message_says_what_it_was(): void
    {
        $expected = [];
        $case = function (string $type, int $count, bool $deleted, array $row, array $files = []) use (&$expected): void {
            $partner = $this->member();
            $id = $this->message($partner, $this->me, $row);
            foreach ($files as [$fileType, $mime]) {
                $this->attachment($id, $fileType, $mime);
            }
            $expected[(int) $partner->id] = [$type, $count, $deleted, $row['body'] ?? 'hello'];
        };
        $image = ['image', 'image/jpeg'];
        $pdf = ['file', 'application/pdf'];
        $case('text', 0, false, ['body' => 'hello']);
        $case('text', 1, false, ['body' => 'look at this'], [$image]);
        $case('voice', 0, false, ['body' => '', 'is_voice' => 1, 'audio_url' => 'message-media/x.webm']);
        $case('photo', 2, false, ['body' => ''], [$image, $image]);
        $case('photo', 1, false, ['body' => ''], [['', 'image/png']]);
        $case('file', 1, false, ['body' => ''], [$pdf]);
        $case('file', 2, false, ['body' => ''], [$image, $pdf]);
        $case('deleted', 0, true, ['body' => '[Message deleted]', 'is_deleted' => 1], [$image]);
        $case('deleted', 0, true, ['body' => '[Message deleted]', 'is_deleted' => 1, 'is_voice' => 1]);

        $rows = $this->inbox();

        $this->assertCount(count($expected), $rows);
        foreach ($expected as $partnerId => [$type, $count, $deleted, $body]) {
            $last = $rows[$partnerId]['last_message'];
            $this->assertSame([$type, $count, $deleted], [$last['type'], $last['attachment_count'], $last['is_deleted']]);
            // What older apps read is unchanged.
            $this->assertSame($body, $last['body']);
            $this->assertSame($body, $last['content']);
            $this->assertSame($partnerId, $last['sender_id']);
            $this->assertFalse($last['is_read']);
        }
    }

    public function test_attachments_of_another_community_are_not_counted(): void
    {
        $id = $this->message($this->other, $this->me, ['body' => '']);
        $this->attachment($id, 'image', 'image/jpeg', 1);

        $this->assertSame(0, $this->inbox()[(int) $this->other->id]['last_message']['attachment_count']);
    }

    public function test_the_number_of_queries_does_not_grow_with_the_inbox(): void
    {
        $count = function (): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            MessageService::getConversations((int) $this->me->id);
            DB::disableQueryLog();

            return count(DB::getQueryLog());
        };
        $this->attachment($this->message($this->other, $this->me, ['body' => '']), 'image', 'image/jpeg');
        $count(); // fills the per-process schema cache
        $one = $count();
        for ($i = 0; $i < 6; $i++) {
            $this->attachment($this->message($this->member(), $this->me, ['body' => '']), 'image', 'image/jpeg');
        }

        $this->assertSame($one, $count());
    }

    public function test_a_message_removed_for_me_is_neither_the_preview_nor_unread(): void
    {
        $kept = $this->message($this->other, $this->me, ['body' => 'still here']);
        $received = $this->message($this->other, $this->me, ['body' => 'removed by its reader']);
        $sent = $this->message($this->me, $this->other, ['body' => 'removed by its writer']);
        $this->assertSame($sent, $this->inbox()[(int) $this->other->id]['last_message']['id']);

        $this->removeForMe($sent);
        $this->assertSame($received, $this->inbox()[(int) $this->other->id]['last_message']['id']);

        $this->removeForMe($received);
        $row = $this->inbox()[(int) $this->other->id];
        $this->assertSame($kept, $row['last_message']['id']);
        $this->assertSame(1, $row['unread_count']);
        $this->assertStringNotContainsString('removed by', (string) json_encode($row));

        // The other member removed nothing.
        $theirs = $this->inbox($this->other)[(int) $this->me->id];
        $this->assertSame($sent, $theirs['last_message']['id']);
    }

    public function test_the_archived_list_follows_the_same_rule(): void
    {
        $kept = $this->message($this->other, $this->me, ['body' => 'archived and kept']);
        $removed = $this->message($this->me, $this->other, ['body' => 'archived and removed']);
        MessageService::archiveConversation((int) $this->other->id, (int) $this->me->id);
        $this->removeForMe($removed);

        $this->assertSame([], $this->inbox());
        $this->assertSame($kept, $this->inbox(query: '?archived=1')[(int) $this->other->id]['last_message']['id']);

        $this->removeForMe($kept);
        $this->assertSame([], $this->inbox(query: '?archived=1'));
    }

    public function test_paging_skips_emptied_conversations_without_gaps_or_repeats(): void
    {
        $expected = [];
        for ($i = 0; $i < 7; $i++) {
            $partner = $this->member();
            $first = $this->message($partner, $this->me, ['body' => "first {$i}"]);
            $second = $this->message($partner, $this->me, ['body' => "second {$i}"]);
            if ($i % 3 === 0) {
                $this->removeForMe($first);
                $this->removeForMe($second);
                continue;
            }
            if ($i % 3 === 1) {
                $this->removeForMe($second);
            }
            array_unshift($expected, (int) $partner->id);
        }

        $seen = [];
        $cursor = null;
        $pages = 0;
        do {
            $page = $this->apiGet('/v2/messages?per_page=2' . ($cursor ? '&cursor=' . urlencode($cursor) : ''))->assertOk()->json();
            $seen = array_merge($seen, array_column($page['data'], 'partner_id'));
            $cursor = $page['meta']['cursor'] ?? null;
        } while (($page['meta']['has_more'] ?? false) && ++$pages < 10);

        $this->assertSame($expected, $seen);
        $this->assertSame(1, $pages);
    }

    /** @return array<int, array<string, mixed>> inbox rows by partner ID, as the API answers */
    private function inbox(?User $viewer = null, string $query = ''): array
    {
        Sanctum::actingAs($viewer ?? $this->me, ['*']);

        return array_column($this->apiGet('/v2/messages' . $query)->assertOk()->json('data'), null, 'partner_id');
    }

    private function removeForMe(int $messageId): void
    {
        Sanctum::actingAs($this->me, ['*']);
        $this->apiDelete("/v2/messages/{$messageId}", ['scope' => 'self'])->assertOk();
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    private function message(User $from, User $to, array $row): int
    {
        return (int) DB::table('messages')->insertGetId($row + [
            'tenant_id' => $this->testTenantId, 'sender_id' => $from->id, 'receiver_id' => $to->id,
            'body' => 'hello', 'is_read' => 0, 'created_at' => now(),
        ]);
    }

    private function attachment(int $messageId, string $fileType, string $mime, ?int $tenantId = null): void
    {
        DB::table('message_attachments')->insert([
            'message_id' => $messageId, 'tenant_id' => $tenantId ?? $this->testTenantId, 'file_name' => 'a',
            'file_path' => 'a', 'file_url' => 'a', 'file_type' => $fileType, 'mime_type' => $mime,
        ]);
    }
}
