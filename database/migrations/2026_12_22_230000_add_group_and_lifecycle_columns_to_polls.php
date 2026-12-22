<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * A poll's group, and the mark that staff hid it, used to live only on its
 * feed_activity row, so removing the feed row opened the poll to the whole
 * community. The poll now carries both. It also records when and by whom it was closed, and
 * which of its once-only notices have been sent.
 *
 * Columns are added at the end of the table and the enum value is appended, so
 * every ALTER is metadata only while the other colour is still serving. Until
 * that colour is gone it writes both on the feed row only: readers look there
 * too, and polls:process-lifecycle copies them across.
 */
return new class extends Migration
{
    private const COLUMNS = [
        'group_id' => 'INT UNSIGNED NULL DEFAULT NULL',
        'closed_at' => 'DATETIME NULL DEFAULT NULL',
        'closed_by' => 'INT NULL DEFAULT NULL',
        'results_notified_at' => 'DATETIME NULL DEFAULT NULL',
        'closing_reminder_sent_at' => 'DATETIME NULL DEFAULT NULL',
        'is_hidden' => 'TINYINT(1) NOT NULL DEFAULT 0',
    ];

    public function up(): void
    {
        if (Schema::hasTable('polls')) {
            foreach (self::COLUMNS as $column => $definition) {
                if (! Schema::hasColumn('polls', $column)) {
                    DB::statement("ALTER TABLE `polls` ADD COLUMN `{$column}` {$definition}, ALGORITHM=INSTANT, LOCK=NONE");
                }
            }

            if (DB::select("SHOW INDEX FROM `polls` WHERE Key_name = 'idx_polls_tenant_group'") === []) {
                DB::statement('ALTER TABLE `polls` ADD INDEX `idx_polls_tenant_group` (`tenant_id`, `group_id`), ALGORITHM=INPLACE, LOCK=NONE');
            }

            DB::statement("
                UPDATE polls p
                JOIN feed_activity fa
                    ON fa.tenant_id = p.tenant_id AND fa.source_type = 'poll' AND fa.source_id = p.id
                SET p.group_id = fa.group_id
                WHERE p.group_id IS NULL AND fa.group_id IS NOT NULL
            ");

            DB::statement("
                UPDATE polls p
                JOIN feed_activity fa
                    ON fa.tenant_id = p.tenant_id AND fa.source_type = 'poll' AND fa.source_id = p.id
                SET p.is_hidden = 1
                WHERE p.is_hidden = 0 AND (fa.is_hidden = 1 OR fa.is_visible = 0)
            ");

            // Polls that closed before this feature existed must never announce
            // their result.
            DB::table('polls')
                ->whereNull('results_notified_at')
                ->where(function ($closed): void {
                    $closed->where('is_active', 0)->orWhere('end_date', '<=', now());
                })
                ->update(['results_notified_at' => now()]);
        }

        // A poll held by the spam check needs a moderation queue row.
        if (Schema::hasTable('content_moderation_queue')) {
            $type = DB::select("SHOW COLUMNS FROM `content_moderation_queue` LIKE 'content_type'")[0]->Type ?? '';
            if (! str_contains((string) $type, "'poll'")) {
                DB::statement(
                    "ALTER TABLE `content_moderation_queue` MODIFY `content_type`
                     ENUM('post','listing','event','comment','group','poll') NOT NULL, ALGORITHM=INSTANT, LOCK=NONE"
                );
            }
        }
    }

    public function down(): void
    {
        if (! Schema::hasTable('polls')) {
            return;
        }

        if (DB::select("SHOW INDEX FROM `polls` WHERE Key_name = 'idx_polls_tenant_group'") !== []) {
            DB::statement('ALTER TABLE `polls` DROP INDEX `idx_polls_tenant_group`');
        }
        foreach (array_keys(self::COLUMNS) as $column) {
            if (Schema::hasColumn('polls', $column)) {
                DB::statement("ALTER TABLE `polls` DROP COLUMN `{$column}`");
            }
        }
        // The enum value stays: rows may already use it.
    }
};
