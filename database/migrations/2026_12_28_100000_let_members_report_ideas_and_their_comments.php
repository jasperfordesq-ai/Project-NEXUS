<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Members can report an idea in a challenge, and a comment on one, to their
 * community's coordinators.
 *
 * - `target_type` gains two values, added at the END.
 * - `target_author_id` records who wrote what was reported. Ideas are deleted
 *   outright, so without it an author could delete a reported idea and leave
 *   the coordinators unable to see the report or who it was about.
 *
 * Both are metadata-only: ALGORITHM=INSTANT makes MariaDB refuse rather than
 * rebuild the table. Existing rows are untouched.
 */
return new class extends Migration
{
    private const NEW_TYPES = ['challenge_idea', 'challenge_idea_comment'];

    public function up(): void
    {
        if (! Schema::hasTable('reports')) {
            return;
        }

        $current = $this->targetTypes();
        $missing = array_values(array_diff(self::NEW_TYPES, $current));
        if ($current !== [] && $missing !== []) {
            $types = implode(',', array_map(
                static fn (string $type): string => "'" . str_replace("'", "''", $type) . "'",
                [...$current, ...$missing],
            ));
            DB::statement("ALTER TABLE `reports` MODIFY `target_type` ENUM({$types}) NOT NULL, ALGORITHM=INSTANT, LOCK=NONE");
        }

        if (! Schema::hasColumn('reports', 'target_author_id')) {
            DB::statement('ALTER TABLE `reports` ADD COLUMN `target_author_id` INT(11) NULL DEFAULT NULL, ALGORITHM=INSTANT, LOCK=NONE');
        }
    }

    /**
     * Left in place: taking the values away would destroy members' reports.
     */
    public function down(): void
    {
    }

    /** @return list<string> */
    private function targetTypes(): array
    {
        $type = (string) DB::table('information_schema.COLUMNS')
            ->whereRaw('TABLE_SCHEMA = DATABASE()')
            ->where('TABLE_NAME', 'reports')
            ->where('COLUMN_NAME', 'target_type')
            ->value('COLUMN_TYPE');
        preg_match_all("/'((?:[^']|'')*)'/", $type, $matches);

        return array_map(static fn (string $value): string => str_replace("''", "'", $value), $matches[1]);
    }
};
