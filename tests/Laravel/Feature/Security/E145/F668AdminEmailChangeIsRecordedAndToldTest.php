<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\I18n\LocaleContext;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\TokenService;
use App\Services\TwoFactorPolicy;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * F-668 (E-145 round 2, r2-signin-02): when a community administrator changed
 * a member's sign-in email address, the only records were "Updated user #N"
 * and a list of every field on the form (identical to a save that changed
 * nothing), and the member was told nothing. Moving the sign-in address is
 * the first step of an account takeover, because reset links then go to the
 * new address.
 *
 * Now the change is recorded as its own audit action by the administrator,
 * and the member is emailed at the OLD address, in their own language. The
 * address stays confirmed as before (whether it should be cleared is open
 * owner item O-064).
 */
final class F668AdminEmailChangeIsRecordedAndToldTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<array{to: string, subject: string, body: string, category: ?string}> */
    public static array $sent = [];

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        self::$sent = [];
        $this->app->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                F668AdminEmailChangeIsRecordedAndToldTest::$sent[] = [
                    'to' => strtolower($to),
                    'subject' => $subject,
                    'body' => $body,
                    'category' => $options['category'] ?? null,
                ];

                return true;
            }
        });
    }

    public function test_an_admin_email_change_is_audited_and_the_member_is_told_at_the_old_address(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active', 'is_approved' => true]);
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'email' => 'f668-old-' . bin2hex(random_bytes(4)) . '@member.example.org',
            'role' => 'member',
            'status' => 'active',
            'is_approved' => 1,
            'email_verified_at' => now(),
            'first_name' => 'Fionnuala',
            'preferred_language' => 'de',
        ]);
        $oldEmail = strtolower($member->email);
        $newEmail = 'f668-new-' . bin2hex(random_bytes(4)) . '@member.example.org';

        // A save that changes nothing about the address: no email-change record, no email.
        $this->apiPut('/v2/admin/users/' . $member->id, $this->formPayload($member, $member->email), $this->headers($admin))->assertOk();
        $this->assertSame(0, $this->emailChangeAudits($member->id));
        $this->assertSame([], self::$sent);

        $this->apiPut('/v2/admin/users/' . $member->id, $this->formPayload($member, $newEmail), $this->headers($admin))->assertOk();

        // (a) Recorded as an email change, by that administrator.
        $audit = DB::table('org_audit_log')
            ->where('tenant_id', $this->testTenantId)
            ->where('target_user_id', $member->id)
            ->where('action', 'admin_change_user_email')
            ->first();
        $this->assertNotNull($audit, 'the change has its own audit action');
        $this->assertSame((int) $admin->id, (int) $audit->user_id);
        $details = json_decode((string) $audit->details, true);
        $this->assertSame($oldEmail, strtolower((string) $details['old_email']));
        $this->assertSame($newEmail, strtolower((string) $details['new_email']));
        $this->assertSame(1, DB::table('activity_log')
            ->where('user_id', $admin->id)
            ->where('action', 'admin_change_user_email')
            ->count());

        // (b) The member is told at the OLD address, in their own language.
        $toOld = array_values(array_filter(self::$sent, static fn (array $m): bool => $m['to'] === $oldEmail));
        $this->assertCount(1, $toOld, 'one notice to the old address');
        $this->assertSame([], array_values(array_filter(self::$sent, static fn (array $m): bool => $m['to'] === $newEmail)));
        $this->assertSame('security_alert', $toOld[0]['category']);

        $community = (string) DB::table('tenants')->where('id', $this->testTenantId)->value('name');
        $germanSubject = LocaleContext::withLocale('de', fn () => __('emails_security_alerts.email_changed_by_admin.subject', ['community' => $community]));
        $englishSubject = LocaleContext::withLocale('en', fn () => __('emails_security_alerts.email_changed_by_admin.subject', ['community' => $community]));
        $this->assertNotSame($englishSubject, $germanSubject, 'fixture: the subject has a German translation');
        $this->assertSame($germanSubject, $toOld[0]['subject']);
        $this->assertStringContainsString('Fionnuala', $toOld[0]['body']);
        $this->assertStringNotContainsString($newEmail, strtolower($toOld[0]['body']), 'the new address is not disclosed to the old one');

        // Unchanged: the address stays confirmed (O-064 is an open owner question).
        $this->assertNotNull(DB::table('users')->where('id', $member->id)->value('email_verified_at'));
        $this->assertSame($newEmail, strtolower((string) DB::table('users')->where('id', $member->id)->value('email')));
    }

    private function emailChangeAudits(int $memberId): int
    {
        return DB::table('org_audit_log')
            ->where('target_user_id', $memberId)
            ->where('action', 'admin_change_user_email')
            ->count();
    }

    /** @return array<string,string> */
    private function headers(User $as): array
    {
        return ['Authorization' => 'Bearer ' . app(TokenService::class)->generateToken($as->id, $as->tenant_id, TwoFactorPolicy::claims('totp'))];
    }

    /**
     * The payload the admin user form (UserEdit.tsx) sends on every save.
     *
     * @return array<string,string>
     */
    private function formPayload(User $member, string $email): array
    {
        return [
            'first_name' => (string) $member->first_name,
            'last_name' => (string) $member->last_name,
            'email' => $email,
            'phone' => '',
            'role' => 'member',
            'status' => 'active',
            'bio' => '',
            'tagline' => '',
            'location' => '',
            'profile_type' => 'individual',
            'organization_name' => '',
        ];
    }
}
