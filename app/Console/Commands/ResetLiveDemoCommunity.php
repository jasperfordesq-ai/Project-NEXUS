<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Console\Commands;

use App\Support\DemoCommunity\DemoCommunityGuard;
use App\Support\DemoCommunity\DemoCommunityPeople;
use App\Support\DemoCommunity\DemoCommunityRefill;
use App\Support\DemoCommunity\DemoCommunitySweeper;
use Illuminate\Console\Command;
use Illuminate\Console\ConfirmableTrait;
use Illuminate\Support\Facades\DB;

/**
 * Empties the demonstration community of the live site and fills it again.
 *
 *   php artisan tenant:reset-live-demo --create   the first time
 *   php artisan tenant:reset-live-demo            after that
 *
 * 🔴 Commands that make accounts with a shared password are not allowed on the
 * live site (F-398, {@see \App\Support\Console\RefusesUnsafeSeeding}). This one
 * is, for two reasons, and both have to stay true:
 *
 *  1. It makes no password. A person sets the presenters' passwords on their
 *     page in the member list, and a reset leaves those as they are.
 *  2. It cannot be pointed at a community. The one it empties is named in
 *     config/demo_community.php, and {@see DemoCommunityGuard} still refuses
 *     that one unless this command made it and only made-up people are in it.
 *
 * Run it as the web server's user:
 *   docker exec -u www-data <app container> php artisan tenant:reset-live-demo
 */
class ResetLiveDemoCommunity extends Command
{
    use ConfirmableTrait;

    protected $signature = 'tenant:reset-live-demo
        {--create : Make the community if it is not there yet}
        {--dry-run : Say what would happen and change nothing}
        {--force : Do not ask first on the live site}
        {--skip-search : Leave the search engine alone}';

    protected $description = 'Clear and refill the made-up demonstration community of the live site, without making any password';

    public function handle(): int
    {
        if ($this->laravel->environment('production') && $this->runsAsRoot()) {
            $this->error('REFUSED: root would own the files this makes, and then the website could not save a photo next to them. Nothing was changed.');
            $this->line('Run it as the web server’s user: docker exec -u www-data <app container> php artisan ' . $this->getName());

            return self::FAILURE;
        }

        $slug = config('demo_community.slug');
        $parentId = config('demo_community.parent_id');
        if (! is_string($slug) || preg_match('/^[a-z0-9]+(-[a-z0-9]+)*$/', $slug) !== 1 || ! is_int($parentId)) {
            $this->error('REFUSED: config/demo_community.php does not name the demonstration community. Nothing was changed.');

            return self::FAILURE;
        }

        $tenantId = DB::table('tenants')->where('slug', $slug)->value('id');
        if ($tenantId === null && ! $this->option('create')) {
            $this->error("'{$slug}' is not there yet. Nothing was changed.");
            $this->line('To make it, run the same command again with --create.');

            return self::FAILURE;
        }
        if ($tenantId !== null && ($reason = DemoCommunityGuard::reasonToRefuse((int) $tenantId)) !== null) {
            $this->error("REFUSED: '{$slug}' was not touched, because {$reason}.");
            if (str_contains($reason, 'account(s) that are not made up')) {
                $this->line('If they were added during a demonstration, delete them in the member list and run this again.');
                $this->line('An address that ends in @' . DemoCommunityGuard::emailDomain($slug) . ' never stops a reset, and no email is sent to it.');
            }

            return self::FAILURE;
        }
        if ($this->option('dry-run')) {
            $this->info($tenantId === null
                ? "Would make '{$slug}' and fill it. Nothing was changed."
                : 'Would remove ' . number_format(DemoCommunitySweeper::count((int) $tenantId)) . " rows from '{$slug}' (community {$tenantId}) and fill it again. Nothing was changed.");

            return self::SUCCESS;
        }
        if (! $this->confirmToProceed("This empties '{$slug}' on the live site and fills it again.")) {
            return self::FAILURE;
        }

        $done = (new DemoCommunityRefill($slug, $parentId, null))->run(skipSearch: (bool) $this->option('skip-search'));

        foreach ($done['kept'] as $table => $rows) {
            $this->warn("The database does not allow rows to be removed from {$table}, so {$rows} old one(s) are still there.");
        }
        foreach ($done['files'] as $file) {
            $this->warn("This could not be deleted, so it is still there: {$file}");
        }
        $this->info("'{$slug}' (community {$done['tenant_id']}) has been " . ($tenantId === null ? 'made' : 'cleared') . ' and filled with ' . number_format(array_sum($done['written'])) . ' rows.');
        if ($tenantId !== null) {
            $this->line('Everybody is signed out. Every page is at the same address as before.');
        }
        $this->reportWhoHasNoPassword($slug, $done['tenant_id']);

        return self::SUCCESS;
    }

    /** On its own, because the tests may be run by root. */
    protected function runsAsRoot(): bool
    {
        return function_exists('posix_geteuid') && posix_geteuid() === 0;
    }

    private function reportWhoHasNoPassword(string $slug, int $tenantId): void
    {
        $presenters = array_map(
            static fn (string $name): string => "{$name}@" . DemoCommunityGuard::emailDomain($slug),
            array_keys(DemoCommunityPeople::PRESENTERS),
        );
        $without = DB::table('users')->where('tenant_id', $tenantId)->whereIn('email', $presenters)
            ->where(static fn ($account) => $account->whereNull('password_hash')->orWhere('password_hash', ''))
            ->orderBy('id')->pluck('email')->all();

        $this->line($without === []
            ? 'The presenters sign in with the passwords they already had.'
            : 'Nobody can sign in with these until you set a password on their page in the member list: ' . implode(', ', $without));
    }
}
