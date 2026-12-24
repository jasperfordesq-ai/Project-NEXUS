<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Console\Commands;

use App\Core\TenantContext;
use App\Services\RedisCache;
use App\Services\SearchReindexService;
use App\Services\SearchService;
use App\Services\TenantHierarchyService;
use App\Support\Console\RefusesUnsafeSeeding;
use App\Support\DemoCommunity\DemoCommunityFiller;
use App\Support\DemoCommunity\DemoCommunityGuard;
use App\Support\DemoCommunity\DemoCommunityNumbers;
use App\Support\DemoCommunity\DemoCommunityPeople;
use App\Support\DemoCommunity\DemoCommunitySweeper;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use RuntimeException;

/**
 * Empties the made-up community used for live demonstrations and fills it
 * again, so it looks lived in and up to date on the day.
 *
 *   php artisan tenant:refill-demo nexus-demo --create   the first time
 *   php artisan tenant:refill-demo nexus-demo            after that
 *
 * 🔴 It touches one community, and only one it made itself: see
 * {@see DemoCommunityGuard}. It runs on development machines only, because it
 * makes accounts that share a password: see {@see RefusesUnsafeSeeding}.
 *
 * Clearing and filling are one transaction. If anything goes wrong, the
 * community is left exactly as it was.
 */
class RefillDemoCommunity extends Command
{
    use RefusesUnsafeSeeding;

    protected $signature = 'tenant:refill-demo
        {slug : The web name of the demo community, for example nexus-demo}
        {--create : Make the community if there is none with that name}
        {--parent=1 : With --create, the id of the community it sits under}
        {--clear-only : Empty it and leave it empty}
        {--dry-run : Say what would happen and change nothing}
        {--skip-search : Leave the search engine alone}';

    protected $description = 'Clear and refill the made-up community used for demonstrations (development machines only)';

    public function handle(): int
    {
        if (($refusal = $this->refuseUnlessSafeSeedingEnvironment()) !== null) {
            return $refusal;
        }

        $slug = strtolower(trim((string) $this->argument('slug')));
        $tenantId = DB::table('tenants')->where('slug', $slug)->value('id');

        if ($tenantId === null && ! $this->option('create')) {
            $this->error("There is no community called '{$slug}'. Nothing was changed.");
            $this->line('To make it, run the same command again with --create.');

            return self::FAILURE;
        }
        if ($tenantId !== null && ($reason = DemoCommunityGuard::reasonToRefuse((int) $tenantId)) !== null) {
            $this->error("REFUSED: '{$slug}' was not touched, because {$reason}.");

            return self::FAILURE;
        }
        if ($this->option('dry-run')) {
            $this->info($tenantId === null
                ? "Would make '{$slug}' and fill it. Nothing was changed."
                : "Would remove " . number_format(DemoCommunitySweeper::count((int) $tenantId)) . " rows from '{$slug}' (community {$tenantId}) and fill it again. Nothing was changed.");

            return self::SUCCESS;
        }

        $passwordHash = Hash::make(self::resolveSeedPassword());
        $before = $this->strict();
        try {
            [$tenantId, $kept, $written, $filler] = DB::transaction(function () use ($tenantId, $slug, $passwordHash): array {
                $id = $tenantId === null ? $this->make($slug) : (int) $tenantId;

                // 🔴 Some of the platform's own helpers write to "the current community".
                // Without this, that is whichever one the console starts with, not the demo.
                return TenantContext::runForTenant($id, fn (): array => $this->clearAndFill($id, $slug, $passwordHash));
            });
        } finally {
            DB::statement('SET SESSION sql_mode = ?', [$before]);
        }

        DemoCommunitySweeper::removeFiles($tenantId);
        $filler->writeFiles();
        app(RedisCache::class)->clearTenant($tenantId);
        Cache::store('redis')->forget("t{$tenantId}:tenant_bootstrap");
        if (! $this->option('skip-search')) {
            SearchService::purgeTenant($tenantId);
            (new SearchReindexService())->reindexTenant($tenantId);
        }

        $this->report($slug, $tenantId, $kept, $written);

        return self::SUCCESS;
    }

    /** @return array{0: int, 1: array<string, int>, 2: array<string, int>, 3: DemoCommunityFiller} */
    private function clearAndFill(int $id, string $slug, string $passwordHash): array
    {
        // The clearing step asks the guard again. With the community locked, nothing can change in between.
        DB::table('tenants')->where('id', $id)->lockForUpdate()->value('id');

        $numbers = DemoCommunityNumbers::of($id);
        $kept = DemoCommunitySweeper::sweep($id);
        DemoCommunityGuard::mark($id);
        $filler = new DemoCommunityFiller($id, $slug, $numbers);
        $filler->setUp();
        $written = $this->option('clear-only') ? [] : $filler->fill($passwordHash);
        $numbers->save();

        return [$id, $kept, $written, $filler];
    }

    /**
     * The site's own database connection quietly shortens a value that is too
     * long and blanks one that is not allowed. Here that has to be an error.
     *
     * @return string the setting to put back
     */
    private function strict(): string
    {
        $before = (string) DB::selectOne('SELECT @@SESSION.sql_mode AS mode')->mode;
        DB::statement('SET SESSION sql_mode = ?', [trim($before . ',STRICT_ALL_TABLES', ',')]);

        return $before;
    }

    private function make(string $slug): int
    {
        // Made switched off, so that nothing is queued for it; setUp() switches it on.
        $made = TenantHierarchyService::createTenant(
            ['name' => DemoCommunityPeople::NAME, 'slug' => $slug, 'is_active' => 0, 'robots_directive' => 'noindex, nofollow'],
            (int) $this->option('parent'),
        );
        if (! $made['success']) {
            throw new RuntimeException("'{$slug}' could not be made: " . ($made['error'] ?? 'unknown reason'));
        }
        DemoCommunityGuard::mark((int) $made['tenant_id']);

        return (int) $made['tenant_id'];
    }

    /**
     * @param array<string, int> $kept rows the database would not let go, per table
     * @param array<string, int> $written rows written, per table
     */
    private function report(string $slug, int $tenantId, array $kept, array $written): void
    {
        foreach ($kept as $table => $rows) {
            $this->warn("The database does not allow rows to be removed from {$table}, so {$rows} old one(s) are still there.");
        }
        if ($written === []) {
            $this->info("'{$slug}' (community {$tenantId}) is empty. Run the command again without --clear-only to fill it.");

            return;
        }

        $this->info("'{$slug}' (community {$tenantId}) has been cleared and filled with " . number_format(array_sum($written)) . ' rows.');
        $this->line('Every page is at the same address as before. Refresh any you had open.');
        $domain = DemoCommunityGuard::emailDomain($slug);
        $this->line('Nobody can join. Only these three can sign in: ' . implode(', ', array_map(
            static fn (string $name): string => "{$name}@{$domain}",
            array_keys(DemoCommunityPeople::PRESENTERS),
        )));
        $this->reportSeedPassword("administrator@{$domain}");
    }
}
