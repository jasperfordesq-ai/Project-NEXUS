<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

use App\Core\TenantContext;
use App\Models\MarketplaceListing;
use App\Models\MarketplaceOffer;
use App\Models\MarketplaceOrder;
use App\Models\MarketplacePickupReservation;
use App\Models\MarketplacePickupSlot;
use App\Models\MarketplaceSellerProfile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

/**
 * AG45 — Click-and-collect: pickup slot CRUD, atomic reservation, QR scanning.
 *
 * Slots are owned by a marketplace_seller_profiles row. Reservations decrement
 * remaining capacity inside a transaction with row-level lock to prevent
 * over-booking.
 */
class MarketplacePickupSlotService
{
    // -----------------------------------------------------------------
    //  Seller — slot management
    // -----------------------------------------------------------------

    /**
     * List slots for a seller in a date window.
     *
     * @return array<int,array<string,mixed>>
     */
    public static function listForSeller(int $sellerProfileId, ?string $from = null, ?string $to = null): array
    {
        $tenantId = TenantContext::getId();
        $q = MarketplacePickupSlot::query()
            ->where('tenant_id', $tenantId)
            ->where('seller_id', $sellerProfileId)
            ->orderBy('slot_start', 'asc');

        if ($from) {
            $q->where('slot_start', '>=', $from);
        }
        if ($to) {
            $q->where('slot_start', '<=', $to);
        }

        return $q->get()->map(fn ($s) => self::format($s))->all();
    }

    public static function create(int $sellerProfileId, array $data): MarketplacePickupSlot
    {
        $tenantId = TenantContext::getId();
        $ownsProfile = MarketplaceSellerProfile::withoutGlobalScopes()
            ->where('tenant_id', $tenantId)
            ->whereKey($sellerProfileId)
            ->exists();
        if (! $ownsProfile) {
            throw new \DomainException('SELLER_PROFILE_NOT_FOUND');
        }
        $slotStart = Carbon::parse((string) $data['slot_start']);
        $slotEnd = Carbon::parse((string) $data['slot_end']);
        if (! $slotEnd->greaterThan($slotStart)) {
            throw new \DomainException('SLOT_END_BEFORE_START');
        }

        $slot = new MarketplacePickupSlot();
        $slot->tenant_id = $tenantId;
        $slot->seller_id = $sellerProfileId;
        $slot->slot_start = $data['slot_start'];
        $slot->slot_end = $data['slot_end'];
        $slot->capacity = max(1, (int) ($data['capacity'] ?? 1));
        $slot->booked_count = 0;
        $slot->is_recurring = (bool) ($data['is_recurring'] ?? false);
        $slot->recurring_pattern = $data['recurring_pattern'] ?? null;
        $slot->is_active = (bool) ($data['is_active'] ?? true);
        $slot->save();

        return $slot;
    }

    public static function update(MarketplacePickupSlot $slot, array $data): MarketplacePickupSlot
    {
        $tenantId = TenantContext::getId();

        return DB::transaction(function () use ($slot, $data, $tenantId): MarketplacePickupSlot {
            $lockedSlot = MarketplacePickupSlot::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->where('seller_id', $slot->seller_id)
                ->whereKey($slot->id)
                ->lockForUpdate()
                ->first();
            if (! $lockedSlot) {
                throw new \DomainException('SLOT_NOT_FOUND');
            }

            $slotStart = Carbon::parse((string) ($data['slot_start'] ?? $lockedSlot->slot_start));
            $slotEnd = Carbon::parse((string) ($data['slot_end'] ?? $lockedSlot->slot_end));
            if (! $slotEnd->greaterThan($slotStart)) {
                throw new \DomainException('SLOT_END_BEFORE_START');
            }
            if (isset($data['capacity']) && (int) $data['capacity'] < (int) $lockedSlot->booked_count) {
                throw new \DomainException('CAPACITY_BELOW_BOOKINGS');
            }

            foreach (['slot_start', 'slot_end', 'capacity', 'is_recurring', 'recurring_pattern', 'is_active'] as $field) {
                if (array_key_exists($field, $data)) {
                    $lockedSlot->{$field} = $data[$field];
                }
            }
            $lockedSlot->save();

            return $lockedSlot;
        }, 3);
    }

    public static function delete(MarketplacePickupSlot $slot): void
    {
        $tenantId = TenantContext::getId();

        DB::transaction(function () use ($slot, $tenantId): void {
            $lockedSlot = MarketplacePickupSlot::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->where('seller_id', $slot->seller_id)
                ->whereKey($slot->id)
                ->lockForUpdate()
                ->first();
            if (! $lockedSlot) {
                throw new \DomainException('SLOT_NOT_FOUND');
            }

            $hasReservations = MarketplacePickupReservation::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->where('slot_id', $lockedSlot->id)
                ->whereIn('status', ['reserved', 'picked_up'])
                ->exists();
            if ($hasReservations) {
                throw new \DomainException('SLOT_HAS_RESERVATIONS');
            }

            $lockedSlot->delete();
        }, 3);
    }

    // -----------------------------------------------------------------
    //  Buyer — listing slots & reservations
    // -----------------------------------------------------------------

    /**
     * Available future slots with capacity remaining for a given listing's seller.
     *
     * @return array<int,array<string,mixed>>
     */
    public static function listAvailableForListing(
        int $listingId,
        int $limit = 50,
        ?int $viewerUserId = null,
        ?int $offerId = null,
    ): array
    {
        $tenantId = TenantContext::getId();
        $listing = MarketplaceListing::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $listingId)
            ->whereIn('status', ['active', 'reserved'])
            ->where('moderation_status', 'approved')
            ->whereIn('delivery_method', ['pickup', 'both'])
            ->where(static function ($query): void {
                $query->whereNull('expires_at')
                    ->orWhere('expires_at', '>', now());
            })
            ->first();
        if (!$listing) {
            return [];
        }

        if ((string) $listing->status === 'reserved') {
            if ($viewerUserId === null || $offerId === null) {
                return [];
            }
            $isAcceptedOfferBuyer = MarketplaceOffer::withoutGlobalScopes()
                ->where('tenant_id', $tenantId)
                ->whereKey($offerId)
                ->where('marketplace_listing_id', $listingId)
                ->where('buyer_id', $viewerUserId)
                ->where('status', 'accepted')
                ->exists();
            if (! $isAcceptedOfferBuyer) {
                return [];
            }
        }

        $sellerProfile = MarketplaceSellerProfile::query()
            ->where('tenant_id', $tenantId)
            ->where('user_id', $listing->user_id)
            ->first();
        if (!$sellerProfile) {
            return [];
        }
        if ((bool) $sellerProfile->is_suspended) {
            return [];
        }

        $sellerIsActive = DB::table('users')
            ->where('tenant_id', $tenantId)
            ->where('id', $listing->user_id)
            ->where('status', 'active')
            ->exists();
        if (! $sellerIsActive) {
            return [];
        }

        $slots = MarketplacePickupSlot::query()
            ->where('tenant_id', $tenantId)
            ->where('seller_id', $sellerProfile->id)
            ->where('is_active', true)
            ->where('slot_start', '>=', now())
            ->whereColumn('booked_count', '<', 'capacity')
            ->orderBy('slot_start', 'asc')
            ->limit($limit)
            ->get();

        return $slots->map(fn ($s) => self::format($s))->all();
    }

    /**
     * Atomically reserve a slot for an order. Increments booked_count under lock.
     *
     * @throws \DomainException SLOT_FULL | SLOT_INACTIVE | SLOT_PAST | DUPLICATE
     */
    public static function reserve(int $slotId, int $orderId, int $buyerUserId): MarketplacePickupReservation
    {
        $tenantId = TenantContext::getId();

        return DB::transaction(function () use ($slotId, $orderId, $buyerUserId, $tenantId) {
            // Lock order before slot. Cancellation uses the same order→slot
            // ordering, preventing a reserve/cancel deadlock.
            $order = MarketplaceOrder::query()
                ->where('id', $orderId)
                ->where('tenant_id', $tenantId)
                ->where('buyer_id', $buyerUserId)
                ->lockForUpdate()
                ->first();
            if (!$order) {
                throw new \DomainException('ORDER_NOT_FOUND');
            }
            if (! in_array($order->status, ['pending_payment', 'paid'], true)
                || $order->shipping_method !== 'pickup') {
                throw new \DomainException('ORDER_NOT_PICKUP_ELIGIBLE');
            }

            $slot = MarketplacePickupSlot::query()
                ->where('id', $slotId)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            if (!$slot) {
                throw new \DomainException('SLOT_NOT_FOUND');
            }
            if (!$slot->is_active) {
                throw new \DomainException('SLOT_INACTIVE');
            }
            if ($slot->slot_start && $slot->slot_start->isPast()) {
                throw new \DomainException('SLOT_PAST');
            }
            if ($slot->booked_count >= $slot->capacity) {
                throw new \DomainException('SLOT_FULL');
            }

            $sellerProfile = MarketplaceSellerProfile::query()
                ->where('tenant_id', $tenantId)
                ->where('user_id', $order->seller_id)
                ->first();
            if (! $sellerProfile || (int) $slot->seller_id !== (int) $sellerProfile->id) {
                throw new \DomainException('SLOT_SELLER_MISMATCH');
            }

            $existing = MarketplacePickupReservation::query()
                ->where('tenant_id', $tenantId)
                ->where('order_id', $orderId)
                ->whereIn('status', ['reserved', 'picked_up'])
                ->first();
            if ($existing) {
                throw new \DomainException('DUPLICATE_RESERVATION');
            }

            $slot->booked_count = $slot->booked_count + 1;
            $slot->save();

            $reservation = new MarketplacePickupReservation();
            $reservation->tenant_id = $tenantId;
            $reservation->slot_id = $slot->id;
            $reservation->listing_id = (int) $order->marketplace_listing_id;
            $reservation->order_id = $order->id;
            $reservation->buyer_user_id = $buyerUserId;
            $reservation->qr_code = self::generateQrCode();
            $reservation->status = 'reserved';
            $reservation->reserved_at = now();
            $reservation->save();

            return $reservation;
        });
    }

    /**
     * Seller scans a buyer's QR — verifies and marks picked up.
     *
     * @throws \DomainException QR_NOT_FOUND | NOT_FOR_SELLER | ALREADY_PICKED_UP
     */
    public static function scanQr(string $qrCode, int $sellerUserId): MarketplacePickupReservation
    {
        $tenantId = TenantContext::getId();

        $reservation = DB::transaction(function () use ($qrCode, $sellerUserId, $tenantId) {
            $reservation = MarketplacePickupReservation::query()
                ->where('tenant_id', $tenantId)
                ->where('qr_code', $qrCode)
                ->lockForUpdate()
                ->first();

            if (!$reservation) {
                throw new \DomainException('QR_NOT_FOUND');
            }

            $order = MarketplaceOrder::query()
                ->where('id', $reservation->order_id)
                ->where('tenant_id', $tenantId)
                ->first();
            if (!$order || (int) $order->seller_id !== $sellerUserId) {
                throw new \DomainException('NOT_FOR_SELLER');
            }
            if (! in_array($order->status, ['paid', 'shipped', 'delivered'], true)) {
                throw new \DomainException('ORDER_NOT_PAID');
            }

            if ($reservation->status === 'picked_up') {
                throw new \DomainException('ALREADY_PICKED_UP');
            }
            if ($reservation->status === 'cancelled') {
                throw new \DomainException('RESERVATION_CANCELLED');
            }

            $reservation->status = 'picked_up';
            $reservation->picked_up_at = now();
            $reservation->save();

            return $reservation;
        });

        // A collected item is a delivered one: a held payment starts its last
        // 14 days (O-353). The hourly job does this if it fails here.
        try {
            $order = MarketplaceOrder::query()->where('tenant_id', $tenantId)->find($reservation->order_id);
            if ($order) {
                MarketplaceOrderService::markDeliveredWithoutConfirmation($order, 'collected');
            }
        } catch (\Throwable $exception) {
            Log::error('[MarketplacePickupSlotService] collected order not marked as delivered yet', [
                'order_id' => $reservation->order_id,
                'error' => $exception->getMessage(),
            ]);
        }

        return $reservation;
    }

    /**
     * Reservations belonging to the authenticated buyer (upcoming first).
     */
    public static function listForBuyer(int $buyerUserId, int $limit = 50): array
    {
        $tenantId = TenantContext::getId();
        $rows = MarketplacePickupReservation::query()
            ->where('tenant_id', $tenantId)
            ->where('buyer_user_id', $buyerUserId)
            ->with(['slot', 'listing:id,title'])
            ->orderByDesc('id')
            ->limit($limit)
            ->get();

        return $rows->map(fn ($r) => self::formatReservation($r))->all();
    }

    // -----------------------------------------------------------------
    //  Formatting
    // -----------------------------------------------------------------

    /** @return array<string,mixed> */
    private static function format(MarketplacePickupSlot $s): array
    {
        return [
            'id' => $s->id,
            'seller_id' => $s->seller_id,
            'slot_start' => $s->slot_start?->toISOString(),
            'slot_end' => $s->slot_end?->toISOString(),
            'capacity' => $s->capacity,
            'booked_count' => $s->booked_count,
            'remaining' => max(0, $s->capacity - $s->booked_count),
            'is_recurring' => (bool) $s->is_recurring,
            'recurring_pattern' => $s->recurring_pattern,
            'is_active' => (bool) $s->is_active,
        ];
    }

    /** @return array<string,mixed> */
    private static function formatReservation(MarketplacePickupReservation $r): array
    {
        return [
            'id' => $r->id,
            'slot_id' => $r->slot_id,
            'order_id' => $r->order_id,
            'listing_id' => $r->listing_id,
            'listing_title' => $r->listing?->title,
            'qr_code' => $r->qr_code,
            'status' => $r->status,
            'reserved_at' => $r->reserved_at?->toISOString(),
            'picked_up_at' => $r->picked_up_at?->toISOString(),
            'slot' => $r->slot ? [
                'slot_start' => $r->slot->slot_start?->toISOString(),
                'slot_end' => $r->slot->slot_end?->toISOString(),
            ] : null,
        ];
    }

    private static function generateQrCode(): string
    {
        // ULID-style — sortable, unique, URL-safe.
        return (string) Str::ulid();
    }
}
