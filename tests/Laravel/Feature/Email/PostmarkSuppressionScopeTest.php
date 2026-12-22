<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Email;

use App\Core\Mailer;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Testing\TestResponse;
use Tests\Laravel\TestCase;

/**
 * E-145 round 2, r2-email-02: one newsletter unsubscribe or one temporary
 * bounce stopped almost every email to the address, permanently.
 *
 * (a) PostmarkWebhookController wrote a 'block' suppression for every bounce
 *     type that was not permanent (soft bounce, full mailbox, DNS hiccup),
 *     against its own comment that transient bounces do not suppress.
 * (b) The 'safeguarding' category, safety mail to staff, was stopped by an
 *     unsubscribe or a temporary refusal, unlike the account-access categories.
 * (c) The unsubscribe Gmail and Outlook show on a newsletter (Postmark's
 *     broadcast stream) stopped new-message alerts, exchange requests and all
 *     other notification mail too. It now stops bulk mail (newsletters and
 *     digests) only. An unsubscribe that is not from the broadcast stream, and
 *     every row written before this change, still stops everything.
 */
final class PostmarkSuppressionScopeTest extends TestCase
{
    use DatabaseTransactions;

    private const SECRET = 'r2-email-02-secret';

    protected function setUp(): void
    {
        parent::setUp();
        config(['mail.postmark.webhook_secret' => self::SECRET]);
    }

    public function test_a_temporary_bounce_does_not_suppress_the_address(): void
    {
        foreach (['SoftBounce', 'Transient', 'DnsError', 'AutoResponder'] as $type) {
            $email = $this->address('soft-' . strtolower($type));
            $this->postBounce($email, $type)->assertOk();

            $this->assertSame(0, DB::table('email_suppression')->where('email', $email)->count(), "{$type} must not suppress");
            $this->assertFalse(Mailer::isSuppressed($email, 'message'), "{$type} must not stop message mail");
        }

        // Control: a permanent bounce still suppresses everything.
        $hard = $this->address('hard');
        $this->postBounce($hard, 'HardBounce')->assertOk();
        $this->assertSame('bounce', DB::table('email_suppression')->where('email', $hard)->value('reason'));
        $this->assertTrue(Mailer::isSuppressed($hard, 'message'));
        $this->assertTrue(Mailer::isSuppressed($hard, 'safeguarding'));
    }

    public function test_safeguarding_mail_is_not_stopped_by_an_unsubscribe_or_a_temporary_refusal(): void
    {
        foreach (['unsubscribe', 'block'] as $reason) {
            $email = $this->address('sg-' . $reason);
            $this->suppress($email, $reason);

            $this->assertFalse(Mailer::isSuppressed($email, Mailer::CATEGORY_SAFEGUARDING), "{$reason} must not stop safeguarding mail");
            $this->assertTrue(Mailer::isSuppressed($email, 'newsletter'), "{$reason} still stops newsletters");
        }

        foreach (['bounce', 'invalid', 'spam_report'] as $reason) {
            $email = $this->address('sg-' . $reason);
            $this->suppress($email, $reason);
            $this->assertTrue(Mailer::isSuppressed($email, Mailer::CATEGORY_SAFEGUARDING), "{$reason} still stops safeguarding mail");
        }
    }

    public function test_a_newsletter_stream_unsubscribe_stops_only_bulk_mail(): void
    {
        $email = $this->address('broadcast');
        $this->postSubscriptionChange($email, 'broadcast')->assertOk();

        $this->assertSame('unsubscribe', DB::table('email_suppression')->where('email', $email)->value('reason'));

        foreach (['message', 'exchange_request', 'event_notification', 'moderation'] as $category) {
            $this->assertFalse(Mailer::isSuppressed($email, $category), "a newsletter unsubscribe must not stop {$category}");
        }
        $this->assertFalse(Mailer::isSuppressed($email), 'nor uncategorised notification mail');

        foreach (['newsletter', 'notification_digest', 'group_digest', 'listings_digest'] as $category) {
            $this->assertTrue(Mailer::isSuppressed($email, $category), "a newsletter unsubscribe stops {$category}");
        }
    }

    public function test_an_unsubscribe_outside_the_newsletter_stream_still_stops_everything(): void
    {
        $email = $this->address('outbound');
        $this->postSubscriptionChange($email, 'outbound')->assertOk();

        $this->assertTrue(Mailer::isSuppressed($email, 'message'));
        $this->assertTrue(Mailer::isSuppressed($email, 'newsletter'));
    }

    public function test_a_newsletter_unsubscribe_never_narrows_an_existing_unsubscribe(): void
    {
        $email = $this->address('existing');
        $this->suppress($email, 'unsubscribe');

        $this->postSubscriptionChange($email, 'broadcast')->assertOk();

        $this->assertSame(1, DB::table('email_suppression')->where('email', $email)->count());
        $this->assertNull(DB::table('email_suppression')->where('email', $email)->value('detail'), 'the existing row is left as it was');
        $this->assertTrue(Mailer::isSuppressed($email, 'message'), 'an unsubscribe recorded before this change keeps its meaning');
    }

    private function address(string $label): string
    {
        return 'r2e02-' . $label . '-' . uniqid('', true) . '@member.example.org';
    }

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

    public function test_a_broadcast_suppression_for_a_hard_bounce_or_spam_complaint_still_stops_all_mail(): void
    {
        // Postmark also sends a SubscriptionChange when a newsletter hard-
        // bounces or is reported as spam. Only a recipient's own unsubscribe
        // (ManualSuppression) is narrowed to bulk mail; a dead address or a
        // complaint must keep stopping other mail, whether or not a Bounce or
        // SpamComplaint event for the broadcast stream also reaches us.
        foreach (['HardBounce', 'SpamComplaint'] as $suppressionReason) {
            $email = $this->address('bcast-' . strtolower($suppressionReason));
            $this->postSubscriptionChange($email, 'broadcast', $suppressionReason)->assertOk();

            $this->assertNotSame(
                Mailer::BROADCAST_UNSUBSCRIBE_DETAIL,
                DB::table('email_suppression')->where('email', $email)->where('reason', 'unsubscribe')->value('detail'),
                "{$suppressionReason} must not be stored as a newsletter-only unsubscribe"
            );
            $this->assertTrue(Mailer::isSuppressed($email, 'message'), "{$suppressionReason} must stop message mail");
            $this->assertTrue(Mailer::isSuppressed($email, 'newsletter'));
        }

        // Control: the recipient's own unsubscribe stops bulk mail only.
        $manual = $this->address('bcast-manual');
        $this->postSubscriptionChange($manual, 'broadcast')->assertOk();
        $this->assertTrue(Mailer::isSuppressed($manual, 'newsletter'));
        $this->assertFalse(Mailer::isSuppressed($manual, 'message'));
    }

    private function postBounce(string $email, string $type): TestResponse
    {
        return $this->postJson('/api/v2/webhooks/postmark', [
            'RecordType' => 'Bounce',
            'Type' => $type,
            'MessageStream' => 'outbound',
            'Email' => $email,
            'Description' => 'r2-email-02 ' . $type,
            'BouncedAt' => now()->toIso8601String(),
            'MessageID' => 'r2e02-' . uniqid(),
            'Metadata' => ['tenant_id' => (string) $this->testTenantId],
        ], ['X-Postmark-Webhook-Secret' => self::SECRET]);
    }

    private function postSubscriptionChange(string $email, string $stream, string $suppressionReason = 'ManualSuppression'): TestResponse
    {
        return $this->postJson('/api/v2/webhooks/postmark', [
            'RecordType' => 'SubscriptionChange',
            'MessageStream' => $stream,
            'Recipient' => $email,
            'SuppressSending' => true,
            'SuppressionReason' => $suppressionReason,
            'ChangedAt' => now()->toIso8601String(),
            'Metadata' => ['tenant_id' => (string) $this->testTenantId],
        ], ['X-Postmark-Webhook-Secret' => self::SECRET]);
    }
}
