<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use App\Services\UserService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * F-678 (E-145 r2-files-03): old profile photos, and the photo of an erased
 * member, were never deleted from the public folder.
 *
 * ImageUploader stores a profile photo at
 * /uploads/tenants/{slug}/profiles/{32 hex}.{ext}, plus a .webp copy of a JPEG
 * or PNG. UserService::updateAvatar only removed the previous photo when it
 * matched /uploads/profiles/ — a folder nothing writes to — so a replaced
 * photo stayed reachable by its address. Erasure cleared avatar_url and left
 * the file. F-647 is the precedent: erasure deletes story files.
 *
 * What is pinned:
 *  - replacing a photo deletes the previous file and its .webp copy;
 *  - removing a photo deletes them too, and an unrelated edit does not;
 *  - erasure deletes the member's current photo file and its .webp copy;
 *  - a file another member's profile still points at is never deleted, and
 *    neither is anything outside the profiles folder (a default picture, a
 *    photo hosted elsewhere, another kind of upload).
 *
 * Every value is synthetic.
 */
final class F678ProfilePhotoFilesAreDeletedTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> absolute paths a test created */
    private array $created = [];

    private ?string $originalStoragePath = null;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        // Erasure may write a final export; keep it out of the real storage tree.
        $this->originalStoragePath = getenv('STORAGE_PATH') ?: null;
        putenv('STORAGE_PATH=' . rtrim(sys_get_temp_dir(), '/\\') . '/f678-' . getmypid());
    }

    protected function tearDown(): void
    {
        foreach ($this->created as $path) {
            @unlink($path);
        }
        $this->created = [];
        if ($this->originalStoragePath === null) {
            putenv('STORAGE_PATH');
        } else {
            putenv('STORAGE_PATH=' . $this->originalStoragePath);
        }
        parent::tearDown();
    }

    public function test_replacing_a_profile_photo_deletes_the_old_file_and_its_webp_copy(): void
    {
        [$oldUrl, $oldFile, $oldWebp] = $this->storedPhoto();
        $member = $this->member(['avatar_url' => $oldUrl]);

        $newUrl = UserService::updateAvatar((int) $member->id, $this->uploadedPng());
        $this->assertIsString($newUrl, 'the upload itself must succeed: ' . json_encode(UserService::getErrors()));
        $this->trackPublic($newUrl);

        $this->assertNotSame($oldUrl, $newUrl);
        $this->assertFileExists($this->publicPath($newUrl), 'the new photo is stored');
        $this->assertFileDoesNotExist($oldFile, 'the replaced photo must be deleted');
        $this->assertFileDoesNotExist($oldWebp, "the replaced photo's .webp copy must be deleted");
    }

    public function test_replacing_a_photo_another_member_still_uses_keeps_the_file(): void
    {
        [$sharedUrl, $sharedFile] = $this->storedPhoto();
        $member = $this->member(['avatar_url' => $sharedUrl]);
        $this->member(['avatar_url' => $sharedUrl]);

        $newUrl = UserService::updateAvatar((int) $member->id, $this->uploadedPng());
        $this->assertIsString($newUrl);
        $this->trackPublic($newUrl);

        $this->assertFileExists($sharedFile, "a file another member's profile points at is not this member's to delete");
    }

    public function test_replacing_a_photo_never_deletes_anything_outside_the_profiles_folder(): void
    {
        $slug = $this->slug();
        $listingFile = base_path("httpdocs/uploads/tenants/{$slug}/listings/" . bin2hex(random_bytes(16)) . '.jpg');
        $this->writeFile($listingFile);
        $listingUrl = substr($listingFile, strlen(base_path('httpdocs')));
        $member = $this->member(['avatar_url' => $listingUrl]);

        $newUrl = UserService::updateAvatar((int) $member->id, $this->uploadedPng());
        $this->assertIsString($newUrl);
        $this->trackPublic($newUrl);

        $this->assertFileExists($listingFile, 'only a stored profile photo may be deleted');
    }

    /** The app's "Remove photo" (26 Dec 2026): the member expects the picture gone, not only unlinked. */
    public function test_removing_a_photo_deletes_the_file_and_its_webp_copy(): void
    {
        [$url, $file, $webp] = $this->storedPhoto();
        $member = $this->member(['avatar_url' => $url, 'avatar_alt' => 'A synthetic description']);

        $this->assertNotNull(UserService::update((int) $member->id, ['avatar_url' => null]));

        $row = DB::table('users')->where('id', $member->id)->first(['avatar_url', 'avatar_alt']);
        $this->assertNull($row->avatar_url);
        $this->assertNull($row->avatar_alt, 'a description of a removed photo describes nothing');
        $this->assertFileDoesNotExist($file, 'the removed photo must be deleted');
        $this->assertFileDoesNotExist($webp, "the removed photo's .webp copy must be deleted");
    }

    public function test_removing_a_photo_another_member_still_uses_keeps_the_file(): void
    {
        [$sharedUrl, $sharedFile] = $this->storedPhoto();
        $member = $this->member(['avatar_url' => $sharedUrl]);
        $this->member(['avatar_url' => $sharedUrl]);

        $this->assertNotNull(UserService::update((int) $member->id, ['avatar_url' => null]));

        $this->assertFileExists($sharedFile, "a file another member's profile points at is not this member's to delete");
    }

    /** The app offers the member's profile photo as their shop's picture, and the shop keeps the address. */
    public function test_a_photo_the_members_own_shop_shows_is_kept_until_erasure(): void
    {
        [$url, $file, $webp] = $this->storedPhoto();
        $member = $this->member(['avatar_url' => $url]);
        DB::table('marketplace_seller_profiles')->insert([
            'tenant_id' => $this->testTenantId,
            'user_id' => $member->id,
            'avatar_url' => $url . '?v=1766700000000',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->assertNotNull(UserService::update((int) $member->id, ['avatar_url' => null]));
        $this->assertFileExists($file, "the shop's picture must not break");
        $this->assertFileExists($webp);

        DB::table('users')->where('id', $member->id)->update(['avatar_url' => $url]);
        (new GdprService($this->testTenantId))->executeAccountDeletion((int) $member->id);
        $this->assertFileDoesNotExist($file, 'erasure deletes the shop too, so the photo goes');
        $this->assertFileDoesNotExist($webp);
    }

    public function test_an_edit_that_does_not_touch_the_photo_keeps_it(): void
    {
        [$url, $file] = $this->storedPhoto();
        $member = $this->member(['avatar_url' => $url]);

        $this->assertNotNull(UserService::update((int) $member->id, ['bio' => 'A synthetic bio.']));

        $this->assertSame($url, DB::table('users')->where('id', $member->id)->value('avatar_url'));
        $this->assertFileExists($file);
    }

    public function test_erasure_deletes_the_members_current_profile_photo_file(): void
    {
        [$url, $file, $webp] = $this->storedPhoto();
        $member = $this->member(['avatar_url' => $url]);

        (new GdprService($this->testTenantId))->executeAccountDeletion((int) $member->id);

        $this->assertNull(DB::table('users')->where('id', $member->id)->value('avatar_url'));
        $this->assertFileDoesNotExist($file, "erasure must delete the member's profile photo");
        $this->assertFileDoesNotExist($webp, "erasure must delete the profile photo's .webp copy");
    }

    public function test_erasure_keeps_a_photo_file_another_member_still_uses(): void
    {
        [$sharedUrl, $sharedFile] = $this->storedPhoto();
        $member = $this->member(['avatar_url' => $sharedUrl]);
        $this->member(['avatar_url' => $sharedUrl]);

        (new GdprService($this->testTenantId))->executeAccountDeletion((int) $member->id);

        $this->assertFileExists($sharedFile, "a file another member's profile points at survives the erasure");
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    /** @param array<string, mixed> $overrides */
    private function member(array $overrides = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status'      => 'active',
            'is_approved' => true,
        ], $overrides));
    }

    private function slug(): string
    {
        return (string) (TenantContext::get()['slug'] ?? 'default');
    }

    /**
     * A photo stored where ImageUploader stores profile photos, with the .webp
     * copy it makes of a JPEG.
     *
     * @return array{0: string, 1: string, 2: string} url, file, webp copy
     */
    private function storedPhoto(): array
    {
        $name = bin2hex(random_bytes(16));
        $url = '/uploads/tenants/' . $this->slug() . '/profiles/' . $name . '.jpg';
        $file = base_path('httpdocs' . $url);
        $webp = substr($file, 0, -4) . '.webp';
        $this->writeFile($file);
        $this->writeFile($webp);

        return [$url, $file, $webp];
    }

    private function writeFile(string $path): void
    {
        if (!is_dir(dirname($path))) {
            mkdir(dirname($path), 0775, true);
        }
        file_put_contents($path, 'f678-test-bytes');
        $this->created[] = $path;
    }

    /** @return array{name: string, type: string, tmp_name: string, error: int, size: int} */
    private function uploadedPng(): array
    {
        $tmp = rtrim(sys_get_temp_dir(), '/\\') . '/f678-' . bin2hex(random_bytes(8)) . '.png';
        $image = imagecreatetruecolor(20, 20);
        imagepng($image, $tmp);
        imagedestroy($image);

        return [
            'name'     => 'photo.png',
            'type'     => 'image/png',
            'tmp_name' => $tmp,
            'error'    => UPLOAD_ERR_OK,
            'size'     => (int) filesize($tmp),
        ];
    }

    private function publicPath(string $url): string
    {
        return base_path('httpdocs' . (string) parse_url($url, PHP_URL_PATH));
    }

    private function trackPublic(string $url): void
    {
        $path = $this->publicPath($url);
        $this->created[] = $path;
        $this->created[] = (string) preg_replace('/\.(jpe?g|png)$/i', '.webp', $path);
    }
}
