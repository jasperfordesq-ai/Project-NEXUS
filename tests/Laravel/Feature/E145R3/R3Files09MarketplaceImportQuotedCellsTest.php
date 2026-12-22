<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Core\TenantContext;
use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** E-145 r3-files-09 — the marketplace import reads quoted commas, quotes and line breaks. */
final class R3Files09MarketplaceImportQuotedCellsTest extends TestCase
{
    use DatabaseTransactions;

    public function test_quoted_cells_are_read_whole(): void
    {
        DB::table('tenants')->where('id', $this->testTenantId)->update(['features' => json_encode(['marketplace' => true])]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        $member = User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($member, ['*']);

        $csv = "Title,Description,Location\r\n"
            . "\"Chair, blue\",A good item,Town\r\n"
            . "Table,\"Line one is here\nLine two, with \"\"quotes\"\"\",Town\r\n"
            . "Too,few\r\n"
            . "Lamp,Plain row,Town\r\n";

        $response = $this->post(
            '/api/v2/marketplace/listings/import-csv',
            ['file' => UploadedFile::fake()->createWithContent('items.csv', $csv)],
            $this->withTenantHeader(),
        )->assertStatus(201);

        $this->assertSame(3, $response->json('data.created'));
        $this->assertSame([__('api.marketplace_listing_csv_column_mismatch', ['row' => 4])], $response->json('data.errors'));
        $this->assertSame([
            'Chair, blue' => 'A good item',
            'Table' => "Line one is here\nLine two, with \"quotes\"",
            'Lamp' => 'Plain row',
        ], DB::table('marketplace_listings')->where('user_id', $member->id)->orderBy('id')->pluck('description', 'title')->all());
    }
}
