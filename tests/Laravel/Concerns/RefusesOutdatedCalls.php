<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace Tests\Laravel\Concerns;

/** Fails a test when PHP calls something in the given work outdated. */
trait RefusesOutdatedCalls
{
    /**
     * @template T
     * @param callable(): T $work
     * @return T
     */
    private function withoutOutdatedCalls(callable $work): mixed
    {
        $calls = [];
        set_error_handler(static function (int $level, string $message, string $file, int $line) use (&$calls): bool {
            $calls[] = "{$message} at {$file}:{$line}";

            return true;
        }, E_DEPRECATED);
        try {
            $result = $work();
        } finally {
            restore_error_handler();
        }
        $this->assertSame([], $calls);

        return $result;
    }
}
