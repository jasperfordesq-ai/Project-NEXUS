<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services\Matching;

use App\Core\TenantContext;
use App\I18n\LocaleContext;
use App\Services\MatchingService;
use App\Services\NotificationDispatcher;
use App\Services\SmartMatchingEngine;
use App\Support\Matching\MatchReasonText;
use App\Support\UserDisplayName;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

/**
 * Tells members about their matches: the alert for a strong or two-way match
 * with a newly posted listing, and the "new matches" digest.
 *
 * Neither had ever worked from the schedule (audit, 17 Nov 2026):
 *
 *  - The hourly alert ended in MatchingService::notifyNewMatches(), a stub
 *    that returned 0. No alert was ever sent, whatever a member chose under
 *    "tell me about hot matches / mutual matches".
 *  - The digest took its "matches" from MatchingService::getSuggestionsForUser(),
 *    which returned RANDOM active members (ORDER BY RAND()), as objects. The
 *    dispatcher read them as arrays, which is a fatal Error in PHP 8, and the
 *    caller's bare catch swallowed it. So no digest was sent either. Had the
 *    crash not been there, members would have been emailed strangers'
 *    names described as matches.
 *
 * Both now take their matches from SmartMatchingEngine::findMatchesForUser(),
 * the same call the Matches page makes. That is deliberate: every rule that
 * decides what a member may be shown (distance, blocks, dismissals, pausing,
 * the safeguarding contact policy, the coordinator approval gate, the
 * community's own on/off switch) lives in that one call, so a notification
 * can never introduce two members the page would not.
 *
 * Nobody is told twice about the same listing: match_notification_sent holds
 * one row per (community, listing, member) and both paths write to it.
 */
class MatchNotificationService
{
    /** A listing is considered "new" for alerts for this long after posting. */
    private const NEW_LISTING_WINDOW_HOURS = 24;

    /**
     * The most one run waits on the AI's check of alerts. A slow model (one
     * a community runs itself can take minutes) must not hold up the run:
     * past this, the remaining alerts go out as the engine decided.
     */
    private const ALERT_CHECK_SECONDS_PER_RUN = 120.0;

    /** Members the engine is asked about per new listing. */
    private const RECIPIENTS_PER_LISTING = 40;

    /** Members the shortlist is chosen from, most recently active first. */
    private const RECIPIENT_POOL = 300;

    /** Match computations per community per run (each is one page-load of work). */
    private const COMPUTATIONS_PER_RUN = 150;

    /** Members read per query while working through a community's digest. */
    private const DIGEST_BATCH = 200;

    /** Longest one community's digest may take, in seconds. */
    private const DIGEST_TIME_BUDGET_SECONDS = 600;

    /** How far back each digest looks for newly posted listings, in hours. */
    private const DIGEST_LOOKBACK_HOURS = [
        'daily' => 24,
        'fortnightly' => 336,
        // 31 days. At 30, the first day after the previous digest fell
        // outside the window after every 31-day month. Nothing is repeated:
        // a listing a member has been told about is left out.
        'monthly' => 744,
    ];

    public function __construct(
        private readonly SmartMatchingEngine $engine,
    ) {}

    /**
     * Alert members to strong ("hot") or two-way ("mutual") matches with
     * listings posted in the last day. Runs hourly for the current community;
     * each listing is worked through once.
     *
     * @return int alerts sent
     */
    public function notifyForNewListings(): int
    {
        $tenantId = (int) TenantContext::getId();
        if ($tenantId <= 0 || !$this->matchingRuns()) {
            return 0;
        }

        $hotThreshold = (float) ($this->engine->getConfig()['hot_match_threshold'] ?? 80);

        $listings = DB::select(
            "SELECT l.id, l.user_id, l.type, l.category_id, l.title, l.description
             FROM listings l
             WHERE l.tenant_id = ? AND l.status = 'active'
               AND (l.moderation_status IS NULL OR l.moderation_status = 'approved')
               AND l.created_at >= DATE_SUB(NOW(), INTERVAL " . self::NEW_LISTING_WINDOW_HOURS . " HOUR)
             ORDER BY l.created_at ASC
             LIMIT 100",
            [$tenantId]
        );

        $sent = 0;
        $computations = 0;
        $alertCheck = app(MatchAlertCheckService::class);
        /** @var array<int, array<int, array<string, mixed>>> $matchesByMember listing id => match */
        $matchesByMember = [];

        foreach ($listings as $listing) {
            $listingId = (int) $listing->id;
            $doneKey = "match_alerts_done:{$tenantId}:{$listingId}";
            if (Cache::has($doneKey)) {
                continue;
            }

            $finished = true;
            /** @var array<int, array{match: array<string, mixed>, hot: bool}> $due member id => the alert they are due */
            $due = [];
            foreach ($this->possibleRecipients($tenantId, $listing) as $memberId) {
                if (!isset($matchesByMember[$memberId])) {
                    if ($computations >= self::COMPUTATIONS_PER_RUN) {
                        // Out of budget: this listing is picked up again next hour.
                        $finished = false;
                        break;
                    }
                    $computations++;
                    $matchesByMember[$memberId] = $this->matchesFor($memberId);
                }

                $match = $matchesByMember[$memberId][$listingId] ?? null;
                if ($match === null) {
                    continue;
                }

                $kind = $this->alertDue($memberId, $match, $hotThreshold);
                if ($kind !== null) {
                    $due[$memberId] = ['match' => $match, 'hot' => $kind === 'hot'];
                }
            }

            // Where the community has AI on, it looks at these before anyone
            // is emailed and may hold the ones it says are plainly a mistake.
            // It can never add an alert, and any failure holds nothing.
            // ... and only while the run still has time to wait for it.
            $held = ($due === [] || $alertCheck->secondsSpent() >= self::ALERT_CHECK_SECONDS_PER_RUN)
                ? []
                : $alertCheck->notAFit($tenantId, $listing, array_map(fn (array $entry): array => $entry['match'], $due));
            foreach ($due as $memberId => $entry) {
                if (in_array($memberId, $held, true)) {
                    continue;
                }
                if ($this->alert($tenantId, $memberId, $entry['match'], $entry['hot'])) {
                    $sent++;
                }
            }

            if ($finished) {
                Cache::put($doneKey, 1, now()->addHours(self::NEW_LISTING_WINDOW_HOURS * 3));
            }
        }

        return $sent;
    }

    /**
     * Send the "new matches" digest to every member of the current community
     * who chose this frequency (members who never chose get the monthly one).
     *
     * @param string $frequency daily | fortnightly | monthly
     * @return int digests sent
     */
    public function sendDigests(string $frequency): int
    {
        $tenantId = (int) TenantContext::getId();
        $lookbackHours = self::DIGEST_LOOKBACK_HOURS[$frequency] ?? null;
        if ($tenantId <= 0 || $lookbackHours === null || !$this->matchingRuns()) {
            return 0;
        }

        $since = now()->subHours($lookbackHours);
        $sent = 0;
        $startedAt = microtime(true);
        $afterId = 0;

        // Every eligible member, a batch at a time. This used to be ONE
        // query ending in "ORDER BY u.id LIMIT 200" with nothing to carry on
        // from: in a community with more than 200 eligible members, the same
        // 200 longest-standing ones were considered on every run and nobody
        // else was ever sent a digest.
        while (true) {
            $members = $this->digestMembersAfter($tenantId, $frequency, $afterId);
            if ($members === []) {
                break;
            }
            if ((microtime(true) - $startedAt) > self::DIGEST_TIME_BUDGET_SECONDS) {
                // Not silent: these members get no digest this time.
                Log::error('[MatchNotificationService] digest ran out of time; members left without one', [
                    'tenant_id' => $tenantId,
                    'frequency' => $frequency,
                    'stopped_after_user_id' => $afterId,
                ]);
                break;
            }
            $afterId = (int) end($members)->id;
            $sent += $this->sendDigestsTo($tenantId, $frequency, $members, $since);
        }

        return $sent;
    }

    /**
     * The next batch of members due this digest, by member number.
     *
     * @return array<int, object>
     */
    private function digestMembersAfter(int $tenantId, string $frequency, int $afterId): array
    {
        // 'weekly' is a retired choice that now means monthly.
        return DB::select(
            "SELECT u.id
             FROM users u
             LEFT JOIN match_preferences mp ON mp.user_id = u.id AND mp.tenant_id = u.tenant_id
             WHERE u.tenant_id = ? AND u.status = 'active' AND u.id > ?
               AND COALESCE(mp.matching_paused, 0) = 0
               AND (
                   EXISTS (SELECT 1 FROM listings l
                           WHERE l.user_id = u.id AND l.tenant_id = u.tenant_id AND l.status = 'active')
                   -- No listing, but skills to match by (see SmartMatchingEngine::skillListings)
                   OR EXISTS (SELECT 1 FROM user_skills us WHERE us.tenant_id = u.tenant_id AND us.user_id = u.id)
                   OR TRIM(COALESCE(u.skills, '')) <> ''
                   -- or help given before (SmartMatchingEngine::experienceListings)
                   OR EXISTS (SELECT 1 FROM exchange_requests er
                              WHERE er.tenant_id = u.tenant_id AND er.status = 'completed'
                                AND (er.provider_id = u.id OR er.requester_id = u.id))
               )
               AND (
                   mp.notification_frequency = ?
                   OR (? = 'monthly' AND (mp.notification_frequency IS NULL OR mp.notification_frequency = 'weekly'))
               )
             ORDER BY u.id
             LIMIT " . self::DIGEST_BATCH,
            [$tenantId, $afterId, $frequency, $frequency]
        );
    }

    /**
     * @param array<int, object> $members
     * @return int digests sent
     */
    private function sendDigestsTo(int $tenantId, string $frequency, array $members, \DateTimeInterface $since): int
    {
        $sent = 0;

        foreach ($members as $member) {
            $memberId = (int) $member->id;

            try {
                $matches = $this->matchesFor($memberId);
                if ($matches === []) {
                    continue;
                }

                $alreadyTold = $this->alreadyTold($tenantId, $memberId, array_keys($matches));
                $fresh = [];
                foreach ($matches as $listingId => $match) {
                    $postedAt = isset($match['created_at']) ? strtotime((string) $match['created_at']) : false;
                    if ($postedAt === false || $postedAt < $since->getTimestamp() || isset($alreadyTold[$listingId])) {
                        continue;
                    }
                    $fresh[$listingId] = $match;
                }
                if ($fresh === []) {
                    continue;
                }

                $names = $this->publicNames($tenantId, array_map(fn ($m) => (int) ($m['user_id'] ?? 0), $fresh));
                $digest = [];
                foreach ($fresh as $listingId => $match) {
                    $digest[] = $this->emailShape($match, $names);
                }

                NotificationDispatcher::dispatchMatchDigest($memberId, $digest, $frequency);
                foreach ($fresh as $listingId => $match) {
                    $this->remember($tenantId, (int) $listingId, $memberId, (float) ($match['match_score'] ?? 0));
                }
                $sent++;
            } catch (\Throwable $e) {
                // One member's digest failing must not stop the rest, but it
                // is reported: the silent catch here is how the digest stayed
                // dead without anyone knowing.
                Log::error('[MatchNotificationService] digest failed for a member', [
                    'tenant_id' => $tenantId,
                    'user_id' => $memberId,
                    'frequency' => $frequency,
                    'exception' => $e::class,
                    'error' => $e->getMessage(),
                ]);
            }
        }

        return $sent;
    }

    // ---------------------------------------------------------------------

    /** Matching is on for this community and it uses listings at all. */
    private function matchingRuns(): bool
    {
        return TenantContext::hasModule('listings') && $this->engine->isEnabled();
    }

    /**
     * The member's current matches, keyed by listing id. Cold-start
     * suggestions are browsing ideas, not matches, and are never notified.
     *
     * @return array<int, array<string, mixed>>
     */
    private function matchesFor(int $memberId): array
    {
        $byListing = [];
        foreach ($this->engine->findMatchesForUser($memberId, ['limit' => 50]) as $match) {
            if (($match['match_type'] ?? '') === 'cold_start') {
                continue;
            }
            $listingId = (int) ($match['id'] ?? 0);
            if ($listingId > 0) {
                $byListing[$listingId] = $match;
            }
        }

        return $byListing;
    }

    /**
     * Members who could pair with this listing and have not been told about
     * it yet. Only a shortlist: the engine decides.
     *
     * Two kinds of member qualify, nearest first:
     *  - one with a live listing of the opposite kind, in the same category
     *    first and then in any category (the engine now matches across
     *    categories, so a category filter here would hide real matches);
     *  - one whose profile skills point the right way (a new request needs
     *    someone who can do it; a new offer someone who wants it), whether
     *    or not they have posted anything. The engine matches every member
     *    by their skills as well as their listings. Until 19 Nov 2026 only a
     *    member with no listing at all was considered through their skills.
     *
     * @return int[]
     */
    private function possibleRecipients(int $tenantId, object $listing): array
    {
        $oppositeType = ((string) $listing->type) === 'offer' ? 'request' : 'offer';
        $categoryId = (int) ($listing->category_id ?? 0);

        // Skills without a direction are something the member can do.
        $skillDirection = $oppositeType === 'offer'
            ? '(us.is_offering = 1 OR (COALESCE(us.is_offering, 0) = 0 AND COALESCE(us.is_requesting, 0) = 0))'
            : 'us.is_requesting = 1';
        // The free-text skills field also only describes what a member can do.
        $profileText = $oppositeType === 'offer' ? " OR TRIM(COALESCE(u.skills, '')) <> ''" : '';
        // ... and so does help the member has given before (SmartMatchingEngine::experienceListings).
        // Only a shortlist: the engine decides who really fits.
        $helpedBefore = $oppositeType === 'offer' ? "
                   OR EXISTS (SELECT 1 FROM exchange_requests er
                              WHERE er.tenant_id = u.tenant_id AND er.status = 'completed'
                                AND (er.provider_id = u.id OR er.requester_id = u.id))" : '';

        $rows = DB::select(
            "SELECT u.id,
                    CASE
                        WHEN EXISTS (SELECT 1 FROM listings l3
                                     WHERE l3.user_id = u.id AND l3.tenant_id = u.tenant_id AND l3.status = 'active'
                                       AND l3.type = ? AND l3.category_id = ?) THEN 2
                        WHEN EXISTS (SELECT 1 FROM listings l4
                                     WHERE l4.user_id = u.id AND l4.tenant_id = u.tenant_id AND l4.status = 'active'
                                       AND l4.type = ?) THEN 1
                        ELSE 0
                    END AS closeness
             FROM users u
             WHERE u.tenant_id = ? AND u.status = 'active' AND u.id != ?
               AND (
                   EXISTS (SELECT 1 FROM listings l2
                           WHERE l2.user_id = u.id AND l2.tenant_id = u.tenant_id
                             AND l2.status = 'active' AND l2.type = ?)
                   OR EXISTS (SELECT 1 FROM user_skills us
                              WHERE us.tenant_id = u.tenant_id AND us.user_id = u.id AND {$skillDirection}){$profileText}{$helpedBefore}
               )
               AND NOT EXISTS (
                   SELECT 1 FROM match_notification_sent s
                   WHERE s.tenant_id = ? AND s.listing_id = ? AND s.matched_user_id = u.id)
             ORDER BY closeness DESC, u.last_active_at DESC
             LIMIT " . self::RECIPIENT_POOL,
            [
                $oppositeType, $categoryId, $oppositeType,
                $tenantId, (int) $listing->user_id, $oppositeType,
                $tenantId, (int) $listing->id,
            ]
        );

        $ids = array_map(fn ($row) => (int) $row->id, $rows);
        if (count($ids) <= self::RECIPIENTS_PER_LISTING) {
            return $ids;
        }

        return $this->bestFitting($tenantId, $listing, $ids, $oppositeType);
    }

    /**
     * The members of a pool whose own listings and skills have most in common
     * with a new listing.
     *
     * The shortlist used to be simply the 40 most recently active members
     * with any listing or skill pointing the right way, so in a community
     * with more than 40 such members the one gardener who signed in last
     * month was never asked about a new gardening request. The pool keeps
     * its order (same category first, then most recently active) between
     * members who fit equally.
     *
     * @param int[] $pool
     * @return int[]
     */
    private function bestFitting(int $tenantId, object $listing, array $pool, string $oppositeType): array
    {
        $wanted = KeywordExtractor::extract(
            (string) ($listing->title ?? '') . ' ' . strip_tags((string) ($listing->description ?? ''))
        );
        if ($wanted === []) {
            return array_slice($pool, 0, self::RECIPIENTS_PER_LISTING);
        }

        $text = array_fill_keys($pool, '');
        $add = function (iterable $rows, string $column) use (&$text): void {
            foreach ($rows as $row) {
                $memberId = (int) $row->user_id;
                if (isset($text[$memberId])) {
                    $text[$memberId] .= ' ' . (string) ($row->{$column} ?? '');
                }
            }
        };
        $add(DB::table('listings')->where('tenant_id', $tenantId)->where('status', 'active')
            ->where('type', $oppositeType)->whereIn('user_id', $pool)
            ->selectRaw("user_id, CONCAT(title, ' ', COALESCE(description, '')) AS words")->get(), 'words');
        $add(DB::table('user_skills')->where('tenant_id', $tenantId)->whereIn('user_id', $pool)
            ->get(['user_id', 'skill_name']), 'skill_name');
        $add(DB::table('users')->where('tenant_id', $tenantId)->whereIn('id', $pool)
            ->selectRaw('id AS user_id, skills')->get(), 'skills');

        // Members whose listing the community's AI named a real fit for this
        // one (MatchDiscoveryService) go to the front: the AI may have seen
        // what the words do not show. Empty without AI.
        $picked = [];
        try {
            $found = app(MatchDiscoveryService::class)->fitsFor($tenantId, [(int) $listing->id])[(int) $listing->id]['l'] ?? [];
            if ($found !== []) {
                foreach (DB::table('listings')->where('tenant_id', $tenantId)->whereIn('id', array_keys($found))->pluck('user_id') as $ownerId) {
                    $picked[(int) $ownerId] = true;
                }
            }
        } catch (\Throwable $e) {
            $picked = [];
        }

        $fit = [];
        foreach ($pool as $position => $memberId) {
            $shared = array_intersect(KeywordExtractor::extract(strip_tags($text[$memberId])), $wanted);
            $score = isset($picked[$memberId]) ? 100 : 0;
            foreach ($shared as $keyword) {
                // The same kind of help counts for more than a word in common.
                $score += KeywordExtractor::isConcept((string) $keyword) ? 3 : 1;
            }
            $fit[] = [$memberId, $score, $position];
        }
        usort($fit, fn ($a, $b) => [$b[1], $a[2]] <=> [$a[1], $b[2]]);

        return array_map(fn ($row) => $row[0], array_slice($fit, 0, self::RECIPIENTS_PER_LISTING));
    }

    /**
     * Which alert, if any, this match earns the member: a strong ("hot")
     * match or a two-way ("mutual") one, and only if they asked for it.
     *
     * @param array<string, mixed> $match
     * @return 'hot'|'mutual'|null
     */
    private function alertDue(int $memberId, array $match, float $hotThreshold): ?string
    {
        $prefs = MatchingService::getPreferences($memberId);
        if (($prefs['notification_frequency'] ?? 'monthly') === 'never') {
            return null;
        }

        if ((float) ($match['match_score'] ?? 0) >= $hotThreshold && !empty($prefs['notify_hot_matches'])) {
            return 'hot';
        }
        if (($match['match_type'] ?? '') === 'mutual' && !empty($prefs['notify_mutual_matches'])) {
            return 'mutual';
        }

        return null;
    }

    /**
     * Send the hot or mutual alert for one match the member is due.
     *
     * @param array<string, mixed> $match
     */
    private function alert(int $tenantId, int $memberId, array $match, bool $isHot): bool
    {
        $score = (float) ($match['match_score'] ?? 0);
        $listingId = (int) $match['id'];
        $names = $this->publicNames($tenantId, [(int) ($match['user_id'] ?? 0)]);
        $recipient = DB::table('users')
            ->where('id', $memberId)
            ->where('tenant_id', $tenantId)
            ->select(['preferred_language'])
            ->first();

        try {
            // The reasons are translated here, in the member's language; the
            // dispatcher renders everything else in that language itself.
            $told = (bool) LocaleContext::withLocale($recipient, function () use ($memberId, $match, $names, $isHot, $tenantId): bool {
                $data = $this->emailShape($match, $names);
                $data['match_reasons'] = MatchReasonText::localize($match['match_reasons'] ?? []);

                if ($isHot) {
                    return NotificationDispatcher::dispatchHotMatch($memberId, $data);
                }

                NotificationDispatcher::dispatchMutualMatch($memberId, $data, $this->exchange($tenantId, $memberId, $match));

                return true;
            });
        } catch (\Throwable $e) {
            Log::error('[MatchNotificationService] match alert failed', [
                'tenant_id' => $tenantId,
                'user_id' => $memberId,
                'listing_id' => $listingId,
                'exception' => $e::class,
                'error' => $e->getMessage(),
            ]);

            return false;
        }

        if ($told) {
            $this->remember($tenantId, $listingId, $memberId, $score);
        }

        return $told;
    }

    /**
     * What each side brings to a two-way match, for the mutual-match message.
     *
     * @param array<string, mixed> $match
     * @return array{they_offer?: string, you_offer?: string}
     */
    private function exchange(int $tenantId, int $memberId, array $match): array
    {
        // The engine names the two listings when it found the match in the
        // members' listings. Below is the fallback for a two-way match found
        // in their profile skills: it picks by category, which says less.
        $paired = is_array($match['mutual_exchange'] ?? null) ? $match['mutual_exchange'] : [];
        if (!empty($paired['they_offer']) && !empty($paired['you_offer'])) {
            return [
                'they_offer' => (string) $paired['they_offer'],
                'you_offer' => (string) $paired['you_offer'],
            ];
        }

        $ownerId = (int) ($match['user_id'] ?? 0);
        $rows = DB::select(
            "SELECT user_id, type, title, category_id FROM listings
             WHERE tenant_id = ? AND status = 'active' AND user_id IN (?, ?)
               AND (moderation_status IS NULL OR moderation_status = 'approved')
             ORDER BY created_at DESC",
            [$tenantId, $ownerId, $memberId]
        );

        $offers = [$ownerId => [], $memberId => []];
        $wantedCategories = [$ownerId => [], $memberId => []];
        foreach ($rows as $row) {
            $userId = (int) $row->user_id;
            if ((string) $row->type === 'offer') {
                $offers[$userId][] = $row;
            } elseif (!empty($row->category_id)) {
                $wantedCategories[$userId][(int) $row->category_id] = true;
            }
        }

        $pick = static function (array $offered, array $wanted): ?string {
            foreach ($offered as $offer) {
                if (!empty($offer->category_id) && isset($wanted[(int) $offer->category_id])) {
                    return (string) $offer->title;
                }
            }

            return isset($offered[0]) ? (string) $offered[0]->title : null;
        };

        $info = [];
        $theyOffer = ($match['type'] ?? '') === 'offer'
            ? (string) ($match['title'] ?? '')
            : $pick($offers[$ownerId], $wantedCategories[$memberId]);
        $youOffer = ($match['type'] ?? '') === 'request' && !empty($match['matched_listing'])
            ? (string) $match['matched_listing']
            : $pick($offers[$memberId], $wantedCategories[$ownerId]);
        if ($theyOffer !== null && $theyOffer !== '') {
            $info['they_offer'] = $theyOffer;
        }
        if ($youOffer !== null && $youOffer !== '') {
            $info['you_offer'] = $youOffer;
        }

        return $info;
    }

    /**
     * The fields the notification text and the three email templates read.
     * The name is always the PUBLIC one (first name, or an organisation's
     * trading name): a match email never carries a member's surname.
     *
     * @param array<string, mixed> $match
     * @param array<int, string> $names
     * @return array<string, mixed>
     */
    private function emailShape(array $match, array $names): array
    {
        $listingId = (int) ($match['id'] ?? 0);

        return [
            'id' => $listingId,
            'listing_id' => $listingId,
            'title' => (string) ($match['title'] ?? ''),
            'type' => (string) ($match['type'] ?? 'offer'),
            'category_name' => $match['category_name'] ?? '',
            'user_id' => (int) ($match['user_id'] ?? 0),
            'user_name' => $names[(int) ($match['user_id'] ?? 0)] ?? '',
            'match_score' => (float) ($match['match_score'] ?? 0),
            'match_type' => (string) ($match['match_type'] ?? 'one_way'),
            'match_reasons' => $match['match_reasons'] ?? [],
            'distance_km' => isset($match['distance_km']) && is_numeric($match['distance_km'])
                ? round((float) $match['distance_km'], 1) : null,
        ];
    }

    /**
     * @param int[] $userIds
     * @return array<int, string> user id => public display name
     */
    private function publicNames(int $tenantId, array $userIds): array
    {
        $userIds = array_values(array_unique(array_filter(array_map('intval', $userIds))));
        if ($userIds === []) {
            return [];
        }

        $rows = DB::table('users')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $userIds)
            ->select(['id', 'first_name', 'profile_type', 'organization_name'])
            ->get();

        $names = [];
        foreach ($rows as $row) {
            $names[(int) $row->id] = UserDisplayName::publicName($row, '');
        }

        return $names;
    }

    /**
     * @param int[] $listingIds
     * @return array<int, true>
     */
    private function alreadyTold(int $tenantId, int $memberId, array $listingIds): array
    {
        if ($listingIds === []) {
            return [];
        }

        $rows = DB::table('match_notification_sent')
            ->where('tenant_id', $tenantId)
            ->where('matched_user_id', $memberId)
            ->whereIn('listing_id', $listingIds)
            ->pluck('listing_id');

        $told = [];
        foreach ($rows as $listingId) {
            $told[(int) $listingId] = true;
        }

        return $told;
    }

    private function remember(int $tenantId, int $listingId, int $memberId, float $score): void
    {
        DB::insert(
            "INSERT IGNORE INTO match_notification_sent (tenant_id, listing_id, matched_user_id, match_score, sent_at)
             VALUES (?, ?, ?, ?, NOW())",
            [$tenantId, $listingId, $memberId, (int) round(max(0.0, min(100.0, $score)))]
        );
    }
}
