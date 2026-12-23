<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services\Auth;

use App\Core\EmailTemplateBuilder;
use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Services\EmailDispatchService;
use App\Support\Tenancy\UserTenantResolver;

/**
 * "Here is your new link", for someone who has an account but has never been
 * able to use it.
 *
 * Asking for a new link on "Forgot password?", or an administrator pressing
 * "Send Password Reset", used to treat them like anyone else: the 7-day
 * invitation they had been sent was deleted, and a 1-hour "password reset" was
 * sent to a person who had never had a password (joining audit, November 2026). They
 * now get another 7-day invitation, and any earlier one keeps working.
 *
 * Not the welcome email (WelcomeInvitationMailer): a member can be here without
 * an administrator having created the account, so this one does not say so. It
 * is sent as `password_reset` mail, because like a reset it is how someone gets
 * into their account and must not be held back by a temporary delivery refusal
 * (Mailer::ACCOUNT_ACCESS_CATEGORIES).
 */
final class AccountSetupLinkMailer
{
    public function __construct(private readonly PasswordResetTokens $tokens)
    {
    }

    /**
     * Never signed in, and nothing but a password stands in the way. Someone
     * waiting for approval, or suspended, could not sign in with a new
     * password anyway, so they keep the ordinary reset.
     *
     * @param array<string,mixed> $user User record from the database
     */
    public static function isFor(array $user): bool
    {
        return empty($user['last_login_at'])
            && ($user['status'] ?? null) === 'active'
            && !empty($user['is_approved'])
            && !empty($user['tenant_id']);
    }

    /**
     * Issue a fresh link and email it. A link whose email was not accepted is
     * taken back, so nothing nobody received stays live.
     *
     * @param array<string,mixed> $user        User record from the database
     * @param bool                $memberAsked true when they asked for it themselves; adds "if you did not ask, ignore this"
     * @param string|null         $siteAddress where the link should open (the accessible site); the main website when null
     * @return bool whether the mailer accepted it
     */
    public function send(array $user, bool $memberAsked, ?string $siteAddress = null): bool
    {
        $tenant = UserTenantResolver::resolve($user);
        $tenantId = $tenant['tenant_id'];
        $email = (string) $user['email'];
        $link = ($siteAddress ?? $tenant['frontend_url'] . $tenant['slug_prefix']) . '/password/reset?token=';

        $token = $this->tokens->issueInvitation($email, $tenantId);
        $accepted = false;

        try {
            // Inside the member's community and language: the footer reads the
            // one, every line of wording the other.
            $accepted = (bool) TenantContext::runForTenant($tenantId, fn () => LocaleContext::withLocale(
                $user['preferred_language'] ?? null,
                function () use ($user, $memberAsked, $tenant, $tenantId, $email, $link, $token): bool {
                    $builder = EmailTemplateBuilder::make()
                        ->theme('brand')
                        ->title(__('emails.account_invitation.new_link_title'))
                        ->previewText(__('emails.account_invitation.new_link_preview'))
                        ->greeting($user['first_name'] ?? $user['name'] ?? __('emails.common.fallback_name'))
                        ->paragraph(__('emails.account_invitation.new_link_body'))
                        ->paragraph(__('emails_misc.admin_actions.welcome_invitation_signin_email', [
                            'email' => htmlspecialchars($email, ENT_QUOTES, 'UTF-8'),
                        ]))
                        ->paragraph(__('emails.account_invitation.expiry', ['days' => PasswordResetTokens::INVITATION_TTL_DAYS]))
                        ->button(__('emails.account_invitation.cta'), $link . $token);
                    if ($memberAsked) {
                        $builder->paragraph(__('emails.account_invitation.new_link_ignore'));
                    }

                    return EmailDispatchService::sendRaw(
                        $email,
                        __('emails.account_invitation.new_link_subject', ['community' => $tenant['name']]),
                        $builder->render(),
                        null,
                        null,
                        null,
                        'password_reset',
                        // Told apart from an ordinary reset by InvitationStates.
                        ['tenant_id' => $tenantId, 'source' => InvitationStates::EMAIL_SOURCE]
                    );
                }
            ));
        } finally {
            if (!$accepted) {
                $this->tokens->revoke($email, $tenantId, $token);
            }
        }

        return $accepted;
    }
}
