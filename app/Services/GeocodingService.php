<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Cache;

/**
 * GeocodingService — geocodes addresses to lat/lng using OpenStreetMap Nominatim.
 *
 * Native Laravel implementation (replaces legacy wrapper).
 */
class GeocodingService
{
    private const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
    private const USER_AGENT = 'ProjectNEXUS/1.0 (https://project-nexus.ie)';
    private const CACHE_TTL = 86400; // 24 hours

    /**
     * A lookup the provider answered with "no such place" is cached for as long
     * as a successful one. Without this, an address Nominatim cannot resolve is
     * retried on every call for ever: the batch jobs below select rows that have
     * no coordinates, an unresolvable address never gains any, so the same rows
     * are picked again every 30 minutes and each one pays a fresh network round
     * trip (up to a full timeout).
     */
    private const FAILURE_CACHE_TTL = 86400; // 24 hours

    /**
     * A timeout or a 5xx is the provider having a bad moment, not a verdict on
     * the address, so it is remembered only long enough to stop us hammering a
     * service that is already struggling.
     */
    private const TRANSIENT_FAILURE_CACHE_TTL = 900; // 15 minutes

    /**
     * Nominatim's usage policy permits an absolute maximum of one request per
     * second from one source. Enforced here, at the only place that actually
     * calls out, rather than in each caller's loop — a cached address makes no
     * request and so must not be slowed down, and every caller is covered.
     */
    private const MIN_REQUEST_INTERVAL_US = 1_000_000;

    /**
     * The interval actually applied. A property rather than the constant alone
     * only so a test can lower it to zero by reflection; nothing in the
     * application changes it.
     */
    private static int $minRequestIntervalUs = self::MIN_REQUEST_INTERVAL_US;

    /** A member whose town could not be found is not asked about again for this long. */
    private const USER_RETRY_AFTER_DAYS = 7;

    /** Wall-clock time of the last outbound Nominatim request in this process. */
    private static ?float $lastRequestAt = null;

    /** Cached marker meaning "we asked, and there is no answer for this address". */
    private const NO_RESULT = [];

    /**
     * Cached marker meaning "we could not ask, or the provider failed" (429, 5xx,
     * timeout, connection error). Kept distinct from NO_RESULT so a caller that
     * cares (the member lookup) can tell an outage from a verdict on the address.
     * geocode() treats both as "no coordinates", as it always has.
     */
    private const PROVIDER_ERROR = ['provider_error' => true];

    /** Outcomes of lookup(). */
    public const STATUS_FOUND = 'found';
    public const STATUS_NOT_FOUND = 'not_found';
    public const STATUS_PROVIDER_ERROR = 'provider_error';

    /** After a provider error a member is eligible again in about this long, not a week. */
    private const USER_PROVIDER_ERROR_RETRY_MINUTES = 60;

    /** The run stops after this many provider errors in a row. */
    private const MAX_CONSECUTIVE_PROVIDER_ERRORS = 3;

    public function __construct()
    {
    }

    /**
     * Geocode an address string to latitude/longitude.
     *
     * @return array{latitude: float, longitude: float}|null
     */
    public static function geocode(string $address): ?array
    {
        return self::lookup($address)['coords'];
    }

    /**
     * Like geocode(), but says WHY there is no answer: the address was found,
     * the provider has no such place, or the provider failed (429, 5xx, timeout,
     * connection error — a bad moment, not a verdict on the address). Same cache
     * and same rate limit as geocode(): found 24 h, not found 24 h, provider
     * error 15 min.
     *
     * @return array{status: string, coords: array{latitude: float, longitude: float}|null}
     */
    public static function lookup(string $address): array
    {
        $address = trim($address);
        if (empty($address)) {
            return ['status' => self::STATUS_NOT_FOUND, 'coords' => null];
        }

        // Check cache first, so a known-bad address (or a provider that failed a
        // moment ago) is answered from cache instead of over the network.
        $cacheKey = 'geocode:' . md5(strtolower($address));
        $cached = Cache::get($cacheKey);
        if (is_array($cached)) {
            if (isset($cached['latitude'], $cached['longitude'])) {
                return ['status' => self::STATUS_FOUND, 'coords' => $cached];
            }

            return [
                'status' => $cached === self::PROVIDER_ERROR ? self::STATUS_PROVIDER_ERROR : self::STATUS_NOT_FOUND,
                'coords' => null,
            ];
        }

        try {
            self::throttle();

            $response = Http::withHeaders([
                'User-Agent' => self::USER_AGENT,
            ])->timeout(10)->get(self::NOMINATIM_URL, [
                'q' => $address,
                'format' => 'json',
                'limit' => 1,
                'addressdetails' => 0,
            ]);

            if (!$response->successful()) {
                Log::warning('Geocoding API error', [
                    'address' => $address,
                    'status' => $response->status(),
                ]);
                Cache::put($cacheKey, self::PROVIDER_ERROR, self::TRANSIENT_FAILURE_CACHE_TTL);
                return ['status' => self::STATUS_PROVIDER_ERROR, 'coords' => null];
            }

            $results = $response->json();

            if (empty($results) || !isset($results[0]['lat'], $results[0]['lon'])) {
                Log::info('Geocoding returned no results', ['address' => $address]);
                Cache::put($cacheKey, self::NO_RESULT, self::FAILURE_CACHE_TTL);
                return ['status' => self::STATUS_NOT_FOUND, 'coords' => null];
            }

            $coords = [
                'latitude' => (float) $results[0]['lat'],
                'longitude' => (float) $results[0]['lon'],
            ];

            Cache::put($cacheKey, $coords, self::CACHE_TTL);

            return ['status' => self::STATUS_FOUND, 'coords' => $coords];
        } catch (\Throwable $e) {
            Log::error('Geocoding exception', [
                'address' => $address,
                'error' => $e->getMessage(),
            ]);
            Cache::put($cacheKey, self::PROVIDER_ERROR, self::TRANSIENT_FAILURE_CACHE_TTL);
            return ['status' => self::STATUS_PROVIDER_ERROR, 'coords' => null];
        }
    }

    /**
     * Hold the caller until at least one second has passed since this process
     * last called Nominatim.
     *
     * In a web request the static resets with the process, so a single user save
     * is never delayed; in the CLI batch jobs it persists across the loop, which
     * is exactly where the rate limit has to bite.
     */
    private static function throttle(): void
    {
        if (self::$lastRequestAt !== null) {
            $elapsedUs = (microtime(true) - self::$lastRequestAt) * 1_000_000;
            if ($elapsedUs < self::$minRequestIntervalUs) {
                usleep((int) (self::$minRequestIntervalUs - $elapsedUs));
            }
        }

        self::$lastRequestAt = microtime(true);
    }

    /**
     * Update coordinates for a user based on their location field.
     */
    public static function updateUserCoordinates(int $userId, ?string $location): bool
    {
        if (empty($location)) {
            return false;
        }

        $coords = static::geocode($location);
        if (!$coords) {
            return false;
        }

        $tenantId = TenantContext::getId();

        $affected = DB::update(
            "UPDATE users SET latitude = ?, longitude = ? WHERE id = ? AND tenant_id = ?",
            [$coords['latitude'], $coords['longitude'], $userId, $tenantId]
        );

        return $affected > 0;
    }

    /**
     * updateUserCoordinates() that reports the outcome (found / not found /
     * provider error) instead of a bare boolean. Only "found" with a row actually
     * updated returns STATUS_FOUND.
     */
    public static function updateUserCoordinatesWithStatus(int $userId, ?string $location): string
    {
        $lookup = static::lookup((string) $location);
        if ($lookup['status'] !== self::STATUS_FOUND) {
            return $lookup['status'];
        }

        $affected = DB::update(
            "UPDATE users SET latitude = ?, longitude = ? WHERE id = ? AND tenant_id = ?",
            [$lookup['coords']['latitude'], $lookup['coords']['longitude'], $userId, TenantContext::getId()]
        );

        return $affected > 0 ? self::STATUS_FOUND : self::STATUS_NOT_FOUND;
    }

    /**
     * Update coordinates for a listing based on its location field.
     */
    public static function updateListingCoordinates(int $listingId, ?string $location): bool
    {
        if (empty($location)) {
            return false;
        }

        $coords = static::geocode($location);
        if (!$coords) {
            return false;
        }

        $tenantId = TenantContext::getId();

        $affected = DB::update(
            "UPDATE listings SET latitude = ?, longitude = ? WHERE id = ? AND tenant_id = ?",
            [$coords['latitude'], $coords['longitude'], $listingId, $tenantId]
        );

        return $affected > 0;
    }

    /**
     * Batch geocode users that have a location but no coordinates.
     *
     * @deprecated Can starve: no ordering and no attempt marker, so unfindable
     *             towns are retried for ever. Use geocodePendingUsers().
     *
     * @return array{processed: int, success: int, failed: int}
     */
    public static function batchGeocodeUsers(int $limit = 100): array
    {
        $tenantId = TenantContext::getId();

        $users = DB::select(
            "SELECT id, location FROM users
             WHERE tenant_id = ? AND location IS NOT NULL AND location != ''
             AND (latitude IS NULL OR longitude IS NULL)
             LIMIT ?",
            [$tenantId, $limit]
        );

        $success = 0;
        $failed = 0;

        foreach ($users as $user) {
            $coords = static::geocode($user->location);
            if ($coords) {
                DB::update(
                    "UPDATE users SET latitude = ?, longitude = ? WHERE id = ? AND tenant_id = ?",
                    [$coords['latitude'], $coords['longitude'], $user->id, $tenantId]
                );
                $success++;
            } else {
                $failed++;
            }
            // Rate limiting lives in geocode() so that cached addresses cost
            // nothing; this loop deliberately does not sleep.
        }

        return [
            'processed' => count($users),
            'success' => $success,
            'failed' => $failed,
        ];
    }

    /**
     * Look up the map position of members' towns, across every tenant, so that
     * no member is ever starved by others.
     *
     * batchGeocodeUsers() above picks "has a town, has no position" with no
     * ORDER BY and keeps no record that it tried, so a tenant with fifty
     * unfindable towns re-asked about the same fifty on every run and nobody
     * after them was ever looked up. Here every member is marked as attempted
     * BEFORE the network is called, and the selection puts never-tried members
     * first, then the longest-ago attempts, so a failure (or a crash, or a
     * timeout) simply moves on to the next member. A member whose town could
     * not be found is asked about again only after seven days, or sooner if
     * they change their town (users.geocode_attempted_at is cleared whenever
     * users.location changes).
     *
     * A map-service failure (429, 5xx, timeout, connection error) is not a
     * verdict on the town: that member is marked so they are eligible again in
     * about an hour, and the run stops after three such failures in a row, so a
     * short outage never parks members for a week.
     *
     * Requests stay strictly serial: geocode() holds each one at least a second
     * behind the last, which is Nominatim's usage policy. Cached answers (found
     * or not) cost no request and no wait.
     *
     * @param int           $limit         Most members to look at in this run.
     * @param float         $budgetSeconds Stop starting new lookups after this long.
     * @param callable|null $clock         Returns the current time in seconds (float); tests only.
     * @return array{processed: int, success: int, failed: int, skipped: int, deferred: int, stopped_on_provider_errors: int}
     *         deferred = selected but not reached (budget ran out, or the run
     *         stopped on provider errors); stopped_on_provider_errors is 1 if it did.
     */
    public static function geocodePendingUsers(int $limit, float $budgetSeconds, ?callable $clock = null): array
    {
        $clock ??= static fn (): float => microtime(true);
        $startedAt = $clock();
        $retryDays = self::USER_RETRY_AFTER_DAYS;

        $users = DB::select(
            "SELECT id, tenant_id, location FROM users
             WHERE location IS NOT NULL AND location <> ''
               AND latitude IS NULL
               AND (geocode_attempted_at IS NULL
                    OR geocode_attempted_at < NOW() - INTERVAL {$retryDays} DAY)
             ORDER BY geocode_attempted_at, id
             LIMIT ?",
            [max(1, $limit)]
        );

        $result = ['processed' => 0, 'success' => 0, 'failed' => 0, 'skipped' => 0, 'deferred' => 0, 'stopped_on_provider_errors' => 0];
        $consecutiveProviderErrors = 0;
        $providerErrorRetryMinutes = self::USER_PROVIDER_ERROR_RETRY_MINUTES;

        foreach ($users as $index => $user) {
            if (($clock() - $startedAt) >= $budgetSeconds) {
                $result['deferred'] = count($users) - $index;
                break;
            }

            $userId = (int) $user->id;
            $tenantId = (int) $user->tenant_id;

            // Claim the row before any network call. The same conditions as the
            // selection make this safe if another run picked the same member:
            // only one UPDATE can match.
            $claimed = DB::update(
                "UPDATE users SET geocode_attempted_at = NOW()
                 WHERE id = ? AND tenant_id = ?
                   AND (geocode_attempted_at IS NULL
                        OR geocode_attempted_at < NOW() - INTERVAL {$retryDays} DAY)",
                [$userId, $tenantId]
            );
            if ($claimed < 1) {
                $result['skipped']++;
                continue;
            }

            $result['processed']++;

            try {
                $status = TenantContext::runForTenant(
                    $tenantId,
                    static fn (): string => static::updateUserCoordinatesWithStatus($userId, (string) $user->location)
                );
            } catch (\Throwable $e) {
                Log::warning('Member map lookup failed', [
                    'user_id' => $userId,
                    'tenant_id' => $tenantId,
                    'error' => $e->getMessage(),
                ]);
                $status = self::STATUS_NOT_FOUND;
            }

            if ($status === self::STATUS_FOUND) {
                $result['success']++;
                $consecutiveProviderErrors = 0;
                continue;
            }

            $result['failed']++;

            if ($status !== self::STATUS_PROVIDER_ERROR) {
                $consecutiveProviderErrors = 0;
                continue;
            }

            // The provider failed: backdate the marker so the member is eligible
            // again in about an hour. Same database clock as the selection above
            // (NOW() - 7 days + 1 hour compares as "older than 7 days" an hour on).
            DB::update(
                "UPDATE users SET geocode_attempted_at = NOW() - INTERVAL {$retryDays} DAY + INTERVAL {$providerErrorRetryMinutes} MINUTE
                 WHERE id = ? AND tenant_id = ?",
                [$userId, $tenantId]
            );

            if (++$consecutiveProviderErrors >= self::MAX_CONSECUTIVE_PROVIDER_ERRORS) {
                $result['stopped_on_provider_errors'] = 1;
                $result['deferred'] = count($users) - $index - 1;
                Log::warning('Member map lookups stopped: the map service keeps failing', [
                    'consecutive_errors' => $consecutiveProviderErrors,
                ]);
                break;
            }
        }

        return $result;
    }

    /** Most places asked for per name. A full answer may be cut short, so it proves nothing. */
    private const PLACES_LIMIT = 40;

    /**
     * Members whose stored position is not at ANY place that bears their town's
     * name, so it was left behind when they changed town (until 25 December 2026
     * a changed town kept the old position). Changes nothing.
     *
     * Comparing with the single best match would be unsafe: "Newport" is in Wales
     * and in Rhode Island, and a member who picked the right one from a list would
     * be moved to the other. So every match counts, each with the area it covers,
     * and a member is reported only when outside all of them by more than the margin.
     * A name the map does not know, or knows too often, is left alone as unsure.
     * The map can still lack a small place that a member picked from Google's list,
     * so the result is for a person to look over, not proof.
     *
     * A member with a position and no town at all (they emptied the box) is wrong
     * too; that needs no map, and `km` is then null and `places` 0.
     *
     * @return array{checked: int, agree: int, unsure: int, not_checked: int,
     *     wrong: list<array{id: int, tenant_id: int, location: string|null, latitude: string, longitude: string, km: float|null, places: int}>}
     */
    public static function findMisplacedMembers(float $marginKm, ?int $tenantId = null): array
    {
        $members = DB::table('users')
            ->select('id', 'tenant_id', 'location', 'latitude', 'longitude')
            ->whereNotNull('latitude')->whereNotNull('longitude')
            ->when($tenantId !== null, static fn ($query) => $query->where('tenant_id', $tenantId))
            ->orderBy('id')->get();

        $result = ['checked' => 0, 'agree' => 0, 'unsure' => 0, 'not_checked' => 0, 'wrong' => []];
        $providerErrorsInARow = 0;

        foreach ($members as $index => $member) {
            $row = [
                'id' => (int) $member->id,
                'tenant_id' => (int) $member->tenant_id,
                'location' => $member->location === null ? null : (string) $member->location,
                'latitude' => (string) $member->latitude,
                'longitude' => (string) $member->longitude,
            ];
            if (trim((string) $member->location) === '') {
                $result['checked']++;
                $result['wrong'][] = [...$row, 'km' => null, 'places' => 0];
                continue;
            }

            $areas = self::areasNamed((string) $member->location);
            if ($areas === null) {
                $result['not_checked']++;
                if (++$providerErrorsInARow >= self::MAX_CONSECUTIVE_PROVIDER_ERRORS) {
                    $result['not_checked'] += count($members) - $index - 1;
                    break;
                }
                continue;
            }

            $providerErrorsInARow = 0;
            $result['checked']++;
            if ($areas === [] || count($areas) >= self::PLACES_LIMIT) {
                $result['unsure']++;
                continue;
            }

            $km = min(array_map(
                static fn (array $area): float => self::kmOutside($area, (float) $member->latitude, (float) $member->longitude),
                $areas
            ));
            if ($km <= $marginKm) {
                $result['agree']++;
                continue;
            }

            $result['wrong'][] = [...$row, 'km' => $km, 'places' => count($areas)];
        }

        return $result;
    }

    /**
     * Forget a position found by findMisplacedMembers(), so members:geocode-pending
     * looks the town up. The member's listings that carry the same town and the same
     * position go with it; the 30-minute listings lookup refills those. Does nothing
     * if the member has changed their town or position since the check.
     *
     * @param array{id: int, tenant_id: int, location: string|null, latitude: string, longitude: string} $member
     */
    public static function forgetPosition(array $member): bool
    {
        return DB::transaction(static function () use ($member): bool {
            $same = [
                'tenant_id' => $member['tenant_id'],
                'location' => $member['location'],
                'latitude' => $member['latitude'],
                'longitude' => $member['longitude'],
            ];
            $forgotten = DB::table('users')->where('id', $member['id'])->where($same)
                ->update(['latitude' => null, 'longitude' => null, 'geocode_attempted_at' => null]);
            if ($forgotten < 1) {
                return false;
            }

            DB::table('listings')->where('user_id', $member['id'])->where($same)->where('status', '!=', 'deleted')
                ->update(['latitude' => null, 'longitude' => null]);

            return true;
        });
    }

    /**
     * The areas of every place with this name; [] if there is none, null if the
     * map service failed. Same rate limit and cache times as lookup().
     *
     * @return list<array{south: float, north: float, west: float, east: float}>|null
     */
    private static function areasNamed(string $name): ?array
    {
        $name = trim($name);
        if ($name === '') {
            return [];
        }

        $cacheKey = 'geocode-areas:' . md5(mb_strtolower($name));
        $cached = Cache::get($cacheKey);
        if (is_array($cached)) {
            return $cached;
        }

        try {
            self::throttle();
            $response = Http::withHeaders(['User-Agent' => self::USER_AGENT])->timeout(10)
                ->get(self::NOMINATIM_URL, ['q' => $name, 'format' => 'json', 'limit' => self::PLACES_LIMIT, 'addressdetails' => 0]);
            $places = $response->successful() ? $response->json() : null;
            if (!is_array($places)) {
                Log::warning('Geocoding API error', ['status' => $response->status()]);
                return null;
            }
        } catch (\Throwable $e) {
            // Not the message: it repeats the address that was asked about.
            Log::warning('Geocoding exception', ['error' => $e::class]);
            return null;
        }

        $areas = [];
        foreach ($places as $place) {
            // Nominatim's order: south, north, west, east. A place without an area is a point.
            $box = $place['boundingbox'] ?? null;
            if (!is_array($box) || count($box) !== 4) {
                if (!isset($place['lat'], $place['lon'])) {
                    continue;
                }
                $box = [$place['lat'], $place['lat'], $place['lon'], $place['lon']];
            }
            [$south, $north, $west, $east] = array_map('floatval', array_values($box));
            $areas[] = ['south' => $south, 'north' => $north, 'west' => $west, 'east' => $east];
        }

        Cache::put($cacheKey, $areas, self::CACHE_TTL);

        return $areas;
    }

    /**
     * How far a point is outside an area, in km; 0 inside it.
     *
     * @param array{south: float, north: float, west: float, east: float} $area
     */
    private static function kmOutside(array $area, float $latitude, float $longitude): float
    {
        $nearestLat = max($area['south'], min($area['north'], $latitude));
        $nearestLon = max($area['west'], min($area['east'], $longitude));
        $a = sin(deg2rad($nearestLat - $latitude) / 2) ** 2
            + cos(deg2rad($latitude)) * cos(deg2rad($nearestLat)) * sin(deg2rad($nearestLon - $longitude) / 2) ** 2;

        return 6371 * 2 * asin(min(1.0, sqrt($a)));
    }

    /**
     * Batch geocode listings that have a location but no coordinates.
     *
     * @return array{processed: int, success: int, failed: int}
     */
    public static function batchGeocodeListings(int $limit = 100): array
    {
        $tenantId = TenantContext::getId();

        $listings = DB::select(
            "SELECT id, location FROM listings
             WHERE tenant_id = ? AND location IS NOT NULL AND location != ''
             AND (latitude IS NULL OR longitude IS NULL)
             LIMIT ?",
            [$tenantId, $limit]
        );

        $success = 0;
        $failed = 0;

        foreach ($listings as $listing) {
            $coords = static::geocode($listing->location);
            if ($coords) {
                DB::update(
                    "UPDATE listings SET latitude = ?, longitude = ? WHERE id = ? AND tenant_id = ?",
                    [$coords['latitude'], $coords['longitude'], $listing->id, $tenantId]
                );
                $success++;
            } else {
                $failed++;
            }
            // Rate limiting lives in geocode() so that cached addresses cost
            // nothing; this loop deliberately does not sleep.
        }

        return [
            'processed' => count($listings),
            'success' => $success,
            'failed' => $failed,
        ];
    }

    /**
     * Get geocoding statistics for the current tenant.
     *
     * @return array{users_with_coords: int, users_without_coords: int, listings_with_coords: int, listings_without_coords: int}
     */
    public static function getStats(): array
    {
        $tenantId = TenantContext::getId();

        $usersWithCoords = (int) DB::selectOne(
            "SELECT COUNT(*) as cnt FROM users WHERE tenant_id = ? AND latitude IS NOT NULL AND longitude IS NOT NULL",
            [$tenantId]
        )->cnt;

        $usersWithoutCoords = (int) DB::selectOne(
            "SELECT COUNT(*) as cnt FROM users WHERE tenant_id = ? AND location IS NOT NULL AND location != '' AND (latitude IS NULL OR longitude IS NULL)",
            [$tenantId]
        )->cnt;

        $listingsWithCoords = (int) DB::selectOne(
            "SELECT COUNT(*) as cnt FROM listings WHERE tenant_id = ? AND latitude IS NOT NULL AND longitude IS NOT NULL",
            [$tenantId]
        )->cnt;

        $listingsWithoutCoords = (int) DB::selectOne(
            "SELECT COUNT(*) as cnt FROM listings WHERE tenant_id = ? AND location IS NOT NULL AND location != '' AND (latitude IS NULL OR longitude IS NULL)",
            [$tenantId]
        )->cnt;

        return [
            'users_with_coords' => $usersWithCoords,
            'users_without_coords' => $usersWithoutCoords,
            'listings_with_coords' => $listingsWithCoords,
            'listings_without_coords' => $listingsWithoutCoords,
        ];
    }
}
