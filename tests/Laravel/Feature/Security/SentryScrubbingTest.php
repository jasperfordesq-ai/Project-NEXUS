<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security;

use App\Providers\AppServiceProvider;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Sentry\ClientBuilder;
use Sentry\Event;
use Sentry\Laravel\Http\SetRequestMiddleware;
use Sentry\SentrySdk;
use Sentry\State\HubInterface;
use Sentry\Transport\Result;
use Sentry\Transport\ResultStatus;
use Sentry\Transport\TransportInterface;
use Tests\Laravel\TestCase;

/**
 * F-649 (E-145 privacy-01) — BOTH routes into Sentry must scrub what a member typed.
 *
 * There are two Sentry hubs in this application:
 *
 *  1. the container hub built by sentry-laravel from config/sentry.php. The
 *     `sentry` log channel (config/logging.php) sends through it, and production's
 *     LOG_STACK includes that channel, so every Log::error() during a request and
 *     every reported exception reaches Sentry this way;
 *  2. the hub AppServiceProvider::initializeSentry() makes current, which
 *     Integration::handles() uses for reported exceptions.
 *
 * Before this fix only hub 2 had a before_send scrubber, and it masked only a
 * short list of TOP-LEVEL body keys. Hub 1 sent the whole body, the query string
 * and the URL unfiltered: passwords, email addresses, phone numbers, message text.
 *
 * No network: a fake DSN and an in-memory transport record what would be sent.
 */
final class SentryScrubbingTest extends TestCase
{
    private const FAKE_DSN = 'https://publickey@example.invalid/1';

    private ?HubInterface $previousCurrentHub = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->previousCurrentHub = SentrySdk::getCurrentHub();
    }

    protected function tearDown(): void
    {
        // Rebuilding the container hub or running initializeSentry() swaps the
        // process-wide current hub; never leak a fake-DSN hub into other tests.
        if ($this->previousCurrentHub !== null) {
            SentrySdk::setCurrentHub($this->previousCurrentHub);
        }
        parent::tearDown();
    }

    public function test_the_log_channel_hub_scrubs_the_request_body_query_string_and_log_context(): void
    {
        $transport = $this->recordingTransport();

        config(['sentry.dsn' => self::FAKE_DSN]);
        $this->app->extend(ClientBuilder::class, static fn (ClientBuilder $builder) => $builder->setTransport($transport));
        $this->app->forgetInstance(HubInterface::class);
        $this->app->make(HubInterface::class);

        $this->bindSignInRequest();

        $this->app['log']->forgetChannel('sentry');
        Log::channel('sentry')->error('probe log line', [
            'attempted_email' => 'context@example.invalid',
            'listing_id' => 42,
            'nested' => ['password' => 'context-nested-password'],
        ]);

        $this->assertCount(1, $transport->events, 'the sentry log channel should have produced one event');
        $this->assertEventIsScrubbed($transport->events[0]);

        $logContext = $transport->events[0]->getExtra()['log_context'] ?? [];
        $this->assertSame('[FILTERED]', $logContext['attempted_email'] ?? null);
        $this->assertSame('[FILTERED]', $logContext['nested']['password'] ?? null);
        $this->assertSame(42, $logContext['listing_id'] ?? null, 'non-personal context must survive');
    }

    public function test_the_app_initialised_hub_uses_the_same_deep_scrubber(): void
    {
        config(['services.sentry.dsn' => self::FAKE_DSN]);

        $init = new \ReflectionMethod(AppServiceProvider::class, 'initializeSentry');
        $init->invoke(new AppServiceProvider($this->app));

        $options = SentrySdk::getCurrentHub()->getClient()?->getOptions();
        $this->assertNotNull($options, 'initializeSentry() should have bound a client');

        $event = Event::createEvent();
        $event->setRequest($this->rawSignInRequestData());

        $scrubbed = ($options->getBeforeSendCallback())($event, null);
        $this->assertInstanceOf(Event::class, $scrubbed);
        $this->assertEventIsScrubbed($scrubbed);

        $transaction = Event::createTransaction();
        $transaction->setRequest($this->rawSignInRequestData());
        $scrubbedTransaction = ($options->getBeforeSendTransactionCallback())($transaction, null);
        $this->assertInstanceOf(Event::class, $scrubbedTransaction);
        $this->assertEventIsScrubbed($scrubbedTransaction);
    }

    public function test_an_outdated_call_is_not_sent_as_an_error_but_a_warning_is(): void
    {
        config(['services.sentry.dsn' => self::FAKE_DSN]);
        (new \ReflectionMethod(AppServiceProvider::class, 'initializeSentry'))->invoke(new AppServiceProvider($this->app));

        // The visitor waits for each report, and packages we cannot edit make outdated calls.
        $sent = (int) SentrySdk::getCurrentHub()->getClient()?->getOptions()->getErrorTypes();
        $this->assertSame(0, $sent & (E_DEPRECATED | E_USER_DEPRECATED));
        $this->assertSame(E_WARNING | E_NOTICE | E_ERROR | E_USER_WARNING, $sent & (E_WARNING | E_NOTICE | E_ERROR | E_USER_WARNING));
    }

    public function test_the_log_channel_hub_scrubs_transactions_too(): void
    {
        config(['sentry.dsn' => self::FAKE_DSN]);
        $options = $this->app->make(ClientBuilder::class)->getOptions();

        $transaction = Event::createTransaction();
        $transaction->setRequest($this->rawSignInRequestData());
        $scrubbed = ($options->getBeforeSendTransactionCallback())($transaction, null);

        $this->assertInstanceOf(Event::class, $scrubbed);
        $this->assertEventIsScrubbed($scrubbed);
    }

    private function assertEventIsScrubbed(Event $event): void
    {
        $request = $event->getRequest();
        $data = $request['data'] ?? null;
        $this->assertIsArray($data, 'the request body should still be attached, scrubbed');

        foreach (['email', 'password', 'phone', 'message', 'otp'] as $key) {
            $this->assertSame('[FILTERED]', $data[$key] ?? null, "body field '{$key}' must be filtered");
        }
        $this->assertSame('[FILTERED]', $data['nested']['password'] ?? null, 'nested password must be filtered');
        $this->assertSame('[FILTERED]', $data['profile']['contact']['phone_number'] ?? null, 'deeply nested phone must be filtered');
        $this->assertSame('weekly', $data['digest_frequency'] ?? null, 'non-personal body fields must survive');

        $this->assertStringNotContainsString('probe-query-token', (string) ($request['query_string'] ?? ''));
        $this->assertStringNotContainsString('probe-query-token', (string) ($request['url'] ?? ''));
        $this->assertStringNotContainsString('query@example.invalid', (string) ($request['query_string'] ?? ''));
        $this->assertStringContainsString('page=2', (string) ($request['query_string'] ?? ''));

        $flat = json_encode($event->getRequest()) ?: '';
        foreach (['probe-not-a-secret', 'probe@example.invalid', '+15550000000', 'probe message text', 'nested-probe', '123456'] as $secret) {
            $this->assertStringNotContainsString($secret, $flat, "'{$secret}' must not reach Sentry");
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function signInBody(): array
    {
        return [
            'email' => 'probe@example.invalid',
            'password' => 'probe-not-a-secret',
            'phone' => '+15550000000',
            'message' => 'probe message text',
            'otp' => '123456',
            'digest_frequency' => 'weekly',
            'nested' => ['password' => 'nested-probe'],
            'profile' => ['contact' => ['phone_number' => '+15550000000']],
        ];
    }

    /**
     * The request array shape RequestIntegration attaches to an event.
     *
     * @return array<string, mixed>
     */
    private function rawSignInRequestData(): array
    {
        return [
            'url' => 'http://localhost/api/v2/auth/login?token=probe-query-token&email=query%40example.invalid&page=2',
            'method' => 'POST',
            'query_string' => 'token=probe-query-token&email=query%40example.invalid&page=2',
            'headers' => ['Content-Type' => ['application/json']],
            'data' => $this->signInBody(),
        ];
    }

    private function bindSignInRequest(): void
    {
        $body = (string) json_encode($this->signInBody());
        $request = Request::create(
            '/api/v2/auth/login?token=probe-query-token&email=query%40example.invalid&page=2',
            'POST',
            [],
            [],
            [],
            [
                'CONTENT_TYPE' => 'application/json',
                'CONTENT_LENGTH' => (string) strlen($body),
                'HTTP_ACCEPT' => 'application/json',
            ],
            $body
        );
        $this->app->instance('request', $request);
        (new SetRequestMiddleware())->handle($request, static fn () => null);
    }

    private function recordingTransport(): TransportInterface
    {
        return new class () implements TransportInterface {
            /** @var list<Event> */
            public array $events = [];

            public function send(Event $event): Result
            {
                $this->events[] = $event;

                return new Result(ResultStatus::success(), $event);
            }

            public function close(?int $timeout = null): Result
            {
                return new Result(ResultStatus::success());
            }
        };
    }
}
