<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Console\Commands;

use App\Support\Console\RefusesUnsafeSeeding;
use App\Support\DemoCommunity\DemoCommunityGuard;
use App\Support\DemoCommunity\DemoCommunityPeople;
use App\Support\DemoCommunity\DemoCommunityRefill;
use App\Support\DemoCommunity\DemoCommunitySweeper;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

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
 * What it does, step by step, is in {@see DemoCommunityRefill}. The live site
 * has a command of its own, which makes no passwords: {@see ResetLiveDemoCommunity}.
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

        $refill = new DemoCommunityRefill($slug, (int) $this->option('parent'), Hash::make(self::resolveSeedPassword()));
        $this->report($slug, $refill->run((bool) $this->option('clear-only'), (bool) $this->option('skip-search')));

        return self::SUCCESS;
    }

    /** @param array{tenant_id: int, kept: array<string, int>, written: array<string, int>, files: list<string>} $done */
    private function report(string $slug, array $done): void
    {
        foreach ($done['kept'] as $table => $rows) {
            $this->warn("The database does not allow rows to be removed from {$table}, so {$rows} old one(s) are still there.");
        }
        foreach ($done['files'] as $file) {
            $this->warn("This could not be deleted, so it is still there: {$file}");
        }
        if ($done['written'] === []) {
            $this->info("'{$slug}' (community {$done['tenant_id']}) is empty. Run the command again without --clear-only to fill it.");

            return;
        }

        $this->info("'{$slug}' (community {$done['tenant_id']}) has been cleared and filled with " . number_format(array_sum($done['written'])) . ' rows.');
        $this->line('Every page is at the same address as before. Refresh any you had open.');
        $domain = DemoCommunityGuard::emailDomain($slug);
        $this->line('Nobody can join. Only these can sign in: ' . implode(', ', array_map(
            static fn (string $name): string => "{$name}@{$domain}",
            array_keys(DemoCommunityPeople::PRESENTERS),
        )));
        $this->reportSeedPassword("administrator@{$domain}");
    }
}
