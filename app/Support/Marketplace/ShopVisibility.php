<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Support\Marketplace;

use App\Core\TenantContext;
use App\Support\Members\MemberProfileVisibility;
use Illuminate\Database\Eloquent\Builder as EloquentBuilder;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Support\Facades\DB;

/**
 * A member's marketplace shop is only as open as their profile (F-741, owner
 * decision of 27 December 2026): "connections only" closes it to everybody but
 * their connections, the community's administrators and themselves. The rule
 * itself is {@see MemberProfileVisibility}.
 *
 * One exception: a buyer half way through a purchase keeps the item they are
 * buying, so changing the setting never strands an offer or an order. A
 * member's own list of past offers and orders is their record and stays.
 *
 * Sellers are looked up by member number alone: a platform owner can list an
 * item in a community that is not their home one.
 */
final class ShopVisibility
{
    /** Orders where something still has to happen between the two members. */
    private const LIVE_ORDERS = ['pending_payment', 'paid', 'shipped', 'delivered', 'disputed'];

    /**
     * Keep only the items this viewer may see. The query reads from
     * `marketplace_listings` under its own name.
     *
     * @template TQuery of EloquentBuilder|QueryBuilder
     * @param TQuery $query
     * @return TQuery
     */
    public static function applyToItems(EloquentBuilder|QueryBuilder $query, ?int $viewerId): EloquentBuilder|QueryBuilder
    {
        if (MemberProfileVisibility::viewerIsAdmin($viewerId)) {
            return $query;
        }

        $tenantId = (int) TenantContext::getId();

        return $query->where(static function ($open) use ($tenantId, $viewerId): void {
            $open->whereExists(static function (QueryBuilder $owner) use ($tenantId, $viewerId): void {
                $owner->selectRaw('1')
                    ->from('users as shop_owner')
                    ->whereColumn('shop_owner.id', 'marketplace_listings.user_id');
                MemberProfileVisibility::applyToQuery($owner, $tenantId, $viewerId, 'shop_owner', false);
            });

            if ($viewerId !== null && $viewerId > 0) {
                foreach (self::liveDeals($tenantId, $viewerId) as $deal) {
                    $open->orWhereExists($deal->whereColumn('deal.marketplace_listing_id', 'marketplace_listings.id'));
                }
            }
        });
    }

    /** May this viewer open this item, as far as the seller's privacy goes. */
    public static function itemIsOpenTo(int $listingId, ?int $viewerId): bool
    {
        return self::applyToItems(
            DB::table('marketplace_listings')
                ->where('marketplace_listings.id', $listingId)
                ->where('marketplace_listings.tenant_id', TenantContext::getId()),
            $viewerId,
        )->exists();
    }

    /** May this viewer open this member's shop. */
    public static function isOpenTo(int $sellerId, int $viewerId): bool
    {
        return self::openSellers([$sellerId], $viewerId) !== [];
    }

    /** Did the viewer ever make an offer on this item, or order it. */
    public static function hasDealtOver(int $listingId, int $viewerId): bool
    {
        foreach (['marketplace_offers', 'marketplace_orders'] as $table) {
            if (DB::table($table)
                ->where('tenant_id', TenantContext::getId())
                ->where('marketplace_listing_id', $listingId)
                ->where('buyer_id', $viewerId)
                ->exists()) {
                return true;
            }
        }

        return false;
    }

    /** Has the viewer an unfinished offer or order with this seller. */
    public static function hasLiveDealWith(int $sellerId, int $viewerId): bool
    {
        foreach (self::liveDeals((int) TenantContext::getId(), $viewerId) as $deal) {
            if ($deal->where('deal.seller_id', $sellerId)->exists()) {
                return true;
            }
        }

        return false;
    }

    /**
     * The members in this list whose shop the viewer may see.
     *
     * @param array<array-key, int|string> $userIds
     * @return list<int>
     */
    public static function openSellers(array $userIds, ?int $viewerId): array
    {
        $tenantId = (int) TenantContext::getId();
        $sellers = DB::table('users')->whereIn('users.id', array_values($userIds));

        return array_values(array_map('intval', MemberProfileVisibility::applyToQuery($sellers, $tenantId, $viewerId)
            ->pluck('users.id')->all()));
    }

    /** @return list<QueryBuilder> the viewer's unfinished offers, and their unfinished orders */
    private static function liveDeals(int $tenantId, int $viewerId): array
    {
        $deals = static fn (string $table): QueryBuilder => DB::table("{$table} as deal")
            ->selectRaw('1')
            ->where('deal.tenant_id', $tenantId)
            ->where('deal.buyer_id', $viewerId);

        return [
            $deals('marketplace_offers')
                ->whereIn('deal.status', ['pending', 'countered', 'accepted'])
                ->where(static function (QueryBuilder $running): void {
                    $running->whereNull('deal.expires_at')->orWhere('deal.expires_at', '>', now());
                }),
            $deals('marketplace_orders')->whereIn('deal.status', self::LIVE_ORDERS),
        ];
    }
}
