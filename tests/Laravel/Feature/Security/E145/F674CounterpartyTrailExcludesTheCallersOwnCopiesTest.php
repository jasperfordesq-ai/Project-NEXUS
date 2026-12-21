<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-674 (E-145 round 2, r2-safeguarding-01) — a staff member whose own
 * messages were being copied for safeguarding review could open the
 * safeguarding trail of the PERSON THEY WROTE TO and see every copy of their
 * own messages there: the copy reason (for example flagged_user) and whether a
 * colleague marked it as a concern.
 *
 * F-455 removed the caller's own rows from the review queue and F-456 refused
 * the caller's own trail. AdminSafeguardingController::collectMemberAuditEvents()
 * still returned every broker_message_copies row where the subject was sender
 * OR receiver, so the counterparty's trail was a third door. It now leaves out
 * rows where the caller is either party — the rule flaggedMessages() applies —
 * on both the JSON route and the CSV export.
 *
 * The other ways a monitored member learns about monitoring (the messaging
 * restriction status, their data export, the receive-side bell) wait on an
 * owner decision and are not changed here.
 */
final class F674CounterpartyTrailExcludesTheCallersOwnCopiesTest extends TestCase
{
    use DatabaseTransactions;

    public function test_the_counterpartys_trail_omits_copies_of_messages_the_caller_sent(): void
    {
        $admin = $this->staff('admin');
        $member = $this->staff('member');
        $colleague = $this->staff('admin');
        $this->copy((int) $admin->id, (int) $member->id, 'flagged_user', (int) $colleague->id);

        Sanctum::actingAs($admin, ['*']);
        $res = $this->apiGet("/v2/admin/safeguarding/members/{$member->id}/activity");

        $res->assertStatus(200);
        self::assertSame([], $this->copiedEvents($res->json('data.events') ?? []),
            'a copy of the caller\'s own message is not shown on the trail of the person they wrote to');
        self::assertStringNotContainsString('flagged_user', (string) $res->getContent());
    }

    public function test_the_counterpartys_trail_omits_copies_of_messages_the_caller_received(): void
    {
        $admin = $this->staff('admin');
        $member = $this->staff('member');
        $this->copy((int) $member->id, (int) $admin->id, 'flagged_user', null);

        Sanctum::actingAs($admin, ['*']);
        $res = $this->apiGet("/v2/admin/safeguarding/members/{$member->id}/activity");

        $res->assertStatus(200);
        self::assertSame([], $this->copiedEvents($res->json('data.events') ?? []));
    }

    public function test_the_csv_export_omits_them_too(): void
    {
        $admin = $this->staff('admin');
        $member = $this->staff('member');
        $this->copy((int) $admin->id, (int) $member->id, 'flagged_user', null);

        Sanctum::actingAs($admin, ['*']);
        $csv = $this->apiGet("/v2/admin/safeguarding/members/{$member->id}/activity.csv");

        self::assertSame(200, $csv->getStatusCode());
        $body = $csv->streamedContent();
        self::assertStringNotContainsString('message_copied', $body);
        self::assertStringNotContainsString('flagged_user', $body);
    }

    /**
     * CONTROL — the caller still sees the member's copies with anyone else,
     * and a colleague who is not a party still sees the copy of the caller's
     * message. The oversight tool is unchanged for everyone else's rows.
     */
    public function test_control_other_copies_and_other_staff_are_unaffected(): void
    {
        $admin = $this->staff('admin');
        $member = $this->staff('member');
        $third = $this->staff('member');
        $colleague = $this->staff('admin');
        $ownCopy = $this->copy((int) $admin->id, (int) $member->id, 'flagged_user', null);
        $otherCopy = $this->copy((int) $member->id, (int) $third->id, 'first_contact', null);

        Sanctum::actingAs($admin, ['*']);
        $mine = $this->copiedEvents($this->apiGet("/v2/admin/safeguarding/members/{$member->id}/activity")->json('data.events') ?? []);
        self::assertSame([$otherCopy], $mine, 'the caller still sees the member\'s copies with other people');

        Sanctum::actingAs($colleague, ['*']);
        $theirs = $this->copiedEvents($this->apiGet("/v2/admin/safeguarding/members/{$member->id}/activity")->json('data.events') ?? []);
        sort($theirs);
        $expected = [$ownCopy, $otherCopy];
        sort($expected);
        self::assertSame($expected, $theirs, 'a colleague who is not a party still sees every copy');
    }

    // ----- fixtures -----

    /**
     * @param list<array<string,mixed>> $events
     * @return list<int> copy ids of the message_copied events
     */
    private function copiedEvents(array $events): array
    {
        $ids = [];
        foreach ($events as $event) {
            if (($event['event'] ?? '') === 'message_copied') {
                $ids[] = (int) ($event['details']['copy_id'] ?? 0);
            }
        }

        return $ids;
    }

    private function staff(string $role): User
    {
        $u = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        DB::table('users')->where('id', $u->id)->update([
            'role' => $role,
            'is_admin' => $role === 'admin' ? 1 : 0,
        ]);

        return User::find($u->id);
    }

    private function copy(int $senderId, int $receiverId, string $reason, ?int $reviewerId): int
    {
        $messageId = (int) DB::table('messages')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'sender_id' => $senderId,
            'receiver_id' => $receiverId,
            'subject' => 'F674 fixture',
            'body' => 'synthetic fixture body',
            'created_at' => now(),
        ]);
        $ids = [$senderId, $receiverId];
        sort($ids);

        return (int) DB::table('broker_message_copies')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'original_message_id' => $messageId,
            'conversation_key' => md5(implode('-', $ids)),
            'sender_id' => $senderId,
            'receiver_id' => $receiverId,
            'message_body' => 'synthetic fixture body',
            'sent_at' => now(),
            'copy_reason' => $reason,
            'flagged' => 1,
            'reviewed_by' => $reviewerId,
            'reviewed_at' => $reviewerId !== null ? now() : null,
            'created_at' => now(),
        ]);
    }
}
