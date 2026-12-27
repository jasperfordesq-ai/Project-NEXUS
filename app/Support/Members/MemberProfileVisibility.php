<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Members;

use App\Core\TenantContext;
use App\Models\User;
use App\Scopes\TenantScope;
use App\Support\Authorization\AdminTier;
use App\Support\UserDisplayName;
use Illuminate\Database\Eloquent\Builder as EloquentBuilder;
use Illuminate\Database\Query\Builder as QueryBuilder;
use Illuminate\Support\Facades\DB;

/**
 * The member's own "who may see my profile" setting (`users.privacy_profile`)
 * applied to every surface that shows one member's profile-level information
 * to another, and the precision at which a member's location is shown.
 *
 * `privacy_profile` has three values:
 *   - `public`      — anyone (NULL predates the column and means the same);
 *   - `members`     — any signed-in member of the community;
 *   - `connections` — only people the member has an accepted connection with.
 *
 * `UserService::getPublicProfile()` has always enforced this for the profile
 * page itself. The member directory, nearby members, and the "listings by
 * member" / "reviews of member" lists did not, so a member who chose
 * connections-only was still listed, still had their offers and requests
 * browsable and still had their reviews readable by anyone (F-081, E-027).
 *
 * The owner and the community's administrators are always exempt — the
 * administrators because they already see every member through the admin
 * panel, and an admin who could not find a member in the directory would
 * simply use that instead.
 *
 * This class is deliberately separate from {@see MemberDirectoryVisibility}:
 * that one is the "list me in member search" switch plus the community's
 * listing requirements and applies only where members are DISCOVERED; this
 * one also applies where the viewer already holds the member's id (a link to
 * their listings, their reviews).
 */
final class MemberProfileVisibility
{
    /** Decimal places a member's coordinates are shown to other members at (about 1 km). */
    public const PUBLIC_COORDINATE_DECIMALS = 2;

    /**
     * True when the viewer is an administrator OF THIS COMMUNITY, or a
     * platform administrator (super-admin, god) acting on any community.
     */
    public static function viewerIsAdmin(?int $viewerId): bool
    {
        return self::viewerIsAdminOf($viewerId, (int) TenantContext::getId());
    }

    /**
     * True when the viewer is an administrator of the community
     * `$communityId`, or a platform administrator. The same rule as
     * {@see viewerIsAdmin()}, for a surface that shows members of a community
     * OTHER than the one the request resolved to (internal federation, E-122):
     * there an administrator of the viewer's community is not the
     * administrator of the member being shown.
     */
    public static function viewerIsAdminOf(?int $viewerId, int $communityId): bool
    {
        if ($viewerId === null || $viewerId <= 0) {
            return false;
        }

        // Bypass the tenant scope so a platform super-admin acting on another
        // community is still recognised.
        $viewer = User::withoutGlobalScope(TenantScope::class)
            ->select(['id', 'tenant_id', 'role', 'status', 'is_approved', 'is_admin',
                'is_super_admin', 'is_tenant_super_admin', 'is_god'])
            ->find($viewerId);
        if ($viewer?->status !== 'active' || ! $viewer->is_approved || ! AdminTier::allows($viewer)) {
            return false;
        }

        // F-394: only platform-level authority crosses communities. An
        // ordinary community administrator is an administrator of their own
        // community, not of every community the request may resolve to.
        return AdminTier::securityRank($viewer) >= 3
            || (int) $viewer->tenant_id === $communityId;
    }

    /**
     * True when the viewer is STAFF of the community `$communityId` for the
     * purpose of seeing members' surnames (E-122): an administrator of it or a
     * platform administrator ({@see viewerIsAdminOf()}), or — owner, 10 Nov
     * 2026, "Brokers too" — a broker or coordinator whose home community it is.
     *
     * The broker tier is the same one the `broker-or-admin` gate admits
     * (`EnsureIsBrokerOrAdmin`, `BaseApiController::requireBrokerOrAdmin()`):
     * `users.role` in {@see AdminTier::OPERATIONAL_ROLES}. Unlike that gate
     * this also requires an active, approved account and the SAME community,
     * because it is asked on member-facing screens where nothing else has
     * checked either. A broker of another community is an ordinary visitor.
     *
     * One query. Callers that ask repeatedly memoise per request
     * ({@see \App\Support\Names\NameAudience}).
     */
    public static function viewerSeesSurnamesOf(?int $viewerId, int $communityId): bool
    {
        if ($viewerId === null || $viewerId <= 0) {
            return false;
        }

        $viewer = User::withoutGlobalScope(TenantScope::class)
            ->select(['id', 'tenant_id', 'role', 'status', 'is_approved', 'is_admin',
                'is_super_admin', 'is_tenant_super_admin', 'is_god'])
            ->find($viewerId);
        if ($viewer?->status !== 'active' || ! $viewer->is_approved) {
            return false;
        }

        $sameCommunity = (int) $viewer->tenant_id === $communityId;

        if (AdminTier::allows($viewer)) {
            // The administrator rule of viewerIsAdminOf(), on the row just read.
            return AdminTier::securityRank($viewer) >= 3 || $sameCommunity;
        }

        return $sameCommunity
            && in_array((string) $viewer->role, AdminTier::OPERATIONAL_ROLES, true);
    }

    /**
     * {@see viewerSeesSurnamesOf()} for the community the request resolved to.
     *
     * 🔴 This answers ONE question: may this viewer see members' surnames. It
     * is wider than {@see viewerIsAdmin()} (it admits brokers and coordinators
     * of the community), so never use it to decide anything else — who may
     * open a private profile, see an email address, a hidden member or exact
     * coordinates is still {@see viewerIsAdmin()}.
     */
    public static function viewerSeesSurnames(?int $viewerId): bool
    {
        return self::viewerSeesSurnamesOf($viewerId, (int) TenantContext::getId());
    }

    /**
     * The viewer's OWN display name in full, for the viewer's own row in a
     * list (E-122). Lists are built from joined rows and SQL expressions,
     * which cannot say whose row is whose, so the central rule gives every row
     * a first name; a list that promises "your own row is unchanged" puts the
     * viewer's name back with this. Null when there is no such account.
     *
     * By id alone: it is the signed-in viewer's own id, and a manager working
     * in a community below their own has their account in their home one.
     */
    public static function ownFullName(?int $viewerId): ?string
    {
        if ($viewerId === null || $viewerId <= 0) {
            return null;
        }

        $viewer = DB::table('users')
            ->where('id', $viewerId)
            ->first(['first_name', 'last_name', 'profile_type', 'organization_name', 'name']);
        if ($viewer === null) {
            return null;
        }

        $name = UserDisplayName::full($viewer, \App\Support\Names\NameReason::SELF);

        return $name !== '' ? $name : null;
    }

    /** True when the two members have an accepted connection in the current community. */
    public static function areConnected(int $userId1, int $userId2): bool
    {
        return DB::table('connections')
            ->where('tenant_id', TenantContext::getId())
            ->where('status', 'accepted')
            ->where(function ($q) use ($userId1, $userId2) {
                $q->where(function ($q2) use ($userId1, $userId2) {
                    $q2->where('requester_id', $userId1)->where('receiver_id', $userId2);
                })->orWhere(function ($q2) use ($userId1, $userId2) {
                    $q2->where('requester_id', $userId2)->where('receiver_id', $userId1);
                });
            })
            ->exists();
    }

    /**
     * May this viewer look at members of the current community whose account is
     * not active and approved (a registration waiting, a suspension)? Its
     * administrators, brokers and coordinators may; nobody else.
     */
    public static function viewerReviewsRegistrations(?int $viewerId): bool
    {
        $viewer = $viewerId ? User::withoutGlobalScope(TenantScope::class)
            ->select(['id', 'tenant_id', 'role', 'status', 'is_approved'])
            ->find($viewerId) : null;

        return $viewer?->status === 'active' && $viewer->is_approved && (
            self::viewerIsAdmin($viewerId)
            || ((int) $viewer->tenant_id === (int) TenantContext::getId()
                && in_array($viewer->role, ['broker', 'coordinator'], true))
        );
    }

    /**
     * May this viewer see profile-level information (listings by, reviews of)
     * about this member? Same rule as UserService::getPublicProfile(), plus the
     * administrator exemption.
     */
    public static function canView(int $ownerId, ?int $viewerId): bool
    {
        if ($viewerId !== null && $viewerId === $ownerId) {
            return true;
        }

        $owner = DB::table('users')
            ->where('id', $ownerId)
            ->where('tenant_id', TenantContext::getId())
            ->first(['tenant_id', 'status', 'is_approved', 'privacy_profile']);

        if ($owner === null) {
            return false;
        }

        // A direct member ID must not disclose a registration before the
        // account is active and approved. Keep the same staff review exception
        // as the main public-profile route; self access was handled above.
        if ($owner->status !== 'active' || ! $owner->is_approved) {
            if (! self::viewerReviewsRegistrations($viewerId)) {
                return false;
            }
        }

        $privacy = $owner->privacy_profile === null ? 'public' : (string) $owner->privacy_profile;

        if ($privacy === 'public') {
            return true;
        }

        if ($viewerId === null || $viewerId <= 0) {
            return false;
        }

        if ($privacy === 'members') {
            return true;
        }

        return self::viewerIsAdmin($viewerId) || self::areConnected($ownerId, $viewerId);
    }

    /**
     * Restrict a member query to the members whose profile this viewer may
     * see. `$viewerIsAdmin` may be passed when the caller already knows it.
     */
    public static function applyToQuery(
        QueryBuilder|EloquentBuilder $query,
        int $tenantId,
        ?int $viewerId,
        string $table = 'users',
        ?bool $viewerIsAdmin = null,
    ): QueryBuilder|EloquentBuilder {
        [$sql, $bindings] = self::sqlCondition($tenantId, $viewerId, $table, $viewerIsAdmin);
        if ($sql !== '') {
            $query->whereRaw('(' . $sql . ')', $bindings);
        }

        return $query;
    }

    /**
     * The same restriction as a raw SQL fragment for hand-written queries.
     * Returns ['', []] when nothing needs restricting (an administrator).
     *
     * @return array{0: string, 1: list<int>}
     */
    public static function sqlCondition(
        int $tenantId,
        ?int $viewerId,
        string $table = 'users',
        ?bool $viewerIsAdmin = null,
    ): array {
        $viewerId = ($viewerId !== null && $viewerId > 0) ? $viewerId : null;
        $viewerIsAdmin ??= self::viewerIsAdmin($viewerId);
        if ($viewerIsAdmin) {
            return ['', []];
        }

        // Only a fixed table/alias name reaches the SQL; no request value does.
        $t = preg_replace('/[^A-Za-z0-9_]/', '', $table) ?: 'users';
        $col = "{$t}.privacy_profile";
        $approved = "{$t}.status = 'active' AND {$t}.is_approved = 1";

        if ($viewerId === null) {
            return ["({$approved}) AND ({$col} IS NULL OR {$col} = 'public')", []];
        }

        // Self may inspect an unfinished account. Bulk member-facing lists
        // must not reveal a pending registration merely because its profile
        // privacy is public or an older connection row exists.
        $sql = "(({$approved}) OR {$t}.id = ?) AND ({$col} IS NULL OR {$col} IN ('public', 'members')"
            . " OR {$t}.id = ?"
            . " OR EXISTS (SELECT 1 FROM connections pv_c"
            . " WHERE pv_c.tenant_id = ? AND pv_c.status = 'accepted'"
            . " AND ((pv_c.requester_id = {$t}.id AND pv_c.receiver_id = ?)"
            . " OR (pv_c.receiver_id = {$t}.id AND pv_c.requester_id = ?))))";

        return [$sql, [$viewerId, $viewerId, $tenantId, $viewerId, $viewerId]];
    }

    /**
     * Apply the directory's surname rule to one member row: non-admin viewers
     * see a first name only (an organisation keeps its trading name). Mirrors
     * UsersController::index() and UserService::getPublicProfile().
     *
     * @param  array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function withoutSurname(array $row, string $nameKey = 'name'): array
    {
        unset($row['last_name']);

        $isOrganisation = ($row['profile_type'] ?? 'individual') === UserDisplayName::ORGANISATION
            && trim((string) ($row['organization_name'] ?? '')) !== '';

        if ($isOrganisation) {
            $row[$nameKey] = (string) $row['organization_name'];
        } elseif (array_key_exists('first_name', $row)) {
            $row[$nameKey] = trim((string) ($row['first_name'] ?? ''));
        }

        return $row;
    }

    /**
     * The names a non-admin member may see for a set of members, keyed by id:
     * the first name, or an organisation's trading name (the same rule as
     * {@see withoutSurname()}). For lists whose rows carry only a stored
     * `name` (F-084). Ids not found in the community are omitted.
     *
     * @param  list<int> $userIds
     * @return array<int, string>
     */
    public static function publicNames(array $userIds, int $tenantId): array
    {
        $userIds = array_values(array_unique(array_filter(array_map('intval', $userIds), static fn (int $id): bool => $id > 0)));
        if ($userIds === []) {
            return [];
        }

        $names = [];
        $rows = DB::table('users')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $userIds)
            ->get(['id', 'first_name', 'profile_type', 'organization_name']);
        foreach ($rows as $row) {
            $names[(int) $row->id] = (string) self::withoutSurname((array) $row)['name'];
        }

        return $names;
    }

    /** Round one coordinate to the precision shown to other members. */
    public static function publicCoordinate(mixed $value): ?float
    {
        if ($value === null || $value === '' || !is_numeric($value)) {
            return null;
        }

        return round((float) $value, self::PUBLIC_COORDINATE_DECIMALS);
    }

    /**
     * Round the `latitude` / `longitude` keys of a response row unless the
     * viewer is allowed the exact values (the owner, or an administrator).
     * What is stored is never changed.
     *
     * @param  array<string, mixed> $row
     * @return array<string, mixed>
     */
    public static function coarsenCoordinates(array $row, bool $exact): array
    {
        if ($exact) {
            return $row;
        }

        foreach (['latitude', 'longitude'] as $key) {
            if (array_key_exists($key, $row)) {
                $row[$key] = self::publicCoordinate($row[$key]);
            }
        }

        return $row;
    }
}
