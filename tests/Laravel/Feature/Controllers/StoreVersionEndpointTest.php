<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use Tests\Laravel\TestCase;

/**
 * `GET /api/app/store-version` feeds the phone app's gentle "new version available" prompt.
 *
 * 🔴 The latest version is PER PLATFORM. iPhone and Android builds go live on
 * different dates, so a shared number would tell iPhone members to update to a
 * build Apple has not released. Several tests below exist only to pin that.
 */
class StoreVersionEndpointTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        config([
            'mobile.expo.latest.android' => '1.13.0',
            'mobile.expo.latest.ios' => '1.12.0',
            'mobile.expo.minimum_version' => '1.2.0',
            'mobile.expo.store_urls.android' => 'https://play.google.com/store/apps/details?id=ie.project.nexus',
            'mobile.expo.store_urls.ios' => 'https://apps.apple.com/app/id6823712395',
        ]);
    }

    public function test_returns_the_android_values_for_android(): void
    {
        $this->getJson('/api/app/store-version?platform=android')
            ->assertOk()
            ->assertJsonPath('data.platform', 'android')
            ->assertJsonPath('data.latest_version', '1.13.0')
            ->assertJsonPath('data.minimum_version', '1.2.0')
            ->assertJsonPath('data.store_url', 'https://play.google.com/store/apps/details?id=ie.project.nexus');
    }

    public function test_returns_the_ios_values_for_ios(): void
    {
        config(['mobile.expo.latest.android' => '1.14.0']);

        $this->getJson('/api/app/store-version?platform=ios')
            ->assertOk()
            ->assertJsonPath('data.platform', 'ios')
            ->assertJsonPath('data.latest_version', '1.12.0')
            ->assertJsonPath('data.store_url', 'https://apps.apple.com/app/id6823712395');
    }

    public function test_blank_latest_version_is_returned_as_empty_string(): void
    {
        config(['mobile.expo.latest.ios' => '']);

        $this->getJson('/api/app/store-version?platform=ios')
            ->assertOk()
            ->assertJsonPath('data.latest_version', '');
    }

    public function test_malformed_latest_version_is_returned_as_empty_string(): void
    {
        config(['mobile.expo.latest.android' => 'soon']);

        $this->getJson('/api/app/store-version?platform=android')
            ->assertOk()
            ->assertJsonPath('data.latest_version', '');
    }

    public function test_rejects_an_unknown_platform(): void
    {
        $this->getJson('/api/app/store-version?platform=windows')
            ->assertStatus(422)
            ->assertJsonPath('errors.0.code', 'invalid_platform');
    }

    public function test_rejects_a_missing_platform(): void
    {
        $this->getJson('/api/app/store-version')
            ->assertStatus(422)
            ->assertJsonPath('errors.0.code', 'invalid_platform');
    }

    public function test_needs_no_sign_in(): void
    {
        $this->getJson('/api/app/store-version?platform=android')->assertOk();
    }

    public function test_is_not_blocked_by_the_minimum_version_gate(): void
    {
        $this->getJson('/api/app/store-version?platform=android', ['X-Nexus-Mobile-Version' => '1.0.0'])
            ->assertOk()
            ->assertJsonPath('data.latest_version', '1.13.0');
    }
}
