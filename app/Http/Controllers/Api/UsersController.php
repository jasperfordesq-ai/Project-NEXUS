<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Http\Controllers\Api;

use App\Core\EmailTemplateBuilder;
use App\Core\Mailer;
use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Http\Middleware\SetLocale;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Services\UserService;
use App\Services\Enterprise\GdprService;
use App\Services\EventConfigurationService;
use App\Services\ListingService;
use App\Services\MailchimpService;
use App\Services\Translation\MemberContentAutoTranslate;
use App\Models\Review;
use App\Models\User;
use App\Services\BlockUserService;
use App\Services\MemberRankingService;
use App\Services\MemberVerificationBadgeService;
use App\Services\OnboardingConfigService;
use App\Services\GamificationService;
use App\Services\GroupAccessService;
use App\Models\UserBadge;
use App\Support\Members\MemberProfileVisibility;
use App\Support\Wallet\MemberExchange;

/**
 * UsersController - User profiles, settings, preferences, sessions.
 *
 * Converted from delegation to direct static service calls.
 * All methods are now native Laravel — no legacy delegation remains.
 */
class UsersController extends BaseApiController
{
    protected bool $isV2Api = true;

    public function __construct(
        private readonly ListingService $listingService,
        private readonly MailchimpService $mailchimpService,
        private readonly UserService $userService,
        private readonly MemberRankingService $memberRankingService,
        private readonly EventConfigurationService $eventConfiguration,
        private readonly MemberVerificationBadgeService $verificationBadges,
    ) {}

    // ================================================================
    // PROFILE
    // ================================================================

    /**
     * GET /api/v2/users/me
     */
    public function me(): JsonResponse
    {
        $userId = $this->requireAuth();

        $profile = $this->userService->getOwnProfile($userId);

        if (!$profile) {
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        /*
         * The caller's super-panel reach, resolved server-side.
         *
         * 🔴 The UI must not infer this from flags. Whether a super-admin gets the
         * panel — and whether they get the whole installation or only their own
         * branch — depends on more than `is_tenant_super_admin`: the tenant must
         * allow sub-tenants AND have a usable materialised path, or
         * SuperPanelAccess refuses outright. A sidebar that guessed from flags
         * alone would offer a link that 403s, which is worse than no link.
         *
         * 'master'   — whole installation (the platform owner only)
         * 'regional' — a tenant super admin: its own community and every
         *              community below it, never one above or beside it
         *              (owner rule, 12 Oct 2026 — this read "own community
         *              ONLY" for one day, 11 Oct, under a reading the owner
         *              then reversed)
         * 'none'     — no super panel; hide the entry entirely
         */
        try {
            \App\Core\SuperPanelAccess::reset();
            $access = \App\Core\SuperPanelAccess::getAccess($userId);
            $profile['super_panel_level'] = !empty($access['granted'])
                ? (string) $access['level']
                : 'none';
        } catch (\Throwable $e) {
            // Never break /me over this — absent is treated as 'none' by the UI.
            $profile['super_panel_level'] = 'none';
        }

        /*
         * Whether this caller may create an Event in the current community,
         * resolved server-side by the same predicate POST /v2/events enforces.
         *
         * 🔴 The UI must not infer this from `events.creation_role` plus the
         * caller's role. The server decision also depends on the actor's account
         * being active and non-deleted, and on broker/coordinator failing closed
         * independently of any legacy admin flag. A client that guessed would
         * offer a Create button that 403s only after the whole form is filled
         * in — which is exactly the behaviour this field exists to remove.
         *
         * Absent is treated as `true` by the UI: a missing capability must not
         * hide the button on the open default, and the server refuses anyway.
         */
        try {
            $profile['can_create_events'] = $this->eventConfiguration->canCreate(
                (int) TenantContext::getId(),
                $userId,
            );
        } catch (\Throwable $e) {
            // Never break /me over this. Omit rather than guess, so the UI falls
            // back to showing the button and the server stays authoritative.
        }

        /*
         * Automatic translation of posts and listings, as the member's settings
         * page on the accessible website reads it from here. The EFFECTIVE value
         * (owner decision, 7 Nov 2026): the member's own choice, else their
         * community's. Read from the member's home community. Showing it unticked
         * while the community has it on would opt the member out the next time
         * they saved that form.
         */
        $homeTenantId = (int) ($profile['tenant_id'] ?? TenantContext::getId());
        $translation = MemberContentAutoTranslate::forMember($userId, $homeTenantId);
        if ($translation !== null) {
            $profile['auto_translate_ugc'] = $translation['auto_translate_ugc'];
            $profile['auto_translate_target_locale'] = $translation['auto_translate_target_locale'];
        }

        // Read by the same settings page for its "newest first" box. Missing,
        // it showed unticked and every save there switched the member's
        // newest-first feed off.
        $profile['prefers_chronological_feed'] = (bool) DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', $homeTenantId)
            ->value('prefers_chronological_feed');

        return $this->respondWithData($profile);
    }

    /**
     * PUT /api/v2/users/me
     */
    public function update(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('profile_update', 10, 60);

        $data = $this->getAllInput();

        $success = $this->userService->updateProfile($userId, $data);

        if (!$success) {
            $errors = $this->userService->getErrors();
            return $this->respondWithErrors($errors, 422);
        }

        $profile = $this->userService->getOwnProfile($userId);

        // Check if profile is now complete and award XP (one-time, guarded by awardXP)
        try {
            $hasName = !empty($profile['first_name']) && !empty($profile['last_name']);
            $hasBio = !empty($profile['bio']);
            $hasAvatar = !empty($profile['avatar_url']);
            if ($hasName && $hasBio && $hasAvatar) {
                \App\Services\GamificationService::awardXP($userId, \App\Services\GamificationService::XP_VALUES['complete_profile'], 'complete_profile', 'Completed profile');
            }
        } catch (\Throwable $e) {
            \Log::warning('Gamification XP award failed', ['action' => 'complete_profile', 'user' => $userId, 'error' => $e->getMessage()]);
        }

        return $this->respondWithData($profile);
    }

    /**
     * GET /api/v2/users/{id}
     */
    public function show(int $id): JsonResponse
    {
        $viewerId = $this->getOptionalUserId();

        $profile = $this->userService->getPublicProfile($id, $viewerId);

        if (!$profile) {
            $errors = $this->userService->getErrors();
            if (!empty($errors)) {
                $errorCode = $errors[0]['code'] ?? 'NOT_FOUND';
                if ($errorCode === 'FORBIDDEN') {
                    return $this->respondWithErrors($errors, 403);
                }
                if ($errorCode === 'PROFILE_INCOMPLETE') {
                    return $this->respondWithError('PROFILE_INCOMPLETE', __('api.user_profile_incomplete'), null, 404);
                }
                // Withheld by the owner's privacy setting, not missing. Still 404
                // so a restricted profile is not confirmed to exist by status
                // code alone — the code carries the distinction instead.
                if ($errorCode === 'PROFILE_PRIVATE') {
                    return $this->respondWithError('PROFILE_PRIVATE', __('api.user_profile_private'), null, 404);
                }
            }
            return $this->respondWithError('NOT_FOUND', __('api.user_not_found'), null, 404);
        }

        return $this->respondWithData($profile);
    }

    /**
     * GET /api/v2/users/search?q=
     */
    public function search(): JsonResponse
    {
        $this->rateLimit('user_search', 60, 60);
        $q = $this->query('q', '');
        $limit = $this->queryInt('limit', 20, 1, 100);

        $viewerId = $this->getOptionalUserId();
        $results = $this->userService->search($q, $limit, $viewerId);

        // Hide surnames from non-admin viewers
        $viewerIsAdmin = MemberProfileVisibility::viewerSeesSurnames($viewerId);
        if (!$viewerIsAdmin && isset($results['items'])) {
            $results['items'] = array_map(static function (array $u): array {
                unset($u['last_name']);
                return $u;
            }, $results['items']);
        }

        return $this->respondWithData($results);
    }

    /**
     * GET /api/v2/me/stats
     */
    public function stats(): JsonResponse
    {
        $userId = $this->requireAuth();

        $stats = $this->userService->getProfileStats($userId);

        return $this->respondWithData($stats);
    }

    // ================================================================
    // LISTINGS
    // ================================================================

    /**
     * GET /api/v2/users/me/listings
     */
    public function myListings(): JsonResponse
    {
        $id = $this->requireAuth();
        return $this->listings($id);
    }

    /**
     * GET /api/v2/users/{id}/listings
     */
    public function listings($id): JsonResponse
    {
        $id = (int) $id;
        $this->rateLimit('user_listings', 30, 60);

        // F-081: "listings by this member" is part of their profile, so the
        // member's own privacy_profile choice applies exactly as it does on
        // the profile page — same 404 and code, so a restricted member is not
        // confirmed by a different answer here.
        $viewerId = $this->getOptionalUserId();
        if (! MemberProfileVisibility::canView($id, $viewerId)) {
            return $this->respondWithError('PROFILE_PRIVATE', __('api.user_profile_private'), null, 404);
        }

        $limit = $this->queryInt('limit', 20, 1, 100);
        $type = $this->query('type');

        $filters = [
            'user_id' => $id,
            'limit'   => $limit,
        ];

        // Lets the owner (and an administrator) see their listings' exact
        // coordinates; everyone else gets them rounded (F-082).
        if ($viewerId !== null) {
            $filters['current_user_id'] = $viewerId;
            $filters['staff_review'] = ListingService::isListingStaff($viewerId);
        }

        if ($type && in_array($type, ['offer', 'request'])) {
            $filters['type'] = $type;
        }

        $cursor = $this->query('cursor');
        if ($cursor) {
            $filters['cursor'] = $cursor;
        }

        $result = $this->listingService->getAll($filters);

        return $this->respondWithData($result['items'], [
            'cursor'   => $result['cursor'],
            'has_more' => $result['has_more'],
            'limit'    => $limit,
        ]);
    }

    // ================================================================
    // PREFERENCES
    // ================================================================

    /**
     * GET /api/v2/users/me/preferences
     */
    public function getPreferences(): JsonResponse
    {
        $userId = $this->requireAuth();

        $profile = $this->userService->getOwnProfile($userId);
        $row = DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', TenantContext::getId())
            ->select(['theme_preferences', 'prefers_chronological_feed', 'auto_translate_ugc', MemberContentAutoTranslate::CHOSEN_AT_COLUMN, 'auto_translate_target_locale', 'preferred_language'])
            ->first();

        $themePreferences = is_string($row->theme_preferences ?? null)
            ? (json_decode((string) $row->theme_preferences, true) ?: [])
            : [];

        return $this->respondWithData([
            'privacy' => [
                'privacy_profile' => $profile['privacy_profile'] ?? 'public',
                'privacy_search'  => (bool) ($profile['privacy_search'] ?? true),
            ],
            'notifications' => $profile['notification_preferences'] ?? [],
            'accessibility' => [
                'large_text'        => (bool) ($themePreferences['large_text'] ?? false),
                'high_contrast'     => (bool) ($themePreferences['high_contrast'] ?? false),
                'reduced_motion'    => (bool) ($themePreferences['reduced_motion'] ?? false),
                'simplified_layout' => (bool) ($themePreferences['simplified_layout'] ?? false),
            ],
            'feed' => [
                'prefers_chronological' => (bool) ($row->prefers_chronological_feed ?? false),
            ],
            'translation' => [
                // Effective value: the member's own choice, else their community's.
                'auto_translate_ugc'           => $row !== null && MemberContentAutoTranslate::effective(
                    $row->auto_translate_ugc,
                    $row->{MemberContentAutoTranslate::CHOSEN_AT_COLUMN},
                    (int) TenantContext::getId(),
                ),
                'auto_translate_target_locale' => $row->auto_translate_target_locale
                    ?? ($row->preferred_language ?? null),
            ],
        ]);
    }

    /**
     * PUT /api/v2/users/me/preferences
     */
    public function updatePreferences(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('preferences_update', 20, 60);

        $data = $this->getAllInput();

        // Update privacy settings if provided
        if (isset($data['privacy']) && is_array($data['privacy'])) {
            $success = $this->userService->updatePrivacy($userId, $data['privacy']);
            if (!$success) {
                $errors = $this->userService->getErrors();
                return $this->respondWithErrors($errors, 422);
            }
        }

        // Update notification preferences if provided
        if (isset($data['notifications']) && is_array($data['notifications'])) {
            $success = $this->userService->updateNotificationPreferences($userId, $data['notifications']);
            if (! $success) {
                $errors = $this->userService->getErrors();
                $isValidationFailure = collect($errors)->contains(
                    fn (array $error): bool => ($error['code'] ?? null) === 'VALIDATION_ERROR',
                );

                return $this->respondWithErrors(
                    $errors ?: [[
                        'code' => 'UPDATE_FAILED',
                        'message' => __('api.user_prefs_update_failed'),
                    ]],
                    $isValidationFailure ? 422 : 500,
                );
            }
        }

        // AG35 — feed personalisation toggle (per-user)
        // AG38 — UGC auto-translate prefs (per-user)
        $userColumnUpdates = [];
        if (isset($data['feed']) && is_array($data['feed']) && array_key_exists('prefers_chronological', $data['feed'])) {
            $userColumnUpdates['prefers_chronological_feed'] = (bool) $data['feed']['prefers_chronological'];
        }
        if (isset($data['translation']) && is_array($data['translation'])) {
            if (array_key_exists('auto_translate_ugc', $data['translation'])) {
                // Also records whether this is the member's own choice or the
                // community's setting (owner decision, 7 Nov 2026).
                $userColumnUpdates += MemberContentAutoTranslate::columnsForSave(
                    (bool) $data['translation']['auto_translate_ugc'],
                    (int) TenantContext::getId(),
                );
            }
            if (array_key_exists('auto_translate_target_locale', $data['translation'])) {
                $loc = $data['translation']['auto_translate_target_locale'];
                $userColumnUpdates['auto_translate_target_locale'] = is_string($loc) && $loc !== ''
                    ? substr($loc, 0, 5)
                    : null;
            }
        }
        if (!empty($userColumnUpdates)) {
            DB::table('users')
                ->where('id', $userId)
                ->where('tenant_id', TenantContext::getId())
                ->update($userColumnUpdates);
        }

        $profile = $this->userService->getOwnProfile($userId);

        $row = DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', TenantContext::getId())
            ->select(['prefers_chronological_feed', 'auto_translate_ugc', MemberContentAutoTranslate::CHOSEN_AT_COLUMN, 'auto_translate_target_locale', 'preferred_language'])
            ->first();

        return $this->respondWithData([
            'privacy' => [
                'privacy_profile' => $profile['privacy_profile'] ?? 'public',
                'privacy_search'  => $profile['privacy_search'] ?? true,
            ],
            'notifications' => $profile['notification_preferences'] ?? [],
            'feed' => [
                'prefers_chronological' => (bool) ($row->prefers_chronological_feed ?? false),
            ],
            'translation' => [
                'auto_translate_ugc'           => $row !== null && MemberContentAutoTranslate::effective(
                    $row->auto_translate_ugc,
                    $row->{MemberContentAutoTranslate::CHOSEN_AT_COLUMN},
                    (int) TenantContext::getId(),
                ),
                'auto_translate_target_locale' => $row->auto_translate_target_locale
                    ?? ($row->preferred_language ?? null),
            ],
        ]);
    }

    // ================================================================
    // THEME / LANGUAGE
    // ================================================================

    /**
     * PUT /api/v2/users/me/theme
     */
    public function updateTheme(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('theme_update', 30, 60);

        $data = $this->getAllInput();
        $theme = $data['theme'] ?? null;

        $validThemes = ['light', 'dark', 'system'];
        if (!$theme || !in_array($theme, $validThemes)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                'Invalid theme. Must be one of: light, dark, system',
                'theme',
                400
            );
        }

        $success = DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', \App\Core\TenantContext::getId())
            ->update(['preferred_theme' => $theme]);

        if ($success === false) {
            return $this->respondWithError('UPDATE_FAILED', __('api.user_theme_update_failed'), null, 500);
        }

        return $this->respondWithData([
            'message' => __('api_controllers_2.users.theme_updated'),
            'theme'   => $theme,
        ]);
    }

    /**
     * PUT /api/v2/users/me/theme-preferences
     */
    public function updateThemePreferences(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('theme_prefs_update', 30, 60);

        $data = $this->getAllInput();

        // Validate accent_color (hex color)
        $accentColor = $data['accent_color'] ?? null;
        if ($accentColor !== null && !preg_match('/^#[0-9a-fA-F]{6}$/', $accentColor)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.user_invalid_accent_color'),
                'accent_color',
                400
            );
        }

        // Validate font_size
        $fontSize = $data['font_size'] ?? null;
        $validFontSizes = ['small', 'medium', 'large'];
        if ($fontSize !== null && !in_array($fontSize, $validFontSizes, true)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.user_invalid_font_size'),
                'font_size',
                400
            );
        }

        // Validate density
        $density = $data['density'] ?? null;
        $validDensities = ['compact', 'comfortable', 'spacious'];
        if ($density !== null && !in_array($density, $validDensities, true)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.user_invalid_density'),
                'density',
                400
            );
        }

        $booleanPreferences = [
            'large_text'        => 'large_text',
            'high_contrast'     => 'high_contrast',
            'reduced_motion'    => 'reduced_motion',
            'simplified_layout' => 'simplified_layout',
        ];
        $booleanValues = [];

        foreach ($booleanPreferences as $inputKey => $fieldName) {
            if (!array_key_exists($inputKey, $data)) {
                continue;
            }

            $value = $data[$inputKey];
            if (!is_bool($value)) {
                $value = filter_var($value, FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
            }

            if ($value === null) {
                return $this->respondWithError(
                    'VALIDATION_ERROR',
                    __('api.user_invalid_boolean_preference'),
                    $fieldName,
                    400
                );
            }

            $booleanValues[$fieldName] = $value;
        }

        $existingPreferences = DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', TenantContext::getId())
            ->value('theme_preferences');

        $existingPreferences = is_string($existingPreferences)
            ? (json_decode($existingPreferences, true) ?: [])
            : [];

        // Build preferences JSON while preserving keys omitted by partial updates.
        $preferences = array_merge([
            'accent_color'  => $accentColor ?? '#6366f1',
            'font_size'     => $fontSize ?? 'medium',
            'density'       => $density ?? 'comfortable',
            'large_text'    => false,
            'high_contrast' => false,
            'reduced_motion' => false,
            'simplified_layout' => false,
        ], array_intersect_key($existingPreferences, [
            'accent_color'       => true,
            'font_size'          => true,
            'density'            => true,
            'large_text'         => true,
            'high_contrast'      => true,
            'reduced_motion'     => true,
            'simplified_layout'  => true,
        ]));

        if ($accentColor !== null) {
            $preferences['accent_color'] = $accentColor;
        }
        if ($fontSize !== null) {
            $preferences['font_size'] = $fontSize;
        }
        if ($density !== null) {
            $preferences['density'] = $density;
        }

        foreach ($booleanValues as $fieldName => $value) {
            $preferences[$fieldName] = $value;
        }

        $success = DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', TenantContext::getId())
            ->update(['theme_preferences' => json_encode($preferences)]);

        if ($success === false) {
            return $this->respondWithError('UPDATE_FAILED', __('api.user_theme_prefs_update_failed'), null, 500);
        }

        return $this->respondWithData([
            'message'           => __('api.users.theme_updated'),
            'theme_preferences' => $preferences,
        ]);
    }

    /**
     * PUT /api/v2/users/me/language
     */
    public function updateLanguage(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('language_update', 30, 60);

        $data = $this->getAllInput();
        $language = $data['language'] ?? null;

        $validLanguages = TenantContext::getSetting('supported_languages', SetLocale::SUPPORTED_LOCALES);
        if (!is_array($validLanguages)) {
            $validLanguages = SetLocale::SUPPORTED_LOCALES;
        }
        if (!$language || !in_array($language, $validLanguages, true)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.invalid_language', ['lang' => (string) $language]),
                'language',
                400
            );
        }

        $success = DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', \App\Core\TenantContext::getId())
            ->update(['preferred_language' => $language]);

        if ($success === false) {
            return $this->respondWithError('UPDATE_FAILED', __('api.user_lang_update_failed'), null, 500);
        }

        // Update session so PHP admin views pick it up immediately
        if (session_status() === PHP_SESSION_ACTIVE) {
            $_SESSION['locale'] = $language;
        }

        return $this->respondWithData([
            'message'  => __('api.users.language_updated'),
            'language' => $language,
        ]);
    }

    // ================================================================
    // PASSWORD
    // ================================================================

    /**
     * POST /api/v2/users/me/password
     */
    public function updatePassword(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('password_change', 3, 60);

        $currentPassword = $this->input('current_password');
        $newPassword = $this->input('new_password');

        if (empty($currentPassword)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.user_current_password_required'), 'current_password', 400);
        }

        if (empty($newPassword)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.user_new_password_required'), 'new_password', 400);
        }

        $success = $this->userService->updatePassword($userId, $currentPassword, $newPassword);

        if (!$success) {
            $errors = $this->userService->getErrors();
            return $this->respondWithErrors($errors, 400);
        }

        return $this->respondWithData(['message' => __('api_controllers_2.users.password_updated')]);
    }

    // ================================================================
    // DELETE ACCOUNT
    // ================================================================

    /**
     * DELETE /api/v2/users/me
     */
    public function deleteAccount(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('delete_account', 1, 60);

        // Require password re-authentication before account deletion
        $password = $this->input('password', '');
        if (empty($password)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.user_password_required'), 'password', 400);
        }

        $tenantId = $this->getTenantId();
        $userRow = DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', $tenantId)
            ->select(['id', 'tenant_id', 'password_hash', 'email', 'first_name', 'name', 'preferred_language'])
            ->first();

        if (!$userRow || !password_verify($password, $userRow->password_hash)) {
            return $this->respondWithError('INVALID_PASSWORD', __('api.user_invalid_password'), 'password', 403);
        }

        // There is always at least one platform team member (owner, 17 Nov
        // 2026). The database refuses the erasure itself; asked here first so
        // the answer says why, and nothing is erased or emailed.
        if (\App\Support\Authorization\PlatformTeam::isLastMember($userId)) {
            return $this->respondWithError(
                \App\Support\Authorization\PlatformTeam::LAST_MEMBER_CODE,
                __('api.platform_team_last_member'),
                null,
                422
            );
        }

        // Capture contact details (and preferred locale) before anonymization
        $userEmail  = $userRow->email;
        $userLocale = $userRow->preferred_language ?? null;

        // Full GDPR Article 17 erasure — purges messages, tokens, passkeys,
        // listings, AI chat, uploaded files and the Meilisearch index (and
        // anonymizes + deactivates the users row), not the shallow PII-column
        // wipe the previous UserService path performed.
        //
        // Build a tenant-scoped instance explicitly: GdprService captures its
        // tenant at construction, while controller dependencies may be resolved
        // before the request tenant is guaranteed to be set. That could otherwise
        // scope the erasure to the wrong tenant (a 0-row, silent no-op).
        // $tenantId was already resolved above for the user lookup.
        try {
            (new GdprService($tenantId))->executeAccountDeletion($userId);
        } catch (\Throwable $e) {
            Log::error('[UsersController] deleteAccount GDPR erasure failed', [
                'user_id' => $userId,
                'error'   => $e->getMessage(),
            ]);
            return $this->respondWithError('DELETE_FAILED', __('api.user_delete_failed'), null, 500);
        }

        // Notify tenant admins that a member exercised their right to erasure.
        // Dispatched AFTER a successful erasure and carries the pre-anonymisation
        // display name — the users row is now anonymised, so a queued listener
        // could no longer look it up. Best-effort: never fail the response.
        try {
            \App\Events\GdprActionOccurred::dispatch(
                $userId,
                (int) $tenantId,
                \App\Events\GdprActionOccurred::ACTION_ACCOUNT_DELETION,
                null,
                null,
                null,
                $userRow->first_name ?? $userRow->name ?? null,
            );
        } catch (\Throwable $e) {
            Log::warning('[UsersController] deleteAccount admin-notification dispatch failed', [
                'user_id' => $userId,
                'error'   => $e->getMessage(),
            ]);
        }

        // Send farewell confirmation to the now-anonymized account's original email
        // (render in the user's pre-deletion preferred locale, since the account is
        // anonymized by this point and has no locale we can query).
        try {
            if (!empty($userEmail) && filter_var($userEmail, FILTER_VALIDATE_EMAIL)) {
                $mailTenantId = (int) ($userRow->tenant_id ?: $tenantId);
                LocaleContext::withLocale($userLocale, function () use ($userRow, $userEmail, $mailTenantId) {
                    $userName = $userRow->first_name ?? $userRow->name ?? __('emails.common.fallback_name');
                    $community = TenantContext::getName();
                    $html = EmailTemplateBuilder::make()
                        ->theme('warning')
                        ->title(__('emails_misc.admin_actions.self_deletion_title'))
                        ->salutation(__('emails_misc.admin_actions.self_deletion_greeting', ['name' => $userName]))
                        ->paragraph(__('emails_misc.admin_actions.self_deletion_body', ['community' => $community]))
                        ->paragraph(__('emails_misc.admin_actions.self_deletion_body_contact'))
                        ->render();
                    if (!\App\Services\EmailDispatchService::sendRaw(
                        $userEmail,
                        __('emails_misc.admin_actions.self_deletion_subject', ['community' => $community]),
                        $html,
                        null,
                        null,
                        null,
                        'account_deleted',
                        ['tenant_id' => $mailTenantId]
                    )) {
                        Log::warning('[UsersController] deleteAccount farewell email returned false', [
                            'user_id' => $userRow->id ?? null,
                        ]);
                    }
                });
            }
        } catch (\Throwable $e) {
            Log::warning('[UsersController] deleteAccount farewell email failed', ['user_id' => $userId, 'error' => $e->getMessage()]);
        }

        return $this->respondWithData(['message' => __('api_controllers_2.users.account_deleted')]);
    }

    // ================================================================
    // NOTIFICATION PREFERENCES
    // ================================================================

    /**
     * GET /api/v2/users/me/notifications
     */
    public function notificationPreferences(): JsonResponse
    {
        $userId = $this->requireAuth();
        $tenantId = TenantContext::getId();

        $prefs = User::getNotificationPreferences($userId);

        // `federation_notifications_enabled` lives on the users column,
        // not in the notification_preferences JSON. Include it in the
        // payload so the React settings UI can render a toggle for it.
        $fedEnabled = (bool) (DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', $tenantId)
            ->value('federation_notifications_enabled') ?? 1);

        return $this->respondWithData([
            'email_messages'                => (bool) ($prefs['email_messages'] ?? true),
            'email_listings'                => (bool) ($prefs['email_listings'] ?? true),
            'email_digest'                  => (bool) ($prefs['email_digest'] ?? false),
            'email_connections'             => (bool) ($prefs['email_connections'] ?? true),
            'email_transactions'            => (bool) ($prefs['email_transactions'] ?? true),
            'email_reviews'                 => (bool) ($prefs['email_reviews'] ?? true),
            'email_events'                  => (bool) ($prefs['email_events'] ?? true),
            'email_gamification_digest'     => (bool) ($prefs['email_gamification_digest'] ?? true),
            'email_gamification_milestones' => (bool) ($prefs['email_gamification_milestones'] ?? true),
            'email_org_payments'            => (bool) ($prefs['email_org_payments'] ?? true),
            'email_org_transfers'           => (bool) ($prefs['email_org_transfers'] ?? true),
            'email_org_membership'          => (bool) ($prefs['email_org_membership'] ?? true),
            'email_org_admin'               => (bool) ($prefs['email_org_admin'] ?? true),
            'caring_smart_nudges'           => (bool) ($prefs['caring_smart_nudges'] ?? true),
            'federation_notifications_enabled' => $fedEnabled,
            'push_enabled'                  => (bool) ($prefs['push_enabled'] ?? true),
            'push_campaigns_opted_in'       => (bool) ($prefs['push_campaigns_opted_in'] ?? false),
            // Show the first line of a new message in the device push (opt-in, 80 chars).
            'push_show_message_preview'     => (bool) ($prefs['push_show_message_preview'] ?? false),
        ]);
    }

    /**
     * PUT /api/v2/users/me/notifications
     */
    public function updateNotificationPreferences(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('update_notifications', 10, 60);

        $data = $this->getAllInput();

        $prefs = [];
        $invalidKey = null;
        $allowedKeys = [
            'email_messages', 'email_listings', 'email_digest',
            'email_connections', 'email_transactions', 'email_reviews', 'email_events',
            'email_gamification_digest', 'email_gamification_milestones',
            'email_org_payments', 'email_org_transfers', 'email_org_membership', 'email_org_admin',
            'caring_smart_nudges',
            'push_enabled', 'push_campaigns_opted_in', 'push_show_message_preview',
        ];

        foreach ($allowedKeys as $key) {
            if (array_key_exists($key, $data)) {
                $normalized = filter_var($data[$key], FILTER_VALIDATE_BOOL, FILTER_NULL_ON_FAILURE);
                if ($normalized === null) {
                    $invalidKey = $key;
                    break;
                }
                $prefs[$key] = $normalized;
            }
        }

        $hasFederationPreference = array_key_exists('federation_notifications_enabled', $data);
        $federationPreference = null;
        if ($invalidKey === null && $hasFederationPreference) {
            $federationPreference = filter_var(
                $data['federation_notifications_enabled'],
                FILTER_VALIDATE_BOOL,
                FILTER_NULL_ON_FAILURE,
            );
            if ($federationPreference === null) {
                $invalidKey = 'federation_notifications_enabled';
            }
        }

        if ($invalidKey !== null) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                __('api.user_invalid_notification_preference', ['field' => $invalidKey]),
                $invalidKey,
                422,
            );
        }

        if (empty($prefs) && !$hasFederationPreference) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.user_no_valid_prefs'), null, 400);
        }

        $success = $prefs === [] || User::updateNotificationPreferences($userId, $prefs);

        // `federation_notifications_enabled` is a column, not part of the
        // notification_preferences JSON. Update it separately when present.
        if ($hasFederationPreference) {
            try {
                $tenantId = TenantContext::getId();
                DB::table('users')
                    ->where('id', $userId)
                    ->where('tenant_id', $tenantId)
                    ->update([
                        'federation_notifications_enabled' => $federationPreference ? 1 : 0,
                        'updated_at' => now(),
                    ]);
            } catch (\Throwable $e) {
                $success = false;
                Log::warning('Failed to update federation_notifications_enabled', [
                    'user_id' => $userId,
                    'error'   => $e->getMessage(),
                ]);
            }
        }

        if (!$success) {
            return $this->respondWithError('UPDATE_FAILED', __('api.user_prefs_update_failed'), null, 500);
        }

        return $this->respondWithData(['message' => __('api_controllers_2.users.prefs_updated')]);
    }

    // ================================================================
    // CONSENT / GDPR
    // ================================================================

    /**
     * GET /api/v2/users/me/consent
     */
    public function getConsent(): JsonResponse
    {
        $userId = $this->requireAuth();

        $consents = (new GdprService($this->getTenantId()))->getUserConsents($userId);

        return $this->respondWithData($consents);
    }

    /**
     * PUT /api/v2/users/me/consent
     */
    public function updateConsent(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('update_consent', 10, 60);

        $data = $this->getAllInput();
        $slug = trim($data['slug'] ?? '');
        $given = (bool) ($data['given'] ?? false);

        if (empty($slug)) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.user_consent_slug_required'), 'slug', 400);
        }

        try {
            $result = (new GdprService($this->getTenantId()))->updateUserConsent($userId, $slug, $given);

            // Sync newsletter subscription when marketing_email consent changes
            if ($slug === 'marketing_email') {
                $this->syncNewsletterFromConsent($userId, $given);
            }

            return $this->respondWithData($result);
        } catch (\InvalidArgumentException $e) {
            // 🔴 An unrecognised consent slug is a rejected INPUT, not a server fault.
            // GdprService throws InvalidArgumentException ("Invalid consent type: ...") when
            // the slug is not in `consent_types`, and this was answered with a 500. Three
            // consequences, all seen: it raises a false alarm in error monitoring for what
            // is really a bad request; a client cannot tell "your value is wrong" from "we
            // broke", so it cannot show a useful message; and on the accessible frontend the
            // whole profile save reports as failed even though the name and photo saved,
            // because a 500 is indistinguishable from a genuine outage.
            //
            // The message is deliberately the existing translated one rather than a new
            // key — only the status and error code change, so no locale is left behind.
            Log::warning('Consent update rejected: unknown consent type', [
                'user' => $userId,
                'slug' => $slug,
                'error' => $e->getMessage(),
            ]);

            return $this->respondWithError('VALIDATION_ERROR', __('api.user_consent_update_failed'), 'slug', 422);
        } catch (\Exception $e) {
            Log::error('Consent update failed', ['user' => $userId, 'slug' => $slug, 'error' => $e->getMessage()]);
            return $this->respondWithError('CONSENT_UPDATE_FAILED', __('api.user_consent_update_failed'), null, 500);
        }
    }

    /**
     * POST /api/v2/users/me/gdpr-request
     */
    public function createGdprRequest(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('gdpr_request', 5, 3600);

        $data = $this->getAllInput();
        $type = trim($data['type'] ?? '');
        $notes = $data['notes'] ?? null;

        $validTypes = ['access', 'erasure', 'portability', 'rectification', 'restriction', 'objection'];

        if (!in_array($type, $validTypes, true)) {
            return $this->respondWithError(
                'VALIDATION_ERROR',
                'Invalid request type. Valid types: ' . implode(', ', $validTypes),
                'type',
                400
            );
        }

        // F-308: an erasure request is the third door to irreversible account
        // deletion. It must be as hard to open as the other two — DELETE
        // /v2/users/me and POST /gdpr/delete-account both require and verify
        // the password — so a bearer token alone cannot queue it.
        $isErasure = $type === 'erasure';
        if ($isErasure) {
            $password = $data['password'] ?? '';
            if (!is_string($password) || $password === '') {
                return $this->respondWithError('VALIDATION_ERROR', __('api.password_required'), 'password', 400);
            }
            $passwordHash = DB::table('users')
                ->where('id', $userId)
                ->where('tenant_id', $this->getTenantId())
                ->value('password_hash');
            if (!is_string($passwordHash) || !password_verify($password, $passwordHash)) {
                return $this->respondWithError('INVALID_PASSWORD', __('api.invalid_password'), 'password', 403);
            }
        }

        try {
            $result = (new GdprService($this->getTenantId()))->createRequest($userId, $type, [
                'notes'    => $notes,
                'metadata' => [
                    'source'        => 'user_settings',
                    'user_agent'    => request()->header('User-Agent', ''),
                    'requested_via' => 'api',
                ],
            ]);

            // F-308: same session handling as POST /gdpr/delete-account — a
            // recorded erasure request ends every active session, so another
            // device or a copied token cannot carry on as the member (and the
            // member gets a visible signal that the request was made).
            if ($isErasure && app(\App\Services\TokenService::class)->revokeAllTokensForUser(
                $userId,
                'account_deletion_request'
            ) < 1) {
                Log::error('GDPR erasure request recorded but sessions could not be revoked', [
                    'user' => $userId,
                    'request_id' => $result['id'] ?? null,
                ]);
                return $this->respondWithError('REQUEST_FAILED', __('api.user_request_failed'), null, 500);
            }

            // Acknowledge the request by email so the member has a record of it —
            // the Privacy settings UI promises a confirmation email. Best-effort:
            // a mail failure must never fail the request. Rendered in the
            // recipient's preferred language per the platform i18n rule.
            $this->sendGdprRequestConfirmation($userId);

            $payload = [
                'request_id' => $result['id'],
                'type'       => $type,
                'status'     => 'pending',
                'message'    => __('api.users.gdpr_request_submitted'),
            ];
            if ($isErasure) {
                $payload['logout_required'] = true;
            }

            return $this->respondWithData($payload, null, 201);
        } catch (\RuntimeException $e) {
            return $this->respondWithError('DUPLICATE_REQUEST', __('api.user_duplicate_request'), null, 409);
        } catch (\Exception $e) {
            Log::error('GDPR request creation failed', ['user' => $userId, 'type' => $type, 'error' => $e->getMessage()]);
            return $this->respondWithError('REQUEST_FAILED', __('api.user_request_failed'), null, 500);
        }
    }

    /**
     * Send a confirmation email acknowledging a freshly-created GDPR data-rights
     * request. Best-effort and self-contained: any failure is logged and
     * swallowed so it can never break the request itself.
     */
    private function sendGdprRequestConfirmation(int $userId): void
    {
        try {
            $tenantId = TenantContext::getId();
            $userRow = DB::table('users')
                ->where('id', $userId)
                ->where('tenant_id', $tenantId)
                ->select(['email', 'first_name', 'name', 'preferred_language'])
                ->first();

            $recipientEmail = $userRow->email ?? '';
            if (!$userRow || empty($recipientEmail) || !filter_var($recipientEmail, FILTER_VALIDATE_EMAIL)) {
                return;
            }

            LocaleContext::withLocale($userRow->preferred_language ?? null, function () use ($userRow, $recipientEmail, $tenantId) {
                $userName  = $userRow->first_name ?? $userRow->name ?? __('emails.common.fallback_name');
                $community = TenantContext::getName();
                $html = EmailTemplateBuilder::make()
                    ->theme('brand')
                    ->title(__('emails.gdpr_request.title'))
                    ->salutation(__('emails.gdpr_request.greeting', ['name' => $userName]))
                    ->paragraph(__('emails.gdpr_request.body', ['community' => $community]))
                    ->paragraph(__('emails.gdpr_request.body_contact'))
                    ->render();

                \App\Services\EmailDispatchService::sendRaw(
                    $recipientEmail,
                    __('emails.gdpr_request.subject', ['community' => $community]),
                    $html,
                    null,
                    null,
                    null,
                    'gdpr_request',
                    ['tenant_id' => (int) $tenantId]
                );
            });
        } catch (\Throwable $e) {
            Log::warning('[UsersController] GDPR request confirmation email failed', [
                'user'  => $userId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    // ================================================================
    // SESSIONS
    // ================================================================

    /**
     * GET /api/v2/users/me/sessions
     */
    public function sessions(): JsonResponse
    {
        $userId = $this->requireAuth();
        $tenantId = TenantContext::getId();

        $rows = DB::table('sessions')
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->where(function ($q) {
                $q->whereNull('expires_at')
                  ->orWhere('expires_at', '>', now());
            })
            ->orderByDesc('last_activity')
            ->limit(20)
            ->select(['id', 'ip_address', 'user_agent', 'device_type', 'last_activity', 'created_at'])
            ->get();

        $currentSessionId = session_id() ?: '';

        $sessions = $rows->map(function ($row) use ($currentSessionId) {
            $ua = $row->user_agent ?? '';
            return [
                'id'          => $row->id,
                'device'      => $this->parseDevice($ua, $row->device_type ?? 'unknown'),
                'browser'     => $this->parseBrowser($ua),
                'ip_address'  => $row->ip_address ?? '',
                'last_active' => $row->last_activity ?? $row->created_at,
                'is_current'  => $row->id === $currentSessionId,
            ];
        })->all();

        return $this->respondWithData($sessions);
    }

    // ================================================================
    // NEARBY MEMBERS
    // ================================================================

    /**
     * GET /api/v2/members/nearby
     */
    public function nearby(): JsonResponse
    {
        $currentUserId = $this->getOptionalUserId();

        $lat = $this->query('lat');
        $lon = $this->query('lon');

        if ($lat === null || $lon === null) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.event_lat_lon_required'), null, 400);
        }

        $lat = (float) $lat;
        $lon = (float) $lon;

        if ($lat < -90 || $lat > 90) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.event_lat_range'), 'lat', 400);
        }
        if ($lon < -180 || $lon > 180) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.event_lon_range'), 'lon', 400);
        }

        // Accept both 'limit' (frontend sends this) and 'per_page' for backwards compat
        $limit = $this->queryInt('limit', 0, 1, 100);
        if ($limit === 0) {
            $limit = $this->queryInt('per_page', 20, 1, 100);
        }

        $offset = max((int) request()->query('offset', 0), 0);

        $filters = [
            'radius_km' => min(500.0, max(0.1, (float) $this->query('radius_km', '25'))),
            'limit'     => $limit,
            'offset'    => $offset,
            'q'         => trim((string) $this->query('q', '')),
        ];

        $result = $this->userService->getNearby($lat, $lon, $filters, $currentUserId);

        return $this->respondWithData($this->withVerificationBadges($result['items'], $currentUserId), [
            'search' => [
                'type'      => 'nearby',
                'lat'       => $lat,
                'lon'       => $lon,
                'radius_km' => $filters['radius_km'],
            ],
            'per_page'    => $filters['limit'],
            'total_items' => $result['total'] ?? null,
            'has_more'    => $result['has_more'],
        ]);
    }

    // ================================================================
    // NOTIFICATION SETTINGS (legacy v1 — push_enabled, context settings)
    // ================================================================

    /**
     * GET /api/v2/notifications/settings
     *
     * Returns the authenticated user's per-context notification frequency
     * rows from `notification_settings`. Used by the settings UI to render
     * the global digest selector ("off / instant / daily / weekly") plus
     * per-group / per-thread overrides.
     */
    public function getSettings(): JsonResponse
    {
        $userId = $this->requireAuth();

        $rows = DB::table('notification_settings')
            ->where('user_id', $userId)
            ->select(['context_type', 'context_id', 'frequency'])
            ->get();

        // Default the global row to 'off' so the UI shows the spam-safe
        // default until the user explicitly picks a frequency. Matches the
        // dispatcher's fallback in NotificationDispatcher::getFrequencySetting.
        $global = $rows->firstWhere('context_type', 'global');
        $globalFrequency = $global->frequency ?? 'off';

        $perGroup = $rows->where('context_type', 'group')->map(fn ($r) => [
            'group_id'  => (int) $r->context_id,
            'frequency' => $r->frequency,
        ])->values();

        $perThread = $rows->where('context_type', 'thread')->map(fn ($r) => [
            'thread_id' => (int) $r->context_id,
            'frequency' => $r->frequency,
        ])->values();

        return $this->success([
            'global_frequency' => $globalFrequency,
            'per_group'        => $perGroup,
            'per_thread'       => $perThread,
        ]);
    }

    /**
     * POST /api/notifications/settings
     */
    public function updateSettings(): JsonResponse
    {
        $userId = $this->requireAuth();

        $input = $this->getAllInput();

        // Handle push_enabled preference update (from PWA subscription)
        if (isset($input['push_enabled'])) {
            try {
                $pushEnabled = $input['push_enabled'] ? 1 : 0;

                $currentPrefs = User::getNotificationPreferences($userId);
                $currentPrefs['push_enabled'] = $pushEnabled;
                User::updateNotificationPreferences($userId, $currentPrefs);

                return $this->success(['push_enabled' => $pushEnabled]);
            } catch (\Exception $e) {
                Log::error('Failed to update push notification setting', ['user' => $userId, 'error' => $e->getMessage()]);
                return $this->error(__('api_controllers_2.users.notification_settings_update_failed'), 500);
            }
        }

        $contextType = $input['context_type'] ?? null;
        $contextId = $input['context_id'] ?? null;
        $frequency = $input['frequency'] ?? null;

        if (!in_array($contextType, ['global', 'group', 'thread'])) {
            return $this->error(__('api_controllers_2.users.invalid_context_type'), 400);
        }

        if (!in_array($frequency, ['instant', 'daily', 'weekly', 'monthly', 'off'])) {
            return $this->error(__('api_controllers_2.users.invalid_frequency'), 400);
        }
        if ($frequency === 'weekly') {
            $frequency = 'monthly';
        }

        if ($contextType === 'global') {
            $contextId = 0;
        } else {
            if (!$contextId) {
                return $this->error(__('api_controllers_2.users.context_id_required'), 400);
            }
            $contextId = (int) $contextId;

            // Validate context_id belongs to the user's tenant
            if ($contextType === 'group') {
                if (! GroupAccessService::canViewMemberContent($contextId, $userId)) {
                    return $this->error(__('api_controllers_2.users.invalid_group_id'), 400);
                }
            } elseif ($contextType === 'thread') {
                // E-145 data-04: this looked the thread up in a message_threads
                // table that has never existed, so it always answered 500. No
                // table matches what the setting would mean: conversations live
                // in `conversations`, while the only reader of 'thread' settings
                // (NotificationDispatcher::getFrequencySetting) treats the id as
                // a group discussion, and nothing dispatches with a 'thread'
                // context. A saved setting could never take effect, so say so.
                return $this->error(
                    __('api_controllers_2.users.thread_notification_settings_unavailable'),
                    422,
                    'THREAD_SETTINGS_UNAVAILABLE'
                );
            }
        }

        try {
            DB::table('notification_settings')->updateOrInsert(
                [
                    'user_id'      => $userId,
                    'context_type' => $contextType,
                    'context_id'   => $contextId,
                ],
                ['frequency' => $frequency]
            );

            return $this->success(true);
        } catch (\Exception $e) {
            Log::error('Failed to update notification settings', ['user' => $userId, 'error' => $e->getMessage()]);
            return $this->error(__('api_controllers_2.users.notification_settings_update_failed'), 500);
        }
    }

    // ================================================================
    // AVATAR UPLOAD
    // ================================================================

    /**
     * PUT /api/v2/users/me/avatar
     *
     * Upload a new avatar for the authenticated user. Uses request()->file() (Laravel native).
     * Field name: 'avatar'
     */
    public function updateAvatar(): JsonResponse
    {
        $userId = $this->requireAuth();
        $this->rateLimit('avatar_upload', 5, 60);

        $file = request()->file('avatar');
        if (!$file || !$file->isValid()) {
            return $this->respondWithError('VALIDATION_ERROR', __('api.user_no_avatar_uploaded'), 'avatar', 400);
        }

        // Build a $_FILES-compatible array for $this->userService->updateAvatar()
        $fileArray = [
            'name'     => $file->getClientOriginalName(),
            'type'     => $file->getMimeType(),
            'tmp_name' => $file->getRealPath(),
            'error'    => UPLOAD_ERR_OK,
            'size'     => $file->getSize(),
        ];

        $avatarUrl = $this->userService->updateAvatar($userId, $fileArray);

        if (!$avatarUrl) {
            $errors = $this->userService->getErrors();
            return $this->respondWithErrors($errors, 400);
        }

        return $this->respondWithData(['avatar_url' => $avatarUrl]);
    }

    // ================================================================
    // PRIVATE HELPERS
    // ================================================================

    /**
     * Sync newsletter subscription based on marketing_email consent
     */
    private function syncNewsletterFromConsent(int $userId, bool $subscribed): void
    {
        try {
            $user = User::findById($userId);
            if (!$user) {
                return;
            }

            $email = $user['email'];
            $existing = \App\Models\NewsletterSubscriber::findByEmail($email);

            if ($subscribed) {
                if (!$existing) {
                    \App\Models\NewsletterSubscriber::createConfirmed(
                        $email,
                        $user['first_name'],
                        $user['last_name'],
                        'gdpr_settings',
                        $userId
                    );
                } elseif ($existing['status'] === 'unsubscribed') {
                    \App\Models\NewsletterSubscriber::setStatusById((int) $existing['id'], 'active');
                }

                try {
                    $mailchimp = $this->mailchimpService;
                    $mailchimp->subscribe($email, $user['first_name'], $user['last_name']);
                } catch (\Throwable $e) {
                    \Illuminate\Support\Facades\Log::warning("Mailchimp Subscribe Failed: " . $e->getMessage());
                }
            } else {
                if ($existing && $existing['status'] === 'active') {
                    \App\Models\NewsletterSubscriber::setStatusById((int) $existing['id'], 'unsubscribed');

                    try {
                        $mailchimp = $this->mailchimpService;
                        $mailchimp->unsubscribe($email);
                    } catch (\Throwable $e) {
                        \Illuminate\Support\Facades\Log::warning("Mailchimp Unsubscribe Failed: " . $e->getMessage());
                    }
                }
            }
        } catch (\Throwable $e) {
            \Illuminate\Support\Facades\Log::warning("Newsletter Sync From Consent Failed: " . $e->getMessage());
        }
    }

    /**
     * Parse browser name and version from user agent string
     */
    private function parseBrowser(string $ua): string
    {
        if (empty($ua)) {
            return 'Unknown';
        }

        if (preg_match('/Edg[e\/]?([\d.]+)/i', $ua, $m)) {
            return 'Edge ' . intval($m[1]);
        }
        if (preg_match('/OPR\/([\d.]+)/i', $ua, $m)) {
            return 'Opera ' . intval($m[1]);
        }
        if (preg_match('/Chrome\/([\d.]+)/i', $ua, $m)) {
            return 'Chrome ' . intval($m[1]);
        }
        if (preg_match('/Firefox\/([\d.]+)/i', $ua, $m)) {
            return 'Firefox ' . intval($m[1]);
        }
        if (preg_match('/Safari\/([\d.]+)/i', $ua) && preg_match('/Version\/([\d.]+)/i', $ua, $m)) {
            return 'Safari ' . intval($m[1]);
        }

        return 'Unknown';
    }

    /**
     * Parse device/OS from user agent string
     */
    private function parseDevice(string $ua, string $deviceType): string
    {
        if (empty($ua)) {
            return ucfirst($deviceType);
        }

        if (preg_match('/iPhone/i', $ua)) {
            return 'iPhone';
        }
        if (preg_match('/iPad/i', $ua)) {
            return 'iPad';
        }
        if (preg_match('/Android/i', $ua)) {
            return 'Android';
        }
        if (preg_match('/Windows NT 10/i', $ua)) {
            return 'Windows';
        }
        if (preg_match('/Macintosh/i', $ua)) {
            return 'Mac';
        }
        if (preg_match('/Linux/i', $ua)) {
            return 'Linux';
        }

        return ucfirst($deviceType);
    }


    /**
     * GET /api/v2/users — Member directory listing
     * Migrated from legacy closure in httpdocs/routes/users.php
     */
    public function index(): JsonResponse
    {
        $this->rateLimit('member_directory', 60, 60);
        $request = request();
        $tenantId = $this->getTenantId();
        $viewerId = $this->getOptionalUserId();
        $viewer = Auth::user();
        $viewerIsAdmin = MemberProfileVisibility::viewerIsAdmin($viewerId);
        // E-122: surnames are for staff of the community — brokers and
        // coordinators too. $viewerIsAdmin above still decides, alone, whose
        // connections-only profile is listed.
        $viewerSeesSurnames = MemberProfileVisibility::viewerSeesSurnames($viewerId);
        // Hours given are what a member was paid for helping, so their joins
        // below go by receiver_id; hours received go by sender_id.
        $exchange = MemberExchange::sql();
        $shownReviews = Review::SHOWN_SQL;

        $limit = $this->queryInt('limit', 50, 1, 100);
        $offset = max((int) $request->query('offset', 0), 0);
        $search = $request->query('q', '');
        $sort = (string) $request->query('sort', '');
        if ($sort === '') {
            $sort = $this->memberRankingService->isEnabled() ? 'communityrank' : 'name';
        }
        $order = strtoupper($request->query('order', 'ASC'));
        if (!in_array($order, ['ASC', 'DESC'])) {
            $order = 'ASC';
        }

        if ($sort === 'communityrank' && $this->memberRankingService->isEnabled()) {
            $ranked = $this->memberRankingService->rankMembers(
                $tenantId,
                $limit,
                $offset,
                $search,
                $viewerId,
                $viewer && $viewer->latitude !== null ? (float) $viewer->latitude : null,
                $viewer && $viewer->longitude !== null ? (float) $viewer->longitude : null
            );

            $totalCount = $ranked['total'];
            // Offsets index the (possibly cached) ranking, so paging must
            // follow that ranking's length. A member hidden since it was
            // cached is filtered from the page, but must not end paging early.
            $rankedTotal = (int) $ranked['total'];
            $orderedIds = array_map(
                static fn (array $member): int => (int) ($member['user_id'] ?? 0),
                $ranked['items']
            );
            $rankByUserId = [];
            foreach ($ranked['items'] as $member) {
                $rankByUserId[(int) $member['user_id']] = $member;
            }

            $users = [];
            if (!empty($orderedIds)) {
                $placeholders = implode(',', array_fill(0, count($orderedIds), '?'));
                $orderPlaceholders = implode(',', array_fill(0, count($orderedIds), '?'));
                // CommunityRank may return a three-minute cached ID list.
                // Recheck the current directory policy before loading profile
                // fields: a connection, approval or search opt-in may have
                // changed since the cache was written.
                $detailWhere = "u.tenant_id = ? AND u.status = 'active' AND u.is_approved = 1"
                    . " AND u.id IN ($placeholders)"
                    . ' AND (u.privacy_search = 1 OR u.privacy_search IS NULL)';
                if ($viewerId) {
                    $detailWhere .= ' AND u.id != ?';
                }
                foreach (OnboardingConfigService::getVisibilitySqlConditions($tenantId) as $condition) {
                    $detailWhere .= " AND ($condition)";
                }
                [$profileSql, $profileParams] = MemberProfileVisibility::sqlCondition(
                    $tenantId, $viewerId, 'u', $viewerIsAdmin
                );
                if ($profileSql !== '') {
                    $detailWhere .= " AND ($profileSql)";
                }
                $sql = "SELECT u.id,
                               CASE
                                   WHEN u.profile_type = 'organisation' AND u.organization_name IS NOT NULL AND u.organization_name != '' THEN u.organization_name
                                   ELSE CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))
                               END as name,
                               u.first_name, u.last_name,
                               -- profile_type MUST be selected: the surname-privacy step
                               -- below reads it to decide whether the name may be
                               -- shortened to a first name. Without it the check read
                               -- 'individual' for everyone and replaced an organisation's
                               -- trading name with its contact person's first name.
                               u.profile_type, u.organization_name,
                               u.avatar_url as avatar,
                               COALESCE(u.tagline, LEFT(u.bio, 120)) as tagline,
                               u.location, u.latitude, u.longitude,
                               u.created_at, u.last_login_at, u.is_verified,
                               COALESCE(u.xp, 0) as xp, COALESCE(u.level, 0) as level,
                               r.avg_rating as rating,
                               COALESCE(tg.total_given, 0) as total_hours_given,
                               COALESCE(tr.total_received, 0) as total_hours_received,
                               COALESCE(lo.offer_count, 0) as offer_count,
                               COALESCE(lreq.request_count, 0) as request_count
                        FROM users u
                        LEFT JOIN (SELECT receiver_id, AVG(rating) as avg_rating FROM reviews WHERE {$shownReviews} GROUP BY receiver_id) r ON r.receiver_id = u.id
                        LEFT JOIN (SELECT receiver_id, COALESCE(SUM(amount), 0) as total_given FROM transactions WHERE {$exchange} AND tenant_id = ? GROUP BY receiver_id) tg ON tg.receiver_id = u.id
                        LEFT JOIN (SELECT sender_id, COALESCE(SUM(amount), 0) as total_received FROM transactions WHERE {$exchange} AND tenant_id = ? GROUP BY sender_id) tr ON tr.sender_id = u.id
                        LEFT JOIN (SELECT user_id, COUNT(*) as offer_count FROM listings WHERE status = 'active' AND type = 'offer' AND tenant_id = ? GROUP BY user_id) lo ON lo.user_id = u.id
                        LEFT JOIN (SELECT user_id, COUNT(*) as request_count FROM listings WHERE status = 'active' AND type = 'request' AND tenant_id = ? GROUP BY user_id) lreq ON lreq.user_id = u.id
                        WHERE $detailWhere
                        ORDER BY FIELD(u.id, $orderPlaceholders)";

                $detailParams = array_merge(
                    [$tenantId, $tenantId, $tenantId, $tenantId, $tenantId, $tenantId, $tenantId],
                    $orderedIds,
                    $viewerId ? [$viewerId] : [],
                    $profileParams,
                    $orderedIds
                );
                $users = DB::select($sql, $detailParams);
                $users = array_map(fn ($u) => (array) $u, $users);

                foreach ($users as &$user) {
                    $user['rating'] = $user['rating'] ? (float) $user['rating'] : null;
                    $user['total_hours_given'] = round((float) $user['total_hours_given'], 1);
                    $user['hours_given'] = $user['total_hours_given'];
                    $user['total_hours_received'] = round((float) $user['total_hours_received'], 1);
                    $user['offer_count'] = (int) $user['offer_count'];
                    $user['request_count'] = (int) $user['request_count'];
                    $user['is_verified'] = (bool) $user['is_verified'];
                    $user['xp'] = (int) $user['xp'];
                    $user['level'] = (int) $user['level'];
                    $rankInfo = $rankByUserId[$user['id']] ?? null;
                    if ($rankInfo) {
                        $user['community_rank_score'] = (float) ($rankInfo['score'] ?? 0.0);
                    }
                }
                unset($user);
            }

            // Enrich with showcased badges if gamification is enabled
            if (TenantContext::hasFeature('gamification')) {
                $userIds = array_column($users, 'id');
                if (!empty($userIds)) {
                    $placeholders = implode(',', array_fill(0, count($userIds), '?'));
                    $badgeRows = DB::select(
                        "SELECT user_id, badge_key, name, icon
                         FROM user_badges
                         WHERE user_id IN ($placeholders) AND tenant_id = ? AND is_showcased = 1
                         ORDER BY showcase_order ASC",
                        array_merge(array_map('intval', $userIds), [$tenantId])
                    );

                    $badgesByUser = [];
                    foreach ($badgeRows as $row) {
                        $uid = (int) $row->user_id;
                        if (!isset($badgesByUser[$uid])) {
                            $badgesByUser[$uid] = [];
                        }
                        if (count($badgesByUser[$uid]) < 3) {
                            $def = GamificationService::getBadgeByKey($row->badge_key);
                            $badgesByUser[$uid][] = [
                                'badge_key' => $row->badge_key,
                                'name'      => $def['name'] ?? $row->name ?? $row->badge_key,
                                'icon'      => $def['icon'] ?? $row->icon ?? '',
                            ];
                        }
                    }

                    foreach ($users as &$user) {
                        $user['showcased_badges'] = $badgesByUser[$user['id']] ?? [];
                    }
                    unset($user);
                }
            } else {
                foreach ($users as &$user) {
                    $user['showcased_badges'] = [];
                }
                unset($user);
            }

            $users = array_map(static function (array $u) use ($viewerSeesSurnames): array {
                unset($u['hours_given'], $u['offer_count'], $u['request_count'], $u['last_login_at']);
                if (!$viewerSeesSurnames) {
                    unset($u['last_name']);
                    if (($u['profile_type'] ?? 'individual') !== 'organisation') {
                        $u['name'] = $u['first_name'] ?? '';
                    }
                    // F-082: coordinates rounded to ~1 km for other members.
                    $u = MemberProfileVisibility::coarsenCoordinates($u, false);
                }
                return $u;
            }, $users);

            $visibilityStats = $this->directoryVisibilityStats($tenantId, $viewerId);
            $totalCount = $search === '' ? $visibilityStats['directory_total'] : $totalCount;
            return $this->respondWithData($this->withVerificationBadges($users, $viewerId), array_merge([
                'total_items' => $totalCount,
                'per_page'    => $limit,
                'offset'      => $offset,
                'has_more'    => ($offset + $limit) < $rankedTotal,
            ], $visibilityStats));
        }

        $validSorts = [
            'name'       => 'u.name',
            'joined'     => 'u.created_at',
            'rating'     => 'r.avg_rating',
            'hours_given' => 'tg.total_given',
        ];
        $orderByField = $validSorts[$sort] ?? 'u.name';
        // Many members share a value (no rating, no hours, the same name); the id
        // keeps pages from repeating one of them and skipping another.
        $orderBy = "$orderByField $order, u.id ASC";

        $params = [$tenantId, 'active'];
        $whereClause = 'u.tenant_id = ? AND u.status = ? AND u.is_approved = 1';

        if ($search) {
            [$exact, $named, $others] = \App\Services\SearchService::memberMatches($search, $tenantId);
            $memberIds = array_slice([...$exact, ...$named, ...$others], 0, 200);
            if ($memberIds !== []) {
                $placeholders = implode(',', array_fill(0, count($memberIds), '?'));
                $whereClause .= " AND u.id IN ($placeholders)";
                $params = array_merge($params, $memberIds);
                if ((string) $request->query('sort', '') === '') {
                    // No order was asked for: best match first. The ids are integers.
                    $orderBy = 'FIELD(u.id, ' . implode(',', $memberIds) . ')';
                } elseif ($orderByField === 'u.name') {
                    // Both sites ask for names in order without anybody choosing it, when the
                    // community has no ranking. Whoever's name was typed still comes first.
                    foreach ([[...$exact, ...$named], $exact] as $first) {
                        if ($first !== []) {
                            $orderBy = 'u.id NOT IN (' . implode(',', $first) . '), ' . $orderBy;
                        }
                    }
                }
            } else {
                $whereClause .= ' AND 1=0';
            }
        }

        if ($viewerId) {
            $whereClause .= ' AND u.id != ?';
            $params[] = $viewerId;
        }

        // Respect privacy_search setting — hide users who opted out of search
        $whereClause .= ' AND (u.privacy_search = 1 OR u.privacy_search IS NULL)';

        // Apply onboarding visibility gating (admin-configurable per tenant)
        $visibilityConditions = OnboardingConfigService::getVisibilitySqlConditions($tenantId);
        foreach ($visibilityConditions as $condition) {
            $whereClause .= " AND ($condition)";
        }

        // F-081: a member whose profile is visible to their connections only
        // is listed only to those connections (and to administrators).
        [$profileSql, $profileParams] = MemberProfileVisibility::sqlCondition($tenantId, $viewerId, 'u', $viewerIsAdmin);
        if ($profileSql !== '') {
            $whereClause .= " AND ($profileSql)";
            $params = array_merge($params, $profileParams);
        }

        // F-745: nobody the viewer has a block with, in either direction. The
        // ranked list above gets the same from MemberRankingService.
        [$blockSql, $blockParams] = BlockUserService::blockedPairSql((int) $viewerId, 'u.id');
        $whereClause .= $blockSql;
        $params = array_merge($params, $blockParams);

        $totalCount = (int) DB::selectOne("SELECT COUNT(*) as total FROM users u WHERE $whereClause", $params)->total;

        $sql = "SELECT u.id,
                       CASE
                           WHEN u.profile_type = 'organisation' AND u.organization_name IS NOT NULL AND u.organization_name != '' THEN u.organization_name
                           ELSE CONCAT(COALESCE(u.first_name, ''), ' ', COALESCE(u.last_name, ''))
                       END as name,
                       u.first_name, u.last_name,
                       -- profile_type MUST be selected: the surname-privacy step
                       -- below reads it to decide whether the name may be
                       -- shortened to a first name. Without it the check read
                       -- 'individual' for everyone and replaced an organisation's
                       -- trading name with its contact person's first name.
                       u.profile_type, u.organization_name,
                       u.avatar_url as avatar,
                       COALESCE(u.tagline, LEFT(u.bio, 120)) as tagline,
                       u.location, u.latitude, u.longitude,
                       u.created_at, u.last_login_at, u.is_verified,
                       COALESCE(u.xp, 0) as xp, COALESCE(u.level, 0) as level,
                       r.avg_rating as rating,
                       COALESCE(tg.total_given, 0) as total_hours_given,
                       COALESCE(tr.total_received, 0) as total_hours_received,
                       COALESCE(lo.offer_count, 0) as offer_count,
                       COALESCE(lreq.request_count, 0) as request_count
                FROM users u
                LEFT JOIN (SELECT receiver_id, AVG(rating) as avg_rating FROM reviews WHERE {$shownReviews} GROUP BY receiver_id) r ON r.receiver_id = u.id
                LEFT JOIN (SELECT receiver_id, COALESCE(SUM(amount), 0) as total_given FROM transactions WHERE {$exchange} AND tenant_id = ? GROUP BY receiver_id) tg ON tg.receiver_id = u.id
                LEFT JOIN (SELECT sender_id, COALESCE(SUM(amount), 0) as total_received FROM transactions WHERE {$exchange} AND tenant_id = ? GROUP BY sender_id) tr ON tr.sender_id = u.id
                LEFT JOIN (SELECT user_id, COUNT(*) as offer_count FROM listings WHERE status = 'active' AND type = 'offer' AND tenant_id = ? GROUP BY user_id) lo ON lo.user_id = u.id
                LEFT JOIN (SELECT user_id, COUNT(*) as request_count FROM listings WHERE status = 'active' AND type = 'request' AND tenant_id = ? GROUP BY user_id) lreq ON lreq.user_id = u.id
                WHERE $whereClause
                ORDER BY $orderBy
                LIMIT ? OFFSET ?";
        $queryParams = array_merge(
            [$tenantId, $tenantId, $tenantId, $tenantId, $tenantId, $tenantId],
            $params,
            [$limit, $offset]
        );

        $users = DB::select($sql, $queryParams);
        $users = array_map(fn ($u) => (array) $u, $users);

        foreach ($users as &$user) {
            $user['rating'] = $user['rating'] ? (float) $user['rating'] : null;
            $user['total_hours_given'] = round((float) $user['total_hours_given'], 1);
            $user['hours_given'] = $user['total_hours_given'];
            $user['total_hours_received'] = round((float) $user['total_hours_received'], 1);
            $user['offer_count'] = (int) $user['offer_count'];
            $user['request_count'] = (int) $user['request_count'];
            $user['is_verified'] = (bool) $user['is_verified'];
            $user['xp'] = (int) $user['xp'];
            $user['level'] = (int) $user['level'];
        }
        unset($user);

        // Enrich with showcased badges if gamification is enabled
        if (TenantContext::hasFeature('gamification')) {
            $userIds = array_column($users, 'id');
            if (!empty($userIds)) {
                $placeholders = implode(',', array_fill(0, count($userIds), '?'));
                $badgeRows = DB::select(
                    "SELECT user_id, badge_key, name, icon
                     FROM user_badges
                     WHERE user_id IN ($placeholders) AND tenant_id = ? AND is_showcased = 1
                     ORDER BY showcase_order ASC",
                    array_merge(array_map('intval', $userIds), [$tenantId])
                );

                // Group badges by user_id (max 3 per user)
                $badgesByUser = [];
                foreach ($badgeRows as $row) {
                    $uid = (int) $row->user_id;
                    if (!isset($badgesByUser[$uid])) {
                        $badgesByUser[$uid] = [];
                    }
                    if (count($badgesByUser[$uid]) < 3) {
                        $def = GamificationService::getBadgeByKey($row->badge_key);
                        $badgesByUser[$uid][] = [
                            'badge_key' => $row->badge_key,
                            'name'      => $def['name'] ?? $row->name ?? $row->badge_key,
                            'icon'      => $def['icon'] ?? $row->icon ?? '',
                        ];
                    }
                }

                foreach ($users as &$user) {
                    $user['showcased_badges'] = $badgesByUser[$user['id']] ?? [];
                }
                unset($user);
            }
        } else {
            foreach ($users as &$user) {
                $user['showcased_badges'] = [];
            }
            unset($user);
        }

        // Clean up internal fields before returning
        $users = array_map(static function (array $u) use ($viewerSeesSurnames): array {
            unset($u['hours_given'], $u['offer_count'], $u['request_count'], $u['last_login_at']);
            if (!$viewerSeesSurnames) {
                unset($u['last_name']);
                if (($u['profile_type'] ?? 'individual') !== 'organisation') {
                    $u['name'] = $u['first_name'] ?? '';
                }
                // F-082: coordinates rounded to ~1 km for other members.
                $u = MemberProfileVisibility::coarsenCoordinates($u, false);
            }
            return $u;
        }, $users);

        return $this->respondWithData($this->withVerificationBadges($users, $viewerId), array_merge([
            'total_items' => $totalCount,
            'per_page'    => $limit,
            'offset'      => $offset,
            'has_more'    => ($offset + $limit) < $totalCount,
        ], $this->directoryVisibilityStats($tenantId, $viewerId)));
    }

    /**
     * Add each listed member's verification badges in one query.
     *
     * The phone app used to ask for them one card at a time, and the per-member
     * endpoint allows 30 a minute, so later cards in a 50-row page lost theirs.
     * Same rule as that endpoint: nothing is said between two people with a block.
     *
     * @param  array<int, array<string, mixed>> $rows
     * @return array<int, array<string, mixed>>
     */
    private function withVerificationBadges(array $rows, ?int $viewerId): array
    {
        $badges = [];
        if ($rows !== [] && TenantContext::hasFeature('identity_verification')) {
            $ids = array_map('intval', array_column($rows, 'id'));
            $ids = array_values(BlockUserService::withoutBlockedPairs((int) $viewerId, $ids));
            $badges = $this->verificationBadges->getBatchUserBadges($ids);
        }

        return array_map(static function (array $row) use ($badges): array {
            $row['verification_badges'] = $badges[(int) $row['id']] ?? [];

            return $row;
        }, $rows);
    }

    /**
     * Community-wide counts behind the member directory, so the directory can
     * explain in plain words why it lists fewer people than have joined.
     *
     * `community_total` is every active, approved member of the tenant; `directory_total`
     * is the subset the directory is allowed to list. Both exclude the viewer,
     * exactly as the listing query does, so the two are directly comparable and
     * are equal when nothing is being held back.
     *
     * `directory_criteria` names the rules actually in force for this tenant —
     * the frontend turns each key into a sentence. There is deliberately no
     * "recently active" rule here: the directory has never filtered on last
     * login, and the copy must not claim it does.
     *
     * @return array{community_total: int, directory_total: int, directory_criteria: list<string>}
     */
    private function directoryVisibilityStats(int $tenantId, ?int $viewerId): array
    {
        $where  = 'u.tenant_id = ? AND u.status = ? AND u.is_approved = 1';
        $params = [$tenantId, 'active'];

        if ($viewerId) {
            $where .= ' AND u.id != ?';
            $params[] = $viewerId;
        }

        // Mirrors the listing query's own visibility rules, in the same order.
        $listed = ['(u.privacy_search = 1 OR u.privacy_search IS NULL)'];
        foreach (OnboardingConfigService::getVisibilitySqlConditions($tenantId) as $condition) {
            $listed[] = "($condition)";
        }
        [$profileSql, $profileParams] = MemberProfileVisibility::sqlCondition($tenantId, $viewerId, 'u');
        if ($profileSql !== '') {
            $listed[] = "($profileSql)";
        }
        [$blockSql, $blockParams] = BlockUserService::blockedPairSql((int) $viewerId, 'u.id');
        $listedSql = implode(' AND ', $listed) . $blockSql;

        $row = DB::selectOne(
            "SELECT COUNT(*) AS community_total,
                    SUM(CASE WHEN $listedSql THEN 1 ELSE 0 END) AS directory_total
             FROM users u
             WHERE $where",
            array_merge($profileParams, $blockParams, $params)
        );

        $config   = OnboardingConfigService::getConfig($tenantId);
        $criteria = ['directory_opt_in'];
        if ($config['require_completion_for_visibility']) {
            $criteria[] = 'profile_complete';
        }
        if ($config['require_avatar_for_visibility']) {
            $criteria[] = 'avatar';
        }
        if ($config['require_bio_for_visibility']) {
            $criteria[] = 'bio';
        }

        return [
            'community_total'    => (int) ($row->community_total ?? 0),
            'directory_total'    => (int) ($row->directory_total ?? 0),
            'directory_criteria' => $criteria,
        ];
    }

}
