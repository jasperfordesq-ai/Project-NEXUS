<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use Firebase\JWT\JWT;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * F-694: an ID token from a community's own sign-in provider must carry an
 * expiry, must be recent, and must name us when it lists several audiences.
 * Runs the real SSO callback against a faked provider.
 */
final class R3Signin03IdTokenFreshnessTest extends TestCase
{
    use DatabaseTransactions;

    private const BROWSER_CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    private const UNSET = '__unset';
    private const US = '__client_id';

    private string $issuer;
    private string $providerKey;
    private string $clientId;
    private string $subject;
    private string $idToken = '';
    private \OpenSSLAsymmetricKey $key;

    protected function setUp(): void
    {
        parent::setUp();
        Cache::flush();

        $suffix = bin2hex(random_bytes(4));
        $this->issuer = "https://93.184.216.34/f694-{$suffix}";
        $this->providerKey = "f694{$suffix}";
        $this->clientId = "client-{$suffix}";
        $this->subject = "sub-{$suffix}";

        DB::table('tenant_sso_providers')->insert([
            'tenant_id' => $this->testTenantId,
            'provider_key' => $this->providerKey,
            'display_name' => 'F-694',
            'preset' => 'generic',
            'issuer_url' => $this->issuer,
            'client_id' => $this->clientId,
            'client_secret_encrypted' => null,
            'scopes' => 'openid profile email',
            'allowed_email_domains' => null,
            'auto_provision' => 1,
            'is_enabled' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $user = User::factory()->forTenant($this->testTenantId)->create([
            'email' => "f694-{$suffix}@example.test",
            'status' => 'active',
            'is_approved' => true,
            'email_verified_at' => now(),
        ]);
        DB::table('oauth_identities')->insert([
            'user_id' => $user->id,
            'tenant_id' => $this->testTenantId,
            'provider' => "sso:{$this->testTenantId}:{$this->providerKey}",
            'provider_user_id' => $this->subject,
            'provider_email' => $user->email,
            'raw_payload' => json_encode([
                'sub' => $this->subject,
                'iss' => $this->issuer,
                'nexus_sso_binding' => [
                    'issuer_url' => $this->issuer,
                    'client_id' => $this->clientId,
                    'iss' => $this->issuer,
                ],
            ], JSON_THROW_ON_ERROR),
            'linked_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $key = openssl_pkey_new(['private_key_bits' => 2048, 'private_key_type' => OPENSSL_KEYTYPE_RSA]);
        $this->assertNotFalse($key);
        $this->key = $key;
        $details = openssl_pkey_get_details($key);
        $jwk = [
            'kty' => 'RSA',
            'kid' => 'k1',
            'use' => 'sig',
            'alg' => 'RS256',
            'n' => JWT::urlsafeB64Encode($details['rsa']['n']),
            'e' => JWT::urlsafeB64Encode($details['rsa']['e']),
        ];

        Http::preventStrayRequests();
        Http::fake([
            "{$this->issuer}/.well-known/openid-configuration" => Http::response([
                'issuer' => $this->issuer,
                'authorization_endpoint' => "{$this->issuer}/authorize",
                'token_endpoint' => "{$this->issuer}/token",
                'jwks_uri' => "{$this->issuer}/keys",
            ]),
            "{$this->issuer}/keys" => Http::response(['keys' => [$jwk]]),
            "{$this->issuer}/token" => fn () => Http::response(['id_token' => $this->idToken]),
        ]);
    }

    /** @return array<string, array{0: array<string, mixed>}> */
    public static function refusedTokens(): array
    {
        return [
            'no expiry' => [['exp' => self::UNSET]],
            'null expiry' => [['exp' => null]],
            'expiry that is not a number' => [['exp' => 'never']],
            'no expiry and issued two years ago' => [['exp' => self::UNSET, 'iat' => '-63072000']],
            'issued two hours ago with a long expiry' => [['iat' => '-7200', 'exp' => '+86400']],
            'audience list that names another party as the intended client' => [['aud' => ['other', self::US], 'azp' => 'other']],
            'audience list with no intended client' => [['aud' => ['other', self::US]]],
            'one-item audience list for another intended client' => [['aud' => [self::US], 'azp' => 'other']],
        ];
    }

    /** @param array<string, mixed> $overrides */
    #[DataProvider('refusedTokens')]
    public function test_a_token_that_is_not_fresh_or_not_for_us_is_refused(array $overrides): void
    {
        $result = $this->signIn($overrides);

        $this->assertArrayNotHasKey('code', $result);
        $this->assertArrayHasKey('error', $result);
    }

    /** @return array<string, array{0: array<string, mixed>}> */
    public static function acceptedTokens(): array
    {
        return [
            'Google / Keycloak: audience string with azp' => [['azp' => self::US]],
            'plain provider: audience string, no azp' => [[]],
            'Microsoft Entra: iat backdated five minutes' => [['iat' => '-300', 'nbf' => '-300', 'exp' => '+3900']],
            'several audiences, azp is us' => [['aud' => ['account', self::US], 'azp' => self::US]],
            'one-item audience list, no azp' => [['aud' => [self::US]]],
        ];
    }

    /** @param array<string, mixed> $overrides */
    #[DataProvider('acceptedTokens')]
    public function test_tokens_common_providers_send_still_sign_the_member_in(array $overrides): void
    {
        $result = $this->signIn($overrides);

        $this->assertArrayHasKey('code', $result, 'Refused with ' . ($result['error'] ?? 'no error code'));
    }

    /**
     * @param array<string, mixed> $overrides
     * @return array<string, mixed> the query the callback sends the browser back with
     */
    private function signIn(array $overrides): array
    {
        $begin = $this->apiGet("/v2/auth/sso/{$this->providerKey}/redirect?browser_challenge=" . self::BROWSER_CHALLENGE)
            ->assertOk();
        parse_str((string) parse_url((string) $begin->json('redirect_url'), PHP_URL_QUERY), $query);

        $now = time();
        $claims = array_replace([
            'iss' => $this->issuer,
            'aud' => $this->clientId,
            'sub' => $this->subject,
            'nonce' => $query['nonce'],
            'iat' => $now,
            'exp' => $now + 300,
        ], $overrides);
        $claims = array_filter($claims, static fn ($value): bool => $value !== self::UNSET);
        foreach (['iat', 'nbf', 'exp'] as $time) {
            if (is_string($claims[$time] ?? null) && is_numeric($claims[$time])) {
                $claims[$time] = $now + (int) $claims[$time];
            }
        }
        $us = fn ($value) => $value === self::US ? $this->clientId : $value;
        $claims['aud'] = is_array($claims['aud']) ? array_map($us, $claims['aud']) : $claims['aud'];
        if (isset($claims['azp'])) {
            $claims['azp'] = $us($claims['azp']);
        }

        $this->idToken = JWT::encode($claims, $this->key, 'RS256', 'k1');
        $response = $this->get('/api/v2/auth/sso/callback?' . http_build_query(['state' => $query['state'], 'code' => 'c']));
        parse_str((string) parse_url((string) $response->headers->get('Location'), PHP_URL_QUERY), $result);

        return $result;
    }
}
