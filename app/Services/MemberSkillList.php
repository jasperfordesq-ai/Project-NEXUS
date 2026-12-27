<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Models\User;
use App\Scopes\TenantScope;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * The one answer to "what can this member help with?".
 *
 * A member's skills live in `user_skills`. `users.skills` is an older
 * comma-separated copy that no screen has written since the skills pages were
 * built, yet the member profile, member search, the AI's member search and
 * partner profiles all still read it: a skill added on any skills page was
 * invisible to every one of them, and could not be endorsed. So the profile
 * reads the rows, and every change to the rows rewrites the copy.
 *
 * 🔴 The direction is rows to copy, never back: a name put back from the copy
 * would bring a removed skill to life again. The one carry-over the other way
 * is the migration that shipped with this class.
 */
class MemberSkillList
{
    /**
     * The names of the skills this member offers, or null when there are none.
     * Skills the member only wants help with are not things they can do, so
     * they are left out.
     *
     * @return list<string>|null
     */
    public static function offered(User $user): ?array
    {
        $names = self::offeredNames(self::rows((int) $user->id, (int) $user->tenant_id));

        return $names === [] ? null : $names;
    }

    /** Whether the member lists this skill at all, offered or wanted. */
    public static function lists(User $user, string $skillName): bool
    {
        // The column's collation decides, as it does for endorsements: capitals
        // and accents do not make a different skill.
        return DB::table('user_skills')
            ->where('user_id', $user->id)
            ->where('tenant_id', $user->tenant_id)
            ->where('skill_name', $skillName)
            ->exists();
    }

    /**
     * Rewrite the comma-separated copy after the member's skills changed.
     *
     * Saved through the model, because that is what re-indexes the member for
     * search. A failure is logged and does not undo the member's own change:
     * the profile reads the rows, so only search and partner lists lag.
     */
    public static function refreshCopy(int $userId, int $tenantId): void
    {
        try {
            $user = User::withoutGlobalScope(TenantScope::class)
                ->where('tenant_id', $tenantId)
                ->find($userId);
            if ($user === null) {
                return;
            }

            // A comma inside a name would split it in two for every reader of the copy.
            $copy = implode(', ', array_map(
                static fn (string $name): string => trim((string) preg_replace('/\s*,\s*/u', ' ', $name)),
                self::offeredNames(self::rows($userId, $tenantId)),
            ));
            $copy = $copy === '' ? null : $copy;

            if ($user->skills !== $copy) {
                $user->setAttribute('skills', $copy);
                $user->save();
            }
        } catch (\Throwable $e) {
            Log::error('MemberSkillList: the copy used by member search was not refreshed', [
                'user_id' => $userId,
                'error' => $e->getMessage(),
            ]);
        }
    }

    /** @return \Illuminate\Support\Collection<int, \stdClass> */
    private static function rows(int $userId, int $tenantId): \Illuminate\Support\Collection
    {
        return DB::table('user_skills')
            ->where('user_id', $userId)
            ->where('tenant_id', $tenantId)
            ->orderBy('id')
            ->get(['skill_name', 'is_offering']);
    }

    /**
     * @param \Illuminate\Support\Collection<int, \stdClass> $rows
     * @return list<string>
     */
    private static function offeredNames(\Illuminate\Support\Collection $rows): array
    {
        return $rows->where('is_offering', 1)
            ->map(static fn (\stdClass $row): string => trim((string) $row->skill_name))
            ->filter(static fn (string $name): bool => $name !== '')
            ->values()
            ->all();
    }
}
