<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Messages;

use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\FederationEmailService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Mockery;
use Tests\Laravel\TestCase;

/**
 * The e-mails about a message or a payment from another community escaped their words twice, so
 * "tea & cake" arrived as "tea &amp; cake", and cut them at a bare "<".
 *
 * @runTestsInSeparateProcesses
 * @preserveGlobalState disabled
 */
class PartnerMessageEmailWordsTest extends TestCase
{
    use DatabaseTransactions;

    private string $html = '';

    protected function setUp(): void
    {
        $mail = Mockery::mock('alias:' . EmailDispatchService::class)->shouldIgnoreMissing();
        parent::setUp();
        $mail->shouldReceive('sendRaw')->andReturnUsing(function (...$args): bool {
            $this->html = (string) $args[2];

            return true;
        });
    }

    public function test_the_words_arrive_as_typed_and_escaped_once(): void
    {
        $recipient = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'preferred_language' => 'en']);
        $body = "We <3 tea & cake <img src=x onerror=alert(1)";
        $id = (int) $recipient->id;
        $tenant = $this->testTenantId;

        $sends = [
            fn () => FederationEmailService::sendNewMessageNotification($id, $id, $tenant, $body, $tenant),
            fn () => FederationEmailService::sendExternalMessageNotification($id, $tenant, "Aoife O'Neill", 'Bath & Wells', $body),
        ];
        foreach ($sends as $n => $send) {
            $this->html = '';
            self::assertTrue($send());
            self::assertStringContainsString('We &lt;3 tea &amp; cake &lt;img src=x', $this->html);
            self::assertStringNotContainsString('<img src=x', $this->html);
            self::assertStringNotContainsString('&amp;amp;', $this->html);
            self::assertStringNotContainsString('&amp;#039;', $this->html);
            if ($n === 1) {
                self::assertStringContainsString('Bath &amp; Wells', $this->html);
            }
        }
    }

    public function test_a_payment_e_mail_is_escaped_once(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'preferred_language' => 'en', 'first_name' => 'Aoife', 'last_name' => "O'Neill", 'name' => "Aoife O'Neill",
        ]);
        $id = (int) $member->id;
        $tenant = $this->testTenantId;
        $for = 'Tea & cake <img src=x onerror=alert(1)>';

        $sends = [
            fn () => FederationEmailService::sendTransactionNotification($id, $id, $tenant, 1.0, $for, $tenant),
            fn () => FederationEmailService::sendExternalTransactionNotification($id, $tenant, "Aoife O'Neill", 'Bath & Wells', 1.0, $for),
            fn () => FederationEmailService::sendTransactionConfirmation($id, $id, $tenant, 1.0, $for, 4.0),
        ];
        foreach ($sends as $send) {
            $this->html = '';
            self::assertTrue($send());
            self::assertStringContainsString('Tea &amp; cake &lt;img src=x', $this->html);
            self::assertStringNotContainsString('<img src=x', $this->html);
            self::assertStringNotContainsString('&amp;amp;', $this->html);
            self::assertStringNotContainsString('&amp;#039;', $this->html);
        }
    }
}
