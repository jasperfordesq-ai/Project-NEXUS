<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\Listing;
use App\Models\User;
use App\Services\ListingExpiryService;
use App\Services\ListingService;
use App\Services\SearchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionProperty;
use Symfony\Component\Process\Process;
use Tests\Laravel\TestCase;

/** Renewing, finishing a listing that is waiting for approval, and searching with filters. */
class ListingRenewAndEditTest extends TestCase
{
    use DatabaseTransactions;

    private User $owner;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('listings')->where('tenant_id', $this->testTenantId)->update(['status' => 'closed']);
        $this->owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true, 'role' => 'member']);
        Sanctum::actingAs($this->owner, ['*']);
    }

    private function listing(array $data = []): Listing
    {
        return Listing::factory()->forTenant($this->testTenantId)->create($data + [
            'user_id' => $this->owner->id, 'type' => 'offer', 'status' => 'active', 'moderation_status' => 'approved',
            'title' => 'Bread baking', 'description' => 'Happy to help.', 'expires_at' => null, 'renewal_count' => 0,
            'service_type' => 'physical_only', 'hours_estimate' => 1, 'location' => null, 'latitude' => null, 'longitude' => null,
        ]);
    }

    public function test_renewing_a_listing_with_no_end_date_never_gives_it_one(): void
    {
        $listing = $this->listing();

        $this->apiPost("/v2/listings/{$listing->id}/renew", [])
            ->assertOk()
            ->assertJsonPath('data.renewed', true)
            ->assertJsonPath('data.new_expires_at', null);

        $this->assertNull($listing->fresh()->expires_at);
        $this->travel(60)->days();
        app(ListingExpiryService::class)->processExpiredListings();
        $this->assertSame('active', $listing->fresh()->status);
    }

    public function test_renewing_an_expired_listing_still_brings_it_back_for_thirty_days(): void
    {
        $listing = $this->listing(['status' => 'expired', 'expires_at' => now()->subDay()]);

        $this->apiPost("/v2/listings/{$listing->id}/renew", [])->assertOk();

        $this->assertSame('active', $listing->fresh()->status);
        $this->assertEqualsWithDelta(30, now()->diffInDays($listing->fresh()->expires_at), 0.1);
    }

    /** @return array<string, array{array<string, string>}> */
    public static function takenDown(): array
    {
        return [
            'refused' => [['status' => 'rejected', 'moderation_status' => 'rejected']],
            'waiting for approval' => [['status' => 'pending', 'moderation_status' => 'pending_review']],
            'deleted' => [['status' => 'deleted']],
            'closed' => [['status' => 'closed']],
        ];
    }

    /** @param array<string, string> $state */
    #[DataProvider('takenDown')]
    public function test_renew_cannot_bring_back_a_listing_that_did_not_expire(array $state): void
    {
        $listing = $this->listing($state);

        $this->apiPost("/v2/listings/{$listing->id}/renew", [])->assertStatus(422);

        $this->assertSame($state['status'], DB::table('listings')->where('id', $listing->id)->value('status'));
    }

    public function test_the_owner_can_finish_a_listing_that_is_waiting_for_approval(): void
    {
        Storage::fake('public');
        $listing = $this->listing(['status' => 'pending', 'moderation_status' => 'pending_review']);

        $this->apiPut("/v2/listings/{$listing->id}/tags", ['tags' => ['baking']])->assertOk();
        // Reaching "no photo sent" means the listing itself was found.
        $this->apiPost("/v2/listings/{$listing->id}/image", [])->assertStatus(400);
        $this->apiPost("/v2/listings/{$listing->id}/images", [])->assertStatus(400);
        $this->apiDelete("/v2/listings/{$listing->id}/image")->assertOk();
        $this->apiGet("/v2/listings/{$listing->id}/analytics")->assertOk();
        $this->apiPut("/v2/listings/{$listing->id}", ['title' => 'Bread and cake baking'])
            ->assertOk()->assertJsonPath('data.title', 'Bread and cake baking');
    }

    public function test_a_word_search_keeps_the_engines_matches_when_a_filter_or_near_me_is_on(): void
    {
        // None of these contains the words typed: only the engine knows they match.
        $near = ['latitude' => 51.90, 'longitude' => -8.47];
        $best = $this->listing($near + ['title' => 'Loaves']);
        $remote = $this->listing(['title' => 'Rolls', 'service_type' => 'remote_only']);
        $second = $this->listing(['title' => 'Buns', 'latitude' => 40.0, 'longitude' => -70.0]);
        $this->engineFinds([$second->id, $best->id, $remote->id]);

        foreach ([
            'q=bred+bakng' => [$second->id, $best->id, $remote->id],
            'q=bred+bakng&service_type=physical_only' => [$second->id, $best->id],
            'q=bred+bakng&near_lat=51.9&near_lng=-8.47&radius_km=10' => [$best->id],
            'q=bred+bakng&min_hours=5' => [],
        ] as $query => $expected) {
            $response = $this->apiGet("/v2/listings?personalised=false&{$query}");
            $response->assertOk();
            $this->assertEqualsCanonicalizing($expected, array_column($response->json('data'), 'id'), $query);
            $this->assertSame(count($expected), $response->json('meta.total_items'), "count for {$query}");
        }

        // Best match first, page by page, with nothing repeated or skipped.
        $first = ListingService::getAll(['search' => 'bred bakng', 'limit' => 2]);
        $this->assertSame([$second->id, $best->id], array_column($first['items'], 'id'));
        $next = ListingService::getAll(['search' => 'bred bakng', 'limit' => 2, 'cursor' => $first['cursor']]);
        $this->assertSame([$remote->id], array_column($next['items'], 'id'));
        $this->assertFalse($next['has_more']);
    }

    /**
     * Stand in for the search engine: a local web server that answers every
     * search with these ids, best match first.
     *
     * @param list<int> $ids
     */
    private function engineFinds(array $ids): void
    {
        $answer = json_encode([
            'status' => 'available', 'hits' => array_map(static fn (int $id): array => ['id' => $id], $ids),
            'estimatedTotalHits' => count($ids), 'offset' => 0, 'limit' => 1000, 'processingTimeMs' => 1, 'query' => '',
        ]);
        $script = tempnam(sys_get_temp_dir(), 'engine') . '.php';
        file_put_contents($script, "<?php header('Content-Type: application/json'); echo " . var_export($answer, true) . ';');
        $probe = stream_socket_server('tcp://127.0.0.1:0');
        $address = stream_socket_get_name($probe, false);
        fclose($probe);
        $server = new Process([PHP_BINARY, '-S', $address, $script]);
        $server->start();

        $available = new ReflectionProperty(SearchService::class, 'available');
        $before = [$available->getValue(), $_SERVER['MEILISEARCH_HOST'] ?? null, $_ENV['MEILISEARCH_HOST'] ?? null, getenv('MEILISEARCH_HOST')];
        $this->beforeApplicationDestroyed(static function () use ($server, $script, $available, $before): void {
            $server->stop(0);
            unlink($script);
            $available->setValue(null, $before[0]);
            $before[1] === null ? $_SERVER = array_diff_key($_SERVER, ['MEILISEARCH_HOST' => 1]) : $_SERVER['MEILISEARCH_HOST'] = $before[1];
            $before[2] === null ? $_ENV = array_diff_key($_ENV, ['MEILISEARCH_HOST' => 1]) : $_ENV['MEILISEARCH_HOST'] = $before[2];
            putenv($before[3] === false ? 'MEILISEARCH_HOST' : 'MEILISEARCH_HOST=' . $before[3]);
        });

        $host = 'http://' . $address;
        $_SERVER['MEILISEARCH_HOST'] = $_ENV['MEILISEARCH_HOST'] = $host;
        putenv("MEILISEARCH_HOST={$host}");
        for ($try = 0; $try < 50; $try++) {
            $available->setValue(null, null);
            if (SearchService::isAvailable()) {
                return;
            }
            usleep(100_000);
        }
        $this->fail('The stand-in search engine did not start: ' . $server->getErrorOutput());
    }
}
