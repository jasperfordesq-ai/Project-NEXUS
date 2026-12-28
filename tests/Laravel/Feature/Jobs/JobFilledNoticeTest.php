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
use App\Models\JobOffer;
use App\Models\JobVacancy;
use App\Models\User;
use App\Services\EmailDispatchService;
use App\Services\JobHiringDeliveryService;
use App\Services\JobOfferService;
use App\Services\JobVacancyService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/** Applicants without an offer used to hear nothing when a job was filled. */
final class JobFilledNoticeTest extends TestCase
{
    use DatabaseTransactions;

    private User $poster;
    private JobVacancy $vacancy;
    /** @var \ArrayObject<int, array<string, mixed>> */
    private \ArrayObject $sent;
    /** @var \ArrayObject<int, array<string, mixed>> */
    private \ArrayObject $alerts;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->poster = $this->member();
        $this->vacancy = JobVacancy::factory()->create([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->poster->id, 'title' => 'Garden helper',
            'type' => 'volunteer', 'status' => 'open', 'moderation_status' => 'approved', 'deadline' => null,
        ]);

        $this->sent = $sent = new \ArrayObject();
        $this->alerts = $alerts = new \ArrayObject();
        $this->app->instance(JobHiringDeliveryService::class, new class($sent, $alerts) extends JobHiringDeliveryService {
            public function __construct(private \ArrayObject $sent, private \ArrayObject $alerts) {}

            protected function dispatchPush(int $userId, string $category, string $message, string $link): void
            {
                $this->alerts->append(['push', $userId, $category, $message, $link]);
            }

            protected function dispatchRealtime(int $userId, string $title, array $payload): void
            {
                $this->alerts->append(['live', $userId, $payload['type'] ?? null]);
            }

            protected function dispatchEmail(object $recipient, array $email, string $key, int $tenantId): void
            {
                $this->sent->append(['to' => (int) $recipient->id] + $email);
            }
        });
    }

    public function test_everybody_still_waiting_is_told_once_in_their_language(): void
    {
        $waiting = $this->apply('ga');
        $shortlisted = $this->apply('en', 'shortlisted');
        foreach (['accepted', 'rejected', 'withdrawn'] as $over) {
            $this->apply('en', $over);
        }

        $this->mark('filled');
        // The poster does not wait for the messages: the minute timer sends them.
        $this->assertCount(0, $this->sent);
        $this->runTimer();
        $this->runTimer();

        $this->assertEqualsCanonicalizing([(int) $waiting->user_id, (int) $shortlisted->user_id], array_column((array) $this->sent, 'to'));
        $irish = $this->sentTo($waiting)[0];
        $this->assertSame('Líonadh an post — Garden helper', $irish['subject']);
        $this->assertSame('Líonadh an post “Garden helper”, mar sin ní rachaidh d’iarratas níos faide. Go raibh maith agat as iarratas a dhéanamh.', $irish['body']);
        $this->assertSame('/jobs/my-applications', $irish['link']);
        $this->assertDatabaseHas('notifications', [
            'user_id' => $shortlisted->user_id, 'tenant_id' => $this->testTenantId, 'link' => '/jobs/' . $this->vacancy->id,
            'message' => $words = 'The job “Garden helper” has been filled, so your application will go no further.',
        ]);
        // The link differs per job: two jobs filled in the same minute give two alerts on the phone.
        $this->assertContains(['push', (int) $shortlisted->user_id, 'job_application_status', $words, '/jobs/' . $this->vacancy->id], (array) $this->alerts);
        $this->assertContains(['live', (int) $shortlisted->user_id, 'job_filled'], (array) $this->alerts);
        $this->assertCount(4, $this->alerts);
    }

    public function test_an_accepted_offer_tells_the_others_and_nobody_twice(): void
    {
        $winner = $this->apply();
        $withOffer = $this->apply();
        $withExpiredOffer = $this->apply();
        $waiting = $this->apply();
        $offer = $this->offer($winner);
        $this->offer($withOffer);
        $this->offer($withExpiredOffer, '-1 hour');

        $this->assertTrue(JobOfferService::accept($offer, (int) $winner->user_id));
        $this->runTimer();

        $this->assertSame([], $this->sentTo($winner));
        $this->assertSame(['A job offer was withdrawn — Garden helper'], array_column($this->sentTo($withOffer), 'subject'));
        $this->assertSame(['The job has been filled — Garden helper'], array_column($this->sentTo($withExpiredOffer), 'subject'));
        $this->assertSame(['The job has been filled — Garden helper'], array_column($this->sentTo($waiting), 'subject'));
    }

    public function test_marking_it_filled_by_hand_ends_open_offers_and_interviews(): void
    {
        $chosen = $this->apply('en', 'accepted');
        $withOffer = $this->apply();
        $invited = $this->apply();
        $hadInterview = $this->apply();
        $offer = $this->offer($withOffer);
        $kept = $this->interview($chosen, '+2 days');
        $lost = $this->interview($invited, '+2 days');
        $this->interview($hadInterview, '-2 days');

        $this->mark('filled');
        $this->runTimer();

        $this->assertSame('withdrawn', JobOffer::findOrFail($offer)->status);
        $this->assertSame('accepted', $kept->fresh()->status);
        $this->assertSame('cancelled', $lost->fresh()->status);
        $this->assertSame(['A job offer was withdrawn — Garden helper'], array_column($this->sentTo($withOffer), 'subject'));
        $this->assertEqualsCanonicalizing(
            ['Interview cancelled — Garden helper', 'The job has been filled — Garden helper'],
            array_column($this->sentTo($invited), 'subject'),
        );
        // The email says which interview is off, on the community's clock.
        $this->assertSame(['Interview time: ' . $lost->fresh()->whenInWords()], array_column($this->sentTo($invited), 'detail'));
        $this->assertSame([$lost->id], $this->interviewsToldOff());
        $this->assertSame(['The job has been filled — Garden helper'], array_column($this->sentTo($hadInterview), 'subject'));
        $this->assertSame([], $this->sentTo($chosen));
    }

    public function test_a_mistake_put_right_at_once_tells_nobody_and_a_later_filling_still_does(): void
    {
        $waiting = $this->apply();
        $this->mark('filled');
        $this->mark('open');
        $this->runTimer();
        $this->assertCount(0, $this->sent);

        $this->mark('filled');
        $this->runTimer();
        $this->assertCount(1, $this->sentTo($waiting));
    }

    public function test_an_interview_that_ends_is_always_told_even_when_the_job_is_open_again(): void
    {
        $invited = $this->apply();
        $first = $this->interview($invited, '+2 days');
        $this->mark('filled');
        $this->mark('open');
        $this->runTimer();
        $this->assertSame('cancelled', $first->fresh()->status);
        $this->assertSame([$first->id], $this->interviewsToldOff());

        $this->mark('filled');
        $this->runTimer();
        $this->mark('open');
        $second = $this->interview($invited, '+3 days');
        $this->mark('filled');
        $this->runTimer();
        $this->assertSame([$first->id, $second->id], $this->interviewsToldOff());
        $this->assertSame(
            ['Interview cancelled — Garden helper' => 2, 'The job has been filled — Garden helper' => 1],
            array_count_values(array_column($this->sentTo($invited), 'subject')),
        );
    }

    public function test_an_accepted_offer_tells_the_others_that_their_interview_is_off_but_not_the_winner(): void
    {
        $winner = $this->apply();
        $this->interview($winner, '+2 days');
        $both = $this->apply();
        $lost = $this->interview($both, '+2 days');
        $this->offer($both);

        $this->assertTrue(JobOfferService::accept($this->offer($winner), (int) $winner->user_id));

        $this->assertSame([$lost->id], $this->interviewsToldOff());
        $this->assertSame(0, JobInterview::where('vacancy_id', $this->vacancy->id)->whereIn('status', ['proposed', 'accepted'])->count());
    }

    public function test_filled_and_then_closed_still_tells_them_and_a_deleted_job_leaves_no_failures(): void
    {
        $waiting = $this->apply();
        $this->mark('filled');
        $this->mark('closed');
        $this->runTimer();
        $this->assertCount(1, $this->sentTo($waiting));

        $late = $this->apply();
        $this->mark('open');
        $this->mark('filled');
        $this->assertTrue(app(JobVacancyService::class)->delete((int) $this->vacancy->id, (int) $this->poster->id));
        $this->runTimer();
        $this->assertSame([], $this->sentTo($late));
        $this->assertSame(0, DB::table('job_hiring_delivery_outbox')->where('recipient_id', $late->user_id)->count());
    }

    public function test_nobody_can_apply_at_the_moment_the_job_is_filled(): void
    {
        $late = $this->member();
        $armed = true;
        // The job is filled after the first look at it, before the application is written.
        DB::listen(function ($query) use (&$armed): void {
            if ($armed && str_contains($query->sql, 'job_vacancies') && !str_contains($query->sql, 'for update')) {
                $armed = false;
                DB::table('job_vacancies')->where('id', $this->vacancy->id)->update(['status' => 'filled']);
            }
        });

        $service = app(JobVacancyService::class);
        $this->assertNull($service->apply((int) $this->vacancy->id, (int) $late->id, ['cover_letter' => 'Hello']));
        $this->assertFalse($armed);
        $this->assertSame('VACANCY_CLOSED', $service->getErrors()[0]['code']);
        $this->assertDatabaseMissing('job_vacancy_applications', ['user_id' => $late->id]);
    }

    public function test_somebody_who_withdraws_before_the_message_goes_is_not_told(): void
    {
        $waiting = $this->apply();
        $this->mark('filled');
        $waiting->update(['status' => 'withdrawn', 'stage' => 'withdrawn']);
        $this->runTimer();

        $this->assertCount(0, $this->sent);
    }

    public function test_closing_editing_or_filling_again_tells_nobody(): void
    {
        $this->apply();
        $this->mark('closed');
        $this->vacancy->fresh()->update(['status' => 'filled']);
        $this->mark('filled');
        $this->runTimer();

        $this->assertCount(0, $this->sent);
    }

    public function test_a_suspended_applicant_and_applicants_of_other_jobs_are_not_told(): void
    {
        $waiting = $this->apply();
        $suspended = $this->apply();
        User::whereKey($suspended->user_id)->update(['status' => 'suspended']);
        $other = JobVacancy::factory()->create(['tenant_id' => $this->testTenantId, 'user_id' => $this->poster->id, 'status' => 'open']);
        JobApplication::create(['tenant_id' => $this->testTenantId, 'vacancy_id' => $other->id, 'user_id' => $this->member()->id, 'status' => 'applied', 'stage' => 'applied']);

        $this->mark('filled');
        $this->runTimer();

        $this->assertSame([(int) $waiting->user_id], array_column((array) $this->sent, 'to'));
    }

    public function test_only_the_poster_can_do_it(): void
    {
        $waiting = $this->apply();
        $this->assertFalse(app(JobVacancyService::class)->update((int) $this->vacancy->id, (int) $waiting->user_id, ['status' => 'filled']));
        $this->runTimer();

        $this->assertSame('open', $this->vacancy->fresh()->status);
        $this->assertCount(0, $this->sent);
    }

    public function test_the_job_is_not_filled_when_the_messages_cannot_be_recorded(): void
    {
        $waiting = $this->apply();
        $interview = $this->interview($waiting, '+2 days');
        $armed = true;
        DB::listen(static function ($query) use (&$armed): void {
            if ($armed && str_contains($query->sql, 'insert ignore into `job_hiring_delivery_outbox`')) {
                throw new \RuntimeException('outbox unavailable');
            }
        });

        $this->assertFalse(app(JobVacancyService::class)->update((int) $this->vacancy->id, (int) $this->poster->id, ['status' => 'filled']));
        $armed = false;

        $this->assertSame('open', $this->vacancy->fresh()->status);
        $this->assertSame('accepted', $interview->fresh()->status);
    }

    public function test_the_email_itself_says_which_interview_is_off(): void
    {
        $this->app->instance(JobHiringDeliveryService::class, new class extends JobHiringDeliveryService {
            protected function dispatchPush(int $userId, string $category, string $message, string $link): void {}

            protected function dispatchRealtime(int $userId, string $title, array $payload): void {}
        });
        $mailer = new class extends EmailDispatchService {
            /** @var array<string, string> */
            public array $bodies = [];

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                $this->bodies[$subject] = $body;

                return true;
            }
        };
        $this->app->instance(EmailDispatchService::class, $mailer);
        $interview = $this->interview($this->apply(), '+2 days');

        $this->mark('filled');
        $this->runTimer();

        $this->assertStringContainsString($interview->fresh()->whenInWords(), $mailer->bodies['Interview cancelled — Garden helper']);
    }

    public function test_every_language_has_its_own_words(): void
    {
        // Tests load three languages only, so the files are read as they are.
        $words = static fn (string $locale): array => array_filter(
            json_decode((string) file_get_contents(lang_path("{$locale}/emails_misc.json")), true)['jobs'],
            static fn (string $key): bool => str_starts_with($key, 'filled_') || $key === 'interview_email_when',
            ARRAY_FILTER_USE_KEY,
        );
        $english = $words('en');
        $this->assertCount(5, $english);
        foreach (['ar', 'de', 'es', 'fr', 'ga', 'it', 'ja', 'nl', 'pl', 'pt'] as $locale) {
            $own = $words($locale);
            $this->assertSame(array_keys($english), array_keys($own), $locale);
            $this->assertSame([], array_intersect_assoc($english, $own), $locale);
            $this->assertStringContainsString('{{title}}', $own['filled_bell'], $locale);
            $this->assertStringContainsString('{{title}}', $own['filled_email_subject'], $locale);
            $this->assertStringContainsString('{{when}}', $own['interview_email_when'], $locale);
        }
    }

    private function member(string $language = 'en'): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true, 'preferred_language' => $language]);
    }

    private function apply(string $language = 'en', string $stage = 'applied'): JobApplication
    {
        return JobApplication::create([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id,
            'user_id' => $this->member($language)->id, 'status' => $stage, 'stage' => $stage,
        ]);
    }

    private function offer(JobApplication $application, string $ends = '+1 week'): int
    {
        return (int) JobOffer::create([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id, 'application_id' => $application->id,
            'user_id' => $application->user_id, 'status' => 'pending', 'expires_at' => now()->modify($ends),
        ])->id;
    }

    private function interview(JobApplication $application, string $when): JobInterview
    {
        return JobInterview::create([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id, 'application_id' => $application->id,
            'proposed_by' => $this->poster->id, 'interview_type' => 'phone', 'scheduled_at' => now()->modify($when), 'status' => 'accepted',
        ]);
    }

    private function mark(string $status): void
    {
        $this->assertTrue(app(JobVacancyService::class)->update((int) $this->vacancy->id, (int) $this->poster->id, ['status' => $status]));
    }

    private function runTimer(): void
    {
        app(JobHiringDeliveryService::class)->processBatch();
    }

    /** @return list<int> interviews whose candidate is told that they are off */
    private function interviewsToldOff(): array
    {
        return array_map('intval', DB::table('job_hiring_delivery_outbox')->where('event_type', 'interview_cancelled')
            ->whereIn('source_id', JobInterview::where('vacancy_id', $this->vacancy->id)->select('id'))
            ->orderBy('source_id')->pluck('source_id')->all());
    }

    /** @return list<array<string, mixed>> */
    private function sentTo(JobApplication $application): array
    {
        return array_values(array_filter((array) $this->sent, static fn (array $email): bool => $email['to'] === (int) $application->user_id));
    }
}
