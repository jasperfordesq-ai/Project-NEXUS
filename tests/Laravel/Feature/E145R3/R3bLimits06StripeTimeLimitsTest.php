<?php

// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Services\StripeService;
use Stripe\ApiRequestor;
use Stripe\Exception\ApiConnectionException;
use Stripe\HttpClient\ClientInterface;
use Stripe\HttpClient\CurlClient;
use Tests\Laravel\TestCase;

/**
 * E-145 r3b-limits-06 — a page that waits for Stripe gives up in seconds, but
 * only for calls that can be repeated without moving money twice.
 *
 * Every request here goes to this container, never to Stripe.
 */
final class R3bLimits06StripeTimeLimitsTest extends TestCase
{
    private const KEYED = ['Idempotency-Key: market-order-2-1'];

    protected function setUp(): void
    {
        parent::setUp();
        ApiRequestor::setHttpClient(null);
        config([
            'services.stripe.secret' => 'sk_test_local_only',
            'services.stripe.connect_timeout' => 5,
            'services.stripe.timeout' => 20,
        ]);
        $this->runningInConsole(false);
    }

    protected function tearDown(): void
    {
        ApiRequestor::setHttpClient(null);
        $this->runningInConsole(true);
        parent::tearDown();
    }

    public function test_a_silent_stripe_ends_the_wait_at_the_limit(): void
    {
        config(['services.stripe.timeout' => 1]);
        $server = stream_socket_server('tcp://127.0.0.1:0');
        $this->assertNotFalse($server);
        $address = 'http://' . stream_socket_get_name($server, false);
        StripeService::client();

        $started = microtime(true);
        try {
            ApiRequestor::httpClient()->request('post', $address . '/v1/customers', [], [], false);
            $this->fail('A silent server cannot have answered.');
        } catch (ApiConnectionException) {
            $this->assertLessThan(10, microtime(true) - $started);
        } finally {
            fclose($server);
        }
    }

    /** @dataProvider pageCalls */
    public function test_limits_for_a_page(string $method, string $path, array $headers, array $params, bool $short): void
    {
        $this->assertSame($short ? [5, 20] : [30, 80], $this->limitsAfter($method, $path, $headers, $params));
    }

    /** @return array<string,array{string,string,array<int,string>,array<string,mixed>,bool}> */
    public static function pageCalls(): array
    {
        return [
            'reading' => ['get', '/v1/accounts/acct_1', [], [], true],
            'a refund with a key' => ['post', '/v1/refunds', self::KEYED, [], true],
            'a customer' => ['post', '/v1/customers', [], [], true],
            'an unpaid payment' => ['post', '/v1/payment_intents', [], [], true],
            'a payment page' => ['post', '/v1/checkout/sessions', [], [], true],
            'closing a payment page' => ['post', '/v1/checkout/sessions/cs_1/expire', [], [], true],
            'a refund without a key' => ['post', '/v1/refunds', [], [], false],
            'a payout without a key' => ['post', '/v1/transfers', [], [], false],
            'a payment charged at once' => ['post', '/v1/payment_intents', [], ['confirm' => true], false],
            'a plan change without a key' => ['post', '/v1/subscriptions/sub_1', [], [], false],
        ];
    }

    public function test_a_page_limit_does_not_leak_into_the_next_call(): void
    {
        $this->assertSame([5, 20], $this->limitsAfter('get', '/v1/customers', []));
        $this->assertSame([30, 80], $this->limitsAfter('post', '/v1/transfers', []));
    }

    /** An empty STRIPE_TIMEOUT reads as 0, and 0 means "wait for ever" to curl. */
    public function test_an_empty_setting_does_not_remove_the_limit(): void
    {
        config(['services.stripe.connect_timeout' => 0, 'services.stripe.timeout' => 0]);

        $this->assertSame([5, 20], $this->limitsAfter('get', '/v1/customers', []));
    }

    public function test_commands_and_jobs_keep_the_long_limit(): void
    {
        $this->runningInConsole(true);

        $this->assertSame([30, 80], $this->limitsAfter('get', '/v1/customers', []));
        $this->assertSame([30, 80], $this->limitsAfter('post', '/v1/refunds', self::KEYED));
    }

    public function test_a_replaced_http_client_is_left_in_place(): void
    {
        $fake = $this->createMock(ClientInterface::class);
        ApiRequestor::setHttpClient($fake);

        StripeService::client();

        $this->assertSame($fake, ApiRequestor::httpClient());
    }

    /**
     * Makes the call against a closed local port and reads the limits it used.
     *
     * @return array{int,int} connect, total
     */
    private function limitsAfter(string $method, string $path, array $headers, array $params = []): array
    {
        StripeService::client();
        $http = ApiRequestor::httpClient();
        $this->assertInstanceOf(CurlClient::class, $http);
        try {
            $http->request($method, 'http://127.0.0.1:1' . $path, $headers, $params, false);
            $this->fail('Nothing listens on port 1.');
        } catch (ApiConnectionException) {
            return [$http->getConnectTimeout(), $http->getTimeout()];
        }
    }

    private function runningInConsole(bool $value): void
    {
        (new \ReflectionProperty($this->app, 'isRunningInConsole'))->setValue($this->app, $value);
    }
}
