<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\I18n;

use Illuminate\Support\Arr;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Laravel\TestCase;

/**
 * The server names the UK safeguarding clearance to members whose message is
 * refused; the coordinators' vetting page has its own wording file. In German,
 * Dutch and Polish the server's copy kept a mistranslation after the page's was
 * corrected on 24 Dec 2026.
 */
class UkSafeguardingCheckNameTest extends TestCase
{
    #[DataProvider('locales')]
    public function test_the_server_uses_the_name_on_the_coordinators_vetting_page(string $locale): void
    {
        $page = json_decode(
            (string) file_get_contents(base_path("react-frontend/public/locales/{$locale}/broker.json")),
            true,
            flags: JSON_THROW_ON_ERROR,
        );

        $this->assertSame(
            $page['vetting']['attestation_uk_safeguarding_clearance'],
            __('safeguarding.vetting_types.uk_safeguarding_clearance', [], $locale),
        );
    }

    /** AccessNI is the name of a service. Italian and Japanese had translated "Access". */
    public function test_the_main_site_never_translates_the_name_accessni(): void
    {
        $locales = base_path('react-frontend/public/locales');
        $checked = 0;
        $lost = [];

        foreach (glob("{$locales}/en/*.json") ?: [] as $englishFile) {
            $names = array_filter(
                $this->wording($englishFile),
                static fn (mixed $text): bool => is_string($text) && str_contains($text, 'AccessNI'),
            );
            foreach ($names === [] ? [] : (glob("{$locales}/*/" . basename($englishFile)) ?: []) as $file) {
                $translated = $this->wording($file);
                foreach (array_keys($names) as $key) {
                    $checked++;
                    if (! str_contains((string) ($translated[$key] ?? ''), 'AccessNI')) {
                        $lost[] = basename(dirname($file)) . '/' . basename($file) . ' ' . $key;
                    }
                }
            }
        }

        $this->assertGreaterThan(0, $checked);
        $this->assertSame([], $lost);
    }

    /** @return array<string, mixed> */
    private function wording(string $file): array
    {
        return Arr::dot(json_decode((string) file_get_contents($file), true, flags: JSON_THROW_ON_ERROR));
    }

    /** @return array<string, array{string}> */
    public static function locales(): array
    {
        return ['German' => ['de'], 'Dutch' => ['nl'], 'Polish' => ['pl']];
    }
}
