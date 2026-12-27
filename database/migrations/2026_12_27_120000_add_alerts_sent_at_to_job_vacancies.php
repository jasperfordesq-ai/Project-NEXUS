<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Job alerts go out once per job, the first time members can see it: when it is
 * posted, published from a draft or approved. This column remembers that they did.
 *
 * Jobs members could already see are marked, so that reopening an old one does
 * not alert everybody again. The column goes last, so the ALTER is metadata only.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('job_vacancies') || Schema::hasColumn('job_vacancies', 'alerts_sent_at')) {
            return;
        }

        DB::statement('ALTER TABLE `job_vacancies` ADD COLUMN `alerts_sent_at` DATETIME NULL DEFAULT NULL, ALGORITHM=INSTANT, LOCK=NONE');

        // `updated_at` is named so that MariaDB does not set it to now.
        DB::statement(
            "UPDATE `job_vacancies` SET `alerts_sent_at` = `created_at`, `updated_at` = `updated_at`
             WHERE (`status` <> 'draft' AND (`moderation_status` IS NULL OR `moderation_status` = 'approved'))
                OR (`moderation_status` IN ('pending_review', 'flagged') AND `moderated_at` IS NOT NULL)"
        );
    }

    public function down(): void
    {
        if (Schema::hasTable('job_vacancies') && Schema::hasColumn('job_vacancies', 'alerts_sent_at')) {
            DB::statement('ALTER TABLE `job_vacancies` DROP COLUMN `alerts_sent_at`');
        }
    }
};
