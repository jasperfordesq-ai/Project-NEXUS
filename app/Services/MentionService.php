<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

namespace App\Services;

use App\Core\TenantContext;
use App\Helpers\HtmlSanitizer;
use App\I18n\LocaleContext;
use App\Models\Notification;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use App\Support\Members\MemberProfileVisibility;
use App\Support\UserDisplayName;

/**
 * MentionService — Handles @mention extraction, resolution, storage, and notifications.
 *
 * Supports mentions in posts, comments, and messages. All queries are
 * tenant-scoped via TenantContext::getId().
 */
class MentionService
{
    /**
     * Extract @mentions from text content.
     *
     * Matches @username patterns where username can contain letters, numbers,
     * underscores, dots, and hyphens.
     *
     * @return string[] Array of unique usernames (without the @ prefix)
     */
    public static function extractMentions(string $text): array
    {
        preg_match_all('/@([a-zA-Z0-9_.\-]+)/', $text, $matches);

        return array_unique($matches[1] ?? []);
    }

    /**
     * Resolve usernames to user IDs within the current tenant.
     *
     * Searches by username, first_name, name, and last_name to maximize
     * the chance of finding the right user (users may type display names).
     *
     * @param string[] $usernames Usernames to resolve
     * @return array<string, int> Map of username => user ID
     */
    public static function resolveMentions(array $usernames, int $tenantId): array
    {
        if (empty($usernames)) {
            return [];
        }

        // Batch query: fetch all potential matches in one query instead of N queries
        $users = DB::table('users')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'banned')
            ->whereNull('deleted_at')
            ->where(function ($q) use ($usernames) {
                $q->whereIn('username', $usernames)
                  ->orWhereIn('first_name', $usernames)
                  ->orWhereIn('name', $usernames)
                  ->orWhereIn('last_name', $usernames);
            })
            ->select(['id', 'username', 'first_name', 'name', 'last_name', 'profile_type', 'organization_name'])
            ->get();

        // Map each mentioned username to the best matching user
        $resolved = [];
        foreach ($usernames as $username) {
            $lowerUsername = strtolower($username);
            foreach ($users as $user) {
                if (
                    strtolower($user->username ?? '') === $lowerUsername
                    || strtolower($user->first_name ?? '') === $lowerUsername
                    || strtolower($user->name ?? '') === $lowerUsername
                    || strtolower($user->last_name ?? '') === $lowerUsername
                ) {
                    $resolved[$username] = (int) $user->id;
                    break;
                }
            }
        }

        return $resolved;
    }

    /**
     * Create mention records and send notifications.
     *
     * @param int    $entityId       The ID of the post/comment/message
     * @param string $entityType     One of: 'post', 'comment', 'message'
     * @param int    $mentionerId    The user who created the mention
     * @param int[]  $mentionedUserIds  Users who were mentioned
     * @param string $textPreview    Preview text for the notification (first 100 chars)
     */
    public static function createMentions(
        int $entityId,
        string $entityType,
        int $mentionerId,
        array $mentionedUserIds,
        string $textPreview = ''
    ): void {
        $tenantId = TenantContext::getId();

        // F-070: silently drop mentions of members who have a block with the
        // mentioner (either direction). The content itself is still saved.
        $mentionedUserIds = array_values(BlockUserService::withoutBlockedPairs($mentionerId, $mentionedUserIds));
        if ($mentionedUserIds === []) {
            return;
        }

        // Get mentioner's name for notification message
        $mentioner = DB::table('users')
            ->where('id', $mentionerId)
            ->where('tenant_id', $tenantId)
            ->select(['name', 'first_name'])
            ->first();

        // '' is a real value for an account without a personal name; `??` would keep it.
        // Fallback only; the name itself is built per recipient below (E-122).
        $mentionerName = trim((string) ($mentioner->first_name ?? '')) !== ''
            ? (string) $mentioner->first_name
            : __('emails.common.fallback_someone');

        // Batch-load preferred_language for every mentioned user so we can render
        // each recipient's bell text in their own locale.
        $recipientLocales = [];
        if (!empty($mentionedUserIds)) {
            $recipientRows = DB::table('users')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', $mentionedUserIds)
                ->select(['id', 'preferred_language'])
                ->get();
            foreach ($recipientRows as $row) {
                $recipientLocales[(int) $row->id] = $row->preferred_language ?? null;
            }
        }

        foreach ($mentionedUserIds as $mentionedUserId) {
            // Don't notify yourself
            if ($mentionedUserId === $mentionerId) {
                continue;
            }

            try {
                // For backward compatibility, set comment_id when entity_type is 'comment'
                $commentId = $entityType === 'comment' ? $entityId : null;

                DB::table('mentions')->insert([
                    'comment_id'        => $commentId,
                    'mentioned_user_id' => $mentionedUserId,
                    'mentioning_user_id' => $mentionerId,
                    'tenant_id'         => $tenantId,
                    'entity_type'       => $entityType,
                    'entity_id'         => $entityId,
                    'created_at'        => now(),
                ]);

                // Build notification — render under the mentioned user's preferred locale.
                $shortPreview = mb_strlen($textPreview) > 100
                    ? mb_substr($textPreview, 0, 100) . '...'
                    : $textPreview;

                $link = self::getEntityLink($entityType, $entityId);
                $recipientLocale = $recipientLocales[(int) $mentionedUserId] ?? null;

                LocaleContext::withLocale($recipientLocale, function () use ($entityType, $mentionerName, $mentionerId, $shortPreview, $mentionedUserId, $link) {
                    // E-122: named as THIS recipient may see them.
                    $mentionerName = \App\Support\Names\RecipientName::of((int) $mentionerId, (int) $mentionedUserId, $mentionerName);
                    $entityLabel = self::getEntityLabel($entityType);
                    if ($shortPreview) {
                        $message = __('svc_notifications.mention.mentioned_in_with_preview', ['name' => $mentionerName, 'entity' => $entityLabel, 'preview' => $shortPreview]);
                    } else {
                        $message = __('svc_notifications.mention.mentioned_in', ['name' => $mentionerName, 'entity' => $entityLabel]);
                    }

                    Notification::createNotification(
                        $mentionedUserId,
                        $message,
                        $link,
                        'mention'
                    );
                    // Lock-screen copy names who mentioned them, never the text preview.
                    \App\Services\NotificationDispatcher::fanOutPush((int) ($mentionedUserId), 'mention', $message, $link, false, ['actor' => $mentionerName]);
                });
            } catch (\Exception $e) {
                // Ignore duplicate mention errors, log others
                Log::debug("MentionService::createMentions error: " . $e->getMessage());
            }
        }
    }

    /**
     * Get all mentions for a specific entity.
     *
     * @return array[] Array of mention records with user info
     */
    public static function getMentionsForEntity(int $entityId, string $entityType): array
    {
        $tenantId = TenantContext::getId();

        return DB::table('mentions as m')
            ->join('users as u', 'm.mentioned_user_id', '=', 'u.id')
            ->where('m.tenant_id', $tenantId)
            ->where('m.entity_type', $entityType)
            ->where('m.entity_id', $entityId)
            ->select([
                'm.id',
                'm.mentioned_user_id as user_id',
                'u.first_name',
                'u.last_name', 'u.profile_type', 'u.organization_name',
                'u.name',
                'u.username',
                'u.avatar_url',
                'm.created_at',
            ])
            ->get()
            ->map(fn ($r) => (array) $r)
            ->all();
    }

    /**
     * Get all entities where a user was mentioned.
     *
     * @return array[] Array of mention records with mentioner info
     */
    public static function getMentionsForUser(int $userId, int $limit = 20, ?string $cursor = null): array
    {
        $tenantId = TenantContext::getId();

        $query = DB::table('mentions as m')
            ->join('users as mu', 'm.mentioning_user_id', '=', 'mu.id')
            ->where('m.tenant_id', $tenantId)
            ->where('m.mentioned_user_id', $userId)
            ->select([
                'm.id',
                'm.entity_type',
                'm.entity_id',
                'm.mentioning_user_id as mentioner_id',
                DB::raw(\App\Support\UserDisplayName::sql('mu', 'mentioner_name')),
                'mu.avatar_url as mentioner_avatar',
                'm.seen_at',
                'm.created_at',
            ])
            ->orderByDesc('m.created_at');

        if ($cursor !== null) {
            $decodedCursor = base64_decode($cursor, true);
            if ($decodedCursor !== false) {
                $query->where('m.id', '<', (int) $decodedCursor);
            }
        }

        $items = $query->limit($limit + 1)->get();
        $hasMore = $items->count() > $limit;
        if ($hasMore) {
            $items->pop();
        }

        $nextCursor = $hasMore && $items->isNotEmpty()
            ? base64_encode((string) $items->last()->id)
            : null;

        return [
            'items'    => $items->map(fn ($r) => (array) $r)->all(),
            'cursor'   => $nextCursor,
            'has_more' => $hasMore,
        ];
    }

    /**
     * Search users for @mention autocomplete.
     *
     * Searches by name, first_name, last_name, and username. Prioritizes
     * users who are connections of the searching user. Excludes banned
     * and blocked users.
     *
     * @return array[] Array of user records for autocomplete
     */
    public static function searchUsers(string $query, int $tenantId, int $currentUserId = 0, int $limit = 10): array
    {
        $searchTerm = '%' . $query . '%';

        // Build subquery for connection status (prioritize connections).
        // Binding order must match the SQL placeholder order:
        //   1. Connection subquery placeholders (if currentUserId > 0)
        //   2. WHERE clause placeholders (tenant_id, 4x search term)
        //   3. Exclude self (if currentUserId > 0)
        //   4. LIMIT
        $connectionSubquery = '';
        $bindings = [];

        if ($currentUserId > 0) {
            $connectionSubquery = ", (
                SELECT 1 FROM connections c
                WHERE c.tenant_id = u.tenant_id
                  AND c.status = 'accepted'
                  AND (
                    (c.requester_id = ? AND c.receiver_id = u.id)
                    OR (c.receiver_id = ? AND c.requester_id = u.id)
                  )
                LIMIT 1
            ) as is_connection";
            $bindings[] = $currentUserId;
            $bindings[] = $currentUserId;
        }

        // E-122: `name` and `last_name` hold the surname; only staff of the
        // community may find a member by typing it.
        $nameMatch = \App\Support\Names\NameAudience::mayFindBySurname()
            ? 'u.name LIKE ? OR u.first_name LIKE ? OR u.last_name LIKE ? OR u.username LIKE ?'
            : "u.first_name LIKE ? OR u.username LIKE ? OR (u.profile_type = 'organisation' AND u.organization_name LIKE ?)";

        $sql = "SELECT u.id, " . \App\Support\UserDisplayName::sql('u', 'name') . ",
                       u.username, u.avatar_url, u.first_name, u.last_name,
                       u.profile_type, u.organization_name
                       {$connectionSubquery}
                FROM users u
                WHERE u.tenant_id = ?
                  AND u.status = 'active'
                  AND u.is_approved = 1
                  AND u.deleted_at IS NULL
                  AND ({$nameMatch})";

        // WHERE bindings
        $bindings[] = $tenantId;
        foreach (range(1, substr_count($nameMatch, '?')) as $unused) {
            $bindings[] = $searchTerm;
        }

        // F-080: autocomplete is a DISCOVERY surface — typing a few letters
        // lists members the searcher did not name. It therefore lists only
        // the members the directory would list: their own "show me in member
        // search" switch and the community's listing requirements. An
        // opted-out member can still be mentioned by someone who types their
        // exact @username; resolveMentions() looks names up directly and is
        // deliberately not filtered.
        $sql .= " AND (u.privacy_search = 1 OR u.privacy_search IS NULL)";
        foreach (OnboardingConfigService::getVisibilitySqlConditions($tenantId, 'u') as $condition) {
            $sql .= " AND ({$condition})";
        }

        // Exclude the current user from results
        if ($currentUserId > 0) {
            $sql .= " AND u.id != ?";
            $bindings[] = $currentUserId;

            // F-070: exclude members who have a block with the searcher, in
            // either direction, as this docblock has always promised. Same
            // tenant-scoped two-way rule as BlockUserService::getBlockedPairIds.
            $sql .= " AND u.id NOT IN (SELECT ub.blocked_user_id FROM user_blocks ub WHERE ub.tenant_id = ? AND ub.user_id = ?)
                  AND u.id NOT IN (SELECT ub2.user_id FROM user_blocks ub2 WHERE ub2.tenant_id = ? AND ub2.blocked_user_id = ?)";
            array_push($bindings, $tenantId, $currentUserId, $tenantId, $currentUserId);
        }

        // Order: connections first, then alphabetical
        if ($currentUserId > 0) {
            $sql .= " ORDER BY is_connection DESC, u.first_name ASC";
        } else {
            $sql .= " ORDER BY u.first_name ASC";
        }

        $sql .= " LIMIT ?";
        $bindings[] = $limit;

        $results = DB::select($sql, $bindings);

        // The directory's surname rule: non-admin viewers see a first name only.
        $viewerIsAdmin = MemberProfileVisibility::viewerSeesSurnames($currentUserId > 0 ? $currentUserId : null);

        return array_map(function ($user) use ($viewerIsAdmin) {
            $name = $user->name ?? UserDisplayName::resolve($user);
            if (! $viewerIsAdmin) {
                $name = (string) MemberProfileVisibility::withoutSurname([
                    'name' => $name,
                    'first_name' => $user->first_name ?? '',
                    'profile_type' => $user->profile_type ?? 'individual',
                    'organization_name' => $user->organization_name ?? null,
                ])['name'];
            }

            return [
                'id'            => (int) $user->id,
                'name'          => $name,
                'username'      => $user->username,
                'avatar_url'    => $user->avatar_url,
                'is_connection' => (bool) ($user->is_connection ?? false),
            ];
        }, $results);
    }

    /**
     * Process mentions in a text body: extract, resolve, and create records.
     *
     * Convenience method that chains extractMentions → resolveMentions → createMentions.
     *
     * @return int Number of mentions created
     */
    public static function processText(
        string $text,
        int $entityId,
        string $entityType,
        int $mentionerId
    ): int {
        $tenantId = TenantContext::getId();
        $usernames = self::extractMentions($text);

        if (empty($usernames)) {
            return 0;
        }

        $resolved = self::resolveMentions($usernames, $tenantId);

        if (empty($resolved)) {
            return 0;
        }

        // A post is stored as HTML; a comment is plain text.
        $preview = $entityType === 'post'
            ? HtmlSanitizer::postExcerpt($text, 100)
            : mb_substr(strip_tags($text), 0, 100);
        self::createMentions($entityId, $entityType, $mentionerId, array_values($resolved), $preview);

        return count($resolved);
    }

    /**
     * Delete all mentions for an entity (used when editing content).
     */
    public static function deleteMentionsForEntity(int $entityId, string $entityType): void
    {
        $tenantId = TenantContext::getId();

        DB::table('mentions')
            ->where('tenant_id', $tenantId)
            ->where('entity_type', $entityType)
            ->where('entity_id', $entityId)
            ->delete();
    }

    /**
     * Mark mentions as seen for a user.
     */
    public static function markAsSeen(int $userId, array $mentionIds): void
    {
        $tenantId = TenantContext::getId();

        DB::table('mentions')
            ->where('tenant_id', $tenantId)
            ->where('mentioned_user_id', $userId)
            ->whereIn('id', $mentionIds)
            ->whereNull('seen_at')
            ->update(['seen_at' => now()]);
    }

    // =========================================================================
    // PRIVATE HELPERS
    // =========================================================================

    private static function getEntityLabel(string $entityType): string
    {
        return match ($entityType) {
            'post'    => 'post',
            'comment' => 'comment',
            'message' => 'message',
            default   => 'content',
        };
    }

    private static function getEntityLink(string $entityType, int $entityId): string
    {
        return match ($entityType) {
            'post'    => '/feed/posts/' . $entityId,
            'comment' => SocialNotificationService::getContentLink('comment', $entityId),
            'message' => '/messages',
            default   => '/notifications',
        };
    }
}
