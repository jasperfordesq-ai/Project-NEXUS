<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Services\AI\Providers\OllamaProvider;
use App\Support\OutboundUrlGuard;
use GuzzleHttp\Client;
use GuzzleHttp\Exception\ConnectException;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\PreserveGlobalState;
use PHPUnit\Framework\Attributes\RunTestsInSeparateProcesses;
use PHPUnit\Framework\TestCase;

/**
 * F-693: the outbound address guard checked and pinned the host as typed,
 * while curl percent-decodes it and converts it to punycode. The pin was
 * then keyed to a name curl never asked for, and curl resolved live.
 *
 * Own process: the resolver stand-in must exist before the guard first runs,
 * and must never be defined in the process the rest of the suite uses.
 */
#[RunTestsInSeparateProcesses]
#[PreserveGlobalState(false)]
final class R3Signin01OutboundHostNormalisationTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        require_once __DIR__ . '/fixtures/outbound-guard-dns.php';
    }

    /** @return array<string, array{0: string}> */
    public static function hostsCurlRewritesToALoopbackName(): array
    {
        return [
            'percent-encoded dot' => ['http://a%2eb.evil.test:8088'],
            'ideographic full stop' => ["http://a\u{3002}b.evil.test:8088"],
            'internationalised name' => ["http://b\u{fc}cher.evil.test:8088"],
            'percent-encoded utf-8' => ['http://b%C3%BCcher.evil.test:8088'],
            'percent-encoded loopback address' => ['http://127%2e0%2e0%2e1:8088'],
            'full-width loopback address' => ["http://\u{ff11}27.0.0.1:8088"],
            'loopback address with a trailing dot' => ['http://127.0.0.1.:8088'],
        ];
    }

    #[DataProvider('hostsCurlRewritesToALoopbackName')]
    public function test_the_name_curl_will_use_is_the_name_that_is_checked(string $url): void
    {
        $this->assertFalse(OutboundUrlGuard::isSafeHttpUrl($url));
        $this->assertFalse((new OllamaProvider(['api_url' => $url]))->isConfigured());

        $this->expectException(\InvalidArgumentException::class);
        OutboundUrlGuard::curlOptionsForUrl($url);
    }

    /** @return array<string, array{0: string}> */
    public static function hostsThatStayUnusableAfterNormalising(): array
    {
        return [
            'double percent encoding' => ['http://a%252eb.evil.test/'],
            'encoded space' => ['http://a%20b.evil.test/'],
            'encoded control character' => ['http://a%0ab.evil.test/'],
            'encoded slash' => ['http://a%2fb.evil.test/'],
            'broken utf-8' => ['http://a%ffb.evil.test/'],
            'address curl would read as a number' => ['http://0x7f.1/'],
        ];
    }

    #[DataProvider('hostsThatStayUnusableAfterNormalising')]
    public function test_a_host_that_is_not_plain_after_normalising_is_refused(string $url): void
    {
        $this->assertFalse(OutboundUrlGuard::isSafeHttpUrl($url));
        $this->assertFalse(OutboundUrlGuard::isSafeBrowserUrl($url));
    }

    /** @return array<string, array{0: string, 1: string, 2: string}> */
    public static function legitimateHosts(): array
    {
        return [
            'internationalised name' => ["http://u:p@b\u{fc}cher.good.test:1/api?x=1", 'xn--bcher-kva.good.test', 'http://u:p@xn--bcher-kva.good.test:1/api?x=1'],
            'trailing dot' => ['http://plain.good.test.:1/api', 'plain.good.test', 'http://plain.good.test:1/api'],
            'upper case' => ['http://Plain.Good.test:1/api', 'plain.good.test', ''],
            'percent-encoded dot' => ['http://plain%2egood.test:1/api', 'plain.good.test', 'http://plain.good.test:1/api'],
        ];
    }

    #[DataProvider('legitimateHosts')]
    public function test_the_pin_and_the_requested_address_name_the_same_host(string $url, string $host, string $requested): void
    {
        $this->assertTrue(OutboundUrlGuard::isSafeHttpUrl($url));

        $options = OutboundUrlGuard::curlOptionsForUrl($url);
        $this->assertSame(["{$host}:1:93.184.216.34"], $options[CURLOPT_RESOLVE]);
        $this->assertArrayHasKey(CURLOPT_URL, $options);
        if ($requested !== '') {
            $this->assertSame($requested, $options[CURLOPT_URL]);
        }

        // Prove curl really uses the pin: point it at a closed local port.
        // "Refused" means the pin was used, "could not resolve" that it was not.
        $options[CURLOPT_RESOLVE] = ["{$host}:1:127.0.0.1"];
        $ch = curl_init($url);
        curl_setopt_array($ch, $options + [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 5]);
        curl_exec($ch);
        $this->assertSame(CURLE_COULDNT_CONNECT, curl_errno($ch), curl_error($ch));
    }

    public function test_guzzle_options_carry_the_pin_but_not_a_url_guzzle_manages(): void
    {
        $options = OutboundUrlGuard::httpClientOptions('http://plain.good.test:1/api');

        $this->assertSame(['plain.good.test:1:93.184.216.34'], $options['curl'][CURLOPT_RESOLVE]);
        $this->assertArrayNotHasKey(CURLOPT_URL, $options['curl']);
    }

    /**
     * Guzzle sends the host as it was typed, and curl looks a pin up by that
     * exact spelling. A pin without the trailing dot is ignored, so curl would
     * resolve live: DNS rebinding through a member's link preview.
     */
    public function test_guzzle_uses_the_pin_when_the_host_has_a_trailing_dot(): void
    {
        $url = 'http://Plain.good.test.:1/api';
        $options = OutboundUrlGuard::httpClientOptions($url);
        $this->assertSame(['plain.good.test.:1:93.184.216.34'], $options['curl'][CURLOPT_RESOLVE]);

        // Same proof as above, through Guzzle: a closed local port means pinned.
        $options['curl'][CURLOPT_RESOLVE] = str_replace('93.184.216.34', '127.0.0.1', $options['curl'][CURLOPT_RESOLVE]);
        try {
            (new Client())->get($url, $options + ['timeout' => 5]);
            $this->fail('Nothing listens on that port.');
        } catch (ConnectException $e) {
            $this->assertSame(CURLE_COULDNT_CONNECT, $e->getHandlerContext()['errno'] ?? null, $e->getMessage());
        }
    }
}
