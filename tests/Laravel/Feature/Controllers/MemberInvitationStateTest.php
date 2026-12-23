<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use App\Core\TenantContext;
use App\Jobs\SendPasswordResetEmail;
use App\Models\User;
use App\Services\Auth\PasswordResetTokens;
use App\Services\EmailDispatchService;
use App\Services\TokenService;
use App\Services\TwoFactorPolicy;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Queue;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * The member list and the member's own page tell an administrator where someone
 * who has never signed in stands with their invitation.
 *
 * Joining audit, November 2026: members had been invited, had not used the
 * button in the email, and it had stopped working. No screen said so, so the
 * administrator reported that "the invite" was broken.
 */
final class MemberInvitationStateTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        Queue::fake();
        Http::fake(['api.pwnedpasswords.com/*' => Http::response('', 200)]);
        app()->instance(EmailDispatchService::class, new LoggedOnlyEmailDispatch());
        TenantContext::setById($this->testTenantId);
        $this->admin = User::factory()->forTenant($this->testTenantId)->admin()->create([
            'status' => 'active', 'is_approved' => true, 'last_login_at' => now(),
        ]);
    }

    // ------------------------------------------------------------ fixtures

    /** @return array<string, string> */
    private function headers(): array
    {
        return ['Authorization' => 'Bearer ' . app(TokenService::class)->generateToken(
            $this->admin->id,
            $this->admin->tenant_id,
            TwoFactorPolicy::claims('totp')
        )];
    }

    /** @param array<string, mixed> $extra */
    private function member(array $extra = [], ?int $tenantId = null): User
    {
        return User::factory()->forTenant($tenantId ?? $this->testTenantId)->create(array_merge([
            'email' => 'state-' . bin2hex(random_bytes(6)) . '@outbox-mail.example.org',
            'role' => 'member', 'status' => 'active', 'is_approved' => 1, 'last_login_at' => null,
        ], $extra));
    }

    /** What the member list says about this address. */
    private function listed(string $email): mixed
    {
        $response = $this->apiGet('/v2/admin/users?search=' . urlencode($email), $this->headers())->assertStatus(200);
        $this->assertCount(1, $response->json('data'), 'the search must find exactly this member');
        $this->assertArrayHasKey('invitation', $response->json('data.0'));

        return $response->json('data.0.invitation');
    }

    private function invitationsRunOut(string $email): void
    {
        DB::table('password_resets')->where('email', $email)
            ->update(['expires_at' => DB::raw('DATE_SUB(NOW(), INTERVAL 1 MINUTE)')]);
        // The hourly clean-up then removes the link, so its row cannot be the evidence.
        app(PasswordResetTokens::class)->deleteExpired();
    }

    private function assertInvitedForSevenDays(mixed $invitation): void
    {
        $this->assertIsArray($invitation);
        $this->assertSame('invited', $invitation['state']);
        $this->assertEqualsWithDelta(
            now()->addDays(PasswordResetTokens::INVITATION_TTL_DAYS)->getTimestamp(),
            (int) strtotime((string) $invitation['works_until']),
            180,
            'the date shown must be when the button stops working, in the right time zone'
        );
    }

    // ------------------------------------------------- invited, then run out

    /** @return array<string, array{0: string}> */
    public static function waysToInvite(): array
    {
        return [
            'Add User with the welcome email on' => ['add_user'],
            'Resend Welcome Email' => ['resend_welcome'],
            'Send Password Reset, before the first sign-in' => ['admin_reset'],
            'the member asking for a new link themselves' => ['forgot_password'],
        ];
    }

    #[DataProvider('waysToInvite')]
    public function test_every_way_of_inviting_shows_as_invited_and_later_as_run_out(string $how): void
    {
        if ($how === 'add_user') {
            $email = 'state-new-' . bin2hex(random_bytes(6)) . '@outbox-mail.example.org';
            $this->apiPost('/v2/admin/users', [
                'first_name' => 'Nora', 'last_name' => 'Invited', 'email' => $email,
                'role' => 'member', 'send_welcome_email' => true,
            ], $this->headers())->assertStatus(201)->assertJsonPath('data.welcome_email_sent', true);
        } else {
            $member = $this->member();
            $email = (string) $member->email;
            match ($how) {
                'resend_welcome' => $this->apiPost("/v2/admin/users/{$member->id}/send-welcome-email", [], $this->headers())->assertStatus(200),
                'admin_reset' => $this->apiPost("/v2/admin/users/{$member->id}/send-password-reset", [], $this->headers())->assertStatus(200),
                'forgot_password' => app()->call([new SendPasswordResetEmail($email, $this->testTenantId), 'handle']),
            };
        }

        $this->assertInvitedForSevenDays($this->listed($email));

        $this->invitationsRunOut($email);
        $this->assertSame(['state' => 'ran_out', 'works_until' => null], $this->listed($email));
    }

    public function test_an_invitation_still_in_the_queue_shows_as_waiting(): void
    {
        $member = $this->member();
        $this->apiPost('/v2/admin/members/invitations', ['user_ids' => [$member->id]], $this->headers())
            ->assertStatus(200)->assertJsonPath('data.queued', 1);

        $this->assertSame(['state' => 'waiting', 'works_until' => null], $this->listed((string) $member->email));
    }

    public function test_someone_who_has_chosen_a_password_shows_as_only_needing_to_sign_in(): void
    {
        $member = $this->member();
        $token = app(PasswordResetTokens::class)->issueInvitation((string) $member->email, $this->testTenantId);
        $password = 'chosen-password-' . bin2hex(random_bytes(6));
        $this->apiPost('/auth/reset-password', [
            'token' => $token, 'password' => $password, 'password_confirmation' => $password,
        ])->assertStatus(200);

        $this->assertSame(['state' => 'has_password', 'works_until' => null], $this->listed((string) $member->email));
    }

    // ------------------------------------------------- no claim without evidence

    public function test_a_member_nobody_invited_is_only_said_never_to_have_signed_in(): void
    {
        $this->assertSame(['state' => 'none', 'works_until' => null], $this->listed((string) $this->member()->email));
    }

    public function test_the_automatic_welcome_after_signing_up_is_not_an_invitation(): void
    {
        $member = $this->member();
        // What SendWelcomeNotification writes for someone who joined by themselves.
        EmailDispatchService::sendRaw((string) $member->email, 'Welcome', '<p>x</p>', null, null, null, 'welcome', [
            'tenant_id' => $this->testTenantId,
            'idempotency_key' => 'welcome:' . $this->testTenantId . ':' . $member->id,
        ]);

        $this->assertSame('none', $this->listed((string) $member->email)['state']);
    }

    public function test_an_ordinary_one_hour_reset_link_is_not_an_invitation(): void
    {
        $member = $this->member();
        DB::table('password_resets')->insert([
            'email' => $member->email, 'tenant_id' => $this->testTenantId,
            'token' => hash('sha256', bin2hex(random_bytes(32))), 'created_at' => DB::raw('NOW()'),
        ]);

        $this->assertSame('none', $this->listed((string) $member->email)['state']);
    }

    public function test_nothing_from_another_community_counts(): void
    {
        $member = $this->member();
        $elsewhere = 999;
        app(PasswordResetTokens::class)->issueInvitation((string) $member->email, $elsewhere);
        EmailDispatchService::sendRaw((string) $member->email, 'Welcome', '<p>x</p>', null, null, null, 'admin_welcome', ['tenant_id' => $elsewhere]);
        DB::table('user_password_history')->insert(['tenant_id' => $elsewhere, 'user_id' => $member->id, 'password_hash' => 'x', 'created_at' => now()]);

        $this->assertSame('none', $this->listed((string) $member->email)['state']);
    }

    // ------------------------------------------------- nothing to say

    public function test_a_member_who_has_signed_in_or_cannot_yet_has_no_invitation_line(): void
    {
        foreach ([['last_login_at' => now()], ['status' => 'pending', 'is_approved' => 0], ['status' => 'suspended']] as $extra) {
            $member = $this->member($extra);
            app(PasswordResetTokens::class)->issueInvitation((string) $member->email, $this->testTenantId);

            $this->assertNull($this->listed((string) $member->email));
        }
    }

    // ------------------------------------------------- the member's own page

    public function test_the_members_own_page_says_the_same(): void
    {
        $member = $this->member();
        app(PasswordResetTokens::class)->issueInvitation((string) $member->email, $this->testTenantId);

        $this->assertInvitedForSevenDays(
            $this->apiGet("/v2/admin/users/{$member->id}", $this->headers())->assertStatus(200)->json('data.invitation')
        );

        $signedIn = $this->member(['last_login_at' => now()]);
        $this->apiGet("/v2/admin/users/{$signedIn->id}", $this->headers())
            ->assertStatus(200)->assertJsonPath('data.invitation', null);
    }
}

/**
 * Sends nothing, and records the attempt as Mailer::logEmail() does, so these
 * tests follow whatever category and source each sender really uses.
 */
final class LoggedOnlyEmailDispatch extends EmailDispatchService
{
    public function send(string $to, string $subject, string $body, array $options = []): bool
    {
        DB::table('email_log')->insert([
            'tenant_id' => $options['tenant_id'] ?? null,
            'recipient_email' => $to,
            'category' => $options['category'] ?? null,
            'source' => $options['source'] ?? null,
            'idempotency_key' => $options['idempotency_key'] ?? null,
            'subject' => $subject,
            'status' => 'sent',
            'sent_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return true;
    }
}
