<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Exceptions\SafeguardingPolicyException;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use App\Http\Requests\Volunteering\ReportIncidentRequest;
use App\Services\VolunteerWellbeingService;
use App\Services\Volunteering\WellbeingSettingsService;
use App\Services\VolunteerEmergencyAlertService;
use App\Services\SafeguardingService;
use App\Services\UserService;
use App\Services\Volunteering\IncidentAccess;
use App\Core\TenantContext;
use App\Support\Authorization\AdminTier;
use Carbon\Carbon;

/**
 * VolunteerWellbeingController -- Wellbeing dashboard, emergency alerts, safeguarding, training, and incidents.
 */
class VolunteerWellbeingController extends BaseApiController
{
    protected bool $isV2Api = true;

    /** Wellbeing alert lifecycle statuses (vol_wellbeing_alerts.status enum). */
    private const ALERT_STATUSES = ['active', 'acknowledged', 'resolved', 'dismissed'];

    public function __construct(
        private readonly VolunteerWellbeingService $volunteerWellbeingService,
        private readonly VolunteerEmergencyAlertService $volunteerEmergencyAlertService,
        private readonly SafeguardingService $safeguardingService,
        private readonly WellbeingSettingsService $wellbeingSettings,
    ) {}

    /** Approved hours, a shift signup, or a check-in in the last 14 days: something the score is made of. */
    private function hasAnythingToScore(int $userId, int $tenantId): bool
    {
        try {
            return DB::table('vol_logs')->where('tenant_id', $tenantId)->where('user_id', $userId)->where('status', 'approved')->exists()
                || DB::table('vol_applications')->where('tenant_id', $tenantId)->where('user_id', $userId)->whereNotNull('shift_id')->exists()
                || DB::table('vol_mood_checkins')->where('tenant_id', $tenantId)->where('user_id', $userId)->where('created_at', '>=', now()->subDays(14))->exists();
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::error('VolunteerWellbeingController: score basis check failed', ['error' => $e->getMessage()]);
            return true;
        }
    }

    private function ensureFeature(): void
    {
        if (!TenantContext::hasFeature('volunteering')) {
            throw new \Illuminate\Http\Exceptions\HttpResponseException(
                $this->respondWithError('FEATURE_DISABLED', __('api.vol_feature_disabled'), null, 403)
            );
        }
    }

    /**
     * The member's wellbeing endpoints need wellbeing ON: the volunteering feature
     * and the community's Wellbeing tab. Until the deep audit (S3, 21 Oct 2026) the
     * tab switch hid the page and stopped the scan, while a shared check-in sent
     * from the phone, the accessible site or the API still raised an alert and told
     * staff, organisations and the community above.
     */
    private function ensureWellbeing(): void
    {
        $this->ensureFeature();
        if (!VolunteerWellbeingService::isEnabledForCurrentTenant()) {
            throw new \Illuminate\Http\Exceptions\HttpResponseException(
                $this->respondWithError('FEATURE_DISABLED', __('api.vol_wellbeing_disabled'), null, 403)
            );
        }
    }

    /**
     * A community administrator, decided by AdminTier: the four boolean admin
     * flags as well as the role string, with brokers and coordinators refused.
     * Until 6 Oct 2026 this read only the role string, so an administrator
     * granted by flag (role 'member') passed the admin route middleware and
     * was then refused here.
     */
    private function isModuleAdmin(): bool
    {
        return AdminTier::allows(Auth::user());
    }

    /**
     * Require an authenticated user with a volunteering-module admin role.
     *
     * @return int The authenticated admin's user ID
     */
    private function requireModuleAdmin(): int
    {
        $userId = $this->getUserId();

        if (!$this->isModuleAdmin()) {
            throw new \Illuminate\Http\Exceptions\HttpResponseException(
                $this->respondWithError('FORBIDDEN', __('api.admin_access_required'), null, 403)
            );
        }

        return $userId;
    }

    private function getErrorStatus(array $errors): int
    {
        foreach ($errors as $error) {
            $code = $error['code'] ?? '';
            if ($code === 'NOT_FOUND') return 404;
            if ($code === 'FORBIDDEN') return 403;
            if ($code === 'ALREADY_EXISTS') return 409;
            if ($code === 'FEATURE_DISABLED') return 403;
        }
        return 400;
    }

    // ========================================
    // WELLBEING / BURNOUT
    // ========================================

    public function wellbeingDashboard(): JsonResponse
    {
        $this->ensureWellbeing();
        $userId = $this->getUserId();
        $this->rateLimit('volunteering_wellbeing_dashboard', 30, 60);

        $tenantId = TenantContext::getId();

        // Burnout risk assessment
        $assessment = $this->volunteerWellbeingService->detectBurnoutRisk($userId);
        $score = max(0, min(100, 100 - (int) $assessment['risk_score']));
        // With nothing to score, 100/100 "Excellent" is an absence of data, not a
        // result; the clients show "not enough activity yet" instead (audit, 21 Oct 2026).
        $scoreBasis = $this->hasAnythingToScore($userId, $tenantId) ? 'activity' : 'no_data';

        // Hours this week
        try {
            $row = DB::selectOne(
                "SELECT COALESCE(SUM(hours), 0) as total FROM vol_logs WHERE user_id = ? AND tenant_id = ? AND status = 'approved' AND date_logged >= DATE_SUB(NOW(), INTERVAL 7 DAY)",
                [$userId, $tenantId]
            );
            $hoursThisWeek = round((float) $row->total, 1);
        } catch (\Throwable $e) {
            $hoursThisWeek = 0;
        }

        // Hours this month
        try {
            $row = DB::selectOne(
                "SELECT COALESCE(SUM(hours), 0) as total FROM vol_logs WHERE user_id = ? AND tenant_id = ? AND status = 'approved' AND date_logged >= DATE_SUB(NOW(), INTERVAL 30 DAY)",
                [$userId, $tenantId]
            );
            $hoursThisMonth = round((float) $row->total, 1);
        } catch (\Throwable $e) {
            $hoursThisMonth = 0;
        }

        // Streak: consecutive days with logged hours
        try {
            $dates = DB::select(
                "SELECT DISTINCT DATE(date_logged) as d FROM vol_logs WHERE user_id = ? AND tenant_id = ? AND status = 'approved' ORDER BY d DESC LIMIT 90",
                [$userId, $tenantId]
            );
            $streak = 0;
            $today = new \DateTime();
            foreach ($dates as $i => $dateRow) {
                $expected = (clone $today)->modify("-{$i} days")->format('Y-m-d');
                if ($dateRow->d === $expected) {
                    $streak++;
                } else {
                    break;
                }
            }
        } catch (\Throwable $e) {
            $streak = 0;
        }

        // Map risk level
        $burnoutRisk = match ($assessment['risk_level'] ?? 'low') {
            'critical', 'high' => 'high',
            'moderate' => 'moderate',
            default => 'low',
        };

        // Build warnings from indicators
        $warnings = [];
        $indicators = $assessment['indicators'] ?? [];
        if (($indicators['shift_frequency']['trend'] ?? '') === 'declining') {
            $warnings[] = __('api.vol_wellbeing_warning_frequency_declining');
        }
        if (($indicators['cancellation_rate']['rate_percent'] ?? 0) > 30) {
            $warnings[] = __('api.vol_wellbeing_warning_cancellation_rate');
        }
        if (($indicators['hours_trend']['trend'] ?? '') === 'declining_significantly') {
            $warnings[] = __('api.vol_wellbeing_warning_hours_declining');
        }
        if (($indicators['engagement_gap']['days_since_last_activity'] ?? 0) > 30) {
            $warnings[] = __('api.vol_wellbeing_warning_engagement_gap');
        }
        if (VolunteerWellbeingService::isLowMood($indicators['mood']['latest_mood'] ?? null)) {
            $warnings[] = __('api.vol_wellbeing_warning_low_mood');
        }

        // Suggested rest days (next 7 days without scheduled shifts)
        $suggestedRest = [];
        try {
            $busyRows = DB::select(
                "SELECT DISTINCT DATE(s.start_time) as shift_date FROM vol_applications a JOIN vol_shifts s ON a.shift_id = s.id AND s.tenant_id = a.tenant_id WHERE a.user_id = ? AND a.tenant_id = ? AND a.status = 'approved' AND s.start_time >= NOW() AND s.start_time <= DATE_ADD(NOW(), INTERVAL 7 DAY)",
                [$userId, $tenantId]
            );
            $busyDays = array_map(fn($r) => $r->shift_date, $busyRows);
            for ($i = 0; $i < 7; $i++) {
                $day = Carbon::now()->addDays($i)->toDateString();
                if (!in_array($day, $busyDays)) {
                    $suggestedRest[] = $day;
                    if (count($suggestedRest) >= 3) break;
                }
            }
        } catch (\Throwable $e) { /* no suggestions */ }

        // Recent mood check-ins
        $recentCheckins = [];
        try {
            $rows = DB::select(
                "SELECT id, mood, note, share_with_team, created_at FROM vol_mood_checkins WHERE user_id = ? AND tenant_id = ? ORDER BY created_at DESC, id DESC LIMIT 10",
                [$userId, $tenantId]
            );
            $recentCheckins = array_map(fn($row) => [
                'id' => (int) $row->id,
                'mood' => (int) $row->mood,
                'note' => $row->note,
                'shared' => (bool) $row->share_with_team,
                'created_at' => VolunteerWellbeingService::iso($row->created_at),
            ], $rows);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::error('Wellbeing dashboard: recent check-ins failed: ' . $e->getMessage());
        }

        $lastTold = VolunteerWellbeingService::lastTeamNotified($tenantId, $userId);

        return $this->respondWithData([
            'score' => $score,
            'score_basis' => $scoreBasis,
            'hours_this_week' => $hoursThisWeek,
            'hours_this_month' => $hoursThisMonth,
            'streak_days' => $streak,
            'burnout_risk' => $burnoutRisk,
            'warnings' => $warnings,
            'suggested_rest_days' => $suggestedRest,
            'recent_checkins' => $recentCheckins,
            // What the volunteer sees under "If you need support now" (admin-editable).
            'support' => $this->wellbeingSettings->supportBox($tenantId),
            'last_team_notified_at' => $lastTold['last_team_notified_at'],
            'last_told_count' => $lastTold['last_told_count'],
        ]);
    }

    public function wellbeingCheckin(): JsonResponse
    {
        $this->ensureWellbeing();
        $userId = $this->getUserId();
        $this->rateLimit('volunteering_wellbeing_checkin', 10, 60);

        // A whole number 1-5, nothing coerced: "1.9" was read as Struggling and
        // "2abc" as Low (deep audit S16, 21 Oct 2026).
        $rawMood = $this->input('mood');
        $mood = filter_var($rawMood, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 5]]);
        if ($mood === false || is_bool($rawMood)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.vol_mood_range'), 'mood', 422);
        }

        $note = $this->input('note');
        if ($note !== null && !is_string($note)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.vol_wellbeing_checkin_note_invalid'), 'note', 422);
        }
        if (is_string($note)) {
            $note = trim($note);
            if (mb_strlen($note) > 500) {
                return $this->respondWithError('VALIDATION_ERROR', __('api.vol_wellbeing_checkin_note_invalid'), 'note', 422);
            }
        }

        // The volunteer's own choice, shown to them beside the mood. Absent means
        // no: a client that does not ask the question must not share on their
        // behalf.
        $shareWithTeam = filter_var($this->input('share_with_team', false), FILTER_VALIDATE_BOOLEAN);

        try {
            return $this->respondWithData(
                $this->volunteerWellbeingService->recordCheckin($userId, $mood, $note === '' ? null : $note, $shareWithTeam)
            );
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("Wellbeing checkin failed: " . $e->getMessage());
            return $this->respondWithError('SERVER_ERROR', __('api.vol_checkin_save_failed'), null, 500);
        }
    }

    /**
     * GET /v2/admin/volunteering/wellbeing/alerts
     *
     * List wellbeing (burnout-risk) alerts for coordinators. Optional
     * ?status= filter (active|acknowledged|resolved|dismissed), default active.
     */
    public function adminWellbeingAlerts(): JsonResponse
    {
        $this->ensureFeature();
        // Brokers and coordinators are told about these alerts (7 Oct 2026),
        // so they can open and act on them.
        $this->requireBrokerOrAdmin();
        $this->rateLimit('vol_wellbeing_alerts_admin', 30, 60);

        $status = $this->query('status') ?: 'active';
        if (!in_array($status, self::ALERT_STATUSES, true)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.invalid_status_allowed', ['statuses' => implode(', ', self::ALERT_STATUSES)]),
                'status',
                422
            );
        }

        $alerts = $this->volunteerWellbeingService->getActiveAlerts($status);

        // When the nightly scan last finished cleanly, so staff can see it is running (O4).
        $lastScan = \Illuminate\Support\Facades\Cache::get(\App\Console\Commands\AssessVolunteerWellbeing::LAST_OK_CACHE_KEY);

        return $this->respondWithCollection($alerts, null, count($alerts), false, [
            'last_scan_at' => VolunteerWellbeingService::iso(is_string($lastScan) ? $lastScan : null),
        ]);
    }

    /**
     * PUT /v2/admin/volunteering/wellbeing/alerts/{id}
     *
     * Update a wellbeing alert's lifecycle status
     * (acknowledged|resolved|dismissed) with an optional coordinator note.
     */
    public function updateWellbeingAlert($id): JsonResponse
    {
        $this->ensureFeature();
        // Brokers and coordinators are told about these alerts (7 Oct 2026),
        // so they can open and act on them.
        $userId = $this->requireBrokerOrAdmin();
        $this->rateLimit('vol_wellbeing_alert_update', 30, 60);

        $status = (string) $this->input('status', '');
        $allowed = ['acknowledged', 'resolved', 'dismissed'];
        if (!in_array($status, $allowed, true)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.invalid_status_allowed', ['statuses' => implode(', ', $allowed)]),
                'status',
                422
            );
        }

        $note = $this->input('note');
        if ($note !== null) {
            $note = trim((string) $note);
            if ($note === '') {
                $note = null;
            }
        }

        // A manager from above acts here as its delegate, so the record names an
        // account of THIS community, never its home account (E-145 round 3).
        $authorId = IncidentAccess::actingStaffId($userId, TenantContext::getId());
        if ($authorId <= 0) {
            return $this->respondWithError('NOT_FOUND', __('api.alert_not_found'), null, 404);
        }
        $success = $this->volunteerWellbeingService->updateAlert((int) $id, $status, $note, $authorId);

        if (!$success) {
            $errors = $this->volunteerWellbeingService->getErrors();
            return $this->respondWithErrors($errors, $this->getErrorStatus($errors));
        }

        return $this->respondWithData(['id' => (int) $id, 'status' => $status]);
    }

    /**
     * GET /v2/admin/volunteering/wellbeing/alerts/{id}
     *
     * One alert: the shared check-ins (note included), who was told and
     * whether it worked, and the staff notes. Brokers and coordinators too.
     */
    public function adminWellbeingAlertDetail($id): JsonResponse
    {
        $this->ensureFeature();
        $this->requireBrokerOrAdmin();
        $this->rateLimit('vol_wellbeing_alert_detail', 60, 60);

        $detail = $this->volunteerWellbeingService->getAlertDetail((int) $id);
        if ($detail === null) {
            return $this->respondWithError('NOT_FOUND', __('api.alert_not_found'), null, 404);
        }

        return $this->respondWithData($detail);
    }

    /**
     * POST /v2/admin/volunteering/wellbeing/alerts/{id}/notes {body}
     *
     * Appends a permanent staff note (the table refuses UPDATE and DELETE).
     */
    public function addWellbeingAlertNote($id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->requireBrokerOrAdmin();
        $this->rateLimit('vol_wellbeing_alert_note', 30, 60);

        $body = $this->input('body');
        $body = is_string($body) ? trim($body) : '';
        if ($body === '' || mb_strlen($body) > 5000) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.vol_wellbeing_note_required'), 'body', 422);
        }

        // A manager from above acts here as its delegate, so the record names an
        // account of THIS community, never its home account (E-145 round 3).
        $authorId = IncidentAccess::actingStaffId($userId, TenantContext::getId());
        if ($authorId <= 0) {
            return $this->respondWithError('NOT_FOUND', __('api.alert_not_found'), null, 404);
        }
        $note = $this->volunteerWellbeingService->addAlertNote((int) $id, $authorId, $body);
        if ($note === null) {
            return $this->respondWithError('NOT_FOUND', __('api.alert_not_found'), null, 404);
        }

        return $this->respondWithData(['note' => $note], null, 201);
    }

    /**
     * GET /v2/admin/volunteering/wellbeing/settings — community administrators only.
     */
    public function wellbeingSettings(): JsonResponse
    {
        $this->ensureFeature();
        $this->requireAdmin();
        $this->rateLimit('vol_wellbeing_settings_read', 60, 60);

        return $this->respondWithData($this->wellbeingSettings->get(TenantContext::getId()));
    }

    /**
     * PUT /v2/admin/volunteering/wellbeing/settings
     * {contact_user_ids?, contact_email?, support_text?, support_links?}
     */
    public function updateWellbeingSettings(): JsonResponse
    {
        $this->ensureFeature();
        $this->requireAdmin();
        $this->rateLimit('vol_wellbeing_settings_write', 20, 60);

        $tenantId = TenantContext::getId();
        $refusal = $this->wellbeingSettings->save($tenantId, $this->getAllInput());
        if ($refusal !== null) {
            $message = match ($refusal['field'] . ':' . $refusal['reason']) {
                'contact_user_ids:too_many' => __('api.vol_wellbeing_too_many_contacts', ['max' => WellbeingSettingsService::MAX_CONTACTS]),
                'contact_user_ids:not_in_community', 'contact_user_ids:invalid' => __('api.vol_wellbeing_contact_not_in_community'),
                'contact_email:invalid' => __('api.vol_wellbeing_email_invalid'),
                'support_text:too_long' => __('api.vol_wellbeing_support_text_too_long', ['max' => WellbeingSettingsService::MAX_SUPPORT_TEXT]),
                'support_links:too_many' => __('api.vol_wellbeing_too_many_links', ['max' => WellbeingSettingsService::MAX_LINKS]),
                default => __('api.vol_wellbeing_link_invalid'),
            };

            return $this->respondWithError('VALIDATION_ERROR', $message, $refusal['field'], 422);
        }

        return $this->respondWithData($this->wellbeingSettings->get($tenantId));
    }

    /**
     * GET /v2/volunteering/organisations/{orgId}/wellbeing
     *
     * The organisation's own view: which of its volunteers said they are Low or
     * Struggling and asked for someone to get in touch, and when the organisation
     * was told. Owner, admin members and safeguarding leads only; never the note.
     */
    public function organisationWellbeing($orgId): JsonResponse
    {
        $this->ensureWellbeing();
        $userId = $this->getUserId();
        $this->rateLimit('vol_org_wellbeing', 60, 60);
        $tenantId = TenantContext::getId();
        $orgId = (int) $orgId;

        $org = DB::table('vol_organizations')->where('tenant_id', $tenantId)->where('id', $orgId)->first(['id', 'name']);
        if (!$org) {
            return $this->respondWithError('NOT_FOUND', __('api.vol_dlp_organization_not_found'), null, 404);
        }
        if (\App\Services\Volunteering\IncidentAccess::organisationRelation($tenantId, $userId, $orgId) === \App\Services\Volunteering\IncidentAccess::NONE) {
            return $this->respondWithError('NOT_ORGANISATION_CONTACT', __('api.vol_incident_not_org_contact'), null, 403);
        }

        return $this->respondWithData([
            'organisation' => ['id' => (int) $org->id, 'name' => (string) $org->name],
            'items' => $this->volunteerWellbeingService->getOrganisationWellbeing($tenantId, $orgId),
        ]);
    }

    // ========================================
    // EMERGENCY ALERTS
    // ========================================

    public function myEmergencyAlerts(): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('volunteering_emergency_list', 60, 60);

        // getUserAlerts returns a {items, cursor, has_more} envelope — the
        // frontend expects data.alerts to be the plain array, not the envelope.
        $result = $this->volunteerEmergencyAlertService->getUserAlerts($userId);
        return $this->respondWithData([
            'alerts'   => $result['items'],
            'cursor'   => $result['cursor'],
            'has_more' => $result['has_more'],
        ]);
    }

    public function createEmergencyAlert(): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('volunteering_emergency_create', 5, 60);

        $data = [
            'shift_id' => $this->inputInt('shift_id'),
            'message' => trim($this->input('message', '')),
            'priority' => $this->input('priority', 'urgent'),
            'required_skills' => $this->input('required_skills'),
            'expires_hours' => $this->inputInt('expires_hours') ?: 24,
        ];

        try {
            $alertId = $this->volunteerEmergencyAlertService->createAlert($userId, $data);
        } catch (SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        }

        if ($alertId === null) {
            $errors = $this->volunteerEmergencyAlertService->getErrors();
            return $this->respondWithErrors($errors, $this->getErrorStatus($errors));
        }

        // How many volunteers were asked, so the organiser knows whether anyone was reached.
        $notified = (int) \App\Models\VolEmergencyAlertRecipient::query()
            ->where('tenant_id', TenantContext::getId())
            ->where('alert_id', $alertId)
            ->count();

        return $this->respondWithData([
            'id' => $alertId,
            'notified' => $notified,
            'message' => __('api_controllers_2.volunteer_wellbeing.emergency_alert_sent'),
        ], null, 201);
    }

    /**
     * GET /v2/volunteering/opportunities/{id}/emergency-alerts - the urgent
     * requests for this opportunity's shifts, for the people who may manage it.
     */
    public function opportunityEmergencyAlerts($id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('volunteering_emergency_opportunity_list', 60, 60);

        $opportunityId = (int) $id;
        $exists = \Illuminate\Support\Facades\DB::table('vol_opportunities')
            ->where('id', $opportunityId)
            ->where('tenant_id', TenantContext::getId())
            ->exists();
        if (!$exists) {
            return $this->respondWithError('NOT_FOUND', __('api.opportunity_not_found'), null, 404);
        }
        if (!\App\Services\VolunteerService::userCanManageOpportunityById($opportunityId, $userId)) {
            return $this->respondWithError('FORBIDDEN', __('api.forbidden'), null, 403);
        }

        return $this->respondWithData([
            'alerts' => $this->volunteerEmergencyAlertService->getOpportunityAlerts($opportunityId),
        ]);
    }

    public function respondToEmergencyAlert($id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('volunteering_emergency_respond', 10, 60);

        $response = $this->input('response');
        if (!$response || !in_array($response, ['accepted', 'declined'])) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.vol_response_accept_decline'), 'response', 400);
        }

        try {
            $success = $this->volunteerEmergencyAlertService->respond((int) $id, $userId, $response);
        } catch (SafeguardingPolicyException $e) {
            return $this->safeguardingPolicyError($e);
        }

        if (!$success) {
            $errors = $this->volunteerEmergencyAlertService->getErrors();
            return $this->respondWithErrors($errors, $this->getErrorStatus($errors));
        }

        return $this->respondWithData(['id' => (int) $id, 'response' => $response]);
    }

    public function cancelEmergencyAlert($id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('volunteering_emergency_cancel', 10, 60);

        $tenantId = TenantContext::getId();
        $success = $this->volunteerEmergencyAlertService->cancelAlert((int) $id, $userId, $tenantId);

        if (!$success) {
            $errors = $this->volunteerEmergencyAlertService->getCancelErrors();
            return $this->respondWithErrors($errors, $this->getErrorStatus($errors));
        }

        return $this->noContent();
    }

    // ========================================
    // INCIDENTS
    // ========================================

    public function reportIncident(ReportIncidentRequest $request): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('vol_incident_report', 5, 60);

        $data = $this->getAllInput();

        try {
            $tenantId = TenantContext::getId();
            $result = $this->safeguardingService->reportIncident($userId, $data, $tenantId);
            if ($result === false) {
                return $this->respondWithError('VALIDATION_ERROR', __('api.validation_failed'), null, 422);
            }

            return $this->respondWithData($result, null, 201);
        } catch (\InvalidArgumentException $e) {
            return $this->respondWithError('VALIDATION_ERROR', $e->getMessage(), null, 422);
        }
    }

    /**
     * What a member may tie an incident report to: this community's active
     * organisations and their opportunities. Names only — the form needs
     * nothing else. With `?person=`, the members of that name it may be about
     * instead: {@see UserService::findForSafetyRecord()}.
     */
    public function incidentReportOptions(): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();

        $person = $this->query('person');
        if (is_string($person)) {
            // Asked for as somebody types, like member search.
            $this->rateLimit('vol_incident_report_people', 60, 60);

            return $this->respondWithData([
                'people' => UserService::findForSafetyRecord($userId, $person),
            ]);
        }

        $this->rateLimit('vol_incident_report_options', 30, 60);

        return $this->respondWithData(
            $this->safeguardingService->getIncidentReportOptions(TenantContext::getId())
        );
    }

    /**
     * GET /v2/volunteering/incidents — the reports the caller made. Staff see
     * every incident through the admin list; here everyone sees only their own.
     */
    public function getIncidents(): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('vol_incidents_list', 30, 60);

        return $this->respondWithData(
            $this->safeguardingService->getIncidentsByReporter($userId, TenantContext::getId())
        );
    }

    public function adminIncidents(): JsonResponse
    {
        $this->ensureFeature();
        // F-536: brokers and coordinators handle volunteering incidents too.
        $this->requireBrokerOrAdmin();

        $tenantId = TenantContext::getId();
        $status = $this->query('status');
        // An unknown status would silently match nothing, which reads as "no
        // incidents". Ignore it instead, so the full list shows.
        if (!in_array($status, ['open', 'investigating', 'resolved', 'escalated', 'closed'], true)) {
            $status = null;
        }
        $page = $this->queryInt('page', 1, 1, 1000);
        $perPage = $this->queryInt('per_page', 20, 1, 50);
        $search = $this->query('search');
        $search = is_string($search) ? mb_substr(trim($search), 0, 100) : null;
        $unassignedOnly = $this->query('handler') === 'none';

        // F-507: an administrator never sees an incident about themselves.
        $result = $this->safeguardingService->getIncidents($tenantId, $status, $page, $perPage, $this->getUserId(), $search, $unassignedOnly);
        $incidents = $result['items'] ?? [];

        return $this->respondWithData([
            'incidents' => $incidents,
            'items' => $incidents,
            'stats' => $this->safeguardingService->getIncidentStats($tenantId, $this->getUserId()),
            'dlp_assignments' => $this->safeguardingService->getDlpAssignments($tenantId),
            'handlers' => $this->safeguardingService->getIncidentHandlers($tenantId),
            'total' => $result['total'] ?? 0,
            'page' => $result['page'] ?? $page,
            'per_page' => $result['per_page'] ?? $perPage,
        ]);
    }

    public function updateIncident($id): JsonResponse
    {
        $this->ensureFeature();
        // F-536: brokers and coordinators handle volunteering incidents too.
        // F-507 (no one handles an incident about themselves) is enforced in
        // SafeguardingService::updateIncident for every caller.
        $userId = $this->requireBrokerOrAdmin();

        $data = $this->getAllInput();
        $tenantId = TenantContext::getId();
        // E-145 r2-safeguarding-02: a manager from above acts here as its
        // delegate, so the change is recorded against (and the timeline names)
        // an account of THIS community, never its home account.
        $adminId = IncidentAccess::actingStaffId($userId, $tenantId);
        if ($adminId <= 0) {
            return $this->respondWithError('NOT_FOUND', __('api.vol_incident_not_found'), null, 404);
        }
        $result = $this->safeguardingService->updateIncident((int) $id, $data, $adminId, $tenantId);

        if ($result->notFound) {
            return $this->respondWithError('NOT_FOUND', __('api.vol_incident_not_found'), null, 404);
        }
        if (!$result->ok) {
            // Say which field was refused, so the screen can show it beside that field.
            $message = $result->errorField === 'reason'
                ? __('api.vol_incident_reason_required')
                : __('api.vol_incident_invalid_field');
            return $this->respondWithError('VALIDATION_ERROR', $message, $result->errorField, 422);
        }
        return $this->respondWithData(['success' => true]);
    }

    /**
     * PUT /v2/admin/volunteering/organizations/{id}/dlp {dlp_user_id?, deputy_dlp_user_id?}
     * Sets the organisation's safeguarding lead and/or deputy. A key that is absent
     * is left alone; 0 or null clears that role. At least one key is required.
     */
    public function assignDlp($id): JsonResponse
    {
        $this->ensureFeature();
        $adminId = $this->requireAdmin();

        $data = $this->getAllInput();
        $leads = [];
        foreach (['dlp_user_id', 'deputy_dlp_user_id'] as $field) {
            if (array_key_exists($field, $data)) {
                $leads[$field] = $data[$field] === null ? 0 : (int) $data[$field];
            }
        }
        if ($leads === []) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.vol_dlp_user_required'), 'dlp_user_id', 422);
        }

        $tenantId = TenantContext::getId();
        $refusal = $this->safeguardingService->tryAssignOrganizationLeads((int) $id, $leads, $adminId, $tenantId);

        if ($refusal !== null && $refusal['reason'] === 'organization_not_found') {
            return $this->respondWithError('NOT_FOUND', __('api.vol_dlp_organization_not_found'), null, 404);
        }

        if ($refusal !== null) {
            // Say which rule the chosen person broke, so the admin knows what to
            // fix rather than just "failed". Any active member may be the
            // organisation's lead or deputy; no staff role is required.
            $message = match ($refusal['reason']) {
                'user_not_found' => __('api.vol_dlp_user_not_found'),
                'user_inactive' => __('api.vol_dlp_user_inactive'),
                'same_person' => __('api.vol_incident_invalid_field'),
                default => __('api.vol_dlp_assign_failed'),
            };

            return $this->respondWithError('VALIDATION_ERROR', $message, $refusal['field'], 422);
        }
        return $this->respondWithData(['success' => true]);
    }

    // ========================================
    // TRAINING
    // ========================================

    public function myTraining(): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('vol_training_list', 30, 60);

        $tenantId = TenantContext::getId();
        $training = $this->safeguardingService->getTrainingForUser($userId, $tenantId);
        return $this->respondWithData($training);
    }

    public function recordTraining(): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->getUserId();
        $this->rateLimit('vol_training_record', 10, 60);

        $data = $this->getAllInput();

        try {
            $tenantId = TenantContext::getId();
            $result = $this->safeguardingService->recordTraining($userId, $data, $tenantId);
            return $this->respondWithData($result, null, 201);
        } catch (\InvalidArgumentException $e) {
            return $this->respondWithError('VALIDATION_ERROR', $e->getMessage(), null, 422);
        }
    }

    public function adminTraining(): JsonResponse
    {
        $this->ensureFeature();
        $this->requireAdmin();

        $tenantId = TenantContext::getId();
        $page = $this->queryInt('page', 1, 1, 1000);
        $perPage = $this->queryInt('per_page', 20, 1, 50);

        $result = $this->safeguardingService->getTrainingForAdmin($tenantId, $page, $perPage);
        return $this->respondWithData($result);
    }

    public function verifyTraining($id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->requireAdmin();
        // A manager from above acts here as its delegate, so the record names an
        // account of THIS community, never its home account (E-145 round 3).
        $adminId = IncidentAccess::actingStaffId($userId, TenantContext::getId());
        if ($adminId <= 0) {
            return $this->respondWithError('NOT_FOUND', __('api.vol_training_not_found'), null, 404);
        }

        $tenantId = TenantContext::getId();
        $result = $this->safeguardingService->verifyTraining((int) $id, $adminId, $tenantId);
        if (!$result) {
            return $this->respondWithError('NOT_FOUND', __('api.vol_training_not_found'), null, 404);
        }
        return $this->respondWithData(['success' => true]);
    }

    public function rejectTraining($id): JsonResponse
    {
        $this->ensureFeature();
        $userId = $this->requireAdmin();
        // A manager from above acts here as its delegate, so the record names an
        // account of THIS community, never its home account (E-145 round 3).
        $adminId = IncidentAccess::actingStaffId($userId, TenantContext::getId());
        if ($adminId <= 0) {
            return $this->respondWithError('NOT_FOUND', __('api.vol_training_not_found'), null, 404);
        }

        $reason = trim($this->input('reason', ''));
        if (empty($reason)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.vol_training_reject_reason'), 'reason', 422);
        }

        $tenantId = TenantContext::getId();
        $result = $this->safeguardingService->rejectTraining((int) $id, $adminId, $reason, $tenantId);
        if (!$result) {
            return $this->respondWithError('NOT_FOUND', __('api.vol_training_not_found'), null, 404);
        }
        return $this->respondWithData(['success' => true]);
    }
}
