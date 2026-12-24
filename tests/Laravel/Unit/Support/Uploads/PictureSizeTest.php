<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Support\Uploads;

use App\Support\Uploads\PictureSize;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\TestWith;
use PHPUnit\Framework\TestCase;

final class PictureSizeTest extends TestCase
{
    private string $file;

    protected function setUp(): void
    {
        $this->file = (string) tempnam(sys_get_temp_dir(), 'size');
    }

    protected function tearDown(): void
    {
        unlink($this->file);
    }

    #[TestWith(['jpeg'])]
    #[TestWith(['png'])]
    #[TestWith(['gif'])]
    #[TestWith(['webp'])]
    public function test_a_photo_is_measured(string $kind): void
    {
        ("image{$kind}")(imagecreatetruecolor(7, 5), $this->file);

        $size = PictureSize::of($this->file);

        self::assertSame([7, 5, "image/{$kind}"], [$size[0], $size[1], $size['mime']]);
    }

    #[DataProvider('drawings')]
    public function test_a_drawing_is_never_opened(string $bytes): void
    {
        file_put_contents($this->file, $bytes);

        self::assertFalse(PictureSize::of($this->file));
    }

    /** @return iterable<string, array{string}> */
    public static function drawings(): iterable
    {
        $svg = '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
        yield 'as it is' => [$svg];
        yield 'after empty lines' => ["\n\n {$svg}"];
        yield 'after a byte-order mark' => ["\xEF\xBB\xBF{$svg}"];
        yield 'after a comment that looks like an iPhone photo' => ["<!--ftypheic-->{$svg}"];
        yield 'with two bytes for each letter' => ["\xFE\xFF" . mb_convert_encoding($svg, 'UTF-16BE')];
    }

    public function test_an_empty_or_missing_file_has_no_size(): void
    {
        self::assertFalse(PictureSize::of($this->file));
        self::assertFalse(PictureSize::of($this->file . '-missing'));
    }

    public function test_no_other_code_measures_a_picture_itself(): void
    {
        $app = dirname(__DIR__, 5) . '/app';
        $others = [];
        foreach (new \RecursiveIteratorIterator(new \RecursiveDirectoryIterator($app, \FilesystemIterator::SKIP_DOTS)) as $file) {
            if ($file->getExtension() === 'php' && $file->getFilename() !== 'PictureSize.php'
                && preg_match('/\b(?:getimagesize|getimagesizefromstring|exif_imagetype)\s*\(\s*[^)\s]/', (string) file_get_contents($file->getPathname())) === 1) {
                $others[] = substr($file->getPathname(), strlen($app) + 1);
            }
        }

        self::assertSame([], $others, 'Use PictureSize::of(): a small hostile drawing keeps getimagesize() busy for minutes.');
    }
}
