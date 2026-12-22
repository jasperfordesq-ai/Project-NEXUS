<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\Listing;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** E-145 r3-files-11 — a refused photo is reported, not answered with "all went well". */
final class R3Files11RefusedPhotosAreReportedTest extends TestCase
{
    use DatabaseTransactions;
    use MakesPhonePhotos;

    private User $member;
    private ?int $postId = null;
    /** @var list<string> */
    private array $listingFiles = [];

    protected function setUp(): void
    {
        parent::setUp();
        Queue::fake();
        $this->member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($this->member, ['*']);
    }

    protected function tearDown(): void
    {
        $this->removePhonePhotoFiles();
        if ($this->postId !== null) {
            File::deleteDirectory(base_path("httpdocs/uploads/posts/{$this->testTenantId}/{$this->postId}"));
        }
        foreach ($this->listingFiles as $url) {
            File::delete(base_path('httpdocs' . parse_url($url, PHP_URL_PATH)));
        }
        parent::tearDown();
    }

    public function test_a_post_whose_every_photo_is_refused_is_not_created(): void
    {
        foreach ([
            ['media' => [$this->svg()]],
            ['media' => [$this->svg(), $this->hugePng()]],
            ['media' => [$this->brokenJpeg()]],
            ['image' => $this->svg()],
            ['content' => 'Words too', 'media' => [$this->svg()]],
        ] as $data) {
            $this->send('/v2/feed/posts', $data)
                ->assertStatus(422)
                ->assertJsonPath('errors.0.code', 'UPLOAD_FAILED')
                ->assertJsonPath('errors.0.field', 'media');
        }

        $this->assertSame(0, DB::table('feed_posts')->where('user_id', $this->member->id)->count());
    }

    public function test_a_post_with_one_refused_photo_is_created_and_names_it(): void
    {
        $response = $this->send('/v2/feed/posts', ['media' => [$this->phonePhoto(), $this->svg()]])
            ->assertStatus(201)
            ->assertJsonPath('meta.refused_files', ['drawing.svg']);

        $this->postId = (int) $response->json('data.id');
        $this->assertSame(1, DB::table('post_media')->where('post_id', $this->postId)->count());
    }

    public function test_a_post_without_refused_photos_says_nothing_about_them(): void
    {
        $response = $this->send('/v2/feed/posts', ['media' => [$this->phonePhoto()]])->assertStatus(201);
        $this->postId = (int) $response->json('data.id');

        $this->assertArrayNotHasKey('refused_files', $response->json('meta'));
    }

    public function test_the_listing_gallery_reports_refused_photos(): void
    {
        $listing = Listing::factory()->forTenant($this->testTenantId)->create(['user_id' => $this->member->id, 'status' => 'active']);

        $this->send("/v2/listings/{$listing->id}/images", ['images' => [$this->svg()]])
            ->assertStatus(422)
            ->assertJsonPath('errors.0.code', 'UPLOAD_FAILED')
            ->assertJsonPath('errors.0.field', 'images');

        $response = $this->send("/v2/listings/{$listing->id}/images", ['images' => [$this->svg(), $this->phonePhoto()]])
            ->assertStatus(201)
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('meta.refused_files', ['drawing.svg']);
        $this->listingFiles = array_column($response->json('data'), 'url');
    }

    private function svg(): UploadedFile
    {
        return $this->uploadOf('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>', 'drawing.svg', 'image/svg+xml');
    }

    /** Has a JPEG header with a size in it, but no picture. */
    private function brokenJpeg(): UploadedFile
    {
        return $this->uploadOf(
            "\xFF\xD8\xFF\xE0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xFF\xC0\x00\x0B\x08\x00\x20\x00\x20\x01\x01\x11\x00\xFF\xD9",
            'broken.jpg',
            'image/jpeg',
        );
    }

    /** @param array<string, mixed> $data */
    private function send(string $path, array $data): TestResponse
    {
        return $this->post('/api' . $path, $data, $this->withTenantHeader());
    }
}
