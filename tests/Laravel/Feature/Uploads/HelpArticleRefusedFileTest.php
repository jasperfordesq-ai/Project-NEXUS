<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Feature\Uploads;

use App\Models\User;
use Illuminate\Foundation\Testing\DatabaseTransactions;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\Laravel\TestCase;

/**
 * A file that a help article cannot take was refused in English only, one of
 * the reasons being "Detected MIME type '…' is not allowed." (24 Dec 2026).
 */
class HelpArticleRefusedFileTest extends TestCase
{
    use DatabaseTransactions;

    /** @return array<string, array{string, string}> */
    public static function refusedFiles(): array
    {
        return [
            'a type that is not on the list' => ['program.exe', 'anything'],
            'a picture that is called a PDF' => ['guide.pdf', "\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00"],
        ];
    }

    #[\PHPUnit\Framework\Attributes\DataProvider('refusedFiles')]
    public function test_the_reason_is_in_the_readers_language(string $name, string $bytes): void
    {
        Sanctum::actingAs(User::factory()->forTenant($this->testTenantId)->admin()->create(), ['*']);
        $articleId = DB::table('knowledge_base_articles')->insertGetId([
            'tenant_id' => $this->testTenantId,
            'title' => 'Guide',
            'slug' => 'guide-' . uniqid(),
            'content' => 'Words',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // A real file: the framework's fake one guesses its type from its name.
        $path = (string) tempnam(sys_get_temp_dir(), 'kb');
        file_put_contents($path, $bytes);

        $response = $this->post("/api/v2/kb/{$articleId}/attachments", [
            'file' => new UploadedFile($path, $name, null, null, true),
        ], ['X-Tenant-ID' => (string) $this->testTenantId, 'Accept' => 'application/json', 'Accept-Language' => 'de']);

        @unlink($path);

        $response->assertStatus(422);
        $german = __('api.file_type_not_allowed', [], 'de');
        self::assertNotSame(__('api.file_type_not_allowed', [], 'en'), $german);
        self::assertSame($german, $response->json('errors.0.message'));
        self::assertSame(0, DB::table('knowledge_base_attachments')->where('article_id', $articleId)->count());
    }
}
