<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Queue;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** E-145 r3-files-03 — a phone photo on a feed post is stored the right way up. */
final class R3Files03FeedPhotoOrientationTest extends TestCase
{
    use DatabaseTransactions;
    use MakesPhonePhotos;

    private ?int $postId = null;

    protected function tearDown(): void
    {
        $this->removePhonePhotoFiles();
        if ($this->postId !== null) {
            File::deleteDirectory(base_path("httpdocs/uploads/posts/{$this->testTenantId}/{$this->postId}"));
        }
        parent::tearDown();
    }

    public function test_the_photo_its_thumbnail_and_its_recorded_size_are_upright(): void
    {
        Queue::fake();
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]), ['*']);

        $response = $this->post(
            '/api/v2/feed/posts',
            ['content' => 'Sunny', 'media' => [$this->phonePhoto(1200, 900)]],
            $this->withTenantHeader(),
        )->assertStatus(201);
        $this->postId = (int) $response->json('data.id');

        $row = DB::table('post_media')->where('post_id', $this->postId)->first();
        $this->assertNotNull($row);
        $this->assertSame([900, 1200], [(int) $row->width, (int) $row->height]);
        $this->assertCleanAndUpright((string) file_get_contents(base_path('httpdocs' . $row->file_url)), 900, 1200);
        $this->assertCleanAndUpright((string) file_get_contents(base_path('httpdocs' . $row->thumbnail_url)), 400, 533);
    }

    /** F-684: the same promise for the other picture types a member can post. */
    public function test_a_png_loses_its_hidden_data_too(): void
    {
        Queue::fake();
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]), ['*']);

        $response = $this->post(
            '/api/v2/feed/posts',
            ['content' => 'Sunny', 'media' => [$this->pngWithExif()]],
            $this->withTenantHeader(),
        )->assertStatus(201);
        $this->postId = (int) $response->json('data.id');

        $url = DB::table('post_media')->where('post_id', $this->postId)->value('file_url');
        $stored = (string) file_get_contents(base_path('httpdocs' . $url));
        $this->assertNotFalse(imagecreatefromstring($stored));
        $this->assertStringNotContainsString('GPS-HOME', $stored);
    }
}
