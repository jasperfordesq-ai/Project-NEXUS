<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Services;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\JobSavedProfileService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/** A real table, not a stand-in: what matters here is which row and which columns are written. */
final class JobSavedProfileServiceTest extends TestCase
{
    use DatabaseTransactions;

    private int $member;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->member = (int) User::factory()->forTenant($this->testTenantId)->create()->id;
    }

    public function test_a_cover_message_is_kept_without_a_cv(): void
    {
        $this->assertNull(JobSavedProfileService::get($this->member));

        $saved = JobSavedProfileService::save($this->member, ['headline' => '', 'cover_text' => "  I love gardens.\n"]);

        $this->assertSame('I love gardens.', $saved['cover_text']);
        $this->assertSame($saved, JobSavedProfileService::get($this->member));
        $this->assertSame(['headline', 'cover_text', 'updated_at'], array_keys($saved));
    }

    public function test_a_new_message_replaces_the_old_one(): void
    {
        JobSavedProfileService::save($this->member, ['cover_text' => 'First']);
        JobSavedProfileService::save($this->member, ['cover_text' => 'Second']);

        $this->assertSame('Second', JobSavedProfileService::get($this->member)['cover_text']);
        $this->assertSame(1, $this->rows()->count());
    }

    public function test_what_is_not_sent_stays_as_it_is(): void
    {
        JobSavedProfileService::save($this->member, ['headline' => 'Gardener', 'cover_text' => 'Hello']);
        JobSavedProfileService::save($this->member, ['headline' => 'Head gardener']);

        $this->assertSame('Hello', JobSavedProfileService::get($this->member)['cover_text']);
    }

    public function test_an_empty_message_deletes_what_was_kept(): void
    {
        JobSavedProfileService::save($this->member, ['cover_text' => 'Hello']);

        $this->assertNull(JobSavedProfileService::save($this->member, ['headline' => '', 'cover_text' => '  ']));
        $this->assertSame(0, $this->rows()->count());
        $this->assertNull(JobSavedProfileService::save($this->member, ['cover_text' => '']));
    }

    /** Erasing an account used to delete the file a member had named here (F-781). */
    public function test_a_file_address_in_the_request_is_ignored(): void
    {
        JobSavedProfileService::save($this->member, [
            'cover_text' => 'Hello', 'cv_path' => 'job-applications/2/somebody-else.pdf', 'cv_filename' => 'x.pdf', 'cv_size' => 9,
            'user_id' => 1, 'tenant_id' => 999,
        ]);

        $row = $this->rows()->first();
        $this->assertSame(['', '', 0], [$row->cv_path, $row->cv_filename, (int) $row->cv_size]);
    }

    public function test_each_member_and_each_community_keeps_its_own(): void
    {
        $other = (int) User::factory()->forTenant($this->testTenantId)->create()->id;
        JobSavedProfileService::save($this->member, ['cover_text' => 'Mine']);

        $this->assertNull(JobSavedProfileService::get($other));
        TenantContext::setById(999);
        $this->assertNull(JobSavedProfileService::get($this->member));
    }

    private function rows(): \Illuminate\Database\Query\Builder
    {
        return DB::table('job_saved_profiles')->where('user_id', $this->member);
    }
}
