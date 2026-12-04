<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\PartnerApi;

use App\Services\PartnerApi\PartnerApiAuthService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * POST /partner/v1/webhooks/subscriptions must refuse a private target URL
 * with a 422, not crash.
 *
 * Until December 2026 PartnerV1Controller called WebhookDispatchService
 * without importing it, so PHP looked for a class in the controller's own
 * namespace and every request to this endpoint ended in a 500.
 */
class WebhookSubscriptionPrivateUrlTest extends TestCase
{
    use DatabaseTransactions;

    private string $token;

    protected function setUp(): void
    {
        parent::setUp();

        $partnerId = (int) DB::table('api_partners')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'name' => 'Webhook Test Partner',
            'slug' => 'webhook-test-' . uniqid(),
            'status' => 'active',
            'is_sandbox' => false,
            'allowed_scopes' => json_encode(['webhooks.manage']),
            'allowed_ip_cidrs' => json_encode([]),
            'rate_limit_per_minute' => 60,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // F-175: the Partner API is gated by the per-tenant `partner_api` feature.
        $features = json_decode((string) (DB::table('tenants')->where('id', $this->testTenantId)->value('features') ?: '{}'), true) ?: [];
        $features['partner_api'] = true;
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode($features)]);

        $partner = (array) DB::table('api_partners')->where('id', $partnerId)->first();
        $this->token = PartnerApiAuthService::issueAccessToken($partner)['access_token'];
    }

    /** @return array<string, array{string}> */
    public static function privateUrls(): array
    {
        return [
            'loopback' => ['https://127.0.0.1/hook'],
            'rfc1918' => ['https://10.0.0.5/hook'],
            'link-local metadata' => ['https://169.254.169.254/latest'],
        ];
    }

    /** @dataProvider privateUrls */
    public function test_private_target_url_is_refused_with_422(string $url): void
    {
        $response = $this->postJson('/api/partner/v1/webhooks/subscriptions', [
            'event_types' => ['member.created'],
            'target_url' => $url,
        ], ['Authorization' => "Bearer {$this->token}"]);

        $response->assertStatus(422);
        $response->assertJsonPath('errors.0.code', 'private_url');
        $this->assertDatabaseMissing('api_webhook_subscriptions', ['target_url' => $url]);
    }
}
