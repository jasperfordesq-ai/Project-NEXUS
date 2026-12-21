<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Controllers;

use App\Models\Event;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * E-145 data-04: GET /v2/admin/reports/events/export runs against the real
 * schema. It counted attendees from an event_attendees table that does not
 * exist, so every format answered a 500. ReportExportServiceTest mocks
 * DB::select and could never see it.
 */
class AdminReportEventsExportTest extends TestCase
{
    use DatabaseTransactions;

    public function test_events_export_counts_attendees_from_event_rsvps(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $event = Event::factory()->forTenant($this->testTenantId)->create([
            'title' => 'E145 export probe event',
            'location' => 'Community hall',
            'start_time' => now()->addDays(3),
            'start_date' => now()->addDays(3),
            'end_time' => now()->addDays(3)->addHours(2),
        ]);

        // going + attended (checked in) count; interested / cancelled do not.
        foreach (['going', 'going', 'attended', 'interested', 'cancelled'] as $status) {
            $member = User::factory()->forTenant($this->testTenantId)->create();
            DB::table('event_rsvps')->insert([
                'tenant_id' => $this->testTenantId,
                'event_id' => $event->id,
                'user_id' => $member->id,
                'status' => $status,
                'created_at' => now(),
            ]);
        }

        Sanctum::actingAs($admin);
        $response = $this->get('/api/v2/admin/reports/events/export?format=csv', [
            'X-Tenant-ID' => (string) $this->testTenantId,
            'Accept' => 'text/csv',
        ]);

        $response->assertStatus(200);
        $csv = $response->getContent();
        $this->assertIsString($csv);

        // Parse as CSV, not line by line: a quoted cell (an address) may hold a newline.
        $stream = fopen('php://temp', 'r+');
        fwrite($stream, $csv);
        rewind($stream);
        $row = null;
        while (($cells = fgetcsv($stream, null, ',', '"', '')) !== false) {
            if (($cells[0] ?? null) === (string) $event->id) {
                $row = $cells;
                break;
            }
        }
        fclose($stream);
        $this->assertNotNull($row, 'The event must be in the export.');
        // Headers: ID, Title, Location, Start Time, End Time, Max Attendees, Attendees, Status, Organizer
        $this->assertSame('E145 export probe event', $row[1]);
        $this->assertSame('3', $row[6]);
    }
}
