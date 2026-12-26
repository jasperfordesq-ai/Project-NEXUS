<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\EmailTemplateBuilder;
use App\Core\TenantContext;
use App\Events\MemberProfileUpdated;
use App\I18n\LocaleContext;
use App\Models\Notification;
use App\Models\Review;
use App\Models\User;
use App\Scopes\TenantScope;
use App\Support\Authorization\MinimumAge;
use App\Services\OnboardingConfigService;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use App\Support\Members\MemberProfileVisibility;
use App\Support\Names\NameAudience;
use App\Support\Names\NameReason;
use App\Support\UserDisplayName;
use App\Support\Wallet\MemberExchange;
use App\Support\Wallet\OpeningBalance;

/**
 * UserService — Laravel DI-based service for user/profile operations.
 *
 * Eloquent queries on User are tenant-scoped via HasTenantScope.
 * Raw DB::table() queries are explicitly scoped with tenant_id filters.
 */
class UserService
{
    /** @var array<int, array{code: string, message: string}> */
    private static array $errors = [];

    public function __construct(
        private readonly User $user,
    ) {}

    /**
     * Get a user by ID with related data.
     */
    public static function getById(int $id): ?array
    {
        $user = User::query()
            ->with(['listings', 'badges'])
            ->find($id);

        if (! $user) {
            return null;
        }

        $data = $user->toArray();
        $data['name'] = UserDisplayName::resolve($user);

        return $data;
    }

    /**
     * Get the authenticated user's own profile (for /me endpoint).
     * Matches the legacy UserService::getOwnProfile() response shape.
     */
    public static function getOwnProfile(int $userId): ?array
    {
        return self::getMe($userId);
    }

    /**
     * Get the authenticated user's own profile (alias).
     */
    public static function getMe(int $userId): ?array
    {
        // Bypass tenant scope: $userId is from auth; user's record lives in
        // their home tenant which may differ from the current TenantContext.
        $user = User::withoutGlobalScope(TenantScope::class)
            ->with(['listings', 'badges'])
            ->find($userId);

        if (! $user) {
            return null;
        }

        // E-122: the member's OWN account. It must always carry their surname —
        // the edit-profile forms are prefilled from this, and one that came
        // back without it could save an empty surname over the real one.
        $profile = NameAudience::withFullNames(
            NameReason::SELF,
            static fn (): array => self::formatProfile($user, true),
        );

        // Add notification preferences
        $profile['notification_preferences'] = self::getNotificationPreferences($userId);

        // Add statistics
        $profile['stats'] = self::getUserStats($userId);

        // Add badges
        $profile['badges'] = self::getUserBadges($userId);

        // Add NexusScore summary
        $profile['nexus_score'] = self::getNexusScoreSummary($userId);

        return $profile;
    }

    /**
     * Get a user's public profile with privacy checks.
     * Matches the legacy UserService::getPublicProfile() response shape.
     */
    public static function getPublicProfile(int $userId, ?int $viewerId = null): ?array
    {
        /*
         * 🔴 Reset the error bag, as validate()/update() and friends already do.
         * This method never did, and `$errors` is STATIC: the controller reads
         * `$errors[0]['code']`, so in any process that serves more than one
         * lookup — a queue worker, a test run, Octane — the FIRST refusal recorded
         * stuck to every later one. A member who genuinely did not exist was
         * reported as PROFILE_INCOMPLETE (and, once the privacy branches gained a
         * code, as PROFILE_PRIVATE) purely because an earlier lookup in the same
         * process had been refused that way. Caught by
         * UsersControllerTest::test_show_reports_a_missing_user_as_not_found_not_private.
         */
        self::$errors = [];

        $user = User::query()
            ->with(['listings', 'badges'])
            ->find($userId);

        if (! $user) {
            return null;
        }

        // A newly registered account is pending while its staff notice is
        // being sent. The numeric URL is not a grant to every member who can
        // guess or receive that ID. Preserve staff review and self access.
        if (($user->status !== 'active' || ! $user->is_approved) && $viewerId !== $userId) {
            $viewer = $viewerId ? User::withoutGlobalScope(TenantScope::class)
                ->select(['id', 'tenant_id', 'role', 'status', 'is_approved'])
                ->find($viewerId) : null;
            $staffCanReview = $viewer?->status === 'active' && $viewer->is_approved && (
                self::isViewerAdmin($viewerId)
                || ((int) $viewer->tenant_id === (int) $user->tenant_id
                    && in_array($viewer->role, ['broker', 'coordinator'], true))
            );
            if (!$staffCanReview) {
                self::setError('PROFILE_PRIVATE', 'This profile is not available');
                return null;
            }
        }

        // Check if either user has blocked the other
        if ($viewerId && $viewerId !== $userId) {
            if (BlockUserService::isBlockedEither($viewerId, $userId)) {
                self::setError('FORBIDDEN', 'This profile is not available');
                return null;
            }
        }

        // Check onboarding visibility gating (admin-configurable)
        // If the viewer is looking at someone else's profile, check if the target
        // meets the tenant's visibility requirements (onboarding complete, avatar, bio).
        if ($viewerId !== $userId) {
            if (!OnboardingConfigService::isProfileVisible(null, $userId)) {
                self::setError('PROFILE_INCOMPLETE', 'This member\'s profile is not yet complete');
                return null;
            }
        }

        // Check privacy settings
        $privacyLevel = $user->privacy_profile ?? 'public';

        /*
         * A profile withheld by its owner's privacy setting now says so.
         *
         * 🔴 These two branches returned null with NO error code, so the
         * controller fell through to a bare NOT_FOUND — indistinguishable from a
         * member who does not exist. Every client therefore told the viewer
         * "Page not found" about a real member who had simply chosen to be seen
         * only by their connections. PROFILE_INCOMPLETE right above has always
         * had its own code for exactly this reason; this is the same fix.
         *
         * Deliberately ADDITIVE: still 404, still null, only the code is new. A
         * client that does not know PROFILE_PRIVATE keeps its current behaviour.
         */
        if ($privacyLevel !== 'public' && $viewerId !== $userId) {
            if ($privacyLevel === 'members' && ! $viewerId) {
                self::setError('PROFILE_PRIVATE', 'This profile is not shared publicly');
                return null;
            }
            if ($privacyLevel === 'connections') {
                if (! $viewerId || ! self::areConnected($userId, $viewerId)) {
                    self::setError('PROFILE_PRIVATE', 'This profile is not shared publicly');
                    return null;
                }
            }
        }

        // E-122: a member looking at their own profile page keeps their own name.
        $profile = $viewerId === $userId
            ? NameAudience::withFullNames(NameReason::SELF, static fn (): array => self::formatProfile($user, false))
            : self::formatProfile($user, false);

        // F-264 (F-088 residual): "Hide my presence" applies to the profile too,
        // exactly as the presence API, messaging and the feed sidebar honour it.
        if ($viewerId !== $userId && PresenceService::hiddenUserIds([$userId]) !== []) {
            $profile['is_online'] = false;
            $profile['online_status'] = 'offline';
        }

        // Surnames are for staff of the community — administrators, and
        // (E-122, owner 10 Nov 2026: "Brokers too") its brokers and coordinators.
        if ($viewerId !== $userId) {
            if (!$viewerId || !MemberProfileVisibility::viewerSeesSurnames($viewerId)) {
                unset($profile['last_name']);
                if (($user->profile_type ?? 'individual') !== 'organisation') {
                    $profile['name'] = $user->first_name ?? '';
                }
            }

            // The exact location stays with the owner and administrators only.
            if (!$viewerId || !self::isViewerAdmin($viewerId)) {
                // F-082: other members see coordinates rounded to ~1 km — the
                // stored values are often a home address from the location
                // picker. The owner and administrators keep the exact values.
                $profile = MemberProfileVisibility::coarsenCoordinates($profile, false);
            }
        }

        // Add connection status if viewer is logged in
        if ($viewerId && $viewerId !== $userId) {
            $profile['connection_status'] = self::getConnectionStatus($userId, $viewerId);
        }

        // Add public stats
        $stats = self::getPublicStats($userId);
        $profile['stats'] = $stats;

        // Flatten key stats to root for frontend compatibility
        $profile['total_hours_given'] = $stats['total_hours_given'] ?? 0;
        $profile['total_hours_received'] = $stats['total_hours_received'] ?? 0;
        $profile['groups_count'] = $stats['groups_count'] ?? 0;
        $profile['events_attended'] = $stats['events_attended'] ?? 0;
        $profile['rating'] = $stats['average_rating'] ?? null;

        // Add badges
        $profile['badges'] = self::getUserBadges($userId);

        // Add NexusScore summary
        $profile['nexus_score'] = self::getNexusScoreSummary($userId);

        return $profile;
    }

    /**
     * Update a user profile.
     *
     * Bypass HasTenantScope on the lookup: $id is always the authenticated
     * user's id (from requireAuth()) and the user record lives in their HOME
     * tenant. A super-admin acting on a different tenant has TenantContext set
     * to the viewed tenant, but their own user row only exists in their home
     * tenant — without bypassing the scope, findOrFail throws "No query
     * results for model [User]".
     */
    public static function update(int $id, array $data): User
    {
        /** @var User $user */
        $user = User::withoutGlobalScope(TenantScope::class)->findOrFail($id);

        $allowed = [
            'first_name', 'last_name', 'bio', 'tagline', 'location', 'latitude', 'longitude',
            'phone', 'avatar_url', 'avatar_alt', 'organization_name', 'profile_type', 'date_of_birth',
        ];

        $fields = collect($data)->only($allowed)->all();
        // E-122: a blank surname never erases a surname (see withoutBlankSurname()).
        $fields = self::withoutBlankSurname($fields);
        // An empty photo description is no description: store NULL so the
        // websites fall back to the member's name (AWID report item 6).
        if (array_key_exists('avatar_alt', $fields)) {
            $alt = is_string($fields['avatar_alt']) ? trim($fields['avatar_alt']) : '';
            $fields['avatar_alt'] = $alt === '' ? null : $alt;
        }
        // Removing the photo removes its description with it.
        if (array_key_exists('avatar_url', $fields) && ($fields['avatar_url'] === null || $fields['avatar_url'] === '')) {
            $fields['avatar_alt'] = null;
        }

        $oldAvatarUrl = $user->getRawOriginal('avatar_url');
        $user->fill($fields);

        // A changed town is a new question for the background map lookup
        // (members:geocode-pending): forget that the old one was tried.
        if ($user->isDirty('location')) {
            $user->geocode_attempted_at = null;

            // A new town with no new position: the stored one belongs to the old
            // town, and the lookup only picks up members who have none, so
            // "near me" would measure from the old town for ever. The phone app
            // sends the town alone; the website's form resends the old position
            // when a town is typed rather than picked. Both land here.
            $sameTown = mb_strtolower(trim((string) $user->getRawOriginal('location')))
                === mb_strtolower(trim((string) $user->location));
            if (! $sameTown && ! $user->isDirty(['latitude', 'longitude'])) {
                $user->latitude = null;
                $user->longitude = null;
            }
        }

        $user->save();

        // A member who takes their photo down expects it gone, not only unlinked:
        // the file stayed readable by anyone holding its address (F-678 covered a
        // replaced photo and an erased member, not this one). Best effort.
        if (($user->avatar_url === null || $user->avatar_url === '') && is_string($oldAvatarUrl) && $oldAvatarUrl !== '') {
            self::deleteStoredAvatarFile($oldAvatarUrl, $id);
        }

        return $user->fresh();
    }

    /**
     * A blank `last_name` in a profile save means "unchanged" (E-122).
     *
     * Surnames are shown to staff only, so an edit screen can be holding a
     * profile it was sent without one and post the field back empty; the
     * framework turns "" and "   " into null on the way in. Before this, that
     * stored NULL and the observer rewrote `users.name` to the first name
     * alone — the surname was gone for everyone, administrators included.
     *
     * No member-facing screen offers "remove my surname": registration
     * requires one. The admin member screen has its own update path
     * (AdminUsersController) and does not come through here.
     *
     * @param  array<string, mixed> $data
     * @return array<string, mixed>
     */
    private static function withoutBlankSurname(array $data): array
    {
        if (! array_key_exists('last_name', $data)) {
            return $data;
        }

        $surname = $data['last_name'];
        if (! is_string($surname) || trim($surname) === '') {
            unset($data['last_name']);

            return $data;
        }

        $data['last_name'] = trim($surname);

        return $data;
    }

    /**
     * Search users, best match first: the same people, in the same order, as the
     * member directory finds.
     *
     * Nobody finds a member they have a block with, in either direction (F-745),
     * unless `$despiteBlocks`: {@see self::findForSafetyRecord()}.
     *
     * @return array{items: array, cursor: string|null, has_more: bool}
     */
    public static function search(string $term, int $limit = 20, ?int $viewerId = null, bool $despiteBlocks = false): array
    {
        $limit = min($limit, 100);
        $found = SearchService::searchUsersStatic($term, (int) TenantContext::getId());
        if ($found === []) {
            return ['items' => [], 'cursor' => null, 'has_more' => false];
        }

        $query = User::query()
            ->select('id', 'first_name', 'last_name', 'avatar_url', 'organization_name',
                     'profile_type', 'bio', 'tagline', 'location', 'created_at', 'is_verified',
                     'xp', 'level', 'status', 'onboarding_completed')
            ->whereIn('id', $found)
            // Search must not bypass the pending/unapproved profile guard.
            // Staff review has its own authenticated administration route.
            ->where('status', 'active')
            ->where('is_approved', true)
            // Soft-deleted accounts (status='inactive' + deleted_at) must
            // never surface as "Deleted User" rows in search
            ->whereNull('deleted_at')
            ->where(function (Builder $q) {
                $q->where('privacy_search', true)
                  ->orWhereNull('privacy_search');
            })
            // The ids are integers.
            ->orderByRaw('FIELD(id, ' . implode(',', $found) . ')')
            ->limit($limit + 1);

        // Apply onboarding visibility gating
        OnboardingConfigService::applyVisibilityScope($query);
        [$profileSql, $profileParams] = MemberProfileVisibility::sqlCondition((int) TenantContext::getId(), $viewerId);
        // Blocking ends a connection, so "connections only" would hide the very person.
        $blocked = $despiteBlocks ? BlockUserService::getBlockedPairIds((int) $viewerId) : [];
        if ($profileSql !== '') {
            $query->where(fn (Builder $q) => $q->whereRaw("($profileSql)", $profileParams)->orWhereIn('id', $blocked));
        }
        if (! $despiteBlocks) {
            BlockUserService::applyBilateralExclusion($query, (int) TenantContext::getId(), (int) $viewerId);
        }

        $items = $query->get();

        $hasMore = $items->count() > $limit;
        if ($hasMore) {
            $items->pop();
        }

        return [
            'items'    => $items->toArray(),
            'cursor'   => $hasMore && $items->isNotEmpty() ? base64_encode((string) $items->last()->id) : null,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Whom a safety record may be about: an incident report, or an organiser's
     * decision to keep somebody out of an event. The people the viewer's own
     * member search finds, and also anybody they have a block with in either
     * direction. A block keeps two members out of each other's searches (F-745);
     * it must not keep either of them out of a safety record. Only a name and a
     * picture, to tell two people of the same name apart.
     *
     * @return list<array{id:int,name:string,avatar_url:?string}>
     */
    public static function findForSafetyRecord(int $viewerId, string $typed): array
    {
        $typed = trim($typed);
        $people = [];
        foreach ($typed === '' ? [] : self::search($typed, 11, $viewerId, true)['items'] as $member) {
            if ((int) $member['id'] !== $viewerId) {
                $people[] = ['id' => (int) $member['id'], 'name' => UserDisplayName::resolve($member), 'avatar_url' => $member['avatar_url'] ?? null];
            }
        }

        return array_slice($people, 0, 10);
    }

    /**
     * Get profile stats for sidebar widget.
     * Matches legacy UserService::getProfileStats() response shape.
     */
    public static function getProfileStats(int $userId): array
    {
        $tenantId = TenantContext::getId();

        // Count offers
        $offersCount = DB::table('listings')
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->where('type', 'offer')
            ->where(function ($q) {
                $q->whereNull('status')->orWhere('status', 'active');
            })
            ->count();

        // Count requests
        $requestsCount = DB::table('listings')
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->where('type', 'request')
            ->where(function ($q) {
                $q->whereNull('status')->orWhere('status', 'active');
            })
            ->count();

        $hours = MemberExchange::hoursOf($userId, $tenantId);

        // Wallet balance
        $balance = (float) (User::query()->where('id', $userId)->value('balance') ?? 0);

        return [
            'listings_count'  => $offersCount + $requestsCount,
            'given_count'     => round($hours['given'], 1),
            'received_count'  => round($hours['received'], 1),
            'offers_count'    => $offersCount,
            'requests_count'  => $requestsCount,
            'wallet_balance'  => round($balance, 2),
        ];
    }

    /**
     * Validate profile update data before applying it.
     *
     * @return bool True if valid, false if errors (check getErrors()).
     */
    public static function validateProfileUpdate(array $data): bool
    {
        self::$errors = [];

        // first_name: optional, max 100 chars (mb_strlen for multibyte/emoji support)
        if (isset($data['first_name']) && mb_strlen($data['first_name']) > 100) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => 'First name must not exceed 100 characters', 'field' => 'first_name'];
        }

        // last_name: optional, max 100 chars (mb_strlen for multibyte/emoji support)
        if (isset($data['last_name']) && mb_strlen($data['last_name']) > 100) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => 'Last name must not exceed 100 characters', 'field' => 'last_name'];
        }

        // bio: optional, max 5000 chars (mb_strlen for multibyte/emoji support)
        if (isset($data['avatar_alt']) && is_string($data['avatar_alt']) && mb_strlen(trim($data['avatar_alt'])) > 255) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.text_too_long'), 'field' => 'avatar_alt'];
        }

        if (isset($data['bio']) && mb_strlen($data['bio']) > 5000) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => 'Bio must not exceed 5000 characters', 'field' => 'bio'];
        }

        // profile_type: must be 'individual' or 'organisation'
        if (isset($data['profile_type']) && !in_array($data['profile_type'], ['individual', 'organisation'], true)) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => 'Profile type must be individual or organisation', 'field' => 'profile_type'];
        }

        // phone: optional, if provided must be valid (7+ digits after stripping non-digits)
        if (isset($data['phone']) && $data['phone'] !== '') {
            $digits = preg_replace('/[^0-9]/', '', $data['phone']);
            if (strlen($digits) < 7) {
                self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => 'Phone number is invalid', 'field' => 'phone'];
            }
        }

        // location: optional free text, max 255 chars once trimmed (the column is
        // VARCHAR(255)). Null clears it. Never required here: the server asks
        // firmly through `location_missing` but does not force a town.
        if (array_key_exists('location', $data) && $data['location'] !== null) {
            if (!is_string($data['location'])) {
                self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => 'Location must be text', 'field' => 'location'];
            } elseif (mb_strlen(trim($data['location'])) > 255) {
                self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => 'Location must not exceed 255 characters', 'field' => 'location'];
            }
        }

        // latitude / longitude: optional and nullable; numbers (numeric strings are
        // fine — clients send both) within range. Mirrors RegistrationService.
        $coordinateOk = ['latitude' => false, 'longitude' => false];
        foreach (['latitude' => 90, 'longitude' => 180] as $field => $limit) {
            if (!array_key_exists($field, $data) || $data[$field] === null) {
                continue;
            }
            $value = $data[$field];
            if (!is_int($value) && !is_float($value) && !(is_string($value) && is_numeric($value))) {
                self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => ucfirst($field) . ' must be a number', 'field' => $field];
            } elseif (abs((float) $value) > $limit) {
                self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => ucfirst($field) . ' must be between -' . $limit . ' and ' . $limit, 'field' => $field];
            } else {
                $coordinateOk[$field] = true;
            }
        }

        // Null Island guard: lat 0 AND lng 0 together is the default-zero
        // placeholder, not a real place (same rule as registration). Either
        // one alone is valid — the equator and the prime meridian are real.
        if ($coordinateOk['latitude'] && $coordinateOk['longitude']
            && (float) $data['latitude'] === 0.0 && (float) $data['longitude'] === 0.0) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => 'Latitude and longitude of 0, 0 are not a real place', 'field' => 'latitude'];
        }

        return empty(self::$errors);
    }

    /**
     * Update a user profile (alias for update()).
     *
     * Validates data first via validateProfileUpdate(), then applies changes.
     * The account's email address is never changed here — see the F-037 note below.
     *
     * @return bool True on success, false on failure (check getErrors()).
     */
    public static function updateProfile(int $userId, array $data): bool
    {
        self::$errors = [];

        // E-122: a blank surname never erases a surname. Dropped here, before
        // the changed-fields diff, so a blank is not recorded as an edit either.
        $data = self::withoutBlankSurname($data);

        // If user has id_verified badge, lock name and DOB fields
        if (array_key_exists('first_name', $data)
            || array_key_exists('last_name', $data)
            || array_key_exists('date_of_birth', $data)) {
            $hasIdBadge = \Illuminate\Support\Facades\DB::table('member_verification_badges as badge')
                ->join('users as verified_user', function ($join): void {
                    $join->on('badge.user_id', '=', 'verified_user.id')
                        ->on('badge.tenant_id', '=', 'verified_user.tenant_id');
                })
                ->where('verified_user.id', $userId)
                ->where('badge.badge_type', 'id_verified')
                ->whereNull('badge.revoked_at')
                ->exists();

            if ($hasIdBadge) {
                unset($data['first_name'], $data['last_name'], $data['date_of_birth']);
            }
        }

        // Adults-only platform (owner decision 2026-09-25, E-035 F-160): a date
        // of birth under 18 can never be recorded. Re-sending the value already
        // on the account is accepted (clients post the whole profile), an empty
        // value is stored as NULL, and a valid adult date is normalised to Y-m-d.
        // An under-18 account never reaches this point: the authentication
        // middleware refuses its session before the controller runs.
        if (array_key_exists('date_of_birth', $data)) {
            $currentDob = User::withoutGlobalScope(TenantScope::class)
                ->whereKey($userId)
                ->value('date_of_birth');
            $dobError = MinimumAge::dateOfBirthError($data['date_of_birth'], $currentDob);
            if ($dobError !== null) {
                self::$errors = [$dobError];
                return false;
            }
            $newDob = $data['date_of_birth'];
            if ($newDob === null || (is_string($newDob) && trim($newDob) === '')) {
                $data['date_of_birth'] = null;
            } else {
                $data['date_of_birth'] = MinimumAge::normalise($newDob);
            }
        }

        // F-037 (E-024): this endpoint never changes the account's email address.
        // It used to, with no password, no confirmation sent to the new address
        // and no reset of email_verified_at — so a borrowed session could move
        // the account to another mailbox and finish the takeover with a normal
        // password reset, and a member could claim someone else's address while
        // staying "verified" (which OAuth auto-link trusts). No first-party client
        // sends a new address here. Echoing the CURRENT address back is allowed,
        // because clients that post the whole profile do exactly that. A real
        // change needs its own flow: re-authentication plus a link confirmed from
        // the new mailbox. SelfServiceEmailChangeTest pins this.
        if (array_key_exists('email', $data)) {
            $requested = is_string($data['email']) ? mb_strtolower(trim($data['email'])) : '';
            unset($data['email']);
            if ($requested !== '') {
                $current = (string) User::withoutGlobalScope(TenantScope::class)
                    ->whereKey($userId)
                    ->value('email');
                if ($requested !== mb_strtolower(trim($current))) {
                    self::$errors = [[
                        'code' => 'EMAIL_CHANGE_NOT_AVAILABLE',
                        'message' => __('api.email_change_not_available'),
                        'field' => 'email',
                    ]];
                    return false;
                }
            }
        }

        if (!empty($data) && !self::validateProfileUpdate($data)) {
            return false;
        }

        // Snapshot BEFORE so we can diff to the set of actually-changed fields.
        $before = [];
        try {
            $beforeUser = User::query()->find($userId);
            if ($beforeUser) {
                $before = $beforeUser->only(array_keys($data));
            }
        } catch (\Throwable $e) {
            // Diffing is optional — continue without snapshot
            $before = [];
        }

        try {
            $updated = self::update($userId, $data);
        } catch (\Throwable $e) {
            Log::warning('Profile update failed', ['user_id' => $userId, 'error' => $e->getMessage()]);
            self::setError('UPDATE_FAILED', __('api.generic_error'));
            return false;
        }

        // Dispatch MemberProfileUpdated for federation + future listeners.
        try {
            $changedFields = [];
            foreach ($data as $field => $value) {
                if (!array_key_exists($field, $before) || $before[$field] !== $value) {
                    $changedFields[] = (string) $field;
                }
            }
            if (!empty($changedFields) && ($updated ?? null) instanceof User) {
                // The CRM timeline's "Updated their profile" reads this record,
                // not users.updated_at, which system jobs also move.
                ProfileEditRecorder::record(
                    $userId,
                    (int) ($updated->tenant_id ?? TenantContext::getId()),
                    $changedFields,
                );
                MemberProfileUpdated::dispatch(
                    $updated,
                    $changedFields,
                    (int) ($updated->tenant_id ?? TenantContext::getId()),
                );
            }
        } catch (\Throwable $e) {
            Log::warning('Failed to dispatch MemberProfileUpdated', [
                'user_id' => $userId,
                'error'   => $e->getMessage(),
            ]);
        }

        // Sync all of this user's active listings whenever their profile location changes.
        if (!empty($changedFields ?? []) && !empty(array_intersect($changedFields ?? [], ['location', 'latitude', 'longitude']))
            && ($updated ?? null) instanceof User) {
            try {
                DB::table('listings')
                    ->where('user_id', $userId)
                    ->where('tenant_id', TenantContext::getId())
                    ->where('status', '!=', 'deleted')
                    ->update([
                        'location'   => $updated->location,
                        'latitude'   => $updated->latitude,
                        'longitude'  => $updated->longitude,
                        'updated_at' => now(),
                    ]);
            } catch (\Throwable $e) {
                Log::warning('Failed to sync listing locations after profile location update', [
                    'user_id' => $userId,
                    'error'   => $e->getMessage(),
                ]);
            }
        }

        return true;
    }

    /**
     * Update user password after verifying the current one.
     */
    public static function updatePassword(int $userId, string $currentPassword, string $newPassword): bool
    {
        self::$errors = [];
        $tenantId = (int) TenantContext::getId();
        $user = User::query()
            ->where('tenant_id', $tenantId)
            ->find($userId);

        if (! $user) {
            self::setError('NOT_FOUND', __('api.user_not_found'));
            return false;
        }

        if (! Hash::check($currentPassword, $user->password_hash)) {
            self::setError('INVALID_PASSWORD', __('api.user_invalid_password'));
            return false;
        }

        // 12 matches registration (RegistrationController) and the reset flow
        // (PasswordResetController::MIN_PASSWORD_LENGTH) — change-password must
        // not be a weaker back door.
        if (strlen($newPassword) < 12) {
            self::setError('WEAK_PASSWORD', __('api.password_min_length_generic', ['length' => 12]));
            return false;
        }

        if (PasswordHistoryService::isReused((int) $user->id, (int) $user->tenant_id, $newPassword, $user->password_hash)) {
            self::setError('PASSWORD_REUSED', __('api.password_reused'));
            return false;
        }

        try {
            $passwordOutcome = DB::transaction(function () use (
                $userId,
                $tenantId,
                $currentPassword,
                $newPassword
            ): array {
                // This is the authoritative validation. The fast checks above
                // improve the common error path, but a competing password
                // mutation may have committed since they ran. Serialise on the
                // tenant user row and repeat both credential and history checks.
                $user = User::query()
                    ->where('tenant_id', $tenantId)
                    ->whereKey($userId)
                    ->lockForUpdate()
                    ->first();
                if ($user === null) {
                    return ['status' => 'user_missing'];
                }

                if (!Hash::check($currentPassword, $user->password_hash)) {
                    return ['status' => 'invalid_password'];
                }

                if (PasswordHistoryService::isReused(
                    (int) $user->id,
                    (int) $user->tenant_id,
                    $newPassword,
                    $user->password_hash
                )) {
                    return ['status' => 'password_reused'];
                }

                $previousHash = $user->password_hash;
                $user->password_hash = Hash::make($newPassword);
                if (!$user->save()) {
                    throw new \RuntimeException('Unable to update password.');
                }

                PasswordHistoryService::record(
                    (int) $user->id,
                    (int) $user->tenant_id,
                    $previousHash
                );

                // Any reset link issued before this authenticated password
                // change must stop working. Keep this tenant/email-scoped
                // invalidation in the same user-locked transaction so it
                // cannot commit independently of the password and sessions.
                DB::table('password_resets')
                    ->where('tenant_id', (int) $user->tenant_id)
                    ->where('email', strtolower(trim((string) $user->email)))
                    ->delete();

                // Password changes are a security boundary: the hash update
                // and revocation of JWT, refresh-family, and Sanctum sessions
                // succeed or roll back together.
                if (app(TokenService::class)->revokeAllTokensForUser(
                    (int) $user->id,
                    'password_change'
                ) < 1) {
                    throw new \RuntimeException('Unable to revoke sessions after password change.');
                }

                return ['status' => 'updated', 'user' => $user];
            }, 3);
        } catch (\Throwable $e) {
            Log::error('UserService::updatePassword transaction failed', [
                'user_id' => $user->id,
                'tenant_id' => $user->tenant_id,
                'error' => $e->getMessage(),
            ]);
            self::setError('UPDATE_FAILED', __('api.server_error'));
            return false;
        }

        $status = $passwordOutcome['status'] ?? null;
        if ($status !== 'updated' || !(($passwordOutcome['user'] ?? null) instanceof User)) {
            if ($status === 'user_missing') {
                self::setError('NOT_FOUND', __('api.user_not_found'));
            } elseif ($status === 'invalid_password') {
                self::setError('INVALID_PASSWORD', __('api.user_invalid_password'));
            } elseif ($status === 'password_reused') {
                self::setError('PASSWORD_REUSED', __('api.password_reused'));
            } else {
                self::setError('UPDATE_FAILED', __('api.server_error'));
            }

            return false;
        }

        /** @var User $user */
        $user = $passwordOutcome['user'];

        self::notifyPasswordChanged($user);

        return true;
    }

    private static function notifyPasswordChanged(User $user): void
    {
        $tenantId = (int) ($user->tenant_id ?? TenantContext::getId());
        $recipientLocale = $user->preferred_language ?? null;

        try {
            TenantContext::runForTenant($tenantId, function () use ($user, $recipientLocale): void {
                LocaleContext::withLocale($recipientLocale, function () use ($user): void {
                    Notification::createNotification(
                        (int) $user->id,
                        __('api_controllers_2.password_reset.changed_bell'),
                        '/settings/security',
                        'password_changed',
                        false,
                        (int) $user->tenant_id
                    );
                    \App\Services\NotificationDispatcher::fanOutPush((int) $user->id, 'password_changed', __('api_controllers_2.password_reset.changed_bell'), '/settings/security');
                });
            });
        } catch (\Throwable $e) {
            Log::warning('UserService::notifyPasswordChanged bell failed', [
                'user_id' => $user->id,
                'tenant_id' => $tenantId,
                'error' => $e->getMessage(),
            ]);
        }

        if (empty($user->email)) {
            return;
        }

        try {
            TenantContext::runForTenant($tenantId, function () use ($user, $recipientLocale, $tenantId): void {
                LocaleContext::withLocale($recipientLocale, function () use ($user, $tenantId): void {
                    $tenantName = TenantContext::get()['name'] ?? 'Project NEXUS';

                    $html = EmailTemplateBuilder::make()
                        ->theme('warning')
                        ->title(__('emails.security.password_changed_title'))
                        ->previewText(__('emails.security.password_changed_preview'))
                        ->paragraph(__('emails.security.password_changed_body'))
                        ->highlight(__('emails.security.password_changed_warning'))
                        ->render();

                    $subject = __('emails.security.password_changed_subject', ['community' => $tenantName]);
                    if (!EmailDispatchService::sendRaw($user->email, $subject, $html, null, null, null, 'security_alert', ['tenant_id' => $tenantId])) {
                        Log::warning('UserService::notifyPasswordChanged email returned false', [
                            'user_id' => $user->id,
                            'tenant_id' => $tenantId,
                        ]);
                    }
                });
            });
        } catch (\Throwable $e) {
            Log::warning('UserService::notifyPasswordChanged email failed', [
                'user_id' => $user->id,
                'tenant_id' => $tenantId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /**
     * Delete a member's stored profile photo file, and the .webp copy
     * ImageUploader makes of a JPEG or PNG (F-678). Used when the photo is
     * replaced and when the account is erased.
     *
     * Only a photo this platform stored is touched: a root-relative address
     * in a profiles folder of the uploads tree with ImageUploader's random
     * 32-hex name (/uploads/tenants/{slug}/profiles/{hex}.{ext}). A default
     * picture, a photo hosted elsewhere (social sign-in) or any other upload
     * is left alone. A file another account still points at is not this
     * member's to delete, so it is kept. Best effort: a failure is logged,
     * never thrown.
     */
    public static function deleteStoredAvatarFile(?string $avatarUrl, int $userId): void
    {
        if ($avatarUrl === null || $avatarUrl === '' || parse_url($avatarUrl, PHP_URL_HOST) !== null) {
            return;
        }
        $path = (string) parse_url($avatarUrl, PHP_URL_PATH);
        if (preg_match('#^/uploads/(?:tenants/[A-Za-z0-9_-]+/)?profiles/[0-9a-f]{32}\.(jpe?g|png|gif|webp)$#i', $path, $m) !== 1) {
            return;
        }

        $paths = [$path];
        if (preg_match('/^(?:jpe?g|png)$/i', $m[1]) === 1) {
            $paths[] = (string) preg_replace('/\.(?:jpe?g|png)$/i', '.webp', $path);
        }

        try {
            // Deliberately across every community: the question is whether ANY
            // account still shows this file, and a yes keeps it. Nothing about
            // that other account is read or returned.
            $stillUsed = DB::table('users')
                ->where('id', '<>', $userId)
                ->whereIn('avatar_url', array_values(array_unique(array_merge([$avatarUrl], $paths))))
                ->exists();
            // A marketplace shop keeps its own copy of the address (the app offers
            // the member's profile photo as the shop's picture), the member's own
            // shop included. Erasure deletes the shop before it gets here.
            // The name is 32 random hex characters, so it identifies the file
            // whatever host or ?v= the shop's copy carries.
            if (!$stillUsed) {
                $anyCopy = '%/profiles/' . pathinfo($path, PATHINFO_FILENAME) . '.%';
                $stillUsed = DB::table('marketplace_seller_profiles')
                    ->where('avatar_url', 'like', $anyCopy)
                    ->orWhere('cover_image_url', 'like', $anyCopy)
                    ->exists();
            }
            if ($stillUsed) {
                return;
            }

            // ImageUploader writes under httpdocs/uploads (public_path() is
            // not the web root in this app).
            $uploadsRoot = realpath(base_path('httpdocs/uploads'));
            if ($uploadsRoot === false) {
                return;
            }
            $uploadsPrefix = rtrim($uploadsRoot, DIRECTORY_SEPARATOR) . DIRECTORY_SEPARATOR;
            foreach ($paths as $candidate) {
                $full = base_path('httpdocs/' . ltrim($candidate, '/'));
                if (!is_file($full) || is_link($full)) {
                    continue;
                }
                $real = realpath($full);
                if ($real === false || !str_starts_with($real, $uploadsPrefix)) {
                    continue;
                }
                if (!@unlink($real)) {
                    Log::warning('Profile photo file not removed', ['user_id' => $userId, 'path' => $candidate]);
                }
            }
        } catch (\Throwable $e) {
            Log::warning('Profile photo file not removed', ['user_id' => $userId, 'error' => $e->getMessage()]);
        }
    }

    /**
     * Upload and update user avatar.
     *
     * @param array $fileArray $_FILES-compatible array
     * @return string|null The new avatar URL, or null on failure (check getErrors()).
     */
    public static function updateAvatar(int $userId, array $fileArray): ?string
    {
        self::$errors = [];

        try {
            $avatarUrl = \App\Core\ImageUploader::upload($fileArray, 'profiles', [
                'crop'   => true,
                'width'  => 400,
                'height' => 400,
            ]);

            if (! $avatarUrl) {
                self::setError('UPLOAD_FAILED', 'Avatar upload returned empty result');
                return null;
            }

            // Bypass tenant scope: $userId is the authenticated user's id;
            // their user record lives in their home tenant, which may differ
            // from the current TenantContext (super-admin viewing another tenant).
            $user = User::withoutGlobalScope(TenantScope::class)->findOrFail($userId);
            $oldAvatarUrl = $user->avatar_url;
            $user->avatar_url = $avatarUrl;
            // A description of the old photo does not describe the new one.
            $user->avatar_alt = null;
            $user->save();
            ProfileEditRecorder::record($userId, (int) $user->tenant_id, ['avatar_url']);

            // Best-effort cleanup of the previous photo, so a replaced photo is
            // not left reachable by its address (F-678: this matched only
            // /uploads/profiles/, a folder nothing writes to, and never fired).
            if (is_string($oldAvatarUrl) && $oldAvatarUrl !== '' && $oldAvatarUrl !== $avatarUrl) {
                self::deleteStoredAvatarFile($oldAvatarUrl, $userId);
            }

            return $avatarUrl;
        } catch (\Throwable $e) {
            Log::warning('Avatar upload failed', ['user_id' => $userId, 'error' => $e->getMessage()]);
            // F-039 (E-024): never the raw message, it can hold database details.
            // Only a refusal of the picture itself has a reason for the member.
            self::setError('UPLOAD_FAILED', $e instanceof \App\Exceptions\ImageRefusedException
                ? $e->userMessage()
                : __('api.generic_error'));
            return null;
        }
    }

    /**
     * Soft-delete a user account: set status to 'deleted' and anonymize PII.
     */
    public static function deleteAccount(int $userId): bool
    {
        self::$errors = [];

        $user = User::query()->find($userId);

        if (! $user) {
            self::setError('NOT_FOUND', 'User not found');
            return false;
        }

        try {
            // users.status is enum('active','inactive','suspended','banned',
            // 'pending') — 'deleted' is not in the set and made every account
            // deletion throw before any anonymization ran. Soft-delete state =
            // status 'inactive' + deleted_at/anonymized_at stamps.
            $user->status        = 'inactive';
            $user->deleted_at    = now();
            $user->anonymized_at = now();
            $user->email      = 'deleted_' . $userId . '@anonymized.invalid';
            $user->first_name = 'Deleted';
            $user->last_name  = 'User';
            $user->bio        = null;
            $user->tagline    = null;
            $user->phone      = null;
            $user->avatar_url = null;
            $user->avatar_alt = null;
            $user->location   = null;
            $user->latitude   = null;
            $user->longitude  = null;
            $user->save();

            // Drop anything still queued for them. A notification_queue row
            // holds content_snippet and a rendered email_body addressed to this
            // person, and the digest runners deliberately skip erased accounts,
            // so these would otherwise linger unsent until retention reaped
            // them. Tenant-scoped, like every other write here.
            try {
                DB::table('notification_queue')
                    ->where('user_id', $userId)
                    ->where('tenant_id', (int) $user->tenant_id)
                    ->delete();
            } catch (\Throwable $e) {
                Log::warning('Queued notification cleanup failed after account deletion', [
                    'user_id' => $userId,
                    'error'   => $e->getMessage(),
                ]);
            }

            // GDPR Article 17: retract federated profile from all partner networks.
            try {
                $tenantId = (int) ($user->tenant_id ?? \App\Core\TenantContext::getId());
                if ($tenantId) {
                    \App\Events\UserFederatedOptOut::dispatch($userId, $tenantId, 'account_deleted');
                }
            } catch (\Throwable $e) {
                Log::warning('Federation retraction dispatch failed after account deletion', [
                    'user_id' => $userId,
                    'error'   => $e->getMessage(),
                ]);
            }

            return true;
        } catch (\Throwable $e) {
            Log::error('Account deletion failed', ['user_id' => $userId, 'error' => $e->getMessage()]);
            self::setError('DELETE_FAILED', __('api.generic_error'));
            return false;
        }
    }

    /**
     * Update user privacy settings.
     */
    public static function updatePrivacy(int $userId, array $privacyData): bool
    {
        self::$errors = [];

        $tenantId = TenantContext::getId();
        $user = User::query()
            ->where('tenant_id', $tenantId)
            ->find($userId);

        if (! $user) {
            self::setError('NOT_FOUND', __('api.user_not_found'));
            return false;
        }

        try {
            $allowed = ['privacy_profile', 'privacy_search'];
            $filtered = collect($privacyData)->only($allowed)->all();

            if (empty($filtered)) {
                self::setError('VALIDATION_ERROR', 'No valid privacy fields provided');
                return false;
            }

            // Validate privacy_profile value
            if (isset($filtered['privacy_profile']) && !in_array($filtered['privacy_profile'], ['public', 'members', 'connections'], true)) {
                self::setError('VALIDATION_ERROR', 'Invalid privacy_profile value');
                return false;
            }

            if (array_key_exists('privacy_search', $filtered)) {
                $privacySearch = filter_var(
                    $filtered['privacy_search'],
                    FILTER_VALIDATE_BOOL,
                    FILTER_NULL_ON_FAILURE,
                );
                if ($privacySearch === null) {
                    self::setError(
                        'VALIDATION_ERROR',
                        __('api.user_invalid_notification_preference', ['field' => 'privacy_search']),
                    );
                    return false;
                }
                $filtered['privacy_search'] = $privacySearch;
            }

            $user->fill($filtered);
            $user->save();

            return true;
        } catch (\Throwable $e) {
            Log::warning('Privacy update failed', ['user_id' => $userId, 'error' => $e->getMessage()]);
            self::setError('UPDATE_FAILED', __('api.generic_error'));
            return false;
        }
    }

    /**
     * Update notification preferences for a user.
     */
    public static function updateNotificationPreferences(int $userId, array $prefs): bool
    {
        self::$errors = [];

        $allowed = [
            'email_messages', 'email_listings', 'email_digest',
            'email_connections', 'email_transactions', 'email_reviews',
            'email_gamification_digest', 'email_gamification_milestones',
            'email_org_payments', 'email_org_transfers', 'email_org_membership',
            'email_org_admin', 'push_enabled',
        ];

        $sanitized = [];
        foreach ($allowed as $key) {
            if (! array_key_exists($key, $prefs)) {
                continue;
            }

            $value = filter_var($prefs[$key], FILTER_VALIDATE_BOOL, FILTER_NULL_ON_FAILURE);
            if ($value === null) {
                self::setError(
                    'VALIDATION_ERROR',
                    __('api.user_invalid_notification_preference', ['field' => $key]),
                );
                return false;
            }
            $sanitized[$key] = $value ? 1 : 0;
        }

        if ($sanitized === []) {
            self::setError('VALIDATION_ERROR', __('api.user_no_valid_prefs'));
            return false;
        }

        try {
            $tenantId = TenantContext::getId();
            $belongsToTenant = DB::table('users')
                ->where('id', $userId)
                ->where('tenant_id', $tenantId)
                ->exists();
            if (! $belongsToTenant) {
                self::setError('NOT_FOUND', __('api.user_not_found'));
                return false;
            }

            DB::table('user_notification_preferences')->updateOrInsert(
                ['user_id' => $userId],
                $sanitized,
            );
            return true;
        } catch (\Throwable $e) {
            Log::warning('Notification preferences update failed', ['user_id' => $userId, 'error' => $e->getMessage()]);
            self::setError('UPDATE_FAILED', __('api.user_prefs_update_failed'));
            return false;
        }
    }

    /**
     * Get nearby users using Haversine distance formula.
     *
     * @return array{items: array, has_more: bool, total: int}
     */
    public static function getNearby(float $lat, float $lon, array $filters = [], ?int $currentUserId = null): array
    {
        $radiusKm = (float) ($filters['radius_km'] ?? 50);
        $limit    = (int) ($filters['limit'] ?? 20);
        $limit    = min($limit, 100);
        $offset   = max((int) ($filters['offset'] ?? 0), 0);
        $search   = trim((string) ($filters['q'] ?? ''));

        // Haversine formula (result in km) — tenant scoping via HasTenantScope on User model.
        //
        // F-082: the distance is measured to the member's coordinates ROUNDED
        // to the precision other members are shown (about 1 km), never to the
        // stored ones. The caller chooses the centre point, so an exact
        // distance from three chosen points would locate a member's home to
        // the metre however the coordinates themselves were rounded. LEAST /
        // GREATEST keep acos() inside its domain for a point at distance 0.
        $d = MemberProfileVisibility::PUBLIC_COORDINATE_DECIMALS;
        $haversine = "(
            6371 * acos(LEAST(1.0, GREATEST(-1.0,
                cos(radians(?)) * cos(radians(ROUND(latitude, {$d}))) *
                cos(radians(ROUND(longitude, {$d})) - radians(?)) +
                sin(radians(?)) * sin(radians(ROUND(latitude, {$d})))
            )))
        )";

        $tenantId = TenantContext::getId();
        $viewerIsAdmin = MemberProfileVisibility::viewerIsAdmin($currentUserId);
        $exchange = MemberExchange::sql();
        $shownReviews = Review::SHOWN_SQL;

        $query = User::query()
            ->selectRaw(
                "users.*, $haversine AS distance,
                (SELECT AVG(rating) FROM reviews WHERE receiver_id = users.id AND {$shownReviews}) as rating,
                (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE receiver_id = users.id AND {$exchange} AND tenant_id = ?) as total_hours_given,
                (SELECT COALESCE(SUM(amount), 0) FROM transactions WHERE sender_id = users.id AND {$exchange} AND tenant_id = ?) as total_hours_received",
                [$lat, $lon, $lat, $tenantId, $tenantId, $tenantId, $tenantId]
            )
            ->whereNotNull('latitude')
            ->whereNotNull('longitude')
            ->where('status', 'active')
            ->where('is_approved', true)
            ->where(function ($q) {
                $q->where('privacy_search', 1)->orWhereNull('privacy_search');
            })
            ->whereRaw("$haversine <= ?", [$lat, $lon, $lat, $radiusKm]);

        if ($search !== '') {
            $memberIds = SearchService::searchUsersStatic($search, $tenantId);
            $query->whereIn('id', $memberIds);
        }

        if ($currentUserId) {
            $query->where('id', '!=', $currentUserId);
        }

        // Apply onboarding visibility gating
        OnboardingConfigService::applyVisibilityScope($query);

        // F-081: connections-only profiles appear only to their connections.
        MemberProfileVisibility::applyToQuery($query, (int) $tenantId, $currentUserId, 'users', $viewerIsAdmin);
        BlockUserService::applyBilateralExclusion($query, (int) $tenantId, (int) $currentUserId);

        $total = (clone $query)->toBase()->getCountForPagination();

        // Distances are to rounded positions, so neighbours tie exactly; the id
        // keeps the order fixed, or paging could repeat one and skip another.
        $items = $query->orderBy('distance')->orderBy('id')->offset($offset)->limit($limit + 1)->get();

        $hasMore = $items->count() > $limit;
        if ($hasMore) {
            $items->pop();
        }

        // Collect user IDs for batch badge lookup
        $userIds = $items->pluck('id')->all();
        $badgesByUser = [];
        if (!empty($userIds) && TenantContext::hasFeature('gamification')) {
            $placeholders = implode(',', array_fill(0, count($userIds), '?'));
            $badgeRows = DB::select(
                "SELECT user_id, badge_key, name, icon
                 FROM user_badges
                 WHERE user_id IN ($placeholders) AND tenant_id = ? AND is_showcased = 1
                 ORDER BY showcase_order ASC",
                array_merge(array_map('intval', $userIds), [$tenantId])
            );
            foreach ($badgeRows as $row) {
                $uid = (int) $row->user_id;
                if (!isset($badgesByUser[$uid])) {
                    $badgesByUser[$uid] = [];
                }
                if (count($badgesByUser[$uid]) < 3) {
                    $def = \App\Services\GamificationService::getBadgeByKey($row->badge_key);
                    $badgesByUser[$uid][] = [
                        'badge_key' => $row->badge_key,
                        'name'      => $def['name'] ?? $row->name ?? $row->badge_key,
                        'name_code' => $def['name_code'] ?? null,
                        'icon'      => $def['icon'] ?? $row->icon ?? '',
                    ];
                }
            }
        }

        // E-122: surnames are for staff of the community (brokers too). The
        // private-profile rule and exact coordinates stay with $viewerIsAdmin.
        $viewerSeesSurnames = MemberProfileVisibility::viewerSeesSurnames($currentUserId);
        $result = $items->map(function (User $user) use ($badgesByUser, $viewerIsAdmin, $viewerSeesSurnames) {
            $row = [
                'id'                   => $user->id,
                'name'                 => ($user->profile_type === 'organisation' && $user->organization_name)
                                              ? $user->organization_name
                                              : UserDisplayName::resolve($user),
                'first_name'           => $user->first_name,
                'last_name'            => $user->last_name,
                'avatar'               => $user->avatar_url,
                'tagline'              => $user->getRawOriginal('tagline') ?: ($user->bio ? mb_substr($user->bio, 0, 120) : null),
                'location'             => $user->location,
                // F-082: other members see coordinates rounded to ~1 km.
                'latitude'             => $viewerIsAdmin ? $user->latitude : MemberProfileVisibility::publicCoordinate($user->latitude),
                'longitude'            => $viewerIsAdmin ? $user->longitude : MemberProfileVisibility::publicCoordinate($user->longitude),
                'created_at'           => $user->created_at?->toISOString(),
                'is_verified'          => (bool) $user->is_verified,
                'xp'                   => (int) ($user->xp ?? 0),
                'level'                => (int) ($user->level ?? 0),
                'rating'               => $user->rating ? (float) $user->rating : null,
                'total_hours_given'    => round((float) ($user->total_hours_given ?? 0), 1),
                'total_hours_received' => round((float) ($user->total_hours_received ?? 0), 1),
                'showcased_badges'     => $badgesByUser[$user->id] ?? [],
                'distance'             => round((float) $user->distance, 1),
            ];

            // The directory's surname rule applies to nearby members too.
            return $viewerSeesSurnames ? $row : MemberProfileVisibility::withoutSurname($row);
        })->all();

        return [
            'items'    => $result,
            'has_more' => $hasMore,
            'total'    => $total,
        ];
    }

    /**
     * Get accumulated errors from the last operation.
     *
     * @return array<int, array{code: string, message: string}>
     */
    public static function getErrors(): array
    {
        return self::$errors;
    }

    /**
     * Record an error for the current operation.
     */
    protected static function setError(string $code, string $message): void
    {
        self::$errors[] = ['code' => $code, 'message' => $message];
    }

    // ================================================================
    // Private helpers
    // ================================================================

    /**
     * Check whether the given viewer is an administrator of this community,
     * or a platform administrator. One predicate with
     * MemberProfileVisibility::viewerIsAdmin() (F-394: the copy here accepted
     * an ordinary admin of ANY community).
     */
    private static function isViewerAdmin(int $viewerId): bool
    {
        return MemberProfileVisibility::viewerIsAdmin($viewerId);
    }

    /**
     * Format user model for API response.
     */
    private static function formatProfile(User $user, bool $includePrivate = false): array
    {
        $profile = [
            'id'                => $user->id,
            'name'              => ($user->profile_type === 'organisation' && $user->organization_name)
                                    ? $user->organization_name
                                    : UserDisplayName::resolve($user),
            'first_name'        => $user->first_name,
            'last_name'         => $user->last_name,
            'avatar_url'        => $user->avatar_url,
            'avatar_alt'        => $user->avatar_alt ?? null,
            'bio'               => $user->bio,
            // The member's own profile feeds the settings form, so it carries
            // the real tagline: the model's accessor falls back to a bio
            // excerpt (for display to others), and one save of the form then
            // wrote that excerpt into the tagline for good (audit, 12 Nov).
            'tagline'           => $includePrivate
                ? (($raw = $user->getRawOriginal('tagline')) !== null && $raw !== '' ? (string) $raw : null)
                : ($user->tagline ?? null),
            'location'          => $user->location,
            'latitude'          => $user->latitude,
            'longitude'         => $user->longitude,
            'skills'            => $user->skills ? array_map('trim', explode(',', $user->skills)) : null,
            'profile_type'      => $user->profile_type ?? 'individual',
            'organization_name' => $user->organization_name,
            'created_at'        => $user->created_at?->toISOString(),
            'is_online'         => $user->last_active_at && $user->last_active_at->diffInMinutes(now()) < 5,
            'online_status'     => self::getOnlineStatusText($user->last_active_at),
        ];

        // Gamification fields
        if (isset($user->xp)) {
            $profile['xp'] = (int) $user->xp;
        }
        if (isset($user->level)) {
            $profile['level'] = (int) $user->level;
        }

        // Federated reputation fields (only when federation feature is enabled)
        if (TenantContext::hasFeature('federation')) {
            $fedOpt = \Illuminate\Support\Facades\DB::table('federation_user_settings')
                ->where('user_id', $user->id)
                ->where('federation_optin', 1)
                ->exists();

            if ($fedOpt) {
                $profile['federated_partner_id'] = $user->tenant_id;

                $agg = \Illuminate\Support\Facades\DB::table('reviews')
                    ->where('receiver_id', $user->id)
                    ->where('review_type', 'federated')
                    ->where('show_cross_tenant', 1)
                    ->where(function ($q) {
                        $q->whereNull('status')->orWhereIn('status', ['active', 'approved']);
                    })
                    ->selectRaw('COUNT(*) as cnt, AVG(rating) as avg_rating')
                    ->first();

                $cnt = (int) ($agg->cnt ?? 0);
                $avg = ($agg->avg_rating !== null && $cnt > 0) ? round((float) $agg->avg_rating, 2) : null;
                $profile['federated_reputation_score'] = $avg;
                $profile['federated_reputation_count'] = $cnt;
            } else {
                $profile['federated_partner_id']       = null;
                $profile['federated_reputation_score'] = null;
                $profile['federated_reputation_count'] = 0;
            }
        }

        // Private fields (only for own profile)
        if ($includePrivate) {
            $profile['tenant_id']               = $user->tenant_id;
            $profile['email']                   = $user->email;
            $profile['phone']                   = $user->phone;
            $profile['date_of_birth']           = $user->date_of_birth;
            $profile['status']                  = $user->status ?? 'active';
            $profile['email_verified_at']       = $user->email_verified_at?->toISOString();
            $profile['balance']                 = (float) ($user->balance ?? 0);
            $profile['role']                    = $user->role ?? 'member';
            $profile['is_admin']                = in_array($user->role ?? '', ['admin', 'tenant_admin', 'super_admin'])
                                                    || (bool) $user->is_super_admin
                                                    || (bool) $user->is_tenant_super_admin;
            $profile['is_super_admin']          = (bool) $user->is_super_admin;
            $profile['is_god']                  = (bool) $user->is_god;
            $profile['is_tenant_super_admin']   = (bool) $user->is_tenant_super_admin;
            $profile['is_approved']             = (bool) ($user->is_approved ?? false);
            $profile['privacy_profile']         = $user->privacy_profile ?? 'public';
            $profile['privacy_search']          = (bool) ($user->privacy_search ?? true);
            $profile['onboarding_completed']    = (bool) ($user->onboarding_completed ?? false);
            // One rule, decided only here and read by every client (website,
            // accessible site, phone app): a member whose location is NULL,
            // empty or only spaces is asked "Where are you based?". Not named
            // `needs_location` — that already means "has no coordinates" in matching.
            $profile['location_missing']        = trim((string) ($user->location ?? '')) === '';
            $profile['preferred_language']       = $user->preferred_language ?? 'en';
            $profile['has_2fa_enabled']          = (bool) ($user->totp_enabled ?? false);
            $profile['preferred_theme']          = $user->preferred_theme ?? 'system';
            $profile['theme_preferences']        = $user->theme_preferences ? json_decode($user->theme_preferences, true) : null;
        }

        return $profile;
    }

    /**
     * Get user stats (own profile). The accessible site shows the hours, groups
     * and events on the member's own home page and profile.
     */
    private static function getUserStats(int $userId): array
    {
        $tenantId = TenantContext::getId();

        // The same reviews the member's page lists, so the figures and the list agree.
        $reviews = DB::table('reviews')
            ->where('receiver_id', $userId)
            ->whereRaw(Review::SHOWN_SQL, [$tenantId, $tenantId])
            ->selectRaw('COUNT(*) as total, AVG(rating) as average')
            ->first();

        $hours = MemberExchange::hoursOf($userId, $tenantId);

        return [
            'listings_count'     => DB::table('listings')
                ->where('user_id', $userId)
                ->where('tenant_id', $tenantId)
                ->where(function ($q) { $q->whereNull('status')->orWhere('status', 'active'); })
                ->where(function ($q) { $q->whereNull('moderation_status')->orWhere('moderation_status', 'approved'); })
                ->count(),
            'transactions_count' => DB::table('transactions')
                ->where('tenant_id', $tenantId)
                ->where('transaction_type', '!=', OpeningBalance::TYPE)
                ->where(function ($q) use ($userId) {
                    $q->where('sender_id', $userId)->orWhere('receiver_id', $userId);
                })
                ->count(),
            'connections_count'  => DB::table('connections')
                ->where('tenant_id', $tenantId)
                ->where('status', 'accepted')
                ->where(function ($q) use ($userId) {
                    $q->where('requester_id', $userId)->orWhere('receiver_id', $userId);
                })
                ->count(),
            'reviews_count'      => (int) ($reviews->total ?? 0),
            'average_rating'     => ($reviews->average ?? null) !== null ? round((float) $reviews->average, 1) : null,
            'total_hours_given'    => round($hours['given'], 1),
            'total_hours_received' => round($hours['received'], 1),
            // group_members has no tenant_id column — scope through groups.tenant_id
            'groups_count'       => (int) DB::table('group_members')
                ->join('groups', 'group_members.group_id', '=', 'groups.id')
                ->where('group_members.user_id', $userId)
                ->where('group_members.status', 'active')
                ->where('groups.tenant_id', $tenantId)
                ->count(),
            'events_attended'    => (int) DB::table('event_rsvps')
                ->where('user_id', $userId)
                ->where('tenant_id', $tenantId)
                ->where('status', 'going')
                ->count(),
        ];
    }

    /**
     * Get public stats: the member's own figures, without the count of ledger
     * rows, which is only for them.
     */
    private static function getPublicStats(int $userId): array
    {
        $stats = self::getUserStats($userId);
        unset($stats['transactions_count']);

        return $stats;
    }

    /**
     * Get user badges.
     */
    private static function getUserBadges(int $userId): array
    {
        try {
            $tenantId = TenantContext::getId();

            return DB::table('user_badges')
                ->join('badges', function ($join) {
                    $join->on('user_badges.badge_key', '=', 'badges.badge_key')
                         ->on('user_badges.tenant_id', '=', 'badges.tenant_id');
                })
                ->where('user_badges.user_id', $userId)
                ->where('user_badges.tenant_id', $tenantId)
                ->select('badges.name', 'badges.badge_key', 'badges.icon', 'badges.description', 'user_badges.awarded_at as earned_at')
                ->orderByDesc('user_badges.awarded_at')
                ->get()
                ->map(fn ($row) => (array) $row)
                ->all();
        } catch (\Throwable $e) {
            Log::warning('Failed to load user badges', ['user_id' => $userId, 'error' => $e->getMessage()]);
            return [];
        }
    }

    /**
     * Get notification preferences for a user.
     */
    private static function getNotificationPreferences(int $userId): array
    {
        try {
            // user_notification_preferences has no tenant_id column;
            // tenant isolation is enforced by the caller passing a tenant-scoped userId.
            $row = DB::table('user_notification_preferences')
                ->where('user_id', $userId)
                ->first();

            if (! $row) {
                return [];
            }

            return (array) $row;
        } catch (\Throwable $e) {
            Log::warning('Failed to load notification preferences', ['user_id' => $userId, 'error' => $e->getMessage()]);
            return [];
        }
    }

    /**
     * Check if two users are connected.
     */
    private static function areConnected(int $userId1, int $userId2): bool
    {
        // One definition shared with the directory, nearby, listings-by-member
        // and reviews-of-member checks (F-081).
        return MemberProfileVisibility::areConnected($userId1, $userId2);
    }

    /**
     * Get connection status between two users.
     */
    private static function getConnectionStatus(int $targetUserId, int $viewerId): ?string
    {
        $tenantId = TenantContext::getId();

        $connection = DB::table('connections')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($targetUserId, $viewerId) {
                $q->where(function ($q2) use ($targetUserId, $viewerId) {
                    $q2->where('requester_id', $viewerId)->where('receiver_id', $targetUserId);
                })->orWhere(function ($q2) use ($targetUserId, $viewerId) {
                    $q2->where('requester_id', $targetUserId)->where('receiver_id', $viewerId);
                });
            })
            ->first();

        if (! $connection) {
            return null;
        }

        return $connection->status;
    }

    /**
     * Get NexusScore summary for a user (cached, returns null if unavailable).
     *
     * @return array{total_score: float, tier: string, percentile: int}|null
     */
    private static function getNexusScoreSummary(int $userId): ?array
    {
        try {
            $tenantId = TenantContext::getId();

            if (! \Illuminate\Support\Facades\Schema::hasTable('nexus_score_cache')) {
                return null;
            }

            $cached = DB::table('nexus_score_cache')
                ->where('user_id', $userId)
                ->where('tenant_id', $tenantId)
                ->first();

            if (! $cached || empty($cached->total_score)) {
                return null;
            }

            // Determine tier from score (matches NexusScoreService::calculateTier thresholds)
            $score = (float) $cached->total_score;
            $tier = match (true) {
                $score >= 900 => 'Legendary',
                $score >= 800 => 'Elite',
                $score >= 700 => 'Expert',
                $score >= 600 => 'Advanced',
                $score >= 500 => 'Proficient',
                $score >= 400 => 'Intermediate',
                $score >= 300 => 'Developing',
                $score >= 200 => 'Beginner',
                default       => 'Novice',
            };

            return [
                'total_score' => round($score, 1),
                'tier'        => $cached->tier ?? $tier,
                'percentile'  => (int) ($cached->percentile ?? 0),
            ];
        } catch (\Throwable $e) {
            Log::warning('Failed to load NexusScore summary', ['user_id' => $userId, 'error' => $e->getMessage()]);
            return null;
        }
    }

    /**
     * Get online status text.
     */
    private static function getOnlineStatusText($lastActiveAt): string
    {
        if (! $lastActiveAt) {
            return 'offline';
        }

        $minutes = $lastActiveAt->diffInMinutes(now());

        if ($minutes < 5) {
            return 'online';
        }
        if ($minutes < 60) {
            return 'away';
        }

        return 'offline';
    }
}
