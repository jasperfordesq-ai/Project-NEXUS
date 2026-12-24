<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Exceptions\StoryRuleException;
use App\I18n\LocaleContext;
use App\Models\Notification;
use App\Services\MessageService;
use App\Services\NotificationDispatcher;
use App\Services\RealtimeService;
use App\Support\Members\MemberProfileVisibility;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Support\UserDisplayName;

/**
 * StoryService — Manages 24-hour disappearing stories (Instagram-style).
 *
 * All queries are tenant-scoped via TenantContext::getId().
 * Uses raw DB queries for performance on high-volume story operations.
 */
class StoryService
{
    /** Maximum active stories per user */
    private const MAX_ACTIVE_STORIES = 30;

    /** Story lifetime in hours */
    private const STORY_LIFETIME_HOURS = 24;

    /** What a story can be. */
    private const MEDIA_TYPES = ['image', 'video', 'text', 'poll'];

    /** `stories.text_content` is VARCHAR(500). */
    private const MAX_TEXT_LENGTH = 500;

    /**
     * The backgrounds the story creator offers. Anything else is refused: the
     * value is rendered as CSS classes by the apps.
     */
    private const BACKGROUND_GRADIENTS = [
        'from-accent to-blue-500',
        'from-orange-500 to-pink-500',
        'from-green-500 to-teal-500',
        'from-blue-600 to-accent-gradient-end',
        'from-red-500 to-yellow-500',
        'from-gray-700 to-gray-900',
        'from-pink-500 to-rose-400',
        'from-cyan-500 to-blue-500',
    ];

    /** Highlights per member, and stories per highlight. */
    private const MAX_HIGHLIGHTS = 100;
    private const MAX_HIGHLIGHT_ITEMS = 100;

    /** `display_order` columns are TINYINT UNSIGNED. */
    private const MAX_DISPLAY_ORDER = 255;

    /**
     * SQL: story `s` was not deleted by its owner.
     *
     * Deleting a story sets is_active = 0 and removes its archive row; the
     * hourly cleanup also sets is_active = 0 but ARCHIVES a story that is in a
     * highlight first (any other ended story is deleted outright). So a
     * story still counts when it is active, or when the archive holds it. Used
     * wherever an expired story stays visible (highlights, the archive).
     */
    /** SQL: story `s` is in at least one of its owner's highlights. */
    private const IN_A_HIGHLIGHT_SQL = 'EXISTS (
        SELECT 1 FROM story_highlight_items shi_k
        JOIN story_highlights h_k ON h_k.id = shi_k.highlight_id
        WHERE shi_k.story_id = s.id AND h_k.tenant_id = s.tenant_id
    )';

    /** Most stories one hourly cleanup removes; the rest go next hour. */
    private const CLEANUP_BATCH = 500;

    /** A story file with no record is deleted only once it is this old. */
    private const ORPHAN_FILE_MIN_AGE_SECONDS = 2 * 24 * 3600;

    private const NOT_DELETED_SQL = '(s.is_active = 1 OR EXISTS (
        SELECT 1 FROM story_archive sa_nd WHERE sa_nd.original_story_id = s.id AND sa_nd.tenant_id = s.tenant_id
    ))';

    /**
     * Create a new story.
     *
     * @param int $userId
     * @param array $data {media_type, media_url?, media_alt?, thumbnail_url?, text_content?, text_style?, background_color?, background_gradient?, duration?, poll_question?, poll_options?}
     * @return array The created story
     *
     * @throws \RuntimeException if max active stories exceeded
     */
    public function create(int $userId, array $data): array
    {
        $tenantId = TenantContext::getId();

        // Validate data outside transaction (fast fail before locking)
        $this->validateInput($data);
        $mediaType = $data['media_type'] ?? 'image';
        $duration = min(max((int) ($data['duration'] ?? 5), 3), 30);
        $expiresAt = now()->addHours(self::STORY_LIFETIME_HOURS)->format('Y-m-d H:i:s');

        $pollOptions = null;
        if ($mediaType === 'poll') {
            if (empty($data['poll_question'])) {
                throw new \RuntimeException(__('api.story_poll_question_required'));
            }
            $options = $data['poll_options'] ?? [];
            if (!is_array($options) || count($options) < 2 || count($options) > 4) {
                throw new \RuntimeException(__('api.story_poll_option_count'));
            }
            $options = array_map(fn ($o) => is_string($o) ? trim($o) : '', array_values($options));
            foreach ($options as $option) {
                if ($option === '' || mb_strlen($option) > 80) {
                    throw new \RuntimeException(__('api.story_poll_option_invalid'));
                }
            }
            $pollOptions = json_encode($options);
        }

        $textStyle = null;
        if (!empty($data['text_style']) && is_array($data['text_style'])) {
            $textStyle = json_encode($data['text_style']);
        }

        // The video's real length (validated 0..600 seconds) is stored as is;
        // how long the viewer shows it is capped at 30 seconds.
        $videoDuration = null;
        if ($mediaType === 'video' && isset($data['video_duration']) && $data['video_duration'] !== '') {
            $videoDuration = (float) $data['video_duration'];
            if ($videoDuration > 0) {
                $duration = min(max((int) ceil($videoDuration), 3), 30);
            }
        }

        $audience = $data['audience'] ?? 'everyone';

        // Atomic check-and-insert: transaction with locking read prevents
        // concurrent requests from bypassing the 30-story limit.
        $storyId = DB::transaction(function () use (
            $tenantId, $userId, $mediaType, $data, $textStyle, $duration,
            $videoDuration, $pollOptions, $audience, $expiresAt
        ) {
            // Locking count — blocks concurrent inserts for this user until commit
            $activeCount = DB::selectOne(
                'SELECT COUNT(*) as cnt FROM stories WHERE tenant_id = ? AND user_id = ? AND is_active = 1 AND expires_at > NOW() FOR UPDATE',
                [$tenantId, $userId]
            );

            if (($activeCount->cnt ?? 0) >= self::MAX_ACTIVE_STORIES) {
                throw new \RuntimeException(__('api.story_max_active_reached', ['max' => self::MAX_ACTIVE_STORIES]));
            }

            DB::insert(
                'INSERT INTO stories (tenant_id, user_id, media_type, media_url, media_alt, thumbnail_url, text_content, text_style, background_color, background_gradient, duration, video_duration, poll_question, poll_options, audience, expires_at, created_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())',
                [
                    $tenantId,
                    $userId,
                    $mediaType,
                    $data['media_url'] ?? null,
                    // Only a photo is described (AWID accessibility report, point 6).
                    $mediaType === 'image' ? ($data['media_alt'] ?? null) : null,
                    $data['thumbnail_url'] ?? null,
                    $data['text_content'] ?? null,
                    $textStyle,
                    $data['background_color'] ?? null,
                    $data['background_gradient'] ?? null,
                    $duration,
                    $videoDuration,
                    $data['poll_question'] ?? null,
                    $pollOptions,
                    $audience,
                    $expiresAt,
                ]
            );

            return DB::getPdo()->lastInsertId();
        });

        $storyId = (int) $storyId;

        // Notify the people allowed to see it (non-blocking)
        try {
            $this->notifyConnections($userId, (int) $storyId, (string) $audience);
        } catch (\Throwable $e) {
            Log::warning('StoryService: Failed to notify connections for story', [
                'story_id' => $storyId,
                'user_id' => $userId,
                'error' => $e->getMessage(),
            ]);
        }

        return $this->getStoryById((int) $storyId);
    }

    /**
     * Check what a member sent for a new story. Every refusal is a 422
     * VALIDATION_ERROR naming the field. Called by the controller before any
     * file is stored, and again by create().
     *
     * @throws StoryRuleException
     */
    public function validateInput(array $data): void
    {
        $refuse = function (string $field, string $message): never {
            throw new StoryRuleException($message, 'VALIDATION_ERROR', 422, null, $field);
        };

        $mediaType = $data['media_type'] ?? 'image';
        if (!is_string($mediaType) || !in_array($mediaType, self::MEDIA_TYPES, true)) {
            $refuse('media_type', __('api.story_invalid_media_type_choice'));
        }

        $text = $data['text_content'] ?? null;
        if ($text !== null && (!is_string($text) || mb_strlen($text) > self::MAX_TEXT_LENGTH)) {
            $refuse('text_content', __('api.story_text_too_long', ['max' => self::MAX_TEXT_LENGTH]));
        }

        $gradient = $data['background_gradient'] ?? null;
        if ($gradient !== null && $gradient !== ''
            && (!is_string($gradient) || !in_array($gradient, self::BACKGROUND_GRADIENTS, true))) {
            $refuse('background_gradient', __('api.story_invalid_background'));
        }

        $colour = $data['background_color'] ?? null;
        if ($colour !== null && $colour !== ''
            && (!is_string($colour) || !preg_match('/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/', $colour))) {
            $refuse('background_color', __('api.story_invalid_background'));
        }

        if ($mediaType === 'poll') {
            $question = $data['poll_question'] ?? null;
            if (is_string($question) && mb_strlen(trim($question)) > 200) {
                $refuse('poll_question', __('api.story_poll_question_too_long', ['max' => 200]));
            }
            $options = $data['poll_options'] ?? null;
            if (!is_array($options) || count($options) < 2 || count($options) > 4) {
                $refuse('poll_options', __('api.story_poll_option_count'));
            }
            foreach ($options as $option) {
                if (!is_string($option) || trim($option) === '' || mb_strlen(trim($option)) > 80) {
                    $refuse('poll_options', __('api.story_poll_option_invalid', ['max' => 80]));
                }
            }
        }

        $videoDuration = $data['video_duration'] ?? null;
        if ($mediaType === 'video' && $videoDuration !== null && $videoDuration !== '') {
            if (!is_numeric($videoDuration) || (float) $videoDuration < 0 || (float) $videoDuration > 600) {
                $refuse('video_duration', __('api.story_video_duration_invalid', ['max' => 600]));
            }
        }
    }

    /**
     * Get stories for the story bar (feed view).
     *
     * Returns users who have active stories, grouped by user.
     * Current user's stories first, then connections, then community.
     * For each user: avatar, name, whether current user has viewed ALL their stories.
     *
     * @param int $userId Current authenticated user
     * @return array
     */
    public function getFeedStories(int $userId): array
    {
        $tenantId = TenantContext::getId();

        // Get all users with active stories in this tenant
        // Respects audience: 'everyone' visible to all, 'connections' to connections only,
        // 'close_friends' to close friends only. Own stories always visible.
        $rows = DB::select(
            'SELECT
                s.user_id,
                u.first_name,
                u.last_name,
                u.profile_type,
                u.organization_name,
                u.avatar_url,
                COUNT(s.id) as story_count,
                MAX(s.created_at) as latest_story_at,
                SUBSTRING_INDEX(GROUP_CONCAT(s.id ORDER BY s.created_at DESC, s.id DESC), \',\', 1) as latest_story_id,
                SUM(CASE WHEN sv.id IS NULL THEN 1 ELSE 0 END) as unseen_count
             FROM stories s
             JOIN users u ON u.id = s.user_id
             LEFT JOIN story_views sv ON sv.story_id = s.id AND sv.viewer_id = ?
             WHERE s.tenant_id = ?
               AND s.is_active = 1
               AND s.expires_at > NOW()
               AND (s.user_id = ? OR u.status = \'active\')
               AND (
                   s.user_id = ?
                   OR ' . $this->audienceSql('s') . '
               )
             GROUP BY s.user_id, u.first_name, u.last_name, u.avatar_url
             ORDER BY
                (s.user_id = ?) DESC,
                unseen_count DESC,
                latest_story_at DESC',
            array_merge(
                [$userId, $tenantId, $userId, $userId],
                $this->audienceParams($userId, $tenantId),
                [$userId]
            )
        );

        // Check connections for sorting priority
        $connectionUserIds = DB::select(
            'SELECT CASE WHEN requester_id = ? THEN receiver_id ELSE requester_id END as friend_id
             FROM connections
             WHERE (requester_id = ? OR receiver_id = ?)
               AND status = ?
               AND tenant_id = ?',
            [$userId, $userId, $userId, 'accepted', $tenantId]
        );
        $connectedIds = array_map(fn($r) => (int) $r->friend_id, $connectionUserIds);

        // F-158: members on either side of a block do not see each other's stories.
        $blockedIds = array_flip(array_map('intval', BlockUserService::getBlockedPairIds($userId)));

        $previews = $this->previewsForStoryBar($rows, $blockedIds, $tenantId);

        $result = [];
        foreach ($rows as $row) {
            if (isset($blockedIds[(int) $row->user_id])) {
                continue;
            }
            $isOwn = (int) $row->user_id === $userId;
            $isConnected = in_array((int) $row->user_id, $connectedIds);

            $result[] = [
                'user_id' => (int) $row->user_id,
                'name' => UserDisplayName::resolve($row),
                'first_name' => $row->first_name ?? '',
                'avatar_url' => $row->avatar_url,
                'story_count' => (int) $row->story_count,
                'has_unseen' => (int) $row->unseen_count > 0,
                'is_own' => $isOwn,
                'is_connected' => $isConnected,
                'latest_at' => $row->latest_story_at,
                'preview' => $previews[(int) ($row->latest_story_id ?? 0)] ?? null,
            ];
        }

        // Sort: own first, then unseen connections, then unseen others, then seen connections, then seen others
        usort($result, function ($a, $b) {
            if ($a['is_own'] !== $b['is_own']) return $a['is_own'] ? -1 : 1;
            if ($a['has_unseen'] !== $b['has_unseen']) return $a['has_unseen'] ? -1 : 1;
            if ($a['is_connected'] !== $b['is_connected']) return $a['is_connected'] ? -1 : 1;
            return strcmp($b['latest_at'] ?? '', $a['latest_at'] ?? '');
        });

        return $result;
    }

    /**
     * What the story bar's card shows for each member: their newest story.
     *
     * The ids come from the story-bar query itself, so they are already
     * limited to stories this viewer may see (audience, community, expiry);
     * this only reads the display fields for them. Keyed by story id.
     *
     * @param array<int, object> $rows
     * @param array<int, int> $blockedIds member ids (as keys) hidden by a block
     * @return array<int, array<string, mixed>>
     */
    private function previewsForStoryBar(array $rows, array $blockedIds, int $tenantId): array
    {
        $storyIds = [];
        foreach ($rows as $row) {
            $storyId = (int) ($row->latest_story_id ?? 0);
            if ($storyId > 0 && !isset($blockedIds[(int) $row->user_id])) {
                $storyIds[] = $storyId;
            }
        }
        if ($storyIds === []) {
            return [];
        }

        $placeholders = implode(',', array_fill(0, count($storyIds), '?'));
        $stories = DB::select(
            "SELECT id, media_type, media_url, thumbnail_url, text_content, poll_question, background_color, background_gradient
             FROM stories
             WHERE tenant_id = ? AND id IN ({$placeholders})",
            array_merge([$tenantId], $storyIds)
        );

        $previews = [];
        foreach ($stories as $story) {
            $mediaType = (string) $story->media_type;
            $imageUrl = match ($mediaType) {
                'image' => $story->thumbnail_url ?: $story->media_url,
                // A video's own file is not an image; only its poster frame is.
                'video' => $story->thumbnail_url ?: null,
                default => null,
            };

            $previews[(int) $story->id] = [
                'media_type' => $mediaType,
                'image_url' => $imageUrl,
                'text_content' => match ($mediaType) {
                    'text' => $story->text_content,
                    'poll' => $story->poll_question,
                    default => null,
                },
                'background_color' => $story->background_color,
                'background_gradient' => $story->background_gradient,
            ];
        }

        return $previews;
    }

    /**
     * Get all active stories for a specific user.
     *
     * @param int $userId The user whose stories to retrieve
     * @param int|null $viewerId The viewer (for seen/unseen status)
     * @return array
     */
    public function getUserStories(int $userId, ?int $viewerId = null): array
    {
        $tenantId = TenantContext::getId();
        $viewerInt = $viewerId ? (int) $viewerId : 0;

        // F-158: no stories across a block, in either direction.
        if ($viewerInt && $viewerInt !== $userId && BlockUserService::isBlockedEither($viewerInt, $userId)) {
            return [];
        }

        // If the viewer is the story owner, show all their stories (no audience filter).
        // Otherwise, enforce audience visibility (everyone / connections / close_friends)
        // and hide the stories of an author who is no longer an active member.
        $audienceClause = '';
        $audienceParams = [];

        if ($viewerInt !== $userId) {
            $audienceClause = ' AND u.status = \'active\' AND ' . $this->audienceSql('s');
            $audienceParams = $this->audienceParams($viewerInt, $tenantId);
        }

        $stories = DB::select(
            'SELECT s.*, u.first_name, u.last_name, u.avatar_url, ' . $this->viewerColumnsSql($viewerInt) . '
             FROM stories s
             JOIN users u ON u.id = s.user_id
             ' . $this->viewerJoinsSql($viewerInt, $tenantId) . '
             WHERE s.tenant_id = ?
               AND s.user_id = ?
               AND s.is_active = 1
               AND s.expires_at > NOW()
               ' . $audienceClause . '
             ORDER BY s.created_at ASC, s.id ASC',
            array_merge([$tenantId, $userId], $audienceParams)
        );

        return array_map(fn($s) => $this->formatStory($s), $stories);
    }

    /**
     * SQL: may viewer `?` see story `$alias` under its audience setting?
     * Bind {@see audienceParams()} in the same position. Close friends must
     * still be connections: the owner chooses them from their connections, and
     * a close friend who disconnected no longer appears in the owner's list.
     */
    private function audienceSql(string $alias): string
    {
        return "(
            COALESCE({$alias}.audience, 'everyone') = 'everyone'
            OR (COALESCE({$alias}.audience, 'everyone') IN ('connections', 'close_friends') AND EXISTS (
                SELECT 1 FROM connections c
                WHERE ((c.requester_id = {$alias}.user_id AND c.receiver_id = ?) OR (c.receiver_id = {$alias}.user_id AND c.requester_id = ?))
                  AND c.status = 'accepted' AND c.tenant_id = ?
            ) AND (
                COALESCE({$alias}.audience, 'everyone') = 'connections'
                OR EXISTS (
                    SELECT 1 FROM close_friends cf WHERE cf.user_id = {$alias}.user_id AND cf.friend_id = ? AND cf.tenant_id = ?
                )
            ))
        )";
    }

    /** @return list<int> */
    private function audienceParams(int $viewerId, int $tenantId): array
    {
        return [$viewerId, $viewerId, $tenantId, $viewerId, $tenantId];
    }

    /** Viewer-specific columns: seen, own reaction, own poll vote. */
    private function viewerColumnsSql(int $viewerId): string
    {
        return $viewerId > 0
            ? 'CASE WHEN sv.id IS NOT NULL THEN 1 ELSE 0 END as is_viewed, sr.reaction_type as my_reaction, spv.option_index as my_poll_vote'
            : '0 as is_viewed, NULL as my_reaction, NULL as my_poll_vote';
    }

    /**
     * Joins for {@see viewerColumnsSql()}. Both ids are integers cast here, so
     * interpolating them is safe. A double tap could once store two reactions,
     * so the reaction join takes the newest one only.
     */
    private function viewerJoinsSql(int $viewerId, int $tenantId): string
    {
        if ($viewerId <= 0) {
            return '';
        }
        $viewerId = (int) $viewerId;
        $tenantId = (int) $tenantId;

        return "LEFT JOIN story_views sv ON sv.story_id = s.id AND sv.viewer_id = {$viewerId}
             LEFT JOIN story_reactions sr ON sr.id = (
                 SELECT MAX(sr2.id) FROM story_reactions sr2
                 WHERE sr2.story_id = s.id AND sr2.user_id = {$viewerId} AND sr2.tenant_id = {$tenantId}
             )
             LEFT JOIN story_poll_votes spv ON spv.story_id = s.id AND spv.user_id = {$viewerId} AND spv.tenant_id = {$tenantId}";
    }

    /**
     * Mark a story as viewed by a user.
     *
     * @param int $storyId
     * @param int $viewerId
     */
    public function viewStory(int $storyId, int $viewerId): bool
    {
        $tenantId = TenantContext::getId();

        // Not in this community, expired (and in no highlight), outside its
        // audience, or across a block: reported to the caller rather than
        // swallowed. The controller used to answer {"viewed": true} for a story
        // in ANOTHER community (CrossCommunityAccessSweepTest), and recorded a
        // view on a connections-only story by anyone who guessed its id.
        $story = $this->findViewableStory($storyId, $viewerId, (int) $tenantId);
        if (!$story) {
            return false;
        }

        // Don't track self-views
        if ((int) $story->user_id === $viewerId) {
            return true;
        }

        // Insert view (ignore duplicate) — only increment view_count if a new row was actually inserted
        // tenant_id is required (NOT NULL, foreign key to tenants). Without it
        // IGNORE turned the refusal into a warning, so no view was ever saved:
        // the viewers list stayed empty and view_count stayed at 0.
        $affected = DB::affectingStatement(
            'INSERT IGNORE INTO story_views (tenant_id, story_id, viewer_id, viewed_at) VALUES (?, ?, ?, NOW())',
            [$tenantId, $storyId, $viewerId]
        );

        if ($affected > 0) {
            DB::update(
                'UPDATE stories SET view_count = view_count + 1 WHERE id = ? AND tenant_id = ?',
                [$storyId, $tenantId]
            );
        }

        return true;
    }

    /**
     * The story, if this viewer may look at it now: in this community, live
     * (or expired but kept in one of the owner's highlights, and not deleted),
     * written by an active member, inside its audience, and with no block
     * either way. Null otherwise.
     */
    private function findViewableStory(int $storyId, int $viewerId, int $tenantId): ?object
    {
        $story = DB::selectOne(
            'SELECT s.id, s.user_id, s.audience, u.status AS author_status,
                    CASE WHEN s.is_active = 1 AND s.expires_at > NOW() THEN 1 ELSE 0 END AS is_live,
                    CASE WHEN ' . self::NOT_DELETED_SQL . ' AND EXISTS (
                        SELECT 1 FROM story_highlight_items shi
                        JOIN story_highlights h ON h.id = shi.highlight_id
                        WHERE shi.story_id = s.id AND h.tenant_id = s.tenant_id AND h.user_id = s.user_id
                    ) THEN 1 ELSE 0 END AS is_highlighted
             FROM stories s
             JOIN users u ON u.id = s.user_id
             WHERE s.id = ? AND s.tenant_id = ?',
            [$storyId, $tenantId]
        );

        if (!$story || (!(int) ($story->is_live ?? 0) && !(int) ($story->is_highlighted ?? 0))) {
            return null;
        }

        if ((int) $story->user_id === $viewerId) {
            return $story;
        }

        if ($story->author_status !== 'active'
            || !$this->canViewStory($story, $viewerId, $tenantId)
            || BlockUserService::isBlockedEither($viewerId, (int) $story->user_id)) {
            return null;
        }

        return $story;
    }

    /**
     * Get viewers list for a story (only available to story owner).
     *
     * @param int $storyId
     * @param int $ownerId The requesting user (must be story owner)
     * @return array
     *
     * @throws \RuntimeException if not story owner
     */
    public function getViewers(int $storyId, int $ownerId): array
    {
        $tenantId = TenantContext::getId();

        $story = DB::selectOne(
            'SELECT id, user_id FROM stories WHERE id = ? AND tenant_id = ?',
            [$storyId, $tenantId]
        );

        if (!$story) {
            throw new \RuntimeException(__('api.story_not_found'));
        }

        if ((int) $story->user_id !== $ownerId) {
            throw new \RuntimeException(__('api.story_viewers_owner_only'));
        }

        // Fix 12: scope the users JOIN to the current tenant to prevent cross-tenant user leakage
        $viewers = DB::select(
            'SELECT u.id, u.first_name, u.last_name, u.profile_type, u.organization_name, u.avatar_url, sv.viewed_at,
                    sr.reaction_type
             FROM story_views sv
             JOIN users u ON u.id = sv.viewer_id AND u.tenant_id = ?
             LEFT JOIN story_reactions sr ON sr.story_id = sv.story_id AND sr.user_id = sv.viewer_id AND sr.tenant_id = ?
             WHERE sv.story_id = ?
             ORDER BY sv.viewed_at DESC',
            [$tenantId, $tenantId, $storyId]
        );

        // F-084 (E-027): viewers by first name (an organisation by its trading
        // name) unless the owner is an administrator, as on the directory.
        $ownerIsAdmin = MemberProfileVisibility::viewerSeesSurnames($ownerId);

        return array_map(fn($v) => [
            'id' => (int) $v->id,
            'name' => $ownerIsAdmin
                ? UserDisplayName::resolve($v)
                : (string) MemberProfileVisibility::withoutSurname((array) $v)['name'],
            'avatar_url' => $v->avatar_url,
            'viewed_at' => $v->viewed_at,
            // The viewer's reaction to this story, if any ('heart', 'laugh', ...).
            'reaction' => isset($v->reaction_type) ? (string) $v->reaction_type : null,
        ], $viewers);
    }

    /**
     * Add a reaction to a story.
     *
     * @param int $storyId
     * @param int $userId
     * @param string $reactionType e.g. 'heart', 'laugh', 'wow', 'fire', 'clap', 'sad'
     * @return string 'added', 'changed' or 'removed' — only 'added' should notify the owner
     */
    public function reactToStory(int $storyId, int $userId, string $reactionType): string
    {
        $tenantId = TenantContext::getId();

        // Verify story belongs to this tenant. F-180: `audience` must be loaded,
        // or canViewStory() reads it as missing and treats every story as
        // visible to everyone.
        $story = DB::selectOne(
            'SELECT id, user_id, audience FROM stories WHERE id = ? AND tenant_id = ? AND is_active = 1 AND expires_at > NOW()',
            [$storyId, $tenantId]
        );

        if (!$story) {
            throw new \RuntimeException(__('api.story_not_found'));
        }

        if (!$this->canViewStory((object) $story, $userId, $tenantId)) {
            throw new \RuntimeException(__('api.story_not_found'));
        }

        $allowedReactions = ['heart', 'laugh', 'wow', 'fire', 'clap', 'sad'];
        if (!in_array($reactionType, $allowedReactions)) {
            throw new \RuntimeException(__('api.story_invalid_reaction_type'));
        }

        // Toggle reaction: remove if the same type exists, otherwise replace.
        // story_reactions has no unique key on (story_id, user_id), so a double
        // tap could store two rows. The story row is locked for the toggle so
        // concurrent taps run one after the other, and any duplicate rows left
        // from before are collapsed into one.
        $outcome = DB::transaction(function () use ($storyId, $userId, $reactionType, $tenantId, $story) {
            DB::selectOne(
                'SELECT id FROM stories WHERE id = ? AND tenant_id = ? FOR UPDATE',
                [$storyId, $tenantId]
            );

            $existing = DB::select(
                'SELECT id, reaction_type FROM story_reactions WHERE story_id = ? AND user_id = ? AND tenant_id = ? ORDER BY id DESC',
                [$storyId, $userId, $tenantId]
            );
            $current = $existing[0] ?? null;

            // Rows are removed by primary key, so the delete takes record
            // locks only (no gap locks on the story_id index, which could
            // deadlock with a reaction being added to a neighbouring story).
            $removeExisting = function () use ($existing, $tenantId): void {
                $ids = array_map(fn ($r) => (int) $r->id, $existing);
                $placeholders = implode(',', array_fill(0, count($ids), '?'));
                DB::delete(
                    "DELETE FROM story_reactions WHERE id IN ({$placeholders}) AND tenant_id = ?",
                    array_merge($ids, [$tenantId])
                );
            };

            if ($current && $current->reaction_type === $reactionType) {
                // Same reaction — remove it (toggle off)
                $removeExisting();
                return 'removed';
            }

            if ((int) $story->user_id !== $userId) {
                // F-158: no reacting across a block, in either direction.
                BlockUserService::assertNoBlockBetween($userId, (int) $story->user_id);
                app(SafeguardingInteractionPolicy::class)->assertLocalContactAllowed(
                    $userId,
                    (int) $story->user_id,
                    (int) $tenantId,
                    'story_reaction',
                );
            }

            if ($existing !== []) {
                $removeExisting();
            }
            DB::insert(
                'INSERT INTO story_reactions (tenant_id, story_id, user_id, reaction_type, created_at) VALUES (?, ?, ?, ?, NOW())',
                [$tenantId, $storyId, $userId, $reactionType]
            );

            return $existing !== [] ? 'changed' : 'added';
        });

        if ($outcome === 'removed') {
            return 'removed';
        }

        // Note: Notification is dispatched by StoryController after this method returns.
        // Realtime broadcast for reaction events.
        if ($outcome === 'added' && (int) $story->user_id !== $userId) {
            try {
                $reactor = DB::selectOne(
                    'SELECT first_name, last_name FROM users WHERE id = ? AND tenant_id = ?',
                    [$userId, $tenantId]
                );
                // E-122: named as the story owner (the recipient) may see them.
                $reactorName = $reactor
                    ? (\App\Support\Names\RecipientName::of((int) $userId, (int) $story->user_id, '') ?: __('emails.common.fallback_someone'))
                    : __('emails.common.fallback_someone');

                $emojiMap = [
                    'heart' => "\u{2764}\u{FE0F}",
                    'laugh' => "\u{1F602}",
                    'wow'   => "\u{1F62E}",
                    'fire'  => "\u{1F525}",
                    'clap'  => "\u{1F44F}",
                    'sad'   => "\u{1F622}",
                ];
                $emoji = $emojiMap[$reactionType] ?? $reactionType;

                // Render the story-owner-facing message in the owner's preferred locale.
                $storyOwner = DB::selectOne(
                    'SELECT preferred_language FROM users WHERE id = ? AND tenant_id = ?',
                    [(int) $story->user_id, $tenantId]
                );

                LocaleContext::withLocale($storyOwner, function () use ($story, $reactorName, $emoji) {
                    RealtimeService::broadcastNotification($story->user_id, [
                        'type'    => 'story_reaction',
                        'message' => __('svc_notifications.story.reaction', ['name' => $reactorName, 'emoji' => $emoji]),
                        'link'    => '/feed',
                    ]);
                });
            } catch (\Throwable $e) {
                \Log::warning('Failed to broadcast story reaction', [
                    'story_id' => $storyId,
                    'reactor'  => $userId,
                    'error'    => $e->getMessage(),
                ]);
            }
        }

        return $outcome;
    }

    /**
     * Delete a story (soft delete by setting is_active = 0).
     *
     * @param int $storyId
     * @param int $userId Must be the story owner
     *
     * @throws \RuntimeException if not owner
     */
    public function deleteStory(int $storyId, int $userId): void
    {
        $tenantId = TenantContext::getId();

        // Checked first: the UPDATE alone reports 0 rows for a story that
        // expired (and so is already inactive), which used to refuse deleting
        // an archived story as "not found".
        $owned = DB::selectOne(
            'SELECT id FROM stories WHERE id = ? AND user_id = ? AND tenant_id = ?',
            [$storyId, $userId, $tenantId]
        );
        if (!$owned) {
            throw new \RuntimeException(__('api.story_not_found_or_not_owner'));
        }

        // A deleted story leaves every highlight and the archive. An expired
        // story keeps both; the archive row is what tells the two apart (see
        // NOT_DELETED_SQL).
        DB::transaction(function () use ($storyId, $userId, $tenantId) {
            DB::update(
                'UPDATE stories SET is_active = 0 WHERE id = ? AND user_id = ? AND tenant_id = ?',
                [$storyId, $userId, $tenantId]
            );
            DB::delete(
                'DELETE shi FROM story_highlight_items shi
                 JOIN story_highlights h ON h.id = shi.highlight_id
                 WHERE shi.story_id = ? AND h.tenant_id = ? AND h.user_id = ?',
                [$storyId, $tenantId, $userId]
            );
            DB::delete(
                'DELETE FROM story_archive WHERE original_story_id = ? AND tenant_id = ? AND user_id = ?',
                [$storyId, $tenantId, $userId]
            );
        });
    }

    /**
     * Vote on a poll story.
     *
     * @param int $storyId
     * @param int $userId
     * @param int $optionIndex Zero-based index of the selected option
     * @return array Updated poll results
     *
     * @throws \RuntimeException
     */
    public function votePoll(int $storyId, int $userId, int $optionIndex): array
    {
        $tenantId = TenantContext::getId();

        $story = DB::selectOne(
            'SELECT id, user_id, audience, media_type, poll_options FROM stories WHERE id = ? AND tenant_id = ? AND is_active = 1 AND expires_at > NOW()',
            [$storyId, $tenantId]
        );

        if (!$story) {
            throw new \RuntimeException(__('api.story_not_found'));
        }

        // F-180: voting (and the results it returns) follows the story's audience.
        if (!$this->canViewStory((object) $story, $userId, $tenantId)) {
            throw new \RuntimeException(__('api.story_not_found'));
        }

        if ($story->media_type !== 'poll') {
            throw new \RuntimeException(__('api.story_not_a_poll'));
        }

        $options = json_decode($story->poll_options, true);
        if (!is_array($options) || $optionIndex < 0 || $optionIndex >= count($options)) {
            throw new \RuntimeException(__('api.story_invalid_option_index'));
        }

        // Fix 13: wrap the check-then-insert in a transaction and use insertOrIgnore
        // to prevent a race condition where two concurrent requests both pass the
        // "already voted" check and both insert (violating the uk_story_poll_vote constraint).
        $alreadyVoted = false;
        DB::transaction(function () use ($storyId, $story, $userId, $optionIndex, $tenantId, &$alreadyVoted) {
            $existing = DB::selectOne(
                'SELECT id FROM story_poll_votes WHERE story_id = ? AND user_id = ?',
                [$storyId, $userId]
            );

            if ($existing) {
                $alreadyVoted = true;
                return;
            }

            if ((int) $story->user_id !== $userId) {
                // F-158: no voting across a block, in either direction.
                BlockUserService::assertNoBlockBetween($userId, (int) $story->user_id);
                app(SafeguardingInteractionPolicy::class)->assertLocalContactAllowed(
                    $userId,
                    (int) $story->user_id,
                    (int) $tenantId,
                    'story_poll_vote',
                );
            }

            DB::table('story_poll_votes')->insertOrIgnore([
                'tenant_id'    => $tenantId,
                'story_id'     => $storyId,
                'user_id'      => $userId,
                'option_index' => $optionIndex,
                'created_at'   => now(),
            ]);
        });

        if ($alreadyVoted) {
            // 409 with the current results, so the app can show them and the
            // member's own choice instead of an error.
            throw new StoryRuleException(
                __('api.story_already_voted'),
                'ALREADY_VOTED',
                409,
                $this->getPollResults($storyId, $userId),
            );
        }

        return $this->getPollResults($storyId, $userId);
    }

    /**
     * Get poll results for a story.
     *
     * @param int $storyId
     * @param int|null $viewerId when given, adds `my_poll_vote`: the option
     *                           index this member chose, or null
     * @return array
     */
    public function getPollResults(int $storyId, ?int $viewerId = null): array
    {
        $tenantId = TenantContext::getId();

        $votes = DB::select(
            'SELECT spv.option_index, COUNT(*) as vote_count
             FROM story_poll_votes spv
             INNER JOIN stories s ON spv.story_id = s.id AND s.tenant_id = ?
             WHERE spv.story_id = ?
             GROUP BY spv.option_index',
            [$tenantId, $storyId]
        );

        $results = [];
        $totalVotes = 0;
        foreach ($votes as $v) {
            $results[(int) $v->option_index] = (int) $v->vote_count;
            $totalVotes += (int) $v->vote_count;
        }

        $result = [
            'votes' => $results,
            'total_votes' => $totalVotes,
        ];

        if ($viewerId !== null) {
            $mine = DB::selectOne(
                'SELECT option_index FROM story_poll_votes WHERE story_id = ? AND user_id = ? AND tenant_id = ?',
                [$storyId, $viewerId, $tenantId]
            );
            $result['my_poll_vote'] = $mine ? (int) $mine->option_index : null;
        }

        return $result;
    }

    /**
     * Create a story highlight.
     *
     * @param int $userId
     * @param string $title
     * @param array $storyIds
     * @return array
     */
    public function createHighlight(int $userId, string $title, array $storyIds = []): array
    {
        $tenantId = (int) TenantContext::getId();

        $count = (int) DB::table('story_highlights')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $userId)
            ->count();
        if ($count >= self::MAX_HIGHLIGHTS) {
            throw new StoryRuleException(
                __('api.story_highlight_limit_reached', ['max' => self::MAX_HIGHLIGHTS]),
                'HIGHLIGHT_LIMIT_REACHED'
            );
        }

        // F-067: a highlight may only hold the owner's own stories. Filter the
        // submitted ids to stories this member owns and has not deleted,
        // keeping their order.
        $ownedIds = [];
        if (!empty($storyIds)) {
            $requested = array_slice(
                // The list can arrive as text, so a number in it may be too big for any id.
                array_values(array_unique(array_map(
                    static fn (mixed $id): int => (int) (is_float($id) && abs($id) >= PHP_INT_MAX ? 0 : $id),
                    $storyIds,
                ))),
                0,
                self::MAX_HIGHLIGHT_ITEMS
            );
            $placeholders = implode(',', array_fill(0, count($requested), '?'));
            $owned = array_map(
                fn ($r) => (int) $r->id,
                DB::select(
                    "SELECT s.id FROM stories s
                     WHERE s.tenant_id = ? AND s.user_id = ? AND s.id IN ({$placeholders})
                       AND " . self::NOT_DELETED_SQL,
                    array_merge([$tenantId, $userId], $requested)
                )
            );
            $ownedIds = array_values(array_filter($requested, fn ($id) => in_array($id, $owned, true)));
        }

        // The stored cover is the first chosen story's picture; what a viewer
        // is shown is worked out per viewer in getHighlights().
        $coverUrl = null;
        if ($ownedIds !== []) {
            $firstStory = DB::selectOne(
                'SELECT media_type, media_url, thumbnail_url FROM stories WHERE id = ? AND user_id = ? AND tenant_id = ?',
                [$ownedIds[0], $userId, $tenantId]
            );
            $coverUrl = $firstStory ? $this->coverImageOf($firstStory) : null;
        }

        $highlightId = DB::transaction(function () use ($tenantId, $userId, $title, $coverUrl, $ownedIds) {
            DB::insert(
                'INSERT INTO story_highlights (tenant_id, user_id, title, cover_url, display_order, created_at) VALUES (?, ?, ?, ?, ?, NOW())',
                [$tenantId, $userId, $title, $coverUrl, $this->nextHighlightOrder($userId, $tenantId)]
            );
            $highlightId = (int) DB::getPdo()->lastInsertId();

            foreach ($ownedIds as $idx => $sid) {
                DB::insert(
                    'INSERT IGNORE INTO story_highlight_items (highlight_id, story_id, display_order) VALUES (?, ?, ?)',
                    [$highlightId, $sid, $idx]
                );
            }

            return $highlightId;
        });

        return $this->getHighlightById((int) $highlightId);
    }

    /**
     * The display_order for a member's next highlight. The column is TINYINT
     * UNSIGNED: when MAX + 1 would pass 255, the existing highlights are
     * renumbered 0..n-1 first (their order is kept).
     */
    private function nextHighlightOrder(int $userId, int $tenantId): int
    {
        $max = DB::selectOne(
            'SELECT MAX(display_order) AS max_order FROM story_highlights WHERE tenant_id = ? AND user_id = ?',
            [$tenantId, $userId]
        );
        if ($max === null || $max->max_order === null) {
            return 0;
        }
        if ((int) $max->max_order + 1 <= self::MAX_DISPLAY_ORDER) {
            return (int) $max->max_order + 1;
        }

        $ids = DB::table('story_highlights')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $userId)
            ->orderBy('display_order')
            ->orderBy('id')
            ->pluck('id')
            ->all();
        foreach (array_values($ids) as $position => $id) {
            DB::update(
                'UPDATE story_highlights SET display_order = ? WHERE id = ? AND tenant_id = ? AND user_id = ?',
                [$position, (int) $id, $tenantId, $userId]
            );
        }

        return count($ids);
    }

    /**
     * The display_order for the next story in a highlight, renumbering the
     * items 0..n-1 first when MAX + 1 would pass 255.
     */
    private function nextHighlightItemOrder(int $highlightId): int
    {
        $max = DB::selectOne(
            'SELECT MAX(display_order) AS max_order FROM story_highlight_items WHERE highlight_id = ?',
            [$highlightId]
        );
        if ($max === null || $max->max_order === null) {
            return 0;
        }
        if ((int) $max->max_order + 1 <= self::MAX_DISPLAY_ORDER) {
            return (int) $max->max_order + 1;
        }

        $storyIds = DB::table('story_highlight_items')
            ->where('highlight_id', $highlightId)
            ->orderBy('display_order')
            ->orderBy('story_id')
            ->pluck('story_id')
            ->all();
        foreach (array_values($storyIds) as $position => $storyId) {
            DB::update(
                'UPDATE story_highlight_items SET display_order = ? WHERE highlight_id = ? AND story_id = ?',
                [$position, $highlightId, (int) $storyId]
            );
        }

        return count($storyIds);
    }

    /** The picture that stands for a story on a highlight cover, if it has one. */
    private function coverImageOf(object $story): ?string
    {
        $type = (string) ($story->media_type ?? '');
        if ($type === 'image') {
            return ($story->thumbnail_url ?? null) ?: ($story->media_url ?? null);
        }
        if ($type === 'video') {
            // A video's own file is not an image; only its poster frame is.
            return ($story->thumbnail_url ?? null) ?: null;
        }

        return null;
    }

    /**
     * Get user's highlights.
     *
     * @param int $userId
     * @return array
     */
    public function getHighlights(int $userId, ?int $viewerId = null): array
    {
        $tenantId = TenantContext::getId();

        // F-393: no highlights across a block, in either direction (F-158).
        if ($viewerId && $viewerId !== $userId && BlockUserService::isBlockedEither($viewerId, $userId)) {
            return [];
        }

        $highlights = DB::select(
            'SELECT h.* FROM story_highlights h
             WHERE h.tenant_id = ? AND h.user_id = ?
             ORDER BY h.display_order ASC, h.id ASC',
            [$tenantId, $userId]
        );

        return $this->presentHighlights($highlights, $userId, $viewerId, (int) $tenantId);
    }

    /**
     * Highlights as a given viewer sees them.
     *
     * `story_count` and `cover_url` are worked out from the stories this viewer
     * may see (audience, not deleted), so a close-friends story never lends its
     * picture to a cover shown to anyone else. A highlight with nothing the
     * viewer may see is left out, except for its owner. An owner who is no
     * longer an active member shows no highlights to anyone else.
     *
     * @param array<int, object> $highlights rows of story_highlights for one owner
     * @return array<int, array<string, mixed>>
     */
    private function presentHighlights(array $highlights, int $ownerId, ?int $viewerId, int $tenantId): array
    {
        if ($highlights === []) {
            return [];
        }
        $isOwner = $viewerId !== null && $viewerId === $ownerId;

        if (!$isOwner && !$this->isActiveMember($ownerId, $tenantId)) {
            return [];
        }

        $ids = array_map(fn ($h) => (int) $h->id, $highlights);
        $placeholders = implode(',', array_fill(0, count($ids), '?'));
        $items = DB::select(
            "SELECT shi.highlight_id, s.id, s.user_id, s.audience, s.media_type, s.media_url, s.thumbnail_url
             FROM story_highlight_items shi
             JOIN story_highlights h ON h.id = shi.highlight_id
             JOIN stories s ON s.id = shi.story_id AND s.tenant_id = h.tenant_id AND s.user_id = h.user_id
             WHERE h.tenant_id = ? AND shi.highlight_id IN ({$placeholders})
               AND " . self::NOT_DELETED_SQL . '
             ORDER BY shi.display_order ASC, s.id ASC',
            array_merge([$tenantId], $ids)
        );

        $mayView = $this->audienceChecker($ownerId, $viewerId, $tenantId);
        $visible = [];
        foreach ($items as $item) {
            if ($mayView((string) ($item->audience ?? 'everyone'))) {
                $visible[(int) $item->highlight_id][] = $item;
            }
        }

        $result = [];
        foreach ($highlights as $h) {
            $stories = $visible[(int) $h->id] ?? [];
            if ($stories === [] && !$isOwner) {
                continue;
            }

            $cover = null;
            foreach ($stories as $story) {
                $cover = $this->coverImageOf($story);
                if ($cover !== null) {
                    break;
                }
            }

            $result[] = [
                'id' => (int) $h->id,
                'title' => $h->title,
                'cover_url' => $cover,
                'story_count' => count($stories),
                'display_order' => (int) $h->display_order,
                'created_at' => $h->created_at,
            ];
        }

        return $result;
    }

    /**
     * A memoised "may this viewer see a story with this audience?" check for
     * one owner, so a list of stories costs at most two lookups.
     *
     * @return \Closure(string): bool
     */
    private function audienceChecker(int $ownerId, ?int $viewerId, int $tenantId): \Closure
    {
        $connected = null;
        $closeFriend = null;

        return function (string $audience) use ($ownerId, $viewerId, $tenantId, &$connected, &$closeFriend): bool {
            if ($viewerId !== null && $viewerId === $ownerId) {
                return true;
            }
            if ($audience === 'everyone' || $audience === '') {
                return true;
            }
            if ($viewerId === null || !in_array($audience, ['connections', 'close_friends'], true)) {
                return false;
            }
            $connected ??= $this->areConnected($ownerId, $viewerId, $tenantId);
            if (!$connected) {
                return false;
            }
            if ($audience === 'connections') {
                return true;
            }
            $closeFriend ??= DB::table('close_friends')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $ownerId)
                ->where('friend_id', $viewerId)
                ->exists();

            return $closeFriend;
        };
    }

    private function areConnected(int $a, int $b, int $tenantId): bool
    {
        return DB::table('connections')
            ->where('tenant_id', $tenantId)
            ->where('status', 'accepted')
            ->where(function ($query) use ($a, $b) {
                $query->where(function ($inner) use ($a, $b) {
                    $inner->where('requester_id', $a)->where('receiver_id', $b);
                })->orWhere(function ($inner) use ($a, $b) {
                    $inner->where('receiver_id', $a)->where('requester_id', $b);
                });
            })
            ->exists();
    }

    private function isActiveMember(int $userId, int $tenantId): bool
    {
        return DB::table('users')
            ->where('id', $userId)
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->exists();
    }

    /**
     * Add a story to an existing highlight.
     *
     * @param int $highlightId
     * @param int $storyId
     * @param int $userId Must be highlight owner
     *
     * @throws \RuntimeException
     */
    public function addToHighlight(int $highlightId, int $storyId, int $userId): void
    {
        $tenantId = TenantContext::getId();

        $highlight = DB::selectOne(
            'SELECT id FROM story_highlights WHERE id = ? AND user_id = ? AND tenant_id = ?',
            [$highlightId, $userId, $tenantId]
        );

        if (!$highlight) {
            throw new \RuntimeException(__('api.story_highlight_not_found_or_not_owner'));
        }

        // F-067: only the highlight owner's own stories can be added — live or
        // expired (highlights are how a story is kept past its 24 hours), but
        // never one the owner deleted.
        $ownsStory = DB::selectOne(
            'SELECT s.id FROM stories s
             WHERE s.id = ? AND s.tenant_id = ? AND s.user_id = ? AND ' . self::NOT_DELETED_SQL,
            [$storyId, $tenantId, $userId]
        );
        if (!$ownsStory) {
            throw new \RuntimeException(__('api.story_highlight_not_found_or_not_owner'));
        }

        $alreadyIn = DB::table('story_highlight_items')
            ->where('highlight_id', $highlightId)
            ->where('story_id', $storyId)
            ->exists();
        if ($alreadyIn) {
            return;
        }

        $count = (int) DB::table('story_highlight_items')->where('highlight_id', $highlightId)->count();
        if ($count >= self::MAX_HIGHLIGHT_ITEMS) {
            throw new StoryRuleException(
                __('api.story_highlight_items_limit_reached', ['max' => self::MAX_HIGHLIGHT_ITEMS]),
                'HIGHLIGHT_ITEMS_LIMIT_REACHED'
            );
        }

        DB::transaction(function () use ($highlightId, $storyId) {
            DB::insert(
                'INSERT IGNORE INTO story_highlight_items (highlight_id, story_id, display_order) VALUES (?, ?, ?)',
                [$highlightId, $storyId, $this->nextHighlightItemOrder($highlightId)]
            );
        });
    }

    /**
     * Delete a highlight.
     *
     * @param int $highlightId
     * @param int $userId Must be highlight owner
     *
     * @throws \RuntimeException
     */
    public function deleteHighlight(int $highlightId, int $userId): void
    {
        $tenantId = TenantContext::getId();

        $affected = DB::delete(
            'DELETE FROM story_highlights WHERE id = ? AND user_id = ? AND tenant_id = ?',
            [$highlightId, $userId, $tenantId]
        );

        if ($affected === 0) {
            throw new \RuntimeException(__('api.story_highlight_not_found_or_not_owner'));
        }
    }

    /**
     * Get stories for a highlight (used when viewing a highlight).
     *
     * @param int $highlightId
     * @param int|null $viewerId
     * @return array
     */
    public function getHighlightStories(int $highlightId, ?int $viewerId = null): array
    {
        $tenantId = (int) TenantContext::getId();

        $ownerId = (int) DB::table('story_highlights')
            ->where('id', $highlightId)
            ->where('tenant_id', $tenantId)
            ->value('user_id');
        if ($ownerId <= 0) {
            return [];
        }

        if ($viewerId !== $ownerId) {
            // F-393: no highlighted stories across a block, in either direction (F-158).
            if ($viewerId && BlockUserService::isBlockedEither($viewerId, $ownerId)) {
                return [];
            }
            if (!$this->isActiveMember($ownerId, $tenantId)) {
                return [];
            }
        }

        // A highlight keeps its stories after their 24 hours: that is what a
        // highlight is for. Only a story its owner deleted drops out.
        $stories = DB::select(
            'SELECT s.*, u.first_name, u.last_name, u.avatar_url, ' . $this->viewerColumnsSql((int) $viewerId) . '
             FROM story_highlight_items shi
             JOIN story_highlights h ON h.id = shi.highlight_id AND h.tenant_id = ?
             JOIN stories s ON s.id = shi.story_id AND s.user_id = h.user_id AND s.tenant_id = h.tenant_id
             JOIN users u ON u.id = s.user_id
             ' . $this->viewerJoinsSql((int) $viewerId, $tenantId) . '
             WHERE shi.highlight_id = ?
               AND ' . self::NOT_DELETED_SQL . '
             ORDER BY shi.display_order ASC, s.id ASC',
            [$tenantId, $highlightId]
        );

        // F-067: a highlight shows a story only to viewers its audience admits
        // (close friends, connections) — the owner always sees their own.
        $mayView = $this->audienceChecker($ownerId, $viewerId, $tenantId);
        $stories = array_values(array_filter(
            $stories,
            fn ($s) => $mayView((string) ($s->audience ?? 'everyone'))
        ));

        return array_map(fn($s) => $this->formatStory($s), $stories);
    }

    /**
     * Cron job (hourly): a story that has ended is deleted, files and all,
     * unless its owner keeps it in a highlight.
     *
     * Owner decision, 18 December 2026: "Images, videos, and data should be
     * deleted after a story has expired", keeping only stories in a highlight.
     * Until then every expired story was copied to `story_archive` and kept for
     * ever, with its views and reactions, and its photo or video was kept for
     * 30 days.
     *
     * 1. An expired story that is in a highlight is archived (the archive row
     *    is what NOT_DELETED_SQL uses to tell "kept" from "deleted") and stays.
     * 2. Every expired story is marked inactive.
     * 3. Every story that has ended or that its owner deleted, and that no
     *    highlight holds, is removed: its files, its archive copy and their
     *    files, its views, reactions, poll votes, stickers and analytics, and
     *    the story row itself. A story taken out of a highlight later goes at
     *    the next run.
     *
     * @return int The number of stories removed.
     */
    public function cleanupExpired(): int
    {
        $archived = DB::affectingStatement(
            'INSERT INTO story_archive (tenant_id, user_id, original_story_id, media_type, media_url, thumbnail_url, text_content, text_style, background_color, background_gradient, duration, video_duration, poll_question, poll_options, view_count, original_created_at)
             SELECT s.tenant_id, s.user_id, s.id, s.media_type, s.media_url, s.thumbnail_url, s.text_content, s.text_style, s.background_color, s.background_gradient, s.duration, s.video_duration, s.poll_question, s.poll_options, s.view_count, s.created_at
             FROM stories s
             WHERE s.is_active = 1 AND s.expires_at <= NOW()
               AND ' . self::IN_A_HIGHLIGHT_SQL . '
               AND NOT EXISTS (
                   SELECT 1 FROM story_archive a WHERE a.original_story_id = s.id AND a.tenant_id = s.tenant_id
               )'
        );
        if ($archived > 0) {
            Log::info("StoryService: Kept {$archived} expired stories that are in a highlight");
        }

        $deactivated = DB::update(
            'UPDATE stories SET is_active = 0 WHERE is_active = 1 AND expires_at <= NOW()'
        );
        if ($deactivated > 0) {
            Log::info("StoryService: Deactivated {$deactivated} expired stories");
        }

        // Ended (or deleted by the owner, which is is_active = 0 with no
        // archive row) and held by no highlight. A highlight's cover is always
        // one of its own stories' files, so it is covered by the same test.
        $gone = DB::select(
            'SELECT s.id, s.tenant_id, s.media_url, s.thumbnail_url FROM stories s
             WHERE (s.expires_at <= NOW()
                    OR (s.is_active = 0 AND NOT EXISTS (
                        SELECT 1 FROM story_archive sa WHERE sa.original_story_id = s.id AND sa.tenant_id = s.tenant_id
                    )))
               AND NOT ' . self::IN_A_HIGHLIGHT_SQL . '
               AND NOT EXISTS (
                   SELECT 1 FROM story_highlights hc
                   WHERE hc.tenant_id = s.tenant_id
                     AND hc.cover_url IS NOT NULL
                     AND (hc.cover_url = s.media_url OR hc.cover_url = s.thumbnail_url)
               )
             ORDER BY s.id
             LIMIT ' . self::CLEANUP_BATCH
        );

        $removed = 0;
        foreach ($gone as $story) {
            try {
                $this->removeStoryEverywhere((int) $story->id, (int) $story->tenant_id, [$story->media_url, $story->thumbnail_url]);
                $removed++;
            } catch (\Throwable $e) {
                // One story that cannot be removed must not stop the rest; it
                // is picked up again next hour. Logged at error, not swallowed.
                Log::error('StoryService: could not remove an ended story', [
                    'story_id' => (int) $story->id,
                    'tenant_id' => (int) $story->tenant_id,
                    'error' => $e->getMessage(),
                ]);
            }
        }

        if ($removed > 0) {
            Log::info("StoryService: Removed {$removed} ended stories and their files");
        }

        $orphans = $this->removeOrphanedStoryFiles();
        if ($orphans > 0) {
            Log::info("StoryService: Removed {$orphans} story files no story refers to");
        }

        return $removed;
    }

    /**
     * Delete story photo and video files that no story, archive copy or highlight cover
     * refers to any more, once they are two days old (so an upload whose story is still
     * being created is never touched).
     *
     * Files can be left behind when their records are deleted somewhere the files cannot
     * be seen: until 18 Dec 2026 the scheduler container that runs this cleanup had no
     * access to the uploads volume, so it deleted story records and silently kept every
     * file. A file with no record can never be found through the records again, so this
     * looks at the folders themselves. Only the story folders are read, never anything
     * else under uploads.
     *
     * @return int The number of files deleted.
     */
    /** Tests point the orphan sweep at a throwaway folder; null = the real uploads folder. */
    private static ?string $orphanSweepRoot = null;

    public static function useOrphanSweepRootForTests(?string $root): void
    {
        self::$orphanSweepRoot = $root;
    }

    private function removeOrphanedStoryFiles(): int
    {
        // 🔴 The test database is not the database the files on disk belong to, so in
        // tests every real file looks unreferenced. Only a folder a test chose is swept.
        if (self::$orphanSweepRoot === null && app()->environment('testing')) {
            return 0;
        }
        $realUploads = base_path('httpdocs/uploads');
        $uploads = self::$orphanSweepRoot ?? $realUploads;
        if (!is_dir($uploads)) {
            // This process cannot see members' files at all: say so loudly rather than
            // reporting a clean run while files pile up (the fault described above).
            Log::error('StoryService: the uploads folder is not visible to this process; story files cannot be deleted', [
                'path' => $uploads,
            ]);
            return 0;
        }

        $roots = array_merge(
            [$uploads . '/stories'],
            glob($uploads . '/tenants/*/stories', GLOB_ONLYDIR) ?: []
        );

        $referenced = [];
        $remember = function (?string $url) use (&$referenced, $realUploads): void {
            foreach (self::storyFilePaths($url) as $path) {
                $path = str_replace('\\', '/', $path);
                $prefix = str_replace('\\', '/', $realUploads) . '/';
                if (str_starts_with($path, $prefix)) {
                    $referenced[substr($path, strlen($prefix))] = true;
                }
            }
        };
        foreach (DB::select('SELECT media_url, thumbnail_url FROM stories') as $row) {
            $remember($row->media_url);
            $remember($row->thumbnail_url);
        }
        foreach (DB::select('SELECT media_url, thumbnail_url FROM story_archive') as $row) {
            $remember($row->media_url);
            $remember($row->thumbnail_url);
        }
        foreach (DB::select('SELECT cover_url FROM story_highlights WHERE cover_url IS NOT NULL') as $row) {
            $remember($row->cover_url);
        }

        $cutoff = time() - self::ORPHAN_FILE_MIN_AGE_SECONDS;
        $deleted = 0;
        foreach ($roots as $root) {
            if (!is_dir($root)) {
                continue;
            }
            $files = new \RecursiveIteratorIterator(
                new \RecursiveDirectoryIterator($root, \FilesystemIterator::SKIP_DOTS)
            );
            foreach ($files as $file) {
                if ($deleted >= self::CLEANUP_BATCH) {
                    return $deleted;
                }
                /** @var \SplFileInfo $file */
                if (!$file->isFile() || $file->getMTime() > $cutoff) {
                    continue;
                }
                $path = str_replace('\\', '/', $file->getPathname());
                $relative = substr($path, strlen(str_replace('\\', '/', $uploads)) + 1);
                if (isset($referenced[$relative])) {
                    continue;
                }
                try {
                    if (unlink($file->getPathname())) {
                        $deleted++;
                    }
                } catch (\Throwable $e) {
                    Log::warning('StoryService: could not delete an orphaned story file', ['path' => $path, 'error' => $e->getMessage()]);
                }
            }
        }

        return $deleted;
    }

    /**
     * Delete one story, every record about it and every file it used.
     *
     * @param array<int, string|null> $files the story's own media and poster
     */
    private function removeStoryEverywhere(int $storyId, int $tenantId, array $files): void
    {
        // The archive copy may point at files the story row no longer names.
        foreach (DB::select(
            'SELECT media_url, thumbnail_url FROM story_archive WHERE original_story_id = ? AND tenant_id = ?',
            [$storyId, $tenantId]
        ) as $copy) {
            $files[] = $copy->media_url;
            $files[] = $copy->thumbnail_url;
        }

        DB::transaction(function () use ($storyId, $tenantId) {
            DB::delete('DELETE FROM story_views WHERE story_id = ? AND tenant_id = ?', [$storyId, $tenantId]);
            DB::delete('DELETE FROM story_reactions WHERE story_id = ? AND tenant_id = ?', [$storyId, $tenantId]);
            DB::delete('DELETE FROM story_poll_votes WHERE story_id = ? AND tenant_id = ?', [$storyId, $tenantId]);
            DB::delete('DELETE FROM story_archive WHERE original_story_id = ? AND tenant_id = ?', [$storyId, $tenantId]);
            // story_stickers and story_analytics have no tenant_id; the story
            // id is checked against the tenant before either is touched.
            DB::delete(
                'DELETE st FROM story_stickers st JOIN stories s ON s.id = st.story_id WHERE st.story_id = ? AND s.tenant_id = ?',
                [$storyId, $tenantId]
            );
            DB::delete(
                'DELETE sa FROM story_analytics sa JOIN stories s ON s.id = sa.story_id WHERE sa.story_id = ? AND s.tenant_id = ?',
                [$storyId, $tenantId]
            );
            DB::delete('DELETE FROM stories WHERE id = ? AND tenant_id = ?', [$storyId, $tenantId]);
        });

        // Files go after the rows, so a failed transaction never leaves a
        // story pointing at a file that is gone.
        foreach (array_unique(array_filter($files)) as $url) {
            $this->deleteMediaFile($url);
        }
    }

    /**
     * Handle story image upload.
     *
     * @param \Illuminate\Http\UploadedFile $file
     * @param int $tenantId
     * @param int $userId
     * @return string The relative URL of the uploaded file
     */
    public function uploadMedia(\Illuminate\Http\UploadedFile $file, int $tenantId, int $userId): string
    {
        // Defense-in-depth: validate even though controller already checks
        $allowedMimes = [
            'image/jpeg', 'image/png', 'image/gif', 'image/webp',
            'video/mp4', 'video/webm', 'video/ogg', 'video/quicktime',
        ];
        $detectedMime = $file->getMimeType();
        if (!in_array($detectedMime, $allowedMimes, true)) {
            throw new \RuntimeException(__('api.story_invalid_media_type', ['type' => $detectedMime ?? 'unknown']));
        }

        // Photos go through the shared image uploader, which re-encodes them:
        // that removes EXIF (GPS position included), turns phone photos upright
        // and scales very large pictures down. A story photo used to be stored
        // byte for byte as uploaded, location and all.
        if (str_starts_with((string) $detectedMime, 'image/')) {
            return $this->uploadImage($file, (string) $detectedMime);
        }

        $dir = "uploads/stories/{$tenantId}/{$userId}";
        // Derive extension from validated MIME type (not user-supplied filename)
        $extMap = [
            'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/gif' => 'gif', 'image/webp' => 'webp',
            'video/mp4' => 'mp4', 'video/webm' => 'webm', 'video/ogg' => 'ogg', 'video/quicktime' => 'mov',
        ];
        $ext = $extMap[$detectedMime] ?? 'bin';
        $filename = 'story_' . bin2hex(random_bytes(16)) . '.' . $ext;

        // Store in httpdocs/ (Apache document root), not public/ (Laravel default)
        $targetDir = base_path("httpdocs/{$dir}");
        if (!is_dir($targetDir)) {
            mkdir($targetDir, 0755, true);
        }
        $file->move($targetDir, $filename);

        return "/{$dir}/{$filename}";
    }

    /**
     * Store a story photo (or a video's poster frame) through ImageUploader,
     * the uploader every other photo path uses, so its metadata is stripped.
     *
     * @return string public URL of the stored file
     */
    private function uploadImage(\Illuminate\Http\UploadedFile $file, string $mime): string
    {
        $extension = [
            'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/gif' => 'gif', 'image/webp' => 'webp',
        ][$mime] ?? 'jpg';

        try {
            $url = \App\Core\ImageUploader::upload([
                'name' => 'story.' . $extension,
                'type' => $mime,
                'tmp_name' => $file->getPathname(),
                'error' => UPLOAD_ERR_OK,
                'size' => (int) $file->getSize(),
            ], 'stories');
        } catch (\Throwable $e) {
            throw new \RuntimeException(__('api.story_upload_failed'), 0, $e);
        }

        if ($url === null || $url === '') {
            throw new \RuntimeException(__('api.story_upload_failed'));
        }

        return $url;
    }

    /**
     * Reply to a story via DM.
     *
     * Creates a direct message to the story owner with story context attached.
     *
     * @param int $storyId
     * @param int $senderId The user sending the reply
     * @param string $body The reply message text
     * @return array The created message
     *
     * @throws \RuntimeException if story not found, expired, or self-reply
     */
    public function replyToStory(int $storyId, int $senderId, string $body): array
    {
        $tenantId = TenantContext::getId();

        // Verify story exists, is active, and belongs to this tenant. F-180:
        // `audience` is needed by canViewStory() below.
        $story = DB::selectOne(
            'SELECT id, user_id, audience FROM stories WHERE id = ? AND tenant_id = ? AND is_active = 1 AND expires_at > NOW()',
            [$storyId, $tenantId]
        );

        if (!$story) {
            throw new \RuntimeException(__('api.story_not_found_or_expired'));
        }

        $storyOwnerId = (int) $story->user_id;

        // Prevent self-reply
        if ($senderId === $storyOwnerId) {
            throw new \RuntimeException(__('api.story_reply_to_own'));
        }

        if (!$this->canViewStory((object) $story, $senderId, $tenantId)) {
            throw new \RuntimeException(__('api.story_not_found_or_expired'));
        }

        // Send message with story context
        $message = MessageService::send($senderId, [
            'recipient_id' => $storyOwnerId,
            'body' => $body,
            'context_type' => 'story',
            'context_id' => $storyId,
        ]);

        return $message;
    }

    // ────────────────────────────────────────────────────────────────────────
    // Story Archive
    // ────────────────────────────────────────────────────────────────────────

    /**
     * Get archived stories for a user (for highlight curation after expiry).
     *
     * @param int $userId
     * @param int $limit
     * @param int $offset
     * @return array
     */
    public function getArchivedStories(int $userId, int $limit = 50, int $offset = 0): array
    {
        $tenantId = TenantContext::getId();
        $limit = min(max($limit, 1), 100);
        $offset = max($offset, 0);

        // The stories a member can still put in a highlight: their own live
        // stories, and ended ones that a highlight keeps (or that ended since
        // the last hourly cleanup). Read from `stories`, so `id` is the story id
        // that POST /v2/stories/highlights/{id}/items accepts. Since 18 Dec 2026
        // an ended story outside every highlight is deleted, so it is not here.
        $stories = DB::select(
            'SELECT s.id, s.media_type, s.media_url, s.media_alt, s.thumbnail_url, s.text_content,
                    s.background_color, s.background_gradient, s.poll_question, s.duration,
                    s.video_duration, s.view_count, s.audience, s.created_at, s.expires_at,
                    (SELECT MIN(sa.archived_at) FROM story_archive sa
                      WHERE sa.original_story_id = s.id AND sa.tenant_id = s.tenant_id) AS archived_at
             FROM stories s
             WHERE s.tenant_id = ? AND s.user_id = ?
               AND ' . self::NOT_DELETED_SQL . '
               AND NOT (s.media_type IN (\'image\', \'video\') AND s.media_url IS NULL)
             ORDER BY s.created_at DESC, s.id DESC
             LIMIT ? OFFSET ?',
            [$tenantId, $userId, $limit, $offset]
        );

        return array_map(fn($s) => [
            'id' => (int) $s->id,
            // Same value as `id`, kept for older app versions.
            'original_story_id' => (int) $s->id,
            'media_type' => $s->media_type,
            'media_url' => $s->media_url,
            'media_alt' => $s->media_alt,
            'thumbnail_url' => $s->thumbnail_url,
            'text_content' => $s->text_content,
            'background_color' => $s->background_color,
            'background_gradient' => $s->background_gradient,
            'poll_question' => $s->poll_question,
            'duration' => (int) $s->duration,
            'video_duration' => $s->video_duration !== null ? (float) $s->video_duration : null,
            'view_count' => (int) $s->view_count,
            'audience' => $s->audience,
            'created_at' => $s->created_at,
            'expires_at' => $s->expires_at,
            'archived_at' => $s->archived_at,
        ], $stories);
    }

    // ────────────────────────────────────────────────────────────────────────
    // Close Friends
    // ────────────────────────────────────────────────────────────────────────

    /**
     * Get a user's close friends list.
     *
     * @param int $userId
     * @return array
     */
    public function getCloseFriends(int $userId): array
    {
        $tenantId = TenantContext::getId();

        // F-642: the users join is scoped to this community, and a row only
        // counts while the friend is an active member and still a connection.
        $rows = DB::select(
            'SELECT cf.friend_id, u.first_name, u.last_name, u.profile_type, u.organization_name, u.avatar_url, cf.created_at
             FROM close_friends cf
             JOIN users u ON u.id = cf.friend_id AND u.tenant_id = cf.tenant_id AND u.status = \'active\'
             WHERE cf.tenant_id = ? AND cf.user_id = ?
               AND EXISTS (
                   SELECT 1 FROM connections c
                   WHERE c.tenant_id = cf.tenant_id AND c.status = \'accepted\'
                     AND ((c.requester_id = cf.user_id AND c.receiver_id = cf.friend_id)
                       OR (c.receiver_id = cf.user_id AND c.requester_id = cf.friend_id))
               )
             ORDER BY u.first_name ASC, cf.friend_id ASC',
            [$tenantId, $userId]
        );

        $blocked = array_flip(array_map('intval', BlockUserService::getBlockedPairIds($userId)));

        // Names follow the viewers-list rule (F-084, E-122): first name, or an
        // organisation's trading name, unless the member is an administrator.
        $seesSurnames = MemberProfileVisibility::viewerSeesSurnames($userId);

        $result = [];
        foreach ($rows as $row) {
            if (isset($blocked[(int) $row->friend_id])) {
                continue;
            }
            $result[] = [
                'friend_id' => (int) $row->friend_id,
                'first_name' => (string) ($row->first_name ?? ''),
                'name' => $seesSurnames
                    ? UserDisplayName::resolve($row)
                    : (string) MemberProfileVisibility::withoutSurname((array) $row)['name'],
                'avatar_url' => $row->avatar_url,
                'created_at' => $row->created_at,
            ];
        }

        return $result;
    }

    /**
     * Add a user to close friends list.
     *
     * F-642: close friends are chosen from the member's connections. The
     * friend must be someone else, in this community, an active member, an
     * accepted connection, with no block either way. Anything else is refused
     * with CLOSE_FRIEND_NOT_ALLOWED (it used to accept any id from any
     * community).
     *
     * @param int $userId
     * @param int $friendId
     *
     * @throws StoryRuleException
     */
    public function addCloseFriend(int $userId, int $friendId): void
    {
        $tenantId = (int) TenantContext::getId();

        $allowed = $friendId > 0
            && $friendId !== $userId
            && $this->isActiveMember($friendId, $tenantId)
            && $this->areConnected($userId, $friendId, $tenantId)
            && !BlockUserService::isBlockedEither($userId, $friendId);

        if (!$allowed) {
            throw new StoryRuleException(__('api.story_close_friend_not_allowed'), 'CLOSE_FRIEND_NOT_ALLOWED');
        }

        DB::statement(
            'INSERT IGNORE INTO close_friends (user_id, friend_id, tenant_id) VALUES (?, ?, ?)',
            [$userId, $friendId, $tenantId]
        );
    }

    /**
     * Remove a user from close friends list.
     *
     * @param int $userId
     * @param int $friendId
     */
    public function removeCloseFriend(int $userId, int $friendId): void
    {
        $tenantId = TenantContext::getId();

        DB::delete(
            'DELETE FROM close_friends WHERE user_id = ? AND friend_id = ? AND tenant_id = ?',
            [$userId, $friendId, $tenantId]
        );
    }

    // ────────────────────────────────────────────────────────────────────────
    // Story Analytics
    // ────────────────────────────────────────────────────────────────────────

    /**
     * Track a story analytics event.
     *
     * @param int $storyId
     * @param int $viewerId
     * @param string $eventType One of: view_start, view_complete, tap_forward, tap_back, tap_exit, swipe_next, swipe_prev
     * @param int|null $watchDurationMs Time spent viewing in milliseconds
     */
    /**
     * @return bool false when the viewer may not see the story (not in this
     *              community, outside its audience, across a block, expired
     *              and in no highlight); nothing is recorded then
     */
    public function trackAnalytics(int $storyId, int $viewerId, string $eventType, ?int $watchDurationMs = null): bool
    {
        $tenantId = (int) TenantContext::getId();
        if (!$this->findViewableStory($storyId, $viewerId, $tenantId)) {
            return false;
        }

        $allowed = ['view_start', 'view_complete', 'tap_forward', 'tap_back', 'tap_exit', 'swipe_next', 'swipe_prev'];
        if (!in_array($eventType, $allowed, true)) {
            return true;
        }

        if ($watchDurationMs !== null) {
            // The column is INT UNSIGNED; a negative or absurd value is dropped.
            $watchDurationMs = $watchDurationMs >= 0 && $watchDurationMs <= 3_600_000 ? $watchDurationMs : null;
        }

        DB::insert(
            'INSERT INTO story_analytics (story_id, viewer_id, event_type, watch_duration_ms) VALUES (?, ?, ?, ?)',
            [$storyId, $viewerId, $eventType, $watchDurationMs]
        );

        return true;
    }

    /**
     * Get analytics summary for a story (owner only).
     *
     * @param int $storyId
     * @param int $ownerId
     * @return array
     *
     * @throws \RuntimeException if not owner
     */
    public function getStoryAnalytics(int $storyId, int $ownerId): array
    {
        $tenantId = TenantContext::getId();

        $story = DB::selectOne(
            'SELECT id, user_id, view_count FROM stories WHERE id = ? AND tenant_id = ?',
            [$storyId, $tenantId]
        );

        if (!$story || (int) $story->user_id !== $ownerId) {
            throw new \RuntimeException(__('api.story_not_found_or_not_owner'));
        }

        // Event counts
        $events = DB::select(
            'SELECT event_type, COUNT(*) as cnt FROM story_analytics WHERE story_id = ? GROUP BY event_type',
            [$storyId]
        );

        $counts = [];
        foreach ($events as $e) {
            $counts[$e->event_type] = (int) $e->cnt;
        }

        // Average watch duration
        $avgDuration = DB::selectOne(
            'SELECT AVG(watch_duration_ms) as avg_ms FROM story_analytics WHERE story_id = ? AND watch_duration_ms IS NOT NULL',
            [$storyId]
        );

        // Completion rate
        $starts = $counts['view_start'] ?? 0;
        $completes = $counts['view_complete'] ?? 0;
        $completionRate = $starts > 0 ? round(($completes / $starts) * 100, 1) : 0;

        return [
            'story_id' => $storyId,
            'view_count' => (int) $story->view_count,
            'events' => $counts,
            'completion_rate' => $completionRate,
            'avg_watch_duration_ms' => $avgDuration->avg_ms ? (int) round($avgDuration->avg_ms) : null,
            'tap_forward_count' => $counts['tap_forward'] ?? 0,
            'tap_back_count' => $counts['tap_back'] ?? 0,
            'exit_count' => $counts['tap_exit'] ?? 0,
        ];
    }

    /**
     * Update a highlight's title.
     */
    public function updateHighlight(int $highlightId, int $userId, string $title): array
    {
        $tenantId = TenantContext::getId();

        $affected = DB::update(
            'UPDATE story_highlights SET title = ? WHERE id = ? AND user_id = ? AND tenant_id = ?',
            [$title, $highlightId, $userId, $tenantId]
        );

        if ($affected === 0) {
            throw new \RuntimeException(__('api.story_highlight_not_found_or_not_owner'));
        }

        return $this->getHighlightById($highlightId);
    }

    /**
     * Remove a story from a highlight.
     *
     * @return int the number of highlight items actually removed (F-418: the
     *             caller must be able to tell a real removal from a no-op)
     */
    public function removeFromHighlight(int $highlightId, int $storyId, int $userId): int
    {
        $tenantId = TenantContext::getId();

        // Verify ownership
        $highlight = DB::selectOne(
            'SELECT id FROM story_highlights WHERE id = ? AND user_id = ? AND tenant_id = ?',
            [$highlightId, $userId, $tenantId]
        );

        if (!$highlight) {
            throw new \RuntimeException(__('api.story_highlight_not_found_or_not_owner'));
        }

        return DB::delete(
            'DELETE FROM story_highlight_items WHERE highlight_id = ? AND story_id = ?',
            [$highlightId, $storyId]
        );
    }

    /**
     * Reorder highlights for a user.
     * @param array $order Array of highlight IDs in desired order
     */
    public function reorderHighlights(int $userId, array $order): void
    {
        $tenantId = TenantContext::getId();

        // display_order is TINYINT UNSIGNED; a member has at most
        // MAX_HIGHLIGHTS highlights, so anything past that is ignored.
        $order = array_slice(array_values($order), 0, self::MAX_HIGHLIGHTS);

        foreach ($order as $position => $highlightId) {
            DB::update(
                'UPDATE story_highlights SET display_order = ? WHERE id = ? AND user_id = ? AND tenant_id = ?',
                [$position, (int) $highlightId, $userId, $tenantId]
            );
        }
    }

    /**
     * Save stickers for a story.
     * @param int $storyId
     * @param int $userId Must be story owner
     * @param array $stickers Array of sticker data
     */
    public function saveStickers(int $storyId, int $userId, array $stickers): void
    {
        $tenantId = TenantContext::getId();

        // Verify ownership
        $story = DB::selectOne(
            'SELECT id FROM stories WHERE id = ? AND user_id = ? AND tenant_id = ?',
            [$storyId, $userId, $tenantId]
        );

        if (!$story) {
            throw new \RuntimeException(__('api.story_not_found_or_not_owner'));
        }

        // Clear existing stickers
        DB::delete('DELETE FROM story_stickers WHERE story_id = ?', [$storyId]);

        // Insert new stickers
        foreach ($stickers as $s) {
            $type = $s['sticker_type'] ?? 'emoji';
            $allowed = ['mention', 'location', 'link', 'emoji', 'text_tag'];
            if (!in_array($type, $allowed)) continue;

            DB::insert(
                'INSERT INTO story_stickers (story_id, sticker_type, content, metadata, position_x, position_y, rotation, scale) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [
                    $storyId,
                    $type,
                    $s['content'] ?? '',
                    isset($s['metadata']) ? json_encode($s['metadata']) : null,
                    (float) ($s['position_x'] ?? 50),
                    (float) ($s['position_y'] ?? 50),
                    (float) ($s['rotation'] ?? 0),
                    (float) ($s['scale'] ?? 1),
                ]
            );
        }
    }

    /**
     * Get stickers for a story.
     */
    public function getStickers(int $storyId): array
    {
        $stickers = DB::select(
            'SELECT * FROM story_stickers WHERE story_id = ? ORDER BY id ASC',
            [$storyId]
        );

        return array_map(fn($s) => [
            'id' => (int) $s->id,
            'sticker_type' => $s->sticker_type,
            'content' => $s->content,
            'metadata' => $s->metadata ? json_decode($s->metadata, true) : null,
            'position_x' => (float) $s->position_x,
            'position_y' => (float) $s->position_y,
            'rotation' => (float) $s->rotation,
            'scale' => (float) $s->scale,
        ], $stickers);
    }

    // ────────────────────────────────────────────────────────────────────────
    // Private helpers
    // ────────────────────────────────────────────────────────────────────────

    /**
     * Notify a user's accepted connections about a new story.
     *
     * Sends both an in-app notification (via NotificationDispatcher) and
     * a real-time broadcast (via RealtimeService) to each connected user.
     *
     * @param int $userId  The story author
     * @param int $storyId The newly created story ID
     * @param string $audience The story's audience: only people allowed to
     *                         see it are told about it
     */
    private function notifyConnections(int $userId, int $storyId, string $audience = 'everyone'): void
    {
        $tenantId = TenantContext::getId();

        // Get the story author's name
        $user = DB::selectOne(
            'SELECT first_name, last_name FROM users WHERE id = ? AND tenant_id = ?',
            [$userId, $tenantId]
        );

        if (!$user) {
            return;
        }

        // E-122: this goes to every connection, so it is the name anyone may
        // see — first name, or an organisation's trading name.
        $userName = \App\Support\Names\RecipientName::of((int) $userId, null, '');

        // Only the people allowed to see the story, with their preferred_language
        // so the notification body renders in each recipient's own locale.
        $connections = $this->storyNotificationRecipients($userId, $audience);

        $link = '/feed';

        foreach ($connections as $connection) {
            $friendId = (int) $connection->friend_id;

            try {
                // Render per-friend under their preferred locale — both the bell-dispatched
                // text and the realtime broadcast body.
                LocaleContext::withLocale($connection->preferred_language ?? null, function () use ($friendId, $userName, $link, $storyId, $userId) {
                    $content = __('emails_misc.stories.new_story_notification', ['name' => $userName]);

                    // In-app notification + email routing
                    NotificationDispatcher::dispatch(
                        $friendId,
                        'global',
                        null,
                        'new_story',
                        $content,
                        $link,
                        null
                    );

                    // Real-time push via Pusher
                    RealtimeService::broadcastNotification($friendId, [
                        'type' => 'new_story',
                        'message' => $content,
                        'link' => $link,
                        'story_id' => $storyId,
                        'user_id' => $userId,
                    ]);
                });
            } catch (\Throwable $e) {
                Log::warning('StoryService: Failed to notify connection of new story', [
                    'story_id' => $storyId,
                    'friend_id' => $friendId,
                    'error' => $e->getMessage(),
                ]);
                // Continue notifying remaining connections
            }
        }
    }

    /**
     * Who is told about a new story: the author's accepted connections in this
     * community who are active members with no block either way and, for a
     * close-friends story, only those on the author's close-friends list. A
     * close-friends story used to notify every connection.
     *
     * @return array<int, object{friend_id: int|string, preferred_language: ?string}>
     */
    public function storyNotificationRecipients(int $userId, string $audience): array
    {
        $tenantId = TenantContext::getId();

        $closeFriendsOnly = $audience === 'close_friends'
            ? ' AND EXISTS (SELECT 1 FROM close_friends cf WHERE cf.user_id = ? AND cf.friend_id = u.id AND cf.tenant_id = ?)'
            : '';
        $params = [$userId, $userId, $userId, $userId, 'accepted', $tenantId];
        if ($closeFriendsOnly !== '') {
            $params[] = $userId;
            $params[] = $tenantId;
        }

        $rows = DB::select(
            "SELECT DISTINCT CASE WHEN c.requester_id = ? THEN c.receiver_id ELSE c.requester_id END as friend_id,
                    u.preferred_language
             FROM connections c
             JOIN users u ON u.id = CASE WHEN c.requester_id = ? THEN c.receiver_id ELSE c.requester_id END
                         AND u.tenant_id = c.tenant_id AND u.status = 'active'
             WHERE (c.requester_id = ? OR c.receiver_id = ?)
               AND c.status = ?
               AND c.tenant_id = ?" . $closeFriendsOnly,
            $params
        );

        $blocked = array_flip(array_map('intval', BlockUserService::getBlockedPairIds($userId)));

        return array_values(array_filter(
            $rows,
            fn ($r) => !isset($blocked[(int) $r->friend_id]) && (int) $r->friend_id !== $userId
        ));
    }

    private function getStoryById(int $storyId): array
    {
        $story = DB::selectOne(
            'SELECT s.*, u.first_name, u.last_name, u.avatar_url
             FROM stories s
             JOIN users u ON u.id = s.user_id
             WHERE s.id = ? AND s.tenant_id = ?',
            [$storyId, TenantContext::getId()]
        );

        if (!$story) {
            return [];
        }

        return $this->formatStory($story);
    }

    /**
     * One highlight as its owner sees it (used after the owner creates or
     * edits it).
     */
    private function getHighlightById(int $highlightId): array
    {
        $tenantId = (int) TenantContext::getId();
        $h = DB::selectOne(
            'SELECT h.* FROM story_highlights h WHERE h.id = ? AND h.tenant_id = ?',
            [$highlightId, $tenantId]
        );

        if (!$h) {
            return [];
        }

        $ownerId = (int) $h->user_id;
        $presented = $this->presentHighlights([$h], $ownerId, $ownerId, $tenantId);

        return $presented[0] ?? [];
    }

    private function formatStory(object $story): array
    {
        $result = [
            'id' => (int) $story->id,
            'user_id' => (int) $story->user_id,
            'media_type' => $story->media_type,
            'media_url' => $story->media_url,
            'media_alt' => $story->media_alt ?? null,
            'thumbnail_url' => $story->thumbnail_url,
            'text_content' => $story->text_content,
            'text_style' => $story->text_style ? json_decode($story->text_style, true) : null,
            'background_color' => $story->background_color,
            'background_gradient' => $story->background_gradient,
            'duration' => (int) $story->duration,
            'video_duration' => isset($story->video_duration) ? (float) $story->video_duration : null,
            'view_count' => (int) $story->view_count,
            'is_viewed' => (bool) ($story->is_viewed ?? false),
            // The viewer's own reaction, so reopening a story shows it.
            'my_reaction' => isset($story->my_reaction) ? (string) $story->my_reaction : null,
            // The option this viewer chose in a poll (0-based), or null.
            'my_poll_vote' => isset($story->my_poll_vote) ? (int) $story->my_poll_vote : null,
            'expires_at' => $story->expires_at,
            'created_at' => $story->created_at,
        ];

        // Include user info if available
        if (isset($story->first_name)) {
            $result['user'] = [
                'id' => (int) $story->user_id,
                'name' => UserDisplayName::resolve($story),
                'first_name' => $story->first_name ?? '',
                'avatar_url' => $story->avatar_url ?? null,
            ];
        }

        // Include poll data if applicable
        if ($story->media_type === 'poll') {
            $result['poll_question'] = $story->poll_question;
            $result['poll_options'] = $story->poll_options ? json_decode($story->poll_options, true) : [];
            $result['poll_results'] = $this->getPollResults((int) $story->id);
        }

        // Include stickers
        $result['stickers'] = $this->getStickers((int) $story->id);

        return $result;
    }

    /**
     * May this viewer see this story under its audience setting? Close friends
     * must also still be connections, matching {@see audienceSql()}.
     */
    private function canViewStory(object $story, int $viewerId, int $tenantId): bool
    {
        $check = $this->audienceChecker((int) $story->user_id, $viewerId, $tenantId);

        return $check((string) ($story->audience ?? 'everyone'));
    }

    private function deleteMediaFile(?string $url): void
    {
        foreach (self::storyFilePaths($url) as $path) {
            if (!is_file($path)) {
                continue;
            }
            try {
                if (!unlink($path)) {
                    Log::warning('StoryService: could not delete a story file', ['path' => $path]);
                }
            } catch (\Throwable $e) {
                Log::warning('StoryService: could not delete a story file', ['path' => $path, 'error' => $e->getMessage()]);
            }
        }
    }

    /**
     * The files on disk behind one story address: the file itself and, for a
     * JPEG or PNG photo, the WebP copy the image uploader saves beside it.
     * Only paths under httpdocs/uploads/ are ever returned.
     *
     * @return list<string>
     */
    public static function storyFilePaths(?string $url): array
    {
        if ($url === null || $url === '') {
            return [];
        }
        $relative = ltrim((string) parse_url($url, PHP_URL_PATH), '/');
        if (!str_starts_with($relative, 'uploads/') || str_contains($relative, '..')) {
            return [];
        }

        $path = base_path('httpdocs/' . $relative);
        $paths = [$path];
        if (preg_match('/\.(jpe?g|png)$/i', $relative)) {
            $paths[] = (string) preg_replace('/\.(jpe?g|png)$/i', '.webp', $path);
        }

        return $paths;
    }
}
