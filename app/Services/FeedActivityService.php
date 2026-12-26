<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Core\TenantContext;

/**
 * FeedActivityService — Laravel DI service for the denormalized feed_activity table.
 *
 * Every content creation (post, listing, event, poll, goal, review, job,
 * challenge, volunteer) records a row here. FeedService reads from this
 * single table instead of querying 9 separate source tables.
 */
class FeedActivityService
{
    /**
     * Valid source types that can appear in the feed.
     *
     * 'badge_earned' and 'level_up' were listed here and are deliberately gone
     * (owner instruction, 2026-08-27): gamification milestones are no longer feed
     * content, so recording one would write a row nothing can display. Anything
     * that still tries is now logged as an invalid source_type rather than
     * silently accumulating dead rows. See FeedService::EXCLUDED_SOURCE_TYPES,
     * which hides the historical rows from every read.
     */
    private const VALID_TYPES = [
        'post', 'listing', 'event', 'poll', 'goal',
        'review', 'job', 'challenge', 'volunteer', 'volunteer_hours',
        'blog', 'discussion',
        'course', 'podcast_show', 'podcast_episode',
    ];

    /** SQL on `events`: not over, called off or unpublished. Takes the time now. */
    public const DATE_TO_COME = "(COALESCE(end_time, start_time) >= ?"
        . " AND COALESCE(publication_status, 'published') = 'published'"
        . " AND COALESCE(operational_status, 'scheduled') IN ('scheduled', 'postponed'))";

    public function __construct()
    {
    }

    /**
     * Record a feed activity entry.
     *
     * Uses INSERT ... ON DUPLICATE KEY UPDATE for idempotency — safe to call
     * multiple times for the same (tenant_id, source_type, source_id).
     */
    public function recordActivity(int $tenantId, int $userId, string $sourceType, int $sourceId, array $data = []): void
    {
        if (!in_array($sourceType, self::VALID_TYPES, true)) {
            Log::error("FeedActivityService::recordActivity invalid source_type: {$sourceType}");
            return;
        }

        $title = $data['title'] ?? null;
        $content = $data['content'] ?? null;
        $imageUrl = $data['image_url'] ?? null;
        $groupId = !empty($data['group_id']) ? (int) $data['group_id'] : null;
        $metadata = isset($data['metadata']) ? json_encode($data['metadata']) : null;
        $createdAt = $data['created_at'] ?? date('Y-m-d H:i:s');

        DB::statement(
            "INSERT INTO feed_activity
                (tenant_id, user_id, source_type, source_id, group_id, title, content, image_url, metadata, is_visible, created_at)
            VALUES
                (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            ON DUPLICATE KEY UPDATE
                user_id    = VALUES(user_id),
                group_id   = VALUES(group_id),
                title      = VALUES(title),
                content    = VALUES(content),
                image_url  = VALUES(image_url),
                metadata   = VALUES(metadata),
                is_visible = 1,
                created_at = VALUES(created_at)",
            [
                $tenantId,
                $userId,
                $sourceType,
                $sourceId,
                $groupId,
                $title,
                $content,
                $imageUrl,
                $metadata,
                $createdAt,
            ]
        );
    }

    /**
     * Hard-delete an activity row.
     */
    public function removeActivity(string $sourceType, int $sourceId): void
    {
        $tenantId = TenantContext::getId();

        DB::delete(
            "DELETE FROM feed_activity WHERE tenant_id = ? AND source_type = ? AND source_id = ?",
            [$tenantId, $sourceType, $sourceId]
        );
    }

    /**
     * Hide an activity by setting is_visible = 0.
     */
    public function hideActivity(string $sourceType, int $sourceId): void
    {
        $tenantId = TenantContext::getId();

        DB::update(
            "UPDATE feed_activity SET is_visible = 0 WHERE tenant_id = ? AND source_type = ? AND source_id = ?",
            [$tenantId, $sourceType, $sourceId]
        );
    }

    /**
     * A repeating event is one post in the feed, shown through its next date
     * (FeedService), so hiding one date would only bring up the next. The
     * decision is kept once, as a hidden feed row for the series' template: the
     * feed reads it for every date, the ones added later too, and nothing else
     * does. The dates keep their own rows, and with them the comments on their
     * event pages.
     *
     * A date with a title, text or picture that no other date to come has, or
     * held for another group, is a post of its own to a moderator
     * (AdminFeedController::oneRowPerSeries lists it apart), so it is not treated
     * as the series. Dates that are over do not count: they keep the old wording
     * when an organiser edits the rest.
     *
     * @param bool $removed also leave it out of the moderation list
     * @return bool false when this is not one date of a series; hide it as usual
     */
    public function hideSeriesOf(int $tenantId, int $eventId, bool $removed = false): bool
    {
        $event = DB::table('events')->where('tenant_id', $tenantId)->where('id', $eventId)
            ->first(['id', 'parent_event_id', 'is_recurring_template', 'user_id', 'group_id']);
        if ($event === null) {
            return false;
        }
        // The hidden series itself, chosen in the moderation list.
        $seriesId = (int) ($event->is_recurring_template ? $event->id : $event->parent_event_id);
        if ($seriesId <= 0) {
            return false;
        }

        $posts = DB::table('feed_activity')->where('tenant_id', $tenantId)->where('source_type', 'event');
        $post = (clone $posts)->where('source_id', $eventId)->first(['user_id', 'group_id', 'title', 'content', 'image_url', 'created_at']);
        if (! $event->is_recurring_template) {
            $othersToCome = (clone $posts)->where('source_id', '<>', $eventId)->where('is_hidden', 0)->whereIn(
                'source_id',
                DB::table('events')->where('tenant_id', $tenantId)->where('parent_event_id', $seriesId)
                    ->whereRaw(self::DATE_TO_COME, [now()])->select('id'),
            );
            $isItsOwnPost = $post !== null && (clone $othersToCome)->exists() && ! (clone $othersToCome)
                ->whereRaw('user_id = ? AND group_id <=> ? AND title <=> ? AND content <=> ? AND image_url <=> ?', [
                    $post->user_id, $post->group_id, $post->title, $post->content, $post->image_url,
                ])
                ->exists();
            if ($isItsOwnPost) {
                return false;
            }
        }

        $metadata = $removed ? json_encode(['removed' => true], JSON_THROW_ON_ERROR) : null;
        DB::statement(
            "INSERT INTO feed_activity
                (tenant_id, user_id, source_type, source_id, group_id, title, content, image_url, metadata, is_visible, is_hidden, created_at)
             VALUES (?, ?, 'event', ?, ?, ?, ?, ?, ?, 0, 1, ?)
             ON DUPLICATE KEY UPDATE is_visible = 0, is_hidden = 1, metadata = COALESCE(VALUES(metadata), metadata)",
            [
                $tenantId, (int) ($post->user_id ?? $event->user_id), $seriesId, $post->group_id ?? $event->group_id,
                $post->title ?? null, $post->content ?? null, $post->image_url ?? null, $metadata, $post->created_at ?? now(),
            ]
        );

        return true;
    }

    /**
     * Show a previously hidden activity by restoring is_visible = 1.
     */
    public function showActivity(string $sourceType, int $sourceId): void
    {
        $tenantId = TenantContext::getId();

        DB::update(
            "UPDATE feed_activity SET is_visible = 1 WHERE tenant_id = ? AND source_type = ? AND source_id = ?",
            [$tenantId, $sourceType, $sourceId]
        );
    }
}
