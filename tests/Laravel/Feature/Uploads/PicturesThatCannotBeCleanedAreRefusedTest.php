<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Uploads;

use App\Core\ImageUploader;
use App\Http\Controllers\Api\VolunteerExpenseController;
use ReflectionMethod;
use Tests\Laravel\TestCase;

/**
 * PHP 8.5 can measure iPhone HEIC photos and SVG drawings, but nothing here can
 * clean them: a HEIC keeps the place it was taken and an SVG can carry a script.
 * Until 8.5 getimagesize() failed on both, which is what refused them.
 */
final class PicturesThatCannotBeCleanedAreRefusedTest extends TestCase
{
    /** The smallest HEIC that PHP 8.5 can measure (8 x 6), built by hand. */
    private const HEIC = 'AAAAGGZ0eXBoZWljAAAAAG1pZjFoZWljAAAAx21ldGEAAAAAAAAAIWhkbHIAAAAAAAAAAHBpY3QAAAAAAAAAAAAAAAAAAAAADnBpdG0AAAAAAAEAAAAj'
        . 'aWluZgAAAAAAAQAAABVpbmZlAgAAAAABAABodmMxAAAAAGlpcHJwAAAAS2lwY28AAAAfaHZjQwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAFGlzcGUAAAAAAAAACAAAAAYAAAAQcGl4aQAAAAADCAgI'
        . 'AAAAFmlwbWEAAAAAAAAAAQABA4ECAwAAACxtZGF0RXhpZgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

    private const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>';

    private const GIF = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

    /** @var list<string> */
    private array $made = [];

    protected function tearDown(): void
    {
        array_map(static fn (string $file): bool => @unlink($file), $this->made);
        parent::tearDown();
    }

    private function path(string $content): string
    {
        $this->made[] = $path = (string) tempnam(sys_get_temp_dir(), 'picture');
        file_put_contents($path, $content);

        return $path;
    }

    public function test_a_photo_or_drawing_that_cannot_be_cleaned_is_not_reported_clean(): void
    {
        self::assertFalse(ImageUploader::stripMetadata($this->path((string) base64_decode(self::HEIC))), 'HEIC');
        self::assertFalse(ImageUploader::stripMetadata($this->path(self::SVG)), 'SVG');
        self::assertTrue(ImageUploader::stripMetadata($this->path((string) base64_decode(self::GIF))), 'a GIF is kept as it is');
    }

    public function test_an_expense_receipt_in_either_form_is_refused_by_the_receipt_check_itself(): void
    {
        $check = new ReflectionMethod(VolunteerExpenseController::class, 'prepareReceiptImage');
        $controller = app(VolunteerExpenseController::class);

        self::assertNotNull($check->invoke($controller, $this->path((string) base64_decode(self::HEIC))), 'HEIC');
        self::assertNotNull($check->invoke($controller, $this->path(self::SVG)), 'SVG');
        self::assertNull($check->invoke($controller, $this->path("%PDF-1.4\n%%EOF\n")), 'a PDF is left as sent');
    }
}
