<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Support;

use App\Support\CalculatedAmount;
use PHPUnit\Framework\TestCase;

final class CalculatedAmountTest extends TestCase
{
    public function test_an_exact_half_goes_up_even_when_the_computer_holds_a_hair_less(): void
    {
        self::assertSame(1.72, CalculatedAmount::round(34.30 * 0.05));
        self::assertSame(1000.0, CalculatedAmount::round(5000 * 19.99 / 100, 0));
        self::assertSame(1.2563, CalculatedAmount::round(2.50 * 0.5025, 4));
    }

    public function test_a_negative_amount_mirrors_the_positive_one(): void
    {
        self::assertSame(-1.72, CalculatedAmount::round(-34.30 * 0.05));
    }

    public function test_an_amount_below_the_half_still_goes_down(): void
    {
        self::assertSame(1.71, CalculatedAmount::round(1.7149999));
        self::assertSame(12345678.91, CalculatedAmount::round(12345678.9149));
    }

    public function test_a_number_that_is_not_finite_is_left_alone(): void
    {
        self::assertSame(INF, CalculatedAmount::round(INF));
        self::assertNan(CalculatedAmount::round(NAN));
    }
}
