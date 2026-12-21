<?php
// Copyright Â© 2024â€“2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Listeners;

use App\Core\TenantContext;
use App\Events\TransactionCompleted;
use App\Services\GamificationService;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;

/**
 * Handles post-transaction side effects: XP awards and badge checks
 * for both sender and receiver after a time-credit transaction completes.
 *
 * Note: Wallet balance is already updated by the controller at transaction
 * creation time. This listener only handles gamification side effects.
 */
class UpdateWalletBalance implements ShouldQueue
{
    /** Never retry — XP awards have no natural dedup key in user_xp_log. */
    public int $tries = 1;
    public int $timeout = 60;

    public function __construct()
    {
        //
    }

    /**
     * Handle the event.
     */
    public function handle(TransactionCompleted $event): void
    {
        // One-time claim per transaction — a queue re-delivery (timeout kill
        // mid-badge-checks) must not double-award send/receive XP.
        $claimKey = 'wallet_xp:done:' . $event->tenantId . ':' . ($event->transaction->id ?? 0);
        if (!Cache::add($claimKey, 1, now()->addHour())) {
            Log::info('UpdateWalletBalance: duplicate delivery suppressed', [
                'transaction_id' => $event->transaction->id ?? null,
            ]);
            return;
        }

        $previousTenantId = TenantContext::currentId();

        try {
            // Ensure tenant context is set (required when running via async queue)
            TenantContext::setById($event->tenantId);
            /** @var GamificationService $gamification */
            $gamification = app(GamificationService::class);

            $senderId = $event->sender->id;
            $receiverId = $event->receiver->id;

            // F-652: transfer XP is paid at most once per member, per
            // counterparty, per calendar day. Keyed only to the transaction id,
            // two members sending 0.01 back and forth earned unlimited points
            // while both balances ended where they started. The reference is
            // derived from the transaction's own date (not "now"), so a retried
            // delivery of the same transaction maps to the same key, and the
            // permanent DB guard (uniq index on user_xp_log(tenant_id, user_id,
            // action, source_reference)) backs up the 1h Cache claim above.
            $day = self::transactionDay($event);
            $sendRef = 'counterparty:' . $receiverId . ':' . $day;
            $receiveRef = 'counterparty:' . $senderId . ':' . $day;

            // Award XP to sender for sending credits
            $gamification->awardXP(
                $senderId,
                GamificationService::XP_VALUES['send_credits'],
                'send_credits',
                'Sent time credits in transaction #' . $event->transaction->id,
                $sendRef
            );

            // Award XP to receiver for receiving credits
            $gamification->awardXP(
                $receiverId,
                GamificationService::XP_VALUES['receive_credits'],
                'receive_credits',
                'Received time credits in transaction #' . $event->transaction->id,
                $receiveRef
            );

            // Run badge checks for both users
            $gamification->runAllBadgeChecks($senderId);
            $gamification->runAllBadgeChecks($receiverId);
        } catch (\Throwable $e) {
            Log::error('UpdateWalletBalance listener failed', [
                'transaction_id' => $event->transaction->id ?? null,
                'error' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);
        } finally {
            TenantContext::restoreAfterScopedListener($previousTenantId);
        }
    }

    /**
     * The calendar day (Y-m-d) the transaction happened on, falling back to
     * today when the transaction carries no timestamp.
     */
    private static function transactionDay(TransactionCompleted $event): string
    {
        $createdAt = $event->transaction->created_at ?? null;

        try {
            return $createdAt !== null
                ? \Illuminate\Support\Carbon::parse($createdAt)->format('Y-m-d')
                : now()->format('Y-m-d');
        } catch (\Throwable $e) {
            return now()->format('Y-m-d');
        }
    }
}
