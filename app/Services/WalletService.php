<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Events\TransactionCompleted;
use App\Models\Transaction;
use App\Models\User;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Support\Safeguarding\SupportTiers;
use App\Support\UserDisplayName;
use App\Support\Wallet\WalletHistory;

/**
 * WalletService — Laravel DI-based service for time credit wallet operations.
 *
 * All queries are tenant-scoped automatically via the HasTenantScope trait.
 */
class WalletService
{
    /**
     * Hard platform ceiling on a single transfer (anti-abuse safety cap). A
     * tenant setting may lower the effective cap but never raise it above this.
     */
    private const PLATFORM_MAX_TRANSFER = 1000;

    /**
     * Account statuses that may not receive time credits. Shared by every path
     * that moves credits to a member (transfer, member donation, community-fund
     * grant) so the rule cannot drift between them (F-105/F-106).
     *
     * Every entry must be a value `users`.`status` can actually hold:
     * 'active','inactive','suspended','banned','pending','rejected'. The list
     * previously named 'deactivated', which the column cannot hold, and omitted
     * 'rejected', which AdminUsersController::reject() writes when a community
     * formally refuses an applicant (F-477). 'pending' is deliberately absent:
     * a newly registered member must still receive their welcome credits and
     * ordinary transfers before they verify.
     *
     * @var list<string>
     */
    public const NON_RECEIVING_STATUSES = ['banned', 'suspended', 'inactive', 'rejected'];

    /**
     * Whether an account in $status may receive time credits.
     */
    public static function canReceiveCredits(?string $status): bool
    {
        return !in_array((string) $status, self::NON_RECEIVING_STATUSES, true);
    }

    public function __construct(
        private readonly Transaction $transaction,
        private readonly User $user,
    ) {}

    /**
     * The effective single-transfer cap (in time credits) for a tenant.
     *
     * Resolves the tenant's configured `wallet.max_transfer` setting when it is
     * set to a positive number, clamped to the platform safety ceiling — a
     * tenant setting can only make the cap STRICTER, never raise a transfer
     * above the anti-abuse ceiling. This is the SINGLE source of truth for the
     * limit: both transfer() (enforcement) and WalletController::config() (what
     * the UI advertises) call it, so the two can no longer diverge (previously
     * config() read the tenant setting while transfer() hardcoded the ceiling,
     * so a stricter tenant cap was advertised but silently not enforced).
     */
    /**
     * Mint time credits to a member against the community, with no payer.
     *
     * This is the existing "system credit" shape made callable: a transaction
     * with `sender_id IS NULL`, exactly like `starting_balance`,
     * `community_fund` and `admin_grant`, which the wallet UI already renders.
     * It is NOT a transfer — nobody is debited — so it deliberately does not go
     * through transfer() and is not subject to the peer-transfer cap. Callers
     * own the policy question of whether a mint is authorised at all.
     *
     * The caller must already hold a database transaction if it needs the mint
     * and its own bookkeeping to be atomic.
     *
     * @return int The transaction id.
     */
    public function mintToMember(
        int $tenantId,
        int $recipientId,
        float $amount,
        string $transactionType,
        string $description,
    ): int {
        if ($amount <= 0) {
            throw new \InvalidArgumentException('Mint amount must be positive.');
        }

        // One transaction for the balance write AND its ledger row, matching
        // transfer(). Without this, a failure between the two statements left
        // the balance permanently incremented with no transactions row — and
        // because the caller records such failures as retryable, the retry
        // minted AGAIN: a silent double-credit with a single ledger entry.
        return (int) DB::transaction(function () use ($tenantId, $recipientId, $amount, $transactionType, $description): int {
            // Lock the recipient row before incrementing, matching transfer()'s
            // ordering so a mint and a transfer touching the same member cannot
            // interleave into a lost update.
            DB::table('users')
                ->where('id', $recipientId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            $updated = DB::table('users')
                ->where('id', $recipientId)
                ->where('tenant_id', $tenantId)
                ->increment('balance', $amount);

            if ($updated !== 1) {
                throw new \RuntimeException('Mint recipient not found in this tenant.');
            }

            return (int) DB::table('transactions')->insertGetId([
                'tenant_id' => $tenantId,
                'sender_id' => null,
                'receiver_id' => $recipientId,
                'amount' => $amount,
                'description' => $description,
                'transaction_type' => $transactionType,
                'status' => 'completed',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });
    }

    /**
     * Return previously minted credits from a member to the community.
     *
     * The exact mirror of mintToMember(): sender is the member, receiver is
     * NULL (the community). Used by admin-initiated reversals of attendance
     * rewards. The balance is allowed to go negative — a member may have spent
     * the reward before an admin reverses it, and the reversal must still be
     * recordable. vol_organizations.balance already carries the same
     * may-go-negative semantics for organisation wallets.
     */
    public function reclaimFromMember(
        int $tenantId,
        int $memberId,
        float $amount,
        string $transactionType,
        string $description,
    ): int {
        if ($amount <= 0) {
            throw new \InvalidArgumentException('Reclaim amount must be positive.');
        }

        // Atomic for the same reason as mintToMember(): the balance change and
        // its ledger row must commit together or not at all.
        return (int) DB::transaction(function () use ($tenantId, $memberId, $amount, $transactionType, $description): int {
            // Same lock ordering as mintToMember()/transfer(), so a reclaim
            // cannot interleave with either into a lost update.
            DB::table('users')
                ->where('id', $memberId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            $updated = DB::table('users')
                ->where('id', $memberId)
                ->where('tenant_id', $tenantId)
                ->decrement('balance', $amount);

            if ($updated !== 1) {
                throw new \RuntimeException('Reclaim member not found in this tenant.');
            }

            return (int) DB::table('transactions')->insertGetId([
                'tenant_id' => $tenantId,
                'sender_id' => $memberId,
                'receiver_id' => null,
                'amount' => $amount,
                'description' => $description,
                'transaction_type' => $transactionType,
                'status' => 'completed',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });
    }

    public function maxTransferAmount(?int $tenantId = null): float
    {
        $tenantId ??= TenantContext::getId();

        $configured = app(TenantSettingsService::class)->get((int) $tenantId, 'wallet.max_transfer');
        if ($configured === null || ! is_numeric($configured) || (float) $configured <= 0) {
            return (float) self::PLATFORM_MAX_TRANSFER;
        }

        return min((float) $configured, (float) self::PLATFORM_MAX_TRANSFER);
    }

    /**
     * Get wallet balance and summary for a user.
     *
     * @return array{balance: float, total_earned: float, total_spent: float, transaction_count: int, currency: string}
     */
    public function getBalance(int $userId): array
    {
        /** @var User|null $user */
        $user = $this->user->newQuery()->find($userId);

        // Single query to compute all balance aggregates (replaces 5 separate queries).
        // A row only counts for a side whose own balance it moved: not for the
        // administrator who granted credits or the manager of an organisation that
        // paid them, nor for a member whose id equals an outside partner's number.
        $received = 'receiver_id = ? AND NOT ' . WalletHistory::RECEIVER_ELSEWHERE;
        $sent = 'sender_id = ? AND ' . WalletHistory::NOT_SENDERS_SPENDING . ' = 0';
        $stats = $this->transaction->newQuery()
            ->where(fn (Builder $q) => $q->where('sender_id', $userId)->orWhere('receiver_id', $userId))
            ->selectRaw(
                "SUM(CASE WHEN {$received} AND status = 'completed' THEN amount ELSE 0 END) as total_earned,
                 SUM(CASE WHEN {$sent} AND status = 'completed' THEN amount ELSE 0 END) as total_spent,
                 SUM(CASE WHEN {$received} AND status = 'pending' THEN amount ELSE 0 END) as pending_incoming,
                 SUM(CASE WHEN {$sent} AND status = 'pending' THEN amount ELSE 0 END) as pending_outgoing,
                 COUNT(CASE WHEN status = 'completed' AND (({$received}) OR ({$sent})) THEN 1 END) as tx_count",
                array_fill(0, 6, $userId)
            )
            ->first();

        $totalEarned = (float) ($stats->total_earned ?? 0);
        $totalSpent = (float) ($stats->total_spent ?? 0);
        $pendingIncoming = (float) ($stats->pending_incoming ?? 0);
        $pendingOutgoing = (float) ($stats->pending_outgoing ?? 0);
        $txCount = (int) ($stats->tx_count ?? 0);

        // Include federation inbound transactions in earnings/count totals
        try {
            $fedStats = DB::table('federation_transactions')
                ->where('receiver_user_id', $userId)
                ->where('receiver_tenant_id', TenantContext::getId())
                ->where('status', 'completed')
                ->selectRaw('COALESCE(SUM(amount), 0) as fed_earned, COUNT(*) as fed_count')
                ->first();
            if ($fedStats) {
                $totalEarned += (float) $fedStats->fed_earned;
                $txCount += (int) $fedStats->fed_count;
            }
        } catch (\Throwable $e) {
            // federation_transactions table may not exist in older tenants — ignore
        }

        // Internal (same-platform) federated inbound credits: the canonical ledger
        // row lives in the SENDER's tenant (transactions.tenant_id = sender tenant),
        // so the tenant-scoped stats query above can never count them for the receiver.
        $internalFed = (new WalletHistory())->totalsFromOtherCommunities($userId);
        $totalEarned += $internalFed['earned'];
        $txCount += $internalFed['count'];

        return [
            'balance'           => (float) ($user->balance ?? 0),
            'total_earned'      => $totalEarned,
            'total_spent'       => $totalSpent,
            'transaction_count' => $txCount,
            'currency'          => 'hours',
            'pending_incoming'  => $pendingIncoming,
            'pending_outgoing'  => $pendingOutgoing,
            // Aliases for frontend compatibility
            'pending_in'        => $pendingIncoming,
            'pending_out'       => $pendingOutgoing,
        ];
    }

    /**
     * Get transaction history with cursor-based pagination.
     *
     * One list, newest first, of this community's rows and of credits from other
     * communities and outside partners; see {@see WalletHistory}.
     *
     * 🔴 `type=pending` returns pending rows; everything else is settled rows only.
     * Clients compute earned/spent totals from this list as a fallback, and a
     * pending amount must never be counted as settled.
     *
     * @param array{type?: string, cursor?: string|null, limit?: int} $filters
     * @return array{items: array, cursor: string|null, has_more: bool}
     */
    public function getTransactions(int $userId, array $filters = []): array
    {
        return (new WalletHistory())->page(
            $userId,
            (string) ($filters['type'] ?? 'all'),
            isset($filters['cursor']) ? (string) $filters['cursor'] : null,
            max(1, min((int) ($filters['limit'] ?? 20), 100)),
        );
    }

    /**
     * Fetch a single inbound federation transaction formatted for display.
     * Used by WalletController::showTransaction() when id is negative.
     */
    public function getFederationTransaction(int $federationTransactionId, int $userId): ?array
    {
        return (new WalletHistory())->findExternal($federationTransactionId, $userId);
    }

    /**
     * F-655: a transfer amount is an int, a finite float, or a plain decimal
     * string ("2", "1.50", "-1", "0.001"). Anything else — "1abc", "1,5",
     * "1e-1", "+1", "0x1A", arrays, booleans — is not an amount. Missing or
     * empty counts as zero, so the existing "greater than 0" error answers it.
     */
    private static function isPlainAmount(mixed $value): bool
    {
        if (is_int($value)) {
            return true;
        }
        if (is_float($value)) {
            return is_finite($value);
        }
        if (is_string($value)) {
            $trimmed = trim($value);
            return $trimmed === '' || preg_match('/^-?\d+(\.\d+)?$/', $trimmed) === 1;
        }

        return $value === null;
    }

    /**
     * Transfer time credits from one user to another.
     *
     * Accepts a flexible input array with recipient specified as
     * user_id, username, email, or generic "recipient" field.
     *
     * @param int   $senderId Sender user ID
     * @param array $data     Transfer data: recipient, amount, description
     * @return array Created transaction data
     *
     * @throws \InvalidArgumentException On validation failure
     * @throws \RuntimeException On insufficient balance or self-transfer
     */
    /**
     * Move credits from $senderId to a recipient.
     *
     * @param int|null $actingUserId When a linked-account carer/guardian is
     *        spending the sender's balance on their behalf, the carer's id. NULL
     *        (the default, and every ordinary transfer) means the sender acted
     *        themselves. Recorded on the ledger row as `acting_user_id` — the
     *        owner of the credits stays the sender either way, but a proxy debit
     *        must never be indistinguishable from the member's own.
     */
    public function transfer(int $senderId, array $data, ?int $actingUserId = null, string $requiredProxyTier = SupportTiers::REPRESENT): array
    {
        $recipient = $data['recipient'] ?? $data['user_id'] ?? $data['username'] ?? $data['email'] ?? null;
        $rawAmount = $data['amount'] ?? 0;
        $description = trim($data['description'] ?? '');

        if (empty($recipient)) {
            throw new \InvalidArgumentException(__('api.wallet_transfer_recipient_required'));
        }

        // F-655: refuse a garbled amount instead of letting (float) guess at it.
        // "1abc" became 1.00, "1,5" became 1.00 (not 1.50) and "1e-1" became
        // 0.10. Accept a JSON number or a plain decimal string; the sign and
        // decimal-place rules below still give their own, existing errors.
        if (! self::isPlainAmount($rawAmount)) {
            throw new \InvalidArgumentException(__('api.amount_invalid'));
        }
        $amount = (float) $rawAmount;

        if ($amount <= 0) {
            throw new \InvalidArgumentException(__('api.wallet_transfer_amount_positive'));
        }

        // Enforce reasonable decimal precision (max 2 decimal places)
        if (round($amount, 2) != $amount) {
            throw new \InvalidArgumentException(__('api.wallet_transfer_amount_precision'));
        }

        $tenantId = TenantContext::getId();

        // Resolve recipient: ID, email, or username
        $receiver = null;
        if (is_numeric($recipient)) {
            $receiver = $this->user->newQuery()
                ->where('tenant_id', $tenantId)
                ->find((int) $recipient);
        } elseif (filter_var($recipient, FILTER_VALIDATE_EMAIL)) {
            $receiver = $this->user->newQuery()
                ->where('tenant_id', $tenantId)
                ->where('email', $recipient)
                ->first();
        } else {
            $receiver = $this->user->newQuery()
                ->where('tenant_id', $tenantId)
                ->where('username', $recipient)
                ->first();
        }

        if (! $receiver) {
            throw new \RuntimeException(__('api.wallet_transfer_recipient_not_found'));
        }

        if ($senderId === $receiver->id) {
            throw new \RuntimeException(__('api.wallet_transfer_self_forbidden'));
        }

        // ── Idempotency / anti-double-submit guard ──
        // Re-implements the federation H6 pattern (see
        // FederationV2Controller::sendTransaction). The lockForUpdate below
        // prevents over-spend below zero, NOT duplicate INTENT: a double-click or
        // network retry of a sufficient-balance amount would otherwise create two
        // real, legitimate-looking debits. Claim a short-lived fingerprint; on a
        // duplicate, replay the ORIGINAL transaction instead of debiting again.
        // Prefer an explicit client Idempotency-Key (durable receipt); otherwise fall
        // back to a 120s content fingerprint so an accidental double-click is
        // caught even without a client key. Cache failures do not bypass the
        // explicit-key database receipt committed with the balance changes.
        $explicitKey = trim((string) ($data['idempotency_key'] ?? ''));
        $hasExplicitKey = $explicitKey !== '';
        // Bind the fingerprint to the request content in BOTH branches. An
        // explicit key that omitted recipient/amount would collapse two
        // genuinely-different transfers that (wrongly) reuse one key: the second
        // would replay the first's transaction and return success while moving no
        // credits to the real recipient. Folding content in means an identical
        // retry still dedups (double-submit protection intact) while a different
        // recipient/amount is treated as the distinct transfer it is.
        // `acting_user_id` is folded in so a carer's proxy transfer can never
        // replay (and be credited against) the member's own identical transfer, or
        // vice versa — they are genuinely different actions.
        $fingerprint = $hasExplicitKey
            ? sha1('key:' . $explicitKey . '|' . $receiver->id . '|' . $amount . '|' . $description . '|' . ($actingUserId ?? 0))
            : sha1('content:' . $receiver->id . '|' . $amount . '|' . $description . '|' . ($actingUserId ?? 0));

        // Explicit mobile retry identities outlive cache eviction and process
        // restarts. Read the durable receipt before a potentially stale cache claim.
        // 🔴 Also before every rule about sending: these credits have already gone, so
        // a limit lowered or a member suspended or blocked since is not a refusal.
        $receiptQuery = fn () => DB::table('wallet_transfer_receipts')
            ->where('tenant_id', $tenantId)->where('sender_id', $senderId)
            ->where('fingerprint', $fingerprint);
        if ($hasExplicitKey && ($receipt = $receiptQuery()->first())) {
            $original = $this->transaction->newQuery()->with(['sender', 'receiver'])
                ->where('tenant_id', $tenantId)->findOrFail($receipt->transaction_id);
            return $this->shown($original, $senderId);
        }

        // Cap the transfer amount. The effective cap is the tenant's configured
        // wallet.max_transfer (clamped to the platform ceiling), resolved via the
        // single source of truth so the enforced limit matches what
        // WalletController::config() advertises to the UI.
        $maxTransferAmount = $this->maxTransferAmount();
        if ($amount > $maxTransferAmount) {
            throw new \InvalidArgumentException(__('api.wallet_transfer_amount_max', ['max' => rtrim(rtrim(number_format($maxTransferAmount, 2, '.', ''), '0'), '.')]));
        }

        // Reject transfers to banned, suspended, or inactive accounts
        if (!self::canReceiveCredits($receiver->status)) {
            throw new \RuntimeException(__('api.wallet_transfer_recipient_inactive'));
        }

        // F-332: a transfer carries the sender's free-text description into the
        // recipient's bell, push and email (NotifyTransactionCompleted), so a
        // block in either direction refuses it before any credit moves — the
        // same rule F-279 applied to ratings and F-070 to reviews. Checked
        // before the safeguarding policy so a blocked member cannot probe it.
        BlockUserService::assertNoBlockBetween($senderId, (int) $receiver->id);

        app(SafeguardingInteractionPolicy::class)->assertLocalContactAllowed(
            $senderId,
            (int) $receiver->id,
            $tenantId,
            'wallet_transfer',
        );

        $idemCacheKey = "wallettx:idem:{$tenantId}:{$senderId}:{$fingerprint}";
        $idemTtl = $hasExplicitKey ? 86400 : 120;

        $claimed = true;
        try {
            $claimed = Cache::add($idemCacheKey, ['status' => 'pending'], $idemTtl);
        } catch (\Throwable $cacheEx) {
            $claimed = true;       // cache unavailable → do not block the transfer
            $idemCacheKey = null;  // and don't try to forget/store later
        }
        if (! $claimed) {
            // Duplicate within the window. If the original already committed,
            // replay it (no second debit); otherwise it's a concurrent in-flight
            // twin we must reject rather than risk a double-debit.
            $prior = null;
            try {
                $prior = Cache::get($idemCacheKey);
            } catch (\Throwable $e) {
                $prior = null;
            }
            if (is_array($prior) && isset($prior['transaction_id'])) {
                $original = $this->transaction->newQuery()
                    ->with(['sender', 'receiver'])
                    ->find((int) $prior['transaction_id']);
                if ($original) {
                    if ($hasExplicitKey) {
                        // Upgrade an existing pre-migration cache receipt when it
                        // is replayed while still available. No balance mutation.
                        DB::table('wallet_transfer_receipts')->insertOrIgnore([
                            'tenant_id' => $tenantId,
                            'sender_id' => $senderId,
                            'fingerprint' => $fingerprint,
                            'transaction_id' => $original->id,
                            'created_at' => now(),
                        ]);
                    }
                    return $this->shown($original, $senderId);
                }
            }
            throw new \RuntimeException(__('api.wallet_transfer_duplicate'));
        }

        $replayed = false;
        try {
            // The answer is built before the credits move for good: if it cannot be
            // built nothing has moved, and nothing after the commit can turn a
            // finished transfer into an error.
            [$txn, $shown] = DB::transaction(function () use ($senderId, $receiver, $amount, $description, $tenantId, $actingUserId, $requiredProxyTier, $hasExplicitKey, $receiptQuery, $fingerprint, &$replayed) {
                // Lock both user rows in consistent ID order to prevent deadlocks
                // when two users transfer to each other simultaneously
                $minId = min($senderId, $receiver->id);
                $maxId = max($senderId, $receiver->id);
                $this->user->newQuery()->where('tenant_id', $tenantId)->lockForUpdate()->findOrFail($minId);
                $this->user->newQuery()->where('tenant_id', $tenantId)->lockForUpdate()->findOrFail($maxId);

                // ── F-411: re-read the RECIPIENT'S STATUS inside the transaction ──
                // canReceiveCredits() above runs on an UNLOCKED read, before
                // this transaction opens, and the credit below carries no
                // status condition — so a suspension, ban or rejection that
                // committed while the transfer was in flight did not stop it,
                // and the hours landed in an account nobody can sign in to or
                // spend from. CommunityFundService::adminWithdraw() (:184-200)
                // is the in-house shape copied here: validate the recipient
                // under the same lock the money move holds. The row is locked
                // above, so this status cannot change before the credit.
                $lockedReceiver = $this->user->newQuery()
                    ->where('tenant_id', $tenantId)
                    ->findOrFail((int) $receiver->id);

                if (! self::canReceiveCredits($lockedReceiver->status)) {
                    throw new \RuntimeException(__('api.wallet_transfer_recipient_inactive'));
                }

                // ── F-412: re-test the BLOCK and the SAFEGUARDING POLICY here ──
                // Both are checked before this transaction opens and were never
                // re-tested inside it, so a block committed while the transfer
                // was in flight did not stop F-332's harm: the sender's free
                // text reaching the blocker as a bell, a push and an email. The
                // checks above stay where they are — they fail fast and keep a
                // blocked member out of the lock order entirely (F-336) — and
                // these repeat them under the `users` locks, so the window
                // between the decision and the money move is closed.
                BlockUserService::assertNoBlockBetween($senderId, (int) $receiver->id);

                app(SafeguardingInteractionPolicy::class)->assertLocalContactAllowed(
                    $senderId,
                    (int) $receiver->id,
                    $tenantId,
                    'wallet_transfer',
                );

                // ── F-342: re-check the PROXY AUTHORITY inside the transaction ──
                // A non-null acting user means a linked-account carer/supporter
                // is spending someone else's balance. Every caller that does so
                // (SubAccountService::transferForChild, and the co-decide confirm
                // in SupportPendingActionService::execute) checks the
                // relationship BEFORE this transaction opens, on an unlocked
                // read. SubAccountService::revoke() locks neither `users` row,
                // so the two never serialised: a member who revoked their carer
                // while a proxy transfer was in flight still had their credits
                // spent, recorded as a legitimate proxy debit.
                //
                // The relationship row is LOCKED, not merely re-read, so a
                // revoke cannot commit between this check and the balance move.
                // Lock order on this path is:
                //   users (both, ascending id) -> account_relationships,
                // matching F-343 (users -> vol_organizations) and F-344
                // (users -> federation_partnerships). Nothing else in app/ locks
                // account_relationships while holding a `users` row, so no cycle
                // exists.
                //
                // F-392: the credits TIER is re-tested too, not only `status`.
                // Revoking is not the member's only way to stop a carer
                // spending — they can keep the relationship and withdraw or
                // lower the credits permission — and that change did not stop a
                // transfer already in flight. The two callers need different
                // tiers (an immediate carer transfer: `represent`; the co-decide
                // confirmation: `co_decide`), so each passes its own as
                // $requiredProxyTier and that exact tier is re-checked here.
                if ($actingUserId !== null && $actingUserId !== $senderId) {
                    $relationship = DB::table('account_relationships')
                        ->where('tenant_id', $tenantId)
                        ->where('parent_user_id', $actingUserId)
                        ->where('child_user_id', $senderId)
                        ->lockForUpdate()
                        ->first();

                    if (! $relationship || (string) $relationship->status !== 'active') {
                        throw new \RuntimeException(__('api_controllers_2.sub_account.no_permission'));
                    }

                    $permissions = json_decode((string) ($relationship->permissions ?? ''), true);
                    if (! SupportTiers::atLeast(SupportTiers::resolve($permissions), 'credits', $requiredProxyTier)) {
                        throw new \RuntimeException(__('api_controllers_2.sub_account.no_permission'));
                    }
                }

                // All transfers by this sender serialize on its user row. A
                // locking read sees the latest committed receipt even when two
                // requests both missed it before either obtained those locks.
                if ($hasExplicitKey && ($receipt = $receiptQuery()->lockForUpdate()->first())) {
                    $replayed = true;
                    $original = $this->transaction->newQuery()->with(['sender', 'receiver'])
                        ->where('tenant_id', $tenantId)->findOrFail($receipt->transaction_id);

                    return [$original, $this->shown($original, $senderId)];
                }

                /** @var User $sender */
                $sender = $this->user->newQuery()->where('tenant_id', $tenantId)->findOrFail($senderId);

                if ((float) $sender->balance < $amount) {
                    throw new \RuntimeException(__('api.wallet_transfer_insufficient_balance'));
                }

                $txn = $this->transaction->newInstance([
                    'sender_id'   => $senderId,
                    'receiver_id' => $receiver->id,
                    // NULL for an ordinary transfer the sender made themselves.
                    // Populated only when a linked-account carer/guardian sent it
                    // on the sender's behalf, so a proxy debit of someone else's
                    // balance is always attributable to the person who did it.
                    'acting_user_id' => $actingUserId,
                    'amount'      => $amount,
                    'description' => $description,
                    'status'      => 'completed',
                ]);
                $txn->save();

                $sender->decrement('balance', $amount);
                $receiver->increment('balance', $amount);

                if ($hasExplicitKey) {
                    DB::table('wallet_transfer_receipts')->insert([
                        'tenant_id' => $tenantId,
                        'sender_id' => $senderId,
                        'fingerprint' => $fingerprint,
                        'transaction_id' => $txn->id,
                        'created_at' => now(),
                    ]);
                }

                $written = $txn->fresh(['sender', 'receiver']);

                return [$written, $this->shown($written, $senderId)];
            });
        } catch (\Throwable $e) {
            // Release the idempotency claim so a legitimate retry of a FAILED
            // transfer (e.g. a transient error) is not blocked by a stale claim.
            if ($idemCacheKey !== null) {
                try {
                    Cache::forget($idemCacheKey);
                } catch (\Throwable $ignore) {
                    // best-effort
                }
            }
            throw $e;
        }

        if ($replayed) {
            return $shown;
        }

        // Record the committed result against the idempotency key so a replay
        // returns the SAME transaction instead of debiting a second time.
        if ($idemCacheKey !== null) {
            try {
                Cache::put($idemCacheKey, [
                    'transaction_id' => $txn->id,
                    'status'         => 'completed',
                    'amount'         => $amount,
                ], $idemTtl);
            } catch (\Throwable $e) {
                // best-effort — a failed cache write only weakens replay-dedup
            }
        }

        // Fire low-balance / empty-balance alert after transaction completes
        try {
            $tenantId = TenantContext::getId();
            $newBalance = (float) DB::table('users')
                ->where('id', $senderId)
                ->where('tenant_id', $tenantId)
                ->value('balance');
            WalletAlertService::checkAndSendLowBalanceAlert($tenantId, $senderId, $newBalance);
        } catch (\Throwable $e) {
            Log::warning('WalletService: balance alert failed: ' . $e->getMessage());
        }

        // Dispatch TransactionCompleted so federation push, XP awards, and
        // real-time wallet updates all fire regardless of which caller invoked
        // this method (WalletController, admin bulk ops, etc.).
        try {
            $senderModel   = $this->user->newQuery()->find($senderId);
            $receiverModel = $this->user->newQuery()->find($txn->receiver_id);
            if ($senderModel && $receiverModel) {
                event(new TransactionCompleted($txn, $senderModel, $receiverModel, TenantContext::getId()));
            }
        } catch (\Throwable $e) {
            Log::warning('WalletService: TransactionCompleted dispatch failed: ' . $e->getMessage());
        }

        return $shown;
    }

    /** @return array<string, mixed> A transfer loaded with its sender and receiver, in the shape the wallet API returns. */
    private function shown(Transaction $txn, int $viewerId): array
    {
        $members = array_filter([$txn->getRelation('sender'), $txn->getRelation('receiver')]);

        return (new WalletHistory())->presentTransfer(
            (object) $txn->getAttributes(),
            array_values(array_map(static fn (User $u): object => (object) $u->getAttributes(), $members)),
            $viewerId,
        );
    }

    /**
     * Get a single transaction by ID for a specific user.
     *
     * @return array|null Transaction data or null if not found / not authorized
     */
    public function getTransaction(int $transactionId, int $userId): ?array
    {
        return (new WalletHistory())->find($transactionId, $userId);
    }

    /**
     * Search users for wallet transfer autocomplete.
     *
     * Surnames are private platform-wide (see UserService::getPublicProfile and
     * UsersController::search, which both strip last_name for non-admin viewers).
     * This endpoint used to be the one place a member could harvest every
     * surname in their community, one two-letter query at a time. The username
     * is returned instead so two members sharing a first name stay tellable
     * apart at transfer time — this is money, and picking the wrong "Mary" is
     * not a recoverable mistake.
     *
     * @param bool $revealSurnames True only for admin-tier viewers (AdminTier).
     * @return array Array of user summaries
     */
    public function searchUsers(int $excludeUserId, string $query, int $limit = 10, bool $revealSurnames = false): array
    {
        if (strlen($query) < 1) {
            return [];
        }

        $like = '%' . $query . '%';

        $people = $this->user->newQuery()
            ->where('id', '!=', $excludeUserId)
            // The transfer itself refuses these accounts, so do not offer them. A
            // delegate account only acts for a manager and is never a member.
            ->whereNotIn('status', [...self::NON_RECEIVING_STATUSES, 'delegate'])
            // Deleted accounts can't log in — credits sent to one are
            // irrecoverable, so never offer them as transfer recipients
            ->whereNull('deleted_at')
            ->where(function (Builder $q) use ($like) {
                $q->where('first_name', 'LIKE', $like)
                  ->when(\App\Support\Names\NameAudience::mayFindBySurname(), fn ($surname) => $surname->orWhere('last_name', 'LIKE', $like))
                  ->orWhere('username', 'LIKE', $like)
                  ->orWhere('organization_name', 'LIKE', $like)
                  ->when(\App\Support\Names\NameAudience::mayFindBySurname(), fn ($surname) => $surname->orWhereRaw("CONCAT(first_name, ' ', last_name) LIKE ?", [$like]));
            })
            ->select('id', 'first_name', 'last_name', 'username', 'avatar_url', 'organization_name', 'profile_type');

        // A transfer is also refused when either person has blocked the other.
        BlockUserService::applyBilateralExclusion($people, (int) TenantContext::getId(), $excludeUserId);

        return $people
            ->limit($limit)
            ->get()
            ->map(function (User $u) use ($revealSurnames) {
                $isOrganisation = $u->profile_type === 'organisation' && $u->organization_name;

                // An organisation's registered name is its public identity, not a
                // person's surname, so it is never truncated.
                if ($isOrganisation) {
                    $name = $u->organization_name;
                } elseif ($revealSurnames) {
                    $name = UserDisplayName::resolve($u);
                } else {
                    $name = (string) $u->first_name;
                }

                $summary = [
                    'id'         => $u->id,
                    'username'   => $u->username,
                    'name'       => $name,
                    'first_name' => $u->first_name,
                    'avatar'     => $u->avatar_url,
                ];

                // An organisation row's last_name is its contact person's surname,
                // so it stays hidden too — the organisation name already
                // disambiguates the account.
                if ($revealSurnames) {
                    $summary['last_name'] = $u->last_name;
                }

                return $summary;
            })
            ->all();
    }
}
