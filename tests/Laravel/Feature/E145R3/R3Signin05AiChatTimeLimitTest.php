<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Services\AI\Providers\BaseProvider;
use Tests\Laravel\TestCase;

/**
 * E-145 r3-signin-05 — an AI company that accepts the connection and then says
 * nothing held a page request, and a web worker, for two minutes. Background
 * work keeps the longer limit.
 */
final class R3Signin05AiChatTimeLimitTest extends TestCase
{
    public function test_a_silent_ai_company_releases_the_page_request(): void
    {
        // Accepts the connection in its backlog and never answers.
        $silent = stream_socket_server('tcp://127.0.0.1:0');
        $this->assertNotFalse($silent);
        config(['services.ai.request_timeout' => 1]);
        $this->setConsole(false);
        $started = microtime(true);

        try {
            $this->provider('http://' . stream_socket_get_name($silent, false))->chat([]);
            $this->fail('The silent service cannot have answered');
        } catch (\Exception $e) {
            $this->assertStringContainsString('timed out', $e->getMessage());
        } finally {
            fclose($silent);
        }

        $this->assertLessThan(10, microtime(true) - $started);
    }

    /** @dataProvider limits */
    public function test_the_limit_in_force(bool $console, mixed $configured, int $expected): void
    {
        if ($configured !== null) {
            config(['services.ai.request_timeout' => $configured]);
        }
        $this->setConsole($console);

        $this->assertSame($expected, $this->provider('')->limit());
    }

    /** @return array<string, array{0: bool, 1: mixed, 2: int}> */
    public static function limits(): array
    {
        return [
            'a page request' => [false, null, 60],
            'a page request, chosen by the host' => [false, 30, 30],
            // To cURL, 0 means "no limit at all".
            'never unlimited' => [false, 0, 1],
            'never longer than before' => [false, 900, 120],
            'a worker or command' => [true, 30, 120],
        ];
    }

    private function provider(string $url): BaseProvider
    {
        return new class(['api_url' => $url]) extends BaseProvider {
            public function limit(): int
            {
                return $this->requestTimeoutSeconds();
            }

            public function chat(array $messages, array $options = []): array
            {
                return $this->request('chat', ['messages' => $messages]);
            }

            public function streamChat(array $messages, callable $onChunk, array $options = []): void
            {
            }

            public function getName(): string
            {
                return 'test';
            }

            public function getId(): string
            {
                return 'test';
            }
        };
    }

    private function setConsole(bool $console): void
    {
        (new \ReflectionProperty($this->app, 'isRunningInConsole'))->setValue($this->app, $console);
    }
}
