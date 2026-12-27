<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Models\MarketplaceListing;
use App\Models\MarketplaceSellerProfile;
use App\Support\Marketplace\ShopVisibility;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use App\Support\UserDisplayName;

/**
 * MarketplaceSellerService — Seller profile management for the marketplace module.
 */
class MarketplaceSellerService
{
    /**
     * Get or create a seller profile for a user.
     */
    public static function getOrCreateProfile(int $userId): MarketplaceSellerProfile
    {
        return MarketplaceSellerProfile::firstOrCreate(
            [
                'tenant_id' => TenantContext::getId(),
                'user_id' => $userId,
            ],
            [
                'joined_marketplace_at' => now(),
            ]
        );
    }

    /**
     * Get a seller profile by user ID.
     */
    public static function getByUserId(int $userId): ?MarketplaceSellerProfile
    {
        return MarketplaceSellerProfile::where('user_id', $userId)->first();
    }

    /**
     * Get a seller profile by ID.
     */
    public static function getById(int $id): ?MarketplaceSellerProfile
    {
        return MarketplaceSellerProfile::find($id);
    }

    /**
     * Update a seller profile.
     */
    public static function update(MarketplaceSellerProfile $profile, array $data): MarketplaceSellerProfile
    {
        $fillable = [
            'display_name', 'bio', 'cover_image_url', 'avatar_url',
            'seller_type', 'business_name', 'business_registration',
            'vat_number', 'business_address',
        ];

        foreach ($fillable as $field) {
            if (array_key_exists($field, $data)) {
                $profile->{$field} = $data[$field];
            }
        }

        $profile->save();
        return $profile;
    }

    /**
     * The seller a member asked for, by member number (what item cards carry) or
     * by shop number. Null when a block stands between the two, in either
     * direction, or the shop is closed to this member (F-741): the same answer
     * as a seller who does not exist. `$toFinishAPurchase` lets a buyer with an
     * unfinished offer or order through a closed shop.
     */
    public static function findForViewer(int $id, int $viewerId, bool $toFinishAPurchase = false): ?MarketplaceSellerProfile
    {
        $profile = self::getByUserId($id) ?? self::getById($id);
        if ($profile === null || BlockUserService::isBlockedEither((int) $profile->user_id, $viewerId)) {
            return null;
        }

        return ShopVisibility::isOpenTo((int) $profile->user_id, $viewerId)
            || ($toFinishAPurchase && ShopVisibility::hasLiveDealWith((int) $profile->user_id, $viewerId))
            ? $profile
            : null;
    }

    /**
     * The shop name as this member may see it. No surnames (E-122): a private
     * seller whose stored name holds their surname is shown under their first
     * name, and so is a business that only has its owner's full name to show.
     * Sellers see their own name as they typed it.
     */
    public static function shownName(MarketplaceSellerProfile $profile, ?int $viewerId): string
    {
        $user = $profile->user;
        $stored = trim((string) $profile->display_name);
        $business = $profile->seller_type === 'business' ? trim((string) $profile->business_name) : '';
        if ($stored !== '' && $viewerId !== null && (int) $profile->user_id === $viewerId) {
            return $stored;
        }

        $plain = static fn (?string $v): string => trim((string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', mb_strtolower(Str::ascii((string) $v) ?: (string) $v)));
        $joined = static fn (?string $v): string => str_replace(' ', '', $plain($v));
        $surname = $plain($user?->last_name);
        $isFullName = $surname !== '' && in_array($joined($stored), [
            $joined($user->first_name . $user->last_name),
            $joined($user->last_name . $user->first_name),
        ], true);
        $holdsSurname = $isFullName
            || ($surname !== '' && str_contains(' ' . $plain($stored) . ' ', ' ' . $surname . ' '));

        $mayShow = $profile->seller_type === 'business' ? ! $isFullName : ! $holdsSurname;
        if ($stored !== '' && $mayShow) {
            return $stored;
        }

        return $business !== '' ? $business : UserDisplayName::resolve($user);
    }

    /**
     * Authenticated marketplace profile, including member-account fallbacks
     * needed by the signed-in seller experience.
     */
    public static function getMemberProfile(int $sellerId, ?int $viewerId = null): ?array
    {
        $profile = MarketplaceSellerProfile::with(
            'user:id,first_name,last_name,profile_type,organization_name,avatar_url,is_verified,created_at,location,status'
        )
            ->where(function ($query) {
                $query->whereNull('is_suspended')->orWhere('is_suspended', false);
            })
            ->find($sellerId);

        if (!$profile || !$profile->user || $profile->user->status !== 'active') {
            return null;
        }

        // The same rule as the list under it (getSellerListings).
        $listingCount = MarketplaceListingService::applyPublicVisibility(
            MarketplaceListing::where('user_id', $profile->user_id),
            $viewerId,
        )->count();

        return [
            'id' => $profile->id,
            'user_id' => $profile->user_id,
            'display_name' => self::shownName($profile, $viewerId),
            'bio' => $profile->bio,
            'avatar_url' => $profile->avatar_url ?? $profile->user->avatar_url ?? null,
            'cover_image_url' => $profile->cover_image_url,
            'location' => $profile->user->location ?? null,
            'seller_type' => $profile->seller_type,
            'business_name' => $profile->seller_type === 'business' ? $profile->business_name : null,
            'business_verified' => $profile->business_verified,
            'is_community_endorsed' => $profile->is_community_endorsed,
            'community_trust_score' => $profile->community_trust_score,
            'avg_rating' => $profile->avg_rating,
            'total_ratings' => $profile->total_ratings,
            'total_sales' => $profile->total_sales,
            'response_time_avg' => $profile->response_time_avg,
            'response_rate' => $profile->response_rate,
            'active_listings' => $listingCount,
            'member_since' => $profile->user->created_at?->toISOString(),
            'joined_marketplace_at' => $profile->joined_marketplace_at?->toISOString(),
            'marketplace_partner_badge_at' => $profile->marketplace_partner_badge_at?->toISOString(),
        ];
    }

    /**
     * What buyers said about a seller, newest first. Which order it was about
     * stays between the buyer and the seller, and a buyer with a block between
     * them and the reader is not named.
     *
     * @return array{items: list<array<string, mixed>>, cursor: string|null, has_more: bool}
     */
    public static function getRatings(int $sellerUserId, int $viewerId, int $limit = 20, ?string $cursor = null): array
    {
        $result = MarketplaceRatingService::getSellerRatings($sellerUserId, $limit, $cursor);
        $raterIds = array_filter(array_map(static fn (array $r): ?int => $r['rater']['id'] ?? null, $result['items']));
        $nameable = BlockUserService::withoutBlockedPairs($viewerId, $raterIds);

        $result['items'] = array_map(static function (array $rating) use ($nameable): array {
            unset($rating['order'], $rating['order_id'], $rating['rater_role']);
            if (! in_array($rating['rater']['id'] ?? null, $nameable, true)) {
                $rating['rater'] = null;
            }

            return $rating;
        }, $result['items']);

        return $result;
    }

    /**
     * What a seller has on show to this member. Sellers looking at their own
     * page get the same list; drafts and waiting items are in My listings.
     */
    public static function getSellerListings(
        int $userId,
        int $viewerId,
        int $limit = 20,
        ?string $cursor = null
    ): array
    {
        return MarketplaceListingService::getAll([
            'user_id' => $userId,
            'current_user_id' => $viewerId,
            'as_shown_to_members' => true,
            'limit' => $limit,
            'cursor' => $cursor,
        ]);
    }

    /**
     * Get seller dashboard stats.
     */
    public static function getDashboardStats(int $userId): array
    {
        $tenantId = TenantContext::getId();

        $activeListings = MarketplaceListing::where('user_id', $userId)
            ->where('status', 'active')
            ->where('moderation_status', 'approved')
            ->count();

        $totalListings = MarketplaceListing::where('user_id', $userId)->count();

        $totalViews = MarketplaceListing::where('user_id', $userId)
            ->sum('views_count');

        $totalSaves = MarketplaceListing::where('user_id', $userId)
            ->sum('saves_count');

        $pendingOffers = DB::table('marketplace_offers')
            ->where('seller_id', $userId)
            ->where('tenant_id', $tenantId)
            ->where('status', 'pending')
            ->count();

        $soldListings = MarketplaceListing::where('user_id', $userId)
            ->where('status', 'sold')
            ->count();

        $draftListings = MarketplaceListing::where('user_id', $userId)
            ->where('status', 'draft')
            ->count();

        $expiredListings = MarketplaceListing::where('user_id', $userId)
            ->where('status', 'expired')
            ->count();

        $reservedListings = MarketplaceListing::where('user_id', $userId)
            ->where('status', 'reserved')
            ->count();

        // Published, waiting for a moderator (not in active_listings).
        $pendingListings = MarketplaceListing::where('user_id', $userId)
            ->where('status', 'active')
            ->where('moderation_status', 'pending')
            ->count();

        // Turned down by a moderator; also drafts, so counted in draft_listings.
        $rejectedListings = MarketplaceListing::where('user_id', $userId)
            ->where('status', 'draft')
            ->where('moderation_status', 'rejected')
            ->count();

        $revenueByCurrency = [];
        if (DB::getSchemaBuilder()->hasTable('marketplace_orders')) {
            $revenueByCurrency = DB::table('marketplace_orders')
                ->where('seller_id', $userId)
                ->where('tenant_id', $tenantId)
                ->where('status', 'completed')
                ->where('total_price', '>', 0)
                ->groupByRaw('UPPER(currency)')
                ->orderByRaw('UPPER(currency)')
                ->selectRaw('UPPER(currency) AS currency, SUM(total_price) AS total')
                ->get()
                ->map(static fn (object $row): array => [
                    'currency' => (string) $row->currency,
                    'total' => (float) $row->total,
                ])
                ->all();
        }

        $hasSingleRevenueCurrency = count($revenueByCurrency) <= 1;
        $singleRevenue = $revenueByCurrency[0] ?? ['currency' => null, 'total' => 0.0];

        return [
            'active_listings' => $activeListings,
            'draft_listings' => $draftListings,
            'sold_listings' => $soldListings,
            'expired_listings' => $expiredListings,
            'reserved_listings' => $reservedListings,
            'pending_listings' => $pendingListings,
            'rejected_listings' => $rejectedListings,
            'total_listings' => $totalListings,
            'total_views' => (int) $totalViews,
            'total_saves' => (int) $totalSaves,
            'pending_offers' => $pendingOffers,
            // Legacy scalar fields remain available only when they are
            // financially meaningful. Consumers can always render the grouped
            // currency ledger without pretending unlike currencies are equal.
            'total_revenue' => $hasSingleRevenueCurrency ? $singleRevenue['total'] : null,
            'revenue_currency' => $hasSingleRevenueCurrency ? $singleRevenue['currency'] : null,
            'revenue_by_currency' => $revenueByCurrency,
        ];
    }

    /**
     * Refresh cached stats on the seller profile.
     */
    public static function refreshCachedStats(MarketplaceSellerProfile $profile): void
    {
        $profile->total_sales = MarketplaceListing::where('user_id', $profile->user_id)
            ->where('status', 'sold')
            ->count();

        $profile->save();
    }
}
