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
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/** F-520 (E-145 r3-xtenant-08) — an edit or delete that touched nothing says "not found", not "done". */
final class F520NothingChangedIsNotFoundTest extends TestCase
{
    use DatabaseTransactions;

    private User $admin;

    protected function setUp(): void
    {
        parent::setUp();
        DB::table('tenants')->where('id', $this->testTenantId)->update([
            'features' => json_encode(['marketplace' => true, 'fadp_compliance' => true, 'member_premium' => true]),
        ]);
        TenantContext::reset();
        TenantContext::setById($this->testTenantId);
        $this->admin = User::factory()->forTenant($this->testTenantId)->admin()->create(['status' => 'active', 'is_approved' => true]);
        Sanctum::actingAs($this->admin, ['*']);
    }

    /** @return array<string, array{0: string, 1: string, 2: string}> */
    public static function routes(): array
    {
        return [
            'faq delete' => ['DELETE', '/v2/admin/help/faqs/', 'help_faqs'],
            'faq update' => ['PUT', '/v2/admin/help/faqs/', 'help_faqs'],
            'premium tier delete' => ['DELETE', '/v2/admin/member-premium/tiers/', 'member_premium_tiers'],
            'processing activity delete' => ['DELETE', '/v2/admin/fadp/processing-activities/', 'fadp_processing_activities'],
            'saved search delete' => ['DELETE', '/v2/marketplace/saved-searches/', 'marketplace_saved_searches'],
            'collection delete' => ['DELETE', '/v2/marketplace/collections/', 'marketplace_collections'],
            'newsletter update' => ['PUT', '/v2/admin/newsletters/', 'newsletters'],
        ];
    }

    #[DataProvider('routes')]
    public function test_only_a_record_of_the_community_can_be_reported_as_changed(string $method, string $path, string $table): void
    {
        $body = $table === 'help_faqs' ? ['question' => 'Changed?'] : ['subject' => 'Changed'];
        $body = $method === 'PUT' ? $body : [];
        $foreign = $this->row($table, 999);
        $before = DB::table($table)->where('id', $foreign)->first();

        $this->request($method, $path . $foreign, $body)->assertStatus(404)->assertJsonStructure(['errors' => [['code', 'message']]]);
        $this->request($method, $path . '2000000000', $body)->assertStatus(404);
        $this->assertEquals($before, DB::table($table)->where('id', $foreign)->first());

        $own = $this->row($table, $this->testTenantId);
        $this->request($method, $path . $own, $body)->assertStatus(200);
        if ($method === 'PUT') {
            // Saving the same values again changes no row, and is still a success.
            $this->request($method, $path . $own, $body)->assertStatus(200);
        }
    }

    /** @param array<string, mixed> $body */
    private function request(string $method, string $path, array $body): \Illuminate\Testing\TestResponse
    {
        return $method === 'PUT' ? $this->apiPut($path, $body) : $this->apiDelete($path);
    }

    private function row(string $table, int $tenantId): int
    {
        return (int) DB::table($table)->insertGetId(['tenant_id' => $tenantId] + match ($table) {
            'help_faqs' => ['category' => 'General', 'question' => 'Q?', 'answer' => 'A'],
            'member_premium_tiers' => ['name' => 'T', 'slug' => 'f520-' . uniqid(), 'features' => '[]'],
            'fadp_processing_activities' => ['activity_name' => 'A', 'purpose' => 'P', 'legal_basis' => 'consent', 'data_categories' => '[]', 'retention_period' => '1 year', 'is_active' => 1],
            'marketplace_saved_searches', 'marketplace_collections' => ['name' => 'N', 'user_id' => $this->admin->id],
            'newsletters' => ['name' => 'N', 'subject' => 'S', 'content' => 'x', 'status' => 'draft', 'created_by' => $this->admin->id],
        });
    }
}
