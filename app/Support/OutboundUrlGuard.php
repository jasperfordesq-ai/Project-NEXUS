<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Support;

final class OutboundUrlGuard
{
    /**
     * Non-public IPv4 ranges that FILTER_FLAG_NO_PRIV_RANGE | NO_RES_RANGE do
     * not refuse (F-257): the Azure platform service address (WireServer,
     * platform DNS, host agent), shared/CGNAT space, IETF protocol
     * assignments, the benchmarking range and multicast.
     *
     * @var list<string>
     */
    private const EXTRA_BLOCKED_IPV4_CIDRS = [
        '168.63.129.16/32',
        '100.64.0.0/10',
        '192.0.0.0/24',
        '198.18.0.0/15',
        '224.0.0.0/4',
    ];

    /**
     * Ranges inside global unicast (2000::/3) that are not ordinary public
     * hosts (O-178): Teredo, benchmarking, ORCHID, documentation and 6to4. Teredo
     * and 6to4 carry an IPv4 address, so they can stand for an internal one. PHP
     * itself stopped refusing the retired ORCHID block in 8.3.17.
     *
     * @var list<string>
     */
    private const BLOCKED_IPV6_CIDRS = [
        '2001::/32',
        '2001:2::/48',
        '2001:10::/28',
        '2001:db8::/32',
        '2002::/16',
        '3fff::/20',
    ];

    /**
     * Validate an outbound HTTP(S) URL before server-side fetch/callback use.
     */
    public static function isSafeHttpUrl(string $url, bool $requireHttps = false): bool
    {
        $parts = parse_url(trim($url));
        if (!is_array($parts)) {
            return false;
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $host = self::normalizeHost((string) ($parts['host'] ?? ''));

        if ($host === '' || !in_array($scheme, ['http', 'https'], true)) {
            return false;
        }

        if ($requireHttps && $scheme !== 'https') {
            return false;
        }

        if (self::isBlockedLocalName($host)) {
            return false;
        }

        $ips = self::resolveHost($host);
        if ($ips === []) {
            return false;
        }

        foreach ($ips as $ip) {
            if (!self::isPublicIp($ip)) {
                return false;
            }
        }

        return true;
    }

    public static function assertSafeHttpUrl(string $url, bool $requireHttps = false, string $message = 'Unsafe outbound URL.'): void
    {
        if (!self::isSafeHttpUrl($url, $requireHttps)) {
            throw new \InvalidArgumentException($message);
        }
    }

    /**
     * Validate a user-visible/browser navigation URL.
     *
     * Unlike server-side callbacks, this does not resolve DNS; it only enforces
     * a navigable HTTP(S) scheme and rejects obvious local targets.
     */
    public static function isSafeBrowserUrl(string $url): bool
    {
        $url = trim($url);
        if ($url === '' || str_starts_with($url, '//')) {
            return false;
        }

        $parts = parse_url($url);
        if (!is_array($parts)) {
            return false;
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $host = self::normalizeHost((string) ($parts['host'] ?? ''));

        if ($host === '' || !in_array($scheme, ['http', 'https'], true)) {
            return false;
        }

        if (self::isBlockedLocalName($host)) {
            return false;
        }

        if (filter_var($host, FILTER_VALIDATE_IP) && !self::isPublicIp($host)) {
            return false;
        }

        return true;
    }

    /**
     * @return array<int,mixed>
     */
    public static function curlOptionsForUrl(string $url, bool $requireHttps = false): array
    {
        self::assertSafeHttpUrl($url, $requireHttps);

        $options = [
            // Request the host exactly as it was checked and pinned (F-693);
            // this replaces the address the handle was created with.
            CURLOPT_URL => self::normalizedUrl($url),
            CURLOPT_FOLLOWLOCATION => false,
            CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
            CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        ];

        $parts = parse_url(trim($url));
        $host = is_array($parts)
            ? self::normalizeHost((string) ($parts['host'] ?? ''))
            : '';
        if ($host !== '' && !filter_var($host, FILTER_VALIDATE_IP)) {
            // The initial validation and the cURL pin require separate DNS
            // reads. If the second read no longer yields a public target,
            // never fall back to cURL's live resolver (DNS-rebinding/TOCTOU).
            $resolve = self::curlResolveEntries($url);
            if ($resolve === []) {
                throw new \InvalidArgumentException('Unsafe outbound URL.');
            }
            $options[CURLOPT_RESOLVE] = $resolve;
        }

        return $options;
    }

    /**
     * @return array<string,mixed>
     */
    public static function httpClientOptions(string $url, bool $requireHttps = false): array
    {
        $curl = self::curlOptionsForUrl($url, $requireHttps);
        // Guzzle manages the request address itself, and refuses a host with a
        // percent escape or a non-ASCII character before it connects.
        unset($curl[CURLOPT_URL]);

        // It does send a trailing dot, and curl ignores a pin that lacks it and
        // resolves the name live. Pin the spelling Guzzle will request.
        $host = strtolower((string) parse_url(trim($url), PHP_URL_HOST));
        if (str_ends_with($host, '.') && isset($curl[CURLOPT_RESOLVE])) {
            $curl[CURLOPT_RESOLVE] = array_map(
                static fn (string $entry): string => $host . substr($entry, (int) strpos($entry, ':')),
                $curl[CURLOPT_RESOLVE]
            );
        }

        return [
            'allow_redirects' => false,
            'curl' => $curl,
        ];
    }

    /**
     * Resolve a bare host name (no scheme/port) for a non-HTTP outbound
     * connection such as SMTP. Returns every resolved address when ALL of them
     * are public; returns [] (refuse) for local names, unresolvable hosts, or
     * when any address is private, loopback, link-local or reserved. Callers
     * should connect to one of the returned IPs rather than re-resolving, so a
     * DNS answer cannot change between this check and the connection.
     *
     * @return list<string>
     */
    public static function publicAddressesForHost(string $host): array
    {
        $host = self::normalizeHost($host);
        if ($host === '') {
            return [];
        }
        // A host name, not a URL: reject anything carrying a scheme, port,
        // path or credentials (an IPv6 literal legitimately contains ":").
        if (!filter_var($host, FILTER_VALIDATE_IP) && preg_match('/[\s\/\\\\@:?#]/', $host) === 1) {
            return [];
        }
        if (self::isBlockedLocalName($host)) {
            return [];
        }

        $ips = self::resolveHost($host);
        if ($ips === []) {
            return [];
        }
        foreach ($ips as $ip) {
            if (!self::isPublicIp($ip)) {
                return [];
            }
        }

        return $ips;
    }

    /**
     * Returns true for private, reserved, loopback, link-local, or invalid IPs.
     */
    public static function isBlockedIp(string $ip): bool
    {
        return !self::isPublicIp($ip);
    }

    /**
     * The host as curl will use it: percent-decoded once, internationalised
     * names (and their ideographic full stops) as punycode, lower case, no
     * trailing dot. The address check, the CURLOPT_RESOLVE pin and the request
     * must all use this one spelling, or curl resolves a name nobody checked
     * (F-693). Returns '' (refuse) when the result is not a plain host name.
     */
    private static function normalizeHost(string $host): string
    {
        $host = rawurldecode(trim($host));
        if (preg_match('/[^\x00-\x7f]/', $host) === 1) {
            $ascii = idn_to_ascii($host, IDNA_NONTRANSITIONAL_TO_ASCII, INTL_IDNA_VARIANT_UTS46);
            if ($ascii === false) {
                return '';
            }
            $host = $ascii;
        }

        $host = trim(strtolower($host), '[]');
        if (str_ends_with($host, '.')) {
            $host = substr($host, 0, -1);
        }
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            return $host;
        }

        // A last label that is a number makes curl read the host as an IPv4
        // address in another notation (0x7f.1, 2130706433).
        if (preg_match('/^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/D', $host) !== 1
            || preg_match('/(^|\.)(\d+|0x[0-9a-f]*)$/D', $host) === 1) {
            return '';
        }

        return $host;
    }

    /**
     * The URL with its host replaced by the normalised one.
     */
    private static function normalizedUrl(string $url): string
    {
        $url = trim($url);
        $parts = parse_url($url);
        if (!is_array($parts) || !isset($parts['host'])) {
            return $url;
        }

        $host = self::normalizeHost($parts['host']);
        if ($host === trim(strtolower($parts['host']), '[]')) {
            return $url;
        }

        $userInfo = isset($parts['user'])
            ? $parts['user'] . (isset($parts['pass']) ? ':' . $parts['pass'] : '') . '@'
            : '';

        return ($parts['scheme'] ?? 'https') . '://' . $userInfo
            . (str_contains($host, ':') ? "[{$host}]" : $host)
            . (isset($parts['port']) ? ':' . $parts['port'] : '')
            . ($parts['path'] ?? '')
            . (isset($parts['query']) ? '?' . $parts['query'] : '');
    }

    private static function isBlockedLocalName(string $host): bool
    {
        return $host === 'localhost'
            || str_ends_with($host, '.localhost')
            || str_ends_with($host, '.local')
            || str_ends_with($host, '.internal');
    }

    /**
     * @return list<string>
     */
    private static function resolveHost(string $host): array
    {
        if (filter_var($host, FILTER_VALIDATE_IP)) {
            return [$host];
        }

        $ips = [];
        $records = @dns_get_record($host, DNS_A + DNS_AAAA) ?: [];
        foreach ($records as $record) {
            if (!empty($record['ip'])) {
                $ips[] = (string) $record['ip'];
            }
            if (!empty($record['ipv6'])) {
                $ips[] = (string) $record['ipv6'];
            }
        }

        return array_values(array_unique($ips));
    }

    /**
     * @return list<string>
     */
    private static function curlResolveEntries(string $url): array
    {
        $parts = parse_url(trim($url));
        if (!is_array($parts)) {
            return [];
        }

        $host = self::normalizeHost((string) ($parts['host'] ?? ''));
        if ($host === '' || filter_var($host, FILTER_VALIDATE_IP)) {
            return [];
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $port = (int) ($parts['port'] ?? ($scheme === 'http' ? 80 : 443));
        $entries = [];
        foreach (self::resolveHost($host) as $ip) {
            if (self::isPublicIp($ip)) {
                $entries[] = "{$host}:{$port}:{$ip}";
            }
        }

        return array_values(array_unique($entries));
    }

    private static function isPublicIp(string $ip): bool
    {
        // An IPv6 literal can embed an IPv4 address — IPv4-mapped
        // (::ffff:127.0.0.1 / ::ffff:7f00:1), IPv4-compatible (::127.0.0.1) or
        // NAT64 (64:ff9b::7f00:1). filter_var does not decode these, so a mapped
        // loopback/private/metadata address would otherwise read as a public
        // IPv6 address (SSRF). Re-validate the embedded IPv4 as the effective
        // target and refuse when it is not itself public.
        if (str_contains($ip, ':')) {
            $embedded = self::embeddedIpv4($ip);
            if ($embedded !== null && !self::isPublicIp($embedded)) {
                return false;
            }
            if ($embedded === null && !self::isGlobalUnicastIpv6($ip)) {
                return false;
            }
        }

        if (filter_var(
            $ip,
            FILTER_VALIDATE_IP,
            FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE
        ) === false) {
            return false;
        }

        return !self::inExtraBlockedIpv4Range($ip);
    }

    /**
     * Only 2000::/3 is allocated for ordinary public hosts. Everything else
     * (multicast, NAT64 local-use 64:ff9b:1::/48, site-local, discard-only) is
     * refused without listing each range.
     */
    private static function isGlobalUnicastIpv6(string $ip): bool
    {
        if (!self::ipv6InCidr($ip, '2000::/3')) {
            return false;
        }

        foreach (self::BLOCKED_IPV6_CIDRS as $cidr) {
            if (self::ipv6InCidr($ip, $cidr)) {
                return false;
            }
        }

        return true;
    }

    private static function ipv6InCidr(string $ip, string $cidr): bool
    {
        [$network, $bits] = explode('/', $cidr);
        $address = @inet_pton($ip);
        $base = (string) inet_pton($network);
        if ($address === false || strlen($address) !== 16) {
            return false;
        }

        $bytes = intdiv((int) $bits, 8);
        $mask = (0xFF << (8 - (int) $bits % 8)) & 0xFF;

        return substr($address, 0, $bytes) === substr($base, 0, $bytes)
            && (ord($address[$bytes]) & $mask) === (ord($base[$bytes]) & $mask);
    }

    private static function inExtraBlockedIpv4Range(string $ip): bool
    {
        $address = ip2long($ip);
        if ($address === false) {
            return false; // not an IPv4 literal; embedded IPv4 is checked above
        }

        foreach (self::EXTRA_BLOCKED_IPV4_CIDRS as $cidr) {
            [$network, $bits] = explode('/', $cidr);
            $mask = $bits === '0' ? 0 : (-1 << (32 - (int) $bits)) & 0xFFFFFFFF;
            if (($address & $mask) === (ip2long($network) & $mask)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Extract the embedded IPv4 address from an IPv4-mapped, IPv4-compatible or
     * NAT64 well-known-prefix IPv6 literal. Returns null for any other IPv6
     * address (a genuine global address is never in ::/96 or 64:ff9b::/96).
     */
    private static function embeddedIpv4(string $ip): ?string
    {
        // Drop any zone identifier (e.g. fe80::1%eth0) before decoding.
        $zone = strpos($ip, '%');
        $bare = $zone === false ? $ip : substr($ip, 0, $zone);

        $packed = @inet_pton($bare);
        if ($packed === false || strlen($packed) !== 16) {
            return null;
        }

        /** @var array<int,int> $bytes */
        $bytes = array_values(unpack('C16', $packed) ?: []);
        if (count($bytes) !== 16) {
            return null;
        }

        $highBytesZero = static function (int $count) use ($bytes): bool {
            for ($i = 0; $i < $count; $i++) {
                if ($bytes[$i] !== 0) {
                    return false;
                }
            }

            return true;
        };

        // ::ffff:a.b.c.d — IPv4-mapped.
        $isMapped = $highBytesZero(10) && $bytes[10] === 0xff && $bytes[11] === 0xff;
        // ::a.b.c.d — IPv4-compatible (deprecated); also covers ::/96 low addresses.
        $isCompatible = $highBytesZero(12);
        // 64:ff9b::a.b.c.d — NAT64 well-known prefix (RFC 6052).
        $isNat64 = $bytes[0] === 0x00 && $bytes[1] === 0x64
            && $bytes[2] === 0xff && $bytes[3] === 0x9b
            && $bytes[4] === 0 && $bytes[5] === 0 && $bytes[6] === 0 && $bytes[7] === 0
            && $bytes[8] === 0 && $bytes[9] === 0 && $bytes[10] === 0 && $bytes[11] === 0;

        if ($isMapped || $isCompatible || $isNat64) {
            return sprintf('%d.%d.%d.%d', $bytes[12], $bytes[13], $bytes[14], $bytes[15]);
        }

        return null;
    }
}
