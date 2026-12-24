<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Integration;

use App\Services\GroupScheduledPostService;
use App\Services\GroupWebhookService;
use Closure;
use Illuminate\Support\Facades\DB;
use PDOException;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * Two workers that claim group work at the same moment can deadlock: each first
 * locks the range of expired claims and then writes into it, so the database
 * cancels one of them. That worker must claim again instead of failing its run.
 *
 * It happened by chance in about 1 of 100 runs of
 * GroupScheduledPublishingConcurrencyTest. Here the deadlock is forced.
 *
 * No test transaction: Laravel retries only the outermost transaction.
 */
final class GroupClaimDeadlockRetryTest extends TestCase
{
    /** @param Closure(): mixed $claim */
    #[DataProvider('claims')]
    public function test_a_claim_cancelled_by_a_deadlock_is_tried_again(Closure $claim): void
    {
        $attempts = 0;
        DB::connection()->beforeExecuting(static function (string $query, array $bindings) use (&$attempts): void {
            // The first statement of both claims.
            if (in_array('LEASE_EXHAUSTED', $bindings, true) && ++$attempts === 1) {
                throw new PDOException(
                    'SQLSTATE[40001]: Serialization failure: 1213 Deadlock found when trying to get lock; try restarting transaction'
                );
            }
        });

        try {
            $claim();
        } finally {
            // The callback belongs to the connection, so drop that connection.
            DB::purge();
            DB::reconnect();
        }

        self::assertSame(2, $attempts);
    }

    /** @return iterable<string, array{Closure(): mixed}> */
    public static function claims(): iterable
    {
        yield 'scheduled group posts' => [static fn () => GroupScheduledPostService::claimDue(1)];
        yield 'group webhook deliveries' => [static fn () => GroupWebhookService::dispatchDueDeliveries(1)];
    }
}
