<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Wallet;

use App\Core\TenantContext;
use App\Http\Middleware\SetLocale;
use App\Support\UserDisplayName;
use Carbon\Carbon;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\DB;

/**
 * One member's wallet history, in one order, whichever table a row lives in:
 *
 *  - this community's `transactions`;
 *  - credits from a member of another community on the platform, whose ledger row
 *    is kept in the SENDER's community;
 *  - credits from an outside partner (`federation_transactions`, negative ids).
 *
 * The list, the detail page and the downloaded statement all read through here,
 * so they cannot disagree about which rows exist, who they are with or what
 * they say. Every read is bound to one member and limited per source.
 */
final class WalletHistory
{
    /** `transactions` rows sort before `federation_transactions` rows of the same second. */
    private const RANK_LEDGER = 0;
    private const RANK_EXTERNAL = 1;

    private const STATEMENT_CHUNK = 500;

    /** Seconds between two rows written by the same operation. */
    private const SAME_MOMENT = 2;

    private const WELCOME = '[Welcome Bonus]';

    /**
     * SQL: welcome credits as they were stored before they had a kind of their own,
     * a transfer from the member to themselves. A member cannot send credits to
     * themselves, so nobody can write such a row by typing the words; an outside
     * partner's member number can equal the sender's id, hence "not federated".
     */
    private const OLD_WELCOME = "(sender_id = receiver_id AND COALESCE(is_federated, 0) = 0 AND description LIKE '" . self::WELCOME . "%')";

    /**
     * SQL: the sender is named on the row but their own balance was not lowered.
     * An administrator's grant creates the credits, an organisation pays its
     * volunteers from the organisation's wallet (the row names its manager), and
     * old welcome credits name the member who was given them.
     * NULL-safe, unqualified column names.
     */
    public const NOT_SENDERS_SPENDING = "COALESCE((transaction_type IN ('admin_grant', 'volunteer') AND receiver_id IS NOT NULL) OR " . self::OLD_WELCOME . ', 0)';

    /**
     * SQL: sent to an outside partner. receiver_id is then the PARTNER's member
     * number and receiver_tenant_id the partner's id, so neither may be read as
     * somebody or somewhere on this platform.
     */
    public const SENT_TO_PARTNER = 'COALESCE(is_federated = 1 AND (federation_partner_idempotency_key IS NOT NULL OR external_transaction_id IS NOT NULL) AND sender_id IS NOT NULL, 0)';

    /** SQL: receiver_id does not name a member of the community that holds the row. */
    public const RECEIVER_ELSEWHERE = '(' . self::SENT_TO_PARTNER . ' = 1 OR COALESCE(is_federated = 1 AND sender_id IS NOT NULL AND sender_tenant_id = tenant_id AND receiver_tenant_id <> tenant_id, 0) = 1)';

    private const NO_CONTEXT = [
        'members' => [], 'abroad' => [], 'communities' => [], 'partners' => [], 'exchanges' => [],
        'group_exchanges' => [], 'donations' => [], 'events' => [], 'organisations' => [],
    ];

    /** Kinds with a translated name of their own; anything else reads as "other". */
    private const KINDS = [
        'transfer', 'exchange', 'exchange_reversal', 'donation', 'community_fund', 'starting_balance', 'opening_balance',
        'admin_grant', 'volunteer', 'job_completion', 'event_attendance_reward', 'event_attendance_reversal',
        'marketplace_purchase', 'marketplace_refund', 'community_delivery', 'federation',
    ];

    /** @var array<string, array<string, string>> */
    private static array $patterns = [];

    // ── reading ─────────────────────────────────────────────────────────────

    /**
     * @return array{items: list<array<string, mixed>>, cursor: string|null, has_more: bool}
     */
    public function page(int $userId, string $type, ?string $cursor, int $limit): array
    {
        $after = null;
        if ($cursor !== null && $cursor !== '') {
            $position = $this->decodeCursor($cursor, $userId);
            if ($position === false) {
                return ['items' => [], 'cursor' => null, 'has_more' => false];
            }
            $after = $position;
        }

        $type = in_array($type, ['sent', 'received', 'pending'], true) ? $type : 'all';
        $rows = $this->read($userId, ['type' => $type, 'settled' => true], $after, $limit + 1);
        $hasMore = count($rows) > $limit;
        $rows = array_slice($rows, 0, $limit);

        return [
            'items' => $this->present($rows, $userId),
            'cursor' => $hasMore && $rows !== [] ? $this->encodeCursor($rows[count($rows) - 1]) : null,
            'has_more' => $hasMore,
        ];
    }

    /** @return array<string, mixed>|null */
    public function find(int $transactionId, int $userId): ?array
    {
        $rows = [];
        foreach ($this->ledgerSources($userId, 'all', false) as $query) {
            $rows = [...$rows, ...$query->where('id', $transactionId)->limit(1)->get()->all()];
        }

        return $this->present(array_slice($rows, 0, 1), $userId)[0] ?? null;
    }

    /** @return array<string, mixed>|null */
    public function findExternal(int $federationTransactionId, int $userId): ?array
    {
        $row = $this->externalSource($userId)->where('id', $federationTransactionId)->first();

        return $row === null ? null : $this->present([$row], $userId)[0];
    }

    /**
     * Every row for the downloaded statement, newest first. Unlike the list it
     * includes rows that are pending or were cancelled, marked as such.
     *
     * @param array{startDate?: string, endDate?: string, type?: string} $filters
     * @return \Generator<int, array<string, mixed>>
     */
    public function statement(int $userId, array $filters): \Generator
    {
        $want = [
            'type' => $filters['type'] ?? 'all',
            'settled' => false,
            'from' => empty($filters['startDate']) ? null : $filters['startDate'] . ' 00:00:00',
            'to' => empty($filters['endDate']) ? null : $filters['endDate'] . ' 23:59:59',
        ];
        $after = null;
        do {
            $rows = $this->read($userId, $want, $after, self::STATEMENT_CHUNK);
            yield from $this->present($rows, $userId);
            $after = $rows === [] ? null : $this->positionOf($rows[count($rows) - 1]);
        } while (count($rows) === self::STATEMENT_CHUNK);
    }

    /**
     * @param array{type: string, settled: bool, from?: string|null, to?: string|null} $want
     * @param array{at: string|null, rank: int, id: int}|null $after
     * @return list<object>
     */
    private function read(int $userId, array $want, ?array $after, int $limit): array
    {
        $type = $want['type'];
        $sources = array_map(static fn (Builder $q): array => [$q, self::RANK_LEDGER], $this->ledgerSources($userId, $type, $want['settled']));

        $external = $this->externalSource($userId);
        if ($type === 'sent') {
            // F-491: a delivery the partner withdrew is hours that left the member.
            $external->where('status', 'cancelled');
        } elseif ($type === 'received') {
            $external->whereIn('status', ['completed', 'disputed']);
        } else {
            $external->whereIn('status', ['completed', 'cancelled', 'disputed']);
        }
        if ($this->includesOtherCommunities($type)) {
            $sources[] = [$external, self::RANK_EXTERNAL];
        }

        $rows = [];
        foreach ($sources as [$query, $rank]) {
            if (! empty($want['from'])) {
                $query->where('created_at', '>=', $want['from']);
            }
            if (! empty($want['to'])) {
                $query->where('created_at', '<=', $want['to']);
            }
            if ($after !== null) {
                $this->continueAfter($query, $rank, $after);
            }
            foreach ($query->orderByDesc('created_at')->orderByDesc('id')->limit($limit)->get() as $row) {
                // Credits given to oneself match both the sender and the receiver read.
                $rows[$rank . ':' . $row->id] = $row;
            }
        }

        $rows = array_values($rows);
        usort($rows, static fn (object $a, object $b): int => [(string) $b->created_at, self::rankOf($a), (int) $b->id]
            <=> [(string) $a->created_at, self::rankOf($b), (int) $a->id]);

        return array_slice($rows, 0, $limit);
    }

    /** Neither 'pending' nor one stored `transaction_type` can match those rows: they are settled and have no kind. */
    private function includesOtherCommunities(string $type): bool
    {
        return in_array($type, ['all', 'sent', 'received', 'federation'], true);
    }

    /**
     * The member's rows in `transactions`: sent, received, and received from
     * another community. Separate reads, so each one walks an index in date
     * order instead of sorting everything an OR would match.
     *
     * @param string $type    all, sent, received, pending, or one stored transaction_type
     * @param bool   $settled only rows whose credits have moved ('pending' is the exception)
     * @return list<Builder>
     */
    private function ledgerSources(int $userId, string $type, bool $settled): array
    {
        $tenantId = (int) TenantContext::getId();

        $here = function () use ($tenantId, $type, $settled): Builder {
            $query = $this->ledger()->where('tenant_id', $tenantId);
            if ($type === 'pending') {
                $query->where('status', 'pending');
            } elseif ($settled) {
                $query->where('status', 'completed');
            }
            if (! in_array($type, ['all', 'sent', 'received', 'pending'], true)) {
                $query->where('transaction_type', $type);
            }

            return $query;
        };

        $sources = [];
        if ($type !== 'received') {
            $sources[] = $here()->where('sender_id', $userId)->where('deleted_for_sender', 0)
                ->whereRaw(self::NOT_SENDERS_SPENDING . ' = 0');
        }
        if ($type !== 'sent') {
            $sources[] = $here()->where('receiver_id', $userId)->where('deleted_for_receiver', 0)
                ->whereRaw('NOT ' . self::RECEIVER_ELSEWHERE);
        }
        if ($type !== 'sent' && $this->includesOtherCommunities($type)) {
            $sources[] = $this->fromOtherCommunities($userId, $tenantId)->where('deleted_for_receiver', 0);
        }

        return $sources;
    }

    /**
     * Credits from a member of another community on this platform. The row sits
     * in the SENDER's community, so this read is bound by receiver community and
     * receiver instead of by tenant_id.
     */
    private function fromOtherCommunities(int $userId, int $tenantId): Builder
    {
        return $this->ledger()
            ->where('receiver_id', $userId)
            ->where('receiver_tenant_id', $tenantId)
            ->where('tenant_id', '!=', $tenantId)
            ->where('is_federated', 1)
            ->where('status', 'completed')
            ->whereRaw(self::SENT_TO_PARTNER . ' = 0');
    }

    /** @return array{earned: float, count: int} */
    public function totalsFromOtherCommunities(int $userId): array
    {
        $total = $this->fromOtherCommunities($userId, (int) TenantContext::getId())
            ->reorder()->select([])->selectRaw('COALESCE(SUM(amount), 0) AS earned, COUNT(*) AS rows_found')->first();

        return ['earned' => (float) ($total->earned ?? 0), 'count' => (int) ($total->rows_found ?? 0)];
    }

    private function ledger(): Builder
    {
        return DB::table('transactions')
            ->select([
                'id', 'tenant_id', 'sender_id', 'receiver_id', 'amount', 'description', 'status', 'transaction_type',
                'created_at', 'is_federated', 'sender_tenant_id', 'receiver_tenant_id',
            ])
            ->selectRaw(self::SENT_TO_PARTNER . ' AS sent_to_partner');
    }

    private function externalSource(int $userId): Builder
    {
        return DB::table('federation_transactions')
            ->where('receiver_tenant_id', (int) TenantContext::getId())
            ->where('receiver_user_id', $userId)
            ->select(['id', 'amount', 'description', 'status', 'created_at', 'external_partner_id', 'external_receiver_name'])
            ->selectRaw('1 AS is_external');
    }

    // ── paging ──────────────────────────────────────────────────────────────

    private static function rankOf(object $row): int
    {
        return isset($row->is_external) ? self::RANK_EXTERNAL : self::RANK_LEDGER;
    }

    /** @return array{at: string|null, rank: int, id: int} */
    private function positionOf(object $row): array
    {
        return ['at' => $row->created_at === null ? null : (string) $row->created_at, 'rank' => self::rankOf($row), 'id' => (int) $row->id];
    }

    /** @param array{at: string|null, rank: int, id: int} $after */
    private function continueAfter(Builder $query, int $rank, array $after): void
    {
        $sameMoment = static function (Builder $q) use ($rank, $after): void {
            $after['at'] === null ? $q->whereNull('created_at') : $q->where('created_at', $after['at']);
            if ($rank === $after['rank']) {
                $q->where('id', '<', $after['id']);
            } elseif ($rank < $after['rank']) {
                $q->whereRaw('1 = 0');
            }
        };

        $query->where(static function (Builder $q) use ($after, $sameMoment): void {
            $q->where($sameMoment);
            if ($after['at'] !== null) {
                $q->orWhere('created_at', '<', $after['at'])->orWhereNull('created_at');
            }
        });
    }

    private function encodeCursor(object $row): string
    {
        $position = $this->positionOf($row);

        return rtrim(strtr(base64_encode(implode('|', ['v2', $position['at'] ?? '', $position['rank'], $position['id']])), '+/', '-_'), '=');
    }

    /**
     * @return array{at: string|null, rank: int, id: int}|false|null Where to
     *         continue; false when nothing can follow; null to start again.
     */
    private function decodeCursor(string $cursor, int $userId): array|false|null
    {
        $plain = base64_decode(strtr($cursor, '-_', '+/'), true);
        if ($plain === false) {
            return null;
        }
        if (preg_match('/^v2\|(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})?\|([01])\|(\d+)$/', $plain, $m) === 1) {
            return ['at' => $m[1] === '' ? null : $m[1], 'rank' => (int) $m[2], 'id' => (int) $m[3]];
        }
        if (! ctype_digit($plain)) {
            return false;
        }

        // Before December 2026 the cursor was the id of the last row shown. An
        // app that was open across the update still holds one.
        $last = $this->ledger()->where('tenant_id', (int) TenantContext::getId())
            ->where(static fn (Builder $q) => $q->where('sender_id', $userId)->orWhere('receiver_id', $userId))
            ->where('id', '<=', (int) $plain)
            ->orderByDesc('id')->first();
        if ($last === null) {
            return false;
        }
        $position = $this->positionOf($last);
        if ($position['id'] !== (int) $plain) {
            $position['id']++; // that row is gone: continue with the next one, itself included
        }

        return $position;
    }

    // ── showing ─────────────────────────────────────────────────────────────

    /**
     * @param list<object> $rows
     * @return list<array<string, mixed>>
     */
    public function present(array $rows, int $userId): array
    {
        if ($rows === []) {
            return [];
        }
        $rows = array_map(self::asKept(...), $rows);
        $context = $this->loadContext($rows, $userId);

        return array_map(fn (object $row): array => $this->presentOne($row, $userId, $context), $rows);
    }

    /**
     * One transfer between two members of this community who are already loaded.
     * It runs no query, so it cannot fail because of the database at the moment
     * the credits move.
     *
     * @param list<object> $members `users` rows
     * @return array<string, mixed>
     */
    public function presentTransfer(object $row, array $members, int $userId): array
    {
        return $this->presentOne(self::asKept($row), $userId, ['members' => array_column($members, null, 'id')] + self::NO_CONTEXT);
    }

    /** The row with every column the wording needs, and with the kind it would have if it were written today. */
    private static function asKept(object $row): object
    {
        if (isset($row->is_external)) {
            return $row;
        }
        // A freshly written row can arrive without the columns only other kinds use.
        $row = (object) ((array) $row + [
            'description' => null, 'transaction_type' => null, 'is_federated' => 0, 'sender_tenant_id' => null,
            'receiver_tenant_id' => null, 'sent_to_partner' => 0,
        ]);
        // The same test as OLD_WELCOME.
        if ($row->sender_id !== null && $row->receiver_id !== null && (int) $row->sender_id === (int) $row->receiver_id
            && ! $row->is_federated && stripos((string) $row->description, self::WELCOME) === 0) {
            $row->sender_id = 0;
            $row->transaction_type = 'starting_balance';
        }

        return $row;
    }

    /**
     * @param array<string, mixed> $context
     * @return array<string, mixed>
     */
    private function presentOne(object $row, int $userId, array $context): array
    {
        $external = isset($row->is_external);
        $here = (int) TenantContext::getId();
        $inbound = ! $external && (int) $row->tenant_id !== $here;
        $words = $row->description === null ? '' : trim((string) $row->description);
        $federation = null;
        $related = null;

        if ($external || $inbound) {
            if ($external) {
                $name = $row->external_receiver_name ?: __('api.external_user_fallback');
                $partnerId = (int) $row->external_partner_id;
                $partner = $context['partners'][$partnerId] ?? __('api.external_partner_fallback');
                $party = ['id' => 0, 'name' => "{$name} ({$partner})", 'avatar' => null];
            } else {
                $partnerId = (int) $row->sender_tenant_id;
                $partner = $context['communities'][$partnerId] ?? __('api.external_partner_fallback');
                $person = $context['abroad'][$partnerId . ':' . (int) $row->sender_id] ?? null;
                $name = UserDisplayName::publicName($person) ?: __('api.external_user_fallback');
                $party = ['id' => (int) $row->sender_id, 'name' => "{$name} ({$partner})", 'avatar' => $person->avatar_url ?? null];
            }
            $federation = [
                'transaction_id' => (int) $row->id,
                'partner_id' => $partnerId,
                'partner_name' => $partner,
                'external_sender_name' => $name,
            ];
            $sender = $other = $party;
            $receiver = ['id' => $userId, 'name' => '', 'avatar' => null];
            $type = 'federation';
            // F-491: 'cancelled' was taken back off the member; 'disputed' was not.
            $debit = $external && $row->status === 'cancelled';
            $available = false;
            [$subject, $description] = [$words ?: null, $row->description];
        } else {
            $type = $row->transaction_type ?: 'transfer';
            $debit = $row->sender_id !== null && (int) $row->sender_id === $userId
                && ! ($row->receiver_id !== null && in_array($type, ['admin_grant', 'volunteer'], true));
            [$sender, $senderAvailable] = $this->party($row, 'sender', $type, $context);
            [$receiver, $receiverAvailable] = $this->party($row, 'receiver', $type, $context);
            [$other, $available] = $debit ? [$receiver, $receiverAvailable] : [$sender, $senderAvailable];
            [$subject, $description, $related] = $this->wording($row, $type, $debit, $words, $context);

            $elsewhere = $debit ? $this->communityOf($row, 'receiver', $context) : null;
            if ($elsewhere !== null) {
                $federation = ['transaction_id' => (int) $row->id, 'partner_id' => (int) $row->receiver_tenant_id, 'partner_name' => $elsewhere];
            }
        }

        $shown = [
            'id' => $external ? -1 * (int) $row->id : (int) $row->id,
            'type' => $debit ? 'debit' : 'credit',
            'status' => $row->status ?? 'completed',
            'amount' => (float) $row->amount,
            'subject' => $subject,
            'description' => $description,
            'transaction_type' => $type,
            'sender' => $sender,
            'receiver' => $receiver,
            'other_user' => $other + ['profile_available' => $available],
            'related' => $related,
            'balance_after' => null,
            'created_at' => $row->created_at === null ? null : Carbon::parse((string) $row->created_at)->toIso8601String(),
        ];
        if ($external || $inbound) {
            $shown['source'] = 'federation';
        }
        if ($federation !== null) {
            $shown['federation'] = $federation;
        }

        return $shown;
    }

    /** The name of the other community or partner a row was sent to, if it was. */
    private function communityOf(object $row, string $side, array $context): ?string
    {
        $tenantId = (int) $row->{$side . '_tenant_id'};
        if (! $row->is_federated || $tenantId === 0) {
            return null;
        }
        if ($side === 'receiver' && $row->sent_to_partner) {
            return $context['partners'][$tenantId] ?? __('api.external_partner_fallback');
        }
        if ($tenantId === (int) $row->tenant_id || ! isset($context['abroad'][$tenantId . ':' . (int) $row->{$side . '_id'}])) {
            return null;
        }

        return $context['communities'][$tenantId] ?? null;
    }

    /**
     * @param array<string, mixed> $context
     * @return array{0: array{id: int, name: string, avatar: string|null}, 1: bool} The person, and whether the viewer can open their profile.
     */
    private function party(object $row, string $side, string $type, array $context): array
    {
        $id = (int) $row->{$side . '_id'};
        $nobody = static fn (string $name): array => [['id' => 0, 'name' => $name, 'avatar' => null], false];

        $elsewhere = $this->communityOf($row, $side, $context);
        if ($elsewhere !== null) {
            $person = $side === 'receiver' && $row->sent_to_partner ? null : $context['abroad'][$row->{$side . '_tenant_id'} . ':' . $id];

            return $nobody((UserDisplayName::publicName($person) ?: __('api.external_user_fallback')) . " ({$elsewhere})");
        }

        if ($type === 'volunteer' && ($side === 'sender' ? $row->receiver_id !== null : $row->receiver_id === null)) {
            $organisation = $context['organisations'][(int) $row->id]['name'] ?? null;
            if ($organisation !== null || $side === 'receiver') {
                return $nobody($organisation ?? __('wallet_history.organisation'));
            }
        }

        $atHome = ! $row->is_federated || ! $row->{$side . '_tenant_id'} || (int) $row->{$side . '_tenant_id'} === (int) $row->tenant_id;
        $user = $atHome ? ($context['members'][$id] ?? null) : null;
        if ($user !== null) {
            return [
                ['id' => $id, 'name' => UserDisplayName::resolve($user), 'avatar' => $user->avatar_url],
                $user->status === 'active' && $user->deleted_at === null,
            ];
        }
        if ($row->is_federated) {
            return $nobody(__('api.external_user_fallback'));
        }

        return $nobody($id > 0 ? __('api.wallet_counterparty_unknown') : match ($type) {
            'donation', 'community_fund', 'event_attendance_reward', 'event_attendance_reversal' => __('api.wallet_counterparty_community_fund'),
            'starting_balance' => __('api.wallet_counterparty_system'),
            OpeningBalance::TYPE => __('api.wallet_counterparty_previous_timebank'),
            'admin_grant' => __('api.wallet_counterparty_admin'),
            default => self::readTemplate((string) $row->description, 'api.partner_wallet_credit_description')['partner']
                ?? __('api.wallet_counterparty_unknown'),
        });
    }

    /**
     * What a row in this community's ledger says, in the viewer's language.
     *
     * Rows keep the text that was stored when they were written, in whatever
     * language that was. Text the platform wrote is recognised by its kind and
     * said again here; a member's (or administrator's) own words are returned
     * exactly as they typed them.
     *
     * @param array<string, mixed> $context
     * @return array{0: string|null, 1: string|null, 2: array{type: string, id: int}|null} subject, description, related
     */
    private function wording(object $row, string $type, bool $debit, string $words, array $context): array
    {
        $id = (int) $row->id;
        $stored = $row->description === null ? null : (string) $row->description;
        $same = static fn (string $text): array => [$text, $text, null];
        $line = static fn (string $key, array $with = []): string => __("wallet_history.line.{$key}", $with);

        switch ($type) {
            case 'exchange':
            case 'exchange_reversal':
                $exchange = $context['exchanges'][$id] ?? null;
                $related = $exchange === null ? null : ['type' => 'exchange', 'id' => (int) $exchange->id];
                if ($type === 'exchange_reversal') {
                    $title = trim((string) ($exchange->title ?? ''));
                    $subject = $title === '' ? __('wallet_history.kind.exchange_reversal') : $line('exchange_reversal', ['title' => $title]);
                    $reason = preg_match('/^\[Exchange Reversal\] #\d+:\s*(.+)$/su', $words, $m) === 1 ? $m[1] : '';

                    return [$subject, $reason === '' ? $subject : $subject . '. ' . $line('reason', ['reason' => $reason]), $related];
                }
                $title = trim((string) ($exchange->title ?? ''));
                if ($title === '' && preg_match('/^Exchange #\d+ for listing:\s*(.*)$/su', $words, $m) === 1) {
                    $title = $m[1] === '' ? __('wallet_history.kind.exchange') : $m[1];
                }
                if ($title !== '') {
                    return [$title, $line('exchange', ['title' => $title]), $related];
                }
                $group = self::readTemplate($words, 'api.group_exchange_transaction_description');
                if ($group !== null) {
                    return [$group['title'], __('api.group_exchange_transaction_description', $group), $this->groupExchange($row, $group['title'], $context)];
                }

                return $words === '' ? $same(__('wallet_history.kind.exchange')) : [$words, $stored, null];

            case 'donation':
                if ($row->receiver_id === null) {
                    $group = self::readTemplate($words, 'group_exchange.ledger.to_fund');
                    if ($group !== null) {
                        return [$group['title'], __('group_exchange.ledger.to_fund', $group), $this->groupExchange($row, $group['title'], $context)];
                    }
                    if (preg_match('/^Donation to community fund(?::\s*(.*))?$/su', $words, $m) === 1) {
                        $message = $m[1] ?? '';

                        return $message === '' ? $same($line('fund_donation')) : [$message, $line('fund_donation_message', ['message' => $message]), null];
                    }

                    return $words === '' ? $same($line('fund_donation')) : [$words, $stored, null];
                }
                $message = $context['donations'][$id] ?? null;
                if ($message === null) {
                    $found = self::readTemplate($words, 'svc_notifications_2.credit_donation.transaction_description');
                    if ($found === null && $words !== '') {
                        return [$words, $stored, null];
                    }
                    $message = $found['message'] ?? '';
                    if (self::readTemplate($message, 'svc_notifications_2.credit_donation.no_message') !== null) {
                        $message = '';
                    }
                }
                $message = trim($message);

                return $message === '' ? $same(__('wallet_history.kind.donation')) : [$message, $line('donation', ['message' => $message]), null];

            case 'community_fund':
                return $words === '' || $words === 'Community fund grant' ? $same($line('fund_grant')) : [$words, $stored, null];

            case 'admin_grant':
                $reason = preg_replace('/^\[Admin Adjustment\]\s*/u', '', $words) ?? $words;

                return $reason === '' || $reason === 'Admin credit grant'
                    ? $same($line($debit ? 'admin_removal' : 'admin_grant'))
                    : $same($reason);

            case 'starting_balance':
                return $same(str_starts_with($words, self::WELCOME) ? $line('welcome_credits') : __('wallet_history.kind.starting_balance'));

            case OpeningBalance::TYPE:
                $original = OpeningBalance::originalCentsFrom($stored);

                return [
                    __('wallet_history.kind.opening_balance'),
                    $original === null
                        ? __('api.wallet_opening_balance')
                        : __('api.wallet_opening_balance_was_negative', ['amount' => OpeningBalance::formatCents($original)]),
                    null,
                ];

            case 'event_attendance_reward':
            case 'event_attendance_reversal':
                $key = $type === 'event_attendance_reward' ? 'api.event_attendance_reward_description' : 'api.event_attendance_reward_reversal_description';
                $event = $context['events'][$id] ?? (self::readTemplate($words, $key)['event'] ?? '');

                return $event === '' ? $same(__("wallet_history.kind.{$type}")) : [$event, __($key, ['event' => $event]), null];

            case 'volunteer':
                $organisation = $context['organisations'][$id] ?? null;
                if ($row->receiver_id !== null) {
                    return $same($organisation === null ? __('wallet_history.kind.volunteer') : $line('volunteer_for', ['organisation' => $organisation['name']]));
                }
                // A note is stored word for word on both sides of a deposit; without
                // one the two sides get different sentences.
                if ($words !== '' && ($organisation === null || $organisation['text'] === $words)) {
                    return [$words, $stored, null];
                }

                return $same($line('organisation_deposit', ['organisation' => $organisation['name'] ?? __('wallet_history.organisation')]));

            case 'job_completion':
                $job = self::readTemplate($words, 'api.job_time_credits_earned_description');

                return $job === null
                    ? ($words === '' ? $same(__('wallet_history.kind.job_completion')) : [$words, $stored, null])
                    : [$job['title'], __('api.job_time_credits_earned_description', $job), null];

            case 'marketplace_purchase':
            case 'marketplace_refund':
            case 'community_delivery':
                $key = [
                    'marketplace_purchase' => 'api.marketplace_time_credit_order_description',
                    'marketplace_refund' => 'api.marketplace_time_credit_refund_description',
                    'community_delivery' => 'api.marketplace_delivery_transaction_description',
                ][$type];
                $order = self::readTemplate($words, $key);
                $label = __("wallet_history.kind.{$type}");

                return [$label, $order !== null ? __($key, $order) : ($words === '' ? $label : $stored), null];

            case 'other':
                $credit = self::readTemplate($words, 'api.partner_wallet_credit_description');
                if ($credit !== null) {
                    if (self::readTemplate($credit['note'], 'api.partner_wallet_credit_default_note') !== null) {
                        $credit['note'] = '';
                    }

                    return [
                        $credit['note'] !== '' ? $credit['note'] : __('api.partner_wallet_credit_default_note'),
                        trim(__('api.partner_wallet_credit_description', $credit)),
                        null,
                    ];
                }
        }

        return [$words === '' ? null : $words, $stored, null];
    }

    /**
     * Settling a group exchange does not store which one a row belongs to. It
     * finishes the exchange in the same moment, so the title and the time find
     * it; when two could match, no link is offered.
     *
     * @param array<string, mixed> $context
     * @return array{type: string, id: int}|null
     */
    private function groupExchange(object $row, string $title, array $context): ?array
    {
        $at = strtotime((string) $row->created_at);
        $matches = array_filter($context['group_exchanges'], static fn (object $g): bool => $g->title === $title
            && abs(strtotime((string) $g->completed_at) - $at) <= self::SAME_MOMENT);

        return count($matches) === 1 ? ['type' => 'group_exchange', 'id' => (int) reset($matches)->id] : null;
    }

    /**
     * Everything a page of rows refers to, one query per kind of thing.
     *
     * @param list<object> $rows
     * @return array<string, mixed>
     */
    private function loadContext(array $rows, int $userId): array
    {
        $here = (int) TenantContext::getId();
        $people = $abroad = $communities = $partners = [];
        $byType = [];
        $moments = ['volunteer' => [], 'group' => []];

        foreach ($rows as $row) {
            if (isset($row->is_external)) {
                $partners[] = (int) $row->external_partner_id;
                continue;
            }
            foreach (['sender', 'receiver'] as $side) {
                $id = (int) $row->{$side . '_id'};
                $tenantId = (int) $row->{$side . '_tenant_id'};
                if ($side === 'receiver' && $row->sent_to_partner) {
                    $partners[] = $tenantId;
                } elseif ($row->is_federated && $tenantId > 0 && $tenantId !== $here) {
                    $abroad[] = $id;
                    $communities[] = $tenantId;
                } elseif ($id > 0) {
                    $people[] = $id;
                }
            }
            if ((int) $row->tenant_id !== $here) {
                continue;
            }
            $byType[$row->transaction_type ?: 'transfer'][] = (int) $row->id;
            if ($row->transaction_type === 'volunteer') {
                $moments['volunteer'][] = strtotime((string) $row->created_at);
            } elseif ($row->transaction_type === 'exchange' || ($row->transaction_type === 'donation' && $row->receiver_id === null)) {
                $moments['group'][] = strtotime((string) $row->created_at);
            }
        }

        $columns = ['id', 'tenant_id', 'first_name', 'last_name', 'avatar_url', 'organization_name', 'profile_type', 'status', 'deleted_at'];
        $context = [
            'members' => $people === [] ? [] : DB::table('users')->where('tenant_id', $here)
                ->whereIn('id', array_unique($people))->get($columns)->keyBy('id')->all(),
            'abroad' => $abroad === [] ? [] : DB::table('users')->whereIn('id', array_unique($abroad))
                ->whereIn('tenant_id', array_unique($communities))->get($columns)
                ->keyBy(static fn (object $u): string => $u->tenant_id . ':' . $u->id)->all(),
            'communities' => $communities === [] ? [] : DB::table('tenants')->whereIn('id', array_unique($communities))->pluck('name', 'id')->all(),
            'partners' => array_filter($partners) === [] ? [] : DB::table('federation_external_partners')->where('tenant_id', $here)
                ->whereIn('id', array_unique($partners))->pluck('name', 'id')->all(),
        ] + self::NO_CONTEXT;

        $ledgerIds = [...($byType['exchange'] ?? []), ...($byType['exchange_reversal'] ?? [])];
        if ($ledgerIds !== []) {
            // Only exchanges the viewer takes part in: those are the ones they may open.
            $exchanges = DB::table('exchange_requests as er')->leftJoin('listings as l', static function ($join): void {
                $join->on('l.id', '=', 'er.listing_id')->on('l.tenant_id', '=', 'er.tenant_id');
            })
                ->where('er.tenant_id', $here)
                ->where(static fn (Builder $q) => $q->where('er.requester_id', $userId)->orWhere('er.provider_id', $userId))
                ->where(static fn (Builder $q) => $q->whereIn('er.transaction_id', $ledgerIds)->orWhereIn('er.reversal_transaction_id', $ledgerIds))
                ->get(['er.id', 'er.transaction_id', 'er.reversal_transaction_id', 'l.title']);
            foreach ($exchanges as $exchange) {
                foreach ([$exchange->transaction_id, $exchange->reversal_transaction_id] as $ledgerId) {
                    if ($ledgerId !== null) {
                        $context['exchanges'][(int) $ledgerId] = $exchange;
                    }
                }
            }
        }

        if ($moments['group'] !== [] && TenantContext::hasFeature('group_exchanges')) {
            $context['group_exchanges'] = DB::table('group_exchanges as ge')
                ->join('group_exchange_participants as p', 'p.group_exchange_id', '=', 'ge.id')
                ->where('ge.tenant_id', $here)->where('ge.status', 'completed')->where('p.user_id', $userId)
                ->whereBetween('ge.completed_at', $this->around($moments['group']))
                ->distinct()->get(['ge.id', 'ge.title', 'ge.completed_at'])->all();
        }

        if (isset($byType['donation'])) {
            $context['donations'] = DB::table('credit_donations')->where('tenant_id', $here)
                ->where(static fn (Builder $q) => $q->where('donor_id', $userId)
                    ->orWhere(static fn (Builder $r) => $r->where('recipient_type', 'user')->where('recipient_id', $userId)))
                ->whereIn('transaction_id', $byType['donation'])
                ->get(['transaction_id', 'message'])
                ->mapWithKeys(static fn (object $d): array => [(int) $d->transaction_id => (string) $d->message])->all();
        }

        $eventRows = [...($byType['event_attendance_reward'] ?? []), ...($byType['event_attendance_reversal'] ?? [])];
        if ($eventRows !== []) {
            $context['events'] = DB::table('event_attendance_credit_claims as c')->join('events as e', static function ($join): void {
                $join->on('e.id', '=', 'c.event_id')->on('e.tenant_id', '=', 'c.tenant_id');
            })
                ->where('c.tenant_id', $here)->whereIn('c.transaction_id', $eventRows)
                ->pluck('e.title', 'c.transaction_id')->all();
        }

        if ($moments['volunteer'] !== []) {
            $context['organisations'] = $this->organisationsFor($rows, $userId, $here, $this->around($moments['volunteer']));
        }

        return $context;
    }

    /**
     * Which organisation a volunteering row belongs to. The wallet row does not
     * store it, but the organisation's own ledger has the other half, written in
     * the same moment for the same member.
     *
     * @param list<object> $rows
     * @param array{0: string, 1: string} $between
     * @return array<int, array{name: string, text: string}>
     */
    private function organisationsFor(array $rows, int $userId, int $tenantId, array $between): array
    {
        $entries = DB::table('vol_org_transactions as v')->join('vol_organizations as o', static function ($join): void {
            $join->on('o.id', '=', 'v.vol_organization_id')->on('o.tenant_id', '=', 'v.tenant_id');
        })
            ->where('v.tenant_id', $tenantId)->where('v.user_id', $userId)
            ->whereIn('v.type', ['deposit', 'volunteer_payment'])->whereBetween('v.created_at', $between)
            ->get(['v.type', 'v.amount', 'v.description', 'v.created_at', 'o.id as organisation_id', 'o.name']);

        $found = [];
        foreach ($rows as $row) {
            if (($row->transaction_type ?? null) !== 'volunteer') {
                continue;
            }
            $paid = $row->receiver_id !== null;
            $text = trim((string) $row->description);
            $matches = $entries->filter(static fn (object $e): bool => $e->type === ($paid ? 'volunteer_payment' : 'deposit')
                && abs(strtotime((string) $e->created_at) - strtotime((string) $row->created_at)) <= self::SAME_MOMENT
                // A payment is stored with the same sentence on both sides; its two
                // amounts can differ by rounding. A deposit's two amounts are equal.
                && ($paid ? trim((string) $e->description) === $text : (float) $e->amount === (float) $row->amount));
            if ($matches->unique('organisation_id')->count() === 1) {
                $entry = $matches->first(static fn (object $e): bool => trim((string) $e->description) === $text) ?? $matches->first();
                $found[(int) $row->id] = ['name' => (string) $entry->name, 'text' => trim((string) $entry->description)];
            }
        }

        return $found;
    }

    /**
     * @param list<int> $moments
     * @return array{0: string, 1: string}
     */
    private function around(array $moments): array
    {
        return [date('Y-m-d H:i:s', min($moments) - self::SAME_MOMENT), date('Y-m-d H:i:s', max($moments) + self::SAME_MOMENT)];
    }

    // ── words ───────────────────────────────────────────────────────────────

    public static function kindLabel(string $type): string
    {
        return __('wallet_history.kind.' . (in_array($type, self::KINDS, true) ? $type : 'other'));
    }

    /**
     * Read the values back out of a sentence the platform once built from a
     * translation, in whichever language it was stored.
     *
     * @return array<string, string>|null null when the text is not that sentence
     */
    private static function readTemplate(string $text, string $key): ?array
    {
        if ($text === '') {
            return null;
        }
        foreach (array_unique(['en', app()->getLocale(), ...SetLocale::SUPPORTED_LOCALES]) as $locale) {
            $pattern = self::$patterns[$key][$locale] ??= self::patternFor((string) app('translator')->get($key, [], $locale));
            if (preg_match($pattern, $text, $m) === 1) {
                return array_map('trim', array_filter($m, 'is_string', ARRAY_FILTER_USE_KEY));
            }
        }

        return null;
    }

    private static function patternFor(string $template): string
    {
        $pattern = '';
        foreach (preg_split('/(:[a-z_]+)/', $template, -1, PREG_SPLIT_DELIM_CAPTURE) ?: [] as $part) {
            $pattern .= preg_match('/^:([a-z_]+)$/', $part, $m) === 1 ? "(?P<{$m[1]}>.*?)" : preg_quote($part, '/');
        }

        return '/^' . $pattern . '$/su';
    }
}
