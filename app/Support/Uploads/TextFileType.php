<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Uploads;

/**
 * The type of an uploaded .txt, .md or .csv file.
 *
 * PHP's list of file types grows with PHP, and each addition gives more ordinary
 * text a type of its own: PHP 8.5 calls minutes that start "Date:" an email, a
 * note that starts "The wide" a film, and a two-column CSV with a link in it a
 * web page. This gives them back the type they had. Text holding web-page tags or
 * PHP code keeps PHP's answer, so the upload checks go on refusing it, unless it
 * is a .csv file with a table in it.
 */
final class TextFileType
{
    /** Text formats that ordinary notes can look like to PHP 8.5. */
    private const STILL_TEXT = [
        'message/rfc822', 'message/news', 'application/mbox', 'application/javascript',
        'application/vnd.hp-HPGL', 'application/x-subrip', 'text/vnd.familysearch.gedcom',
        'text/x-affix', 'text/x-file', 'text/vtt', 'text/csv',
    ];

    /** These always hold binary bytes, so a file with none is text. */
    private const BINARY_KINDS = '~^(?:audio|video|font|model|biosig)/|^image/(?!svg)|^application/(?:x-|vnd\.)~';

    private const WEB_TAGS = '~<(?:\?|!doctype|a\s+href|(?:html|head|title|script|style|table|svg)\b)~i';

    private const BINARY_BYTES = '/[\x00-\x06\x0E-\x1A\x1C-\x1F\x7F]/';

    /** @param string $detected the type PHP found in the content */
    public static function of(string $path, string $extension, string $detected): string
    {
        $renamed = in_array($detected, self::STILL_TEXT, true) || preg_match(self::BINARY_KINDS, $detected) === 1;
        if ($detected === "text/{$extension}" || ! in_array($extension, ['txt', 'md', 'markdown', 'csv'], true)
            || ! ($renamed || $extension === 'csv' || in_array($detected, ['text/plain', 'text/html'], true))) {
            return $detected;
        }

        $text = (string) @file_get_contents($path, false, null, 0, 1024 * 1024);
        if (str_starts_with($text, "\xFF\xFE") || str_starts_with($text, "\xFE\xFF")) {
            $text = mb_convert_encoding($text, 'UTF-8', 'UTF-16'); // What Windows calls Unicode.
        }
        if ($text === '' || preg_match(self::BINARY_BYTES, $text) === 1) {
            return $detected;
        }
        if ($extension === 'csv' && self::isTable($text)) {
            return 'text/csv';
        }

        // PHP, too, looks for a web page in the first 4 KB only.
        return $renamed && preg_match(self::WEB_TAGS, substr($text, 0, 4096)) === 0 ? 'text/plain' : $detected;
    }

    /** The same number of columns, two or more, in each of the first ten rows. */
    private static function isTable(string $text): bool
    {
        $stream = fopen('php://memory', 'r+b');
        fwrite($stream, $text);
        rewind($stream);
        $widths = [];
        while (count($widths) < 10 && is_array($row = fgetcsv($stream, null, ',', '"', ''))) {
            $widths[] = count($row);
        }
        fclose($stream);

        return count($widths) > 1 && $widths[0] > 1 && count(array_unique($widths)) === 1;
    }
}
