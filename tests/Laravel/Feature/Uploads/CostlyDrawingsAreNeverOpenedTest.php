<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Uploads;

use App\Core\ImageUploader;
use App\Exceptions\ImageRefusedException;
use App\Models\Group;
use App\Models\User;
use App\Services\PodcastMediaAnalyzer;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Process\Exceptions\ProcessTimedOutException;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * PHP 8.5 also measures SVG drawings. This one is 62 KB; its width is one long
 * word 4,000 times over, and measuring it takes about 25 seconds of processor
 * time.
 */
final class CostlyDrawingsAreNeverOpenedTest extends TestCase
{
    use DatabaseTransactions;

    private const TOO_LONG = 8.0;

    private static function drawing(): string
    {
        return '<!DOCTYPE svg [<!ENTITY a "' . str_repeat('9', 50000) . '">]>'
            . '<svg xmlns="http://www.w3.org/2000/svg" width="' . str_repeat('&a;', 4000) . '" height="1"/>';
    }

    public function test_a_drawing_named_like_a_photo_is_refused_at_once(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $group = Group::factory()->forTenant($this->testTenantId)->create(['owner_id' => $owner->id]);
        Sanctum::actingAs($owner, ['*']);
        $start = microtime(true);

        $this->post("/api/v2/groups/{$group->id}/image", [
            'image' => UploadedFile::fake()->createWithContent('photo.png', self::drawing()),
        ], $this->withTenantHeader(['Accept' => 'application/json']))->assertStatus(422);

        self::assertLessThan(self::TOO_LONG, microtime(true) - $start);
    }

    /** Measuring a 99 MB photo made of tiny blocks takes 22 seconds on any PHP. */
    public function test_a_photo_over_the_size_limit_is_refused_before_it_is_measured(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $group = Group::factory()->forTenant($this->testTenantId)->create(['owner_id' => $owner->id]);
        Sanctum::actingAs($owner, ['*']);
        // Neither file could be measured, so an answer about the size came first.
        $this->post("/api/v2/groups/{$group->id}/image", [
            'image' => UploadedFile::fake()->create('photo.jpg', 9 * 1024, 'image/jpeg'),
        ], $this->withTenantHeader(['Accept' => 'application/json']))->assertStatus(413);

        $file = (string) tempnam(sys_get_temp_dir(), 'photo');
        file_put_contents($file, "\xFF\xD8\xFF\xE0\0\x10JFIF\0");
        try {
            ImageUploader::upload(['name' => 'photo.jpg', 'tmp_name' => $file, 'error' => UPLOAD_ERR_OK, 'size' => 9 * 1024 * 1024]);
            self::fail('The photo was accepted.');
        } catch (ImageRefusedException $refused) {
            self::assertSame(ImageRefusedException::SIZE, $refused->reason);
        } finally {
            unlink($file);
        }
    }

    public function test_a_recording_with_such_a_cover_does_not_hold_up_the_queue(): void
    {
        $cover = "\0image/png\0\3\0" . self::drawing();
        $frame = 'APIC' . pack('N', strlen($cover)) . "\0\0" . $cover;
        $size = strlen($frame);
        $tag = "ID3\3\0\0" . chr($size >> 21 & 127) . chr($size >> 14 & 127) . chr($size >> 7 & 127) . chr($size & 127) . $frame;
        $file = (string) tempnam(sys_get_temp_dir(), 'cover');
        file_put_contents($file, $tag . str_repeat("\xFF\xFB\x90\0" . str_repeat("\0", 413), 200));
        $start = microtime(true);

        try {
            PodcastMediaAnalyzer::analyze($file, 2);
        } catch (ProcessTimedOutException) {
            // Stopped at the limit. A newer libxml may read such a cover quickly.
        } finally {
            unlink($file);
        }

        self::assertLessThan(self::TOO_LONG, microtime(true) - $start);
    }
}
