<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Models\Notification;
use App\Support\Events\EventNotificationType;
use Illuminate\Database\Eloquent\Builder;
use App\Support\UserDisplayName;

/**
 * NotificationService — Laravel DI-based service for notification operations.
 *
 * All queries are tenant-scoped automatically via the HasTenantScope trait.
 */
class NotificationService
{
    /**
     * Notification type categories for grouping and filtering.
     */
    private const TYPE_CATEGORIES = [
        'messages'     => ['message', 'new_message', 'message_received', 'federation_message'],
        'connections'  => ['connection_request', 'connection_accepted', 'friend_request', 'friend_accepted', 'federation_connection_request', 'federation_connection_accepted'],
        'reviews'      => ['review', 'new_review', 'review_received'],
        'transactions' => ['transaction', 'payment', 'payment_received', 'credits_received', 'federation_transaction'],
        'social'       => ['like', 'comment', 'comment_reply', 'reaction', 'mention', 'post_like', 'post_comment'],
        'groups'       => [
            'group_invite', 'group_join', 'group_join_request', 'group_join_rejected',
            'group_post', 'new_topic', 'new_reply', 'federation_group_join',
        ],
        'listings'     => ['listing', 'listing_interest', 'listing_match', 'listing_expiry', 'listing_saved', 'hot_match', 'mutual_match'],
        'jobs'         => ['job_application', 'job_application_status', 'job_interview_proposed', 'job_expiry', 'job_moderation'],
        // volunteer_wellbeing: someone asked for support (21 Oct 2026); it was "other", with a grey bell.
        'safeguarding' => ['safeguarding_flag', 'safeguarding_assignment', 'broker_review', 'safeguarding_incident', 'social_report_created', 'volunteer_wellbeing'],
        'system'       => [
            'system', 'announcement', 'welcome', 'badge', 'achievement', 'level_up',
            'new_user_registered', 'support_action_pending', 'support_action_confirmed',
            'sub_account_message_access_revoked',
        ],
        /*
         * 🔴 Three categories that did not exist, covering the types this platform
         * actually produces most.
         *
         * Counted on the local database on 2026-09-06: `exchange_disputed` (20 rows),
         * `vol_application_received` (9), `exchange_request_received` (6),
         * `exchange_started` (5), `exchange_accepted` (5), `marketplace_order` (4),
         * `volunteer_shift` (4) and a dozen more all fell through to `other`. Exchanges
         * are the core of a timebank, so "Other" was the label on the most important
         * notifications in the product — and the generic bell was their icon.
         */
        'exchanges'    => [
            'exchange', 'exchange_request_received', 'exchange_request_declined',
            'exchange_accepted', 'exchange_started', 'exchange_completed',
            'exchange_disputed', 'exchange_ready_confirmation', 'exchange_cancelled',
        ],
        'volunteering' => [
            'volunteering', 'volunteer_shift', 'vol_application_received', 'vol_application_submitted',
            'vol_application_approved', 'vol_application_rejected',
            'vol_swap_requested', 'vol_swap_approved', 'vol_swap_expired', 'vol_shift_reminder',
        ],
        'marketplace'  => ['marketplace_order', 'marketplace_offer', 'marketplace_message', 'marketplace_listing'],
        'ideation'     => ['ideation_idea_submitted', 'ideation_idea_voted', 'ideation_idea_commented', 'ideation_idea_status', 'ideation_idea_won'],
        'security'     => ['password_changed', 'email_changed', '2fa_enabled', '2fa_disabled', 'passkey_registered', 'passkey_removed', 'security'],
    ];

    /**
     * How many of a group's own notifications travel with it so a client can expand it.
     * `remaining_count` reports the rest.
     */
    private const GROUP_ITEM_LIMIT = 10;

    /** How many of a group's newest rows are read to find who was involved. */
    private const GROUP_ROW_LIMIT = 50;

    public function __construct(
        private readonly Notification $notification,
    ) {}

    /**
     * The category a notification type belongs to.
     *
     * 🔴 This is the same mapping the unread counts and the category filter have always
     * used; what is new is that it is now ATTACHED TO EACH NOTIFICATION in the list
     * payload. It never was, and both clients assumed it. The mobile app's `Notification`
     * type declares `category` as required, and its `categoryIcon()` / `categoryColor()` /
     * `categoryLabel()` — about sixty lines — switch on it. With the field absent, every
     * single row fell to the default: the same grey bell, the same neutral tint, the label
     * "Other". Seen on the emulator on 2026-09-06, where a list of achievements, reviews,
     * volunteering and wallet notifications was visually indistinguishable row to row.
     *
     * Names are the ones `categoryNames()` already publishes (plural: `messages`,
     * `listings`), so this introduces no second vocabulary — the clients were the ones
     * guessing at singular forms.
     */
    public function categoryFor(?string $type): string
    {
        $type = (string) ($type ?? '');

        if (EventNotificationType::matches($type)) {
            return 'events';
        }

        foreach (self::TYPE_CATEGORIES as $category => $types) {
            if (in_array($type, $types, true)) {
                return $category;
            }
        }

        return 'other';
    }

    /**
     * Get notifications with cursor-based pagination.
     *
     * @param array{type?: string, unread_only?: bool, cursor?: string|null, limit?: int} $filters
     * @return array{items: array, cursor: string|null, has_more: bool}
     */
    public function getAll(int $userId, array $filters = []): array
    {
        $limit = min((int) ($filters['limit'] ?? 20), 100);
        $cursor = $filters['cursor'] ?? null;

        $query = $this->notification->newQuery()
            ->where('user_id', $userId);

        if (! empty($filters['unread_only'])) {
            $query->unread();
        }

        if (! empty($filters['type'])) {
            $this->applyCategoryFilter($query, (string) $filters['type']);
        }

        if ($cursor !== null) {
            $cursorId = base64_decode($cursor, true);
            if ($cursorId !== false) {
                $query->where('id', '<', (int) $cursorId);
            }
        }

        $query->orderByDesc('id');

        $items = $query->limit($limit + 1)->get();
        $hasMore = $items->count() > $limit;
        if ($hasMore) {
            $items->pop();
        }

        $rows = [];
        foreach ($items as $item) {
            $row = $item->toArray();
            $row['category'] = $this->categoryFor($item->type);
            $rows[] = $row;
        }

        return [
            'items'    => $rows,
            'cursor'   => $hasMore && $items->isNotEmpty() ? base64_encode((string) $items->last()->id) : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Like getAll() but collapses notifications that share a type + link into a
     * single "group" item (e.g. "Alice and 4 others liked your post"). Mirrors
     * NotificationsController::grouped but returns STRUCTURAL data only — the
     * grouped message is rendered by the caller from translatable strings, so it
     * works in every locale. Singles keep is_grouped=false. Tenant scope is
     * applied by the Notification model's global scope.
     *
     * @return array{items: array<int,array<string,mixed>>, cursor: ?string, has_more: bool}
     */
    public function getGroupedNotifications(int $userId, array $filters = []): array
    {
        $limit = min((int) ($filters['limit'] ?? 20), 100);
        $cursor = $filters['cursor'] ?? null;

        $cursorId = $cursor !== null ? base64_decode((string) $cursor, true) : false;

        $scoped = function () use ($userId, $filters): Builder {
            $query = $this->notification->newQuery()->where('user_id', $userId);
            if (! empty($filters['unread_only'])) {
                $query->unread();
            }
            if (! empty($filters['type'])) {
                $this->applyCategoryFilter($query, (string) $filters['type']);
            }

            return $query;
        };

        // 🔴 A group needs a shared LINK, not just a shared type.
        //
        // The key used to be `type . ':' . (link ?? 'none')`, so every notification of one
        // type that carried NO link collapsed into a single row — and most types carry
        // none. On the 2026-09-06 emulator fixture that produced one row reading "You
        // earned the 'First 5-Star' badge!" with a chip saying "18 notifications":
        // eighteen DIFFERENT achievements, seventeen of them hidden behind the newest, with
        // nothing in common but their type. Grouping is for "Alice and 4 others liked your
        // post" — several notifications about ONE thing. Without a link there is no one
        // thing, so those rows stay separate, which is what they always were.
        $typeSql = "COALESCE(type, 'system')";
        $linkSql = "TRIM(COALESCE(link, ''))";
        $singleSql = "CASE WHEN {$linkSql} = '' THEN id ELSE 0 END";

        // 🔴 The DATABASE pages over whole groups (28 Dec 2026).
        //
        // This used to read the newest 200 rows below the cursor, collapse them in PHP and
        // page the result. The cursor is a row id, so a group shown on page 1 came back on
        // page 2 with whatever older rows it had; and when 200 rows collapsed into fewer
        // than a page of groups, `has_more` was false and everything older could never be
        // reached, although it still counted as unread. A group now belongs to exactly one
        // page, the one its newest row falls on, and its count is the real one.
        $page = $scoped()->toBase()
            ->selectRaw("{$typeSql} AS group_type, {$linkSql} AS group_link, {$singleSql} AS single_id")
            ->selectRaw('MAX(id) AS latest_id, COUNT(*) AS row_count')
            ->selectRaw('SUM(CASE WHEN is_read = 1 THEN 0 ELSE 1 END) AS unread_count')
            ->groupBy('group_type', 'group_link', 'single_id')
            ->when($cursorId !== false, static fn ($q) => $q->having('latest_id', '<', (int) $cursorId))
            ->orderByDesc('latest_id')
            ->limit($limit + 1)
            ->get();

        $hasMore = $page->count() > $limit;
        $page = $page->take($limit)->values();

        // The newest rows of each group on this page, so it can be expanded and name who
        // was involved. Bounded: a group can hold thousands.
        $rowIds = $page->pluck('latest_id')->map(static fn ($id) => (int) $id)->all();
        $latestIdByRow = array_combine($rowIds, $rowIds);
        $multi = $page->filter(static fn ($g) => (int) $g->row_count > 1);
        if ($multi->isNotEmpty()) {
            $ranked = $scoped()->toBase()
                ->selectRaw("id, MAX(id) OVER (PARTITION BY {$typeSql}, {$linkSql}) AS latest_id")
                ->selectRaw("ROW_NUMBER() OVER (PARTITION BY {$typeSql}, {$linkSql} ORDER BY id DESC) AS position")
                ->where(static function ($q) use ($multi, $typeSql, $linkSql): void {
                    foreach ($multi as $g) {
                        $q->orWhereRaw("({$typeSql} = ? AND {$linkSql} = ?)", [$g->group_type, $g->group_link]);
                    }
                });
            $members = \Illuminate\Support\Facades\DB::query()
                ->fromSub($ranked, 'ranked')
                ->where('position', '<=', self::GROUP_ROW_LIMIT)
                ->get(['id', 'latest_id']);
            foreach ($members as $member) {
                $latestIdByRow[(int) $member->id] = (int) $member->latest_id;
            }
        }

        $rowsByLatestId = [];
        $models = $this->notification->newQuery()
            ->where('user_id', $userId)
            ->whereIn('id', array_keys($latestIdByRow))
            ->orderByDesc('id')
            ->get();
        foreach ($models as $n) {
            $rowsByLatestId[$latestIdByRow[(int) $n->id]][] = $n;
        }

        $groups = [];
        $groupTotals = [];
        foreach ($page as $g) {
            $rows = $rowsByLatestId[(int) $g->latest_id] ?? [];
            if ($rows === []) {
                continue; // deleted between the two reads
            }
            $key = (string) $g->group_link === ''
                ? 'single:' . $g->latest_id
                : $g->group_type . ':' . $g->group_link;
            $groups[$key] = $rows;
            $groupTotals[$key] = ['count' => (int) $g->row_count, 'unread' => (int) $g->unread_count];
        }

        // First pass: precompute each grouped notification's top-3 actor IDs and
        // collect their union, so every actor can be hydrated in ONE users query.
        // This previously ran a separate users lookup per group (N+1) — a busy
        // bell dropdown fired one query per collapsed group on every poll.
        $groupActorIds = [];
        $allActorIds = [];
        foreach ($groups as $key => $rows) {
            if (count($rows) === 1) {
                continue;
            }
            $ids = [];
            foreach ($rows as $r) {
                $aid = $r->actor_id ?? null;
                if ($aid && ! in_array((int) $aid, $ids, true)) {
                    $ids[] = (int) $aid;
                }
            }
            $top = array_slice($ids, 0, 3);
            $groupActorIds[$key] = $top;
            foreach ($top as $id) {
                $allActorIds[$id] = true;
            }
        }

        $userMap = [];
        if (! empty($allActorIds)) {
            $actorUsers = \Illuminate\Support\Facades\DB::table('users')
                ->where('tenant_id', \App\Core\TenantContext::getId())
                ->whereIn('id', array_keys($allActorIds))
                ->get(['id', 'name', 'first_name', 'last_name', 'profile_type', 'organization_name', 'avatar_url']);
            foreach ($actorUsers as $u) {
                $userMap[(int) $u->id] = $u;
            }
        }

        $result = [];
        foreach ($groups as $key => $rows) {
            $latest = $rows[0]; // already id DESC
            if (count($rows) === 1) {
                $item = $latest->toArray();
                $item['is_grouped'] = false;
                $item['category'] = $this->categoryFor($latest->type);
                $result[] = $item;
                continue;
            }

            $allRead = $groupTotals[$key]['unread'] === 0;

            // Hydrate actors from the prefetched map, preserving most-recent-first
            // order (rows are id DESC, so $groupActorIds already reflects that).
            $actors = [];
            foreach ($groupActorIds[$key] as $aid) {
                $u = $userMap[$aid] ?? null;
                if ($u) {
                    $actors[] = [
                        'id' => (int) $u->id,
                        'name' => UserDisplayName::resolve($u),
                        'avatar_url' => $u->avatar_url,
                    ];
                }
            }

            $count = $groupTotals[$key]['count'];
            $item = $latest->toArray();
            $item['is_grouped'] = true;
            $item['group_key'] = $key;
            $item['group_count'] = $count;
            $item['actors'] = $actors;
            $item['category'] = $this->categoryFor($latest->type);
            /**
             * 🔴 The rows the group is made of, so "expand" can show something.
             *
             * Both clients offered an expand control for any grouped notification and then
             * rendered ONLY the actor avatars inside it. A group whose notifications have no
             * `actor_id` — an achievement, a wallet movement, a listing expiry, most system
             * messages — therefore expanded to nothing at all: the button flipped from
             * "Expand group" to "Collapse group" and not one pixel else changed. Confirmed
             * on the emulator on 2026-09-06 and reported by the owner independently.
             *
             * Capped: a group of two hundred should not put two hundred rows in a list
             * payload. `remaining_count` already tells a client how many are not shown.
             */
            $item['group_items'] = array_map(
                static fn ($r) => [
                    'id' => (int) $r->id,
                    'title' => $r->title,
                    'message' => $r->message,
                    'link' => $r->link,
                    'is_read' => (bool) $r->is_read,
                    'created_at' => $r->created_at?->toIso8601String(),
                ],
                array_slice($rows, 0, self::GROUP_ITEM_LIMIT),
            );
            $item['remaining_count'] = max(0, $count - count($item['group_items']));
            $item['all_read'] = $allRead;
            $item['is_read'] = $allRead;
            $item['read_at'] = $allRead
                ? ($latest->created_at?->toIso8601String() ?? now()->toIso8601String())
                : null;
            $item['latest_at'] = $latest->created_at?->toIso8601String();
            $item['notification_ids'] = array_map(static fn ($r) => (int) $r->id, $rows);
            $result[] = $item;
        }

        // Already newest first: the page was ordered by each group's latest id.
        $lastId = (int) ($page->last()->latest_id ?? 0);

        return [
            'items'    => $result,
            'cursor'   => $hasMore && $lastId > 0 ? base64_encode((string) $lastId) : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Mark every unread notification in a "type:link" group as read for this
     * user. Mirrors NotificationsController::markGroupRead. Returns the number of
     * rows updated. Tenant scope comes from the Notification model.
     */
    public function markGroupRead(int $userId, string $groupKey): int
    {
        $groupKey = trim(urldecode($groupKey));
        if ($groupKey === '') {
            return 0;
        }

        [$type, $linkPart] = array_pad(explode(':', $groupKey, 2), 2, '');
        $link = ($linkPart === '' || $linkPart === 'none') ? null : $linkPart;

        $query = $this->notification->newQuery()
            ->where('user_id', $userId)
            ->where('type', $type)
            ->where('is_read', false);

        if ($link !== null) {
            $query->where('link', $link);
        } else {
            $query->whereNull('link');
        }

        return (int) $query->update(['is_read' => true]);
    }

    /**
     * Get unread counts grouped by type category.
     *
     * @return array{total: int, categories: array<string, int>}
     */
    public function getCounts(int $userId): array
    {
        $unread = $this->notification->newQuery()
            ->where('user_id', $userId)
            ->unread()
            ->get(['type']);

        // Build flat counts matching legacy response shape:
        // { total, messages, connections, reviews, transactions, social, events, groups, listings, system, other }
        $counts = [
            'total' => 0,
            'messages' => 0,
            'connections' => 0,
            'reviews' => 0,
            'transactions' => 0,
            'social' => 0,
            'events' => 0,
            'groups' => 0,
            'listings' => 0,
            'jobs' => 0,
            'ideation' => 0,
            'safeguarding' => 0,
            'system' => 0,
            'security' => 0,
            // Added with the categories above; a category missing from this array would
            // increment an undefined key.
            'exchanges' => 0,
            'volunteering' => 0,
            'marketplace' => 0,
            'other' => 0,
        ];

        foreach ($unread as $notification) {
            $counts['total']++;
            $categorized = false;

            if (EventNotificationType::matches($notification->type)) {
                $counts['events']++;
                $categorized = true;
            }

            if (! $categorized) {
                foreach (self::TYPE_CATEGORIES as $category => $types) {
                    if (in_array($notification->type, $types, true)) {
                        $counts[$category]++;
                        $categorized = true;
                        break;
                    }
                }
            }

            if (!$categorized) {
                $counts['other']++;
            }
        }

        return $counts;
    }

    /**
     * Mark all notifications as read for a user.
     */
    public function markAllRead(int $userId): int
    {
        // Tenant-scope the bulk write explicitly (defence in depth) rather than
        // relying solely on the model's global scope.
        return $this->notification->newQuery()
            ->where('tenant_id', \App\Core\TenantContext::getId())
            ->where('user_id', $userId)
            ->where('is_read', false)
            ->update(['is_read' => true]);
    }

    /**
     * Get a single notification by ID for the given user.
     *
     * @return array|null Notification data or null if not found
     */
    public function getById(int $id, int $userId): ?array
    {
        $notification = $this->notification->newQuery()
            ->where('id', $id)
            ->where('user_id', $userId)
            ->first();

        return $notification?->toArray();
    }

    /**
     * Delete (soft-delete) a notification.
     */
    public function delete(int $id, int $userId): bool
    {
        $notification = $this->notification->newQuery()
            ->where('id', $id)
            ->where('user_id', $userId)
            ->first();

        if ($notification === null) {
            return false;
        }

        return (bool) $notification->delete();
    }

    /**
     * Delete every notification in an optional supported category.
     *
     * Invalid categories are rejected by returning zero rather than falling
     * through to an unfiltered destructive query.
     */
    public function deleteAll(int $userId, ?string $category = null): int
    {
        $query = $this->notification->newQuery()
            ->where('tenant_id', \App\Core\TenantContext::getId())
            ->where('user_id', $userId);

        if ($category !== null && $category !== '') {
            if (! $this->applyCategoryFilter($query, $category)) {
                return 0;
            }
        }

        return (int) $query->delete();
    }

    public function supportsCategory(string $category): bool
    {
        return $category === 'events' || isset(self::TYPE_CATEGORIES[$category]);
    }

    /** @return list<string> */
    public function categoryNames(): array
    {
        return array_merge(array_keys(self::TYPE_CATEGORIES), ['events']);
    }

    private function applyCategoryFilter(Builder $query, string $category): bool
    {
        if ($category === 'events') {
            EventNotificationType::applyTo($query);

            return true;
        }

        $types = self::TYPE_CATEGORIES[$category] ?? null;
        if ($types === null) {
            return false;
        }

        $query->whereIn('type', $types);

        return true;
    }
}
