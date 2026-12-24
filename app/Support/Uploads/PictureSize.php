<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Uploads;

/**
 * getimagesize() for the photos this platform takes: JPEG, PNG, GIF and WebP.
 *
 * PHP 8.5 also measures SVG drawings. A 62 KB drawing whose width is one long
 * word 4,000 times over keeps the processor busy for 25 seconds, in memory that
 * PHP's own limit does not count. A file that begins like a photo is never read
 * as a drawing, so any other file is refused before PHP opens it.
 */
final class PictureSize
{
    private const BEGINS_LIKE_A_PHOTO = '~^(?:\xFF\xD8\xFF|\x89PNG\r\n\x1A\n|GIF8|RIFF.{4}WEBP)~s';

    /** @return array{0: int, 1: int, 2: int, 3: string, mime: string}|false */
    public static function of(string $path): array|false
    {
        $beginning = is_file($path) ? @file_get_contents($path, false, null, 0, 12) : false;

        return is_string($beginning) && preg_match(self::BEGINS_LIKE_A_PHOTO, $beginning) === 1 ? @getimagesize($path) : false;
    }
}
