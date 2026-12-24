<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Wallet;

use App\Services\SocialValueService;
use Illuminate\Support\Facades\DB;

/**
 * The one definition of "an exchange" for every figure that says how many hours
 * a community has exchanged: a completed ledger row in which one member gave
 * another their time.
 *
 * 🔴 The member who did the work is the one PAID, so in every row this picks out
 * `receiver_id` GAVE the help and `sender_id` RECEIVED it. "Hours given" is the
 * help a member gave, on every page and in every report (owner, 24 December
 * 2026); all of them had it the wrong way round until then.
 *
 * sql() and only() narrow a query to exchanges and nothing else. The caller
 * still scopes the query to its community with `tenant_id`.
 *
 * 🔴 Do not write another list of types to leave out. Each page used to carry
 * its own, most of them forgot the free credits a new member starts with, and a
 * community that had exchanged 202 hours was shown 407.
 */
final class MemberExchange
{
    /**
     * Ledger types that are not a member giving another member their time.
     * Starting and opening balances, admin grants and the community fund are
     * credits the system issued; donations are gifts of credit, not hours
     * worked; reversals and refunds undo an earlier row. SocialValueService owns
     * the first list, so these figures and the social-value report can never
     * disagree about what counts.
     */
    public const EXCLUDED_TYPES = [
        ...SocialValueService::EXCLUDED_TRANSACTION_TYPES,
        'exchange_reversal',
        'marketplace_refund',
    ];

    /**
     * The condition, for a WHERE clause or a join. Class constants only, so
     * there is nothing to bind.
     *
     * The type alone is not enough. System-issued credit has no real sender
     * (StartingBalanceService writes 0, WalletService::mintToMember and admin
     * adjustments write NULL) and the legacy welcome bonus was a transfer to
     * oneself, so the last three checks catch it even when its type was left at
     * the column default of 'transfer'.
     *
     * @param string $t Column prefix when the query joins other tables, e.g. 't.'
     */
    public static function sql(string $t = ''): string
    {
        return "{$t}status = 'completed' AND " . self::sqlAnyStatus($t);
    }

    /**
     * The same condition without the status: exchanges that are finished, still
     * waiting or cancelled. Only for a figure about how many were finished.
     */
    public static function sqlAnyStatus(string $t = ''): string
    {
        $types = implode("','", self::EXCLUDED_TYPES);

        return "{$t}transaction_type NOT IN ('{$types}')"
            . " AND {$t}sender_id > 0 AND {$t}receiver_id > 0"
            . " AND {$t}sender_id <> {$t}receiver_id";
    }

    /**
     * The same condition on a query builder.
     *
     * @template T of \Illuminate\Database\Query\Builder|\Illuminate\Database\Eloquent\Builder
     * @param T $query
     * @return T
     */
    public static function only($query, string $t = '')
    {
        return $query->whereRaw('(' . self::sql($t) . ')');
    }

    /**
     * The hours one member has given and received in a community, and in how
     * many exchanges.
     *
     * @return array{given: float, received: float, given_count: int, received_count: int}
     */
    public static function hoursOf(int $userId, int $tenantId): array
    {
        $row = self::only(DB::table('transactions'))
            ->where('tenant_id', $tenantId)
            ->where(fn ($q) => $q->where('receiver_id', $userId)->orWhere('sender_id', $userId))
            ->selectRaw(
                'SUM(CASE WHEN receiver_id = ? THEN amount ELSE 0 END) AS given,
                 SUM(CASE WHEN sender_id = ? THEN amount ELSE 0 END) AS received,
                 SUM(receiver_id = ?) AS given_count,
                 SUM(sender_id = ?) AS received_count',
                [$userId, $userId, $userId, $userId]
            )
            ->first();

        return [
            'given'          => (float) ($row->given ?? 0),
            'received'       => (float) ($row->received ?? 0),
            'given_count'    => (int) ($row->given_count ?? 0),
            'received_count' => (int) ($row->received_count ?? 0),
        ];
    }
}
