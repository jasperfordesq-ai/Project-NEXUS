<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Search;

use App\Models\Listing;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use App\Services\GroupSearchService;
use App\Services\SearchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Meilisearch\Client as MeilisearchClient;
use Tests\Laravel\TestCase;

/**
 * E-145 r2-files-02: a stuck search server made search hang with no time limit.
 *
 * SearchService built its Meilisearch client with only a host and a key, so
 * the SDK discovered Guzzle with its default of no timeout. A search server
 * that was switched OFF was handled well (the connection was refused, search
 * fell back to the database); one that was STUCK — accepting connections and
 * never answering — made every member's search, every listing edit (the
 * observer re-indexes inline) and the erasure clean-up wait for ever, each
 * holding a server slot.
 *
 * What is pinned:
 *  - the shared client is built with a connect timeout and a request timeout
 *    (defaults 2 s and 5 s; config/meilisearch.php, i.e. the
 *    MEILISEARCH_CONNECT_TIMEOUT / MEILISEARCH_TIMEOUT environment variables,
 *    override them, in seconds);
 *  - against a listener that accepts and never answers, the availability
 *    check, a listing edit and an erasure all finish within seconds instead
 *    of hanging, because they all use that one client.
 */
final class SearchEngineTimeoutTest extends TestCase
{
    use DatabaseTransactions;

    private const ENV_NAMES = ['MEILISEARCH_HOST'];

    /** @var array<string, array{server: mixed, env: mixed, getenv: string|false}> */
    private array $savedEnv = [];

    /** @var resource|null */
    private $blackhole = null;

    private mixed $savedAvailability = null;

    protected function setUp(): void
    {
        parent::setUp();
        foreach (self::ENV_NAMES as $name) {
            $this->savedEnv[$name] = [
                'server' => $_SERVER[$name] ?? null,
                'env'    => $_ENV[$name] ?? null,
                'getenv' => getenv($name),
            ];
        }
        $property = new \ReflectionProperty(SearchService::class, 'available');
        $this->savedAvailability = $property->getValue();
        $property->setValue(null, null);
    }

    protected function tearDown(): void
    {
        foreach ($this->savedEnv as $name => $saved) {
            if ($saved['server'] === null) {
                unset($_SERVER[$name]);
            } else {
                $_SERVER[$name] = $saved['server'];
            }
            if ($saved['env'] === null) {
                unset($_ENV[$name]);
            } else {
                $_ENV[$name] = $saved['env'];
            }
            $saved['getenv'] === false ? putenv($name) : putenv($name . '=' . $saved['getenv']);
        }
        (new \ReflectionProperty(SearchService::class, 'available'))->setValue(null, $this->savedAvailability);
        if (is_resource($this->blackhole)) {
            fclose($this->blackhole);
        }
        putenv('STORAGE_PATH');
        parent::tearDown();
    }

    public function test_the_shared_client_is_built_with_short_connect_and_request_timeouts(): void
    {
        // The shipped defaults (no MEILISEARCH_*_TIMEOUT set in the test environment).
        $http = $this->httpClientOf(SearchService::meilisearchClient());

        $this->assertInstanceOf(\GuzzleHttp\Client::class, $http);
        $this->assertSame(2.0, $http->getConfig('connect_timeout'));
        $this->assertSame(5.0, $http->getConfig('timeout'));
    }

    public function test_group_search_uses_the_same_timed_client(): void
    {
        // GroupObserver::deleted calls GroupSearchService::removeGroupContent()
        // inline, so a group deletion would hang on a stuck engine if this
        // service built its own client without timeouts.
        $method = new \ReflectionMethod(GroupSearchService::class, 'client');
        $http = $this->httpClientOf($method->invoke(null));

        $this->assertInstanceOf(\GuzzleHttp\Client::class, $http);
        $this->assertSame(2.0, $http->getConfig('connect_timeout'));
        $this->assertSame(5.0, $http->getConfig('timeout'));
    }

    public function test_the_timeouts_can_be_configured_and_nonsense_falls_back(): void
    {
        config(['meilisearch.connect_timeout' => '0.5', 'meilisearch.timeout' => '3']);
        $http = $this->httpClientOf(SearchService::meilisearchClient());
        $this->assertSame(0.5, $http->getConfig('connect_timeout'));
        $this->assertSame(3.0, $http->getConfig('timeout'));

        // Zero would mean "wait for ever" to Guzzle: never accepted.
        config(['meilisearch.connect_timeout' => '0', 'meilisearch.timeout' => 'soon']);
        $http = $this->httpClientOf(SearchService::meilisearchClient());
        $this->assertSame(2.0, $http->getConfig('connect_timeout'));
        $this->assertSame(5.0, $http->getConfig('timeout'));
    }

    public function test_a_stuck_search_server_makes_the_availability_check_fail_fast(): void
    {
        $this->pointAtAStuckServer();

        $started = microtime(true);
        $this->assertFalse(SearchService::isAvailable(), 'a server that never answers is not available');
        $this->assertLessThan(5.0, microtime(true) - $started, 'the check must give up, not hang');
    }

    public function test_a_listing_edit_finishes_while_the_search_server_is_stuck(): void
    {
        $owner = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $listingId = DB::table('listings')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $owner->id,
            'title' => 'Timeout probe',
            'description' => 'Timeout probe description',
            'type' => 'offer',
            'status' => 'active',
            'created_at' => now(),
        ]);
        $listing = Listing::query()->findOrFail($listingId);
        $this->pointAtAStuckServer();

        $started = microtime(true);
        $listing->update(['description' => 'Edited while the search server is stuck']);
        $this->assertLessThan(5.0, microtime(true) - $started, 'a listing edit must not wait on a stuck search server');
    }

    public function test_an_erasure_finishes_while_the_search_server_is_stuck(): void
    {
        putenv('STORAGE_PATH=' . rtrim(sys_get_temp_dir(), '/\\') . '/search-timeout-' . getmypid());
        $member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        $this->pointAtAStuckServer();

        $started = microtime(true);
        (new GdprService($this->testTenantId))->executeAccountDeletion((int) $member->id);
        $this->assertLessThan(8.0, microtime(true) - $started, "the erasure's index clean-up must give up, not hang");
    }

    // ── helpers ──────────────────────────────────────────────────────────────

    /**
     * A TCP listener that accepts connections (the kernel completes the
     * handshake) and never answers: a stuck server, not a switched-off one.
     */
    private function pointAtAStuckServer(): void
    {
        $server = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
        $this->assertNotFalse($server, "could not open a local listener: {$errstr}");
        $this->blackhole = $server;
        $this->setEnv('MEILISEARCH_HOST', 'http://' . stream_socket_get_name($server, false));
        config(['meilisearch.connect_timeout' => 1, 'meilisearch.timeout' => 1]);
    }

    private function setEnv(string $name, ?string $value): void
    {
        if ($value === null) {
            unset($_SERVER[$name], $_ENV[$name]);
            putenv($name);

            return;
        }
        $_SERVER[$name] = $value;
        $_ENV[$name] = $value;
        putenv($name . '=' . $value);
    }

    /** The PSR-18 client inside the SDK's HTTP adapter. */
    private function httpClientOf(MeilisearchClient $client): object
    {
        $adapter = (new \ReflectionProperty($client, 'http'))->getValue($client);

        return (new \ReflectionProperty($adapter, 'http'))->getValue($adapter);
    }
}
