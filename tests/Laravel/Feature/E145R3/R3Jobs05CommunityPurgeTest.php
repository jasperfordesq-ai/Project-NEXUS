<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\SuperPanelAccess;
use App\Jobs\PurgeTenantJob;
use App\Models\User;
use App\Services\SearchService;
use App\Services\TenantProvisioning\TenantPurgeService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-05 / F-690: permanently deleting a community that used events or
 * listing reports used to stop at the member step, after its payments, search
 * entries and files were already gone, and nobody was told.
 */
class R3Jobs05CommunityPurgeTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        Http::fake();
        SuperPanelAccess::reset();
    }

    protected function tearDown(): void
    {
        SuperPanelAccess::reset();
        parent::tearDown();
    }

    public function test_a_community_with_events_and_listing_reports_is_deleted_and_its_neighbour_is_untouched(): void
    {
        $doomed = $this->tenant();
        $neighbour = $this->tenant();
        $gone = $this->populate($doomed);
        $kept = $this->populate($neighbour);

        $report = TenantPurgeService::purge($doomed);

        $this->assertTrue($report['success'], $report['error'] ?? 'no error given');
        $this->assertTrue($report['complete'], json_encode($report['warnings']) ?: '');
        $this->assertSame([], $report['rows_left']);
        $this->assertSame(3, $report['members_deleted']);
        $this->assertDatabaseMissing('tenants', ['id' => $doomed]);
        foreach ($gone as [$table, $id]) {
            $this->assertDatabaseMissing($table, ['id' => $id]);
        }

        $this->assertDatabaseHas('tenants', ['id' => $neighbour]);
        foreach ($kept as [$table, $id]) {
            $this->assertDatabaseHas($table, ['id' => $id]);
        }
        $this->assertSame(1, (int) DB::selectOne('SELECT @@FOREIGN_KEY_CHECKS AS v')->v);
    }

    /** The database used to refuse in one account order and not in the other. */
    public function test_a_listing_report_does_not_stop_the_deletion_in_either_account_order(): void
    {
        foreach ([true, false] as $reporterFirst) {
            $tenantId = $this->tenant();
            $first = $this->member($tenantId);
            $second = $this->member($tenantId);
            [$reporter, $owner] = $reporterFirst ? [$first, $second] : [$second, $first];
            $this->listingReport($tenantId, $owner, $reporter);

            $report = TenantPurgeService::purge($tenantId);

            $this->assertTrue($report['success']);
            $this->assertSame(0, DB::table('users')->where('tenant_id', $tenantId)->count());
            $this->assertSame(0, DB::table('listing_reports')->where('tenant_id', $tenantId)->count());
        }
    }

    public function test_protected_history_stays_the_members_go_and_the_result_says_incomplete(): void
    {
        $tenantId = $this->tenant();
        $neighbour = $this->tenant();
        $organiser = $this->member($tenantId);
        $eventId = $this->event($tenantId, $organiser);
        $historyId = $this->sessionHistory($tenantId, $eventId, $organiser);
        // Something only a cascade from the member's row used to remove.
        DB::table('social_identities')->insert([
            'user_id' => $organiser, 'provider' => 'google', 'provider_id' => 'f690-' . $organiser,
        ] + $this->required('social_identities', ['user_id', 'provider', 'provider_id', 'tenant_id']));
        $otherMember = $this->member($neighbour);
        $otherEvent = $this->event($neighbour, $otherMember);
        $otherHistory = $this->sessionHistory($neighbour, $otherEvent, $otherMember);

        (new PurgeTenantJob($tenantId))->handle();

        $this->assertDatabaseMissing('users', ['id' => $organiser]);
        $this->assertDatabaseMissing('events', ['id' => $eventId]);
        $this->assertDatabaseMissing('social_identities', ['user_id' => $organiser]);
        // Never removed by switching the protection off.
        $this->assertDatabaseHas('event_session_history', ['id' => $historyId]);
        foreach (['users' => $otherMember, 'events' => $otherEvent, 'event_session_history' => $otherHistory] as $table => $id) {
            $this->assertDatabaseHas($table, ['id' => $id]);
        }

        $row = DB::table('super_admin_audit_log')->where('target_id', $tenantId)->where('action_type', 'tenant_purged')->orderByDesc('id')->first();
        $this->assertNotNull($row);
        $this->assertStringContainsString('INCOMPLETE', (string) $row->description);
        $this->assertStringContainsString('event_session_history (1)', (string) $row->description);
        $values = json_decode((string) $row->new_values, true);
        $this->assertSame('incomplete', $values['stage']);
        $this->assertSame(['event_session_history' => 1], $values['rows_left']);
    }

    /** A member who moved here leaves records behind that belong to the other community. */
    public function test_another_communitys_records_about_a_member_are_not_deleted_with_them(): void
    {
        $tenantId = $this->tenant();
        $origin = $this->tenant();
        $moved = $this->member($tenantId);
        $postId = DB::table('feed_posts')->insertGetId([
            'tenant_id' => $origin, 'user_id' => $moved, 'content' => 'F-690 left behind', 'created_at' => now(),
        ]);
        $reportId = $this->listingReport($origin, $this->member($origin), $moved);

        $report = TenantPurgeService::purge($tenantId);

        $this->assertTrue($report['success']);
        $this->assertDatabaseMissing('users', ['id' => $moved]);
        $this->assertDatabaseHas('feed_posts', ['id' => $postId, 'tenant_id' => $origin]);
        $this->assertDatabaseHas('listing_reports', ['id' => $reportId, 'tenant_id' => $origin]);
    }

    public function test_a_platform_administrator_with_a_session_here_moves_and_keeps_the_account(): void
    {
        $tenantId = $this->tenant();
        $adminId = $this->member($tenantId, ['is_super_admin' => 1, 'role' => 'admin']);
        $eventId = $this->event($tenantId, $adminId);
        $this->sessionHistory($tenantId, $eventId, $adminId);
        // Rows with no community of their own belong to the account, which stays;
        // the same rows of an ordinary member go with that member.
        $memberId = $this->member($tenantId);
        foreach ([$adminId, $memberId] as $userId) {
            DB::table('social_identities')->insert([
                'user_id' => $userId, 'provider' => 'google', 'provider_id' => 'f690-' . $userId,
            ]);
            DB::table('revoked_tokens')->insert([
                'user_id' => $userId, 'jti' => 'f690-' . $userId, 'expires_at' => now()->addDay(),
            ]);
            DB::table('admin_actions')->insert([
                'admin_id' => $userId, 'admin_name' => 'x', 'admin_email' => 'x@example.org',
                'action_type' => 'f690', 'tenant_id' => null,
            ]);
        }

        $report = TenantPurgeService::purge($tenantId);

        $this->assertTrue($report['success']);
        $this->assertSame(1, $report['superadmins_reassigned']);
        $this->assertDatabaseHas('users', ['id' => $adminId, 'tenant_id' => $this->testTenantId]);
        foreach (['social_identities' => 'user_id', 'revoked_tokens' => 'user_id', 'admin_actions' => 'admin_id'] as $table => $column) {
            $this->assertDatabaseHas($table, [$column => $adminId]);
            $this->assertDatabaseMissing($table, [$column => $memberId]);
        }
    }

    /** What cannot work is found before anything outside the database is touched. */
    public function test_a_blocked_deletion_touches_nothing_and_is_recorded_as_failed(): void
    {
        $tenantId = $this->tenant();
        $slug = (string) DB::table('tenants')->where('id', $tenantId)->value('slug');
        $email = 'f690-' . bin2hex(random_bytes(4)) . '@example.org';
        $this->member($this->testTenantId, ['email' => $email]);
        $adminId = $this->member($tenantId, ['email' => $email, 'is_super_admin' => 1]);
        $dir = base_path('httpdocs/uploads/tenants/' . $slug);
        File::ensureDirectoryExists($dir);

        try {
            $preview = TenantPurgeService::purge($tenantId, ['dry_run' => true]);
            $this->assertStringContainsString((string) $adminId, implode(' ', $preview['warnings']));

            (new PurgeTenantJob($tenantId))->handle();

            $this->assertDirectoryExists($dir);
            $this->assertDatabaseHas('tenants', ['id' => $tenantId]);
            $this->assertDatabaseHas('users', ['id' => $adminId, 'tenant_id' => $tenantId]);
        } finally {
            File::deleteDirectory($dir);
        }

        $row = DB::table('super_admin_audit_log')->where('target_id', $tenantId)->orderByDesc('id')->first();
        $this->assertNotNull($row, 'a failed deletion must be visible in the audit log');
        $this->assertSame('tenant_purged', $row->action_type);
        $this->assertSame('failed', json_decode((string) $row->new_values, true)['stage']);
        $this->assertStringContainsString('Nothing was deleted', (string) $row->description);
    }

    // ---------------------------------------------------------------- helpers

    /** @return list<array{0:string,1:int}> */
    private function populate(int $tenantId): array
    {
        $reporter = $this->member($tenantId);
        $organiser = $this->member($tenantId);
        $guest = $this->member($tenantId);
        $eventId = $this->event($tenantId, $organiser);
        $reminderId = DB::table('event_reminder_schedules')->insertGetId([
            'tenant_id' => $tenantId, 'event_id' => $eventId, 'user_id' => $guest, 'offset_minutes' => 60,
            'schedule_version' => 1, 'scheduled_for' => now(), 'status' => 'pending',
        ]);
        $reportId = $this->listingReport($tenantId, $organiser, $reporter);
        $listingId = (int) DB::table('listing_reports')->where('id', $reportId)->value('listing_id');

        return [
            ['users', $reporter], ['users', $organiser], ['users', $guest], ['events', $eventId],
            ['event_reminder_schedules', (int) $reminderId], ['listing_reports', $reportId], ['listings', $listingId],
        ];
    }

    private function tenant(): int
    {
        $slug = 'f690-' . bin2hex(random_bytes(5));

        return (int) DB::table('tenants')->insertGetId([
            'name' => 'F-690 ' . $slug, 'slug' => $slug, 'parent_id' => $this->testTenantId, 'is_active' => 0,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** @param array<string,mixed> $overrides */
    private function member(int $tenantId, array $overrides = []): int
    {
        return (int) User::factory()->create(['tenant_id' => $tenantId, 'status' => 'active'] + $overrides)->id;
    }

    private function event(int $tenantId, int $userId): int
    {
        return (int) DB::table('events')->insertGetId([
            'tenant_id' => $tenantId, 'user_id' => $userId, 'title' => 'Tea', 'description' => 'x',
            'start_time' => now()->addDay(),
        ]);
    }

    private function listingReport(int $tenantId, int $ownerId, int $reporterId): int
    {
        $listingId = DB::table('listings')->insertGetId([
            'tenant_id' => $tenantId, 'user_id' => $ownerId, 'title' => 'Bread', 'description' => 'x', 'type' => 'offer',
            'created_at' => now(),
        ]);

        return (int) DB::table('listing_reports')->insertGetId([
            'tenant_id' => $tenantId, 'listing_id' => $listingId, 'reporter_id' => $reporterId, 'reason' => 'spam',
            'created_at' => now(),
        ]);
    }

    private function sessionHistory(int $tenantId, int $eventId, int $userId): int
    {
        $values = ['tenant_id' => $tenantId, 'event_id' => $eventId]
            + $this->required('event_session_history', ['tenant_id', 'event_id']);
        foreach (array_keys($values) as $column) {
            if (str_ends_with((string) $column, 'user_id')) {
                $values[$column] = $userId;
            }
        }
        // The session itself is not needed to prove the history row is protected.
        DB::statement('SET FOREIGN_KEY_CHECKS=0');
        try {
            return (int) DB::table('event_session_history')->insertGetId($values);
        } finally {
            DB::statement('SET FOREIGN_KEY_CHECKS=1');
        }
    }

    /**
     * Filler for columns with no default, so a fixture does not restate a schema.
     *
     * @param  list<string>  $given
     * @return array<string,mixed>
     */
    private function required(string $table, array $given): array
    {
        $out = [];
        foreach (DB::select('SELECT COLUMN_NAME AS name, DATA_TYPE AS type, COLUMN_TYPE AS full, EXTRA AS extra FROM information_schema.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND IS_NULLABLE = "NO" AND COLUMN_DEFAULT IS NULL', [$table]) as $c) {
            if (in_array($c->name, $given, true) || str_contains($c->extra, 'auto_increment')) {
                continue;
            }
            $out[$c->name] = match (true) {
                $c->type === 'enum' => explode("'", $c->full)[1],
                in_array($c->type, ['longtext', 'json'], true) => '{}',
                in_array($c->type, ['datetime', 'timestamp'], true) => now(),
                in_array($c->type, ['int', 'bigint', 'smallint', 'tinyint', 'decimal'], true) => 1,
                default => 'x',
            };
        }

        return $out;
    }
}
