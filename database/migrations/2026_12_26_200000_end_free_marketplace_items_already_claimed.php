<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

/**
 * A free item with no stock number now counts as one, so the first claim takes
 * it off the lists. Items claimed before that rule stayed on show, and every
 * new claim on them is refused. This ends them as a claim would have done.
 * Cancelling the claim still puts the item back, unless several people had
 * claimed it: with no stock number, one of them cancelling does not offer again
 * what another has or is waiting for.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasTable('marketplace_listings') || ! Schema::hasTable('marketplace_orders')) {
            return;
        }

        $end = static fn (int $claimed, ?int $stock): int => DB::table('marketplace_listings')
            ->where('price_type', 'free')
            ->where('status', 'active')
            ->whereNull('inventory_count')
            // The same test as MarketplaceOrderService::takeStock().
            ->where(static function ($claims): void {
                $claims->selectRaw('COUNT(*)')
                    ->from('marketplace_orders')
                    ->whereColumn('marketplace_orders.marketplace_listing_id', 'marketplace_listings.id')
                    ->whereColumn('marketplace_orders.tenant_id', 'marketplace_listings.tenant_id')
                    ->whereNotIn('marketplace_orders.status', ['cancelled', 'refunded'])
                    ->where('marketplace_orders.unit_price', 0)
                    ->whereNull('marketplace_orders.wallet_transaction_id');
            }, '>=', $claimed)
            ->update(['status' => 'sold', 'inventory_count' => $stock]);
        // The items claimed more than once first; the rest have one claim each.
        $ended = $end(2, null) + $end(1, 0);

        if ($ended > 0) {
            Log::info('Free marketplace items that had already been claimed were taken off the lists', ['items' => $ended]);
        }
    }

    /** Nothing to undo: which items this ended is not recorded. */
    public function down(): void
    {
    }
};
