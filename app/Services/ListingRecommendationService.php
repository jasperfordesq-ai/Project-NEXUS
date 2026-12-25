<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

/**
 * The "Recommended" order of offers and requests.
 *
 * The whole matching set is ranked once, when a member opens page one, and the
 * order is kept for a while so "Load more" walks through that same order.
 */
class ListingRecommendationService
{
    /** How many listings (featured, then newest) are scored; older ones follow, newest first. */
    private const POOL = 300;

    private const ORDER_TTL = 1800;

    private const CURSOR_PREFIX = 'rank:';

    public function __construct(
        private readonly ListingRankingService $ranking,
        private readonly PersonalisedFeedService $personalised,
    ) {}

    /** Whether page() can continue from this cursor (or start, when there is none). */
    public function accepts(mixed $cursor): bool
    {
        return $cursor === null || $cursor === '' || $this->decode($cursor) !== null;
    }

    /**
     * One page of the recommended order.
     *
     * @return array{items: list<array<string, mixed>>, cursor: string|null, has_more: bool}
     */
    public function page(array $filters, int $userId): array
    {
        $limit = min((int) ($filters['limit'] ?? 20), 100);
        [$token, $offset] = $this->decode($filters['cursor'] ?? null) ?? [Str::random(16), 0];

        $key = 'listing_order:' . TenantContext::getId() . ":{$userId}:{$token}";
        $order = Cache::get($key);
        if (! is_array($order)) {
            $order = $this->buildOrder($filters, $userId);
            Cache::put($key, $order, self::ORDER_TTL);
        }

        $items = ListingService::cardsByIds(array_slice($order['ids'], $offset, $limit), $userId, ! empty($filters['staff_review']));
        foreach ($items as &$item) {
            $item['reciprocity_match'] = $order['matches'][$item['id']] ?? null;
        }
        unset($item);

        $next = $offset + $limit;
        $hasMore = $next < count($order['ids']);

        return [
            'items'    => $items,
            'cursor'   => $hasMore ? base64_encode(self::CURSOR_PREFIX . "{$token}:{$next}") : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Put these listings in recommended order and mark reciprocal matches.
     *
     * @param  array<int, array<string, mixed>> $items
     * @return list<array<string, mixed>>
     */
    public function rank(array $items, int $userId, ?string $search = null): array
    {
        if ($items === []) {
            return [];
        }

        if ($this->ranking->isEnabled()) {
            $items = array_map(static function (array $item): array {
                $reciprocity = $item['_score_breakdown']['reciprocity'] ?? 1.0;
                $item['reciprocity_match'] = $reciprocity >= 2.0 ? 'mutual' : ($reciprocity > 1.0 ? 'one_way' : null);
                unset($item['_match_rank'], $item['_score_breakdown']);

                return $item;
            }, $this->ranking->rankListings($items, $userId, ['search' => $search]));
        }

        // With too little activity to learn from, the personalised pass only
        // sorts by date, which would throw away the ranking above.
        if (! $this->ranking->isEnabled() || $this->personalised->hasMinEngagement($userId, (int) TenantContext::getId())) {
            $items = $this->personalised->rank($userId, 'listings', $items);
        }

        // A word search keeps the best word match first.
        if ($search !== null) {
            return array_values($items);
        }

        // Featured listings lead, whatever the passes above decided.
        $featured = array_filter($items, static fn (array $item): bool => ! empty($item['is_featured'])
            && (empty($item['featured_until']) || now()->lt($item['featured_until'])));

        return array_values([...$featured, ...array_diff_key($items, $featured)]);
    }

    /** @return array{ids: list<int>, matches: array<int, string>} */
    private function buildOrder(array $filters, int $userId): array
    {
        $ids = ListingService::matchingIds($filters);
        $ranked = $this->rank(ListingService::cardsByIds(array_slice($ids, 0, self::POOL), $userId, ! empty($filters['staff_review'])), $userId);

        return [
            'ids'     => [...array_map('intval', array_column($ranked, 'id')), ...array_slice($ids, self::POOL)],
            'matches' => array_filter(array_column($ranked, 'reciprocity_match', 'id')),
        ];
    }

    /** @return array{0: string, 1: int}|null */
    private function decode(mixed $cursor): ?array
    {
        $decoded = is_string($cursor) ? base64_decode($cursor, true) : false;
        if ($decoded === false || ! preg_match('/^' . self::CURSOR_PREFIX . '([A-Za-z0-9]{16}):(\d{1,5})$/', $decoded, $m)) {
            return null;
        }

        return [$m[1], (int) $m[2]];
    }
}
