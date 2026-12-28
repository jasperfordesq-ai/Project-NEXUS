<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E174;

use Illuminate\Support\Facades\Validator;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * F-786: the `email` rule rests on egulias/email-validator, which up to 4.0.5
 * accepted an address with a line break inside a quoted name or after a
 * bracketed host. A mail server reads what follows as a command of its own.
 */
final class EmailRuleRefusesInjectedCommandsTest extends TestCase
{
    /** @return iterable<string, array{string}> */
    public static function injectedAddresses(): iterable
    {
        yield 'line break inside a quoted name' => ["\"a\r\nRCPT TO:<x@y.example>\"@example.org"];
        yield 'command after a bracketed host' => ["a@[127.0.0.1]\r\nRCPT TO:<x@y.example>"];
        yield 'text after a bracketed host' => ['a@[127.0.0.1]xyz'];
    }

    /** @return iterable<string, array{string}> */
    public static function ordinaryAddresses(): iterable
    {
        yield 'plain' => ['ana@example.org'];
        yield 'plus sign' => ['ana+news@example.co.uk'];
        yield 'apostrophe' => ["o'brien@example.ie"];
        yield 'accented domain' => ['ana@münchen.example'];
        yield 'accented name' => ['josé@example.org'];
    }

    #[DataProvider('injectedAddresses')]
    public function test_an_address_carrying_a_mail_command_is_refused(string $address): void
    {
        $this->assertTrue(Validator::make(['email' => $address], ['email' => 'email'])->fails());
    }

    #[DataProvider('ordinaryAddresses')]
    public function test_ordinary_addresses_are_still_accepted(string $address): void
    {
        $this->assertTrue(Validator::make(['email' => $address], ['email' => 'email'])->passes());
    }
}
