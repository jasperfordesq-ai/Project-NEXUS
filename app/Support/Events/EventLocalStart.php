<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Events;

use App\Services\TenantSettingsService;
use Carbon\CarbonImmutable;
use DateTimeInterface;
use DateTimeZone;

/**
 * When an event starts on the clock where it takes place. `events.start_time`
 * is UTC: printed as it is, a summer event in Ireland reads an hour early, and
 * an all-day one falls on the day before.
 */
final class EventLocalStart
{
    /** The event's own timezone, else the community's, else UTC. */
    public static function of(DateTimeInterface|string $startUtc, ?string $eventTimezone, int $tenantId): CarbonImmutable
    {
        $start = CarbonImmutable::parse($startUtc, 'UTC');
        foreach ([
            static fn (): ?string => $eventTimezone,
            static fn (): mixed => app(TenantSettingsService::class)->get($tenantId, 'general.timezone', 'UTC'),
        ] as $source) {
            $timezone = trim((string) $source());
            if ($timezone !== '' && in_array($timezone, DateTimeZone::listIdentifiers(DateTimeZone::ALL_WITH_BC), true)) {
                return $start->setTimezone($timezone);
            }
        }

        return $start;
    }
}
