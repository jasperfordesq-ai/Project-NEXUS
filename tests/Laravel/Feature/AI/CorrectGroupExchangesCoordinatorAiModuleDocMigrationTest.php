<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\AI;

use App\Services\AI\AiModuleDocsService;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Support\Facades\DB;
use Tests\Laravel\TestCase;

/** The guide now says an exchange can wait for a coordinator; a guide an admin changed is left alone. */
final class CorrectGroupExchangesCoordinatorAiModuleDocMigrationTest extends TestCase
{
    use DatabaseTransactions;

    public function test_the_old_guide_is_replaced_and_an_edited_one_is_kept(): void
    {
        $migration = require base_path('database/migrations/2026_12_26_091000_correct_group_exchanges_ai_module_doc.php');
        $new = AiModuleDocsService::defaultSeed()['group_exchanges'];
        $added = strpos($new['body'], "\n\nWaiting for a coordinator:");
        $this->assertNotFalse($added);
        $old = substr($new['body'], 0, $added);
        $keywords = json_encode($new['keywords']);
        $this->assertSame(
            (new \ReflectionClassConstant($migration, 'SHIPPED'))->getValue(),
            hash('sha256', $new['title'] . "\n" . $old . "\n" . $keywords),
            'the fixture must be exactly the guide shipped before',
        );

        $row = static fn (int $tenantId, string $body): array => [
            'tenant_id' => $tenantId, 'module_slug' => 'group_exchanges', 'title' => $new['title'], 'body' => $body,
            'keywords' => $keywords, 'is_active' => 1,
        ];
        DB::table('ai_module_docs')->whereIn('tenant_id', [990121, 990122])->delete();
        DB::table('ai_module_docs')->insert([$row(990121, $old), $row(990122, $old . ' Our own note.')]);

        $migration->up();

        $body = static fn (int $tenantId): string => (string) DB::table('ai_module_docs')->where('tenant_id', $tenantId)->value('body');
        $this->assertSame($new['body'], $body(990121));
        $this->assertSame($old . ' Our own note.', $body(990122));
        $this->assertLessThanOrEqual(AiModuleDocsService::MAX_BODY_INJECT_CHARS, mb_strlen($new['body']));
    }
}
