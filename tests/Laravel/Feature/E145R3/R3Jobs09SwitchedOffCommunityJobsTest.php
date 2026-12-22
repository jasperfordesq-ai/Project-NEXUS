<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\EventNotificationPreferenceResolver;
use App\Services\JobInterviewService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-09: a community that was switched off, which nobody can open,
 * kept sending its members and staff scheduled emails and notices. Each test
 * runs the job while the community is off (nothing goes out) and again once it
 * is back on (the waiting message goes out, once).
 */
class R3Jobs09SwitchedOffCommunityJobsTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> */
    public static array $sent = [];

    private int $tenantId;

    protected function setUp(): void
    {
        parent::setUp();
        self::$sent = [];
        $this->tenantId = (int) DB::table('tenants')->insertGetId([
            'name' => 'r3-jobs-09', 'slug' => 'r3j09-' . bin2hex(random_bytes(4)), 'parent_id' => $this->testTenantId,
            'is_active' => 0, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function __construct()
            {
            }

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                R3Jobs09SwitchedOffCommunityJobsTest::$sent[] = $to;
                DB::table('email_log')->insert([
                    'tenant_id' => $options['tenant_id'] ?? TenantContext::currentId(), 'recipient_email' => $to,
                    'category' => $options['category'] ?? 'other', 'subject' => $subject, 'status' => 'sent', 'created_at' => now(),
                ]);

                return true;
            }
        });
    }

    public function test_the_yearly_safeguarding_check_waits(): void
    {
        $member = $this->user();
        $option = DB::table('tenant_safeguarding_options')->insertGetId([
            'tenant_id' => $this->tenantId, 'option_key' => 'r3j09', 'option_type' => 'checkbox', 'label' => 'x',
        ]);
        DB::table('user_safeguarding_preferences')->insert([
            'tenant_id' => $this->tenantId, 'user_id' => $member->id, 'option_id' => $option, 'selected_value' => '1',
            'consent_given_at' => now()->subDays(500), 'created_at' => now()->subDays(500),
        ]);

        $this->assertWaits($member, fn () => $this->artisan('safeguarding:review-flags')->run());
    }

    public function test_vetting_renewal_notices_wait(): void
    {
        $broker = $this->user(['role' => 'broker']);
        DB::table('member_vetting_attestations')->insert([
            'tenant_id' => $this->tenantId, 'user_id' => $this->user()->id, 'scheme_code' => 'uk_national_safeguarding',
            'attestation_code' => 'uk_safeguarding_clearance', 'certification_codes' => json_encode(['dbs_enhanced']),
            'purpose_code' => 'safeguarded_member_contact', 'scope_identifier' => (string) $this->tenantId,
            'review_due_at' => now()->addDays(7)->toDateString(), 'decision' => 'confirmed', 'confirmed_by' => $broker->id,
            'confirmed_at' => now(), 'policy_version' => 'safeguarded-contact-v1', 'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->assertWaits($broker, fn () => $this->artisan('safeguarding:vetting-renewals')->run());
    }

    public function test_qualification_expiry_waits(): void
    {
        $member = $this->user();
        DB::table('vol_qualifications')->insert([
            'tenant_id' => $this->tenantId, 'user_id' => $member->id, 'qualification_type' => 'first_aid',
            'status' => 'recorded', 'expires_at' => now()->subDays(2)->toDateString(), 'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->assertWaits($member, fn () => $this->artisan('volunteering:qualification-expiry')->run());
    }

    public function test_interview_reminders_wait(): void
    {
        DB::table('job_interviews')->update(['reminder_24h_sent_at' => now(), 'reminder_1h_sent_at' => now()]);
        [$poster, $candidate] = [$this->user(), $this->user()];
        $vacancy = DB::table('job_vacancies')->insertGetId([
            'tenant_id' => $this->tenantId, 'user_id' => $poster->id, 'title' => 'r3-jobs-09', 'description' => 'x', 'created_at' => now(),
        ]);
        $application = DB::table('job_vacancy_applications')->insertGetId([
            'tenant_id' => $this->tenantId, 'vacancy_id' => $vacancy, 'user_id' => $candidate->id, 'created_at' => now(),
        ]);
        DB::table('job_interviews')->insert([
            'tenant_id' => $this->tenantId, 'vacancy_id' => $vacancy, 'application_id' => $application,
            'proposed_by' => $poster->id, 'scheduled_at' => now()->addHours(20), 'status' => 'accepted',
        ]);

        $this->assertWaits($candidate, static fn () => JobInterviewService::sendReminders());
    }

    public function test_queued_invitations_wait_unclaimed(): void
    {
        DB::table('member_invitation_outbox')->delete();
        $member = $this->user(['last_login_at' => null, 'is_approved' => 1]);
        DB::table('member_invitation_outbox')->insert([
            'tenant_id' => $this->tenantId, 'user_id' => $member->id, 'request_key' => (string) \Illuminate\Support\Str::uuid(),
            'source' => 'admin_bulk', 'status' => 'pending', 'attempts' => 0, 'available_at' => now()->subMinute(),
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->assertWaits($member, function () use ($member): void {
            $this->artisan('members:send-invitations', ['--gap-ms' => 0])->run();
            if (self::$sent === []) {
                $row = DB::table('member_invitation_outbox')->where('user_id', $member->id)->first();
                $this->assertSame(['pending', 0], [$row->status, (int) $row->attempts], 'waiting is not an attempt');
            }
        }, bell: false);
    }

    public function test_policy_emails_wait(): void
    {
        DB::table('legal_publication_deliveries')->delete();
        $member = $this->user();
        DB::table('legal_publication_deliveries')->insert([
            'tenant_id' => $this->tenantId, 'version_id' => 2000000000, 'user_id' => $member->id, 'document_title' => 'Policy',
            'version_number' => '2.0', 'summary' => 'x', 'review_url' => 'https://example.org/policy', 'community_name' => 'x',
            'created_at' => now(), 'updated_at' => now(),
        ]);

        $this->assertWaits($member, fn () => $this->artisan('legal:process-publication-emails')->run(), bell: false);
    }

    public function test_activation_emails_wait(): void
    {
        $member = $this->user(['email_verified_at' => null, 'created_at' => now()->subDay()]);

        $this->assertWaits(
            $member,
            fn () => $this->artisan('emails:resend-stuck-activations', ['--tenant' => $this->tenantId])->run(),
            bell: false,
        );
    }

    public function test_routine_event_messages_stop_but_a_cancellation_still_goes_out(): void
    {
        $allows = fn (string $type): bool => EventNotificationPreferenceResolver::allowsBackgroundActivity($this->tenantId, $type);

        $this->assertFalse($allows('event_broadcast'), 'an organiser message');
        $this->assertFalse($allows('event_reminder'));
        $this->assertTrue($allows('event_cancelled'));

        $this->switchOn();
        $this->assertTrue($allows('event_broadcast'));
        $this->assertTrue($allows('event_reminder'));
    }

    private function assertWaits(User $user, \Closure $run, bool $bell = true): void
    {
        $email = (string) $user->email;
        $bells = static fn (): int => DB::table('notifications')->where('user_id', $user->id)->count();

        $run();
        $this->assertNotContains($email, self::$sent, 'no email while the community is switched off');
        $this->assertSame(0, $bells(), 'no notice while the community is switched off');

        $this->switchOn();
        $run();
        $run();
        $this->assertCount(1, array_keys(self::$sent, $email, true), 'sent once when the community is back');
        if ($bell) {
            $this->assertSame(1, $bells());
        }
    }

    private function switchOn(): void
    {
        DB::table('tenants')->where('id', $this->tenantId)->update(['is_active' => 1]);
        TenantContext::reset();
    }

    /** @param array<string,mixed> $overrides */
    private function user(array $overrides = []): User
    {
        return User::factory()->create($overrides + [
            'tenant_id' => $this->tenantId, 'status' => 'active', 'preferred_language' => 'en', 'email_verified_at' => now(),
            'email' => 'r3j09-' . bin2hex(random_bytes(5)) . '@member.example.org',
        ]);
    }
}
