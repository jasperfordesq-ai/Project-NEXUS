<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Enums\EventBroadcastChannel;
use App\Exceptions\EventBroadcastException;
use App\Models\User;
use App\Services\EventBroadcastChannelDispatcher;
use App\Services\NotificationDispatcher;
use App\Services\WebPushService;
use App\Support\Events\EventBroadcastRenderedMessage;
use GuzzleHttp\Exception\ConnectException;
use GuzzleHttp\Handler\MockHandler;
use GuzzleHttp\HandlerStack;
use GuzzleHttp\Psr7\Response;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Minishlink\WebPush\VAPID;
use Minishlink\WebPush\WebPush;
use Psr\Http\Message\RequestInterface;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-jobs-15 — a browser push that every push company refused must not be
 * counted as sent, and the refusal must be visible in the log.
 */
final class R3Jobs15BrowserPushReportsRefusalTest extends TestCase
{
    use DatabaseTransactions;

    /** @var list<array<string, mixed>> */
    private array $logged = [];

    public function test_a_refused_push_is_not_counted_as_sent(): void
    {
        $user = $this->memberWithBrowsers(2);

        $sent = $this->sender([new Response(403, [], 'secret body'), static fn (RequestInterface $request) => new ConnectException('no route to push.example.test/secret', $request)])
            ->sendToUser((int) $user->id, 'Private title', 'Private body');

        $this->assertFalse($sent);
        $this->assertCount(2, $this->logged);
        $this->assertSame([403, null], array_column($this->logged, 'http_status'));
        $this->assertSame(['push.example.test'], array_values(array_unique(array_column($this->logged, 'push_host'))));
        $this->assertStringNotContainsStringIgnoringCase('secret', (string) json_encode($this->logged));
        $this->assertStringNotContainsStringIgnoringCase('private', (string) json_encode($this->logged));
        $this->assertSame(2, $this->browsersOf($user));
    }

    public function test_one_accepted_push_is_enough(): void
    {
        $user = $this->memberWithBrowsers(2);

        $this->assertTrue($this->sender([new Response(500), new Response(201)])->sendToUser((int) $user->id, 't', 'b'));
        $this->assertCount(1, $this->logged);
    }

    public function test_a_browser_that_is_gone_is_removed_without_an_error(): void
    {
        $user = $this->memberWithBrowsers(1);

        $this->assertFalse($this->sender([new Response(410)])->sendToUser((int) $user->id, 't', 'b'));
        $this->assertSame(0, $this->browsersOf($user));
        $this->assertSame([], $this->logged);
    }

    /** `no_targets` reads as "the member had no phone or browser" on the Platform team page. */
    public function test_the_push_log_tells_a_refusal_from_having_no_browser(): void
    {
        $refused = $this->memberWithBrowsers(1);
        $gone = $this->memberWithBrowsers(1);

        $this->app->instance(WebPushService::class, $this->sender([new Response(403)]));
        NotificationDispatcher::deliverPush($this->testTenantId, (int) $refused->id, 'new_topic', 't', 'b', '/feed', []);
        $this->app->instance(WebPushService::class, $this->sender([new Response(410)]));
        NotificationDispatcher::deliverPush($this->testTenantId, (int) $gone->id, 'new_topic', 't', 'b', '/feed', []);

        $this->assertSame('failed', DB::table('push_log')->where('user_id', $refused->id)->value('status'));
        $this->assertSame('no_targets', DB::table('push_log')->where('user_id', $gone->id)->value('status'));
    }

    /** Organisers read this reason: "refused" is not "their phone is no longer set up". */
    public function test_an_organiser_is_told_a_refusal_from_having_no_browser(): void
    {
        $refused = $this->memberWithBrowsers(1);
        $gone = $this->memberWithBrowsers(1);
        $eventId = (int) DB::table('events')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $refused->id, 'title' => 'Walk', 'description' => 'Walk',
            'start_time' => now()->addDay(), 'end_time' => now()->addDays(2), 'created_at' => now(),
        ]);

        $this->assertSame('event_broadcast_push_provider_rejected', $this->broadcastFailure($refused, $eventId, new Response(403)));
        $this->assertSame('event_broadcast_push_destination_missing', $this->broadcastFailure($gone, $eventId, new Response(410)));
    }

    private function broadcastFailure(User $user, int $eventId, Response $answer): string
    {
        $this->app->instance(WebPushService::class, $this->sender([$answer]));
        try {
            (new EventBroadcastChannelDispatcher())->send(
                EventBroadcastChannel::Push,
                $this->testTenantId,
                $eventId,
                $user,
                new EventBroadcastRenderedMessage('t', 'b', '<p>b</p>', '/events/' . $eventId, 'event_broadcast'),
                'key-' . $user->id,
                'instant',
            );
        } catch (EventBroadcastException $e) {
            return $e->reasonCode;
        }
        $this->fail('Nothing was delivered.');
    }

    /** @param list<Response|callable> $answers */
    private function sender(array $answers): WebPushService
    {
        Log::shouldReceive('warning')->andReturnUsing(function (string $message, array $context = []): void {
            $this->logged[] = $context;
        });
        Log::shouldReceive('error', 'debug', 'info')->andReturnNull();

        return new class($answers) extends WebPushService {
            /** @param list<Response|callable> $answers */
            public function __construct(private readonly array $answers)
            {
                parent::__construct();
            }

            protected function createWebPushInstance(): ?WebPush
            {
                $keys = VAPID::createVapidKeys();

                return new WebPush(
                    ['VAPID' => ['subject' => 'mailto:test@example.test', 'publicKey' => $keys['publicKey'], 'privateKey' => $keys['privateKey']]],
                    ['requestConcurrency' => 1],
                    5,
                    ['handler' => HandlerStack::create(new MockHandler($this->answers))],
                );
            }
        };
    }

    private function memberWithBrowsers(int $count): User
    {
        $user = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active']);
        for ($i = 0; $i < $count; $i++) {
            DB::table('push_subscriptions')->insert([
                'user_id' => $user->id, 'tenant_id' => $this->testTenantId,
                'endpoint' => "https://push.example.test/secret-{$user->id}-{$i}",
                // Any valid P-256 public key serves as the browser's own.
                'p256dh_key' => VAPID::createVapidKeys()['publicKey'],
                'auth_key' => rtrim(strtr(base64_encode(random_bytes(16)), '+/', '-_'), '='),
            ]);
        }
        TenantContext::setById($this->testTenantId);

        return $user;
    }

    private function browsersOf(User $user): int
    {
        return DB::table('push_subscriptions')->where('user_id', $user->id)->count();
    }
}
