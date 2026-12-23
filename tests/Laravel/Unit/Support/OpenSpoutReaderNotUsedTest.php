<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Unit\Support;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * Keeps the reason for one accepted security advisory true.
 *
 * openspout/openspout 4.x has a known weakness in its file READERS
 * (GHSA-84qc-g7hh-cwgg: a crafted ODS or XLSX file exhausts memory), and no fixed
 * release runs on PHP 8.2. The advisory is accepted in composer.json and
 * .trivyignore because the platform only WRITES spreadsheets. While it is
 * accepted, no scanner would object if someone began reading uploaded
 * spreadsheets with this library, so this test does.
 *
 * Delete this file together with both exceptions once openspout is 5.16.1 or later.
 *
 * Plain PHPUnit: it needs neither the framework nor a database.
 */
class OpenSpoutReaderNotUsedTest extends TestCase
{
    private const SCANNED_FOLDERS = ['app', 'config', 'database', 'routes', 'scripts'];

    /** A reader named in full, imported, imported in a group, or quoted as a string. */
    private const READER_USE = '/OpenSpout\\\\+(?:\{[^}]*)?Reader\b/i';

    public function test_no_platform_code_reads_spreadsheets_with_openspout(): void
    {
        $root = dirname(__DIR__, 4);
        $offenders = [];

        foreach (self::SCANNED_FOLDERS as $folder) {
            foreach ($this->phpFilesUnder($root . '/' . $folder) as $path) {
                if (preg_match(self::READER_USE, (string) file_get_contents($path)) === 1) {
                    $offenders[] = str_replace('\\', '/', substr($path, strlen($root) + 1));
                }
            }
        }

        sort($offenders);
        $this->assertSame(
            [],
            $offenders,
            'These files read spreadsheets with OpenSpout, whose readers can be made to exhaust memory by a crafted '
            . 'file (GHSA-84qc-g7hh-cwgg). That advisory is accepted in composer.json and .trivyignore only because the '
            . 'platform never reads spreadsheets. Move to openspout 5.16.1 or later (PHP 8.4), or read the file another way.'
        );
    }

    #[DataProvider('codeSamples')]
    public function test_the_check_recognises_a_reader_and_leaves_the_writer_alone(string $code, bool $isReader): void
    {
        $this->assertSame($isReader, preg_match(self::READER_USE, $code) === 1);
    }

    /** @return iterable<string, array{string, bool}> */
    public static function codeSamples(): iterable
    {
        yield 'imported reader' => ['use OpenSpout\Reader\XLSX\Reader;', true];
        yield 'reader named in full' => ['$reader = new \OpenSpout\Reader\ODS\Reader();', true];
        yield 'reader in a grouped import' => ['use OpenSpout\{Writer\XLSX\Writer, Reader\XLSX\Reader};', true];
        yield 'reader as a quoted class name' => ['app("OpenSpout\\\\Reader\\\\XLSX\\\\Reader")', true];
        yield 'the writer the platform uses' => ['$writer = new \OpenSpout\Writer\XLSX\Writer();', false];
        yield 'the row class the platform uses' => ['\OpenSpout\Common\Entity\Row::fromValues($cells)', false];
    }

    /** @return list<string> */
    private function phpFilesUnder(string $dir): array
    {
        $files = [];
        $iterator = new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($dir, \FilesystemIterator::SKIP_DOTS));
        foreach ($iterator as $file) {
            if ($file->isFile() && $file->getExtension() === 'php') {
                $files[] = $file->getPathname();
            }
        }

        return $files;
    }
}
