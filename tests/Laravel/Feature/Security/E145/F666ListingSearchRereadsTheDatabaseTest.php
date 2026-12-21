<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E145;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\SearchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Meilisearch\Client;
use Meilisearch\Endpoints\Indexes;
use Meilisearch\Search\SearchResult;
use Tests\Laravel\TestCase;

/**
 * F-666 (E-145 r2-xtenant-04): listing search showed what the search engine
 * stored without checking the database.
 *
 * Member, event and group search re-check every hit against the database;
 * the listings branches of SearchService::search(), unifiedSearch() and the
 * autocomplete returned the stored document as it was. When the removal of a
 * deleted listing (or of an erased member's listings) never reached the
 * engine — it was unreachable at that moment — the listing went on being
 * found, with its original description, although it is gone from the site.
 *
 * What is pinned, for all three surfaces: a hit whose row is missing, deleted,
 * not active, not approved or in another community is dropped; a surviving
 * hit carries the database's current text, not the stored copy; and the
 * engine's relevance order is kept.
 *
 * The engine client is replaced by a double (as SearchServiceTaskVerificationTest
 * does), so the stale documents are synthetic and no live index is touched.
 */
final class F666ListingSearchRereadsTheDatabaseTest extends TestCase
{
    use DatabaseTransactions;

    private int $visibleFirst;
    private int $visibleSecond;

    /** @var list<array<string, mixed>> */
    private array $hits = [];

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);

        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $outsider = User::factory()->forTenant(1)->create(['status' => 'active', 'is_approved' => true]);

        $this->visibleFirst = $this->listing((int) $owner->id, ['description' => 'F666 current text one']);
        $this->visibleSecond = $this->listing((int) $owner->id, ['description' => 'F666 current text two']);
        $deleted = $this->listing((int) $owner->id, ['status' => 'deleted', 'description' => '[DELETED]', 'deleted_at' => now()]);
        $pending = $this->listing((int) $owner->id, ['moderation_status' => 'pending_review']);
        $foreign = $this->listing((int) $outsider->id, ['tenant_id' => 1]);
        $missing = (int) DB::table('listings')->max('id') + 1000;

        // The engine's relevance order, with the stale copies it still holds.
        // Oldest visible listing first: the SQL fallback orders newest first,
        // so a result in this order can only have come from the engine path.
        foreach ([$deleted, $this->visibleFirst, $missing, $foreign, $this->visibleSecond, $pending] as $id) {
            $this->hits[] = [
                'id' => $id,
                'tenant_id' => $this->testTenantId,
                'user_id' => $owner->id,
                'title' => 'F666 stale title',
                'description' => 'F666 ORIGINAL stored text',
                'location' => 'F666 stale place',
                'status' => 'active',
                'moderation_status' => 'approved',
                'type' => 'offer',
                'author_name' => 'Someone',
                'created_at' => 0,
            ];
        }
        F666SearchServiceDouble::$testClient = $this->engineReturning($this->hits);
    }

    protected function tearDown(): void
    {
        F666SearchServiceDouble::$testClient = null;
        parent::tearDown();
    }

    public function test_search_drops_stale_hits_and_shows_the_current_text_in_engine_order(): void
    {
        $results = app(F666SearchServiceDouble::class)->search('F666', 'listings', 10);

        $listings = $results['listings'] ?? [];
        $this->assertSame([$this->visibleFirst, $this->visibleSecond], array_map(static fn (array $h): int => (int) $h['id'], $listings));
        $this->assertSame(['F666 current text one', 'F666 current text two'], array_column($listings, 'description'));
        $this->assertStringNotContainsString('F666 ORIGINAL stored text', (string) json_encode($results));
        $this->assertStringNotContainsString('F666 stale', (string) json_encode($results));
    }

    public function test_unified_search_drops_stale_hits_and_shows_the_current_text_in_engine_order(): void
    {
        $result = app(F666SearchServiceDouble::class)->unifiedSearch('F666', null, ['type' => 'listings']);

        $items = $result['items'];
        $this->assertSame([$this->visibleFirst, $this->visibleSecond], array_map(static fn (array $h): int => (int) $h['id'], $items));
        $this->assertSame(['F666 current text one', 'F666 current text two'], array_column($items, 'description'));
        $this->assertStringNotContainsString('F666 ORIGINAL stored text', (string) json_encode($result));
    }

    public function test_autocomplete_drops_stale_listing_hits(): void
    {
        $result = app(F666SearchServiceDouble::class)->suggestions('F666', 10);

        $listings = $result['listings'] ?? [];
        $this->assertSame([$this->visibleFirst, $this->visibleSecond], array_map(static fn (array $h): int => (int) $h['id'], $listings));
        $this->assertStringNotContainsString('F666 stale title', (string) json_encode($listings));
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    /** @param array<string, mixed> $overrides */
    private function listing(int $userId, array $overrides = []): int
    {
        return (int) DB::table('listings')->insertGetId(array_merge([
            'tenant_id' => $this->testTenantId,
            'user_id' => $userId,
            'title' => 'F666 current title',
            'description' => 'F666 current text',
            'type' => 'offer',
            'status' => 'active',
            'moderation_status' => 'approved',
            'created_at' => now(),
        ], $overrides));
    }

    /** @param list<array<string, mixed>> $listingHits */
    private function engineReturning(array $listingHits): Client
    {
        $client = $this->createMock(Client::class);
        $client->method('index')->willReturnCallback(function (string $name) use ($listingHits): Indexes {
            $hits = $name === 'listings' ? $listingHits : [];
            $index = $this->createMock(Indexes::class);
            $index->method('search')->willReturnCallback(static function ($query, array $params = []) use ($hits): SearchResult {
                if (isset($params['attributesToRetrieve'])) {
                    $keep = array_flip($params['attributesToRetrieve']);
                    $hits = array_map(static fn (array $h): array => array_intersect_key($h, $keep), $hits);
                }

                return new SearchResult([
                    'hits' => $hits,
                    'offset' => 0,
                    'limit' => 20,
                    'estimatedTotalHits' => count($hits),
                    'processingTimeMs' => 1,
                    'query' => (string) $query,
                ]);
            });

            return $index;
        });

        return $client;
    }
}

/** @internal The real search code with a synthetic engine behind it. */
final class F666SearchServiceDouble extends SearchService
{
    public static ?Client $testClient = null;

    public static function isAvailable(): bool
    {
        return true;
    }

    protected static function client(): Client
    {
        if (self::$testClient === null) {
            throw new \RuntimeException('F666 test engine not set');
        }

        return self::$testClient;
    }
}
