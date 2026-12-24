<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Unit\Services;

use App\Services\EventNotificationErrorSanitizer;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;

final class EventNotificationErrorSanitizerTest extends TestCase
{
    #[DataProvider('secrets')]
    public function test_a_secret_is_hidden_whatever_it_touches(string $before, string $secret, string $expected): void
    {
        self::assertSame($expected, EventNotificationErrorSanitizer::sanitize($before . $secret));
    }

    public static function secrets(): iterable
    {
        // PHP 8.5 counts an accent mark or an emoji's hidden marker as part of the word after it.
        foreach (['a space' => ' ', 'an emoji' => "\u{26A0}\u{FE0F}", 'an accent mark' => "e\u{0301}", 'a joining mark' => "\u{203F}"] as $name => $mark) {
            yield "a sign-in token after {$name}" => [$mark, 'Bearer abc.def-ghi', trim($mark) . 'Bearer [REDACTED]'];
            yield "a long code after {$name}" => [$mark, str_repeat('0a', 30), trim($mark) . '[REDACTED]'];
            yield "a long token after {$name}" => [$mark, str_repeat('Zz9_', 20), trim($mark) . '[REDACTED]'];
        }
    }

    public function test_one_broken_letter_does_not_leave_the_address_in_the_text(): void
    {
        self::assertStringContainsString(
            '<[REDACTED_EMAIL]>',
            EventNotificationErrorSanitizer::sanitize("550 5.1.1 <maria@example.org>: adresse rejet\xE9e"),
        );
    }

    public function test_a_token_in_a_json_answer_or_in_a_link_inside_html_is_hidden(): void
    {
        self::assertSame(
            '{"token": "[REDACTED]","code":"gone"} href="/a?x=1&amp;token=[REDACTED]&amp;y=2" /b#token=[REDACTED]',
            EventNotificationErrorSanitizer::sanitize('{"token": "abc-123","code":"gone"} href="/a?x=1&amp;token=abc-123&amp;y=2" /b#token=abc-123'),
        );
    }

    public function test_an_address_at_the_end_of_a_sentence_is_hidden(): void
    {
        self::assertSame(
            '550 5.1.1 No such user [REDACTED_EMAIL]. Write to [REDACTED_EMAIL]-',
            EventNotificationErrorSanitizer::sanitize('550 5.1.1 No such user maria@example.org. Write to help@example.org-'),
        );
    }

    public function test_an_address_with_accented_letters_is_hidden_whole(): void
    {
        self::assertSame(
            'No mailbox [REDACTED_EMAIL] or [REDACTED_EMAIL] here',
            EventNotificationErrorSanitizer::sanitize('No mailbox zoë@exämple.ie or seán@example.org here'),
        );
    }

    public function test_ordinary_words_are_left_alone(): void
    {
        $text = 'Forbearer of news: the token expired after 48 hours';

        self::assertSame($text, EventNotificationErrorSanitizer::sanitize($text));
    }
}
