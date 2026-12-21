<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Gdpr;

use App\I18n\LocaleContext;
use App\Models\User;
use App\Services\Enterprise\GdprService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\App;
use Tests\Laravel\TestCase;

/**
 * E-145 privacy-09 — a data export produced by STAFF (an admin handling an
 * Article 15 request, or the final export during a DPO-managed erasure) must
 * be labelled in the MEMBER's chosen language, not the language of whoever
 * pressed the button.
 *
 * GdprService::generateDataExport() renders data.html and README.txt with
 * emails_misc.gdpr_export.* strings and used to run them in the caller's
 * locale. The member's own self-service download is a different code path
 * (MemberDataExportService) and is not involved.
 */
final class StaffDataExportLocaleTest extends TestCase
{
    use DatabaseTransactions;

    private ?string $originalStoragePath = null;

    protected function setUp(): void
    {
        parent::setUp();
        $this->originalStoragePath = getenv('STORAGE_PATH') ?: null;
        putenv('STORAGE_PATH=' . rtrim(sys_get_temp_dir(), '/\\') . '/e145-p09-' . getmypid());
    }

    protected function tearDown(): void
    {
        if ($this->originalStoragePath === null) {
            putenv('STORAGE_PATH');
        } else {
            putenv('STORAGE_PATH=' . $this->originalStoragePath);
        }
        parent::tearDown();
    }

    public function test_a_staff_generated_export_is_labelled_in_the_members_language(): void
    {
        $member = User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'preferred_language' => 'de',
        ]);

        // The member of staff works in English.
        App::setLocale('en');

        $zipPath = (new GdprService($this->testTenantId))->generateDataExport((int) $member->id);

        try {
            $zip = new \ZipArchive();
            $this->assertTrue($zip->open($zipPath) === true, 'the export archive should open');
            $html = (string) $zip->getFromName('data.html');
            $readme = (string) $zip->getFromName('README.txt');
            $zip->close();
        } finally {
            if (is_file($zipPath)) {
                @unlink($zipPath);
            }
        }

        // Expected strings are rendered under a real locale switch. German,
        // because tests load only en, ga and de (config app.test_translation_locales).
        $memberHeading = (string) LocaleContext::withLocale('de', static fn () => __('emails_misc.gdpr_export.html_heading'));
        $enHeading = (string) LocaleContext::withLocale('en', static fn () => __('emails_misc.gdpr_export.html_heading'));
        $memberIntro = (string) LocaleContext::withLocale('de', static fn () => __('emails_misc.gdpr_export.readme_intro'));
        $this->assertNotSame($enHeading, $memberHeading, 'precondition: the heading is translated into German');

        $this->assertStringContainsString(
            htmlspecialchars($memberHeading),
            $html,
            'data.html must be headed in the member\'s language'
        );
        $this->assertStringNotContainsString(
            htmlspecialchars($enHeading),
            $html,
            'data.html must not be headed in the staff member\'s language'
        );
        $this->assertStringContainsString(
            $memberIntro,
            $readme,
            'README.txt must be written in the member\'s language'
        );

        $this->assertSame('en', App::getLocale(), "the staff member's locale must be restored afterwards");
    }
}
