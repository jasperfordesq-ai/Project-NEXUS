<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use Illuminate\Http\UploadedFile;

/** Builds JPEGs as a phone writes them: sideways pixels, an orientation flag and a GPS position. */
trait MakesPhonePhotos
{
    /** @var list<string> */
    private array $phonePhotoFiles = [];

    /**
     * Left half red, right half blue, orientation 6 ("turn me clockwise"), so
     * the upright picture is $height x $width with red on top.
     */
    private function phonePhoto(int $width = 60, int $height = 40, string $name = 'photo.jpg'): UploadedFile
    {
        $image = imagecreatetruecolor($width, $height);
        imagefilledrectangle($image, 0, 0, intdiv($width, 2) - 1, $height - 1, (int) imagecolorallocate($image, 255, 0, 0));
        imagefilledrectangle($image, intdiv($width, 2), 0, $width - 1, $height - 1, (int) imagecolorallocate($image, 0, 0, 255));
        ob_start();
        imagejpeg($image, null, 95);
        $jpeg = (string) ob_get_clean();

        $entry = static fn (int $tag, int $type, int $count, string $value): string => pack('vvV', $tag, $type, $count) . $value;
        $tiff = "II*\0" . pack('V', 8)
            . pack('v', 2)
            . $entry(0x0112, 3, 1, pack('vv', 6, 0))
            . $entry(0x8825, 4, 1, pack('V', 38))
            . pack('V', 0)
            . pack('v', 1)
            . $entry(0x0001, 2, 2, "N\0\0\0")
            . pack('V', 0);
        $payload = "Exif\0\0" . $tiff;

        return $this->uploadOf(
            substr($jpeg, 0, 2) . "\xFF\xE1" . pack('n', strlen($payload) + 2) . $payload . substr($jpeg, 2),
            $name,
            'image/jpeg',
        );
    }

    private function uploadOf(string $bytes, string $name, string $mime): UploadedFile
    {
        $path = (string) tempnam(sys_get_temp_dir(), 'e145r3');
        file_put_contents($path, $bytes);
        $this->phonePhotoFiles[] = $path;

        return new UploadedFile($path, $name, $mime, null, true);
    }

    /** A PNG whose header claims $width x $height; nothing behind it needs decoding. */
    private function hugePng(int $width = 30000, int $height = 30000): UploadedFile
    {
        $chunk = static fn (string $type, string $data): string => pack('N', strlen($data)) . $type . $data . pack('N', crc32($type . $data));

        return $this->uploadOf(
            "\x89PNG\r\n\x1a\n" . $chunk('IHDR', pack('NNCCCCC', $width, $height, 8, 2, 0, 0, 0))
                . $chunk('IDAT', (string) gzcompress('')) . $chunk('IEND', ''),
            'huge.png',
            'image/png',
        );
    }

    /** A readable PNG whose colour profile block is too short, which makes GD give a warning. */
    private function oddProfilePng(): UploadedFile
    {
        ob_start();
        imagepng(imagecreatetruecolor(20, 20));
        $png = (string) ob_get_clean();
        $data = "ICC\0\0" . gzcompress(str_repeat("\0", 40));
        $chunk = pack('N', strlen($data)) . 'iCCP' . $data . pack('N', crc32('iCCP' . $data));

        // The signature and the IHDR block take the first 33 bytes.
        return $this->uploadOf(substr($png, 0, 33) . $chunk . substr($png, 33), 'screenshot.png', 'image/png');
    }

    /** A PNG that carries an EXIF block, where a camera or an editor puts the position. */
    private function pngWithExif(): UploadedFile
    {
        ob_start();
        imagepng(imagecreatetruecolor(20, 20));
        $png = (string) ob_get_clean();
        $data = "II*\0" . pack('Vv', 8, 0) . pack('V', 0) . 'GPS-HOME';
        $chunk = pack('N', strlen($data)) . 'eXIf' . $data . pack('N', crc32('eXIf' . $data));

        return $this->uploadOf(substr($png, 0, 33) . $chunk . substr($png, 33), 'edited.png', 'image/png');
    }

    private function assertCleanAndUpright(string $bytes, int $width = 40, int $height = 60): void
    {
        $this->assertFalse(str_contains($bytes, "Exif\0\0"), 'The stored picture still carries its EXIF block.');
        $image = imagecreatefromstring($bytes);
        $this->assertNotFalse($image);
        $this->assertSame([$width, $height], [imagesx($image), imagesy($image)], 'The picture was not turned upright.');
        $top = imagecolorsforindex($image, (int) imagecolorat($image, intdiv($width, 2), intdiv($height, 8)));
        $this->assertGreaterThan(180, $top['red']);
        $this->assertLessThan(80, $top['blue']);
    }

    private function removePhonePhotoFiles(): void
    {
        foreach ($this->phonePhotoFiles as $path) {
            if (is_file($path)) {
                unlink($path);
            }
        }
    }
}
