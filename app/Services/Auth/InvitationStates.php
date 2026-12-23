<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services\Auth;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;

/**
 * Where members who have never signed in stand with their invitation, for the
 * administrators' screens.
 *
 * In November 2026 a community reported that "the invite" did not work. Its
 * members had been sent one, the button in the email had run out before they
 * used it, and no screen said so.
 *
 * Worked out from what is already kept, so it only ever says what is known:
 * a link's row is deleted once it runs out, and the email log is kept for a
 * limited time, after which RAN_OUT falls back to NONE.
 */
final class InvitationStates
{
    /** The "Set your password" button in their email works until `works_until`. */
    public const INVITED = 'invited';

    /** Their invitation is in the queue (InvitationOutbox) and not emailed yet. */
    public const WAITING = 'waiting';

    /** A password has been chosen; all that is left is to sign in. */
    public const HAS_PASSWORD = 'has_password';

    /** They were emailed a button, and it no longer works. */
    public const RAN_OUT = 'ran_out';

    /** Never signed in, and nothing recorded about an invitation. */
    public const NONE = 'none';

    /** `email_log.source` of an AccountSetupLinkMailer email, which shares its category with ordinary resets. */
    public const EMAIL_SOURCE = 'AccountSetupLinkMailer';

    /**
     * @param array<int,string> $emails address by member id: members of this
     *        community who could sign in (active, approved) and never have
     * @return array<int,array{state:string,works_until:?string}> by member id
     */
    public function forNeverSignedIn(int $tenantId, array $emails): array
    {
        if ($emails === []) {
            return [];
        }

        $ids = array_keys($emails);
        $links = $this->liveLinks($tenantId, $emails);
        $emailed = $this->emailedAnInvitation($tenantId, $emails);
        $waiting = DB::table('member_invitation_outbox')
            ->where('tenant_id', $tenantId)
            ->whereIn('user_id', $ids)
            ->whereIn('status', ['pending', 'processing'])
            ->pluck('user_id')->flip();
        // A password change keeps the old hash (PasswordHistoryService), and a
        // new account has none until then.
        $withPassword = DB::table('user_password_history')
            ->where('tenant_id', $tenantId)
            ->whereIn('user_id', $ids)
            ->distinct()->pluck('user_id')->flip();

        $states = [];
        foreach ($emails as $id => $email) {
            $email = self::key($email);
            $states[$id] = [
                'state' => match (true) {
                    $waiting->has($id) => self::WAITING,
                    isset($links[$email]) => self::INVITED,
                    $withPassword->has($id) => self::HAS_PASSWORD,
                    isset($emailed[$email]) => self::RAN_OUT,
                    default => self::NONE,
                },
                'works_until' => $waiting->has($id) ? null : ($links[$email] ?? null),
            ];
        }

        return $states;
    }

    /**
     * When each address's newest invitation stops working. An ordinary
     * "forgot password" link has no `expires_at` and is not an invitation.
     *
     * @param array<int,string> $emails
     * @return array<string,string> ISO 8601 by address
     */
    private function liveLinks(int $tenantId, array $emails): array
    {
        return DB::table('password_resets')
            ->where('tenant_id', $tenantId)
            ->whereIn('email', array_values($emails))
            ->whereNotNull('expires_at')
            ->whereRaw(PasswordResetTokens::liveCondition())
            ->groupBy('email')
            // `expires_at` is on the database's clock; let the database turn it
            // into a moment in time.
            ->selectRaw('email, UNIX_TIMESTAMP(MAX(expires_at)) AS works_until')
            ->get()
            ->mapWithKeys(static fn (object $row): array => [
                self::key((string) $row->email) => Carbon::createFromTimestampUTC((int) $row->works_until)->toIso8601String(),
            ])
            ->all();
    }

    /**
     * Addresses the email log says were sent a "Set your password" button.
     *
     * @param array<int,string> $emails
     * @return array<string,true> by address
     */
    private function emailedAnInvitation(int $tenantId, array $emails): array
    {
        return DB::table('email_log')
            ->where('tenant_id', $tenantId)
            ->whereIn('recipient_email', array_values($emails))
            ->whereIn('status', ['sent', 'delivered', 'bounced'])
            ->where(static function ($sent): void {
                // "Add User"; then WelcomeInvitationMailer, which unlike the
                // automatic welcome (SendWelcomeNotification) sets no key.
                $sent->where('category', 'admin_welcome')
                    ->orWhere(static fn ($q) => $q->where('category', 'welcome')->whereNull('idempotency_key'))
                    ->orWhere('source', self::EMAIL_SOURCE);
            })
            ->distinct()->pluck('recipient_email')
            ->mapWithKeys(static fn ($email): array => [self::key((string) $email) => true])
            ->all();
    }

    private static function key(string $email): string
    {
        return strtolower(trim($email));
    }
}
