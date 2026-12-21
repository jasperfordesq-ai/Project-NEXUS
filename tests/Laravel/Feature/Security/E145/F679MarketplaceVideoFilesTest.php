<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-679 (E-145 r2-files-04): marketplace listing videos were named from the
 * clock (time() . '_' . uniqid()) on the public disk, so once the upload
 * second was known about a million names remained, and an old video stayed
 * reachable after the seller replaced it or removed the listing.
 *
 * Every other upload gets a random 128-bit name (ImageUploader's
 * bin2hex(random_bytes(16)); F-563 was accepted on that basis). What is
 * pinned:
 *  - a stored video name is 32 random hex characters and nothing else;
 *  - uploading a new video deletes the previous file;
 *  - the seller removing the listing deletes its video file and clears the
 *    address. (Erasure is pinned in AccountErasureExecutionTest, F-663.)
 *
 * Every value is synthetic.
 */
final class F679MarketplaceVideoFilesTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<string> public-disk paths to remove after the test */
    private array $stored = [];

    protected function setUp(): void
    {
        parent::setUp();
        Queue::fake();
        Mail::fake();
        DB::table('tenants')
            ->where('id', $this->testTenantId)
            ->update(['features' => json_encode(['marketplace' => true])]);
        TenantContext::setById($this->testTenantId);
    }

    protected function tearDown(): void
    {
        foreach ($this->stored as $path) {
            Storage::disk('public')->delete($path);
        }
        $this->stored = [];
        parent::tearDown();
    }

    public function test_a_stored_video_name_is_random_with_no_clock_component(): void
    {
        $seller = $this->seller();
        $listingId = $this->listing($seller);

        $url = $this->uploadVideo($listingId);

        $this->assertMatchesRegularExpression(
            '#^/storage/uploads/marketplace/videos/' . $this->testTenantId . '/[0-9a-f]{32}\.mp4$#',
            $url,
            'a video must get an unguessable random name like every other upload'
        );
        $this->assertTrue(Storage::disk('public')->exists($this->diskPath($url)));
    }

    public function test_uploading_a_new_video_deletes_the_previous_file(): void
    {
        $seller = $this->seller();
        $listingId = $this->listing($seller);

        $first = $this->uploadVideo($listingId);
        $second = $this->uploadVideo($listingId);

        $this->assertNotSame($first, $second);
        $this->assertSame($second, DB::table('marketplace_listings')->where('id', $listingId)->value('video_url'));
        $this->assertTrue(Storage::disk('public')->exists($this->diskPath($second)));
        $this->assertFalse(
            Storage::disk('public')->exists($this->diskPath($first)),
            'the replaced video must not stay reachable at its address'
        );
    }

    public function test_removing_the_listing_deletes_its_video_file(): void
    {
        $seller = $this->seller();
        $listingId = $this->listing($seller);
        $url = $this->uploadVideo($listingId);

        $this->apiDelete('/v2/marketplace/listings/' . $listingId)->assertStatus(204);

        $row = DB::table('marketplace_listings')->where('id', $listingId)->first(['status', 'video_url']);
        $this->assertSame('removed', $row->status);
        $this->assertNull($row->video_url);
        $this->assertFalse(
            Storage::disk('public')->exists($this->diskPath($url)),
            "a removed listing's video must not stay reachable at its address"
        );
    }

    public function test_removing_a_listing_leaves_another_communitys_video_folder_alone(): void
    {
        $seller = $this->seller();
        // A video address that is not one this community's upload stored.
        $foreign = 'uploads/marketplace/videos/' . ($this->testTenantId + 1000) . '/' . bin2hex(random_bytes(16)) . '.mp4';
        Storage::disk('public')->put($foreign, 'f679-foreign');
        $this->stored[] = $foreign;
        $listingId = $this->listing($seller, ['video_url' => '/storage/' . $foreign]);

        $this->apiDelete('/v2/marketplace/listings/' . $listingId)->assertStatus(204);

        $this->assertTrue(Storage::disk('public')->exists($foreign), 'only this community\'s stored video may be deleted');
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    private function seller(): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    /** @param array<string, mixed> $overrides */
    private function listing(User $seller, array $overrides = []): int
    {
        return (int) DB::table('marketplace_listings')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId,
            'user_id' => $seller->id,
            'title' => 'F679 bicycle',
            'description' => 'F679 description',
            'price' => 40,
            'price_currency' => 'EUR',
            'price_type' => 'fixed',
            'quantity' => 1,
            'delivery_method' => 'pickup',
            'local_pickup' => true,
            'seller_type' => 'private',
            'status' => 'active',
            'moderation_status' => 'approved',
            'expires_at' => '2030-07-10 00:00:00',
            'created_at' => now(),
            'updated_at' => now(),
        ], $overrides));
    }

    private function uploadVideo(int $listingId): string
    {
        // The smallest byte string finfo identifies as video/mp4.
        $tmp = rtrim(sys_get_temp_dir(), '/\\') . '/f679-' . bin2hex(random_bytes(8)) . '.mp4';
        file_put_contents($tmp, "\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom" . str_repeat("\x00", 64));
        $response = $this->post(
            '/api/v2/marketplace/listings/' . $listingId . '/video',
            ['video' => new UploadedFile($tmp, 'clip.mp4', 'video/mp4', null, true)],
            $this->withTenantHeader(),
        );
        @unlink($tmp);
        $response->assertStatus(201);
        $url = (string) $response->json('data.video_url');
        $this->stored[] = $this->diskPath($url);

        return $url;
    }

    private function diskPath(string $url): string
    {
        return substr((string) parse_url($url, PHP_URL_PATH), strlen('/storage/'));
    }
}
