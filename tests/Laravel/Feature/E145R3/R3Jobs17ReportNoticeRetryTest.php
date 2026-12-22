<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\MarketplaceReportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-17 — a report notice whose worker died is picked up again, and
 * a notice that can never be delivered is given up on after a fixed number of
 * attempts.
 */
final class R3Jobs17ReportNoticeRetryTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        app()->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                return false;
            }
        });
    }

    public function test_a_notice_abandoned_in_processing_is_picked_up_again(): void
    {
        $id = $this->notice(['status' => 'processing', 'attempts' => 1, 'last_attempted_at' => now()->subMinutes(20)]);

        MarketplaceReportService::retryPendingReportNotifications();

        $row = $this->row($id);
        $this->assertSame(2, (int) $row->attempts);
        $this->assertSame('failed', $row->status);
    }

    public function test_a_notice_being_sent_right_now_is_left_alone(): void
    {
        $id = $this->notice(['status' => 'processing', 'attempts' => 1, 'last_attempted_at' => now()->subMinutes(2)]);

        MarketplaceReportService::retryPendingReportNotifications();

        $this->assertSame(1, (int) $this->row($id)->attempts);
        $this->assertSame('processing', $this->row($id)->status);
    }

    public function test_retries_stop_after_the_last_attempt(): void
    {
        $last = MarketplaceReportService::MAX_NOTIFICATION_ATTEMPTS;
        $almost = $this->notice(['status' => 'failed', 'attempts' => $last - 1, 'next_retry_at' => now()->subHour()]);
        $spent = $this->notice(['status' => 'failed', 'attempts' => $last, 'next_retry_at' => now()->subHour()]);
        $crashed = $this->notice([
            'status' => 'processing', 'attempts' => $last, 'last_attempted_at' => now()->subDays(3),
        ]);

        MarketplaceReportService::retryPendingReportNotifications();
        $this->assertSame($last, (int) $this->row($almost)->attempts, 'The last allowed attempt is still made.');
        $this->assertNull($this->row($almost)->next_retry_at);

        MarketplaceReportService::retryPendingReportNotifications();
        foreach ([$almost, $spent, $crashed] as $id) {
            $this->assertSame($last, (int) $this->row($id)->attempts);
            // `failed` is the status the email deliverability page reports.
            $this->assertSame('failed', $this->row($id)->status);
        }
    }

    /** @param array<string,mixed> $values */
    private function notice(array $values): int
    {
        $user = User::factory()->forTenant($this->testTenantId)->create();

        return (int) DB::table('marketplace_report_notifications')->insertGetId($values + [
            'tenant_id' => $this->testTenantId, 'marketplace_report_id' => 99_000_001,
            'recipient_user_id' => $user->id, 'event_type' => 'received', 'channel' => 'email',
            'dedupe_key' => 'e145-r3-jobs-17-' . $user->id,
            'payload' => json_encode([
                'subject_key' => 'emails_misc.marketplace_report.acknowledged_subject',
                'subject_params' => ['report_id' => 1],
                'title_key' => 'emails_misc.marketplace_report.acknowledged_title',
                'body_key' => 'emails_misc.marketplace_report.acknowledged_body',
                'body_params' => ['report_id' => 1], 'note_key' => null, 'note_params' => [],
                'link' => '/marketplace/reports/1', 'cta_key' => 'emails_misc.marketplace_report.received_cta',
            ]),
            'created_at' => now()->subDays(4), 'updated_at' => now()->subDays(4),
        ]);
    }

    private function row(int $id): object
    {
        return DB::table('marketplace_report_notifications')->where('id', $id)->first();
    }
}
