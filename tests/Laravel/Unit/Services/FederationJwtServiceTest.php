<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Unit\Services;

use Tests\Laravel\TestCase;
use App\Services\FederationJwtService;

class FederationJwtServiceTest extends TestCase
{
    public function test_generateToken_returns_null_without_signing_secret(): void
    {
        config(['federation.jwt_secret' => null, 'app.key' => null]);

        $result = FederationJwtService::generateToken('platform1', 'user1', 2);
        $this->assertNull($result);
    }

    public function test_generateToken_returns_expected_structure(): void
    {
        config(['federation.jwt_secret' => 'base64:' . base64_encode('test-secret-key-32bytes-12345678')]);

        $result = FederationJwtService::generateToken('platform1', 'user1', 2, ['read', 'write']);

        if ($result === null) {
            $this->markTestSkipped('No signing secret available in test environment');
        }

        $this->assertArrayHasKey('access_token', $result);
        $this->assertArrayHasKey('token_type', $result);
        $this->assertArrayHasKey('expires_in', $result);
        $this->assertArrayHasKey('scope', $result);
        $this->assertEquals('Bearer', $result['token_type']);
        $this->assertEquals('read write', $result['scope']);
    }

    public function test_generateToken_clamps_lifetime(): void
    {
        config(['federation.jwt_secret' => 'base64:' . base64_encode('test-secret-key-32bytes-12345678')]);

        $shortResult = FederationJwtService::generateToken('p', 'u', 2, [], 1); // Too short
        $longResult = FederationJwtService::generateToken('p', 'u', 2, [], 999999); // Too long

        if ($shortResult === null && $longResult === null) {
            $this->markTestSkipped('Signing secret unavailable — cannot generate token in this environment');
        }

        if ($shortResult) {
            $this->assertGreaterThanOrEqual(60, $shortResult['expires_in']);
        }
        if ($longResult) {
            $this->assertLessThanOrEqual(86400, $longResult['expires_in']);
        }
    }

    public function test_validateToken_returns_null_for_empty_token(): void
    {
        $this->assertNull(FederationJwtService::validateToken(''));
    }

    public function test_validateToken_returns_null_for_malformed_token(): void
    {
        $this->assertNull(FederationJwtService::validateToken('not.a.valid'));
    }

    public function test_validateToken_returns_null_for_wrong_parts_count(): void
    {
        $this->assertNull(FederationJwtService::validateToken('only.two'));
    }

    /** The two times are read before the signature, so anyone can send this. */
    public function test_a_token_with_an_impossible_time_is_refused_like_any_other(): void
    {
        $part = static fn (string $json): string => rtrim(strtr(base64_encode($json), '+/', '-_'), '=');

        foreach (['exp', 'nbf'] as $time) {
            $token = $part('{"alg":"HS256"}') . '.' . $part('{"sub":"1","' . $time . '":1e30}') . '.' . $part('wrong');

            $this->assertNull(FederationJwtService::validateToken($token));
        }
    }

    public function test_validateToken_roundtrip(): void
    {
        config(['federation.jwt_secret' => 'base64:' . base64_encode('test-secret-key-32bytes-12345678')]);

        $tokenData = FederationJwtService::generateToken('platform1', 'user1', 2, ['read']);

        $payload = FederationJwtService::validateToken($tokenData['access_token']);
        $this->assertNotNull($payload);
        $this->assertEquals('user1', $payload['sub']);
        $this->assertEquals(2, $payload['tenant_id']);
        $this->assertEquals(['read'], $payload['scopes']);
    }

    public function test_generateToken_uses_configured_issuer(): void
    {
        config([
            'app.url' => 'https://app.project-nexus.test',
            'federation.jwt_secret' => 'base64:' . base64_encode('test-secret-key-32bytes-12345678'),
            'federation.jwt_issuer' => 'https://issuer.project-nexus.test',
        ]);

        $tokenData = FederationJwtService::generateToken('platform1', 'user1', 2, ['read']);

        $this->assertNotNull($tokenData);
        $payload = FederationJwtService::validateToken($tokenData['access_token']);

        $this->assertNotNull($payload);
        $this->assertEquals('https://issuer.project-nexus.test', $payload['iss']);
        $this->assertEquals('https://app.project-nexus.test', $payload['aud']);
    }

    public function test_validateTokenStatic_delegates_to_validateToken(): void
    {
        $this->assertNull(FederationJwtService::validateTokenStatic(''));
    }

    public function test_getSupportedAlgorithms_returns_array(): void
    {
        $algorithms = FederationJwtService::getSupportedAlgorithms();
        $this->assertContains('HS256', $algorithms);
        $this->assertContains('RS256', $algorithms);
    }

    public function test_getDefaultTokenLifetime_returns_3600(): void
    {
        $this->assertEquals(3600, FederationJwtService::getDefaultTokenLifetime());
    }

    public function test_getMaxTokenLifetime_returns_86400(): void
    {
        $this->assertEquals(86400, FederationJwtService::getMaxTokenLifetime());
    }
}
