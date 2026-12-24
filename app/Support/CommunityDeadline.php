<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support;

use App\Services\EventCalendarService;
use Carbon\CarbonImmutable;
use InvalidArgumentException;

/**
 * A closing time somebody typed, read on the community's own clock.
 *
 * A form sends "2027-07-15T20:00" and no time zone. Stored as it is, the server
 * takes it for UTC: an hour late in a London summer, four hours early in a New
 * York one.
 */
final class CommunityDeadline
{
    public static function timezone(): string
    {
        return app(EventCalendarService::class)->tenantTimezone();
    }

    /**
     * The moment that was meant, in UTC, or null for an empty field.
     *
     * @throws InvalidArgumentException When it is not a date, with or without a time.
     */
    public static function parse(mixed $value): ?CarbonImmutable
    {
        return self::read($value)[0] ?? null;
    }

    /**
     * What to store, in UTC, for what a form sent.
     *
     * Forms work in whole minutes, so the end of a day comes back as 23:59
     * without its seconds. And on the night the clocks go back, 01:30 happens
     * twice and a bare time cannot say which. So when the minute sent is the
     * one stored already, the stored value stays exactly as it is.
     *
     * @param ?string $stored The value in the database now, in UTC.
     *
     * @throws InvalidArgumentException When it cannot be read, or is later than the database can hold.
     */
    public static function toStore(mixed $value, ?string $stored = null): ?string
    {
        $read = self::read($value);
        if ($read === null) {
            return null;
        }

        [$moment, $clock] = $read;
        if ($moment->year > 9999) {
            throw new InvalidArgumentException('Later than the database can hold.');
        }

        $minute = static fn (CarbonImmutable $time): string => $time->setTimezone($clock)->format('Y-m-d H:i');
        if ($stored !== null && $minute($moment) === $minute(CarbonImmutable::parse($stored, 'UTC'))) {
            return $stored;
        }

        return $moment->toDateTimeString();
    }

    /**
     * A stored value as a client reads it: the community's clock with its
     * offset. The first 16 characters fill in a form, the whole is the moment.
     */
    public static function forClient(?string $stored, string $timezone): ?string
    {
        return $stored === null ? null : CarbonImmutable::parse($stored, 'UTC')->setTimezone($timezone)->toIso8601String();
    }

    /**
     * A date alone is the last second of that day. A value with an offset of its
     * own is an exact moment already, whatever the community's clock says.
     *
     * @return array{CarbonImmutable, string}|null the moment in UTC, and the time zone it was written in
     */
    private static function read(mixed $value): ?array
    {
        if ($value === null || $value === '') {
            return null;
        }
        // A browser date object may append its zone name: 2026-12-30T18:00+01:00[Europe/Dublin].
        $value = is_string($value) ? (string) preg_replace('/\[[^\]]*\]$/', '', trim($value)) : '';
        if (! preg_match('/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/', $value, $part)
            || ! checkdate((int) $part[2], (int) $part[3], (int) $part[1])
            || (int) ($part[4] ?? 0) > 23 || (int) ($part[5] ?? 0) > 59 || (int) ($part[6] ?? 0) > 59) {
            throw new InvalidArgumentException('Not a date, with or without a time.');
        }

        $clock = isset($part[7]) ? 'UTC' : self::timezone();
        $moment = CarbonImmutable::parse($value, $clock);
        if (! isset($part[4])) {
            $moment = $moment->setTime(23, 59, 59);
        }

        return [$moment->utc()->startOfSecond(), $clock];
    }
}
