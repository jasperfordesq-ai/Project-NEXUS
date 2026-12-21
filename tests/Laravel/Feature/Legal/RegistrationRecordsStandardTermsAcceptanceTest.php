<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Feature\Legal;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\LegalDocumentService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/**
 * F-651 (E-145 journeys-01) — the sign-up box says "I agree to the Terms of
 * Service and Privacy Policy". Every new community is seeded with standard
 * terms whose acceptance is required at 'login' (TenantDefaultsSeeder), but
 * LegalDocumentService::acceptAll() recorded only 'registration' documents.
 * So the tick was thrown away: the member had no acceptance row after
 * joining, was stopped at their first action with LEGAL_ACCEPTANCE_REQUIRED,
 * and the record then said they agreed at a later sign-in prompt.
 *
 * At sign-up the member has agreed to the two documents the box names, so
 * those are recorded whatever stage they are required at. A document the
 * box does not name keeps its own stage (it is asked for at sign-in).
 */
class RegistrationRecordsStandardTermsAcceptanceTest extends TestCase
{
    use DatabaseTransactions;

    public function test_signing_up_records_the_standard_terms_and_privacy_policy_set_up_for_sign_in(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();

        $termsVersion = $this->seedDocument($admin->id, 'terms', 'login');
        $privacyVersion = $this->seedDocument($admin->id, 'privacy', 'login');
        $guidelinesVersion = $this->seedDocument($admin->id, 'community_guidelines', 'login');

        $email = 'f651-' . uniqid() . '@gmail.com';
        $response = $this->apiPost('/v2/auth/register', [
            'first_name' => 'Terms',
            'last_name' => 'Tester',
            'email' => $email,
            'location' => 'Toronto, Canada',
            'phone' => '+15551234567',
            'password' => 'CoffeeMugSundayMorningPhpUnitTest2026',
            'password_confirmation' => 'CoffeeMugSundayMorningPhpUnitTest2026',
            'terms_accepted' => true,
            'form_started_at' => (int) (microtime(true) * 1000) - 6000,
            'latitude' => 43.6532,
            'longitude' => -79.3832,
        ]);

        $this->assertContains($response->getStatusCode(), [200, 201], 'Response body: ' . $response->getContent());

        $userId = (int) DB::table('users')
            ->where('tenant_id', $this->testTenantId)
            ->where('email', $email)
            ->value('id');
        $this->assertGreaterThan(0, $userId);

        foreach (['terms' => $termsVersion, 'privacy policy' => $privacyVersion] as $label => $versionId) {
            $method = DB::table('user_legal_acceptances')
                ->where('user_id', $userId)
                ->where('version_id', $versionId)
                ->value('acceptance_method');

            $this->assertSame(
                'registration',
                $method,
                "The member ticked the box naming the {$label}; joining must record that acceptance as 'registration'."
            );
        }

        $this->assertFalse(
            DB::table('user_legal_acceptances')
                ->where('user_id', $userId)
                ->where('version_id', $guidelinesVersion)
                ->exists(),
            'The sign-up box does not name the community guidelines, so joining must not record them as accepted.'
        );
    }

    public function test_a_terms_document_that_needs_no_acceptance_or_is_inactive_is_not_recorded(): void
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        $member = User::factory()->forTenant($this->testTenantId)->create();

        $noneVersion = $this->seedDocument($admin->id, 'terms', 'none');
        $inactiveVersion = $this->seedDocument($admin->id, 'privacy', 'login', false);

        TenantContext::setById($this->testTenantId);
        LegalDocumentService::acceptAll((int) $member->id, 'registration');

        $this->assertSame(
            0,
            DB::table('user_legal_acceptances')
                ->where('user_id', $member->id)
                ->whereIn('version_id', [$noneVersion, $inactiveVersion])
                ->count(),
            'Only active documents that require acceptance may be recorded at sign-up.'
        );
    }

    private function seedDocument(int $adminId, string $type, string $requiredFor, bool $active = true): int
    {
        $documentId = (int) DB::table('legal_documents')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'document_type' => $type,
            'title' => ucfirst($type),
            'slug' => $type . '-' . uniqid(),
            'requires_acceptance' => 1,
            'acceptance_required_for' => $requiredFor,
            'notify_on_update' => 0,
            'is_active' => $active ? 1 : 0,
            'created_by' => $adminId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $versionId = (int) DB::table('legal_document_versions')->insertGetId([
            'document_id' => $documentId,
            'version_number' => '1.0',
            'content' => 'The ' . $type . ' in force when this member joined.',
            'is_current' => 1,
            'is_draft' => 0,
            'effective_date' => now()->toDateString(),
            'created_by' => $adminId,
            'published_by' => $adminId,
            'published_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('legal_documents')->where('id', $documentId)
            ->update(['current_version_id' => $versionId]);

        return $versionId;
    }
}
