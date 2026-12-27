<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;

/**
 * Members' skills were kept in two places. The skills pages write `user_skills`;
 * the member profile and member search read `users.skills`, an older
 * comma-separated list nothing has written since. The profile now reads the
 * rows (App\Services\MemberSkillList), so:
 *
 * 1. a skill that is only in the older list becomes a row, or it would vanish
 *    from the member's profile as soon as they added another one, and they
 *    could never remove it;
 * 2. the older list is then rewritten from the rows, so search finds the skills
 *    added on the skills pages.
 *
 * It also deletes the rows of members whose accounts were erased, which the
 * erasure missed until now.
 *
 * A text too long for a skill's name gives a shortened skill, and that member's
 * older list is left as it was.
 *
 * Safe to run twice: a skill the member already has is never added again.
 */
return new class extends Migration
{
    private const LONGEST = 100;

    public function up(): void
    {
        if (! Schema::hasTable('user_skills') || ! Schema::hasColumn('users', 'skills')) {
            return;
        }

        // Erasing an account cleared the older list and left the rows behind.
        DB::table('user_skills')
            ->whereIn('user_id', static fn ($erased) => $erased->select('id')->from('users')->whereNotNull('anonymized_at'))
            ->delete();

        $added = 0;
        $members = DB::table('users as u')
            ->whereNotNull('u.tenant_id')
            ->whereNull('u.anonymized_at')
            ->where(static function ($either): void {
                $either->whereRaw("TRIM(COALESCE(u.skills, '')) <> ''")
                    ->orWhereExists(static function ($rows): void {
                        $rows->selectRaw('1')->from('user_skills as us')
                            ->whereColumn('us.user_id', 'u.id')
                            ->whereColumn('us.tenant_id', 'u.tenant_id');
                    });
            });

        $members->select('u.id', 'u.tenant_id', 'u.skills')->chunkById(500, function ($users) use (&$added): void {
            foreach ($users as $user) {
                $mine = static fn () => DB::table('user_skills')
                    ->where('user_id', $user->id)
                    ->where('tenant_id', $user->tenant_id);

                $older = self::names((string) ($user->skills ?? ''));
                foreach (array_map([self::class, 'fit'], $older) as $name) {
                    // The column's collation compares: capitals and accents do not matter.
                    if ($mine()->where('skill_name', $name)->exists()) {
                        continue;
                    }
                    DB::table('user_skills')->insert([
                        'user_id' => $user->id,
                        'tenant_id' => $user->tenant_id,
                        'category_id' => null,
                        'skill_name' => $name,
                        'is_offering' => 1,
                        'is_requesting' => 0,
                    ]);
                    $added++;
                }

                // The only place the whole of a long text is kept.
                if (array_filter($older, static fn (string $name): bool => mb_strlen($name) > self::LONGEST) !== []) {
                    continue;
                }

                $copy = $mine()->where('is_offering', 1)->orderBy('id')->pluck('skill_name')
                    ->map(static fn ($name): string => trim((string) preg_replace('/\s*,\s*/u', ' ', (string) $name)))
                    ->filter()
                    ->implode(', ');
                if ($copy !== (string) ($user->skills ?? '')) {
                    DB::table('users')
                        ->where('id', $user->id)
                        ->where('tenant_id', $user->tenant_id)
                        ->update(['skills' => $copy === '' ? null : $copy]);
                }
            }
        }, 'u.id', 'id');

        if ($added > 0) {
            Log::info('Skills from the older list were brought into the members\' skills', ['skills' => $added]);
        }
    }

    /** Nothing to undo: the skills belong to the members, wherever they came from. */
    public function down(): void
    {
    }

    /** What the skill_name column holds of it, ending with a whole word where there is one. */
    private static function fit(string $name): string
    {
        if (mb_strlen($name) <= self::LONGEST) {
            return $name;
        }
        $start = mb_substr($name, 0, self::LONGEST);

        return trim((string) preg_replace('/\s+\S*$/u', '', $start)) ?: $start;
    }

    /**
     * The older list is comma-separated; a few rows hold a JSON array.
     *
     * @return list<string>
     */
    private static function names(string $raw): array
    {
        $raw = trim($raw);
        $decoded = json_decode($raw, true);
        $parts = is_array($decoded)
            ? array_map(static fn ($part): string => is_scalar($part) ? (string) $part : '', $decoded)
            : explode(',', $raw);

        return array_values(array_filter(array_map('trim', $parts), static fn (string $name): bool => $name !== ''));
    }
};
