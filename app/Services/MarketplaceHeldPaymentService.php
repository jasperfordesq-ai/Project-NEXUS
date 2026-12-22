<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

use App\Core\TenantContext;
use App\Exceptions\StripeMoneyOperationUnresolvedException;
use App\Models\MarketplaceEscrow;
use App\Models\MarketplaceOrder;
use App\Support\UserDisplayName;
use InvalidArgumentException;

/**
 * Held card payments as an administrator sees them, and paying a seller by
 * hand when the time limit cannot settle an order (O-353). Giving money back
 * to the buyer stays with MarketplaceDisputeService.
 */
final class MarketplaceHeldPaymentService
{
    /** Stripe documents 90 days as the longest it holds funds in most countries. */
    private const TOO_LONG_DAYS = 60;

    private const PAYOUT_ANSWER_MINUTES = 10;

    private const PEOPLE = ':id,first_name,last_name,profile_type,organization_name,avatar_url';

    public function __construct(private readonly AuditLogService $audit)
    {
    }

    /** @return array{items:list<array<string,mixed>>,total:int} Longest held first */
    public function paginate(int $adminId, int $page, int $perPage): array
    {
        $query = $this->held();

        return [
            'total' => (clone $query)->count(),
            'items' => $query->orderBy('held_at')->orderBy('id')->forPage($page, $perPage)->get()
                ->map(fn (MarketplaceEscrow $escrow): array => $this->format($escrow, $adminId))
                ->values()
                ->all(),
        ];
    }

    /**
     * @throws \Illuminate\Database\Eloquent\ModelNotFoundException Not a held payment of this community
     * @throws InvalidArgumentException Not allowed for this order or this administrator
     * @throws \RuntimeException Stripe did not take the payout
     */
    public function release(int $escrowId, int $adminId, string $reason): void
    {
        $escrow = $this->held()->findOrFail($escrowId);
        /** @var MarketplaceOrder $order held() asks for payments that have one */
        $order = $escrow->order;
        // F-341: nobody decides a payment they are a party to.
        if ($this->isParty($order, $adminId)) {
            throw new InvalidArgumentException(__('api.marketplace_held_payment_own_order'));
        }
        if ($this->buyerStillHasTime($order)) {
            throw new InvalidArgumentException(__('api.marketplace_held_payment_window_running'));
        }

        $outcome = 'not_paid';
        try {
            MarketplaceEscrowService::releaseFunds($escrow, 'admin_override');
            $outcome = 'paid';
        } catch (\Throwable $exception) {
            if ($exception->getPrevious() instanceof StripeMoneyOperationUnresolvedException) {
                $outcome = 'unconfirmed'; // Stripe may have sent it; the next try looks first.
            }
            throw $exception;
        } finally {
            $this->audit->log('admin_marketplace_held_payment_release', null, $adminId, [
                'escrow_id' => $escrow->id,
                'order_id' => $escrow->order_id,
                'amount' => (float) $escrow->amount,
                'currency' => $escrow->currency,
                'reason' => $reason,
                'outcome' => $outcome,
            ]);
        }
    }

    /** @return \Illuminate\Database\Eloquent\Builder<MarketplaceEscrow> */
    private function held(): \Illuminate\Database\Eloquent\Builder
    {
        return MarketplaceEscrow::query()
            ->where('tenant_id', TenantContext::getId())
            ->whereIn('status', ['held', 'disputed'])
            ->whereHas('order')
            ->with(['payment', 'order.dispute', 'order.listing:id,title', 'order.buyer' . self::PEOPLE, 'order.seller' . self::PEOPLE]);
    }

    /** @return array<string,mixed> */
    private function format(MarketplaceEscrow $escrow, int $adminId): array
    {
        /** @var MarketplaceOrder $order held() asks for payments that have one */
        $order = $escrow->order;
        $why = $this->why($escrow);

        return [
            'id' => (int) $escrow->id,
            'order_id' => (int) $escrow->order_id,
            'order_number' => $order->order_number,
            'order_status' => $order->status,
            'listing_title' => $order->listing?->title,
            'amount' => (float) $escrow->amount,
            'currency' => $escrow->currency,
            'held_at' => $escrow->held_at?->toISOString(),
            'held_too_long' => $escrow->held_at !== null && $escrow->held_at->lt(now()->subDays(self::TOO_LONG_DAYS)),
            'pays_after' => $order->status === 'delivered' ? $order->auto_complete_at?->toISOString() : null,
            'why' => $why,
            'own_order' => $this->isParty($order, $adminId),
            'can_release' => (in_array($why, ['not_sent', 'awaiting_buyer', 'payout_failed'], true)
                || ($why === 'payout_processing' && $this->payoutLostItsAnswer($escrow)))
                && ! $this->isParty($order, $adminId)
                && ! $this->buyerStillHasTime($order),
            'buyer' => $order->buyer ? UserDisplayName::resolve($order->buyer) : null,
            'seller' => $order->seller ? UserDisplayName::resolve($order->seller) : null,
        ];
    }

    private function why(MarketplaceEscrow $escrow): string
    {
        $order = $escrow->order;

        return match (true) {
            (bool) $escrow->payment?->hasOpenCardDispute() => 'card_dispute',
            $order->status === 'disputed' || $escrow->status === 'disputed' => 'dispute',
            $escrow->payment?->payout_status === 'scheduled' => 'payout_processing',
            $escrow->payment?->payout_status === 'failed' => 'payout_failed',
            $order->status === 'paid' => 'not_sent',
            $order->status === 'shipped' => 'awaiting_buyer',
            default => 'delivery_window',
        };
    }

    /**
     * Stripe never answered. Trying again is safe (releaseFunds() looks the
     * transfer up first), and nothing else retries an order that was not delivered.
     */
    private function payoutLostItsAnswer(MarketplaceEscrow $escrow): bool
    {
        return (bool) $escrow->payment?->updated_at?->lt(now()->subMinutes(self::PAYOUT_ANSWER_MINUTES));
    }

    private function isParty(MarketplaceOrder $order, int $userId): bool
    {
        return (int) $order->buyer_id === $userId || (int) $order->seller_id === $userId;
    }

    private function buyerStillHasTime(MarketplaceOrder $order): bool
    {
        return $order->status === 'delivered' && (bool) $order->auto_complete_at?->isFuture();
    }
}
