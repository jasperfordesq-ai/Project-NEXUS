<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\Events;

use App\Support\WithheldAuthor;
use Illuminate\Support\Facades\DB;

/**
 * O-383: an event is hidden while its organiser is suspended or banned, except
 * from people who already have a place in it or help to run it. They must still
 * be able to see where they are expected, and cancel.
 *
 * One rule for lists and for a single event, so the two cannot differ. Staff
 * are the caller's business: they may open the event, but do not meet it in
 * the lists.
 */
final class EventOrganiserStanding
{
    /** Where someone has a place in an event, or helps to run it. */
    private const PLACES = [
        "event_registrations place WHERE place.registration_state IN ('pending', 'confirmed')",
        "event_waitlist_entries place WHERE place.queue_state IN ('waiting', 'offered')",
        "event_rsvps place WHERE place.status IN ('going', 'attended', 'waitlisted')",
        "event_waitlist place WHERE place.status = 'waiting'",
        "event_staff_assignments place WHERE place.status = 'active' AND (place.expires_at IS NULL OR place.expires_at > NOW())",
    ];

    /**
     * @param string $events table or alias of `events`
     * @param int|null $viewerId null is a guest, who has no place
     * @return array{0: string, 1: list<int>}
     */
    public static function sql(string $events, int $tenantId, ?int $viewerId): array
    {
        $organiser = WithheldAuthor::notWithheldSql("{$events}.user_id");
        if ($viewerId === null || $viewerId <= 0) {
            return ["({$organiser})", []];
        }

        $sql = $organiser;
        $bindings = [];
        foreach (self::PLACES as $place) {
            $sql .= " OR EXISTS (SELECT 1 FROM {$place} AND place.event_id = {$events}.id AND place.tenant_id = ? AND place.user_id = ?)";
            array_push($bindings, $tenantId, $viewerId);
        }

        return ["({$sql})", $bindings];
    }

    /** @param \Illuminate\Contracts\Database\Query\Builder $query */
    public static function apply($query, string $events, int $tenantId, ?int $viewerId): void
    {
        $query->whereRaw(...self::sql($events, $tenantId, $viewerId));
    }

    /**
     * Of these events, the ones this viewer may see as far as the organiser goes.
     *
     * @param list<int> $eventIds
     * @return list<int>
     */
    public static function visibleIds(array $eventIds, int $tenantId, ?int $viewerId): array
    {
        $query = DB::table('events')->where('events.tenant_id', $tenantId)->whereIn('events.id', $eventIds);
        self::apply($query, 'events', $tenantId, $viewerId);

        return array_map('intval', $query->pluck('events.id')->all());
    }

    /**
     * Of these members, the ones to tell that the event changed: all of them,
     * or only those with a place while the organiser is suspended or banned.
     *
     * @param non-empty-list<int> $eventIds the event, and the other dates changed with it
     * @param list<int> $userIds
     * @return list<int>
     */
    public static function membersToTell(array $eventIds, int $tenantId, array $userIds): array
    {
        $organiserId = (int) DB::table('events')->where('id', $eventIds[0])->where('tenant_id', $tenantId)->value('user_id');
        if ($userIds === [] || ! WithheldAuthor::isWithheld($organiserId)) {
            return $userIds;
        }

        $withPlace = [];
        $marks = implode(',', array_fill(0, count($eventIds), '?'));
        foreach (self::PLACES as $place) {
            $rows = DB::select("SELECT place.user_id FROM {$place} AND place.event_id IN ({$marks}) AND place.tenant_id = ?", [...$eventIds, $tenantId]);
            foreach ($rows as $row) {
                $withPlace[] = (int) $row->user_id;
            }
        }

        return array_values(array_intersect($userIds, $withPlace));
    }
}
