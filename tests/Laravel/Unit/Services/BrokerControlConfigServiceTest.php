<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Unit\Services;

use Tests\Laravel\TestCase;
use App\Services\BrokerControlConfigService;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Cache;
use Mockery;

class BrokerControlConfigServiceTest extends TestCase
{
    public function test_getConfig_returns_defaults_when_no_config_exists(): void
    {
        DB::shouldReceive('table')->with('tenants')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('first')->andReturn((object) ['configuration' => null]);

        DB::shouldReceive('table')->with('tenant_settings')->andReturnSelf();
        DB::shouldReceive('first')->andReturnNull();

        $config = BrokerControlConfigService::getConfig();

        $this->assertArrayHasKey('messaging', $config);
        // Risk tagging has no broker-config settings: it is always on, and
        // the section that held its unread switches was removed (1 Dec 2026).
        $this->assertArrayNotHasKey('risk_tagging', $config);
        $this->assertArrayHasKey('exchange_workflow', $config);
        $this->assertArrayHasKey('broker_visibility', $config);
        $this->assertTrue($config['messaging']['direct_messaging_enabled']);
        // There is no hidden on/off switch in the broker config any more;
        // exchanges follow the exchange_workflow feature alone.
        $this->assertArrayNotHasKey('enabled', $config['exchange_workflow']);
    }

    public function test_getConfig_returns_specific_section(): void
    {
        DB::shouldReceive('table')->with('tenants')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('first')->andReturn((object) ['configuration' => null]);

        DB::shouldReceive('table')->with('tenant_settings')->andReturnSelf();
        DB::shouldReceive('first')->andReturnNull();

        $messaging = BrokerControlConfigService::getConfig('messaging');

        $this->assertArrayHasKey('direct_messaging_enabled', $messaging);
        $this->assertArrayNotHasKey('risk_tagging', $messaging);
    }

    public function test_isDirectMessagingEnabled_returns_true_by_default(): void
    {
        DB::shouldReceive('table')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('first')->andReturn((object) ['configuration' => null]);

        $this->assertTrue(BrokerControlConfigService::isDirectMessagingEnabled());
    }

    public function test_isDirectMessagingEnabled_stays_true_when_a_community_stored_it_off(): void
    {
        // Owner decision, 26 Oct 2026: the switch is hidden and never enforced
        // as "off" — a stored false must not hide the member message box.
        DB::shouldReceive('table')->with('tenants')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('first')->andReturn(
            (object) ['configuration' => json_encode(['broker_controls' => ['messaging' => ['direct_messaging_enabled' => false]]])],
            (object) ['setting_value' => json_encode(['broker_messaging_enabled' => false])],
        );
        DB::shouldReceive('table')->with('tenant_settings')->andReturnSelf();

        $this->assertTrue(BrokerControlConfigService::isDirectMessagingEnabled());
    }

    public function test_isBrokerVisibilityEnabled_returns_true_by_default(): void
    {
        DB::shouldReceive('table')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('first')->andReturn((object) ['configuration' => null]);

        $this->assertTrue(BrokerControlConfigService::isBrokerVisibilityEnabled());
    }

    public function test_updateConfig_updates_tenant_configuration(): void
    {
        DB::shouldReceive('table')->with('tenants')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('first')->andReturn((object) ['configuration' => '{}']);
        // The page's flat key names go in; the nested runtime copy is stored.
        DB::shouldReceive('update')->once()->withArgs(function (array $values): bool {
            $stored = json_decode($values['configuration'], true);

            return $stored === ['broker_controls' => [
                'messaging' => ['new_member_monitoring_days' => 14],
                'exchange_workflow' => ['require_broker_approval' => true],
            ]];
        })->andReturn(1);

        // clearCache() forgets the tenant_bootstrap key on the 'redis' store.
        // (It also forgot a `broker_config_<id>` key that nothing ever wrote,
        // until 2 Dec 2026.)
        $redisStore = Mockery::mock();
        $redisStore->shouldReceive('forget')->once();
        Cache::shouldReceive('store')->with('redis')->once()->andReturn($redisStore);

        $result = BrokerControlConfigService::updateConfig([
            'new_member_monitoring_days' => 14,
            'broker_approval_required' => true,
            // The nested layout is no longer accepted: this is ignored.
            'broker_visibility' => ['enabled' => false],
        ]);
        $this->assertTrue($result);
    }

    public function test_isInsuranceEnabled_returns_false_by_default(): void
    {
        DB::shouldReceive('table')->with('tenant_settings')->andReturnSelf();
        DB::shouldReceive('where')->andReturnSelf();
        DB::shouldReceive('first')->andReturnNull();

        $this->assertFalse(BrokerControlConfigService::isInsuranceEnabled());
    }
}
