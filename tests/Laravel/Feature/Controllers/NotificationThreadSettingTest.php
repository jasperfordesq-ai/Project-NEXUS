<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * E-145 data-04: POST /v2/notifications/settings with context_type=thread
 * looked the thread up in a message_threads table that does not exist, so
 * it always answered a 500.
 *
 * No table matches what that setting would mean: message conversations live
 * in `conversations`, while the only reader of 'thread' settings
 * (NotificationDispatcher::getFrequencySetting) treats the id as a group
 * discussion — and nothing dispatches with a 'thread' context at all. So a
 * saved per-conversation setting could never take effect. The endpoint now
 * says so with a clear, translated 422 and writes nothing.
 */
class NotificationThreadSettingTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_per_conversation_setting_is_refused_cleanly_and_nothing_is_saved(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $response = $this->apiPost('/v2/notifications/settings', [
            'context_type' => 'thread',
            'context_id' => 123,
            'frequency' => 'daily',
        ]);

        $response->assertStatus(422);
        $response->assertJsonPath('success', false);
        $response->assertJsonPath('code', 'THREAD_SETTINGS_UNAVAILABLE');
        $response->assertJsonPath('error', __('api_controllers_2.users.thread_notification_settings_unavailable'));
        $this->assertNotSame(
            'api_controllers_2.users.thread_notification_settings_unavailable',
            $response->json('error'),
            'The refusal must be a real translated sentence, not a raw key.'
        );

        $this->assertSame(0, DB::table('notification_settings')
            ->where('user_id', $member->id)
            ->where('context_type', 'thread')
            ->count());
    }

    public function test_the_global_setting_still_saves(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create();
        Sanctum::actingAs($member);

        $this->apiPost('/v2/notifications/settings', [
            'context_type' => 'global',
            'frequency' => 'daily',
        ])->assertStatus(200);

        $this->assertSame('daily', DB::table('notification_settings')
            ->where('user_id', $member->id)
            ->where('context_type', 'global')
            ->value('frequency'));
    }
}
