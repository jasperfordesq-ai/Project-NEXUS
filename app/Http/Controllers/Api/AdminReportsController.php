<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Models\ActivityLog;
use App\Models\Notification;
use App\Services\IdeationChallengeService;
use App\Services\ReportQueueVisibility;
use App\Services\ReportTargetResolver;

/**
 * AdminReportsController -- Admin user and content report handling.
 *
 * Manage user-submitted reports (flagged content).
 * All endpoints require admin authentication.
 */
class AdminReportsController extends BaseApiController
{
    protected bool $isV2Api = true;

    /**
     * Check if the current user is a super admin.
     */
    private function isSuperAdmin(): bool
    {
        // Platform-level super admin only. A tenant super-admin is scoped to their
        // own tenant by design (see EnsureIsSuperAdmin / requirePlatformSuperAdmin);
        // they must not reach the cross-tenant moderation branches below.
        return $this->isPlatformSuperAdmin();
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
     * GET /api/v2/admin/reports
     *
     * Query params: page, limit, type, status, search
     */
    /**
     * Self-dealing guard: a broker/coordinator must not close a report they
     * filed themselves, one that targets them directly, or one about content
     * they own — they could otherwise bury complaints about their own conduct.
     * Content ownership comes from ReportTargetResolver (the same lookup the
     * report list shows as the item's author), with a separate lookup for the
     * reportable feed types its display mapping does not cover. For a review,
     * the member it is about is a party too. If a content row has been removed
     * or its type cannot be resolved, only an admin may close the report:
     * otherwise its former owner could remove it and bury the complaint.
     * Admin tiers retain full latitude.
     * See BrokerModerationAuthorizationTest (F-218).
     */
    private function guardBrokerNotParty(object $report, int $callerId): ?JsonResponse
    {
        if ($this->callerIsAdminTier()) {
            return null;
        }
        if (!app(ReportQueueVisibility::class)->brokerMayHandle($report, $callerId)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.broker_cannot_moderate_own_content'), null, 403);
        }
        return null;
    }

    public function index(): JsonResponse
    {
        $callerId = $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();

        $page = $this->queryInt('page', 1, 1);
        $limit = $this->queryInt('limit', 20, 1, 100);
        $offset = ($page - 1) * $limit;
        $type = $this->query('type');
        $status = $this->query('status');
        $search = $this->query('search');

        $conditions = [];
        $params = [];

        $effectiveTenantId = $this->resolveEffectiveTenantId($superAdmin, $tenantId);
        if ($effectiveTenantId !== null) {
            $conditions[] = 'r.tenant_id = ?';
            $params[] = $effectiveTenantId;
        }

        if ($type && in_array($type, ['listing', 'user', 'message', 'post', 'feed_post', 'comment', 'review', 'event', 'poll', 'challenge_idea', 'challenge_idea_comment'], true)) {
            $conditions[] = 'r.target_type = ?';
            $params[] = $type;
        }

        if ($status && in_array($status, ['open', 'pending', 'resolved', 'dismissed'], true)) {
            // Treat 'pending' and 'open' as equivalent (legacy compat)
            if ($status === 'pending') {
                $conditions[] = "r.status IN ('open', 'pending')";
            } else {
                $conditions[] = 'r.status = ?';
                $params[] = $status;
            }
        }

        if ($search) {
            $conditions[] = '(r.reason LIKE ? OR reporter.name LIKE ?)';
            $searchPattern = '%' . $search . '%';
            $params[] = $searchPattern;
            $params[] = $searchPattern;
        }

        $where = !empty($conditions) ? implode(' AND ', $conditions) : '1=1';

        $select = "SELECT r.*, reporter.name as reporter_name, reporter.avatar_url as reporter_avatar, t.name as tenant_name
             FROM reports r
             LEFT JOIN users reporter ON r.reporter_id = reporter.id
             LEFT JOIN tenants t ON r.tenant_id = t.id";

        if ($this->callerIsAdminTier()) {
            $total = (int) DB::selectOne(
                "SELECT COUNT(*) as total FROM reports r LEFT JOIN users reporter ON r.reporter_id = reporter.id WHERE {$where}",
                $params
            )->total;

            $reports = DB::select(
                "{$select} WHERE {$where} ORDER BY r.created_at DESC, r.id DESC LIMIT ? OFFSET ?",
                array_merge($params, [$limit, $offset])
            );
        } else {
            // F-454: the read side of F-218. A caller below admin tier does not
            // see reports they are a party to — the queue would otherwise hand
            // the reported person the complainant's name and the complaint
            // itself. This is a list, so the row is excluded rather than the
            // route refused.
            //
            // F-549: filter EVERY matching report before paging. Filtering only
            // the page being returned left withheld reports on other pages in
            // the total, so the gap between total and reachable rows told the
            // broker how many complaints were about them. The dashboard's
            // open-reports count uses the same rule (ReportQueueVisibility).
            $candidates = DB::select(
                "SELECT r.id, r.tenant_id, r.reporter_id, r.target_type, r.target_id, r.target_author_id
                 FROM reports r LEFT JOIN users reporter ON r.reporter_id = reporter.id
                 WHERE {$where} ORDER BY r.created_at DESC, r.id DESC",
                $params
            );
            $visibleIds = array_map(
                static fn (object $row) => (int) $row->id,
                app(ReportQueueVisibility::class)->filterForBroker($candidates, $callerId),
            );
            $total = count($visibleIds);
            $pageIds = array_slice($visibleIds, $offset, $limit);

            $reports = [];
            if ($pageIds !== []) {
                $placeholders = implode(',', array_fill(0, count($pageIds), '?'));
                $reports = DB::select(
                    "{$select} WHERE r.id IN ({$placeholders}) ORDER BY r.created_at DESC, r.id DESC",
                    $pageIds
                );
            }
        }

        $targets = ReportTargetResolver::resolveMany($reports);
        $formatted = array_map(fn ($report) => $this->formatReport($report, $targets), $reports);

        return $this->respondWithPaginatedCollection($formatted, $total, $page, $limit);
    }

    /**
     * GET /api/v2/admin/reports/{id}
     */
    public function show(int $id): JsonResponse
    {
        $callerId = $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();

        if ($superAdmin) {
            $report = DB::selectOne(
                "SELECT r.*, reporter.name as reporter_name, reporter.avatar_url as reporter_avatar, t.name as tenant_name
                 FROM reports r
                 LEFT JOIN users reporter ON r.reporter_id = reporter.id
                 LEFT JOIN tenants t ON r.tenant_id = t.id
                 WHERE r.id = ?",
                [$id]
            );
        } else {
            $report = DB::selectOne(
                "SELECT r.*, reporter.name as reporter_name, reporter.avatar_url as reporter_avatar, t.name as tenant_name
                 FROM reports r
                 LEFT JOIN users reporter ON r.reporter_id = reporter.id
                 LEFT JOIN tenants t ON r.tenant_id = t.id
                 WHERE r.id = ? AND r.tenant_id = ?",
                [$id, $tenantId]
            );
        }

        if (!$report) {
            return $this->respondWithError('NOT_FOUND', __('api.report_not_found'), null, 404);
        }

        // F-454: the reported person, and the owner of the reported content,
        // must not read the complaint — it names who filed it and what they
        // wrote. The platform already withholds exactly this from a reported
        // seller (MarketplaceReportService::formatReportForViewer()).
        if ($refusal = $this->guardBrokerNotParty($report, $callerId)) {
            return $refusal;
        }

        $targets = ReportTargetResolver::resolveMany([$report]);

        return $this->respondWithData($this->formatReport($report, $targets));
    }

    /**
     * The page of a reported idea, or of the idea a reported comment is on. Null where
     * the caller would only meet "not found" there: another community's idea, or one a
     * coordinator may not read (withdrawn, archived challenge, a block between them).
     *
     * @param array<string,mixed> $target
     */
    private function pageCallerCanOpen(object $report, array $target): ?string
    {
        if (
            !isset($target['target_url'], $target['target_idea_id'])
            || (int) $report->tenant_id !== (int) $this->getTenantId()
            || !TenantContext::hasFeature('ideation_challenges')
        ) {
            return null;
        }
        $idea = app(IdeationChallengeService::class)
            ->getIdeaById((int) $target['target_idea_id'], (int) $this->getUserId());

        return $idea !== null ? (string) $target['target_url'] : null;
    }

    /**
     * Whether the caller may delete what this report is about, from the report.
     * Only an idea or a comment on one: other content has its own moderation page.
     * Below admin tier nobody deletes their own words, or a comment on their own
     * idea. A dismissed report said that nothing was wrong.
     *
     * @param array<string,mixed> $target
     */
    private function callerMayRemoveContent(object $report, array $target): bool
    {
        if (
            !in_array($report->target_type, ['challenge_idea', 'challenge_idea_comment'], true)
            || !isset($target['target_idea_id'])
            || $report->status === 'dismissed'
        ) {
            return false;
        }

        return $this->callerIsAdminTier() || !in_array(
            (int) $this->getUserId(),
            [$target['target_author_id'] ?? null, $target['target_idea_author_id'] ?? null],
            true
        );
    }

    /**
     * Shape a report row for the API, merging resolved target metadata.
     *
     * @param array<string,array<string,mixed>> $targets Keyed "{target_type}:{target_id}"
     * @return array<string,mixed>
     */
    private function formatReport(object $report, array $targets): array
    {
        $key = "{$report->target_type}:" . (int) $report->target_id;
        $target = $targets[$key] ?? [];

        return [
            'id' => (int) $report->id,
            'tenant_id' => (int) $report->tenant_id,
            'tenant_name' => $report->tenant_name ?? 'Unknown',
            'reporter_id' => (int) $report->reporter_id,
            'reporter_name' => $report->reporter_name ?? 'Unknown',
            'reporter_avatar' => $report->reporter_avatar,
            'content_type' => $report->target_type,
            'target_id' => (int) $report->target_id,
            'target_label' => $target['target_label'] ?? null,
            // A reported message, idea or comment is shown as it was when
            // reported, so its author cannot edit or delete the evidence away.
            'target_preview' => ($report->target_snapshot ?? null) ?: ($target['target_preview'] ?? null),
            'target_avatar' => $target['target_avatar'] ?? null,
            'target_author_id' => $target['target_author_id'] ?? null,
            'target_author_name' => $target['target_author_name'] ?? null,
            'target_exists' => $target['target_exists'] ?? true,
            'target_words_kept' => (string) ($report->target_snapshot ?? '') !== '',
            'target_url' => $this->pageCallerCanOpen($report, $target),
            'can_remove_content' => $this->callerMayRemoveContent($report, $target),
            'reason' => $report->reason,
            'category' => $report->category ?? null,
            'status' => $report->status,
            'created_at' => $report->created_at,
            'updated_at' => $report->updated_at ?? $report->created_at,
        ];
    }

    /**
     * POST /api/v2/admin/reports/{id}/resolve
     */
    public function resolve(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();

        if ($superAdmin) {
            $report = DB::selectOne("SELECT id, status, tenant_id, reporter_id, target_type, target_id, target_author_id FROM reports WHERE id = ?", [$id]);
        } else {
            $report = DB::selectOne("SELECT id, status, tenant_id, reporter_id, target_type, target_id, target_author_id FROM reports WHERE id = ? AND tenant_id = ?", [$id, $tenantId]);
        }

        if (!$report) {
            return $this->respondWithError('NOT_FOUND', __('api.report_not_found'), null, 404);
        }

        if ($guard = $this->guardBrokerNotParty($report, $adminId)) return $guard;

        if (!in_array($report->status, ['open', 'pending'], true)) {
            return $this->respondWithError('ALREADY_PROCESSED', __('api.report_already_status', ['status' => $report->status]), null, 400);
        }

        $reportTenantId = (int) $report->tenant_id;

        DB::update(
            "UPDATE reports SET status = 'resolved', updated_at = NOW() WHERE id = ? AND tenant_id = ?",
            [$id, $reportTenantId]
        );

        ActivityLog::log(
            $adminId,
            'resolve_report',
            "Resolved report ID {$id}" . ($superAdmin ? " (tenant {$reportTenantId})" : '')
        );

        // Notify the report creator, rendered in the reporter's preferred
        // language (scoped to the report's tenant for the super-admin path).
        try {
            $reporterId = (int) $report->reporter_id;

            if ($reporterId) {
                $link = $report->target_type && $report->target_id
                    ? \App\Services\SocialNotificationService::getContentLink(
                        (string) $report->target_type,
                        (int) $report->target_id,
                    )
                    : null;

                $recipient = DB::table('users')
                    ->where('id', $reporterId)
                    ->where('tenant_id', $reportTenantId)
                    ->select(['preferred_language'])
                    ->first();

                LocaleContext::withLocale($recipient, function () use ($reporterId, $link) {
                    $msg = __('api_controllers_3.admin_bells.report_resolved');
                    Notification::createNotification(
                        $reporterId,
                        $msg,
                        $link,
                        'moderation',
                        false
                    );
                    \App\Services\NotificationDispatcher::fanOutPush((int) ($reporterId), 'moderation', $msg, $link);
                });
            }
        } catch (\Throwable $e) {
            Log::warning("AdminReportsController::resolve notification failed: " . $e->getMessage());
        }

        return $this->respondWithData(['success' => true, 'message' => __('api_controllers_1.admin_reports.report_resolved')]);
    }

    /**
     * POST /api/v2/admin/reports/{id}/dismiss
     */
    public function dismiss(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();

        if ($superAdmin) {
            $report = DB::selectOne("SELECT id, status, tenant_id, reporter_id, target_type, target_id, target_author_id FROM reports WHERE id = ?", [$id]);
        } else {
            $report = DB::selectOne("SELECT id, status, tenant_id, reporter_id, target_type, target_id, target_author_id FROM reports WHERE id = ? AND tenant_id = ?", [$id, $tenantId]);
        }

        if (!$report) {
            return $this->respondWithError('NOT_FOUND', __('api.report_not_found'), null, 404);
        }

        if ($guard = $this->guardBrokerNotParty($report, $adminId)) return $guard;

        if (!in_array($report->status, ['open', 'pending'], true)) {
            return $this->respondWithError('ALREADY_PROCESSED', __('api.report_already_status', ['status' => $report->status]), null, 400);
        }

        $reportTenantId = (int) $report->tenant_id;

        DB::update(
            "UPDATE reports SET status = 'dismissed', updated_at = NOW() WHERE id = ? AND tenant_id = ?",
            [$id, $reportTenantId]
        );

        ActivityLog::log(
            $adminId,
            'dismiss_report',
            "Dismissed report ID {$id}" . ($superAdmin ? " (tenant {$reportTenantId})" : '')
        );

        // Notify the report creator (neutral wording — "reviewed" not
        // "dismissed"), rendered in the reporter's preferred language (scoped to
        // the report's tenant for the super-admin path).
        try {
            $reporterId = (int) $report->reporter_id;

            if ($reporterId) {
                $recipient = DB::table('users')
                    ->where('id', $reporterId)
                    ->where('tenant_id', $reportTenantId)
                    ->select(['preferred_language'])
                    ->first();

                LocaleContext::withLocale($recipient, function () use ($reporterId) {
                    $msg = __('api_controllers_3.admin_bells.report_reviewed');
                    Notification::createNotification(
                        $reporterId,
                        $msg,
                        null,
                        'moderation',
                        false
                    );
                    \App\Services\NotificationDispatcher::fanOutPush((int) ($reporterId), 'moderation', $msg, '/notifications');
                });
            }
        } catch (\Throwable $e) {
            Log::warning("AdminReportsController::dismiss notification failed: " . $e->getMessage());
        }

        return $this->respondWithData(['success' => true, 'message' => __('api_controllers_1.admin_reports.report_dismissed')]);
    }

    /**
     * DELETE /api/v2/admin/reports/{id}/content
     *
     * Delete the reported idea, or the reported comment on an idea. The report
     * stays open, with the words and their author, until it is closed.
     */
    public function removeContent(int $id): JsonResponse
    {
        $callerId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $superAdmin = $this->isSuperAdmin();

        $report = DB::table('reports')
            ->where('id', $id)
            ->when(!$superAdmin, fn ($query) => $query->where('tenant_id', $tenantId))
            ->first(['id', 'status', 'tenant_id', 'reporter_id', 'target_type', 'target_id', 'target_author_id']);

        if (!$report) {
            return $this->respondWithError('NOT_FOUND', __('api.report_not_found'), null, 404);
        }
        if ($guard = $this->guardBrokerNotParty($report, $callerId)) return $guard;

        $type = (string) $report->target_type;
        if (!in_array($type, ['challenge_idea', 'challenge_idea_comment'], true)) {
            return $this->respondWithError('INVALID_TYPE', __('api.invalid_type'), null, 400);
        }
        if ($report->status === 'dismissed') {
            return $this->respondWithError('ALREADY_PROCESSED', __('api.report_already_status', ['status' => $report->status]), null, 400);
        }

        $isIdea = $type === 'challenge_idea';
        $contentId = (int) $report->target_id;
        $reportTenantId = (int) $report->tenant_id;
        $target = ReportTargetResolver::resolveMany([$report])["{$type}:{$contentId}"] ?? [];
        $gone = fn () => $this->respondWithError('NOT_FOUND', __($isIdea ? 'api.idea_not_found' : 'api.comment_not_found'), null, 404);

        if (!isset($target['target_idea_id'])) {
            return $gone();
        }
        if (!$this->callerMayRemoveContent($report, $target)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.broker_cannot_moderate_own_content'), null, 403);
        }

        // In the content's own community: a platform administrator may be in another.
        $removed = TenantContext::runForTenant(
            $reportTenantId,
            static fn (): bool => app(IdeationChallengeService::class)->removeReported($type, $contentId)
        );
        if (!$removed) {
            return $gone();
        }

        ActivityLog::log(
            $callerId,
            $isIdea ? 'delete_reported_idea' : 'delete_reported_idea_comment',
            ($isIdea ? "Deleted idea #{$contentId}" : "Deleted comment #{$contentId} on idea #{$target['target_idea_id']}")
                . " after report ID {$id}" . ($superAdmin ? " (tenant {$reportTenantId})" : '')
        );

        $authorId = (int) ($target['target_author_id'] ?? 0);
        if ($authorId > 0 && $authorId !== $callerId) {
            $this->tellAuthorOfRemoval($authorId, $reportTenantId, $isIdea ? (string) $target['target_label'] : null);
        }

        return $this->respondWithData(['success' => true]);
    }

    /**
     * Tell the author, in their own language, that a moderator removed their idea
     * or comment, and by email why and how to contest it — as for a post or an
     * ordinary comment. Who reported it is never said.
     */
    private function tellAuthorOfRemoval(int $authorId, int $tenantId, ?string $ideaTitle): void
    {
        try {
            TenantContext::runForTenant($tenantId, static function () use ($authorId, $tenantId, $ideaTitle): void {
                $author = DB::table('users')->where('id', $authorId)->where('tenant_id', $tenantId)
                    ->first(['email', 'preferred_language']);
                if (!$author) {
                    return;
                }

                LocaleContext::withLocale($author, static function () use ($author, $authorId, $tenantId, $ideaTitle): void {
                    $message = $ideaTitle !== null
                        ? __('api_controllers_3.admin_bells.idea_removed', ['title' => $ideaTitle])
                        : __('api_controllers_3.admin_bells.comment_removed');
                    Notification::createNotification($authorId, $message, null, 'moderation', true);
                    \App\Services\NotificationDispatcher::fanOutPush($authorId, 'moderation', $message, '/notifications');

                    if (empty($author->email)) {
                        return;
                    }
                    $contentType = __('emails_misc.content_enforcement.' . ($ideaTitle !== null ? 'type_content' : 'type_comment'));
                    $html = \App\Core\EmailTemplateBuilder::make()
                        ->theme('danger')
                        ->title($message)
                        ->paragraph(__('emails_misc.content_enforcement.body', ['content_type' => $contentType]))
                        ->button(__('emails_misc.content_enforcement.cta'), \App\Core\EmailTemplateBuilder::tenantUrl('/help'))
                        ->render();
                    \App\Services\EmailDispatchService::sendRaw($author->email, $message, $html, null, null, null, 'moderation', ['tenant_id' => $tenantId]);
                });
            });
        } catch (\Throwable $e) {
            // The content is gone already: a failed notice must not read as a failed delete.
            Log::warning('AdminReportsController::removeContent author notice failed: ' . $e->getMessage());
        }
    }

    /**
     * GET /api/v2/admin/reports/stats
     */
    public function stats(): JsonResponse
    {
        $callerId = $this->requireBrokerOrAdmin();
        $superAdmin = $this->isSuperAdmin();
        $tenantId = $this->getTenantId();

        $effectiveTenantId = $this->resolveEffectiveTenantId($superAdmin, $tenantId);
        $tenantWhere = $effectiveTenantId !== null ? 'tenant_id = ?' : '1=1';
        $tenantParams = $effectiveTenantId !== null ? [$effectiveTenantId] : [];

        // F-549: below admin tier these boxes count the queue the caller can
        // reach. Counting every report made "Pending" minus the visible rows
        // the number of complaints about the caller (F-454 withholds those).
        if (!$this->callerIsAdminTier()) {
            $visible = app(ReportQueueVisibility::class)->filterForBroker(
                DB::select(
                    "SELECT id, tenant_id, reporter_id, target_type, target_id, target_author_id, status FROM reports WHERE {$tenantWhere}",
                    $tenantParams
                ),
                $callerId
            );
            $byStatus = fn (array $statuses) => count(array_filter(
                $visible,
                static fn (object $r) => in_array($r->status, $statuses, true),
            ));

            return $this->respondWithData([
                'total' => count($visible),
                'pending' => $byStatus(['open', 'pending']),
                'resolved' => $byStatus(['resolved']),
                'dismissed' => $byStatus(['dismissed']),
            ]);
        }

        $stats = DB::selectOne(
            "SELECT
                COUNT(*) as total,
                SUM(CASE WHEN status IN ('open', 'pending') THEN 1 ELSE 0 END) as pending,
                SUM(CASE WHEN status = 'resolved' THEN 1 ELSE 0 END) as resolved,
                SUM(CASE WHEN status = 'dismissed' THEN 1 ELSE 0 END) as dismissed
             FROM reports
             WHERE {$tenantWhere}",
            $tenantParams
        );

        return $this->respondWithData([
            'total' => (int) ($stats->total ?? 0),
            'pending' => (int) ($stats->pending ?? 0),
            'resolved' => (int) ($stats->resolved ?? 0),
            'dismissed' => (int) ($stats->dismissed ?? 0),
        ]);
    }
}
