<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Uploads;

use App\Core\ImageUploader;
use App\Core\TenantContext;
use App\Exceptions\ImageRefusedException;
use App\Models\Listing;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * GD cannot open an animated WebP, and the framework turns every GD warning into
 * an exception, also the one about a good PNG with an odd colour profile. Both
 * were refused with "please try again", which never helps, and the file stayed in
 * the public uploads folder with everything that was hidden in it.
 */
final class AnimatedAndUnusualPicturesTest extends TestCase
{
    use DatabaseTransactions;

    /** Made with libwebp, 16 x 12: the first image is red, the second green. */
    private const ANIMATED = [
        'lossy' => 'UklGRhABAABXRUJQVlA4WAoAAAACAAAADwAACwAAQU5JTQYAAAAAAAAAAABBTk1GmgAAAAAAAAAAAA8AAAsAAMgAAAJWUDggggAAAFABAJ0BKhAADAACgEIl'
            . 'sAAGBoAA/vDjD//w8//QeP/xiX//oJD//ojwH//kgpf5uH//yQUv81MS//yg0v8qz//5QaX+UfP6P0SIoAokTsxDHFAntf/858zf7iUf/EBOgameUdiD+ZlH'
            . '/zAfru8STZjsyjvD8vu472R+xKP37CwZHABBTk1GQgAAAAIAAAEAAAcAAAcAAMgAAABWUDggKgAAADQBAJ0BKggACAAAAEIloAADcAD+4uC/+6Hvq8qew//+'
            . 'Ur/43f7suYQAAA==',
        'lossless, with hidden data' => 'UklGRsoAAABXRUJQVlA4WAoAAAAKAAAADwAACwAAQU5JTQYAAAAAAAAAAABBTk1GOgAAAAAAAAAAAA8AAAsAAMgAAAJWUDhMIQAAAC8PwAIAD3AP6aMg30N6'
            . '/kMLhNlGCPO3PIM+TyGi/wHtAQBBTk1GKgAAAAIAAAEAAAcAAAcAAMgAAABWUDhMEQAAAC8HwAEAB1DQepSn/4GI6H8AAEVYSUYqAAAARXhpZgAATU0AKgAA'
            . 'AAgAAQEOAAIAAAAJAAAAGgAAAABHUFMtSE9NRQAA',
        'see-through' => 'UklGRkABAABXRUJQVlA4WAoAAAASAAAADwAACwAAQU5JTQYAAAAAAAAAAABBTk1GigAAAAAAAAAAAA8AAAsAAMgAAAJBTFBIIgAAAAEPMP8REUJRGynQExlI'
            . 'QRpWkXEzNiL6HyGpa+8AAO9rqSFWUDggSAAAADABAJ0BKhAADAACgEIlsAADcAD+7v+f/0K9ZfPNZY6tf/+lac6otXC4T//FO814skjwj/1b/Nt+7azn1ntn'
            . 'v4X+uZE+oAAAAEFOTUaCAAAAAAAAAAAADwAACwAAyAAAAEFMUEgiAAAAAQ8w/xERQlEbKdATGUhBGlaRcTM2IvofIalr7wAA72upIVZQOCBAAAAANAEAnQEq'
            . 'EAAMAAAAQiWwAANwAP7i4L/4i8qvBy0p9T///Idh+K3IXz/KM/2q9++fzq18xPfYEylP/WPvwxqAAA==',
    ];

    private string $folder;

    /** @var list<string> */
    private array $made = [];

    protected function setUp(): void
    {
        parent::setUp();
        $this->folder = 'unusual-pictures-' . bin2hex(random_bytes(4));
    }

    protected function tearDown(): void
    {
        array_map(static fn (string $file): bool => @unlink($file), [...$this->made, ...$this->keptInFolder()]);
        @rmdir($this->folderPath());
        parent::tearDown();
    }

    /** @return array<string, array{string}> */
    public static function animatedPictures(): array
    {
        return array_map(static fn (string $picture): array => [(string) base64_decode($picture)], self::ANIMATED);
    }

    /** @dataProvider animatedPictures */
    public function test_an_animated_listing_photo_becomes_its_first_image(string $picture): void
    {
        $stored = $this->stored($this->sendListingPhoto($picture, 'waving.webp'), 'data.image_url');

        self::assertStringNotContainsString('ANMF', $stored, 'It is still an animation.');
        self::assertStringNotContainsString('GPS-HOME', $stored, 'The hidden data is still there.');
        self::assertIsRed($stored);
    }

    /** @dataProvider animatedPictures */
    public function test_an_animated_profile_photo_becomes_its_first_image(string $picture): void
    {
        $stored = $this->stored($this->sendProfilePhoto($picture, 'waving.webp'), 'data.avatar_url');

        self::assertSame([400, 400], array_slice((array) getimagesizefromstring($stored), 0, 2));
        self::assertIsRed($stored);
    }

    public function test_a_good_png_that_the_library_grumbles_about_is_accepted(): void
    {
        $data = "odd profile\0\0" . gzcompress(str_repeat("\0", 200));
        $profile = pack('N', strlen($data)) . 'iCCP' . $data . pack('N', crc32('iCCP' . $data));
        $png = self::png(40, 30);
        // The signature and the size take the first 33 bytes.
        $odd = substr($png, 0, 33) . $profile . substr($png, 33);

        self::assertIsRed($this->stored($this->sendListingPhoto($odd, 'screenshot.png'), 'data.image_url'));
        self::assertIsRed($this->stored($this->sendProfilePhoto($odd, 'screenshot.png'), 'data.avatar_url'));
    }

    public function test_a_damaged_listing_photo_is_refused_with_the_reason(): void
    {
        $response = $this->sendListingPhoto(self::damagedPng(40, 30), 'holiday.png');

        $response->assertStatus(422);
        self::assertSame(__('api.image_metadata_strip_failed'), $response->json('errors.0.message'));
    }

    public function test_a_damaged_profile_photo_is_refused_with_the_reason_in_the_readers_language(): void
    {
        $response = $this->sendProfilePhoto(self::damagedPng(40, 30), 'holiday.png', ['Accept-Language' => 'de']);

        $response->assertStatus(400);
        self::assertSame(__('api.image_metadata_strip_failed', [], 'de'), $response->json('errors.0.message'));
    }

    /** @return array<string, array{string, array<string, int|bool>}> */
    public static function waysToStoreAPicture(): array
    {
        return [
            'as it is' => [self::damagedPng(40, 30), []],
            'made smaller' => [self::damagedPng(2400, 1600), []],
            'cut to size' => [self::damagedPng(40, 30), ['crop' => true, 'width' => 400, 'height' => 400]],
        ];
    }

    /**
     * @dataProvider waysToStoreAPicture
     * @param array<string, int|bool> $options
     */
    public function test_a_picture_that_cannot_be_opened_does_not_stay_in_the_public_folder(string $picture, array $options): void
    {
        $refused = $this->refusal($picture, 'holiday.png', $options);

        self::assertSame([], $this->keptInFolder());
        self::assertInstanceOf(ImageRefusedException::class, $refused);
    }

    public function test_a_small_animation_cannot_hide_a_huge_picture(): void
    {
        $chunk = static fn (string $name, string $data): string => $name . pack('V', strlen($data)) . $data;
        $size = "\x0F\0\0\x0B\0\0"; // 16 x 12
        $huge = $chunk('VP8L', "\x2F" . pack('V', 16383 | 16383 << 14) . "\0\0\0\0\0"); // says 16384 x 16384
        $body = 'WEBP' . $chunk('VP8X', "\x02\0\0\0" . $size) . $chunk('ANIM', "\0\0\0\0\0\0")
            . $chunk('ANMF', "\0\0\0\0\0\0" . $size . "\0\0\0\0" . $huge);

        $refused = $this->refusal($chunk('RIFF', $body), 'waving.webp');

        self::assertInstanceOf(ImageRefusedException::class, $refused);
        self::assertSame(ImageRefusedException::DIMENSIONS, $refused->reason);
        self::assertSame([], $this->keptInFolder());
    }

    private static function png(int $width, int $height): string
    {
        $image = imagecreatetruecolor($width, $height);
        imagefill($image, 0, 0, (int) imagecolorallocate($image, 200, 30, 30));
        ob_start();
        imagepng($image);

        return (string) ob_get_clean();
    }

    /** Its size can still be read, but the picture itself breaks off. */
    private static function damagedPng(int $width, int $height): string
    {
        return substr(self::png($width, $height), 0, 50);
    }

    private function upload(string $bytes): string
    {
        $this->made[] = $path = (string) tempnam(sys_get_temp_dir(), 'unusual');
        file_put_contents($path, $bytes);

        return $path;
    }

    private function sendListingPhoto(string $bytes, string $name): TestResponse
    {
        $listing = Listing::factory()->forTenant($this->testTenantId)->create(['user_id' => $this->signIn()->id, 'status' => 'active']);

        return $this->send("/api/v2/listings/{$listing->id}/image", 'image', $bytes, $name);
    }

    /** @param array<string, string> $headers */
    private function sendProfilePhoto(string $bytes, string $name, array $headers = []): TestResponse
    {
        $this->signIn();

        return $this->send('/api/v2/users/me/avatar', 'avatar', $bytes, $name, $headers);
    }

    private function signIn(): User
    {
        $member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($member, ['*']);

        return $member;
    }

    /** @param array<string, string> $headers */
    private function send(string $address, string $field, string $bytes, string $name, array $headers = []): TestResponse
    {
        $file = new UploadedFile($this->upload($bytes), $name, null, null, true);

        return $this->call('POST', $address, [], [], [$field => $file], $this->transformHeadersToServerVars([
            'X-Tenant-ID' => (string) $this->testTenantId,
            'Accept' => 'application/json',
        ] + $headers));
    }

    private function stored(TestResponse $response, string $key): string
    {
        $response->assertStatus(200);
        $path = base_path('httpdocs' . $response->json($key));
        array_push($this->made, $path, (string) preg_replace('/\.png$/', '.webp', $path));

        return (string) file_get_contents($path);
    }

    /** @param array<string, int|bool> $options */
    private function refusal(string $bytes, string $name, array $options = []): ?\Throwable
    {
        TenantContext::setById($this->testTenantId);
        $path = $this->upload($bytes);
        try {
            ImageUploader::upload(['name' => $name, 'tmp_name' => $path, 'error' => UPLOAD_ERR_OK, 'size' => strlen($bytes)], $this->folder, $options);
        } catch (\Throwable $refused) {
            return $refused;
        }

        return null;
    }

    private function folderPath(): string
    {
        return base_path('httpdocs/uploads/tenants/' . $this->testTenantSlug . '/' . $this->folder);
    }

    /** @return list<string> */
    private function keptInFolder(): array
    {
        return glob($this->folderPath() . '/*') ?: [];
    }

    private static function assertIsRed(string $bytes): void
    {
        $image = imagecreatefromstring($bytes);
        self::assertNotFalse($image);
        $colour = imagecolorsforindex($image, (int) imagecolorat($image, intdiv(imagesx($image), 2), intdiv(imagesy($image), 2)));
        self::assertGreaterThan(150, $colour['red']);
        self::assertLessThan(90, $colour['green']);
    }
}
