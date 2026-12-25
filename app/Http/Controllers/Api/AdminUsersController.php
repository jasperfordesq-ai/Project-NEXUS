<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\Exceptions\HttpResponseException;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\DB;
use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Models\User;
use App\Models\Notification;
use App\Models\ActivityLog;
use App\Services\AuditLogService;
use App\Services\Auth\AccountSetupLinkMailer;
use App\Services\Auth\InvitationStates;
use App\Services\Auth\PasswordResetTokens;
use App\Services\Auth\WelcomeInvitationMailer;
use App\Services\EmailDispatchService;
use App\Services\Enterprise\GdprService;
use App\Services\GamificationService;
use App\Services\Identity\RegistrationPolicyService;
use App\Services\PasswordHistoryService;
use App\Services\StartingBalanceService;
use App\Services\TenantSettingsService;
use App\Services\TokenService;
use App\Core\EmailTemplateBuilder;
use Illuminate\Support\Facades\Log;
use App\Support\Authorization\CrossTenantEntry;
use App\Support\Billing\JoiningClosed;
use App\Support\Billing\JoiningGate;
use App\Support\Tenancy\UserTenantResolver;
use App\Support\Members\PendingApproval;
use App\Support\UserDisplayName;
use App\Support\WithheldAuthor;

/**
 * AdminUsersController — Admin user management (list, view, create, update, approve, suspend, ban, etc.).
 *
 * All methods require admin authentication.
 * Fully converted to direct service/DB calls — no legacy delegation.
 */
class AdminUsersController extends BaseApiController
{
    protected bool $isV2Api = true;

    /** An erased account: GdprService::executeAccountDeletion stamps both columns. */
    private const ERASED_SQL = '(u.deleted_at IS NOT NULL OR u.anonymized_at IS NOT NULL)';

    public function __construct(
        private readonly GamificationService $gamificationService,
        private readonly TenantSettingsService $tenantSettingsService,
        private readonly TokenService $tokenService,
        private readonly AuditLogService $auditLogService,
    ) {}

    private function gdprServiceForCurrentTenant(): GdprService
    {
        // Controller construction may precede tenant middleware resolution.
        return new GdprService($this->getTenantId());
    }

    private function emailConfirmation(): \App\Services\Auth\EmailConfirmationService
    {
        return app(\App\Services\Auth\EmailConfirmationService::class);
    }

    // =========================================================================
    // List & Show
    // =========================================================================

    /** GET /api/v2/admin/users */
    public function index(): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();

        $page = $this->queryInt('page', 1, 1);
        $limit = $this->queryInt('limit', 20, 1, 100);
        $offset = ($page - 1) * $limit;
        $status = $this->query('status');
        $search = $this->query('search');
        $role = $this->query('role');
        $sort = $this->query('sort', 'created_at');
        $order = strtoupper($this->query('order', 'DESC')) === 'ASC' ? 'ASC' : 'DESC';

        $allowedSorts = ['name', 'email', 'role', 'created_at', 'balance', 'status'];
        if (!in_array($sort, $allowedSorts, true)) {
            $sort = 'created_at';
        }

        // A manager's delegate (ManagerDelegate) is a recorded identity, not a
        // member: never listed here.
        $conditions = ['u.tenant_id = ?', "(u.status IS NULL OR u.status <> 'delegate')"];
        $params = [$tenantId];

        // Deleted (erased) accounts are listed under their own tab and nowhere
        // else. An admin delete is a GDPR erasure that keeps the anonymised row
        // with status 'inactive', so no other filter would exclude it.
        $conditions[] = $status === 'deleted' ? self::ERASED_SQL : 'NOT ' . self::ERASED_SQL;

        if ($status && $status !== 'all') {
            switch ($status) {
                case 'pending':
                    // Waiting for a decision only: deleted, banned, suspended
                    // and rejected applicants leave the queue (PendingApproval).
                    $conditions[] = PendingApproval::sql('u');
                    break;
                case 'active':
                    $conditions[] = "u.is_approved = 1 AND (u.status IS NULL OR u.status = 'active')";
                    break;
                case 'suspended':
                    $conditions[] = "u.status = 'suspended'";
                    break;
                case 'banned':
                    $conditions[] = "u.status = 'banned'";
                    break;
                case 'never_logged_in':
                    $conditions[] = 'u.is_approved = 1 AND u.last_login_at IS NULL';
                    break;
                case 'onboarding_incomplete':
                    $conditions[] = 'u.is_approved = 1 AND (u.onboarding_completed = 0 OR u.onboarding_completed IS NULL)';
                    break;
                case 'no_location':
                    // Members the clients ask "Where are you based?" — same rule as
                    // `location_missing` on /v2/users/me (NULL, empty or whitespace-only).
                    // REGEXP rather than TRIM() so tabs/newlines count, as they do in PHP's trim().
                    // Deleted accounts are excluded above: erasure nulls the location,
                    // but those rows can never be asked.
                    $conditions[] = "(u.location IS NULL OR u.location REGEXP '^[[:space:]]*$')";
                    break;
            }
        }

        if ($role) {
            $conditions[] = 'u.role = ?';
            $params[] = $role;
        }

        if ($search) {
            $searchTerm = '%' . addcslashes($search, '%_') . '%';
            $searchConditions = [
                'u.first_name LIKE ?',
                'u.last_name LIKE ?',
                'u.email LIKE ?',
                'u.username LIKE ?',
                'u.phone LIKE ?',
                'u.location LIKE ?',
                'u.organization_name LIKE ?',
                "CONCAT(u.first_name, ' ', u.last_name) LIKE ?",
            ];
            $params = array_merge($params, array_fill(0, count($searchConditions), $searchTerm));

            if (ctype_digit((string) $search)) {
                $searchConditions[] = 'u.id = ?';
                $params[] = (int) $search;
            }

            $conditions[] = '(' . implode(' OR ', $searchConditions) . ')';
        }

        // Safety: $where is built exclusively from hardcoded SQL fragments above.
        // All user values are bound via parameterised ? placeholders in $params.
        // No user input is ever interpolated directly into the SQL string.
        $where = implode(' AND ', $conditions);

        // Safety: $sortColumn is resolved from a whitelist map — never raw user input.
        // $order is sanitised to 'ASC'|'DESC' via the ternary on line above (strtoupper check).
        $sortColumnMap = [
            'name' => 'name',
            'email' => 'u.email',
            'role' => 'u.role',
            'created_at' => 'u.created_at',
            'balance' => 'COALESCE(u.balance, 0)',
            'status' => "CASE WHEN u.deleted_at IS NOT NULL OR u.anonymized_at IS NOT NULL THEN 'deleted' WHEN u.is_approved = 0 THEN 'pending' WHEN u.status = 'suspended' THEN 'suspended' WHEN u.status = 'banned' THEN 'banned' ELSE 'active' END",
        ];
        $sortColumn = $sortColumnMap[$sort] ?? 'u.created_at';

        $total = (int) DB::selectOne("SELECT COUNT(*) as cnt FROM users u WHERE {$where}", $params)->cnt;

        $users = DB::select(
            "SELECT u.id, u.first_name, u.last_name,
                CASE
                    WHEN u.profile_type = 'organisation' AND u.organization_name IS NOT NULL AND u.organization_name != ''
                        THEN u.organization_name
                    ELSE CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))
                END as name,
                u.email, u.email_verified_at, u.avatar_url, u.location, u.role, u.is_approved, u.is_super_admin, u.is_tenant_super_admin,
                u.status, u.created_at, u.last_active_at, u.last_login_at, u.onboarding_completed, u.profile_type, u.organization_name,
                u.tenant_id, u.deleted_at, u.anonymized_at,
                t.name as tenant_name,
                COALESCE(u.balance, 0) as balance,
                (SELECT COUNT(*) FROM listings l WHERE l.user_id = u.id AND l.status = 'active') as listing_count
             FROM users u
             LEFT JOIN tenants t ON u.tenant_id = t.id
             WHERE {$where}
             ORDER BY {$sortColumn} {$order}
             LIMIT ? OFFSET ?",
            array_merge($params, [$limit, $offset])
        );

        $statusOf = fn (object $row): string => ($row->deleted_at ?? null) !== null || ($row->anonymized_at ?? null) !== null
            ? 'deleted'
            : $this->formatAdminUserStatus($row->status ?? null, $row->is_approved ?? null);

        $neverSignedIn = [];
        foreach ($users as $row) {
            if ($statusOf($row) === 'active' && $row->last_login_at === null) {
                $neverSignedIn[(int) $row->id] = (string) $row->email;
            }
        }
        $invitations = app(InvitationStates::class)->forNeverSignedIn($tenantId, $neverSignedIn);

        $formatted = array_map(function ($row) use ($statusOf, $invitations) {
            $status = $statusOf($row);

            return [
                'id' => (int) $row->id,
                'name' => trim($row->name),
                'first_name' => $row->first_name ?? '',
                'last_name' => $row->last_name ?? '',
                'email' => $row->email,
                'email_verified_at' => $row->email_verified_at ?? null,
                'avatar_url' => $row->avatar_url ?? null,
                'location' => $row->location ?? null,
                'role' => $row->role ?? 'member',
                'status' => $status,
                'is_super_admin' => (bool) ($row->is_super_admin ?? false),
                'is_tenant_super_admin' => (bool) ($row->is_tenant_super_admin ?? false),
                'balance' => (float) ($row->balance ?? 0),
                'listing_count' => (int) ($row->listing_count ?? 0),
                'profile_type' => $row->profile_type ?? 'individual',
                'tenant_id' => (int) $row->tenant_id,
                'tenant_name' => $row->tenant_name ?? 'Unknown',
                'has_2fa_enabled' => false,
                'created_at' => $row->created_at,
                'last_active_at' => $row->last_active_at ?? null,
                'last_login_at' => $row->last_login_at ?? null,
                // Null once they have signed in, or while they could not.
                'invitation' => $invitations[(int) $row->id] ?? null,
                'onboarding_completed' => (bool) ($row->onboarding_completed ?? false),
            ];
        }, $users);

        return $this->respondWithPaginatedCollection($formatted, $total, $page, $limit);
    }

    /** GET /api/v2/admin/users/{id} */
    public function show(int $id): JsonResponse
    {
        $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();

        $user = DB::selectOne(
            "SELECT u.id, u.first_name, u.last_name, u.email, u.avatar_url, u.location, u.bio, u.tagline, u.phone,
                    u.role, u.status, u.is_approved, u.is_super_admin, u.is_god, u.is_tenant_super_admin, u.balance, u.profile_type,
                    u.organization_name, u.created_at, u.last_active_at, u.last_login_at,
                    u.email_verified_at, u.is_verified, u.date_of_birth,
                    u.tenant_id, t.name as tenant_name
             FROM users u
             LEFT JOIN tenants t ON u.tenant_id = t.id
             WHERE u.id = ? AND u.tenant_id = ? AND (u.status IS NULL OR u.status <> 'delegate')",
            [$id, $tenantId]
        );

        if (!$user) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        $status = $this->formatAdminUserStatus($user->status ?? null, $user->is_approved ?? null);

        $badges = [];
        try {
            $badges = $this->adminBadgeList((int) $id, (int) $tenantId);
        } catch (\Throwable $e) { Log::warning('Stats query failed in ' . __METHOD__, ['error' => $e->getMessage()]); }

        $roles = [];
        try {
            $roleRows = DB::select(
                "SELECT r.name FROM user_roles ur JOIN roles r ON ur.role_id = r.id WHERE ur.user_id = ? AND ur.tenant_id = ?",
                [$id, $tenantId]
            );
            $roles = array_column(array_map(fn($r) => ['name' => $r->name], $roleRows), 'name');
        } catch (\Throwable $e) { Log::warning('Roles query failed in ' . __METHOD__, ['error' => $e->getMessage()]); }

        return $this->respondWithData([
            'id' => (int) $user->id,
            // Organisation accounts are identified by their trading name.
            'name' => UserDisplayName::resolve($user),
            'first_name' => $user->first_name ?? '',
            'last_name' => $user->last_name ?? '',
            'email' => $user->email,
            'avatar_url' => $user->avatar_url ?? null,
            'location' => $user->location ?? null,
            'bio' => $user->bio ?? null,
            'tagline' => $user->tagline ?? null,
            'phone' => $user->phone ?? null,
            'role' => $user->role ?? 'member',
            'status' => $status,
            'is_super_admin' => (bool) ($user->is_super_admin ?? false),
            'is_god' => (bool) ($user->is_god ?? false),
            'is_tenant_super_admin' => (bool) ($user->is_tenant_super_admin ?? false),
            'is_admin' => in_array($user->role ?? '', ['admin', 'tenant_admin']),
            'balance' => (float) ($user->balance ?? 0),
            'profile_type' => $user->profile_type ?? 'individual',
            'organization_name' => $user->organization_name ?? null,
            'tenant_id' => (int) $user->tenant_id,
            'tenant_name' => $user->tenant_name ?? 'Unknown',
            'badges' => $badges,
            'is_approved' => (bool) ($user->is_approved ?? false),
            'email_verified_at' => $user->email_verified_at ?? null,
            'is_verified' => (bool) ($user->is_verified ?? false),
            'insurance_status' => app(\App\Services\InsuranceCertificateService::class)->getMemberStatus($id),
            'created_at' => $user->created_at,
            'last_active_at' => $user->last_active_at ?? null,
            // As in the member list: null once they have signed in.
            'invitation' => $status === 'active' && $user->last_login_at === null
                ? app(InvitationStates::class)->forNeverSignedIn($tenantId, [$id => (string) $user->email])[$id]
                : null,
            'roles' => $roles,
        ]);
    }

    // =========================================================================
    // Update
    // =========================================================================

    /** PUT /api/v2/admin/users/{id} */
    public function update(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }
        $input = $this->getAllInput();

        // Profile edits may be delegated, but changing an account's identity,
        // role, or lifecycle state is a security mutation. A tenant admin must
        // never be able to redirect password recovery for a peer/higher-tier
        // administrator by replacing that account's email address.
        $requiresSecurityAuthorization = false;
        // `email_verified` vouches for the sign-in address, which "Sign in
        // with Google/Apple" trusts when it links an existing account, so it
        // is guarded exactly like changing the address.
        foreach (['email', 'role', 'status', 'email_verified'] as $securityField) {
            if (
                array_key_exists($securityField, $input)
                && !$this->canManageSecurityTarget($adminId, $user)
            ) {
                return $this->respondWithError(
                    'AUTH_INSUFFICIENT_PERMISSIONS',
                    __('api.insufficient_permissions'),
                    $securityField,
                    403
                );
            }
            $requiresSecurityAuthorization = $requiresSecurityAuthorization
                || array_key_exists($securityField, $input);
        }

        // SECURITY: brokers/coordinators may edit only non-privileged profile
        // fields. Role, status, email, profile type and organisation identity
        // stay admin-only so a broker can never escalate privileges, ban a
        // member, or change an identity via this endpoint. Admin-tier callers
        // retain full access. See tests/Laravel/Feature/Controllers/
        // BrokerUserActionsAuthorizationTest.php.
        if (!$this->callerIsAdminTier()) {
            $brokerReservedFields = ['role', 'status', 'email', 'email_verified', 'profile_type', 'organization_name'];
            foreach ($brokerReservedFields as $reserved) {
                if (array_key_exists($reserved, $input)) {
                    return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.broker_cannot_edit_field'), $reserved, 403);
                }
            }

            // F-058: a broker/coordinator may edit only accounts it outranks
            // (ordinary members) — never an administrator or a peer broker.
            // The hierarchy is re-checked under row locks at the write below.
            if (!$this->canManageSecurityTarget($adminId, $user)) {
                return $this->respondWithError(
                    'AUTH_INSUFFICIENT_PERMISSIONS',
                    __('api.insufficient_permissions'),
                    null,
                    403
                );
            }
            $requiresSecurityAuthorization = true;

            // F-058: an ID-verified member's legal name is locked (the same rule
            // UserService::updateProfile applies to the member's own edits).
            // Only an administrator may correct it.
            if ($this->changesVerifiedName($input, $user, $tenantId)) {
                return $this->respondWithError(
                    'AUTH_INSUFFICIENT_PERMISSIONS',
                    __('api.admin_user_verified_name_locked'),
                    'first_name',
                    403
                );
            }
        }

        // E-085: changing an account's role or sign-in email is a high-risk
        // action that needs a recently entered second factor. Forms resend the
        // unchanged values on every save, so only a real change asks.
        $changesRole = isset($input['role']) && is_string($input['role'])
            && strtolower(trim($input['role'])) !== strtolower((string) ($user['role'] ?? ''));
        $changesEmail = isset($input['email']) && is_string($input['email'])
            && strtolower(trim($input['email'])) !== strtolower((string) ($user['email'] ?? ''));
        if (($changesRole || $changesEmail)
            && !\App\Http\Middleware\RequireRecentSecondFactor::passes(request())) {
            return $this->respondWithError(
                \App\Http\Middleware\RequireRecentSecondFactor::ERROR_CODE,
                __('mfa.step_up_required'),
                'security_confirmation',
                403
            );
        }

        $updates = [];
        $params = [];
        $statusForNotification = null;

        // SECURITY: Restrict role values to prevent privilege escalation (SEC-007)
        $allowedRoles = ['member', 'admin', 'broker'];
        // tenant_admin has been merged into admin and is no longer an assignable
        // role. Tenant super-admin is granted via the dedicated toggle
        // (PUT /v2/admin/users/{id}/super-admin); super_admin/god via their own
        // endpoints. Reject all three as role-field assignment targets.
        if (isset($input['role']) && in_array($input['role'], ['tenant_admin', 'super_admin', 'god'], true)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.use_super_admin_endpoints'), 'role', 422);
        }

        $newRole = null;
        $fieldMap = ['first_name', 'last_name', 'email', 'role', 'location', 'phone', 'bio', 'tagline', 'organization_name'];
        foreach ($fieldMap as $field) {
            if (isset($input[$field])) {
                $value = is_string($input[$field]) ? trim($input[$field]) : $input[$field];
                if ($field === 'email' && !filter_var($value, FILTER_VALIDATE_EMAIL)) {
                    return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_email'), 'email', 422);
                }
                // SECURITY: Validate role against allowed values
                if ($field === 'role' && !in_array($value, $allowedRoles, true)) {
                    return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_role'), 'role', 422);
                }
                if ($field === 'role') {
                    $newRole = (string) $value;
                }
                if ($field === 'location') {
                    // A changed town is a new question for the background map
                    // lookup, which only looks at members with no position, so the
                    // old one goes too. MySQL evaluates SET left to right, so this
                    // must come BEFORE `location = ?` to compare with the old value.
                    foreach (['geocode_attempted_at', 'latitude', 'longitude'] as $column) {
                        $updates[] = "{$column} = IF(location <=> ?, {$column}, NULL)";
                        $params[] = $value;
                    }
                }
                $updates[] = "{$field} = ?";
                $params[] = $value;
            }
        }

        // F-399 / F-400: a demotion through this route must actually demote.
        // The grant paths write BOTH a boolean flag and a role — setSuperAdmin()
        // writes is_tenant_super_admin = 1 plus role = 'admin', and
        // AdminSuperController::userGrantGlobalSuperAdmin() writes
        // is_super_admin = 1 and promotes the role — but the whitelist above
        // carries `role` and no flag. Lowering `role` therefore used to leave
        // the flags set, and every gate reads the raw flag
        // (AdminTier::allows()/securityRank(), EnsureIsTenantSuperAdmin — the
        // impersonation gate — and App\Core\SuperPanelAccess). The panel showed
        // "member" and the audit log recorded the demotion while the account
        // kept community-wide impersonation and the cross-community panel.
        //
        // Only a role value that carries no admin authority clears the flags, so
        // an administrator editing an administrator's phone number, or a role
        // write that keeps the account at `admin`, is unaffected. `broker` and
        // `coordinator` are operational roles, not lesser admins — AdminTier
        // deliberately refuses them — so they clear the flags too.
        //
        // Authorisation is already covered: `role` is one of the security fields
        // checked at the top of this method, so canManageSecurityTarget() has
        // refused any caller that does not strictly outrank the target, and
        // lockManageableSecurityTarget() re-checks the same hierarchy under the
        // row lock around the UPDATE below. Because securityTier() derives the
        // target's rank from these very flags, a lower-ranked caller can never
        // reach the write that would strip them.
        //
        // is_god is deliberately NOT cleared here: no route anywhere clears it
        // (E-069 O-113), this route refuses `role = 'god'` so it could not
        // restore it, and securityTier() ranks a god at 4 whatever the role
        // says. Revoking god needs its own route and an owner decision.
        //
        // F-452: "present in the body" is not the same as "demoted". The super
        // panel's user form submits `role` on every save, loaded from the
        // record, so a save that only changed a phone number still sent
        // `role: 'member'` — and for an account granted through
        // TenantHierarchyService::assignTenantSuperAdmin() (the flag, no role)
        // that resubmitted, unchanged `member` silently revoked a network
        // administrator. The role must therefore have actually CHANGED.
        $nonAdminRoles = ['member', 'broker', 'coordinator'];
        $clearedAdminFlags = [];
        $roleDemoted = $newRole !== null && $newRole !== (string) ($user['role'] ?? 'member');
        if ($roleDemoted && in_array($newRole, $nonAdminRoles, true)) {
            foreach (['is_tenant_super_admin', 'is_super_admin', 'is_admin'] as $flag) {
                $updates[] = "{$flag} = 0";
                if (!empty($user[$flag])) {
                    $clearedAdminFlags[] = $flag;
                }
            }
        }

        if (isset($input['profile_type']) && in_array($input['profile_type'], ['individual', 'organisation'])) {
            $updates[] = 'profile_type = ?';
            $params[] = $input['profile_type'];
        }

        $approvingViaStatusChange = false;
        if (array_key_exists('status', $input)) {
            $newStatus = is_string($input['status']) ? trim($input['status']) : $input['status'];
            if (!in_array($newStatus, ['active', 'pending', 'suspended', 'banned'], true)) {
                return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_status'), 'status', 422);
            }
            $updates[] = 'status = ?';
            $params[] = $newStatus;
            $statusForNotification = $newStatus;
            if ($newStatus === 'active') {
                $updates[] = 'is_approved = 1';
                // Detect first-time approval via the generic update path (pending → active)
                // so we can grant welcome credits and send the approval email below.
                if (empty($user['is_approved'])) {
                    $approvingViaStatusChange = true;
                    // A first-time approval: refused like Approve while the door is shut.
                    $closed = $this->joiningClosedForWaitingSignUp($user, (int) $tenantId);
                    if ($closed !== null) {
                        return $closed;
                    }
                }
            } elseif ($newStatus === 'pending') {
                $updates[] = 'is_approved = 0';
            }
        }

        // Owner decision, 8 Oct 2026: an administrator may mark a member's email
        // confirmed. Only `true` does anything — there is no "unconfirm".
        $confirmEmail = array_key_exists('email_verified', $input)
            && filter_var($input['email_verified'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) === true;

        if (empty($updates) && !$confirmEmail) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.no_fields_to_update'), null, 422);
        }

        // Capture old status before the update for change detection
        $oldStatus = $this->formatAdminUserStatus($user['status'] ?? null, $user['is_approved'] ?? null);

        $params[] = $id;
        $params[] = $tenantId;

        $emailConfirmed = false;
        if ($requiresSecurityAuthorization) {
            $updated = DB::transaction(function () use ($adminId, $id, $tenantId, $updates, $params, $statusForNotification, $confirmEmail, &$emailConfirmed): bool {
                if ($this->lockManageableSecurityTarget($adminId, $id, $tenantId) === null) {
                    return false;
                }

                if ($updates !== []) {
                    try {
                        DB::update(
                            "UPDATE users SET " . implode(', ', $updates) . " WHERE id = ? AND tenant_id = ?",
                            $params
                        );
                    } catch (UniqueConstraintViolationException) {
                        // The address is the only value here that has to be unique,
                        // once per community. Throwing undoes the whole save.
                        throw new HttpResponseException(
                            $this->respondWithError('VALIDATION_ERROR', __('api.email_already_exists'), 'email', 422)
                        );
                    }
                }
                // F-117 / F-688: stop pushes to the member's devices immediately,
                // as suspend() and ban() do. A status change always takes this branch.
                if (in_array($statusForNotification, ['suspended', 'banned'], true)) {
                    app(TokenService::class)->forgetPushDestinations($id, $tenantId);
                }
                // The same rule as the member's own verification link, so a
                // pending self-serve member is not left stuck and an
                // identity-check hold is never released (F-572).
                if ($confirmEmail) {
                    $emailConfirmed = $this->emailConfirmation()->confirm($id, $tenantId);
                }
                return true;
            }, 3);
            if (!$updated) {
                return $this->respondWithError(
                    'AUTH_INSUFFICIENT_PERMISSIONS',
                    __('api.insufficient_permissions'),
                    null,
                    403
                );
            }
        } else {
            DB::update("UPDATE users SET " . implode(', ', $updates) . " WHERE id = ? AND tenant_id = ?", $params);
        }

        if ($statusForNotification !== null) {
            WithheldAuthor::forgetStoredAnswers($tenantId, $id);
        }

        ActivityLog::log($adminId, 'admin_update_user', "Updated user #{$id}");
        $this->auditLogService->logUserUpdated($adminId, $id, array_keys($input));

        // F-668: moving a member's sign-in address is how an account is taken
        // over (reset links follow the address), so it is recorded as its own
        // action, with both addresses as the other email audits here do, and
        // the member is told at the OLD address. email_verified_at is left as
        // it is: whether to clear it is open owner item O-064.
        if ($changesEmail) {
            $oldEmail = (string) ($user['email'] ?? '');
            $newEmail = trim((string) $input['email']);
            ActivityLog::log($adminId, 'admin_change_user_email', "Changed the sign-in email of user #{$id}");
            $this->auditLogService->logAdminAction('admin_change_user_email', $adminId, $id, [
                'old_email' => $oldEmail,
                'new_email' => $newEmail,
            ]);
            $this->sendEmailChangedByAdminEmail($user, $id);
        }

        if ($emailConfirmed) {
            $confirmedEmail = (string) DB::table('users')->where('id', $id)->where('tenant_id', $tenantId)->value('email');
            ActivityLog::log($adminId, 'admin_confirm_user_email', "Confirmed the email of user #{$id} ({$confirmedEmail})");
            $this->auditLogService->logAdminAction('confirm_user_email', $adminId, $id, [
                'email' => $confirmedEmail,
            ]);
        }

        // If this update is effectively an approval (pending → active), grant welcome credits
        // and send the approval welcome email — same as the dedicated /approve endpoint.
        if ($approvingViaStatusChange) {
            ActivityLog::log($adminId, 'admin_approve_user', "Approved user #{$id} ({$user['email']}) via status change");
            $this->auditLogService->logUserApproved($adminId, $id, $user['email']);
            $creditsAwarded = $this->grantWelcomeCredits($user, $adminId);
            $this->sendApprovalWelcomeEmail($user, $creditsAwarded);
            $this->sendApprovalInAppNotification($user, $creditsAwarded);
        }

        if (isset($input['role']) && ($user['role'] ?? 'member') !== $input['role']) {
            $this->auditLogService->logAdminRoleChanged($adminId, $id, $user['role'] ?? 'member', $input['role']);
        }

        // F-399 / F-400: record the flags the demotion actually revoked, so the
        // audit trail shows the loss of authority and not just the role string.
        if ($clearedAdminFlags !== []) {
            ActivityLog::log(
                $adminId,
                'admin_revoke_admin_flags',
                'Cleared ' . implode(', ', $clearedAdminFlags) . " for user #{$id} on demotion to '{$newRole}'"
            );
            $this->auditLogService->logAdminAction('revoke_admin_flags', $adminId, $id, [
                'cleared_flags' => $clearedAdminFlags,
                'new_role' => $newRole,
            ]);
        }

        // Notify user when status changes to suspended/banned via the generic update path
        // (The dedicated suspend()/ban() endpoints have their own richer notifications)
        if ($statusForNotification !== null && $statusForNotification !== $oldStatus) {
            try {
                $recipientLocale = $user['preferred_language'] ?? null;
                if ($statusForNotification === 'suspended') {
                    LocaleContext::withLocale($recipientLocale, function () use ($id) {
                        Notification::createNotification(
                            $id,
                            __('api_controllers_3.admin_bells.account_suspended'),
                            null,
                            'system',
                            true
                        );
                        \App\Services\NotificationDispatcher::fanOutPush((int) $id, 'system', __('api_controllers_3.admin_bells.account_suspended'), '/notifications');
                    });
                } elseif ($statusForNotification === 'banned') {
                    LocaleContext::withLocale($recipientLocale, function () use ($id) {
                        Notification::createNotification(
                            $id,
                            __('api_controllers_3.admin_bells.account_banned'),
                            null,
                            'system',
                            true
                        );
                        \App\Services\NotificationDispatcher::fanOutPush((int) $id, 'system', __('api_controllers_3.admin_bells.account_banned'), '/notifications');
                    });
                }
            } catch (\Throwable $e) {
                Log::warning("AdminUsersController::update status notification failed for user #{$id}: " . $e->getMessage());
            }
        }

        return $this->show($id);
    }

    private function formatAdminUserStatus(mixed $rawStatus, mixed $isApproved): string
    {
        $status = is_string($rawStatus) ? $rawStatus : '';
        if (in_array($status, ['banned', 'suspended'], true)) {
            return $status;
        }
        if ($status === 'pending' || !$isApproved) {
            return 'pending';
        }
        return 'active';
    }

    // =========================================================================
    // Create
    // =========================================================================

    /** POST /api/v2/admin/users */
    public function store(): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();

        $input = $this->getAllInput();

        $firstName = trim($input['first_name'] ?? '');
        $lastName = trim($input['last_name'] ?? '');
        $email = trim($input['email'] ?? '');
        $password = $input['password'] ?? '';
        $sendWelcomeEmail = !empty($input['send_welcome_email']);
        $role = $input['role'] ?? 'member';
        $location = trim($input['location'] ?? '');
        // An admin can already switch an existing account to an organisation via
        // the user-edit screen, so creation accepts the same two fields rather
        // than forcing a create-then-edit round trip that leaves `users.name`
        // holding the contact person in between.
        $profileType = $input['profile_type'] ?? 'individual';
        $organizationName = trim((string) ($input['organization_name'] ?? ''));

        // SECURITY: Restrict role to prevent privilege escalation via user creation (SEC-009)
        $allowedRoles = ['member', 'admin', 'broker'];
        // tenant_admin is no longer assignable (merged into admin); tenant
        // super-admin is granted post-creation via the dedicated super-admin toggle.
        if (!in_array($role, $allowedRoles, true)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.invalid_role_allowed', ['roles' => implode(', ', $allowedRoles)]), 'role', 422);
        }

        // An emailed invitation must never leave an administrator-chosen or
        // reusable password on the account. The recipient sets their own via
        // the same one-hour, single-use reset flow used for recovery.
        if ($sendWelcomeEmail || empty($password)) {
            $password = bin2hex(random_bytes(32));
        }

        // Validation
        $errors = [];
        if (empty($firstName)) {
            $errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.first_name_required'), 'field' => 'first_name'];
        }
        if (empty($lastName)) {
            $errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.last_name_required'), 'field' => 'last_name'];
        }
        if (empty($email) || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            $errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.valid_email_required'), 'field' => 'email'];
        }
        if (strlen($password) < 8) {
            $errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.password_min_length'), 'field' => 'password'];
        }
        if (!in_array($profileType, ['individual', UserDisplayName::ORGANISATION], true)) {
            $errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.invalid_profile_type'), 'field' => 'profile_type'];
        }
        if ($profileType === UserDisplayName::ORGANISATION && $organizationName === '') {
            $errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.organization_name_required'), 'field' => 'organization_name'];
        }

        if (!empty($errors)) {
            return $this->respondWithErrors($errors, 422);
        }

        // Check duplicate email. E-145 authz-01 / F-659: findByEmail() only sees
        // accounts this community can reach; an address used anywhere else is
        // caught by createWithTenant() below and gets this SAME answer, so the
        // response never says whether, or what kind of, account exists in a
        // community this administrator cannot see.
        $existing = User::findByEmail($email);
        if ($existing) {
            return $this->emailUnavailableForNewMember();
        }

        // E-062 F-278: approved immediately, but held for the community's
        // identity check when it requires one, unless the admin attests it.
        // Refused while "stop new members joining" has shut the door.
        try {
            $admission = \App\Services\Identity\AdminCreatedAccountAdmission::decide(
                $tenantId,
                \App\Services\Identity\AdminCreatedAccountAdmission::attestationFromInput($input)
            );
        } catch (JoiningClosed $closed) {
            return $this->respondWithError(JoiningGate::CODE, $closed->adminMessage(), null, 403);
        }

        // Create user via createWithTenant (direct DB insert, not Eloquent::create)
        $newUserId = User::createWithTenant([
            'first_name' => $firstName,
            'last_name' => $lastName,
            'email' => $email,
            'password' => $password,
            'location' => $location ?: null,
            'role' => $role,
            'is_approved' => $admission['columns']['is_approved'],
            'status' => $admission['columns']['status'],
            'profile_type' => $profileType,
            'organization_name' => $organizationName ?: null,
        ], $tenantId);

        if (!$newUserId) {
            // createWithTenant() refuses only an address already used by an
            // account in any community; answer exactly as for one used here.
            return $this->emailUnavailableForNewMember();
        }

        ActivityLog::log($adminId, 'admin_create_user', "Created user: {$email}");
        $this->auditLogService->logUserCreated($adminId, $newUserId, $email);
        \App\Services\Identity\AdminCreatedAccountAdmission::afterCreate(
            $admission,
            $tenantId,
            (int) $newUserId,
            $adminId,
            \App\Services\Identity\AdminCreatedAccountAdmission::SOURCE_ADMIN_CREATE
        );

        // An administrator who sets the password themselves is vouching for the
        // address (owner decision, 8 Oct 2026), so the member is not then asked
        // to confirm it. An invited member confirms it by using the emailed
        // set-password link instead (PasswordResetController) — that proves the
        // inbox is theirs, and a mistyped address is never marked confirmed.
        if (!$sendWelcomeEmail) {
            $this->emailConfirmation()->recordAdminVouched((int) $newUserId, $tenantId);
        }

        // Admin-created accounts are approved immediately and never pass through
        // the approval flow (an identity check, where required, is separate —
        // F-278), so grant the tenant-configured starting balance
        // here (wallet.starting_balance / legacy general.welcome_credits).
        // Idempotent and non-fatal — a wallet failure must never fail creation.
        try {
            StartingBalanceService::applyToNewUser((int) $newUserId);
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Starting balance grant failed for admin-created user #{$newUserId}: " . $e->getMessage());
        }

        // Record GDPR consents (admin-created accounts)
        try {
            $consentText = "Account created by administrator. User agrees to Terms of Service and Privacy Policy upon first login.";
            $consentVersion = '1.0';
            $gdprService = $this->gdprServiceForCurrentTenant();
            $gdprService->recordConsent($newUserId, 'terms_of_service', true, $consentText, $consentVersion);
            $gdprService->recordConsent($newUserId, 'privacy_policy', true, $consentText, $consentVersion);
        } catch (\Throwable $e) {
            Log::warning('[AdminUsers] GDPR consent recording failed for admin-created user: ' . $e->getMessage());
        }

        // Send welcome email if requested, in the new member's language: the
        // community's own (User::createWithTenant), since nobody has asked them.
        // Locale-switch to the new user's row so later preference changes flow
        // through automatically via findById.
        $welcomeEmailSent = false;
        if ($sendWelcomeEmail) {
            try {
                $newUser = User::findById($newUserId, true);
                // A 7-day account invitation, not a 1-hour reset link: the new
                // member did not ask for it (owner decision, 8 Oct 2026).
                $invitationToken = app(PasswordResetTokens::class)->issueInvitation($email, $tenantId);
                LocaleContext::withLocale($newUser['preferred_language'] ?? null, function () use ($email, $invitationToken, $tenantId) {
                    $tenant = TenantContext::get();
                    $tenantName = $tenant['name'] ?? 'Project NEXUS';
                    $setPasswordLink = TenantContext::getFrontendUrl() . TenantContext::getSlugPrefix()
                        . '/password/reset?token=' . $invitationToken;

                    $html = EmailTemplateBuilder::make()
                        ->title(__('emails_misc.admin_actions.welcome_created_title'))
                        ->previewText(__('emails_misc.admin_actions.welcome_created_preview'))
                        ->salutation(__('emails_misc.admin_actions.welcome_created_greeting', ['community' => $tenantName]))
                        ->paragraph(__('emails_misc.admin_actions.welcome_created_body_intro', ['community' => $tenantName]))
                        ->infoCard([
                            __('emails_misc.admin_actions.welcome_created_info_email')    => $email,
                        ])
                        ->paragraph(__('emails.account_invitation.expiry', ['days' => PasswordResetTokens::INVITATION_TTL_DAYS]))
                        ->button(__('emails.account_invitation.cta'), $setPasswordLink)
                        ->render();

                    if (!EmailDispatchService::sendRaw($email, __('emails_misc.admin_actions.welcome_created_subject', ['community' => $tenantName]), $html, null, null, null, 'admin_welcome', ['tenant_id' => $tenantId])) {
                        throw new \RuntimeException('Account invitation email dispatch failed.');
                    }
                });
                $welcomeEmailSent = true;
            } catch (\Throwable $e) {
                if (isset($invitationToken)) {
                    app(PasswordResetTokens::class)->revoke($email, $tenantId, $invitationToken);
                }
                Log::warning('[AdminUsers] Welcome email failed for admin-created user: ' . $e->getMessage());
            }
        }

        return $this->respondWithData([
            'id' => $newUserId,
            'name' => UserDisplayName::forStorage($profileType, $organizationName, $firstName, $lastName),
            'email' => $email,
            'role' => $role,
            'status' => $admission['columns']['status'],
            'identity_check_required' => $admission['held'],
            'welcome_email_sent' => $welcomeEmailSent,
        ], null, 201);
    }

    // =========================================================================
    // Approve
    // =========================================================================

    /** POST /api/v2/admin/users/{id}/approve */
    /**
     * POST /api/v2/admin/users/{id}/reject
     *
     * Reject a PENDING registration, with a mandatory reason.
     *
     * 🔴 There was no way to do this. A community could approve, suspend, ban or
     * hard-delete a pending applicant and nothing else — so in practice a
     * registration was declined by leaving it pending forever, invisibly and
     * unreasoned, or by banning someone who had never been a member. `users` had no
     * `rejection_reason` column at all, so even suspension and ban reasons survived
     * only as free text inside an audit blob.
     *
     * Modelled on ListingModerationService::reject(), which has enforced a non-empty
     * reason at the service layer for years. The reason is stored on the row (not
     * only in a log), the actor and time are recorded, and the applicant is told —
     * in their own language — so a decision is never silently absorbed.
     *
     * Deliberately reversible: `approve()` clears the rejection, so a community can
     * change its mind without the applicant having to register again.
     */
    public function reject(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();

        $reason = trim((string) $this->input('reason', ''));
        if ($reason === '') {
            return $this->respondWithError('VALIDATION_ERROR', __('api.reason_required'), 'reason');
        }

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }
        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        $outcome = DB::transaction(function () use ($adminId, $id, $tenantId, $reason): array {
            $target = $this->lockManageableSecurityTarget($adminId, $id, $tenantId);
            if ($target === null) {
                return ['status' => 'denied'];
            }

            // Only a pending applicant can be rejected. An already-approved member
            // is suspended or banned instead — those are different decisions with
            // different consequences, and conflating them would let "reject" be used
            // to quietly remove an active member.
            if (!empty($target['is_approved']) || (string) ($target['status'] ?? '') !== 'pending') {
                return ['status' => 'not_pending'];
            }

            DB::update(
                "UPDATE users
                    SET status = 'rejected',
                        is_approved = 0,
                        rejection_reason = ?,
                        rejected_at = NOW(),
                        rejected_by = ?,
                        updated_at = NOW()
                  WHERE id = ? AND tenant_id = ?",
                [mb_substr($reason, 0, 500), $adminId, $id, $tenantId]
            );

            return ['status' => 'rejected', 'user' => $target];
        }, 3);

        if (($outcome['status'] ?? null) === 'denied') {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }
        if (($outcome['status'] ?? null) === 'not_pending') {
            return $this->respondWithError('INVALID_STATUS', __('api.invalid_status'), null, 400);
        }

        $target = $outcome['user'];

        ActivityLog::log($adminId, 'admin_reject_user', "Rejected user #{$id} ({$target['email']}): {$reason}");
        $this->auditLogService->logAction(
            $tenantId,
            'member_registration_rejected',
            $adminId,
            ['reason' => $reason, 'email' => $target['email'] ?? null],
            null,
            $id,
        );

        // Tell the applicant, in their own language. A rejection the person never
        // hears about is indistinguishable from being ignored.
        //
        // NB: pass the locale STRING, not the row. withLocale() accepts
        // string|object|null — handing it the array from findById()/the locked
        // target raises a TypeError which the catch below would swallow, silently
        // losing the notification. `preferred_language` comes from
        // User::findByIdSelectColumns(), which includes it precisely so
        // notification paths can honour the recipient's language.
        try {
            LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($id, $reason) {
                Notification::createNotification(
                    $id,
                    __('api_controllers_2.registration.rejected_notice', ['reason' => $reason]),
                    '/contact',
                    'system',
                );
            });
        } catch (\Throwable $e) {
            Log::warning('Failed to notify rejected applicant', ['user_id' => $id, 'error' => $e->getMessage()]);
        }

        return $this->respondWithData(['rejected' => true, 'id' => $id]);
    }

    public function approve(int $id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }
        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        $closed = $this->joiningClosedForWaitingSignUp($user, (int) $tenantId);
        if ($closed !== null) {
            return $closed;
        }

        $approval = DB::transaction(function () use ($adminId, $id, $tenantId): array {
            $target = $this->lockManageableSecurityTarget($adminId, $id, $tenantId);
            if ($target === null || $this->brokerMayNotAdmit($target, $tenantId)) {
                return ['status' => 'denied'];
            }

            // Idempotency: prevent double-approval (and double welcome credits).
            // Still lift a leftover pending status from the pre-fix path.
            if (!empty($target['is_approved'])) {
                $this->activatePendingStatus($id, $tenantId);
                return ['status' => 'already_approved', 'user' => $target];
            }

            User::updateAdminFields($id, [
                'role' => $target['role'] ?? 'member',
                'is_approved' => 1,
                'tenant_id' => $tenantId,
            ]);
            // Approving clears any earlier rejection, so a community can change its
            // mind without the applicant having to register again. Also lifts a
            // 'rejected' status, which activatePendingStatus() only handles for
            // 'pending'.
            DB::update(
                "UPDATE users
                    SET rejection_reason = NULL, rejected_at = NULL, rejected_by = NULL,
                        status = CASE WHEN status = 'rejected' THEN 'active' ELSE status END,
                        updated_at = NOW()
                  WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );
            $this->activatePendingStatus($id, $tenantId);
            return ['status' => 'approved', 'user' => $target];
        }, 3);
        if (($approval['status'] ?? null) === 'denied') {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }
        if (($approval['status'] ?? null) === 'already_approved') {
            return $this->respondWithData(['approved' => true, 'id' => $id, 'already_approved' => true]);
        }
        $user = $approval['user'];

        ActivityLog::log($adminId, 'admin_approve_user', "Approved user #{$id} ({$user['email']})");
        $this->auditLogService->logUserApproved($adminId, $id, $user['email']);

        // Grant welcome credits + send combined welcome email + in-app notification
        $creditsAwarded = $this->grantWelcomeCredits($user, $adminId);
        $emailSent = $this->sendApprovalWelcomeEmail($user, $creditsAwarded);
        $this->sendApprovalInAppNotification($user, $creditsAwarded);

        return $this->respondWithData([
            'approved' => true,
            'id' => $id,
            'email_sent' => $emailSent,
            'welcome_credits' => $creditsAwarded,
        ]);
    }

    /**
     * "Stop new members joining" for the three ways an admin can let a waiting
     * sign-up in (approve, a status change to active, reactivate): the 403
     * while the door is shut, else null. Only for a person who was never
     * approved: someone approved before has already joined, so suspending and
     * reactivating them, or editing their status, stays open on purpose.
     *
     * @param array<string, mixed> $user
     */
    private function joiningClosedForWaitingSignUp(array $user, int $tenantId): ?JsonResponse
    {
        if (!empty($user['is_approved'])) {
            return null;
        }

        $closedBy = JoiningGate::closedBy($tenantId);

        return $closedBy === null
            ? null
            : $this->respondWithError(JoiningGate::CODE, JoiningGate::adminMessage($closedBy, $tenantId), null, 403);
    }

    /**
     * Approval must also lift a registration-pending status: the login gate
     * rejects status='pending' before it ever reads is_approved, so setting
     * is_approved alone sends the welcome email while leaving the member
     * locked out.
     */
    private function activatePendingStatus(int $userId, int $tenantId): void
    {
        DB::update(
            "UPDATE users SET status = 'active' WHERE id = ? AND tenant_id = ? AND LOWER(TRIM(status)) = 'pending'",
            [$userId, $tenantId]
        );
    }

    /**
     * F-277: releasing an account that identity verification is holding is an
     * admin-tier decision (AdminTier). A broker/coordinator is deliberately
     * not an admin, so it may clear the ordinary approval queue and lift an
     * ordinary suspension, but not admit a member the community's identity
     * policy is holding.
     *
     * An account is being admitted when it is unapproved or still pending. It
     * is held for identity when its own verification is unfinished or refused,
     * or when the community requires identity verification and the member has
     * not passed it.
     *
     * @param array<string,mixed> $target the (locked) users row
     */
    private function brokerMayNotAdmit(array $target, int $tenantId): bool
    {
        if ($this->callerIsAdminTier()) {
            return false;
        }

        $status = strtolower(trim((string) ($target['status'] ?? '')));
        if (!empty($target['is_approved']) && $status !== 'pending') {
            return false;
        }

        $verification = strtolower(trim((string) ($target['verification_status'] ?? 'none')));
        if ($verification === 'passed') {
            return false;
        }
        if (in_array($verification, ['pending', 'failed', 'expired'], true)) {
            return true;
        }

        $mode = (string) (RegistrationPolicyService::getEffectivePolicy($tenantId)['registration_mode'] ?? '');

        return in_array($mode, ['verified_identity', 'government_id'], true);
    }

    // =========================================================================
    // Status Changes
    // =========================================================================

    /** POST /api/v2/admin/users/{id}/suspend */
    public function suspend($id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        if ($id === $adminId) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.cannot_suspend_own_account'), null, 403);
        }

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        // F-250 (residual of F-169): overwriting `banned` with `suspended` turns an
        // admin's ban into a broker-reversible suspension, so a caller who may not
        // lift a ban (below admin tier, the F-169 rule in reactivate()) may not
        // change a banned account's status here either. Re-checked under the lock.
        $callerIsAdmin = $this->callerIsAdminTier();
        if (($user['status'] ?? '') === 'banned' && !$callerIsAdmin) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        $reason = $this->input('reason', __('svc_notifications.suspended_by_admin'));

        $lockedUser = DB::transaction(function () use ($adminId, $id, $tenantId, $callerIsAdmin): ?array {
            $target = $this->lockManageableSecurityTarget($adminId, $id, $tenantId);
            if ($target === null) {
                return null;
            }
            if (($target['status'] ?? '') === 'banned' && !$callerIsAdmin) {
                return null;
            }
            DB::update("UPDATE users SET status = 'suspended' WHERE id = ? AND tenant_id = ?", [$id, $tenantId]);
            // F-117: stop pushes to the member's devices immediately.
            app(TokenService::class)->forgetPushDestinations($id, $tenantId);
            return $target;
        }, 3);
        if ($lockedUser === null) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }
        $user = $lockedUser;
        WithheldAuthor::forgetStoredAnswers($tenantId, $id);

        ActivityLog::log($adminId, 'admin_suspend_user', "Suspended user #{$id}: {$reason}");
        $this->auditLogService->logUserSuspended($adminId, $id, $reason);

        $this->notifySuspendedUser($user, $id);

        return $this->respondWithData(['suspended' => true, 'id' => $id]);
    }

    /** POST /api/v2/admin/users/{id}/ban */
    public function ban($id): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        if ($id === $adminId) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.cannot_ban_own_account'), null, 403);
        }

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        $reason = $this->input('reason', __('svc_notifications.banned_by_admin'));

        $lockedUser = DB::transaction(function () use ($adminId, $id, $tenantId): ?array {
            $target = $this->lockManageableSecurityTarget($adminId, $id, $tenantId);
            if ($target === null) {
                return null;
            }
            DB::update("UPDATE users SET status = 'banned' WHERE id = ? AND tenant_id = ?", [$id, $tenantId]);
            // F-117: stop pushes to the member's devices immediately.
            app(TokenService::class)->forgetPushDestinations($id, $tenantId);
            return $target;
        }, 3);
        if ($lockedUser === null) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }
        $user = $lockedUser;
        WithheldAuthor::forgetStoredAnswers($tenantId, $id);

        ActivityLog::log($adminId, 'admin_ban_user', "Banned user #{$id}: {$reason}");
        $this->auditLogService->logUserBanned($adminId, $id, $reason);

        // Notify the banned user (email only — they can't log in at all)
        try {
            LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user, $id) {
                $tenant = $this->resolveUserTenant($user);
                $firstName = htmlspecialchars($user['first_name'] ?? __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
                $tenantName = $tenant['name'];

                $html = EmailTemplateBuilder::make()
                    ->theme('danger')
                    ->salutation(__('emails_misc.admin_actions.ban_greeting', ['name' => $firstName]))
                    ->paragraph(__('emails_misc.admin_actions.ban_body', ['community' => $tenantName]))
                    ->paragraph(__('emails_misc.admin_actions.ban_help'))
                    ->render();

                if (!EmailDispatchService::sendRaw(
                    $user['email'],
                    __('emails_misc.admin_actions.ban_subject', ['community' => $tenantName]),
                    $html,
                    null,
                    null,
                    null,
                    'admin_user_status',
                    ['tenant_id' => $tenant['tenant_id']]
                )) {
                    Log::warning("[AdminUsers] Ban email send returned false for user #{$id}");
                }
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to send ban email to user #{$id}: " . $e->getMessage());
        }

        return $this->respondWithData(['banned' => true, 'id' => $id]);
    }

    /** POST /api/v2/admin/users/{id}/reactivate */
    public function reactivate($id): JsonResponse
    {
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }
        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        // F-169: reactivating a BANNED account overturns an explicit exclusion, so it
        // must be an admin-rank decision. A broker/coordinator can still lift an
        // ordinary suspension (its prior behaviour) but not reverse a ban set by an
        // admin. Checked here for a fast, specific refusal and again under the lock
        // below so a concurrent ban cannot be undone in the same instant.
        $callerIsAdmin = $this->callerIsAdminTier();
        if (($user['status'] ?? '') === 'banned' && !$callerIsAdmin) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        // Reactivate also approves: for a never-approved sign-up it is an
        // approval, and refused like Approve while the door is shut.
        $closed = $this->joiningClosedForWaitingSignUp($user, $tenantId);
        if ($closed !== null) {
            return $closed;
        }

        $lockedUser = DB::transaction(function () use ($adminId, $id, $tenantId, $callerIsAdmin): ?array {
            $target = $this->lockManageableSecurityTarget($adminId, $id, $tenantId);
            if ($target === null) {
                return null;
            }
            if (($target['status'] ?? '') === 'banned' && !$callerIsAdmin) {
                return null;
            }
            // F-277: reactivate also approves, so it must not become a broker's
            // way round an identity-verification hold.
            if ($this->brokerMayNotAdmit($target, $tenantId)) {
                return null;
            }
            DB::update("UPDATE users SET status = 'active', is_approved = 1 WHERE id = ? AND tenant_id = ?", [$id, $tenantId]);
            return $target;
        }, 3);
        if ($lockedUser === null) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }
        $user = $lockedUser;
        WithheldAuthor::forgetStoredAnswers($tenantId, $id);

        ActivityLog::log($adminId, 'admin_reactivate_user', "Reactivated user #{$id} ({$user['email']})");
        $this->auditLogService->logUserReactivated($adminId, $id, $user['status'] ?? 'unknown');

        // Notify the reactivated user (email + in-app)
        $emailSent = $this->sendReactivationNotificationEmail($user);
        $this->sendReactivationInAppNotification($user);

        return $this->respondWithData(['reactivated' => true, 'id' => $id, 'email_sent' => $emailSent]);
    }

    // =========================================================================
    // Delete
    // =========================================================================

    /** DELETE /api/v2/admin/users/{id} */
    public function destroy($id): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        if ($id === $adminId) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.cannot_delete_own_account'), null, 403);
        }

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        // There is always at least one platform team member (owner, 17 Nov
        // 2026). The database refuses the deletion itself; asked here first,
        // BEFORE the "your account was deleted" email below is sent.
        if (\App\Support\Authorization\PlatformTeam::isLastMember($id)) {
            return $this->respondWithError(
                \App\Support\Authorization\PlatformTeam::LAST_MEMBER_CODE,
                __('api.platform_team_last_member'),
                null,
                422
            );
        }

        // Send deletion email BEFORE the actual deletion (user record must still exist)
        try {
            LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user, $id) {
                $tenant = $this->resolveUserTenant($user);
                $firstName = htmlspecialchars($user['first_name'] ?? __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
                $tenantName = $tenant['name'];

                $html = EmailTemplateBuilder::make()
                    ->theme('warning')
                    ->salutation(__('emails_misc.admin_actions.deletion_greeting', ['name' => $firstName]))
                    ->paragraph(__('emails_misc.admin_actions.deletion_body', ['community' => $tenantName]))
                    ->paragraph(__('emails_misc.admin_actions.deletion_help'))
                    ->render();

                if (!EmailDispatchService::sendRaw(
                    $user['email'],
                    __('emails_misc.admin_actions.deletion_subject', ['community' => $tenantName]),
                    $html,
                    null,
                    null,
                    null,
                    'admin_user_status',
                    ['tenant_id' => $tenant['tenant_id']]
                )) {
                    Log::warning("[AdminUsers] Deletion email send returned false for user #{$id}");
                }
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to send deletion email to user #{$id}: " . $e->getMessage());
        }

        // Route through GDPR erasure instead of a raw DELETE. A hard delete
        // orphaned every child table that lacks an ON DELETE cascade — safeguarding
        // incidents, wellbeing/mood records, guardian consents, accessibility needs,
        // reviews, donations (donor PII), org memberships — and left uploaded
        // credential/expense-receipt files on disk. executeAccountDeletion
        // anonymises the users row in place (status='inactive', PII wiped) and
        // performs the full cross-module PII + file cleanup, so an admin "delete"
        // now leaves no orphaned personal data behind.
        $adminEmail = $user['email'];
        try {
            $erased = DB::transaction(function () use ($adminId, $id, $tenantId): bool {
                if ($this->lockManageableSecurityTarget($adminId, $id, $tenantId) === null) {
                    return false;
                }
                (new \App\Services\Enterprise\GdprService($tenantId))->executeAccountDeletion($id, $adminId);
                return true;
            }, 3);
            if (!$erased) {
                return $this->respondWithError(
                    'AUTH_INSUFFICIENT_PERMISSIONS',
                    __('api.insufficient_permissions'),
                    null,
                    403
                );
            }
        } catch (\Throwable $e) {
            Log::error("[AdminUsers] GDPR erasure failed for user #{$id}: " . $e->getMessage());
            return $this->respondWithError('SERVER_ERROR', __('api.delete_failed', ['resource' => 'User']), null, 500);
        }

        ActivityLog::log($adminId, 'admin_delete_user', "Erased user #{$id} ({$adminEmail})");
        $this->auditLogService->logUserDeleted($adminId, $id, $adminEmail);

        return $this->respondWithData(['deleted' => true, 'id' => $id]);
    }

    // =========================================================================
    // 2FA, Badges, Password, Consents
    // =========================================================================

    /** POST /api/v2/admin/users/{id}/reset-2fa */
    public function reset2fa($id): JsonResponse
    {
        // broker-or-admin: brokers help members who are locked out of 2FA.
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }
        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        $reason = $this->input('reason', '');
        if (!is_string($reason) || mb_strlen(trim($reason)) < 10 || mb_strlen($reason) > 500) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.validation_failed'), 'reason', 422);
        }
        // The route's step-up middleware already asked for a fresh second
        // factor (E-085); re-checked here and again under the target lock.
        if (!\App\Http\Middleware\RequireRecentSecondFactor::passes(request(), 300)) {
            return $this->respondWithError(
                \App\Http\Middleware\RequireRecentSecondFactor::ERROR_CODE,
                __('mfa.step_up_required'),
                'security_confirmation',
                403
            );
        }

        try {
            $reset = DB::transaction(function () use ($adminId, $id, $tenantId, $reason): bool {
                if ($this->lockManageableSecurityTarget($adminId, $id, $tenantId) === null) {
                    return false;
                }
                $proof = app(TokenService::class)->validateToken((string) request()->bearerToken(), true);
                if (!$proof || (int) ($proof['user_id'] ?? 0) !== $adminId
                    || !empty($proof['impersonated_by'])
                    || !app(\App\Services\TwoFactorPolicy::class)->satisfied($proof)
                    || !\App\Http\Middleware\RequireRecentSecondFactor::passes(request(), 300)) {
                    return false;
                }
                DB::table('totp_admin_overrides')->insert([
                    'user_id' => $id, 'admin_id' => $adminId, 'tenant_id' => $tenantId,
                    'action_type' => 'reset', 'reason' => trim($reason),
                    'ip_address' => request()->ip(), 'user_agent' => request()->userAgent(),
                ]);
                DB::delete("DELETE FROM user_totp_settings WHERE user_id = ? AND tenant_id = ?", [$id, $tenantId]);
                DB::delete("DELETE FROM user_backup_codes WHERE user_id = ? AND tenant_id = ?", [$id, $tenantId]);
                DB::update("UPDATE users SET totp_enabled = 0, totp_setup_required = 1 WHERE id = ? AND tenant_id = ?", [$id, $tenantId]);
                DB::update("UPDATE user_trusted_devices SET is_revoked = 1, revoked_at = NOW(), revoked_reason = 'admin_reset' WHERE user_id = ? AND tenant_id = ?", [$id, $tenantId]);
                if (app(TokenService::class)->revokeAllTokensForUser($id, 'admin_reset_2fa') < 1) {
                    throw new \RuntimeException('Unable to revoke sessions after two-factor reset.');
                }
                return true;
            }, 3);
            if (!$reset) {
                return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
            }
        } catch (\Throwable $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => '2FA']), null, 500);
        }

        ActivityLog::log($adminId, 'admin_reset_2fa', "Reset 2FA for user #{$id}: {$reason}");
        $this->auditLogService->log2faReset($adminId, $id, $reason);

        // Notify the user (bell + email — security-critical action)
        $recipientLocale = $user['preferred_language'] ?? null;
        try {
            LocaleContext::withLocale($recipientLocale, function () use ($id) {
                Notification::createNotification(
                    $id,
                    __('emails_misc.admin_actions.reset_2fa_bell'),
                    '/settings?tab=security',
                    'security',
                    true
                );
                \App\Services\NotificationDispatcher::fanOutPush((int) $id, 'security', __('emails_misc.admin_actions.reset_2fa_bell'), '/settings/security');
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to create 2FA reset bell notification for user #{$id}: " . $e->getMessage());
        }

        $this->sendTwoFactorResetEmail($user, $id);

        return $this->respondWithData(['reset' => true, 'id' => $id]);
    }

    /**
     * Email a member that an administrator reset their two-factor sign-in.
     * Never throws: a failed email must not undo the reset.
     *
     * @param array<string,mixed> $user User record from the database
     */
    private function sendTwoFactorResetEmail(array $user, int $id): void
    {
        $recipientLocale = $user['preferred_language'] ?? null;
        try {
            // Render INSIDE the member's community: the template footer reads
            // TenantContext, so a manager acting from a community above would
            // otherwise send buttons for the member's community and a footer
            // link to its own (email-links audit, 2026-10-14, F7b).
            $tenant = $this->resolveUserTenant($user);
            TenantContext::runForTenant($tenant['tenant_id'], function () use ($user, $id, $tenant, $recipientLocale): void {
            LocaleContext::withLocale($recipientLocale, function () use ($user, $id, $tenant) {
                $firstName = htmlspecialchars($user['first_name'] ?? __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
                $tenantName = $tenant['name'];
                $loginUrl = $tenant['frontend_url'] . $tenant['slug_prefix'] . '/login';

                $html = EmailTemplateBuilder::make()
                    ->theme('warning')
                    ->title(__('emails_misc.admin_actions.reset_2fa_title'))
                    ->previewText(__('emails_misc.admin_actions.reset_2fa_preview'))
                    ->salutation(__('emails_misc.admin_actions.reset_2fa_greeting', ['name' => $firstName]))
                    ->paragraph(__('emails_misc.admin_actions.reset_2fa_body', ['community' => $tenantName]))
                    ->paragraph(__('emails_misc.admin_actions.reset_2fa_body_reenable'))
                    ->paragraph(__('emails_misc.admin_actions.reset_2fa_body_contact'))
                    ->button(__('emails_misc.admin_actions.reset_2fa_cta'), $loginUrl)
                    ->render();

                if (!EmailDispatchService::sendRaw(
                    $user['email'],
                    __('emails_misc.admin_actions.reset_2fa_subject', ['community' => $tenantName]),
                    $html,
                    null,
                    null,
                    null,
                    'security_alert',
                    ['tenant_id' => $tenant['tenant_id']]
                )) {
                    Log::warning("[AdminUsers] 2FA reset email send returned false for user #{$id}");
                }
            });
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to send 2FA reset email to user #{$id}: " . $e->getMessage());
        }
    }

    /** POST /api/v2/admin/users/{id}/badges */
    public function addBadge($id): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        $badgeSlug = trim($this->input('badge_slug', ''));
        if (empty($badgeSlug)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.badge_slug_required'), 'badge_slug', 422);
        }

        // F-310: refuse a key the award path cannot resolve, instead of
        // reporting (and notifying the member about) an award that never happens.
        if ($this->gamificationService->getBadgeByKey($badgeSlug) === null) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.badge_slug_invalid'), 'badge_slug', 422);
        }

        try {
            // awardBadge() notifies the member itself (bell, push, email) in
            // their own language, and only when the badge is newly granted.
            $awarded = $this->gamificationService->awardBadgeByKey($id, $badgeSlug);
            if ($awarded) {
                ActivityLog::log($adminId, 'admin_award_badge', "Awarded badge '{$badgeSlug}' to user #{$id}");
            }

            return $this->respondWithData(
                ['awarded' => $awarded, 'user_id' => $id, 'badge_slug' => $badgeSlug],
                null,
                $awarded ? 201 : 200
            );
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[AdminUsers] Failed to award badge to user #{$id}: " . $e->getMessage());
            return $this->respondWithError('SERVER_ERROR', __('api.create_failed', ['resource' => 'badge award']), null, 500);
        }
    }

    /** DELETE /api/v2/admin/users/{id}/badges/{badgeId} */
    public function removeBadge($id, $badgeId): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;
        $badgeId = (int) $badgeId;

        $badge = DB::selectOne(
            "SELECT * FROM user_badges WHERE id = ? AND user_id = ? AND tenant_id = ?",
            [$badgeId, $id, $tenantId]
        );

        if (!$badge) {
            return $this->respondWithError('NOT_FOUND', __('api.badge_not_found'), null, 404);
        }

        DB::delete("DELETE FROM user_badges WHERE id = ? AND user_id = ? AND tenant_id = ?", [$badgeId, $id, $tenantId]);
        ActivityLog::log($adminId, 'admin_remove_badge', "Removed badge #{$badgeId} from user #{$id}");

        // Notify the user (bell + device push), rendered in the recipient's language.
        try {
            $badgeDisplayName = $badge->badge_name ?? ucwords(str_replace(['-', '_'], ' ', $badge->badge_key ?? 'Unknown'));
            $recipient = DB::table('users')
                ->where('id', $id)
                ->where('tenant_id', $tenantId)
                ->select(['preferred_language'])
                ->first();
            LocaleContext::withLocale($recipient, function () use ($id, $badgeDisplayName): void {
                $message = __('api_controllers_3.admin_bells.badge_removed', ['badge' => $badgeDisplayName]);
                Notification::createNotification(
                    $id,
                    $message,
                    '/achievements',
                    'system',
                    false
                );
                \App\Services\NotificationDispatcher::fanOutPush((int) $id, 'system', $message, '/achievements');
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to create badge removal bell notification for user #{$id}: " . $e->getMessage());
        }

        return $this->respondWithData(['removed' => true, 'user_id' => $id, 'badge_id' => $badgeId]);
    }

    /**
     * The one answer for "this address cannot be used for a new member", whether
     * it belongs to someone here or to an account in any other community
     * (E-145 authz-01 / F-659).
     */
    private function emailUnavailableForNewMember(): JsonResponse
    {
        return $this->respondWithError('VALIDATION_ERROR', __('api.email_already_exists'), 'email', 422);
    }

    /**
     * A member's badges in this community, as the admin user-edit page shows
     * them. Used by show() and recheckBadges() so the two can never disagree.
     *
     * @return list<array{id: int, name: string, slug: string, description: string, icon: ?string, awarded_at: string}>
     */
    private function adminBadgeList(int $userId, int $tenantId): array
    {
        $badgeRows = DB::select(
            "SELECT ub.id, ub.badge_key, ub.awarded_at,
                    COALESCE(b.name, ub.name, NULLIF(ub.title, ''), ub.badge_key) AS badge_name,
                    COALESCE(b.description, '') AS badge_description,
                    COALESCE(b.icon, ub.icon) AS badge_icon
             FROM user_badges ub
             LEFT JOIN badges b ON b.badge_key = ub.badge_key AND b.tenant_id = ub.tenant_id
             WHERE ub.user_id = ? AND ub.tenant_id = ?
             ORDER BY ub.awarded_at DESC",
            [$userId, $tenantId]
        );

        return array_values(array_map(fn($b) => [
            'id' => (int) $b->id,
            'name' => (string) ($b->badge_name ?? $b->badge_key ?? ''),
            'slug' => (string) ($b->badge_key ?? ''),
            'description' => (string) ($b->badge_description ?? ''),
            'icon' => $b->badge_icon ?? null,
            'awarded_at' => (string) ($b->awarded_at ?? ''),
        ], $badgeRows));
    }

    /** POST /api/v2/admin/users/{id}/badges/recheck */
    public function recheckBadges($id): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        try {
            $this->gamificationService->runAllBadgeChecks($id);
            ActivityLog::log($adminId, 'admin_recheck_badges', "Rechecked badges for user #{$id}");

            // Same list, same shape as GET /v2/admin/users/{id}: the edit page
            // replaces its badge list with this one (E-145 data-02 — this used
            // to select user_badges columns that do not exist and always 500'd).
            $badges = $this->adminBadgeList($id, (int) $tenantId);

            return $this->respondWithData(['rechecked' => true, 'user_id' => $id, 'badges' => $badges]);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[AdminUsers] Badge recheck failed for user #{$id}: " . $e->getMessage());
            return $this->respondWithError('SERVER_ERROR', __('api.badge_recheck_failed'), null, 500);
        }
    }

    /** GET /api/v2/admin/users/{id}/consents */
    public function getConsents($id): JsonResponse
    {
        // broker-or-admin: read-only view of a member's GDPR consents.
        $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        try {
            $consents = $this->gdprServiceForCurrentTenant()->getUserConsents($id);

            $formatted = array_map(fn($c) => [
                'consent_type' => $c['consent_type_slug'] ?? $c['consent_type'] ?? '',
                'name' => $c['name'] ?? ucwords(str_replace('_', ' ', $c['consent_type_slug'] ?? '')),
                'description' => $c['description'] ?? null,
                'category' => $c['category'] ?? null,
                'is_required' => (bool) ($c['is_required'] ?? false),
                'consent_given' => (bool) ($c['consent_given'] ?? false),
                'consent_version' => $c['consent_version'] ?? null,
                'given_at' => $c['given_at'] ?? null,
                'withdrawn_at' => $c['withdrawn_at'] ?? null,
            ], $consents);

            return $this->respondWithData($formatted);
        } catch (\Throwable $e) {
            return $this->respondWithData([]);
        }
    }

    /** POST /api/v2/admin/users/{id}/password */
    public function setPassword($id): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }
        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        $password = $this->input('password', '');
        if (strlen($password) < 8) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.password_min_length'), 'password', 422);
        }

        $hashed = password_hash($password, PASSWORD_ARGON2ID);
        try {
            $passwordUpdated = DB::transaction(function () use (
                $adminId,
                $id,
                $tenantId,
                $password,
                $hashed
            ): bool {
                $lockedUser = $this->lockManageableSecurityTarget($adminId, $id, $tenantId);
                if ($lockedUser === null) {
                    throw new \RuntimeException('Password target is no longer manageable.');
                }

                $currentHash = is_string($lockedUser['password_hash'] ?? null)
                    ? $lockedUser['password_hash']
                    : null;
                if (PasswordHistoryService::isReused($id, $tenantId, $password, $currentHash)) {
                    return false;
                }

                DB::update(
                    "UPDATE users SET password_hash = ? WHERE id = ? AND tenant_id = ?",
                    [$hashed, $id, $tenantId]
                );
                PasswordHistoryService::record($id, $tenantId, $currentHash);

                // A previously issued reset link must never remain a second
                // route back into an account after an administrator replaces
                // its password. Keep this invalidation inside the same locked
                // transaction as the hash change and session revocation.
                DB::table('password_resets')
                    ->where('tenant_id', $tenantId)
                    ->whereRaw('LOWER(email) = ?', [strtolower(trim((string) ($lockedUser['email'] ?? '')))])
                    ->delete();

                if ($this->tokenService->revokeAllTokensForUser($id, 'admin_password_change') < 1) {
                    throw new \RuntimeException('Could not revoke sessions after admin password change.');
                }

                return true;
            });
        } catch (\Throwable $e) {
            Log::error('[AdminUsers] Password transaction failed', [
                'admin_id' => $adminId,
                'user_id' => $id,
                'tenant_id' => $tenantId,
                'error' => $e->getMessage(),
            ]);
            return $this->respondWithError('SERVER_ERROR', __('api.server_error'), null, 500);
        }

        if (!$passwordUpdated) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.password_reused'), 'password', 422);
        }

        ActivityLog::log($adminId, 'admin_set_password', "Admin set password for user #{$id} ({$user['email']})");
        $this->auditLogService->logAdminAction('admin_set_password', $adminId, $id, ['email' => $user['email']]);

        // Notify the user (email only — they need to know their old password no longer works)
        $this->sendPasswordChangedEmail($user, $id);

        return $this->respondWithData(['password_set' => true, 'id' => $id]);
    }

    /**
     * Email a member that an administrator replaced their password.
     * CRITICAL: the new password is never included. Never throws: a failed
     * email must not undo the change.
     *
     * @param array<string,mixed> $user User record from the database
     */
    private function sendPasswordChangedEmail(array $user, int $id): void
    {
        try {
            // Render INSIDE the member's community so the template footer
            // matches the buttons (see sendTwoFactorResetEmail).
            $tenant = $this->resolveUserTenant($user);
            TenantContext::runForTenant($tenant['tenant_id'], function () use ($user, $id, $tenant): void {
            LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user, $id, $tenant) {
                $firstName = htmlspecialchars($user['first_name'] ?? __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
                $tenantName = $tenant['name'];
                $loginUrl = $tenant['frontend_url'] . $tenant['slug_prefix'] . '/login';

                $html = EmailTemplateBuilder::make()
                    ->theme('warning')
                    ->salutation(__('emails_misc.admin_actions.set_password_greeting', ['name' => $firstName]))
                    ->paragraph(__('emails_misc.admin_actions.set_password_body', ['community' => $tenantName]))
                    ->paragraph(__('emails_misc.admin_actions.set_password_body_old_pass'))
                    ->paragraph(__('emails_misc.admin_actions.set_password_body_contact'))
                    ->button(__('emails_misc.admin_actions.set_password_cta'), $loginUrl)
                    ->render();

                if (!EmailDispatchService::sendRaw(
                    $user['email'],
                    __('emails_misc.admin_actions.set_password_subject', ['community' => $tenantName]),
                    $html,
                    null,
                    null,
                    null,
                    'security_alert',
                    ['tenant_id' => $tenant['tenant_id']]
                )) {
                    Log::warning("[AdminUsers] Password-changed email returned false for user #{$id}");
                }
            });
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to send password reset email to user #{$id}: " . $e->getMessage());
        }
    }

    /**
     * F-668: tell a member, at their OLD address, that an administrator changed
     * the email address they sign in with. The new address is not included.
     * Never throws: a failed email must not undo the change.
     *
     * @param array<string,mixed> $user User record as it was before the change
     */
    private function sendEmailChangedByAdminEmail(array $user, int $id): void
    {
        $oldEmail = trim((string) ($user['email'] ?? ''));
        if ($oldEmail === '') {
            return;
        }

        try {
            // Render inside the member's community, in the member's language
            // (see sendPasswordChangedEmail).
            $tenant = $this->resolveUserTenant($user);
            TenantContext::runForTenant($tenant['tenant_id'], function () use ($user, $id, $tenant, $oldEmail): void {
                LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user, $id, $tenant, $oldEmail): void {
                    $firstName = htmlspecialchars((string) ($user['first_name'] ?? '') ?: __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
                    $community = htmlspecialchars((string) $tenant['name'], ENT_QUOTES, 'UTF-8');
                    $subject = __('emails_security_alerts.email_changed_by_admin.subject', ['community' => $tenant['name']]);

                    $html = EmailTemplateBuilder::make()
                        ->theme('warning')
                        ->title($subject)
                        ->salutation(__('emails_security_alerts.email_changed_by_admin.greeting', ['name' => $firstName]))
                        ->paragraph(__('emails_security_alerts.email_changed_by_admin.body', ['community' => $community]))
                        ->paragraph(__('emails_security_alerts.email_changed_by_admin.footer', ['community' => $community]))
                        ->render();

                    if (!EmailDispatchService::sendRaw(
                        $oldEmail,
                        $subject,
                        $html,
                        null,
                        null,
                        null,
                        'security_alert',
                        ['tenant_id' => $tenant['tenant_id']]
                    )) {
                        Log::warning("[AdminUsers] Email-changed notice returned false for user #{$id}");
                    }
                });
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to send email-changed notice to user #{$id}: " . $e->getMessage());
        }
    }

    // =========================================================================
    // Impersonate & Super Admin
    // =========================================================================

    /** POST /api/v2/admin/users/{id}/impersonate */
    public function impersonate($id): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        // Prevent self-impersonation
        if ($id === $adminId) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.cannot_impersonate_self'), null, 422);
        }
        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        // Check if target user is blocked by registration policy gates
        $userTenantId = (int) $user['tenant_id'];
        $gateBlock = $this->tenantSettingsService->checkLoginGatesForUser($user);

        try {
            // Generate the proof while the actor and target tiers are locked so
            // a concurrent promotion cannot turn a permitted member
            // impersonation into a peer/higher-tier administrator session.
            $token = DB::transaction(function () use ($adminId, $id, $tenantId, $userTenantId): ?string {
                if ($this->lockManageableSecurityTarget($adminId, $id, $tenantId) === null) {
                    return null;
                }
                return $this->tokenService->generateImpersonationToken($id, $userTenantId, $adminId);
            }, 3);
            if ($token === null) {
                return $this->respondWithError(
                    'AUTH_INSUFFICIENT_PERMISSIONS',
                    __('api.insufficient_permissions'),
                    null,
                    403
                );
            }

            // Resolve the target user's tenant slug so the frontend can open the
            // new tab on that tenant's URL — without it, the new tab inherits
            // the admin's tenant slug from localStorage and the impersonation
            // token is rejected as a cross-tenant mismatch.
            $tenantSlug = \Illuminate\Support\Facades\DB::table('tenants')
                ->where('id', $userTenantId)
                ->value('slug');

            ActivityLog::log($adminId, 'admin_impersonate', "Impersonated user #{$id} ({$user['email']})");
            $this->auditLogService->logUserImpersonated($adminId, $id, $user['email']);

            $responseData = [
                'token'        => $token,
                'user_id'      => $id,
                'user_name'    => UserDisplayName::resolve($user),
                'tenant_id'    => $userTenantId,
                'tenant_slug'  => $tenantSlug,
            ];
            if ($gateBlock) {
                $responseData['gate_warning'] = $gateBlock['message'];
                $responseData['gate_code'] = $gateBlock['code'];
            }

            return $this->respondWithData($responseData);
        } catch (\Throwable $e) {
            return $this->respondWithError('SERVER_ERROR', __('api.create_failed', ['resource' => 'impersonation token']), null, 500);
        }
    }

    /** PUT /api/v2/admin/users/{id}/super-admin */
    public function setSuperAdmin($id): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        // Only super admins can grant/revoke tenant super admin status
        if (!$this->isCallerSuperAdmin($adminId)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.only_super_admins_manage_status'), null, 403);
        }

        // Prevent self-modification
        if ($id === $adminId) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.cannot_modify_own_super_admin'), null, 422);
        }

        $grant = (bool) ($this->input('grant', false));

        try {
            // SECURITY: Scope user lookup by tenant_id to prevent cross-tenant IDOR
            $user = DB::selectOne(
                "SELECT id, email, first_name, last_name, tenant_id, role,
                        is_admin, is_super_admin, is_tenant_super_admin, is_god
                 FROM users WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$user) {
                return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
            }

            // F-255: a grant used to write role='admin', which demotes a target
            // whose god or super-admin authority is held in the role string.
            // Apply the same hierarchy as every other security action here: the
            // caller must strictly outrank the target (god may act on anyone).
            // Re-checked under the row lock below. The role write is gone
            // (F-431, see the UPDATE), but the check stays: granting or revoking
            // network-admin on another account is a security action either way.
            if (!$this->canManageSecurityTarget($adminId, (array) $user)) {
                return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
            }

            // SECURITY: Scope UPDATE by tenant_id to prevent cross-tenant modification
            $updated = DB::transaction(function () use ($adminId, $id, $tenantId, $grant): bool {
                if ($this->lockManageableSecurityTarget($adminId, $id, $tenantId) === null) {
                    return false;
                }
                if ($grant) {
                    // F-431: the grant writes the FLAG ONLY. It used to write
                    // `role = 'admin'` as well, and the revoke below clears the
                    // flag alone — so granting and then revoking left an
                    // ordinary member sitting at role='admin', which
                    // AdminTier::allows() accepts. The account kept full
                    // community-administrator authority while the panel, the
                    // button and the audit entry all said it had been removed.
                    //
                    // Restoring the role on revoke is not possible from the row:
                    // an account promoted by this grant and an account that was
                    // already an administrator are byte-identical afterwards. So
                    // the asymmetry is removed at its source. The flag alone is
                    // sufficient authority everywhere — AdminTier::allows() and
                    // securityRank() both read it, and
                    // TenantHierarchyService::assignTenantSuperAdmin(), the super
                    // panel's own grant route for the same privilege, has always
                    // written the flag and no role.
                    DB::update(
                        "UPDATE users SET is_tenant_super_admin = 1 WHERE id = ? AND tenant_id = ?",
                        [$id, $tenantId]
                    );
                } else {
                    DB::update(
                        "UPDATE users SET is_tenant_super_admin = 0 WHERE id = ? AND tenant_id = ?",
                        [$id, $tenantId]
                    );
                }
                return true;
            }, 3);
            if (!$updated) {
                return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
            }

            $action = $grant ? 'grant_tenant_super_admin' : 'revoke_tenant_super_admin';
            ActivityLog::log($adminId, $action, ($grant ? 'Granted' : 'Revoked') . " tenant super admin for user #{$id}: {$user->email} (tenant {$user->tenant_id})");
            $this->auditLogService->logAdminAction($action, $adminId, $id, ['email' => $user->email]);

            // Notify the user of role change (bell notification, in recipient's locale)
            try {
                $recipient = DB::table('users')
                    ->where('id', $id)
                    ->where('tenant_id', $tenantId)
                    ->select(['preferred_language'])
                    ->first();
                LocaleContext::withLocale($recipient, function () use ($id, $grant) {
                    $message = $grant
                        ? __('api_controllers_3.admin_bells.super_admin_granted')
                        : __('api_controllers_3.admin_bells.super_admin_revoked');
                    Notification::createNotification(
                        $id,
                        $message,
                        null,
                        'system',
                        true
                    );
                    \App\Services\NotificationDispatcher::fanOutPush((int) $id, 'system', $message, '/notifications');
                });
            } catch (\Throwable $e) {
                Log::warning("[AdminUsers] Failed to create super admin role change notification for user #{$id}: " . $e->getMessage());
            }

            return $this->respondWithData(['id' => $id, 'is_tenant_super_admin' => $grant]);
        } catch (\Exception $e) {
            Log::error('AdminUsersController::setTenantSuperAdmin failed', [
                'user_id' => $id,
                'error' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'super admin status']), null, 500);
        }
    }

    /** PUT /api/v2/admin/users/{id}/global-super-admin */
    public function setGlobalSuperAdmin($id): JsonResponse
    {
        $adminId = $this->requireAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        // Only god users can set global super admin
        if (!User::isGod($adminId)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.only_god_manage_global_super_admin'), null, 403);
        }

        // Prevent self-modification
        if ($id === $adminId) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.cannot_modify_own_super_admin'), null, 422);
        }

        $grant = (bool) ($this->input('grant', false));

        try {
            // SECURITY: Scope user lookup by tenant_id to prevent cross-tenant IDOR
            $user = DB::selectOne(
                "SELECT id, email, first_name, last_name, tenant_id FROM users WHERE id = ? AND tenant_id = ?",
                [$id, $tenantId]
            );

            if (!$user) {
                return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
            }

            // There is always at least one platform team member (owner, 17 Nov
            // 2026). The database refuses this write itself; asked here first
            // so the answer says why.
            if (!$grant && \App\Support\Authorization\PlatformTeam::isLastMember($id)) {
                return $this->respondWithError(
                    \App\Support\Authorization\PlatformTeam::LAST_MEMBER_CODE,
                    __('api.platform_team_last_member'),
                    null,
                    422
                );
            }

            // SECURITY: Scope UPDATE by tenant_id to prevent cross-tenant modification
            DB::update(
                "UPDATE users SET is_super_admin = ? WHERE id = ? AND tenant_id = ?",
                [$grant ? 1 : 0, $id, $tenantId]
            );

            $action = $grant ? 'grant_global_super_admin' : 'revoke_global_super_admin';
            ActivityLog::log($adminId, $action, ($grant ? 'Granted' : 'Revoked') . " global super admin for user #{$id}: {$user->email} (tenant {$user->tenant_id})");
            $this->auditLogService->logAdminAction($action, $adminId, $id, ['email' => $user->email]);

            // Notify the user of role change (bell notification, in recipient's locale)
            try {
                $recipient = DB::table('users')
                    ->where('id', $id)
                    ->where('tenant_id', $tenantId)
                    ->select(['preferred_language'])
                    ->first();
                LocaleContext::withLocale($recipient, function () use ($id, $grant) {
                    $message = $grant
                        ? 'You have been granted Global Super Admin privileges.'
                        : 'Your Global Super Admin privileges have been removed.';
                    Notification::createNotification(
                        $id,
                        $message,
                        null,
                        'system',
                        true
                    );
                    \App\Services\NotificationDispatcher::fanOutPush((int) $id, 'system', $message, '/notifications');
                });
            } catch (\Throwable $e) {
                Log::warning("[AdminUsers] Failed to create global super admin role change notification for user #{$id}: " . $e->getMessage());
            }

            return $this->respondWithData(['id' => $id, 'is_super_admin' => $grant]);
        } catch (\Exception $e) {
            Log::error('AdminUsersController::setGlobalSuperAdmin failed', [
                'user_id' => $id,
                'error' => $e->getMessage(),
                'trace' => $e->getTraceAsString(),
            ]);
            return $this->respondWithError('SERVER_ERROR', __('api.update_failed', ['resource' => 'global super admin status']), null, 500);
        }
    }

    // =========================================================================
    // Email-sending methods
    // =========================================================================

    /** POST /api/v2/admin/users/{id}/send-password-reset */
    public function sendPasswordReset($id): JsonResponse
    {
        // broker-or-admin: emails the member a self-service reset link.
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }
        if (!$this->canManageSecurityTarget($adminId, $user)) {
            return $this->respondWithError('AUTH_INSUFFICIENT_PERMISSIONS', __('api.insufficient_permissions'), null, 403);
        }

        try {
            // Someone who has never signed in has no password to reset. A 1-hour
            // link would also have deleted the 7-day invitation already in their
            // inbox: send another invitation instead, and say so, because the
            // administrator will tell the member what to look for.
            if (AccountSetupLinkMailer::isFor($user)) {
                if (!app(AccountSetupLinkMailer::class)->send($user, false)) {
                    throw new \RuntimeException('Invitation email send returned false');
                }

                ActivityLog::log($adminId, 'admin_send_password_reset', "Sent a new set-password invitation to user #{$id} ({$user['email']})");

                return $this->respondWithData(['sent' => true, 'id' => $id, 'invitation' => true]);
            }

            $token = bin2hex(random_bytes(32));
            // Must use SHA-256 (not bcrypt) — PasswordResetController::findResetTokenCandidate()
            // looks up by hashed token column using hash('sha256', $token).
            $hashedToken = hash('sha256', $token);
            $userTenantId = (int) $user['tenant_id'];

            $existingResetRows = DB::table('password_resets')
                ->where('email', $user['email'])
                ->where('tenant_id', $userTenantId)
                ->get()
                ->map(fn ($row): array => (array) $row)
                ->all();

            DB::transaction(function () use ($user, $userTenantId, $hashedToken): void {
                DB::delete("DELETE FROM password_resets WHERE email = ? AND tenant_id = ?", [$user['email'], $userTenantId]);
                DB::insert(
                    "INSERT INTO password_resets (email, tenant_id, token, created_at) VALUES (?, ?, ?, NOW())",
                    [$user['email'], $userTenantId, $hashedToken]
                );
            });

            try {
                $resetEmailSent = $this->sendPasswordResetLinkEmail($user, $token);
            } catch (\Throwable $sendException) {
                $this->restorePasswordResetRows($user['email'], $userTenantId, $existingResetRows);
                throw $sendException;
            }

            if (!$resetEmailSent) {
                $this->restorePasswordResetRows($user['email'], $userTenantId, $existingResetRows);
                throw new \RuntimeException('Password reset email send returned false');
            }

            ActivityLog::log($adminId, 'admin_send_password_reset', "Sent password reset email to user #{$id} ({$user['email']})");

            return $this->respondWithData(['sent' => true, 'id' => $id, 'invitation' => false]);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[AdminUsers] Failed to send password reset email for user #{$id}: " . $e->getMessage());
            return $this->respondWithError('SERVER_ERROR', __('api.create_failed', ['resource' => 'password reset email']), null, 500);
        }
    }

    /**
     * Email a member the self-service reset link an administrator asked for.
     * Returns the mailer's acceptance; may throw, and the caller restores the
     * previous reset rows either way.
     *
     * @param array<string,mixed> $user User record from the database
     */
    private function sendPasswordResetLinkEmail(array $user, string $token): bool
    {
        // Render INSIDE the member's community so the template footer matches
        // the reset button (see sendTwoFactorResetEmail).
        $tenant = $this->resolveUserTenant($user);

        return (bool) TenantContext::runForTenant($tenant['tenant_id'], function () use ($user, $token, $tenant) {
        return LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user, $token, $tenant) {
            $tenantNameSafe = htmlspecialchars($tenant['name'], ENT_QUOTES, 'UTF-8');

            $resetLink = $tenant['frontend_url'] . $tenant['slug_prefix'] . "/password/reset?token={$token}";

            $firstName = htmlspecialchars($user['first_name'] ?? '', ENT_QUOTES, 'UTF-8');
            $html = \App\Core\EmailTemplateBuilder::make()
                ->theme('warning')
                ->title(__('emails_misc.admin_actions.password_reset_title'))
                ->salutation(__('emails_misc.admin_actions.password_reset_greeting', ['name' => $firstName]))
                ->paragraph(__('emails_misc.admin_actions.password_reset_body'))
                ->button(__('emails_misc.admin_actions.password_reset_cta'), $resetLink)
                ->render();

            return EmailDispatchService::sendRaw(
                $user['email'],
                __('emails_misc.admin_actions.password_reset_subject', ['community' => $tenantNameSafe]),
                $html,
                null,
                null,
                null,
                'password_reset',
                ['tenant_id' => $tenant['tenant_id']]
            );
        });
        });
    }

    /**
     * @param list<array<string,mixed>> $rows
     */
    private function restorePasswordResetRows(string $email, int $tenantId, array $rows): void
    {
        DB::transaction(function () use ($email, $tenantId, $rows): void {
            DB::delete("DELETE FROM password_resets WHERE email = ? AND tenant_id = ?", [$email, $tenantId]);

            foreach ($rows as $row) {
                DB::table('password_resets')->insert([
                    'email' => $row['email'],
                    'tenant_id' => $row['tenant_id'],
                    'token' => $row['token'],
                    'created_at' => $row['created_at'],
                    // An invitation keeps its own 7-day expiry when restored.
                    'expires_at' => $row['expires_at'] ?? null,
                ]);
            }
        });
    }

    /** POST /api/v2/admin/users/{id}/send-welcome-email */
    public function sendWelcomeEmail($id): JsonResponse
    {
        // broker-or-admin: (re)sends the onboarding welcome email.
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $id = (int) $id;

        $user = User::findById($id, true);
        if (!$user || $user['tenant_id'] != $tenantId) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        // A member who has never signed in may have no password they know (an
        // invited member whose link lapsed, an imported member), so a "sign in"
        // button leads nowhere: send a fresh 7-day set-password link instead
        // (owner decision, 8 Oct 2026). Issuing one is gated like "Send
        // Password Reset" — only for an account this caller outranks.
        $needsPasswordLink = empty($user['last_login_at']) && $this->canManageSecurityTarget($adminId, $user);

        try {
            // The email itself — language, community template, link issue and
            // revoke-on-failure — is shared with the member-import sender.
            app(WelcomeInvitationMailer::class)->send($user, $needsPasswordLink);

            ActivityLog::log(
                $adminId,
                'admin_resend_welcome',
                "Resent welcome email to user #{$id} ({$user['email']})" . ($needsPasswordLink ? ' with a set-password link' : '')
            );

            return $this->respondWithData(['sent' => true, 'id' => $id, 'invitation' => $needsPasswordLink]);
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[AdminUsers] Failed to send welcome email for user #{$id}: " . $e->getMessage());
            return $this->respondWithError('SERVER_ERROR', __('api.create_failed', ['resource' => 'welcome email']), null, 500);
        }
    }

    // =========================================================================
    // Private Helpers
    // =========================================================================

    /**
     * Check if the calling admin is a super admin (is_super_admin or is_tenant_super_admin).
     *
     * @param int $adminId The admin's user ID
     * @return bool
     */
    private function isCallerSuperAdmin(int $adminId): bool
    {
        $row = DB::selectOne(
            "SELECT is_super_admin, is_tenant_super_admin FROM users WHERE id = ?",
            [$adminId]
        );

        if (!$row) {
            return false;
        }

        return !empty($row->is_super_admin) || !empty($row->is_tenant_super_admin);
    }

    /**
     * True when the input would change the first or last name of a member who
     * holds an active id_verified badge. Mirrors the lock semantics of
     * UserService::updateProfile (badge present and not revoked). Unchanged
     * values are allowed so a full-form save that only edits the phone number
     * still succeeds.
     *
     * @param array<string,mixed> $input
     * @param array<string,mixed> $targetUser
     */
    private function changesVerifiedName(array $input, array $targetUser, int $tenantId): bool
    {
        $changes = false;
        foreach (['first_name', 'last_name'] as $field) {
            if (!array_key_exists($field, $input) || $input[$field] === null) {
                continue;
            }
            $new = is_string($input[$field]) ? trim($input[$field]) : $input[$field];
            if ((string) $new !== (string) ($targetUser[$field] ?? '')) {
                $changes = true;
            }
        }
        if (!$changes) {
            return false;
        }

        return DB::table('member_verification_badges')
            ->where('user_id', (int) $targetUser['id'])
            ->where('tenant_id', $tenantId)
            ->where('badge_type', 'id_verified')
            ->whereNull('revoked_at')
            ->exists();
    }

    /**
     * Prevent lower/equal admin tiers from resetting security state for peers
     * or higher-tier admins.
     *
     * @param array<string,mixed> $targetUser
     */
    private function canManageSecurityTarget(int $adminId, array $targetUser): bool
    {
        // The ACTOR is looked up by id alone: a tenant super admin working in a
        // community below its own has its account row in its home community
        // (owner rule, 12 Oct 2026). CrossTenantEntry decides whether that row
        // may act here. The TARGET stays confined to this community (callers
        // check $targetUser['tenant_id']).
        $actor = User::findByIdGlobal($adminId);
        if (!$actor || !CrossTenantEntry::actorMayActIn($actor, (int) $this->getTenantId())) {
            return false;
        }

        return $this->securityActorCanManageTarget($actor, $targetUser);
    }

    /**
     * Lock the actor and target in deterministic ID order, then re-evaluate the
     * hierarchy at the mutation boundary. Call only inside a DB transaction.
     *
     * @return array<string,mixed>|null Locked target row when authorised.
     */
    private function lockManageableSecurityTarget(int $adminId, int $targetId, int $tenantId): ?array
    {
        $ids = array_values(array_unique([$adminId, $targetId]));
        sort($ids, SORT_NUMERIC);

        $rows = DB::table('users')
            ->whereIn('id', $ids)
            ->orderBy('id')
            ->lockForUpdate()
            ->get()
            ->mapWithKeys(static fn ($row): array => [(int) $row->id => (array) $row])
            ->all();

        $actor = $rows[$adminId] ?? null;
        $target = $rows[$targetId] ?? null;
        if (
            !is_array($actor)
            || !is_array($target)
            || (int) ($target['tenant_id'] ?? 0) !== $tenantId
            || !$this->securityActorCanManageTarget($actor, $target)
        ) {
            return null;
        }

        return $target;
    }

    /**
     * @param array<string,mixed> $actor
     * @param array<string,mixed> $targetUser
     */
    private function securityActorCanManageTarget(array $actor, array $targetUser): bool
    {
        $actorTier = $this->securityTier($actor);
        $targetTier = $this->securityTier($targetUser);

        if ($actorTier >= 4) {
            return true;
        }

        return $actorTier > $targetTier;
    }

    /**
     * @param array<string,mixed> $user
     */
    private function securityTier(array $user): int
    {
        $role = (string) ($user['role'] ?? 'member');
        if ($role === 'god' || !empty($user['is_god'])) {
            return 4;
        }
        if ($role === 'super_admin' || !empty($user['is_super_admin'])) {
            return 3;
        }
        if (
            in_array($role, ['admin', 'tenant_admin'], true)
            || !empty($user['is_admin'])
            || !empty($user['is_tenant_super_admin'])
        ) {
            return 2;
        }
        // Brokers/coordinators outrank ordinary members (so they can reset a
        // member's 2FA or trigger a password reset) but never each other or any
        // admin — canManageSecurityTarget() requires a strictly-higher tier.
        if (in_array($role, ['broker', 'coordinator'], true)) {
            return 1;
        }

        return 0;
    }

    /**
     * Resolve the tenant name and slug for a user's tenant.
     * Uses the user's tenant_id to look up the correct values.
     *
     * @param array $user User record from the database
     * @return array{tenant_id: int, name: string, slug_prefix: string, frontend_url: string}
     */
    private function resolveUserTenant(array $user): array
    {
        return UserTenantResolver::resolve($user);
    }

    private function notifySuspendedUser(array $user, int $id): void
    {
        $recipientLocale = $user['preferred_language'] ?? null;
        try {
            LocaleContext::withLocale($recipientLocale, function () use ($id) {
                Notification::createNotification(
                    $id,
                    __('emails_misc.admin_actions.suspension_bell'),
                    null,
                    'system',
                    true
                );
                \App\Services\NotificationDispatcher::fanOutPush((int) $id, 'system', __('emails_misc.admin_actions.suspension_bell'), '/notifications');
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to create suspension bell notification for user #{$id}: " . $e->getMessage());
        }

        try {
            LocaleContext::withLocale($recipientLocale, function () use ($user, $id) {
                $tenant = $this->resolveUserTenant($user);
                $firstName = htmlspecialchars($user['first_name'] ?? __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
                $tenantName = $tenant['name'];

                $html = EmailTemplateBuilder::make()
                    ->theme('warning')
                    ->salutation(__('emails_misc.admin_actions.suspension_greeting', ['name' => $firstName]))
                    ->paragraph(__('emails_misc.admin_actions.suspension_body', ['community' => $tenantName]))
                    ->paragraph(__('emails_misc.admin_actions.suspension_help'))
                    ->render();

                if (!EmailDispatchService::sendRaw(
                    $user['email'],
                    __('emails_misc.admin_actions.suspension_subject', ['community' => $tenantName]),
                    $html,
                    null,
                    null,
                    null,
                    'admin_user_status',
                    ['tenant_id' => $tenant['tenant_id']]
                )) {
                    Log::warning("[AdminUsers] Suspension email send returned false for user #{$id}");
                }
            });
        } catch (\Throwable $e) {
            Log::warning("[AdminUsers] Failed to send suspension email to user #{$id}: " . $e->getMessage());
        }
    }

    /**
     * Grant welcome time credits to a newly approved user.
     *
     * Amount is configurable per tenant via the 'welcome_credits' setting
     * (defaults to 5). Set to 0 to disable welcome credits for a tenant.
     *
     * @param array $user User record from the database
     * @param int $adminId ID of the approving admin
     * @return int The number of credits awarded (0 if disabled or on error)
     */
    private function grantWelcomeCredits(array $user, int $adminId): int
    {
        try {
            if (empty($user['tenant_id'])) {
                throw new \RuntimeException(__('api.user_missing_tenant_id'));
            }
            $userTenantId = (int) $user['tenant_id'];
            $userId = (int) $user['id'];

            // Read the welcome credits amount from the wallet settings key that the
            // admin Settings page writes to. Falls back to 'general.welcome_credits'
            // (legacy key) then to a hardcoded default of 5 so existing tenants that
            // haven't saved the setting yet still get the expected behaviour.
            $creditAmount = (int) $this->tenantSettingsService->get($userTenantId, 'wallet.starting_balance',
                $this->tenantSettingsService->get($userTenantId, 'general.welcome_credits', 5)
            );
            if ($creditAmount <= 0) {
                return 0;
            }

            DB::beginTransaction();

            try {
                // Lock the user row to prevent concurrent double-credit (TOCTOU race)
                DB::select(
                    "SELECT id FROM users WHERE id = ? AND tenant_id = ? FOR UPDATE",
                    [$userId, $userTenantId]
                );

                // Check if a welcome bonus was already granted (true idempotency key).
                // Also treat a 'starting_balance' transaction as already-granted so
                // this path can never stack on top of StartingBalanceService grants
                // (self-serve verification / admin-created users).
                //
                // F-474: the description arm is matched ONLY on a self-transfer
                // row — the shape this path itself wrote before commit 5eb2cacce
                // gave these rows a transaction type. A member-to-member
                // transfer's description is free text the sender supplies
                // verbatim, so matching the prefix alone let any member deny a
                // new member's welcome credits with one 0.01-credit transfer.
                // WalletService::transfer refuses a self-transfer outright, so
                // no member-reachable path can write a row that satisfies the
                // legacy arm, while every legacy row still does. The same
                // change is made in StartingBalanceService::alreadyGranted(),
                // which must stay identical to this predicate.
                //
                // opening_balance (admin member import) counts as granted too: an
                // imported member brought their balance with them (owner, 8 Oct 2026).
                $existing = DB::selectOne(
                    "SELECT id FROM transactions WHERE tenant_id = ? AND receiver_id = ? AND (transaction_type IN ('starting_balance', 'opening_balance') OR (description LIKE '[Welcome Bonus]%' AND sender_id = receiver_id)) LIMIT 1",
                    [$userTenantId, $userId]
                );

                if ($existing) {
                    DB::rollBack();
                    try { \Illuminate\Support\Facades\Log::warning("[AdminUsers] Welcome credits already exist for user #{$userId} (tenant {$userTenantId}) — skipping"); } catch (\Throwable) {}
                    return 0;
                }

                // Update user balance (scoped by user's tenant)
                DB::update(
                    "UPDATE users SET balance = balance + ? WHERE id = ? AND tenant_id = ?",
                    [$creditAmount, $userId, $userTenantId]
                );

                // Create transaction record for audit trail. sender_id=0 (system)
                // and transaction_type='starting_balance' — welcome credits are a
                // system grant, not a member exchange, and must never be written
                // as a self-'transfer' (that made gamification count them as the
                // member's first exchange/earn/spend).
                DB::insert(
                    "INSERT INTO transactions (tenant_id, sender_id, receiver_id, amount, description, status, transaction_type, created_at)
                     VALUES (?, 0, ?, ?, ?, 'completed', 'starting_balance', NOW())",
                    [$userTenantId, $userId, $creditAmount, "[Welcome Bonus] New member welcome credits (approved by admin #{$adminId})"]
                );

                DB::commit();
            } catch (\Throwable $e) {
                DB::rollBack();
                throw $e;
            }

            // Post-commit: activity log and diagnostic log — failures here are non-fatal
            // and must NOT re-throw (a log permission error must never roll back credits
            // that have already committed, and must never surface as a 500).
            try { ActivityLog::log($adminId, 'welcome_credits_issued', "Awarded {$creditAmount} welcome credits to user #{$userId} ({$user['email']}) on approval"); } catch (\Throwable) {}
            try { \Illuminate\Support\Facades\Log::info("[AdminUsers] Granted {$creditAmount} welcome credits to user #{$userId} (tenant {$userTenantId})"); } catch (\Throwable) {}

            return $creditAmount;
        } catch (\Throwable $e) {
            try { \Illuminate\Support\Facades\Log::warning("[AdminUsers] Failed to grant welcome credits to user #{$user['id']}: " . $e->getMessage()); } catch (\Throwable) {}
            return 0;
        }
    }

    /**
     * Send the combined welcome email when a user is approved.
     *
     * @param array $user User record from the database
     * @param int $creditsAwarded Number of welcome credits awarded (0 = none)
     * @return bool Whether the email was sent successfully
     */
    private function sendApprovalWelcomeEmail(array $user, int $creditsAwarded): bool
    {
        try {
            // Render INSIDE the member's community so the template footer
            // matches the buttons (see sendTwoFactorResetEmail).
            $tenant = $this->resolveUserTenant($user);

            return (bool) TenantContext::runForTenant($tenant['tenant_id'], function () use ($user, $creditsAwarded, $tenant) {
            return LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user, $creditsAwarded, $tenant) {
                $firstName = htmlspecialchars($user['first_name'] ?? __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
                $loginUrl = $tenant['frontend_url'] . $tenant['slug_prefix'] . '/login';
                $tenantNameSafe = htmlspecialchars($tenant['name'], ENT_QUOTES, 'UTF-8');

                $plural = $creditsAwarded !== 1 ? 's' : '';

                $builder = \App\Core\EmailTemplateBuilder::make()
                    ->theme('success')
                    ->title(__('emails_misc.admin_actions.approval_title'))
                    ->salutation(__('emails_misc.admin_actions.approval_greeting', ['name' => $firstName]))
                    ->paragraph(__('emails_misc.admin_actions.approval_body_intro', ['community' => $tenantNameSafe]));

                // The community's own words, if its admins wrote any.
                foreach ($this->approvalEmailCommunityParagraphs((int) $tenant['tenant_id']) as $communityParagraph) {
                    $builder->paragraph($communityParagraph);
                }

                if ($creditsAwarded > 0) {
                    $builder->paragraph(__('emails_misc.admin_actions.approval_body_credits', [
                        'credits' => $creditsAwarded,
                        'plural'  => $plural,
                    ]));
                }

                // bulletList(), not a hand-built <ul> in paragraph(): paragraph()
                // shows list tags as text (F-038), which printed raw HTML to members.
                $html = $builder
                    ->paragraph(__('emails_misc.admin_actions.approval_body_next_steps'))
                    ->bulletList([
                        __('emails_misc.admin_actions.approval_list_browse'),
                        __('emails_misc.admin_actions.approval_list_create_listing'),
                        __('emails_misc.admin_actions.approval_list_connect'),
                        __('emails_misc.admin_actions.approval_list_events'),
                    ])
                    ->paragraph(__('emails_misc.admin_actions.approval_body_closing'))
                    ->button(__('emails_misc.admin_actions.approval_cta'), $loginUrl)
                    ->render();

                $subject = $creditsAwarded > 0
                    ? __('emails_misc.admin_actions.approval_subject_credits', ['community' => $tenantNameSafe, 'credits' => $creditsAwarded])
                    : __('emails_misc.admin_actions.approval_subject_approved', ['community' => $tenantNameSafe]);

                $result = EmailDispatchService::sendRaw($user['email'], $subject, $html, null, null, null, 'approval', ['tenant_id' => $tenant['tenant_id']]);

                if ($result) {
                    try { \Illuminate\Support\Facades\Log::info("[AdminUsers] Welcome email sent to user #{$user['id']} (credits: {$creditsAwarded})"); } catch (\Throwable) {}
                } else {
                    try { \Illuminate\Support\Facades\Log::warning("[AdminUsers] Mailer returned false for welcome email to user #{$user['id']} — check SMTP/Gmail config"); } catch (\Throwable) {}
                }

                return (bool) $result;
            });
            });
        } catch (\Throwable $e) {
            try { \Illuminate\Support\Facades\Log::warning("[AdminUsers] Failed to send welcome email to user #{$user['id']}: " . $e->getMessage()); } catch (\Throwable) {}
            return false;
        }
    }

    /**
     * A community's own welcome text for the approval email
     * (`general.approval_email_message`, set in admin Settings), ready for
     * EmailTemplateBuilder::paragraph().
     *
     * Plain text by design: it is escaped HERE, so paragraph() finds no markup
     * to keep and an admin cannot put a link or styling into an email that
     * carries the platform's name. A blank line starts a new paragraph; a
     * single line break is kept as one. The text is shown as written, in
     * whatever language the admin wrote it, to every member.
     *
     * @return list<string> escaped paragraphs; empty when the community has none
     */
    private function approvalEmailCommunityParagraphs(int $tenantId): array
    {
        $raw = $this->tenantSettingsService->get($tenantId, 'general.approval_email_message', '');
        $text = trim(str_replace(["\r\n", "\r"], "\n", is_string($raw) ? $raw : ''));
        if ($text === '') {
            return [];
        }

        $paragraphs = [];
        foreach (preg_split('/\n[ \t]*\n/', $text) ?: [] as $block) {
            $block = trim($block);
            if ($block !== '') {
                $paragraphs[] = str_replace("\n", '<br>', htmlspecialchars($block, ENT_QUOTES, 'UTF-8'));
            }
        }

        return $paragraphs;
    }

    /**
     * Create an in-app notification for the approved user.
     *
     * @param array $user User record from the database
     * @param int $creditsAwarded Number of welcome credits awarded (0 = none)
     */
    private function sendApprovalInAppNotification(array $user, int $creditsAwarded = 0): void
    {
        try {
            LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user, $creditsAwarded) {
                $tenant = $this->resolveUserTenant($user);

                if ($creditsAwarded > 0) {
                    $plural = $creditsAwarded !== 1 ? 's' : '';
                    $message = __('emails_misc.admin_actions.approval_bell_credits', [
                        'community' => $tenant['name'],
                        'credits'   => $creditsAwarded,
                        'plural'    => $plural,
                    ]);
                } else {
                    $message = __('emails_misc.admin_actions.approval_bell', ['community' => $tenant['name']]);
                }

                Notification::createNotification(
                    (int) $user['id'],
                    $message,
                    '/dashboard',
                    'system',
                    true,
                    $tenant['tenant_id']
                );
                \App\Services\NotificationDispatcher::fanOutPush((int) $user['id'], 'system', $message, '/dashboard');
            });
        } catch (\Throwable $e) {
            try { \Illuminate\Support\Facades\Log::warning("[AdminUsers] Failed to create approval notification for user #{$user['id']}: " . $e->getMessage()); } catch (\Throwable) {}
        }
    }

    /**
     * Send reactivation notification email to a reactivated user.
     *
     * @param array $user User record from the database
     * @return bool Whether the email was sent successfully
     */
    private function sendReactivationNotificationEmail(array $user): bool
    {
        try {
            // Render INSIDE the member's community so the template footer
            // matches the buttons (see sendTwoFactorResetEmail).
            $tenant = $this->resolveUserTenant($user);

            return (bool) TenantContext::runForTenant($tenant['tenant_id'], function () use ($user, $tenant) {
            return LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user, $tenant) {
                $firstName = htmlspecialchars($user['first_name'] ?? __('emails.common.fallback_name'), ENT_QUOTES, 'UTF-8');
                $tenantNameSafe = htmlspecialchars($tenant['name'], ENT_QUOTES, 'UTF-8');
                $loginUrl = $tenant['frontend_url'] . $tenant['slug_prefix'] . '/login';

                $html = \App\Core\EmailTemplateBuilder::make()
                    ->theme('brand')
                    ->title(__('svc_notifications.account_reactivated_title'))
                    ->salutation(__('emails_misc.admin_actions.reactivation_greeting', ['name' => $firstName]))
                    ->paragraph(__('emails_misc.admin_actions.reactivation_body', ['community' => $tenantNameSafe]))
                    ->paragraph(__('emails_misc.admin_actions.reactivation_body_access'))
                    ->button(__('emails_misc.admin_actions.reactivation_cta'), $loginUrl)
                    ->render();

                $result = EmailDispatchService::sendRaw(
                    $user['email'],
                    __('emails_misc.admin_actions.reactivation_subject', ['community' => $tenantNameSafe]),
                    $html,
                    null,
                    null,
                    null,
                    'admin_user_status',
                    ['tenant_id' => $tenant['tenant_id']]
                );

                if ($result) {
                    \Illuminate\Support\Facades\Log::info("[AdminUsers] Reactivation email sent to user #{$user['id']}");
                } else {
                    \Illuminate\Support\Facades\Log::warning("[AdminUsers] Mailer returned false for reactivation email to user #{$user['id']} — check SMTP/Gmail config");
                }

                return (bool) $result;
            });
            });
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[AdminUsers] Failed to send reactivation email to user #{$user['id']}: " . $e->getMessage());
            return false;
        }
    }

    /**
     * Create an in-app notification for a reactivated user.
     *
     * @param array $user User record from the database
     */
    private function sendReactivationInAppNotification(array $user): void
    {
        try {
            LocaleContext::withLocale($user['preferred_language'] ?? null, function () use ($user) {
                $tenant = $this->resolveUserTenant($user);

                Notification::createNotification(
                    (int) $user['id'],
                    __('api_controllers_3.admin_bells.account_reactivated', ['community' => $tenant['name']]),
                    '/dashboard',
                    'system',
                    true,
                    $tenant['tenant_id']
                );
                \App\Services\NotificationDispatcher::fanOutPush((int) $user['id'], 'system', __('api_controllers_3.admin_bells.account_reactivated', ['community' => $tenant['name']]), '/dashboard');
            });
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("[AdminUsers] Failed to create reactivation notification for user #{$user['id']}: " . $e->getMessage());
        }
    }

    // =========================================================================
    // Bulk Actions (TD11 — admin bulk-action parity)
    // =========================================================================

    private const BULK_MAX = 100;

    /**
     * Normalise and validate a bulk ID list from the request.
     *
     * @return array{0: ?array<int>, 1: ?JsonResponse}
     */
    private function parseBulkIds(string $field): array
    {
        $raw = $this->input($field, []);
        if (!is_array($raw) || empty($raw)) {
            return [null, $this->respondWithError(
                'VALIDATION_FAILED',
                __('api.bulk_ids_required'),
                $field,
                422
            )];
        }
        $ids = [];
        foreach ($raw as $v) {
            $id = (int) $v;
            if ($id > 0) {
                $ids[$id] = true;
            }
        }
        $ids = array_keys($ids);
        if (empty($ids)) {
            return [null, $this->respondWithError(
                'VALIDATION_FAILED',
                __('api.bulk_ids_required'),
                $field,
                422
            )];
        }
        if (count($ids) > self::BULK_MAX) {
            return [null, $this->respondWithError(
                'VALIDATION_FAILED',
                __('api.bulk_too_many', ['max' => self::BULK_MAX]),
                $field,
                422
            )];
        }
        return [$ids, null];
    }

    /** POST /api/v2/admin/users/bulk-approve */
    public function bulkApprove(): JsonResponse
    {
        // broker-or-admin: brokers clear the pending-approval queue in bulk.
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $this->rateLimit('admin_users_bulk', 10, 60);

        [$ids, $err] = $this->parseBulkIds('user_ids');
        if ($err) return $err;

        $placeholders = implode(',', array_fill(0, count($ids), '?'));
        $eligible = DB::select(
            "SELECT id, email, first_name, preferred_language, tenant_id, role, is_approved,
                    status, verification_status,
                    is_admin, is_super_admin, is_tenant_super_admin, is_god
             FROM users WHERE tenant_id = ? AND id IN ({$placeholders})",
            array_merge([$tenantId], $ids)
        );

        $eligibleById = [];
        foreach ($eligible as $row) {
            $eligibleById[(int) $row->id] = $row;
        }

        $success = 0;
        $failed = 0;
        $skippedIds = [];
        $touchedIds = [];

        // "Stop new members joining": approve up to the room left and report
        // the rest, rather than failing the whole request. An approved account
        // does not count as active until it signs in, so the room is used up
        // here as each one is approved.
        $room = JoiningGate::roomLeft((int) $tenantId);
        $limitRefusedIds = [];

        foreach ($ids as $id) {
            if (!isset($eligibleById[$id])) {
                $skippedIds[] = $id;
                $failed++;
                continue;
            }
            $row = $eligibleById[$id];
            if (!$this->canManageSecurityTarget($adminId, (array) $row)) {
                $skippedIds[] = $id;
                $failed++;
                continue;
            }
            // F-277: a broker skips members an identity-verification policy is
            // holding; re-checked under the lock below.
            if ($this->brokerMayNotAdmit((array) $row, (int) $tenantId)) {
                $skippedIds[] = $id;
                $failed++;
                continue;
            }
            if (!empty($row->is_approved)) {
                // Repair pre-fix approvals that left status='pending'.
                $this->activatePendingStatus((int) $id, (int) $tenantId);
                $skippedIds[] = $id;
                continue;
            }
            if ($room !== null && $room <= 0) {
                $limitRefusedIds[] = $id;
                $skippedIds[] = $id;
                $failed++;
                continue;
            }
            try {
                $updated = DB::transaction(function () use ($adminId, $id, $tenantId): bool {
                    $target = $this->lockManageableSecurityTarget($adminId, $id, $tenantId);
                    if ($target === null || $this->brokerMayNotAdmit($target, (int) $tenantId)) {
                        return false;
                    }
                    // F-429: approving is not demoting. This wrote `member`
                    // unconditionally, which silently demoted a pending broker
                    // or administrator (O-111) and — because
                    // User::updateAdminFields() writes no flags — left an
                    // account holding is_tenant_super_admin reading `member`
                    // while it kept full authority. Preserve the existing role,
                    // exactly as the single-record approve() does.
                    User::updateAdminFields($id, [
                        'role' => $target['role'] ?? 'member',
                        'is_approved' => 1,
                        'tenant_id' => $tenantId,
                    ]);
                    $this->activatePendingStatus((int) $id, (int) $tenantId);
                    return true;
                }, 3);
                if (!$updated) {
                    $failed++;
                    $skippedIds[] = $id;
                    continue;
                }
                $userArr = (array) $row;
                $creditsAwarded = $this->grantWelcomeCredits($userArr, $adminId);
                $this->sendApprovalWelcomeEmail($userArr, $creditsAwarded);
                $this->sendApprovalInAppNotification($userArr, $creditsAwarded);
                $touchedIds[] = $id;
                $success++;
                if ($room !== null) {
                    $room--;
                }
            } catch (\Throwable $e) {
                Log::warning("[AdminUsers] bulk-approve failed for user #{$id}: " . $e->getMessage());
                $failed++;
                $skippedIds[] = $id;
            }
        }

        ActivityLog::log(
            $adminId,
            'admin_bulk_approve_users',
            'Bulk approved ' . count($touchedIds) . ' users'
        );
        $this->auditLogService->log('admin_bulk_approve_users', null, $adminId, [
            'user_ids' => $touchedIds,
            'skipped_ids' => $skippedIds,
            'limit_refused_ids' => $limitRefusedIds,
            'success' => $success,
            'failed' => $failed,
        ]);

        $tightest = $limitRefusedIds !== [] ? JoiningGate::tightest((int) $tenantId) : null;

        return $this->respondWithData([
            'success' => $success,
            'failed' => $failed,
            'skipped_ids' => $skippedIds,
            // Refused because "stop new members joining" had no room left.
            'limit_refused_ids' => $limitRefusedIds,
            'limit_refused_message' => $limitRefusedIds !== []
                ? JoiningGate::adminMessage($tightest ?? ['tenant_id' => (int) $tenantId, 'max' => 0], (int) $tenantId)
                : null,
        ]);
    }

    /** POST /api/v2/admin/users/bulk-suspend */
    public function bulkSuspend(): JsonResponse
    {
        // broker-or-admin: suspension is reversible; ban/delete stay admin-only.
        $adminId = $this->requireBrokerOrAdmin();
        $tenantId = $this->getTenantId();
        $this->rateLimit('admin_users_bulk', 10, 60);

        [$ids, $err] = $this->parseBulkIds('user_ids');
        if ($err) return $err;

        $reason = (string) $this->input('reason', __('svc_notifications.suspended_by_admin'));

        $placeholders = implode(',', array_fill(0, count($ids), '?'));
        $eligible = DB::select(
            "SELECT id, tenant_id, email, first_name, preferred_language, role, status,
                    is_admin, is_super_admin, is_tenant_super_admin, is_god
             FROM users WHERE tenant_id = ? AND id IN ({$placeholders})",
            array_merge([$tenantId], $ids)
        );
        // F-250: callers who may not lift a ban (F-169 rule) skip banned rows.
        $callerIsAdmin = $this->callerIsAdminTier();

        $eligibleById = [];
        foreach ($eligible as $row) {
            $eligibleById[(int) $row->id] = $row;
        }

        $success = 0;
        $failed = 0;
        $skippedIds = [];
        $touchedIds = [];

        foreach ($ids as $id) {
            if ($id === $adminId) {
                $skippedIds[] = $id;
                $failed++;
                continue;
            }
            if (!isset($eligibleById[$id])) {
                $skippedIds[] = $id;
                $failed++;
                continue;
            }
            $row = $eligibleById[$id];
            if (!$this->canManageSecurityTarget($adminId, (array) $row)) {
                $skippedIds[] = $id;
                $failed++;
                continue;
            }
            if (($row->status ?? '') === 'banned' && !$callerIsAdmin) {
                $skippedIds[] = $id;
                $failed++;
                continue;
            }
            try {
                $updated = DB::transaction(function () use ($adminId, $id, $tenantId, $callerIsAdmin): bool {
                    $target = $this->lockManageableSecurityTarget($adminId, $id, $tenantId);
                    if ($target === null) {
                        return false;
                    }
                    if (($target['status'] ?? '') === 'banned' && !$callerIsAdmin) {
                        return false;
                    }
                    DB::update(
                        "UPDATE users SET status = 'suspended' WHERE id = ? AND tenant_id = ?",
                        [$id, $tenantId]
                    );
                    // F-117 / F-688: stop pushes to the member's devices immediately.
                    app(TokenService::class)->forgetPushDestinations($id, $tenantId);
                    return true;
                }, 3);
                if (!$updated) {
                    $failed++;
                    $skippedIds[] = $id;
                    continue;
                }
                $this->notifySuspendedUser([
                    'id' => (int) $row->id,
                    'tenant_id' => (int) $row->tenant_id,
                    'email' => (string) $row->email,
                    'first_name' => $row->first_name ?? null,
                    'preferred_language' => $row->preferred_language ?? null,
                ], $id);
                $touchedIds[] = $id;
                $success++;
            } catch (\Throwable $e) {
                Log::warning("[AdminUsers] bulk-suspend failed for user #{$id}: " . $e->getMessage());
                $failed++;
                $skippedIds[] = $id;
            }
        }

        WithheldAuthor::forgetStoredAnswers($tenantId, ...$touchedIds);

        ActivityLog::log(
            $adminId,
            'admin_bulk_suspend_users',
            'Bulk suspended ' . count($touchedIds) . " users: {$reason}"
        );
        $this->auditLogService->log('admin_bulk_suspend_users', null, $adminId, [
            'user_ids' => $touchedIds,
            'skipped_ids' => $skippedIds,
            'success' => $success,
            'failed' => $failed,
            'reason' => $reason,
        ]);

        return $this->respondWithData([
            'success' => $success,
            'failed' => $failed,
            'skipped_ids' => $skippedIds,
        ]);
    }
}
