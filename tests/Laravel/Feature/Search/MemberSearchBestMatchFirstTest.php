<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Search;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\MemberRankingService;
use App\Services\SearchService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * An organisation could not be found by typing its name into the people search of a
 * group exchange. The search engine answers with everybody who has ONE of the words
 * anywhere in their profile, a town for instance. The best match was then sorted again
 * by community rank or by name and fell below the ten people the page asks for. One the
 * engine had not caught up with was not looked for at all.
 *
 * The engine is a small local stand-in, so what it answers is known on every machine.
 */
final class MemberSearchBestMatchFirstTest extends TestCase
{
    use DatabaseTransactions;

    private const NAME = 'Zorbly Community Kitchen';

    /** @var resource|null */
    private $engine = null;
    private string $folder = '';
    /** @var array{0: mixed, 1: mixed, 2: string|false} */
    private array $savedHost;
    private mixed $savedAvailability;
    private \ReflectionProperty $available;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        $this->available = new \ReflectionProperty(SearchService::class, 'available');
        $this->savedAvailability = $this->available->getValue();
        $this->savedHost = [$_SERVER['MEILISEARCH_HOST'] ?? null, $_ENV['MEILISEARCH_HOST'] ?? null, getenv('MEILISEARCH_HOST')];
        $this->startEngine();
    }

    protected function tearDown(): void
    {
        if (is_resource($this->engine)) {
            proc_terminate($this->engine);
            proc_close($this->engine);
        }
        foreach (glob($this->folder . '/*') ?: [] as $file) {
            unlink($file);
        }
        if ($this->folder !== '') {
            rmdir($this->folder);
        }
        [$server, $env, $process] = $this->savedHost;
        if ($server === null) {
            unset($_SERVER['MEILISEARCH_HOST']);
        } else {
            $_SERVER['MEILISEARCH_HOST'] = $server;
        }
        if ($env === null) {
            unset($_ENV['MEILISEARCH_HOST']);
        } else {
            $_ENV['MEILISEARCH_HOST'] = $env;
        }
        putenv($process === false ? 'MEILISEARCH_HOST' : 'MEILISEARCH_HOST=' . $process);
        $this->available->setValue(null, $this->savedAvailability);
        parent::tearDown();
    }

    public function test_an_organisation_typed_by_name_comes_first_and_not_after_everyone_from_the_same_town(): void
    {
        [$viewer, $people, $kitchen] = $this->town();
        $this->engineFinds([$kitchen->id, ...$people]);
        Sanctum::actingAs($viewer);

        foreach ([self::NAME, 'community kitchen', 'kitchen zorbly', 'ZORBLY COMM'] as $typed) {
            $found = $this->people('/v2/users?limit=10&q=' . rawurlencode($typed));
            $this->assertSame($kitchen->id, $found[0]['id'], $typed);
            $this->assertSame(self::NAME, $found[0]['name']);
            $this->assertCount(10, $found);
        }
    }

    public function test_one_the_search_engine_does_not_know_yet_is_still_found(): void
    {
        [$viewer, $people, $kitchen] = $this->town();
        $this->engineFinds($people);
        Sanctum::actingAs($viewer);

        $this->assertSame($kitchen->id, $this->people('/v2/users?limit=10&q=' . rawurlencode(self::NAME))[0]['id']);
    }

    public function test_with_a_misspelt_name_the_engines_best_match_stays_first(): void
    {
        [$viewer, $people, $kitchen] = $this->town();
        $this->engineFinds([$kitchen->id, ...$people]);
        Sanctum::actingAs($viewer);

        $this->assertSame($kitchen->id, $this->people('/v2/users?limit=10&q=' . rawurlencode('Zorbly Comunity Kichen'))[0]['id']);
    }

    public function test_a_word_inside_a_name_does_not_push_down_what_was_looked_for(): void
    {
        [$viewer, $people, $kitchen] = $this->town();
        $martin = $this->member(['first_name' => 'Marzorblin'])->id;
        $this->engineFinds([$people[3], $people[1]]);
        Sanctum::actingAs($viewer);

        $this->assertSame([$kitchen->id, $people[3], $people[1], $martin], array_column($this->people('/v2/users?limit=10&q=zorbl'), 'id'));
    }

    public function test_pages_of_a_search_repeat_nobody_and_miss_nobody(): void
    {
        [$viewer, $people, $kitchen] = $this->town();
        $this->engineFinds([$kitchen->id, ...$people]);
        Sanctum::actingAs($viewer);

        $q = '/v2/users?limit=5&q=' . rawurlencode(self::NAME) . '&offset=';
        $ids = array_merge(...array_map(fn (int $offset): array => array_column($this->people($q . $offset), 'id'), [0, 5, 10]));
        $this->assertSame($kitchen->id, $ids[0]);
        $this->assertEqualsCanonicalizing([$kitchen->id, ...$people], $ids);
    }

    public function test_a_community_that_does_not_rank_its_members_finds_it_first_too(): void
    {
        [$viewer, $people, $kitchen] = $this->town();
        $this->engineFinds([$kitchen->id, ...$people]);
        $this->mock(MemberRankingService::class, fn ($mock) => $mock->shouldReceive('isEnabled')->andReturn(false));
        Sanctum::actingAs($viewer);
        $q = 'limit=10&q=' . rawurlencode(self::NAME);

        $this->assertSame($kitchen->id, $this->people('/v2/users?' . $q)[0]['id']);
        // The member pages ask for names in order when nobody has chosen anything.
        $byName = array_column($this->people('/v2/users?sort=name&' . $q), 'id');
        $this->assertSame([$kitchen->id, ...array_slice($people, 0, 1)], array_slice($byName, 0, 2));
        // An order the reader chose is kept.
        DB::table('users')->where('id', $kitchen->id)->update(['created_at' => now()->subYears(5)]);
        $this->assertNotContains($kitchen->id, array_column($this->people('/v2/users?sort=joined&order=desc&' . $q), 'id'));
    }

    public function test_the_search_the_accessible_site_uses_gives_the_same_people_in_the_same_order(): void
    {
        [$viewer, $people, $kitchen] = $this->town();
        $this->engineFinds([$kitchen->id, ...$people]);
        Sanctum::actingAs($viewer);

        foreach ([self::NAME, 'kitchen zorbly', 'Zorbly Comunity Kichen'] as $typed) {
            $items = $this->people('/v2/users/search?limit=10&q=' . rawurlencode($typed));
            $this->assertSame($kitchen->id, $items[0]['id'], $typed);
        }
    }

    public function test_people_who_may_not_be_found_are_still_not_found(): void
    {
        [$viewer, $people] = $this->town();
        $hidden = [
            $this->organisation(['privacy_search' => 0, 'organization_name' => 'Zorbly Hidden Club'])->id,
            $this->organisation(['status' => 'suspended', 'organization_name' => 'Zorbly Hidden Club'])->id,
            $this->organisation(['is_approved' => false, 'organization_name' => 'Zorbly Hidden Club'])->id,
            User::factory()->forTenant(999)->create(['status' => 'active', 'is_approved' => true, 'profile_type' => 'organisation', 'organization_name' => 'Zorbly Hidden Club'])->id,
        ];
        $this->engineFinds([...$hidden, ...$people]);
        Sanctum::actingAs($viewer);

        foreach (['/v2/users?limit=50&q=', '/v2/users/search?limit=50&q='] as $url) {
            $ids = array_column($this->people($url . rawurlencode('Zorbly Hidden Club')), 'id');
            $this->assertSame([], array_values(array_intersect($hidden, $ids)), $url);
        }
    }

    public function test_signs_in_a_search_are_read_as_text(): void
    {
        [$viewer, , $kitchen] = $this->town();
        // The real engine takes signs alone for "everything".
        $this->engineFinds([$kitchen->id]);
        Sanctum::actingAs($viewer);

        foreach (['%%', '__', "'\"", '((', '\\\\'] as $typed) {
            $this->assertSame([], $this->people('/v2/users?limit=10&q=' . rawurlencode($typed)), $typed);
        }
        $this->assertSame($kitchen->id, $this->people('/v2/users?limit=10&q=' . rawurlencode('Zorbly (Community) & Kitchen!'))[0]['id']);
    }

    public function test_an_apostrophe_may_be_left_out_typed_or_replaced_by_a_space(): void
    {
        $viewer = $this->member();
        $hall = $this->organisation(['organization_name' => "St. Mary's Zorbly Hall"]);
        $curly = $this->organisation(['organization_name' => 'Women’s Zorbly Shed']);
        $this->engineFinds([]);
        Sanctum::actingAs($viewer);

        foreach (['st marys zorbly hall', "St Mary's Zorbly Hall", 'st mary s zorbly', 'marys hall'] as $typed) {
            $this->assertSame([$hall->id], array_column($this->people('/v2/users?limit=10&q=' . rawurlencode($typed)), 'id'), $typed);
        }
        $this->assertSame([$curly->id], array_column($this->people("/v2/users?limit=10&q=" . rawurlencode("women's zorbly shed")), 'id'));
        $this->assertSame([0 => [$hall->id], 1 => [], 2 => []], \App\Services\SearchService::memberMatches('st marys zorbly hall', $this->testTenantId));
    }

    /** F-745, F-749: blocks are asked about after the engine has answered, without a short list. */
    public function test_nobody_with_a_block_is_found_or_suggested_from_the_engine(): void
    {
        [$viewer, $people] = $this->town();
        $this->engineFinds($people);
        \App\Services\BlockUserService::block($viewer->id, $people[0]);
        \App\Services\BlockUserService::block($people[1], $viewer->id);
        Sanctum::actingAs($viewer);

        foreach (['/v2/users?limit=3&q=Zorbly', '/v2/users/search?limit=3&q=Zorbly'] as $url) {
            $found = array_column($this->people($url), 'id');
            $this->assertCount(3, $found, $url);
            $this->assertSame([], array_intersect($found, [$people[0], $people[1]]), $url);
        }
        $suggested = $this->apiGet('/v2/search/suggestions?limit=3&q=Zorbly')->assertOk()->json('data.users');
        $this->assertSame([$people[2], $people[3], $people[4]], array_column($suggested, 'id'));
    }

    /** @return array{0: User, 1: list<int>, 2: User} who is looking, twelve people from the town of Zorbly, and the organisation */
    private function town(): array
    {
        $viewer = $this->member();
        $people = array_map(fn (int $i): int => $this->member(['first_name' => 'Aaron' . $i, 'last_name' => 'Aaaa', 'location' => 'Zorbly'])->id, range(1, 12));

        return [$viewer, $people, $this->organisation(['organization_name' => self::NAME, 'first_name' => 'Zena', 'last_name' => 'Zz'])];
    }

    private function member(array $with = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($with + [
            'status' => 'active', 'is_approved' => true, 'privacy_search' => 1, 'privacy_profile' => 'public',
            'onboarding_completed' => true, 'profile_type' => 'individual', 'organization_name' => null,
            'bio' => 'Likes walking.', 'avatar_url' => '/uploads/a.png', 'location' => 'Elsewhere',
        ]);
    }

    private function organisation(array $with): User
    {
        return $this->member($with + ['profile_type' => 'organisation']);
    }

    /** @return list<array<string, mixed>> */
    private function people(string $url): array
    {
        $data = $this->apiGet($url)->assertOk()->json('data');

        return $data['items'] ?? $data;
    }

    /** @param list<int> $ids best match first */
    private function engineFinds(array $ids): void
    {
        file_put_contents($this->folder . '/hits.json', json_encode(array_map(static fn (int $id): array => ['id' => $id], $ids)));
    }

    private function startEngine(): void
    {
        $this->folder = sys_get_temp_dir() . '/member-search-' . bin2hex(random_bytes(6));
        mkdir($this->folder);
        file_put_contents($this->folder . '/hits.json', '[]');
        file_put_contents($this->folder . '/engine.php', <<<'PHP'
            <?php
            header('Content-Type: application/json');
            if (str_contains($_SERVER['REQUEST_URI'], '/search')) {
                $hits = json_decode(file_get_contents(__DIR__ . '/hits.json'), true);
                echo json_encode(['hits' => $hits, 'query' => '', 'processingTimeMs' => 0, 'limit' => 200, 'offset' => 0, 'estimatedTotalHits' => count($hits)]);
            } else {
                echo '{"status":"available"}';
            }
            PHP);
        $free = stream_socket_server('tcp://127.0.0.1:0');
        $address = stream_socket_get_name($free, false);
        fclose($free);
        $pipes = [];
        $this->engine = proc_open([PHP_BINARY, '-S', $address, $this->folder . '/engine.php'], [1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes);
        for ($try = 0; $try < 100 && ! @fsockopen('tcp://' . explode(':', $address)[0], (int) explode(':', $address)[1]); $try++) {
            usleep(50_000);
        }
        $_SERVER['MEILISEARCH_HOST'] = $_ENV['MEILISEARCH_HOST'] = 'http://' . $address;
        putenv('MEILISEARCH_HOST=http://' . $address);
        $this->available->setValue(null, null);
        $this->assertTrue(SearchService::isAvailable(), 'the stand-in search engine did not start');
        // Saving a member would send them to the stand-in, which knows nothing of that.
        \Illuminate\Support\Facades\Queue::fake();
    }
}
