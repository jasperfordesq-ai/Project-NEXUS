<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Concerns;

use App\Models\User;
use App\Services\AI\AIServiceFactory;
use App\Services\AI\Contracts\AIProviderInterface;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Mockery;
use ReflectionProperty;

/** Asks for an AI newsletter draft and keeps what the AI company would be sent. */
trait CapturesNewsletterPrompt
{
    private function newsletterPrompt(User $admin): string
    {
        Sanctum::actingAs($admin, ['*']);
        foreach (['ai_enabled', 'ai_content_gen_enabled'] as $key) {
            DB::table('ai_settings')->updateOrInsert(['tenant_id' => $this->testTenantId, 'setting_key' => $key], ['setting_value' => '1']);
        }
        AIServiceFactory::clearCache();
        $prompt = '';
        $provider = Mockery::mock(AIProviderInterface::class);
        $provider->shouldReceive('chat')->once()->andReturnUsing(static function (array $messages) use (&$prompt): array {
            $prompt = $messages[1]['content'];

            return ['content' => 'A draft.', 'tokens_input' => 1, 'tokens_output' => 1];
        });
        (new ReflectionProperty(AIServiceFactory::class, 'instances'))->setValue(null, [AIServiceFactory::getDefaultProvider() => $provider]);
        try {
            $this->apiPost('/ai/generate/newsletter', ['type' => 'content'])->assertOk()->assertJsonPath('data.content', 'A draft.');
        } finally {
            AIServiceFactory::clearCache();
        }

        return $prompt;
    }

    private function promptSection(string $prompt, string $heading): string
    {
        preg_match('/### ' . preg_quote($heading, '/') . ' - COUNT: \d+\n(.*?)\n\n/s', $prompt, $section);

        return $section[1] ?? '';
    }
}
