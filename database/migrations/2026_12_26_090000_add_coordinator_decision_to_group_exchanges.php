<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * A group exchange can now wait for a coordinator (status `pending_broker`, in
 * the enum since the table was made but never used). `broker_id` and
 * `broker_notes` already exist; these say since when it has waited, what was
 * decided and when. The decision is stored, not inferred from the status: an
 * approved exchange the organiser later cancels must not read as refused.
 *
 * Columns go at the end of the table, so each ALTER is metadata only.
 */
return new class extends Migration
{
    private const COLUMNS = [
        'approval_requested_at' => 'TIMESTAMP NULL DEFAULT NULL',
        'broker_decision' => 'VARCHAR(20) NULL DEFAULT NULL',
        'broker_decided_at' => 'TIMESTAMP NULL DEFAULT NULL',
    ];

    public function up(): void
    {
        if (! Schema::hasTable('group_exchanges')) {
            return;
        }
        foreach (self::COLUMNS as $column => $definition) {
            if (! Schema::hasColumn('group_exchanges', $column)) {
                DB::statement("ALTER TABLE `group_exchanges` ADD COLUMN `{$column}` {$definition}, ALGORITHM=INSTANT, LOCK=NONE");
            }
        }
    }

    public function down(): void
    {
        foreach (array_keys(self::COLUMNS) as $column) {
            if (Schema::hasTable('group_exchanges') && Schema::hasColumn('group_exchanges', $column)) {
                DB::statement("ALTER TABLE `group_exchanges` DROP COLUMN `{$column}`");
            }
        }
    }
};
