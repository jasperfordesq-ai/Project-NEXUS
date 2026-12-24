<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Support\Uploads;

use App\Support\Uploads\TextFileType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/** The third argument is what PHP called the file, so these hold on any PHP version. */
final class TextFileTypeTest extends TestCase
{
    private string $path = '';

    protected function tearDown(): void
    {
        @unlink($this->path);
        parent::tearDown();
    }

    private function type(string $content, string $extension, string $detected): string
    {
        $this->path = (string) tempnam(sys_get_temp_dir(), 'texttype');
        file_put_contents($this->path, $content);

        return TextFileType::of($this->path, $extension, $detected);
    }

    #[DataProvider('ordinaryText')]
    public function test_ordinary_text_is_plain_text_whatever_php_calls_it(string $content, string $extension, string $detected): void
    {
        self::assertSame('text/plain', $this->type($content, $extension, $detected));
    }

    public static function ordinaryText(): iterable
    {
        yield 'minutes' => ["Date: 12 March 2026\nPresent: Mary\n", 'txt', 'message/rfc822'];
        yield 'a letter' => ["From the committee\nThank you all\n", 'txt', 'application/mbox'];
        yield 'notes with code' => ["Run this:\nconst a = require('a');\n", 'md', 'application/javascript'];
        yield 'a postscript' => ["PS please bring chairs\n", 'txt', 'application/vnd.hp-HPGL'];
        yield 'a menu' => ["SET menu for Friday\nSoup\n", 'txt', 'text/x-affix'];
        yield 'saved by Windows as Unicode' => [self::utf16("Date: 12 March 2026\nPresent: Mary\n"), 'txt', 'message/rfc822'];
        yield 'captions' => ["1\n00:00:01,000 --> 00:00:03,000\nHello\n", 'txt', 'application/x-subrip'];
        yield 'a short list of names' => ["Mary, Tom, Ann\nJoe, Sue, Bob\n", 'txt', 'text/csv'];
        yield 'a long guide that shows a tag far down' => ["Date: 12 March\n" . str_repeat("A line of text.\n", 300) . "<table>\n", 'md', 'message/rfc822'];
        yield 'a note that starts like a film' => ["The wide range of offers\n", 'txt', 'video/quicktime'];
        yield 'a recipe' => ["BLENDER SOUP\nTwo carrots\n", 'txt', 'application/x-blender'];
        yield 'a price list' => ["CAFFÈ 1,20\n", 'txt', 'application/x-cubism-archive'];
        yield 'a heading' => ["# Magic show\n", 'md', 'text/x-file'];
        yield 'accents in an old encoding' => ["Date: 12 March\nCaf\xe9\n", 'txt', 'message/rfc822'];
    }

    #[DataProvider('keepsPhpsAnswer')]
    public function test_anything_else_keeps_the_type_php_found(string $content, string $extension, string $detected): void
    {
        self::assertSame($detected, $this->type($content, $extension, $detected));
    }

    public static function keepsPhpsAnswer(): iterable
    {
        yield 'a web page' => ["<html><script>alert(1)</script></html>\n", 'txt', 'text/html'];
        yield 'a web page php calls code' => ["const a = require('a');\n<ScRiPt>alert(1)</script>\n", 'txt', 'application/javascript'];
        yield 'an svg php calls a letter' => ["From here\n<svg onload=alert(1)>\n", 'txt', 'application/mbox'];
        yield 'a web page saved as Unicode that php calls a letter' => [self::utf16("Date: today\n<script>alert(1)</script>\n"), 'txt', 'message/rfc822'];
        yield 'php code php calls a letter' => ["Date: today\n<?php echo 1;\n", 'txt', 'message/rfc822'];
        yield 'a web page php calls a film' => ["The wide <script>alert(1)</script>\n", 'txt', 'video/quicktime'];
        yield 'a film' => ["\x00\x00\x00\x08wide\x00\x00\x00\x00", 'txt', 'video/quicktime'];
        yield 'a drawing made of text' => ["<svg onload=alert(1)>\n", 'txt', 'image/svg+xml'];
        yield 'a pdf' => ["%PDF-1.4\n", 'txt', 'application/pdf'];
        yield 'binary data' => ["Date: \x00\x01\x02\n", 'txt', 'message/rfc822'];
        yield 'an empty file' => ['', 'txt', 'application/x-empty'];
        yield 'a real email' => ["Subject: Hello\n\nHi\n", 'eml', 'message/rfc822'];
        yield 'a table with a script, named txt' => ["a,b,c\n<script>alert(1)</script>,1,2\n", 'txt', 'text/csv'];
        yield 'a web page named csv' => ["<html><script>alert(1)</script></html>\n", 'csv', 'text/html'];
        yield 'a web page of several lines named csv' => ["<html>\n<script>alert(1)</script>\n</html>\n", 'csv', 'text/html'];
        yield 'a web page with a comma on its one line, named csv' => ["<html><script>alert(1)</script>Hello, all</html>\n", 'csv', 'text/html'];
        yield 'uneven rows with a script' => ["a,b\n<script>alert(1)</script>\n", 'csv', 'text/html'];
    }

    private static function utf16(string $text): string
    {
        return "\xFF\xFE" . mb_convert_encoding($text, 'UTF-16LE', 'UTF-8');
    }

    public function test_a_table_is_csv_even_with_a_web_link_in_a_cell(): void
    {
        $table = "title,description\nBike,\"See <a href=\"\"https://example.test\"\">this</a>\"\nLamp,Plain\n";

        self::assertSame('text/csv', $this->type($table, 'csv', 'text/html'));
        self::assertSame('text/csv', $this->type("name,hours\nMary,2\nTom,3\n", 'csv', 'text/plain'));
        self::assertSame('text/html', $this->type($table, 'txt', 'text/html'));
    }

    /** PHP 8.5 reads the first word of a file before it looks for a table. */
    public function test_a_table_is_csv_whatever_its_first_heading_makes_php_think(): void
    {
        foreach (['MOVIE' => 'video/x-sgi-movie', 'MATLAB' => 'application/x-matlab-data', 'IGOR' => 'biosig/igorpro'] as $heading => $detected) {
            self::assertSame('text/csv', $this->type("{$heading},HOURS\nOne,2\nTwo,3\n", 'csv', $detected));
        }
        self::assertSame('video/x-sgi-movie', $this->type("MOVI\x00\x01,2\nOne,2\n", 'csv', 'video/x-sgi-movie'));
    }
}
