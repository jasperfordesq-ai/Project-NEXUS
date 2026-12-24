<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E153;

use PHPUnit\Framework\TestCase;

/**
 * F-721 (E-153): uploads are sent with a one-year Cache-Control, and Cloudflare
 * applied that year to its own copy too. A deleted picture could therefore still
 * be opened from Cloudflare until the next deploy cleared every copy.
 *
 * Cloudflare-CDN-Cache-Control is read by Cloudflare only and is not passed on
 * to browsers, so it shortens Cloudflare's copy and leaves browsers alone.
 *
 * PHPUnit cannot drive Apache or Cloudflare. This pins the rules in the files
 * the images ship; the effect has to be measured on the live site after a deploy.
 */
final class F721DeletedPictureLeavesTheSharedCacheTest extends TestCase
{
    /** The longest a deleted upload may stay in Cloudflare's copy, in seconds. */
    private const LONGEST = 300;

    public function test_uploads_give_cloudflare_a_short_lifetime(): void
    {
        preg_match(
            '/<If "%\{REQUEST_URI\} =~ m#\^\/uploads\/#">(.*?)<\/If>/s',
            $this->read('httpdocs/.htaccess'),
            $block
        );
        self::assertNotEmpty($block, 'the /uploads block in httpdocs/.htaccess was not found');

        $this->assertShortLivedAtCloudflare($block[1], '/uploads');
    }

    public function test_public_storage_gives_cloudflare_a_short_lifetime(): void
    {
        // The production alias lies outside the web root, so .htaccess does not apply.
        $this->assertShortLivedAtCloudflare($this->read('docker/apache/storage-alias.conf'), '/storage');
    }

    public function test_the_app_proxies_pass_the_instruction_on_unchanged(): void
    {
        foreach (['react-frontend/nginx.conf', 'react-frontend/nginx.bluegreen.conf'] as $file) {
            preg_match('#location \^~ /uploads/ \{(.*?)\n    \}#s', $this->read($file), $block);
            self::assertNotEmpty($block, "the /uploads block in {$file} was not found");
            self::assertDoesNotMatchRegularExpression(
                '#^\s*(?:proxy_hide_header|proxy_ignore_headers|proxy_cache|expires|add_header\s+\S*Cache-Control)\b#mi',
                $block[1],
                "{$file} must not hide or replace the caching headers of uploads"
            );
        }
    }

    private function assertShortLivedAtCloudflare(string $config, string $tree): void
    {
        $found = preg_match_all('#^\s*Header\s+set\s+Cloudflare-CDN-Cache-Control\s+"([^"]+)"\s*$#m', $config, $headers);
        self::assertSame(1, $found, "{$tree} must send Cloudflare-CDN-Cache-Control exactly once");

        self::assertSame(1, preg_match('#(?:^|[,\s])max-age=(\d+)#', $headers[1][0], $age));
        self::assertLessThanOrEqual(self::LONGEST, (int) $age[1], "{$tree}: Cloudflare may keep a deleted file too long");
        self::assertStringContainsString('must-revalidate', $headers[1][0], "{$tree}: Cloudflare must not serve an expired copy");
        self::assertStringNotContainsString('immutable', $headers[1][0]);
    }

    private function read(string $relative): string
    {
        $path = dirname(__DIR__, 5) . '/' . $relative;
        self::assertFileExists($path);

        return (string) file_get_contents($path);
    }
}
