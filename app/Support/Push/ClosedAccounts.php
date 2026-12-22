<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Push;

use Illuminate\Support\Facades\DB;

/**
 * Accounts that must never be sent a phone or browser push: suspended, banned,
 * deleted or erased (F-688).
 *
 * Closing an account also removes its device registrations (F-117), but that has
 * to be remembered on every route that closes one. The senders therefore ask as
 * well. Everyone else is unaffected, including members waiting for approval and
 * staff delegates (App\Support\Authorization\ManagerDelegate).
 */
final class ClosedAccounts
{
    /**
     * Which of these accounts of the community are closed.
     *
     * @param list<int> $userIds
     * @return list<int>
     */
    public static function among(array $userIds, int $tenantId): array
    {
        if ($userIds === []) {
            return [];
        }

        return DB::table('users')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $userIds)
            ->where(static function ($closed): void {
                $closed->whereIn('status', ['suspended', 'banned'])
                    ->orWhereNotNull('deleted_at')
                    ->orWhereNotNull('anonymized_at');
            })
            ->pluck('id')
            ->map(static fn ($id): int => (int) $id)
            ->all();
    }
}
