<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Core\ImageUploader;
use App\Models\Listing;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * Sentry NEXUS-PHP-6A (20 Oct 2026): a real JPEG whose name ended in something
 * other than .jpg/.png/.gif/.webp passed the content check, was then refused on
 * its name, and the member saw "try again" with a 500. A genuine photo is now
 * accepted under its usual alternative endings, and a photo we do refuse is a
 * 422 that says why.
 */
class ListingImageRefusalTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> */
    private array $stored = [];

    protected function tearDown(): void
    {
        foreach ($this->stored as $publicPath) {
            $path = base_path('httpdocs' . $publicPath);
            @unlink($path);
            @unlink((string) preg_replace('/\.(jpe?g|png)$/', '.webp', $path));
        }
        parent::tearDown();
    }

    private function ownListing(): Listing
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($owner, ['*']);

        return Listing::factory()->forTenant($this->testTenantId)->create(['user_id' => $owner->id, 'status' => 'active']);
    }

    private function jpeg(string $name): UploadedFile
    {
        $image = imagecreatetruecolor(40, 30);
        $path = (string) tempnam(sys_get_temp_dir(), 'lir');
        imagejpeg($image, $path);

        return new UploadedFile($path, $name, 'image/jpeg', null, true);
    }

    private function send(Listing $listing, string $endpoint, array $files)
    {
        return $this->call('POST', "/api/v2/listings/{$listing->id}/{$endpoint}", [], [], $files, $this->transformHeadersToServerVars([
            'X-Tenant-ID' => (string) $this->testTenantId,
            'Accept' => 'application/json',
        ]));
    }

    public static function photoNames(): array
    {
        return ['jfif' => ['photo.jfif'], 'upper case' => ['PHOTO.JFIF'], 'jpe' => ['photo.jpe'], 'no ending' => ['photo']];
    }

    /** @dataProvider photoNames */
    public function test_a_real_photo_with_an_unusual_ending_is_stored_as_jpg(string $name): void
    {
        $response = $this->send($this->ownListing(), 'image', ['image' => $this->jpeg($name)]);

        $response->assertStatus(200);
        $url = (string) $response->json('data.image_url');
        $this->stored[] = $url;
        $this->assertStringEndsWith('.jpg', $url);
        $this->assertFileExists(base_path('httpdocs' . $url));
    }

    public function test_the_gallery_accepts_it_too(): void
    {
        $response = $this->send($this->ownListing(), 'images', ['images' => [$this->jpeg('photo.jfif')]]);

        $response->assertStatus(201);
        $url = (string) $response->json('data.0.url');
        $this->stored[] = $url;
        $this->assertStringEndsWith('.jpg', $url);
    }

    public function test_a_photo_named_as_a_script_is_refused_with_the_reason(): void
    {
        $response = $this->send($this->ownListing(), 'image', ['image' => $this->jpeg('photo.php')]);

        $response->assertStatus(422);
        $this->assertSame(__('api.listing_image_invalid_type'), $response->json('errors.0.message'));
    }

    public function test_a_picture_with_too_many_pixels_is_refused_with_the_reason(): void
    {
        // A PNG header claiming 6000 x 6000 (36 megapixels), over the 25 limit.
        $ihdr = 'IHDR' . pack('NNCCCCC', 6000, 6000, 8, 2, 0, 0, 0);
        $path = (string) tempnam(sys_get_temp_dir(), 'lir');
        file_put_contents($path, "\x89PNG\r\n\x1a\n" . pack('N', 13) . $ihdr . pack('N', crc32($ihdr)));
        $this->assertGreaterThan(ImageUploader::MAX_PIXELS, array_product(array_slice((array) getimagesize($path), 0, 2)));

        $response = $this->send($this->ownListing(), 'image', ['image' => new UploadedFile($path, 'big.png', 'image/png', null, true)]);

        $response->assertStatus(422);
        $this->assertSame(__('api.group_file_dimensions_invalid'), $response->json('errors.0.message'));
    }
}
