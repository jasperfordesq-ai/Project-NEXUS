<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

use App\Services\AI\AiModuleDocsService;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Brings each community's copy of the AI assistant's polls guide up to the
 * text in AiModuleDocsService::defaultSeed(), after polls gained editing,
 * early closing, notices and their own page.
 *
 * Only a row that is exactly the version shipped before is replaced. A guide
 * an admin has changed is left alone.
 */
return new class extends Migration
{
    /** sha256(title . "\n" . body . "\n" . keywords JSON) of the version shipped on 18 Nov 2026. */
    private const SHIPPED = '04ac728fddfc25937a73054b6d0d8576436fc3dc80772ea4912344aee4b59fed';

    public function up(): void
    {
        if (! Schema::hasTable('ai_module_docs')) {
            return;
        }

        $new = AiModuleDocsService::defaultSeed()['polls'];

        DB::table('ai_module_docs')
            ->select(['id', 'title', 'body', 'keywords'])
            ->where('module_slug', 'polls')
            ->chunkById(500, static function ($rows) use ($new): void {
                foreach ($rows as $row) {
                    if (hash('sha256', $row->title . "\n" . $row->body . "\n" . $row->keywords) !== self::SHIPPED) {
                        continue;
                    }
                    DB::table('ai_module_docs')->where('id', $row->id)->update([
                        'title' => $new['title'],
                        'body' => $new['body'],
                        'keywords' => json_encode(array_values($new['keywords'])),
                    ]);
                }
            });
    }

    public function down(): void
    {
        // Deliberately irreversible: the old text no longer describes how polls work.
    }
};
