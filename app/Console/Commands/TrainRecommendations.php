<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Console\Commands;

use App\Core\TenantContext;
use App\Services\RecommendationTrainingService;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Makes the nightly lists of members to suggest to each member.
 *
 * Scheduled daily at 03:00 UTC (see bootstrap/app.php). Until 24 December 2026
 * this was scripts/train_recommendations.php, started from the server's
 * crontab (F-719).
 *
 * One community failing does not stop the others.
 */
class TrainRecommendations extends Command
{
    protected $signature = 'recommendations:train
        {--tenant= : Specific tenant ID (default: all active)}
        {--dry-run : Work the lists out and save nothing}';

    protected $description = 'Work out which members to suggest to each member for the next 24 hours';

    public function handle(RecommendationTrainingService $training): int
    {
        $save = ! $this->option('dry-run');
        $specificTenant = $this->option('tenant');
        $tenantIds = $specificTenant
            ? [(int) $specificTenant]
            : DB::table('tenants')
                ->where('is_active', true)
                ->orderBy('id')
                ->pluck('id')
                ->map(fn ($id): int => (int) $id)
                ->all();

        $failures = 0;
        foreach ($tenantIds as $tenantId) {
            try {
                $count = TenantContext::runForTenant(
                    $tenantId,
                    static fn (): int => $training->train($tenantId, $save)
                );
                $this->line("Tenant {$tenantId}: {$count} list(s)");
            } catch (\Throwable $e) {
                $failures++;
                // error, not warning: the error tracker only hears error and above.
                Log::error('[TrainRecommendations] a community did not get all its lists', [
                    'tenant_id' => $tenantId,
                    'error' => $e->getMessage(),
                ]);
                $this->warn("Tenant {$tenantId}: failed — {$e->getMessage()}");
            }
        }

        $this->info('Recommendation lists: ' . count($tenantIds) . " tenant(s), {$failures} failure(s)" . ($save ? '.' : '. Dry run, nothing saved.'));

        return $failures > 0 ? self::FAILURE : self::SUCCESS;
    }
}
