<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Services;

use App\Models\User;
use App\Services\RedisCache;
use App\Services\TenantSettingsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * The "Clear cache" button on the admin Operations page removed nothing and said it had worked.
 * The search through Redis began at the value that means "finished", and it looked for names with
 * a colon that the stored names do not have. Clearing every community's settings had the same two
 * faults. Neither shows against a stand-in, so these tests need a real Redis and fail without one.
 *
 * Every test stores under a name of its own, so nothing else in that Redis is touched, and what
 * is left behind expires within minutes.
 */
class ClearCacheRemovesWhatIsStoredTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();

        // The same form as on the live site ("nexus_laravel"): nothing between it and the key.
        config(['cache.prefix' => 'clear_cache_test_' . bin2hex(random_bytes(6))]);
        Cache::forgetDriver('redis');
    }

    public function test_the_button_removes_all_of_one_community_and_nothing_of_another(): void
    {
        $cache = app(RedisCache::class);
        // The search asks for 200 names at a time, so this takes more than one round.
        foreach (range(1, 450) as $n) {
            $cache->set("item-{$n}", $n, 60, $this->testTenantId);
        }
        // A community whose number begins with the same digits.
        $neighbour = (int) ($this->testTenantId . '7');
        $cache->set('tenant_bootstrap', 'theirs', 60, $neighbour);
        $cache->set('tenants_list_public', 'of everyone', 60);

        $this->signInAsAdmin();
        $this->apiPost('/v2/admin/cache/clear', ['type' => 'tenant'])
            ->assertOk()
            ->assertJsonPath('data.cleared', true);

        $left = array_filter(range(1, 450), fn (int $n): bool => $cache->has("item-{$n}", $this->testTenantId));
        $this->assertCount(0, $left, 'nothing of the community may stay stored');
        $this->assertSame('theirs', $cache->get('tenant_bootstrap', $neighbour), 'another community keeps its own');
        $this->assertSame('of everyone', $cache->get('tenants_list_public'));
    }

    public function test_clearing_a_community_counts_what_it_removed_and_ends_when_nothing_is_stored(): void
    {
        $cache = app(RedisCache::class);
        $cache->set('tenant_bootstrap', 'ours', 60, $this->testTenantId);
        $cache->set('another', 'ours', 60, $this->testTenantId);

        $this->assertSame(2, $cache->clearTenant($this->testTenantId));
        $this->assertSame(0, $cache->clearTenant($this->testTenantId));
    }

    public function test_the_button_does_not_say_it_worked_when_the_cache_cannot_be_reached(): void
    {
        $this->signInAsAdmin();
        config(['database.redis.default.host' => '127.0.0.1', 'database.redis.default.port' => 1]);
        $this->app->forgetInstance('redis');
        Redis::clearResolvedInstance('redis');
        Cache::forgetDriver('redis');

        $this->apiPost('/v2/admin/cache/clear', ['type' => 'tenant'])
            ->assertStatus(500)
            ->assertJsonPath('errors.0.message', __('api.failed_to_clear_cache'));
    }

    public function test_clearing_the_settings_makes_every_community_read_them_again(): void
    {
        // As on the live site. The rest of the suite keeps its cache in memory.
        config(['cache.default' => 'redis']);
        $settings = app(TenantSettingsService::class);
        $row = ['tenant_id' => $this->testTenantId, 'setting_key' => 'clear_cache_test'];
        DB::table('tenant_settings')->insert($row + ['setting_value' => 'before', 'setting_type' => 'string']);
        $this->assertSame('before', $settings->get($this->testTenantId, 'clear_cache_test'));
        DB::table('tenant_settings')->where($row)->update(['setting_value' => 'after']);
        $this->assertSame('before', $settings->get($this->testTenantId, 'clear_cache_test'), 'read from the stored copy');
        Cache::put('tenant_settings:77', ['clear_cache_test' => 'theirs'], 60);
        app(RedisCache::class)->set('tenant_bootstrap', 'not a setting', 60, $this->testTenantId);

        $settings->clearCache();

        $this->assertSame('after', $settings->get($this->testTenantId, 'clear_cache_test'));
        $this->assertFalse(Cache::has('tenant_settings:77'));
        $this->assertSame('not a setting', app(RedisCache::class)->get('tenant_bootstrap', $this->testTenantId));
    }

    private function signInAsAdmin(): void
    {
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create([
            'status' => 'active',
            'is_approved' => true,
        ]), ['*']);
    }
}
