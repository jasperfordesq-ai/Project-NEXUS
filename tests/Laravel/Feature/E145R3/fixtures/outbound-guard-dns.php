<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support;

/**
 * Stand-in resolver for OutboundUrlGuard (the test never uses real DNS).
 * Any label curl would rewrite gets a public answer, the rewritten name
 * gets loopback: the attacker's DNS zone from the finding.
 *
 * @return list<array<string, string>>
 */
function dns_get_record(string $host, int $type = 0): array
{
    $answers = [
        'a.b.evil.test' => '127.0.0.1',
        'xn--bcher-kva.evil.test' => '127.0.0.1',
        'xn--bcher-kva.good.test' => '93.184.216.34',
        'plain.good.test' => '93.184.216.34',
    ];
    $rewrittenByCurl = str_contains($host, '%') || preg_match('/[^\x20-\x7e]/', $host) === 1;
    $ip = $answers[$host] ?? ($rewrittenByCurl ? '93.184.216.34' : null);

    return $ip === null ? [] : [['host' => $host, 'type' => 'A', 'ip' => $ip]];
}
