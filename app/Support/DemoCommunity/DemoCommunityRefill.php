<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

use App\Core\TenantContext;
use App\Services\RedisCache;
use App\Services\SearchReindexService;
use App\Services\SearchService;
use App\Services\TenantHierarchyService;
use Closure;
use Illuminate\Database\Connection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use RuntimeException;

/**
 * Empties the made-up community and fills it again: the steps that
 * `tenant:refill-demo` (development machines) and `tenant:reset-live-demo`
 * (the live site) share. Where each may run, and on what, is decided there and
 * in {@see DemoCommunityGuard}, which the clearing step asks again.
 *
 * Clearing and filling are one transaction. If anything goes wrong, the
 * community is left exactly as it was.
 */
final class DemoCommunityRefill
{
    /** @param string|null $passwordHash one password for the presenters' accounts, or null: nobody is given one, and those they have are kept */
    public function __construct(
        private readonly string $slug,
        private readonly int $parentId,
        private readonly ?string $passwordHash,
    ) {
    }

    /**
     * @return array{tenant_id: int, kept: array<string, int>, written: array<string, int>, files: list<string>}
     *         rows the database would not let go, per table; rows written, per table; files that are still there
     */
    public function run(bool $clearOnly = false, bool $skipSearch = false): array
    {
        $tenantId = DB::table('tenants')->where('slug', $this->slug)->value('id');

        // Worked out first: it reads for some seconds, and nothing is locked yet.
        $files = $tenantId === null ? null : DemoCommunitySweeper::files((int) $tenantId);
        if (($blocker = $files?->blocker()) !== null) {
            throw new RuntimeException("'{$this->slug}' was not touched, because its files cannot be cleared from here: {$blocker}");
        }

        [$tenantId, $kept, $written, $filler] = $this->allOrNothing(function () use ($tenantId, $clearOnly): array {
            $id = $tenantId === null ? $this->make() : (int) $tenantId;

            // 🔴 Some of the platform's own helpers write to "the current community".
            // Without this, that is whichever one the console starts with, not the demo.
            return TenantContext::runForTenant($id, fn (): array => $this->clearAndFill($id, $clearOnly));
        });

        $files?->delete();
        $left = $files?->left() ?? [];   // before the new guides are written, which have the same names
        $filler->writeFiles();
        app(RedisCache::class)->clearTenant($tenantId);
        Cache::store('redis')->forget("t{$tenantId}:tenant_bootstrap");
        if (! $skipSearch) {
            SearchService::purgeTenant($tenantId);
            (new SearchReindexService())->reindexTenant($tenantId);
        }

        return ['tenant_id' => $tenantId, 'kept' => $kept, 'written' => $written, 'files' => $left];
    }

    /** @return array{0: int, 1: array<string, int>, 2: array<string, int>, 3: DemoCommunityFiller} */
    private function clearAndFill(int $id, bool $clearOnly): array
    {
        // The clearing step asks the guard again. With the community locked, nothing can change in between.
        DB::table('tenants')->where('id', $id)->lockForUpdate()->value('id');

        // Both are read now, because clearing takes them away.
        $numbers = DemoCommunityNumbers::of($id);
        $signIns = DemoCommunitySignIns::of($id, $this->slug, $numbers);

        $kept = DemoCommunitySweeper::sweep($id);
        DemoCommunityGuard::mark($id);
        $filler = new DemoCommunityFiller($id, $this->slug, $numbers);
        $filler->setUp();
        $written = [];
        if (! $clearOnly) {
            $written = $filler->fill($this->passwordHash);
            if ($this->passwordHash === null) {
                $signIns->putBack();
            }
        }
        $numbers->save();

        return [$id, $kept, $written, $filler];
    }

    private function make(): int
    {
        // Made switched off, so that nothing is queued for it; setUp() switches it on.
        $made = TenantHierarchyService::createTenant(
            ['name' => DemoCommunityPeople::NAME, 'slug' => $this->slug, 'is_active' => 0, 'robots_directive' => 'noindex, nofollow'],
            $this->parentId,
        );
        if (! $made['success']) {
            throw new RuntimeException("'{$this->slug}' could not be made: " . ($made['error'] ?? 'unknown reason'));
        }
        DemoCommunityGuard::mark((int) $made['tenant_id']);

        return (int) $made['tenant_id'];
    }

    /**
     * One transaction, with two settings of the database connection for this run only.
     *
     * Strict: the site's own connection quietly shortens a value that is too
     * long and blanks one that is not allowed. Here that has to be an error.
     *
     * Read committed: with the usual setting, clearing a table keeps a lock on
     * every row that was looked at, so people in other communities could be
     * kept waiting until the refill is done.
     */
    private function allOrNothing(Closure $work): mixed
    {
        $inside = false;
        $this->stopWhenTheTransactionIsGone($inside);

        $before = DB::selectOne('SELECT @@SESSION.sql_mode AS mode, @@SESSION.tx_isolation AS isolation');
        DB::statement('SET SESSION sql_mode = ?', [trim($before->mode . ',STRICT_ALL_TABLES', ',')]);
        DB::statement('SET SESSION tx_isolation = ?', ['READ-COMMITTED']);
        try {
            return DB::transaction(static function () use ($work, &$inside): mixed {
                $inside = true;
                try {
                    return $work();
                } finally {
                    $inside = false;
                }
            }, 3);
        } finally {
            DB::statement('SET SESSION sql_mode = ?', [$before->mode]);
            DB::statement('SET SESSION tx_isolation = ?', [$before->isolation]);
        }
    }

    /**
     * 🔴 After a deadlock the database undoes the whole transaction, and from
     * then on it saves every statement at once. Laravel does not know. If one of
     * the platform's helpers catches that error and carries on, the rest of the
     * refill would be saved on top of the old content. So ask before each statement.
     */
    private function stopWhenTheTransactionIsGone(bool &$inside): void
    {
        DB::connection()->beforeExecuting(static function (string $query, array $bindings, Connection $connection) use (&$inside): void {
            if ($inside && ! $connection->getPdo()->query('SELECT @@in_transaction')->fetchColumn()) {
                throw new RuntimeException('The database undid the work half-way, probably because something else was using the same rows. Nothing was changed. Run it again.');
            }
        });
    }
}
