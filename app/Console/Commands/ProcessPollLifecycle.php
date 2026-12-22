<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Console\Commands;

use App\Core\TenantContext;
use App\Services\PollNotificationService;
use App\Services\PollService;
use App\Support\SwitchedOnCommunities;
use Illuminate\Console\Command;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Announces polls that have ended and reminds members about polls ending
 * within a day. PollNotificationService decides who is told and makes sure
 * each notice goes out once; this finds the polls.
 */
class ProcessPollLifecycle extends Command
{
    protected $signature = 'polls:process-lifecycle
        {--tenant= : Only process this community id}';

    protected $description = 'Announce the results of closed polls and remind members about polls closing within a day.';

    public function handle(): int
    {
        // Also needed where the polls feature is off or nothing is due.
        PollService::copyFeedRowState();

        $onlyTenant = $this->option('tenant');
        $tenantIds = DB::query()->fromSub(self::ended()->select('tenant_id')->union(self::closingSoon()->select('tenant_id')), 'due');
        SwitchedOnCommunities::only($tenantIds, 'due.tenant_id');
        if (is_numeric($onlyTenant)) {
            $tenantIds->where('due.tenant_id', (int) $onlyTenant);
        }

        $totals = ['closed' => 0, 'closing' => 0, 'failed' => 0];
        foreach ($tenantIds->distinct()->orderBy('due.tenant_id')->pluck('due.tenant_id') as $tenantId) {
            $tenantId = (int) $tenantId;
            try {
                TenantContext::runForTenant($tenantId, function () use ($tenantId, &$totals): void {
                    if (! TenantContext::hasFeature('polls')) {
                        return;
                    }
                    $this->process(self::ended(), $tenantId, 'closed', PollNotificationService::sendClosed(...), $totals);
                    $this->process(self::closingSoon(), $tenantId, 'closing', PollNotificationService::sendClosingSoon(...), $totals);
                });
            } catch (\Throwable $e) {
                $totals['failed']++;
                Log::error('Poll lifecycle pass failed for a community', ['tenant_id' => $tenantId, 'error' => $e->getMessage()]);
            }
        }

        $this->info(sprintf('Poll notices: %d closed, %d closing soon, %d failed.', $totals['closed'], $totals['closing'], $totals['failed']));

        return $totals['failed'] === 0 ? self::SUCCESS : self::FAILURE;
    }

    /**
     * @param callable(int): int $send
     * @param array<string, int> $totals
     */
    private function process(Builder $due, int $tenantId, string $kind, callable $send, array &$totals): void
    {
        $due->where('tenant_id', $tenantId)->select('id')->chunkById(100, static function ($polls) use ($tenantId, $kind, $send, &$totals): void {
            foreach ($polls as $poll) {
                try {
                    $totals[$kind] += $send((int) $poll->id);
                } catch (\Throwable $e) {
                    $totals['failed']++;
                    Log::error('Poll notice pass failed', [
                        'tenant_id' => $tenantId, 'poll_id' => (int) $poll->id, 'kind' => $kind, 'error' => $e->getMessage(),
                    ]);
                }
            }
        });
    }

    /** Ended in the last few days and not announced. */
    private static function ended(): Builder
    {
        $since = now()->subDays(PollNotificationService::CLOSED_NOTICE_DAYS);

        return DB::table('polls')->whereNull('results_notified_at')->where(static function (Builder $q) use ($since): void {
            $q->where(static fn (Builder $closed) => $closed->where('is_active', 0)->where('closed_at', '>=', $since))
                ->orWhere(static fn (Builder $ran) => $ran->where('is_active', 1)->whereBetween('end_date', [$since, now()]));
        });
    }

    private static function closingSoon(): Builder
    {
        return DB::table('polls')->whereNull('closing_reminder_sent_at')->where('is_active', 1)
            ->where('end_date', '>', now())
            ->where('end_date', '<=', now()->addHours(PollNotificationService::REMINDER_HOURS))
            ->whereRaw('created_at <= DATE_SUB(end_date, INTERVAL ? HOUR)', [PollNotificationService::REMINDER_MIN_POLL_HOURS]);
    }
}
