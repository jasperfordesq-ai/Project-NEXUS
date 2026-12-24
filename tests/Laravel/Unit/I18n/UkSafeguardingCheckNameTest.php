<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\I18n;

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

    /** @return array<string, array{string}> */
    public static function locales(): array
    {
        return ['German' => ['de'], 'Dutch' => ['nl'], 'Polish' => ['pl']];
    }
}
