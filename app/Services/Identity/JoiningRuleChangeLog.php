<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services\Identity;

use App\Core\TenantContext;
use App\Models\ActivityLog;
use App\Support\UserDisplayName;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Who changed "Who can join", when, and what it was before.
 *
 * The rule decides whether anyone new can get in at all, and three screens can
 * change it (Settings, Registration policy, System configuration). Each used to
 * write over the old value, so when a community found itself Invite only nobody
 * could say who had done it or what it had been (joining audit, November 2026).
 *
 * It compares the rule IN FORCE before and after, not the stored setting: the
 * same rule can come from two tables, and turning member approval on changes it
 * without touching the setting at all.
 *
 * Always about the community the request is for.
 */
final class JoiningRuleChangeLog
{
    /** Both the log's action and the code activityDescription.ts words it from. */
    public const ACTION = 'registration_mode_changed';

    /** The rule in force now: one of RegistrationPolicyService::MODES, or 'closed'. */
    public static function current(): string
    {
        return (string) (RegistrationPolicyService::getEffectivePolicy(TenantContext::getId())['registration_mode'] ?? '');
    }

    /** Call once the change is saved and the settings cache is cleared. */
    public static function recordIfChanged(int $changedBy, string $before): void
    {
        $after = self::current();
        if ($after === $before) {
            return;
        }

        ActivityLog::log($changedBy, self::ACTION, (string) json_encode([
            'code' => self::ACTION,
            'params' => ['old_mode' => $before, 'new_mode' => $after],
        ]));
    }

    /**
     * The most recent change, for the Settings page.
     *
     * Not limited to this community's own accounts: a manager from the hub above
     * or the platform team can change it too, and the Activity Log, which lists
     * people by their own community, never shows theirs here.
     *
     * @return array{old_mode: string, new_mode: string, changed_by: string, changed_at: string}|null
     */
    public static function latest(): ?array
    {
        $row = DB::table('activity_log as al')
            ->leftJoin('users as u', 'u.id', '=', 'al.user_id')
            ->where('al.tenant_id', TenantContext::getId())
            ->where('al.action', self::ACTION)
            ->orderByDesc('al.id')
            ->first(['al.details', 'al.created_at', 'u.id', 'u.first_name', 'u.last_name', 'u.name', 'u.profile_type', 'u.organization_name']);
        if ($row === null) {
            return null;
        }

        $params = json_decode((string) $row->details, true)['params'] ?? [];

        return [
            'old_mode' => (string) ($params['old_mode'] ?? ''),
            'new_mode' => (string) ($params['new_mode'] ?? ''),
            'changed_by' => UserDisplayName::resolve($row),
            'changed_at' => Carbon::parse((string) $row->created_at)->toIso8601String(),
        ];
    }
}
