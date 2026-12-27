<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Marketplace;

use App\Models\User;
use App\Core\TenantContext;
use App\Services\MerchantOnboardingService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Http\UploadedFile;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * AG48 — Merchant onboarding wizard step progression tests.
 */
class MerchantOnboardingWizardTest extends TestCase
{
    use DatabaseTransactions;

    private function ensureSchema(): bool
    {
        return Schema::hasTable('marketplace_seller_profiles');
    }

    private function enableMarketplaceFeature(): void
    {
        $tenant = DB::table('tenants')->where('id', $this->testTenantId)->first(['features']);
        $features = json_decode((string) ($tenant->features ?? '{}'), true) ?: [];
        $features['marketplace'] = true;

        DB::table('tenants')
            ->where('id', $this->testTenantId)
            ->update(['features' => json_encode($features)]);

        TenantContext::setById($this->testTenantId);
    }

    public function test_status_for_new_user_returns_incomplete(): void
    {
        if (!$this->ensureSchema()) {
            $this->markTestSkipped('Onboarding tables not present.');
        }

        $user = User::factory()->forTenant($this->testTenantId)->create();
        $status = MerchantOnboardingService::getOnboardingStatus($this->testTenantId, $user->id);

        $this->assertFalse($status['onboarding_completed']);
    }

    public function test_step1_creates_profile_with_business_data(): void
    {
        if (!$this->ensureSchema()) {
            $this->markTestSkipped('Onboarding tables not present.');
        }

        $user = User::factory()->forTenant($this->testTenantId)->create();

        MerchantOnboardingService::saveStep1($this->testTenantId, $user->id, [
            'business_name' => 'Acme Wholesale',
            'display_name' => 'Acme',
            'bio' => 'Quality goods.',
            'seller_type' => 'business',
        ]);

        $row = DB::table('marketplace_seller_profiles')
            ->where('tenant_id', $this->testTenantId)
            ->where('user_id', $user->id)
            ->first();

        $this->assertNotNull($row);
        $this->assertSame('Acme Wholesale', $row->business_name);
        $this->assertSame('business', $row->seller_type);
    }

    public function test_complete_onboarding_sets_completion_timestamp(): void
    {
        if (!$this->ensureSchema()) {
            $this->markTestSkipped('Onboarding tables not present.');
        }

        $user = User::factory()->forTenant($this->testTenantId)->create();
        MerchantOnboardingService::saveStep1($this->testTenantId, $user->id, [
            'business_name' => 'Globex',
            'display_name' => 'Globex',
            'seller_type' => 'business',
        ]);

        $result = MerchantOnboardingService::completeOnboarding($this->testTenantId, $user->id);
        $this->assertArrayHasKey('badge_granted', $result);

        $row = DB::table('marketplace_seller_profiles')
            ->where('tenant_id', $this->testTenantId)
            ->where('user_id', $user->id)
            ->first();

        $this->assertNotNull($row->onboarding_completed_at);

        $status = MerchantOnboardingService::getOnboardingStatus($this->testTenantId, $user->id);
        $this->assertTrue($status['onboarding_completed']);
    }

    public function test_step1_clears_what_was_emptied_and_leaves_alone_what_was_not_sent(): void
    {
        $user = $this->seller(['business_name' => 'Acme', 'business_registration' => 'IE1', 'bio' => 'Tools.']);
        $row = fn () => DB::table('marketplace_seller_profiles')
            ->where('tenant_id', $this->testTenantId)->where('user_id', $user->id)->first();

        $this->apiPost('/v2/merchant-onboarding/step-1', ['seller_type' => 'business', 'display_name' => 'Ann'])->assertOk();
        $this->assertSame('Acme', $row()->business_name);
        $this->assertSame('IE1', $row()->business_registration);

        $this->apiPost('/v2/merchant-onboarding/step-1', [
            'seller_type' => 'private', 'display_name' => null, 'business_name' => null, 'business_registration' => null,
        ])->assertOk();
        $this->assertNull($row()->business_name);
        $this->assertNull($row()->business_registration);
        $this->assertSame('Ann', $row()->display_name);
        $this->assertSame('Tools.', $row()->bio);
    }

    public function test_details_longer_than_their_columns_are_refused_with_a_reason(): void
    {
        $this->seller([]);

        $this->apiPost('/v2/merchant-onboarding/step-1', ['display_name' => str_repeat('a', 101)])->assertStatus(422);
        $this->apiPost('/v2/merchant-onboarding/step-1', ['business_name' => str_repeat('a', 201)])->assertStatus(422);
        $this->apiPost('/v2/merchant-onboarding/step-1', ['business_registration' => str_repeat('1', 101)])->assertStatus(422);
        $this->apiPost('/v2/merchant-onboarding/step-1', ['display_name' => str_repeat('a', 100)])->assertOk();
    }

    public function test_opening_times_are_understood_as_typed_or_refused_with_a_reason(): void
    {
        $seller = $this->seller([]);
        $save = fn (?array $monday) => $this->apiPost('/v2/merchant-onboarding/step-2', [
            'business_address' => ['city' => 'Cork'],
            'opening_hours' => ['mon' => $monday, 'sun' => null],
        ]);

        foreach ([['noon', '18:00'], ['25:00', '18:00'], ['09:75', '18:00'], ['09:00', null]] as [$open, $close]) {
            $save(['open' => $open, 'close' => $close])->assertStatus(422)
                ->assertJsonPath('errors.0.message', __('api.marketplace_opening_hours_format'));
        }
        $save(['open' => '09:00', 'close' => '18:00'])->assertOk();
        // The app already on members' phones sends what was typed.
        $save(['open' => '9', 'close' => '18.30'])->assertOk();
        $kept = DB::table('marketplace_seller_profiles')->where('user_id', $seller->id)->value('opening_hours');
        $this->assertSame(['open' => '09:00', 'close' => '18:30'], json_decode((string) $kept, true)['mon']);
        // Open past midnight.
        $save(['open' => '18:00', 'close' => '02:00'])->assertOk();
        $save(null)->assertOk();
        // A private seller sends no opening times at all.
        $this->apiPost('/v2/merchant-onboarding/step-2', ['business_address' => ['city' => 'Cork']])->assertOk();
    }

    /** @param array<string, string> $profile */
    private function seller(array $profile): User
    {
        $this->enableMarketplaceFeature();
        $user = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        MerchantOnboardingService::saveStep1($this->testTenantId, $user->id, $profile);
        Sanctum::actingAs($user, ['*']);

        return $user;
    }

    public function test_image_upload_returns_url_for_onboarding_step3(): void
    {
        if (!$this->ensureSchema()) {
            $this->markTestSkipped('Onboarding tables not present.');
        }

        Storage::fake('public');
        $this->enableMarketplaceFeature();
        $user = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => true,
        ]);
        Sanctum::actingAs($user, ['*']);

        $response = $this->post('/api/v2/merchant-onboarding/image', [
            'avatar' => UploadedFile::fake()->image('avatar.jpg', 200, 200),
        ], $this->withTenantHeader());

        $response->assertSuccessful();
        $response->assertJsonPath('data.filename', fn (string $filename): bool => str_ends_with($filename, '.jpg'));
        $this->assertStringContainsString('/storage/tenant_' . $this->testTenantId . '/marketplace/sellers/', $response->json('data.url'));
        Storage::disk('public')->assertExists($response->json('data.path'));
    }
}
