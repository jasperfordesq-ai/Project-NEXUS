<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Images;

use Illuminate\Testing\TestResponse;
use Tests\Laravel\TestCase;

/**
 * GET /api/v2/media/thumbnail makes the small copies that the accessible site shows. GD cannot
 * draw an animated WebP or a damaged file, and the address then answered with a server error, so
 * the page showed no picture at all. It now gives the picture itself. A file that is no picture
 * is "not found": its contents are never handed out.
 */
final class ThumbnailOfAPictureThatCannotBeDrawnTest extends TestCase
{
    private string $folder;

    protected function setUp(): void
    {
        parent::setUp();
        $this->folder = '/uploads/tenants/thumb-' . bin2hex(random_bytes(6));
        mkdir(base_path('httpdocs' . $this->folder), 0775, true);
    }

    protected function tearDown(): void
    {
        array_map('unlink', glob(base_path('httpdocs' . $this->folder) . '/*') ?: []);
        rmdir(base_path('httpdocs' . $this->folder));
        parent::tearDown();
    }

    public function test_an_animated_webp_is_given_as_it_is(): void
    {
        $animated = $this->animatedWebp();
        $this->assertFalse(@imagecreatefromstring($animated), 'GD can draw this one, so it proves nothing');

        $this->assertIsTheOriginal($this->thumbnailOf('avatar.webp', $animated), $animated, 'image/webp');
    }

    public function test_a_damaged_picture_is_given_as_it_is(): void
    {
        // The beginning is whole, so its kind and its size are known; the rest is cut off.
        $damaged = substr($this->picture('imagepng'), 0, 48);
        $this->assertIsArray(getimagesizefromstring($damaged));
        $this->assertFalse(@imagecreatefromstring($damaged), 'GD can draw this one, so it proves nothing');

        $this->assertIsTheOriginal($this->thumbnailOf('damaged.png', $damaged), $damaged, 'image/png');
    }

    public function test_a_file_that_is_not_a_picture_is_not_found(): void
    {
        $this->thumbnailOf('picture.png', '<script>alert(1)</script> not a picture')->assertNotFound();
        $this->thumbnailOf('picture.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>')->assertNotFound();
    }

    private function thumbnailOf(string $name, string $bytes): TestResponse
    {
        file_put_contents(base_path("httpdocs{$this->folder}/{$name}"), $bytes);

        return $this->apiGet('/v2/media/thumbnail?' . http_build_query(['src' => "{$this->folder}/{$name}", 'w' => 32, 'h' => 32]));
    }

    private function assertIsTheOriginal(TestResponse $response, string $bytes, string $type): void
    {
        $response->assertOk()
            ->assertHeader('Content-Type', $type)
            ->assertHeader('X-Content-Type-Options', 'nosniff');
        $this->assertStringContainsString('max-age=31536000', (string) $response->headers->get('Cache-Control'));
        $this->assertSame($bytes, $response->baseResponse->getFile()->getContent());
    }

    /** @param 'imagepng'|'imagewebp' $write */
    private function picture(string $write): string
    {
        ob_start();
        $write(imagecreatetruecolor(8, 8));

        return (string) ob_get_clean();
    }

    /** Two frames of 8 by 8, put together by hand: GD can neither read nor write an animation. */
    private function animatedWebp(): string
    {
        $chunk = static fn (string $name, string $data): string => $name . pack('V', strlen($data)) . $data
            . (strlen($data) % 2 === 1 ? "\0" : '');
        $size = "\x07\0\0\x07\0\0";
        $frame = $chunk('ANMF', "\0\0\0\0\0\0{$size}\x64\0\0\0" . substr($this->picture('imagewebp'), 12));
        $body = 'WEBP' . $chunk('VP8X', "\x02\0\0\0{$size}") . $chunk('ANIM', "\0\0\0\0\0\0") . $frame . $frame;

        return 'RIFF' . pack('V', strlen($body)) . $body;
    }
}
