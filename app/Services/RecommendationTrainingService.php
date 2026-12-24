<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Works out which listings and which members to suggest to each member, and
 * keeps the lists for a day. `recommendations:train` runs it every night.
 *
 * ExploreService, SmartMatchingEngine and CollaborativeFilteringService look
 * the lists up by name:
 *
 *   recs_listings_{tenant}_{member}   listing ids
 *   recs_members_{tenant}_{member}    member ids
 *
 * 🔴 The last number is always a MEMBER's. Asking for recs_listings_ with a
 * listing's number gives the list of whichever member has that number (F-719).
 */
class RecommendationTrainingService
{
    public const TYPES = ['listings', 'members'];

    /** With fewer than this there is nothing worth comparing. */
    private const FEWEST_TO_COMPARE = 5;

    private const LIST_LENGTH = 20;

    private const SKILLS_COMPARED = 10;

    private const LIFETIME_SECONDS = 86400;

    /**
     * Makes one kind of list for every active member of one community.
     *
     * @param 'listings'|'members' $type
     * @return int how many members have a list; 0 when there is too little to compare
     * @throws \RuntimeException when some lists could not be saved; the others are
     */
    public function train(string $type, int $tenantId, bool $save = true): int
    {
        $lists = match ($type) {
            'listings' => $this->listingLists($tenantId),
            'members' => $this->memberLists($tenantId),
        };

        if ($save) {
            $this->save($type, $tenantId, $lists);
        }

        return count($lists);
    }

    /**
     * The listings nearest the middle of what the community has, in length of
     * text, views and saves. Nothing about the member is part of this, so
     * everybody in a community gets the same list.
     *
     * @return array<int, list<int>> listing ids by member id
     */
    private function listingLists(int $tenantId): array
    {
        $listings = DB::select(
            "SELECT id, COALESCE(LENGTH(description), 0) AS text_length, view_count, save_count
             FROM listings
             WHERE tenant_id = ? AND status = 'active'
             ORDER BY id",
            [$tenantId]
        );
        if (count($listings) < self::FEWEST_TO_COMPARE) {
            return [];
        }

        $figures = [];
        foreach ($listings as $listing) {
            $figures[(int) $listing->id] = [
                (float) $listing->text_length,
                (float) $listing->view_count,
                (float) $listing->save_count,
            ];
        }
        $list = $this->nearest([0.5, 0.5, 0.5], $this->sharesOfTheHighest($figures));

        $lists = [];
        foreach (DB::select("SELECT id FROM users WHERE tenant_id = ? AND status = 'active'", [$tenantId]) as $member) {
            $lists[(int) $member->id] = $list;
        }

        return $lists;
    }

    /**
     * The members most like each member, in credits, active listings, average
     * rating and the community's most common skills.
     *
     * @return array<int, list<int>> member ids by member id
     */
    private function memberLists(int $tenantId): array
    {
        // Nothing fills giver_id today, so credits_out is 0 for transfers made
        // now; sender_id is the column that is filled. Kept as it was, so that
        // moving this into the schedule changed nobody's list.
        $members = DB::select(
            "SELECT u.id, u.skills,
                    COALESCE((SELECT SUM(t.amount) FROM transactions t
                              WHERE t.giver_id = u.id AND t.tenant_id = u.tenant_id AND t.status = 'completed'), 0) AS credits_out,
                    COALESCE((SELECT SUM(t.amount) FROM transactions t
                              WHERE t.receiver_id = u.id AND t.tenant_id = u.tenant_id AND t.status = 'completed'), 0) AS credits_in,
                    (SELECT COUNT(*) FROM listings l
                     WHERE l.user_id = u.id AND l.tenant_id = u.tenant_id AND l.status = 'active') AS listings,
                    COALESCE((SELECT AVG(r.rating) FROM reviews r
                              WHERE r.receiver_id = u.id AND r.tenant_id = u.tenant_id), 0) AS rating
             FROM users u
             WHERE u.tenant_id = ? AND u.status = 'active'
             ORDER BY u.id",
            [$tenantId]
        );
        if (count($members) < self::FEWEST_TO_COMPARE) {
            return [];
        }

        $figures = $ratings = $skills = [];
        foreach ($members as $member) {
            $id = (int) $member->id;
            $figures[$id] = [(float) $member->credits_out, (float) $member->credits_in, (float) $member->listings];
            $ratings[$id] = (float) $member->rating / 5;
            $skills[$id] = $this->skills($member->skills);
        }

        $frequency = array_count_values(array_merge(...array_values($skills)));
        arsort($frequency);
        $commonSkills = array_map('strval', array_slice(array_keys($frequency), 0, self::SKILLS_COMPARED));

        $vectors = [];
        foreach ($this->sharesOfTheHighest($figures) as $id => $shares) {
            $vectors[$id] = [...$shares, $ratings[$id]];
            foreach ($commonSkills as $skill) {
                $vectors[$id][] = in_array($skill, $skills[$id], true) ? 1.0 : 0.0;
            }
        }

        $lists = [];
        foreach ($vectors as $id => $vector) {
            $others = $vectors;
            unset($others[$id]);
            $lists[$id] = $this->nearest($vector, $others);
        }

        return $lists;
    }

    /** @return list<string> */
    private function skills(?string $written): array
    {
        $names = CrossModuleMatchingService::skillNames(str_replace(';', ',', (string) $written));

        return array_values(array_unique(array_map('mb_strtolower', $names)));
    }

    /**
     * Every figure as a share of the highest in the community, so that a
     * hundred views do not drown out three saves.
     *
     * @param array<int, list<float>> $rows
     * @return array<int, list<float>>
     */
    private function sharesOfTheHighest(array $rows): array
    {
        $highest = [];
        foreach ($rows as $row) {
            foreach ($row as $column => $figure) {
                $highest[$column] = max($highest[$column] ?? 1.0, $figure);
            }
        }

        foreach ($rows as $id => $row) {
            foreach ($row as $column => $figure) {
                $rows[$id][$column] = $figure / $highest[$column];
            }
        }

        return $rows;
    }

    /**
     * @param list<float> $from
     * @param array<int, list<float>> $candidates
     * @return list<int> the nearest first; of two at the same distance, the lower number
     */
    private function nearest(array $from, array $candidates): array
    {
        $distances = [];
        foreach ($candidates as $id => $vector) {
            $squares = 0.0;
            foreach ($from as $i => $figure) {
                $squares += ($figure - $vector[$i]) ** 2;
            }
            $distances[$id] = sqrt($squares);
        }
        asort($distances);

        return array_slice(array_keys($distances), 0, self::LIST_LENGTH);
    }

    /**
     * One list that cannot be saved does not cost the other members theirs.
     *
     * @param array<int, list<int>> $lists
     */
    private function save(string $type, int $tenantId, array $lists): void
    {
        $lost = 0;
        $cause = null;
        foreach ($lists as $memberId => $ids) {
            try {
                $saved = Cache::put("recs_{$type}_{$tenantId}_{$memberId}", $ids, self::LIFETIME_SECONDS);
            } catch (\Throwable $e) {
                $saved = false;
                $cause ??= $e;
            }
            if (! $saved) {
                $lost++;
            }
        }

        if ($lost > 0) {
            throw new \RuntimeException(
                "{$lost} of " . count($lists) . ' lists could not be saved: ' . ($cause?->getMessage() ?? 'the cache refused them'),
                previous: $cause
            );
        }
    }
}
