<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use Illuminate\Support\Facades\DB;

/**
 * ListingAnalyticsService — Analytics for individual listings.
 *
 * Tracks and reports on view counts, contact/inquiry rate, save/favourite rate,
 * and daily/weekly/monthly breakdowns.
 */
class ListingAnalyticsService
{
    public function __construct()
    {
    }

    /**
     * Record a view for a listing.
     *
     * Deduplicates by user (if authenticated) or IP hash (if anonymous)
     * within a 1-hour window to avoid inflating counts.
     */
    public function recordView(int $listingId, ?int $userId = null, ?string $ipAddress = null): bool
    {
        $tenantId = TenantContext::getId();
        $ipHash = $ipAddress ? hash('sha256', $ipAddress . $listingId) : null;

        // Deduplicate: check if same user/IP viewed in last hour
        if ($userId) {
            $recent = DB::selectOne(
                "SELECT id FROM listing_views
                 WHERE tenant_id = ? AND listing_id = ? AND user_id = ?
                   AND viewed_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)
                 LIMIT 1",
                [$tenantId, $listingId, $userId]
            );
        } elseif ($ipHash) {
            $recent = DB::selectOne(
                "SELECT id FROM listing_views
                 WHERE tenant_id = ? AND listing_id = ? AND ip_hash = ?
                   AND viewed_at > DATE_SUB(NOW(), INTERVAL 1 HOUR)
                 LIMIT 1",
                [$tenantId, $listingId, $ipHash]
            );
        } else {
            $recent = false;
        }

        if ($recent) {
            return false;
        }

        // Record view
        DB::insert(
            "INSERT INTO listing_views (tenant_id, listing_id, user_id, ip_hash, viewed_at)
             VALUES (?, ?, ?, ?, NOW())",
            [$tenantId, $listingId, $userId, $ipHash]
        );

        // Increment cached counter on listing
        DB::update(
            "UPDATE listings SET view_count = view_count + 1
             WHERE id = ? AND tenant_id = ?",
            [$listingId, $tenantId]
        );

        return true;
    }

    /**
     * Record a contact/inquiry for a listing.
     */
    public function recordContact(int $listingId, int $userId, string $contactType = 'message'): bool
    {
        $tenantId = TenantContext::getId();

        // Only allow contacts on active listings
        $listingStatus = DB::selectOne(
            "SELECT status FROM listings WHERE id = ? AND tenant_id = ? LIMIT 1",
            [$listingId, $tenantId]
        );
        if (!$listingStatus || !in_array($listingStatus->status ?? 'active', ['active', 'paused'], true)) {
            return false;
        }

        $validTypes = ['message', 'phone', 'email', 'exchange_request'];
        if (!in_array($contactType, $validTypes, true)) {
            $contactType = 'message';
        }

        try {
            DB::insert(
                "INSERT INTO listing_contacts (tenant_id, listing_id, user_id, contact_type, contacted_at)
                 VALUES (?, ?, ?, ?, NOW())",
                [$tenantId, $listingId, $userId, $contactType]
            );

            DB::update(
                "UPDATE listings SET contact_count = contact_count + 1
                 WHERE id = ? AND tenant_id = ?",
                [$listingId, $tenantId]
            );

            return true;
        } catch (\Exception $e) {
            \Log::error("[ListingAnalyticsService] recordContact error: " . $e->getMessage());
            return false;
        }
    }

    /**
     * Get comprehensive analytics for a listing.
     *
     * Every figure comes from the underlying records, never from the cached
     * counters on `listings`, so the card is internally consistent (6 Dec 2026):
     *
     *  - views    = rows in `listing_views` (the same rows the chart, the unique
     *               count and the trend read). The `view_count` counter had
     *               drifted from them — seeded demo values, views from before
     *               logging began on 2 Mar 2026 — so "35 views" sat over a chart
     *               saying "No views yet".
     *  - saves    = rows in `user_saved_listings`; `save_count` had drifted too
     *               (537 counted against 37 real saves platform-wide).
     *  - contacts = distinct members, other than the owner, who asked for an
     *               exchange on the listing or sent a message about it.
     *               `recordContact()` has no caller, so `listing_contacts` was
     *               empty platform-wide and Contacts could only ever read 0.
     *               Its rows are still counted, should anything write them.
     */
    public function getAnalytics(int $listingId, int $days = 30): array
    {
        $tenantId = TenantContext::getId();

        $listing = DB::selectOne(
            "SELECT id, user_id, title, created_at, expires_at
             FROM listings
             WHERE id = ? AND tenant_id = ?",
            [$listingId, $tenantId]
        );

        if (!$listing) {
            return ['error' => __('api.listing_not_found')];
        }

        $listing = (array) $listing;
        $ownerId = (int) ($listing['user_id'] ?? 0);

        $views = DB::selectOne(
            "SELECT COUNT(*) AS total,
                    COUNT(DISTINCT COALESCE(CAST(user_id AS CHAR), ip_hash, CONCAT('row-', id))) AS uniq,
                    SUM(viewed_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)) AS last7,
                    SUM(viewed_at >= DATE_SUB(NOW(), INTERVAL 14 DAY)
                        AND viewed_at < DATE_SUB(NOW(), INTERVAL 7 DAY)) AS prev7
             FROM listing_views
             WHERE tenant_id = ? AND listing_id = ?",
            [$tenantId, $listingId]
        );
        $totalViews = (int) ($views->total ?? 0);
        $uniqueViewers = (int) ($views->uniq ?? 0);
        $recentCount = (int) ($views->last7 ?? 0);
        $previousCount = (int) ($views->prev7 ?? 0);

        // Views over time (daily breakdown; days without views are omitted)
        $viewsOverTime = array_map(
            fn ($r) => ['date' => (string) $r->date, 'count' => (int) $r->count],
            DB::select(
                "SELECT DATE(viewed_at) AS date, COUNT(*) AS count
                 FROM listing_views
                 WHERE tenant_id = ? AND listing_id = ?
                   AND viewed_at >= DATE_SUB(NOW(), INTERVAL ? DAY)
                 GROUP BY DATE(viewed_at)
                 ORDER BY date ASC",
                [$tenantId, $listingId, $days]
            )
        );

        $totalSaves = (int) (DB::selectOne(
            "SELECT COUNT(*) AS c FROM user_saved_listings WHERE tenant_id = ? AND listing_id = ?",
            [$tenantId, $listingId]
        )->c ?? 0);

        // Each contact event: who, how, when. The owner replying in a thread
        // about their own listing is not a contact.
        $events = DB::select(
            "SELECT requester_id AS user_id, 'exchange_request' AS contact_type, created_at AS at
               FROM exchange_requests
              WHERE tenant_id = ? AND listing_id = ? AND requester_id <> ?
             UNION ALL
             SELECT sender_id, 'message', created_at
               FROM messages
              WHERE tenant_id = ? AND listing_id = ? AND sender_id <> ?
             UNION ALL
             SELECT user_id, contact_type, contacted_at
               FROM listing_contacts
              WHERE tenant_id = ? AND listing_id = ? AND user_id <> ?",
            [$tenantId, $listingId, $ownerId, $tenantId, $listingId, $ownerId, $tenantId, $listingId, $ownerId]
        );

        $firstContact = [];      // user_id => earliest contact time
        $typesByUser = [];       // contact_type => [user_id => true]
        foreach ($events as $event) {
            $uid = (int) $event->user_id;
            $at = (string) $event->at;
            if (!isset($firstContact[$uid]) || $at < $firstContact[$uid]) {
                $firstContact[$uid] = $at;
            }
            $typesByUser[(string) $event->contact_type][$uid] = true;
        }
        $totalContacts = count($firstContact);

        $since = date('Y-m-d', strtotime('-' . $days . ' days'));
        $contactsByDay = [];
        foreach ($firstContact as $at) {
            $day = substr($at, 0, 10);
            if ($day >= $since) {
                $contactsByDay[$day] = ($contactsByDay[$day] ?? 0) + 1;
            }
        }
        ksort($contactsByDay);
        $contactsOverTime = [];
        foreach ($contactsByDay as $day => $count) {
            $contactsOverTime[] = ['date' => $day, 'count' => $count];
        }

        $contactTypes = [];
        foreach ($typesByUser as $type => $users) {
            $contactTypes[] = ['contact_type' => $type, 'count' => count($users)];
        }

        // Rates are per person who looked, capped at 100: someone can save or
        // ask without a logged view (e.g. from a list or a link in a message).
        $rate = static fn (int $n): float => $uniqueViewers > 0
            ? min(100.0, round(($n / $uniqueViewers) * 100, 1))
            : 0.0;

        // Kept as before for existing readers; views_last_7_days and
        // views_previous_7_days let a reader avoid showing "+100%" when the
        // week before had no views at all.
        $viewsTrend = $previousCount > 0
            ? round((($recentCount - $previousCount) / $previousCount) * 100, 1)
            : ($recentCount > 0 ? 100 : 0);

        return [
            'listing_id' => $listingId,
            'title' => $listing['title'],
            'summary' => [
                'total_views' => $totalViews,
                'unique_viewers' => $uniqueViewers,
                'total_contacts' => $totalContacts,
                'total_saves' => $totalSaves,
                'contact_rate' => $rate($totalContacts),
                'save_rate' => $rate($totalSaves),
                'views_trend_percent' => $viewsTrend,
                'views_last_7_days' => $recentCount,
                'views_previous_7_days' => $previousCount,
            ],
            'views_over_time' => $viewsOverTime,
            'contacts_over_time' => $contactsOverTime,
            'contact_types' => $contactTypes,
            'period_days' => $days,
            'created_at' => $listing['created_at'],
            'expires_at' => $listing['expires_at'],
        ];
    }

    /**
     * Update save_count cache when a listing is saved/unsaved.
     */
    public function updateSaveCount(int $listingId, bool $increment): void
    {
        $tenantId = TenantContext::getId();

        try {
            if ($increment) {
                DB::statement(
                    "UPDATE listings SET save_count = GREATEST(0, COALESCE(save_count, 0) + 1) WHERE id = ? AND tenant_id = ?",
                    [$listingId, $tenantId]
                );
            } else {
                DB::statement(
                    "UPDATE listings SET save_count = GREATEST(0, COALESCE(save_count, 0) - 1) WHERE id = ? AND tenant_id = ?",
                    [$listingId, $tenantId]
                );
            }
        } catch (\Exception $e) {
            \Log::error("[ListingAnalyticsService] updateSaveCount error: " . $e->getMessage());
        }
    }

    /**
     * Clean up old view records (older than 90 days).
     */
    public function cleanupOldRecords(): int
    {
        try {
            return DB::delete(
                "DELETE FROM listing_views WHERE tenant_id = ? AND viewed_at < DATE_SUB(NOW(), INTERVAL 90 DAY)",
                [TenantContext::getId()]
            );
        } catch (\Exception $e) {
            \Log::error("[ListingAnalyticsService] Cleanup error: " . $e->getMessage());
            return 0;
        }
    }
}
