<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Enums\GroupStatus;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\DB;
use App\Core\TenantContext;
use App\Services\BlockUserService;
use App\Services\ListingService;
use App\Services\PresenceService;
use App\Support\Events\EventSearchVisibility;
use App\Support\Members\MemberDirectoryVisibility;
use App\Support\Members\MemberProfileVisibility;
use App\Support\UserDisplayName;
use App\Support\Wallet\MemberExchange;

/**
 * FeedSidebarController — Feed sidebar widgets (stats, suggestions, combined sidebar).
 *
 * Native Eloquent implementation — no legacy delegation.
 */
class FeedSidebarController extends BaseApiController
{
    protected bool $isV2Api = true;

    /**
     * GET /api/v2/community/stats
     *
     * Tenant-scoped community statistics: member count, listing count, events, groups.
     */
    public function communityStats(): JsonResponse
    {
        $tenantId = $this->getTenantId();

        try {
            $cacheKey = "community_stats:{$tenantId}";

            $stats = Cache::remember($cacheKey, 120, function () use ($tenantId) {
                // Active members only, like the front page: not people waiting to be approved.
                $members = (int) DB::table('users')->where('tenant_id', $tenantId)->where('status', 'active')->count();
                $listings = ListingService::visibleRows($tenantId)->count();

                $events = 0;
                try {
                    $events = (int) DB::table('events')->where('tenant_id', $tenantId)->count();
                } catch (\Exception $e) { /* table may not exist */ }

                $groups = 0;
                try {
                    $groups = (int) DB::table('groups')
                        ->where('tenant_id', $tenantId)
                        ->where('status', GroupStatus::Active->value)
                        ->count();
                } catch (\Exception $e) { /* table may not exist */ }

                return [
                    'members'  => $members,
                    'listings' => $listings,
                    'events'   => $events,
                    'groups'   => $groups,
                ];
            });

            return $this->respondWithData($stats);
        } catch (\Throwable $e) {
            report($e);
            return $this->respondWithError('INTERNAL_ERROR', __('api.failed_load_community_stats'), null, 500);
        }
    }

    /**
     * GET /api/v2/community/this-month
     *
     * The dashboard's monthly highlight (AWID feedback, Nov 2026: "energy,
     * warmth, and community"): three totals for the member's own community,
     * this calendar month — hours shared between members (completed exchanges
     * and member-to-member transfers; not starting balances, grants or the
     * community fund), members who joined and are approved and active, and
     * offers and requests posted that are live or completed. Totals only, no
     * names. Signed-in members only; cached for ten minutes per community.
     *
     * `monthly_hours` is that same hours figure for each of the last six
     * calendar months, oldest first and ending with this month, as
     * [{ month: 'YYYY-MM', hours: float }]. A month with nothing shared is
     * present with 0, and the last entry always equals `hours_shared`.
     * Community totals only — never a figure for one member.
     *
     * Warmth phase 6 added two more counts — `thank_yous` (thank-you notes
     * written this month, public or private) and `members_helped` (distinct
     * members paid for their time this month, 0 when fewer than three) — and
     * `anniversary_years`: how old the community turns this month, or null.
     *
     * D1 added `community_goal` (the admin's one running shared goal with the
     * community's progress, or null) and `community_goals_done` (up to three
     * finished goals the community did something towards). See
     * CommunityGoalService::memberView().
     */
    public function thisMonth(): JsonResponse
    {
        $this->requireAuth();
        $tenantId = $this->getTenantId();

        try {
            $data = Cache::remember(self::thisMonthCacheKey($tenantId), 600, function () use ($tenantId) {
                $start = now()->startOfMonth();

                $hours = (float) DB::table('transactions')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('transaction_type', ['exchange', 'transfer'])
                    ->where('status', 'completed')
                    ->where('created_at', '>=', $start)
                    ->sum('amount');

                $members = (int) DB::table('users')
                    ->where('tenant_id', $tenantId)
                    ->where('is_approved', 1)
                    ->where('status', 'active')
                    ->where('created_at', '>=', $start)
                    ->count();

                $listings = (int) DB::table('listings')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('status', ['active', 'completed'])
                    ->where('created_at', '>=', $start)
                    ->count();

                // Thank-you notes written this month (warmth phase 6, D3a). A
                // count only, public and private notes alike: nothing about who
                // wrote or received one leaves this query.
                $thankYous = (int) DB::table('appreciations')
                    ->where('tenant_id', $tenantId)
                    ->where('created_at', '>=', $start)
                    ->count();

                // Members of this community who gave time this month (D8): the
                // receivers of the same hand-overs `hours_shared` adds up — the
                // member who did the work is the one paid the credits. Below
                // MIN_MEMBERS_HELPED it is reported as 0: in a small community
                // "1 member helped" can point at a person.
                $helpers = (int) DB::table('transactions as t')
                    ->join('users as u', function ($join) use ($tenantId) {
                        $join->on('u.id', '=', 't.receiver_id')->where('u.tenant_id', '=', $tenantId);
                    })
                    ->where('t.tenant_id', $tenantId)
                    ->whereIn('t.transaction_type', ['exchange', 'transfer'])
                    ->where('t.status', 'completed')
                    ->where('t.created_at', '>=', $start)
                    ->distinct()
                    ->count('t.receiver_id');

                // The months before this one, in one grouped query. This month's
                // bar is the figure above, so the two can never disagree.
                $firstMonth = $start->copy()->subMonthsNoOverflow(self::MONTHLY_HOURS_MONTHS - 1);
                $earlier = DB::table('transactions')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('transaction_type', ['exchange', 'transfer'])
                    ->where('status', 'completed')
                    ->where('created_at', '>=', $firstMonth)
                    ->where('created_at', '<', $start)
                    ->selectRaw("DATE_FORMAT(created_at, '%Y-%m') as month_key, SUM(amount) as hours")
                    ->groupBy('month_key')
                    ->pluck('hours', 'month_key');

                $monthlyHours = [];
                for ($i = 0; $i < self::MONTHLY_HOURS_MONTHS - 1; $i++) {
                    $key = $firstMonth->copy()->addMonthsNoOverflow($i)->format('Y-m');
                    $monthlyHours[] = ['month' => $key, 'hours' => round((float) ($earlier[$key] ?? 0), 2)];
                }
                $monthlyHours[] = ['month' => $start->format('Y-m'), 'hours' => round($hours, 2)];

                return [
                    'month' => $start->format('Y-m'),
                    'hours_shared' => round($hours, 2),
                    'new_members' => $members,
                    'new_listings' => $listings,
                    'thank_yous' => $thankYous,
                    'members_helped' => $helpers >= self::MIN_MEMBERS_HELPED ? $helpers : 0,
                    'monthly_hours' => $monthlyHours,
                ];
            });

            // Read on every request rather than cached with the totals, so a
            // founded date an admin has just set shows straight away.
            $data['anniversary_years'] = self::anniversaryYears($tenantId, now());

            // The community's shared goal (warmth phase 6, D1): read outside the
            // month's cache too, so a goal an admin has just set shows at once.
            // Its own count is cached briefly per goal. Totals only.
            $data += \App\Services\CommunityGoalService::memberView($tenantId);

            return $this->respondWithData($data);
        } catch (\Throwable $e) {
            report($e);
            return $this->respondWithError('INTERNAL_ERROR', __('api.failed_load_community_stats'), null, 500);
        }
    }

    /** How many calendar months `monthly_hours` covers, this month included. */
    private const MONTHLY_HOURS_MONTHS = 6;

    /** The fewest helpers `members_helped` will report; fewer is reported as 0. */
    public const MIN_MEMBERS_HELPED = 3;

    /**
     * How many years old the community turns this month (warmth phase 6, D4),
     * from the optional founded date its admin sets on "Make it yours"
     * (tenants.configuration.founded_on, Y-m-d). Null when no date is set, in
     * any other month, and before the first anniversary.
     */
    private static function anniversaryYears(int $tenantId, \Carbon\CarbonInterface $now): ?int
    {
        $raw = DB::table('tenants')->where('id', $tenantId)->value('configuration');
        $config = is_string($raw) ? json_decode($raw, true) : null;
        $founded = \App\Services\CommunitySetupService::validFoundedOn(
            is_array($config) ? ($config['founded_on'] ?? null) : null,
            $now->toDateString(),
        );
        if ($founded === null) {
            return null;
        }

        $years = $now->year - (int) substr($founded, 0, 4);

        return ((int) substr($founded, 5, 2) === $now->month && $years >= 1) ? $years : null;
    }

    /** The cache key for a community's monthly highlight (one per calendar month). */
    public static function thisMonthCacheKey(int $tenantId): string
    {
        return "community_this_month:{$tenantId}:" . now()->format('Y-m');
    }

    /**
     * GET /api/v2/members/suggested
     *
     * Suggested members to connect with, excluding already-connected users.
     */
    public function suggestedMembers(): JsonResponse
    {
        $userId = $this->requireAuth();
        $tenantId = $this->getTenantId();
        $limit = $this->queryInt('limit', 5, 1, 20);

        try {
            // Get IDs of users already connected
            $connectedIds = [$userId]; // exclude self
            try {
                $connections = DB::table('connections')
                    ->where('connections.tenant_id', $tenantId)
                    ->where('status', 'accepted')
                    ->where(function ($q) use ($userId) {
                        $q->where('requester_id', $userId)
                          ->orWhere('receiver_id', $userId);
                    })
                    ->selectRaw("CASE WHEN requester_id = ? THEN receiver_id ELSE requester_id END as connected_id", [$userId])
                    ->pluck('connected_id')
                    ->all();
                $connectedIds = array_merge($connectedIds, array_map('intval', $connections));
            } catch (\Exception $e) { /* connections table may not exist */ }

            $members = $this->suggestedMembersQuery($tenantId, $userId, $connectedIds)
                ->limit($limit)
                ->select('id', 'first_name', 'last_name', 'organization_name', 'profile_type', 'avatar_url', 'location', 'last_active_at')
                ->get();

            $viewerIsAdmin = MemberProfileVisibility::viewerSeesSurnames($userId);
            $now = now();
            $hiddenPresence = array_flip(PresenceService::hiddenUserIds($members->pluck('id')->all()));
            $filtered = $members->map(function ($m) use ($now, $viewerIsAdmin, $hiddenPresence) {
                // F-088: "hide my presence" suppresses online / recently-active.
                $lastActive = ($m->last_active_at && !isset($hiddenPresence[(int) $m->id]))
                    ? \Carbon\Carbon::parse($m->last_active_at) : null;
                $row = [
                    'id'                => (int) $m->id,
                    // Emit the resolved display name: without it a client has to
                    // concatenate first+last, which is the contact person rather
                    // than the account for an organisation.
                    'name'              => UserDisplayName::resolve($m),
                    'first_name'        => $m->first_name ?? '',
                    'last_name'         => $m->last_name ?? '',
                    'organization_name' => $m->organization_name,
                    'profile_type'      => $m->profile_type ?? 'individual',
                    'avatar_url'        => $m->avatar_url,
                    'location'          => $m->location,
                    'is_online'         => $lastActive && $lastActive->gt($now->copy()->subMinutes(5)),
                    'is_recent'         => $lastActive && $lastActive->gt($now->copy()->subDay()),
                ];

                return $viewerIsAdmin ? $row : MemberProfileVisibility::withoutSurname($row);
            })->values()->all();

            return $this->respondWithData($filtered);
        } catch (\Throwable $e) {
            report($e);
            return $this->respondWithError('INTERNAL_ERROR', __('api.failed_load_suggestions'), null, 500);
        }
    }

    /**
     * GET /api/v2/feed/sidebar
     *
     * Aggregated sidebar data for the feed page (stats, categories, events, groups,
     * listings, friends, profile stats, suggested members).
     */
    public function sidebar(): JsonResponse
    {
        $userId = $this->getOptionalUserId();
        $tenantId = $this->getTenantId();

        $data = [];

        // 1. Community stats (cached — these rarely change and run 4 COUNT queries)
        try {
            $cacheKey = "sidebar_community_stats:{$tenantId}";

            $data['community_stats'] = Cache::remember($cacheKey, 120, function () use ($tenantId) {
                $stats = [
                    'members'  => (int) DB::table('users')->where('tenant_id', $tenantId)->where('status', 'active')->count(),
                    'listings' => ListingService::visibleRows($tenantId)->count(),
                ];
                try { $stats['events'] = (int) DB::table('events')->where('tenant_id', $tenantId)->count(); } catch (\Exception $e) { $stats['events'] = 0; }
                try {
                    $stats['groups'] = (int) DB::table('groups')
                        ->where('tenant_id', $tenantId)
                        ->where('status', GroupStatus::Active->value)
                        ->count();
                } catch (\Exception $e) { $stats['groups'] = 0; }
                return $stats;
            });
        } catch (\Throwable $e) {
            $data['community_stats'] = ['members' => 0, 'listings' => 0, 'events' => 0, 'groups' => 0];
        }

        // 2. Top categories
        try {
            $data['top_categories'] = DB::table('categories as c')
                ->joinSub(ListingService::visibleRows($tenantId, $userId)->select(['listings.id', 'listings.category_id']), 'l', 'l.category_id', '=', 'c.id')
                ->where('c.tenant_id', $tenantId)
                ->where('c.type', 'listing')
                ->select('c.id', 'c.name', 'c.slug', 'c.color', DB::raw('COUNT(l.id) as count'))
                ->groupBy('c.id', 'c.name', 'c.slug', 'c.color')
                ->having('count', '>', 0)
                ->orderByDesc('count')
                ->limit(8)
                ->get()
                // Shown in the reader's language (names are translated ahead of time).
                ->map(fn ($r) => ['name' => \App\Services\Translation\TaxonomyNameLocalizer::nameFor('categories', $r->id, $r->name)] + (array) $r)
                ->all();
        } catch (\Throwable $e) {
            $data['top_categories'] = [];
        }

        // 3. Upcoming events
        // F-074: only published, scheduled occurrences, and group events only
        // when the viewer is in the group's audience -- the same rule as the
        // events page and search (EventSearchVisibility).
        try {
            $upcoming = DB::table('events');
            EventSearchVisibility::applyToQuery($upcoming, $tenantId);
            EventSearchVisibility::applyAudienceToQuery($upcoming, $tenantId, $userId);
            // A repeating event once, as in the events list: its next date, and
            // one that is going ahead before a postponed one.
            $upcoming->where('start_time', '>=', now())
                ->select('id')
                ->selectRaw("ROW_NUMBER() OVER (PARTITION BY COALESCE(NULLIF(parent_event_id, 0), id)"
                    . " ORDER BY COALESCE(operational_status, 'scheduled') = 'postponed', start_time, id) AS place");
            $data['upcoming_events'] = DB::table($upcoming, 'dates')
                ->join('events', 'events.id', '=', 'dates.id')
                ->where('dates.place', 1)
                ->orderBy('events.start_time')
                ->orderBy('events.id')
                ->limit(3)
                ->select('events.id', 'events.title', 'events.start_time', 'events.location')
                ->get()
                ->map(fn ($r) => (array) $r)
                ->all();
        } catch (\Throwable $e) {
            $data['upcoming_events'] = [];
        }

        // 4. Popular groups
        try {
            $data['popular_groups'] = DB::table('groups as g')
                ->leftJoin('group_members as gm', function ($join) use ($tenantId) {
                    $join->on('g.id', '=', 'gm.group_id')
                        ->where('gm.tenant_id', $tenantId)
                        ->where('gm.status', 'active');
                })
                ->where('g.tenant_id', $tenantId)
                ->where('g.status', GroupStatus::Active->value)
                ->where(function ($q) use ($tenantId, $userId) {
                    $q->where('g.visibility', 'public');

                    if ($userId) {
                        $q->orWhere('g.owner_id', $userId)
                            ->orWhereExists(function ($member) use ($tenantId, $userId) {
                                $member->select(DB::raw(1))
                                    ->from('group_members as viewer_gm')
                                    ->whereColumn('viewer_gm.group_id', 'g.id')
                                    ->where('viewer_gm.tenant_id', $tenantId)
                                    ->where('viewer_gm.user_id', $userId)
                                    ->where('viewer_gm.status', 'active');
                            });
                    }
                })
                // image_alt: the member-written description of the group picture,
                // so the widget can read it out (null when none was written).
                ->select('g.id', 'g.name', 'g.description', 'g.image_url', 'g.image_alt', DB::raw('COUNT(gm.id) as member_count'))
                ->groupBy('g.id', 'g.name', 'g.description', 'g.image_url', 'g.image_alt')
                ->orderByDesc('member_count')
                ->orderByDesc('g.created_at')
                ->limit(3)
                ->get()
                ->map(function ($r) {
                    $row = (array) $r;
                    $row['image_alt'] = \App\Services\GroupService::cleanImageDescription($row['image_alt'] ?? null);

                    return $row;
                })
                ->all();
        } catch (\Throwable $e) {
            $data['popular_groups'] = [];
        }

        // Authenticated-only sidebar sections
        if ($userId) {
            $now = now();

            // 5. Suggested listings
            try {
                // F-185: the same public rule as the listings browse
                // (ListingService::applyPublicVisibility): active and not held
                // or refused by moderation. Members on either side of a block
                // are not suggested to each other.
                $blockedOwnerIds = array_map('intval', \App\Services\BlockUserService::getBlockedPairIds($userId));
                $data['suggested_listings'] = DB::table('listings as l')
                    ->join('users as u', 'l.user_id', '=', 'u.id')
                    ->where('l.tenant_id', $tenantId)
                    ->where('u.tenant_id', $tenantId)
                    ->where('u.status', 'active') // F-728
                    ->where('l.user_id', '!=', $userId)
                    ->where('l.status', 'active')
                    ->whereNull('l.deleted_at')
                    ->where(function ($q) {
                        $q->whereNull('l.moderation_status')->orWhere('l.moderation_status', 'approved');
                    })
                    ->when($blockedOwnerIds !== [], fn ($q) => $q->whereNotIn('l.user_id', $blockedOwnerIds))
                    ->orderByDesc('l.created_at')
                    ->limit(4)
                    ->select(
                        'l.id', 'l.title', 'l.type', 'l.image_url',
                        // E-122: audience-aware — first name for members.
                        DB::raw(UserDisplayName::sql('u', 'owner_name'))
                    )
                    ->get()
                    ->map(fn ($r) => (array) $r)
                    ->all();
            } catch (\Throwable $e) {
                $data['suggested_listings'] = [];
            }

            // 6. Friends (connections)
            try {
                $friends = DB::table('connections as c')
                    ->join('users as u', function ($join) use ($userId) {
                        $join->whereRaw("u.id = CASE WHEN c.requester_id = ? THEN c.receiver_id ELSE c.requester_id END", [$userId]);
                    })
                    ->where('c.tenant_id', $tenantId)
                    ->where(function ($q) use ($userId) {
                        $q->where('c.requester_id', $userId)->orWhere('c.receiver_id', $userId);
                    })
                    ->where('c.status', 'accepted')
                    ->distinct()
                    ->orderByDesc('u.last_active_at')
                    ->limit(8)
                    ->select('u.id', 'u.first_name', 'u.last_name', 'u.organization_name', 'u.profile_type', 'u.avatar_url', 'u.location', 'u.last_active_at')
                    ->get();
                $hiddenPresence = array_flip(PresenceService::hiddenUserIds($friends->pluck('id')->all(), $userId));
                $data['friends'] = $friends
                    ->map(function ($f) use ($now, $hiddenPresence) {
                        $arr = (array) $f;
                        // F-088: honour "hide my presence"; never return the raw timestamp.
                        $lastActive = ($f->last_active_at && !isset($hiddenPresence[(int) $f->id]))
                            ? \Carbon\Carbon::parse($f->last_active_at) : null;
                        unset($arr['last_active_at']);
                        $arr['is_online'] = $lastActive && $lastActive->gt($now->copy()->subMinutes(5));
                        $arr['is_recent'] = $lastActive && $lastActive->gt($now->copy()->subDay());
                        // The friends box shows `name`; it was never sent, so every friend
                        // read "?". Audience-aware like every other member-facing name.
                        $arr['name'] = UserDisplayName::resolve($f);
                        // E-122: a friend's surname is for staff of the community.
                        if (! \App\Support\Names\NameAudience::allowsSurnames()) {
                            unset($arr['last_name']);
                        }
                        return $arr;
                    })
                    ->all();
            } catch (\Throwable $e) {
                $data['friends'] = [];
            }

            // 7. Profile stats
            try {
                $hours = MemberExchange::hoursOf($userId, $tenantId);
                $data['profile_stats'] = [
                    'total_listings' => (int) DB::table('listings')->where('user_id', $userId)->where('tenant_id', $tenantId)->count(),
                    'offers'         => (int) DB::table('listings')->where('user_id', $userId)->where('tenant_id', $tenantId)->where('type', 'offer')->count(),
                    'requests'       => (int) DB::table('listings')->where('user_id', $userId)->where('tenant_id', $tenantId)->where('type', 'request')->count(),
                    'hours_given'    => $hours['given'],
                    'hours_received' => $hours['received'],
                ];
            } catch (\Throwable $e) {
                $data['profile_stats'] = null;
            }

            // 8. Suggested members (People You May Know)
            try {
                $connectedIds = [$userId];
                try {
                    $cids = DB::table('connections')
                        ->where('connections.tenant_id', $tenantId)
                        ->where('status', 'accepted')
                        ->where(function ($q) use ($userId) {
                            $q->where('requester_id', $userId)->orWhere('receiver_id', $userId);
                        })
                        ->selectRaw("CASE WHEN requester_id = ? THEN receiver_id ELSE requester_id END as cid", [$userId])
                        ->pluck('cid')
                        ->all();
                    $connectedIds = array_merge($connectedIds, array_map('intval', $cids));
                } catch (\Exception $e) { Log::warning('Stats query failed in ' . __METHOD__, ['error' => $e->getMessage()]); }

                $viewerIsAdmin = MemberProfileVisibility::viewerSeesSurnames($userId);
                $suggested = $this->suggestedMembersQuery($tenantId, $userId, $connectedIds)
                    ->limit(5)
                    ->select('id', 'first_name', 'last_name', 'organization_name', 'profile_type', 'avatar_url', 'location', 'last_active_at')
                    ->get();
                $hiddenPresence = array_flip(PresenceService::hiddenUserIds($suggested->pluck('id')->all()));
                $data['suggested_members'] = $suggested
                    ->map(function ($m) use ($now, $viewerIsAdmin, $hiddenPresence) {
                        $arr = (array) $m;
                        $arr['name'] = UserDisplayName::resolve($m);
                        // F-088: honour "hide my presence"; never return the raw timestamp.
                        $lastActive = ($m->last_active_at && !isset($hiddenPresence[(int) $m->id]))
                            ? \Carbon\Carbon::parse($m->last_active_at) : null;
                        unset($arr['last_active_at']);
                        $arr['is_online'] = $lastActive && $lastActive->gt($now->copy()->subMinutes(5));
                        $arr['is_recent'] = $lastActive && $lastActive->gt($now->copy()->subDay());
                        return $viewerIsAdmin ? $arr : MemberProfileVisibility::withoutSurname($arr);
                    })
                    ->all();
            } catch (\Throwable $e) {
                $data['suggested_members'] = [];
            }
        }

        return $this->respondWithData($data);
    }

    /**
     * Candidate members for "people you may know". This is a DISCOVERY
     * surface, so it lists only the members the directory would list
     * (F-080): their own "show me in member search" switch and the
     * community's listing requirements, never a member with a block either
     * way with the viewer, and never a connections-only profile the viewer
     * could not open (F-081).
     *
     * @param array<int, int> $excludeIds The viewer and their existing connections.
     */
    private function suggestedMembersQuery(int $tenantId, int $userId, array $excludeIds): \Illuminate\Database\Query\Builder
    {
        $excludeIds = array_values(array_unique(array_merge(
            $excludeIds,
            array_map('intval', BlockUserService::getBlockedPairIds($userId)),
        )));

        $query = DB::table('users')
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->whereNotIn('id', $excludeIds)
            ->orderByDesc('last_active_at')
            ->orderByDesc('created_at');

        MemberDirectoryVisibility::applyToQuery($query, $tenantId);
        MemberProfileVisibility::applyToQuery($query, $tenantId, $userId);

        return $query;
    }
}
