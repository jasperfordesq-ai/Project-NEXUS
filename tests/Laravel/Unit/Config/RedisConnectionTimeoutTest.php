<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Config;

use Illuminate\Redis\RedisManager;
use Tests\Laravel\TestCase;

/**
 * E-145 r2-files-01 — a stuck Redis must fail a request fast.
 *
 * Every API request needs Redis before route code runs (the global
 * `throttle:api` counter lives in the redis cache store). The `default`
 * connection had no connect or read limit, so phpredis fell back to PHP's
 * default_socket_timeout (60 s) on every read: against a Redis that accepts
 * connections but never answers, one request waited minutes and held a server
 * slot the whole time.
 *
 * The cache store, the session driver (when SESSION_DRIVER=redis), the request
 * throttles, the queue and Horizon all reach Redis through that one `default`
 * connection, so its limits are the ones that matter.
 */
class RedisConnectionTimeoutTest extends TestCase
{
    /** @var resource|null */
    private $listener = null;

    private string|false $previousSocketTimeout = false;

    protected function tearDown(): void
    {
        if (is_resource($this->listener)) {
            fclose($this->listener);
        }
        $this->listener = null;

        if ($this->previousSocketTimeout !== false) {
            ini_set('default_socket_timeout', $this->previousSocketTimeout);
        }

        foreach (['REDIS_TIMEOUT', 'REDIS_READ_TIMEOUT'] as $name) {
            putenv($name);
            unset($_ENV[$name], $_SERVER[$name]);
        }

        parent::tearDown();
    }

    public function test_default_redis_connection_has_short_connect_and_read_limits(): void
    {
        $default = config('database.redis.default');

        $this->assertIsArray($default);
        $this->assertArrayHasKey('timeout', $default, 'Redis connect timeout is not set');
        $this->assertArrayHasKey('read_timeout', $default, 'Redis read timeout is not set');

        $this->assertIsFloat($default['timeout']);
        $this->assertIsFloat($default['read_timeout']);

        // 0 means "no limit" to phpredis, so both must be positive...
        $this->assertGreaterThan(0.0, $default['timeout']);
        $this->assertGreaterThan(0.0, $default['read_timeout']);

        // ...and short: well under the 60 s socket default that caused the outage.
        $this->assertLessThanOrEqual(10.0, $default['timeout']);
        $this->assertLessThanOrEqual(10.0, $default['read_timeout']);
    }

    public function test_read_timeout_outlasts_every_blocking_queue_pop(): void
    {
        $redisConnections = config('database.redis');
        $checked = 0;

        foreach ((array) config('queue.connections') as $name => $queue) {
            if (($queue['driver'] ?? null) !== 'redis') {
                continue;
            }

            $connectionName = (string) ($queue['connection'] ?? 'default');
            $this->assertArrayHasKey(
                $connectionName,
                $redisConnections,
                "Queue connection '{$name}' points at an undefined Redis connection '{$connectionName}'"
            );

            $readTimeout = (float) ($redisConnections[$connectionName]['read_timeout'] ?? 0.0);
            $blockFor = $queue['block_for'] ?? null;

            // A blocking pop (BLPOP for block_for seconds) is a read. If it can
            // outlast the read timeout, every idle worker poll would throw.
            if ($blockFor !== null) {
                $this->assertGreaterThan(
                    (float) $blockFor,
                    $readTimeout,
                    "Queue '{$name}' blocks for {$blockFor}s but its Redis read timeout is {$readTimeout}s"
                );
            }

            $checked++;
        }

        $this->assertGreaterThan(0, $checked, 'Expected at least one redis queue connection');

        // Horizon copies the connection named in horizon.use and runs its
        // workers on the queue connection named by each supervisor.
        $this->assertArrayHasKey((string) config('horizon.use'), $redisConnections);
        foreach ((array) config('horizon.defaults') as $supervisor) {
            $queueConnection = (string) ($supervisor['connection'] ?? '');
            $this->assertSame('redis', config("queue.connections.{$queueConnection}.driver"));
        }
    }

    public function test_cache_and_throttle_paths_use_the_limited_connection(): void
    {
        $this->assertSame('default', config('cache.stores.redis.connection'));

        // An empty SESSION_CONNECTION makes the redis session driver use the
        // default connection; anything else must at least exist.
        $sessionConnection = config('session.connection');
        if ($sessionConnection !== null && $sessionConnection !== '') {
            $this->assertArrayHasKey((string) $sessionConnection, config('database.redis'));
        }
    }

    public function test_limits_are_configurable_and_ignore_values_that_mean_no_limit(): void
    {
        $this->setEnv('REDIS_TIMEOUT', '4.5');
        $this->setEnv('REDIS_READ_TIMEOUT', '7');
        $config = require config_path('database.php');
        $this->assertSame(4.5, $config['redis']['default']['timeout']);
        $this->assertSame(7.0, $config['redis']['default']['read_timeout']);

        // 0, negative and non-numeric values would mean "wait for ever" (or
        // break the connect call), so they fall back to the defaults.
        $defaults = (function (): array {
            putenv('REDIS_TIMEOUT');
            putenv('REDIS_READ_TIMEOUT');
            unset($_ENV['REDIS_TIMEOUT'], $_SERVER['REDIS_TIMEOUT'], $_ENV['REDIS_READ_TIMEOUT'], $_SERVER['REDIS_READ_TIMEOUT']);

            return (require config_path('database.php'))['redis']['default'];
        })();

        foreach (['0', '-1', 'never'] as $bad) {
            $this->setEnv('REDIS_TIMEOUT', $bad);
            $this->setEnv('REDIS_READ_TIMEOUT', $bad);
            $config = require config_path('database.php');
            $this->assertSame($defaults['timeout'], $config['redis']['default']['timeout'], "REDIS_TIMEOUT={$bad}");
            $this->assertSame($defaults['read_timeout'], $config['redis']['default']['read_timeout'], "REDIS_READ_TIMEOUT={$bad}");
        }
    }

    public function test_a_redis_that_accepts_but_never_answers_fails_within_seconds(): void
    {
        if (!extension_loaded('redis')) {
            $this->markTestSkipped('phpredis extension not loaded');
        }

        // Bound the run on the old code: with no read limit phpredis waits
        // default_socket_timeout. 20 s keeps a red run short but is far above
        // the configured limit, so it still tells the two apart.
        $this->previousSocketTimeout = ini_get('default_socket_timeout');
        ini_set('default_socket_timeout', '20');

        // A listening socket that is never accepted or read: the kernel
        // completes the TCP handshake, so connect succeeds and every reply
        // then hangs - the "stuck but still accepting connections" case.
        $listener = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);
        $this->assertNotFalse($listener, "could not open a local listener: {$errstr}");
        $this->listener = $listener;
        $address = (string) stream_socket_get_name($listener, false);
        $port = (int) substr($address, (int) strrpos($address, ':') + 1);

        $redisConfig = config('database.redis');
        $redisConfig['default']['host'] = '127.0.0.1';
        $redisConfig['default']['port'] = $port;
        $redisConfig['default']['password'] = null;
        $redisConfig['default']['database'] = 0;

        $manager = new RedisManager($this->app, 'phpredis', $redisConfig);

        $started = microtime(true);
        $failed = false;
        try {
            $manager->connection('default')->get('r2-files-01-probe');
        } catch (\Throwable $e) {
            $failed = true;
        }
        $elapsed = microtime(true) - $started;

        $this->assertTrue($failed, 'A Redis that never answers must raise an error, not return a value');

        $limit = (float) ($redisConfig['default']['timeout'] ?? 0.0)
            + (float) ($redisConfig['default']['read_timeout'] ?? 0.0)
            + 2.0;
        $this->assertLessThan(
            $limit,
            $elapsed,
            sprintf('A stuck Redis held the caller for %.1fs (limit %.1fs)', $elapsed, $limit)
        );
    }

    private function setEnv(string $name, string $value): void
    {
        putenv("{$name}={$value}");
        $_ENV[$name] = $value;
        $_SERVER[$name] = $value;
    }
}
