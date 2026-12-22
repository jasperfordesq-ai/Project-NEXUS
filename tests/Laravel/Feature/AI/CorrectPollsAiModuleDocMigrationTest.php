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

/** Communities still on the old polls guide get the new one; edited guides are kept. */
final class CorrectPollsAiModuleDocMigrationTest extends TestCase
{
    use DatabaseTransactions;

    private const TITLE = 'Polls — community decisions';
    private const OLD_BODY = "Polls (/polls) let the community decide things together — pick a date for a social, gather opinions or choose between ideas.\n\nCreating a poll: on the Polls page choose Create Poll. Write the question, add between 2 and 20 options, and choose:\n• Standard — each person picks one option\n• Ranked — each person puts the options in order of preference\nYou can also make votes anonymous and set an end date.\n\nVoting: each member votes once. To keep voting fair, the votes for each option stay hidden until the poll ends — only the poll's creator sees running totals. Everyone can see how many people have voted so far.\n\nResults: when the poll ends, everyone sees the votes and percentage for each option (ranked polls show the ranked result). Polls close automatically on their end date.\n\nIf a poll isn't anonymous, its creator is told when someone votes. The creator can delete their poll.\n\nExamples: \"Which Saturday for the autumn workshop?\", \"Which charity should we support?\", \"Vote for the photo competition winner\".";
    private const KEYWORDS = ['poll', 'polls', 'vote', 'voting', 'survey', 'decide', 'decision', 'create a poll'];

    public function test_the_old_guide_is_replaced_and_an_edited_one_is_kept(): void
    {
        $row = static fn (int $tenantId, string $body): array => [
            'tenant_id' => $tenantId, 'module_slug' => 'polls', 'title' => self::TITLE, 'body' => $body,
            'keywords' => json_encode(self::KEYWORDS), 'is_active' => 1,
        ];
        DB::table('ai_module_docs')->whereIn('tenant_id', [990111, 990112])->delete();
        DB::table('ai_module_docs')->insert([$row(990111, self::OLD_BODY), $row(990112, self::OLD_BODY . ' Our own note.')]);

        (require base_path('database/migrations/2026_12_22_233000_correct_polls_ai_module_doc.php'))->up();

        $body = static fn (int $tenantId): string => (string) DB::table('ai_module_docs')->where('tenant_id', $tenantId)->value('body');
        $this->assertSame(AiModuleDocsService::defaultSeed()['polls']['body'], $body(990111));
        $this->assertSame(self::OLD_BODY . ' Our own note.', $body(990112));
    }

    public function test_the_guide_fits_what_the_assistant_is_given(): void
    {
        $this->assertLessThanOrEqual(
            AiModuleDocsService::MAX_BODY_INJECT_CHARS,
            mb_strlen(AiModuleDocsService::defaultSeed()['polls']['body']),
        );
    }
}
