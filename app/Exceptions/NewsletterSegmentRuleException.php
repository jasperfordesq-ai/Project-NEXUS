<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Exceptions;

/**
 * A newsletter audience rule the server cannot apply: a field it does not
 * implement, an operator that field does not support, or a value it cannot use.
 *
 * Thrown by NewsletterService when it builds the recipient query, so preview,
 * count, save and send all REFUSE the audience instead of quietly dropping the
 * rule — a dropped rule widens the audience, and a segment whose only rule was
 * dropped would go to every opted-in member (E-145 data-01).
 *
 * Extends InvalidArgumentException, not RuntimeException, so a controller can
 * catch THIS type and answer 422 without also catching Illuminate's
 * QueryException (a RuntimeException), which must stay a visible 500.
 */
final class NewsletterSegmentRuleException extends \InvalidArgumentException
{
    public function __construct(
        public readonly string $field,
        public readonly string $operator,
    ) {
        parent::__construct(sprintf(
            'Newsletter segment rule cannot be applied (field "%s", operator "%s")',
            $field,
            $operator
        ));
    }
}
