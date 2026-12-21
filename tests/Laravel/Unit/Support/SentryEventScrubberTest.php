<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Support;

use App\Support\Sentry\SentryEventScrubber;
use PHPUnit\Framework\TestCase;
use Sentry\Breadcrumb;
use Sentry\Event;

/**
 * F-649 (E-145 privacy-01): the shared Sentry scrubber, case by case.
 *
 * The end-to-end proof that both hubs use it is
 * tests/Laravel/Feature/Security/SentryScrubbingTest.php. This file pins the
 * edge cases: what counts as a sensitive key, header shapes, raw bodies,
 * breadcrumbs and contexts — and, as importantly, what must NOT be scrubbed.
 */
final class SentryEventScrubberTest extends TestCase
{
    /**
     * @return array<string, array{0: string}>
     */
    public static function sensitiveKeys(): array
    {
        return [
            'password' => ['password'],
            'password_confirmation' => ['password_confirmation'],
            'current_password' => ['current_password'],
            'camelCase new password' => ['newPassword'],
            'token' => ['token'],
            'laravel csrf field' => ['_token'],
            'refresh token' => ['refresh_token'],
            'client secret' => ['client_secret'],
            'api key' => ['api_key'],
            'code' => ['code'],
            'otp' => ['otp'],
            'email' => ['email'],
            'contact email' => ['contact_email'],
            'camelCase email address' => ['emailAddress'],
            'phone' => ['phone'],
            'phone number' => ['phone_number'],
            'message' => ['message'],
            'body' => ['body'],
            'authorization header' => ['Authorization'],
            'cookie header' => ['Cookie'],
            'set-cookie header' => ['Set-Cookie'],
            'csrf header' => ['X-CSRF-TOKEN'],
            'cloudflare origin secret header (F-248)' => ['X-Nexus-Origin-Secret'],
            'first name' => ['first_name'],
            'last name' => ['lastName'],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('sensitiveKeys')]
    public function test_sensitive_keys_are_recognised(string $key): void
    {
        $this->assertTrue(SentryEventScrubber::isSensitiveKey($key), "'{$key}' should be sensitive");
    }

    /**
     * @return array<string, array{0: string}>
     */
    public static function ordinaryKeys(): array
    {
        return [
            'listing id' => ['listing_id'],
            'postal code is not a one-time code' => ['postal_code'],
            'currency code' => ['currency_code'],
            'content type header' => ['Content-Type'],
            'content length header' => ['Content-Length'],
            'user agent header' => ['User-Agent'],
            'page' => ['page'],
            'tenant slug' => ['tenant_slug'],
            'ip address is not a postal address' => ['ip_address'],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('ordinaryKeys')]
    public function test_ordinary_keys_are_left_alone(string $key): void
    {
        $this->assertFalse(SentryEventScrubber::isSensitiveKey($key), "'{$key}' should not be scrubbed");
    }

    public function test_query_strings_keep_names_and_ordinary_values(): void
    {
        $this->assertSame(
            'token=[FILTERED]&page=2&user%5Bemail%5D=[FILTERED]&sort=name',
            SentryEventScrubber::scrubQueryString('token=abc&page=2&user%5Bemail%5D=a%40b.c&sort=name')
        );
        $this->assertSame('', SentryEventScrubber::scrubQueryString(''));
        $this->assertSame('flag&code=[FILTERED]', SentryEventScrubber::scrubQueryString('flag&code=999'));
    }

    public function test_urls_are_scrubbed_in_the_query_part_only(): void
    {
        $this->assertSame(
            'https://example.invalid/reset?token=[FILTERED]&lang=fr#top',
            SentryEventScrubber::scrubUrl('https://example.invalid/reset?token=abc&lang=fr#top')
        );
        $this->assertSame('https://example.invalid/a/b', SentryEventScrubber::scrubUrl('https://example.invalid/a/b'));
    }

    public function test_headers_keep_their_list_shape_and_referer_queries_are_scrubbed(): void
    {
        $event = Event::createEvent();
        $event->setRequest([
            'url' => 'http://localhost/x',
            'method' => 'GET',
            'headers' => [
                'Authorization' => ['Bearer live-bearer'],
                'X-Nexus-Origin-Secret' => ['origin-secret-value'],
                'Accept' => ['application/json'],
                'Referer' => ['https://app.example.invalid/reset-password?token=referer-token&step=2'],
            ],
        ]);

        $headers = SentryEventScrubber::scrub($event)->getRequest()['headers'];

        $this->assertSame(['[FILTERED]'], $headers['Authorization']);
        $this->assertSame(['[FILTERED]'], $headers['X-Nexus-Origin-Secret']);
        $this->assertSame(['application/json'], $headers['Accept']);
        $this->assertSame(['https://app.example.invalid/reset-password?token=[FILTERED]&step=2'], $headers['Referer']);
    }

    public function test_a_raw_json_body_is_parsed_and_scrubbed_and_other_raw_bodies_are_withheld(): void
    {
        $json = Event::createEvent();
        $json->setRequest(['url' => 'http://localhost/x', 'data' => '{"email":"a@b.c","listing_id":7}']);
        $this->assertSame(
            ['email' => '[FILTERED]', 'listing_id' => 7],
            SentryEventScrubber::scrub($json)->getRequest()['data']
        );

        $raw = Event::createEvent();
        $raw->setRequest(['url' => 'http://localhost/x', 'data' => 'password=hunter2&email=a@b.c']);
        $this->assertSame('[FILTERED]', SentryEventScrubber::scrub($raw)->getRequest()['data']);
    }

    public function test_cookies_are_masked_whole(): void
    {
        $event = Event::createEvent();
        $event->setRequest(['url' => 'http://localhost/x', 'cookies' => ['nexus_session' => 'abc', 'theme' => 'dark']]);

        $this->assertSame(
            ['nexus_session' => '[FILTERED]', 'theme' => '[FILTERED]'],
            SentryEventScrubber::scrub($event)->getRequest()['cookies']
        );
    }

    public function test_extra_contexts_and_breadcrumb_metadata_are_scrubbed_at_depth(): void
    {
        $event = Event::createEvent();
        $row = new \stdClass();
        $row->email = 'row@example.invalid';
        $row->id = 5;
        $event->setExtra([
            'log_context' => ['member' => ['phone' => '+15550000000', 'id' => 9], 'row' => $row],
        ]);
        $event->setContext('exception', ['payload' => ['body' => 'message text', 'status' => 422]]);
        $event->setBreadcrumb([
            new Breadcrumb(Breadcrumb::LEVEL_INFO, Breadcrumb::TYPE_DEFAULT, 'log', 'login attempt', [
                'attempted_email' => 'crumb@example.invalid',
                'url' => 'https://api.example.invalid/x?otp=111222',
            ]),
            new Breadcrumb(Breadcrumb::LEVEL_INFO, Breadcrumb::TYPE_DEFAULT, 'query', 'select 1'),
        ]);

        $scrubbed = SentryEventScrubber::scrub($event);

        $context = $scrubbed->getExtra()['log_context'];
        $this->assertSame('[FILTERED]', $context['member']['phone']);
        $this->assertSame(9, $context['member']['id']);
        $this->assertSame(['email' => '[FILTERED]', 'id' => 5], $context['row']);

        $this->assertSame(
            ['body' => '[FILTERED]', 'status' => 422],
            $scrubbed->getContexts()['exception']['payload']
        );

        $crumbs = $scrubbed->getBreadcrumbs();
        $this->assertCount(2, $crumbs);
        $this->assertSame('login attempt', $crumbs[0]->getMessage());
        $this->assertSame('[FILTERED]', $crumbs[0]->getMetadata()['attempted_email']);
        $this->assertSame('https://api.example.invalid/x?otp=[FILTERED]', $crumbs[0]->getMetadata()['url']);
        $this->assertSame('select 1', $crumbs[1]->getMessage());
    }

    public function test_the_event_is_never_dropped(): void
    {
        $event = Event::createEvent();
        $this->assertSame($event, SentryEventScrubber::beforeSend($event));
        $this->assertSame($event, SentryEventScrubber::beforeSendTransaction($event));
    }
}
