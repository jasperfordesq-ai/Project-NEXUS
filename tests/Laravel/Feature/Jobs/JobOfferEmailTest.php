<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Jobs;

use App\Core\TenantContext;
use App\Models\JobApplication;
use App\Models\JobOffer;
use App\Models\JobVacancy;
use App\Models\User;
use App\Services\JobHiringDeliveryService;
use App\Services\JobOfferService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/** An offer used to be told by a bell and a push only, so a member without the app could miss it. */
final class JobOfferEmailTest extends TestCase
{
    use DatabaseTransactions;

    private User $poster;
    private User $applicant;
    private JobVacancy $vacancy;
    private JobApplication $application;
    /** @var \ArrayObject<int, array<string, mixed>> */
    private \ArrayObject $sent;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->poster = $this->member('de');
        $this->applicant = $this->member('ga');
        $this->vacancy = JobVacancy::factory()->create([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->poster->id, 'title' => 'Garden helper',
            'type' => 'volunteer', 'status' => 'open', 'moderation_status' => 'approved',
        ]);
        $this->application = $this->applyAs($this->applicant);

        $this->sent = $sent = new \ArrayObject();
        $this->app->instance(JobHiringDeliveryService::class, new class($sent) extends JobHiringDeliveryService {
            public function __construct(private \ArrayObject $sent) {}

            protected function dispatchPush(int $userId, string $category, string $message, string $link): void {}

            protected function dispatchRealtime(int $userId, string $title, array $payload): void {}

            protected function dispatchEmail(object $recipient, array $email, string $key, int $tenantId): void
            {
                $this->sent->append(['to' => (int) $recipient->id] + $email);
            }
        });
    }

    public function test_the_applicant_is_told_in_their_language_where_to_answer_and_until_when(): void
    {
        $this->offer(['message' => 'Secret terms', 'salary_offered' => 31000, 'expires_at' => '2099-01-05']);

        $this->assertCount(1, $this->sent);
        $email = $this->sent[0];
        $this->assertSame((int) $this->applicant->id, $email['to']);
        $this->assertSame('job_offer', $email['category']);
        $this->assertSame('/jobs/my-applications', $email['link']);
        $this->assertSame('Tá tairiscint phoist agat — Garden helper', $email['subject']);
        $this->assertStringContainsString('Tabhair freagra faoin 5 Eanáir 2099', $email['body']);
        $this->assertStringNotContainsString('Secret', implode(' ', $email));
        $this->assertStringNotContainsString('31', implode(' ', $email));
    }

    public function test_no_last_day_is_named_when_there_is_none(): void
    {
        $this->offer([]);

        $this->assertStringNotContainsString('Tabhair freagra', $this->sent[0]['body']);
    }

    public function test_the_poster_is_told_the_answer(): void
    {
        $offer = $this->offer([]);
        $this->assertTrue(JobOfferService::reject($offer, (int) $this->applicant->id));
        $second = $this->offer([]);
        $this->assertTrue(JobOfferService::accept($second, (int) $this->applicant->id));

        $toPoster = array_values(array_filter((array) $this->sent, fn (array $email): bool => $email['to'] === (int) $this->poster->id));
        $this->assertSame(
            ['Ihr Stellenangebot wurde abgelehnt — Garden helper', 'Ihr Stellenangebot wurde angenommen — Garden helper'],
            array_column($toPoster, 'subject'),
        );
        $this->assertSame("/jobs/{$this->vacancy->id}#applications", $toPoster[0]['link']);
    }

    public function test_the_applicant_is_told_when_the_offer_is_withdrawn(): void
    {
        $offer = $this->offer([]);
        $this->assertTrue(JobOfferService::withdraw($offer, (int) $this->poster->id));

        $this->assertSame('Tarraingíodh siar tairiscint phoist — Garden helper', $this->sent[1]['subject']);
        $this->assertSame((int) $this->applicant->id, $this->sent[1]['to']);
        $this->assertSame(['Féach ar m’iarratais', '/jobs/my-applications'], [$this->sent[1]['cta'], $this->sent[1]['link']]);
    }

    public function test_an_offer_that_ends_because_somebody_else_took_the_job_is_told_too(): void
    {
        $other = $this->member('en');
        $this->application = $this->applyAs($other);
        $this->offer([]);
        $this->application = JobApplication::where('user_id', $this->applicant->id)->firstOrFail();
        $first = $this->offer([]);

        $this->assertTrue(JobOfferService::accept($first, (int) $this->applicant->id));

        $toOther = array_values(array_filter((array) $this->sent, fn (array $email): bool => $email['to'] === (int) $other->id));
        $this->assertSame(['You have a job offer — Garden helper', 'A job offer was withdrawn — Garden helper'], array_column($toOther, 'subject'));
    }

    /** @return array<string, array{string, string}> */
    public static function offersNobodyCanAnswer(): array
    {
        return ['out of time' => ['pending', '-1 hour'], 'accepted already' => ['accepted', '+1 week'], 'declined already' => ['rejected', '+1 week']];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('offersNobodyCanAnswer')]
    public function test_a_late_retry_does_not_invite_an_answer_to_an_offer_that_cannot_be_answered(string $status, string $lastMoment): void
    {
        $offer = JobOffer::create([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id, 'application_id' => $this->application->id,
            'user_id' => $this->applicant->id, 'status' => $status, 'expires_at' => now()->modify($lastMoment),
        ]);
        JobHiringDeliveryService::record($this->testTenantId, 'offer_received', (int) $offer->id, (int) $this->applicant->id);

        $this->assertTrue(app(JobHiringDeliveryService::class)->dispatchForEvent(
            $this->testTenantId, 'offer_received', (int) $offer->id, (int) $this->applicant->id,
        ));
        $this->assertCount(0, $this->sent);
    }

    public function test_every_language_has_its_own_words(): void
    {
        // Tests load three languages only, so the files are read as they are.
        $words = fn (string $locale): array => array_filter(
            json_decode((string) file_get_contents(lang_path("{$locale}/emails_misc.json")), true)['jobs'],
            fn (string $key): bool => str_starts_with($key, 'offer_email_'),
            ARRAY_FILTER_USE_KEY,
        );
        $english = $words('en');
        $this->assertCount(12, $english);

        foreach (['de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ja', 'ar', 'ga'] as $locale) {
            $translated = $words($locale);
            foreach ($english as $key => $text) {
                $this->assertNotSame($text, $translated[$key], "{$locale} {$key}");
                foreach (['{{title}}', '{{date}}'] as $placeholder) {
                    $this->assertSame(substr_count($text, $placeholder), substr_count($translated[$key], $placeholder), "{$locale} {$key}");
                }
            }
        }
    }

    /** @param array<string, mixed> $terms */
    private function offer(array $terms): int
    {
        $offer = JobOfferService::create((int) $this->application->id, (int) $this->poster->id, $terms);
        $this->assertIsArray($offer);

        return (int) $offer['id'];
    }

    private function member(string $language): User
    {
        return User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active', 'is_approved' => true, 'preferred_language' => $language,
        ]);
    }

    private function applyAs(User $member): JobApplication
    {
        return JobApplication::factory()->create([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $this->vacancy->id, 'user_id' => $member->id,
            'status' => 'pending', 'stage' => 'pending',
        ]);
    }
}
