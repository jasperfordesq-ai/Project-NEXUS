<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Auth;

use App\Core\Mailer;
use App\Jobs\SendPasswordResetEmail;
use App\Models\User;
use App\Services\EmailDispatchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * Sentry NEXUS-PHP-6J, 16 Dec 2026.
 *
 * 1. A temporary delivery refusal ('block') or a newsletter unsubscribe put an
 *    address on the suppression list for EVERY category, so the member could
 *    never receive a password-reset link again. On production that was 44
 *    active members. Account-access mail must only stop for a permanent fault.
 * 2. A reset for a demo account (@…example.test) was refused by design, then
 *    retried three times and reported as an error each time.
 */
class PasswordResetDeliveryTest extends TestCase
{
    use DatabaseTransactions;

    private function suppress(string $email, string $reason): void
    {
        DB::table('email_suppression')->insert([
            'email' => $email,
            'reason' => $reason,
            'suppressed_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    public function test_temporary_block_and_unsubscribe_do_not_stop_account_access_mail(): void
    {
        foreach (['block', 'unsubscribe'] as $reason) {
            $email = "reset-{$reason}-" . uniqid('', true) . '@member.example.org';
            $this->suppress($email, $reason);

            foreach (Mailer::ACCOUNT_ACCESS_CATEGORIES as $category) {
                $this->assertFalse(Mailer::isSuppressed($email, $category), "{$reason} must not stop {$category}");
            }
            // Everything else still honours the list.
            $this->assertTrue(Mailer::isSuppressed($email, 'newsletters'), "{$reason} must still stop newsletters");
            $this->assertTrue(Mailer::isSuppressed($email), "{$reason} must still stop uncategorised mail");
        }
    }

    public function test_permanent_failures_still_stop_account_access_mail(): void
    {
        foreach (['bounce', 'invalid', 'spam_report'] as $reason) {
            $email = "reset-{$reason}-" . uniqid('', true) . '@member.example.org';
            $this->suppress($email, $reason);

            $this->assertTrue(Mailer::isSuppressed($email, 'password_reset'), "{$reason} must still stop password_reset");
        }
    }

    public function test_reset_for_an_address_that_cannot_receive_mail_stops_without_retrying(): void
    {
        $email = 'demo-admin-' . uniqid('', true) . '@partner-demo.example.test';
        $this->assertTrue(EmailDispatchService::isUnroutableRecipient($email));
        User::factory()->forTenant($this->testTenantId)->create([
            'email' => $email,
            'status' => 'active',
            'is_approved' => true,
        ]);

        $dispatcher = new class extends EmailDispatchService {
            public int $calls = 0;

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                $this->calls++;

                return false;
            }
        };
        app()->instance(EmailDispatchService::class, $dispatcher);

        // Before the fix this threw, so the queue retried and Sentry alarmed.
        (new SendPasswordResetEmail($email, $this->testTenantId))->handle();

        $this->assertSame(1, $dispatcher->calls);
        $this->assertSame(0, DB::table('password_resets')->where('email', $email)->count());
    }

    public function test_a_real_send_failure_still_throws_so_the_queue_retries(): void
    {
        $email = 'real-member-' . uniqid('', true) . '@member.example.org';
        User::factory()->forTenant($this->testTenantId)->create([
            'email' => $email,
            'status' => 'active',
            'is_approved' => true,
        ]);

        app()->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                return false;
            }
        });

        $this->expectException(\RuntimeException::class);
        (new SendPasswordResetEmail($email, $this->testTenantId))->handle();
    }
}
