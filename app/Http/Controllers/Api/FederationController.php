<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Services\FederationActivityService;
use App\Services\FederationEmailService;
use App\Services\FederationJwtService;
use App\Services\FederationRealtimeService;
use App\Services\FederationUserService;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use App\Core\CorsHelper;
use App\Core\FederationApiMiddleware;
use App\I18n\LocaleContext;
use App\Models\Notification;
use App\Services\BrokerMessageVisibilityService;
use App\Services\FederationAuditService;
use App\Services\FederationFeatureService;
use App\Services\MessageService;
use App\Services\SafeguardingInteractionPolicy;
use App\Support\UserDisplayName;

/**
 * FederationController -- Federation cross-tenant features.
 *
 * V2 endpoints (status, opt-in/out, partners, activity) use user JWT auth.
 * V1 federation API endpoints use FederationApiMiddleware (API key auth).
 * All methods converted from delegation to direct service/DB calls.
 */
class FederationController extends BaseApiController
{
    protected bool $isV2Api = true;

    public function __construct(
        private readonly FederationActivityService $federationActivityService,
        private readonly FederationAuditService $federationAuditService,
        private readonly FederationEmailService $federationEmailService,
        private readonly FederationFeatureService $federationFeatureService,
        private readonly FederationJwtService $federationJwtService,
        private readonly FederationRealtimeService $federationRealtimeService,
        private readonly FederationUserService $federationUserService,
        private readonly BrokerMessageVisibilityService $brokerMessageVisibilityService,
    ) {}

    private const LEVEL_NAMES = [
        1 => 'Discovery',
        2 => 'Social',
        3 => 'Economic',
        4 => 'Integrated',
    ];

    // =====================================================================
    // V2 STATUS & OPT-IN/OUT (migrated)
    // =====================================================================

    /** GET federation/status */
    public function status(): JsonResponse
    {
        $userId = $this->requireAuth();
        $tenantId = $this->getTenantId();

        $tenantFederationEnabled = $this->federationFeatureService->isGloballyEnabled()
            && $this->federationFeatureService->isTenantFederationEnabled($tenantId);

        $userSettings = $this->federationUserService->getUserSettings($userId);
        $userOptedIn = (bool) ($userSettings['federation_optin'] ?? false);

        $partnershipsCount = 0;
        try {
            $result = DB::selectOne(
                "SELECT COUNT(*) as cnt FROM federation_partnerships
                 WHERE (tenant_id = ? OR partner_tenant_id = ?) AND status = 'active'",
                [$tenantId, $tenantId]
            );
            $partnershipsCount = (int) ($result->cnt ?? 0);
        } catch (\Exception $e) {
            \Illuminate\Support\Facades\Log::warning("FederationV2Api::status partnerships count error: " . $e->getMessage());
        }

        return $this->respondWithData([
            'enabled' => $tenantFederationEnabled && $userOptedIn,
            'tenant_federation_enabled' => $tenantFederationEnabled,
            'partnerships_count' => $partnershipsCount,
            'federation_optin' => $userOptedIn,
        ]);
    }

    /** POST federation/opt-in */
    public function optIn(): JsonResponse
    {
        $userId = $this->requireAuth();
        $tenantId = $this->getTenantId();

        $tenantEnabled = $this->federationFeatureService->isGloballyEnabled()
            && $this->federationFeatureService->isTenantFederationEnabled($tenantId);

        if (!$tenantEnabled) {
            return $this->respondWithError('FEDERATION_NOT_AVAILABLE', __('api.federation_not_available'), null, 403);
        }

        $current = $this->federationUserService->getUserSettings($userId);

        if ($current['federation_optin']) {
            return $this->respondWithData(['success' => true, 'message' => __('api_controllers_1.federation.already_opted_in')]);
        }

        $settings = array_merge($current, [
            'federation_optin' => true,
            'profile_visible_federated' => true,
            'appear_in_federated_search' => true,
            'show_skills_federated' => true,
            'messaging_enabled_federated' => true,
            'transactions_enabled_federated' => true,
        ]);

        $success = $this->federationUserService->updateSettings($userId, $settings);

        if ($success) {
            $this->federationAuditService->log('user_federation_optin', $tenantId, null, $userId, [], FederationAuditService::LEVEL_INFO);
            return $this->respondWithData(['success' => true, 'message' => __('api_controllers_1.federation.enabled_successfully')]);
        } else {
            return $this->respondWithError('OPT_IN_FAILED', __('api.federation_opt_in_failed'), null, 500);
        }
    }

    /** POST federation/setup */
    public function setup(): JsonResponse
    {
        $userId = $this->requireAuth();
        $tenantId = $this->getTenantId();

        $tenantEnabled = $this->federationFeatureService->isGloballyEnabled()
            && $this->federationFeatureService->isTenantFederationEnabled($tenantId);

        if (!$tenantEnabled) {
            return $this->respondWithError('FEDERATION_NOT_AVAILABLE', __('api.federation_not_available'), null, 403);
        }

        $data = $this->getAllInput();

        $settings = [
            'federation_optin' => true,
            'profile_visible_federated' => $data['profile_visible_federated'] ?? true,
            'appear_in_federated_search' => $data['appear_in_federated_search'] ?? true,
            'show_skills_federated' => $data['show_skills_federated'] ?? true,
            'show_location_federated' => $data['show_location_federated'] ?? false,
            'show_reviews_federated' => $data['show_reviews_federated'] ?? true,
            'messaging_enabled_federated' => $data['messaging_enabled_federated'] ?? true,
            'transactions_enabled_federated' => $data['transactions_enabled_federated'] ?? true,
            'email_notifications' => $data['email_notifications'] ?? true,
            'service_reach' => $data['service_reach'] ?? 'local_only',
            'travel_radius_km' => array_key_exists('travel_radius_km', $data) ? (int) $data['travel_radius_km'] : 25,
        ];

        $success = $this->federationUserService->updateSettings($userId, $settings);

        if ($success) {
            $this->federationAuditService->log('user_federation_optin', $tenantId, null, $userId, [], FederationAuditService::LEVEL_INFO);
            return $this->respondWithData(['success' => true, 'message' => __('api_controllers_1.federation.enabled_successfully')]);
        } else {
            return $this->respondWithError('SETUP_FAILED', __('api.federation_opt_in_failed'), null, 500);
        }
    }

    /** POST federation/opt-out */
    public function optOut(): JsonResponse
    {
        $userId = $this->requireAuth();
        $tenantId = $this->getTenantId();

        $success = $this->federationUserService->optOut($userId);

        if ($success) {
            $this->federationAuditService->log('user_federation_optout', $tenantId, null, $userId, [], FederationAuditService::LEVEL_INFO);
            return $this->respondWithData(['success' => true, 'message' => __('api_controllers_1.federation.disabled_successfully')]);
        } else {
            return $this->respondWithError('OPT_OUT_FAILED', __('api.federation_opt_out_failed'), null, 500);
        }
    }

    /** GET federation/partners */
    public function partners(): JsonResponse
    {
        $this->requireAuth();
        $tenantId = $this->getTenantId();

        try {
            $partnershipResults = DB::select("
                SELECT
                    fp.id as partnership_id,
                    fp.federation_level,
                    fp.created_at as partnership_since,
                    fp.profiles_enabled, fp.messaging_enabled, fp.transactions_enabled,
                    fp.listings_enabled, fp.events_enabled, fp.groups_enabled,
                    CASE WHEN fp.tenant_id = ? THEN fp.partner_tenant_id ELSE fp.tenant_id END as partner_tenant_id,
                    CASE WHEN fp.tenant_id = ? THEN t2.name ELSE t1.name END as partner_name,
                    CASE WHEN fp.tenant_id = ? THEN t2.tagline ELSE t1.tagline END as partner_tagline,
                    CASE WHEN fp.tenant_id = ? THEN t2.location_name ELSE t1.location_name END as partner_location,
                    CASE WHEN fp.tenant_id = ? THEN t2.country_code ELSE t1.country_code END as partner_country,
                    CASE WHEN fp.tenant_id = ? THEN dp2.logo_url ELSE dp1.logo_url END as partner_logo,
                    CASE WHEN fp.tenant_id = ? THEN dp2.member_count ELSE dp1.member_count END as partner_member_count
                FROM federation_partnerships fp
                LEFT JOIN tenants t1 ON fp.tenant_id = t1.id
                LEFT JOIN tenants t2 ON fp.partner_tenant_id = t2.id
                LEFT JOIN federation_directory_profiles dp1 ON dp1.tenant_id = fp.tenant_id
                LEFT JOIN federation_directory_profiles dp2 ON dp2.tenant_id = fp.partner_tenant_id
                WHERE (fp.tenant_id = ? OR fp.partner_tenant_id = ?)
                AND fp.status = 'active'
                ORDER BY partner_name ASC
            ", [
                $tenantId, $tenantId, $tenantId, $tenantId,
                $tenantId, $tenantId, $tenantId,
                $tenantId, $tenantId,
            ]);
            $partnerships = array_map(fn($r) => (array)$r, $partnershipResults);

            $formatted = array_map(function ($p) {
                $level = (int) ($p['federation_level'] ?? 1);
                $permissions = [];
                if ($p['profiles_enabled']) $permissions[] = 'profiles';
                if ($p['messaging_enabled']) $permissions[] = 'messaging';
                if ($p['transactions_enabled']) $permissions[] = 'transactions';
                if ($p['listings_enabled']) $permissions[] = 'listings';
                if ($p['events_enabled']) $permissions[] = 'events';
                if ($p['groups_enabled']) $permissions[] = 'groups';

                return [
                    'id' => (int) $p['partner_tenant_id'],
                    'name' => $p['partner_name'] ?? 'Unknown',
                    'logo' => $p['partner_logo'] ?: null,
                    'tagline' => $p['partner_tagline'] ?? '',
                    'location' => $p['partner_location'] ?? '',
                    'country' => $p['partner_country'] ?? '',
                    'member_count' => (int) ($p['partner_member_count'] ?? 0),
                    'federation_level' => $level,
                    'federation_level_name' => self::LEVEL_NAMES[$level] ?? 'Discovery',
                    'permissions' => $permissions,
                    'partnership_since' => $p['partnership_since'] ?? null,
                ];
            }, $partnerships);

            return $this->respondWithData($formatted);
        } catch (\Exception $e) {
            \Illuminate\Support\Facades\Log::warning("FederationV2Api::partners error: " . $e->getMessage());
            return $this->respondWithData([]);
        }
    }

    /** GET federation/activity */
    public function activity(): JsonResponse
    {
        $userId = $this->requireAuth();

        try {
            $rawActivity = $this->federationActivityService->getActivityFeed($userId, 20);

            $formatted = [];
            $id = 1;
            foreach ($rawActivity as $item) {
                $type = $this->mapActivityType($item['type'] ?? 'message');
                $formatted[] = [
                    'id' => $id++,
                    'type' => $type,
                    'title' => $item['title'] ?? '',
                    'description' => $item['description'] ?? ($item['preview'] ?? ''),
                    'created_at' => $item['timestamp'] ?? date('Y-m-d H:i:s'),
                    'actor' => [
                        'name' => $item['subtitle'] ?? __('api.federation_network_name'),
                        'avatar' => null,
                        'tenant_name' => $item['subtitle'] ?? null,
                    ],
                ];
            }

            return $this->respondWithData($formatted);
        } catch (\Exception $e) {
            \Illuminate\Support\Facades\Log::warning("FederationV2Api::activity error: " . $e->getMessage());
            return $this->respondWithData([]);
        }
    }

    // =====================================================================
    // V1 FEDERATION API — Direct implementation (API key auth)
    // =====================================================================

    /** GET /api/v1/federation — API info */
    public function index(): JsonResponse
    {
        return $this->fedSuccess([
            'api' => 'Federation API',
            'version' => '1.0',
            'documentation' => '/docs/api/federation',
            'endpoints' => [
                'GET /api/v1/federation/health' => 'Health check',
                'GET /api/v1/federation/timebanks' => 'List partner timebanks',
                'GET /api/v1/federation/members' => 'Search federated members',
                'GET /api/v1/federation/members/{id}' => 'Get member profile',
                'GET /api/v1/federation/listings' => 'Search federated listings',
                'GET /api/v1/federation/listings/{id}' => 'Get listing details',
                'GET /api/v1/federation/messages' => 'Retrieve federated messages',
                'POST /api/v1/federation/messages' => 'Send federated message',
                'GET /api/v1/federation/reviews' => 'Get federated reviews for a user',
                'POST /api/v1/federation/reviews' => 'Create federated review',
                'GET /api/v1/federation/transactions/{id}' => 'Get transaction status',
                'POST /api/v1/federation/transactions' => 'Initiate time credit transfer',
            ],
        ]);
    }

    /** GET /api/v1/federation/health — Health check for partner connectivity */
    public function health(): JsonResponse
    {
        return $this->fedSuccess([
            'status' => 'ok',
            'timestamp' => now()->toIso8601String(),
            'version' => '1.0',
        ]);
    }

    /** GET /api/v1/federation/timebanks */
    public function timebanks(): JsonResponse
    {
        $auth = $this->fedAuth('timebanks:read');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $db = DB::getPdo();

        if ($isExternal) {
            $stmt = $db->prepare("
                SELECT t.id, t.name, t.tagline, t.location_name, t.country_code, t.created_at as partnership_since,
                    (SELECT COUNT(*) FROM federation_user_settings fus JOIN users u ON u.id = fus.user_id
                     WHERE u.tenant_id = t.id AND fus.federation_optin = 1 AND u.status = 'active' AND u.onboarding_completed = 1) as member_count
                FROM tenants t WHERE t.id = ?
            ");
            $stmt->execute([$partnerTenantId]);
        } else {
            $stmt = $db->prepare("
                SELECT t.id, t.name, t.tagline, t.location_name, t.country_code, fp.status as partnership_status, fp.created_at as partnership_since,
                    (SELECT COUNT(*) FROM federation_user_settings fus JOIN users u ON u.id = fus.user_id
                     WHERE u.tenant_id = t.id AND fus.federation_optin = 1 AND u.onboarding_completed = 1) as member_count
                FROM federation_partnerships fp
                JOIN tenants t ON ((fp.tenant_id = ? AND t.id = fp.partner_tenant_id) OR (fp.partner_tenant_id = ? AND t.id = fp.tenant_id))
                WHERE fp.status = 'active' ORDER BY t.name ASC
            ");
            $stmt->execute([$partnerTenantId, $partnerTenantId]);
        }

        $timebanks = $stmt->fetchAll(\PDO::FETCH_ASSOC);

        $formatted = array_map(fn($tb) => [
            'id' => (int) $tb['id'],
            'name' => $tb['name'],
            'tagline' => $tb['tagline'],
            'location' => ['city' => $tb['location_name'], 'country' => $tb['country_code']],
            'member_count' => (int) $tb['member_count'],
            'partnership_status' => $tb['partnership_status'] ?? 'active',
            'partnership_since' => $tb['partnership_since'],
        ], $timebanks);

        return $this->fedSuccess(['data' => $formatted, 'count' => count($formatted)]);
    }

    /** GET /api/v1/federation/members */
    public function members(): JsonResponse
    {
        $auth = $this->fedAuth('members:read');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $db = DB::getPdo();

        $query = request()->query('q', '');
        $timebankId = request()->query('timebank_id') !== null ? (int) request()->query('timebank_id') : null;
        $skills = !empty(request()->query('skills')) ? array_slice(explode(',', request()->query('skills')), 0, 10) : [];
        $location = request()->query('location', '');
        $page = max(1, (int) request()->query('page', 1));
        $perPage = min(100, max(1, (int) request()->query('per_page', 20)));

        if ($isExternal) {
            $baseCondition = "FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id JOIN tenants t ON t.id = u.tenant_id
                    WHERE u.tenant_id = ? AND fus.federation_optin = 1 AND fus.profile_visible_federated = 1 AND fus.appear_in_federated_search = 1 AND u.status = 'active' AND u.onboarding_completed = 1";
            $params = [$partnerTenantId];
        } else {
            // FED-005: Check profiles_enabled on partnership to enforce permission boundaries
            // F-483: `u.status = 'active'` was on the external arm only, so this arm
            // published accounts the community had banned, suspended, refused at
            // registration or never verified. Every other federated surface excludes
            // them on the same data.
            $baseCondition = "FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id JOIN tenants t ON t.id = u.tenant_id
                    JOIN federation_partnerships fp ON ((fp.tenant_id = ? AND fp.partner_tenant_id = u.tenant_id) OR (fp.partner_tenant_id = ? AND fp.tenant_id = u.tenant_id))
                    WHERE fus.federation_optin = 1 AND fus.profile_visible_federated = 1 AND fus.appear_in_federated_search = 1 AND u.status = 'active' AND u.onboarding_completed = 1 AND fp.status = 'active' AND fp.profiles_enabled = 1 AND u.tenant_id != ?";
            $params = [$partnerTenantId, $partnerTenantId, $partnerTenantId];
        }

        if (!empty($query)) {
            // F-465: the skills arm of the free-text term carried no visibility
            // condition, so `?q=<hidden value>` still selected the member and the
            // pagination total reported 1 — confirming a guessed skill without ever
            // returning the field. Same condition F-447 applied to the `?skills=`
            // filter below, and the same shape as
            // FederationSearchService::searchMembers() (:172-180).
            $baseCondition .= " AND (u.first_name LIKE ? OR u.last_name LIKE ? OR u.username LIKE ? OR (fus.show_skills_federated = 1 AND u.skills LIKE ?))";
            $term = "%{$query}%";
            array_push($params, $term, $term, $term, $term);
        }
        if ($timebankId) { $baseCondition .= " AND u.tenant_id = ?"; $params[] = $timebankId; }
        // F-447: a member who switched a field off must not be findable BY it
        // either — FederationSearchService gates the same two filters (:135-145).
        foreach ($skills as $skill) { $baseCondition .= " AND fus.show_skills_federated = 1 AND u.skills LIKE ?"; $params[] = "%{$skill}%"; }
        if (!empty($location)) { $baseCondition .= " AND fus.show_location_federated = 1 AND u.location LIKE ?"; $params[] = "%{$location}%"; }

        // COUNT query uses same WHERE conditions without LIMIT
        $countStmt = $db->prepare("SELECT COUNT(*) " . $baseCondition);
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        // F-447: `show_location_federated` and `show_skills_federated` both
        // default to OFF (FederationUserService::DEFAULT_SETTINGS) and every
        // other federated surface honours them. Same CASE WHEN shape as
        // FederationSearchService::searchMembers() (:84-87).
        $sql = "SELECT u.id, u.username, u.first_name, u.last_name, u.avatar_url as avatar,
                    CASE WHEN fus.show_location_federated = 1 THEN u.location ELSE NULL END as location,
                    u.bio,
                    CASE WHEN fus.show_skills_federated = 1 THEN u.skills ELSE NULL END as skills,
                    u.created_at, u.tenant_id, fus.service_reach, t.name as timebank_name " . $baseCondition;
        $sql .= " ORDER BY u.first_name ASC, u.last_name ASC LIMIT ?, ?";
        $paginatedParams = array_merge($params, [(int) (($page - 1) * $perPage), (int) $perPage]);

        $stmt = $db->prepare($sql);
        $stmt->execute($paginatedParams);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC);

        $formatted = array_map(fn($m) => [
            'id' => (int) $m['id'], 'username' => $m['username'],
            'name' => UserDisplayName::resolve($m),
            'avatar' => $m['avatar'] ?: null, 'bio' => $m['bio'],
            'skills' => $m['skills'] ? explode(',', $m['skills']) : [],
            'location' => $m['location'],
            'timebank' => ['id' => (int) $m['tenant_id'], 'name' => $m['timebank_name']],
            'service_reach' => $m['service_reach'], 'joined' => $m['created_at'],
        ], $rows);

        return $this->fedPaginated($formatted, $total, $page, $perPage);
    }

    /** GET /api/v1/federation/members/{id} */
    public function member($id): JsonResponse
    {
        $auth = $this->fedAuth('members:read');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $db = DB::getPdo();

        if ($isExternal) {
            $stmt = $db->prepare("
                SELECT u.id, u.username, u.first_name, u.last_name, u.avatar_url as avatar,
                       CASE WHEN fus.show_location_federated = 1 THEN u.location ELSE NULL END as location,
                       u.bio,
                       CASE WHEN fus.show_skills_federated = 1 THEN u.skills ELSE NULL END as skills,
                       u.created_at, u.tenant_id,
                       fus.service_reach, fus.messaging_enabled_federated, fus.transactions_enabled_federated, t.name as timebank_name
                FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id JOIN tenants t ON t.id = u.tenant_id
                WHERE u.id = ? AND u.tenant_id = ? AND fus.federation_optin = 1 AND fus.profile_visible_federated = 1 AND u.status = 'active' AND u.onboarding_completed = 1
            ");
            $stmt->execute([$id, $partnerTenantId]);
        } else {
            // FED-005: Also check profiles_enabled on partnership
            // F-483: and `u.status = 'active'`, which sat on the external arm only —
            // so this route returned a barred or refused account by id.
            $stmt = $db->prepare("
                SELECT u.id, u.username, u.first_name, u.last_name, u.avatar_url as avatar,
                       CASE WHEN fus.show_location_federated = 1 THEN u.location ELSE NULL END as location,
                       u.bio,
                       CASE WHEN fus.show_skills_federated = 1 THEN u.skills ELSE NULL END as skills,
                       u.created_at, u.tenant_id,
                       fus.service_reach, fus.messaging_enabled_federated, fus.transactions_enabled_federated, t.name as timebank_name
                FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id JOIN tenants t ON t.id = u.tenant_id
                JOIN federation_partnerships fp ON ((fp.tenant_id = ? AND fp.partner_tenant_id = u.tenant_id) OR (fp.partner_tenant_id = ? AND fp.tenant_id = u.tenant_id))
                WHERE u.id = ? AND u.status = 'active' AND u.onboarding_completed = 1 AND fus.federation_optin = 1 AND fus.profile_visible_federated = 1 AND fp.status = 'active' AND fp.profiles_enabled = 1
            ");
            $stmt->execute([$partnerTenantId, $partnerTenantId, $id]);
        }

        $member = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$member) {
            return $this->fedError(404, 'Member not found or not accessible', 'MEMBER_NOT_FOUND');
        }

        return $this->fedSuccess(['data' => [
            'id' => (int) $member['id'], 'username' => $member['username'],
            'name' => UserDisplayName::resolve($member),
            'avatar' => $member['avatar'] ?: null, 'bio' => $member['bio'],
            'skills' => $member['skills'] ? explode(',', $member['skills']) : [],
            'location' => $member['location'],
            'timebank' => ['id' => (int) $member['tenant_id'], 'name' => $member['timebank_name']],
            'service_reach' => $member['service_reach'],
            'accepts_messages' => (bool) $member['messaging_enabled_federated'],
            'accepts_transactions' => (bool) $member['transactions_enabled_federated'],
            'joined' => $member['created_at'],
        ]]);
    }

    /** GET /api/v1/federation/listings */
    public function listings(): JsonResponse
    {
        $auth = $this->fedAuth('listings:read');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $db = DB::getPdo();

        $query = request()->query('q', '');
        $type = request()->query('type', '');
        $timebankId = request()->query('timebank_id') !== null ? (int) request()->query('timebank_id') : null;
        $category = request()->query('category', '');
        $page = max(1, (int) request()->query('page', 1));
        $perPage = min(100, max(1, (int) request()->query('per_page', 20)));

        if ($isExternal) {
            $baseCondition = "FROM listings l JOIN users u ON u.id = l.user_id JOIN tenants t ON t.id = l.tenant_id JOIN federation_user_settings fus ON fus.user_id = l.user_id LEFT JOIN categories c ON c.id = l.category_id
                    WHERE l.status = 'active' AND l.federated_visibility IN ('listed', 'bookable') AND u.status = 'active' AND (l.moderation_status IS NULL OR l.moderation_status = 'approved') AND l.tenant_id = ? AND fus.federation_optin = 1 AND fus.profile_visible_federated = 1 AND fus.appear_in_federated_search = 1";
            $params = [$partnerTenantId];
        } else {
            // FED-006: Check listings_enabled on partnership to enforce permission boundaries
            $baseCondition = "FROM listings l JOIN users u ON u.id = l.user_id JOIN tenants t ON t.id = l.tenant_id JOIN federation_user_settings fus ON fus.user_id = l.user_id LEFT JOIN categories c ON c.id = l.category_id
                    JOIN federation_partnerships fp ON ((fp.tenant_id = ? AND fp.partner_tenant_id = l.tenant_id) OR (fp.partner_tenant_id = ? AND fp.tenant_id = l.tenant_id))
                    WHERE l.status = 'active' AND l.federated_visibility IN ('listed', 'bookable') AND u.status = 'active' AND (l.moderation_status IS NULL OR l.moderation_status = 'approved') AND fus.federation_optin = 1 AND fus.profile_visible_federated = 1 AND fus.appear_in_federated_search = 1 AND fp.status = 'active' AND fp.listings_enabled = 1 AND l.tenant_id != ?";
            $params = [$partnerTenantId, $partnerTenantId, $partnerTenantId];
        }

        if (!empty($query)) { $baseCondition .= " AND (l.title LIKE ? OR l.description LIKE ?)"; $term = "%{$query}%"; array_push($params, $term, $term); }
        if (!empty($type) && in_array($type, ['offer', 'request'])) { $baseCondition .= " AND l.type = ?"; $params[] = $type; }
        if ($timebankId) { $baseCondition .= " AND l.tenant_id = ?"; $params[] = $timebankId; }
        if (!empty($category)) { $baseCondition .= " AND l.category_id = ?"; $params[] = $category; }

        // COUNT query uses same WHERE conditions without LIMIT
        $countStmt = $db->prepare("SELECT COUNT(*) " . $baseCondition);
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        $sql = "SELECT l.id, l.title, l.description, l.type, l.category_id, c.name as category_name, l.price as rate, l.created_at, l.user_id, u.first_name, u.last_name, u.avatar_url as avatar, l.tenant_id, t.name as timebank_name " . $baseCondition;
        $sql .= " ORDER BY l.created_at DESC LIMIT ?, ?";
        $paginatedParams = array_merge($params, [(int) (($page - 1) * $perPage), (int) $perPage]);

        $stmt = $db->prepare($sql);
        $stmt->execute($paginatedParams);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC);

        $formatted = array_map(fn($l) => [
            'id' => (int) $l['id'], 'title' => $l['title'], 'description' => $l['description'],
            'type' => $l['type'], 'category' => $l['category_name'] ?? null, 'category_id' => $l['category_id'] ? (int) $l['category_id'] : null, 'rate' => $l['rate'],
            'owner' => ['id' => (int) $l['user_id'], 'name' => UserDisplayName::resolve($l), 'avatar' => $l['avatar'] ?: null],
            'timebank' => ['id' => (int) $l['tenant_id'], 'name' => $l['timebank_name']],
            'created_at' => $l['created_at'],
        ], $rows);

        return $this->fedPaginated($formatted, $total, $page, $perPage);
    }

    /** GET /api/v1/federation/listings/{id} */
    public function listing($id): JsonResponse
    {
        $auth = $this->fedAuth('listings:read');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $db = DB::getPdo();

        if ($isExternal) {
            $stmt = $db->prepare("
                SELECT l.id, l.title, l.description, l.type, l.status, l.category_id, c.name as category_name, l.price, l.user_id, l.tenant_id, l.created_at, l.updated_at, u.first_name, u.last_name, u.avatar_url as avatar, CASE WHEN fus.show_location_federated = 1 THEN u.location ELSE NULL END as location, t.name as timebank_name
                FROM listings l JOIN users u ON u.id = l.user_id JOIN tenants t ON t.id = l.tenant_id JOIN federation_user_settings fus ON fus.user_id = l.user_id LEFT JOIN categories c ON c.id = l.category_id
                WHERE l.id = ? AND l.tenant_id = ? AND l.status = 'active' AND l.federated_visibility IN ('listed', 'bookable') AND u.status = 'active' AND (l.moderation_status IS NULL OR l.moderation_status = 'approved') AND fus.federation_optin = 1 AND fus.profile_visible_federated = 1 AND fus.appear_in_federated_search = 1
            ");
            $stmt->execute([$id, $partnerTenantId]);
        } else {
            // FED-006: Also check listings_enabled on partnership
            $stmt = $db->prepare("
                SELECT l.id, l.title, l.description, l.type, l.status, l.category_id, c.name as category_name, l.price, l.user_id, l.tenant_id, l.created_at, l.updated_at, u.first_name, u.last_name, u.avatar_url as avatar, CASE WHEN fus.show_location_federated = 1 THEN u.location ELSE NULL END as location, t.name as timebank_name
                FROM listings l JOIN users u ON u.id = l.user_id JOIN tenants t ON t.id = l.tenant_id JOIN federation_user_settings fus ON fus.user_id = l.user_id LEFT JOIN categories c ON c.id = l.category_id
                JOIN federation_partnerships fp ON ((fp.tenant_id = ? AND fp.partner_tenant_id = l.tenant_id) OR (fp.partner_tenant_id = ? AND fp.tenant_id = l.tenant_id))
                WHERE l.id = ? AND l.status = 'active' AND l.federated_visibility IN ('listed', 'bookable') AND u.status = 'active' AND (l.moderation_status IS NULL OR l.moderation_status = 'approved') AND fus.federation_optin = 1 AND fus.profile_visible_federated = 1 AND fus.appear_in_federated_search = 1 AND fp.status = 'active' AND fp.listings_enabled = 1
            ");
            $stmt->execute([$partnerTenantId, $partnerTenantId, $id]);
        }

        $listing = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$listing) {
            return $this->fedError(404, 'Listing not found or not accessible', 'LISTING_NOT_FOUND');
        }

        return $this->fedSuccess(['data' => [
            'id' => (int) $listing['id'], 'title' => $listing['title'], 'description' => $listing['description'],
            'type' => $listing['type'], 'category' => $listing['category_name'] ?? null, 'category_id' => $listing['category_id'] ? (int) $listing['category_id'] : null, 'rate' => $listing['rate'] ?? $listing['price'] ?? null,
            'owner' => ['id' => (int) $listing['user_id'], 'name' => UserDisplayName::resolve($listing), 'avatar' => $listing['avatar'] ?: null, 'location' => $listing['location']],
            'timebank' => ['id' => (int) $listing['tenant_id'], 'name' => $listing['timebank_name']],
            'created_at' => $listing['created_at'], 'updated_at' => $listing['updated_at'] ?? null,
        ]]);
    }

    /** POST /api/v1/federation/messages */
    public function sendMessage(): JsonResponse
    {
        $auth = $this->fedAuth('messages:write');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $input = request()->json()->all();
        $db = DB::getPdo();

        foreach (['recipient_id', 'subject', 'body', 'sender_id'] as $field) {
            if (empty($input[$field])) {
                return $this->fedError(400, "Missing required field: {$field}", 'VALIDATION_ERROR');
            }
        }

        // Validate sender — for external partners, the sender is on the REMOTE server
        // and can't be validated locally. The API key authentication already proves legitimacy.
        if (!$isExternal) {
            $senderCheck = DB::selectOne(
                "SELECT u.id FROM users u
                 JOIN federation_user_settings fus ON fus.user_id = u.id
                 WHERE u.id = ? AND u.tenant_id = ? AND fus.federation_optin = 1 AND u.status = 'active'",
                [(int) $input['sender_id'], $partnerTenantId]
            );
            if (!$senderCheck) {
                return $this->fedError(403, 'Sender not found, not in your tenant, or has not opted into federation', 'SENDER_NOT_ELIGIBLE');
            }
        }

        if ($isExternal) {
            // For external partners, the recipient is a local user — use the current
            // tenant context rather than the partner's tenant_id from the API key,
            // which may differ from the recipient's actual tenant.
            $recipientTenantId = \App\Core\TenantContext::getId() ?? $partnerTenantId;
            $stmt = $db->prepare("SELECT u.id, u.first_name, u.tenant_id, fus.messaging_enabled_federated FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id WHERE u.id = ? AND u.tenant_id = ? AND fus.federation_optin = 1 AND u.status = 'active'");
            $stmt->execute([$input['recipient_id'], $recipientTenantId]);
        } else {
            // FED-004: Check messaging_enabled on partnership to prevent bypass
            // F-483: and `u.status = 'active'`, which sat on the external arm only —
            // so a barred, suspended or refused account could still be addressed.
            $stmt = $db->prepare("SELECT u.id, u.first_name, u.tenant_id, fus.messaging_enabled_federated FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id JOIN federation_partnerships fp ON ((fp.tenant_id = ? AND fp.partner_tenant_id = u.tenant_id) OR (fp.partner_tenant_id = ? AND fp.tenant_id = u.tenant_id)) WHERE u.id = ? AND u.status = 'active' AND fus.federation_optin = 1 AND fp.status = 'active' AND fp.messaging_enabled = 1");
            $stmt->execute([$partnerTenantId, $partnerTenantId, $input['recipient_id']]);
        }

        $recipient = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$recipient) return $this->fedError(404, 'Recipient not found or not accessible', 'RECIPIENT_NOT_FOUND');
        if (!$recipient['messaging_enabled_federated']) return $this->fedError(403, 'Recipient does not accept federated messages', 'MESSAGES_DISABLED');

        if ($this->brokerMessageVisibilityService->isMessagingDisabledForUser((int) $input['sender_id'])) {
            return $this->fedError(403, 'Sender messaging privileges have been restricted', 'SENDER_RESTRICTED');
        }
        if ($this->brokerMessageVisibilityService->isMessagingDisabledForUser((int) $input['recipient_id'])) {
            return $this->fedError(403, 'Recipient is not currently accepting messages', 'RECIPIENT_UNAVAILABLE');
        }

        $recipientTenantId = (int) $recipient['tenant_id'];
        $safeguardingDecision = $isExternal
            ? app(SafeguardingInteractionPolicy::class)->evaluateExternalContact(
                (int) $input['recipient_id'],
                $recipientTenantId,
                'federation-v1:' . (string) ($auth['platform_id'] ?? 'external'),
                'federated_message_v1',
            )
            : app(SafeguardingInteractionPolicy::class)->evaluateCrossTenantContact(
                (int) $input['sender_id'],
                (int) $partnerTenantId,
                (int) $input['recipient_id'],
                $recipientTenantId,
                'federated_message_v1',
            );

        if (! $safeguardingDecision->isAllowed()) {
            $error = MessageService::buildSafeguardingError([
                'code' => $safeguardingDecision->code,
                'required_vetting_types' => $safeguardingDecision->requiredAttestationCodes,
                'required_vetting_labels' => $safeguardingDecision->requiredAttestationLabels,
            ]);

            return $this->fedError(
                $safeguardingDecision->isUnavailable() ? 503 : 403,
                (string) $error['message'],
                $safeguardingDecision->code,
            );
        }

        // FED-007: Sanitize external input to prevent stored XSS
        $sanitizedSubject = htmlspecialchars(substr($input['subject'], 0, 500), ENT_QUOTES, 'UTF-8');
        $sanitizedBody = htmlspecialchars(substr($input['body'], 0, 10000), ENT_QUOTES, 'UTF-8');

        // F-448: the sender check above is deliberately skipped for an external
        // partner because the sender really is on the remote server — but the
        // partner-supplied `sender_id` was then written verbatim, so naming a
        // real local member attributed the partner's text to that member in the
        // stored row, in the federation inbox, on the read route and in the
        // notification email the platform sends. A remote sender has no local
        // row, so store none: `sender_name` (free text, sanitised below) is what
        // identifies them, which is what the bell and the federation inbox
        // already use. `messages.sender_id` is NOT NULL, so 0 is the sentinel —
        // the same one `federation_messages.sender_tenant_id` already uses for
        // an inbound external message.
        $storedMessageSenderId = $isExternal ? 0 : (int) $input['sender_id'];

        $stmt = $db->prepare("INSERT INTO messages (tenant_id, sender_id, receiver_id, subject, body, is_federated, created_at) VALUES (?, ?, ?, ?, ?, 1, NOW())");
        $stmt->execute([$recipient['tenant_id'], $storedMessageSenderId, $input['recipient_id'], $sanitizedSubject, $sanitizedBody]);
        $messageId = $db->lastInsertId();

        // For external inbound messages, also insert into federation_messages so
        // the V2 federation messages page can display them alongside outbound messages.
        $senderName = htmlspecialchars($input['sender_name'] ?? 'A federation member', ENT_QUOTES, 'UTF-8');
        if ($isExternal) {
            // Find the external partner record for this inbound request.
            // Prefer matching by the authenticated API key's platform_id against
            // the external partner's name (deterministic) rather than guessing
            // based on last_sync_at ordering, which breaks with multiple partners.
            $externalPartnerId = null;
            $platformId = $auth['platform_id'] ?? null;

            if ($platformId) {
                $epRow = DB::selectOne(
                    "SELECT id FROM federation_external_partners WHERE tenant_id = ? AND status = 'active' AND name = ? LIMIT 1",
                    [(int) $recipient['tenant_id'], $platformId]
                );
                if ($epRow) {
                    $externalPartnerId = (int) $epRow->id;
                }
            }

            // Fallback: match by most recently synced active partner for this tenant
            if (!$externalPartnerId) {
                $epRow = DB::selectOne(
                    "SELECT id FROM federation_external_partners WHERE tenant_id = ? AND status = 'active' ORDER BY last_sync_at DESC, id DESC LIMIT 1",
                    [(int) $recipient['tenant_id']]
                );
                if ($epRow) $externalPartnerId = (int) $epRow->id;
            }

            try {
                DB::insert("
                    INSERT INTO federation_messages
                    (sender_tenant_id, sender_user_id, receiver_tenant_id, receiver_user_id,
                     subject, body, direction, status,
                     external_partner_id, external_receiver_name, external_message_id, created_at)
                    VALUES (0, ?, ?, ?, ?, ?, 'inbound', 'unread', ?, ?, ?, NOW())
                ", [
                    $storedMessageSenderId,
                    (int) $recipient['tenant_id'], (int) $input['recipient_id'],
                    $sanitizedSubject, $sanitizedBody,
                    $externalPartnerId,
                    $senderName,
                    (int) $messageId,
                ]);
            } catch (\Throwable $e) {
                \Illuminate\Support\Facades\Log::warning("FederationV1: federation_messages insert failed: " . $e->getMessage());
            }
        }

        $this->federationAuditService->log('api_message_sent', $partnerTenantId, $recipient['tenant_id'], null, ['message_id' => $messageId, 'recipient_id' => $input['recipient_id'], 'external_partner' => $isExternal]);

        // Non-blocking notifications
        $senderTenantName = 'Partner Timebank';
        try {
            if (!$isExternal) {
                $sRow = $db->prepare("SELECT u.name, u.first_name, u.last_name, t.name as tenant_name FROM users u JOIN tenants t ON u.tenant_id = t.id WHERE u.id = ?");
                $sRow->execute([$input['sender_id']]);
                $sr = $sRow->fetch(\PDO::FETCH_ASSOC);
                if ($sr) { $senderName = $sr['name'] ?: UserDisplayName::resolve($sr); $senderTenantName = $sr['tenant_name'] ?: 'Partner Timebank'; }
            }
        } catch (\Exception $e) {
            \Log::warning('[Federation] sender name lookup failed', ['sender_id' => $input['sender_id'] ?? null, 'error' => $e->getMessage()]);
        }

        try {
            if (!$this->federationEmailService->sendNewMessageNotification((int) $input['recipient_id'], $storedMessageSenderId, (int) $partnerTenantId, substr($input['body'], 0, 200), (int) $recipient['tenant_id'])) {
                \Illuminate\Support\Facades\Log::warning('FederationV1: email service returned false', [
                    'recipient_id' => $input['recipient_id'] ?? null,
                    'sender_id' => $input['sender_id'] ?? null,
                    'sender_tenant_id' => $partnerTenantId,
                ]);
            }
        } catch (\Exception $e) { \Illuminate\Support\Facades\Log::warning("FederationV1: email failed: " . $e->getMessage()); }
        try { $this->federationRealtimeService->broadcastNewMessage($storedMessageSenderId, (int) $partnerTenantId, (int) $input['recipient_id'], (int) $recipient['tenant_id'], ['message_id' => (int) $messageId, 'sender_name' => $senderName, 'sender_tenant_name' => $senderTenantName, 'subject' => $sanitizedSubject, 'body' => $sanitizedBody]); } catch (\Exception $e) { \Log::warning('[Federation] broadcastNewMessage failed', ['error' => $e->getMessage()]); }
        try {
            // Render the federation-message bell under the recipient's
            // preferred_language — the federation API caller is an external
            // partner server and their locale carries no meaning here.
            $recipientUser = DB::table('users')
                ->where('id', (int) $input['recipient_id'])
                ->where('tenant_id', (int) $recipient['tenant_id'])
                ->select(['preferred_language'])
                ->first();

            LocaleContext::withLocale($recipientUser, function () use ($input, $senderName, $senderTenantName, $recipient) {
                $notifBody = __('notifications.federation.new_message', [
                    'sender' => $senderName,
                    'tenant' => $senderTenantName,
                    'subject' => substr($input['subject'], 0, 50),
                ]);
                Notification::createNotification((int) $input['recipient_id'], $notifBody, '/federation/messages', 'federation_message', true, (int) $recipient['tenant_id']);
                \App\Services\NotificationDispatcher::fanOutPush((int) ((int) $input['recipient_id']), 'federation_message', $notifBody, '/federation/messages');
            });
        } catch (\Exception $e) {
            \Log::warning('[Federation] createNotification failed', ['recipient' => $input['recipient_id'] ?? null, 'error' => $e->getMessage()]);
        }

        return $this->fedSuccess(['message_id' => (int) $messageId, 'status' => 'sent'], 201);
    }

    /** POST /api/v1/federation/transactions */
    public function createTransaction(): JsonResponse
    {
        $auth = $this->fedAuth('transactions:write');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $input = request()->json()->all();
        $db = DB::getPdo();

        foreach (['recipient_id', 'amount', 'description', 'sender_id'] as $field) {
            if (!isset($input[$field]) || $input[$field] === '') {
                return $this->fedError(400, "Missing required field: {$field}", 'VALIDATION_ERROR');
            }
        }

        // Prevent self-transactions
        if ((int) $input['sender_id'] === (int) $input['recipient_id']) {
            return $this->fedError(400, 'Cannot send a transaction to yourself', 'SELF_TRANSACTION');
        }

        $amount = (int) $input['amount'];
        if ($amount <= 0 || $amount > 100) {
            return $this->fedError(400, 'Amount must be between 1 and 100 whole hours', 'INVALID_AMOUNT');
        }
        if ((float) $input['amount'] != $amount) {
            return $this->fedError(400, 'Amount must be between 1 and 100 whole hours', 'INVALID_AMOUNT');
        }

        if ($isExternal) {
            $stmt = $db->prepare("SELECT u.id, u.first_name, u.tenant_id, fus.transactions_enabled_federated FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id WHERE u.id = ? AND u.tenant_id = ? AND fus.federation_optin = 1 AND u.status = 'active'");
            $stmt->execute([$input['recipient_id'], $partnerTenantId]);
        } else {
            // F-483: `u.status = 'active'` sat on the external arm only, so credits
            // could be moved into a banned, suspended or refused account.
            $stmt = $db->prepare("SELECT u.id, u.first_name, u.tenant_id, fus.transactions_enabled_federated FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id JOIN federation_partnerships fp ON ((fp.tenant_id = ? AND fp.partner_tenant_id = u.tenant_id) OR (fp.partner_tenant_id = ? AND fp.tenant_id = u.tenant_id)) WHERE u.id = ? AND u.status = 'active' AND fus.federation_optin = 1 AND fp.status = 'active'");
            $stmt->execute([$partnerTenantId, $partnerTenantId, $input['recipient_id']]);
        }

        $recipient = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$recipient) return $this->fedError(404, 'Recipient not found or not accessible', 'RECIPIENT_NOT_FOUND');
        if (!$recipient['transactions_enabled_federated']) return $this->fedError(403, 'Recipient does not accept federated transactions', 'TRANSACTIONS_DISABLED');

        // Validate sender — skip for external partners (sender is on remote server)
        $senderId = (int) $input['sender_id'];
        if (!$isExternal) {
            $senderCheck = DB::selectOne(
                "SELECT u.id FROM users u
                 JOIN federation_user_settings fus ON fus.user_id = u.id
                 WHERE u.id = ? AND u.tenant_id = ? AND fus.federation_optin = 1 AND fus.transactions_enabled_federated = 1 AND u.status = 'active'",
                [$senderId, $partnerTenantId]
            );
            if (!$senderCheck) {
                return $this->fedError(403, 'Sender not found, not in your tenant, or has not opted into federation', 'SENDER_NOT_ELIGIBLE');
            }
        }

        $safeguardingDecision = $isExternal
            ? app(SafeguardingInteractionPolicy::class)->evaluateExternalContact(
                (int) $recipient['id'],
                (int) $recipient['tenant_id'],
                'v1-partner:' . (string) ($auth['platform_id'] ?? 'unknown') . ':sender:' . $senderId,
                'v1_federated_transaction',
            )
            : app(SafeguardingInteractionPolicy::class)->evaluateCrossTenantContact(
                $senderId,
                (int) $partnerTenantId,
                (int) $recipient['id'],
                (int) $recipient['tenant_id'],
                'v1_federated_transaction',
            );
        if (! $safeguardingDecision->isAllowed()) {
            $error = MessageService::buildSafeguardingError([
                'status' => $safeguardingDecision->status,
                'code' => $safeguardingDecision->code,
                'required_vetting_types' => $safeguardingDecision->requiredAttestationCodes,
                'required_vetting_labels' => $safeguardingDecision->requiredAttestationLabels,
                'can_request_coordinator' => $safeguardingDecision->canRequestCoordinator,
            ]);

            return $this->fedError(
                $safeguardingDecision->isUnavailable() ? 503 : 403,
                (string) $error['message'],
                $safeguardingDecision->code,
            );
        }

        // Idempotency check FIRST (before expensive partnership / credit-agreement
        // queries) so a partner spamming retries cannot DOS those lookups.
        // Accept a client-supplied idempotency_key; otherwise derive a deterministic
        // key from the request payload so identical retries are still de-duplicated.
        // Always hash to a fixed-width digest so two long client keys sharing a
        // common prefix cannot collide via truncation.
        $rawKey = isset($input['idempotency_key']) && is_string($input['idempotency_key'])
            ? $input['idempotency_key']
            : json_encode([
                $partnerTenantId,
                $senderId,
                (int) $recipient['id'],
                $amount,
                $input['description'] ?? '',
            ]);
        $clientKey = hash('sha256', $rawKey);
        $nonce = 'tx:' . $partnerTenantId . ':' . $clientKey; // 'tx:' + N + ':' + 64 hex = always < 128
        // F-450: the dedup namespace must belong to the ACTUAL partner.
        // `federation_api_keys.platform_id` is a VARCHAR partner name, so the
        // old `(int) $auth['platform_id']` was 0 for every partner and
        // collapsed all of them into one namespace under the unique key
        // uk_fwn_partner_nonce (partner_id, nonce) — the first caller to claim
        // a partner-chosen idempotency key owned it for ever, and nothing
        // prunes the table. The authenticated key's own row id is the
        // distinguishing integer.
        $partnerKeyId = (int) ($auth['id'] ?? 0);
        if ($partnerKeyId <= 0) {
            // Fail closed, as the catch below does: without a real namespace
            // this partner would share one with every other partner.
            \Illuminate\Support\Facades\Log::error('FederationV1::createTransaction could not resolve the partner key id for idempotency (fail-closed)');
            return $this->fedError(503, 'Idempotency service unavailable; please retry', 'IDEMPOTENCY_UNAVAILABLE');
        }
        try {
            $inserted = DB::affectingStatement(
                "INSERT IGNORE INTO federation_webhook_nonces (partner_id, nonce, seen_at) VALUES (?, ?, NOW())",
                [$partnerKeyId, $nonce]
            );
            if ($inserted === 0) {
                return $this->fedError(409, 'Duplicate transaction (idempotency replay)', 'DUPLICATE_REQUEST');
            }
        } catch (\Throwable $e) {
            // Fail closed: if the dedup table is unavailable, refuse the
            // transaction rather than risk processing a duplicate. Money safety
            // outranks availability for federation transfers.
            \Illuminate\Support\Facades\Log::error('FederationV1::createTransaction idempotency check failed (fail-closed): ' . $e->getMessage());
            return $this->fedError(503, 'Idempotency service unavailable; please retry', 'IDEMPOTENCY_UNAVAILABLE');
        }

        // Fix 4: Check partnership level allows transactions
        if (!$isExternal) {
            $partnershipCheck = DB::selectOne(
                "SELECT id FROM federation_partnerships
                 WHERE ((tenant_id = ? AND partner_tenant_id = ?) OR (partner_tenant_id = ? AND tenant_id = ?))
                 AND status = 'active' AND (transactions_enabled = 1 OR federation_level >= 3)",
                [$partnerTenantId, $recipient['tenant_id'], $partnerTenantId, $recipient['tenant_id']]
            );
            if (!$partnershipCheck) {
                return $this->fedError(403, 'Partnership does not allow transactions', 'TRANSACTIONS_NOT_ALLOWED');
            }
        }

        // Fix 5: Enforce credit agreements between tenants
        $creditAgreement = DB::selectOne(
            "SELECT id FROM federation_credit_agreements
             WHERE ((from_tenant_id = ? AND to_tenant_id = ?) OR (from_tenant_id = ? AND to_tenant_id = ?))
             AND status = 'active'",
            [$partnerTenantId, $recipient['tenant_id'], $recipient['tenant_id'], $partnerTenantId]
        );
        if (!$creditAgreement) {
            return $this->fedError(403, 'No active credit agreement between tenants', 'NO_CREDIT_AGREEMENT');
        }

        // Fix 1: Wrap transaction creation in DB transaction for atomicity
        DB::beginTransaction();
        try {
            // ── F-396: re-check every precondition INSIDE the transaction ──
            // The recipient, sender, partnership and credit agreement above were
            // read unlocked and never consulted again, so a change committed in
            // the window — the recipient suspended or opted out, the sender
            // opted out, the partnership or agreement suspended — did not stop
            // the transfer. This is the F-344/F-376/F-395 shape from
            // FederationV2Controller::sendTransaction(), in its lock order:
            // users (ascending id) -> federation_partnerships ->
            // federation_user_settings. Rows are LOCKED, not merely re-read.
            $refuse = function (int $status, string $message, string $code): JsonResponse {
                DB::rollBack();
                return $this->fedError($status, $message, $code);
            };
            $lockUserIds = $isExternal ? [(int) $recipient['id']] : [$senderId, (int) $recipient['id']];
            sort($lockUserIds);
            foreach ($lockUserIds as $lockUserId) {
                DB::selectOne('SELECT id FROM users WHERE id = ? FOR UPDATE', [$lockUserId]);
            }

            if (!$isExternal) {
                $lockedPartnership = DB::selectOne(
                    "SELECT id FROM federation_partnerships
                     WHERE ((tenant_id = ? AND partner_tenant_id = ?) OR (partner_tenant_id = ? AND tenant_id = ?))
                     AND status = 'active' AND (transactions_enabled = 1 OR federation_level >= 3)
                     LIMIT 1 FOR UPDATE",
                    [$partnerTenantId, $recipient['tenant_id'], $partnerTenantId, $recipient['tenant_id']]
                );
                if (!$lockedPartnership) {
                    return $refuse(403, 'Partnership does not allow transactions', 'TRANSACTIONS_NOT_ALLOWED');
                }

                $lockedSender = DB::selectOne(
                    "SELECT u.id FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id
                     WHERE u.id = ? AND u.tenant_id = ? AND u.status = 'active'
                     AND fus.federation_optin = 1 AND fus.transactions_enabled_federated = 1 FOR UPDATE",
                    [$senderId, $partnerTenantId]
                );
                if (!$lockedSender) {
                    return $refuse(403, 'Sender not found, not in your tenant, or has not opted into federation', 'SENDER_NOT_ELIGIBLE');
                }
            }

            $lockedAgreement = DB::selectOne(
                "SELECT id FROM federation_credit_agreements
                 WHERE ((from_tenant_id = ? AND to_tenant_id = ?) OR (from_tenant_id = ? AND to_tenant_id = ?))
                 AND status = 'active' LIMIT 1 FOR UPDATE",
                [$partnerTenantId, $recipient['tenant_id'], $recipient['tenant_id'], $partnerTenantId]
            );
            if (!$lockedAgreement) {
                return $refuse(403, 'No active credit agreement between tenants', 'NO_CREDIT_AGREEMENT');
            }

            $lockedRecipient = DB::selectOne(
                "SELECT u.status, fus.federation_optin, fus.transactions_enabled_federated
                 FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id
                 WHERE u.id = ? AND u.tenant_id = ? FOR UPDATE",
                [(int) $recipient['id'], (int) $recipient['tenant_id']]
            );
            if (!$lockedRecipient || (string) $lockedRecipient->status !== 'active' || !$lockedRecipient->federation_optin) {
                return $refuse(404, 'Recipient not found or not accessible', 'RECIPIENT_NOT_FOUND');
            }
            if (!$lockedRecipient->transactions_enabled_federated) {
                return $refuse(403, 'Recipient does not accept federated transactions', 'TRANSACTIONS_DISABLED');
            }

            // Fix 2: Deduct sender balance (atomic double-spend prevention).
            // For external partners the sender lives on the remote server and has
            // no local row — skip the local deduction; the remote node is
            // responsible for debiting the remote sender. For internal partners
            // the sender was verified above to belong to $partnerTenantId, but
            // we re-assert it here so the atomic UPDATE cannot match a
            // coincidentally-id'd user in a different tenant.
            if (!$isExternal) {
                $deducted = DB::update(
                    "UPDATE users SET balance = balance - ? WHERE id = ? AND tenant_id = ? AND balance >= ?",
                    [$amount, $senderId, $partnerTenantId, $amount]
                );
                if ($deducted === 0) {
                    DB::rollBack();
                    return $this->fedError(400, 'Insufficient balance', 'INSUFFICIENT_BALANCE');
                }
            }

            // Use the validated recipient id from the authoritative SELECT above,
            // not the raw request body, to avoid TOCTOU drift.
            $validatedRecipientId = (int) $recipient['id'];
            $validatedRecipientTenantId = (int) $recipient['tenant_id'];

            // F-440: an external partner's credit has no local debit behind it,
            // so the community's published monthly ceiling is the only thing
            // bounding how much can be created. Checked inside the open
            // transaction so the agreement row is locked.
            if ($isExternal) {
                $ceilingRefusal = $this->inboundCreditCeilingRefusal($validatedRecipientTenantId, (float) $amount);
                if ($ceilingRefusal !== null) {
                    DB::rollBack();
                    return $ceilingRefusal;
                }
            }

            // F-440 (second facet): `sender_id` used to be written verbatim from
            // the payload. An EXTERNAL partner's sender lives on the remote
            // server and has no local row, so naming a real local member made
            // that member's wallet summary report spending they never did. Store
            // no local sender for an external transfer — which is also the shape
            // FederationCreditCommonsController records a relayed credit in.
            $storedSenderId = $isExternal ? null : $senderId;

            $stmt = $db->prepare("INSERT INTO transactions (tenant_id, sender_id, receiver_id, amount, description, status, is_federated, sender_tenant_id, receiver_tenant_id, created_at) VALUES (?, ?, ?, ?, ?, 'pending', 1, ?, ?, NOW())");
            $stmt->execute([$validatedRecipientTenantId, $storedSenderId, $validatedRecipientId, $amount, $input['description'], $partnerTenantId, $validatedRecipientTenantId]);
            $transactionId = $db->lastInsertId();

            $status = 'pending';
            if ($isExternal) {
                // F-396: conditional on the account still being active, like the
                // v2 credit (F-376); a credit that lands on nothing rolls back.
                $credit = $db->prepare("UPDATE users SET balance = balance + ? WHERE id = ? AND tenant_id = ? AND status = 'active'");
                $credit->execute([$amount, $validatedRecipientId, $validatedRecipientTenantId]);
                if ($credit->rowCount() === 0) {
                    DB::rollBack();
                    return $this->fedError(404, 'Recipient not found or not accessible', 'RECIPIENT_NOT_FOUND');
                }
                $db->prepare("UPDATE transactions SET status = 'completed' WHERE id = ?")->execute([$transactionId]);
                $status = 'completed';
            }

            DB::commit();
        } catch (\Exception $e) {
            DB::rollBack();
            \Illuminate\Support\Facades\Log::warning("FederationV1: transaction creation failed: " . $e->getMessage());
            return $this->fedError(500, 'Transaction creation failed', 'TRANSACTION_ERROR');
        }

        $this->federationAuditService->log('api_transaction_initiated', $partnerTenantId, $recipient['tenant_id'], null, ['transaction_id' => $transactionId, 'amount' => $amount, 'recipient_id' => $input['recipient_id'], 'external_partner' => $isExternal]);

        try {
            FederationEmailService::sendTransactionNotification(
                (int) $recipient['id'],
                $senderId,
                $partnerTenantId,
                (float) $amount,
                (string) $input['description'],
                (int) $recipient['tenant_id'],
                (int) $transactionId
            );
        } catch (\Throwable $emailEx) {
            \Illuminate\Support\Facades\Log::warning('FederationV1::createTransaction email notification failed', [
                'transaction_id' => (int) $transactionId,
                'sender_tenant_id' => $partnerTenantId,
                'receiver_tenant_id' => (int) $recipient['tenant_id'],
                'external_partner' => $isExternal,
                'error' => $emailEx->getMessage(),
            ]);
        }

        return $this->fedSuccess(['transaction_id' => (int) $transactionId, 'status' => $status, 'amount' => $amount, 'note' => $status === 'completed' ? 'Transaction completed successfully' : 'Transaction requires recipient confirmation'], 201);
    }

    /** POST /api/v1/federation/reviews */
    public function createReview(): JsonResponse
    {
        $auth = $this->fedAuth('reviews:write');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $input = request()->json()->all();
        $db = DB::getPdo();

        foreach (['reviewer_id', 'reviewee_id', 'rating'] as $field) {
            if (!isset($input[$field]) || $input[$field] === '') {
                return $this->fedError(400, "Missing required field: {$field}", 'VALIDATION_ERROR');
            }
        }

        // Prevent self-reviews
        if ((int) $input['reviewer_id'] === (int) $input['reviewee_id']) {
            return $this->fedError(400, 'Cannot review yourself', 'SELF_REVIEW');
        }

        $rating = (int) $input['rating'];
        if ($rating < 1 || $rating > 5) {
            return $this->fedError(400, 'Rating must be between 1 and 5', 'INVALID_RATING');
        }

        // Validate reviewer — skip for external partners (reviewer is on remote server)
        if (!$isExternal) {
            $reviewerCheck = DB::selectOne(
                "SELECT u.id FROM users u
                 JOIN federation_user_settings fus ON fus.user_id = u.id
                 WHERE u.id = ? AND u.tenant_id = ? AND fus.federation_optin = 1 AND u.status = 'active'",
                [(int) $input['reviewer_id'], $partnerTenantId]
            );
            if (!$reviewerCheck) {
                return $this->fedError(403, 'Reviewer not found, not in your tenant, or has not opted into federation', 'REVIEWER_NOT_ELIGIBLE');
            }
        }

        // Validate reviewee exists and has show_reviews_federated enabled
        if ($isExternal) {
            $stmt = $db->prepare("
                SELECT u.id, u.tenant_id, u.first_name, u.last_name, fus.show_reviews_federated
                FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id
                WHERE u.id = ? AND u.tenant_id = ? AND fus.federation_optin = 1 AND u.status = 'active'
            ");
            $stmt->execute([(int) $input['reviewee_id'], $partnerTenantId]);
        } else {
            $stmt = $db->prepare("
                SELECT u.id, u.tenant_id, u.first_name, u.last_name, fus.show_reviews_federated
                FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id
                JOIN federation_partnerships fp ON ((fp.tenant_id = ? AND fp.partner_tenant_id = u.tenant_id) OR (fp.partner_tenant_id = ? AND fp.tenant_id = u.tenant_id))
                WHERE u.id = ? AND fus.federation_optin = 1 AND fp.status = 'active' AND u.status = 'active'
            ");
            $stmt->execute([$partnerTenantId, $partnerTenantId, (int) $input['reviewee_id']]);
        }

        $reviewee = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$reviewee) {
            return $this->fedError(404, 'Reviewee not found or not accessible', 'REVIEWEE_NOT_FOUND');
        }
        if (!$reviewee['show_reviews_federated']) {
            return $this->fedError(403, 'Reviewee does not accept federated reviews', 'REVIEWS_DISABLED');
        }

        // Validate active partnership between the two tenants (non-external only)
        if (!$isExternal) {
            $partnershipCheck = DB::selectOne(
                "SELECT id FROM federation_partnerships
                 WHERE ((tenant_id = ? AND partner_tenant_id = ?) OR (partner_tenant_id = ? AND tenant_id = ?))
                 AND status = 'active'",
                [$partnerTenantId, $reviewee['tenant_id'], $partnerTenantId, $reviewee['tenant_id']]
            );
            if (!$partnershipCheck) {
                return $this->fedError(403, 'No active partnership between tenants', 'NO_PARTNERSHIP');
            }
        }

        $revieweeTenantId = (int) $reviewee['tenant_id'];

        $safeguardingDecision = $isExternal
            ? app(SafeguardingInteractionPolicy::class)->evaluateExternalContact(
                (int) $input['reviewee_id'],
                $revieweeTenantId,
                'federation-v1:' . (string) ($auth['platform_id'] ?? 'external')
                    . ':reviewer:' . (string) $input['reviewer_id'],
                'federated_review_v1',
            )
            : app(SafeguardingInteractionPolicy::class)->evaluateCrossTenantContact(
                (int) $input['reviewer_id'],
                (int) $partnerTenantId,
                (int) $input['reviewee_id'],
                $revieweeTenantId,
                'federated_review_v1',
            );

        if (! $safeguardingDecision->isAllowed()) {
            $error = MessageService::buildSafeguardingError([
                'status' => $safeguardingDecision->status,
                'code' => $safeguardingDecision->code,
                'required_vetting_types' => $safeguardingDecision->requiredAttestationCodes,
                'required_vetting_labels' => $safeguardingDecision->requiredAttestationLabels,
                'can_request_coordinator' => $safeguardingDecision->canRequestCoordinator,
            ]);

            return $this->fedError(
                $safeguardingDecision->isUnavailable() ? 503 : 403,
                (string) $error['message'],
                $safeguardingDecision->code,
            );
        }

        // F-441: bring this path up to the platform's own local standard.
        // `ReviewService::create()` (:568-604) refuses a review that is not
        // attached to an exchange BOTH named parties took part in — its own
        // comment names review-bombing as the reason — and refuses a second
        // review of the same exchange. The v1 partner path had neither, yet
        // wrote rows already 'approved' with show_cross_tenant = 1, which
        // `ReviewService::getStats()` counts into the member's public average.
        $transactionId = isset($input['transaction_id']) ? (int) $input['transaction_id'] : 0;
        if ($transactionId <= 0) {
            return $this->fedError(400, 'A review must name the exchange it is about', 'TRANSACTION_REQUIRED');
        }

        // Tenant-scoped, so an exchange in another community cannot be borrowed.
        $reviewedExchange = DB::selectOne(
            "SELECT sender_id, receiver_id FROM transactions WHERE id = ? AND tenant_id = ?",
            [$transactionId, $revieweeTenantId]
        );
        $parties = $reviewedExchange
            ? [(int) $reviewedExchange->sender_id, (int) $reviewedExchange->receiver_id]
            : [];
        if (!$reviewedExchange
            || !in_array((int) $input['reviewer_id'], $parties, true)
            || !in_array((int) $reviewee['id'], $parties, true)
        ) {
            return $this->fedError(
                403,
                'A review may only be written by the other party of that exchange',
                'NOT_TRANSACTION_PARTY'
            );
        }

        $duplicateReview = DB::selectOne(
            "SELECT id FROM reviews WHERE reviewer_id = ? AND transaction_id = ? LIMIT 1",
            [(int) $input['reviewer_id'], $transactionId]
        );
        if ($duplicateReview) {
            return $this->fedError(409, 'This exchange has already been reviewed', 'DUPLICATE_REVIEW');
        }

        // Sanitize comment
        $comment = isset($input['comment']) ? htmlspecialchars(substr($input['comment'], 0, 5000), ENT_QUOTES, 'UTF-8') : null;

        $stmt = $db->prepare("
            INSERT INTO reviews (tenant_id, reviewer_id, reviewer_tenant_id, receiver_id, receiver_tenant_id, rating, comment, review_type, status, show_cross_tenant, transaction_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'federated', 'approved', 1, ?, NOW())
        ");
        try {
            $stmt->execute([
                $reviewee['tenant_id'],
                (int) $input['reviewer_id'],
                $partnerTenantId,
                (int) $input['reviewee_id'],
                (int) $reviewee['tenant_id'],
                $rating,
                $comment,
                $transactionId,
            ]);
        } catch (\PDOException $e) {
            // F-441: the unique index (reviewer_id, transaction_id) is the
            // backstop for a concurrent duplicate that got past the check
            // above. Surface the same answer, as ReviewService::create() does.
            if ((string) $e->getCode() === '23000') {
                return $this->fedError(409, 'This exchange has already been reviewed', 'DUPLICATE_REVIEW');
            }

            throw $e;
        }
        $reviewId = $db->lastInsertId();

        $this->federationAuditService->log('api_review_created', $partnerTenantId, (int) $reviewee['tenant_id'], null, [
            'review_id' => $reviewId,
            'reviewer_id' => (int) $input['reviewer_id'],
            'reviewee_id' => (int) $input['reviewee_id'],
            'rating' => $rating,
            'external_partner' => $isExternal,
        ]);

        // Notify reviewee of federated review in their preferred_language.
        // The federation API caller is an external partner server, so the
        // caller locale cannot represent the reviewee's preference here.
        try {
            $reviewerName = 'A member from another community';
            $revieweeUser = DB::table('users')
                ->where('id', (int) $input['reviewee_id'])
                ->where('tenant_id', (int) $reviewee['tenant_id'])
                ->select(['preferred_language'])
                ->first();

            LocaleContext::withLocale($revieweeUser, function () use ($input, $reviewerName, $rating, $reviewee) {
                \App\Models\Notification::createNotification(
                    (int) $input['reviewee_id'],
                    __('api_controllers_3.federation.review_received', ['name' => $reviewerName, 'rating' => $rating]),
                    '/reviews',
                    'review',
                    (int) $reviewee['tenant_id']
                );
                \App\Services\NotificationDispatcher::fanOutPush((int) ((int) $input['reviewee_id']), 'review', __('api_controllers_3.federation.review_received', ['name' => $reviewerName, 'rating' => $rating]), '/reviews');
            });
        } catch (\Throwable $e) {
            \Log::warning('[Federation] review notification failed', ['reviewee' => $input['reviewee_id'] ?? null, 'error' => $e->getMessage()]);
        }

        return $this->fedSuccess([
            'data' => [
                'id' => (int) $reviewId,
                'reviewer_id' => (int) $input['reviewer_id'],
                'reviewee_id' => (int) $input['reviewee_id'],
                'rating' => $rating,
                'comment' => $comment,
                'transaction_id' => $transactionId,
                'review_type' => 'federated',
                'status' => 'approved',
                'created_at' => date('Y-m-d H:i:s'),
            ],
        ], 201);
    }

    /** GET /api/v1/federation/reviews */
    public function getReviews(): JsonResponse
    {
        $auth = $this->fedAuth('reviews:read');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $db = DB::getPdo();

        $userId = request()->query('user_id');
        if (empty($userId)) {
            return $this->fedError(400, 'Missing required parameter: user_id', 'VALIDATION_ERROR');
        }
        $userId = (int) $userId;

        $page = max(1, (int) request()->query('page', 1));
        $perPage = min(100, max(1, (int) request()->query('per_page', 20)));

        // Validate the user has show_reviews_federated enabled
        $userCheck = DB::selectOne(
            "SELECT u.id, fus.show_reviews_federated FROM users u JOIN federation_user_settings fus ON fus.user_id = u.id WHERE u.id = ? AND fus.federation_optin = 1 AND u.status = 'active' AND u.onboarding_completed = 1",
            [$userId]
        );
        if (!$userCheck || !$userCheck->show_reviews_federated) {
            return $this->fedError(404, 'User not found or federated reviews are disabled', 'USER_NOT_FOUND');
        }

        // Scope reviews to the calling partner's tenant — a partner can only read
        // reviews where the reviewer or receiver belongs to their tenant.
        $baseCondition = "FROM reviews r
                JOIN users u ON u.id = r.reviewer_id
                LEFT JOIN tenants t ON t.id = r.reviewer_tenant_id
                WHERE r.receiver_id = ? AND r.review_type = 'federated' AND r.show_cross_tenant = 1 AND r.status = 'approved'
                AND (r.reviewer_tenant_id = ? OR r.receiver_tenant_id = ?)";
        $params = [$userId, $partnerTenantId, $partnerTenantId];

        // COUNT query uses same WHERE conditions without LIMIT
        $countStmt = $db->prepare("SELECT COUNT(*) " . $baseCondition);
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        $sql = "SELECT r.id, r.reviewer_id, r.reviewer_tenant_id, r.receiver_id, r.receiver_tenant_id, r.rating, r.comment, r.review_type, r.status, r.transaction_id, r.created_at,
                       u.first_name as reviewer_first_name, u.last_name as reviewer_last_name,
 u.profile_type as reviewer_profile_type,
 u.organization_name as reviewer_organization_name, u.avatar_url as reviewer_avatar,
                       t.name as reviewer_tenant_name " . $baseCondition;
        $sql .= " ORDER BY r.created_at DESC LIMIT ?, ?";
        $paginatedParams = array_merge($params, [(int) (($page - 1) * $perPage), (int) $perPage]);

        $stmt = $db->prepare($sql);
        $stmt->execute($paginatedParams);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC);

        $formatted = array_map(fn($r) => [
            'id' => (int) $r['id'],
            'rating' => (int) $r['rating'],
            'comment' => $r['comment'],
            'review_type' => $r['review_type'],
            'transaction_id' => $r['transaction_id'] ? (int) $r['transaction_id'] : null,
            'reviewer' => [
                'id' => (int) $r['reviewer_id'],
                'name' => UserDisplayName::resolvePrefixed($r, 'reviewer_'),
                'avatar' => $r['reviewer_avatar'] ?: null,
                'tenant_name' => $r['reviewer_tenant_name'] ?? null,
            ],
            'created_at' => $r['created_at'],
        ], $rows);

        return $this->fedPaginated($formatted, $total, $page, $perPage);
    }

    /** GET /api/v1/federation/messages */
    public function getMessages(): JsonResponse
    {
        $auth = $this->fedAuth('messages:read');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $isExternal = !empty($auth['platform_id']);
        $db = DB::getPdo();

        $since = request()->query('since');
        // `direction` is accepted for compatibility and no longer read: neither
        // arm below selects rows by the caller's own tenant any more (F-446,
        // F-468), so there is no direction left for it to flip.
        $page = max(1, (int) request()->query('page', 1));
        $perPage = min(100, max(1, (int) request()->query('per_page', 20)));

        if ($isExternal) {
            // F-446: for an EXTERNAL key `$partnerTenantId` is the LOCAL
            // community, so filtering on it matched every federated message in
            // the community — one partner read another partner's private
            // correspondence, and read bodies the recipient's own member API
            // will not return to them (MessageService filters is_federated = 0
            // on every conversation read). This was the only v1 read with no
            // `$isExternal` branch at all; its siblings members()/listings()
            // each require an active partnership with the matching switch.
            //
            // An external partner is a party to exactly the messages it
            // delivered, which are recorded against its own partner record in
            // `federation_messages`. Resolve that record the same way
            // sendMessage() does — by the authenticated key's platform_id —
            // and fail closed when there is none: the "most recently synced
            // partner" fallback sendMessage() uses for a WRITE must never be
            // used for a READ, because it would hand one partner another
            // partner's messages.
            $externalPartnerId = null;
            $platformId = $auth['platform_id'] ?? null;
            if ($platformId) {
                $epRow = DB::selectOne(
                    "SELECT id FROM federation_external_partners WHERE tenant_id = ? AND status = 'active' AND name = ? LIMIT 1",
                    [(int) $partnerTenantId, $platformId]
                );
                if ($epRow) {
                    $externalPartnerId = (int) $epRow->id;
                }
            }

            if ($externalPartnerId === null) {
                return $this->fedPaginated([], 0, $page, $perPage);
            }

            // The sender is on the remote server and has no local row (F-448),
            // so the sender side is joined leniently; the participation filter,
            // not the sender's identity, is what scopes this read.
            $baseCondition = "FROM messages m
                JOIN federation_messages fm ON fm.external_message_id = m.id AND fm.external_partner_id = ?
                LEFT JOIN users su ON su.id = m.sender_id
                JOIN users ru ON ru.id = m.receiver_id
                LEFT JOIN federation_user_settings rfus ON rfus.user_id = m.receiver_id
                LEFT JOIN tenants st ON st.id = su.tenant_id
                LEFT JOIN tenants rt ON rt.id = ru.tenant_id
                WHERE m.is_federated = 1
                  AND ru.tenant_id = ?
                  AND rfus.federation_optin = 1";
            $params = [$externalPartnerId, $partnerTenantId];
            // `direction` is not applied for an external partner: every row it
            // may read is one it delivered into this community.
        } else {
            // F-468: this arm scoped on the key's own `tenant_id`, which
            // `AdminFederationController::createApiKey()` sets to the ISSUING
            // community — so "one of its own members is a party" resolved to
            // the ISSUER's members, not the key holder's. It returned the
            // subject and full body of the issuing community's members'
            // federated correspondence, including exchanges with a THIRD
            // community the holder is not party to, and content the recipient's
            // own member API will not return to them (MessageService filters
            // `is_federated = 0` on every conversation read).
            //
            // A key with no external-partner binding names no counterparty, so
            // there is no participation to check and it is a party to nothing.
            // Fail closed with an empty page — the same outcome the external
            // arm above produces when its partner record cannot be resolved.
            // Private correspondence is never the fallback-readable case.
            return $this->fedPaginated([], 0, $page, $perPage);
        }

        if (!empty($since)) {
            $baseCondition .= " AND m.created_at >= ?";
            $params[] = $since;
        }

        // COUNT query uses same WHERE conditions without LIMIT
        $countStmt = $db->prepare("SELECT COUNT(*) " . $baseCondition);
        $countStmt->execute($params);
        $total = (int) $countStmt->fetchColumn();

        $sql = "SELECT m.id, m.sender_id, m.receiver_id, m.subject, m.body, m.created_at, m.is_read,
                       su.first_name as sender_first_name, su.last_name as sender_last_name,
 su.profile_type as sender_profile_type,
 su.organization_name as sender_organization_name, su.tenant_id as sender_tenant_id,
                       ru.first_name as receiver_first_name, ru.last_name as receiver_last_name,
 ru.profile_type as receiver_profile_type,
 ru.organization_name as receiver_organization_name, ru.tenant_id as receiver_tenant_id,
                       st.name as sender_tenant_name, rt.name as receiver_tenant_name"
            // F-448: an external partner's sender has no local row, so the name
            // it supplied on delivery is the one to show back to it.
            . ($isExternal ? ", fm.external_receiver_name as external_sender_name" : '')
            . " " . $baseCondition;
        $sql .= " ORDER BY m.created_at DESC LIMIT ?, ?";
        $paginatedParams = array_merge($params, [(int) (($page - 1) * $perPage), (int) $perPage]);

        $stmt = $db->prepare($sql);
        $stmt->execute($paginatedParams);
        $rows = $stmt->fetchAll(\PDO::FETCH_ASSOC);

        $formatted = array_map(fn($m) => [
            'id' => (int) $m['id'],
            'subject' => $m['subject'],
            'body' => $m['body'],
            'sender' => [
                'id' => (int) $m['sender_id'],
                'name' => !empty($m['external_sender_name'])
                    ? (string) $m['external_sender_name']
                    : UserDisplayName::resolvePrefixed($m, 'sender_'),
                'tenant_id' => (int) $m['sender_tenant_id'],
                'tenant_name' => $m['sender_tenant_name'] ?? null,
            ],
            'receiver' => [
                'id' => (int) $m['receiver_id'],
                'name' => UserDisplayName::resolvePrefixed($m, 'receiver_'),
                'tenant_id' => (int) $m['receiver_tenant_id'],
                'tenant_name' => $m['receiver_tenant_name'] ?? null,
            ],
            'is_read' => (bool) $m['is_read'],
            'created_at' => $m['created_at'],
        ], $rows);

        return $this->fedPaginated($formatted, $total, $page, $perPage);
    }

    /** GET /api/v1/federation/transactions/{id} */
    public function getTransaction($id): JsonResponse
    {
        $auth = $this->fedAuth('transactions:read');
        if ($auth instanceof JsonResponse) return $auth;

        $partnerTenantId = $auth['tenant_id'];
        $db = DB::getPdo();

        // F-487: `transactions.receiver_tenant_id` carries TWO identifier spaces
        // with no discriminator column — a real `tenants.id` on an INTERNAL
        // cross-community transfer (FederationV2Controller::sendTransaction(),
        // around line 3960) and a `federation_external_partners.id` on an
        // OUTBOUND EXTERNAL one (sendExternalTransaction(), around line 4143 —
        // the reading ReconcileFederationPendingTxJob relies on). Both are small
        // auto-increment sequences from 1, so comparing the caller's own tenant
        // id against this column served a community whose id merely COLLIDED
        // with a partner id another community's transfer: its amount, the
        // sending member's free-text description and the sender's name.
        //
        // The receiver arm below therefore matches only when the row is
        // demonstrably NOT an outbound external transfer. The two IS NULL tests
        // are the precise discriminator — only sendExternalTransaction() writes
        // those two columns, the internal path never does. The NOT EXISTS is a
        // belt for any legacy row written before they existed.
        //
        // 🔴 THAT NOT EXISTS FAILS CLOSED ON AN AMBIGUOUS ID, DELIBERATELY, and
        // its cost is known and accepted: under the same double id collision
        // this finding needs, a legitimate INTERNAL receiving community is
        // refused its own transfer. That is the right price against disclosing
        // one community's transfer to another. Do NOT remove the guard to "fix"
        // the false negative — separate the id spaces instead.
        //
        // This change does not touch ReconcileFederationPendingTxJob and does
        // not disturb the condition that today blocks the more dangerous arm of
        // the same conflation; it uses the same discriminator from the other
        // direction.
        //
        // 🔴 Keep every explanation OUT of the SQL string: PDO's emulated
        // prepare reads `:something` inside a `--` comment as a named
        // placeholder and the statement then fails at runtime with a mixed
        // parameter style. That is how this fix first broke its own controls.
        $stmt = $db->prepare("
            SELECT t.id, t.amount, t.status, t.description, t.created_at, t.is_federated,
                   t.sender_id, t.receiver_id, t.sender_tenant_id, t.receiver_tenant_id,
                   su.first_name as sender_first_name, su.last_name as sender_last_name,
 su.profile_type as sender_profile_type,
 su.organization_name as sender_organization_name,
                   ru.first_name as receiver_first_name, ru.last_name as receiver_last_name,
 ru.profile_type as receiver_profile_type,
 ru.organization_name as receiver_organization_name,
                   st.name as sender_tenant_name, rt.name as receiver_tenant_name
            FROM transactions t
            LEFT JOIN users su ON su.id = t.sender_id
            JOIN users ru ON ru.id = t.receiver_id
            LEFT JOIN tenants st ON st.id = t.sender_tenant_id
            LEFT JOIN tenants rt ON rt.id = t.receiver_tenant_id
            WHERE t.id = ? AND t.is_federated = 1
            AND (
                t.sender_tenant_id = ?
                OR (
                    t.receiver_tenant_id = ?
                    AND t.federation_partner_idempotency_key IS NULL
                    AND t.external_transaction_id IS NULL
                    AND NOT EXISTS (
                        SELECT 1 FROM federation_external_partners ep
                        WHERE ep.id = t.receiver_tenant_id AND ep.tenant_id = t.tenant_id
                    )
                )
            )
        ");
        $stmt->execute([(int) $id, $partnerTenantId, $partnerTenantId]);

        $transaction = $stmt->fetch(\PDO::FETCH_ASSOC);
        if (!$transaction) {
            return $this->fedError(404, 'Transaction not found or not accessible', 'TRANSACTION_NOT_FOUND');
        }

        return $this->fedSuccess(['data' => [
            'id' => (int) $transaction['id'],
            'amount' => (float) $transaction['amount'],
            'status' => $transaction['status'],
            'description' => $transaction['description'],
            'sender' => [
                'id' => (int) $transaction['sender_id'],
                'name' => UserDisplayName::resolvePrefixed($transaction, 'sender_'),
                'tenant_id' => $transaction['sender_tenant_id'] ? (int) $transaction['sender_tenant_id'] : null,
                'tenant_name' => $transaction['sender_tenant_name'] ?? null,
            ],
            'receiver' => [
                'id' => (int) $transaction['receiver_id'],
                'name' => UserDisplayName::resolvePrefixed($transaction, 'receiver_'),
                'tenant_id' => $transaction['receiver_tenant_id'] ? (int) $transaction['receiver_tenant_id'] : null,
                'tenant_name' => $transaction['receiver_tenant_name'] ?? null,
            ],
            'created_at' => $transaction['created_at'],
        ]]);
    }

    /** POST /api/v1/federation/oauth/token */
    public function oauthToken(): JsonResponse
    {
        CorsHelper::handlePreflight([], ['POST', 'OPTIONS'], ['Content-Type', 'Authorization']);
        CorsHelper::setHeaders([], ['POST', 'OPTIONS'], ['Content-Type', 'Authorization']);

        $result = $this->federationJwtService->handleTokenRequest();

        if (isset($result['error'])) {
            return response()->json($result, 400);
        }

        return response()->json($result, 200)->withHeaders([
            'Cache-Control' => 'no-store',
            'Pragma' => 'no-cache',
        ]);
    }

    /** POST /api/v1/federation/test-webhook */
    public function testWebhook(): JsonResponse
    {
        $platformId = request()->header('X-Federation-Platform-Id', '');
        $timestamp = request()->header('X-Federation-Timestamp', '');
        $signature = request()->header('X-Federation-Signature', '');

        if (empty($platformId) || empty($timestamp) || empty($signature)) {
            return $this->fedError(400, 'Missing required headers', 'MISSING_HEADERS');
        }

        $requestTime = strtotime($timestamp);
        if ($requestTime === false) {
            $requestTime = is_numeric($timestamp) ? (int) $timestamp : null;
            if ($requestTime === null) return $this->fedError(400, 'Invalid timestamp format', 'INVALID_TIMESTAMP');
        }

        $timeDiff = abs(time() - $requestTime);
        if ($timeDiff > 300) return $this->fedError(401, 'Timestamp expired (max 5 minutes)', 'TIMESTAMP_EXPIRED');

        $db = DB::getPdo();
        $stmt = $db->prepare("SELECT id, name, signing_secret, platform_id FROM federation_api_keys WHERE platform_id = ? AND status = 'active'");
        $stmt->execute([$platformId]);
        $partner = $stmt->fetch(\PDO::FETCH_ASSOC);

        if (!$partner) return $this->fedError(404, 'Platform not found', 'PLATFORM_NOT_FOUND');
        if (empty($partner['signing_secret'])) return $this->fedError(400, 'HMAC signing not configured for this platform', 'SIGNING_NOT_CONFIGURED');

        $method = request()->method();
        $path = request()->getRequestUri();
        $body = request()->getContent() ?: '';
        $stringToSign = implode("\n", [$method, $path, $timestamp, $body]);
        $expectedSignature = hash_hmac('sha256', $stringToSign, $partner['signing_secret']);
        $signatureValid = hash_equals($expectedSignature, $signature);

        if (!$signatureValid) {
            return $this->fedError(401, 'Signature verification failed', 'SIGNATURE_INVALID');
        }

        return $this->fedSuccess([
            'valid' => true, 'message' => __('api_controllers_1.federation.signature_verified'),
            'platform' => ['id' => $partner['platform_id'], 'name' => $partner['name']],
            'timestamp_age_seconds' => $timeDiff,
        ]);
    }

    // =====================================================================
    // PRIVATE HELPERS
    // =====================================================================

    private function mapActivityType(string $rawType): string
    {
        return ['message' => 'message_received', 'transaction' => 'transaction_received', 'new_partner' => 'partnership_approved'][$rawType] ?? 'member_joined';
    }

    /**
     * F-440 — fallback monthly ceiling, in hours, on externally-originated
     * credit arriving at this community with no local debit.
     *
     * Mirrors the constant of the same name in
     * `FederationCreditCommonsController` and
     * `FederationExternalWebhookController`, introduced by F-345/F-407.
     * `federation_credit_agreements.max_monthly_credits` is nullable, and "no
     * number recorded" must not mean "unlimited": unbounded inbound credit is
     * counterfeit currency inside the community. An agreement that states a
     * limit always wins over this value.
     */
    private const DEFAULT_MONTHLY_INBOUND_CREDIT_HOURS = 200.0;

    /**
     * F-440 — refuse an inbound external credit that would take this community
     * past the monthly total its credit agreement publishes.
     *
     * Before this, `createTransaction()` checked only that an active agreement
     * EXISTED and never read `max_monthly_credits`, so ten calls against a
     * published 10-hour agreement created 1,000 hours out of nothing.
     *
     * Copied from `FederationCreditCommonsController::inboundCreditCeilingRefusal()`,
     * which is the sound model. 🔴 It deliberately does NOT copy
     * `FederationExternalWebhookController`'s version, whose month-to-date sum
     * filters on `status = 'completed'` — that is the defect recorded as F-428,
     * where a partner refunds its own budget by cancelling its own rows.
     *
     * Scope note: the ceiling is per community, not per partner, because the
     * agreement row is keyed on the community. Every externally-originated
     * credit counts against the one budget, so a second partner does not double
     * it. It counts rows in `transactions` with no local payer — the same shape
     * Credit Commons writes — so a community running both protocols has one
     * shared budget rather than one each.
     *
     * 🔴 Call with a database transaction already open. The agreement row is
     * locked so two concurrent inbound credits cannot both read the same
     * "already credited" total and both pass it.
     */
    private function inboundCreditCeilingRefusal(int $tenantId, float $amountInHours): ?JsonResponse
    {
        $agreement = DB::table('federation_credit_agreements')
            ->where('to_tenant_id', $tenantId)
            ->where('status', 'active')
            ->orderBy('id')
            ->lockForUpdate()
            ->first(['id', 'max_monthly_credits']);

        if (!$agreement) {
            \Illuminate\Support\Facades\Log::warning('FederationV1: inbound credit refused — no active credit agreement', [
                'tenant_id' => $tenantId,
                'amount_hours' => $amountInHours,
            ]);

            return $this->fedError(403, 'No active credit agreement between tenants', 'NO_CREDIT_AGREEMENT');
        }

        $ceiling = $agreement->max_monthly_credits === null
            ? self::DEFAULT_MONTHLY_INBOUND_CREDIT_HOURS
            : (float) $agreement->max_monthly_credits;

        // Every federated credit this month that carried no local debit — the
        // exact shape an external v1 transfer writes. No status filter: a
        // cancelled row must not hand the partner its budget back (F-428).
        $alreadyCredited = (float) DB::table('transactions')
            ->where('tenant_id', $tenantId)
            ->where('is_federated', 1)
            ->whereNull('sender_id')
            ->where('created_at', '>=', now()->startOfMonth())
            ->sum('amount');

        if ($alreadyCredited + $amountInHours > $ceiling) {
            \Illuminate\Support\Facades\Log::warning('FederationV1: inbound credit refused — monthly ceiling reached', [
                'tenant_id' => $tenantId,
                'agreement_id' => (int) $agreement->id,
                'ceiling_hours' => $ceiling,
                'already_credited_hours' => $alreadyCredited,
                'requested_hours' => $amountInHours,
            ]);

            return $this->fedError(
                403,
                'Inbound credit would exceed this community\'s monthly credit ceiling',
                'CREDIT_CEILING_EXCEEDED'
            );
        }

        return null;
    }

    /**
     * Authenticate federation API request. Returns partner array on success, JsonResponse on failure.
     *
     * FederationApiMiddleware::authenticate() returns true on success or a JsonResponse on failure.
     *
     * @return array|JsonResponse
     */
    private function fedAuth(string $permission): array|JsonResponse
    {
        try {
            $result = FederationApiMiddleware::authenticate();
        } catch (\Throwable $e) {
            return $this->fedError(500, 'Authentication error', 'AUTH_ERROR');
        }

        // authenticate() returns a JsonResponse on failure
        if ($result instanceof \Illuminate\Http\JsonResponse) {
            return $result;
        }

        if (!$result) {
            return $this->fedError(401, 'Authentication failed', 'AUTH_FAILED');
        }

        // Check permission
        if (!FederationApiMiddleware::hasPermission($permission)) {
            return $this->fedError(403, "Permission denied for: {$permission}", 'PERMISSION_DENIED');
        }

        return FederationApiMiddleware::getPartner();
    }

    /** Federation API error response */
    private function fedError(int $status, string $message, string $code): JsonResponse
    {
        return response()->json(['error' => true, 'code' => $code, 'message' => $message, 'timestamp' => date('c')], $status);
    }

    /** Federation API success response */
    private function fedSuccess(array $data, int $status = 200): JsonResponse
    {
        return response()->json(array_merge(['success' => true, 'timestamp' => date('c')], $data), $status);
    }

    /** Federation API paginated response */
    private function fedPaginated(array $items, int $total, int $page, int $perPage): JsonResponse
    {
        $totalPages = (int) ceil($total / $perPage);
        return $this->fedSuccess([
            'data' => $items,
            'pagination' => ['total' => $total, 'page' => $page, 'per_page' => $perPage, 'total_pages' => $totalPages, 'has_more' => $page < $totalPages],
        ]);
    }
}
