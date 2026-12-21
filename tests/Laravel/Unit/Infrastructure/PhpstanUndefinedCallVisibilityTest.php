<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Infrastructure;

use PHPUnit\Framework\TestCase;

/**
 * E-145 data-06: PHPStan must be able to SEE a call to a method or property
 * that does not exist.
 *
 * Root cause: phpstan.neon switched reportMagicMethods on — added after six
 * live endpoints called a removed $this->getJsonInput() for months — and then
 * ignored '#Call to an undefined method#', '#Access to an undefined property#'
 * and every undefined static call on App\Services\*, so each of those findings
 * was hidden again. A full run with the patterns
 * removed found nothing hidden, so the patterns went with no baseline entry.
 *
 * This guard applies every ignore pattern in phpstan.neon to the messages
 * PHPStan prints for those mistakes. Running PHPStan itself here would take
 * minutes; the patterns are the part that silently regressed.
 */
final class PhpstanUndefinedCallVisibilityTest extends TestCase
{
    /** @return list<string> every '#...#' ignore pattern in phpstan.neon */
    private static function ignorePatterns(): array
    {
        $config = file_get_contents(dirname(__DIR__, 4) . '/phpstan.neon');
        self::assertIsString($config);

        preg_match_all("/^\\s*-\\s*(?:message:\\s*)?'(#.+#[a-z]*)'\\s*$/m", $config, $matches);

        return $matches[1];
    }

    public function test_report_magic_methods_stays_on(): void
    {
        $config = (string) file_get_contents(dirname(__DIR__, 4) . '/phpstan.neon');

        self::assertMatchesRegularExpression('/^\s*reportMagicMethods:\s*true\s*$/m', $config);
    }

    public function test_the_guard_reads_the_ignore_list(): void
    {
        // A mis-pointed parse must not pass vacuously.
        self::assertGreaterThan(10, count(self::ignorePatterns()));
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function undefinedCallMessages(): array
    {
        return [
            'controller helper that was removed' => ['Call to an undefined method App\Http\Controllers\Api\AdminUsersController::getJsonInput().'],
            'service instance method' => ['Call to an undefined method App\Services\NewsletterService::noSuchMethod().'],
            'undefined property' => ['Access to an undefined property App\Models\User::$noSuchProperty.'],
            'service static method' => ['Call to an undefined static method App\Services\NewsletterService::noSuchMethod().'],
            'namespaced service static method' => ['Call to an undefined static method App\Services\Identity\AdminCreatedAccountAdmission::noSuchMethod().'],
            // Not yet covered: the App\Core\TenantContext static ignores still
            // hide one real call to a missing TenantContext::set() (reported
            // with E-145 data-06; fixing it is outside this change).
        ];
    }

    /**
     * @dataProvider undefinedCallMessages
     */
    public function test_no_ignore_pattern_hides_an_undefined_call(string $message): void
    {
        foreach (self::ignorePatterns() as $pattern) {
            self::assertSame(
                0,
                preg_match($pattern, $message),
                "phpstan.neon ignores {$pattern}, which hides: {$message}"
            );
        }
    }
}
