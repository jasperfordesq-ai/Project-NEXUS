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
 * E-145 data-01: every newsletter endpoint that evaluates audience rules must
 * answer a clear 422 for a rule the server cannot apply, instead of dropping
 * the rule and widening the audience (preview, save, update, recipient count,
 * send).
 */
class AdminNewsletterSegmentRuleRefusalTest extends TestCase
{
    use DatabaseTransactions;

    private const UNSUPPORTED = [['field' => 'community_rank', 'operator' => 'greater_than', 'value' => '1']];

    private function actAsAdmin(): User
    {
        $admin = User::factory()->forTenant($this->testTenantId)->admin()->create();
        Sanctum::actingAs($admin);

        return $admin;
    }

    private function assertRefused(\Illuminate\Testing\TestResponse $response): void
    {
        $response->assertStatus(422);
        $this->assertSame(
            __('api.newsletter_segment_rule_unsupported'),
            $response->json('errors.0.message')
        );
    }

    private function insertSegment(array $rules): int
    {
        return (int) DB::table('newsletter_segments')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'name' => 'Legacy segment ' . uniqid('', true),
            'rules' => json_encode($rules),
            'match_type' => 'all',
            'is_active' => 1,
        ]);
    }

    public function test_preview_refuses_a_rule_the_server_cannot_apply(): void
    {
        $this->actAsAdmin();

        $this->assertRefused($this->apiPost('/v2/admin/newsletters/segments/preview', [
            'match_type' => 'all',
            'rules' => self::UNSUPPORTED,
        ]));
    }

    public function test_preview_refuses_the_retired_activity_score_rule_cleanly(): void
    {
        // E-145 data-03: this rule queried a missing user_metrics table and the
        // preview answered a 500. It is now a clear, translated 422.
        $this->actAsAdmin();

        $this->assertRefused($this->apiPost('/v2/admin/newsletters/segments/preview', [
            'match_type' => 'all',
            'rules' => [['field' => 'activity_score', 'operator' => 'greater_than', 'value' => '1']],
        ]));
    }

    public function test_preview_accepts_the_rules_the_form_offers(): void
    {
        $this->actAsAdmin();

        $response = $this->apiPost('/v2/admin/newsletters/segments/preview', [
            'match_type' => 'any',
            'rules' => [
                ['field' => 'transaction_count', 'operator' => 'greater_than', 'value' => '2'],
                ['field' => 'email_open_rate', 'operator' => 'greater_than', 'value' => '50'],
                ['field' => 'email_click_rate', 'operator' => 'less_than', 'value' => '10'],
                ['field' => 'login_recency', 'operator' => 'less_than', 'value' => '30'],
            ],
        ]);

        $response->assertStatus(200);
        $this->assertIsInt($response->json('data.matching_count'));
    }

    public function test_save_refuses_and_stores_nothing(): void
    {
        $this->actAsAdmin();
        $before = DB::table('newsletter_segments')->where('tenant_id', $this->testTenantId)->count();

        $this->assertRefused($this->apiPost('/v2/admin/newsletters/segments', [
            'name' => 'Top ten',
            'match_type' => 'all',
            'rules' => self::UNSUPPORTED,
        ]));

        $this->assertSame($before, DB::table('newsletter_segments')->where('tenant_id', $this->testTenantId)->count());
    }

    public function test_update_refuses_and_keeps_the_old_rules(): void
    {
        $this->actAsAdmin();
        $rules = [['field' => 'has_listings', 'operator' => 'equals', 'value' => '1']];
        $segmentId = $this->insertSegment($rules);

        $this->assertRefused($this->apiPut("/v2/admin/newsletters/segments/{$segmentId}", [
            'rules' => self::UNSUPPORTED,
        ]));

        $stored = json_decode((string) DB::table('newsletter_segments')->where('id', $segmentId)->value('rules'), true);
        $this->assertSame($rules, $stored);
    }

    public function test_recipient_count_refuses_a_saved_segment_with_an_unsupported_rule(): void
    {
        $this->actAsAdmin();
        $segmentId = $this->insertSegment(self::UNSUPPORTED);

        $this->assertRefused($this->apiPost('/v2/admin/newsletters/recipient-count', [
            'target_audience' => 'segment',
            'segment_id' => $segmentId,
        ]));
    }

    public function test_send_refuses_a_saved_segment_with_an_unsupported_rule_and_queues_nothing(): void
    {
        $admin = $this->actAsAdmin();
        User::factory()->forTenant($this->testTenantId)->create([
            'status' => 'active',
            'is_approved' => 1,
            'newsletter_opt_in' => 1,
        ]);
        $segmentId = $this->insertSegment(self::UNSUPPORTED);
        $newsletterId = (int) DB::table('newsletters')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'name' => 'Top ten only',
            'subject' => 'Top ten only',
            'content' => '<p>Hello</p>',
            'status' => 'draft',
            'target_audience' => 'segment',
            'segment_id' => $segmentId,
            'created_by' => $admin->id,
            'created_at' => now(),
        ]);

        $this->assertRefused($this->apiPost("/v2/admin/newsletters/{$newsletterId}/send"));

        $this->assertSame(0, DB::table('newsletter_queue')->where('newsletter_id', $newsletterId)->count());
        $this->assertSame('draft', DB::table('newsletters')->where('id', $newsletterId)->value('status'));
    }
}
