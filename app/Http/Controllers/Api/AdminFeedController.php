<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Core\TenantContext;
use App\I18n\LocaleContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\RateLimiter;
use App\Models\ActivityLog;
use App\Models\FeedPost;
use App\Models\Notification;
use App\Services\FeedActivityService;
use App\Services\PollService;

/**
 * AdminFeedController -- Admin feed post moderation.
 *
 * Moderate feed posts (hide/delete).
 * All endpoints require admin authentication.
 */
class AdminFeedController extends BaseApiController
{
    protected bool $isV2Api = true;

    /**
     * Check if the current user is a super admin.
     */
    private function isSuperAdmin(): bool
    {
        $user = \Illuminate\Support\Facades\Auth::user();
        if (!$user) return false;
        $role = (string)($user->role ?? '');
        return !empty($user->is_super_admin)
            || !empty($user->is_god)
            || in_array($role, ['super_admin', 'god'], true);
    }

    /**
     * Resolve effective tenant ID for admin filtering.
     */
    private function resolveEffectiveTenantId(bool $isSuperAdmin, int $tenantId): ?int
    {
        $filterRaw = $this->query('tenant_id');

        if ($isSuperAdmin) {
            if ($filterRaw === 'all') {
                return null;
            }
            if ($filterRaw !== null && is_numeric($filterRaw)) {
                return (int) $filterRaw;
            }
            return $tenantId;
        }

        return $tenantId;
    }

    /**
     * GET /api/v2/admin/feed
     *
     * Queries feed_activity (the unified feed table) so admins see ALL feed
     * items — posts, listings, events, polls, goals, jobs, challenges, etc.
     *
     * Query params: page, limit, type, user_id, search, is_hidden
     */
    /**
     * Self-dealing guard: a broker/coordinator must not hide/delete a feed
     * item they authored themselves (moderation must not double as
     * self-service content management, and the inverse — scrubbing their own
     * record — is the abuse vector). Admin tiers retain full latitude.
     * See BrokerModerationAuthorizationTest.
     */
    private function guardBrokerNotAuthor(int $authorId, int $callerId): ?JsonResponse
    {
        if ($this->callerIsAdminTier()) {
            return null;
        }
        if ($authorId === $callerId) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.broker_cannot_moderate_own_content'), null, 403);
        }
        return null;
    }

    /**
     * F-390: a feed card's AUTHOR is not always the person it is about. A
     * review card is authored by the reviewer and is about the receiver, so
     * guardBrokerNotAuthor() let a broker who had been reviewed hide or delete
     * the card — and, on delete, every other member's comment on it. Refuse a
     * broker who is the subject of the review, as AdminReviewsController does.
     */
    private function guardBrokerNotSubject(string $sourceType, int $sourceId, int $itemTenantId, int $callerId): ?JsonResponse
    {
        if ($sourceType !== 'review' || $this->callerIsAdminTier()) {
            return null;
        }
        $receiverId = (int) DB::table('reviews')
            ->where('id', $sourceId)
            ->where('tenant_id', $itemTenantId)
            ->value('receiver_id');
        if ($receiverId === $callerId) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.broker_cannot_moderate_own_content'), null, 403);
        }

        return null;
    }

    /**
     * One row for a repeating event, as in the feed: hiding or removing that row
     * applies to every date (FeedActivityService::hideSeriesOf). The row is the
     * next date, or the last one once all are over. A date to come with a title,
     * text or picture no other has keeps its row, and is moderated on its own. A
     * hidden series is the row of its template, instead of its dates; a removed
     * one is not listed.
     *
     * Worked out once for the whole list, not for each row: the count reads every
     * row, and comparing each date with all the others took far too long.
     *
     * @return array{0: string, 1: list<mixed>} condition on `feed_activity fa`
     */
    private static function oneRowPerSeries(?int $tenantId): array
    {
        $tenant = $tenantId !== null ? 'AND series_date.tenant_id = ?' : '';
        $start = "TIMESTAMPDIFF(SECOND, '2000-01-01', start_time)";
        $toCome = FeedActivityService::DATE_TO_COME;

        return ["(fa.source_type <> 'event' OR (fa.id NOT IN (
            SELECT activity_id FROM (
                SELECT activity_id, ROW_NUMBER() OVER (
                    PARTITION BY tenant_id, parent_event_id, is_hidden, user_id, group_id
                    ORDER BY is_ahead DESC, is_postponed,
                        CASE WHEN is_ahead THEN {$start} ELSE -{$start} END,
                        CASE WHEN is_ahead THEN event_id ELSE -event_id END
                ) AS place, is_ahead AND COUNT(*) OVER (
                    PARTITION BY tenant_id, parent_event_id, is_hidden, user_id, group_id, is_ahead, title, text_hash, image_url
                ) = 1 AS is_its_own_post
                FROM (
                    SELECT date_post.id AS activity_id, series_date.id AS event_id, series_date.tenant_id,
                        series_date.parent_event_id, series_date.start_time, date_post.is_hidden, date_post.user_id,
                        date_post.group_id, date_post.title, MD5(date_post.content) AS text_hash, date_post.image_url,
                        {$toCome} AS is_ahead,
                        COALESCE(series_date.operational_status, 'scheduled') = 'postponed' AS is_postponed
                    FROM events series_date
                    JOIN feed_activity date_post ON date_post.tenant_id = series_date.tenant_id
                        AND date_post.source_type = 'event' AND date_post.source_id = series_date.id
                    WHERE series_date.parent_event_id IS NOT NULL {$tenant}
                ) series_dates
            ) ranked_dates
            WHERE place > 1 AND NOT is_its_own_post
        ) AND NOT EXISTS (
            SELECT 1
            FROM events hidden_date
            JOIN feed_activity hidden_series ON hidden_series.tenant_id = hidden_date.tenant_id
                AND hidden_series.source_type = 'event' AND hidden_series.source_id = hidden_date.parent_event_id
                AND hidden_series.is_hidden = 1
            WHERE hidden_date.id = fa.source_id AND hidden_date.tenant_id = fa.tenant_id
        ) AND COALESCE(JSON_VALUE(fa.metadata, '$.removed'), '') = ''))", array_merge([now()], $tenantId !== null ? [$tenantId] : [])];
    }

    public function index(): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();

        $page = $this->queryInt('page', 1, 1);
        $limit = $this->queryInt('limit', 20, 1, 100);
        $offset = ($page - 1) * $limit;
        $type = $this->query('type');
        $userId = $this->queryInt('user_id');
        $search = $this->query('search');
        $isHidden = $this->query('is_hidden');

        $conditions = [];
        $params = [];

        $effectiveTenantId = $this->resolveEffectiveTenantId($superAdmin, $tenantId);
        if ($effectiveTenantId !== null) {
            $conditions[] = 'fa.tenant_id = ?';
            $params[] = $effectiveTenantId;
        }

        if ($type) {
            $conditions[] = 'fa.source_type = ?';
            $params[] = $type;
        }

        if ($userId) {
            $conditions[] = 'fa.user_id = ?';
            $params[] = $userId;
        }

        if ($isHidden !== null) {
            if (in_array($isHidden, ['true', '1', 'yes'], true)) {
                $conditions[] = 'fa.is_hidden = 1';
            } elseif (in_array($isHidden, ['false', '0', 'no'], true)) {
                $conditions[] = 'fa.is_hidden = 0';
            }
            // Invalid values: silently ignore (don't filter by is_hidden)
        }

        if ($search) {
            $conditions[] = '(fa.content LIKE ? OR COALESCE(NULLIF(u.name, \'\'), CONCAT(u.first_name, \' \', u.last_name)) LIKE ?)';
            $searchPattern = '%' . addcslashes($search, '%_\\') . '%';
            $params[] = $searchPattern;
            $params[] = $searchPattern;
        }

        [$oneRow, $oneRowParams] = self::oneRowPerSeries($effectiveTenantId);
        $conditions[] = $oneRow;
        array_push($params, ...$oneRowParams);

        $where = implode(' AND ', $conditions);

        $total = (int) DB::selectOne(
            "SELECT COUNT(*) as total
             FROM feed_activity fa
             LEFT JOIN users u ON fa.user_id = u.id
             WHERE {$where}",
            $params
        )->total;

        // Use correlated subqueries instead of full-table GROUP BY derived tables
        // to avoid materializing the entire comments/likes tables on every request
        $rows = DB::select(
            "SELECT fa.id as activity_id, fa.source_type, fa.source_id, fa.user_id,
                    fa.tenant_id, fa.title, fa.content, fa.image_url,
                    fa.is_hidden, fa.is_visible, fa.created_at,
                    COALESCE(NULLIF(u.name, ''), CONCAT(u.first_name, ' ', u.last_name)) as user_name,
                    u.avatar_url as user_avatar,
                    t.name as tenant_name,
                    (SELECT COUNT(*) FROM comments c WHERE c.target_type = fa.source_type AND c.target_id = fa.source_id AND c.tenant_id = fa.tenant_id) as comments_count,
                    (SELECT COUNT(*) FROM reactions l WHERE l.target_type = fa.source_type AND l.target_id = fa.source_id AND l.tenant_id = fa.tenant_id) as likes_count
             FROM feed_activity fa
             LEFT JOIN users u ON fa.user_id = u.id
             LEFT JOIN tenants t ON fa.tenant_id = t.id
             WHERE {$where}
             ORDER BY fa.created_at DESC
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        $formatted = array_map(function ($row) {
            return [
                'id' => (int) $row->source_id,
                'activity_id' => (int) $row->activity_id,
                'user_id' => (int) $row->user_id,
                'tenant_id' => (int) $row->tenant_id,
                'tenant_name' => $row->tenant_name ?? 'Unknown',
                'user_name' => $row->user_name ?? 'Unknown',
                'user_avatar' => $row->user_avatar,
                'type' => $row->source_type ?? 'post',
                // Polls and goals often have a title and no body.
                'title' => $row->title ?? null,
                'content' => $row->content,
                'image_url' => $row->image_url ?? null,
                'likes_count' => (int) ($row->likes_count ?? 0),
                'comments_count' => (int) ($row->comments_count ?? 0),
                'is_hidden' => (bool) ($row->is_hidden ?? false),
                'created_at' => $row->created_at,
            ];
        }, $rows);

        return $this->respondWithPaginatedCollection($formatted, $total, $page, $limit);
    }

    /**
     * GET /api/v2/admin/feed/{id}
     *
     * Accepts query param ?type=<source_type> to look up non-post items.
     * Defaults to 'post' for backwards compatibility.
     */
    public function show(int $id): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();
        $sourceType = $this->query('type', 'post');

        $effectiveTenantId = $this->resolveEffectiveTenantId($superAdmin, $tenantId);
        $tenantWhere = $effectiveTenantId !== null ? 'fa.tenant_id = ?' : '1=1';
        $tenantParams = $effectiveTenantId !== null ? [$effectiveTenantId] : [];

        $row = DB::selectOne(
            "SELECT fa.id as activity_id, fa.source_type, fa.source_id, fa.user_id,
                    fa.tenant_id, fa.title, fa.content, fa.image_url,
                    fa.is_hidden, fa.is_visible, fa.created_at,
                    COALESCE(NULLIF(u.name, ''), CONCAT(u.first_name, ' ', u.last_name)) as user_name,
                    u.email as user_email, u.avatar_url as user_avatar,
                    t.name as tenant_name
             FROM feed_activity fa
             LEFT JOIN users u ON fa.user_id = u.id
             LEFT JOIN tenants t ON fa.tenant_id = t.id
             WHERE fa.source_id = ? AND fa.source_type = ? AND {$tenantWhere}",
            array_merge([$id, $sourceType], $tenantParams)
        );

        if (!$row) {
            return $this->respondWithError('NOT_FOUND', __('api.post_not_found'), null, 404);
        }

        $rowTenantId = (int) $row->tenant_id;
        $recentComments = DB::select(
            "SELECT c.*, u.name as user_name
             FROM comments c
             LEFT JOIN users u ON c.user_id = u.id
             WHERE c.target_type = ? AND c.target_id = ? AND c.tenant_id = ?
             ORDER BY c.created_at DESC
             LIMIT 10",
            [$row->source_type, $id, $rowTenantId]
        );

        return $this->respondWithData([
            'id' => (int) $row->source_id,
            'activity_id' => (int) $row->activity_id,
            'user_id' => (int) $row->user_id,
            'tenant_id' => (int) $row->tenant_id,
            'tenant_name' => $row->tenant_name ?? 'Unknown',
            'user_name' => $row->user_name ?? 'Unknown',
            'user_email' => $row->user_email,
            'user_avatar' => $row->user_avatar,
            'type' => $row->source_type ?? 'post',
            'content' => $row->content,
            'image_url' => $row->image_url ?? null,
            'is_hidden' => (bool) ($row->is_hidden ?? false),
            'created_at' => $row->created_at,
            'recent_comments' => $recentComments,
        ]);
    }

    /**
     * POST /api/v2/admin/feed/{id}/hide
     *
     * Accepts JSON body { "type": "listing" } to hide non-post items.
     * Defaults to 'post' for backwards compatibility.
     */
    public function hide(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();
        $sourceType = $this->input('type') ?? $this->query('type', 'post');

        $effectiveTenantId = $this->resolveEffectiveTenantId($superAdmin, $tenantId);
        $tenantWhere = $effectiveTenantId !== null ? 'tenant_id = ?' : '1=1';
        $tenantParams = $effectiveTenantId !== null ? [$effectiveTenantId] : [];

        $row = DB::selectOne(
            "SELECT id, tenant_id, user_id FROM feed_activity WHERE source_type = ? AND source_id = ? AND {$tenantWhere}",
            array_merge([$sourceType, $id], $tenantParams)
        );

        if (!$row) {
            return $this->respondWithError('NOT_FOUND', __('api.feed_item_not_found'), null, 404);
        }

        if ($effectiveTenantId !== null && (int)$row->tenant_id !== $effectiveTenantId) {
            return $this->respondWithError('FORBIDDEN', __('api.scope_violation'), null, 403);
        }

        if ($guard = $this->guardBrokerNotAuthor((int) $row->user_id, $adminId)) return $guard;
        if ($guard = $this->guardBrokerNotSubject((string) $sourceType, $id, (int) $row->tenant_id, $adminId)) return $guard;

        $itemTenantId = (int) $row->tenant_id;

        // Fix 10: wrap both UPDATEs in a transaction so feed_activity and
        // feed_posts cannot become out of sync if the second UPDATE fails.
        DB::transaction(function () use ($sourceType, $id, $itemTenantId) {
            // A repeating event is one post, so every date goes with it.
            if ($sourceType === 'event' && app(FeedActivityService::class)->hideSeriesOf($itemTenantId, $id)) {
                return;
            }

            // Hide from feed_activity (hides from main feed for all users)
            DB::update(
                "UPDATE feed_activity SET is_hidden = 1, is_visible = 0 WHERE source_type = ? AND source_id = ? AND tenant_id = ?",
                [$sourceType, $id, $itemTenantId]
            );

            // If the source is a post, also set is_hidden on the feed_posts row
            if ($sourceType === 'post') {
                DB::update(
                    "UPDATE feed_posts SET is_hidden = 1 WHERE id = ? AND tenant_id = ?",
                    [$id, $itemTenantId]
                );
            }
        });

        if ($sourceType === 'poll') {
            TenantContext::runForTenant($itemTenantId, static fn () => PollService::setHidden($id, true));
        }

        ActivityLog::log(
            $adminId,
            'hide_feed_item',
            "Hidden feed {$sourceType} #{$id} (tenant {$itemTenantId})"
        );

        // Notify the content creator that their post was hidden
        try {
            $feedItem = DB::selectOne(
                "SELECT user_id FROM feed_activity WHERE source_type = ? AND source_id = ? AND tenant_id = ? LIMIT 1",
                [$sourceType, $id, $itemTenantId]
            );
            if ($feedItem && $feedItem->user_id) {
                $authorId = (int) $feedItem->user_id;
                // In the author's language, not the administrator's.
                LocaleContext::withLocale($this->languageOf($authorId, $itemTenantId), function () use ($authorId, $itemTenantId): void {
                    Notification::createNotification(
                        $authorId,
                        __('api_controllers_3.admin_bells.post_hidden'),
                        null,
                        'moderation',
                        false,
                        $itemTenantId
                    );
                    \App\Services\NotificationDispatcher::fanOutPush($authorId, 'moderation', __('api_controllers_3.admin_bells.post_hidden'), '/feed');
                });
            }
        } catch (\Throwable $e) {
            Log::warning("AdminFeedController::hide notification failed for {$sourceType} #{$id}: " . $e->getMessage());
        }

        return $this->respondWithData(['success' => true, 'message' => __('api_controllers_1.admin_feed.item_hidden')]);
    }

    /**
     * DELETE /api/v2/admin/feed/{id}
     *
     * Accepts query param ?type=<source_type> to delete non-post items.
     * Defaults to 'post' for backwards compatibility.
     */
    public function destroy(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();
        $sourceType = $this->query('type', 'post');

        $effectiveTenantId = $this->resolveEffectiveTenantId($superAdmin, $tenantId);
        $tenantWhere = $effectiveTenantId !== null ? 'tenant_id = ?' : '1=1';
        $tenantParams = $effectiveTenantId !== null ? [$effectiveTenantId] : [];

        $row = DB::selectOne(
            "SELECT id, tenant_id, user_id FROM feed_activity WHERE source_type = ? AND source_id = ? AND {$tenantWhere}",
            array_merge([$sourceType, $id], $tenantParams)
        );

        if (!$row) {
            return $this->respondWithError('NOT_FOUND', __('api.feed_item_not_found'), null, 404);
        }

        if ($effectiveTenantId !== null && (int)$row->tenant_id !== $effectiveTenantId) {
            return $this->respondWithError('FORBIDDEN', __('api.scope_violation'), null, 403);
        }

        if ($guard = $this->guardBrokerNotAuthor((int) $row->user_id, $adminId)) return $guard;
        if ($guard = $this->guardBrokerNotSubject((string) $sourceType, $id, (int) $row->tenant_id, $adminId)) return $guard;

        $itemTenantId = (int) $row->tenant_id;

        // Capture creator user_id BEFORE deleting so we can notify them
        $creatorUserId = null;
        try {
            $feedItem = DB::selectOne(
                "SELECT user_id FROM feed_activity WHERE source_type = ? AND source_id = ? AND tenant_id = ? LIMIT 1",
                [$sourceType, $id, $itemTenantId]
            );
            $creatorUserId = $feedItem ? (int) $feedItem->user_id : null;
        } catch (\Throwable $e) {
            Log::warning("AdminFeedController::destroy failed to capture creator user_id for {$sourceType} #{$id}: " . $e->getMessage());
        }

        // A poll lives on its own page as well as in the feed, so removing it
        // here deletes the poll itself, votes and all.
        if ($sourceType === 'poll') {
            TenantContext::runForTenant($itemTenantId, static fn (): bool => PollService::deletePoll($id));
        }

        // A repeating event is one post: the next date must not take its place, so
        // the decision is kept. Only the post goes: the comments and reactions
        // belong to the page of each date.
        $isSeries = $sourceType === 'event'
            && app(FeedActivityService::class)->hideSeriesOf($itemTenantId, $id, removed: true);

        if (! $isSeries) {
            // Remove from feed_activity
            DB::delete("DELETE FROM feed_activity WHERE source_type = ? AND source_id = ? AND tenant_id = ?", [$sourceType, $id, $itemTenantId]);
            // Remove related engagement data
            DB::delete("DELETE FROM feed_hidden WHERE target_type = ? AND target_id = ? AND tenant_id = ?", [$sourceType, $id, $itemTenantId]);
            // Likes and reactions are one store (`reactions`).
            DB::delete("DELETE FROM reactions WHERE target_type = ? AND target_id = ? AND tenant_id = ?", [$sourceType, $id, $itemTenantId]);
            DB::delete("DELETE FROM comments WHERE target_type = ? AND target_id = ? AND tenant_id = ?", [$sourceType, $id, $itemTenantId]);
        }

        // If the source is a post, also soft-delete the feed_posts row
        if ($sourceType === 'post') {
            FeedPost::where('id', $id)->where('tenant_id', $itemTenantId)->delete();
        }

        ActivityLog::log(
            $adminId,
            'delete_feed_item',
            "Deleted feed {$sourceType} #{$id} (tenant {$itemTenantId})"
        );

        // Notify the content creator that their post was removed
        if ($creatorUserId) {
            try {
                // In the author's language, not the administrator's.
                LocaleContext::withLocale($this->languageOf($creatorUserId, $itemTenantId), function () use ($creatorUserId, $itemTenantId): void {
                    Notification::createNotification(
                        $creatorUserId,
                        __('api_controllers_3.admin_bells.post_removed'),
                        null,
                        'moderation',
                        false,
                        $itemTenantId
                    );
                    \App\Services\NotificationDispatcher::fanOutPush($creatorUserId, 'moderation', __('api_controllers_3.admin_bells.post_removed'), '/feed');
                });

                // The bell/push above give no reason or recourse. Send a durable
                // email with WHY it was removed and HOW to contest (DSA
                // transparency), in the author's own language.
                try {
                    $owner = DB::selectOne("SELECT email, preferred_language FROM users WHERE id = ? AND tenant_id = ?", [$creatorUserId, $itemTenantId]);
                    if ($owner && !empty($owner->email)) {
                        \App\I18n\LocaleContext::withLocale($owner, function () use ($owner, $itemTenantId): void {
                            $ct = __('emails_misc.content_enforcement.type_post');
                            $subject = __('emails_misc.content_enforcement.subject', ['content_type' => $ct]);
                            $html = \App\Core\EmailTemplateBuilder::make()
                                ->theme('danger')
                                ->title($subject)
                                ->paragraph(__('emails_misc.content_enforcement.body', ['content_type' => $ct]))
                                ->button(__('emails_misc.content_enforcement.cta'), \App\Core\EmailTemplateBuilder::tenantUrl('/help'))
                                ->render();
                            \App\Services\EmailDispatchService::sendRaw($owner->email, $subject, $html, null, null, null, 'moderation', ['tenant_id' => $itemTenantId]);
                        });
                    }
                } catch (\Throwable $emailError) {
                    Log::warning("AdminFeedController::destroy owner email failed: " . $emailError->getMessage());
                }
            } catch (\Throwable $e) {
                Log::warning("AdminFeedController::destroy notification failed for {$sourceType} #{$id}: " . $e->getMessage());
            }
        }

        return $this->respondWithData(['success' => true, 'message' => __('api_controllers_1.admin_feed.item_deleted')]);
    }

    /** The language a member reads their notices in. */
    private function languageOf(int $userId, int $tenantId): ?string
    {
        return DB::table('users')->where('id', $userId)->where('tenant_id', $tenantId)->value('preferred_language');
    }

    /**
     * POST /api/v2/admin/feed/grant-announcer
     *
     * Grant the municipality_announcer role to a user.
     * Body: { "user_id": int }
     */
    public function grantAnnouncer(): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $userId = (int) ($this->input('user_id') ?? 0);

        if (!$userId) {
            return $this->respondWithError('VALIDATION', __('api.user_id_required'), null, 422);
        }

        // Ensure the user belongs to this tenant
        $user = DB::selectOne(
            "SELECT id FROM users WHERE id = ? AND tenant_id = ? LIMIT 1",
            [$userId, $tenantId]
        );
        if (!$user) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found_in_tenant'), null, 404);
        }

        // Resolve role ID
        $role = DB::selectOne(
            "SELECT id FROM roles WHERE name = 'municipality_announcer' LIMIT 1"
        );
        if (!$role) {
            return $this->respondWithError('NOT_FOUND', __('api.municipal_announcer_role_missing_run_migrations'), null, 500);
        }

        // Idempotent insert
        DB::statement(
            "INSERT IGNORE INTO user_roles (user_id, role_id, tenant_id) VALUES (?, ?, ?)",
            [$userId, (int) $role->id, $tenantId]
        );

        ActivityLog::log($adminId, 'grant_municipality_announcer', "Granted municipality_announcer to user #{$userId} (tenant {$tenantId})");

        return $this->respondWithData(['success' => true, 'message' => __('api.municipal_announcer_role_granted')]);
    }

    /**
     * DELETE /api/v2/admin/feed/revoke-announcer/{user_id}
     *
     * Revoke the municipality_announcer role from a user.
     */
    public function revokeAnnouncer(int $userId): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();

        $role = DB::selectOne(
            "SELECT id FROM roles WHERE name = 'municipality_announcer' LIMIT 1"
        );
        if (!$role) {
            return $this->respondWithError('NOT_FOUND', __('api.municipal_announcer_role_missing'), null, 500);
        }

        $removed = DB::delete(
            "DELETE FROM user_roles WHERE user_id = ? AND role_id = ? AND tenant_id = ?",
            [$userId, (int) $role->id, $tenantId]
        );
        // F-520: nothing was removed, so do not say or log that it was.
        if ($removed === 0) {
            return $this->respondWithError('NOT_FOUND', __('api.municipal_announcer_role_missing'), null, 404);
        }

        ActivityLog::log($adminId, 'revoke_municipality_announcer', "Revoked municipality_announcer from user #{$userId} (tenant {$tenantId})");

        return $this->respondWithData(['success' => true, 'message' => __('api.municipal_announcer_role_revoked')]);
    }

    /**
     * GET /api/v2/admin/feed/stats
     */
    public function stats(): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();

        $effectiveTenantId = $this->resolveEffectiveTenantId($superAdmin, $tenantId);
        [$oneRow, $oneRowParams] = self::oneRowPerSeries($effectiveTenantId);

        if ($effectiveTenantId !== null) {
            $stats = DB::selectOne(
                "SELECT
                    COUNT(*) as total,
                    SUM(fa.is_hidden) as hidden,
                    (SELECT COUNT(*) FROM comments WHERE tenant_id = ?) as total_comments
                 FROM feed_activity fa
                 WHERE fa.tenant_id = ? AND {$oneRow}",
                [$effectiveTenantId, $effectiveTenantId, ...$oneRowParams]
            );
        } else {
            $stats = DB::selectOne(
                "SELECT
                    COUNT(*) as total,
                    SUM(fa.is_hidden) as hidden,
                    (SELECT COUNT(*) FROM comments) as total_comments
                 FROM feed_activity fa
                 WHERE {$oneRow}",
                $oneRowParams
            );
        }

        return $this->respondWithData([
            'total' => (int) ($stats->total ?? 0),
            'hidden' => (int) ($stats->hidden ?? 0),
            'total_comments' => (int) ($stats->total_comments ?? 0),
        ]);
    }
}
