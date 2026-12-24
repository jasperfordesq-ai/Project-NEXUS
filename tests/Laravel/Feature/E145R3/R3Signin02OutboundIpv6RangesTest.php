<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Support\OutboundUrlGuard;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

/**
 * O-178 / r3-signin-02: IPv6 forms that carry or stand for an internal address,
 * or that are not globally routable at all, must not read as public.
 */
final class R3Signin02OutboundIpv6RangesTest extends TestCase
{
    /** @return array<string, array{0: string}> */
    public static function nonPublicAddresses(): array
    {
        return [
            '6to4 of loopback' => ['2002:7f00:1::'],
            '6to4 of the metadata address' => ['2002:a9fe:a9fe::'],
            'NAT64 local-use prefix' => ['64:ff9b:1::7f00:1'],
            'Teredo' => ['2001:0:7f00:1::'],
            'multicast, link scope' => ['ff02::1'],
            'multicast, global scope' => ['ff0e::1'],
            'deprecated site-local' => ['fec0::1'],
            'discard-only' => ['100::1'],
            'benchmarking' => ['2001:2::1'],
            'a retired block (ORCHID)' => ['2001:10::1'],
            'the end of that block' => ['2001:1f:ffff::1'],
            'documentation' => ['2001:db8::1'],
            'newer documentation range' => ['3fff::1'],
        ];
    }

    #[DataProvider('nonPublicAddresses')]
    public function test_non_public_ipv6_forms_are_refused(string $ip): void
    {
        $this->assertTrue(OutboundUrlGuard::isBlockedIp($ip));
        $this->assertFalse(OutboundUrlGuard::isSafeHttpUrl("http://[{$ip}]/"));
        $this->assertFalse(OutboundUrlGuard::isSafeBrowserUrl("http://[{$ip}]/"));
        $this->assertSame([], OutboundUrlGuard::publicAddressesForHost($ip));
    }

    /** @return array<string, array{0: string}> */
    public static function publicAddresses(): array
    {
        return [
            'Cloudflare' => ['2606:4700:4700::1111'],
            'Google' => ['2001:4860:4860::8888'],
            'Azure' => ['2603:1030:20e:3::23c'],
            'RIPE region' => ['2a00:1450:4009:81f::200e'],
            'NAT64 well-known prefix with a public address' => ['64:ff9b::808:808'],
        ];
    }

    #[DataProvider('publicAddresses')]
    public function test_public_ipv6_addresses_stay_allowed(string $ip): void
    {
        $this->assertFalse(OutboundUrlGuard::isBlockedIp($ip));
        $this->assertTrue(OutboundUrlGuard::isSafeHttpUrl("https://[{$ip}]/", requireHttps: true));
    }
}
