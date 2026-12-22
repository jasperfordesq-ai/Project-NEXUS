<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Polls;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Tests\Laravel\TestCase;

/** The polls migration can run twice, and fills in what old polls are missing. */
final class PollSchemaMigrationTest extends TestCase
{
    use DatabaseTransactions;

    /** ALTER TABLE commits, so the columns are in place before the test transaction opens. */
    public static function setUpBeforeClass(): void
    {
        parent::setUpBeforeClass();
        self::bootApplicationForClass();
        self::migration()->up();
    }

    public function test_the_columns_and_the_moderation_type_exist(): void
    {
        foreach (['group_id', 'closed_at', 'closed_by', 'results_notified_at', 'closing_reminder_sent_at', 'is_hidden'] as $column) {
            $this->assertTrue(Schema::hasColumn('polls', $column), $column);
        }
        $type = DB::select("SHOW COLUMNS FROM content_moderation_queue LIKE 'content_type'")[0]->Type;
        $this->assertStringEndsWith("'poll')", $type);
    }

    public function test_old_polls_get_their_group_and_closed_ones_never_announce(): void
    {
        $open = $this->poll(['end_date' => now()->addDay()]);
        $ended = $this->poll(['end_date' => now()->subDay()]);
        $inactive = $this->poll(['is_active' => 0]);
        DB::table('feed_activity')->insert([
            'tenant_id' => $this->testTenantId, 'user_id' => 1, 'source_type' => 'poll', 'source_id' => $open,
            'group_id' => 4321, 'is_visible' => 0, 'created_at' => now(),
        ]);

        self::migration()->up();

        $rows = DB::table('polls')->whereIn('id', [$open, $ended, $inactive])->get()->keyBy('id');
        $this->assertSame(4321, (int) $rows[$open]->group_id);
        $this->assertSame([1, 0], [(int) $rows[$open]->is_hidden, (int) $rows[$ended]->is_hidden]);
        $this->assertNull($rows[$ended]->group_id);
        $this->assertNull($rows[$open]->results_notified_at);
        $this->assertNotNull($rows[$ended]->results_notified_at);
        $this->assertNotNull($rows[$inactive]->results_notified_at);
    }

    /** @param array<string, mixed> $extra */
    private function poll(array $extra): int
    {
        return (int) DB::table('polls')->insertGetId($extra + [
            'tenant_id' => $this->testTenantId,
            'user_id' => User::factory()->forTenant($this->testTenantId)->create()->id,
            'question' => 'Old poll?', 'is_active' => 1, 'created_at' => now()->subWeek(),
        ]);
    }

    private static function migration(): object
    {
        return require base_path('database/migrations/2026_12_22_230000_add_group_and_lifecycle_columns_to_polls.php');
    }
}
