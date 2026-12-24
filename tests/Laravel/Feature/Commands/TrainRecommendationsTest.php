<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Commands;

use App\Models\User;
use App\Services\CollaborativeFilteringService;
use Illuminate\Cache\ArrayStore;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Log\Events\MessageLogged;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * `recommendations:train`: the nightly lists of listings and members that
 * Explore, the matching engine and "similar members" read.
 *
 * It replaces scripts/train_recommendations.php, started from the server's
 * crontab (F-719). Three services read the results, so the names they are saved
 * under and their 24 hours must not change. The expected orders below are
 * worked out by hand.
 */
class TrainRecommendationsTest extends TestCase
{
    use DatabaseTransactions;

    private int $community;

    /** @var list<MessageLogged> */
    private array $errors = [];

    protected function setUp(): void
    {
        parent::setUp();
        // Nobody signs in here, and a full-strength password takes 0.2 seconds a member.
        config(['hashing.bcrypt.rounds' => 4]);
        Cache::flush();
        CollaborativeFilteringService::flushRequestCache();

        $this->community = $this->community();

        $this->errors = [];
        Event::listen(MessageLogged::class, function (MessageLogged $event): void {
            if ($event->level === 'error') {
                $this->errors[] = $event;
            }
        });
    }

    // ------------------------------------------------------------------
    // Members like you
    // ------------------------------------------------------------------

    public function test_a_member_is_given_the_members_whose_skills_are_most_like_theirs_first(): void
    {
        // The number is how many skills differ from Anna's.
        $eve = $this->member('driving, music, sewing');             // 5
        $finn = $this->member('driving');                           // 3
        $dan = $this->member('gardening; cooking; driving; music'); // 2
        $anna = $this->member('gardening, cooking');
        $cara = $this->member('Gardening');                         // 1
        $ben = $this->member('["Cooking", "Gardening"]');           // 0

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        $this->assertSame([$ben, $cara, $dan, $finn, $eve], $this->membersFor($anna));
        $this->assertSame(
            [$ben, $cara, $dan],
            CollaborativeFilteringService::getSuggestedMembers($anna, $this->community, 3),
            'the service that shows similar members finds the list',
        );
    }

    public function test_only_the_ten_most_common_skills_are_compared(): void
    {
        $common = 'cooking, driving, sewing, music, art, maths, dogs, cats, bikes, books';
        // Two members can keep bees and six can do the rest, so bees are left
        // out, although Anna names them first.
        $anna = $this->member('bees, ' . $common);
        $ben = $this->member($common);
        $cara = $this->member('bees, ' . $common);
        $others = [$this->member($common), $this->member($common), $this->member($common)];

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        // All equally near, so in the order of their numbers. If bees counted,
        // Cara would come before Ben.
        $this->assertSame([$ben, $cara, ...$others], $this->membersFor($anna));
    }

    public function test_credits_listings_and_ratings_count_as_well_as_skills(): void
    {
        // Each figure is measured against the highest in the community (10
        // credits in, 10 out, 2 listings) and a rating against 5. The last
        // column is the distance from Sam.
        $nora = $this->memberWith(creditsIn: 0, creditsOut: 0, listings: 0, rating: null); // 2.0
        $gus = $this->memberWith(creditsIn: 10, creditsOut: 1, listings: 2, rating: 5);    // 0.9
        $omar = $this->memberWith(creditsIn: 3, creditsOut: 10, listings: 2, rating: 5);   // 0.7
        $liam = $this->memberWith(creditsIn: 10, creditsOut: 10, listings: 1, rating: 5);  // 0.5
        $rita = $this->memberWith(creditsIn: 10, creditsOut: 10, listings: 2, rating: 4);  // 0.2
        $sam = $this->memberWith(creditsIn: 10, creditsOut: 10, listings: 2, rating: 5);
        $tess = $this->memberWith(creditsIn: 10, creditsOut: 10, listings: 2, rating: 5);  // 0.0

        // None of these may move Tess away from Sam.
        $elsewhere = $this->community();
        $this->credits(from: $nora, to: $tess, amount: 90, status: 'pending');
        $this->credits(from: $nora, to: $tess, amount: 90, community: $elsewhere);
        $this->listing($tess, status: 'closed');
        $this->listing($tess, community: $elsewhere);
        $this->review($tess, rating: 1, community: $elsewhere);

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        $this->assertSame([$tess, $rita, $liam, $omar, $gus, $nora], $this->membersFor($sam));
    }

    // ------------------------------------------------------------------
    // Listings
    // ------------------------------------------------------------------

    public function test_a_member_is_given_the_listings_nearest_the_middle_of_the_community_first(): void
    {
        $owner = $this->member();
        $reader = $this->member();
        // The longest text is 100 characters and the most views and saves are
        // 10. The number is how far the three are from half of that, squared
        // and added up.
        $highest = $this->listing($owner, characters: 100, views: 10, saves: 10); // 0.75
        $neverSaved = $this->listing($owner, characters: 50, views: 5, saves: 0); // 0.25
        $muchSaved = $this->listing($owner, characters: 50, views: 5, saves: 9);  // 0.16
        $short = $this->listing($owner, characters: 20, views: 5, saves: 5);      // 0.09
        $muchViewed = $this->listing($owner, characters: 50, views: 7, saves: 5); // 0.04
        $middle = $this->listing($owner, characters: 50, views: 5, saves: 5);     // 0

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        $expected = [$middle, $muchViewed, $short, $muchSaved, $neverSaved, $highest];
        $this->assertSame($expected, $this->listingsFor($reader));
        $this->assertSame($expected, $this->listingsFor($owner));
    }

    // ------------------------------------------------------------------
    // Who and what is on a list
    // ------------------------------------------------------------------

    public function test_only_active_members_and_listings_of_the_community_itself_are_used(): void
    {
        [$anna, $listings] = $this->fiveOfEach();
        $suspended = $this->member(status: 'suspended');
        $closed = $this->listing($anna, status: 'closed');
        $elsewhere = $this->community();
        $stranger = $this->member(community: $elsewhere);
        $foreign = $this->listing($stranger, community: $elsewhere);

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        $this->assertCount(4, $this->membersFor($anna));
        $this->assertNotContains($suspended, $this->membersFor($anna));
        $this->assertNotContains($stranger, $this->membersFor($anna));
        $this->assertEqualsCanonicalizing($listings, $this->listingsFor($anna));
        $this->assertNotContains($closed, $this->listingsFor($anna));
        $this->assertNotContains($foreign, $this->listingsFor($anna));
        $this->assertNull($this->membersFor($suspended), 'a suspended member gets no list');
        $this->assertNull($this->listingsFor($suspended));
        $this->assertNull($this->membersFor($stranger, $elsewhere), 'only the community asked for');
    }

    public function test_a_list_stops_at_twenty(): void
    {
        User::factory()->forTenant($this->community)->count(21)->create();
        $anna = $this->member();
        for ($i = 0; $i < 21; $i++) {
            $this->listing($anna);
        }

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        $this->assertCount(20, $this->membersFor($anna));
        $this->assertCount(20, $this->listingsFor($anna));
    }

    public function test_fewer_than_five_members_or_listings_are_too_few_to_compare(): void
    {
        $anna = $this->member();
        for ($i = 0; $i < 3; $i++) {
            $this->member();
        }
        for ($i = 0; $i < 4; $i++) {
            $this->listing($anna);
        }

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        $this->assertNull($this->membersFor($anna));
        $this->assertNull($this->listingsFor($anna));

        $this->member();
        $this->listing($anna);

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        $this->assertCount(4, $this->membersFor($anna));
        $this->assertCount(5, $this->listingsFor($anna));
        $this->assertSame([], $this->errors);
    }

    public function test_the_lists_are_kept_for_24_hours(): void
    {
        [$anna] = $this->fiveOfEach();
        $this->freezeSecond();

        $this->artisan('recommendations:train', ['--tenant' => $this->community])->assertSuccessful();

        $this->travel(86399)->seconds();
        $this->assertNotNull($this->membersFor($anna));
        $this->assertNotNull($this->listingsFor($anna));

        $this->travel(1)->seconds();
        $this->assertNull($this->membersFor($anna));
        $this->assertNull($this->listingsFor($anna));
    }

    // ------------------------------------------------------------------
    // Which communities, which lists
    // ------------------------------------------------------------------

    public function test_the_nightly_run_covers_every_active_community_and_no_closed_one(): void
    {
        $second = $this->community();
        $closed = $this->community(active: false);
        $this->closeAllCommunitiesExcept($this->community, $second);
        [$anna] = $this->fiveOfEach();
        [$bella] = $this->fiveOfEach($second);
        [$carl] = $this->fiveOfEach($closed);

        $this->artisan('recommendations:train')->assertSuccessful();

        $this->assertNotNull($this->membersFor($anna));
        $this->assertNotNull($this->listingsFor($anna));
        $this->assertNotNull($this->membersFor($bella, $second));
        $this->assertNotNull($this->listingsFor($bella, $second));
        $this->assertNull($this->membersFor($carl, $closed));
        $this->assertNull($this->listingsFor($carl, $closed));
    }

    #[DataProvider('kinds')]
    public function test_one_kind_of_list_can_be_asked_for(string $type, bool $members, bool $listings): void
    {
        [$anna] = $this->fiveOfEach();

        $this->artisan('recommendations:train', ['--tenant' => $this->community, '--type' => $type])
            ->assertSuccessful();

        $this->assertSame($members, $this->membersFor($anna) !== null);
        $this->assertSame($listings, $this->listingsFor($anna) !== null);
    }

    /** @return array<string, array{string, bool, bool}> */
    public static function kinds(): array
    {
        return [
            'members' => ['members', true, false],
            'listings' => ['listings', false, true],
        ];
    }

    public function test_a_kind_it_does_not_know_is_refused_and_not_passed_over(): void
    {
        [$anna] = $this->fiveOfEach();

        $this->artisan('recommendations:train', ['--tenant' => $this->community, '--type' => 'member'])
            ->expectsOutputToContain('listings, members')
            ->assertFailed();

        $this->assertNull($this->membersFor($anna));
    }

    public function test_a_dry_run_says_what_it_would_save_and_saves_nothing(): void
    {
        [$anna] = $this->fiveOfEach();

        $this->artisan('recommendations:train', ['--tenant' => $this->community, '--dry-run' => true])
            ->expectsOutputToContain('5 list(s) of listings, 5 list(s) of members')
            ->assertSuccessful();

        $this->assertNull($this->membersFor($anna));
        $this->assertNull($this->listingsFor($anna));
    }

    // ------------------------------------------------------------------
    // When something goes wrong
    // ------------------------------------------------------------------

    public function test_a_community_that_fails_is_reported_and_the_others_still_get_their_lists(): void
    {
        $broken = $this->community;
        $fine = $this->community();
        $this->closeAllCommunitiesExcept($broken, $fine);
        $this->fiveOfEach($broken);
        [$bella] = $this->fiveOfEach($fine);
        DB::beforeExecuting(function (string $sql, array $bindings) use ($broken): void {
            if (in_array((string) $broken, array_map('strval', array_filter($bindings, 'is_scalar')), true)) {
                throw new \RuntimeException('Planted: the database went away');
            }
        });

        $this->artisan('recommendations:train')->assertFailed();

        $this->assertNotNull($this->membersFor($bella, $fine));
        $this->assertNotNull($this->listingsFor($bella, $fine));
        $this->assertErrorsAreAboutOnly($broken, 'Planted: the database went away');
    }

    #[DataProvider('waysOfNotSaving')]
    public function test_a_list_that_cannot_be_saved_is_reported_and_the_others_are_kept(?string $breaksWith): void
    {
        $broken = $this->community;
        $fine = $this->community();
        $this->closeAllCommunitiesExcept($broken, $fine);
        [$anna] = $this->fiveOfEach($broken);
        $ben = $this->member(community: $broken);
        [$bella] = $this->fiveOfEach($fine);
        $this->cacheThatDoesNotTake("recs_members_{$broken}_{$anna}", $breaksWith);

        $this->artisan('recommendations:train')->assertFailed();

        $this->assertNull($this->membersFor($anna, $broken));
        $this->assertNotNull($this->membersFor($ben, $broken), 'one list lost does not cost the rest');
        $this->assertNotNull($this->membersFor($bella, $fine));
        $this->assertErrorsAreAboutOnly($broken, '1 of 6');
        $this->assertErrorsAreAboutOnly($broken, (string) $breaksWith);
    }

    /** @return array<string, array{string|null}> */
    public static function waysOfNotSaving(): array
    {
        return [
            'the cache answers no' => [null],
            'the cache breaks off' => ['Planted: connection lost'],
        ];
    }

    public function test_a_community_number_that_does_not_exist_is_a_failure(): void
    {
        $this->artisan('recommendations:train', ['--tenant' => 2147483647])->assertFailed();

        $this->assertErrorsAreAboutOnly(2147483647, '2147483647');
    }

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------

    /** @return list<int>|null the saved list, exactly as the readers ask for it */
    private function membersFor(int $member, ?int $community = null): ?array
    {
        return Cache::get('recs_members_' . ($community ?? $this->community) . "_{$member}");
    }

    /** @return list<int>|null the saved list, exactly as the readers ask for it */
    private function listingsFor(int $member, ?int $community = null): ?array
    {
        return Cache::get('recs_listings_' . ($community ?? $this->community) . "_{$member}");
    }

    private function assertErrorsAreAboutOnly(int $community, string $cause): void
    {
        $this->assertNotSame([], $this->errors, 'nothing below error level reaches the error tracker');
        foreach ($this->errors as $error) {
            $this->assertSame($community, $error->context['tenant_id'] ?? null);
            $this->assertStringContainsString($cause, (string) ($error->context['error'] ?? ''));
        }
    }

    private function community(bool $active = true): int
    {
        return (int) DB::table('tenants')->insertGetId([
            'name' => 'Nightly lists', 'slug' => 'nightly-' . bin2hex(random_bytes(5)),
            'is_active' => (int) $active, 'parent_id' => 1, 'depth' => 1,
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** The test database has communities of its own; a run over "all" leaves them out. */
    private function closeAllCommunitiesExcept(int ...$open): void
    {
        DB::table('tenants')->whereNotIn('id', $open)->update(['is_active' => 0]);
    }

    private function member(?string $skills = null, string $status = 'active', ?int $community = null): int
    {
        return (int) User::factory()->forTenant($community ?? $this->community)
            ->create(['skills' => $skills, 'status' => $status])->id;
    }

    private function memberWith(int $creditsIn, int $creditsOut, int $listings, ?int $rating): int
    {
        $member = $this->member();
        $this->credits(from: null, to: $member, amount: $creditsIn);
        $this->credits(from: $member, to: null, amount: $creditsOut);
        for ($i = 0; $i < $listings; $i++) {
            $this->listing($member);
        }
        if ($rating !== null) {
            $this->review($member, $rating);
        }

        return $member;
    }

    private function review(int $about, int $rating, ?int $community = null): void
    {
        DB::table('reviews')->insert([
            'tenant_id' => $community ?? $this->community, 'receiver_id' => $about,
            'rating' => $rating, 'created_at' => now(),
        ]);
    }

    private function credits(?int $from, ?int $to, int $amount, string $status = 'completed', ?int $community = null): void
    {
        DB::table('transactions')->insert([
            'tenant_id' => $community ?? $this->community,
            'sender_id' => $from, 'giver_id' => $from, 'receiver_id' => $to,
            'amount' => $amount, 'status' => $status, 'created_at' => now(),
        ]);
    }

    private function listing(
        int $owner,
        int $characters = 50,
        int $views = 0,
        int $saves = 0,
        string $status = 'active',
        ?int $community = null,
    ): int {
        return (int) DB::table('listings')->insertGetId([
            'tenant_id' => $community ?? $this->community, 'user_id' => $owner, 'title' => 'Nightly list test',
            'description' => str_repeat('x', $characters), 'view_count' => $views, 'save_count' => $saves,
            'type' => 'offer', 'status' => $status, 'created_at' => now(),
        ]);
    }

    /** @return array{0: int, 1: list<int>} one of five members, and the five listings */
    private function fiveOfEach(?int $community = null): array
    {
        $member = $this->member(community: $community);
        for ($i = 0; $i < 4; $i++) {
            $this->member(community: $community);
        }
        $listings = [];
        for ($i = 0; $i < 5; $i++) {
            $listings[] = $this->listing($member, community: $community);
        }

        return [$member, $listings];
    }

    /** A cache that takes every list except one. */
    private function cacheThatDoesNotTake(string $key, ?string $breaksWith): void
    {
        Cache::extend('faulty', fn () => Cache::repository(new class($key, $breaksWith) extends ArrayStore {
            public function __construct(private readonly string $notTaken, private readonly ?string $breaksWith)
            {
                parent::__construct();
            }

            public function put($key, $value, $seconds)
            {
                if ($key !== $this->notTaken) {
                    return parent::put($key, $value, $seconds);
                }
                if ($this->breaksWith !== null) {
                    throw new \RuntimeException($this->breaksWith);
                }

                return false;
            }
        }));
        config(['cache.stores.faulty' => ['driver' => 'faulty'], 'cache.default' => 'faulty']);
    }
}
