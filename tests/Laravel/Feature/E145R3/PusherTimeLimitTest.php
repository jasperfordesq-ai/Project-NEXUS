<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Services\FederationRealtimeService;
use App\Services\PusherService;
use App\Services\RealtimeService;
use Illuminate\Broadcasting\BroadcastException;
use Illuminate\Support\Facades\Broadcast;
use Illuminate\Support\Facades\Cache;
use Pusher\ApiErrorException;
use Pusher\Pusher;
use Tests\Laravel\TestCase;

/**
 * E-145 r3b-limits-03 — a live-update provider that accepts the connection and
 * then says nothing must not hold a member's request for 30 seconds.
 */
final class PusherTimeLimitTest extends TestCase
{
    /** @var resource|null A socket that accepts connections and never answers. */
    private $silent = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->forgetClients();
        Cache::flush();
    }

    protected function tearDown(): void
    {
        $this->forgetClients();
        if (is_resource($this->silent)) {
            fclose($this->silent);
        }
        parent::tearDown();
    }

    public function test_the_broadcasting_connection_carries_short_limits(): void
    {
        $options = config('broadcasting.connections.pusher.client_options');

        $this->assertGreaterThan(0, $options['connect_timeout'] ?? 0);
        $this->assertLessThanOrEqual(2, $options['connect_timeout']);
        $this->assertGreaterThan(0, $options['timeout'] ?? 0);
        $this->assertLessThanOrEqual(3, $options['timeout']);
    }

    public function test_every_sender_gives_up_quickly_when_pusher_is_silent(): void
    {
        $this->pointPusherAtASilentListener();

        $senders = [
            'PusherService' => static fn (): bool => PusherService::trigger('c', 'e', []),
            'RealtimeService' => static fn (): bool => (new RealtimeService())->broadcast('c', 'e', []),
            'FederationRealtimeService' => static fn (): bool => FederationRealtimeService::broadcastTyping(1, 2, 3, 4),
            'broadcast connection' => static function (): bool {
                try {
                    Broadcast::connection('pusher')->broadcast(['c'], 'e', []);
                    return true;
                } catch (BroadcastException) {
                    return false;
                }
            },
        ];

        foreach ($senders as $name => $send) {
            Cache::flush(); // each sender is measured on its own, not saved by the breaker
            $started = microtime(true);
            $this->assertFalse($send(), $name);
            $this->assertLessThan(5.0, microtime(true) - $started, "{$name} waited too long");
        }
    }

    public function test_after_a_silent_call_the_next_calls_are_skipped_for_a_short_while(): void
    {
        $this->pointPusherAtASilentListener();
        PusherService::trigger('c', 'e', []);

        $started = microtime(true);
        $this->assertFalse(PusherService::trigger('c', 'e', []));
        $this->assertFalse((new RealtimeService())->broadcast('c', 'e', []));
        $this->assertFalse(FederationRealtimeService::broadcastTyping(1, 2, 3, 4));
        $this->assertLessThan(0.5, microtime(true) - $started);

        $this->travel(5)->minutes();
        $pusher = $this->answeringPusher();
        $this->assertTrue(PusherService::trigger('c', 'e', []));
        $this->assertSame(1, $pusher->calls);
    }

    public function test_a_refused_event_does_not_pause_the_others(): void
    {
        $pusher = $this->answeringPusher(new ApiErrorException('payload too large', 413));
        $this->assertFalse(PusherService::trigger('c', 'e', []));
        $this->assertFalse(PusherService::trigger('c', 'e', []));
        $this->assertSame(2, $pusher->calls);
    }

    private function pointPusherAtASilentListener(): void
    {
        $this->silent = stream_socket_server('tcp://127.0.0.1:0');
        $this->assertIsResource($this->silent);
        $port = (int) substr((string) strrchr((string) stream_socket_get_name($this->silent, false), ':'), 1);

        config([
            'broadcasting.connections.pusher.key' => 'k',
            'broadcasting.connections.pusher.secret' => 's',
            'broadcasting.connections.pusher.app_id' => '1',
            'broadcasting.connections.pusher.options' => array_merge(
                config('broadcasting.connections.pusher.options'),
                ['cluster' => 'eu', 'host' => '127.0.0.1', 'port' => $port, 'scheme' => 'http', 'useTLS' => false],
            ),
        ]);
    }

    private function answeringPusher(?\Throwable $error = null): object
    {
        $pusher = new class('k', 's', '1', ['cluster' => 'eu']) extends Pusher {
            public int $calls = 0;
            public ?\Throwable $error = null;

            public function trigger($channels, string $event, $data, array $params = [], bool $already_encoded = false): object
            {
                $this->calls++;
                if ($this->error !== null) {
                    throw $this->error;
                }
                return (object) [];
            }
        };
        $pusher->error = $error;
        (new \ReflectionProperty(PusherService::class, 'instance'))->setValue(null, $pusher);

        return $pusher;
    }

    private function forgetClients(): void
    {
        (new \ReflectionProperty(PusherService::class, 'instance'))->setValue(null, null);
        (new \ReflectionProperty(FederationRealtimeService::class, 'pusherInstance'))->setValue(null, null);
    }
}
