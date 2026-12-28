<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Jobs;

use App\Core\TenantContext;
use App\Events\JobVacancyCreated;
use App\Models\JobVacancy;
use App\Models\User;
use App\Services\BlockUserService;
use App\Services\JobConfigurationService;
use App\Services\JobModerationService;
use App\Services\JobVacancyService;
use App\Services\NotificationService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Mail;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** When a job becomes public, who is told, and what cannot make it public. */
class JobPublishingTest extends TestCase
{
    use DatabaseTransactions;

    private User $poster;
    private JobVacancyService $jobs;

    protected function setUp(): void
    {
        parent::setUp();
        Mail::fake();
        TenantContext::setById($this->testTenantId);
        $this->poster = $this->member();
        $this->jobs = app(JobVacancyService::class);
    }

    private function member(array $overrides = []): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active', 'is_approved' => true, 'role' => 'member',
        ], $overrides));
        TenantContext::setById($this->testTenantId);

        return $user;
    }

    private function moderation(bool $on): void
    {
        JobConfigurationService::set(JobConfigurationService::CONFIG_MODERATION_ENABLED, $on);
    }

    private function postJob(array $overrides = []): int
    {
        $id = $this->jobs->create($this->poster->id, array_merge([
            'title' => 'Garden helper ' . uniqid(), 'description' => 'Help to look after a shared garden.',
            'type' => 'volunteer', 'commitment' => 'flexible',
        ], $overrides));
        $this->assertGreaterThan(0, $id, json_encode($this->jobs->getErrors()));

        return $id;
    }

    private function stored(array $overrides): JobVacancy
    {
        return JobVacancy::factory()->forTenant($this->testTenantId)->create(array_merge([
            'user_id' => $this->poster->id, 'type' => 'volunteer', 'status' => 'open', 'moderation_status' => null,
        ], $overrides));
    }

    private function alertFor(User $user, array $overrides = []): void
    {
        DB::table('job_alerts')->insert(array_merge([
            'tenant_id' => $this->testTenantId, 'user_id' => $user->id, 'type' => 'volunteer',
            'is_active' => 1, 'created_at' => now(),
        ], $overrides));
    }

    private function alerted(User $user, int $jobId): int
    {
        return DB::table('notifications')->where('user_id', $user->id)->where('link', "/jobs/{$jobId}")->count();
    }

    public function test_alerts_go_out_when_a_job_is_approved_and_only_once_for_good(): void
    {
        $subscriber = $this->member();
        $this->alertFor($subscriber);
        $this->moderation(true);

        $id = $this->postJob();
        $this->assertSame(0, $this->alerted($subscriber, $id), 'nobody is told while the job waits');

        $this->assertTrue(JobModerationService::approveJob($id, $this->member(['role' => 'admin'])->id));
        $this->assertSame(1, $this->alerted($subscriber, $id));

        // Later, when the one-hour cache guards are long gone.
        \Illuminate\Support\Facades\Cache::flush();
        $this->assertTrue($this->jobs->update($id, $this->poster->id, ['status' => 'closed']));
        $this->assertTrue($this->jobs->update($id, $this->poster->id, ['status' => 'open']));
        $this->assertTrue($this->jobs->renewJob($id, $this->poster->id, 10));
        $this->assertSame('open', DB::table('job_vacancies')->where('id', $id)->value('status'));
        $this->assertSame(1, $this->alerted($subscriber, $id));
    }

    public function test_alerts_go_out_when_a_draft_is_published(): void
    {
        $subscriber = $this->member();
        $this->alertFor($subscriber);
        $id = $this->postJob(['status' => 'draft']);
        $this->assertSame(0, $this->alerted($subscriber, $id));

        $this->assertTrue($this->jobs->update($id, $this->poster->id, ['status' => 'open']));
        $this->assertSame(1, $this->alerted($subscriber, $id));
    }

    public function test_alerts_leave_out_the_poster_blocked_people_and_types_that_are_switched_off(): void
    {
        [$subscriber, $blocker, $blocked] = [$this->member(), $this->member(), $this->member()];
        foreach ([$this->poster, $subscriber, $blocker, $blocked] as $person) {
            $this->alertFor($person);
        }
        BlockUserService::block($blocker->id, $this->poster->id);
        BlockUserService::block($this->poster->id, $blocked->id);

        $id = $this->postJob();
        $this->assertSame(1, $this->alerted($subscriber, $id));
        foreach ([$this->poster, $blocker, $blocked] as $person) {
            $this->assertSame(0, $this->alerted($person, $id));
        }

        $draft = $this->postJob(['status' => 'draft']);
        JobConfigurationService::set(JobConfigurationService::CONFIG_ALLOW_VOLUNTEER, false);
        $this->assertTrue($this->jobs->update($draft, $this->poster->id, ['status' => 'open']));
        $this->assertSame(0, $this->alerted($subscriber, $draft));
    }

    public function test_an_alert_matches_skills_organisation_and_accented_words(): void
    {
        $people = [];
        foreach (['bricklaying', 'quillfeather', 'ÉCOLE', 'nothing like it'] as $keyword) {
            $this->alertFor($people[$keyword] = $this->member(), ['keywords' => $keyword]);
        }
        $organisationId = DB::table('organizations')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Quillfeather Trust', 'created_at' => now(),
        ]);
        DB::table('org_members')->insert([
            'tenant_id' => $this->testTenantId, 'org_type' => 'community', 'organization_id' => $organisationId,
            'user_id' => $this->poster->id, 'role' => 'owner', 'status' => 'active', 'created_at' => now(),
        ]);

        $id = $this->postJob(['title' => 'Aide à l’école', 'skills_required' => 'Bricklaying, patience', 'organization_id' => $organisationId]);

        $this->assertSame([1, 1, 1, 0], array_map(fn (User $user): int => $this->alerted($user, $id), array_values($people)));
    }

    public function test_an_alert_with_nothing_filled_in_is_refused(): void
    {
        Sanctum::actingAs($this->poster, ['*']);
        foreach ([[], ['keywords' => '  ', 'is_remote_only' => false, 'type' => 'nonsense']] as $empty) {
            $this->apiPost('/v2/jobs/alerts', $empty)->assertStatus(422)
                ->assertJsonPath('errors.0.code', 'ALERT_EMPTY')
                ->assertJsonPath('errors.0.message', __('api.job_alert_empty'));
        }
        $this->assertSame(0, DB::table('job_alerts')->where('user_id', $this->poster->id)->count());
        $this->apiPost('/v2/jobs/alerts', ['is_remote_only' => true])->assertCreated();
    }

    public function test_renewing_cannot_skip_approval(): void
    {
        $this->moderation(true);
        $closed = $this->stored(['status' => 'closed', 'deadline' => now()->subDay()]);

        Sanctum::actingAs($this->poster, ['*']);
        $this->apiPost("/v2/jobs/{$closed->id}/renew", ['days' => 14])->assertOk()
            ->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.moderation_status', 'pending_review')
            ->assertJsonPath('meta.notice', __('api.job_pending_review_notice'));
        $this->assertTrue($closed->fresh()->deadline->isFuture());
    }

    public function test_only_a_published_job_can_be_renewed(): void
    {
        Sanctum::actingAs($this->poster, ['*']);
        foreach ([
            ['status' => 'draft'],
            ['status' => 'draft', 'moderation_status' => 'pending_review'],
            ['status' => 'closed', 'moderation_status' => 'rejected'],
            ['status' => 'open', 'moderation_status' => 'flagged'],
            ['status' => 'filled', 'moderation_status' => 'approved'],
        ] as $state) {
            $job = $this->stored($state + ['renewal_count' => 0]);
            $this->assertFalse($this->jobs->renewJob($job->id, $this->poster->id));
            $this->assertSame('JOB_NOT_RENEWABLE', $this->jobs->getErrors()[0]['code']);
            $this->assertSame($state['status'], $job->fresh()->status);
        }
        $this->apiPost("/v2/jobs/{$job->id}/renew")->assertStatus(409)
            ->assertJsonPath('errors.0.code', 'JOB_NOT_RENEWABLE');
    }

    public function test_reopening_a_refused_job_sends_it_back_to_review_even_with_approval_switched_off(): void
    {
        $job = $this->stored(['status' => 'closed', 'moderation_status' => 'rejected', 'moderation_notes' => 'No']);

        Sanctum::actingAs($this->poster, ['*']);
        $this->apiPut("/v2/jobs/{$job->id}", ['status' => 'open'])->assertOk()
            ->assertJsonPath('data.status', 'draft')
            ->assertJsonPath('data.moderation_status', 'pending_review')
            ->assertJsonPath('data.moderation_notes', null)
            ->assertJsonPath('meta.notice', __('api.job_pending_review_notice'));
    }

    public function test_an_administrator_who_opens_a_refused_job_approves_it(): void
    {
        $admin = $this->member(['role' => 'admin']);
        $job = $this->stored(['status' => 'closed', 'moderation_status' => 'rejected']);

        $this->assertTrue($this->jobs->update($job->id, $admin->id, ['status' => 'open']));
        $this->assertSame(['open', 'approved'], [$job->fresh()->status, $job->fresh()->moderation_status]);
    }

    public function test_an_edit_or_a_published_draft_that_looks_like_spam_waits_as_a_draft(): void
    {
        // Two shortened links, a title in capitals and a known phrase: flagged, not refused.
        DB::table('users')->where('id', $this->poster->id)->update(['created_at' => now()->subYear()]);
        $spam = static fn (string $word): array => ['title' => "LOOK {$word}", 'description' => "{$word}: get rich quick https://bit.ly/a https://tinyurl.com/b"];

        $live = $this->postJob();
        $this->assertTrue($this->jobs->update($live, $this->poster->id, $spam('HERE')));

        Event::fake([JobVacancyCreated::class]);
        $draft = $this->postJob($spam('THERE') + ['status' => 'draft']);
        $this->assertTrue($this->jobs->update($draft, $this->poster->id, ['status' => 'open']));

        foreach ([$live, $draft] as $id) {
            $row = DB::table('job_vacancies')->where('id', $id)->first();
            $this->assertSame(['draft', 'pending_review'], [$row->status, $row->moderation_status]);
        }
        Event::assertNotDispatched(JobVacancyCreated::class);
    }

    public function test_approving_keeps_a_job_its_owner_closed_closed_and_does_not_publish_a_past_one(): void
    {
        $admin = $this->member(['role' => 'admin']);
        $subscriber = $this->member();
        $this->alertFor($subscriber);

        foreach ([
            [['status' => 'closed', 'moderation_status' => 'pending_review'], 'closed'],
            [['status' => 'filled', 'moderation_status' => 'pending_review'], 'filled'],
            [['status' => 'draft', 'moderation_status' => 'pending_review', 'deadline' => now()->subDays(2)], 'closed'],
        ] as [$state, $expected]) {
            $job = $this->stored($state);
            $this->assertTrue(JobModerationService::approveJob($job->id, $admin->id));
            $this->assertSame([$expected, 'approved'], [$job->fresh()->status, $job->fresh()->moderation_status]);
            $this->assertSame(0, $this->alerted($subscriber, $job->id));
            $this->assertSame(__('emails_misc.jobs.posting_approved_closed'), DB::table('notifications')
                ->where('user_id', $this->poster->id)->where('link', "/jobs/{$job->id}")->value('message'));
        }

        // A refusal closes a job; approving it after all opens it.
        $refused = $this->stored(['status' => 'closed', 'moderation_status' => 'rejected']);
        $this->assertTrue(JobModerationService::approveJob($refused->id, $admin->id));
        $this->assertSame('open', $refused->fresh()->status);
        $this->assertSame(1, $this->alerted($subscriber, $refused->id));
    }

    public function test_a_closing_date_must_be_a_real_date_written_year_first(): void
    {
        Sanctum::actingAs($this->poster, ['*']);
        $job = $this->stored(['deadline' => '2027-05-01']);
        $form = ['title' => 'Dated job', 'description' => 'Help for a day.', 'type' => 'volunteer'];

        foreach (['01/02/2027', '31/01/2027', '2027-02-30', 'next week'] as $wrong) {
            $this->assertSame(0, $this->jobs->create($this->poster->id, $form + ['deadline' => $wrong]));
            $this->assertSame(['VALIDATION_INVALID_VALUE', 'deadline'], [$this->jobs->getErrors()[0]['code'], $this->jobs->getErrors()[0]['field']]);
        }
        $this->apiPut("/v2/jobs/{$job->id}", ['deadline' => '01/02/2027'])->assertStatus(422)
            ->assertJsonPath('errors.0.field', 'deadline')
            ->assertJsonPath('errors.0.message', __('api.job_deadline_invalid'));
        $this->assertSame('2027-05-01', $job->fresh()->deadline->toDateString());

        foreach (['2027-02-01', '2027-02-01T00:00:00.000000Z'] as $right) {
            $this->assertTrue($this->jobs->update($job->id, $this->poster->id, ['deadline' => $right]));
            $this->assertSame('2027-02-01', $job->fresh()->deadline->toDateString());
        }
        $this->assertTrue($this->jobs->update($job->id, $this->poster->id, ['deadline' => '']));
        $this->assertNull($job->fresh()->deadline);
    }

    public function test_employer_branding_switched_off_also_holds_for_an_edit(): void
    {
        $job = $this->stored(['tagline' => 'Before', 'title' => 'Before']);
        JobConfigurationService::set(JobConfigurationService::CONFIG_ENABLE_EMPLOYER_BRANDING, false);

        $this->assertTrue($this->jobs->update($job->id, $this->poster->id, ['title' => 'After', 'tagline' => 'After']));
        $this->assertSame(['After', 'Before'], [$job->fresh()->title, $job->fresh()->tagline]);
    }

    public function test_figures_never_pass_one_hundred_per_cent_and_pay_is_compared_like_with_like(): void
    {
        $pay = ['type' => 'paid', 'salary_type' => 'hourly', 'salary_currency' => 'GBP', 'salary_max' => 99, 'moderation_status' => 'approved'];
        $job = $this->stored($pay + ['salary_min' => 15, 'views_count' => 1]);
        $this->stored($pay + ['salary_min' => 10.4]);
        $this->stored(['salary_min' => 30000, 'salary_type' => 'annual'] + $pay);
        $this->stored(['salary_min' => 500, 'salary_currency' => 'JPY'] + $pay);
        $this->stored($pay + ['salary_min' => 90, 'status' => 'draft']);
        foreach (range(1, 3) as $n) {
            DB::table('job_vacancy_applications')->insert([
                'tenant_id' => $this->testTenantId, 'vacancy_id' => $job->id, 'user_id' => $this->member()->id,
                'status' => 'applied', 'stage' => 'applied', 'created_at' => now(), 'updated_at' => now(),
            ]);
        }

        Sanctum::actingAs($this->poster, ['*']);
        $this->apiGet("/v2/jobs/{$job->id}/analytics")->assertOk()->assertJsonPath('data.conversion_rate', 100);
        $figures = $this->apiGet("/v2/jobs/{$job->id}/predictions")->assertOk()->json('data');
        $this->assertEquals(100, $figures['conversion_rate']['yours']);
        $this->assertEquals([10.4, 44, 'GBP', 'hourly'], [
            $figures['salary_comparison']['market_avg'], $figures['salary_comparison']['diff_percent'],
            $figures['salary_comparison']['currency'], $figures['salary_comparison']['salary_type'],
        ]);
    }

    public function test_pay_is_never_rounded_nor_turned_into_dollars(): void
    {
        $pay = ['type' => 'paid', 'salary_min' => 12.5, 'salary_max' => 14, 'salary_type' => 'hourly', 'salary_currency' => 'EUR', 'moderation_status' => 'approved'];
        $job = $this->stored($pay);
        $application = DB::table('job_vacancy_applications')->insertGetId([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $job->id, 'user_id' => $this->member()->id,
            'status' => 'offer', 'stage' => 'offer', 'created_at' => now(), 'updated_at' => now(),
        ]);
        DB::table('job_offers')->insert([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $job->id, 'application_id' => $application, 'status' => 'pending',
            'salary_offered' => 13.75, 'salary_currency' => 'EUR', 'salary_type' => 'hourly', 'created_at' => now(), 'updated_at' => now(),
        ]);

        Sanctum::actingAs($this->poster, ['*']);
        $log = $this->apiGet("/v2/jobs/{$job->id}/audit-trail")->assertOk()->getContent();
        $this->assertStringContainsString('EUR 13.75', $log);
        $this->assertStringNotContainsString('$', $log);

        // What the AI adviser is told about the job on the same page.
        $told = new \ReflectionMethod(\App\Http\Controllers\Api\JobVacanciesController::class, 'payForAdviser');
        $this->assertSame('EUR 12.50 - EUR 14.00 (hourly)', $told->invoke(null, $job->fresh()));
        $this->assertSame('<= EUR 20.50 (hourly)', $told->invoke(null, $this->stored(['salary_min' => null, 'salary_max' => 20.5] + $pay)));
        $this->assertNull($told->invoke(null, $this->stored(['salary_min' => null, 'salary_max' => null] + $pay)));
    }

    public function test_job_notices_are_filed_under_jobs(): void
    {
        $service = app(NotificationService::class);
        foreach (['job_interview_proposed', 'job_expiry', 'job_moderation'] as $type) {
            $this->assertSame('jobs', $service->categoryFor($type));
        }
    }
}
