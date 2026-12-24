<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use App\Core\TenantContext;
use App\Services\TenantSettingsService;
use App\Support\Billing\BillingSettings;
use App\Support\Billing\JoiningGate;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * Both websites and the phone app need to know, before anyone presses a button,
 * whether a new person can join. Without it the home page and the menu of an "Invite only"
 * community led every visitor to "Sign Up", where nobody without a code could
 * go any further (joining audit, November 2026).
 *
 * Only the three-way answer is public. The setting behind it, and why a
 * community is not taking members, are for its admins.
 */
final class TenantBootstrapJoiningTest extends TestCase
{
    use DatabaseTransactions;

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        DB::table('tenant_registration_policies')->where('tenant_id', $this->testTenantId)->delete();
        $this->whoCanJoin('open');
    }

    protected function tearDown(): void
    {
        // parent::tearDown() rolls the transaction back; it must always run.
        try {
            JoiningGate::swapAnswerForTesting(null);
            BillingSettings::flush();
        } finally {
            parent::tearDown();
        }
    }

    private function whoCanJoin(string $mode): void
    {
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->testTenantId, 'setting_key' => 'general.registration_mode'],
            ['setting_value' => $mode, 'setting_type' => 'string', 'updated_at' => now()]
        );
        app(TenantSettingsService::class)->clearCacheForTenant($this->testTenantId);
    }

    private function policy(string $mode): void
    {
        DB::table('tenant_registration_policies')->updateOrInsert(
            ['tenant_id' => $this->testTenantId],
            ['registration_mode' => $mode, 'verification_level' => 'none', 'post_verification' => 'activate',
             'fallback_mode' => 'none', 'require_email_verify' => 1, 'is_active' => 1, 'created_at' => now(), 'updated_at' => now()]
        );
    }

    private function noRoomLeft(): void
    {
        BillingSettings::set('automation_enabled', true, null);
        JoiningGate::swapAnswerForTesting(fn (int $id): array => ['tenant_id' => $id, 'active' => 5, 'max' => 5]);
    }

    private function joining(): mixed
    {
        return $this->apiGet('/v2/tenant/bootstrap')->assertOk()->json('data.joining');
    }

    public function test_it_says_who_can_join_and_keeps_up_with_a_change(): void
    {
        $this->assertSame('open', $this->joining());

        // The rest of the answer is cached by now; this must not be.
        $this->whoCanJoin('invite_only');
        $this->assertSame('invite_only', $this->joining());

        $this->whoCanJoin('closed');
        $this->assertSame('closed', $this->joining());
    }

    /** @dataProvider rulesThatStillLetAnyoneApply */
    public function test_a_rule_that_still_lets_anyone_apply_is_open(string $mode): void
    {
        $this->policy($mode);

        $this->assertSame('open', $this->joining());
    }

    /** @return array<string, array{string}> */
    public static function rulesThatStillLetAnyoneApply(): array
    {
        return [
            'an administrator approves' => ['open_with_approval'],
            'identity check' => ['verified_identity'],
            'government ID' => ['government_id'],
        ];
    }

    public function test_the_platform_teams_invite_only_rule_counts_too(): void
    {
        $this->policy('invite_only');

        $this->assertSame('invite_only', $this->joining());
    }

    public function test_a_community_with_no_room_left_is_closed_and_does_not_say_why(): void
    {
        $this->noRoomLeft();

        $response = $this->apiGet('/v2/tenant/bootstrap')->assertOk();

        $this->assertSame('closed', $response->json('data.joining'));
        $this->assertStringNotContainsString('registration_mode', (string) $response->getContent());
        $this->assertStringNotContainsString('max_users', (string) $response->getContent());
    }

    /**
     * The phone app's copy of the community can be hours old, so its sign-in and
     * sign-up pages ask again (registration-info). They must hear what the websites
     * hear: "no room left" used to reach the phone only as a refusal, after the
     * whole form had been filled in.
     *
     * @dataProvider everyAnswer
     */
    public function test_the_phone_app_hears_the_same_answer(string $setting, bool $full, string $expected): void
    {
        $this->whoCanJoin($setting);
        if ($full) {
            $this->noRoomLeft();
        }

        $phone = $this->apiGet('/v2/auth/registration-info')->assertOk();

        $this->assertSame($expected, $phone->json('data.joining'));
        $this->assertSame($expected, $this->joining(), 'the websites must hear the same');
        $this->assertSame($setting !== 'closed', $phone->json('data.can_register'), 'app versions already in the stores read this: it must not change');
    }

    /** @return array<string, array{string, bool, string}> */
    public static function everyAnswer(): array
    {
        return [
            'anyone can join' => ['open', false, 'open'],
            'a code is needed' => ['invite_only', false, 'invite_only'],
            'closed' => ['closed', false, 'closed'],
            'no room left' => ['open', true, 'closed'],
            'no room left, even with a code' => ['invite_only', true, 'closed'],
        ];
    }

    public function test_a_check_that_fails_never_takes_the_website_down(): void
    {
        $this->whoCanJoin('invite_only');
        $this->joining();

        $broken = new class extends TenantSettingsService {
            public function get(int $tenantId, string $key, mixed $default = null): mixed
            {
                if (str_contains($key, 'registration_mode')) {
                    throw new \RuntimeException('settings unavailable');
                }

                return parent::get($tenantId, $key, $default);
            }
        };
        $this->app->instance(TenantSettingsService::class, $broken);

        $this->assertSame('open', $this->joining(), 'the site must behave as it always did, not fail');
    }
}
