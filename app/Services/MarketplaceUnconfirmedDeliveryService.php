<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

use App\Core\TenantContext;
use App\Models\MarketplaceOrder;
use App\Support\SwitchedOnCommunities;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Moves on orders whose held card payment waits for a buyer who says nothing (O-353).
 *
 * From the day the seller marks an order as sent: a reminder after 7 days, a
 * final one 7 days later, and 7 days after that the order is treated as
 * delivered. That starts the usual 14 days to report a problem, after which
 * MarketplaceEscrowService::processAutoReleases() pays the seller. This class
 * never moves money itself.
 *
 * Every step counts from the message before it having arrived, so an order that
 * was stuck before this existed starts with a reminder, and an order whose
 * buyer cannot be reached stays held for an administrator to decide. An order
 * the seller never marked as sent is never treated as delivered.
 */
final class MarketplaceUnconfirmedDeliveryService
{
    public const DAYS_BETWEEN_STEPS = 7;

    /** Run hourly. @return int Orders looked at without an error */
    public static function processDue(): int
    {
        $handled = 0;
        $orders = DB::table('marketplace_orders')
            ->whereIn('marketplace_orders.status', ['paid', 'shipped'])
            ->whereExists(static function ($query): void {
                $query->select(DB::raw(1))
                    ->from('marketplace_escrow')
                    ->whereColumn('marketplace_escrow.order_id', 'marketplace_orders.id')
                    ->whereColumn('marketplace_escrow.tenant_id', 'marketplace_orders.tenant_id')
                    ->where('marketplace_escrow.status', 'held');
            })
            ->tap(static fn ($query) => SwitchedOnCommunities::only($query, 'marketplace_orders.tenant_id'))
            ->select(['marketplace_orders.id', 'marketplace_orders.tenant_id'])
            ->lazyById(100, 'marketplace_orders.id', 'id');

        foreach ($orders as $row) {
            try {
                TenantContext::runForTenant((int) $row->tenant_id, static function () use ($row): void {
                    // With the marketplace off, the buyer has nowhere to report a problem.
                    if (! TenantContext::hasFeature('marketplace')) {
                        return;
                    }
                    $order = MarketplaceOrder::query()->find($row->id);
                    if ($order) {
                        self::moveOn($order);
                    }
                });
                $handled++;
            } catch (\Throwable $exception) {
                Log::error('MarketplaceUnconfirmedDelivery: order could not be moved on', [
                    'order_id' => $row->id,
                    'tenant_id' => $row->tenant_id,
                    'error' => $exception->getMessage(),
                ]);
            }
        }

        return $handled;
    }

    private static function moveOn(MarketplaceOrder $order): void
    {
        if (self::wasCollected($order)) {
            MarketplaceOrderService::markDeliveredWithoutConfirmation($order, 'collected');
            return;
        }
        if (self::buyerConfirmedNeighbourDelivery($order)) {
            MarketplaceOrderService::confirmDelivery($order);
            return;
        }

        $stepAgo = now()->subDays(self::DAYS_BETWEEN_STEPS);

        if ($order->status === 'paid') {
            $paidAt = DB::table('marketplace_escrow')
                ->where('tenant_id', $order->tenant_id)
                ->where('order_id', $order->id)
                ->value('held_at');
            if ($paidAt !== null && Carbon::parse($paidAt)->lte($stepAgo) && ! self::collectionIsBookedAhead($order)) {
                MarketplaceOrderService::notifyAboutOrder($order, 'not_sent_seller', (int) $order->seller_id);
            }
            return;
        }

        $final = self::arrivedAt($order, 'delivery_final_reminder');
        if ($final !== null) {
            if ($final->lte($stepAgo)) {
                MarketplaceOrderService::markDeliveredWithoutConfirmation($order, 'assumed');
            }
            return;
        }

        $first = self::arrivedAt($order, 'delivery_reminder');
        if ($first !== null) {
            if ($first->lte($stepAgo)) {
                MarketplaceOrderService::notifyAboutOrder(
                    $order,
                    'delivery_final_reminder',
                    (int) $order->buyer_id,
                    now()->addDays(self::DAYS_BETWEEN_STEPS),
                );
            }
            return;
        }

        if (($order->seller_confirmed_at ?? $order->updated_at)?->lte($stepAgo)) {
            MarketplaceOrderService::notifyAboutOrder($order, 'delivery_reminder', (int) $order->buyer_id);
        }
    }

    /**
     * When a message reached the buyer. Null while any copy of it is failed or
     * still going out, or if nothing could be delivered at all.
     */
    private static function arrivedAt(MarketplaceOrder $order, string $event): ?Carbon
    {
        $copies = DB::table('marketplace_order_notification_deliveries')
            ->where('tenant_id', $order->tenant_id)
            ->where('order_id', $order->id)
            ->where('user_id', $order->buyer_id)
            ->where('event', $event)
            ->get(['status', 'delivered_at']);
        if ($copies->contains(static fn (object $copy): bool => ! in_array($copy->status, ['delivered', 'skipped'], true))) {
            return null;
        }
        $latest = $copies->where('status', 'delivered')->max('delivered_at');

        return $latest !== null ? Carbon::parse($latest) : null;
    }

    /** The seller scanned the buyer's collection code. */
    private static function wasCollected(MarketplaceOrder $order): bool
    {
        return DB::table('marketplace_pickup_reservations')
            ->where('tenant_id', $order->tenant_id)
            ->where('order_id', $order->id)
            ->where('status', 'picked_up')
            ->exists();
    }

    private static function collectionIsBookedAhead(MarketplaceOrder $order): bool
    {
        return DB::table('marketplace_pickup_reservations as reservation')
            ->join('marketplace_pickup_slots as slot', static function ($join): void {
                $join->on('slot.id', '=', 'reservation.slot_id')->on('slot.tenant_id', '=', 'reservation.tenant_id');
            })
            ->where('reservation.tenant_id', $order->tenant_id)
            ->where('reservation.order_id', $order->id)
            ->where('reservation.status', 'reserved')
            ->where('slot.slot_end', '>', now())
            ->exists();
    }

    private static function buyerConfirmedNeighbourDelivery(MarketplaceOrder $order): bool
    {
        return $order->shipping_method === 'community_delivery'
            && DB::table('marketplace_delivery_offers')
                ->where('tenant_id', $order->tenant_id)
                ->where('order_id', $order->id)
                ->where('status', 'completed')
                ->exists();
    }
}
