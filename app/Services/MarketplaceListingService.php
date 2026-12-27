<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Models\MarketplaceListing;
use App\Models\MarketplaceOffer;
use App\Models\MarketplaceImage;
use App\Models\MarketplaceSellerProfile;
use App\Models\MarketplaceSavedListing;
use App\Models\Notification;
use App\Models\User;
use App\Support\Marketplace\ShopVisibility;
use App\Support\StripeCurrency;
use App\Services\MarketplaceConfigurationService;
use App\Services\SearchService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Support\Members\MemberProfileVisibility;
use App\Support\UserDisplayName;

/**
 * MarketplaceListingService — Standalone service for marketplace listings.
 *
 * Completely separate from ListingService (timebanking). Uses its own
 * marketplace_listings table and marketplace_listings Meilisearch index.
 */
class MarketplaceListingService
{
    // -----------------------------------------------------------------
    //  Read
    // -----------------------------------------------------------------

    /**
     * Get active marketplace listings with filtering and cursor pagination.
     *
     * @param array{
     *   category_id?: int,
     *   category_slug?: string,
     *   search?: string,
     *   price_min?: float,
     *   price_max?: float,
     *   price_type?: string|string[],
     *   condition?: string|string[],
     *   seller_type?: string,
     *   delivery_method?: string,
     *   posted_within?: int,
     *   user_id?: int,
     *   current_user_id?: int|null,
     *   featured_first?: bool,
     *   limit?: int,
     *   cursor?: string|null,
     *   sort?: string,
     *   status?: string|string[],
     *   moderation_status?: string|string[],
     *   as_shown_to_members?: bool,
     *   with_total?: bool,
     * } $filters `status` and `moderation_status` work on the member's own items
     *   only; `as_shown_to_members` shows a member their own page as others see it.
     * @return array{items: array, cursor: string|null, has_more: bool, total: int|null}
     */
    public static function getAll(array $filters = []): array
    {
        $limit = max(1, min((int) ($filters['limit'] ?? 20), 100));
        $cursor = $filters['cursor'] ?? null;
        $currentUserId = !empty($filters['current_user_id'])
            ? (int) $filters['current_user_id']
            : null;

        // A word search asks the search engine which items match and hands its
        // answer to the ordinary query, which applies every other filter, the
        // chosen order and who may see what. Null = no search, a member's own
        // items, or the engine is down: the query then looks for the words itself.
        $search = is_string($filters['search'] ?? null) ? trim($filters['search']) : '';
        $matchIds = null;
        if ($search !== '' && empty($filters['user_id'])) {
            // 1,000 is the most the engine returns for one search.
            $found = SearchService::searchMarketplaceListingIds($search, (int) TenantContext::getId(), [], 1000, 0);
            if ($found !== null) {
                $matchIds = array_map('intval', $found['ids']);
            }
        }

        $query = MarketplaceListing::query()
            ->with([
                'user:id,first_name,last_name,profile_type,organization_name,avatar_url,is_verified',
                'category:id,name,slug,icon',
                'images' => fn ($q) => $q->orderByDesc('is_primary')->orderBy('sort_order')->limit(1),
            ])
            ->withCount('images')
            ;

        // Only the authenticated owner may expand a user_id browse beyond
        // active + approved listings. A requested user_id alone is not proof
        // of ownership and must never become an unpublished-listing preview.
        $requestedUserId = !empty($filters['user_id']) ? (int) $filters['user_id'] : null;
        $isOwnListings = $requestedUserId !== null
            && $currentUserId !== null
            && $requestedUserId === $currentUserId;

        if ($requestedUserId !== null) {
            $query->where('user_id', $requestedUserId);
        }

        if ($isOwnListings && empty($filters['as_shown_to_members'])) {
            if (($statuses = self::filterValues($filters['status'] ?? null)) !== []) {
                $query->whereIn('status', $statuses);
            } else {
                $query->where('status', '!=', 'removed');
            }
            if (($moderation = self::filterValues($filters['moderation_status'] ?? null)) !== []) {
                $query->whereIn('moderation_status', $moderation);
            }
        } else {
            self::applyPublicVisibility($query, $currentUserId);
        }

        // Category filter
        if (!empty($filters['category_id'])) {
            $query->where('category_id', (int) $filters['category_id']);
        } elseif (!empty($filters['category_slug'])) {
            $catId = DB::table('marketplace_categories')
                ->where('slug', $filters['category_slug'])
                ->where(function ($q) {
                    $q->where('tenant_id', TenantContext::getId())
                      ->orWhereNull('tenant_id');
                })
                ->value('id');
            if ($catId) {
                $query->where('category_id', $catId);
            }
        }

        if ($matchIds !== null) {
            $query->whereIn('id', $matchIds);
        } elseif ($search !== '') {
            // Only letters and numbers reach the full-text search: + - ( ) " * @
            // are commands there, and a stray one is a database error.
            $words = trim((string) preg_replace('/[^\p{L}\p{N}]+/u', ' ', $search));
            $query->where(function (Builder $q) use ($search, $words) {
                $q->where('title', 'LIKE', '%' . addcslashes($search, '%_\\') . '%');
                if ($words !== '') {
                    $q->orWhereRaw('MATCH(title, description) AGAINST(? IN BOOLEAN MODE)', [$words]);
                }
            });
        }

        // Price range
        if (!empty($filters['price_min'])) {
            $query->where('price', '>=', (float) $filters['price_min']);
        }
        if (!empty($filters['price_max'])) {
            $query->where('price', '<=', (float) $filters['price_max']);
        }

        // Price type, condition: one value or several (comma list or array)
        foreach (['price_type', 'condition'] as $column) {
            if (($values = self::filterValues($filters[$column] ?? null)) !== []) {
                $query->whereIn($column, $values);
            }
        }

        // Seller type
        if (!empty($filters['seller_type'])) {
            $query->where('seller_type', $filters['seller_type']);
        }

        // Delivery method
        if (!empty($filters['delivery_method'])) {
            $query->where('delivery_method', $filters['delivery_method']);
        }

        // Posted within X days
        if (!empty($filters['posted_within'])) {
            $query->where('created_at', '>=', now()->subDays((int) $filters['posted_within']));
        }

        $total = !empty($filters['with_total']) && !$cursor ? (clone $query)->count() : null;

        // A word search with no chosen order: best match first.
        if ($matchIds !== null && empty($filters['sort'])) {
            return self::bestMatchPage($query, $matchIds, $limit, $cursor, $currentUserId) + ['total' => $total];
        }

        // Featured first (must be BEFORE the main sort so it takes priority)
        if (!empty($filters['featured_first'])) {
            // Expired promotion markers are cleared by the hourly marketplace
            // maintenance job. Ordering the indexed timestamp directly avoids
            // the per-request boolean-expression filesort.
            $query->orderByDesc('promoted_until');
        }

        // Sorting
        $sort = $filters['sort'] ?? 'newest';
        match ($sort) {
            // MySQL/MariaDB's native NULL ordering matches the former
            // COALESCE(price, -1) semantics because marketplace prices cannot
            // be negative, while allowing a composite index to satisfy order.
            'price_asc' => $query->orderBy('price', 'asc')->orderBy('id', 'asc'),
            'price_desc' => $query->orderBy('price', 'desc')->orderBy('id', 'desc'),
            'popular' => $query->orderBy('views_count', 'desc')->orderBy('id', 'desc'),
            default => $query->orderBy('id', 'desc'), // newest
        };

        // Cursor pagination
        if ($cursor) {
            self::applySqlCursor($query, $sort, $cursor, ! empty($filters['featured_first']));
        }

        $listings = $query->limit($limit + 1)->get();
        $hasMore = $listings->count() > $limit;
        if ($hasMore) {
            $listings->pop();
        }

        $items = self::formatListingItems($listings, $currentUserId);

        $nextCursor = $hasMore && $listings->isNotEmpty()
            ? self::encodeSqlCursor($listings->last(), $sort, ! empty($filters['featured_first']))
            : null;

        return [
            'items' => $items,
            'cursor' => $nextCursor,
            'has_more' => $hasMore,
            'total' => $total,
        ];
    }

    /** @return list<string> One filter value, a comma list or an array, as a list. */
    private static function filterValues(mixed $value): array
    {
        $values = is_array($value) ? $value : explode(',', (string) $value);

        return array_values(array_filter(
            array_map(static fn ($v): string => is_scalar($v) ? trim((string) $v) : '', $values),
            static fn (string $v): bool => $v !== '',
        ));
    }

    /**
     * One page of a word search, best match first. Items the engine still holds
     * but this member may not see are left out BEFORE the page is cut, so a page
     * is full until the results end.
     *
     * @param Builder<MarketplaceListing> $query
     * @param list<int> $matchIds
     * @return array{items: array, cursor: string|null, has_more: bool}
     */
    private static function bestMatchPage(Builder $query, array $matchIds, int $limit, ?string $cursor, ?int $viewerId): array
    {
        $allowed = (clone $query)->pluck('id')->flip();
        $ids = array_values(array_filter($matchIds, static fn (int $id): bool => $allowed->has($id)));

        // Offset cursor (format: "meili:<offset>")
        $decoded = base64_decode((string) $cursor, true);
        $offset = is_string($decoded) && str_starts_with($decoded, 'meili:') ? max(0, (int) substr($decoded, 6)) : 0;
        $hasMore = count($ids) > $offset + $limit;

        $page = array_slice($ids, $offset, $limit);
        $position = array_flip($page);
        $listings = $page === []
            ? collect()
            : $query->whereIn('id', $page)->get()->sortBy(static fn ($l): int => $position[(int) $l->id]);

        return [
            'items' => self::formatListingItems($listings, $viewerId),
            'cursor' => $hasMore ? base64_encode('meili:' . ($offset + $limit)) : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Cards for one page, with this member's saved marks.
     *
     * @param \Illuminate\Support\Collection<int, MarketplaceListing> $listings
     * @return list<array<string, mixed>>
     */
    private static function formatListingItems(\Illuminate\Support\Collection $listings, ?int $viewerId): array
    {
        $savedIds = $viewerId && $listings->isNotEmpty()
            ? DB::table('marketplace_saved_listings')
                ->where('user_id', $viewerId)
                ->where('tenant_id', TenantContext::getId())
                ->whereIn('marketplace_listing_id', $listings->pluck('id'))
                ->pluck('marketplace_listing_id')
                ->flip()
                ->all()
            : [];

        return $listings->map(static fn ($l) => self::formatListingItem($l, $savedIds, $viewerId))->values()->all();
    }

    private static function applySqlCursor(
        Builder $query,
        string $sort,
        string $cursor,
        bool $featuredFirst = false
    ): void
    {
        $decoded = base64_decode($cursor, true);
        if ($decoded === false || $decoded === '') {
            return;
        }

        $payload = json_decode($decoded, true);
        if (!is_array($payload) || ($payload['sort'] ?? null) !== $sort || !isset($payload['id'])) {
            $legacyId = (int) $decoded;
            if ($legacyId > 0) {
                $query->where('id', $sort === 'price_asc' ? '>' : '<', $legacyId);
            }
            return;
        }

        $id = (int) $payload['id'];
        if ($id <= 0) {
            return;
        }

        if ($featuredFirst && array_key_exists('promoted_until', $payload)) {
            $promotedUntil = is_string($payload['promoted_until'])
                && $payload['promoted_until'] !== ''
                    ? $payload['promoted_until']
                    : null;

            $query->where(function (Builder $promotionCursor) use ($promotedUntil, $sort, $payload, $id): void {
                if ($promotedUntil === null) {
                    $promotionCursor->whereNull('promoted_until')
                        ->where(function (Builder $tie) use ($sort, $payload, $id): void {
                            self::applySortCursorPayload($tie, $sort, $payload, $id);
                        });
                    return;
                }

                $promotionCursor->where('promoted_until', '<', $promotedUntil)
                    ->orWhereNull('promoted_until')
                    ->orWhere(function (Builder $tie) use ($promotedUntil, $sort, $payload, $id): void {
                        $tie->where('promoted_until', $promotedUntil)
                            ->where(function (Builder $secondaryTie) use ($sort, $payload, $id): void {
                                self::applySortCursorPayload($secondaryTie, $sort, $payload, $id);
                            });
                    });
            });
            return;
        }

        self::applySortCursorPayload($query, $sort, $payload, $id);
    }

    /** @param array<string,mixed> $payload */
    private static function applySortCursorPayload(
        Builder $query,
        string $sort,
        array $payload,
        int $id
    ): void {

        if ($sort === 'price_asc' || $sort === 'price_desc') {
            $price = is_numeric($payload['value'] ?? null)
                ? (float) $payload['value']
                : null;

            if ($sort === 'price_asc') {
                $query->where(function (Builder $q) use ($price, $id): void {
                    if ($price === null) {
                        $q->where(static function (Builder $nullTie) use ($id): void {
                            $nullTie->whereNull('price')->where('id', '>', $id);
                        })->orWhereNotNull('price');
                        return;
                    }

                    $q->where('price', '>', $price)
                        ->orWhere(static function (Builder $tie) use ($price, $id): void {
                            $tie->where('price', $price)->where('id', '>', $id);
                        });
                });
                return;
            }

            $query->where(function (Builder $q) use ($price, $id): void {
                if ($price === null) {
                    $q->whereNull('price')->where('id', '<', $id);
                    return;
                }

                $q->where('price', '<', $price)
                    ->orWhere(static function (Builder $tie) use ($price, $id): void {
                        $tie->where('price', $price)->where('id', '<', $id);
                    })
                    ->orWhereNull('price');
            });
            return;
        }

        if ($sort === 'popular') {
            $views = (int) ($payload['value'] ?? 0);
            $query->where(function (Builder $q) use ($views, $id) {
                $q->where('views_count', '<', $views)
                    ->orWhere(function (Builder $tie) use ($views, $id) {
                        $tie->where('views_count', $views)
                            ->where('id', '<', $id);
                    });
            });
            return;
        }

        $query->where('id', '<', $id);
    }

    private static function encodeSqlCursor(
        MarketplaceListing $listing,
        string $sort,
        bool $featuredFirst = false
    ): string
    {
        $value = match ($sort) {
            'price_asc', 'price_desc' => $listing->price !== null ? (float) $listing->price : null,
            'popular' => (int) ($listing->views_count ?? 0),
            default => (int) $listing->id,
        };

        $payload = [
            'sort' => $sort,
            'value' => $value,
            'id' => (int) $listing->id,
        ];
        if ($featuredFirst) {
            $payload['promoted_until'] = $listing->promoted_until?->format('Y-m-d H:i:s.u');
        }

        return base64_encode(json_encode($payload, JSON_THROW_ON_ERROR));
    }

    /**
     * Get a single marketplace listing by ID.
     */
    public static function getById(int $id, ?int $currentUserId = null): ?array
    {
        $query = self::listingDetailQuery();
        self::applyPublicVisibility($query, $currentUserId);
        $listing = $query->find($id);

        return self::formatLoadedListingDetail($listing, $id, $currentUserId);
    }

    /**
     * Owner-only preview used after create/update/renew operations. This is kept
     * separate from getById() so ordinary detail lookups cannot reveal drafts,
     * pending moderation records, suspended listings, or removed listings.
     */
    public static function getByIdForOwner(int $id, int $ownerId): ?array
    {
        $listing = self::listingDetailQuery()
            ->where('user_id', $ownerId)
            ->find($id);

        return self::formatLoadedListingDetail($listing, $id, $ownerId);
    }

    /**
     * Permit only the buyer named on an accepted offer to inspect its reserved
     * listing during checkout. This deliberately does not broaden ordinary
     * public visibility for reserved or otherwise unpublished listings.
     */
    public static function getByIdForAcceptedOfferBuyer(int $id, int $buyerId, int $offerId): ?array
    {
        $tenantId = (int) TenantContext::getId();
        $authorized = MarketplaceOffer::withoutGlobalScopes()
            ->where('tenant_id', $tenantId)
            ->whereKey($offerId)
            ->where('marketplace_listing_id', $id)
            ->where('buyer_id', $buyerId)
            ->where('status', 'accepted')
            ->exists();
        if (! $authorized) {
            return null;
        }

        $listing = self::listingDetailQuery()
            ->where('tenant_id', $tenantId)
            ->whereKey($id)
            ->where('status', 'reserved')
            ->where('moderation_status', 'approved')
            ->first();

        return self::formatLoadedListingDetail($listing, $id, $buyerId);
    }

    private static function listingDetailQuery(): Builder
    {
        return MarketplaceListing::query()
            ->with([
                'user:id,first_name,last_name,profile_type,organization_name,avatar_url,is_verified,created_at',
                'category:id,name,slug,icon',
                'images' => fn ($q) => $q->orderBy('sort_order'),
            ]);
    }

    private static function formatLoadedListingDetail(
        ?MarketplaceListing $listing,
        int $id,
        ?int $currentUserId
    ): ?array {
        if (!$listing) {
            return null;
        }

        $isSaved = false;
        if ($currentUserId) {
            $isSaved = MarketplaceSavedListing::where('user_id', $currentUserId)
                ->where('marketplace_listing_id', $id)
                ->exists();
        }

        return self::formatListingDetail($listing, $isSaved, $currentUserId);
    }

    /**
     * Get nearby marketplace listings using haversine distance.
     *
     * The distance and the radius are measured to the position ROUNDED as members
     * are shown it (about 1 km), like UserService::getNearby() (F-082): the caller
     * chooses the centre, so exact distances from a few centres would find a
     * seller's home (F-746).
     *
     * @param array{search?: string, category_id?: mixed} $filters
     */
    public static function getNearby(
        float $lat,
        float $lng,
        float $radiusKm = 25,
        int $limit = 20,
        array $filters = [],
        ?int $viewerId = null
    ): array
    {
        $d = MemberProfileVisibility::PUBLIC_COORDINATE_DECIMALS;
        $query = MarketplaceListing::query()
            ->with([
                'user:id,first_name,last_name,profile_type,organization_name,avatar_url,is_verified',
                'category:id,name,slug,icon',
                'images' => fn ($q) => $q->orderByDesc('is_primary')->orderBy('sort_order')->limit(1),
            ])
            ->withCount('images')
            // 1 km wider than asked: rounding can move an item that far.
            ->withinRadiusBoundingBox($lat, $lng, $radiusKm + 1)
            ->select('marketplace_listings.*')
            ->selectRaw("(
                6371 * acos(LEAST(1, GREATEST(-1,
                    cos(radians(?)) * cos(radians(ROUND(latitude, {$d}))) *
                    cos(radians(ROUND(longitude, {$d})) - radians(?)) +
                    sin(radians(?)) * sin(radians(ROUND(latitude, {$d})))
                )))
            ) AS distance_km", [$lat, $lng, $lat])
            ->having('distance_km', '<=', $radiusKm)
            ->orderBy('distance_km')
            ->limit($limit);

        if (($search = trim((string) ($filters['search'] ?? ''))) !== '') {
            $like = '%' . addcslashes($search, '%_\\') . '%';
            $query->where(static function (Builder $searchQuery) use ($like): void {
                $searchQuery->where('title', 'like', $like)
                    ->orWhere('description', 'like', $like);
            });
        }
        if (($categoryId = filter_var($filters['category_id'] ?? null, FILTER_VALIDATE_INT)) !== false
            && $categoryId > 0) {
            $query->where('category_id', $categoryId);
        }

        self::applyPublicVisibility($query, $viewerId);
        $listings = $query->get();
        $items = self::formatListingItems($listings, $viewerId);

        return $listings->map(static fn ($l, $i): array => $items[$i] + [
            // Map pins need coordinates, but exact seller/profile coordinates
            // must never leave the API.
            'latitude' => round((float) $l->latitude, $d),
            'longitude' => round((float) $l->longitude, $d),
            'distance_km' => round((float) $l->distance_km, 1),
        ])->all();
    }

    // -----------------------------------------------------------------
    //  Write
    // -----------------------------------------------------------------

    /**
     * Create a new marketplace listing.
     */
    public static function create(int $userId, array $data): MarketplaceListing
    {
        $data = self::normalizePricingInput($data);
        self::assertListingPolicy($data);
        self::ensureCategoryAvailable($data['category_id'] ?? null);

        self::assertSellerCanPublish($userId);

        // Serialize quota check + insert per seller. A plain count-then-save
        // allows two concurrent requests to exceed the tenant limit.
        $tenantId = (int) TenantContext::getId();
        $listing = Cache::lock("marketplace-listing-quota:{$tenantId}:{$userId}", 15)
            ->block(10, static function () use ($userId, $tenantId, $data): MarketplaceListing {
                $maxListings = MarketplaceConfigurationService::maxActiveListings();
                if ($maxListings > 0) {
                    $activeCount = MarketplaceListing::where('user_id', $userId)
                        ->where('status', 'active')
                        ->count();
                    if ($activeCount >= $maxListings) {
                        throw new \InvalidArgumentException(__('api.marketplace_active_listing_limit', ['max' => $maxListings]));
                    }
                }

                $listing = new MarketplaceListing();
                $listing->tenant_id = $tenantId;
                $listing->user_id = $userId;
                $listing->title = $data['title'];
                $listing->description = $data['description'];
                $listing->tagline = $data['tagline'] ?? null;
                $listing->price = $data['price'] ?? null;
                $listing->price_currency = $data['price_currency'] ?? strtoupper(TenantContext::getCurrency());
                $listing->price_type = $data['price_type'] ?? 'fixed';
                $listing->time_credit_price = $data['time_credit_price'] ?? null;
                $listing->loan_terms = $data['loan_terms'] ?? null;
                $listing->category_id = $data['category_id'] ?? null;
                $listing->condition = $data['condition'] ?? null;
                $listing->quantity = $data['quantity'] ?? 1;
                if (array_key_exists('inventory_count', $data)) {
                    $listing->inventory_count = $data['inventory_count'];
                }
                if (array_key_exists('low_stock_threshold', $data)) {
                    $listing->low_stock_threshold = $data['low_stock_threshold'];
                }
                if (array_key_exists('is_oversold_protected', $data)) {
                    $listing->is_oversold_protected = (bool) $data['is_oversold_protected'];
                }
                $listing->location = $data['location'] ?? null;
                $listing->latitude = $data['latitude'] ?? null;
                $listing->longitude = $data['longitude'] ?? null;
                $listing->shipping_available = $data['shipping_available'] ?? false;
                $listing->local_pickup = $data['local_pickup'] ?? true;
                $listing->delivery_method = $data['delivery_method'] ?? 'pickup';
                $listing->seller_type = $data['seller_type'] ?? 'private';
                $listing->status = $data['status'] ?? 'active';
                $listing->moderation_status = MarketplaceConfigurationService::moderationEnabled()
                    ? 'pending'
                    : 'approved';
                $listing->template_data = $data['template_data'] ?? null;
                $durationDays = (int) ($data['duration_days'] ?? MarketplaceConfigurationService::listingDurationDays());
                $listing->expires_at = now()->addDays($durationDays);
                $listing->save();

                return $listing;
            });

        // Geocode if location provided but no coordinates
        if ($listing->location && !$listing->latitude) {
            self::geocodeListing($listing);
        }

        // Pending or draft content must never enter the public search index.
        if ($listing->status === 'active' && $listing->moderation_status === 'approved') {
            SearchService::indexMarketplaceListing($listing);
        } else {
            SearchService::removeMarketplaceListing($listing->id);
        }

        return $listing;
    }

    /**
     * Create once across response loss and concurrent retries.
     *
     * @return array{listing: MarketplaceListing|null, replayed: bool, conflict: bool}
     */
    public static function createWithReceipt(int $userId, array $data, ?string $idempotencyKey): array
    {
        if ($idempotencyKey === null || trim($idempotencyKey) === '') {
            MarketplaceSellerService::getOrCreateProfile($userId);
            return ['listing' => self::create($userId, $data), 'replayed' => false, 'conflict' => false];
        }

        $tenantId = (int) TenantContext::getId();
        $keyHash = hash('sha256', trim($idempotencyKey));
        $requestHash = hash('sha256', json_encode(self::canonicalReceiptData($data), JSON_THROW_ON_ERROR));

        return DB::transaction(static function () use ($userId, $data, $tenantId, $keyHash, $requestHash): array {
            DB::table('users')
                ->where('tenant_id', $tenantId)
                ->where('id', $userId)
                ->lockForUpdate()
                ->exists();

            $receipt = DB::table('marketplace_listing_creation_receipts')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $userId)
                ->where('idempotency_key_hash', $keyHash)
                ->first();
            if ($receipt) {
                if (!hash_equals((string) $receipt->request_hash, $requestHash)) {
                    return ['listing' => null, 'replayed' => true, 'conflict' => true];
                }
                return [
                    'listing' => MarketplaceListing::query()
                        ->where('tenant_id', $tenantId)
                        ->where('user_id', $userId)
                        ->find((int) $receipt->marketplace_listing_id),
                    'replayed' => true,
                    'conflict' => false,
                ];
            }

            MarketplaceSellerService::getOrCreateProfile($userId);
            $listing = self::create($userId, $data);
            DB::table('marketplace_listing_creation_receipts')->insert([
                'tenant_id' => $tenantId,
                'user_id' => $userId,
                'idempotency_key_hash' => $keyHash,
                'request_hash' => $requestHash,
                'marketplace_listing_id' => $listing->id,
                'created_at' => now(),
            ]);

            return ['listing' => $listing, 'replayed' => false, 'conflict' => false];
        });
    }

    private static function canonicalReceiptData(array $data): array
    {
        foreach ($data as $key => $value) {
            if (is_array($value)) {
                $data[$key] = self::canonicalReceiptData($value);
            }
        }
        if (!array_is_list($data)) {
            ksort($data);
        }
        return $data;
    }

    /**
     * Update an existing marketplace listing.
     */
    public static function update(MarketplaceListing $listing, array $data): MarketplaceListing
    {
        $previousStatus = (string) $listing->status;
        if (($data['status'] ?? null) === null) {
            unset($data['status']);
        }
        // Saving a corrected rejected item sends it for approval again, unless
        // the seller asks to keep it as a draft.
        if ($data !== [] && $previousStatus === 'draft' && $listing->moderation_status === 'rejected') {
            $data['status'] ??= 'active';
        }
        if ($previousStatus === 'removed') {
            throw new \InvalidArgumentException(self::statusRefusal($previousStatus));
        }

        // A form opened before the item was claimed still says "no stock number".
        // Saving that would leave nothing to put back when the claim is cancelled.
        if ($previousStatus === 'sold' && ($data['inventory_count'] ?? null) === null) {
            unset($data['inventory_count']);
        }

        $data = self::normalizePricingInput($data, $listing);
        self::assertListingPolicy($data, $listing);
        if (array_key_exists('status', $data)) {
            if (! in_array($previousStatus, ['active', 'draft'], true)) {
                throw new \InvalidArgumentException(self::statusRefusal($previousStatus));
            }
            if ((string) $data['status'] === 'active') {
                self::assertSellerCanPublish((int) $listing->user_id);
            }
        }
        if (array_key_exists('category_id', $data)) {
            self::ensureCategoryAvailable($data['category_id']);
        }

        $fillable = [
            'title', 'description', 'tagline', 'price', 'price_currency',
            'price_type', 'time_credit_price', 'loan_terms', 'category_id', 'condition',
            'quantity', 'inventory_count', 'low_stock_threshold', 'is_oversold_protected',
            'location', 'latitude', 'longitude',
            'shipping_available', 'local_pickup', 'delivery_method',
            'seller_type', 'status', 'template_data',
        ];

        $previousPlace = [trim((string) $listing->location), $listing->latitude, $listing->longitude];
        foreach ($fillable as $field) {
            if (array_key_exists($field, $data)) {
                $listing->{$field} = $data[$field];
            }
        }
        self::dropOutdatedPosition($listing, $previousPlace);

        $moderatedFields = [
            'title',
            'description',
            'tagline',
            'price',
            'price_currency',
            'price_type',
            'time_credit_price',
            'loan_terms',
            'category_id',
            'condition',
            'quantity',
            'template_data',
        ];
        $requiresRemoderation = $listing->moderation_status === 'approved'
            && MarketplaceConfigurationService::moderationEnabled()
            && $listing->isDirty($moderatedFields);
        if ($requiresRemoderation) {
            $listing->moderation_status = 'pending';
            $listing->moderation_notes = null;
            $listing->moderated_by = null;
            $listing->moderated_at = null;
        }
        if ($previousStatus === 'draft' && $listing->status === 'active') {
            self::prepareToPublish($listing);
        }

        $listing->save();

        // Look the place up again when it has no position (new or changed text)
        if (array_key_exists('location', $data) && $listing->latitude === null) {
            self::geocodeListing($listing);
        }

        // Pending content must leave public search until an administrator
        // approves the material changes.
        if ($listing->status === 'active' && $listing->moderation_status === 'approved') {
            SearchService::indexMarketplaceListing($listing);
        } else {
            SearchService::removeMarketplaceListing($listing->id);
        }

        return $listing;
    }

    /**
     * A position belongs to the place text it was found from. When the text
     * changes but the same position is sent back with it (a form that only
     * echoes what it loaded), or the text is emptied, the position goes: the item
     * would otherwise stay on the map at the old place.
     *
     * @param array{0: string, 1: float|null, 2: float|null} $previousPlace
     */
    private static function dropOutdatedPosition(MarketplaceListing $listing, array $previousPlace): void
    {
        [$text, $latitude, $longitude] = $previousPlace;
        $newText = trim((string) $listing->location);
        if ($newText === $text) {
            return;
        }

        $samePosition = $listing->latitude === null || $listing->longitude === null
            || ($latitude !== null && $longitude !== null
                && abs($listing->latitude - $latitude) < 0.000001
                && abs($listing->longitude - $longitude) < 0.000001);
        if ($newText === '' || $samePosition) {
            $listing->latitude = null;
            $listing->longitude = null;
        }
    }

    /**
     * What a draft needs before it goes on show: a rejected item goes back into
     * the approval queue, and one whose time ran out gets a new end date.
     *
     * An administrator said no to a rejected item, so one has to say yes, also in
     * a community that does not check new items: its seller could otherwise put it
     * straight back on show.
     */
    private static function prepareToPublish(MarketplaceListing $listing): void
    {
        if ($listing->moderation_status === 'rejected') {
            $listing->moderation_status = 'pending';
            $listing->moderation_notes = null;
            $listing->moderated_by = null;
            $listing->moderated_at = null;
        }
        if ($listing->expires_at === null || $listing->expires_at->isPast()) {
            $listing->expires_at = now()->addDays(MarketplaceConfigurationService::listingDurationDays());
        }
    }

    /** Why an item in this state cannot be changed that way, and what to do instead. */
    private static function statusRefusal(string $status): string
    {
        return match ($status) {
            'expired' => __('api.marketplace_item_expired_renew_first'),
            'sold' => __('api.marketplace_item_gone_locked'),
            'reserved' => __('api.marketplace_item_reserved_locked'),
            'removed' => __('api.marketplace_item_removed_locked'),
            default => __('api.marketplace_item_already_on_show'),
        };
    }

    /**
     * The seller says the item has gone (given away or sold in person): it ends
     * as sold, open offers end, and the people who made them are told.
     *
     * @throws \InvalidArgumentException when the item is not on show or reserved
     * @throws \DomainException ORDER_UNFINISHED while an order for it is open
     */
    public static function markGone(MarketplaceListing $listing): MarketplaceListing
    {
        $tenantId = (int) $listing->tenant_id;
        [$listing, $endedBuyerIds, $acceptedBuyerIds] = DB::transaction(static function () use ($listing, $tenantId): array {
            $locked = MarketplaceListing::query()->whereKey($listing->id)->lockForUpdate()->firstOrFail();
            if (! in_array((string) $locked->status, ['active', 'reserved'], true)) {
                throw new \InvalidArgumentException(__('api.marketplace_item_not_on_show'));
            }

            $hasOpenOrder = DB::table('marketplace_orders')
                ->where('tenant_id', $tenantId)
                ->where('marketplace_listing_id', $locked->id)
                ->whereIn('status', ['pending_payment', 'paid', 'shipped', 'delivered', 'disputed'])
                ->exists();
            if ($hasOpenOrder) {
                throw new \DomainException('ORDER_UNFINISHED');
            }

            // No stock number: a later refund of an earlier order has nothing to
            // add to, so it cannot put an item its owner ended back on show.
            $locked->status = 'sold';
            $locked->inventory_count = null;
            $locked->save();

            // An offer that already became an order is a record of that sale.
            $openOffers = MarketplaceOffer::query()
                ->where('tenant_id', $tenantId)
                ->where('marketplace_listing_id', $locked->id)
                ->whereIn('status', ['pending', 'countered', 'accepted'])
                ->whereNotExists(static function ($order): void {
                    $order->selectRaw('1')
                        ->from('marketplace_orders')
                        ->whereColumn('marketplace_orders.marketplace_offer_id', 'marketplace_offers.id')
                        ->where('marketplace_orders.status', '!=', 'cancelled');
                })
                ->lockForUpdate()
                ->get(['id', 'buyer_id', 'status']);
            // Paid in person, the accepted offer IS the sale: it stays accepted. Its deadline ends
            // now, so that it is worth nothing should the owner put the same item back on show.
            [$accepted, $ended] = $openOffers->partition(static fn (MarketplaceOffer $offer): bool => $offer->status === 'accepted');
            foreach ([[$accepted, ['expires_at' => now()]], [$ended, ['status' => 'declined']]] as [$offers, $change]) {
                MarketplaceOffer::query()
                    ->where('tenant_id', $tenantId)
                    ->whereIn('id', $offers->pluck('id'))
                    ->update($change);
            }
            $buyers = static fn ($offers): array => $offers->pluck('buyer_id')->map(static fn ($id): int => (int) $id)->unique()->all();

            return [$locked, $buyers($ended), $buyers($accepted)];
        });

        SearchService::removeMarketplaceListing($listing->id);
        self::tellBuyersItemHasGone($listing, $endedBuyerIds, 'item_gone');
        self::tellBuyersItemHasGone($listing, $acceptedBuyerIds, 'item_gone_accepted');

        return $listing;
    }

    /** @param array<int, int> $buyerIds */
    private static function tellBuyersItemHasGone(MarketplaceListing $listing, array $buyerIds, string $wording): void
    {
        $buyers = User::query()
            ->where('tenant_id', $listing->tenant_id)
            ->whereIn('id', $buyerIds)
            ->get(['id', 'tenant_id', 'preferred_language']);

        foreach ($buyers as $buyer) {
            try {
                LocaleContext::withLocale($buyer, static fn () => Notification::create([
                    'tenant_id' => $listing->tenant_id,
                    'user_id' => $buyer->id,
                    'message' => __("notifications.marketplace.{$wording}", ['title' => $listing->title]),
                    'link' => '/marketplace/offers?tab=sent',
                    'type' => 'marketplace_offer',
                    'created_at' => now(),
                ]));
            } catch (\Throwable $e) {
                // The item is already marked as gone; a failed notice must not undo it.
                Log::warning('Marketplace item-gone notice failed', [
                    'listing_id' => $listing->id,
                    'user_id' => $buyer->id,
                    'error' => $e->getMessage(),
                ]);
            }
        }
    }

    /**
     * Soft-remove a marketplace listing.
     */
    public static function remove(MarketplaceListing $listing): void
    {
        // A removed listing cannot be brought back by its seller, so its video
        // file goes too rather than staying reachable at its address (F-679).
        $videoUrl = $listing->video_url;
        $listing->status = 'removed';
        if (is_string($videoUrl) && $videoUrl !== '') {
            $listing->video_url = null;
        }
        $listing->save();
        if (is_string($videoUrl) && $videoUrl !== '') {
            self::deleteStoredVideo($videoUrl, (int) $listing->tenant_id);
        }

        // Remove from Meilisearch index (non-blocking, best-effort)
        SearchService::removeMarketplaceListing($listing->id);
    }

    /**
     * Renew an expired listing.
     */
    public static function renew(MarketplaceListing $listing, int $durationDays = 30): MarketplaceListing
    {
        self::assertSellerCanPublish((int) $listing->user_id);
        if (! in_array((string) $listing->status, ['active', 'draft', 'expired'], true)) {
            throw new \InvalidArgumentException(self::statusRefusal((string) $listing->status));
        }
        $listing->status = 'active';
        self::prepareToPublish($listing);
        $listing->expires_at = now()->addDays($durationDays);
        $listing->renewed_at = now();
        $listing->renewal_count = ($listing->renewal_count ?? 0) + 1;
        $listing->save();

        // Renewal does not bypass moderation.
        if ($listing->moderation_status === 'approved') {
            SearchService::indexMarketplaceListing($listing);
        } else {
            SearchService::removeMarketplaceListing($listing->id);
        }

        return $listing;
    }

    /** Publish a seller draft without altering renewal accounting. */
    public static function activate(MarketplaceListing $listing): MarketplaceListing
    {
        self::assertSellerCanPublish((int) $listing->user_id);
        if ((string) $listing->status !== 'draft') {
            throw new \InvalidArgumentException(self::statusRefusal((string) $listing->status));
        }

        $listing->status = 'active';
        self::prepareToPublish($listing);
        $listing->save();

        if ($listing->moderation_status === 'approved') {
            SearchService::indexMarketplaceListing($listing);
        } else {
            SearchService::removeMarketplaceListing($listing->id);
        }

        return $listing;
    }

    // -----------------------------------------------------------------
    //  Images
    // -----------------------------------------------------------------

    /**
     * Add images to a marketplace listing.
     *
     * @param MarketplaceListing $listing
     * @param array<array{url: string, thumbnail_url?: string|null, alt_text?: string|null}> $images
     * @return bool true when the change sent the item back for approval
     */
    public static function addImages(MarketplaceListing $listing, array $images): bool
    {
        $maxSort = MarketplaceImage::where('marketplace_listing_id', $listing->id)->max('sort_order') ?? -1;

        foreach ($images as $i => $img) {
            MarketplaceImage::create([
                'tenant_id' => $listing->tenant_id,
                'marketplace_listing_id' => $listing->id,
                'image_url' => $img['url'],
                'thumbnail_url' => $img['thumbnail_url'] ?? null,
                'alt_text' => $img['alt_text'] ?? null,
                'sort_order' => $maxSort + $i + 1,
                'is_primary' => $maxSort < 0 && $i === 0,
            ]);
        }

        return self::markPendingForModeration($listing);
    }

    /**
     * A photo description is plain words, read aloud by screen readers: strip
     * markup, collapse whitespace, and store NULL for an empty box so the pages
     * fall back to their own wording ("Photo 1 for …"). Same rule as
     * ListingService's listings.image_alt.
     */
    public static function cleanAltText(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }
        $text = trim((string) preg_replace('/\s+/u', ' ', \App\Helpers\HtmlSanitizer::toPlainText($value)));

        return $text === '' ? null : mb_substr($text, 0, 255);
    }

    /**
     * Describe (or clear the description of) existing photos of one listing.
     *
     * Every id must be a photo of THIS listing: the caller has already proved it
     * owns the listing, and that proof must not reach a photo on another one.
     *
     * @param array<int|string, mixed> $altTexts photo id => description (empty clears)
     * @throws \InvalidArgumentException when an id is not one of this listing's photos
     */
    public static function setImageAltTexts(MarketplaceListing $listing, array $altTexts): void
    {
        $wanted = [];
        foreach ($altTexts as $imageId => $text) {
            if (! is_int($imageId) && ! (is_string($imageId) && ctype_digit($imageId))) {
                throw new \InvalidArgumentException(__('api_controllers_2.marketplace_listing.image_not_found'));
            }
            $wanted[(int) $imageId] = self::cleanAltText($text);
        }
        if ($wanted === []) {
            return;
        }

        $images = MarketplaceImage::query()
            ->where('marketplace_listing_id', $listing->id)
            ->where('tenant_id', $listing->tenant_id)
            ->whereIn('id', array_keys($wanted))
            ->lockForUpdate()
            ->get();
        if ($images->count() !== count($wanted)) {
            throw new \InvalidArgumentException(__('api_controllers_2.marketplace_listing.image_not_found'));
        }

        foreach ($images as $image) {
            $image->alt_text = $wanted[(int) $image->id];
            $image->save();
        }
    }

    /**
     * Reorder images for a listing.
     *
     * @param MarketplaceListing $listing
     * @param int[] $imageIds Ordered array of image IDs
     */
    public static function reorderImages(MarketplaceListing $listing, array $imageIds): void
    {
        $requestedIds = array_values(array_map('intval', $imageIds));
        $currentIds = MarketplaceImage::query()
            ->where('marketplace_listing_id', $listing->id)
            ->pluck('id')
            ->map(static fn ($id): int => (int) $id)
            ->all();
        $requestedSet = $requestedIds;
        $currentSet = $currentIds;
        sort($requestedSet);
        sort($currentSet);
        if (count($requestedIds) !== count(array_unique($requestedIds))
            || $requestedSet !== $currentSet) {
            throw new \InvalidArgumentException(__('api.validation_failed'));
        }

        DB::transaction(static function () use ($listing, $requestedIds): void {
            MarketplaceImage::query()
                ->where('marketplace_listing_id', $listing->id)
                ->update(['is_primary' => false]);
            foreach ($requestedIds as $order => $imageId) {
                MarketplaceImage::query()
                    ->whereKey($imageId)
                    ->where('marketplace_listing_id', $listing->id)
                    ->update([
                        'sort_order' => $order,
                        'is_primary' => $order === 0,
                    ]);
            }
        });
    }

    /**
     * Delete an image from a listing.
     */
    public static function deleteImage(MarketplaceListing $listing, int $imageId): bool
    {
        $deleted = DB::transaction(static function () use ($listing, $imageId): bool {
            $image = MarketplaceImage::query()
                ->whereKey($imageId)
                ->where('marketplace_listing_id', $listing->id)
                ->lockForUpdate()
                ->first();
            if ($image === null) {
                return false;
            }

            $wasPrimary = (bool) $image->is_primary;
            $image->delete();
            if ($wasPrimary) {
                $replacement = MarketplaceImage::query()
                    ->where('marketplace_listing_id', $listing->id)
                    ->orderBy('sort_order')
                    ->orderBy('id')
                    ->lockForUpdate()
                    ->first();
                if ($replacement !== null) {
                    $replacement->is_primary = true;
                    $replacement->save();
                }
            }

            return true;
        });

        if ($deleted) {
            self::markPendingForModeration($listing);
        }

        return $deleted;
    }

    // -----------------------------------------------------------------
    //  Stored media files
    // -----------------------------------------------------------------

    /**
     * The public-disk files behind one listing photo that this platform stored:
     * the photo itself, its thumbnail and its sized copies (ImageUploadService
     * writes all three from one random base name). Anything else — a photo
     * hosted elsewhere, a path outside this community's marketplace folder, an
     * unexpected name — yields nothing, so a caller can never be steered into
     * deleting a file that is not the advert's own.
     *
     * @return list<string> paths relative to the public disk root
     */
    public static function storedImageFiles(?string $imageUrl, int $tenantId): array
    {
        $relative = self::publicDiskPath($imageUrl);
        $dir = 'tenant_' . $tenantId . '/marketplace/';
        if ($relative === null || $tenantId <= 0 || !str_starts_with($relative, $dir)) {
            return [];
        }
        $name = substr($relative, strlen($dir));
        if (preg_match('/^([A-Za-z0-9][A-Za-z0-9_-]*)\.(?:jpe?g|png|gif|webp)$/i', $name, $m) !== 1) {
            return [];
        }

        $files = [$relative];
        $disk = \Illuminate\Support\Facades\Storage::disk('public');
        foreach (['thumbnails', 'variants'] as $derived) {
            $found = glob($disk->path($dir . $derived) . '/' . $m[1] . '-*') ?: [];
            foreach ($found as $absolute) {
                $files[] = $dir . $derived . '/' . basename($absolute);
            }
        }

        return $files;
    }

    /**
     * Delete the stored files behind one listing photo. Best effort: a file
     * that cannot be removed is logged, never thrown.
     */
    public static function deleteStoredImageFiles(?string $imageUrl, int $tenantId): void
    {
        $disk = \Illuminate\Support\Facades\Storage::disk('public');
        foreach (self::storedImageFiles($imageUrl, $tenantId) as $path) {
            try {
                if ($disk->exists($path) && !$disk->delete($path)) {
                    \Illuminate\Support\Facades\Log::warning('Marketplace photo file not removed', ['path' => $path]);
                }
            } catch (\Throwable $e) {
                \Illuminate\Support\Facades\Log::warning('Marketplace photo file not removed', ['path' => $path, 'error' => $e->getMessage()]);
            }
        }
    }

    /**
     * The public-disk path of a listing video this platform stored (by
     * MarketplaceListingController::uploadVideo, in this community's video
     * folder), or null for anything else.
     */
    public static function storedVideoPath(?string $videoUrl, int $tenantId): ?string
    {
        $relative = self::publicDiskPath($videoUrl);
        $dir = 'uploads/marketplace/videos/' . $tenantId . '/';
        if ($relative === null || $tenantId <= 0 || !str_starts_with($relative, $dir)) {
            return null;
        }

        return preg_match('/^[A-Za-z0-9][A-Za-z0-9_.-]*\.(?:mp4|webm|mov)$/i', substr($relative, strlen($dir))) === 1
            ? $relative
            : null;
    }

    /**
     * Delete a stored listing video. Best effort: returns false (and logs) when
     * the file could not be removed; a URL that is not a stored video is left
     * alone and reported as nothing to do (true).
     */
    public static function deleteStoredVideo(?string $videoUrl, int $tenantId): bool
    {
        $path = self::storedVideoPath($videoUrl, $tenantId);
        if ($path === null) {
            return true;
        }

        try {
            $disk = \Illuminate\Support\Facades\Storage::disk('public');

            return !$disk->exists($path) || $disk->delete($path);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning('Marketplace video file not removed', ['path' => $path, 'error' => $e->getMessage()]);

            return false;
        }
    }

    /**
     * Turn a stored /storage/... address (absolute or root-relative) into a
     * path relative to the public disk, refusing anything with a traversal or
     * an odd byte in it.
     */
    private static function publicDiskPath(?string $url): ?string
    {
        if ($url === null || $url === '') {
            return null;
        }
        $path = parse_url($url, PHP_URL_PATH);
        if (!is_string($path) || !str_starts_with($path, '/storage/')) {
            return null;
        }
        $relative = substr($path, strlen('/storage/'));
        if ($relative === '' || str_contains($relative, '..') || str_contains($relative, '\\')
            || str_contains($relative, "\0") || str_contains($relative, '//')) {
            return null;
        }

        return $relative;
    }

    /**
     * Return an approved listing to moderation after its public media changes.
     */
    public static function markPendingForModeration(MarketplaceListing $listing): bool
    {
        if ($listing->moderation_status !== 'approved'
            || !MarketplaceConfigurationService::moderationEnabled()) {
            return false;
        }

        $listing->moderation_status = 'pending';
        $listing->moderation_notes = null;
        $listing->moderated_by = null;
        $listing->moderated_at = null;
        $listing->save();
        SearchService::removeMarketplaceListing($listing->id);

        return true;
    }

    // -----------------------------------------------------------------
    //  Saved / Favorites
    // -----------------------------------------------------------------

    /**
     * Save/bookmark a listing for a user.
     */
    public static function saveListing(int $userId, int $listingId): void
    {
        // Validate the listing belongs to the current tenant (HasTenantScope returns null if cross-tenant)
        if (!MarketplaceListing::find($listingId)) {
            return;
        }

        $saved = MarketplaceSavedListing::firstOrCreate([
            'tenant_id' => TenantContext::getId(),
            'user_id' => $userId,
            'marketplace_listing_id' => $listingId,
        ]);

        if ($saved->wasRecentlyCreated) {
            MarketplaceListing::where('id', $listingId)->increment('saves_count');
        }
    }

    /**
     * Unsave/unbookmark a listing.
     */
    public static function unsaveListing(int $userId, int $listingId): void
    {
        $deleted = MarketplaceSavedListing::where('user_id', $userId)
            ->where('marketplace_listing_id', $listingId)
            ->delete();

        if ($deleted) {
            MarketplaceListing::where('id', $listingId)->update([
                'saves_count' => DB::raw('GREATEST(saves_count - 1, 0)'),
            ]);
        }
    }

    /**
     * The items a member has saved, newest save first.
     *
     * With $includeUnavailable, saved items that have since been sold, reserved
     * or run out stay in the list with `is_available: false`. Items taken down by
     * a moderator or the seller, and items hidden by a block or by the
     * seller's privacy setting, are never listed.
     */
    public static function getSavedListings(
        int $userId,
        int $limit = 20,
        ?string $cursor = null,
        bool $includeUnavailable = false
    ): array {
        $shown = MarketplaceListing::query();
        if ($includeUnavailable) {
            self::applyReadableBy($shown->whereIn('status', ['active', 'sold', 'reserved', 'expired']), $userId);
        } else {
            self::applyPublicVisibility($shown, $userId);
        }

        $query = MarketplaceSavedListing::query()
            ->where('user_id', $userId)
            ->whereIn('marketplace_listing_id', $shown->select('marketplace_listings.id'))
            ->orderBy('id', 'desc');

        if ($cursor) {
            $query->where('id', '<', (int) base64_decode($cursor, true));
        }

        $saved = $query->limit($limit + 1)->get();
        $hasMore = $saved->count() > $limit;
        if ($hasMore) {
            $saved->pop();
        }

        $listings = MarketplaceListing::query()
            ->with([
                'user:id,first_name,last_name,profile_type,organization_name,avatar_url,is_verified',
                'category:id,name,slug,icon',
                'images' => fn ($q) => $q->orderByDesc('is_primary')->orderBy('sort_order')->limit(1),
            ])
            ->withCount('images')
            ->whereIn('id', $saved->pluck('marketplace_listing_id'))
            ->get()
            ->keyBy('id');
        $items = self::formatListingItems(
            $saved->map(static fn ($s) => $listings->get($s->marketplace_listing_id))->filter()->toBase(),
            $userId,
        );

        return [
            'items' => $items,
            'cursor' => $hasMore && $saved->isNotEmpty() ? base64_encode((string) $saved->last()->id) : null,
            'has_more' => $hasMore,
        ];
    }

    // -----------------------------------------------------------------
    //  Analytics
    // -----------------------------------------------------------------

    /**
     * Increment view count for a listing.
     */
    public static function recordView(int $listingId): void
    {
        MarketplaceListing::where('id', $listingId)->increment('views_count');
    }

    /**
     * Get analytics for a listing (owner view).
     */
    public static function getAnalytics(MarketplaceListing $listing): array
    {
        $offerCount = DB::table('marketplace_offers')
            ->where('marketplace_listing_id', $listing->id)
            ->where('tenant_id', $listing->tenant_id)
            ->count();

        return [
            'views' => $listing->views_count,
            'saves' => $listing->saves_count,
            'contacts' => $listing->contacts_count,
            'offers' => $offerCount,
            'created_at' => $listing->created_at?->toISOString(),
            'expires_at' => $listing->expires_at?->toISOString(),
            'days_active' => $listing->created_at?->diffInDays(now()),
        ];
    }

    // -----------------------------------------------------------------
    //  Categories
    // -----------------------------------------------------------------

    /**
     * Get marketplace categories, each with the number of items this member
     * would see in it.
     */
    public static function getCategories(?int $viewerId = null): array
    {
        $tenantId = TenantContext::getId();

        $categories = DB::table('marketplace_categories')
            ->where(function ($q) use ($tenantId) {
                $q->where('tenant_id', $tenantId)->orWhereNull('tenant_id');
            })
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->get();

        // Get listing counts per category
        $visible = DB::table('marketplace_listings')->where('tenant_id', $tenantId);
        self::applyPublicVisibility($visible, $viewerId);
        $counts = $visible
            ->whereNotNull('category_id')
            ->groupBy('category_id')
            ->selectRaw('category_id, COUNT(*) as count')
            ->pluck('count', 'category_id');

        return $categories->map(fn ($c) => [
            'id' => $c->id,
            'name' => $c->name,
            'slug' => $c->slug,
            'description' => $c->description,
            'icon' => $c->icon,
            'parent_id' => $c->parent_id,
            'listing_count' => $counts[$c->id] ?? 0,
        ])->all();
    }

    // -----------------------------------------------------------------
    //  Formatting helpers
    // -----------------------------------------------------------------

    private static function formatListingItem(MarketplaceListing $listing, array $savedIds, ?int $currentUserId): array
    {
        $primaryImage = $listing->relationLoaded('images')
            ? $listing->images->first()
            : null;

        return [
            'id' => $listing->id,
            'title' => $listing->title,
            'tagline' => $listing->tagline,
            'price' => $listing->price !== null ? (float) $listing->price : null,
            'price_currency' => $listing->price_currency,
            'price_type' => $listing->price_type,
            'time_credit_price' => $listing->time_credit_price !== null
                ? (float) $listing->time_credit_price
                : null,
            'loan_terms' => $listing->price_type === 'lend' ? $listing->loan_terms : null,
            'condition' => $listing->condition,
            'location' => $listing->location,
            'delivery_method' => $listing->delivery_method,
            'seller_type' => $listing->seller_type,
            'status' => $listing->status,
            'is_available' => self::isAvailable($listing),
            'stock_status' => self::stockStatus($listing),
            'image' => $primaryImage ? [
                'url' => $primaryImage->image_url,
                'thumbnail_url' => $primaryImage->thumbnail_url,
                'alt_text' => \App\Support\Media\ImageAltText::fromStored($primaryImage->alt_text),
            ] : null,
            'image_count' => $listing->images_count ?? $listing->images->count(),
            'category' => $listing->category ? [
                'id' => $listing->category->id,
                'name' => $listing->category->name,
                'slug' => $listing->category->slug,
                'icon' => $listing->category->icon,
            ] : null,
            'user' => $listing->user ? [
                'id' => $listing->user->id,
                'name' => UserDisplayName::resolve($listing->user),
                'avatar_url' => $listing->user->avatar_url,
                'is_verified' => $listing->user->is_verified ?? false,
            ] : null,
            'is_saved' => isset($savedIds[$listing->id]),
            'is_own' => $currentUserId && $listing->user_id === $currentUserId,
            'is_promoted' => $listing->promoted_until && $listing->promoted_until > now(),
            'views_count' => $listing->views_count,
            'created_at' => $listing->created_at?->toISOString(),
        ] + self::sellerFields($listing, $currentUserId);
    }

    /** On show now: a member can open it and act on it. */
    private static function isAvailable(MarketplaceListing $listing): bool
    {
        return $listing->status === 'active'
            && $listing->moderation_status === 'approved'
            && ($listing->expires_at === null || $listing->expires_at->isFuture());
    }

    /**
     * What anybody may know about the stock: never the number, which is the
     * seller's business. Null when the seller does not count stock.
     *
     * @return 'in_stock'|'low'|'sold_out'|null
     */
    public static function stockStatus(MarketplaceListing $listing): ?string
    {
        if ($listing->status === 'sold') {
            return 'sold_out';
        }
        if ($listing->inventory_count === null) {
            return null;
        }

        $count = (int) $listing->inventory_count;
        if ($count <= 0) {
            return 'sold_out';
        }

        return $listing->low_stock_threshold !== null && $count <= (int) $listing->low_stock_threshold
            ? 'low'
            : 'in_stock';
    }

    /**
     * Where the item stands with the moderators and when it ends: for its seller only.
     *
     * @return array{moderation_status?: string, moderation_reason?: string|null, expires_at?: string|null}
     */
    private static function sellerFields(MarketplaceListing $listing, ?int $viewerId): array
    {
        if ($viewerId === null || (int) $listing->user_id !== $viewerId) {
            return [];
        }

        return [
            'moderation_status' => (string) $listing->moderation_status,
            'moderation_reason' => $listing->moderation_status === 'rejected' ? $listing->moderation_notes : null,
            'expires_at' => $listing->expires_at?->toISOString(),
        ];
    }

    /**
     * Can this seller be paid by card? The same three conditions the checkout
     * asks (MarketplaceOrderService), as one yes or no: nothing about the
     * seller's payment account is sent.
     */
    private static function sellerAcceptsCards(int $sellerId): bool
    {
        return MarketplaceConfigurationService::stripeEnabled()
            && MarketplaceSellerProfile::query()
                ->where('user_id', $sellerId)
                ->whereNotNull('stripe_account_id')
                ->where('stripe_account_id', '!=', '')
                ->where('stripe_onboarding_complete', true)
                ->exists();
    }

    private static function formatListingDetail(MarketplaceListing $listing, bool $isSaved, ?int $currentUserId): array
    {
        $isOwner = $currentUserId !== null && (int) $listing->user_id === $currentUserId;
        $latitude = $listing->latitude !== null
            ? ($isOwner ? (float) $listing->latitude : round((float) $listing->latitude, 2))
            : null;
        $longitude = $listing->longitude !== null
            ? ($isOwner ? (float) $listing->longitude : round((float) $listing->longitude, 2))
            : null;
        $images = $listing->relationLoaded('images')
            ? $listing->images->map(fn ($img) => [
                'id' => $img->id,
                'url' => $img->image_url,
                'thumbnail_url' => $img->thumbnail_url,
                'alt_text' => \App\Support\Media\ImageAltText::fromStored($img->alt_text),
                'is_primary' => $img->is_primary,
            ])->all()
            : [];

        $detail = [
            'id' => $listing->id,
            'title' => $listing->title,
            'description' => $listing->description,
            'tagline' => $listing->tagline,
            'price' => $listing->price !== null ? (float) $listing->price : null,
            'price_currency' => $listing->price_currency,
            'price_type' => $listing->price_type,
            'time_credit_price' => $listing->time_credit_price !== null
                ? (float) $listing->time_credit_price
                : null,
            'loan_terms' => $listing->price_type === 'lend' ? $listing->loan_terms : null,
            'category' => $listing->category ? [
                'id' => $listing->category->id,
                'name' => $listing->category->name,
                'slug' => $listing->category->slug,
                'icon' => $listing->category->icon,
            ] : null,
            'condition' => $listing->condition,
            'quantity' => $listing->quantity,
            'location' => $listing->location,
            'latitude' => $latitude,
            'longitude' => $longitude,
            'shipping_available' => $listing->shipping_available,
            'local_pickup' => $listing->local_pickup,
            'delivery_method' => $listing->delivery_method,
            'seller_type' => $listing->seller_type,
            'status' => $listing->status,
            'is_available' => self::isAvailable($listing),
            'stock_status' => self::stockStatus($listing),
            'seller_accepts_cards' => self::sellerAcceptsCards((int) $listing->user_id),
            'template_data' => $listing->template_data,
            'video_url' => $listing->video_url,
            'images' => $images,
            'user' => $listing->user ? [
                'id' => $listing->user->id,
                'name' => UserDisplayName::resolve($listing->user),
                'avatar_url' => $listing->user->avatar_url,
                'is_verified' => $listing->user->is_verified ?? false,
                'member_since' => $listing->user->created_at?->toISOString(),
            ] : null,
            'is_saved' => $isSaved,
            'is_own' => $isOwner,
            'is_promoted' => $listing->promoted_until && $listing->promoted_until > now(),
            'views_count' => $listing->views_count,
            'saves_count' => $listing->saves_count,
            'expires_at' => $listing->expires_at?->toISOString(),
            'created_at' => $listing->created_at?->toISOString(),
            'updated_at' => $listing->updated_at?->toISOString(),
        ] + self::sellerFields($listing, $currentUserId);

        // Inventory is commercially sensitive and only needed by the seller's
        // edit workflow. Preserve the fields for owners without exposing exact
        // stock levels to public listing viewers.
        if ($isOwner) {
            $detail['inventory_count'] = $listing->inventory_count !== null
                ? (int) $listing->inventory_count
                : null;
            $detail['low_stock_threshold'] = $listing->low_stock_threshold !== null
                ? (int) $listing->low_stock_threshold
                : null;
            $detail['is_oversold_protected'] = (bool) $listing->is_oversold_protected;
        }

        return $detail;
    }

    // -----------------------------------------------------------------
    //  Helpers
    // -----------------------------------------------------------------

    /**
     * Apply the canonical public-listing visibility contract.
     *
     * Pass the viewer wherever there is one: a block between them and the
     * seller, in either direction, hides the item (F-747), as
     * ListingService::applyPublicVisibility() does for timebanking listings.
     * Without one, only shops open to everybody are left ({@see ShopVisibility}).
     */
    public static function applyPublicVisibility(
        Builder|\Illuminate\Database\Query\Builder $query,
        ?int $viewerId = null
    ): Builder|\Illuminate\Database\Query\Builder {
        $query->where('status', 'active')
            ->where(static function (Builder|\Illuminate\Database\Query\Builder $expiryQuery): void {
                $expiryQuery->whereNull('expires_at')
                    ->orWhere('expires_at', '>', now());
            });

        return self::applyReadableBy($query, $viewerId);
    }

    /** May this member see this item: their own, or one that is on show to them. */
    public static function isVisibleTo(int $listingId, int $viewerId): bool
    {
        return MarketplaceListing::query()
            ->whereKey($listingId)
            ->where(static function (Builder $query) use ($viewerId): void {
                $query->where('user_id', $viewerId)
                    ->orWhere(static function (Builder $public) use ($viewerId): void {
                        self::applyPublicVisibility($public, $viewerId);
                    });
            })
            ->exists();
    }

    /**
     * Everything in the visibility rule except "on show now": approved, from a
     * seller in good standing, of a kind the community allows, no block
     * between the seller and the viewer, and a shop that is open to them.
     */
    private static function applyReadableBy(
        Builder|\Illuminate\Database\Query\Builder $query,
        ?int $viewerId
    ): Builder|\Illuminate\Database\Query\Builder {
        $query->where('moderation_status', 'approved')
            ->whereNotExists(static function ($inactiveSeller): void {
                $inactiveSeller->selectRaw('1')
                    ->from('users as marketplace_public_seller')
                    ->whereColumn('marketplace_public_seller.id', 'marketplace_listings.user_id')
                    ->whereColumn('marketplace_public_seller.tenant_id', 'marketplace_listings.tenant_id')
                    ->where(static function ($inactive): void {
                        $inactive->where('marketplace_public_seller.status', '!=', 'active')
                            ->orWhere('marketplace_public_seller.is_approved', false);
                    });
            })
            ->whereNotExists(static function ($suspendedSeller): void {
                $suspendedSeller->selectRaw('1')
                    ->from('marketplace_seller_profiles as marketplace_public_profile')
                    ->whereColumn('marketplace_public_profile.user_id', 'marketplace_listings.user_id')
                    ->whereColumn('marketplace_public_profile.tenant_id', 'marketplace_listings.tenant_id')
                    ->where('marketplace_public_profile.is_suspended', true);
            });

        if (! MarketplaceConfigurationService::allowFreeItems()) {
            $query->where('price_type', '!=', 'free');
        }
        ShopVisibility::applyToItems($query, $viewerId);

        return BlockUserService::applyBilateralExclusion(
            $query,
            (int) TenantContext::getId(),
            (int) $viewerId,
            'marketplace_listings.user_id',
        );
    }

    /** Block every publication path for an administratively suspended seller. */
    public static function assertSellerCanPublish(int $userId): void
    {
        $isSuspended = MarketplaceSellerProfile::query()
            ->where('user_id', $userId)
            ->where('tenant_id', TenantContext::getId())
            ->where('is_suspended', true)
            ->exists();

        if ($isSuspended) {
            throw new \DomainException('SELLER_SUSPENDED');
        }
    }

    /**
     * Canonicalize monetary input at the service boundary so CSV imports and
     * other non-HTTP callers cannot create prices Stripe cannot represent.
     *
     * @param array<string, mixed> $data
     * @return array<string, mixed>
     */
    private static function normalizePricingInput(
        array $data,
        ?MarketplaceListing $existing = null,
    ): array {
        $rawCurrency = array_key_exists('price_currency', $data)
            ? (string) $data['price_currency']
            : (string) ($existing?->price_currency ?? TenantContext::getCurrency());
        $currency = StripeCurrency::normalize($rawCurrency);

        if ($existing === null || array_key_exists('price_currency', $data)) {
            $data['price_currency'] = $currency;
        }

        $price = array_key_exists('price', $data) ? $data['price'] : $existing?->price;
        if ($price !== null && $price !== '') {
            $numericPrice = (float) $price;
            if (! is_finite($numericPrice) || $numericPrice < 0) {
                throw new \InvalidArgumentException(__('api.validation_failed'));
            }
            StripeCurrency::toMinor($numericPrice, $currency);
            if (array_key_exists('price', $data)) {
                $data['price'] = StripeCurrency::roundMajor($numericPrice, $currency);
            }
        }

        if (array_key_exists('time_credit_price', $data)
            && $data['time_credit_price'] !== null
            && $data['time_credit_price'] !== '') {
            $timeCreditPrice = (float) $data['time_credit_price'];
            if (! is_finite($timeCreditPrice) || $timeCreditPrice < 0) {
                throw new \InvalidArgumentException(__('api.validation_failed'));
            }
        }

        return $data;
    }

    /**
     * Enforce tenant marketplace policy at the service boundary so imports and
     * future non-HTTP callers cannot bypass the maintained controller UI.
     *
     * Existing legacy listings remain editable unless a governed field is
     * changed; checkout independently re-checks the current policy.
     *
     * @param array<string,mixed> $data
     */
    private static function assertListingPolicy(
        array $data,
        ?MarketplaceListing $existing = null,
    ): void {
        $isCreate = $existing === null;
        // A price sent as null is being cleared: only a price that was NOT sent
        // falls back to the stored one.
        $amount = static fn (string $field): float => (float) (array_key_exists($field, $data)
            ? $data[$field]
            : $existing?->{$field});
        $priceType = (string) ($data['price_type'] ?? $existing?->price_type ?? 'fixed');
        if (($isCreate || array_key_exists('price_type', $data))
            && $priceType === 'free'
            && ! MarketplaceConfigurationService::allowFreeItems()) {
            throw new \InvalidArgumentException(__('api.marketplace_free_items_disabled'));
        }

        // A "borrow & lend" listing is never for sale: it carries no cash or
        // time-credit price, and nothing may be posted or stocked. The owner's
        // conditions live in loan_terms (optional, plain text).
        if ($priceType === 'lend') {
            if ($amount('price') > 0 || $amount('time_credit_price') > 0) {
                throw new \InvalidArgumentException(__('api.marketplace_lend_listing_has_price'));
            }
            if (($data['shipping_available'] ?? false) || in_array($data['delivery_method'] ?? '', ['shipping', 'both'], true)) {
                throw new \InvalidArgumentException(__('api.marketplace_lend_listing_no_shipping'));
            }
        }

        $sellerType = (string) ($data['seller_type'] ?? $existing?->seller_type ?? 'private');
        if (($isCreate || array_key_exists('seller_type', $data))
            && $sellerType === 'business'
            && ! MarketplaceConfigurationService::allowBusinessSellers()) {
            throw new \InvalidArgumentException(__('api.marketplace_business_sellers_disabled'));
        }

        $deliveryMethod = (string) ($data['delivery_method'] ?? $existing?->delivery_method ?? 'pickup');
        $shippingAvailable = (bool) ($data['shipping_available'] ?? $existing?->shipping_available ?? false);
        if (($isCreate
                || array_key_exists('delivery_method', $data)
                || array_key_exists('shipping_available', $data))
            && ($shippingAvailable || in_array($deliveryMethod, ['shipping', 'both'], true))
            && ! MarketplaceConfigurationService::allowShipping()) {
            throw new \InvalidArgumentException(__('api.marketplace_shipping_disabled'));
        }
        if (($isCreate || array_key_exists('delivery_method', $data))
            && $deliveryMethod === 'community_delivery'
            && ! MarketplaceConfigurationService::allowCommunityDelivery()) {
            throw new \InvalidArgumentException(__('api.marketplace_community_delivery_disabled'));
        }

        if (($isCreate
                || array_key_exists('price', $data)
                || array_key_exists('time_credit_price', $data))
            && $amount('price') > 0
            && $amount('time_credit_price') > 0
            && ! MarketplaceConfigurationService::allowHybridPricing()) {
            throw new \InvalidArgumentException(__('api.marketplace_hybrid_pricing_disabled'));
        }
    }

    /**
     * Allow current-tenant and system categories only.
     */
    private static function ensureCategoryAvailable(mixed $categoryId): void
    {
        if ($categoryId === null || $categoryId === '') {
            return;
        }

        $tenantId = TenantContext::getId();
        $available = DB::table('marketplace_categories')
            ->where('id', (int) $categoryId)
            ->where('is_active', true)
            ->where(static function ($query) use ($tenantId): void {
                $query->where('tenant_id', $tenantId)
                    ->orWhereNull('tenant_id');
            })
            ->exists();

        if (!$available) {
            throw new \DomainException('MARKETPLACE_CATEGORY_UNAVAILABLE');
        }
    }

    /**
     * Geocode a listing's location to lat/lng coordinates.
     */
    private static function geocodeListing(MarketplaceListing $listing): void
    {
        if (!$listing->location) {
            return;
        }

        try {
            $coords = GeocodingService::geocode($listing->location);
            if ($coords) {
                $listing->latitude = $coords['latitude'];
                $listing->longitude = $coords['longitude'];
                $listing->save();
            }
        } catch (\Throwable $e) {
            // Geocoding is best-effort — don't fail the listing operation
            \Illuminate\Support\Facades\Log::warning('Marketplace geocoding failed', [
                'listing_id' => $listing->id,
                'location' => $listing->location,
                'error' => $e->getMessage(),
            ]);
        }
    }
}
