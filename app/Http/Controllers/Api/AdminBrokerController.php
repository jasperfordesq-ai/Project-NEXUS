<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use App\Core\AudioUploader;
use Illuminate\Support\Facades\DB;
use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Services\AuditLogService;
use App\Services\BrokerControlConfigService;
use App\Services\ExchangeWorkflowService;
use App\Services\GroupExchangeApprovalService;
use App\Services\ListingRiskTagService;
use App\Services\BrokerMessageVisibilityService;
use App\Services\NotificationDispatcher;
use App\Models\Notification;
use App\Support\UserDisplayName;
use App\Support\Authorization\AdminTier;
use App\Support\Members\PendingApproval;

/**
 * AdminBrokerController -- Admin time-broker exchange monitoring and risk management.
 *
 * Converted from legacy delegation to direct DB/service calls.
 */
class AdminBrokerController extends BaseApiController
{
    protected bool $isV2Api = true;

    /**
     * Keys that may still sit in a community's stored broker_config but no
     * longer control anything. They are stripped from every read and dropped
     * from the stored JSON on the next save.
     *
     * `exchange_workflow_enabled` was a second, hidden on/off switch for
     * exchanges. Exchanges are now switched on and off only by the
     * `exchange_workflow` feature in Module Configuration.
     *
     * `broker_visible_to_members`, `show_broker_name` and
     * `broker_contact_email` (removed 1 Dec 2026, owner decision) were offered
     * as "what members can see about broker oversight" and saved, but no
     * member page, email or notification ever read them. Stripping them here
     * also drops a stored contact email address on the next save.
     *
     * The eight below them (removed 1 Dec 2026, owner decision) were offered
     * on the broker Configuration page and saved, but nothing on the server
     * or in any client acted on them: risk tagging is always on, exchanges
     * have no timeout, confirmation deadline or approval expiry, and hour
     * adjustment is always allowed within `max_hour_variance_percent`.
     *
     * `require_approval_high_risk` and `enforce_insurance_on_exchanges`
     * (removed 1 Dec 2026, owner decision) read as protections but enforced
     * nothing. What holds an exchange is unchanged: broker approval
     * (`broker_approval_required`, with `auto_approve_low_risk` still sending
     * high-risk listings to a broker), and a listing risk tag that requires
     * insurance.
     *
     * @var list<string>
     */
    private const RETIRED_CONFIG_KEYS = [
        'vetting_enabled',
        'enforce_vetting_on_exchanges',
        'vetting_expiry_warning_days',
        'exchange_workflow_enabled',
        'broker_visible_to_members',
        'show_broker_name',
        'broker_contact_email',
        'broker_copy_threshold_hours',
        'risk_tagging_enabled',
        'auto_flag_high_risk',
        'notify_on_high_risk_match',
        'exchange_timeout_days',
        'confirmation_deadline_hours',
        'expiry_hours',
        'allow_hour_adjustment',
        'require_approval_high_risk',
        'enforce_insurance_on_exchanges',
        // Accepted and stored, but on no screen and read by nothing.
        'require_broker_approval_new_members',
        'require_broker_approval_high_risk',
        'require_broker_approval_over_hours',
    ];

    public function __construct(
        private readonly BrokerControlConfigService $brokerControlConfigService,
        private readonly BrokerMessageVisibilityService $brokerMessageVisibilityService,
        private readonly ExchangeWorkflowService $exchangeWorkflowService,
        private readonly NotificationDispatcher $notificationDispatcher,
        private readonly AuditLogService $auditLogService,
    ) {}

    /** @param array<string, mixed> $config @return array<string, mixed> */
    private function withoutRetiredConfig(array $config): array
    {
        return array_diff_key($config, array_flip(self::RETIRED_CONFIG_KEYS));
    }

    // ============================================
    // HELPERS
    // ============================================
    //
    // NOTE — SQL injection safety:
    // All dynamic WHERE / ORDER BY clauses in this controller are built from
    // hardcoded, whitelisted SQL fragments stored in $conditions arrays.
    // User input is NEVER interpolated into SQL strings; it is always bound
    // via parameterised placeholders (?).  The $where variable only ever
    // contains literal strings assembled by this controller, not raw request data.
    // ORDER BY columns are validated against explicit whitelists before use.

    /**
     * Platform-level super admin check — used to gate cross-tenant access via
     * `?tenant_id=` query overrides on the broker dashboard, exchanges,
     * messages, etc.
     *
     * IMPORTANT: this MUST NOT include `is_tenant_super_admin`. A
     * tenant-super-admin is scoped to their own tenant by design — letting
     * them pass `?tenant_id=N` to read another tenant's broker data is a
     * cross-tenant data-leak. Only true platform-level admins
     * (role=super_admin/god or is_super_admin flag) get the override.
     */
    private function isSuperAdmin(): bool
    {
        $user = $this->resolveUserObject();
        $role = $user->role ?? 'member';
        if (in_array($role, ['super_admin', 'god'], true)) {
            return true;
        }
        return (bool) ($user->is_super_admin ?? false);
    }

    /**
     * Caller's role label for audit-log context. Brokers, coordinators, and
     * admins all reach these endpoints via broker-or-admin middleware; the
     * audit log treated them identically until this helper. Tagging the role
     * lets a downstream auditor distinguish a broker's flag/approve from an
     * admin's, which matters for accountability and for spotting privilege
     * misuse without joining back to users.role at audit-read time.
     */
    private function resolveActorRole(): string
    {
        $user = $this->resolveUserObject();
        $role = (string) ($user->role ?? '');
        if ($role !== '') {
            return $role;
        }
        if (($user->is_super_admin ?? false) || ($user->is_god ?? false)) {
            return 'super_admin';
        }
        if (($user->is_tenant_super_admin ?? false)) {
            return 'tenant_super_admin';
        }
        if (($user->is_admin ?? false)) {
            return 'admin';
        }
        return 'unknown';
    }

    private function resolveUserObject(): object
    {
        $user = \Illuminate\Support\Facades\Auth::user();
        if ($user) {
            return $user;
        }
        $userId = \Illuminate\Support\Facades\Auth::id() ?? $this->getOptionalUserId();
        if ($userId) {
            $row = DB::selectOne(
                "SELECT id, role, is_super_admin, is_tenant_super_admin FROM users WHERE id = ?",
                [$userId]
            );
            if ($row) {
                return $row;
            }
        }
        return (object) ['role' => 'member'];
    }

    private function resolveEffectiveTenantId(bool $isSuperAdmin, int $tenantId): ?int
    {
        $filterRaw = request()->query('tenant_id');
        if ($isSuperAdmin) {
            if ($filterRaw === 'all') {
                \Illuminate\Support\Facades\Log::warning('Super admin accessed all-tenant data', [
                    'admin_user_id' => \Illuminate\Support\Facades\Auth::id() ?? request()->header('X-User-Id'),
                    'endpoint'      => request()->path(),
                    'ip'            => request()->ip(),
                ]);
                return null;
            }
            if ($filterRaw !== null && is_numeric($filterRaw)) {
                \Illuminate\Support\Facades\Log::info('Super admin filtered to specific tenant', [
                    'admin_user_id'    => \Illuminate\Support\Facades\Auth::id() ?? request()->header('X-User-Id'),
                    'target_tenant_id' => (int) $filterRaw,
                    'endpoint'         => request()->path(),
                    'ip'               => request()->ip(),
                ]);
                return (int) $filterRaw;
            }
            return $tenantId;
        }
        return $tenantId;
    }

    // ============================================
    // DASHBOARD
    // ============================================

    /**
     * GET /api/v2/admin/broker/dashboard
     *
     * Query parameters:
     *  - `activity_limit` (1–100, default 20): rows in `recent_activity`.
     *  - `only=activity`: return `recent_activity` alone and skip every count,
     *    for the dashboard's "See all" drawer, which pages the feed without a
     *    second route.
     */
    public function dashboard(): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();
        $effectiveTenantId = $this->resolveEffectiveTenantId($isSuperAdmin, $tenantId);

        // Single-source tenant boundary: a non-super-admin who somehow
        // reaches this method without a bound tenant (auth without tenant
        // slug, middleware ordering bug) must NOT see cross-tenant
        // aggregates. Previously this guard only existed before the
        // recent_activity query — the eight count queries above it ran
        // with `WHERE 1=1` in that case and silently aggregated across
        // every tenant. Keep the guard here so every metric below
        // benefits.
        if (!$isSuperAdmin && $effectiveTenantId === null) {
            return $this->respondWithError('TENANT_CONTEXT_ERROR', __('api.tenant_context_error'), null, 403);
        }

        // Track which metrics failed to load so the response shape lets the
        // frontend distinguish "real zero" from "we couldn't compute this".
        // A safeguarding dashboard that silently coerces DB errors to zero
        // is dangerous — the user sees a clean dashboard during exactly the
        // moments they need it most.
        $failedMetrics = [];
        $activityLimit = $this->queryInt('activity_limit', 20, 1, 100) ?? 20;

        if ($this->query('only') === 'activity') {
            $recentActivity = [];
            try {
                $recentActivity = $this->recentBrokerActivity($effectiveTenantId, $activityLimit, $viewerId);
            } catch (\Exception $e) {
                $failedMetrics[] = 'recent_activity';
                \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard recent_activity failed: ' . $e->getMessage());
            }

            return $this->respondWithData([
                'recent_activity' => $recentActivity,
                '_partial' => !empty($failedMetrics),
                '_failed_metrics' => $failedMetrics,
            ]);
        }

        $tenantWhere = $effectiveTenantId !== null ? 'tenant_id = ?' : '1=1';
        $tenantParams = $effectiveTenantId !== null ? [$effectiveTenantId] : [];

        // One definition per queue, shared by the tile's count, the age of its
        // oldest item and its trend, so the three can never disagree with each
        // other or with the list the tile opens.
        //
        // F-436: the Messages queues withhold the viewer's own conversations,
        // so every message figure must too, or a broker who is a party to a
        // copied message sees a number the list never reaches.
        $exchangeQueueWhere = "{$tenantWhere} AND status IN ('pending_broker', 'disputed')";
        $messageSelfExclusion = 'sender_id <> ? AND receiver_id <> ?';
        $messageParams = array_merge($tenantParams, [$viewerId, $viewerId]);
        $unreviewedQueueWhere = "{$tenantWhere} AND reviewed_at IS NULL AND {$messageSelfExclusion}";
        $urgentQueueWhere = "{$tenantWhere} AND flagged = 1 AND reviewed_at IS NULL AND {$messageSelfExclusion}";
        $pendingMembersWhere = "{$tenantWhere} AND " . PendingApproval::sql();
        $openReportsWhere = "{$tenantWhere} AND status IN ('open', 'pending')";

        // When each queue's oldest item arrived (ISO-8601), or null when the
        // queue is empty or the figure could not be read. Filled in beside the
        // matching count below, from the same WHERE.
        $oldestWaiting = [
            'pending_exchanges' => null,
            'pending_group_exchanges' => null,
            'unreviewed_messages' => null,
            'safeguarding_alerts' => null,
            'open_reports' => null,
            'pending_members' => null,
            'vetting_review_requests' => null,
        ];

        $pendingExchanges = 0;
        try {
            $row = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM exchange_requests WHERE {$exchangeQueueWhere}",
                $tenantParams
            );
            $pendingExchanges = (int) ($row->cnt ?? 0);
        } catch (\Exception $e) {
            $failedMetrics[] = 'pending_exchanges';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard pending_exchanges failed: ' . $e->getMessage());
        }

        // Count and oldest from the queue's own query, which leaves out the
        // viewer's own exchanges just as the page does.
        $pendingGroupExchanges = 0;
        try {
            $waiting = app(GroupExchangeApprovalService::class)->waitingFor($viewerId, $effectiveTenantId);
            $pendingGroupExchanges = (clone $waiting)->count();
            $oldestWaiting['pending_group_exchanges'] = $this->isoTimestamp($waiting->min('e.approval_requested_at'));
        } catch (\Exception $e) {
            $failedMetrics[] = 'pending_group_exchanges';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard pending_group_exchanges failed: ' . $e->getMessage());
        }

        $unreviewedMessages = 0;
        try {
            $row = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM broker_message_copies WHERE {$unreviewedQueueWhere}",
                $messageParams
            );
            $unreviewedMessages = (int) ($row->cnt ?? 0);
        } catch (\Exception $e) {
            $failedMetrics[] = 'unreviewed_messages';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard unreviewed_messages failed: ' . $e->getMessage());
        }

        $highRiskListings = 0;
        try {
            $row = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM listing_risk_tags WHERE {$tenantWhere} AND risk_level IN ('high', 'critical')",
                $tenantParams
            );
            $highRiskListings = (int) ($row->cnt ?? 0);
        } catch (\Exception $e) {
            $failedMetrics[] = 'high_risk_listings';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard high_risk_listings failed: ' . $e->getMessage());
        }

        $monitoredUsers = 0;
        try {
            $row = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM user_messaging_restrictions WHERE {$tenantWhere} AND under_monitoring = 1 AND (monitoring_expires_at IS NULL OR monitoring_expires_at > NOW())",
                $tenantParams
            );
            $monitoredUsers = (int) ($row->cnt ?? 0);
        } catch (\Exception $e) {
            $failedMetrics[] = 'monitored_users';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard monitored_users failed: ' . $e->getMessage());
        }

        $vettingReviewRequests = 0;
        try {
            if ($effectiveTenantId !== null) {
                // The tile links to the Vetting page's "review requested"
                // filter; count with the service that filter uses, so requests
                // made under a previous jurisdiction policy or by a deleted
                // member are neither counted nor listed.
                $vettingReviewRequests = app(\App\Services\MemberVettingAttestationService::class)
                    ->countPendingReviewRequests($effectiveTenantId);
            } else {
                // All-tenant aggregate (super admin, ?tenant_id=all): no single
                // page lists this, so the raw cross-tenant count is kept.
                $row = DB::selectOne(
                    "SELECT COUNT(*) as cnt
                     FROM safeguarding_vetting_review_requests
                     WHERE {$tenantWhere} AND status = 'pending'",
                    $tenantParams
                );
                $vettingReviewRequests = (int) ($row->cnt ?? 0);
            }
        } catch (\Exception $e) {
            $failedMetrics[] = 'vetting_review_requests';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard vetting review queue failed: ' . $e->getMessage());
        }

        $safeguardingAlerts = 0;
        try {
            // The tile links to the safeguarding page's "critical" drill-down,
            // which lists flagged message copies nobody has reviewed yet, so
            // count exactly those. Like that list (F-455), the viewer's own
            // conversations are left out.
            //
            // Until October 2026 this counted abuse_alerts (the transfer
            // fraud detector: large / rapid / circular transfers, dormant
            // balances). Brokers have no page that shows those — they live in
            // the admin panel's Fraud alerts — so the tile showed a number no
            // broker could open. Owner decision, 3 Oct 2026: the tile counts
            // what it opens; fraud alerts stay with administrators.
            $row = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM broker_message_copies WHERE {$urgentQueueWhere}",
                $messageParams
            );
            $safeguardingAlerts = (int) ($row->cnt ?? 0);
        } catch (\Exception $e) {
            $failedMetrics[] = 'safeguarding_alerts';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard safeguarding_alerts failed: ' . $e->getMessage());
        }

        $onboardingSafeguardingFlags = 0;
        try {
            // The tile opens Members' support needs, whose default view is
            // "Not yet seen": members with a live support-need answer that no
            // broker has marked as seen since they last answered. Counted by
            // the service that page lists from, so the two always agree
            // (null tenant = super admin's all-tenants view).
            //
            // Until October 2026 this was a separate query that excluded any
            // member with a `safeguarding_flag_reviewed` row — but nothing
            // wrote that row, so the number could only ever go up. It also
            // counted any option with a non-NULL triggers column, including
            // `{}` and all-false triggers, which matched nothing on the page.
            $onboardingSafeguardingFlags = app(\App\Services\SafeguardingSupportNeedsService::class)
                ->unseenCount($effectiveTenantId);
        } catch (\Exception $e) {
            $failedMetrics[] = 'onboarding_safeguarding_flags';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard onboarding_safeguarding_flags failed: ' . $e->getMessage());
        }

        $pendingMembers = 0;
        try {
            // The tile opens Members → Pending. Same rule as that list
            // (AdminUsersController::index, status=pending): not yet approved.
            $row = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM users WHERE {$pendingMembersWhere}",
                $tenantParams
            );
            $pendingMembers = (int) ($row->cnt ?? 0);
        } catch (\Exception $e) {
            $failedMetrics[] = 'pending_members';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard pending_members failed: ' . $e->getMessage());
        }

        $openReports = 0;
        try {
            // The tile opens Reports → Pending. Same rule as that list
            // (AdminReportsController::index, status=pending), which treats the
            // legacy 'pending' value and 'open' as one state, and — below admin
            // tier — leaves out reports the caller is a party to (F-454, F-549).
            // The oldest open report is read here too, from the same rows, so a
            // complaint about the broker can never set the age of their queue.
            if ($this->callerIsAdminTier()) {
                $row = DB::selectOne(
                    "SELECT COUNT(*) as cnt, MIN(created_at) as oldest FROM reports WHERE {$openReportsWhere}",
                    $tenantParams
                );
                $openReports = (int) ($row->cnt ?? 0);
                $oldestWaiting['open_reports'] = $this->isoTimestamp($row->oldest ?? null);
            } else {
                $candidates = DB::select(
                    "SELECT id, tenant_id, reporter_id, target_type, target_id, target_author_id, created_at FROM reports
                     WHERE {$openReportsWhere}",
                    $tenantParams
                );
                $visible = app(\App\Services\ReportQueueVisibility::class)->filterForBroker($candidates, $viewerId);
                $openReports = count($visible);
                $arrivals = array_filter(array_map(fn (object $report) => $report->created_at ?? null, $visible));
                $oldestWaiting['open_reports'] = $arrivals === [] ? null : $this->isoTimestamp(min($arrivals));
            }
        } catch (\Exception $e) {
            $failedMetrics[] = 'open_reports';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard open_reports failed: ' . $e->getMessage());
        }

        // The oldest item in each of the other queues: MIN() over exactly the
        // rows the count above selected, so the tile's "oldest waiting" is the
        // first row of its list sorted oldest first (`sort=oldest` on the
        // exchanges and messages lists exists for that reading).
        $oldestQueries = [
            'pending_exchanges' => ["SELECT MIN(created_at) as oldest FROM exchange_requests WHERE {$exchangeQueueWhere}", $tenantParams],
            'unreviewed_messages' => ["SELECT MIN(created_at) as oldest FROM broker_message_copies WHERE {$unreviewedQueueWhere}", $messageParams],
            'safeguarding_alerts' => ["SELECT MIN(created_at) as oldest FROM broker_message_copies WHERE {$urgentQueueWhere}", $messageParams],
            'pending_members' => ["SELECT MIN(created_at) as oldest FROM users WHERE {$pendingMembersWhere}", $tenantParams],
        ];
        foreach ($oldestQueries as $queue => [$sql, $params]) {
            try {
                $row = DB::selectOne($sql, $params);
                $oldestWaiting[$queue] = $this->isoTimestamp($row->oldest ?? null);
            } catch (\Exception $e) {
                $failedMetrics[] = "oldest_waiting.{$queue}";
                \Illuminate\Support\Facades\Log::warning("[AdminBroker] Dashboard oldest_waiting.{$queue} failed: " . $e->getMessage());
            }
        }

        // Vetting re-checks: the Vetting page lists requests by name, not by
        // age, so the oldest is read with the same policy filter the count
        // used (see pendingVettingReviewRequests()).
        $vettingPolicy = null;
        try {
            if ($effectiveTenantId !== null) {
                $vettingPolicy = app(\App\Services\SafeguardingJurisdictionService::class)->getPolicy($effectiveTenantId);
                $pending = $this->vettingReviewRequestsUnderPolicy($effectiveTenantId, $vettingPolicy)
                    ?->where('r.status', \App\Models\SafeguardingVettingReviewRequest::STATUS_PENDING);
                $oldestWaiting['vetting_review_requests'] = $pending === null
                    ? null
                    : $this->isoTimestamp($pending->min('r.requested_at'));
            } else {
                $row = DB::selectOne(
                    "SELECT MIN(requested_at) as oldest FROM safeguarding_vetting_review_requests WHERE {$tenantWhere} AND status = 'pending'",
                    $tenantParams
                );
                $oldestWaiting['vetting_review_requests'] = $this->isoTimestamp($row->oldest ?? null);
            }
        } catch (\Exception $e) {
            $failedMetrics[] = 'oldest_waiting.vetting_review_requests';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard oldest_waiting.vetting_review_requests failed: ' . $e->getMessage());
        }

        // Trends: how many items ARRIVED each day for the last fortnight (the
        // sparkline, oldest first, today last) and the change against the
        // fortnight before (null when that fortnight had none). Arrivals, not
        // the queue's size — a queue's size on past days is not recorded. One
        // GROUP BY DATE() query per queue over 28 days; the viewer's own
        // conversations and reports about them are left out as above.
        $trends = [];
        $today = Carbon::today();
        $windowStart = $today->copy()->subDays(27)->format('Y-m-d H:i:s');
        $trendQueries = [
            // Exchange requests created — the volume the broker queue draws from.
            'pending_exchanges' => ['exchange_requests', 'created_at', $tenantWhere, $tenantParams],
            'unreviewed_messages' => ['broker_message_copies', 'created_at', "{$tenantWhere} AND {$messageSelfExclusion}", $messageParams],
            'safeguarding_alerts' => ['broker_message_copies', 'created_at', "{$tenantWhere} AND flagged = 1 AND {$messageSelfExclusion}", $messageParams],
            // Sign-ups per day — every new member starts in this queue on a
            // community that approves members by hand.
            'pending_members' => ['users', 'created_at', $tenantWhere, $tenantParams],
        ];
        foreach ($trendQueries as $queue => [$table, $column, $where, $params]) {
            try {
                $rows = DB::select(
                    "SELECT DATE({$column}) as day, COUNT(*) as cnt FROM {$table}
                     WHERE {$where} AND {$column} >= ?
                     GROUP BY DATE({$column})",
                    array_merge($params, [$windowStart])
                );
                $trends[$queue] = $this->trendFromDailyCounts(
                    array_map(fn (object $r) => [(string) $r->day, (int) $r->cnt], $rows),
                    $today
                );
            } catch (\Exception $e) {
                $failedMetrics[] = "trends.{$queue}";
                \Illuminate\Support\Facades\Log::warning("[AdminBroker] Dashboard trends.{$queue} failed: " . $e->getMessage());
            }
        }
        try {
            $rows = app(GroupExchangeApprovalService::class)->visibleTo($viewerId, $effectiveTenantId)
                ->where('e.approval_requested_at', '>=', $windowStart)
                ->selectRaw('DATE(e.approval_requested_at) as day, COUNT(*) as cnt')
                ->groupByRaw('DATE(e.approval_requested_at)')
                ->get()->all();
            $trends['pending_group_exchanges'] = $this->trendFromDailyCounts(
                array_map(fn (object $r) => [(string) $r->day, (int) $r->cnt], $rows),
                $today
            );
        } catch (\Exception $e) {
            $failedMetrics[] = 'trends.pending_group_exchanges';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard trends.pending_group_exchanges failed: ' . $e->getMessage());
        }
        try {
            if ($this->callerIsAdminTier()) {
                $rows = DB::select(
                    "SELECT DATE(created_at) as day, COUNT(*) as cnt FROM reports
                     WHERE {$tenantWhere} AND created_at >= ?
                     GROUP BY DATE(created_at)",
                    array_merge($tenantParams, [$windowStart])
                );
                $daily = array_map(fn (object $r) => [(string) $r->day, (int) $r->cnt], $rows);
            } else {
                // Below admin tier the visibility rule needs the report's target
                // (F-454), so the window's rows are filtered then bucketed here.
                $candidates = DB::select(
                    "SELECT id, tenant_id, reporter_id, target_type, target_id, target_author_id, created_at FROM reports
                     WHERE {$tenantWhere} AND created_at >= ?",
                    array_merge($tenantParams, [$windowStart])
                );
                $visible = app(\App\Services\ReportQueueVisibility::class)->filterForBroker($candidates, $viewerId);
                $daily = array_map(
                    fn (object $r) => [Carbon::parse((string) $r->created_at)->toDateString(), 1],
                    array_values(array_filter($visible, fn (object $r) => !empty($r->created_at)))
                );
            }
            $trends['open_reports'] = $this->trendFromDailyCounts($daily, $today);
        } catch (\Exception $e) {
            $failedMetrics[] = 'trends.open_reports';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard trends.open_reports failed: ' . $e->getMessage());
        }
        try {
            if ($effectiveTenantId !== null) {
                $vettingPolicy ??= app(\App\Services\SafeguardingJurisdictionService::class)->getPolicy($effectiveTenantId);
                $query = $this->vettingReviewRequestsUnderPolicy($effectiveTenantId, $vettingPolicy);
                $rows = $query === null ? [] : $query
                    ->where('r.requested_at', '>=', $windowStart)
                    ->selectRaw('DATE(r.requested_at) as day, COUNT(*) as cnt')
                    ->groupByRaw('DATE(r.requested_at)')
                    ->get()
                    ->all();
            } else {
                $rows = DB::select(
                    "SELECT DATE(requested_at) as day, COUNT(*) as cnt FROM safeguarding_vetting_review_requests
                     WHERE {$tenantWhere} AND requested_at >= ?
                     GROUP BY DATE(requested_at)",
                    array_merge($tenantParams, [$windowStart])
                );
            }
            $trends['vetting_review_requests'] = $this->trendFromDailyCounts(
                array_map(fn (object $r) => [(string) $r->day, (int) $r->cnt], $rows),
                $today
            );
        } catch (\Exception $e) {
            $failedMetrics[] = 'trends.vetting_review_requests';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard trends.vetting_review_requests failed: ' . $e->getMessage());
        }

        // "My week": what the viewer themselves decided in the last seven
        // days, from the decision columns each table already keeps. Never
        // another broker's work — the figures are per viewer, not per tenant.
        $myWeek = null;
        try {
            $since = Carbon::now()->subDays(7)->format('Y-m-d H:i:s');
            $decided = fn (string $sql, array $params): int => (int) (DB::selectOne($sql, $params)->cnt ?? 0);
            $exchangesDecided = $decided(
                // Approvals, rejections, settlements and reversals all write a
                // broker-role history row; one exchange counts once however
                // many steps it took.
                "SELECT COUNT(DISTINCT exchange_id) as cnt FROM exchange_history
                 WHERE {$tenantWhere} AND actor_id = ? AND actor_role = 'broker' AND created_at >= ?",
                array_merge($tenantParams, [$viewerId, $since])
            ) + $decided(
                "SELECT COUNT(*) as cnt FROM group_exchanges
                 WHERE {$tenantWhere} AND broker_id = ? AND broker_decided_at >= ?",
                array_merge($tenantParams, [$viewerId, $since])
            );
            $messagesReviewed = $decided(
                "SELECT COUNT(*) as cnt FROM broker_message_copies
                 WHERE {$tenantWhere} AND reviewed_by = ? AND reviewed_at >= ?",
                array_merge($tenantParams, [$viewerId, $since])
            );
            $matchesDecided = $decided(
                "SELECT COUNT(*) as cnt FROM match_approvals
                 WHERE {$tenantWhere} AND reviewed_by = ? AND reviewed_at >= ?",
                array_merge($tenantParams, [$viewerId, $since])
            );
            $vettingHandled = $decided(
                "SELECT COUNT(*) as cnt FROM safeguarding_vetting_review_requests
                 WHERE {$tenantWhere} AND handled_by = ? AND handled_at >= ?",
                array_merge($tenantParams, [$viewerId, $since])
            );
            $myWeek = [
                'exchanges_decided' => $exchangesDecided,
                'messages_reviewed' => $messagesReviewed,
                'matches_decided' => $matchesDecided,
                'vetting_handled' => $vettingHandled,
                'total' => $exchangesDecided + $messagesReviewed + $matchesDecided + $vettingHandled,
            ];
        } catch (\Exception $e) {
            $failedMetrics[] = 'my_week';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard my_week failed: ' . $e->getMessage());
        }

        // Every broker-panel page shows a notice while the community has no
        // safeguarding jurisdiction: brokers cannot record vetting decisions,
        // and members who asked for vetted-only contact cannot be reached. Read
        // here because every broker-panel role can read this endpoint, and
        // coordinators cannot read the vetting policy itself. Null = unknown
        // (all-tenants view, or the lookup failed), never "configured".
        $jurisdictionConfigured = null;
        if ($effectiveTenantId !== null) {
            try {
                $jurisdictionConfigured = (bool) (app(\App\Services\SafeguardingJurisdictionService::class)
                    ->getPolicy($effectiveTenantId)['configured'] ?? false);
            } catch (\Throwable $e) {
                $failedMetrics[] = 'safeguarding_jurisdiction_configured';
                \Illuminate\Support\Facades\Log::error('[AdminBroker] Dashboard jurisdiction lookup failed: ' . $e->getMessage());
            }
        }

        $recentActivity = [];
        try {
            $recentActivity = $this->recentBrokerActivity($effectiveTenantId, $activityLimit, $viewerId);
        } catch (\Exception $e) {
            $failedMetrics[] = 'recent_activity';
            \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard recent_activity failed: ' . $e->getMessage());
        }

        return $this->respondWithData([
            'pending_exchanges' => in_array('pending_exchanges', $failedMetrics, true) ? null : $pendingExchanges,
            'pending_group_exchanges' => in_array('pending_group_exchanges', $failedMetrics, true) ? null : $pendingGroupExchanges,
            'unreviewed_messages' => in_array('unreviewed_messages', $failedMetrics, true) ? null : $unreviewedMessages,
            'high_risk_listings' => in_array('high_risk_listings', $failedMetrics, true) ? null : $highRiskListings,
            'monitored_users' => in_array('monitored_users', $failedMetrics, true) ? null : $monitoredUsers,
            'vetting_review_requests' => in_array('vetting_review_requests', $failedMetrics, true) ? null : $vettingReviewRequests,
            'safeguarding_alerts' => in_array('safeguarding_alerts', $failedMetrics, true) ? null : $safeguardingAlerts,
            'onboarding_safeguarding_flags' => in_array('onboarding_safeguarding_flags', $failedMetrics, true) ? null : $onboardingSafeguardingFlags,
            'pending_members' => in_array('pending_members', $failedMetrics, true) ? null : $pendingMembers,
            'open_reports' => in_array('open_reports', $failedMetrics, true) ? null : $openReports,
            'safeguarding_jurisdiction_configured' => $jurisdictionConfigured,
            'oldest_waiting' => $oldestWaiting,
            'trends' => $trends,
            'my_week' => $myWeek,
            'recent_activity' => $recentActivity,
            // Frontend uses this to render a banner when one or more
            // metrics dropped to null instead of a real number, so a DB
            // hiccup doesn't masquerade as "no risk".
            '_partial' => !empty($failedMetrics),
            '_failed_metrics' => $failedMetrics,
        ]);
    }

    /**
     * The broker activity feed: the latest broker, member, report and
     * moderation actions from BOTH activity_log and org_audit_log, because
     * the actions are split between them. Safeguarding contact decisions have
     * their own append-only event table and are deliberately not represented
     * as legacy vetting record or document actions here.
     *
     * Each branch returns a literal `source` column ('activity' / 'audit') so
     * the frontend can build a stable composite React key — without it, id=1
     * from activity_log collides with id=1 from org_audit_log and React
     * mis-reconciles list rows. `target_user_id` is the member an audit row
     * is about (org_audit_log only; activity_log has no such column), so a
     * row can link to that member.
     *
     * @return list<array<string, mixed>>
     * @throws \Exception when either table cannot be read
     */
    private function recentBrokerActivity(?int $effectiveTenantId, int $limit, int $viewerId): array
    {
        $actWhere = $effectiveTenantId !== null ? 'al.tenant_id = ?' : '1=1';
        $auditWhere = $effectiveTenantId !== null ? 'oal.tenant_id = ?' : '1=1';
        $actParams = $effectiveTenantId !== null ? [$effectiveTenantId] : [];
        $rows = DB::select(
            // ActivityLog::log writes the specific action key to the
            // `action` column and the broad category ('admin', 'system',
            // ...) to `action_type`. Filter on `action`.
            // The two tables have different default collations on
            // production (activity_log = utf8mb4_general_ci,
            // org_audit_log = utf8mb4_unicode_ci) and the `action` /
            // `details` columns inherited those defaults. Without
            // explicit COLLATE clauses, MySQL's UNION ALL fails with
            // ER 1271 ("Illegal mix of collations") and the entire
            // recent_activity feed silently falls into the catch-all
            // (now reported via _partial). Force both branches to
            // utf8mb4_unicode_ci so the UNION is robust regardless
            // of which side wins the collation negotiation. action
            // values are ASCII-safe enum keys; details are short
            // JSON strings — neither cares which Unicode collation
            // we pick, only that they match.
            "(SELECT al.id, 'activity' AS source,
                     al.tenant_id, al.user_id, NULL AS target_user_id,
                     al.action COLLATE utf8mb4_unicode_ci AS action_type,
                     CONVERT(al.details USING utf8mb4) COLLATE utf8mb4_unicode_ci AS details,
                     al.created_at,
                     u.first_name, u.last_name, t.name as tenant_name
              FROM activity_log al
              LEFT JOIN users u ON u.id = al.user_id
              LEFT JOIN tenants t ON al.tenant_id = t.id
              WHERE {$actWhere} AND al.action IN (
                  'insurance_cert_created', 'insurance_cert_updated',
                  'insurance_cert_verified', 'insurance_cert_rejected',
                  'insurance_cert_deleted',
                  'admin_approve_user', 'admin_reject_user',
                  'admin_suspend_user', 'admin_reactivate_user',
                  'resolve_report', 'dismiss_report',
                  'hide_comment', 'delete_comment',
                  'flag_review', 'hide_review', 'delete_review',
                  'hide_feed_item', 'delete_feed_item'
              ))
             UNION ALL
             (SELECT oal.id, 'audit' AS source,
                     oal.tenant_id, oal.user_id, oal.target_user_id,
                     oal.action COLLATE utf8mb4_unicode_ci AS action_type,
                     CONVERT(oal.details USING utf8mb4) COLLATE utf8mb4_unicode_ci AS details,
                     oal.created_at,
                     u.first_name, u.last_name, t.name as tenant_name
              FROM org_audit_log oal
              LEFT JOIN users u ON u.id = oal.user_id
              LEFT JOIN tenants t ON oal.tenant_id = t.id
              WHERE {$auditWhere} AND oal.action IN (
                  'exchange_approved', 'exchange_rejected',
                  'exchange_dispute_resolved', 'exchange_dispute_cancelled',
                  'exchange_reversed',
                  'group_exchange_approved', 'group_exchange_rejected',
                  'match_approved', 'match_rejected',
                  'member_balance_adjusted',
                  'broker_message_reviewed', 'broker_message_approved',
                  'broker_message_flagged',
                  'listing_risk_tag_created', 'listing_risk_tag_updated',
                  'listing_risk_tag_removed',
                  'user_monitoring_added', 'user_monitoring_removed',
                  'broker_config_updated'
              ))
             ORDER BY created_at DESC
             LIMIT ?",
            array_merge($actParams, $actParams, [$limit])
        );

        return $this->withoutNotesOnOwnGroupExchanges(array_map(fn ($r) => (array) $r, $rows), $viewerId);
    }

    /**
     * A coordinator who organises or takes part in a group exchange may not read
     * what a colleague wrote about it: the page refuses them, so this list must not
     * hand it over. The row stays; only the note or reason goes.
     *
     * @param list<array<string, mixed>> $rows
     * @return list<array<string, mixed>>
     */
    private function withoutNotesOnOwnGroupExchanges(array $rows, int $viewerId): array
    {
        $details = [];
        foreach ($rows as $index => $row) {
            if (str_starts_with((string) $row['action_type'], 'group_exchange_')) {
                $details[$index] = (array) json_decode((string) $row['details'], true);
            }
        }
        if ($details === []) {
            return $rows;
        }
        $ids = array_map(static fn (array $d): int => (int) ($d['group_exchange_id'] ?? 0), $details);
        $readable = app(GroupExchangeApprovalService::class)->visibleTo($viewerId, null)
            ->whereIn('e.id', array_values(array_unique($ids)))
            ->pluck('e.id')
            ->map(static fn (mixed $id): int => (int) $id)->all();
        foreach ($details as $index => $detail) {
            if (! in_array($ids[$index], $readable, true)) {
                unset($detail['notes'], $detail['reason']);
                $rows[$index]['details'] = json_encode($detail);
            }
        }

        return $rows;
    }

    /**
     * Vetting review requests the Vetting page can list: those raised under
     * the community's CURRENT policy, for a member who still exists. Mirrors
     * MemberVettingAttestationService::countPendingReviewRequests(), minus the
     * status filter (callers add it), so the tile's count, its oldest item and
     * its trend all read the same rows — a request raised under a previous
     * policy is neither listed nor counted. Null when the community has no
     * policy, in which case the page lists nothing.
     * test_oldest_waiting_matches_the_oldest_row_of_each_queue pins the two.
     *
     * @param array<string, mixed> $policy
     */
    private function vettingReviewRequestsUnderPolicy(int $tenantId, array $policy): ?\Illuminate\Database\Query\Builder
    {
        if (($policy['scheme_code'] ?? null) === null || ($policy['attestation_code'] ?? null) === null || ($policy['policy_version'] ?? null) === null) {
            return null;
        }

        return DB::table('safeguarding_vetting_review_requests as r')
            ->join('users as u', function ($join) use ($tenantId): void {
                $join->on('u.id', '=', 'r.user_id')->where('u.tenant_id', '=', $tenantId);
            })
            ->whereNotIn('u.status', ['deleted', 'deactivated'])
            ->where('r.tenant_id', $tenantId)
            ->where('r.scheme_code', $policy['scheme_code'])
            ->where('r.attestation_code', $policy['attestation_code'])
            ->where('r.purpose_code', $policy['purpose_code'])
            ->where('r.scope_type', $policy['scope_type'])
            ->where('r.scope_identifier', $policy['scope_identifier'])
            ->where('r.policy_version', $policy['policy_version']);
    }

    /**
     * Fourteen daily points (oldest first, today last, zero-filled) and the
     * percentage change of those fourteen days against the fourteen before,
     * null when the earlier fortnight had nothing to compare with.
     *
     * @param list<array{0: string, 1: int}> $dailyCounts  [YYYY-MM-DD, count] pairs
     * @return array{points: list<int>, delta: int|null}
     */
    private function trendFromDailyCounts(array $dailyCounts, Carbon $today): array
    {
        $byDay = [];
        foreach ($dailyCounts as [$day, $count]) {
            $byDay[$day] = ($byDay[$day] ?? 0) + $count;
        }

        $points = [];
        for ($daysAgo = 13; $daysAgo >= 0; $daysAgo--) {
            $points[] = $byDay[$today->copy()->subDays($daysAgo)->toDateString()] ?? 0;
        }
        $previous = 0;
        for ($daysAgo = 27; $daysAgo >= 14; $daysAgo--) {
            $previous += $byDay[$today->copy()->subDays($daysAgo)->toDateString()] ?? 0;
        }
        $current = array_sum($points);

        return [
            'points' => $points,
            'delta' => $previous > 0 ? (int) round(($current - $previous) / $previous * 100) : null,
        ];
    }

    /** A database timestamp as ISO-8601 for the client, or null when there is none. */
    private function isoTimestamp(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }
        try {
            return Carbon::parse((string) $value)->toIso8601String();
        } catch (\Throwable) {
            return null;
        }
    }

    // ============================================
    // EXCHANGES
    // ============================================

    /** GET /api/v2/admin/broker/exchanges */
    public function exchanges(): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();
        $page = $this->queryInt('page', 1, 1);
        $perPage = $this->queryInt('per_page', 20, 1, 100);
        $status = $this->query('status');
        // `sort=oldest` is how the dashboard reads the age of this queue; the
        // default (newest first) is unchanged. Whitelisted literal, never input.
        $order = $this->query('sort') === 'oldest' ? 'ASC' : 'DESC';
        $offset = ($page - 1) * $perPage;

        // Optional created_at bounds (Y-m-d, inclusive whole days) for the
        // list's date-range filter and the CSV export. A malformed date is
        // refused, as the archives list does, rather than silently ignored.
        $from = $this->query('from');
        $to = $this->query('to');
        foreach (['from' => $from, 'to' => $to] as $field => $value) {
            if (!$value) {
                continue;
            }
            try {
                $parsed = Carbon::createFromFormat('Y-m-d', $value);
            } catch (\Exception $e) {
                $parsed = null;
            }
            if ($parsed === null || $parsed->format('Y-m-d') !== $value) {
                return $this->respondWithError(
                    'VALIDATION_ERROR',
                    __('api.invalid_date_format', ['field' => $field, 'format' => 'Y-m-d']),
                    $field,
                    422,
                );
            }
        }

        try {
            $conditions = [];
            $params = [];

            $effectiveTenantId = $this->resolveEffectiveTenantId($isSuperAdmin, $tenantId);
            if (!$isSuperAdmin && $effectiveTenantId === null) {
                return $this->respondWithError('TENANT_CONTEXT_ERROR', __('api.tenant_context_error'), null, 403);
            }
            if ($effectiveTenantId !== null) {
                $conditions[] = 'er.tenant_id = ?';
                $params[] = $effectiveTenantId;
            }

            if ($from) {
                $conditions[] = 'er.created_at >= ?';
                $params[] = $from . ' 00:00:00';
            }
            if ($to) {
                $conditions[] = 'er.created_at <= ?';
                $params[] = $to . ' 23:59:59';
            }

            if ($status === 'needs_action') {
                // The list-side twin of the dashboard's pending_exchanges count:
                // the dashboard card links here, so both must use the same set.
                $conditions[] = "er.status IN ('pending_broker', 'disputed')";
            } elseif ($status && $status !== 'all') {
                $conditions[] = 'er.status = ?';
                $params[] = $status;
            }

            $where = !empty($conditions) ? implode(' AND ', $conditions) : '1=1';

            $countRow = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM exchange_requests er WHERE {$where}",
                $params
            );
            $total = (int) ($countRow->cnt ?? 0);

            // `broker_name` / `broker_decided_at` are for the CSV export: the
            // workflow never writes broker_approved_at, so the decision time is
            // the broker's status change in exchange_history (null until then).
            $queryParams = array_merge($params, [$perPage, $offset]);
            $items = DB::select(
                "SELECT er.*,
                    " . UserDisplayName::sql('req', 'requester_name') . ",
                    " . UserDisplayName::sql('prov', 'provider_name') . ",
                    CASE WHEN br.id IS NULL THEN NULL ELSE " . UserDisplayName::sql('br', '') . " END as broker_name,
                    (SELECT MAX(eh.created_at) FROM exchange_history eh
                        WHERE eh.exchange_id = er.id AND eh.actor_role = 'broker' AND eh.action = 'status_changed') as broker_decided_at,
                    l.title as listing_title,
                    l.type as listing_type,
                    t.name as tenant_name
                FROM exchange_requests er
                JOIN users req ON er.requester_id = req.id
                JOIN users prov ON er.provider_id = prov.id
                LEFT JOIN users br ON er.broker_id = br.id
                LEFT JOIN listings l ON er.listing_id = l.id
                LEFT JOIN tenants t ON er.tenant_id = t.id
                WHERE {$where}
                ORDER BY er.created_at {$order}
                LIMIT ? OFFSET ?",
                $queryParams
            );
            $items = array_map(fn($r) => (array)$r, $items);

            foreach ($items as &$item) {
                $item['tenant_name'] = $item['tenant_name'] ?? 'Unknown';
            }
            unset($item);

            return $this->respondWithPaginatedCollection($items, $total, $page, $perPage);
        } catch (\Exception $e) {
            return $this->respondWithPaginatedCollection([], 0, $page, $perPage);
        }
    }

    /** GET /api/v2/admin/broker/exchanges/{id} */
    public function showExchange(int $id): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();

        try {
            if ($isSuperAdmin) {
                $exchange = DB::selectOne(
                    "SELECT er.*,
                        " . UserDisplayName::sql('req', 'requester_name') . ",
                        req.email as requester_email, req.avatar_url as requester_avatar,
                        " . UserDisplayName::sql('prov', 'provider_name') . ",
                        prov.email as provider_email, prov.avatar_url as provider_avatar,
                        l.title as listing_title, l.type as listing_type, l.hours_estimate as hours_offered,
                        t.name as tenant_name
                    FROM exchange_requests er
                    JOIN users req ON er.requester_id = req.id
                    JOIN users prov ON er.provider_id = prov.id
                    LEFT JOIN listings l ON er.listing_id = l.id
                    LEFT JOIN tenants t ON er.tenant_id = t.id
                    WHERE er.id = ?",
                    [$id]
                );
            } else {
                $exchange = DB::selectOne(
                    "SELECT er.*,
                        " . UserDisplayName::sql('req', 'requester_name') . ",
                        req.email as requester_email, req.avatar_url as requester_avatar,
                        " . UserDisplayName::sql('prov', 'provider_name') . ",
                        prov.email as provider_email, prov.avatar_url as provider_avatar,
                        l.title as listing_title, l.type as listing_type, l.hours_estimate as hours_offered,
                        t.name as tenant_name
                    FROM exchange_requests er
                    JOIN users req ON er.requester_id = req.id
                    JOIN users prov ON er.provider_id = prov.id
                    LEFT JOIN listings l ON er.listing_id = l.id
                    LEFT JOIN tenants t ON er.tenant_id = t.id
                    WHERE er.id = ? AND er.tenant_id = ?",
                    [$id, $tenantId]
                );
            }

            if (!$exchange) {
                return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
            }

            $exchange = (array) $exchange;
            $exchange['tenant_name'] = $exchange['tenant_name'] ?? 'Unknown';
            $exchangeTenantId = (int) $exchange['tenant_id'];

            // F-436: the four exchange write methods already refuse a party to
            // the exchange (approve, reject, dispute, reverse). This read did
            // not, and it publishes the counterparty's email address and the
            // listing's internal broker risk_notes — the private half of the
            // risk tag F-389 stops a broker writing on their own listing.
            if ((int) $exchange['requester_id'] === $viewerId
                || (int) $exchange['provider_id'] === $viewerId) {
                return $this->respondWithError('FORBIDDEN', __('api.cannot_broker_own_exchange'), null, 403);
            }

            $history = [];
            try {
                $history = DB::select(
                    "SELECT eh.*, " . UserDisplayName::sql('u', 'actor_name') . "
                    FROM exchange_history eh
                    LEFT JOIN users u ON eh.actor_id = u.id
                    WHERE eh.exchange_id = ?
                    ORDER BY eh.created_at ASC",
                    [$id]
                );
                $history = array_map(fn($r) => (array)$r, $history);
            } catch (\Exception $e) { \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard query failed: ' . $e->getMessage()); }

            $riskTag = null;
            if (!empty($exchange['listing_id'])) {
                try {
                    $riskTagRow = DB::selectOne(
                        "SELECT * FROM listing_risk_tags WHERE listing_id = ? AND tenant_id = ?",
                        [$exchange['listing_id'], $exchangeTenantId]
                    );
                    $riskTag = $riskTagRow ? (array) $riskTagRow : null;
                } catch (\Exception $e) { \Illuminate\Support\Facades\Log::warning('[AdminBroker] Dashboard query failed: ' . $e->getMessage()); }
            }

            // The settle form's allowed range — the same calculation resolve-dispute
            // clamps to, so the screen never offers a figure the server changes.
            $disputeWindow = ($exchange['status'] ?? null) === 'disputed'
                ? $this->exchangeWorkflowService::disputeHoursWindow((float) ($exchange['proposed_hours'] ?? 0))
                : null;

            return $this->respondWithData([
                'exchange' => $exchange,
                'history' => $history,
                'risk_tag' => $riskTag,
                'dispute_window' => $disputeWindow,
            ]);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.fetch_failed', ['resource' => 'exchange']), null, 500);
        }
    }

    /** POST /api/v2/admin/broker/exchanges/{id}/approve */
    public function approveExchange(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();
        $notes = $this->input('notes', '');

        // Cross-tenant write paths previously looked up exchanges across all
        // tenants for super admins, but the downstream ExchangeWorkflowService
        // is auto tenant-scoped (HasTenantScope) and silently failed. Always
        // operate on the caller's tenant — platform super-admins who need to
        // act in another tenant should switch context first.

        try {
            $exchange = DB::selectOne(
                "SELECT id, status, tenant_id, requester_id, provider_id FROM exchange_requests WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$exchange) {
                return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
            }
            if ($exchange->status !== 'pending_broker') {
                return $this->respondWithError('INVALID_STATUS', __('api.exchange_not_pending'));
            }
            // Conflict-of-interest: a broker/admin who is a party to the
            // exchange must not sign it off themselves.
            if ((int) $exchange->requester_id === (int) $adminId
                || (int) $exchange->provider_id === (int) $adminId) {
                return $this->respondWithError('FORBIDDEN', __('api.cannot_broker_own_exchange'), null, 403);
            }

            $success = $this->exchangeWorkflowService->approveExchange($id, $adminId, $notes);
            if (!$success) {
                return $this->respondWithError('SERVER_ERROR', __('api.approve_failed', ['resource' => 'exchange']), null, 500);
            }

            $this->auditLogService->log('exchange_approved', null, $adminId, ['exchange_id' => $id, 'notes' => $notes, 'actor_role' => $this->resolveActorRole()]);

            return $this->respondWithData(['id' => $id, 'status' => 'accepted']);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.approve_failed', ['resource' => 'exchange']), null, 500);
        }
    }

    /**
     * POST /api/v2/admin/broker/exchanges/{id}/resolve-dispute
     *
     * Arbitrate a DISPUTED exchange by setting the final hours figure.
     *
     * A disputed exchange was previously unresolvable by anyone — see
     * ExchangeWorkflowService::resolveDispute() for the full history. This is the
     * action the broker dashboard's "needs attention" count and the disputed-age
     * SLO check have always implied existed.
     *
     * `final_hours` is clamped service-side to the same proposed ± variance window
     * a participant's own confirmation would be, and `notes` is mandatory and is
     * written to exchange_history, which both members can see.
     */
    public function resolveExchangeDispute(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();

        $notes = trim((string) $this->input('notes', ''));
        if ($notes === '') {
            return $this->respondWithError('VALIDATION_ERROR', __('api.reason_required'), 'notes');
        }

        $rawHours = $this->input('final_hours');
        if (!is_numeric($rawHours)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.amount_invalid'), 'final_hours');
        }
        $finalHours = (float) $rawHours;

        try {
            $exchange = DB::selectOne(
                "SELECT id, status, tenant_id, requester_id, provider_id FROM exchange_requests WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$exchange) {
                return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
            }
            if ($exchange->status !== 'disputed') {
                // Reusing the generic `invalid_status` rather than adding a new
                // `exchange_not_disputed` key: new PHP lang keys must be filled in
                // all eleven locales via scripts/translate-php-lang-gaps.mjs, which
                // requires a PHP CLI to verify what it writes. A more specific
                // message is worth adding on a machine that has one.
                return $this->respondWithError('INVALID_STATUS', __('api.invalid_status'));
            }
            // Conflict of interest matters more here than anywhere: arbitrating a
            // dispute you are a party to decides your own credits.
            if ((int) $exchange->requester_id === (int) $adminId
                || (int) $exchange->provider_id === (int) $adminId) {
                return $this->respondWithError('FORBIDDEN', __('api.cannot_broker_own_exchange'), null, 403);
            }

            $result = $this->exchangeWorkflowService::resolveDispute($id, $adminId, $finalHours, $notes);
            if (!($result['ok'] ?? false)) {
                $code = (string) ($result['error'] ?? 'SERVER_ERROR');
                // F-254: same refusal as F-219 adjust-balance (a party is at
                // or above the calling broker's tier).
                if ($code === 'AUTH_INSUFFICIENT_PERMISSIONS') {
                    return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
                }
                $status = in_array($code, ['NOT_FOUND'], true) ? 404
                    : (in_array($code, ['UNAUTHORIZED'], true) ? 403
                    : (in_array($code, ['NOT_DISPUTED', 'REASON_REQUIRED', 'INVALID_HOURS'], true) ? 400 : 500));

                // 🔴 A 500 from HERE and a 500 from the catch below produced BYTE-IDENTICAL
                // responses, which is why the CI failure on 2026-08-11 could not be
                // diagnosed at all: `SERVER_ERROR` is both this branch's fallback (when
                // the service returns no error key) and the catch-all's fixed code.
                // Logging the actual result distinguishes the two.
                if ($status >= 500) {
                    \Illuminate\Support\Facades\Log::error('Exchange dispute resolution refused with a server-error code', [
                        'exchange_id' => $id,
                        'result' => $result,
                    ]);
                }

                return $this->respondWithError($code, __('api.exchange_complete_failed'), null, $status);
            }

            $this->auditLogService->log('exchange_dispute_resolved', null, $adminId, [
                'exchange_id' => $id,
                'final_hours' => $result['final_hours'] ?? null,
                'notes' => $notes,
                'actor_role' => $this->resolveActorRole(),
            ]);

            return $this->respondWithData([
                'id' => $id,
                'status' => 'completed',
                'final_hours' => $result['final_hours'] ?? null,
            ]);
        } catch (\Throwable $e) {
            // Class and location as well as the message: "Unable to complete this
            // exchange" on its own identifies nothing, and this catch swallows every
            // possible cause into one response.
            \Illuminate\Support\Facades\Log::error('Exchange dispute resolution failed', [
                'exchange_id' => $id,
                'error' => $e->getMessage(),
                'exception' => $e::class,
                'at' => $e->getFile() . ':' . $e->getLine(),
            ]);

            // 🔴 TESTING ONLY — so a CI failure diagnoses itself.
            //
            // This endpoint failed on CI (2026-08-11, PHP shard 2,
            // test_resolve_dispute_clamps_hours_to_the_variance_window) with a 500 and
            // the body {"code":"SERVER_ERROR","message":"Unable to complete this
            // exchange"} — and that was ALL the evidence available. It passes locally,
            // including in exact shard order, so the difference is environmental
            // (CI builds a fresh database per shard).
            //
            // The cause could not be identified because the only description of it
            // goes to Log::error, which writes to a file CI never prints. Every
            // legitimate refusal in this path returns its own code, so SERVER_ERROR
            // narrows it to "something threw" and stops there.
            //
            // PHPUnit prints the response body on an assertion failure, so putting the
            // exception in the message means the NEXT occurrence names its own cause.
            // Gated on the testing environment — never production, where an exception
            // message in an API response is an information-disclosure hazard. The env
            // check follows the existing convention in app/Core/TenantContext.php.
            if (($_ENV['APP_ENV'] ?? getenv('APP_ENV')) === 'testing'
                || (function_exists('app') && app()->environment('testing'))) {
                return $this->respondWithError(
                    'SERVER_ERROR',
                    sprintf(
                        '%s: %s (%s:%d)',
                        $e::class,
                        $e->getMessage(),
                        basename($e->getFile()),
                        $e->getLine()
                    ),
                    null,
                    500
                );
            }

            return $this->respondWithError('SERVER_ERROR', __('api.exchange_complete_failed'), null, 500);
        }
    }

    /**
     * POST /api/v2/admin/broker/exchanges/{id}/cancel-dispute
     *
     * Close a DISPUTED exchange with no hours paid — for a dispute where the
     * work never happened (the other member did not turn up). resolve-dispute
     * cannot express that: it always pays at least proposed − variance. A
     * reason is mandatory and is written to the exchange history both members
     * can see; both members are notified.
     */
    public function cancelExchangeDispute(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();

        $reason = trim((string) $this->input('reason', ''));
        if ($reason === '') {
            return $this->respondWithError('VALIDATION_ERROR', __('api.reason_required'), 'reason');
        }

        try {
            $exchange = DB::selectOne(
                "SELECT id, status, tenant_id, requester_id, provider_id FROM exchange_requests WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$exchange) {
                return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
            }
            if ($exchange->status !== 'disputed') {
                return $this->respondWithError('INVALID_STATUS', __('api.invalid_status'));
            }
            // Same conflict-of-interest rule as resolve-dispute: closing your own
            // dispute decides whether you are paid.
            if ((int) $exchange->requester_id === (int) $adminId
                || (int) $exchange->provider_id === (int) $adminId) {
                return $this->respondWithError('FORBIDDEN', __('api.cannot_broker_own_exchange'), null, 403);
            }

            if (!$this->exchangeWorkflowService::cancelExchange($id, $adminId, $reason)) {
                return $this->respondWithError('INVALID_STATUS', __('api.invalid_status'));
            }

            $this->auditLogService->log('exchange_dispute_cancelled', null, $adminId, [
                'exchange_id' => $id,
                'reason' => $reason,
                'actor_role' => $this->resolveActorRole(),
            ]);

            return $this->respondWithData(['id' => $id, 'status' => 'cancelled']);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::error('Exchange dispute cancellation failed', [
                'exchange_id' => $id,
                'error' => $e->getMessage(),
                'exception' => $e::class,
            ]);

            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'exchange']), null, 500);
        }
    }

    /**
     * POST /api/v2/admin/broker/exchanges/{id}/reverse
     *
     * Reverse a COMPLETED exchange, restoring both members' credits.
     *
     * See ExchangeWorkflowService::reverseCompletedExchange() for the full
     * rationale and the safety properties. A mandatory reason is recorded in the
     * exchange's own history (visible to both members) and in the tenant audit log.
     *
     * This does not re-post at a corrected figure — reverse, then create the
     * exchange again at the right hours.
     */
    public function reverseExchange(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();

        $reason = trim((string) $this->input('reason', ''));
        if ($reason === '') {
            return $this->respondWithError('VALIDATION_ERROR', __('api.reason_required'), 'reason');
        }

        try {
            $exchange = DB::selectOne(
                "SELECT id, status, tenant_id, requester_id, provider_id FROM exchange_requests WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$exchange) {
                return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
            }
            // Reversing an exchange you are a party to moves your own credits.
            if ((int) $exchange->requester_id === (int) $adminId
                || (int) $exchange->provider_id === (int) $adminId) {
                return $this->respondWithError('FORBIDDEN', __('api.cannot_broker_own_exchange'), null, 403);
            }

            $result = $this->exchangeWorkflowService::reverseCompletedExchange($id, $adminId, $reason);
            if (!($result['ok'] ?? false)) {
                $code = (string) ($result['error'] ?? 'SERVER_ERROR');
                // F-254: same refusal as F-219 adjust-balance (a party is at
                // or above the calling broker's tier).
                if ($code === 'AUTH_INSUFFICIENT_PERMISSIONS') {
                    return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
                }
                $status = match ($code) {
                    'NOT_FOUND' => 404,
                    'UNAUTHORIZED' => 403,
                    'REASON_REQUIRED', 'NOT_COMPLETED', 'NO_TRANSACTION',
                    'ORIGINAL_NOT_FOUND', 'INVALID_AMOUNT', 'ORIGINAL_NOT_TWO_SIDED' => 400,
                    default => 500,
                };
                return $this->respondWithError($code, __('api.update_failed', ['resource' => 'exchange']), null, $status);
            }

            return $this->respondWithData([
                'id' => $id,
                'reversal_transaction_id' => $result['reversal_transaction_id'] ?? null,
                'amount' => $result['amount'] ?? null,
                'already_reversed' => $result['already_reversed'] ?? false,
            ]);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::error('Exchange reversal endpoint failed', ['exchange_id' => $id, 'error' => $e->getMessage()]);
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'exchange']), null, 500);
        }
    }

    /** POST /api/v2/admin/broker/exchanges/{id}/reject */
    public function rejectExchange(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();
        $reason = $this->input('reason', '');

        if (empty($reason)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.reason_required_reject_exchange'), 'reason');
        }

        // Always operate on caller's tenant — see approveExchange comment.
        try {
            $exchange = DB::selectOne(
                "SELECT id, status, tenant_id, requester_id, provider_id FROM exchange_requests WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$exchange) {
                return $this->respondWithError('NOT_FOUND', __('api.exchange_not_found'), null, 404);
            }
            if ($exchange->status !== 'pending_broker') {
                return $this->respondWithError('INVALID_STATUS', __('api.exchange_not_pending'));
            }
            if ((int) $exchange->requester_id === (int) $adminId
                || (int) $exchange->provider_id === (int) $adminId) {
                return $this->respondWithError('FORBIDDEN', __('api.cannot_broker_own_exchange'), null, 403);
            }

            $success = $this->exchangeWorkflowService->rejectExchange($id, $adminId, $reason);
            if (!$success) {
                return $this->respondWithError('SERVER_ERROR', __('api.reject_failed', ['resource' => 'exchange']), null, 500);
            }

            $this->auditLogService->log('exchange_rejected', null, $adminId, ['exchange_id' => $id, 'reason' => $reason, 'actor_role' => $this->resolveActorRole()]);

            return $this->respondWithData(['id' => $id, 'status' => 'cancelled']);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.reject_failed', ['resource' => 'exchange']), null, 500);
        }
    }

    // ============================================
    // RISK TAGS
    // ============================================

    /** GET /api/v2/admin/broker/risk-tags */
    public function riskTags(): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();
        $riskLevel = $this->query('risk_level');

        try {
            $conditions = [];
            $params = [];

            $effectiveTenantId = $this->resolveEffectiveTenantId($isSuperAdmin, $tenantId);
            if ($effectiveTenantId !== null) {
                $conditions[] = 'rt.tenant_id = ?';
                $params[] = $effectiveTenantId;
            }

            if ($riskLevel === 'elevated') {
                // The list-side twin of the dashboard's high_risk_listings
                // tile, which counts high AND critical and links here.
                $conditions[] = "rt.risk_level IN ('high', 'critical')";
            } elseif ($riskLevel && $riskLevel !== 'all') {
                $conditions[] = 'rt.risk_level = ?';
                $params[] = $riskLevel;
            }

            $where = !empty($conditions) ? implode(' AND ', $conditions) : '1=1';

            $items = DB::select(
                "SELECT rt.*, l.title as listing_title, u.name as owner_name, l.user_id as owner_id,
                    tagger.name as tagged_by_name, t.name as tenant_name
                FROM listing_risk_tags rt
                LEFT JOIN listings l ON rt.listing_id = l.id
                LEFT JOIN users u ON l.user_id = u.id
                LEFT JOIN users tagger ON rt.tagged_by = tagger.id
                LEFT JOIN tenants t ON rt.tenant_id = t.id
                WHERE {$where}
                ORDER BY FIELD(rt.risk_level, 'critical', 'high', 'medium', 'low'), rt.created_at DESC",
                $params
            );
            $items = array_map(fn($r) => (array)$r, $items);

            foreach ($items as &$item) {
                $item['tenant_name'] = $item['tenant_name'] ?? 'Unknown';
            }
            unset($item);

            return $this->respondWithData($items);
        } catch (\Exception $e) {
            return $this->respondWithData([]);
        }
    }

    /** POST /api/v2/admin/broker/listings/{lid}/risk-tag */
    /**
     * F-389: a broker may not tag, re-tag or untag their OWN listing — the
     * risk tag is a control an administrator puts on that listing (its
     * insurance and approval requirements). The administrator tier is not
     * restricted.
     */
    private function guardBrokerNotListingOwner(int $listingId, int $callerId): ?JsonResponse
    {
        if ($this->callerIsAdminTier()) {
            return null;
        }
        $ownerId = (int) DB::table('listings')
            ->where('id', $listingId)
            ->where('tenant_id', TenantContext::getId())
            ->value('user_id');
        if ($ownerId === $callerId) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.broker_cannot_moderate_own_content'), null, 403);
        }

        return null;
    }

    public function saveRiskTag(int $listingId): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();
        if ($refusal = $this->guardBrokerNotListingOwner($listingId, $adminId)) {
            return $refusal;
        }

        $riskLevel = $this->input('risk_level', 'low');
        $riskCategory = trim($this->input('risk_category', ''));
        $riskNotes = trim($this->input('risk_notes', ''));
        $memberVisibleNotes = trim($this->input('member_visible_notes', ''));
        $requiresApproval = (bool) $this->input('requires_approval', false);
        $insuranceRequired = (bool) $this->input('insurance_required', false);
        $hasRoleVettingInput = request()->has('dbs_required');
        $dbsRequired = $hasRoleVettingInput ? (bool) $this->input('dbs_required', false) : null;
        if ($dbsRequired === true) {
            return $this->respondWithError(
                'ROLE_VETTING_POLICY_UNAVAILABLE',
                __('safeguarding.errors.listing_role_feature_unavailable'),
                'dbs_required',
                409,
            );
        }

        $allowedLevels = ['low', 'medium', 'high', 'critical'];
        if (!in_array($riskLevel, $allowedLevels)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_risk_level'), 'risk_level');
        }
        if (empty($riskCategory)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.risk_category_required'), 'risk_category');
        }
        $allowedCategories = array_keys(\App\Services\ListingRiskTagService::CATEGORIES);
        if (!in_array($riskCategory, $allowedCategories, true)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_risk_category'), 'risk_category', 422);
        }
        if (mb_strlen($riskNotes) > 2000) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.risk_notes_max_length'), 'risk_notes');
        }
        if (mb_strlen($memberVisibleNotes) > 500) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.member_visible_notes_max_length'), 'member_visible_notes');
        }

        // Always operate on caller's tenant — see approveExchange comment.
        // Cross-tenant writes are unsupported because they produce a split
        // audit trail (data lands in target tenant, audit row in caller's).
        try {
            $listing = DB::selectOne(
                "SELECT id, tenant_id FROM listings WHERE id = ? AND tenant_id = ?",
                [$listingId, $tenantId]
            );

            if (!$listing) {
                return $this->respondWithError('NOT_FOUND', __('api.listing_not_found'), null, 404);
            }

            $listingTenantId = (int) $listing->tenant_id;

            $existing = DB::selectOne(
                "SELECT id, risk_level, dbs_required FROM listing_risk_tags WHERE listing_id = ? AND tenant_id = ?",
                [$listingId, $listingTenantId]
            );

            if ($existing) {
                $oldRiskLevel = $existing->risk_level;
                $effectiveDbsRequired = $dbsRequired ?? (bool) $existing->dbs_required;
                DB::update(
                    "UPDATE listing_risk_tags SET risk_level = ?, risk_category = ?, risk_notes = ?, member_visible_notes = ?, requires_approval = ?, insurance_required = ?, dbs_required = ?, tagged_by = ?, updated_at = NOW() WHERE listing_id = ? AND tenant_id = ?",
                    [$riskLevel, $riskCategory, $riskNotes, $memberVisibleNotes, $requiresApproval ? 1 : 0, $insuranceRequired ? 1 : 0, $effectiveDbsRequired ? 1 : 0, $adminId, $listingId, $listingTenantId]
                );
                $tagId = $existing->id;
                $this->auditLogService->log('listing_risk_tag_updated', null, $adminId, ['listing_id' => $listingId, 'old_risk_level' => $oldRiskLevel, 'new_risk_level' => $riskLevel, 'actor_role' => $this->resolveActorRole()]);

                $highLevels = [ListingRiskTagService::RISK_HIGH, ListingRiskTagService::RISK_CRITICAL];
                if (in_array($riskLevel, $highLevels, true) && !in_array($oldRiskLevel, $highLevels, true)) {
                    $this->notifyAdminsOfRiskTagChange($listingId, $riskLevel, $adminId);
                }
            } else {
                DB::insert(
                    "INSERT INTO listing_risk_tags (listing_id, tenant_id, risk_level, risk_category, risk_notes, member_visible_notes, requires_approval, insurance_required, dbs_required, tagged_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), NOW())",
                    [$listingId, $listingTenantId, $riskLevel, $riskCategory, $riskNotes, $memberVisibleNotes, $requiresApproval ? 1 : 0, $insuranceRequired ? 1 : 0, 0, $adminId]
                );
                $tagId = (int) DB::getPdo()->lastInsertId();
                $this->auditLogService->log('listing_risk_tag_created', null, $adminId, ['listing_id' => $listingId, 'tag_id' => $tagId, 'risk_level' => $riskLevel, 'actor_role' => $this->resolveActorRole()]);

                if (in_array($riskLevel, [ListingRiskTagService::RISK_HIGH, ListingRiskTagService::RISK_CRITICAL], true)) {
                    $this->notifyAdminsOfRiskTagChange($listingId, $riskLevel, $adminId);
                }
            }

            return $this->respondWithData(['id' => $tagId, 'listing_id' => $listingId, 'risk_level' => $riskLevel]);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.create_failed', ['resource' => 'risk tag']), null, 500);
        }
    }

    /** DELETE /api/v2/admin/broker/listings/{lid}/risk-tag */
    public function removeRiskTag(int $listingId): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();
        if ($refusal = $this->guardBrokerNotListingOwner($listingId, $adminId)) {
            return $refusal;
        }

        // Always operate on caller's tenant — see approveExchange comment.
        try {
            $existing = DB::selectOne(
                "SELECT id, tenant_id, risk_level FROM listing_risk_tags WHERE listing_id = ? AND tenant_id = ?",
                [$listingId, $tenantId]
            );

            if (!$existing) {
                return $this->respondWithError('NOT_FOUND', __('api.not_found', ['model' => 'Risk tag']), null, 404);
            }

            DB::delete("DELETE FROM listing_risk_tags WHERE listing_id = ? AND tenant_id = ?", [$listingId, $tenantId]);

            $this->auditLogService->log('listing_risk_tag_removed', null, $adminId, ['listing_id' => $listingId, 'previous_risk_level' => $existing->risk_level ?? null, 'actor_role' => $this->resolveActorRole()]);

            return $this->respondWithData(['listing_id' => $listingId, 'removed' => true]);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.delete_failed', ['resource' => 'risk tag']), null, 500);
        }
    }

    // ============================================
    // MESSAGES
    // ============================================

    /** GET /api/v2/admin/broker/messages */
    public function messages(): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();
        $page = $this->queryInt('page', 1, 1);
        $perPage = $this->queryInt('per_page', 20, 1, 100);
        $filter = $this->query('filter', 'all');
        // `sort=oldest` is how the dashboard reads the age of this queue; the
        // default (newest first) is unchanged. Whitelisted literal, never input.
        $order = $this->query('sort') === 'oldest' ? 'ASC' : 'DESC';
        $offset = ($page - 1) * $perPage;

        // Date range (October 2026): bounds on the copy's created_at, the date
        // the list shows, inclusive at both ends — the same contract as the
        // Review Archive's from/to on decided_at. A malformed date is refused
        // rather than silently ignored, so the page never shows an unfiltered
        // list under a filter it believes is applied.
        $from = $this->query('from');
        $to = $this->query('to');
        foreach (['from' => $from, 'to' => $to] as $field => $value) {
            if ($value === null || $value === '') {
                continue;
            }
            $parsed = \DateTime::createFromFormat('!Y-m-d', (string) $value);
            if ($parsed === false || $parsed->format('Y-m-d') !== (string) $value) {
                return $this->respondWithError(
                    'VALIDATION_ERROR',
                    __('api.invalid_date_format', ['field' => $field, 'format' => 'Y-m-d']),
                    $field,
                    422,
                );
            }
        }

        try {
            $conditions = [];
            $params = [];

            $effectiveTenantId = $this->resolveEffectiveTenantId($isSuperAdmin, $tenantId);
            if ($effectiveTenantId !== null) {
                $conditions[] = 'bmc.tenant_id = ?';
                $params[] = $effectiveTenantId;
            }

            // F-436: the caller's own monitoring rows are not in the queue they
            // are shown. This is a list, so the row is excluded rather than the
            // route refused — the queue still works, the caller's own row is
            // simply absent, and the total reflects that.
            $conditions[] = 'bmc.sender_id <> ? AND bmc.receiver_id <> ?';
            $params[] = $viewerId;
            $params[] = $viewerId;

            if ($from) {
                $conditions[] = 'bmc.created_at >= ?';
                $params[] = $from . ' 00:00:00';
            }
            if ($to) {
                $conditions[] = 'bmc.created_at <= ?';
                $params[] = $to . ' 23:59:59';
            }

            if ($filter === 'unreviewed') {
                $conditions[] = 'bmc.reviewed_at IS NULL';
            } elseif ($filter === 'flagged') {
                $conditions[] = 'bmc.flagged = 1';
            } elseif ($filter === 'urgent') {
                // Flagged and nobody has reviewed it yet — what the broker
                // dashboard's "Safeguarding Alerts" card counts and opens.
                // (Since October 2026 this queue also replaces the separate
                // safeguarding "Flagged messages" page, which listed the
                // same copies.)
                $conditions[] = 'bmc.flagged = 1 AND bmc.reviewed_at IS NULL';
            } elseif ($filter === 'reviewed') {
                $conditions[] = 'bmc.reviewed_at IS NOT NULL';
            }

            // Free-text search over the message and both people's names.
            $search = trim((string) $this->query('q', ''));
            if ($search !== '') {
                $like = '%' . addcslashes(mb_substr($search, 0, 100), '%_\\') . '%';
                $conditions[] = '(bmc.message_body LIKE ?'
                    . ' OR ' . UserDisplayName::sql('s', '') . ' LIKE ?'
                    . ' OR ' . UserDisplayName::sql('r', '') . ' LIKE ?)';
                array_push($params, $like, $like, $like);
            }

            $where = !empty($conditions) ? implode(' AND ', $conditions) : '1=1';

            $countRow = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM broker_message_copies bmc
                LEFT JOIN users s ON bmc.sender_id = s.id
                LEFT JOIN users r ON bmc.receiver_id = r.id
                WHERE {$where}",
                $params
            );
            $total = (int) ($countRow->cnt ?? 0);

            $queryParams = array_merge($params, [$perPage, $offset]);
            $items = DB::select(
                "SELECT bmc.*, " . UserDisplayName::sql('s', 'sender_name') . ",
                    " . UserDisplayName::sql('r', 'receiver_name') . ",
                    l.title as listing_title, t.name as tenant_name
                FROM broker_message_copies bmc
                LEFT JOIN users s ON bmc.sender_id = s.id
                LEFT JOIN users r ON bmc.receiver_id = r.id
                LEFT JOIN listings l ON bmc.related_listing_id = l.id
                LEFT JOIN tenants t ON bmc.tenant_id = t.id
                WHERE {$where}
                ORDER BY bmc.created_at {$order}
                LIMIT ? OFFSET ?",
                $queryParams
            );
            $items = array_map(fn($r) => (array)$r, $items);

            foreach ($items as &$item) {
                $item['flagged'] = (bool) ($item['flagged'] ?? false);
                $item['tenant_name'] = $item['tenant_name'] ?? 'Unknown';
            }
            unset($item);

            return $this->respondWithPaginatedCollection($items, $total, $page, $perPage);
        } catch (\Exception $e) {
            // A list that could not be read is an error, never an empty queue.
            // Until November 2026 this answered with no rows, and an empty
            // Unreviewed queue reads as "all caught up" on the page: a database
            // failure told brokers there was nothing to check.
            \Illuminate\Support\Facades\Log::error('Broker message queue could not be read', [
                'tenant_id' => $tenantId,
                'filter' => $filter,
                'error' => $e->getMessage(),
            ]);

            return $this->respondWithError('SERVER_ERROR', __('api.fetch_failed', ['resource' => 'messages']), null, 500);
        }
    }

    /** GET /api/v2/admin/broker/messages/{id} */
    public function showMessage(int $id): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();

        try {
            $baseSelect = "SELECT bmc.*, " . UserDisplayName::sql('s', 'sender_name') . ",
                " . UserDisplayName::sql('r', 'receiver_name') . ",
                l.title as listing_title, t.name as tenant_name
                FROM broker_message_copies bmc
                LEFT JOIN users s ON bmc.sender_id = s.id
                LEFT JOIN users r ON bmc.receiver_id = r.id
                LEFT JOIN listings l ON bmc.related_listing_id = l.id
                LEFT JOIN tenants t ON bmc.tenant_id = t.id";

            if ($isSuperAdmin) {
                $copy = DB::selectOne("{$baseSelect} WHERE bmc.id = ?", [$id]);
            } else {
                $copy = DB::selectOne("{$baseSelect} WHERE bmc.id = ? AND bmc.tenant_id = ?", [$id, $tenantId]);
            }

            if (!$copy) {
                return $this->respondWithError('NOT_FOUND', __('api.broker_message_not_found'), null, 404);
            }

            $copy = (array) $copy;
            $copy['flagged'] = (bool) ($copy['flagged'] ?? false);
            $copy['tenant_name'] = $copy['tenant_name'] ?? 'Unknown';
            $copyTenantId = (int) $copy['tenant_id'];

            // F-436: the read side of F-403. The subject of the monitoring
            // record must not read the assessment written about them — the
            // copy reason, the concern, its severity, the reviewer's private
            // notes or the reviewer's identity. Refused before the read is
            // performed or audited.
            if ($refusal = $this->guardNotMessageParty((int) $copy['sender_id'], (int) $copy['receiver_id'], $viewerId)) {
                return $refusal;
            }

            $thread = $this->reviewContext($copy);

            // F-212: reading members' messages is itself recorded, not only the
            // review decisions that may follow.
            $this->auditLogService->log('broker_message_viewed', null, $viewerId, [
                'copy_id' => $id,
                'original_message_id' => (int) $copy['original_message_id'],
                'messages_shown' => count($thread),
                'actor_role' => $this->resolveActorRole(),
            ]);

            foreach ($thread as &$msg) {
                if (!empty($msg['is_deleted'])) {
                    $msg['body'] = '[Message deleted]';
                }
            }
            unset($msg);

            $archive = null;
            if (!empty($copy['archive_id'])) {
                $archiveRow = DB::selectOne(
                    "SELECT id, decision, decision_notes, decided_by_name, decided_at, flag_reason, flag_severity
                    FROM broker_review_archives WHERE id = ? AND tenant_id = ?",
                    [$copy['archive_id'], $copyTenantId]
                );
                $archive = $archiveRow ? (array) $archiveRow : null;
            }

            return $this->respondWithData(['copy' => $copy, 'thread' => $thread, 'archive' => $archive]);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.fetch_failed', ['resource' => 'message detail']), null, 500);
        }
    }

    /**
     * GET /api/v2/admin/broker/messages/{id}/voice/{messageId}
     *
     * Plays one voice message from the conversation a broker is reviewing.
     * Owner decision, 3 Oct 2026: brokers must be able to hear voice messages
     * — it is a safety feature (a transcript often does not exist, so without
     * the recording a voice message could not be reviewed at all).
     *
     * Bounded exactly like showMessage(): same tenant scope, the F-436 party
     * guard, and only a message inside this copy's review thread
     * (reviewContext). A message deleted for everyone is not served — the
     * thread shows it as deleted, the same as a deleted text. Every play is
     * audit-logged, like reading the thread (F-212).
     */
    public function messageVoice(int $id, int $messageId): JsonResponse|BinaryFileResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();

        $copyQuery = DB::table('broker_message_copies')->where('id', $id);
        if (!$this->isSuperAdmin()) {
            $copyQuery->where('tenant_id', $tenantId);
        }
        $copy = $copyQuery->first();
        if (!$copy) {
            return $this->respondWithError('NOT_FOUND', __('api.broker_message_not_found'), null, 404);
        }
        $copy = (array) $copy;

        if ($refusal = $this->guardNotMessageParty((int) $copy['sender_id'], (int) $copy['receiver_id'], $viewerId)) {
            return $refusal;
        }

        $inThread = null;
        foreach ($this->reviewContext($copy) as $row) {
            if ((int) $row['id'] === $messageId) {
                $inThread = $row;
                break;
            }
        }
        if ($inThread === null || empty($inThread['is_voice']) || !empty($inThread['is_deleted'])) {
            return $this->respondWithError('NOT_FOUND', __('api.broker_message_not_found'), null, 404);
        }

        $audioUrl = (string) DB::table('messages')
            ->where('tenant_id', (int) $copy['tenant_id'])
            ->where('id', $messageId)
            ->value('audio_url');
        $path = AudioUploader::resolveTenantVoiceFilePath($audioUrl, (int) $copy['tenant_id']);
        if ($path === null) {
            return $this->respondWithError('NOT_FOUND', __('api.broker_message_not_found'), null, 404);
        }

        $this->auditLogService->log('broker_voice_message_played', null, $viewerId, [
            'copy_id' => $id,
            'message_id' => $messageId,
            'actor_role' => $this->resolveActorRole(),
        ]);

        $mime = (string) (mime_content_type($path) ?: 'application/octet-stream');
        return response()->file($path, MessageMediaController::privateHeaders($mime));
    }

    /** The same bounded conversation is used for live review and archival. */
    private function reviewContext(array $copy): array
    {
        $original = DB::table('messages')->where('tenant_id', $copy['tenant_id'])
            ->where('id', $copy['original_message_id'])->first();
        if (!$original) {
            return [];
        }
        $query = DB::table('messages as m')->leftJoin('users as u', 'm.sender_id', '=', 'u.id')
            ->where('m.tenant_id', $copy['tenant_id']);
        if ((int) $original->conversation_id > 0) {
            $query->where('m.conversation_id', $original->conversation_id);
        } else {
            $query->where(fn ($q) => $q->whereNull('m.conversation_id')->orWhere('m.conversation_id', 0))
                ->where(function ($q) use ($original) {
                    $q->where(fn ($pair) => $pair->where('m.sender_id', $original->sender_id)->where('m.receiver_id', $original->receiver_id))
                        ->orWhere(fn ($pair) => $pair->where('m.sender_id', $original->receiver_id)->where('m.receiver_id', $original->sender_id));
                });
        }
        // Voice messages have an empty body, so say what they are and carry the
        // transcript when one exists. The recording itself (audio_url) is not
        // returned here; messageVoice() serves it on request, audit-logged.
        $rows = $query->where(function ($q) use ($original) {
            $q->where('m.created_at', '<', $original->created_at)
                ->orWhere(fn ($sameTime) => $sameTime->where('m.created_at', $original->created_at)->where('m.id', '<=', $original->id));
        })->select('m.id', 'm.sender_id', 'm.receiver_id', 'm.body', 'm.created_at', 'm.is_deleted', 'm.is_edited', 'm.edited_at',
            'm.is_voice', 'm.audio_duration', 'm.transcript')
            ->selectRaw(UserDisplayName::sql('u', 'sender_name'))
            ->orderByDesc('m.created_at')->orderByDesc('m.id')->limit(50)->get();
        return $rows->reverse()->map(function ($row) {
            $row = (array) $row;
            if (!empty($row['is_deleted'])) {
                $row['body'] = '[Message deleted]';
            }
            return $row;
        })->values()->all();
    }

    /**
     * F-403: the subject of a monitored message may not decide its own
     * monitoring record. Unlike guardBrokerNotListingOwner() this is NOT
     * tier-exempt — the exchange-party guards above refuse an administrator
     * who is a party too, and F-404 is the same defect reached by an
     * administrator through AdminSafeguardingController.
     */
    private function guardNotMessageParty(int $senderId, int $receiverId, int $callerId): ?JsonResponse
    {
        if ($senderId !== $callerId && $receiverId !== $callerId) {
            return null;
        }

        return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.broker_cannot_moderate_own_content'), null, 403);
    }

    /** POST /api/v2/admin/broker/messages/{id}/review */
    public function reviewMessage(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();
        $notes = trim((string) $this->input('notes', ''));

        // Cross-tenant write: removed (always caller's tenant). Super-admins
        // who need to act in another tenant should switch context first.
        try {
            $message = DB::selectOne(
                "SELECT id, tenant_id, sender_id, receiver_id FROM broker_message_copies WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$message) {
                return $this->respondWithError('NOT_FOUND', __('api.not_found', ['model' => 'Message']), null, 404);
            }

            if ($refusal = $this->guardNotMessageParty((int) $message->sender_id, (int) $message->receiver_id, $adminId)) {
                return $refusal;
            }

            // reviewed_at IS NULL in the WHERE: the first review stands. A
            // broker working from a list a few seconds old could press Review
            // on a copy a colleague had just reviewed, and this replaced who
            // reviewed it, when, and their notes (with null). The bulk review
            // has always had the same guard. A copy that an edit put back in
            // the queue has reviewed_at cleared, so it is reviewed afresh.
            $updated = DB::update(
                "UPDATE broker_message_copies SET reviewed_by = ?, reviewed_at = NOW(), review_notes = ?
                 WHERE id = ? AND tenant_id = ? AND reviewed_at IS NULL",
                [$adminId, $notes !== '' ? $notes : null, $id, $tenantId]
            );

            if ($updated !== 1) {
                // Already done is not a failure: the page refreshes its list.
                // Nothing was changed, so nothing is audited.
                return $this->respondWithData(['id' => $id, 'reviewed' => true, 'already_reviewed' => true]);
            }

            $this->auditLogService->log('broker_message_reviewed', null, $adminId, [
                'message_id' => $id,
                'has_notes' => $notes !== '',
                'actor_role' => $this->resolveActorRole(),
            ]);

            return $this->respondWithData(['id' => $id, 'reviewed' => true]);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'message review']), null, 500);
        }
    }

    /** Most copies one bulk review may mark at once. */
    private const BULK_REVIEW_MAX = 50;

    /**
     * POST /api/v2/admin/broker/messages/review-bulk  { ids: int[] }
     *
     * Mark several routine message copies reviewed at once. Every copy goes
     * through the single-review rules (this tenant only; never the caller's own
     * conversation — F-403/F-436) and is audited on its own, marked as bulk.
     * Two deliberate limits: a FLAGGED copy is never bulk-reviewed — a concern
     * is read and decided one at a time — and a copy someone already reviewed
     * is left exactly as it was.
     */
    public function reviewMessagesBulk(): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();

        $raw = $this->input('ids', []);
        $ids = is_array($raw) ? array_values(array_unique(array_map(
            static fn ($v) => is_int($v) || (is_string($v) && ctype_digit($v)) ? (int) $v : 0,
            $raw
        ))) : [];
        if ($ids === [] || count($ids) > self::BULK_REVIEW_MAX || in_array(0, $ids, true)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_input'), 'ids');
        }

        try {
            $placeholders = implode(',', array_fill(0, count($ids), '?'));
            $rows = DB::select(
                "SELECT id, sender_id, receiver_id, flagged, reviewed_at FROM broker_message_copies
                 WHERE tenant_id = ? AND id IN ({$placeholders})",
                array_merge([$tenantId], $ids)
            );
            $byId = [];
            foreach ($rows as $row) {
                $byId[(int) $row->id] = $row;
            }

            $reviewed = [];
            $skipped = [];
            foreach ($ids as $id) {
                $copy = $byId[$id] ?? null;
                if ($copy === null) {
                    $skipped[] = ['id' => $id, 'reason' => 'not_found'];
                    continue;
                }
                if ((int) $copy->sender_id === $adminId || (int) $copy->receiver_id === $adminId) {
                    $skipped[] = ['id' => $id, 'reason' => 'own_conversation'];
                    continue;
                }
                if ((bool) $copy->flagged) {
                    $skipped[] = ['id' => $id, 'reason' => 'flagged'];
                    continue;
                }
                if ($copy->reviewed_at !== null) {
                    $skipped[] = ['id' => $id, 'reason' => 'already_reviewed'];
                    continue;
                }

                // reviewed_at IS NULL in the WHERE: a review that landed in
                // between is not overwritten.
                $updated = DB::update(
                    "UPDATE broker_message_copies SET reviewed_by = ?, reviewed_at = NOW()
                     WHERE id = ? AND tenant_id = ? AND reviewed_at IS NULL AND flagged = 0",
                    [$adminId, $id, $tenantId]
                );
                if ($updated !== 1) {
                    $skipped[] = ['id' => $id, 'reason' => 'already_reviewed'];
                    continue;
                }

                $this->auditLogService->log('broker_message_reviewed', null, $adminId, [
                    'message_id' => $id,
                    'has_notes' => false,
                    'bulk' => true,
                    'actor_role' => $this->resolveActorRole(),
                ]);
                $reviewed[] = $id;
            }

            return $this->respondWithData(['reviewed' => $reviewed, 'skipped' => $skipped]);
        } catch (\Exception $e) {
            \Illuminate\Support\Facades\Log::error('Bulk message review failed', ['error' => $e->getMessage()]);
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'message review']), null, 500);
        }
    }

    /** POST /api/v2/admin/broker/messages/{id}/approve */
    public function approveMessage(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();
        $notes = trim($this->input('notes', ''));

        // Always operate on caller's tenant — see approveExchange comment.
        try {
            $baseSelect = "SELECT bmc.*, " . UserDisplayName::sql('s', 'sender_name') . ",
                " . UserDisplayName::sql('r', 'receiver_name') . ", l.title as listing_title
                FROM broker_message_copies bmc
                LEFT JOIN users s ON bmc.sender_id = s.id
                LEFT JOIN users r ON bmc.receiver_id = r.id
                LEFT JOIN listings l ON bmc.related_listing_id = l.id";

            $copy = DB::selectOne("{$baseSelect} WHERE bmc.id = ? AND bmc.tenant_id = ?", [$id, $tenantId]);

            if (!$copy) {
                return $this->respondWithError('NOT_FOUND', __('api.broker_message_not_found'), null, 404);
            }

            $copy = (array) $copy;
            $copyTenantId = (int) $copy['tenant_id'];

            // F-403: the subject may not archive their own monitoring record —
            // it also wrote them into broker_review_archives.decided_by as the
            // person who decided their own case.
            if ($refusal = $this->guardNotMessageParty((int) $copy['sender_id'], (int) $copy['receiver_id'], $adminId)) {
                return $refusal;
            }

            if (!empty($copy['archive_id'])) {
                return $this->respondWithError('ALREADY_ARCHIVED', __('api.already_archived'), null, 409);
            }

            $adminRow = DB::selectOne("SELECT " . UserDisplayName::sql('', 'name') . " FROM users WHERE id = ? AND tenant_id = ?", [$adminId, $tenantId]);
            $adminName = $adminRow->name ?? 'Unknown';

            $conversationRows = $this->reviewContext($copy);

            $conversationSnapshot = json_encode($conversationRows);
            $decision = !empty($copy['flagged']) ? 'flagged' : 'approved';

            DB::insert(
                "INSERT INTO broker_review_archives
                    (tenant_id, broker_copy_id, sender_id, sender_name, receiver_id, receiver_name,
                     related_listing_id, listing_title, copy_reason, target_message_body, target_message_sent_at,
                     conversation_snapshot, decision, decision_notes, decided_by, decided_by_name,
                     decided_at, flag_reason, flag_severity, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?, NOW())",
                [
                    $copyTenantId, $id, $copy['sender_id'], $copy['sender_name'] ?? '', $copy['receiver_id'],
                    $copy['receiver_name'] ?? '', $copy['related_listing_id'], $copy['listing_title'],
                    $copy['copy_reason'], $copy['message_body'] ?? '', $copy['sent_at'],
                    $conversationSnapshot, $decision, $notes ?: null, $adminId, $adminName,
                    $copy['flag_reason'], $copy['flag_severity'],
                ]
            );

            $archiveId = (int) DB::getPdo()->lastInsertId();

            DB::update(
                "UPDATE broker_message_copies SET archived_at = NOW(), archive_id = ?,
                     reviewed_by = COALESCE(reviewed_by, ?), reviewed_at = COALESCE(reviewed_at, NOW())
                 WHERE id = ? AND tenant_id = ?",
                [$archiveId, $adminId, $id, $copyTenantId]
            );

            // Audit — approveMessage archives the message + writes a snapshot,
            // the most consequential broker review action.
            $this->auditLogService->log('broker_message_approved', null, $adminId, [
                'message_id' => $id,
                'archive_id' => $archiveId,
                'decision'   => $decision,
                'has_notes'  => $notes !== '',
                'actor_role' => $this->resolveActorRole(),
            ]);

            return $this->respondWithData(['id' => $id, 'archive_id' => $archiveId, 'decision' => $decision, 'decided_by' => $adminName]);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'message archive']), null, 500);
        }
    }

    /** POST /api/v2/admin/broker/messages/{id}/flag */
    public function flagMessage(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();
        $reason = trim($this->input('reason', ''));
        $severity = $this->input('severity', 'concern');

        if (empty($reason)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.reason_required_flag_message'), 'reason');
        }

        $allowedSeverities = ['info', 'warning', 'concern', 'urgent'];
        if (!in_array($severity, $allowedSeverities, true)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_flag_severity'), 'severity');
        }

        // Always operate on caller's tenant — see approveExchange comment.
        try {
            $message = DB::selectOne(
                "SELECT id, tenant_id, sender_id, receiver_id FROM broker_message_copies WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$message) {
                return $this->respondWithError('NOT_FOUND', __('api.not_found', ['model' => 'Message']), null, 404);
            }

            // F-403: flagging stamps reviewed_at too, so the subject could take
            // their own copy out of the unreviewed queue while authoring the
            // only narrative a later reader sees, at a severity of their choice.
            if ($refusal = $this->guardNotMessageParty((int) $message->sender_id, (int) $message->receiver_id, $adminId)) {
                return $refusal;
            }

            DB::update(
                "UPDATE broker_message_copies SET flagged = 1, flag_reason = ?, flag_severity = ?, reviewed_by = ?, reviewed_at = NOW() WHERE id = ? AND tenant_id = ?",
                [$reason, $severity, $adminId, $id, $tenantId]
            );

            $this->auditLogService->log('broker_message_flagged', null, $adminId, [
                'message_id' => $id,
                'severity'   => $severity,
                'reason'     => $reason,
                'actor_role' => $this->resolveActorRole(),
            ]);

            return $this->respondWithData(['id' => $id, 'flagged' => true, 'flag_reason' => $reason, 'flag_severity' => $severity]);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'message flag']), null, 500);
        }
    }

    // ============================================
    // MONITORING
    // ============================================

    /** GET /api/v2/admin/broker/monitoring */
    public function monitoring(): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();

        try {
            $conditions = ['umr.under_monitoring = 1', '(umr.monitoring_expires_at IS NULL OR umr.monitoring_expires_at > NOW())'];
            $params = [];

            $effectiveTenantId = $this->resolveEffectiveTenantId($isSuperAdmin, $tenantId);
            if ($effectiveTenantId !== null) {
                $conditions[] = 'umr.tenant_id = ?';
                $params[] = $effectiveTenantId;
            }

            $where = implode(' AND ', $conditions);

            $items = DB::select(
                "SELECT umr.*, " . UserDisplayName::sql('u', 'user_name') . ", t.name as tenant_name
                FROM user_messaging_restrictions umr
                LEFT JOIN users u ON umr.user_id = u.id
                LEFT JOIN tenants t ON umr.tenant_id = t.id
                WHERE {$where}
                ORDER BY umr.monitoring_started_at DESC",
                $params
            );
            $items = array_map(fn($r) => (array)$r, $items);

            foreach ($items as &$item) {
                $item['under_monitoring'] = (bool) ($item['under_monitoring'] ?? false);
                $item['messaging_disabled'] = (bool) ($item['messaging_disabled'] ?? false);
                $item['tenant_name'] = $item['tenant_name'] ?? 'Unknown';
            }
            unset($item);

            return $this->respondWithData($items);
        } catch (\Exception $e) {
            return $this->respondWithData([]);
        }
    }

    /** POST /api/v2/admin/broker/users/{userId}/monitoring */
    public function setMonitoring(int $userId): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();
        $underMonitoring = (bool) $this->input('under_monitoring', true);
        $reason = trim($this->input('reason', ''));
        $messagingDisabled = (bool) $this->input('messaging_disabled', false);
        $expiresDays = $this->input('expires_days', null);

        // Always operate on caller's tenant — see approveExchange comment.
        try {
            // preferred_language is fetched so the bell notification renders
            // in the recipient's locale, not the broker's. See CLAUDE.md
            // "EMAIL & NOTIFICATION LOCALE — MUST WRAP IN LocaleContext".
            $user = DB::selectOne(
                "SELECT id, tenant_id, first_name, last_name, preferred_language, role, is_admin, is_super_admin, is_tenant_super_admin, is_god FROM users WHERE id = ? AND tenant_id = ?",
                [$userId, $tenantId]
            );

            if (!$user) {
                return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
            }

            // F-055: a broker/coordinator may not lift (or set) a restriction on
            // themselves, and nobody may restrict or release someone of equal or
            // higher rank. Admin-tier operators may still manage their own row.
            $actor = DB::selectOne(
                "SELECT id, role, is_admin, is_super_admin, is_tenant_super_admin, is_god FROM users WHERE id = ?",
                [$adminId]
            );
            $mayManage = $actor !== null && ((int) $userId === (int) $adminId
                ? AdminTier::allows($actor)
                : AdminTier::outranks($actor, $user));
            if (!$mayManage) {
                return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
            }

            $userTenantId = (int) $user->tenant_id;
            $userName = UserDisplayName::resolve($user);

            $existing = DB::selectOne("SELECT id FROM user_messaging_restrictions WHERE user_id = ? AND tenant_id = ?", [$userId, $userTenantId]);

            if ($underMonitoring) {
                if (empty($reason)) {
                    return $this->respondWithError('VALIDATION_ERROR', __('api.reason_required_monitoring'), 'reason');
                }

                $expiresAt = null;
                if ($expiresDays !== null && (int) $expiresDays > 0) {
                    $expiresAt = date('Y-m-d H:i:s', strtotime('+' . (int) $expiresDays . ' days'));
                }

                if ($existing) {
                    DB::update(
                        "UPDATE user_messaging_restrictions SET under_monitoring = 1, monitoring_reason = ?, restriction_reason = ?, messaging_disabled = ?, monitoring_started_at = NOW(), monitoring_expires_at = ?, restricted_by = ? WHERE user_id = ? AND tenant_id = ?",
                        [$reason, $reason, $messagingDisabled ? 1 : 0, $expiresAt, $adminId, $userId, $userTenantId]
                    );
                } else {
                    DB::insert(
                        "INSERT INTO user_messaging_restrictions (user_id, tenant_id, under_monitoring, monitoring_reason, restriction_reason, messaging_disabled, monitoring_started_at, monitoring_expires_at, restricted_by) VALUES (?, ?, 1, ?, ?, ?, NOW(), ?, ?)",
                        [$userId, $userTenantId, $reason, $reason, $messagingDisabled ? 1 : 0, $expiresAt, $adminId]
                    );
                }

                $this->auditLogService->log('user_monitoring_added', null, $adminId, [
                    'user_id' => $userId, 'user_name' => $userName, 'reason' => $reason,
                    'messaging_disabled' => $messagingDisabled,
                    'expires_days' => $expiresDays ? (int) $expiresDays : null, 'expires_at' => $expiresAt,
                    'actor_role' => $this->resolveActorRole(),
                ]);

                try {
                    LocaleContext::withLocale($user, function () use ($userId, $messagingDisabled) {
                        $msg = $messagingDisabled
                            ? __('api_controllers_3.admin_bells.monitoring_restricted')
                            : __('api_controllers_3.admin_bells.monitoring_under_review');
                        Notification::createNotification($userId, $msg, '/messages', 'system', true);
                        \App\Services\NotificationDispatcher::fanOutPush((int) ($userId), 'system', $msg, '/messages');
                    });
                } catch (\Throwable $e) { \Log::warning('[AdminBroker] monitoring notification failed', ['user_id' => $userId, 'error' => $e->getMessage()]); }

                return $this->respondWithData(['user_id' => $userId, 'under_monitoring' => true]);
            } else {
                if ($existing) {
                    // Check if monitoring was set by safeguarding triggers — warn admin
                    $existingRow = DB::selectOne(
                        "SELECT monitoring_reason, requires_broker_approval FROM user_messaging_restrictions WHERE user_id = ? AND tenant_id = ?",
                        [$userId, $userTenantId]
                    );
                    $isSafeguardingSet = $existingRow && str_starts_with($existingRow->monitoring_reason ?? '', 'Safeguarding:');

                    // Preserve audit trail: don't null out monitoring_reason or monitoring_started_at
                    // They record WHY monitoring was originally set, which is legally required
                    DB::update(
                        "UPDATE user_messaging_restrictions
                         SET under_monitoring = 0, messaging_disabled = 0, monitoring_expires_at = NULL,
                             restriction_reason = CONCAT(COALESCE(restriction_reason, ''), ' [Removed by admin ', ?, ']')
                         WHERE user_id = ? AND tenant_id = ?",
                        [(int) $adminId, $userId, $userTenantId]
                    );

                    // If safeguarding-set, also clear requires_broker_approval
                    // (admin explicitly chose to remove protections)
                    if ($isSafeguardingSet) {
                        DB::update(
                            "UPDATE user_messaging_restrictions SET requires_broker_approval = 0 WHERE user_id = ? AND tenant_id = ?",
                            [$userId, $userTenantId]
                        );
                    }
                }

                $this->auditLogService->log('user_monitoring_removed', null, $adminId, ['user_id' => $userId, 'user_name' => $userName, 'actor_role' => $this->resolveActorRole()]);

                try {
                    LocaleContext::withLocale($user, function () use ($userId) {
                        Notification::createNotification($userId, __('api_controllers_3.admin_bells.monitoring_lifted'), '/messages', 'system', true);
                        \App\Services\NotificationDispatcher::fanOutPush((int) ($userId), 'system', __('api_controllers_3.admin_bells.monitoring_lifted'), '/messages');
                    });
                } catch (\Throwable $e) { \Log::warning('[AdminBroker] restrictions-lifted notification failed', ['user_id' => $userId, 'error' => $e->getMessage()]); }

                return $this->respondWithData(['user_id' => $userId, 'under_monitoring' => false]);
            }
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'monitoring']), null, 500);
        }
    }

    // ============================================
    // ARCHIVES
    // ============================================

    /** GET /api/v2/admin/broker/archives */
    public function archives(): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();

        $page = $this->queryInt('page', 1, 1);
        $perPage = $this->queryInt('per_page', 20, 1, 100);
        $decision = $this->query('decision');
        $search = $this->query('search');
        $from = $this->query('from');
        $to = $this->query('to');
        $offset = ($page - 1) * $perPage;

        if ($from) {
            try {
                Carbon::createFromFormat('Y-m-d', $from);
            } catch (\Exception $e) {
                return $this->respondWithError(
                    'VALIDATION_ERROR',
                    __('api.invalid_date_format', ['field' => 'from', 'format' => 'Y-m-d']),
                    'from',
                    422,
                );
            }
        }
        if ($to) {
            try {
                Carbon::createFromFormat('Y-m-d', $to);
            } catch (\Exception $e) {
                return $this->respondWithError(
                    'VALIDATION_ERROR',
                    __('api.invalid_date_format', ['field' => 'to', 'format' => 'Y-m-d']),
                    'to',
                    422,
                );
            }
        }

        try {
            $conditions = [];
            $params = [];

            $effectiveTenantId = $this->resolveEffectiveTenantId($isSuperAdmin, $tenantId);
            if ($effectiveTenantId !== null) {
                $conditions[] = 'bra.tenant_id = ?';
                $params[] = $effectiveTenantId;
            }
            // F-436: as for the message queue above, the caller's own archived
            // decision is excluded from the list rather than the route refused.
            $conditions[] = 'bra.sender_id <> ? AND bra.receiver_id <> ?';
            $params[] = $viewerId;
            $params[] = $viewerId;

            if ($decision && $decision !== 'all') {
                $conditions[] = 'bra.decision = ?';
                $params[] = $decision;
            }
            if ($search) {
                $conditions[] = '(bra.sender_name LIKE ? OR bra.receiver_name LIKE ?)';
                $params[] = "%{$search}%";
                $params[] = "%{$search}%";
            }
            if ($from) {
                $conditions[] = 'bra.decided_at >= ?';
                $params[] = $from;
            }
            if ($to) {
                $conditions[] = 'bra.decided_at <= ?';
                $params[] = $to . ' 23:59:59';
            }

            $where = !empty($conditions) ? implode(' AND ', $conditions) : '1=1';

            $countRow = DB::selectOne("SELECT COUNT(*) as cnt FROM broker_review_archives bra WHERE {$where}", $params);
            $total = (int) ($countRow->cnt ?? 0);

            $queryParams = array_merge($params, [$perPage, $offset]);
            $items = DB::select(
                "SELECT bra.id, bra.tenant_id, bra.broker_copy_id, bra.sender_id, bra.sender_name, bra.receiver_id, bra.receiver_name,
                    bra.related_listing_id, bra.listing_title, bra.copy_reason, bra.decision, bra.decision_notes,
                    bra.decided_by, bra.decided_by_name, bra.decided_at, bra.flag_reason, bra.flag_severity, bra.created_at,
                    t.name as tenant_name
                FROM broker_review_archives bra
                LEFT JOIN tenants t ON bra.tenant_id = t.id
                WHERE {$where}
                ORDER BY bra.decided_at DESC
                LIMIT ? OFFSET ?",
                $queryParams
            );
            $items = array_map(fn($r) => (array)$r, $items);

            foreach ($items as &$item) {
                $item['tenant_name'] = $item['tenant_name'] ?? 'Unknown';
            }
            unset($item);

            return $this->respondWithPaginatedCollection($items, $total, $page, $perPage);
        } catch (\Exception $e) {
            return $this->respondWithPaginatedCollection([], 0, $page, $perPage);
        }
    }

    /** GET /api/v2/admin/broker/archives/{id} */
    public function showArchive(int $id): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();

        try {
            if ($isSuperAdmin) {
                $archive = DB::selectOne(
                    "SELECT bra.*, t.name as tenant_name FROM broker_review_archives bra LEFT JOIN tenants t ON bra.tenant_id = t.id WHERE bra.id = ?",
                    [$id]
                );
            } else {
                $archive = DB::selectOne(
                    "SELECT bra.*, t.name as tenant_name FROM broker_review_archives bra LEFT JOIN tenants t ON bra.tenant_id = t.id WHERE bra.id = ? AND bra.tenant_id = ?",
                    [$id, $tenantId]
                );
            }

            if (!$archive) {
                return $this->respondWithError('NOT_FOUND', __('api.not_found', ['model' => 'Archive']), null, 404);
            }

            $archive = (array) $archive;
            $archive['tenant_name'] = $archive['tenant_name'] ?? 'Unknown';

            // F-436: the subject of the archived decision must not read it —
            // it carries the decision, the decision notes, the deciding
            // administrator's name and the conversation snapshot.
            if ($refusal = $this->guardNotMessageParty((int) $archive['sender_id'], (int) $archive['receiver_id'], $viewerId)) {
                return $refusal;
            }

            if (!empty($archive['conversation_snapshot'])) {
                $archive['conversation_snapshot'] = json_decode($archive['conversation_snapshot'], true) ?? [];
            } else {
                $archive['conversation_snapshot'] = [];
            }

            // Older snapshots can contain messages outside the review boundary.
            // Keep stored evidence intact, but never disclose that excess content.
            $copy = DB::table('broker_message_copies')->where('tenant_id', $archive['tenant_id'])
                ->where('id', $archive['broker_copy_id'])->first();
            $allowed = $copy ? collect($this->reviewContext((array) $copy))->keyBy('id') : collect();
            $archive['conversation_snapshot'] = array_values(array_filter(
                $archive['conversation_snapshot'],
                fn ($message) => is_array($message) && $allowed->has($message['id'] ?? 0),
            ));
            foreach ($archive['conversation_snapshot'] as &$message) {
                if (!empty($allowed[$message['id']]['is_deleted'])) {
                    $message['body'] = '[Message deleted]';
                }
            }
            unset($message);

            return $this->respondWithData($archive);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.fetch_failed', ['resource' => 'archive']), null, 500);
        }
    }

    // ============================================
    // CONFIGURATION
    // ============================================

    /** GET /api/v2/admin/broker/configuration */
    public function getConfiguration(): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $isSuperAdmin = $this->isSuperAdmin();
        $tenantId = TenantContext::getId();
        $effectiveTenantId = $this->resolveEffectiveTenantId($isSuperAdmin, $tenantId);

        // The service's own defaults, so this list cannot disagree with what
        // the exchange workflow applies. The two insurance settings live only
        // in the flat tenant_settings JSON and have no place in the service's
        // nested defaults.
        $defaults = array_merge(
            BrokerControlConfigService::defaultFlatConfig(),
            [
                'insurance_enabled' => false,
                'insurance_expiry_warning_days' => BrokerControlConfigService::DEFAULT_INSURANCE_EXPIRY_WARNING_DAYS,
            ],
        );

        $scopeTenantId = $effectiveTenantId ?? $tenantId;

        try {
            if ($effectiveTenantId === null) {
                $rows = DB::select(
                    "SELECT t.id as tenant_id, t.name as tenant_name, ts.setting_value
                     FROM tenants t
                     LEFT JOIN tenant_settings ts
                       ON ts.tenant_id = t.id AND ts.setting_key = 'broker_config'
                     ORDER BY t.name ASC"
                );

                $allConfigs = [];
                foreach ($rows as $r) {
                    $saved = json_decode($r->setting_value, true) ?? [];
                    $runtimeConfig = BrokerControlConfigService::nestedToFlat(
                        BrokerControlConfigService::getConfigForTenant((int) $r->tenant_id)
                    );
                    $allConfigs[] = [
                        'tenant_id' => (int) $r->tenant_id,
                        'tenant_name' => $r->tenant_name ?? 'Unknown',
                        'config' => $this->withoutRetiredConfig(
                            array_merge($defaults, $runtimeConfig, $saved),
                        ),
                    ];
                }
                return $this->respondWithData($allConfigs);
            }

            $row = DB::selectOne(
                "SELECT setting_value FROM tenant_settings WHERE tenant_id = ? AND setting_key = 'broker_config'",
                [$scopeTenantId]
            );

            $config = array_merge(
                $defaults,
                BrokerControlConfigService::nestedToFlat(
                    BrokerControlConfigService::getConfigForTenant($scopeTenantId)
                )
            );
            if ($row && !empty($row->setting_value)) {
                $saved = json_decode($row->setting_value, true) ?? [];
                $config = array_merge($config, $saved);
            }

            $config = $this->withoutRetiredConfig($config);

            return $this->respondWithData($config);
        } catch (\Exception $e) {
            return $this->respondWithData($defaults);
        }
    }

    /** PUT /api/v2/admin/broker/configuration */
    public function saveConfiguration(): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = TenantContext::getId();

        $body = $this->getAllInput();

        // Cross-tenant config writes are NOT supported here. The legacy
        // body.tenant_id override let a super-admin write tenant B's
        // tenant_settings row while the downstream BrokerControlConfigService
        // (which uses TenantContext::getId() internally) wrote tenant A's
        // tenants.configuration JSON — a silent split that left the two
        // halves of the config in different tenants. Always operate on
        // the caller's home tenant. Super admins who need to edit
        // another tenant's broker config should switch tenant first.
        $targetTenantId = $tenantId;

        $allowedKeys = [
            'broker_messaging_enabled', 'broker_copy_all_messages',
            'new_member_monitoring_days', 'require_exchange_for_listings',
            // `require_broker_approval` was accepted here as a second name for
            // `broker_approval_required` until 2 Dec 2026. No screen sent it.
            'broker_approval_required',
            'auto_approve_low_risk',
            'max_hours_without_approval',
            'max_hour_variance_percent',
            'copy_first_contact', 'copy_new_member_messages', 'copy_high_risk_listing_messages',
            'random_sample_percentage', 'retention_days',
            'insurance_enabled',
            'insurance_expiry_warning_days',
        ];

        // Privilege boundary: brokers/coordinators tune their day-to-day
        // operating thresholds (e.g. monitoring days, retention, copy
        // criteria), but tenant-wide policy toggles — insurance tracking,
        // approval requirements, blanket message copying — are
        // decisions reserved for admins. Without this gate a broker could
        // switch off exchange approval for their whole community.
        $adminOnlyKeys = [
            'broker_messaging_enabled', 'broker_copy_all_messages',
            'broker_approval_required',
            'auto_approve_low_risk', 'max_hours_without_approval',
            'insurance_enabled',
            'require_exchange_for_listings',
        ];
        // AdminTier is the platform's one definition of an admin: a broker or
        // coordinator stays operational staff even with a stray admin flag.
        // The broker Configuration page locks the same settings by the same
        // rule (isAdminTierUser in lib/access.ts), so screen and server agree.
        $isAdminTier = AdminTier::allows($this->resolveUserObject());

        $config = [];
        $rejectedAdminOnly = [];
        foreach ($allowedKeys as $key) {
            if (!array_key_exists($key, $body)) {
                continue;
            }
            if (in_array($key, $adminOnlyKeys, true) && !$isAdminTier) {
                $rejectedAdminOnly[] = $key;
                continue;
            }
            // F-242: a sampling rate at the blanket-copy threshold IS the
            // admin-only broker_copy_all_messages policy (the config service
            // stores them as one value), so gate it the same way. The cast
            // mirrors the service's own normalisation. Lower rates stay
            // broker-settable.
            if ($key === 'random_sample_percentage' && !$isAdminTier
                && (int) $body[$key] >= BrokerControlConfigService::BLANKET_COPY_SAMPLE_PERCENTAGE
            ) {
                $rejectedAdminOnly[] = $key;
                continue;
            }
            $config[$key] = $body[$key];
        }

        if (!empty($rejectedAdminOnly)) {
            return $this->respondWithError(
                'FORBIDDEN',
                __('api.broker_config_admin_only_keys', ['keys' => implode(', ', $rejectedAdminOnly)]),
                null,
                403
            );
        }

        try {
            $existing = DB::selectOne(
                "SELECT id, setting_value FROM tenant_settings WHERE tenant_id = ? AND setting_key = 'broker_config'",
                [$targetTenantId]
            );

            $savedConfig = [];
            if ($existing && !empty($existing->setting_value)) {
                $savedConfig = json_decode($existing->setting_value, true) ?? [];
            }

            // Partial updates must preserve previously saved policy keys.
            // Otherwise a broker saving an allowed threshold can wipe
            // admin-owned controls from tenant_settings.broker_config.
            $mergedConfig = $this->withoutRetiredConfig(array_merge($savedConfig, $config));
            $json = json_encode($mergedConfig);
            if ($existing) {
                DB::update(
                    "UPDATE tenant_settings SET setting_value = ?, updated_at = NOW() WHERE tenant_id = ? AND setting_key = 'broker_config'",
                    [$json, $targetTenantId]
                );
            } else {
                DB::insert(
                    "INSERT INTO tenant_settings (tenant_id, setting_key, setting_value, created_at, updated_at) VALUES (?, 'broker_config', ?, NOW(), NOW())",
                    [$targetTenantId, $json]
                );
            }

            // The runtime copy the exchange workflow and message copying read.
            // Every key in $config already passed the admin-only gate above,
            // so the approval settings need no second check here. (A separate
            // "workflow keys" pass used to repeat that gate and write the same
            // three approval settings a second time.)
            if (!empty($config)) {
                $this->brokerControlConfigService->updateConfig($config);
            }

            // Audit log — broker config governs platform-wide messaging
            // visibility, vetting/insurance enforcement, and approval rules.
            // Changes MUST be auditable. AuditLogService::log signature is
            // ($action, $organizationId, $userId, $details, $targetUserId).
            $this->auditLogService->log(
                'broker_config_updated',
                null,
                $adminId,
                ['updated_keys' => array_keys($config), 'actor_role' => $this->resolveActorRole()]
            );

            return $this->respondWithData($mergedConfig);
        } catch (\Exception $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.failed_to_save_config'), null, 500);
        }
    }

    /** GET /api/v2/admin/broker/unreviewed-count */
    public function unreviewedCount(): JsonResponse
    {
        $viewerId = $this->requireBrokerOrAdmin();

        // Shown beside the Messages queue, which withholds the viewer's own
        // conversations (F-436); exclude them here too so the two agree.
        $count = $this->brokerMessageVisibilityService->countUnreviewed($viewerId);

        return $this->respondWithData(['count' => $count]);
    }

    // ============================================
    // PRIVATE HELPERS
    // ============================================

    private function notifyAdminsOfRiskTagChange(int $listingId, string $riskLevel, int $brokerId): void
    {
        try {
            $listing = DB::selectOne(
                "SELECT l.title, u.name as owner_name FROM listings l LEFT JOIN users u ON l.user_id = u.id WHERE l.id = ?",
                [$listingId]
            );

            if ($listing) {
                // Don't pass an explicit $message — let notifyAdmins fall back
                // to its built-in NotificationDispatcher::buildNotificationContent
                // which renders via __('notifications.listing_risk_tagged', ...)
                // per-recipient (each admin gets the bell in their own locale).
                $this->notificationDispatcher->notifyAdmins(
                    'listing_risk_tagged',
                    [
                        'listing_id' => $listingId,
                        'listing_title' => $listing->title ?? 'Unknown',
                        'owner_name' => $listing->owner_name ?? 'Unknown',
                        'risk_level' => $riskLevel,
                        'tagged_by' => $brokerId,
                        'title' => $listing->title ?? '',
                        'level' => $riskLevel,
                    ]
                );
            }
        } catch (\Exception $e) {
            \Illuminate\Support\Facades\Log::warning("Failed to notify admins of risk tag: " . $e->getMessage());
        }
    }
}
