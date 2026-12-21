<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Jobs;

use App\Core\EmailTemplateBuilder;
use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Services\EmailDispatchService;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\Log;

/**
 * Emails one staff member about a member report (content, listing, message or
 * member), for NotificationDispatcher::notifyModerationAdmins().
 *
 * Queued, not sent in the request (E-145 r2-files-07): the alert went to every
 * coordinator and admin of the community one after another while the member
 * who had just made the report waited, and each email can take up to 15 s on a
 * slow mail provider. The platform runs PHP under mod_php, so the response
 * cannot be flushed before deferred work (see SendPasswordResetEmail). The bell
 * and the push are still created in the request; only the email comes here.
 *
 * One job per recipient. The email renders in the recipient's own language
 * (preferred_language travels in the payload) and under the recipient's name
 * rules, exactly as the inline send did. Best-effort, as the inline send was:
 * a failure is logged and never retried, so nobody is emailed twice.
 */
final class SendModerationAlertEmail implements ShouldQueue
{
    use Dispatchable;
    use InteractsWithQueue;
    use Queueable;
    use SerializesModels;

    public int $tries = 1;

    /** Below the Redis queue's retry_after (90 s); see SendVolunteerLowMoodEmails. */
    public int $timeout = 55;

    /**
     * @param array<string, mixed> $params placeholder replacements shared by the keys
     */
    public function __construct(
        public readonly int $tenantId,
        public readonly int $recipientUserId,
        public readonly string $email,
        public readonly ?string $preferredLanguage,
        public readonly string $subjectKey,
        public readonly string $bodyKey,
        public readonly array $params,
        public readonly string $theme,
        public readonly string $reviewUrl,
    ) {
        $this->onQueue('emails');
    }

    public function handle(): void
    {
        // The same user-shaped recipient the inline send handed to
        // LocaleContext, so the language AND the name rules match.
        $recipient = (object) [
            'id' => $this->recipientUserId,
            'email' => $this->email,
            'preferred_language' => $this->preferredLanguage,
        ];

        try {
            TenantContext::runForTenant($this->tenantId, function () use ($recipient): void {
                LocaleContext::withLocale($recipient, function (): void {
                    $subject = __($this->subjectKey, $this->params);
                    $html = EmailTemplateBuilder::make()
                        ->theme($this->theme)
                        ->title($subject)
                        ->paragraph(__($this->bodyKey, $this->params))
                        ->button(__('emails_misc.moderation.review_cta'), $this->reviewUrl)
                        ->render();
                    EmailDispatchService::sendRaw($this->email, $subject, $html, null, null, null, 'moderation', ['tenant_id' => $this->tenantId]);
                });
            });
        } catch (\Throwable $e) {
            Log::warning('notifyModerationAdmins email failed: ' . $e->getMessage(), ['user_id' => $this->recipientUserId]);
        }
    }
}
