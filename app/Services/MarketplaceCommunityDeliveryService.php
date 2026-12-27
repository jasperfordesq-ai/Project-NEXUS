<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Core\EmailTemplateBuilder;
use App\Events\TransactionCompleted;
use App\I18n\LocaleContext;
use App\Models\Notification;
use App\Models\Transaction;
use App\Models\User;
use App\Models\MarketplaceOrder;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Support\Names\RecipientName;
use App\Support\UserDisplayName;

/**
 * MarketplaceCommunityDeliveryService — Community-powered delivery for marketplace.
 *
 * NEXUS differentiator: community members can offer to deliver marketplace items
 * for time credits, leveraging the timebanking ecosystem. This creates a
 * peer-to-peer delivery network where deliverers earn time credits.
 *
 * Flow:
 * 1. Listing has delivery_method = 'community_delivery'
 * 2. Community members browse deliverable orders and offer to deliver
 * 3. The buyer accepts a delivery offer and its time-credit price
 * 4. The buyer confirms completion and pays the deliverer atomically
 *
 * Uses the `marketplace_delivery_offers` table (created by migration).
 */
class MarketplaceCommunityDeliveryService
{
    /**
     * List orders a community member can offer to deliver.
     *
     * Deliberately returns a narrow DTO: delivery addresses, private delivery
     * notes, prices, buyer/seller identities and order numbers are participant
     * data and are not exposed during discovery.
     *
     * @return array{items: array<int, array<string, mixed>>, cursor: ?string, has_more: bool}
     */
    public static function getDeliveryOpportunities(
        int $userId,
        int $limit = 20,
        ?string $cursor = null,
    ): array {
        $query = MarketplaceOrder::with([
            'listing:id,title,location,delivery_method',
            'listing.images' => fn ($images) => $images->where('is_primary', true)->limit(1),
        ])
            ->where('shipping_method', 'community_delivery')
            ->whereIn('status', ['paid', 'shipped'])
            ->where('buyer_id', '!=', $userId)
            ->where('seller_id', '!=', $userId)
            ->whereHas('listing', fn ($listing) => $listing->where('delivery_method', 'community_delivery'))
            // Somebody else is already bringing it.
            ->whereNotExists(static function ($taken) use ($userId): void {
                $taken->selectRaw('1')
                    ->from('marketplace_delivery_offers')
                    ->whereColumn('marketplace_delivery_offers.order_id', 'marketplace_orders.id')
                    ->whereColumn('marketplace_delivery_offers.tenant_id', 'marketplace_orders.tenant_id')
                    ->where('marketplace_delivery_offers.deliverer_id', '!=', $userId)
                    ->whereIn('marketplace_delivery_offers.status', ['accepted', 'completed']);
            })
            ->orderByDesc('id');
        // A delivery brings the member to both people's doors. One they have already
        // offered to make stays, because this list is where they can take it back.
        $query->where(static function ($visible) use ($userId): void {
            $visible->whereExists(static function ($mine) use ($userId): void {
                $mine->selectRaw('1')
                    ->from('marketplace_delivery_offers')
                    ->whereColumn('marketplace_delivery_offers.order_id', 'marketplace_orders.id')
                    ->whereColumn('marketplace_delivery_offers.tenant_id', 'marketplace_orders.tenant_id')
                    ->where('marketplace_delivery_offers.deliverer_id', $userId)
                    ->whereIn('marketplace_delivery_offers.status', ['pending', 'accepted']);
            })->orWhere(static function ($unblocked) use ($userId): void {
                foreach (['marketplace_orders.buyer_id', 'marketplace_orders.seller_id'] as $party) {
                    BlockUserService::applyBilateralExclusion($unblocked, (int) TenantContext::getId(), $userId, $party);
                }
            });
        });

        if ($cursor) {
            $decoded = base64_decode($cursor, true);
            if ($decoded !== false && ctype_digit($decoded)) {
                $query->where('id', '<', (int) $decoded);
            }
        }

        $orders = $query->limit($limit + 1)->get();
        $hasMore = $orders->count() > $limit;
        if ($hasMore) {
            $orders->pop();
        }

        $offers = DB::table('marketplace_delivery_offers')
            ->where('tenant_id', TenantContext::getId())
            ->where('deliverer_id', $userId)
            ->whereIn('order_id', $orders->pluck('id')->all())
            ->orderByDesc('id')
            ->get()
            ->unique('order_id')
            ->keyBy('order_id');

        $items = $orders->map(function (MarketplaceOrder $order) use ($offers): array {
            $listing = $order->listing;
            $image = $listing?->relationLoaded('images') ? $listing->images->first() : null;
            $offer = $offers->get($order->id);
            $offerStatus = $offer?->status;

            return [
                'order_id' => $order->id,
                'quantity' => $order->quantity,
                'created_at' => $order->created_at?->toISOString(),
                'can_offer' => ! in_array($offerStatus, ['pending', 'accepted', 'completed'], true),
                'listing' => $listing ? [
                    'id' => $listing->id,
                    'title' => $listing->title,
                    'location' => $listing->location,
                    'image' => $image ? [
                        'url' => $image->image_url,
                        'thumbnail_url' => $image->thumbnail_url,
                    ] : null,
                ] : null,
                'my_offer' => $offer ? self::formatOffer($offer) : null,
            ];
        })->all();

        return [
            'items' => $items,
            'cursor' => $hasMore && $orders->isNotEmpty()
                ? base64_encode((string) $orders->last()->id)
                : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Offer to deliver an order for time credits.
     *
     * @param int $orderId The marketplace order ID
     * @param int $delivererId The user offering to deliver
     * @param array{time_credits: float, estimated_minutes?: int, notes?: string} $data
     * @return array The created delivery offer
     *
     * @throws \InvalidArgumentException On validation failure
     * @throws \RuntimeException On business logic violations
     */
    public static function offerDelivery(int $orderId, int $delivererId, array $data): array
    {
        $tenantId = TenantContext::getId();
        $timeCredits = (float) ($data['time_credits'] ?? 0);
        $estimatedMinutes = (int) ($data['estimated_minutes'] ?? 0);
        $notes = trim($data['notes'] ?? '');

        if ($timeCredits <= 0) {
            throw new \InvalidArgumentException(__('api.marketplace_delivery_time_credit_positive'));
        }

        if ($timeCredits > 100) {
            throw new \InvalidArgumentException(__('api.marketplace_delivery_time_credit_max'));
        }

        // Verify the order exists and belongs to this tenant
        $order = DB::table('marketplace_orders')
            ->where('id', $orderId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (!$order) {
            throw new \RuntimeException(__('api.marketplace_delivery_order_not_found'));
        }

        // Cannot deliver your own order
        if ((int) $order->buyer_id === $delivererId || (int) $order->seller_id === $delivererId) {
            throw new \RuntimeException(__('api.marketplace_delivery_own_order_forbidden'));
        }

        // Check order status allows delivery offers
        if (!in_array($order->status, ['paid', 'shipped'], true)) {
            throw new \RuntimeException(__('api.marketplace_delivery_order_unavailable'));
        }
        if (($order->shipping_method ?? null) !== 'community_delivery') {
            throw new \RuntimeException(__('api.marketplace_delivery_order_method_required'));
        }

        // Check if delivery method is community_delivery
        $listing = DB::table('marketplace_listings')
            ->where('id', $order->marketplace_listing_id)
            ->where('tenant_id', $tenantId)
            ->first();

        if (!$listing || $listing->delivery_method !== 'community_delivery') {
            throw new \RuntimeException(__('api.marketplace_delivery_listing_method_required'));
        }

        // Check for duplicate offer from same deliverer
        $existingOffer = DB::table('marketplace_delivery_offers')
            ->where('order_id', $orderId)
            ->where('deliverer_id', $delivererId)
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['pending', 'accepted'])
            ->first();

        if ($existingOffer) {
            throw new \RuntimeException(__('api.marketplace_delivery_offer_duplicate'));
        }

        // A delivery offer starts a new working relationship and may carry a
        // free-text note. Check every participant direction before persisting
        // either the relationship or its message-like content.
        self::assertDeliveryContactsAllowed(
            $order,
            $delivererId,
            $tenantId,
            'marketplace_community_delivery_offer',
        );

        $offerId = DB::transaction(function () use (
            $tenantId,
            $orderId,
            $delivererId,
            $timeCredits,
            $estimatedMinutes,
            $notes,
        ): int {
            $lockedOrder = DB::table('marketplace_orders')
                ->where('id', $orderId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();
            if (! $lockedOrder
                || ! in_array($lockedOrder->status, ['paid', 'shipped'], true)
                || ($lockedOrder->shipping_method ?? null) !== 'community_delivery'
                || self::hasChosenHelper($orderId, $tenantId)) {
                throw new \RuntimeException(__('api.marketplace_delivery_order_unavailable'));
            }
            $duplicate = DB::table('marketplace_delivery_offers')
                ->where('order_id', $orderId)
                ->where('deliverer_id', $delivererId)
                ->where('tenant_id', $tenantId)
                ->whereIn('status', ['pending', 'accepted'])
                ->exists();
            if ($duplicate) {
                throw new \RuntimeException(__('api.marketplace_delivery_offer_duplicate'));
            }

            return (int) DB::table('marketplace_delivery_offers')->insertGetId([
                'tenant_id' => $tenantId,
                'order_id' => $orderId,
                'deliverer_id' => $delivererId,
                'time_credits' => $timeCredits,
                'estimated_minutes' => $estimatedMinutes > 0 ? $estimatedMinutes : null,
                'notes' => $notes ?: null,
                'status' => 'pending',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        });

        self::tell(
            'delivery_offered',
            (int) $order->buyer_id,
            $delivererId,
            (string) $listing->title,
            '/marketplace/orders/' . $orderId,
            $timeCredits,
        );

        return self::formatOffer(
            DB::table('marketplace_delivery_offers')->where('id', $offerId)->where('tenant_id', TenantContext::getId())->first()
        );
    }

    /**
     * Accept a delivery offer.
     *
     * Called by the buyer to accept a specific delivery offer.
     * Declines all other pending offers for the same order.
     *
     * @param int $orderId
     * @param int $delivererId The deliverer whose offer to accept
     * @return void
     *
     * @throws AuthorizationException If the actor is not the buyer
     * @throws \RuntimeException If offer not found or invalid state
     */
    public static function acceptDeliveryOffer(int $orderId, int $delivererId, int $actorId): void
    {
        $tenantId = TenantContext::getId();
        $order = self::requireOrderBuyer($orderId, $tenantId, $actorId);

        $offer = DB::table('marketplace_delivery_offers')
            ->where('order_id', $orderId)
            ->where('deliverer_id', $delivererId)
            ->where('tenant_id', $tenantId)
            ->where('status', 'pending')
            ->first();

        if (!$offer) {
            throw new \RuntimeException(__('api.marketplace_delivery_offer_unavailable'));
        }

        // Re-check at acceptance rather than trusting the earlier offer-time
        // decision: preferences, restrictions, or vetting can change while an
        // offer is pending. No offer status is changed on denial/unavailability.
        self::assertDeliveryContactsAllowed(
            $order,
            $delivererId,
            $tenantId,
            'marketplace_community_delivery_acceptance',
        );

        DB::transaction(function () use ($orderId, $offer, $tenantId): void {
            // Lock the order to serialize competing acceptance requests.
            $lockedOrder = DB::table('marketplace_orders')
                ->where('id', $orderId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();
            if (! $lockedOrder || ! in_array($lockedOrder->status, ['paid', 'shipped'], true)
                || $lockedOrder->shipping_method !== 'community_delivery') {
                throw new \RuntimeException(__('api.marketplace_delivery_order_unavailable'));
            }
            // Each chosen helper is paid from the buyer's credits, so there is only ever one.
            if (self::hasChosenHelper($orderId, $tenantId)) {
                throw new \RuntimeException(__('api.marketplace_delivery_offer_unavailable'));
            }

            $accepted = DB::table('marketplace_delivery_offers')
                ->where('id', $offer->id)
                ->where('tenant_id', $tenantId)
                ->where('status', 'pending')
                ->update([
                    'status' => 'accepted',
                    'accepted_at' => now(),
                    'updated_at' => now(),
                ]);
            if ($accepted !== 1) {
                throw new \RuntimeException(__('api.marketplace_delivery_offer_unavailable'));
            }

            // Decline all other pending offers for this order
            DB::table('marketplace_delivery_offers')
                ->where('order_id', $orderId)
                ->where('tenant_id', $tenantId)
                ->where('id', '!=', $offer->id)
                ->where('status', 'pending')
                ->update([
                    'status' => 'declined',
                    'updated_at' => now(),
                ]);
        });

        Log::info('Community delivery offer accepted', [
            'order_id' => $orderId,
            'deliverer_id' => $delivererId,
            'actor_id' => $actorId,
            'time_credits' => $offer->time_credits,
        ]);

        self::tell(
            'delivery_accepted',
            $delivererId,
            (int) $order->buyer_id,
            (string) DB::table('marketplace_listings')
                ->where('tenant_id', $tenantId)
                ->where('id', $order->marketplace_listing_id)
                ->value('title'),
            // Only the phone has a page for this. The websites open the marketplace.
            '/marketplace?view=deliveries',
            (float) $offer->time_credits,
        );
    }

    /**
     * Take a delivery offer back: the helper their own, or the buyer the helper
     * they had chosen. The order then takes offers again.
     *
     * No contact check: stopping must stay possible after a block.
     *
     * @throws AuthorizationException If the actor is neither the buyer nor this helper
     * @throws \RuntimeException If there is no open offer, or it has been delivered
     */
    public static function cancelDeliveryOffer(int $orderId, int $delivererId, int $actorId): void
    {
        $tenantId = TenantContext::getId();
        $byHelper = $actorId === $delivererId;
        $order = $byHelper
            ? DB::table('marketplace_orders')->where('id', $orderId)->where('tenant_id', $tenantId)->first()
            : self::requireOrderBuyer($orderId, $tenantId, $actorId);
        if (! $order) {
            throw new \RuntimeException(__('api.marketplace_delivery_order_not_found'));
        }

        $offer = DB::transaction(function () use ($orderId, $delivererId, $tenantId, $byHelper): object {
            // The same lock as accepting and confirming, so a delivery being paid cannot be taken back.
            $lockedOrder = DB::table('marketplace_orders')
                ->where('id', $orderId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();
            // Once it has been delivered the helper has done the work, and nobody could take their place.
            if (! $byHelper && ! in_array($lockedOrder?->status, ['paid', 'shipped'], true)) {
                throw new \RuntimeException(__('api.marketplace_delivery_order_unavailable'));
            }
            $offer = DB::table('marketplace_delivery_offers')
                ->where('order_id', $orderId)
                ->where('deliverer_id', $delivererId)
                ->where('tenant_id', $tenantId)
                ->whereIn('status', $byHelper ? ['pending', 'accepted'] : ['accepted'])
                ->lockForUpdate()
                ->first();
            if (! $offer) {
                throw new \RuntimeException(__('api.marketplace_delivery_offer_unavailable'));
            }
            DB::table('marketplace_delivery_offers')
                ->where('id', $offer->id)
                ->where('tenant_id', $tenantId)
                ->update(['status' => 'cancelled', 'updated_at' => now()]);

            return $offer;
        });

        // An offer nobody had chosen yet is simply gone from the buyer's list.
        if ($offer->status !== 'accepted') {
            return;
        }
        self::tell(
            $byHelper ? 'delivery_withdrawn' : 'delivery_cancelled',
            $byHelper ? (int) $order->buyer_id : $delivererId,
            $actorId,
            (string) DB::table('marketplace_listings')
                ->where('tenant_id', $tenantId)
                ->where('id', $order->marketplace_listing_id)
                ->value('title'),
            $byHelper ? '/marketplace/orders/' . $orderId : '/marketplace?view=deliveries',
            (float) $offer->time_credits,
        );
    }

    /** Call inside a transaction that holds the order row, or two requests can both be told no. */
    private static function hasChosenHelper(int $orderId, int $tenantId): bool
    {
        return DB::table('marketplace_delivery_offers')
            ->where('tenant_id', $tenantId)
            ->where('order_id', $orderId)
            ->whereIn('status', ['accepted', 'completed'])
            ->exists();
    }

    /**
     * Tell one person about a delivery offer, in the app and by email, in their
     * own language. The offer is already saved, so a notice that cannot be sent
     * is logged and does not undo it.
     */
    private static function tell(
        string $wording,
        int $recipientId,
        int $otherId,
        string $title,
        string $link,
        float $timeCredits,
    ): void {
        $tenantId = (int) TenantContext::getId();
        try {
            $recipient = DB::table('users')
                ->where('tenant_id', $tenantId)
                ->where('id', $recipientId)
                ->first(['id', 'email', 'first_name', 'preferred_language']);
            if (! $recipient) {
                return;
            }

            LocaleContext::withLocale($recipient, static function () use (
                $wording,
                $recipient,
                $otherId,
                $title,
                $link,
                $timeCredits,
                $tenantId,
            ): void {
                $params = [
                    'name' => RecipientName::of($otherId, null) ?: __('emails.common.fallback_member_name'),
                    'title' => $title,
                    'credits' => rtrim(rtrim(number_format($timeCredits, 2, '.', ''), '0'), '.'),
                ];
                Notification::createNotification(
                    (int) $recipient->id,
                    __("marketplace_notices.{$wording}.bell", $params),
                    $link,
                    'marketplace_order',
                    false,
                    $tenantId,
                );

                if (empty($recipient->email)) {
                    return;
                }
                $subject = __("marketplace_notices.{$wording}.subject", $params);
                $html = EmailTemplateBuilder::make()
                    ->title($subject)
                    ->greeting($recipient->first_name ?: __('emails.common.fallback_name'))
                    ->paragraph(__("marketplace_notices.{$wording}.body", array_map(
                        static fn (string $value): string => htmlspecialchars($value, ENT_QUOTES, 'UTF-8'),
                        $params,
                    )))
                    ->button(
                        __('marketplace_notices.see_details'),
                        TenantContext::getFrontendUrl() . TenantContext::getSlugPrefix() . $link,
                    )
                    ->render();
                if (! EmailDispatchService::sendRaw($recipient->email, $subject, $html, null, null, null, 'marketplace_order', ['tenant_id' => $tenantId])) {
                    Log::warning('[MarketplaceCommunityDeliveryService] email not sent', [
                        'user_id' => $recipient->id,
                        'notice' => $wording,
                    ]);
                }
            });
        } catch (\Throwable $exception) {
            Log::error('[MarketplaceCommunityDeliveryService] notice failed', [
                'user_id' => $recipientId,
                'notice' => $wording,
                'error' => $exception->getMessage(),
            ]);
        }
    }

    /**
     * Confirm delivery completion and award time credits to the deliverer.
     *
     * This is the final step: the buyer confirms the item was delivered,
     * and the deliverer receives the agreed time credits from the buyer.
     *
     * @param int $orderId
     * @param int $delivererId
     * @return void
     *
     * @throws AuthorizationException If the actor is not the buyer
     * @throws \RuntimeException If offer not found, wrong state, or insufficient balance
     */
    public static function confirmDelivery(int $orderId, int $delivererId, int $actorId): void
    {
        $tenantId = TenantContext::getId();
        $order = self::requireOrderBuyer($orderId, $tenantId, $actorId);

        $offer = DB::table('marketplace_delivery_offers')
            ->where('order_id', $orderId)
            ->where('deliverer_id', $delivererId)
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['accepted', 'completed'])
            ->first();

        if (!$offer) {
            throw new \RuntimeException(__('api.marketplace_delivery_accepted_offer_not_found'));
        }
        if ($offer->status === 'completed' && $offer->wallet_transaction_id !== null) {
            return;
        }

        // Completion moves credits as well as closing the delivery
        // relationship. Re-check every direction immediately before the
        // transaction so a revoked confirmation cannot be bypassed by an old
        // accepted offer.
        self::assertDeliveryContactsAllowed(
            $order,
            $delivererId,
            $tenantId,
            'marketplace_community_delivery_confirmation',
        );

        $settlement = DB::transaction(function () use ($offer, $order, $tenantId): array {
            $lockedOrder = DB::table('marketplace_orders')
                ->where('id', $order->id)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();
            if (! $lockedOrder || ! in_array($lockedOrder->status, ['paid', 'shipped', 'delivered'], true)
                || $lockedOrder->shipping_method !== 'community_delivery') {
                throw new \RuntimeException(__('api.marketplace_delivery_order_unavailable'));
            }

            $lockedOffer = DB::table('marketplace_delivery_offers')
                ->where('id', $offer->id)
                ->where('tenant_id', $tenantId)
                ->where('order_id', $order->id)
                ->where('deliverer_id', $offer->deliverer_id)
                ->lockForUpdate()
                ->first();
            if ($lockedOffer
                && $lockedOffer->status === 'completed'
                && $lockedOffer->wallet_transaction_id !== null) {
                return [null, null, null];
            }
            if (! $lockedOffer || $lockedOffer->status !== 'accepted') {
                throw new \RuntimeException(__('api.marketplace_delivery_offer_unavailable'));
            }
            if ($lockedOffer->wallet_transaction_id !== null) {
                return [null, null, null];
            }

            $buyerId = (int) $lockedOrder->buyer_id;
            $lockedDelivererId = (int) $lockedOffer->deliverer_id;
            $amount = round((float) $lockedOffer->time_credits, 2);
            foreach ([min($buyerId, $lockedDelivererId), max($buyerId, $lockedDelivererId)] as $userId) {
                User::withoutGlobalScopes()
                    ->where('tenant_id', $tenantId)
                    ->whereKey($userId)
                    ->lockForUpdate()
                    ->firstOrFail();
            }

            $buyer = User::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->whereKey($buyerId)
                ->firstOrFail();
            $deliverer = User::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->whereKey($lockedDelivererId)
                ->firstOrFail();
            if ((float) $buyer->balance < $amount) {
                throw new \RuntimeException(__('api.wallet_transfer_insufficient_balance'));
            }
            if (!WalletService::canReceiveCredits((string) $deliverer->status)) {
                throw new \RuntimeException(__('api.wallet_transfer_recipient_inactive'));
            }

            $transaction = new Transaction();
            $transaction->tenant_id = $tenantId;
            $transaction->sender_id = $buyerId;
            $transaction->receiver_id = $lockedDelivererId;
            $transaction->amount = $amount;
            $transaction->description = __('api.marketplace_delivery_transaction_description', [
                'order' => $lockedOrder->order_number,
            ]);
            $transaction->transaction_type = 'community_delivery';
            $transaction->status = 'completed';
            $transaction->save();

            $buyer->decrement('balance', $amount);
            $deliverer->increment('balance', $amount);
            DB::table('marketplace_delivery_offers')
                ->where('id', $lockedOffer->id)
                ->where('tenant_id', $tenantId)
                ->where('status', 'accepted')
                ->update([
                    'status' => 'completed',
                    'completed_at' => now(),
                    'wallet_transaction_id' => $transaction->id,
                    'updated_at' => now(),
                ]);

            return [
                $transaction->fresh(['sender', 'receiver']),
                $buyer->fresh(),
                $deliverer->fresh(),
            ];
        });

        [$transaction, $buyer, $deliverer] = $settlement;
        if ($transaction instanceof Transaction && $buyer instanceof User && $deliverer instanceof User) {
            try {
                WalletAlertService::checkAndSendLowBalanceAlert(
                    $tenantId,
                    (int) $buyer->id,
                    (float) $buyer->balance,
                );
                event(new TransactionCompleted($transaction, $buyer, $deliverer, $tenantId));
            } catch (\Throwable $exception) {
                Log::warning('Community delivery post-commit notification failed', [
                    'order_id' => $orderId,
                    'transaction_id' => $transaction->id,
                    'error' => $exception->getMessage(),
                ]);
            }
        }

        Log::info('Community delivery confirmed and time credits awarded', [
            'order_id' => $orderId,
            'deliverer_id' => $delivererId,
            'actor_id' => $actorId,
            'time_credits' => $offer->time_credits,
        ]);
    }

    /**
     * Get all delivery offers for an order.
     *
     * @param int $orderId
     * @return array List of delivery offers with deliverer info
     */
    public static function getDeliveryOffers(int $orderId, int $actorId): array
    {
        $tenantId = TenantContext::getId();
        $order = DB::table('marketplace_orders')
            ->where('id', $orderId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $order) {
            throw new \RuntimeException(__('api.marketplace_delivery_order_not_found'));
        }
        $isParticipant = (int) $order->buyer_id === $actorId || (int) $order->seller_id === $actorId;
        $hasOwnOffer = DB::table('marketplace_delivery_offers')
            ->where('tenant_id', $tenantId)
            ->where('order_id', $orderId)
            ->where('deliverer_id', $actorId)
            ->exists();
        if (! $isParticipant && ! $hasOwnOffer) {
            throw new AuthorizationException(__('api.marketplace_delivery_participant_required'));
        }

        $query = DB::table('marketplace_delivery_offers as mdo')
            ->leftJoin('users as u', function ($join): void {
                $join->on('u.id', '=', 'mdo.deliverer_id')
                    ->on('u.tenant_id', '=', 'mdo.tenant_id');
            })
            ->where('mdo.order_id', $orderId)
            ->where('mdo.tenant_id', $tenantId);
        if (! $isParticipant) {
            $query->where('mdo.deliverer_id', $actorId);
        }

        $offers = $query
            ->select(
                'mdo.*',
                'u.first_name',
                'u.last_name', 'u.profile_type', 'u.organization_name',
                'u.avatar_url',
                'u.is_verified'
            )
            ->orderByDesc('mdo.created_at')
            ->get();

        return $offers->map(fn ($o) => self::formatOfferWithUser($o))->all();
    }

    // -----------------------------------------------------------------
    //  Formatting helpers
    // -----------------------------------------------------------------

    private static function formatOffer(object $offer): array
    {
        return [
            'id' => $offer->id,
            'order_id' => $offer->order_id,
            'deliverer_id' => $offer->deliverer_id,
            'time_credits' => (float) $offer->time_credits,
            'estimated_minutes' => $offer->estimated_minutes ? (int) $offer->estimated_minutes : null,
            'notes' => $offer->notes,
            'status' => $offer->status,
            'accepted_at' => $offer->accepted_at ?? null,
            'completed_at' => $offer->completed_at ?? null,
            'created_at' => $offer->created_at,
        ];
    }

    private static function formatOfferWithUser(object $offer): array
    {
        return [
            'id' => $offer->id,
            'order_id' => $offer->order_id,
            'deliverer_id' => $offer->deliverer_id,
            'time_credits' => (float) $offer->time_credits,
            'estimated_minutes' => $offer->estimated_minutes ? (int) $offer->estimated_minutes : null,
            'notes' => $offer->notes,
            'status' => $offer->status,
            'accepted_at' => $offer->accepted_at ?? null,
            'completed_at' => $offer->completed_at ?? null,
            'created_at' => $offer->created_at,
            'deliverer' => [
                'id' => $offer->deliverer_id,
                'name' => UserDisplayName::resolve($offer),
                'avatar_url' => $offer->avatar_url ?? null,
                'is_verified' => (bool) ($offer->is_verified ?? false),
            ],
        ];
    }

    /**
     * Buyer or seller authorization gate for delivery lifecycle actions.
     *
     * @throws AuthorizationException
     */
    private static function requireOrderParticipant(int $orderId, int $tenantId, int $actorId): object
    {
        $order = DB::table('marketplace_orders')
            ->where('id', $orderId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (!$order) {
            throw new \RuntimeException(__('api.marketplace_delivery_order_not_found'));
        }

        if ((int) $order->buyer_id !== $actorId && (int) $order->seller_id !== $actorId) {
            throw new AuthorizationException(__('api.marketplace_delivery_participant_required'));
        }

        return $order;
    }

    /** Only the buyer may consent to a debit from the buyer's wallet. */
    private static function requireOrderBuyer(int $orderId, int $tenantId, int $actorId): object
    {
        $order = self::requireOrderParticipant($orderId, $tenantId, $actorId);
        if ((int) $order->buyer_id !== $actorId) {
            throw new AuthorizationException(__('api.marketplace_delivery_buyer_required'));
        }

        return $order;
    }

    /**
     * A community delivery creates a two-way relationship between the
     * deliverer and both order participants. The shared policy is directional,
     * so both sides must be evaluated explicitly.
     */
    private static function assertDeliveryContactsAllowed(
        object $order,
        int $delivererId,
        int $tenantId,
        string $channel,
    ): void {
        $participantIds = array_values(array_unique([
            (int) $order->buyer_id,
            (int) $order->seller_id,
        ]));

        $policy = app(SafeguardingInteractionPolicy::class);
        $policy->assertManyLocalContactsAllowed(
            $delivererId,
            $participantIds,
            $tenantId,
            $channel,
        );

        foreach ($participantIds as $participantId) {
            $policy->assertLocalContactAllowed(
                $participantId,
                $delivererId,
                $tenantId,
                $channel,
            );
        }
    }
}
