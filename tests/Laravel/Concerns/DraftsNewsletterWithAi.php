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
use Illuminate\Testing\TestResponse;
use Laravel\Sanctum\Sanctum;
use Mockery;
use ReflectionProperty;

/** Asks for an AI newsletter draft with a stand-in AI, and keeps what it was sent. */
trait DraftsNewsletterWithAi
{
    /** Everything the AI company would be sent, as one text. */
    private string $sentToAi = '';

    /** @var array<string,mixed> */
    private array $aiOptions = [];

    /** @param array<string,mixed>|string|null $reply what the AI answers; null for a short, valid draft */
    private function draftNewsletter(User $admin, array|string|null $reply = null, array $input = [], int $calls = 1): TestResponse
    {
        Sanctum::actingAs($admin, ['*']);
        foreach (['ai_enabled', 'ai_content_gen_enabled'] as $key) {
            DB::table('ai_settings')->updateOrInsert(['tenant_id' => $this->testTenantId, 'setting_key' => $key], ['setting_value' => '1']);
        }
        AIServiceFactory::clearCache();
        $reply ??= ['subject' => 'News', 'preview_text' => 'What is on', 'greeting' => 'Hello {{first_name}},', 'opening' => 'Here is the news.', 'sections' => [], 'closing' => 'See you soon.'];
        $provider = Mockery::mock(AIProviderInterface::class);
        $provider->shouldReceive('isConfigured')->andReturn(true);
        $provider->shouldReceive('chat')->times($calls)->andReturnUsing(function (array $messages, array $options = []) use ($reply): array {
            $this->aiOptions = $options;
            $this->sentToAi = implode("\n", array_column($messages, 'content')) . "\n\n";

            return ['content' => is_string($reply) ? $reply : json_encode($reply), 'tokens_input' => 7, 'tokens_output' => 3];
        });
        (new ReflectionProperty(AIServiceFactory::class, 'instances'))->setValue(null, [AIServiceFactory::getDefaultProvider() => $provider]);
        try {
            return $this->apiPost('/v2/admin/newsletters/ai-draft', $input);
        } finally {
            AIServiceFactory::clearCache();
        }
    }

    /** @return list<string> the lines under one heading of the facts the AI was given */
    private function factsUnder(string $heading): array
    {
        preg_match('/^' . preg_quote($heading, '/') . ':(.*?)\n\n/ms', $this->sentToAi, $found);

        return array_values(array_map(
            static fn (string $line): string => substr($line, 2),
            array_filter(explode("\n", $found[1] ?? ''), static fn (string $line): bool => str_starts_with($line, '- ')),
        ));
    }
}
