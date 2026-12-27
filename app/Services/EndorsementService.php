<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Models\SkillEndorsement;
use App\Models\User;
use App\Support\Members\MemberDirectoryVisibility;
use App\Support\Members\MemberProfileVisibility;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Support\Facades\DB;
use App\Support\UserDisplayName;

/**
 * EndorsementService — Laravel DI-based service for skill endorsements.
 *
 * Manages LinkedIn-style skill endorsements between members.
 * All queries are tenant-scoped via HasTenantScope trait.
 */
class EndorsementService
{
    /** @var array Collected errors from the last operation */
    private static array $errors = [];

    public function __construct(
        private readonly SkillEndorsement $endorsement,
    ) {}

    /**
     * Endorse a member's skill.
     *
     * @return int|null Endorsement ID or null on failure.
     */
    public static function endorse(int $endorserId, int $endorsedId, string $skillName, ?int $skillId = null, ?string $comment = null): ?int
    {
        self::$errors = [];

        // Cannot endorse yourself
        if ($endorserId === $endorsedId) {
            self::$errors[] = ['code' => 'SELF_ENDORSEMENT', 'message' => __('api_controllers_2.endorsement.cannot_endorse_self')];
            return null;
        }

        // Validate skill name
        $skillName = trim($skillName);
        if ($skillName === '' || mb_strlen($skillName) > 100) {
            self::$errors[] = ['code' => 'VALIDATION_ERROR', 'message' => __('api.skill_name_required_max'), 'field' => 'skill_name'];
            return null;
        }

        // Check endorsed user exists in the same tenant
        $endorsed = User::where('id', $endorsedId)
            ->where('tenant_id', TenantContext::getId())
            ->first(['id', 'tenant_id', 'first_name', 'last_name', 'profile_type', 'organization_name', 'skills']);
        if (!$endorsed) {
            self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api_controllers_2.endorsement.member_not_found')];
            return null;
        }

        // F-070: a block in either direction stops skill endorsements.
        BlockUserService::assertNoBlockBetween($endorserId, $endorsedId);

        // A profile this member cannot open is one they cannot endorse, as for
        // peer endorsements. The answer is the one for a member who is not here.
        if (!MemberProfileVisibility::canView($endorsedId, $endorserId)) {
            self::$errors[] = ['code' => 'NOT_FOUND', 'message' => __('api_controllers_2.endorsement.member_not_found')];
            return null;
        }

        app(SafeguardingInteractionPolicy::class)->assertLocalContactAllowed(
            $endorserId,
            $endorsedId,
            (int) TenantContext::getId(),
            'skill_endorsement',
        );

        // Only a skill the member lists: any words at all could be put on their
        // endorsements page under the endorser's name otherwise.
        if (!MemberSkillList::lists($endorsed, $skillName)) {
            self::$errors[] = ['code' => 'SKILL_NOT_LISTED', 'message' => __('api.skill_not_found'), 'field' => 'skill_name'];
            return null;
        }

        // Check for existing endorsement
        $existing = SkillEndorsement::query()
            ->where('endorser_id', $endorserId)
            ->where('endorsed_id', $endorsedId)
            ->where('skill_name', $skillName)
            ->exists();

        if ($existing) {
            self::$errors[] = ['code' => 'ALREADY_ENDORSED', 'message' => __('api_controllers_2.endorsement.already_endorsed')];
            return null;
        }

        // Validate comment length
        if ($comment !== null) {
            $comment = trim($comment);
            if (mb_strlen($comment) > 500) {
                $comment = mb_substr($comment, 0, 500);
            }
        }

        try {
            $endorsementRecord = SkillEndorsement::query()->create([
                'endorser_id' => $endorserId,
                'endorsed_id' => $endorsedId,
                'skill_id' => $skillId,
                'skill_name' => $skillName,
                'comment' => $comment,
            ]);
        } catch (UniqueConstraintViolationException) {
            // Two taps at once: the other request has just saved it.
            self::$errors[] = ['code' => 'ALREADY_ENDORSED', 'message' => __('api_controllers_2.endorsement.already_endorsed')];
            return null;
        }

        return $endorsementRecord->id;
    }

    /**
     * Remove an endorsement.
     */
    public static function removeEndorsement(int $endorserId, int $endorsedId, string $skillName): bool
    {
        return SkillEndorsement::query()
            ->where('endorser_id', $endorserId)
            ->where('endorsed_id', $endorsedId)
            ->where('skill_name', $skillName)
            ->delete() > 0;
    }

    /**
     * Get all endorsements for a user, grouped by skill.
     */
    public static function getEndorsements(int $userId): array
    {
        $rows = SkillEndorsement::query()
            ->with(['endorser:id,first_name,last_name,profile_type,organization_name,avatar_url'])
            ->where('endorsed_id', $userId)
            ->orderBy('skill_name')
            ->orderByDesc('created_at')
            ->get();

        $grouped = [];
        foreach ($rows as $row) {
            $skill = $row->skill_name;
            if (!isset($grouped[$skill])) {
                $grouped[$skill] = ['skill_name' => $skill, 'count' => 0, 'endorsers' => []];
            }
            $grouped[$skill]['count']++;
            $grouped[$skill]['endorsers'][] = [
                'id' => $row->endorser_id,
                'name' => $row->endorser ? UserDisplayName::resolve($row->endorser) : null,
                'avatar_url' => $row->endorser->avatar_url ?? null,
                'comment' => $row->comment,
            ];
        }

        return array_values($grouped);
    }

    /**
     * Check if a user has endorsed another's specific skill.
     */
    public static function hasEndorsed(int $endorserId, int $endorsedId, string $skillName): bool
    {
        return SkillEndorsement::query()
            ->where('endorser_id', $endorserId)
            ->where('endorsed_id', $endorsedId)
            ->where('skill_name', $skillName)
            ->exists();
    }

    /**
     * Get collected errors from the last operation.
     */
    public static function getErrors(): array
    {
        return self::$errors;
    }

    /**
     * Get detailed endorsements for a specific skill.
     */
    public static function getSkillEndorsements(int $userId, string $skillName, ?int $viewerId = null): array
    {
        $rows = SkillEndorsement::query()
            ->with(['endorser:id,first_name,last_name,profile_type,organization_name,avatar_url'])
            ->where('endorsed_id', $userId)
            ->where('skill_name', $skillName)
            // The same members as getEndorsementsForUser().
            ->whereIn('endorser_id', BlockUserService::applyBilateralExclusion(
                DB::table('users as u')->where('u.tenant_id', TenantContext::getId())->where('u.status', 'active')->select('u.id'),
                (int) TenantContext::getId(),
                (int) $viewerId,
                'u.id',
            ))
            ->orderByDesc('created_at')
            ->get()
            ->map(fn (SkillEndorsement $se) => [
                'id' => $se->id,
                'comment' => $se->comment,
                'created_at' => $se->created_at?->toDateTimeString(),
                'endorser_id' => $se->endorser_id,
                'endorser_name' => $se->endorser ? UserDisplayName::resolve($se->endorser) : null,
                'endorser_avatar' => $se->endorser->avatar_url ?? null,
            ])
            ->all();

        $names = self::publicNamesFor(array_column($rows, 'endorser_id'), $viewerId);
        foreach ($rows as $i => $row) {
            if ($names !== null && $row['endorser_name'] !== null && isset($names[(int) $row['endorser_id']])) {
                $rows[$i]['endorser_name'] = $names[(int) $row['endorser_id']];
            }
        }

        return $rows;
    }

    /**
     * Get endorsements received by a user, grouped by skill (with endorser details).
     */
    public static function getEndorsementsForUser(int $userId, ?int $viewerId = null): array
    {
        $tenantId = TenantContext::getId();

        // Verify the target user belongs to this tenant before exposing endorsement data
        if (!User::where('id', $userId)->where('tenant_id', $tenantId)->exists()) {
            return [];
        }

        $rows = DB::table('skill_endorsements as se')
            // Only members who can still be opened: a suspended or erased account,
            // one that left the community, or somebody blocked is not listed.
            ->join('users as u', fn ($join) => $join->on('se.endorser_id', '=', 'u.id')->on('u.tenant_id', '=', 'se.tenant_id'))
            ->where('u.status', 'active')
            ->tap(fn ($query) => BlockUserService::applyBilateralExclusion($query, (int) $tenantId, (int) $viewerId, 'u.id'))
            ->where('se.endorsed_id', $userId)
            ->where('se.tenant_id', $tenantId)
            ->select(
                'se.id', 'se.skill_name', 'se.comment', 'se.created_at', 'se.endorser_id',
                'u.first_name', 'u.last_name', 'u.profile_type', 'u.organization_name', 'u.avatar_url',
                // An organisation endorser is identified by organization_name, never by
                // the contact person in first_name/last_name. Raw concatenation here
                // named the contact instead of the organisation; the same query builds
                // `name` correctly a few methods below.
                DB::raw(UserDisplayName::sql('u', 'legacy_name')),
                // Let the database apply the same collation as the former GROUP BY;
                // PHP string keys would split equivalent case/accent spellings.
                DB::raw('DENSE_RANK() OVER (ORDER BY se.skill_name) as skill_group')
            )
            ->orderByDesc('se.created_at')
            ->orderByDesc('se.id')
            ->get();

        // F-084: endorsers by first name for non-admin viewers.
        $names = self::publicNamesFor($rows->pluck('endorser_id')->all(), $viewerId);
        if ($names !== null) {
            foreach ($rows as $row) {
                if (isset($names[(int) $row->endorser_id])) {
                    $row->legacy_name = $names[(int) $row->endorser_id];
                    $row->public_name = $names[(int) $row->endorser_id];
                }
            }
        }

        $rows = $rows
            ->groupBy('skill_group')
            ->map(function ($group) {
                $legacyNames = $group->pluck('legacy_name')->filter(fn ($name) => $name !== null);
                $legacyAvatars = $group->pluck('avatar_url')->filter(fn ($avatar) => $avatar !== null);
                return [
                    'skill_name' => $group->first()->skill_name,
                    'count' => $group->count(),
                    // Keep the original grouped fields for existing clients. New clients
                    // use records: comma-delimited values cannot preserve nullable avatars
                    // or member names containing commas.
                    'endorsed_by_names' => $legacyNames->isEmpty() ? null : $legacyNames->implode(', '),
                    'endorsed_by_ids' => $group->pluck('endorser_id')->implode(','),
                    'endorsed_by_avatars' => $legacyAvatars->isEmpty() ? null : $legacyAvatars->implode(','),
                    'latest_endorsement' => $group->first()->created_at,
                    'endorsements' => $group->map(fn ($row) => [
                        'id' => (int) $row->id,
                        'comment' => $row->comment,
                        'created_at' => $row->created_at,
                        'endorser_id' => (int) $row->endorser_id,
                        'endorser_name' => $row->public_name ?? UserDisplayName::resolve($row),
                        'endorser_avatar' => $row->avatar_url,
                    ])->values()->all(),
                ];
            })
            ->sortByDesc('count')
            ->values()
            ->all();

        return $rows;
    }

    /**
     * Get endorsement stats for a user (for badges).
     */
    public static function getStats(int $userId): array
    {
        $received = (int) SkillEndorsement::query()
            ->where('endorsed_id', $userId)
            ->count();

        $given = (int) SkillEndorsement::query()
            ->where('endorser_id', $userId)
            ->count();

        $uniqueSkills = (int) SkillEndorsement::query()
            ->where('endorsed_id', $userId)
            ->distinct('skill_name')
            ->count('skill_name');

        return [
            'endorsements_received' => $received,
            'endorsements_given' => $given,
            'skills_endorsed' => $uniqueSkills,
        ];
    }

    /**
     * Get top endorsed members across the tenant.
     */
    public static function getTopEndorsedMembers(int $limit = 10, ?int $viewerId = null): array
    {
        $tenantId = TenantContext::getId();

        $members = DB::table('skill_endorsements as se')
            ->join('users as u', fn ($join) => $join->on('se.endorsed_id', '=', 'u.id')->on('u.tenant_id', '=', 'se.tenant_id'))
            // Counted as the member's own list of endorsements shows them.
            ->join('users as e', fn ($join) => $join->on('se.endorser_id', '=', 'e.id')->on('e.tenant_id', '=', 'se.tenant_id'))
            ->where('se.tenant_id', $tenantId)
            ->where('u.status', 'active')
            ->where('e.status', 'active')
            // Naming a member here is showing them to the community, so the
            // directory's own rules decide who appears.
            ->tap(fn ($query) => MemberDirectoryVisibility::applyToQuery($query, (int) $tenantId, 'u'))
            ->tap(fn ($query) => MemberProfileVisibility::applyToQuery($query, (int) $tenantId, $viewerId, 'u', MemberProfileVisibility::viewerIsAdmin($viewerId)))
            ->tap(fn ($query) => BlockUserService::applyBilateralExclusion($query, (int) $tenantId, (int) $viewerId, 'u.id'))
            ->select(
                'se.endorsed_id as user_id',
                DB::raw(UserDisplayName::sql('u', 'name')),
                'u.avatar_url',
                DB::raw('COUNT(*) as total_endorsements'),
                DB::raw('COUNT(DISTINCT se.skill_name) as skills_endorsed')
            )
            ->groupBy('se.endorsed_id', 'u.first_name', 'u.last_name', 'u.avatar_url')
            ->orderByDesc('total_endorsements')
            ->limit($limit)
            ->get()
            ->map(fn ($row) => (array) $row)
            ->all();

        $names = self::publicNamesFor(array_column($members, 'user_id'), $viewerId);
        foreach ($members as $i => $member) {
            if ($names !== null && isset($names[(int) $member['user_id']])) {
                $members[$i]['name'] = $names[(int) $member['user_id']];
            }
        }

        return $members;
    }

    /**
     * F-084 (E-027): the first names a non-admin viewer may see for these
     * members (an organisation's trading name), keyed by id, the rule the
     * member profile and directory apply. Null when the viewer is an
     * administrator. The viewer's own id is left out.
     *
     * @param  array<int, mixed> $userIds
     * @return array<int, string>|null
     */
    private static function publicNamesFor(array $userIds, ?int $viewerId): ?array
    {
        if (MemberProfileVisibility::viewerSeesSurnames($viewerId)) {
            return null;
        }

        $ids = array_values(array_filter(
            array_map('intval', $userIds),
            static fn (int $id): bool => $id !== (int) $viewerId,
        ));

        return MemberProfileVisibility::publicNames($ids, (int) TenantContext::getId());
    }
}
