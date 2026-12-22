<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\BadgeCollection;
use App\Models\User;
use App\Services\BadgeCollectionService;
use App\Services\CommentService;
use App\Services\EmailDispatchService;
use App\Services\GamificationEmailService;
use App\Services\GamificationService;
use App\Services\NotificationDispatcher;
use App\Services\PusherService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Laravel\Sanctum\Sanctum;
use Pusher\Pusher;
use Tests\Laravel\TestCase;

/**
 * E-145 r3b-limits-01 — a live update, an email or a push must never be sent
 * while the action's own database transaction is still open: if the provider
 * goes silent, everyone who needs the same rows waits too.
 *
 * Every outside call is replaced by a recorder that notes the transaction level
 * at the moment it is called. The test's own transaction is the baseline.
 */
final class NoOutsideCallInsideTransactionTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<array{what: string, level: int, tenant: int|null, locale: string}> */
    private static array $calls = [];

    private int $baseline = 0;

    protected function setUp(): void
    {
        parent::setUp();
        self::$calls = [];
        $this->baseline = DB::transactionLevel();

        $pusher = new class('k', 's', '1', ['cluster' => 'eu']) extends Pusher {
            public function trigger($channels, string $event, $data, array $params = [], bool $already_encoded = false): object
            {
                NoOutsideCallInsideTransactionTest::note("live:{$event}");
                return (object) [];
            }
        };
        (new \ReflectionProperty(PusherService::class, 'instance'))->setValue(null, $pusher);

        $this->app->instance(EmailDispatchService::class, new class extends EmailDispatchService {
            public function __construct()
            {
            }

            public function send(string $to, string $subject, string $body, array $options = []): bool
            {
                NoOutsideCallInsideTransactionTest::note("email:{$to}");
                return true;
            }
        });

        $milestones = \Mockery::mock(GamificationEmailService::class);
        $milestones->shouldReceive('sendMilestoneEmail')->andReturnUsing(
            static function (int $userId, string $type): bool {
                NoOutsideCallInsideTransactionTest::note("milestone:{$type}");
                return true;
            },
        );
        $this->app->instance(GamificationEmailService::class, $milestones);

        Http::fake(function () {
            NoOutsideCallInsideTransactionTest::note('push');
            return Http::response(['data' => ['status' => 'error', 'message' => 'test']], 200);
        });
    }

    protected function tearDown(): void
    {
        (new \ReflectionProperty(PusherService::class, 'instance'))->setValue(null, null);
        parent::tearDown();
    }

    public static function note(string $what): void
    {
        self::$calls[] = [
            'what' => $what,
            'level' => DB::transactionLevel(),
            'tenant' => TenantContext::currentId(),
            'locale' => app()->getLocale(),
        ];
    }

    public function test_voting_in_a_poll(): void
    {
        $voter = $this->member();
        [$poll, $option] = $this->poll('standard');
        Sanctum::actingAs($voter, ['*']);

        $this->apiPost("/v2/polls/{$poll}/vote", ['option_id' => $option])->assertSuccessful();

        $this->assertSent('live:xp-gained');
        $this->assertNothingWasSentInsideATransaction();
    }

    public function test_ranking_a_poll(): void
    {
        $voter = $this->member();
        [$poll, $option] = $this->poll('ranked');
        Sanctum::actingAs($voter, ['*']);

        $this->apiPost("/v2/polls/{$poll}/rank", ['rankings' => [['option_id' => $option, 'rank' => 1]]])->assertSuccessful();

        $this->assertSent('live:xp-gained');
        $this->assertNothingWasSentInsideATransaction();
    }

    public function test_completing_a_goal(): void
    {
        $member = $this->member();
        $goal = DB::table('goals')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'title' => 'g', 'status' => 'active', 'target_value' => 1,
        ]);
        Sanctum::actingAs($member, ['*']);

        $this->apiPost("/v2/goals/{$goal}/complete", [])->assertSuccessful();

        $this->assertSent('live:xp-gained');
        $this->assertNothingWasSentInsideATransaction();
    }

    public function test_a_level_up_and_its_badge_inside_a_callers_transaction(): void
    {
        $member = $this->member(['xp' => 0, 'level' => 1]);
        $this->phone($member);

        DB::transaction(static fn () => GamificationService::awardXP(
            (int) $member->id, GamificationService::LEVEL_THRESHOLDS[5], 'e145r3_test', 'test',
        ));

        foreach (['live:xp-gained', 'live:level-up', 'live:badge-earned', 'milestone:level_up', 'milestone:badge_earned', 'push'] as $expected) {
            $this->assertSent($expected);
        }
        $this->assertNothingWasSentInsideATransaction();
    }

    public function test_completing_a_badge_collection(): void
    {
        $member = $this->member();
        $collection = (new BadgeCollection())->forceFill([
            'id' => 1, 'name' => 'c', 'icon' => 'x', 'bonus_xp' => 5, 'bonus_badge_key' => null,
        ]);
        $id = DB::table('badge_collections')->insertGetId([
            'tenant_id' => $this->testTenantId, 'collection_key' => 'e145r3', 'name' => 'c', 'bonus_xp' => 5,
        ]);
        $collection->id = $id;

        (new \ReflectionMethod(BadgeCollectionService::class, 'awardCollectionCompletion'))
            ->invoke(null, (int) $member->id, $collection);

        $this->assertSent('live:xp-gained');
        $this->assertNothingWasSentInsideATransaction();
    }

    public function test_commenting_replying_and_mentioning(): void
    {
        $owner = $this->member();
        $author = $this->member(['preferred_language' => 'de']);
        $mentioned = $this->member(['username' => 'e145r3mention']);
        $this->phone($mentioned);
        $post = $this->feedPost($owner);

        $service = app(CommentService::class);
        $first = $service->create('post', $post, (int) $author->id, $this->testTenantId, ['content' => 'hello @e145r3mention']);
        $this->assertSent('email:' . $owner->email);
        $this->assertSent('push');

        self::$calls = array_values(array_filter(self::$calls, fn (array $c): bool => $c['level'] !== $this->baseline));
        $service->create('post', $post, (int) $owner->id, $this->testTenantId, ['content' => 'thanks', 'parent_id' => $first->id]);
        $this->assertSent('email:' . $author->email);
        $this->assertNothingWasSentInsideATransaction();
    }

    public function test_the_older_comment_route_mentions_after_commit(): void
    {
        $owner = $this->member();
        $mentioned = $this->member(['username' => 'e145r3older']);
        $post = $this->feedPost($owner);

        $result = CommentService::addComment((int) $owner->id, $this->testTenantId, 'post', $post, 'hello @e145r3older');

        $this->assertTrue($result['success']);
        $this->assertSent('email:' . $mentioned->email);
        $this->assertNothingWasSentInsideATransaction();
    }

    public function test_an_action_that_is_rolled_back_sends_nothing(): void
    {
        $owner = $this->member();
        $author = $this->member(['xp' => 0, 'level' => 1]);
        $this->phone($author);
        $post = $this->feedPost($owner);

        try {
            DB::transaction(function () use ($author, $post): void {
                GamificationService::awardXP((int) $author->id, GamificationService::LEVEL_THRESHOLDS[5], 'e145r3_test', 'test');
                app(CommentService::class)->create('post', $post, (int) $author->id, $this->testTenantId, ['content' => 'hello']);
                throw new \DomainException('the caller changed its mind');
            });
        } catch (\DomainException) {
        }

        $this->assertSame([], self::$calls);

        // And the member's next, real push of the same kind is not swallowed as a repeat.
        NotificationDispatcher::fanOutPush((int) $author->id, 'achievement', 'x', '/achievements');
        $this->assertSent('push');
    }

    public function test_the_community_and_language_of_the_action_are_kept(): void
    {
        $member = $this->member();
        DB::transaction(function () use ($member): void {
            app()->setLocale('ga');
            TenantContext::runForTenant($this->testTenantId, static fn () => GamificationService::awardXP((int) $member->id, 1, 'e145r3_test'));
            app()->setLocale('en');
            TenantContext::reset();
        });

        $sent = $this->sent('live:xp-gained');
        $this->assertSame($this->testTenantId, $sent[0]['tenant']);
        $this->assertSame('ga', $sent[0]['locale']);
        $this->assertSame('en', app()->getLocale());
    }

    /** @return list<array{what: string, level: int, tenant: int|null, locale: string}> */
    private function sent(string $what): array
    {
        return array_values(array_filter(self::$calls, static fn (array $c): bool => $c['what'] === $what));
    }

    private function assertSent(string $what): void
    {
        $this->assertNotSame([], $this->sent($what), "{$what} was not sent; got " . json_encode(array_column(self::$calls, 'what')));
    }

    private function assertNothingWasSentInsideATransaction(): void
    {
        $inside = array_filter(self::$calls, fn (array $c): bool => $c['level'] > $this->baseline);
        $this->assertSame([], array_values(array_unique(array_column($inside, 'what'))), 'Sent while a transaction was open');
    }

    /** @param array<string, mixed> $attributes */
    private function member(array $attributes = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create($attributes + ['status' => 'active', 'is_approved' => true]);
    }

    private function phone(User $user): void
    {
        DB::table('fcm_device_tokens')->insert([
            'user_id' => $user->id, 'tenant_id' => $this->testTenantId,
            'token' => 'ExponentPushToken[e145r3-' . $user->id . ']', 'platform' => 'ios',
            'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    private function feedPost(User $owner): int
    {
        return DB::table('feed_posts')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $owner->id, 'content' => 'hello', 'created_at' => now(),
        ]);
    }

    /** @return array{0: int, 1: int} */
    private function poll(string $type): array
    {
        $poll = DB::table('polls')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $this->member()->id, 'question' => 'q',
            'is_active' => 1, 'poll_type' => $type, 'created_at' => now(),
        ]);
        $option = DB::table('poll_options')->insertGetId(['tenant_id' => $this->testTenantId, 'poll_id' => $poll, 'label' => 'x']);

        return [$poll, $option];
    }
}
