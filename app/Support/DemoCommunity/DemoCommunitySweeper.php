<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

use App\Services\TenantProvisioning\TenantFiles;
use Illuminate\Database\QueryException;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Empties one demo community: every row that belongs to it, but not the
 * community itself. Follows TenantPurgeService, which deletes a community for
 * good, in how it finds the rows.
 *
 * Runs inside the caller's transaction, so a refill that fails later leaves
 * the old content in place.
 *
 * 🔴 It asks DemoCommunityGuard itself before it removes anything, so no other
 * code can use it to empty an ordinary community.
 */
final class DemoCommunitySweeper
{
    /**
     * Rows that can be found only through the person or page they are about:
     * the table has no community id, or allows it to be empty, and no database
     * link takes the row along. Table => [its column, the table that column points at].
     *
     * 🔴 The refill gives people and pages the numbers they had before, so a row
     * left in one of these (a role, or access to billing) would belong to the
     * new account with that number.
     */
    private const UNLINKED = [
        'achievement_celebrations' => ['user_id', 'users'],
        'activity_log' => ['user_id', 'users'],
        'api_logs' => ['user_id', 'users'],
        'billing_delegates' => ['user_id', 'users'],
        'email_log' => ['user_id', 'users'],
        'federation_rate_limits' => ['user_id', 'users'],
        'federation_user_settings' => ['user_id', 'users'],
        'gamification_tour_completions' => ['user_id', 'users'],
        'group_collection_items' => ['group_id', 'groups'],
        'group_custom_field_values' => ['group_id', 'groups'],
        'group_discussion_subscribers' => ['discussion_id', 'group_discussions'],
        'group_exchange_participants' => ['group_exchange_id', 'group_exchanges'],
        'group_tag_assignments' => ['group_id', 'groups'],
        'group_wiki_revisions' => ['page_id', 'group_wiki_pages'],
        'identity_provider_mappings' => ['user_id', 'users'],
        'message_link_previews' => ['message_id', 'messages'],
        'newsletter_queue' => ['user_id', 'users'],
        'personal_access_tokens' => ['tokenable_id', 'users'],
        'post_link_previews' => ['post_id', 'feed_posts'],
        'push_log' => ['user_id', 'users'],
        'sessions' => ['user_id', 'users'],
        'story_highlight_items' => ['highlight_id', 'story_highlights'],
        'user_active_unlockables' => ['user_id', 'users'],
        'user_blocks' => ['user_id', 'users'],
        'user_email_preferences' => ['user_id', 'users'],
        'user_follows' => ['follower_id', 'users'],
        'user_notification_preferences' => ['user_id', 'users'],
        'user_permissions' => ['user_id', 'users'],
        'user_roles' => ['user_id', 'users'],
    ];

    /** Raised by the triggers that keep some history tables from being deleted. */
    private const REFUSED_BY_TRIGGER = '45000';

    /** @return array<string, int> table => rows the database would not let go */
    public static function sweep(int $tenantId): array
    {
        self::refuseUnlessDemo($tenantId);
        $kept = [];

        // First the rows found only through their parent, while it still exists.
        // Links are still enforced here, so whatever hangs on them goes as well.
        // The parents are named one by one: asked for inside the DELETE, the
        // database reads the whole table, other communities' rows included.
        $parents = [];
        foreach (self::childrenWithoutCommunity() as [$table, $column, $parent, $parentColumn, $sharedToo]) {
            $parents["{$parent}.{$parentColumn}"] ??= DB::table($parent)->where('tenant_id', $tenantId)->pluck($parentColumn)->all();
            foreach (array_chunk($parents["{$parent}.{$parentColumn}"], 1000) as $some) {
                DB::table($table)->when($sharedToo, static fn ($rows) => $rows->whereNull('tenant_id'))->whereIn($column, $some)->delete();
            }
        }

        DB::statement('SET FOREIGN_KEY_CHECKS=0');
        try {
            foreach (self::tablesHolding($tenantId) as $table) {
                try {
                    DB::table($table)->where('tenant_id', $tenantId)->delete();
                } catch (QueryException $e) {
                    if ((string) $e->getCode() !== self::REFUSED_BY_TRIGGER) {
                        throw $e;
                    }
                    $kept[$table] = DB::table($table)->where('tenant_id', $tenantId)->count();
                }
            }
        } finally {
            DB::statement('SET FOREIGN_KEY_CHECKS=1');
        }

        return $kept;
    }

    /**
     * Everything uploaded in the community, from the platform's one list of
     * where a community's files are. Ask before the rows are cleared: some
     * files can only be found through them.
     */
    public static function files(int $tenantId): TenantFiles
    {
        self::refuseUnlessDemo($tenantId);

        return TenantFiles::of(DB::table('tenants')->where('id', $tenantId)->first());
    }

    private static function refuseUnlessDemo(int $tenantId): void
    {
        if (($reason = DemoCommunityGuard::reasonToRefuse($tenantId)) !== null) {
            throw new RuntimeException("Community {$tenantId} was not touched, because {$reason}.");
        }
    }

    /** How many rows a clear would remove. */
    public static function count(int $tenantId): int
    {
        $rows = 0;
        foreach (self::tablesHolding($tenantId) as $table) {
            $rows += DB::table($table)->where('tenant_id', $tenantId)->count();
        }

        return $rows;
    }

    /**
     * Only the tables this community has rows in, so a clear never locks a
     * table it has nothing to do in.
     *
     * @return list<string>
     */
    private static function tablesHolding(int $tenantId): array
    {
        $holding = [];
        foreach (array_chunk(array_keys(self::tablesWithCommunity()), 50) as $tables) {
            $asked = implode(' UNION ALL ', array_map(
                static fn (string $table): string => "SELECT '{$table}' AS name FROM DUAL WHERE EXISTS (SELECT 1 FROM `{$table}` WHERE tenant_id = ?)",
                $tables,
            ));
            foreach (DB::select($asked, array_fill(0, count($tables), $tenantId)) as $row) {
                $holding[] = (string) $row->name;
            }
        }

        return $holding;
    }

    /**
     * Every real table with a community id. These lookups are kept separate and
     * matched here: joined in SQL they take many seconds on ~800 tables.
     *
     * @return array<string, bool> table => whether its community id can be empty
     */
    private static function tablesWithCommunity(): array
    {
        $real = DB::table('information_schema.TABLES')->whereRaw('TABLE_SCHEMA = DATABASE()')
            ->where('TABLE_TYPE', 'BASE TABLE')->pluck('TABLE_NAME', 'TABLE_NAME');
        $columns = DB::table('information_schema.COLUMNS')->whereRaw('TABLE_SCHEMA = DATABASE()')
            ->where('COLUMN_NAME', 'tenant_id')->pluck('IS_NULLABLE', 'TABLE_NAME');

        return $columns->intersectByKeys($real)->map(static fn (string $empty): bool => $empty === 'YES')->all();
    }

    /**
     * Rows with no community of their own that go when their parent goes.
     *
     * @return list<array{0: string, 1: string, 2: string, 3: string, 4: bool}> child, its column, parent, the parent's
     *         column, and whether the child does have a community column that can be empty
     */
    public static function childrenWithoutCommunity(): array
    {
        $owned = self::tablesWithCommunity();
        $name = static fn (object $row): string => $row->child . '.' . $row->link;

        $cascades = DB::table('information_schema.REFERENTIAL_CONSTRAINTS')->whereRaw('CONSTRAINT_SCHEMA = DATABASE()')
            ->where('DELETE_RULE', 'CASCADE')->get(['TABLE_NAME as child', 'CONSTRAINT_NAME as link'])->keyBy($name);
        $links = DB::table('information_schema.KEY_COLUMN_USAGE')->whereRaw('TABLE_SCHEMA = DATABASE()')
            ->whereNotNull('REFERENCED_TABLE_NAME')
            ->get(['TABLE_NAME as child', 'CONSTRAINT_NAME as link', 'COLUMN_NAME as child_column',
                'REFERENCED_TABLE_NAME as parent', 'REFERENCED_COLUMN_NAME as parent_column'])
            ->groupBy($name)->intersectByKeys($cascades);

        $children = [];
        foreach ($links as $parts) {
            $part = $parts->first();
            if ($parts->count() === 1 && isset($owned[$part->parent]) && ($owned[$part->child] ?? true)) {
                $children[] = [$part->child, $part->child_column, $part->parent, $part->parent_column, isset($owned[$part->child])];
            }
        }
        foreach (self::UNLINKED as $child => [$column, $parent]) {
            $children[] = [$child, $column, $parent, 'id', isset($owned[$child])];
        }

        return $children;
    }
}
