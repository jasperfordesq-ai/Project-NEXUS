<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\E145R3;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/** E-145 r3-files-02 — the download of a ranked poll says what the results screen says. */
final class R3Files02RankedPollExportTest extends TestCase
{
    use DatabaseTransactions;

    public function test_a_ranked_poll_exports_the_results_shown_on_screen(): void
    {
        $creator = $this->member();
        [$pollId, $options] = $this->poll($creator, 'ranked');
        foreach ([[1, 0], [1, 0], [0, 1]] as $order) {
            $voter = $this->member();
            foreach ($order as $index => $optionIndex) {
                DB::table('poll_rankings')->insert([
                    'tenant_id' => $this->testTenantId, 'poll_id' => $pollId, 'user_id' => $voter->id,
                    'option_id' => $options[$optionIndex], 'rank' => $index + 1, 'created_at' => now(),
                ]);
            }
        }
        Sanctum::actingAs($creator, ['*']);

        $rows = $this->export($pollId);

        $this->assertSame([['Option', 'Votes'], ['Coffee', '2'], ['Tea', '1']], array_slice($rows, 0, 3));
        $screen = $this->apiGet("/v2/polls/{$pollId}/ranked-results")->assertStatus(200)->json('data.ranked_results.results');
        $this->assertSame(
            array_map(static fn (array $row): array => [$row['text'], (string) $row['votes']], $screen),
            array_slice($rows, 1, 2),
        );
    }

    public function test_a_standard_poll_still_exports_its_votes(): void
    {
        $creator = $this->member();
        [$pollId, $options] = $this->poll($creator, 'standard');
        DB::table('poll_votes')->insert([
            'tenant_id' => $this->testTenantId, 'poll_id' => $pollId, 'option_id' => $options[1],
            'user_id' => $this->member()->id, 'created_at' => now(),
        ]);
        Sanctum::actingAs($creator, ['*']);

        $this->assertSame([['Option', 'Votes'], ['Tea', '0'], ['Coffee', '1']], $this->export($pollId));
    }

    /** @return list<list<string|null>> */
    private function export(int $pollId): array
    {
        $csv = (string) $this->apiGet("/v2/polls/{$pollId}/export")->assertStatus(200)->getContent();

        return array_map(static fn (string $line): array => str_getcsv($line), explode("\n", trim($csv)));
    }

    private function member(): User
    {
        return User::factory()->forTenant($this->testTenantId)->create(['status' => 'active', 'is_approved' => true]);
    }

    /** @return array{0: int, 1: list<int>} */
    private function poll(User $creator, string $type): array
    {
        $pollId = (int) DB::table('polls')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => $creator->id, 'question' => 'Drink?',
            'poll_type' => $type, 'is_active' => 1, 'created_at' => now(),
        ]);
        $options = [];
        foreach (['Tea', 'Coffee'] as $label) {
            $options[] = (int) DB::table('poll_options')->insertGetId([
                'tenant_id' => $this->testTenantId, 'poll_id' => $pollId, 'label' => $label,
            ]);
        }

        return [$pollId, $options];
    }
}
