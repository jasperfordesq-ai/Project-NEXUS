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
 * F-677 (E-145 round 2, r2-safeguarding-05) — the safeguarding dashboard
 * counted copies of the CALLER's own messages in unreviewed_flags,
 * total_flags_this_month and critical_flags, while the review queue (F-455),
 * AdminBadgeCountService and AdminBrokerController all leave the viewer's
 * rows out. A staff member comparing the dashboard number with the empty queue
 * could tell copies of their own messages existed.
 *
 * The three counts now leave out copies where the caller is sender or
 * receiver, and critical_flags leaves out incidents about the caller, the
 * F-507 rule the incident list and getIncidentStats() already apply.
 */
final class F677SafeguardingDashboardCountsExcludeTheCallerTest extends TestCase
{
    use DatabaseTransactions;

    public function test_copies_of_the_callers_own_messages_are_not_counted(): void
    {
        $broker = $this->staff('broker');
        $member = $this->staff('member');
        $baseline = $this->dashboardFor($broker);

        $this->copy((int) $member->id, (int) $broker->id);
        $this->copy((int) $broker->id, (int) $member->id);

        $after = $this->dashboardFor($broker);
        self::assertSame($baseline['unreviewed_flags'], $after['unreviewed_flags']);
        self::assertSame($baseline['total_flags_this_month'], $after['total_flags_this_month']);
        self::assertSame($baseline['critical_flags'], $after['critical_flags']);
    }

    public function test_an_incident_about_the_caller_is_not_counted_as_critical(): void
    {
        $broker = $this->staff('broker');
        $reporter = $this->staff('member');
        $baseline = $this->dashboardFor($broker);

        $this->incident((int) $reporter->id, (int) $broker->id);

        self::assertSame($baseline['critical_flags'], $this->dashboardFor($broker)['critical_flags']);
    }

    /**
     * CONTROL — copies between other people, and incidents about someone
     * else, are still counted for the same caller.
     */
    public function test_control_other_peoples_copies_and_incidents_still_count(): void
    {
        $broker = $this->staff('broker');
        $a = $this->staff('member');
        $b = $this->staff('member');
        $baseline = $this->dashboardFor($broker);

        $this->copy((int) $a->id, (int) $b->id);
        $this->incident((int) $a->id, (int) $b->id);

        $after = $this->dashboardFor($broker);
        self::assertSame($baseline['unreviewed_flags'] + 1, $after['unreviewed_flags']);
        self::assertSame($baseline['total_flags_this_month'] + 1, $after['total_flags_this_month']);
        self::assertSame($baseline['critical_flags'] + 2, $after['critical_flags']);
    }

    // ----- fixtures -----

    /** @return array{unreviewed_flags:int,total_flags_this_month:int,critical_flags:int} */
    private function dashboardFor(User $caller): array
    {
        Sanctum::actingAs($caller, ['*']);
        $res = $this->apiGet('/v2/admin/safeguarding/dashboard');
        $res->assertStatus(200);

        return [
            'unreviewed_flags' => (int) $res->json('data.unreviewed_flags'),
            'total_flags_this_month' => (int) $res->json('data.total_flags_this_month'),
            'critical_flags' => (int) $res->json('data.critical_flags'),
        ];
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

    /** A flagged, unreviewed copy created now. */
    private function copy(int $senderId, int $receiverId): void
    {
        $messageId = (int) DB::table('messages')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'sender_id' => $senderId,
            'receiver_id' => $receiverId,
            'subject' => 'F677 fixture',
            'body' => 'synthetic fixture body',
            'created_at' => now(),
        ]);
        $ids = [$senderId, $receiverId];
        sort($ids);
        DB::table('broker_message_copies')->insert([
            'tenant_id' => $this->testTenantId,
            'original_message_id' => $messageId,
            'conversation_key' => md5(implode('-', $ids)),
            'sender_id' => $senderId,
            'receiver_id' => $receiverId,
            'message_body' => 'synthetic fixture body',
            'sent_at' => now(),
            'copy_reason' => 'flagged_user',
            'flagged' => 1,
            'created_at' => now(),
        ]);
    }

    /** An open, high-severity incident about $subjectId. */
    private function incident(int $reporterId, int $subjectId): void
    {
        DB::table('vol_safeguarding_incidents')->insert([
            'tenant_id' => $this->testTenantId,
            'reported_by' => $reporterId,
            'subject_user_id' => $subjectId,
            'title' => 'F677 fixture',
            'incident_type' => 'concern',
            'severity' => 'high',
            'description' => 'Synthetic incident for the dashboard count test.',
            'status' => 'open',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }
}
