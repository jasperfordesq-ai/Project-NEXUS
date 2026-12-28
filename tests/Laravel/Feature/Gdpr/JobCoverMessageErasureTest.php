<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gdpr;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use App\Services\JobGdprService;
use App\Services\JobSavedProfileService;
use App\Services\MemberDataExportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\Laravel\TestCase;

/** The cover message a member keeps for their next job application, when they leave. */
final class JobCoverMessageErasureTest extends TestCase
{
    use DatabaseTransactions;

    private int $leaver;
    private int $other;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        [$this->leaver, $this->other] = User::factory()->forTenant($this->testTenantId)->count(2)->create()->pluck('id')->map(intval(...))->all();
        foreach ([$this->leaver, $this->other] as $member) {
            JobSavedProfileService::save($member, ['cover_text' => "Letter of {$member}"]);
            DB::table('job_alerts')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $member, 'keywords' => 'garden', 'is_active' => 1]);
        }
    }

    public function test_erasing_an_account_deletes_its_cover_message_and_job_alerts_only(): void
    {
        try {
            $service = new class($this->testTenantId) extends GdprService {
                public function generateDataExport(int $userId, ?int $requestId = null): string
                {
                    return '';
                }
            };
            $service->executeAccountDeletion($this->leaver);

            foreach (['job_saved_profiles', 'job_alerts'] as $table) {
                $this->assertDatabaseMissing($table, ['user_id' => $this->leaver]);
                $this->assertDatabaseHas($table, ['user_id' => $this->other]);
            }
        } finally {
            foreach (glob(storage_path("exports/nexus_data_export_{$this->leaver}_*.zip")) ?: [] as $export) {
                @unlink($export);
            }
            TenantContext::reset();
        }
    }

    /** F-781: a member could name any stored file as "their CV", and leaving deleted it. */
    public function test_a_file_named_in_an_old_saved_profile_is_not_deleted_with_the_job_data(): void
    {
        Storage::fake('local');
        Storage::disk('local')->put('job-applications/2/somebody-else.pdf', 'CV');
        DB::table('job_saved_profiles')->where('user_id', $this->leaver)->update(['cv_path' => 'job-applications/2/somebody-else.pdf']);

        $this->assertTrue(JobGdprService::eraseUserData($this->leaver));

        Storage::disk('local')->assertExists('job-applications/2/somebody-else.pdf');
        $this->assertDatabaseMissing('job_saved_profiles', ['user_id' => $this->leaver]);
    }

    public function test_both_data_downloads_have_the_cover_message(): void
    {
        $archive = app(MemberDataExportService::class)->buildArchive($this->leaver);
        $this->assertSame("Letter of {$this->leaver}", $archive['saved_job_message']['cover_text']);

        $saved = JobGdprService::exportUserData($this->leaver)['saved_profile'];

        $this->assertSame("Letter of {$this->leaver}", $saved['cover_text']);
        $this->assertArrayNotHasKey('cv_path', $saved);
    }
}
