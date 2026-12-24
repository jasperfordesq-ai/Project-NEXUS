<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

/** Redacts credentials and action tokens before notification errors reach durable storage. */
final class EventNotificationErrorSanitizer
{
    public static function sanitize(string $message, int $limit = 4000): string
    {
        // One broken letter would make every pattern below give up.
        $message = mb_scrub($message);
        // Word edges are spelled out: \b counts accent marks and emoji markers as letters.
        $sanitized = preg_replace(
            '/(?<![A-Z0-9_])Bearer\s+[^\s,;]+/iu',
            'Bearer [REDACTED]',
            $message,
        ) ?? $message;
        $sanitized = preg_replace(
            '/([?&;#"](?:token|offer_token|waitlist_offer_token|signature|key)(?:=|"\s*:\s*"))[^&\s"]+/iu',
            '$1[REDACTED]',
            $sanitized,
        ) ?? $sanitized;
        $sanitized = preg_replace(
            '/(?<![A-Za-z0-9_])(?:Bearer\s+)?[A-Fa-f0-9]{48,}(?![A-Za-z0-9_])/u',
            '[REDACTED]',
            $sanitized,
        ) ?? $sanitized;
        $sanitized = preg_replace(
            '/(?<![A-Za-z0-9_])[A-Za-z0-9+\/_-]{64,}={0,2}(?![A-Za-z0-9_])/u',
            '[REDACTED]',
            $sanitized,
        ) ?? $sanitized;
        $sanitized = preg_replace(
            '/(?<![\p{L}\p{M}\p{N}._%+\-])[\p{L}\p{M}\p{N}._%+\-]+@[\p{L}\p{M}\p{N}.\-]+\.[\p{L}\p{M}]{2,63}/u',
            '[REDACTED_EMAIL]',
            $sanitized,
        ) ?? $sanitized;
        $sanitized = trim($sanitized);

        return mb_substr($sanitized !== '' ? $sanitized : 'event_notification_failure', 0, max(1, $limit));
    }
}
