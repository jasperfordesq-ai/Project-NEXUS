<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Services;

use App\Support\Wallet\MemberExchange;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Works out which members are most like each member, and keeps the lists for a
 * day. `recommendations:train` runs it every night.
 *
 * ExploreService, SmartMatchingEngine and CollaborativeFilteringService look
 * the lists up as recs_members_{tenant}_{member}.
 */
class RecommendationTrainingService
{
    /** With fewer than this there is nothing worth comparing. */
    private const FEWEST_TO_COMPARE = 5;

    private const LIST_LENGTH = 20;

    private const SKILLS_COMPARED = 10;

    private const LIFETIME_SECONDS = 86400;

    /**
     * Makes a list for every active member of one community.
     *
     * @return int how many members have a list; 0 when there is too little to compare
     * @throws \RuntimeException when some lists could not be saved; the others are
     */
    public function train(int $tenantId, bool $save = true): int
    {
        $lists = $this->memberLists($tenantId);

        if ($save) {
            $this->save($tenantId, $lists);
        }

        return count($lists);
    }

    /**
     * The members most like each member, in credits spent and earned, active listings, average
     * rating and the community's most common skills.
     *
     * @return array<int, list<int>> member ids by member id
     */
    private function memberLists(int $tenantId): array
    {
        // Exchanges only: free starting credits have a sender too, and would make
        // whoever issued them look like the biggest spender.
        $exchange = MemberExchange::sql('t.');
        $members = DB::select(
            "SELECT u.id, u.skills,
                    COALESCE((SELECT SUM(t.amount) FROM transactions t
                              WHERE t.sender_id = u.id AND t.tenant_id = u.tenant_id AND {$exchange}), 0) AS credits_out,
                    COALESCE((SELECT SUM(t.amount) FROM transactions t
                              WHERE t.receiver_id = u.id AND t.tenant_id = u.tenant_id AND {$exchange}), 0) AS credits_in,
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
    private function save(int $tenantId, array $lists): void
    {
        $lost = 0;
        $cause = null;
        foreach ($lists as $memberId => $ids) {
            try {
                $saved = Cache::put("recs_members_{$tenantId}_{$memberId}", $ids, self::LIFETIME_SECONDS);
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
