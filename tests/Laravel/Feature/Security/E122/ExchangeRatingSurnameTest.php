<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Security\E122;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * F-615 (E-122 audit row L40; E-145 journeys-02) — the ratings left after an
 * exchange (GET /v2/exchanges/{id}/ratings, and the POST …/rate response)
 * carried `rater_last_name` to the other party, and the accessible site
 * printed first + last name.
 *
 * Owner rule, 10 Nov 2026: no surnames anywhere except for staff (admins, and
 * brokers of the community). The E-122 sweep missed it because its fixtures
 * create no exchange_ratings rows. The rater is now named with the viewer-aware
 * rule (`rater_name`), and `rater_last_name` is empty for a member who is not
 * staff; admins keep both.
 */
final class ExchangeRatingSurnameTest extends TestCase
{
    use DatabaseTransactions;

    private const FIRST = 'Zqrfirstrater';
    private const LAST = 'Zqrsurnamerater';

    protected function setUp(): void
    {
        parent::setUp();
        $this->withoutMiddleware([
            \Illuminate\Routing\Middleware\ThrottleRequests::class,
            \Illuminate\Routing\Middleware\ThrottleRequestsWithRedis::class,
        ]);
        Cache::flush();
        TenantContext::setById($this->testTenantId);
    }

    public function test_the_other_party_gets_the_raters_first_name_only(): void
    {
        [$exchangeId, , $provider] = $this->ratedExchange();

        Sanctum::actingAs($provider, ['*']);
        $response = $this->apiGet("/v2/exchanges/{$exchangeId}/ratings");

        $response->assertStatus(200);
        $body = (string) $response->getContent();
        $this->assertStringNotContainsString(self::LAST, $body, 'a member must not receive the rater\'s surname');
        $this->assertSame(self::FIRST, $response->json('data.ratings.0.rater_name'));
        $this->assertNull($response->json('data.ratings.0.rater_last_name'));
    }

    public function test_an_admin_still_gets_the_full_name(): void
    {
        [$exchangeId] = $this->ratedExchange();

        Sanctum::actingAs($this->member(['role' => 'admin']), ['*']);
        $response = $this->apiGet("/v2/exchanges/{$exchangeId}/ratings");

        $response->assertStatus(200);
        $this->assertSame(self::FIRST . ' ' . self::LAST, $response->json('data.ratings.0.rater_name'));
        $this->assertSame(self::LAST, $response->json('data.ratings.0.rater_last_name'));
    }

    /**
     * A completed exchange the requester (named FIRST LAST) has rated.
     *
     * @return array{0: int, 1: User, 2: User}
     */
    private function ratedExchange(): array
    {
        $requester = $this->member([
            'first_name' => self::FIRST,
            'last_name' => self::LAST,
            'name' => self::FIRST . ' ' . self::LAST,
        ]);
        $provider = $this->member();

        $listingId = (int) DB::table('listings')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'user_id' => $provider->id,
            'title' => 'Zqr listing ' . uniqid(),
            'description' => 'Zqr',
            'type' => 'offer',
            'status' => 'active',
            'created_at' => now(),
        ]);
        $exchangeId = (int) DB::table('exchange_requests')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'listing_id' => $listingId,
            'requester_id' => $requester->id,
            'provider_id' => $provider->id,
            'proposed_hours' => 1,
            'status' => 'completed',
            'created_at' => now(),
        ]);
        DB::table('exchange_ratings')->insert([
            'tenant_id' => $this->testTenantId,
            'exchange_id' => $exchangeId,
            'rater_id' => $requester->id,
            'rated_id' => $provider->id,
            'rating' => 5,
            'comment' => 'Zqr comment',
            'role' => 'requester',
            'created_at' => now(),
        ]);

        return [$exchangeId, $requester, $provider];
    }

    /**
     * @param array<string, mixed> $overrides
     */
    private function member(array $overrides = []): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(array_merge([
            'status' => 'active',
            'is_approved' => true,
            'role' => 'member',
        ], $overrides));
    }
}
