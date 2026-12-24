<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support;

/**
 * Rounds money or hours that were CALCULATED: price x percent, hours / people.
 *
 * 34.30 at 5% is exactly 1.715, but the computer holds 1.71499…. Before PHP 8.4
 * round() tidied the number to 15 digits first and answered 1.72; now it answers
 * 1.71. This keeps the exact answer. A typed or stored amount does not need it.
 */
final class CalculatedAmount
{
    public static function round(float $amount, int $decimals = 2): float
    {
        // sprintf() writes INF as text, which would come back as 0.
        return is_finite($amount) ? round((float) sprintf('%.14e', $amount), $decimals) : $amount;
    }
}
