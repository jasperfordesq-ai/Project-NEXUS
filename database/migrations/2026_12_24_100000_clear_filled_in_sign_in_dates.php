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
 * `users.last_login_at IS NULL` means "never signed in" everywhere. That was
 * not true for older accounts: migrations/2026_03_06_add_last_login_at.sql
 * filled in every empty value from the newest post, else the newest credit
 * movement, else the day the account was made. This takes such a date away
 * unless something shows that the person signed in (E-152, fault 20).
 *
 * Nothing wrote a real sign-in date before 18 March 2026, so only older dates
 * are touched. Listings and credits are no proof: staff can enter those.
 *
 * Accounts that lose their date keep the offers and requests round-up; see
 * ListingsDigestService::FILLED_IN_DATES_UNTIL.
 */
return new class extends Migration
{
    private const REAL_DATES_SINCE = '2026-03-18 00:00:00';

    /** Rows only a signed-in person can leave: table, member column, extra condition. */
    private const PROOFS = [
        ['user_presence', 'user_id', null],
        ['user_streaks', 'user_id', "p.streak_type = 'login'"],
        ['activity_log', 'user_id', "p.action = 'login'"],
        // 'registration' is recorded at sign-up, before any sign-in.
        ['user_legal_acceptances', 'user_id', "p.acceptance_method <> 'registration'"],
        // No type filter: every token belongs to a user.
        ['personal_access_tokens', 'tokenable_id', null],
        ['refresh_token_sessions', 'user_id', null],
        ['refresh_session_activity', 'user_id', null],
        ['webauthn_credentials', 'user_id', null],
        ['push_subscriptions', 'user_id', null],
        ['fcm_device_tokens', 'user_id', null],
        ['messages', 'sender_id', null],
        ['comments', 'user_id', null],
        ['likes', 'user_id', null],
        ['feed_posts', 'user_id', null],
        ['connections', 'requester_id', null],
        ['reviews', 'reviewer_id', null],
    ];

    public function up(): void
    {
        if (!Schema::hasColumn('users', 'last_login_at')) {
            return;
        }

        $conditions = ['u.last_login_at < ?', 'u.last_active_at IS NULL', 'COALESCE(u.onboarding_completed, 0) = 0'];
        foreach (self::PROOFS as [$table, $column, $extra]) {
            if (Schema::hasTable($table)) {
                $conditions[] = "NOT EXISTS (SELECT 1 FROM `{$table}` p WHERE p.`{$column}` = u.id" . ($extra ? " AND {$extra}" : '') . ')';
            }
        }

        // One statement, so a sign-in at the same moment is safe. `updated_at`
        // would otherwise change by itself.
        $cleared = DB::update(
            'UPDATE users u SET u.last_login_at = NULL, u.updated_at = u.updated_at WHERE ' . implode(' AND ', $conditions),
            [self::REAL_DATES_SINCE]
        );

        Log::info('Cleared filled-in sign-in dates of accounts without any sign of use', ['accounts' => $cleared]);
    }

    public function down(): void
    {
        // The filled-in dates were never real, so there is nothing to put back.
    }
};
