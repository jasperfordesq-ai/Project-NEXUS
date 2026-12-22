<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use App\Services\ReportExportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** F-687 (E-145 r3-files-10) — three downloads follow the shared rule against spreadsheet formulas. */
final class F687ExportsUseTheSharedFormulaRuleTest extends TestCase
{
    use DatabaseTransactions;

    private const HIDDEN = ["\n=2+2", ' =2+2', "\t=2+2"];

    public function test_the_poll_export(): void
    {
        $member = $this->member();
        $pollId = (int) DB::table('polls')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'question' => 'Q?', 'is_active' => 1, 'created_at' => now(),
        ]);
        foreach ([...self::HIDDEN, 'Plain, "quoted"'] as $label) {
            DB::table('poll_options')->insert(['tenant_id' => $this->testTenantId, 'poll_id' => $pollId, 'label' => $label]);
        }

        $csv = (string) $this->apiGet("/v2/polls/{$pollId}/export")->assertStatus(200)->getContent();

        foreach (self::HIDDEN as $label) {
            $this->assertStringContainsString("\"'{$label}\",0", $csv);
        }
        $this->assertStringContainsString('"Plain, ""quoted""",0', $csv);
    }

    public function test_the_marketplace_export(): void
    {
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['marketplace' => true])]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        $member = $this->member();
        foreach ([...self::HIDDEN, 'Plain, "quoted"'] as $title) {
            DB::table('marketplace_listings')->insert([
                'tenant_id' => $this->testTenantId, 'user_id' => $member->id, 'title' => $title, 'description' => 'd',
                'status' => 'active', 'created_at' => now(), 'updated_at' => now(),
            ]);
        }

        $csv = (string) $this->apiGet('/v2/marketplace/listings/export-csv')->assertStatus(200)->json('data.csv');

        $handle = fopen('php://memory', 'w+');
        fwrite($handle, $csv);
        rewind($handle);
        $titles = [];
        while (($row = fgetcsv($handle, null, ',', '"', '')) !== false) {
            $titles[] = $row[1];
        }
        fclose($handle);
        $expected = ['title', ...array_map(static fn (string $title): string => "'" . $title, self::HIDDEN), 'Plain, "quoted"'];
        $this->assertEqualsCanonicalizing($expected, $titles);
    }

    public function test_the_admin_reports_export(): void
    {
        $service = app(ReportExportService::class);
        $rule = new \ReflectionMethod($service, 'sanitizeCsvCell');

        foreach (self::HIDDEN as $text) {
            $this->assertSame("'" . $text, $rule->invoke($service, $text));
        }
        // Numbers stay numbers, so a spreadsheet can still add them up.
        $this->assertSame(-5, $rule->invoke($service, -5));
        $this->assertSame('Plain', $rule->invoke($service, 'Plain'));
    }

    private function member(): User
    {
        $member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($member, ['*']);

        return $member;
    }
}
