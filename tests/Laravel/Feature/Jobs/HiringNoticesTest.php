<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Jobs;

use App\Core\TenantContext;
use App\Models\JobApplication;
use App\Models\JobInterview;
use App\Models\JobVacancy;
use App\Models\User;
use App\Services\JobInterviewService;
use App\Services\JobVacancyService;
use App\Services\NotificationService;
use App\Services\TenantSettingsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/** Who is told what while somebody is being hired. */
final class HiringNoticesTest extends TestCase
{
    use DatabaseTransactions;

    private User $poster;
    private User $applicant;
    private JobVacancy $vacancy;
    private JobApplication $application;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $member = ['status' => 'active', 'is_approved' => true];
        $this->poster = User::factory()->forTenant($this->testTenantId)->create(['preferred_language' => 'de'] + $member);
        $this->applicant = User::factory()->forTenant($this->testTenantId)->create(['preferred_language' => 'ga'] + $member);
        $this->vacancy = JobVacancy::factory()->create([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->poster->id, 'title' => 'Garden helper',
            'status' => 'open', 'moderation_status' => 'approved',
        ]);
        $this->application = JobApplication::factory()->create([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id, 'user_id' => $this->applicant->id,
            'status' => 'pending', 'stage' => 'pending',
        ]);
    }

    public function test_a_withdrawal_is_told_to_the_employer_and_not_to_the_applicant(): void
    {
        $this->move($this->applicant, 'withdrawn');

        $this->assertSame([], $this->messages($this->applicant));
        $this->assertStringContainsString('zurückgezogen', $this->messages($this->poster)[0][0]);
        $this->assertSame(
            [[trans('svc_notifications.job_application.withdrawn_to_employer', ['title' => 'Garden helper'], 'de'), "/jobs/{$this->vacancy->id}#applications"]],
            $this->messages($this->poster),
        );
    }

    public function test_the_employer_is_told_when_the_withdrawal_cancelled_an_interview(): void
    {
        $this->interview('accepted');
        $this->move($this->applicant, 'withdrawn');

        $this->assertStringContainsString('abgesagt', $this->messages($this->poster)[0][0]);
        $this->assertSame(
            trans('svc_notifications.job_application.withdrawn_interview_cancelled', ['title' => 'Garden helper'], 'de'),
            $this->messages($this->poster)[0][0],
        );
    }

    public function test_an_applicant_withdrawn_by_the_employer_is_still_told(): void
    {
        $this->move($this->poster, 'withdrawn');

        $this->assertSame([], $this->messages($this->poster));
        $this->assertStringContainsString('tarraingthe siar', $this->messages($this->applicant)[0][0]);
    }

    public function test_the_stage_is_written_in_the_language_of_the_applicant(): void
    {
        foreach (['screening' => 'scagadh', 'reviewed' => 'athbhreithnithe', 'interview' => 'agallamh', 'offer' => 'tairiscint'] as $stage => $word) {
            $this->move($this->poster, $stage);
            $message = collect($this->messages($this->applicant))->last()[0];
            $this->assertStringContainsString($word, $message);
            $this->assertStringNotContainsString($stage, $message);
        }
    }

    public function test_an_interview_reminder_gives_the_time_on_the_community_clock(): void
    {
        app(TenantSettingsService::class)->set($this->testTenantId, 'general.timezone', 'Europe/Paris');
        DB::table('job_interviews')->delete();
        $this->travelTo('2027-07-14 12:00:00');
        $this->interview('accepted', '2027-07-15 08:00:00');

        JobInterviewService::sendReminders();

        $message = $this->messages($this->applicant)[0][0];
        $this->assertStringContainsString('10:00 CEST', $message);
        $this->assertStringNotContainsString('08:00', $message);
    }

    public function test_job_notices_are_filed_under_jobs(): void
    {
        $this->assertEqualsCanonicalizing(
            ['job_application', 'job_application_status', 'job_interview_proposed', 'job_expiry', 'job_moderation'],
            (new \ReflectionClassConstant(NotificationService::class, 'TYPE_CATEGORIES'))->getValue()['jobs'],
        );
    }

    private function move(User $by, string $status): void
    {
        $service = app(JobVacancyService::class);
        $this->assertTrue(
            $service->updateApplicationStatus((int) $this->application->id, (int) $by->id, $status),
            json_encode($service->getErrors()) ?: '',
        );
    }

    private function interview(string $status, string $when = '2099-07-15 08:00:00'): void
    {
        JobInterview::create([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id, 'application_id' => $this->application->id,
            'proposed_by' => $this->poster->id, 'interview_type' => 'phone', 'scheduled_at' => $when, 'duration_mins' => 30, 'status' => $status,
        ]);
    }

    /** @return list<array{string, string}> */
    private function messages(User $user): array
    {
        return DB::table('notifications')->where('user_id', $user->id)->orderBy('id')->get(['message', 'link'])
            ->map(static fn (object $row): array => [(string) $row->message, (string) $row->link])->all();
    }
}
