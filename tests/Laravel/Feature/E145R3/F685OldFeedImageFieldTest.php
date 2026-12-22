<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Queue;
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** F-685 (E-145 r3-files-05) — the older single 'image' field gets the same cleaning and pixel limit as media[]. */
final class F685OldFeedImageFieldTest extends TestCase
{
    use DatabaseTransactions;
    use MakesPhonePhotos;

    /** @var list<string> */
    private array $before = [];

    protected function setUp(): void
    {
        parent::setUp();
        Queue::fake();
        $this->before = $this->storedFiles();
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]), ['*']);
    }

    protected function tearDown(): void
    {
        $this->removePhonePhotoFiles();
        foreach (array_diff($this->storedFiles(), $this->before) as $path) {
            unlink($path);
        }
        parent::tearDown();
    }

    public function test_a_photo_sent_in_the_old_field_loses_its_location_and_stays_upright(): void
    {
        $postId = (int) $this->createPost($this->phonePhoto())->assertStatus(201)->json('data.id');

        $url = (string) DB::table('feed_posts')->where('id', $postId)->value('image_url');
        $this->assertStringStartsWith('/uploads/posts/', $url);
        $this->assertCleanAndUpright((string) file_get_contents(base_path('httpdocs' . $url)));
    }

    public function test_a_picture_of_absurd_dimensions_is_not_stored(): void
    {
        $this->createPost($this->hugePng());

        $this->assertSame([], array_values(array_diff($this->storedFiles(), $this->before)));
    }

    private function createPost(UploadedFile $image): TestResponse
    {
        return $this->post('/api/v2/feed/posts', ['content' => 'Hello', 'image' => $image], $this->withTenantHeader());
    }

    /** @return list<string> */
    private function storedFiles(): array
    {
        return glob(base_path('httpdocs/uploads/posts/post_*')) ?: [];
    }
}
