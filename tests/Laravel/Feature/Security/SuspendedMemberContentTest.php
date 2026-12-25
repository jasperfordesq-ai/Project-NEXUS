<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Security;

use App\Core\TenantContext;
use App\Http\Controllers\Api\AiChatController;
use App\Models\User;
use App\Services\AI\Tools\SearchEventsTool;
use App\Services\EventNotificationOutboxActionHandler;
use App\Services\EventNotificationService;
use App\Services\EventService;
use App\Services\FeedActivityService;
use App\Services\ListingsDigestService;
use App\Services\PollNotificationService;
use App\Services\PollService;
use App\Services\PrerenderService;
use App\Services\SearchService;
use App\Services\SitemapService;
use App\Support\FeedItemTables;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use ReflectionMethod;
use ReflectionProperty;
use Tests\Laravel\TestCase;

/**
 * O-383 (owner, 25 December 2026): while a member is suspended or banned,
 * their feed posts, events and polls are hidden. Nothing is changed on the
 * items themselves, so they come back when the account is active again.
 *
 * Every place is asked three times: before, while hidden, and after.
 */
class SuspendedMemberContentTest extends TestCase
{
    use DatabaseTransactions;

    private const WORD = 'quillowfen';

    private User $viewer;
    private User $author;
    private User $friend;
    private int $post;
    private int $otherPost;
    private int $event;
    private int $otherEvent;
    private int $poll;
    private int $otherPoll;
    private ReflectionProperty $engine;
    private mixed $engineBefore;

    protected function setUp(): void
    {
        parent::setUp();
        $this->engine = new ReflectionProperty(SearchService::class, 'available');
        $this->engineBefore = $this->engine->getValue();
        $this->engine->setValue(null, false);
        TenantContext::setById($this->testTenantId);
        Cache::flush();

        // Nothing else of these kinds, so a list's whole answer can be compared.
        DB::table('events')->where('tenant_id', $this->testTenantId)->update(['status' => 'draft', 'publication_status' => 'draft']);
        DB::table('polls')->where('tenant_id', $this->testTenantId)->update(['is_hidden' => 1]);
        DB::table('feed_activity')->where('tenant_id', $this->testTenantId)->update(['is_visible' => 0]);

        $this->author = $this->member();
        $this->friend = $this->member();
        $this->viewer = $this->member();
        [$this->post, $this->event, $this->poll] = [$this->newPost($this->author), $this->newEvent($this->author), $this->newPoll($this->author)];
        [$this->otherPost, $this->otherEvent, $this->otherPoll] = [$this->newPost($this->friend), $this->newEvent($this->friend), $this->newPoll($this->friend)];
        Sanctum::actingAs($this->viewer, ['*']);
    }

    protected function tearDown(): void
    {
        $this->engine->setValue(null, $this->engineBefore);
        parent::tearDown();
    }

    private function member(array $data = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($data + ['status' => 'active', 'is_approved' => true, 'role' => 'member']);
    }

    private function inFeed(User $author, string $type, int $id, string $title): void
    {
        app(FeedActivityService::class)->recordActivity($this->testTenantId, (int) $author->id, $type, $id, ['title' => $title, 'content' => $title]);
    }

    private function newPost(User $author): int
    {
        $id = (int) DB::table('feed_posts')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $author->id, 'content' => 'A post about ' . self::WORD, 'type' => 'text',
            'visibility' => 'public', 'publish_status' => 'published', 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->inFeed($author, 'post', $id, 'A post about ' . self::WORD);

        return $id;
    }

    private function newEvent(User $organiser, array $data = []): int
    {
        $id = (int) DB::table('events')->insertGetId($data + [
            'tenant_id' => $this->testTenantId, 'user_id' => $organiser->id, 'title' => 'Evening of ' . self::WORD, 'description' => 'All about ' . self::WORD . '.',
            'location' => 'Cork', 'latitude' => 51.90, 'longitude' => -8.47, 'start_time' => now()->addDays(3), 'end_time' => now()->addDays(3)->addHours(2),
            'timezone' => 'UTC', 'status' => 'active', 'publication_status' => 'published', 'operational_status' => 'scheduled', 'is_public_listing' => 1,
            'is_recurring_template' => 0, 'occurrence_key' => 'o383-' . bin2hex(random_bytes(6)), 'created_at' => now(), 'updated_at' => now(),
        ]);
        $this->inFeed($organiser, 'event', $id, 'Evening of ' . self::WORD);

        return $id;
    }

    private function newPoll(User $author, array $data = []): int
    {
        $id = (int) DB::table('polls')->insertGetId($data + [
            'tenant_id' => $this->testTenantId, 'user_id' => $author->id, 'question' => 'Is it ' . self::WORD . '?', 'is_active' => 1, 'is_hidden' => 0,
            'poll_type' => 'single', 'category' => 'by-' . $author->id, 'end_date' => now()->addDays(5), 'created_at' => now()->subDays(3),
        ]);
        foreach (['Yes', 'No'] as $label) {
            DB::table('poll_options')->insert(['tenant_id' => $this->testTenantId, 'poll_id' => $id, 'label' => $label]);
        }
        $this->inFeed($author, 'poll', $id, 'Is it ' . self::WORD . '?');

        return $id;
    }

    private function setStatus(string $status): void
    {
        DB::table('users')->where('id', $this->author->id)->update(['status' => $status]);
        Cache::flush();
    }

    /** @return array<string, array{string}> */
    public static function states(): array
    {
        return ['suspended' => ['suspended'], 'banned' => ['banned']];
    }

    /**
     * Each place answers whether the item is there. All must say yes, then no
     * while the author's account is $state, then yes again.
     *
     * @param array<string, callable(): bool> $places
     */
    private function assertHiddenWhile(string $state, array $places): void
    {
        $ask = static fn (): array => array_map(static fn (callable $there): bool => $there(), $places);
        $this->assertSame(array_fill_keys(array_keys($places), true), $ask(), 'before');
        $this->setStatus($state);
        $this->assertSame(array_fill_keys(array_keys($places), false), $ask(), $state);
        $this->setStatus('active');
        $this->assertSame(array_fill_keys(array_keys($places), true), $ask(), 'active again');
    }

    /** Whether $id is in the list at $url. The other member's item always must be. */
    private function listed(string $url, int $id, int $other, ?string $type = null, string $path = 'data'): bool
    {
        $rows = $this->apiGet($url)->assertOk()->json($path) ?? [];
        $ids = array_map('intval', array_column(
            $type === null ? $rows : array_filter($rows, static fn (array $row): bool => ($row['type'] ?? null) === $type),
            'id',
        ));
        $this->assertContains($other, $ids, "{$url} must still show the other member's item");

        return in_array($id, $ids, true);
    }

    private function opens(string $url): bool
    {
        $answer = $this->apiGet($url);
        $this->assertContains($answer->status(), [200, 404], $url . ' ' . $answer->getContent());

        return $answer->status() === 200;
    }

    private function inTotal(string $url, int $with): bool
    {
        $total = (int) $this->apiGet($url)->assertOk()->json('meta.total_items');
        $this->assertContains($total, [$with - 1, $with], $url);

        return $total === $with;
    }

    #[DataProvider('states')]
    public function test_the_feed(string $state): void
    {
        foreach ([$this->post, $this->otherPost] as $id) {
            DB::table('bookmarks')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $this->viewer->id, 'bookmarkable_type' => 'post', 'bookmarkable_id' => $id, 'created_at' => now()]);
        }
        $tag = (int) DB::table('hashtags')->insertGetId(['tenant_id' => $this->testTenantId, 'tag' => self::WORD, 'post_count' => 2, 'last_used_at' => now(), 'created_at' => now()]);
        $onlyTheirs = (int) DB::table('hashtags')->insertGetId(['tenant_id' => $this->testTenantId, 'tag' => self::WORD . 'only', 'post_count' => 1, 'last_used_at' => now(), 'created_at' => now()]);
        foreach ([[$this->post, $tag], [$this->otherPost, $tag], [$this->post, $onlyTheirs]] as [$post, $hashtag]) {
            DB::table('post_hashtags')->insert(['tenant_id' => $this->testTenantId, 'post_id' => $post, 'hashtag_id' => $hashtag, 'created_at' => now()]);
        }
        $tags = fn (string $url, string $path = 'data'): array => array_column($this->apiGet($url)->assertOk()->json($path), 'post_count', 'tag');

        $places = [
            'the author own feed' => fn (): bool => in_array($this->post, array_column($this->apiGet("/v2/feed?user_id={$this->author->id}")->assertOk()->json('data'), 'id'), true),
            'saved' => fn (): bool => $this->listed('/v2/feed?type=saved', $this->post, $this->otherPost, 'post'),
            'by hashtag' => fn (): bool => $this->listed('/v2/feed/hashtags/' . self::WORD, $this->post, $this->otherPost),
            'hashtag total' => fn (): bool => $this->inTotal('/v2/feed/hashtags/' . self::WORD, 2),
            'a hashtag only they used, trending' => fn (): bool => isset($tags('/v2/feed/hashtags/trending')[self::WORD . 'only']),
            'a hashtag only they used, suggested' => fn (): bool => isset($tags('/v2/feed/hashtags/search?q=' . self::WORD)[self::WORD . 'only']),
            'a hashtag only they used, explore' => fn (): bool => isset($tags('/v2/explore', 'data.trending_hashtags')[self::WORD . 'only']),
            'the hashtag count' => fn (): bool => ($tags('/v2/feed/hashtags/trending')[self::WORD] ?? null) === 2,
        ];
        foreach (['ranked', 'recent'] as $mode) {
            foreach (['post' => [$this->post, $this->otherPost], 'event' => [$this->event, $this->otherEvent], 'poll' => [$this->poll, $this->otherPoll]] as $type => [$id, $other]) {
                $places["{$mode} feed, {$type}"] = fn (): bool => $this->listed("/v2/feed?mode={$mode}&limit=50", $id, $other, $type);
            }
        }
        $this->assertHiddenWhile($state, $places);
    }

    #[DataProvider('states')]
    public function test_one_post(string $state): void
    {
        $quote = $this->newPost($this->friend);
        DB::table('feed_posts')->where('id', $quote)->update(['quoted_post_id' => $this->post]);
        DB::table('comments')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $this->friend->id, 'target_type' => 'post', 'target_id' => $this->post, 'content' => 'Nice', 'created_at' => now()]);
        $may = fn (string $type, int $id): bool => FeedItemTables::canView($type, $id, (int) $this->viewer->id);

        $this->assertHiddenWhile($state, [
            'opened' => fn (): bool => $this->opens("/v2/feed/posts/{$this->post}"),
            'opened as a feed item' => fn (): bool => $this->opens("/v2/feed/items/post/{$this->post}"),
            'its sharers' => fn (): bool => $this->opens("/v2/feed/posts/{$this->post}/sharers"),
            'its comments' => fn (): bool => $this->opens("/v2/comments?target_type=post&target_id={$this->post}"),
            'quoted by someone else' => fn (): bool => str_contains(json_encode($this->apiGet("/v2/feed/posts/{$quote}")->assertOk()->json('data.quoted_post')), self::WORD),
            'post' => fn (): bool => $may('post', $this->post),
            'event' => fn (): bool => $may('event', $this->event),
            'poll' => fn (): bool => $may('poll', $this->poll),
        ]);

        $this->setStatus($state);
        $this->apiPost('/v2/comments', ['target_type' => 'post', 'target_id' => $this->post, 'content' => 'Hello'])->assertNotFound();
        $this->assertSame(1, DB::table('comments')->where('target_type', 'post')->where('target_id', $this->post)->count());
    }

    #[DataProvider('states')]
    public function test_a_repost_by_them(string $state): void
    {
        DB::table('post_shares')->insert(['tenant_id' => $this->testTenantId, 'user_id' => $this->author->id, 'original_type' => 'post', 'original_post_id' => $this->otherPost, 'comment' => 'Look', 'created_at' => now()]);
        $item = fn (): array => collect($this->apiGet('/v2/feed?limit=50')->assertOk()->json('data'))->firstWhere(fn (array $row): bool => $row['type'] === 'post' && $row['id'] === $this->otherPost);

        $this->assertHiddenWhile($state, [
            'named above the post' => fn (): bool => ($item()['shared_by']['id'] ?? null) === $this->author->id,
            'named among its sharers' => fn (): bool => in_array($this->author->id, array_column($this->apiGet("/v2/feed/posts/{$this->otherPost}/sharers")->assertOk()->json('data.sharers'), 'id'), true),
            'on their own feed' => fn (): bool => in_array($this->otherPost, array_column($this->apiGet("/v2/feed?user_id={$this->author->id}")->assertOk()->json('data'), 'id'), true),
        ]);
    }

    #[DataProvider('states')]
    public function test_events(string $state): void
    {
        $private = fn (string $class, string $method, array $args) => (new ReflectionMethod($class, $method))->invoke(app($class), ...$args);
        $series = (int) DB::table('event_series')->insertGetId(['tenant_id' => $this->testTenantId, 'title' => 'Shared run', 'created_by' => $this->friend->id, 'created_at' => now()]);
        DB::table('events')->whereIn('id', [$this->event, $this->otherEvent])->update(['series_id' => $series]);
        $theirSeries = (int) DB::table('event_series')->insertGetId(['tenant_id' => $this->testTenantId, 'title' => 'Their run', 'created_by' => $this->author->id, 'created_at' => now()]);
        $word = self::WORD;

        $this->assertHiddenWhile($state, [
            'the list' => fn (): bool => $this->listed('/v2/events?per_page=50', $this->event, $this->otherEvent),
            'the list, searched' => fn (): bool => $this->listed("/v2/events?q={$word}", $this->event, $this->otherEvent),
            'nearby' => fn (): bool => $this->listed('/v2/events/nearby?lat=51.9&lon=-8.47&radius_km=10', $this->event, $this->otherEvent),
            'opened' => fn (): bool => $this->opens("/v2/events/{$this->event}"),
            'its people' => fn (): bool => $this->opens("/v2/events/{$this->event}/attendees"),
            'its calendar file' => fn (): bool => $this->opens("/v2/events/{$this->event}/calendar.ics"),
            'the calendar' => fn (): bool => str_contains($this->apiGet('/v2/events/calendar?start=' . now()->format('Y-m-d') . '&end=' . now()->addDays(20)->format('Y-m-d'))->assertOk()->getContent(), '"id":' . $this->event . ','),
            'the public list' => fn (): bool => in_array($this->event, array_column(EventService::getAll(['public_only' => true, 'limit' => 50])['items'], 'id'), true),
            'the public page' => fn (): bool => EventService::getPublicById($this->event) !== null,
            'the public sitemap' => fn (): bool => in_array($this->event, array_column(EventService::publicSitemapEntries($this->testTenantId), 'id'), true),
            'the stored page for search engines' => fn (): bool => $private(PrerenderService::class, 'tenantOwnedRouteExistsForTenant', [$this->testTenantId, "/events/{$this->event}"]),
            'a series count' => fn (): bool => $this->apiGet("/v2/events/series/{$series}")->assertOk()->json('data.series.event_count') === 2,
            'a series they made' => fn (): bool => in_array($theirSeries, array_column($this->apiGet('/v2/events/series')->assertOk()->json('data'), 'id'), true),
            'a series they made, opened' => fn (): bool => $this->opens("/v2/events/series/{$theirSeries}"),
            'site search' => fn (): bool => $this->listed("/v2/search?q={$word}&type=events", $this->event, $this->otherEvent),
            'search suggestions' => fn (): bool => $this->listed("/v2/search/suggestions?q={$word}", $this->event, $this->otherEvent, null, 'data.events'),
            'beside the feed' => fn (): bool => $this->listed('/v2/feed/sidebar', $this->event, $this->otherEvent, null, 'data.upcoming_events'),
            'explore' => fn (): bool => $this->listed('/v2/explore', $this->event, $this->otherEvent, null, 'data.upcoming_events'),
            'the digest email' => fn (): bool => count($private(ListingsDigestService::class, 'upcomingEvents', [$this->testTenantId, CarbonImmutable::now()])) === 2,
            'the assistant' => fn (): bool => str_contains(json_encode(app(SearchEventsTool::class)->execute(['query' => $word], $this->viewer->id, $this->testTenantId)), '"id":' . $this->event),
            'the newsletter helper' => fn (): bool => in_array($this->event, array_map(static fn ($e): int => (int) $e->id, $private(AiChatController::class, 'getNewsletterPlatformData', [$this->testTenantId])['upcoming_events']), true),
        ]);
    }

    /** @return array<string, array{string, array<string, mixed>}> */
    public static function places(): array
    {
        return [
            'going' => ['event_rsvps', ['status' => 'going']],
            'on the old waiting list' => ['event_waitlist', ['status' => 'waiting', 'position' => 1]],
            'confirmed' => ['event_registrations', ['registration_state' => 'confirmed']],
            'waiting for a yes' => ['event_registrations', ['registration_state' => 'pending']],
            'on the waiting list' => ['event_waitlist_entries', ['queue_state' => 'waiting', 'queue_sequence' => 1]],
            'helping to run it' => ['event_staff_assignments', ['role' => 'checkin_staff', 'status' => 'active']],
        ];
    }

    private function holds(string $table, array $data): void
    {
        $columns = DB::getSchemaBuilder()->getColumnListing($table);
        $data += [
            'tenant_id' => $this->testTenantId, 'event_id' => $this->event, 'user_id' => $this->viewer->id, 'granted_by' => $this->friend->id, 'granted_at' => now(),
            'capacity_pool_key' => 'event', 'allocation_key' => 'event', 'registration_version' => 1, 'queue_version' => 1,
            'state_changed_at' => now(), 'state_changed_by' => $this->viewer->id, 'created_at' => now(), 'updated_at' => now(),
        ];
        DB::table($table)->insert(array_intersect_key($data, array_flip($columns)));
    }

    #[DataProvider('places')]
    public function test_someone_who_already_has_a_place_keeps_the_event(string $table, array $data): void
    {
        $this->holds($table, $data);
        $this->setStatus('suspended');

        $this->apiGet("/v2/events/{$this->event}")->assertOk();
        $this->assertTrue($this->listed('/v2/events?per_page=50', $this->event, $this->otherEvent));
        $this->assertTrue(FeedItemTables::canView('event', $this->event, (int) $this->viewer->id));
    }

    public function test_a_place_given_up_or_only_an_interest_does_not_keep_it(): void
    {
        $this->setStatus('suspended');
        foreach (['cancelled', 'not_going', 'declined', 'interested', 'maybe', 'invited'] as $status) {
            DB::table('event_rsvps')->where('event_id', $this->event)->delete();
            $this->holds('event_rsvps', ['status' => $status]);
            $this->apiGet("/v2/events/{$this->event}")->assertNotFound();
        }
    }

    /** @return array<string, array{string, array<string, string>}> */
    public static function waysToCancel(): array
    {
        return ['choosing not going' => ['POST', ['status' => 'not_going']], 'taking the answer back' => ['DELETE', []]];
    }

    #[DataProvider('waysToCancel')]
    public function test_someone_going_can_still_cancel(string $method, array $data): void
    {
        $this->apiPost("/v2/events/{$this->event}/rsvp", ['status' => 'going'])->assertOk();
        $this->setStatus('suspended');
        $this->apiGet("/v2/events/{$this->event}")->assertOk();

        $answer = $method === 'POST' ? $this->apiPost("/v2/events/{$this->event}/rsvp", $data) : $this->apiDelete("/v2/events/{$this->event}/rsvp");

        $this->assertContains($answer->status(), [200, 204], $answer->getContent());
        $this->assertNotSame('going', DB::table('event_rsvps')->where('event_id', $this->event)->where('user_id', $this->viewer->id)->value('status'));
        $this->apiGet("/v2/events/{$this->event}")->assertNotFound();
    }

    public function test_nobody_new_can_join(): void
    {
        $this->setStatus('suspended');
        foreach (['going', 'interested', 'not_going'] as $status) {
            $this->assertNotSame(200, $this->apiPost("/v2/events/{$this->event}/rsvp", ['status' => $status])->status());
        }
        $this->assertSame(0, DB::table('event_rsvps')->where('event_id', $this->event)->count());
    }

    #[DataProvider('states')]
    public function test_polls(string $state): void
    {
        $this->assertHiddenWhile($state, [
            'the list' => fn (): bool => $this->listed('/v2/polls?per_page=50', $this->poll, $this->otherPoll),
            'opened' => fn (): bool => $this->opens("/v2/polls/{$this->poll}"),
            'opened from the feed' => fn (): bool => $this->opens("/v2/feed/polls/{$this->poll}"),
            'its category' => fn (): bool => in_array('by-' . $this->author->id, PollService::getCategories((int) $this->viewer->id), true),
            'explore' => fn (): bool => $this->listed('/v2/explore', $this->poll, $this->otherPoll, null, 'data.active_polls'),
        ]);

        $option = (int) DB::table('poll_options')->where('poll_id', $this->poll)->value('id');
        $this->setStatus($state);
        $this->apiPost("/v2/polls/{$this->poll}/vote", ['option_id' => $option])->assertNotFound();
        Sanctum::actingAs($this->member(['role' => 'admin']), ['*']);
        $this->apiPost("/v2/polls/{$this->poll}/vote", ['option_id' => $option])->assertNotFound();
        $this->assertSame(0, DB::table('poll_votes')->where('poll_id', $this->poll)->count());
    }

    public function test_poll_notices_wait_until_the_account_is_active_again(): void
    {
        $soon = $this->newPoll($this->author, ['end_date' => now()->addHours(3), 'created_at' => now()->subDays(6)]);
        $closed = $this->newPoll($this->author, ['end_date' => now()->subHour(), 'created_at' => now()->subDays(6)]);
        DB::table('poll_votes')->insert(['tenant_id' => $this->testTenantId, 'poll_id' => $closed, 'user_id' => $this->viewer->id, 'option_id' => DB::table('poll_options')->where('poll_id', $closed)->value('id')]);

        $this->setStatus('suspended');
        $this->assertSame([0, 0], [PollNotificationService::sendClosingSoon($soon), PollNotificationService::sendClosed($closed)]);

        $this->setStatus('active');
        $this->assertGreaterThan(0, PollNotificationService::sendClosingSoon($soon));
        $this->assertGreaterThan(0, PollNotificationService::sendClosed($closed));
    }

    /** @return array<string, array{string}> */
    public static function staff(): array
    {
        return ['an administrator' => ['admin'], 'a broker' => ['broker'], 'a coordinator' => ['coordinator']];
    }

    #[DataProvider('staff')]
    public function test_staff_can_open_them_but_do_not_meet_them_in_the_lists(string $role): void
    {
        Sanctum::actingAs($this->member(['role' => $role]), ['*']);
        $this->setStatus('suspended');

        foreach (["/v2/feed/posts/{$this->post}", "/v2/events/{$this->event}", "/v2/polls/{$this->poll}"] as $url) {
            $this->apiGet($url)->assertOk();
        }
        foreach ([['/v2/events', $this->event], ['/v2/polls', $this->poll]] as [$url, $id]) {
            $this->assertContains($id, array_column($this->apiGet("{$url}?user_id={$this->author->id}")->assertOk()->json('data'), 'id'), $url);
        }
        $theirs = array_column($this->apiGet("/v2/feed?user_id={$this->author->id}")->assertOk()->json('data'), 'id');
        $this->assertContains($this->post, $theirs);

        $this->assertFalse($this->listed('/v2/events?per_page=50', $this->event, $this->otherEvent));
        $this->assertFalse($this->listed('/v2/polls?per_page=50', $this->poll, $this->otherPoll));
        $this->assertFalse($this->listed('/v2/feed?limit=50', $this->post, $this->otherPost, 'post'));
        $this->assertContains($this->poll, array_column(PollService::staffList(['limit' => 200], 1)['items'], 'id'));
    }

    /** A manager's own account is in the community above, not in this one. */
    #[DataProvider('states')]
    public function test_a_manager_from_above_can_open_them(string $state): void
    {
        $above = (int) DB::table('tenants')->insertGetId(['name' => 'Hub', 'slug' => 'hub-' . bin2hex(random_bytes(4)), 'is_active' => 1, 'created_at' => now(), 'updated_at' => now()]);
        DB::table('tenants')->where('id', $above)->update(['path' => "/{$above}/", 'depth' => 0, 'allows_subtenants' => 1]);
        DB::table('tenants')->where('id', $this->testTenantId)->update(['parent_id' => $above, 'path' => "/{$above}/{$this->testTenantId}/", 'depth' => 1]);
        $manager = User::factory()->forTenant($above)->create(['status' => 'active', 'is_approved' => true, 'role' => 'admin', 'is_tenant_super_admin' => 1]);
        $this->setStatus($state);

        foreach (['post' => $this->post, 'event' => $this->event, 'poll' => $this->poll] as $type => $id) {
            $this->assertTrue(FeedItemTables::canView($type, $id, (int) $manager->id), $type);
        }
        $this->assertNotNull(PollService::getById($this->poll, (int) $manager->id));
        $this->assertSame([$this->poll], array_column(PollService::getAll(['viewer_id' => $manager->id, 'user_id' => $this->author->id])['items'], 'id'));
        $this->assertSame([$this->event], array_column(EventService::getAll(['user_id' => $this->author->id, 'viewer_id' => $manager->id])['items'], 'id'));
        $this->assertNotContains($this->poll, array_column(PollService::getAll(['viewer_id' => $manager->id])['items'], 'id'));
    }

    public function test_a_series_stays_open_while_it_has_something_this_person_may_see(): void
    {
        $series = (int) DB::table('event_series')->insertGetId(['tenant_id' => $this->testTenantId, 'title' => 'Their run', 'created_by' => $this->author->id, 'created_at' => now()]);
        DB::table('events')->where('id', $this->event)->update(['series_id' => $series]);
        $this->setStatus('suspended');
        $this->apiGet("/v2/events/series/{$series}")->assertNotFound();

        $this->holds('event_rsvps', ['status' => 'going']);
        $this->assertSame([$this->event], array_column($this->apiGet("/v2/events/series/{$series}")->assertOk()->json('data.events'), 'id'));

        DB::table('event_rsvps')->where('event_id', $this->event)->delete();
        DB::table('events')->where('id', $this->otherEvent)->update(['series_id' => $series]);
        $this->assertSame([$this->otherEvent], array_column($this->apiGet("/v2/events/series/{$series}")->assertOk()->json('data.events'), 'id'));
    }

    public function test_leaving_the_waiting_list_can_be_repeated(): void
    {
        $this->holds('event_waitlist_entries', ['queue_state' => 'waiting', 'queue_sequence' => 1]);
        $this->setStatus('suspended');

        $this->apiDelete("/v2/events/{$this->event}/waitlist")->assertNoContent();
        $this->apiGet("/v2/events/{$this->event}")->assertNotFound();
        $this->apiDelete("/v2/events/{$this->event}/waitlist")->assertNoContent();
    }

    public function test_only_people_with_a_place_hear_that_a_hidden_event_changed(): void
    {
        $going = $this->member();
        DB::table('event_rsvps')->insert(['tenant_id' => $this->testTenantId, 'event_id' => $this->event, 'user_id' => $going->id, 'status' => 'going', 'created_at' => now()]);
        $this->holds('event_rsvps', ['status' => 'interested']);
        $told = function (string $kind, string $state, array $payload = []): array {
            $plans = (new ReflectionMethod(EventNotificationOutboxActionHandler::class, 'recipientPlans'))->invoke(
                app(EventNotificationOutboxActionHandler::class), $this->testTenantId, $this->event, (int) $this->author->id, ['kind' => $kind, 'state' => $state], $payload,
            );
            unset($plans[$this->author->id]);

            return array_keys($plans);
        };
        $both = [(int) $going->id, (int) $this->viewer->id];
        $this->assertEqualsCanonicalizing($both, $told('update', 'updated'));

        $this->setStatus('suspended');

        $this->assertSame([(int) $going->id], $told('update', 'updated'));
        $this->assertSame([(int) $going->id], $told('lifecycle', 'postponed'));
        $this->assertEqualsCanonicalizing($both, $told('lifecycle', 'cancelled'), 'not to turn up is for everyone');

        // A change to a whole series is one fact, about its first event. These two are on a later date.
        [$date, $goingLater, $interestedLater] = [$this->newEvent($this->author, ['parent_event_id' => $this->event]), $this->member(), $this->member()];
        foreach ([[$goingLater, 'going'], [$interestedLater, 'interested']] as [$person, $status]) {
            DB::table('event_rsvps')->insert(['tenant_id' => $this->testTenantId, 'event_id' => $date, 'user_id' => $person->id, 'status' => $status, 'created_at' => now()]);
        }
        $series = ['affected_recipient_user_ids' => [(int) $goingLater->id, (int) $interestedLater->id], 'metadata' => ['series' => ['affected_event_ids' => [$this->event, $date]]]];
        $this->assertEqualsCanonicalizing([(int) $going->id, (int) $goingLater->id], $told('update', 'updated', $series));

        app(EventNotificationService::class)->notifyEventUpdated($this->event, ['title' => 'New name']);
        $this->assertSame([(int) $going->id], DB::table('notifications')->where('type', 'event_update')->where('link', "/events/{$this->event}")->pluck('user_id')->map(fn ($id): int => (int) $id)->all());
    }

    public function test_a_repeating_event_is_one_row_for_staff_looking_at_the_organiser(): void
    {
        $this->newEvent($this->author, ['parent_event_id' => $this->event, 'start_time' => now()->addDays(10), 'end_time' => now()->addDays(10)->addHour()]);
        Sanctum::actingAs($this->member(['role' => 'admin']), ['*']);
        $rows = fn (): array => array_column($this->apiGet("/v2/events?user_id={$this->author->id}")->assertOk()->json('data'), 'id');
        $this->assertSame([$this->event], $rows());

        $this->setStatus('suspended');

        $this->assertSame([$this->event], $rows());
    }

    /** A manager from above acts as a 'delegate'; an unfinished or closed account is a different matter. */
    public function test_no_other_account_state_hides_anything(): void
    {
        $manager = (int) DB::table('users')->insertGetId([
            'tenant_id' => $this->testTenantId, 'name' => 'Manager', 'email' => 'o383-' . bin2hex(random_bytes(4)) . '@delegate.invalid', 'password_hash' => null,
            'role' => 'admin', 'status' => 'delegate', 'is_approved' => 1, 'onboarding_completed' => 1, 'created_at' => now(), 'updated_at' => now(),
        ]);
        $official = $this->newEvent(User::query()->findOrFail($manager));
        $this->assertTrue($this->listed('/v2/events?per_page=50', $official, $this->otherEvent), 'delegate');
        $this->assertTrue($this->listed('/v2/feed?limit=50', $official, $this->otherEvent, 'event'), 'delegate');

        foreach (['inactive', 'pending'] as $state) {
            $this->setStatus($state);
            $this->assertTrue($this->listed('/v2/events?per_page=50', $this->event, $this->otherEvent), $state);
            $this->assertTrue($this->listed('/v2/polls?per_page=50', $this->poll, $this->otherPoll), $state);
            $this->assertTrue($this->listed('/v2/feed?limit=50', $this->post, $this->otherPost, 'post'), $state);
            $this->assertTrue($this->listed('/v2/explore', $this->event, $this->otherEvent, null, 'data.upcoming_events'), $state);
        }
    }

    /** Explore and the sitemap are stored for a while; suspending must not wait for that. */
    public function test_suspending_and_reactivating_show_at_once_where_answers_are_stored(): void
    {
        $features = json_decode((string) DB::table('tenants')->where('id', $this->testTenantId)->value('features'), true) ?: [];
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['events' => true, 'public_events' => true] + $features)]);
        $admin = $this->member(['role' => 'admin']);
        $as = function (User $who): void {
            $this->app['auth']->forgetGuards();
            Sanctum::actingAs($who, ['*']);
        };
        $explore = function () use ($as): array {
            $as($this->viewer);

            return [
                $this->listed('/v2/explore', $this->event, $this->otherEvent, null, 'data.upcoming_events'),
                $this->listed('/v2/explore', $this->poll, $this->otherPoll, null, 'data.active_polls'),
                str_contains(app(SitemapService::class)->generateForTenant($this->testTenantId), "/whats-on/{$this->event}<"),
            ];
        };
        $id = $this->author->id;
        $changes = [
            [fn () => $this->apiPost("/v2/admin/users/{$id}/suspend", ['reason' => 'Test']), false],
            [fn () => $this->apiPost("/v2/admin/users/{$id}/reactivate", []), true],
            [fn () => $this->apiPost("/v2/admin/users/{$id}/ban", ['reason' => 'Test']), false],
            [fn () => $this->apiPut("/v2/admin/users/{$id}", ['status' => 'active']), true],
            [fn () => $this->apiPost('/v2/admin/users/bulk-suspend', ['user_ids' => [$id], 'reason' => 'Test']), false],
        ];
        $this->assertSame([true, true, true], $explore());
        foreach ($changes as $i => [$change, $shown]) {
            $as($admin);
            $answer = $change();
            $this->assertSame(200, $answer->status(), "change {$i}: " . $answer->getContent());
            $this->assertSame([$shown, $shown, $shown], $explore(), "after change {$i}");
        }
    }
}
