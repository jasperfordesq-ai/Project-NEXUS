<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Config;

use Pdo\Mysql;
use Tests\Laravel\TestCase;

/**
 * PHP 8.5 gave the MySQL connection options new numbers, and the settings held
 * the old number for "check the server's certificate". Laravel then stopped
 * adding --ssl=off to the mysql program, so `php artisan migrate` could not set
 * up an empty local database.
 */
final class DatabaseSslOptionTest extends TestCase
{
    public function test_the_certificate_check_is_switched_off_by_name_outside_production(): void
    {
        self::assertSame([Mysql::ATTR_SSL_VERIFY_SERVER_CERT => false], config('database.connections.mysql.options'));
    }
}
