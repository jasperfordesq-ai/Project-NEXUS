<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Controllers;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\TenantSettingsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * "Who can join" decides whether a single new person can get in. When one
 * community's changed (joining audit, November 2026) nobody could say who had
 * done it, or what it was before: the change was written over the old value and
 * only the NAME of the setting went to the server log.
 *
 * Every screen that can change it now leaves a row with the old and the new
 * rule, and the Settings page says who changed it last.
 */
final class WhoCanJoinChangesAreRecordedTest extends TestCase
{
    use DatabaseTransactions;

    private const ACTION = 'registration_mode_changed';

    protected function setUp(): void
    {
        parent::setUp();
        TenantContext::setById($this->testTenantId);
        DB::table('tenant_registration_policies')->where('tenant_id', $this->testTenantId)->delete();
        $this->setting('general.registration_mode', 'open');
        $this->setting('general.admin_approval', 'false');
        $this->setting('admin_approval', 'false');
        app(TenantSettingsService::class)->clearCacheForTenant($this->testTenantId);
    }

    private function setting(string $key, string $value): void
    {
        DB::table('tenant_settings')->updateOrInsert(
            ['tenant_id' => $this->testTenantId, 'setting_key' => $key],
            ['setting_value' => $value, 'setting_type' => 'string', 'updated_at' => now()]
        );
    }

    private function admin(): User
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create([
            'first_name' => 'Aoife', 'last_name' => 'Brennan',
        ]);
        Sanctum::actingAs($admin, ['*']);

        return $admin;
    }

    /** Platform staff, whose own account is in another community. */
    private function platformTeam(): User
    {
        $user = User::factory()->forTenant(999)->admin()->create(['first_name' => 'Pat', 'last_name' => 'Platform']);
        DB::table('users')->where('id', $user->id)->update(['is_super_admin' => 1, 'is_god' => 1]);
        Sanctum::actingAs($user->fresh(), ['*']);

        return $user;
    }

    /** @return list<array{user_id: int, details: array<string, mixed>}> */
    private function recorded(): array
    {
        return DB::table('activity_log')
            ->where('tenant_id', $this->testTenantId)
            ->where('action', self::ACTION)
            ->orderBy('id')
            ->get()
            ->map(static fn ($row): array => [
                'user_id' => (int) $row->user_id,
                'details' => json_decode((string) $row->details, true),
            ])->all();
    }

    private function change(string $from, string $to, int $by): array
    {
        return [
            'user_id' => $by,
            'details' => ['code' => self::ACTION, 'params' => ['old_mode' => $from, 'new_mode' => $to]],
        ];
    }

    public function test_changing_it_on_the_settings_page_records_who_the_old_rule_and_the_new_one(): void
    {
        $admin = $this->admin();

        $this->apiPut('/v2/admin/settings', ['registration_mode' => 'invite_only'])->assertOk();
        $this->apiPut('/v2/admin/settings', ['registration_mode' => 'closed'])->assertOk();

        $this->assertSame([
            $this->change('open', 'invite_only', (int) $admin->id),
            $this->change('invite_only', 'closed', (int) $admin->id),
        ], $this->recorded());
    }

    public function test_saving_the_settings_page_without_changing_it_records_nothing(): void
    {
        $this->admin();

        $this->apiPut('/v2/admin/settings', ['registration_mode' => 'open', 'footer_text' => 'Hello'])->assertOk();

        $this->assertSame([], $this->recorded());
    }

    public function test_a_refused_change_records_nothing(): void
    {
        $this->admin();

        $this->apiPut('/v2/admin/settings', ['registration_mode' => 'nonsense'])->assertStatus(422);

        $this->assertSame([], $this->recorded());
    }

    public function test_turning_member_approval_on_is_a_change_to_who_can_join(): void
    {
        $by = $this->platformTeam();

        $this->apiPut('/v2/admin/settings', ['admin_approval' => 'true'])->assertOk();

        $this->assertSame([$this->change('open', 'open_with_approval', (int) $by->id)], $this->recorded());
    }

    public function test_the_registration_policy_page_records_it_too(): void
    {
        $by = $this->platformTeam();

        $this->apiPut('/v2/admin/config/registration-policy', ['registration_mode' => 'invite_only'])->assertOk();

        $this->assertSame([$this->change('open', 'invite_only', (int) $by->id)], $this->recorded());
    }

    public function test_the_system_configuration_page_records_it_too(): void
    {
        $admin = $this->admin();

        $this->apiPut('/v2/admin/enterprise/config', ['registration_enabled' => false])->assertOk();
        // Resetting the page takes the community back to the default, "open".
        $this->apiPost('/v2/admin/enterprise/config/reset', ['keys' => ['registration_enabled']])->assertOk();

        $this->assertSame([
            $this->change('open', 'closed', (int) $admin->id),
            $this->change('closed', 'open', (int) $admin->id),
        ], $this->recorded());
    }

    public function test_the_settings_page_says_who_changed_it_last_and_what_it_was(): void
    {
        $this->admin();
        $this->apiGet('/v2/admin/settings')->assertOk()->assertJsonPath('data.registration_mode_last_change', null);

        // Someone from another community's staff: the Activity Log lists people
        // by their own community, so this is the only place it would show.
        $this->platformTeam();
        $this->apiPut('/v2/admin/settings', ['registration_mode' => 'invite_only'])->assertOk();

        $this->admin();
        $this->apiGet('/v2/admin/settings')->assertOk()
            ->assertJsonPath('data.registration_mode_last_change.old_mode', 'open')
            ->assertJsonPath('data.registration_mode_last_change.new_mode', 'invite_only')
            ->assertJsonPath('data.registration_mode_last_change.changed_by', 'Pat Platform')
            ->assertJsonPath('data.registration_mode_last_change.changed_at', fn ($at): bool => is_string($at) && strtotime($at) !== false);
    }

    public function test_another_communitys_change_is_never_shown(): void
    {
        $by = User::factory()->forTenant(999)->admin()->create();
        DB::table('activity_log')->insert([
            'tenant_id' => 999, 'user_id' => $by->id, 'action' => self::ACTION, 'is_public' => 0,
            'details' => json_encode(['code' => self::ACTION, 'params' => ['old_mode' => 'open', 'new_mode' => 'closed']]),
            'created_at' => now(),
        ]);
        $this->admin();

        $this->apiGet('/v2/admin/settings')->assertOk()->assertJsonPath('data.registration_mode_last_change', null);
    }

    public function test_the_activity_log_can_put_it_into_words(): void
    {
        $this->admin();
        $this->apiPut('/v2/admin/settings', ['registration_mode' => 'closed'])->assertOk();

        $row = collect($this->apiGet('/v2/admin/dashboard/activity')->assertOk()->json('data'))
            ->firstWhere('action', self::ACTION);

        $this->assertSame(self::ACTION, $row['description_code']);
        $this->assertSame(['old_mode' => 'open', 'new_mode' => 'closed'], $row['description_params']);
        $this->assertNull($row['description']);
    }
}
