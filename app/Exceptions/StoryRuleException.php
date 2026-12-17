<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Exceptions;

/**
 * A story request the member made that the rules refuse: a limit reached, a
 * close friend who cannot be chosen, a poll already answered.
 *
 * It carries the API error code and HTTP status so the controller answers with
 * a precise refusal instead of a generic 400 or 500. `data` holds anything the
 * app can use to recover (for ALREADY_VOTED: the current poll results);
 * `field` names the input at fault, when there is one.
 */
final class StoryRuleException extends \RuntimeException
{
    /**
     * @param array<string, mixed>|null $data
     */
    public function __construct(
        string $message,
        public readonly string $errorCode,
        public readonly int $status = 422,
        public readonly ?array $data = null,
        public readonly ?string $field = null,
    ) {
        parent::__construct($message);
    }
}
