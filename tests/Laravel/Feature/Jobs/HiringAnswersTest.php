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
use App\Services\TenantSettingsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** What the hiring endpoints answer: times, pay, offers after a refusal, and plain reasons. */
final class HiringAnswersTest extends TestCase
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
        app(TenantSettingsService::class)->set($this->testTenantId, 'general.timezone', 'Europe/Paris');
        $this->travelTo('2027-07-01 09:00:00');

        $member = ['status' => 'active', 'is_approved' => true, 'role' => 'member', 'preferred_language' => 'en'];
        $this->poster = User::factory()->forTenant($this->testTenantId)->create(['first_name' => 'Petra', 'last_name' => 'Quillfeather'] + $member);
        $this->applicant = User::factory()->forTenant($this->testTenantId)->create(['first_name' => 'Aidan', 'last_name' => 'Zwolinski'] + $member);
        $this->vacancy = JobVacancy::factory()->create([
            'tenant_id' => $this->testTenantId,
            'user_id' => $this->poster->id,
            'title' => 'Garden helper',
            'status' => 'open',
            'moderation_status' => 'approved',
            'type' => 'paid',
            'deadline' => '2027-08-01 21:59:59',
            'salary_min' => 12.5,
            'salary_max' => 15,
            'salary_type' => 'hourly',
            'salary_currency' => 'GBP',
            'salary_negotiable' => true,
            'time_credits' => null,
            'blind_hiring' => false,
        ]);
        $this->application = JobApplication::factory()->create([
            'tenant_id' => $this->testTenantId,
            'vacancy_id' => $this->vacancy->id,
            'user_id' => $this->applicant->id,
            'status' => 'pending',
            'stage' => 'pending',
            'cv_path' => 'job-applications/private-name.pdf',
            'cv_filename' => 'cv.pdf',
            'cv_size' => 1234,
        ]);
    }

    // ── Times ────────────────────────────────────────────────────────

    /** @return array<string, array{string}> */
    public static function sameMoment(): array
    {
        return [
            'an offset is respected' => ['2027-07-15T10:00:00+02:00'],
            'UTC from a browser' => ['2027-07-15T08:00:00.000Z'],
            'no offset is the community clock' => ['2027-07-15T10:00'],
        ];
    }

    /** @dataProvider sameMoment */
    public function test_an_interview_time_is_stored_in_utc_and_leaves_with_an_offset(string $sent): void
    {
        $this->as($this->poster);
        $created = $this->apiPost("/v2/jobs/applications/{$this->application->id}/interview", ['scheduled_at' => $sent])
            ->assertStatus(201)->json('data.scheduled_at');
        $this->assertSame('2027-07-15 08:00:00', DB::table('job_interviews')->value('scheduled_at'));

        $board = $this->apiGet("/v2/jobs/{$this->vacancy->id}/applications")->json('data.0.interview.scheduled_at');
        $list = $this->apiGet("/v2/jobs/{$this->vacancy->id}/interviews")->json('data.0.scheduled_at');
        $this->as($this->applicant);
        $mine = $this->apiGet('/v2/jobs/my-applications')->json('data.items.0.interview.scheduled_at');
        $interviews = $this->apiGet('/v2/jobs/my-interviews')->json('data.0.scheduled_at');

        $this->assertSame(array_fill(0, 5, '2027-07-15T08:00:00.000000Z'), [$created, $board, $list, $mine, $interviews]);
    }

    public function test_the_activity_list_gives_the_interview_time_on_the_community_clock(): void
    {
        $this->interview();
        $this->as($this->poster);

        $details = collect($this->apiGet("/v2/jobs/{$this->vacancy->id}/audit-trail")->assertOk()->json('data'))->flatten()->implode(' ');
        $this->assertStringContainsString('10:00 CEST', $details);
    }

    public function test_offer_times_and_pay_have_one_shape_everywhere(): void
    {
        $this->as($this->poster);
        $created = $this->apiPost("/v2/jobs/applications/{$this->application->id}/offer", [
            'salary_offered' => 14.5, 'salary_currency' => 'GBP', 'salary_type' => 'hourly',
            'start_date' => '2027-09-01', 'expires_at' => '2027-07-20T14:00:00+02:00',
        ])->assertStatus(201)->json('data');
        $board = $this->apiGet("/v2/jobs/{$this->vacancy->id}/applications")->json('data.0.offer');
        $this->as($this->applicant);
        $answers = [
            $created,
            $board,
            $this->apiGet('/v2/jobs/my-applications')->json('data.items.0.offer'),
            $this->apiGet('/v2/jobs/my-offers')->json('data.0'),
            $this->apiGet("/v2/jobs/applications/{$this->application->id}/offer")->json('data'),
        ];

        foreach ($answers as $answer) {
            $this->assertSame(14.5, $answer['salary_offered']);
            $this->assertSame('2027-09-01', $answer['start_date']);
            $this->assertSame('2027-07-20T12:00:00.000000Z', $answer['expires_at']);
        }
    }

    // ── My applications ──────────────────────────────────────────────

    public function test_my_applications_carry_the_pay_the_poster_and_the_organisation(): void
    {
        $organisation = (int) DB::table('organizations')->insertGetId(['tenant_id' => $this->testTenantId, 'name' => 'Green Yard', 'created_at' => now()]);
        $this->vacancy->update(['organization_id' => $organisation]);
        config(['names.surname_audience_enforced' => true]);

        $this->as($this->applicant);
        $response = $this->apiGet('/v2/jobs/my-applications')->assertOk();
        $item = $response->json('data.items.0');

        $this->assertEquals([
            'id' => $this->vacancy->id, 'title' => 'Garden helper', 'type' => 'paid', 'commitment' => $this->vacancy->commitment,
            'status' => 'open', 'location' => $this->vacancy->location, 'is_remote' => (bool) $this->vacancy->is_remote,
            'deadline' => '2027-08-01T21:59:59.000000Z',
            'salary_min' => 12.5, 'salary_max' => 15, 'salary_type' => 'hourly', 'salary_currency' => 'GBP', 'salary_negotiable' => true,
            'time_credits' => null,
            'creator' => ['id' => $this->poster->id, 'name' => 'Petra'],
            'organization' => ['id' => $organisation, 'name' => 'Green Yard'],
        ], $item['vacancy']);
        $this->assertTrue($item['has_cv']);
        $this->assertStringNotContainsString('Quillfeather', (string) $response->getContent());
        $this->assertStringNotContainsString('private-name', (string) $response->getContent());
    }

    public function test_my_applications_can_be_filtered_to_the_shortlisted_ones(): void
    {
        $this->as($this->applicant);
        $this->assertSame([], $this->apiGet('/v2/jobs/my-applications?status=shortlisted')->json('data.items'));

        $this->application->update(['status' => 'shortlisted', 'stage' => 'shortlisted']);
        $this->assertCount(1, $this->apiGet('/v2/jobs/my-applications?status=shortlisted')->json('data.items'));
        $this->assertCount(1, $this->apiGet('/v2/jobs/my-applications?status=applied,shortlisted')->json('data.items'));
        $this->assertSame([], $this->apiGet('/v2/jobs/my-applications?status=applied,offer')->json('data.items'));
    }

    // ── What the employer sees ───────────────────────────────────────

    public function test_the_employer_is_told_there_is_a_cv_but_never_where_it_is_kept(): void
    {
        $this->interview();
        $this->as($this->poster);
        $board = $this->apiGet("/v2/jobs/{$this->vacancy->id}/applications")->assertOk();
        $this->assertTrue($board->json('data.0.has_cv'));
        $this->assertSame('cv.pdf', $board->json('data.0.cv_filename'));
        $interviews = $this->apiGet("/v2/jobs/{$this->vacancy->id}/interviews")->assertOk();
        $this->assertStringNotContainsString('private-name', $board->getContent() . $interviews->getContent());

        $this->vacancy->update(['blind_hiring' => true]);
        $this->assertFalse($this->apiGet("/v2/jobs/{$this->vacancy->id}/applications")->json('data.0.has_cv'));
    }

    public function test_the_interview_list_shows_the_public_name(): void
    {
        config(['names.surname_audience_enforced' => true]);
        $this->interview();
        $this->as($this->poster);

        $response = $this->apiGet("/v2/jobs/{$this->vacancy->id}/interviews")->assertOk();
        $this->assertSame(
            ['id' => $this->applicant->id, 'name' => 'Aidan', 'avatar_url' => $this->applicant->avatar_url],
            $response->json('data.0.application.applicant'),
        );
        $this->assertStringNotContainsString('Zwolinski', (string) $response->getContent());
    }

    public function test_moving_an_applicant_keeps_the_notes_already_written(): void
    {
        $this->application->update(['reviewer_notes' => 'Good references.']);
        $this->as($this->poster);

        $this->move('screening')->assertOk();
        $this->assertSame('Good references.', $this->application->fresh()->reviewer_notes);

        $this->move('interview', ['notes' => 'Very keen.'])->assertOk();
        $this->assertSame('Very keen.', $this->application->fresh()->reviewer_notes);

        $this->move('shortlisted', ['notes' => ''])->assertOk();
        $this->assertNull($this->application->fresh()->reviewer_notes);
    }

    public function test_accepting_an_applicant_by_hand_settles_the_offer_they_can_no_longer_answer(): void
    {
        $offer = $this->offer();
        $this->as($this->poster);

        $this->move('accepted')->assertOk();
        $this->assertSame('withdrawn', $offer->fresh()->status);
        $this->assertNotNull($offer->fresh()->responded_at);
    }

    public function test_a_finished_application_names_its_status_in_the_language_of_the_reader(): void
    {
        $this->application->update(['status' => 'rejected', 'stage' => 'rejected']);
        $this->as($this->poster);

        $message = (string) $this->apiPut("/v2/jobs/applications/{$this->application->id}?locale=de", ['status' => 'screening'])->assertStatus(400)->json('errors.0.message');
        $this->assertStringContainsString('abgelehnt', $message);
        $this->assertStringNotContainsString('rejected', $message);
    }

    // ── A new offer after the last one ended ─────────────────────────

    /** @return array<string, array{array<string, mixed>}> */
    public static function endedOffers(): array
    {
        return [
            'declined' => [['status' => 'rejected']],
            'withdrawn' => [['status' => 'withdrawn']],
            'expired' => [['status' => 'pending', 'expires_at' => '2027-06-30 12:00:00']],
        ];
    }

    /** @dataProvider endedOffers */
    public function test_a_new_offer_can_follow_one_that_ended_and_can_be_accepted(array $ended): void
    {
        $old = $this->offer($ended);
        $this->as($this->poster);

        $new = $this->apiPost("/v2/jobs/applications/{$this->application->id}/offer", ['salary_offered' => 16, 'message' => 'Better pay'])
            ->assertStatus(201)->json('data');

        // A new number: a page still showing the old offer cannot accept terms its reader never saw.
        $this->assertNotSame($old->id, $new['id']);
        $this->assertSame(['pending', 16], [$new['status'], $new['salary_offered']]);
        $this->assertSame(1, DB::table('job_offers')->where('application_id', $this->application->id)->count());
        $this->assertSame(1, DB::table('notifications')->where('user_id', $this->applicant->id)
            ->where('idempotency_key', "job-hiring:offer_received:{$new['id']}:{$this->applicant->id}")->count());

        $this->as($this->applicant);
        $this->apiPut("/v2/jobs/offers/{$old->id}/accept")->assertStatus(422);
        $this->apiPut("/v2/jobs/offers/{$new['id']}/accept")->assertOk();
        $this->assertSame('filled', $this->vacancy->fresh()->status);
    }

    // ── Plain reasons ────────────────────────────────────────────────

    public function test_an_offer_that_cannot_be_made_says_why(): void
    {
        $this->as($this->poster);
        $make = fn () => $this->apiPost("/v2/jobs/applications/{$this->application->id}/offer", ['message' => 'Hi']);

        $this->offer();
        $this->assertRefused($make(), 'OFFER_ALREADY_OPEN', 'api.job_offer_already_open');

        DB::table('job_offers')->delete();
        $this->vacancy->update(['status' => 'filled']);
        $this->assertRefused($make(), 'JOB_FILLED', 'api.job_already_filled');

        $this->application->update(['status' => 'withdrawn', 'stage' => 'withdrawn']);
        $this->assertRefused($make(), 'APPLICATION_CLOSED', 'api.job_application_closed');
    }

    public function test_an_offer_that_cannot_be_answered_says_why(): void
    {
        $offer = $this->offer(['expires_at' => '2027-06-30 12:00:00']);
        $this->as($this->applicant);
        $this->assertRefused($this->apiPut("/v2/jobs/offers/{$offer->id}/accept"), 'OFFER_EXPIRED', 'api.job_offer_expired');

        $offer->update(['status' => 'withdrawn']);
        $this->assertRefused($this->apiPut("/v2/jobs/offers/{$offer->id}/accept"), 'OFFER_WITHDRAWN', 'api.job_offer_was_withdrawn');
        $this->assertRefused($this->apiPut("/v2/jobs/offers/{$offer->id}/reject"), 'OFFER_WITHDRAWN', 'api.job_offer_was_withdrawn');

        $offer->update(['status' => 'rejected']);
        $this->assertRefused($this->apiPut("/v2/jobs/offers/{$offer->id}/accept"), 'OFFER_ALREADY_ANSWERED', 'api.job_offer_already_answered');

        // Somebody else was hired, which withdrew this offer.
        $offer->update(['status' => 'withdrawn']);
        $this->vacancy->update(['status' => 'filled']);
        $this->assertRefused($this->apiPut("/v2/jobs/offers/{$offer->id}/accept"), 'JOB_FILLED', 'api.job_already_filled');

        // A stranger learns nothing about it.
        $this->as(User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]));
        $this->assertRefused($this->apiPut("/v2/jobs/offers/{$offer->id}/accept"), 'RESOURCE_FORBIDDEN', 'api.job_offer_accept_failed');
    }

    public function test_an_interview_that_cannot_be_arranged_or_answered_says_why(): void
    {
        $this->as($this->poster);
        $url = "/v2/jobs/applications/{$this->application->id}/interview";
        $past = $this->apiPost($url, ['scheduled_at' => '2027-06-01T10:00:00Z']);
        $this->assertRefused($past, 'INTERVIEW_TIME_INVALID', 'api.job_interview_time_invalid');
        $this->assertSame('scheduled_at', $past->json('errors.0.field'));
        $this->assertRefused($this->apiPost($url, ['scheduled_at' => 'soon']), 'INTERVIEW_TIME_INVALID', 'api.job_interview_time_invalid');

        $interview = $this->interview(['status' => 'cancelled']);
        $this->as($this->applicant);
        $this->assertRefused($this->apiPut("/v2/jobs/interviews/{$interview->id}/accept"), 'INTERVIEW_CANCELLED', 'api.job_interview_was_cancelled');
        $interview->update(['status' => 'declined']);
        $this->assertRefused($this->apiPut("/v2/jobs/interviews/{$interview->id}/accept"), 'INTERVIEW_ALREADY_ANSWERED', 'api.job_interview_already_answered');
        $interview->update(['status' => 'accepted']);
        $this->assertRefused($this->apiPut("/v2/jobs/interviews/{$interview->id}/decline"), 'INTERVIEW_ALREADY_ANSWERED', 'api.job_interview_already_answered');
    }

    // ── Calendar ─────────────────────────────────────────────────────

    public function test_the_employer_can_download_the_calendar_file_too(): void
    {
        $interview = $this->interview();
        foreach ([$this->poster, $this->applicant] as $person) {
            $this->as($person);
            $file = $this->apiGet("/v2/jobs/interviews/{$interview->id}/calendar")->assertOk();
            $this->assertStringContainsString('DTSTART:20270715T080000Z', (string) $file->getContent());
        }
        $this->as(User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]));
        $this->apiGet("/v2/jobs/interviews/{$interview->id}/calendar")->assertStatus(403);
    }

    public function test_the_answer_for_one_offer_carries_the_offer_and_nothing_about_the_people(): void
    {
        $this->application->update(['reviewer_notes' => 'Not our first choice.']);
        $this->offer();
        foreach ([$this->applicant, $this->poster] as $person) {
            $this->as($person);
            $answer = $this->apiGet("/v2/jobs/applications/{$this->application->id}/offer")->assertOk();
            $this->assertSame('pending', $answer->json('data.status'));
            $this->assertArrayNotHasKey('user_id', $answer->json('data'));
            foreach (['Not our first choice.', 'private-name', 'moderation_notes'] as $private) {
                $this->assertStringNotContainsString($private, (string) $answer->getContent());
            }
        }
    }

    public function test_an_offer_under_blind_hiring_does_not_say_who_it_went_to(): void
    {
        $this->vacancy->update(['blind_hiring' => true]);
        $this->as($this->poster);

        $answer = $this->apiPost("/v2/jobs/applications/{$this->application->id}/offer", ['message' => 'Join us'])->assertStatus(201);
        $this->assertArrayNotHasKey('user_id', $answer->json('data'));
    }

    private function as(User $user): void
    {
        Sanctum::actingAs($user, ['*']);
    }

    private function move(string $status, array $more = []): \Illuminate\Testing\TestResponse
    {
        return $this->apiPut("/v2/jobs/applications/{$this->application->id}", ['status' => $status] + $more);
    }

    private function assertRefused(\Illuminate\Testing\TestResponse $response, string $code, string $wording): void
    {
        $this->assertSame(422, $response->status(), (string) $response->getContent());
        $this->assertSame([$code, __($wording)], [$response->json('errors.0.code'), $response->json('errors.0.message')]);
        $this->assertNotSame($wording, __($wording));
    }

    private function offer(array $more = []): JobOffer
    {
        return JobOffer::create($more + [
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id, 'application_id' => $this->application->id,
            'user_id' => $this->applicant->id, 'status' => 'pending',
        ]);
    }

    private function interview(array $more = []): JobInterview
    {
        return JobInterview::create($more + [
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id, 'application_id' => $this->application->id,
            'proposed_by' => $this->poster->id, 'interview_type' => 'phone', 'scheduled_at' => '2027-07-15 08:00:00',
            'duration_mins' => 30, 'status' => 'proposed',
        ]);
    }
}
