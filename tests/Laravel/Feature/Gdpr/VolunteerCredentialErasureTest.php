<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Gdpr;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Tests\Laravel\TestCase;

/**
 * F-662 (E-145): erasure step 3o read each vol_credentials row as an object
 * (`$credential->id`), but GdprService::query() fetches associative arrays.
 * For any member with an uploaded credential the read threw, the step's
 * try/catch swallowed it, and every later delete in step 3o was skipped:
 * the credential itself, its file, accessibility needs (incl. emergency
 * contacts), wellbeing check-ins, safeguarding preferences and more.
 *
 * The existing VolunteeringErasureTest never creates a credential row, so it
 * could not see this.
 */
class VolunteerCredentialErasureTest extends TestCase
{
    use DatabaseTransactions;

    public function test_erasure_of_a_member_with_a_credential_removes_it_and_the_rest_of_the_volunteering_step(): void
    {
        Storage::fake('local');

        $tenantId = $this->testTenantId;
        TenantContext::setById($tenantId);

        $user = User::factory()->forTenant($tenantId)->create();
        $other = User::factory()->forTenant($tenantId)->create();
        TenantContext::setById($tenantId);

        $relative = "volunteer-credentials/{$tenantId}/cred-" . uniqid() . '.pdf';
        Storage::disk('local')->put($relative, '%PDF-1.4 fake vetting scan');

        DB::table('vol_credentials')->insert([
            'tenant_id' => $tenantId,
            'user_id' => $user->id,
            'credential_type' => 'first_aid',
            'file_url' => 'private:' . $relative,
            'file_name' => 'cert.pdf',
            'status' => 'pending',
        ]);
        DB::table('vol_accessibility_needs')->insert([
            'tenant_id' => $tenantId,
            'user_id' => $user->id,
            'need_type' => 'mobility',
            'description' => 'Uses a wheelchair',
            'emergency_contact_name' => 'Emergency Contact',
            'emergency_contact_phone' => '+1 555 123 4567',
        ]);
        // Control: another member's rows must survive.
        DB::table('vol_accessibility_needs')->insert([
            'tenant_id' => $tenantId,
            'user_id' => $other->id,
            'need_type' => 'hearing',
            'description' => 'Control row',
        ]);

        (new GdprService($tenantId))->executeAccountDeletion($user->id);

        $this->assertSame(
            0,
            DB::table('vol_credentials')->where('user_id', $user->id)->where('tenant_id', $tenantId)->count(),
            'the member\'s credential row must be deleted'
        );
        $this->assertFalse(
            Storage::disk('local')->exists($relative),
            'the uploaded credential file must be deleted'
        );
        $this->assertSame(
            0,
            DB::table('vol_accessibility_needs')->where('user_id', $user->id)->where('tenant_id', $tenantId)->count(),
            'later deletes in the same erasure step must still run'
        );
        $this->assertSame(
            1,
            DB::table('vol_accessibility_needs')->where('user_id', $other->id)->where('tenant_id', $tenantId)->count(),
            'another member\'s rows are untouched'
        );
    }
}
