<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace Tests\Laravel\Unit\Services;

use App\Services\PollExportService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

class PollExportServiceTest extends TestCase
{
    use DatabaseTransactions;

    public function test_only_the_creator_gets_a_file(): void
    {
        $pollId = $this->poll();

        $this->assertNull((new PollExportService())->exportToCsv(0, 5));
        $this->assertNull((new PollExportService())->exportToCsv($pollId, 99));
        $this->assertSame("\"Option\",\"Votes\"\n\"Tea, green\",1\n\"Coffee\",0", (new PollExportService())->exportToCsv($pollId, 5));
    }

    public function test_a_poll_of_another_community_is_not_found(): void
    {
        $pollId = $this->poll();
        DB::table('polls')->where('id', $pollId)->update(['tenant_id' => 999]);

        $this->assertNull((new PollExportService())->exportToCsv($pollId, 5));
    }

    private function poll(): int
    {
        $pollId = (int) DB::table('polls')->insertGetId([
            'tenant_id' => $this->testTenantId, 'user_id' => 5, 'question' => 'Drink?', 'is_active' => 1, 'created_at' => now(),
        ]);
        foreach (['Tea, green', 'Coffee'] as $label) {
            $optionIds[] = (int) DB::table('poll_options')->insertGetId([
                'tenant_id' => $this->testTenantId, 'poll_id' => $pollId, 'label' => $label,
            ]);
        }
        DB::table('poll_votes')->insert([
            'tenant_id' => $this->testTenantId, 'poll_id' => $pollId, 'option_id' => $optionIds[0], 'user_id' => 7, 'created_at' => now(),
        ]);

        return $pollId;
    }
}
