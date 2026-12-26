<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support;

use App\Services\PrerenderContentInvalidator;
use App\Support\Authorization\AdminTier;
use App\Support\Authorization\TenantAdminScope;
use Illuminate\Database\Query\Builder;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * O-383 (owner, 25 December 2026): while a member is suspended or banned, what
 * they put in the feed, their events and their polls are hidden.
 *
 * Decided each time something is read. Never write it onto the item or leave
 * the item out of a search index, or it would not come back by itself when the
 * account is active again.
 *
 * Only these two states. 'delegate' (a manager from above), 'inactive' and
 * 'pending' are different matters, and the column may be NULL.
 */
final class WithheldAuthor
{
    private const STATUSES_SQL = "('suspended', 'banned')";

    /** SQL that is true when the member in $authorColumn is not withheld. */
    public static function notWithheldSql(string $authorColumn): string
    {
        return "NOT EXISTS (SELECT 1 FROM users withheld_author WHERE withheld_author.id = {$authorColumn}"
            . ' AND withheld_author.status IN ' . self::STATUSES_SQL . ')';
    }

    /** @param \Illuminate\Contracts\Database\Query\Builder $query */
    public static function exclude($query, string $authorColumn): void
    {
        $query->whereRaw(self::notWithheldSql($authorColumn));
    }

    public static function isWithheld(int $userId): bool
    {
        return DB::table('users')->where('id', $userId)->whereRaw('status IN ' . self::STATUSES_SQL)->exists();
    }

    /** Admins of this community (from above too), and its own brokers and coordinators. */
    public static function isStaff(?int $viewerId, int $tenantId): bool
    {
        if ($viewerId === null || $viewerId <= 0) {
            return false;
        }
        $viewer = DB::table('users')->where('id', $viewerId)->where('status', 'active')->whereNull('deleted_at')
            ->first(['tenant_id', 'role', 'is_admin', 'is_super_admin', 'is_tenant_super_admin', 'is_god']);

        return $viewer !== null && (TenantAdminScope::allows($viewer, $tenantId)
            || ((int) $viewer->tenant_id === $tenantId && in_array((string) $viewer->role, AdminTier::OPERATIONAL_ROLES, true)));
    }

    /** May this viewer open something by this author, as far as the author's account goes? */
    public static function mayOpen(int $authorId, ?int $viewerId, int $tenantId): bool
    {
        return ! self::isWithheld($authorId) || self::isStaff($viewerId, $tenantId);
    }

    /**
     * This community's hashtags with `post_count` less the posts by withheld
     * members, and without a hashtag only they used. Selects id, tag, post_count.
     */
    public static function hashtags(int $tenantId): Builder
    {
        $withheldPosts = DB::table('users as author')
            ->join('feed_posts as fp', 'fp.user_id', '=', 'author.id')
            ->join('post_hashtags as ph', 'ph.post_id', '=', 'fp.id')
            ->where('fp.tenant_id', $tenantId)
            ->where('ph.tenant_id', $tenantId)
            ->whereNull('fp.deleted_at')
            ->whereRaw('author.status IN ' . self::STATUSES_SQL)
            ->groupBy('ph.hashtag_id')
            ->select('ph.hashtag_id')->selectRaw('COUNT(*) AS posts');

        return DB::table('hashtags')
            ->leftJoinSub($withheldPosts, 'withheld', 'withheld.hashtag_id', '=', 'hashtags.id')
            ->where('hashtags.tenant_id', $tenantId)
            ->where(static fn ($q) => $q->whereNull('withheld.posts')->orWhereColumn('hashtags.post_count', '>', 'withheld.posts'))
            ->select('hashtags.id', 'hashtags.tag')
            ->selectRaw('hashtags.post_count - COALESCE(withheld.posts, 0) AS post_count');
    }

    /**
     * Drop the stored answers that name this member's things. Call after the
     * account's status has been saved. Never fails the caller: at worst an
     * answer stays until it runs out (ten minutes on Explore, an hour in the
     * sitemap).
     */
    public static function forgetStoredAnswers(int $tenantId, int ...$userIds): void
    {
        if ($userIds === []) {
            return;
        }
        try {
            foreach (['upcoming_events', 'active_polls', 'trending_hashtags', 'popular_listings'] as $section) {
                Cache::forget("nexus:explore:{$tenantId}:{$section}");
            }
            // Pages anyone can read, stored for search engines. Clears the sitemap too.
            $public = DB::table('events')->where('tenant_id', $tenantId)->whereIn('user_id', $userIds)
                ->where('is_public_listing', 1)->orderByDesc('start_time')->limit(200)->pluck('id')->all();
            if ($public !== []) {
                app(PrerenderContentInvalidator::class)->refreshRoutes($tenantId, [
                    '/whats-on', ...array_map(static fn ($id): string => "/whats-on/{$id}", $public),
                ]);
            }
        } catch (\Throwable $e) {
            Log::warning('[WithheldAuthor] stored answers not dropped', ['tenant_id' => $tenantId, 'error' => $e->getMessage()]);
        }
    }
}
