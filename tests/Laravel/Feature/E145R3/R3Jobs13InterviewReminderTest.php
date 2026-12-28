<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\JobInterviewService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-13: the interview reminder wrote the date in the scheduler's
 * language, and a person whose email failed got no reminder in the app either.
 */
class R3Jobs13InterviewReminderTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> */
    public static array $sent = [];

    public static ?string $dead = null;

    protected function setUp(): void
    {
        parent::setUp();
        self::$sent = [];
        self::$dead = null;
        DB::table('job_interviews')->update(['reminder_24h_sent_at' => now(), 'reminder_1h_sent_at' => now()]);
        $this->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function __construct()
            {
            }

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                if ($to === R3Jobs13InterviewReminderTest::$dead) {
                    return false;
                }
                R3Jobs13InterviewReminderTest::$sent[] = $to;
                DB::table('email_log')->insert([
                    'tenant_id' => $options['tenant_id'], 'recipient_email' => $to, 'category' => 'job_interview',
                    'subject' => $subject, 'idempotency_key' => $options['idempotency_key'] ?? null,
                    'status' => 'sent', 'created_at' => now(),
                ]);

                return true;
            }
        });
    }

    public function test_the_date_is_written_in_the_language_of_the_person_reminded(): void
    {
        [$candidate, , $when] = $this->interview('de');

        app()->setLocale('en');
        JobInterviewService::sendReminders();

        $this->assertStringContainsString(
            $when->copy()->locale('de')->isoFormat('lll'),
            (string) DB::table('notifications')->where('user_id', $candidate->id)->value('message'),
        );
    }

    public function test_a_failed_email_does_not_hide_the_notice_and_nothing_is_repeated(): void
    {
        [$candidate, $poster] = $this->interview('en');
        self::$dead = (string) $candidate->email;

        JobInterviewService::sendReminders();
        JobInterviewService::sendReminders();

        $this->assertSame(1, $this->bells($candidate));
        $this->assertSame(1, $this->bells($poster));
        $this->assertSame([(string) $poster->email], self::$sent);

        // The address works again: the email follows, the notices are not repeated.
        self::$dead = null;
        $this->assertSame(['reminders_sent' => 1, 'errors' => 0], JobInterviewService::sendReminders());
        $this->assertSame([(string) $poster->email, (string) $candidate->email], self::$sent);
        $this->assertSame(1, $this->bells($candidate));
        $this->assertSame(1, $this->bells($poster));
    }

    /** @return array{0:User,1:User,2:Carbon} */
    private function interview(string $language): array
    {
        $base = ['status' => 'active', 'preferred_language' => 'en'];
        $poster = User::factory()->forTenant($this->testTenantId)->create($base);
        $candidate = User::factory()->forTenant($this->testTenantId)->create(['preferred_language' => $language] + $base);
        $when = Carbon::parse(now()->addHours(20)->format('Y-m-d H:i:00'));
        $vacancy = DB::table('job_vacancies')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $poster->id, 'title' => 'r3-jobs-13', 'description' => 'x', 'created_at' => now(),
        ]);
        $application = DB::table('job_vacancy_applications')->insertGetId([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $vacancy, 'user_id' => $candidate->id, 'created_at' => now(),
        ]);
        DB::table('job_interviews')->insert([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $vacancy, 'application_id' => $application,
            'proposed_by' => $poster->id, 'scheduled_at' => $when, 'status' => 'accepted',
        ]);

        return [$candidate, $poster, $when];
    }

    private function bells(User $user): int
    {
        return DB::table('notifications')->where('user_id', $user->id)->count();
    }
}
