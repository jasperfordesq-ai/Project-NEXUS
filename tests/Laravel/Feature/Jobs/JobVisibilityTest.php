<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Jobs;

use App\Models\JobVacancy;
use App\Models\User;
use App\Services\BlockUserService;
use App\Services\JobVacancyService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** Who may see a job, and which of its fields. */
class JobVisibilityTest extends TestCase
{
    use DatabaseTransactions;

    private function member(array $overrides = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active', 'is_approved' => true, 'role' => 'member',
        ], $overrides));
    }

    private function job(User $poster, array $overrides = []): JobVacancy
    {
        return JobVacancy::factory()->forTenant($this->testTenantId)->create(array_merge([
            'user_id' => $poster->id, 'status' => 'open', 'moderation_status' => 'approved', 'type' => 'volunteer',
            'contact_email' => 'poster@example.org', 'contact_phone' => '+15551234567',
        ], $overrides));
    }

    private function actAs(User $user): void
    {
        Sanctum::actingAs($user, ['*']);
    }

    private function applyTo(JobVacancy $job, User $applicant): void
    {
        DB::table('job_vacancy_applications')->insert([
            'tenant_id' => $this->testTenantId, 'vacancy_id' => $job->id, 'user_id' => $applicant->id,
            'status' => 'applied', 'stage' => 'applied', 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function save(JobVacancy $job, User $member): void
    {
        DB::table('saved_jobs')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'job_id' => $job->id, 'saved_at' => now(),
        ]);
    }

    /** @return int[] */
    private function idsFrom(string $uri): array
    {
        return array_column($this->apiGet($uri)->assertOk()->json('data'), 'id');
    }

    public function test_people_who_blocked_each_other_do_not_see_each_others_jobs(): void
    {
        [$poster, $viewer] = [$this->member(), $this->member()];
        $job = $this->job($poster, ['title' => 'Blocked pair job']);
        $this->save($job, $viewer);
        $service = app(JobVacancyService::class);

        foreach ([[$poster, $viewer], [$viewer, $poster]] as [$by, $of]) {
            BlockUserService::block($by->id, $of->id);
            $this->actAs($viewer);

            $this->assertNotContains($job->id, $this->idsFrom('/v2/jobs?per_page=100&search=Blocked+pair'));
            $this->assertNotContains($job->id, $this->idsFrom('/v2/jobs/saved?per_page=100'));
            $this->assertNotContains($job->id, array_column($service->getRecommended($viewer->id, 20), 'id'));
            $this->apiGet("/v2/jobs/{$job->id}")->assertNotFound();
            $this->apiPost("/v2/jobs/{$job->id}/save")->assertNotFound();

            BlockUserService::unblock($by->id, $of->id);
            $this->assertContains($job->id, $this->idsFrom('/v2/jobs?per_page=100&search=Blocked+pair'));
        }
    }

    public function test_an_application_still_reaches_its_job_after_a_block(): void
    {
        [$poster, $applicant] = [$this->member(), $this->member()];
        $job = $this->job($poster);
        $this->applyTo($job, $applicant);
        BlockUserService::block($poster->id, $applicant->id);

        $this->actAs($applicant);
        $this->apiGet("/v2/jobs/{$job->id}")->assertOk()->assertJsonPath('data.has_applied', true);
    }

    public function test_a_suspended_members_jobs_are_hidden(): void
    {
        $poster = $this->member();
        $job = $this->job($poster, ['title' => 'Suspended poster job']);
        DB::table('users')->where('id', $poster->id)->update(['status' => 'suspended']);
        $viewer = $this->member();
        $this->actAs($viewer);

        $this->assertNotContains($job->id, $this->idsFrom('/v2/jobs?per_page=100&search=Suspended+poster'));
        $this->assertNotContains($job->id, array_column(app(JobVacancyService::class)->getRecommended($viewer->id, 20), 'id'));
        $this->apiGet("/v2/jobs/{$job->id}")->assertNotFound();
    }

    /** Explore, the assistant's two searches, saved items and the list sent to search engines. */
    public function test_the_same_people_are_left_out_wherever_else_jobs_are_shown(): void
    {
        [$viewer, $blocked, $suspended, $neighbour] = [$this->member(), $this->member(), $this->member(), $this->member()];
        $hidden = [$this->job($blocked, ['title' => 'Zebra keeper A'])->id, $this->job($suspended, ['title' => 'Zebra keeper B'])->id];
        $shown = $this->job($neighbour, ['title' => 'Zebra keeper C'])->id;
        $held = $this->job($neighbour, ['title' => 'Zebra keeper D', 'moderation_status' => 'pending_review'])->id;
        DB::table('user_blocks')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => $blocked->id, 'blocked_user_id' => $viewer->id, 'created_at' => now(),
        ]);
        DB::table('users')->where('id', $suspended->id)->update(['status' => 'suspended']);
        \Illuminate\Support\Facades\Cache::flush();

        $explore = app(\App\Services\ExploreService::class)->getExploreData($viewer->id)['latest_jobs'];
        $this->assertContains($shown, array_column($explore, 'id'));
        $this->assertSame([], array_intersect($hidden, array_column($explore, 'id')));
        $this->assertArrayNotHasKey('author_id', $explore[0]);

        $found = (new \App\Services\AI\Tools\SearchJobsTool())->execute(['query' => 'Zebra keeper', 'limit' => 8], $viewer->id);
        $this->assertSame([$shown], array_column($found['results'], 'id'));

        foreach ([$hidden[0] => false, $hidden[1] => false, $shown => true] as $id => $visible) {
            $this->assertSame($visible, \App\Support\SavedItemVisibility::canView('job', $id, $viewer->id));
        }

        $semantic = DB::table('job_vacancies')->whereIn('id', [...$hidden, $shown]);
        (new \ReflectionMethod(\App\Services\AI\Tools\SemanticSearchTool::class, 'applyVisibilityFilters'))
            ->invoke(app(\App\Services\AI\Tools\SemanticSearchTool::class), $semantic, 'job', $viewer->id, $this->testTenantId);
        $this->assertSame([$shown], $semantic->pluck('id')->all());

        $urls = (new \ReflectionMethod(\App\Services\SitemapService::class, 'getJobUrls'))
            ->invoke(app(\App\Services\SitemapService::class), $this->testTenantId, 'https://example.org');
        $sitemap = json_encode($urls, JSON_UNESCAPED_SLASHES);
        $this->assertStringContainsString("/jobs/{$shown}", $sitemap);
        $this->assertStringNotContainsString("/jobs/{$held}", $sitemap);
        $this->assertStringNotContainsString("/jobs/{$hidden[1]}", $sitemap);
    }

    public function test_an_applicant_can_open_the_job_whatever_happened_to_it(): void
    {
        [$poster, $applicant, $other] = [$this->member(), $this->member(), $this->member()];

        foreach ([
            ['status' => 'filled'],
            ['status' => 'closed'],
            ['status' => 'open', 'deadline' => now()->subDays(3)],
            ['status' => 'draft', 'moderation_status' => 'pending_review', 'spam_score' => 40, 'spam_flags' => ['links']],
            ['status' => 'closed', 'moderation_status' => 'rejected', 'moderation_notes' => 'Private note'],
        ] as $state) {
            $job = $this->job($poster, $state);
            $this->applyTo($job, $applicant);

            $this->actAs($applicant);
            $answer = $this->apiGet("/v2/jobs/{$job->id}")->assertOk()
                ->assertJsonPath('data.has_applied', true)
                ->assertJsonPath('data.can_manage', false)
                ->assertJsonPath('data.accepting_applications', false)
                ->json('data');
            // An applicant is not told that the job is with the moderators.
            $this->assertNull($answer['moderation_status'] === 'approved' ? null : $answer['moderation_status']);
            $this->assertNull($answer['moderation_notes']);
            $this->assertNotSame('draft', $answer['status']);

            $this->actAs($other);
            $this->apiGet("/v2/jobs/{$job->id}")->assertNotFound();
        }
    }

    public function test_moderators_notes_and_spam_marks_are_sent_to_nobody_and_the_owner_gets_the_reason(): void
    {
        [$poster, $viewer] = [$this->member(), $this->member()];
        $private = ['moderated_by', 'moderated_at', 'spam_score', 'spam_flags', 'alerts_sent_at',
            'creation_idempotency_key_hash', 'creation_request_hash'];
        $live = $this->job($poster, ['title' => 'Noted live job', 'moderation_notes' => 'Poster was rude', 'moderated_at' => now(),
            'moderated_by' => $viewer->id, 'spam_score' => 12, 'spam_flags' => ['links']]);
        $refused = $this->job($poster, ['status' => 'closed', 'moderation_status' => 'rejected',
            'moderation_notes' => 'Please say where the work is.', 'spam_score' => 12]);
        $waiting = $this->job($poster, ['status' => 'draft', 'moderation_status' => 'pending_review', 'moderation_notes' => 'Ask Sam']);
        $this->save($live, $viewer);

        $this->actAs($viewer);
        $answers = [
            $this->apiGet("/v2/jobs/{$live->id}")->assertOk()->json('data'),
            ...$this->apiGet('/v2/jobs?per_page=100&search=Noted+live')->json('data'),
            ...$this->apiGet('/v2/jobs/saved')->json('data'),
        ];
        $this->assertCount(3, $answers);
        foreach ($answers as $answer) {
            $this->assertSame([], array_intersect($private, array_keys($answer)));
            $this->assertNull($answer['moderation_notes']);
        }

        $this->actAs($poster);
        $mine = $this->apiGet('/v2/jobs/my-postings')->assertOk()->json('data');
        foreach ([...$mine, $this->apiGet("/v2/jobs/{$refused->id}")->json('data')] as $answer) {
            $this->assertSame([], array_intersect($private, array_keys($answer)));
        }
        $reasons = array_column($mine, 'moderation_notes', 'id');
        $this->assertSame('Please say where the work is.', $reasons[$refused->id]);
        $this->assertNull($reasons[$live->id]);
        $this->assertNull($reasons[$waiting->id]);
    }

    public function test_contact_details_go_to_signed_in_readers_of_the_job_only(): void
    {
        [$poster, $viewer] = [$this->member(), $this->member()];
        $job = $this->job($poster, ['title' => 'Contact detail job']);

        $this->apiGet("/v2/jobs/{$job->id}")->assertUnauthorized();

        $this->actAs($viewer);
        $this->apiGet("/v2/jobs/{$job->id}")->assertOk()
            ->assertJsonPath('data.contact_email', 'poster@example.org')->assertJsonPath('data.contact_phone', '+15551234567');
        $listed = collect($this->apiGet('/v2/jobs?per_page=100&search=Contact+detail')->json('data'))->firstWhere('id', $job->id);
        $this->assertNull($listed['contact_email']);
        $this->assertNull($listed['contact_phone']);
    }

    public function test_can_manage_follows_the_rule_of_the_applications_route(): void
    {
        [$poster, $manager, $reviewer, $stranger] = [$this->member(), $this->member(), $this->member(), $this->member()];
        $admin = $this->member(['role' => 'admin']);
        $broker = $this->member(['role' => 'broker']);
        DB::table('users')->where('id', $broker->id)->update(['is_admin' => 1]);
        $job = $this->job($poster);
        foreach ([[$manager, 'manager'], [$reviewer, 'reviewer']] as [$person, $role]) {
            DB::table('job_vacancy_team')->insert([
                'tenant_id' => $this->testTenantId, 'vacancy_id' => $job->id, 'user_id' => $person->id,
                'role' => $role, 'added_by' => $poster->id, 'created_at' => now(),
            ]);
        }

        foreach ([[$poster, true], [$manager, true], [$admin, true], [$reviewer, false], [$broker->fresh(), false], [$stranger, false]] as [$person, $expected]) {
            $this->actAs($person);
            $this->apiGet("/v2/jobs/{$job->id}")->assertOk()->assertJsonPath('data.can_manage', $expected);
            $this->apiGet("/v2/jobs/{$job->id}/applications")->assertStatus($expected ? 200 : 403);
        }

        // Nor does a stale administrator flag open a job that is not public.
        DB::table('job_vacancies')->where('id', $job->id)->update(['status' => 'draft']);
        $this->actAs($broker->fresh());
        $this->apiGet("/v2/jobs/{$job->id}")->assertNotFound();
    }

    public function test_opening_a_job_you_manage_is_not_counted_as_a_view(): void
    {
        [$poster, $viewer] = [$this->member(), $this->member()];
        $job = $this->job($poster, ['views_count' => 0]);

        $this->actAs($poster);
        $this->apiGet("/v2/jobs/{$job->id}")->assertOk();
        $this->assertSame(0, (int) $job->fresh()->views_count);

        $this->actAs($viewer);
        $this->apiGet("/v2/jobs/{$job->id}")->assertOk();
        $this->assertSame(1, (int) $job->fresh()->views_count);
    }

    public function test_only_a_job_the_member_can_see_can_be_saved(): void
    {
        [$poster, $viewer] = [$this->member(), $this->member()];
        $this->actAs($viewer);
        foreach ([
            ['status' => 'draft', 'moderation_status' => null],
            ['status' => 'draft', 'moderation_status' => 'pending_review'],
            ['status' => 'closed', 'moderation_status' => 'rejected'],
            ['status' => 'closed'],
        ] as $state) {
            $hidden = $this->job($poster, $state);
            $this->apiPost("/v2/jobs/{$hidden->id}/save")->assertNotFound()
                ->assertJsonPath('errors.0.code', 'RESOURCE_NOT_FOUND');
            $this->assertSame(0, DB::table('saved_jobs')->where('job_id', $hidden->id)->count());
        }

        $this->apiPost("/v2/jobs/{$this->job($poster)->id}/save")->assertCreated();
    }

    public function test_saved_jobs_keep_closed_ones_leave_out_hidden_ones_and_send_typed_fields(): void
    {
        [$poster, $viewer] = [$this->member(), $this->member()];
        $typed = ['benefits' => ['Tea', 'Travel'], 'type' => 'paid', 'salary_min' => 12.5, 'salary_max' => 15, 'is_remote' => true];
        $filled = $this->job($poster, $typed + ['status' => 'filled']);
        $expired = $this->job($poster, ['deadline' => now()->subDays(2)]);
        $hidden = [
            $this->job($poster, ['status' => 'draft', 'moderation_status' => null]),
            $this->job($poster, ['status' => 'draft', 'moderation_status' => 'pending_review']),
            $this->job($poster, ['status' => 'closed', 'moderation_status' => 'rejected']),
        ];
        foreach ([$filled, $expired, ...$hidden] as $job) {
            $this->save($job, $viewer);
        }

        $this->actAs($viewer);
        $saved = $this->apiGet('/v2/jobs/saved')->assertOk()->json('data');

        $this->assertEqualsCanonicalizing([$filled->id, $expired->id], array_column($saved, 'id'));
        $row = collect($saved)->firstWhere('id', $filled->id);
        $this->assertSame(['Tea', 'Travel'], $row['benefits']);
        $this->assertSame(12.5, $row['salary_min']);
        $this->assertTrue($row['is_remote']);
        $this->assertTrue($row['is_saved']);
        $this->assertNotEmpty($row['saved_at']);
        $this->assertSame('filled', $row['status']);
        $this->assertFalse($row['accepting_applications']);
        $this->assertNotSame('', $row['creator']['name']);

        // What the list shows can be opened; what it hides cannot.
        $this->apiGet("/v2/jobs/{$filled->id}")->assertOk();
        $this->apiGet("/v2/jobs/{$expired->id}")->assertOk();
        $this->apiGet("/v2/jobs/{$hidden[1]->id}")->assertNotFound();
    }

    public function test_my_postings_and_recommended_carry_the_posters_name(): void
    {
        [$poster, $viewer] = [$this->member(['first_name' => 'Marguerite']), $this->member()];
        $job = $this->job($poster);

        $this->actAs($poster);
        $this->assertStringContainsString('Marguerite', $this->apiGet('/v2/jobs/my-postings')->json('data.0.creator.name'));
        $recommended = collect(app(JobVacancyService::class)->getRecommended($viewer->id, 20))->firstWhere('id', $job->id);
        $this->assertStringContainsString('Marguerite', $recommended['creator']['name']);
    }

    public function test_search_finds_a_job_by_place_and_by_organisation(): void
    {
        $organisationId = DB::table('organizations')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Quillfeather Trust', 'created_at' => now(),
        ]);
        $job = $this->job($this->member(), ['location' => 'Zennorby', 'organization_id' => $organisationId]);
        $this->actAs($this->member());

        foreach (['zennorby', 'Quillfeather', 'Zennorby|nothingatall'] as $words) {
            $this->assertContains($job->id, $this->idsFrom('/v2/jobs?search=' . urlencode($words)), $words);
        }
    }
}
