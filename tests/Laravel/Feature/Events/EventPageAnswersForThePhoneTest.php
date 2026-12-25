<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Events;

use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\Config;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\Feature\Events\Concerns\BuildsEventRegistrationFormFixtures;
use Tests\Laravel\TestCase;

/**
 * Three answers the phone's event page depends on: a postponed event still takes an
 * interest, a closed sign-up says it is closed, and reminders can be put back to the
 * community's own from an app that sends the revision in the address.
 */
final class EventPageAnswersForThePhoneTest extends TestCase
{
    use DatabaseTransactions;
    use BuildsEventRegistrationFormFixtures;

    private const CONTRACT = ['X-Events-Contract' => '2'];

    protected function setUp(): void
    {
        parent::setUp();
        Config::set('events.notification_delivery.mode', 'outbox_authoritative');
        Config::set('events.notification_delivery.consumer_enabled', true);
        Config::set('events.registration.default_capacity_pool_key', 'event');
        Config::set('events.registration.legacy_dual_read', true);
        Config::set('events.registration.legacy_dual_write', true);
        DB::table('tenant_settings')
            ->where('tenant_id', $this->testTenantId)
            ->where('setting_key', 'events.notification_delivery_mode')
            ->delete();
    }

    public function test_a_member_can_be_interested_in_a_postponed_event_but_not_a_cancelled_one(): void
    {
        [$eventId] = $this->registrationEvent((int) $this->eventUser()->id);
        Sanctum::actingAs($this->eventUser(), ['*']);

        // The older column says 'cancelled' for both.
        DB::table('events')->where('id', $eventId)->update(['status' => 'cancelled', 'operational_status' => 'postponed']);
        $this->apiPost("/v2/events/{$eventId}/rsvp", ['status' => 'interested'], self::CONTRACT)
            ->assertOk()
            ->assertJsonPath('data.relationship.engagement.state', 'interested');

        DB::table('events')->where('id', $eventId)->update(['operational_status' => 'cancelled']);
        $refused = $this->apiPost("/v2/events/{$eventId}/rsvp", ['status' => 'interested'], self::CONTRACT);
        self::assertGreaterThanOrEqual(400, $refused->getStatusCode());
    }

    public function test_going_outside_the_sign_up_dates_says_that_sign_up_is_closed(): void
    {
        $owner = $this->eventUser();
        [$eventId] = $this->registrationEvent((int) $owner->id);
        $event = DB::table('events')->where('id', $eventId)->first(['occurrence_key', 'start_time']);
        DB::table('event_registration_settings')->insert([
            'tenant_id' => $this->testTenantId,
            'event_id' => $eventId,
            'occurrence_key' => $event->occurrence_key,
            'revision' => 1,
            'status' => 'published',
            'approval_mode' => 'auto',
            'opens_at_utc' => now()->subDays(3),
            'closes_at_utc' => now()->subDay(),
            'event_starts_at_utc_snapshot' => $event->start_time,
            'event_timezone_snapshot' => 'UTC',
            'created_by' => $owner->id,
            'updated_by' => $owner->id,
            'published_by' => $owner->id,
            'published_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        Sanctum::actingAs($this->eventUser(), ['*']);
        $this->apiPost("/v2/events/{$eventId}/rsvp", ['status' => 'going'], self::CONTRACT)
            ->assertStatus(409)
            ->assertJsonPath('errors.0.code', 'EVENT_REGISTRATION_CLOSED')
            ->assertJsonPath('errors.0.message', __('event_registration.window_closed'));
    }

    public function test_reminders_can_be_reset_with_the_revision_in_the_address(): void
    {
        [$eventId] = $this->registrationEvent((int) $this->eventUser()->id);
        Sanctum::actingAs($this->eventUser(), ['*']);
        $this->apiPost("/v2/events/{$eventId}/rsvp", ['status' => 'going'], self::CONTRACT)->assertOk();
        $revision = (int) $this->apiGet("/v2/events/{$eventId}/reminders", self::CONTRACT)->assertOk()->json('data.revision');

        $this->apiDelete("/v2/events/{$eventId}/reminders?expected_revision={$revision}", [], self::CONTRACT)->assertOk();
        $this->apiDelete("/v2/events/{$eventId}/reminders?expected_revision=soon", [], self::CONTRACT)->assertStatus(422);
    }
}
