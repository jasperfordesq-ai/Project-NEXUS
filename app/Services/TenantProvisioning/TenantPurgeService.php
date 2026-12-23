<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services\TenantProvisioning;

use App\Services\RedisCache;
use App\Services\SearchService;
use App\Services\StripeSubscriptionService;
use App\Services\SuperAdminAuditService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Number;

/**
 * TenantPurgeService — the inverse of {@see TenantProvisioningService}.
 *
 * Permanently and irreversibly removes a tenant and every row this schema can
 * connect to it — see "What it removes" and "What it deliberately does NOT do"
 * below, which are exhaustive and are meant to stay that way. This is a
 * god-only, high-stakes operation. Deactivation (is_active = 0) remains the
 * default reversible action; a purge is a deliberate second stage that only runs
 * on an ALREADY-DEACTIVATED tenant.
 *
 * What it removes:
 *   - Every row in every base table that has a `tenant_id` column (discovered
 *     dynamically from INFORMATION_SCHEMA, so it can't rot as tables are added).
 *   - The tenant's own members (platform super-admins are reassigned to the
 *     parent tenant instead of being deleted), and everything that hangs off a
 *     `users` row by an ON DELETE CASCADE foreign key.
 *   - Rows in tables that have NO `tenant_id` column of their own but DO hang
 *     off a tenant-scoped table by an ON DELETE CASCADE foreign key — private
 *     group chat messages, AI chat content, legal acceptances and the like.
 *     Also discovered dynamically. See purgeOrphanedCascadeChildren() and
 *     F-354 for why this needs its own pass.
 *   - The `tenants` row itself.
 *   - External state: Stripe subscriptions + customer, the tenant's documents in
 *     the shared Meilisearch indices, and Redis cache keys.
 *   - Every file its members put on the server. {@see TenantFiles} makes the list
 *     and says which places it knows (E-153 F-712).
 *
 * What it deliberately does NOT do (surfaced as manual follow-ups):
 *   - Remove the custom domain / Plesk vhost / DNS / SSL (managed outside Laravel).
 *   - Delete prerender snapshot files (bot-only; reaped by TTL, or force-purge via
 *     the prerender admin).
 *   - 🔴 Reach a table that has NEITHER a `tenant_id` column NOR a foreign key
 *     into tenant-scoped data. Nothing in the schema connects such a row to a
 *     community, so this routine cannot identify it. That residue is reported
 *     as a manual follow-up rather than described as removed — the previous
 *     wording of this docblock ("a tenant and ALL of its data") was not true.
 *   - 🔴 Remove rows a database trigger protects as permanent history. The
 *     triggers are never disabled (whether permanent history wins is the
 *     owner's decision). Such rows stay, and the result says so: `complete` is
 *     false and `rows_left` names each table with its row count (F-690).
 *   - 🔴 Delete another community's rows. A member who was moved here keeps
 *     records in the community they came from; those rows are left alone.
 *   - 🔴 Delete a picture somebody who stays still uses, or empty a folder another
 *     community uses or has used (F-714). Such a folder is reported: `complete` is
 *     false and `files_left` names it, as it does any file that could not go.
 *
 * The whole operation is idempotent and re-runnable: re-purging a partially-purged
 * tenant simply deletes whatever remains.
 */
class TenantPurgeService
{
    /** Rows deleted per statement — keeps locks/transaction size bounded on huge tables. */
    private const CHUNK = 5000;

    /** Left-over files named one by one in the audit log and the warnings. */
    private const FILES_NAMED = 50;

    /**
     * Purge a tenant. With ['dry_run' => true] nothing is deleted and the returned
     * report contains the row counts / external resources that WOULD be removed.
     *
     * F-353: $opts['actor'] carries the admin who ORDERED the purge. The audit
     * row is written here, where the work happens — which in production is a
     * queue worker with no HTTP session and no super-panel access — so without
     * it the row names nobody.
     *
     * @param  array{dry_run?: bool, actor?: array{user_id?: int|null, tenant_id?: int|null, ip_address?: string|null, user_agent?: string|null}|null}  $opts
     * @return array{
     *     success: bool, error?: string, dry_run: bool,
     *     tenant?: array{id:int,name:string,slug:string},
     *     tables?: array<string,int>, totals?: array{tables_touched:int,rows:int},
     *     members_to_delete?: int, members_deleted?: int, superadmins_reassigned?: int,
     *     external?: array<string,mixed>, warnings?: array<int,string>,
     *     manual_followups?: array<int,string>,
     *     complete?: bool, rows_left?: array<string,int>, files_left?: list<string>
     * }
     */
    public static function purge(int $tenantId, array $opts = []): array
    {
        $dryRun = (bool) ($opts['dry_run'] ?? false);
        $actor  = is_array($opts['actor'] ?? null) ? $opts['actor'] : null;

        $report = [
            'success'          => false,
            'dry_run'          => $dryRun,
            'tables'           => [],
            'external'         => [],
            'warnings'         => [],
            'manual_followups' => [],
        ];

        // ── Pre-flight guards ────────────────────────────────────────────────
        if ($tenantId === 1) {
            return ['success' => false, 'error' => 'Cannot purge the Master tenant (id 1).', 'dry_run' => $dryRun];
        }

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        if (!$tenant) {
            return ['success' => false, 'error' => 'Tenant not found.', 'dry_run' => $dryRun];
        }

        // A real purge is only permitted on a deactivated tenant. The dry-run
        // preview is allowed on an active tenant so the operator can see the blast
        // radius before they deactivate.
        if (!$dryRun && (int) $tenant->is_active === 1) {
            return ['success' => false, 'error' => 'Deactivate the tenant before purging it. Purge is only permitted on a deactivated tenant.', 'dry_run' => $dryRun];
        }

        $childCount = DB::table('tenants')->where('parent_id', $tenantId)->count();
        if ($childCount > 0) {
            return ['success' => false, 'error' => "Tenant has {$childCount} sub-tenant(s). Move or delete them before purging.", 'dry_run' => $dryRun];
        }

        $slug = (string) ($tenant->slug ?: ('tenant-' . $tenantId));
        $report['tenant'] = ['id' => $tenantId, 'name' => (string) $tenant->name, 'slug' => $slug];

        $tables = self::tenantScopedTables();

        // F-690: anything that would stop the member step is looked for HERE,
        // before payments, search entries and files are removed for good.
        $parentId = (int) ($tenant->parent_id ?? 1) ?: 1;
        $blockers = self::blockers($tenantId, $parentId);
        // The file list is made here too, from rows that will soon be gone. A
        // deletion cannot be ordered again once the community's row has been
        // deleted, so it must not start if its files cannot be found.
        $files = null;
        try {
            $files = TenantFiles::of($tenant);
            if ($files->blocker() !== null) {
                $blockers[] = $files->blocker();
            }
        } catch (\Throwable $e) {
            Log::error('TenantPurgeService: the list of uploaded files could not be made', ['tenant_id' => $tenantId, 'error' => $e->getMessage()]);
            $blockers[] = 'The list of its uploaded files could not be made: ' . $e->getMessage();
        }
        if (!$dryRun && ($blockers !== [] || $files === null)) {
            return [
                'success' => false,
                'error'   => 'Nothing was deleted. ' . implode(' ', $blockers),
                'dry_run' => false,
            ];
        }

        // ── Dry run: count only, delete nothing ─────────────────────────────
        if ($dryRun) {
            $report['warnings'] = $blockers;
            $totalRows = 0;
            $touched   = 0;
            foreach ($tables as $table) {
                if ($table === 'users') {
                    continue; // members are reported separately (members_to_delete)
                }
                try {
                    $count = DB::table($table)->where('tenant_id', $tenantId)->count();
                } catch (\Throwable $e) {
                    $report['warnings'][] = "Count failed for {$table}: " . $e->getMessage();
                    continue;
                }
                if ($count > 0) {
                    $report['tables'][$table] = $count;
                    $totalRows += $count;
                    $touched++;
                }
            }

            // F-354: the children that have no tenant_id column of their own.
            foreach (self::orphanedCascadeChildren() as $target) {
                try {
                    $count = self::orphanedChildQuery($target, $tenantId)->count();
                } catch (\Throwable $e) {
                    $report['warnings'][] = "Count failed for {$target['child_table']}: " . $e->getMessage();
                    continue;
                }
                if ($count > 0) {
                    $report['tables'][$target['child_table']] = ($report['tables'][$target['child_table']] ?? 0) + $count;
                    $totalRows += $count;
                    $touched++;
                }
            }

            $totalUsers   = DB::table('users')->where('tenant_id', $tenantId)->count();
            $platformSas  = DB::table('users')->where('tenant_id', $tenantId)->where(self::platformSuperAdminScope())->count();
            $report['members_to_delete']       = max(0, $totalUsers - $platformSas);
            $report['superadmins_reassigned']  = $platformSas;

            $report['external']  = self::previewExternal($tenant, $files);
            foreach ($files?->problems() ?? [] as $place => $why) {
                $report['warnings'][] = "Files will be left in {$place}: {$why}.";
            }
            $report['totals']    = ['tables_touched' => $touched, 'rows' => $totalRows];
            $report['manual_followups'] = self::manualFollowups($tenant);
            $report['success']   = true;
            return $report;
        }

        // ── Real purge ──────────────────────────────────────────────────────
        Log::warning('TenantPurgeService: starting irreversible purge', ['tenant_id' => $tenantId, 'slug' => $slug]);

        // 1. External systems first (best-effort — a dead Stripe key or Meili
        //    outage records a warning but never strands the DB purge).
        self::purgeStripe($tenant, $report);
        self::purgeSearch($tenantId, $report);
        self::purgeRedis($tenantId, $report);
        self::purgeUploads($files, $report);

        // 2. 🔴 F-354. Step 4 below disables FOREIGN_KEY_CHECKS, and with them
        //     off ON DELETE CASCADE never fires — so every table that has no
        //     `tenant_id` column of its own but hangs off one that does was
        //     left behind for ever: private group chat message bodies, AI chat
        //     content, and legal acceptances carrying the member's IP address
        //     and the user_id of a member whose `users` row had just been
        //     deleted. Clear those FIRST, while their parents still exist and
        //     referential integrity is still ON, so that (a) the parent id is
        //     still resolvable and (b) anything hanging off THEM in turn
        //     cascades away by itself.
        //
        //     Each delete is scoped by "this child's foreign key points at a
        //     parent row belonging to THIS tenant", so a community standing
        //     beside the one being purged cannot lose a row.
        foreach (self::orphanedCascadeChildren() as $target) {
            try {
                $rows = 0;
                do {
                    $n = self::orphanedChildQuery($target, $tenantId)->limit(self::CHUNK)->delete();
                    $rows += $n;
                } while ($n >= self::CHUNK);
                if ($rows > 0) {
                    $report['tables'][$target['child_table']] = ($report['tables'][$target['child_table']] ?? 0) + $rows;
                }
            } catch (\Throwable $e) {
                $report['warnings'][] = "Delete failed for orphaned child {$target['child_table']}: " . $e->getMessage();
                Log::error('TenantPurgeService: orphaned child delete failed', [
                    'table' => $target['child_table'],
                    'tenant_id' => $tenantId,
                    'error' => $e->getMessage(),
                ]);
            }
        }

        // 3. Members. Reassign platform super-admins to the parent so they stay
        //    functional; delete everyone else (ordinary members + tenant-scoped
        //    super-admins, who have no reason to exist once the tenant is gone).
        //
        //    🔴 F-690. This used to be one DELETE run before anything else, with
        //    referential integrity on. Some 56 tables (nearly all of Events,
        //    and listing reports) hold links that REFUSE the deletion of the
        //    member they point at, so a community that had used events failed
        //    here — after its payments, search entries and files were gone.
        //    The rows that refuse are now removed first.
        self::deleteRowsBlockingMembers($tenantId, $report);
        $reassigned = self::reassignPlatformSuperAdmins($tenantId, $parentId);
        $membersDeleted = self::deleteMembers($tenantId, $report);
        $report['members_deleted']      = $membersDeleted;
        $report['superadmins_reassigned'] = $reassigned;
        if ($reassigned > 0) {
            $report['warnings'][] = "{$reassigned} platform super-admin account(s) were reassigned to parent tenant {$parentId} — review and move them to their correct community.";
        }

        // 4. Delete every tenant-scoped row. FK checks are disabled for THIS
        //    connection only (session-scoped) so we don't have to topologically
        //    sort ~600 tables; we are removing the tenant's data wholesale, so
        //    intra-tenant referential integrity is irrelevant.
        $rowsLeft = [];
        DB::statement('SET FOREIGN_KEY_CHECKS=0');
        try {
            foreach ($tables as $table) {
                if ($table === 'users') {
                    continue; // handled above
                }
                try {
                    $rows = 0;
                    do {
                        $n = DB::table($table)->where('tenant_id', $tenantId)->limit(self::CHUNK)->delete();
                        $rows += $n;
                    } while ($n >= self::CHUNK);
                    if ($rows > 0) {
                        $report['tables'][$table] = ($report['tables'][$table] ?? 0) + $rows;
                        }
                } catch (\Throwable $e) {
                    $left = self::remainingRows($table, $tenantId);
                    if ($left > 0) {
                        $rowsLeft[$table] = $left;
                    }
                    $report['warnings'][] = "Delete failed for {$table}: " . $e->getMessage();
                    Log::error('TenantPurgeService: table delete failed', ['table' => $table, 'tenant_id' => $tenantId, 'error' => $e->getMessage()]);
                }
            }

            // Finally, the tenant row itself.
            DB::table('tenants')->where('id', $tenantId)->delete();
        } finally {
            DB::statement('SET FOREIGN_KEY_CHECKS=1');
        }

        $totalRows = array_sum($report['tables']);
        $report['totals'] = ['tables_touched' => count($report['tables']), 'rows' => $totalRows];
        $report['manual_followups'] = self::manualFollowups($tenant);

        // F-690: say plainly when the deletion was not total. F-712: files count
        // too, and are looked up again rather than taken from the step above.
        $filesLeft = $files->left();
        $report['complete']   = $rowsLeft === [] && $filesLeft === [];
        $report['rows_left']  = $rowsLeft;
        $report['files_left'] = $filesLeft;
        $leftText = '';
        if ($rowsLeft !== []) {
            $parts = [];
            foreach ($rowsLeft as $table => $count) {
                $parts[] = "{$table} ({$count})";
            }
            $leftText = ' INCOMPLETE: ' . array_sum($rowsLeft) . ' rows could not be deleted and remain in: ' . implode(', ', $parts) . '.';
            $report['warnings'][] = trim($leftText);
        }
        if ($filesLeft !== []) {
            $filesText = 'INCOMPLETE: files remain in: ' . implode(', ', array_slice($filesLeft, 0, self::FILES_NAMED))
                . (count($filesLeft) > self::FILES_NAMED ? ' and ' . (count($filesLeft) - self::FILES_NAMED) . ' more places' : '') . '.';
            $leftText .= ' ' . $filesText;
            $report['warnings'][] = $filesText;
            foreach ($files->problems() as $place => $why) {
                $report['warnings'][] = "Files were left in {$place}: {$why}.";
            }
        }

        // 5. Audit + cache invalidation.
        //    log() returns false when the entry was not recorded faithfully. A purge
        //    is irreversible and this row is its only record, so surface that rather
        //    than discarding the return value as every other call site does.
        $audited = SuperAdminAuditService::log(
            'tenant_purged',
            'tenant',
            $tenantId,
            (string) $tenant->name,
            ['is_active' => $tenant->is_active, 'slug' => $slug],
            [
                'stage' => $report['complete'] ? 'completed' : 'incomplete',
                'rows_left' => $rowsLeft, 'files_left' => array_slice($filesLeft, 0, self::FILES_NAMED),
                'rows_deleted' => $totalRows, 'members_deleted' => $membersDeleted, 'tables' => count($report['tables']),
                'files_deleted' => $report['external']['files']['count'] ?? 0,
            ],
            "Permanently purged tenant '{$tenant->name}' ({$slug}) — {$totalRows} rows across " . count($report['tables']) . ' tables, ' . $membersDeleted . ' members deleted.' . $leftText,
            $actor
        );
        if (!$audited) {
            $report['warnings'][] = 'Audit entry for this purge was not recorded faithfully — check the application log.';
        }

        try {
            Cache::store('redis')->forget("t{$tenantId}:tenant_bootstrap");
            Cache::store('redis')->forget("t{$parentId}:tenant_bootstrap");
        } catch (\Throwable $e) {
            $report['warnings'][] = 'Bootstrap cache bust failed: ' . $e->getMessage();
        }

        Log::warning('TenantPurgeService: purge complete', ['tenant_id' => $tenantId, 'rows' => $totalRows, 'members_deleted' => $membersDeleted]);

        $report['success'] = true;
        return $report;
    }

    /**
     * Every base table (not view) in the current database that has a `tenant_id`
     * column. Discovery-driven so new tables are covered automatically.
     *
     * @return array<int,string>
     */
    private static function tenantScopedTables(): array
    {
        return DB::table('information_schema.COLUMNS as c')
            ->join('information_schema.TABLES as t', function ($j) {
                $j->on('t.TABLE_SCHEMA', '=', 'c.TABLE_SCHEMA')
                  ->on('t.TABLE_NAME', '=', 'c.TABLE_NAME');
            })
            ->whereRaw('c.TABLE_SCHEMA = DATABASE()')
            ->where('c.COLUMN_NAME', 'tenant_id')
            ->where('t.TABLE_TYPE', 'BASE TABLE')
            ->pluck('c.TABLE_NAME')
            ->unique()
            ->values()
            ->all();
    }

    /**
     * F-354: every single-column ON DELETE CASCADE foreign key from a table
     * WITHOUT a `tenant_id` column into a table WITH one.
     *
     * These are the rows the database would have removed by itself if the purge
     * did not disable referential integrity, and they are exactly the ones that
     * used to survive it. Discovered from INFORMATION_SCHEMA for the same reason
     * tenantScopedTables() is: a hand-maintained list of table names rots the
     * moment somebody adds a table, and this list would rot silently.
     *
     * Deliberate exclusions:
     *   - Composite (multi-column) foreign keys. None exist in this schema
     *     today; if one appears, skipping it is the safe direction — a row left
     *     behind is a retention defect, a row deleted on a half-matched key
     *     could belong to somebody else.
     *
     * F-690: `users` is a parent like any other here, because a member whose row
     * is held by protected history is deleted with referential integrity off, so
     * nothing cascades from it. Rows of a table that HAS a tenant_id column but
     * left it empty (`unowned_only`) are covered for the same reason.
     *
     * @return list<array{child_table: string, child_column: string, parent_table: string, parent_column: string, unowned_only: bool}>
     */
    private static function orphanedCascadeChildren(): array
    {
        static $cache = null;
        if (is_array($cache)) {
            return $cache;
        }

        $scoped = array_flip(self::tenantScopedTables());
        $nullable = array_flip(self::tablesWithNullableTenantId());

        $targets = [];
        foreach (self::foreignKeys() as $key) {
            if ($key['rule'] !== 'CASCADE' || count($key['columns']) !== 1) {
                continue;   // not a cascade, or composite — see the note above
            }
            $child = $key['child'];
            $parent = $key['parent'];

            if (!isset($scoped[$parent])) {
                continue;   // not tenant-resolvable
            }
            // A child that carries its own tenant_id is deleted directly by
            // step 4 — except its rows where that tenant_id is empty.
            if (isset($scoped[$child]) && !isset($nullable[$child])) {
                continue;
            }

            $targets[] = [
                'child_table'   => $child,
                'child_column'  => $key['columns'][0],
                'parent_table'  => $parent,
                'parent_column' => $key['parent_columns'][0],
                'unowned_only'  => isset($scoped[$child]),
            ];
        }

        $cache = $targets;

        return $targets;
    }

    /**
     * "Rows of this child whose foreign key points at a parent row owned by
     * THIS tenant." The tenant filter lives on the parent, which is what keeps
     * another community's rows out of the delete.
     *
     * @param  array{child_table: string, child_column: string, parent_table: string, parent_column: string, unowned_only: bool}  $target
     */
    private static function orphanedChildQuery(array $target, int $tenantId): \Illuminate\Database\Query\Builder
    {
        return DB::table($target['child_table'])
            ->when($target['unowned_only'], fn ($query) => $query->whereNull('tenant_id'))
            ->whereIn($target['child_column'], function ($query) use ($target, $tenantId): void {
                $query->select($target['parent_column'])
                    ->from($target['parent_table'])
                    ->where('tenant_id', $tenantId)
                    // Platform administrators move to the parent community, so what
                    // hangs off their account (sign-in links, revoked sessions,
                    // platform-wide admin actions) stays with them.
                    ->when($target['parent_table'] === 'users', fn ($members) => $members->whereNotIn(
                        'id',
                        fn ($admins) => $admins->select('id')->from('users')
                            ->where('tenant_id', $tenantId)->where(self::platformSuperAdminScope())
                    ));
            });
    }

    /**
     * Every foreign key in the current database, with its columns in order.
     *
     * Memoised per process: the schema cannot change under a running purge, and
     * this reads INFORMATION_SCHEMA, which is expensive on a ~700-table database.
     * A CORRELATED subquery here (to count a constraint's columns in SQL)
     * measured >120 s on the test clone — the grouping is done in PHP for that
     * reason. Do not reintroduce one.
     *
     * @return list<array{child: string, columns: list<string>, parent: string, parent_columns: list<string>, rule: string}>
     */
    private static function foreignKeys(): array
    {
        static $cache = null;
        if (is_array($cache)) {
            return $cache;
        }

        $rows = DB::select(
            'SELECT k.TABLE_NAME AS child_table,
                    k.COLUMN_NAME AS child_column,
                    k.CONSTRAINT_NAME AS constraint_name,
                    k.REFERENCED_TABLE_NAME AS parent_table,
                    k.REFERENCED_COLUMN_NAME AS parent_column,
                    rc.DELETE_RULE AS delete_rule
               FROM information_schema.KEY_COLUMN_USAGE k
               JOIN information_schema.REFERENTIAL_CONSTRAINTS rc
                 ON rc.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA
                AND rc.CONSTRAINT_NAME = k.CONSTRAINT_NAME
                AND rc.TABLE_NAME = k.TABLE_NAME
              WHERE k.TABLE_SCHEMA = DATABASE()
                AND k.REFERENCED_TABLE_NAME IS NOT NULL
              ORDER BY k.TABLE_NAME, k.CONSTRAINT_NAME, k.ORDINAL_POSITION'
        );

        $keys = [];
        foreach ($rows as $row) {
            $id = $row->child_table . "\0" . $row->constraint_name;
            $keys[$id] ??= [
                'child' => (string) $row->child_table,
                'columns' => [],
                'parent' => (string) $row->parent_table,
                'parent_columns' => [],
                'rule' => (string) $row->delete_rule,
            ];
            $keys[$id]['columns'][] = (string) $row->child_column;
            $keys[$id]['parent_columns'][] = (string) $row->parent_column;
        }

        return $cache = array_values($keys);
    }

    /** @return array<int,string> */
    private static function tablesWithNullableTenantId(): array
    {
        return DB::table('information_schema.COLUMNS')
            ->whereRaw('TABLE_SCHEMA = DATABASE()')
            ->where('COLUMN_NAME', 'tenant_id')
            ->where('IS_NULLABLE', 'YES')
            ->pluck('TABLE_NAME')
            ->all();
    }

    /**
     * F-690: the tenant-scoped tables whose rows refuse the deletion of a member
     * — directly, or through something that would be deleted along with them
     * (member → their event → that event's sessions).
     *
     * @return list<string>
     */
    private static function tablesBlockingMembers(): array
    {
        $keys = self::foreignKeys();

        $goesWithMember = ['users' => true];
        do {
            $before = count($goesWithMember);
            foreach ($keys as $key) {
                if ($key['rule'] === 'CASCADE' && isset($goesWithMember[$key['parent']])) {
                    $goesWithMember[$key['child']] = true;
                }
            }
        } while (count($goesWithMember) > $before);

        $scoped = array_flip(self::tenantScopedTables());
        $blocking = [];
        foreach ($keys as $key) {
            if (in_array($key['rule'], ['RESTRICT', 'NO ACTION'], true)
                && isset($goesWithMember[$key['parent']], $scoped[$key['child']])
                && $key['child'] !== 'users'
            ) {
                $blocking[$key['child']] = true;
            }
        }

        return array_keys($blocking);
    }

    /**
     * Remove THIS community's rows from the tables above. A table protected by a
     * delete-refusing trigger simply keeps its rows here; step 4 meets the same
     * refusal and reports it once, with the count.
     */
    private static function deleteRowsBlockingMembers(int $tenantId, array &$report): void
    {
        self::withoutForeignKeyChecks(function () use ($tenantId, &$report): void {
            foreach (self::tablesBlockingMembers() as $table) {
                try {
                    do {
                        $n = DB::table($table)->where('tenant_id', $tenantId)->limit(self::CHUNK)->delete();
                        if ($n > 0) {
                            $report['tables'][$table] = ($report['tables'][$table] ?? 0) + $n;
                        }
                    } while ($n >= self::CHUNK);
                } catch (\Throwable $e) {
                    Log::info('TenantPurgeService: rows refused deletion before the member step', [
                        'table' => $table,
                        'tenant_id' => $tenantId,
                    ]);
                }
            }
        });
    }

    /**
     * Delete the community's members and return how many went.
     *
     * The normal path keeps referential integrity on, so everything hanging off
     * a member goes with them. Two kinds of member cannot take it:
     *   - one that protected history still points at (the database refuses);
     *   - one with records in ANOTHER community (the database would silently
     *     delete that community's rows).
     * Those are removed one by one with integrity off, after what belongs to
     * this community has been cleared.
     */
    private static function deleteMembers(int $tenantId, array &$report): int
    {
        $linkedElsewhere = self::membersWithRowsElsewhere($tenantId, $report);
        $deleted = 0;
        $held = $linkedElsewhere;

        $lastId = 0;
        while (true) {
            $ids = DB::table('users')->where('tenant_id', $tenantId)->where('id', '>', $lastId)
                ->orderBy('id')->limit(500)->pluck('id')->map(fn ($id): int => (int) $id)->all();
            if ($ids === []) {
                break;
            }
            $lastId = (int) end($ids);
            $free = array_values(array_diff($ids, $linkedElsewhere));
            if ($free === []) {
                continue;
            }
            try {
                $deleted += DB::table('users')->where('tenant_id', $tenantId)->whereIn('id', $free)->delete();
            } catch (\Illuminate\Database\QueryException $e) {
                if (!self::isForeignKeyRefusal($e)) {
                    throw $e;
                }
                foreach ($free as $id) {
                    try {
                        $deleted += DB::table('users')->where('tenant_id', $tenantId)->where('id', $id)->delete();
                    } catch (\Illuminate\Database\QueryException $e) {
                        if (!self::isForeignKeyRefusal($e)) {
                            throw $e;
                        }
                        $held[] = $id;
                    }
                }
            }
        }

        foreach (array_chunk($held, 500) as $ids) {
            self::clearLinksToHeldMembers($tenantId, $ids, $report);
            self::withoutForeignKeyChecks(function () use ($tenantId, $ids, &$deleted): void {
                $deleted += DB::table('users')->where('tenant_id', $tenantId)->whereIn('id', $ids)->delete();
            });
        }

        return $deleted;
    }

    /**
     * Members of this community who still have records in another one, where the
     * database would delete those records along with the member. A member who
     * moved community leaves their transactions, messages and posts behind on
     * purpose (User::moveTenant()), and they belong to that community.
     *
     * @return list<int>
     */
    private static function membersWithRowsElsewhere(int $tenantId, array &$report): array
    {
        $scoped = array_flip(self::tenantScopedTables());
        $members = [];
        $kept = [];
        foreach (self::foreignKeys() as $key) {
            if ($key['parent'] !== 'users' || $key['rule'] !== 'CASCADE'
                || count($key['columns']) !== 1 || !isset($scoped[$key['child']])
            ) {
                continue;
            }
            $column = $key['columns'][0];
            $ids = DB::table($key['child'])
                ->where('tenant_id', '<>', $tenantId)
                ->whereIn($column, fn ($q) => $q->select('id')->from('users')->where('tenant_id', $tenantId))
                ->distinct()->pluck($column)->all();
            foreach ($ids as $id) {
                $members[(int) $id] = true;
            }
            if ($ids !== []) {
                $kept[$key['child']] = true;
            }
        }
        if ($kept !== []) {
            $report['warnings'][] = 'Records other communities hold about ' . count($members)
                . ' deleted member(s) were left alone in: ' . implode(', ', array_keys($kept)) . '.';
        }

        return array_keys($members);
    }

    /**
     * What the database does by itself when a member row goes, done by hand for
     * members whose row has to be deleted with referential integrity off: this
     * community's own rows are deleted (integrity on, so THEIR children go too)
     * and optional links are emptied. Another community's rows are never deleted.
     *
     * @param  list<int>  $ids
     */
    private static function clearLinksToHeldMembers(int $tenantId, array $ids, array &$report): void
    {
        $scoped = array_flip(self::tenantScopedTables());
        foreach (self::foreignKeys() as $key) {
            if ($key['parent'] !== 'users') {
                continue;
            }
            $position = array_search('id', $key['parent_columns'], true);
            if ($position === false) {
                continue;
            }
            $column = $key['columns'][$position];
            try {
                if ($key['rule'] === 'SET NULL' && count($key['columns']) === 1) {
                    DB::table($key['child'])->whereIn($column, $ids)->update([$column => null]);
                } elseif ($key['rule'] === 'CASCADE' && isset($scoped[$key['child']]) && $key['child'] !== 'users') {
                    $n = DB::table($key['child'])->where('tenant_id', $tenantId)->whereIn($column, $ids)->delete();
                    if ($n > 0) {
                        $report['tables'][$key['child']] = ($report['tables'][$key['child']] ?? 0) + $n;
                    }
                }
            } catch (\Throwable $e) {
                // Step 4 deletes this community's rows by tenant_id with
                // integrity off, and reports whatever is still refused.
                Log::info('TenantPurgeService: link to a held member not cleared', [
                    'table' => $key['child'],
                    'column' => $column,
                    'tenant_id' => $tenantId,
                ]);
            }
        }
    }

    /**
     * Move the platform's own administrators to the parent community. Their
     * sessions and passkeys are tied to the community being deleted, exactly as
     * in User::moveTenant(), so those rows are removed rather than carried over.
     */
    private static function reassignPlatformSuperAdmins(int $tenantId, int $parentId): int
    {
        $ids = DB::table('users')->where('tenant_id', $tenantId)
            ->where(self::platformSuperAdminScope())->pluck('id')->all();
        if ($ids === []) {
            return 0;
        }

        foreach (['refresh_session_activity', 'refresh_token_sessions', 'webauthn_credentials'] as $table) {
            DB::table($table)->where('tenant_id', $tenantId)->whereIn('user_id', $ids)->delete();
        }

        $move = fn (): int => DB::table('users')->where('tenant_id', $tenantId)->whereIn('id', $ids)
            ->update(['tenant_id' => $parentId, 'updated_at' => now()]);
        try {
            return $move();
        } catch (\Illuminate\Database\QueryException $e) {
            if (!self::isForeignKeyRefusal($e)) {
                throw $e;
            }
            // Protected history names them in this community. The rows stay.
            $moved = 0;
            self::withoutForeignKeyChecks(function () use ($move, &$moved): void {
                $moved = $move();
            });

            return $moved;
        }
    }

    /**
     * F-690: reasons the member step cannot succeed whatever order it runs in.
     *
     * @return list<string>
     */
    private static function blockers(int $tenantId, int $parentId): array
    {
        $admins = DB::table('users')->where('tenant_id', $tenantId)->where(self::platformSuperAdminScope())
            ->get(['id', 'email', 'username', 'password_hash']);
        if ($admins->isEmpty()) {
            return [];
        }
        if (!DB::table('tenants')->where('id', $parentId)->exists()) {
            return ["Platform administrator accounts have to move to community {$parentId} first, and it does not exist."];
        }

        $out = [];
        foreach ($admins as $admin) {
            $taken = DB::table('users')->where('tenant_id', $parentId)
                ->where(function ($q) use ($admin): void {
                    $q->where('email', $admin->email);
                    if (is_string($admin->username) && $admin->username !== '') {
                        $q->orWhere('username', $admin->username);
                    }
                })->exists();
            if ($taken) {
                $out[] = "Platform administrator account {$admin->id} cannot be moved to community {$parentId}: its email address or username is already used there. Move or change that account first.";
            }
            if (($admin->password_hash === null || $admin->password_hash === '')
                && DB::table('webauthn_credentials')->where('tenant_id', $tenantId)->where('user_id', $admin->id)->exists()
            ) {
                $out[] = "Platform administrator account {$admin->id} signs in with a passkey only, and the passkey would be lost. Set a password for that account first.";
            }
        }

        return $out;
    }

    private static function remainingRows(string $table, int $tenantId): int
    {
        try {
            return DB::table($table)->where('tenant_id', $tenantId)->count();
        } catch (\Throwable $e) {
            return 0;
        }
    }

    private static function withoutForeignKeyChecks(\Closure $work): void
    {
        DB::statement('SET FOREIGN_KEY_CHECKS=0');
        try {
            $work();
        } finally {
            DB::statement('SET FOREIGN_KEY_CHECKS=1');
        }
    }

    /** MariaDB 1451: "Cannot delete or update a parent row". */
    private static function isForeignKeyRefusal(\Illuminate\Database\QueryException $e): bool
    {
        return (int) ($e->errorInfo[1] ?? 0) === 1451;
    }

    /**
     * Query scope matching PLATFORM super-admins (cross-tenant). Deliberately
     * excludes is_tenant_super_admin — those are scoped to this tenant and are
     * removed with it. Mirrors isPlatformSuperAdminUser() on the frontend.
     * TenantFiles asks too: these people stay, and so do their pictures.
     */
    public static function platformSuperAdminScope(): \Closure
    {
        return function ($q) {
            $q->where('is_super_admin', 1)
              ->orWhere('is_god', 1)
              ->orWhereIn('role', ['super_admin', 'god']);
        };
    }

    private static function purgeStripe(object $tenant, array &$report): void
    {
        if (empty($tenant->stripe_customer_id)) {
            $report['external']['stripe'] = 'no Stripe customer on record';
            return;
        }
        try {
            $report['external']['stripe'] = StripeSubscriptionService::cancelAllForCustomer((string) $tenant->stripe_customer_id);
        } catch (\Throwable $e) {
            $report['warnings'][] = 'Stripe cleanup failed: ' . $e->getMessage();
            $report['external']['stripe'] = 'FAILED — cancel/detach in the Stripe dashboard manually';
        }
    }

    private static function purgeSearch(int $tenantId, array &$report): void
    {
        try {
            $report['external']['meilisearch'] = SearchService::purgeTenant($tenantId);
        } catch (\Throwable $e) {
            $report['warnings'][] = 'Meilisearch cleanup failed: ' . $e->getMessage();
            $report['external']['meilisearch'] = 'FAILED';
        }
    }

    private static function purgeRedis(int $tenantId, array &$report): void
    {
        try {
            $report['external']['redis_keys_cleared'] = app(RedisCache::class)->clearTenant($tenantId);
        } catch (\Throwable $e) {
            $report['warnings'][] = 'Redis cleanup failed: ' . $e->getMessage();
            $report['external']['redis_keys_cleared'] = 0;
        }
    }

    private static function purgeUploads(TenantFiles $files, array &$report): void
    {
        $gone = $files->delete();
        $report['external']['uploads'] = $gone['count'] === 0 ? 'no uploaded files found' : 'deleted ' . self::describeFiles($gone);
        $report['external']['files'] = $gone;
    }

    /**
     * External-resource preview for the dry run (read-only — checks presence only).
     *
     * @return array<string,mixed>
     */
    private static function previewExternal(object $tenant, ?TenantFiles $files): array
    {
        $found = $files?->summary();

        return [
            'stripe'      => empty($tenant->stripe_customer_id)
                ? 'no Stripe customer on record'
                : "will cancel subscriptions + detach customer {$tenant->stripe_customer_id}",
            'meilisearch' => 'will remove tenant documents from shared indices',
            'uploads'     => match (true) {
                $found === null        => 'unknown, see the warnings',
                $found['count'] === 0  => 'no uploaded files found',
                default                => 'will delete ' . self::describeFiles($found),
            },
            'files'       => $found,
        ];
    }

    /** @param array{count: int, bytes: int, places: array<string, int>, kept: int} $files */
    private static function describeFiles(array $files): string
    {
        return "{$files['count']} files (" . Number::fileSize($files['bytes'], precision: 1) . ') in ' . count($files['places']) . ' places'
            . ($files['kept'] > 0 ? "; {$files['kept']} pictures stay, because somebody who is not deleted still uses them" : '');
    }

    /**
     * Human-readable manual follow-ups that the purge cannot automate.
     *
     * @return array<int,string>
     */
    private static function manualFollowups(object $tenant): array
    {
        $out = [];
        $domains = array_filter([$tenant->domain ?? null, $tenant->accessible_domain ?? null]);
        if (!empty($domains)) {
            $out[] = 'Remove custom domain(s) ' . implode(', ', $domains)
                . ' manually — Plesk vhost, DNS records and SSL certificates are managed outside the platform.';
        }
        $out[] = 'Prerender snapshots (bot-only) are reaped by TTL; force-purge via /admin/prerender if you need them gone immediately.';
        // F-354: stated on every run so the deletion claim stays honest. A table
        // with neither a tenant_id column nor a foreign key into tenant-scoped
        // data has nothing in the schema tying its rows to a community, so this
        // routine cannot find them.
        $out[] = 'Rows in tables that have neither a tenant_id column nor a foreign key into tenant-scoped data are NOT removed by this purge — nothing in the schema links them to a community. Review them by hand if the deletion has to be exhaustive.';
        return $out;
    }
}
