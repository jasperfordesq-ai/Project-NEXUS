<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Exceptions;

/**
 * A poll action the rules do not allow. Carries everything the controllers
 * need for the answer, so both poll endpoints and the feed ones say the same.
 * The message is already translated and safe to show to a member.
 */
class PollRefusedException extends \RuntimeException
{
    public function __construct(
        public readonly string $errorCode,
        string $message,
        public readonly int $httpStatus = 422,
        public readonly ?string $field = null,
    ) {
        parent::__construct($message);
    }

    public static function notFound(): self
    {
        return new self('RESOURCE_NOT_FOUND', __('api.poll_not_found'), 404);
    }

    public static function invalid(string $field, string $message): self
    {
        return new self('VALIDATION_INVALID_VALUE', $message, 422, $field);
    }
}
